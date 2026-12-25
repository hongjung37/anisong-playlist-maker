import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { YouTubeVideoIdSchema } from "@/lib/schemas";
import { isPublicDeployment } from "@/lib/server/deployment";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import {
  resolveUserAccountKey,
  toggleUserManualKnownTrack,
} from "@/lib/profile-store";
import { markTrackKnownInCache } from "@/lib/youtube-cache";
import type { KnownTrackItem } from "@/types/playlist";

const KnownTrackSchema = z.object({
  track: z.object({
    title: z.string().min(1).max(200),
    titleRomaji: z.string().max(200).optional(),
    artist: z.string().min(1).max(300),
    artistRomaji: z.string().max(300).optional(),
    animeTitle: z.string().max(200).optional(),
    youtubeVideoId: YouTubeVideoIdSchema.nullable().optional(),
    scene: z.enum(["anime", "vocaloid", "rhythm_doujin"]).optional(),
  }),
  known: z.boolean(),
});

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "write");
    const body = await readJsonBody(request);
    const parsed = KnownTrackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "아는 곡 등록 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const { track, known } = parsed.data;
    const accountKey = await resolveUserAccountKey();
    const videoId = track.youtubeVideoId ?? undefined;

    const knownItem: KnownTrackItem = {
      rawTitle: `${track.title} - ${track.artist}`,
      channelTitle: track.artist,
      videoId,
      sourceName: "수동 등록",
      ...(track.scene ? { scene: track.scene } : {}),
    };

    // 영상 캐시는 모든 방문자가 함께 쓴다. 공개 서버에서는 방문자가 보낸 영상 ID를
    // 캐시에 새로 넣지 않고, 이미 있는 곡에 "아는 곡" 표시만 남긴다.
    const cacheVideoId = isPublicDeployment() ? undefined : videoId;

    const [updated] = await Promise.all([
      toggleUserManualKnownTrack(knownItem, known, accountKey),
      markTrackKnownInCache(track, accountKey, known, cacheVideoId),
    ]);

    return NextResponse.json({
      known,
      manualKnownTracksCount: updated.manualKnownTracks?.length ?? 0,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/user/known-track",
      "아는 곡 상태를 저장하는 중 오류가 발생했습니다."
    );
  }
}
