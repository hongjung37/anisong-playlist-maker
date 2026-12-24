import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getValidYouTubeSession } from "@/lib/oauth";
import { searchYouTubeTrack, YouTubeApiError } from "@/lib/youtube";
import {
  lookupCachedYouTubeMatch,
  saveCachedYouTubeBatch,
  saveCachedYouTubeMatch,
} from "@/lib/youtube-cache";
import { recordYouTubeCacheHit } from "@/lib/youtube-quota";

const ResolveSchema = z.object({
  tracks: z
    .array(
      z.object({
        id: z.string().min(1),
        scene: z.enum(["anime", "vocaloid", "rhythm_doujin"]).optional(),
        themeType: z
          .enum([
            "OP",
            "ED",
            "OST",
            "INSERT",
            "CHARACTER",
            "VOCALOID",
            "UTAITE",
            "RHYTHM",
            "DOUJIN",
          ])
          .optional(),
        title: z.string().min(1),
        titleRomaji: z.string().optional().default(""),
        artist: z.string().min(1),
        artistRomaji: z.string().optional().default(""),
        animeTitleJapanese: z.string().optional().default(""),
        animeTitleRomaji: z.string().optional().default(""),
        themeLabel: z.string().optional().default(""),
      })
    )
    .min(1)
    .max(5),
  excludeVideoIds: z.array(z.string()).optional().default([]),
});

const ConfirmSchema = z.object({
  track: z.object({
    title: z.string().min(1),
    titleRomaji: z.string().optional().default(""),
    artist: z.string().min(1),
    artistRomaji: z.string().optional().default(""),
  }),
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{6,20}$/),
  candidateVideoIds: z.array(z.string()).optional().default([]),
});

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = ConfirmSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "영상 확정 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const { track, videoId, candidateVideoIds } = parsed.data;
    const existing = await lookupCachedYouTubeMatch(track);
    const mergedCandidates = Array.from(
      new Set([
        videoId,
        ...candidateVideoIds,
        ...(existing?.candidateVideoIds ?? []),
      ])
    )
      .filter(Boolean)
      .slice(0, 8);

    await saveCachedYouTubeMatch(track, {
      videoId,
      candidateVideoIds: mergedCandidates,
      title: existing?.title || track.title,
    });

    return NextResponse.json({
      youtubeVideoId: videoId,
      youtubeCandidateIds: mergedCandidates,
      youtubeUrl: `https://www.youtube.com/watch?v=${videoId}`,
      youtubeMusicUrl: `https://music.youtube.com/watch?v=${videoId}`,
    });
  } catch (err) {
    console.error("[PATCH /api/youtube/resolve] Error:", err);
    return NextResponse.json(
      { error: "영상 확정을 저장하는 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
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
      match: { videoId: string; candidateVideoIds: string[]; title: string };
    }> = [];

    await Promise.all(
      cacheMissTracks.map(async (track) => {
        const match = await searchYouTubeTrack(track, auth, {
          embeddableOnly: true,
          excludeVideoIds: parsed.data.excludeVideoIds,
          maxStepCount: 4,
          throwOnError: true,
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

    if (newlyFound.length > 0) {
      await saveCachedYouTubeBatch(newlyFound).catch((err) => {
        console.warn("[youtube-cache] Failed to persist resolved tracks:", err);
      });
    }

    return NextResponse.json({ resolved, configured: true });
  } catch (err) {
    console.error("[POST /api/youtube/resolve] Error:", err);
    if (err instanceof YouTubeApiError) {
      return NextResponse.json(
        { error: err.message, configured: err.status !== 401 },
        { status: err.status }
      );
    }
    return NextResponse.json(
      { error: "영상 ID를 찾는 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
