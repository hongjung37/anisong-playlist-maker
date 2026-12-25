import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  KnownTrackSchema,
  SceneSchema,
  TasteDnaSchema,
  ThemeTypeSchema,
} from "@/lib/schemas";
import { apiErrorResponse, toPublicMessage } from "@/lib/server/errors";
import {
  enforceRateLimit,
  enforceVisitorAiLimit,
} from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import {
  createYouTubeSearchGuard,
  type YouTubeSearchGuard,
} from "@/lib/server/youtube-search-guard";
import { enrichTracksWithAniList } from "@/lib/anilist";
import {
  generatePlaylistWithGemini,
  toPreviewTrack,
} from "@/lib/gemini-curator";
import { getValidYouTubeSession } from "@/lib/oauth";
import {
  readUserData,
  resolveUserAccountKey,
  saveUserLastPlaylist,
} from "@/lib/profile-store";
import { enrichTracksWithYouTube, getYouTubeThumbnailUrl } from "@/lib/youtube";
import { getUserKnownTrackKeys } from "@/lib/youtube-cache";
import { readWatchedAnime } from "@/lib/watched-anime-store";
import type {
  ExcludedTrackRef,
  GeneratedPlaylist,
  GenerationProgressState,
  PlaylistHistoryEntry,
  PreviewTrack,
  StoredUserData,
} from "@/types/playlist";

