import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { GeneratedPlaylistSchema } from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import {
  enforceRateLimit,
  enforceVisitorAiLimit,
} from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { createYouTubeSearchGuard } from "@/lib/server/youtube-search-guard";
import { rerollSingleTrackWithGemini } from "@/lib/gemini-curator";
import {
  enrichPlaylistTracks,
  loadUserTrackContext,
} from "@/lib/track-enrichment";

const RerollSchema = z.object({
  playlist: GeneratedPlaylistSchema,
  trackId: z.string().min(1),
  hint: z.string().max(300).optional(),
});

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "edit");
    const body = await readJsonBody(request);
    const parsed = RerollSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "트랙 교체 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const currentPlaylist = parsed.data.playlist;
    const targetTrack = currentPlaylist.tracks.find(
      (t) => t.id === parsed.data.trackId
    );
    if (!targetTrack) {
      return NextResponse.json(
        { error: "교체할 트랙을 찾을 수 없습니다." },
        { status: 404 }
      );
    }

    enforceVisitorAiLimit(request.headers);
    const { knownTracks, userKnownKeys, ytAuth } = await loadUserTrackContext();

    const replacement = await rerollSingleTrackWithGemini({
      currentPlaylist,
      targetTrack,
      hint: parsed.data.hint,
      knownTracks,
      userKnownKeys,
    });

    const [enriched] = await enrichPlaylistTracks(
      [replacement],
      ytAuth,
      knownTracks,
      createYouTubeSearchGuard(request.headers)
    );

    return NextResponse.json({ track: enriched });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/playlist/reroll",
      "트랙 교체 중 오류가 발생했습니다."
    );
  }
}
