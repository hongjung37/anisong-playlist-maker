import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  SceneSchema,
  ThemeTypeSchema,
  YouTubeVideoIdSchema,
} from "@/lib/schemas";
import { isPublicDeployment } from "@/lib/server/deployment";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { createYouTubeSearchGuard } from "@/lib/server/youtube-search-guard";
import { getValidYouTubeSession } from "@/lib/oauth";
import {
  isCachedMatchDoubtful,
  saveSearchedMatches,
  searchYouTubeTrack,
  YouTubeApiError,
} from "@/lib/youtube";
import {
  lookupCachedYouTubeMatch,
  saveCachedYouTubeMatch,
} from "@/lib/youtube-cache";
import { recordYouTubeCacheHit } from "@/lib/youtube-quota";

const ResolveSchema = z.object({
  tracks: z
    .array(
      z.object({
        id: z.string().min(1).max(80),
        scene: SceneSchema.optional(),
        themeType: ThemeTypeSchema.optional(),
        title: z.string().min(1).max(300),
        titleRomaji: z.string().max(300).optional().default(""),
        artist: z.string().min(1).max(300),
        artistRomaji: z.string().max(300).optional().default(""),
        animeTitleJapanese: z.string().max(300).optional().default(""),
        animeTitleRomaji: z.string().max(300).optional().default(""),
        themeLabel: z.string().max(300).optional().default(""),
      })
    )
    .min(1)
    .max(5),
  excludeVideoIds: z
    .array(YouTubeVideoIdSchema)
    .max(200)
    .optional()
    .default([]),
});

const ConfirmSchema = z.object({
  track: z.object({
    title: z.string().min(1).max(300),
    titleRomaji: z.string().max(300).optional().default(""),
    artist: z.string().min(1).max(300),
    artistRomaji: z.string().max(300).optional().default(""),
  }),
  videoId: YouTubeVideoIdSchema,
  candidateVideoIds: z
    .array(YouTubeVideoIdSchema)
    .max(60)
    .optional()
    .default([]),
});

export async function PATCH(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "write");
    const body = await readJsonBody(request);
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "영상 확정 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const { track, videoId, candidateVideoIds } = parsed.data;
    const existing = await lookupCachedYouTubeMatch(track);
    const known = existing?.candidateVideoIds ?? [];
    const mergedCandidates = Array.from(
      new Set([videoId, ...candidateVideoIds, ...known])
    ).slice(0, 8);

    // 영상 캐시는 모든 방문자가 함께 쓴다. 공개 서버에서는 한 사람의 선택이
    // 다른 사람의 재생 영상을 바꾸지 않도록 자기 셋리에만 반영한다.
    if (!isPublicDeployment()) {
      await saveCachedYouTubeMatch(track, {
        videoId,
        candidateVideoIds: mergedCandidates,
        // 예전 영상의 제목을 남기면 같은 곡이 나올 때마다 "곡명 확인 필요"가 다시 뜬다.
        title: track.title,
      });
    }

    return NextResponse.json({
      youtubeVideoId: videoId,
      youtubeCandidateIds: mergedCandidates,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      youtubeMusicUrl: `https://music.youtube.com/watch?v=${videoId}`,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "PATCH /api/youtube/resolve",
      "영상 확정을 저장하는 중 오류가 발생했습니다."
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "resolve");
    const body = await readJsonBody(request);
    const parsed = ResolveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "영상 ID 조회 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const resolved: Record<
      string,
      {
        youtubeVideoId: string;
        youtubeCandidateIds: string[];
        youtubeUrl: string;
        youtubeMusicUrl: string;
        needsCheck?: boolean;
      }
    > = {};

    const cacheMissTracks: typeof parsed.data.tracks = [];

    await Promise.all(
      parsed.data.tracks.map(async (track) => {
        const cached = await lookupCachedYouTubeMatch(
          track,
          parsed.data.excludeVideoIds
        );
        if (cached) {
          await recordYouTubeCacheHit(1);
          resolved[track.id] = {
            youtubeVideoId: cached.videoId,
            youtubeCandidateIds: cached.candidateVideoIds,
            youtubeUrl: `https://www.youtube.com/watch?v=${cached.videoId}`,
            youtubeMusicUrl: `https://music.youtube.com/watch?v=${cached.videoId}`,
            needsCheck: isCachedMatchDoubtful(cached, track) || undefined,
          };
        } else {
          cacheMissTracks.push(track);
        }
      })
    );

    if (cacheMissTracks.length === 0) {
      return NextResponse.json({ resolved, configured: true });
    }

    const ytSession = await getValidYouTubeSession();
    const auth = ytSession
      ? { accessToken: ytSession.accessToken }
      : process.env.YOUTUBE_API_KEY
        ? { apiKey: process.env.YOUTUBE_API_KEY }
        : null;

    if (!auth) {
      return NextResponse.json(
        {
          error:
            "웹 재생용 영상 매칭을 위해 YouTube 계정을 연결하거나 YOUTUBE_API_KEY를 설정해 주세요.",
          configured: false,
        },
        { status: 401 }
      );
    }

    const newlyFound: Array<{
      track: (typeof parsed.data.tracks)[number];
      match: NonNullable<Awaited<ReturnType<typeof searchYouTubeTrack>>>;
    }> = [];

    const beforeSearch = createYouTubeSearchGuard(request.headers);
    await Promise.all(
      cacheMissTracks.map(async (track) => {
        const match = await searchYouTubeTrack(track, auth, {
          embeddableOnly: true,
          excludeVideoIds: parsed.data.excludeVideoIds,
          maxStepCount: 4,
          throwOnError: true,
          beforeSearch,
        });
        if (match) {
          newlyFound.push({ track, match });
          resolved[track.id] = {
            youtubeVideoId: match.videoId,
            youtubeCandidateIds: match.candidateVideoIds,
            youtubeUrl: `https://www.youtube.com/watch?v=${match.videoId}`,
            youtubeMusicUrl: `https://music.youtube.com/watch?v=${match.videoId}`,
          };
        }
      })
    );

    // "다른 영상"은 한 사람의 취향이다. 공개 서버에서는 공용 캐시에 남기지 않는다.
    const isPersonalChoice =
      isPublicDeployment() && parsed.data.excludeVideoIds.length > 0;
    if (newlyFound.length > 0 && !isPersonalChoice) {
      await saveSearchedMatches(newlyFound).catch((err) => {
        console.warn("[youtube-cache] Failed to persist resolved tracks:", err);
      });
    }

    return NextResponse.json({ resolved, configured: true });
  } catch (err) {
    if (err instanceof YouTubeApiError) {
      return NextResponse.json(
        { error: err.message, configured: err.status !== 401 },
        { status: err.status }
      );
    }
    return apiErrorResponse(
      err,
      "POST /api/youtube/resolve",
      "영상 ID를 찾는 중 오류가 발생했습니다."
    );
  }
}