function collectExcludedRecentTracks(
  stored: StoredUserData,
  turns: number
): ExcludedTrackRef[] {
  if (turns <= 0) return [];

  const recentPlaylists =
    stored.playlistHistory.length > 0
      ? stored.playlistHistory.slice(0, turns).map((h) => h.playlist)
      : stored.lastPlaylist
        ? [stored.lastPlaylist]
        : [];

  const seen = new Set<string>();
  const excluded: ExcludedTrackRef[] = [];

  for (const pl of recentPlaylists) {
    for (const track of pl.tracks) {
      const key = `${track.title.trim().toLowerCase()}::${track.artist.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      excluded.push({
        title: track.title,
        titleRomaji: track.titleRomaji,
        artist: track.artist,
        artistRomaji: track.artistRomaji,
        animeTitle: track.animeTitle,
        scene: track.scene,
      });
    }
  }

  return excluded;
}

const RequestSchema = z.object({
  scenes: z.array(SceneSchema).min(1).optional().default(["anime"]),
  vocaloidVocalMode: z
    .enum(["original_only", "allow_covers", "covers_focus"])
    .optional()
    .default("original_only"),
  seeds: z.array(z.string().max(200)).max(12).default([]),
  moods: z.array(z.string().max(60)).max(20).default([]),
  genres: z.array(z.string().max(60)).max(20).default([]),
  themeTypes: z.array(ThemeTypeSchema).max(9).default(["OP", "ED", "INSERT"]),
  era: z.enum(["ALL", "2020s", "2010s", "2000s", "classic"]).default("ALL"),
  trackCount: z.number().int().min(5).max(25).default(12),
  prompt: z.string().max(600).optional().default(""),
  includeHiddenGems: z.boolean().optional().default(true),
  popularityLevel: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])
    .optional(),
  familiarityLevel: z
    .union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
      z.literal(5),
    ])
    .optional()
    .default(3),
  excludeRecentTurns: z.number().int().min(0).max(10).optional().default(0),
  watchedAnimeMode: z
    .enum(["ignore", "prefer_watched", "discover_unwatched"])
    .optional()
    .default("ignore"),
  tasteProfile: z
    .object({
      dna: TasteDnaSchema,
      knownTracks: z.array(KnownTrackSchema).max(1000),
    })
    .nullable()
    .optional(),
});

interface GenerateContext {
  accountKey: string;
  ytAuth: { accessToken?: string; apiKey?: string };
  beforeSearch?: YouTubeSearchGuard;
}

/**
 * 세션 갱신과 방문자 쿠키 발급은 응답 헤더를 보내기 전에만 할 수 있다.
 * 스트림 안에서 하면 만료된 토큰을 갱신하는 순간 생성이 실패한다.
 */
async function resolveGenerateContext(
  headers: Headers
): Promise<GenerateContext> {
  const accountKey = await resolveUserAccountKey();
  const ytSession = await getValidYouTubeSession();
  return {
    accountKey,
    beforeSearch: createYouTubeSearchGuard(headers),
    ytAuth: ytSession
      ? { accessToken: ytSession.accessToken }
      : process.env.YOUTUBE_API_KEY
        ? { apiKey: process.env.YOUTUBE_API_KEY }
        : {},
  };
}

async function runGeneratePipeline(
  input: z.infer<typeof RequestSchema>,
  context: GenerateContext,
  sendProgress?: (progress: GenerationProgressState) => void
): Promise<GeneratedPlaylist & { playlistHistory: PlaylistHistoryEntry[] }> {
  let previewTracks: PreviewTrack[] = [];
  const emitProgress = (progress: GenerationProgressState) =>
    sendProgress?.({ ...progress, previewTracks });

  emitProgress({
    stage: "preparing",
    message: "취향 프로파일과 중복 제외 목록을 준비 중입니다",
    detail: `요청 곡 수 ${input.trackCount}곡 · 시드 ${input.seeds.length}개`,
    percent: 12,
  });

  const { accountKey, ytAuth, beforeSearch } = context;
  let effectiveTaste = input.tasteProfile;
  const stored = await readUserData(accountKey);

  // Automatically fall back to server-persisted taste profile if client omitted it
  if (effectiveTaste === undefined && stored.tasteProfile) {
    effectiveTaste = {
      dna: stored.tasteProfile.dna,
      knownTracks: stored.tasteProfile.knownTracks,
    };
  }

  const excludedRecentTracks = collectExcludedRecentTracks(
    stored,
    input.excludeRecentTurns
  );

  const effectivePopularity =
    input.popularityLevel ?? (input.includeHiddenGems ? 3 : 2);

  const isAnimeOnly = input.scenes.length === 1 && input.scenes[0] === "anime";

  const [userKnownKeys, watchedAnime] = await Promise.all([
    getUserKnownTrackKeys(accountKey),
    input.scenes.includes("anime") && input.watchedAnimeMode !== "ignore"
      ? readWatchedAnime(accountKey)
      : Promise.resolve([]),
  ]);
  const manualKnownTracks = stored.manualKnownTracks ?? [];

  const curatingMessage = isAnimeOnly
    ? "AI 큐레이터가 애니송 셋리를 선곡 중입니다"
    : "AI 큐레이터가 선택된 씬의 셋리를 선곡 중입니다";
  emitProgress({
    stage: "curating",
    message: curatingMessage,
    detail:
      excludedRecentTracks.length > 0
        ? `최근 생성 ${excludedRecentTracks.length}곡 중복 제외 적용`
        : isAnimeOnly
          ? "작품 맥락·사운드·셋리 아크 설계 중"
          : "씬별 맥락·사운드 결·셋리 아크 설계 중",
    percent: 32,
  });

  const curationStartedAt = Date.now();
  const playlist = await generatePlaylistWithGemini(
    {
      ...input,
      popularityLevel: effectivePopularity,
      tasteProfile: effectiveTaste ?? null,
    },
    {
      excludedRecentTracks,
      userKnownKeys,
      extraKnownTracks: manualKnownTracks,
      watchedAnime,
      onPreview: sendProgress
        ? (tracks) => {
            previewTracks = tracks;
            const picked = Math.min(tracks.length, input.trackCount);
            emitProgress({
              stage: "curating",
              message: curatingMessage,
              detail:
                excludedRecentTracks.length > 0
                  ? `중복을 피하려고 몇 곡 더 고른 뒤 ${input.trackCount}곡으로 추립니다`
                  : `${input.trackCount}곡 중 ${picked}곡을 골랐습니다`,
              percent: 32 + Math.round((30 * picked) / input.trackCount),
            });
          }
        : undefined,
    }
  );
  const enrichmentStartedAt = Date.now();
  previewTracks = playlist.tracks.map(toPreviewTrack);

  emitProgress({
    stage: "enriching_anilist",
    message: `${playlist.tracks.length}곡 선곡 완료 · 출처 커버와 YouTube 영상을 매칭 중입니다`,
    detail: playlist.title,
    percent: 65,
  });

  const knownTracksForLookup = [
    ...(effectiveTaste?.knownTracks ?? stored.tasteProfile?.knownTracks ?? []),
    ...manualKnownTracks,
  ];

  const aniListPromise = enrichTracksWithAniList(playlist.tracks).then(
    (res) => {
      emitProgress({
        stage: "enriching_youtube",
        message: "출처·커버 메타 매칭 완료 · YouTube 캐시/영상 확인 중입니다",
        detail: "재생 가능한 공식 음원 우선 매칭",
        percent: 82,
      });
      return res;
    }
  );
  const ytPromise = enrichTracksWithYouTube(playlist.tracks, ytAuth, {
    knownTracks: knownTracksForLookup,
    beforeSearch,
  });

  const [aniListEnriched, ytEnriched] = await Promise.all([
    aniListPromise,
    ytPromise,
  ]);

  const mergedTracks = playlist.tracks.map((track, idx) => {
    const resolvedVideoId =
      ytEnriched[idx]?.youtubeVideoId ?? track.youtubeVideoId;
    return {
      ...track,
      coverImage:
        aniListEnriched[idx]?.coverImage ??
        track.coverImage ??
        (resolvedVideoId ? getYouTubeThumbnailUrl(resolvedVideoId) : null),
      year: aniListEnriched[idx]?.year ?? track.year,
      needsCheck: ytEnriched[idx]?.needsCheck,
      youtubeVideoId: resolvedVideoId,
      youtubeCandidateIds:
        ytEnriched[idx]?.youtubeCandidateIds ?? track.youtubeCandidateIds,
      youtubeUrl: ytEnriched[idx]?.youtubeUrl ?? track.youtubeUrl,
      youtubeMusicUrl:
        ytEnriched[idx]?.youtubeMusicUrl ?? track.youtubeMusicUrl,
    };
  });

  const sourceRequest: Omit<typeof input, "tasteProfile"> = {
    scenes: input.scenes,
    vocaloidVocalMode: input.vocaloidVocalMode,
    seeds: input.seeds,
    moods: input.moods,
    genres: input.genres,
    themeTypes: input.themeTypes,
    era: input.era,
    trackCount: input.trackCount,
    prompt: input.prompt,
    includeHiddenGems: input.includeHiddenGems,
    popularityLevel: effectivePopularity,
    familiarityLevel: input.familiarityLevel,
    excludeRecentTurns: input.excludeRecentTurns,
    watchedAnimeMode: input.watchedAnimeMode,
  };

  const finalPlaylist: GeneratedPlaylist = {
    ...playlist,
    sourceRequest,
    tracks: mergedTracks,
  };

  const savingStartedAt = Date.now();
  emitProgress({
    stage: "saving",
    message: "셋리를 히스토리에 저장하는 중입니다",
    percent: 94,
  });

  const saved = await saveUserLastPlaylist(finalPlaylist, {
    appendHistory: true,
    accountKey,
    sourceRequest,
  });
  const toSeconds = (from: number, to: number) =>
    `${((to - from) / 1000).toFixed(1)}초`;
  console.info(
    `[generate] ${mergedTracks.length}곡 · 선곡 ${toSeconds(curationStartedAt, enrichmentStartedAt)} · 커버와 영상 ${toSeconds(enrichmentStartedAt, savingStartedAt)} · 저장 ${toSeconds(savingStartedAt, Date.now())}`
  );

  return {
    ...finalPlaylist,
    playlistHistory: saved.playlistHistory,
  };
}

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "generate");
    const body = await readJsonBody(request);
    const parsed = RequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    enforceVisitorAiLimit(request.headers);
    const wantsStream =
      request.headers.get("accept")?.includes("application/x-ndjson") ||
      request.nextUrl.searchParams.get("stream") === "1";

    const context = await resolveGenerateContext(request.headers);

    if (!wantsStream) {
      const result = await runGeneratePipeline(parsed.data, context);
      return NextResponse.json(result);
    }

    const encoder = new TextEncoder();
    // 탭을 닫아 연결이 끊겨도 생성은 끝까지 진행해 보관함에 저장한다.
    let clientGone = false;
    const stream = new ReadableStream({
      async start(controller) {
        const sendEvent = (payload: unknown) => {
          if (clientGone) return;
          const line = encoder.encode(`${JSON.stringify(payload)}\n`);
          try {
            controller.enqueue(line);
          } catch {
            // 보내지 못해도 생성과 저장은 계속한다.
            clientGone = true;
          }
        };

        try {
          const result = await runGeneratePipeline(
            parsed.data,
            context,
            (progress) => {
              sendEvent({ type: "progress", progress });
            }
          );
          sendEvent({
            type: "progress",
            progress: {
              stage: "done",
              message: "셋리 생성이 완료되었습니다",
              percent: 100,
            } satisfies GenerationProgressState,
          });
          sendEvent({ type: "result", data: result });
        } catch (err) {
          console.error("[POST /api/playlist/generate] Stream Error:", err);
          sendEvent({
            type: "error",
            error: toPublicMessage(
              err,
              "플레이리스트 생성 중 오류가 발생했습니다."
            ),
          });
        } finally {
          if (!clientGone) {
            try {
              controller.close();
            } catch {
              // 이미 닫힌 스트림
            }
          }
        }
      },
      cancel() {
        clientGone = true;
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/playlist/generate",
      "플레이리스트 생성 중 오류가 발생했습니다."
    );
  }
}
