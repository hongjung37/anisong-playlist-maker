import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeneratedPlaylistSchema, MAX_SETLIST_TRACKS } from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import {
  enforceRateLimit,
  enforceVisitorAiLimit,
} from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { createYouTubeSearchGuard } from "@/lib/server/youtube-search-guard";
import { extendPlaylistWithGemini } from "@/lib/gemini-curator";
import {
  enrichPlaylistTracks,
  loadUserTrackContext,
} from "@/lib/track-enrichment";

const ExtendSchema = z.object({
  playlist: GeneratedPlaylistSchema,
  addCount: z.number().int().min(1).max(10).optional().default(5),
  instruction: z.string().max(300).optional(),
});

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "edit");
    const body = await readJsonBody(request);
    const parsed = ExtendSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "트랙 추가 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const currentPlaylist = parsed.data.playlist;
    if (currentPlaylist.tracks.length === 0) {
      return NextResponse.json(
        { error: "이어서 추가하려면 곡이 한 곡 이상 있어야 합니다." },
        { status: 400 }
      );
    }
    const room = MAX_SETLIST_TRACKS - currentPlaylist.tracks.length;
    if (room <= 0) {
      return NextResponse.json(
        {
          error: `셋리 하나에는 ${MAX_SETLIST_TRACKS}곡까지 담을 수 있습니다. 몇 곡을 지우고 다시 추가해 주세요.`,
        },
        { status: 400 }
      );
    }
    enforceVisitorAiLimit(request.headers);
    const { knownTracks, userKnownKeys, ytAuth } = await loadUserTrackContext();

    const addedTracks = await extendPlaylistWithGemini({
      currentPlaylist,
      addCount: Math.min(room, parsed.data.addCount),
      instruction: parsed.data.instruction,
      knownTracks,
      userKnownKeys,
    });

    const enriched = await enrichPlaylistTracks(
      addedTracks,
      ytAuth,
      knownTracks,
      createYouTubeSearchGuard(request.headers)
    );

    return NextResponse.json({ tracks: enriched });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/playlist/extend",
      "플레이리스트 확장 중 오류가 발생했습니다."
    );
  }
}
