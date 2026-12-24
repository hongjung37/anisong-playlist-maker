import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  ExportDescriptionSchema,
  ExportTitleSchema,
  MAX_EXPORT_TRACKS,
  MAX_STORED_TRACKS,
  PlaylistTrackSchema,
} from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { getValidSpotifySession } from "@/lib/oauth";
import { createSpotifyPlaylist } from "@/lib/spotify";
import type { PlaylistExportResponse } from "@/types/playlist";

const ExportSchema = z.object({
  title: ExportTitleSchema,
  description: ExportDescriptionSchema,
  isPublic: z.boolean().default(false),
  tracks: z.array(PlaylistTrackSchema).min(1).max(MAX_STORED_TRACKS),
});

export async function POST(request: NextRequest) {
  const session = await getValidSpotifySession();
  if (!session) {
    return NextResponse.json(
      { error: "Spotify 계정이 연결되어 있지 않습니다. 먼저 로그인해 주세요." },
      { status: 401 }
    );
  }

  try {
    enforceRateLimit(request.headers, "export");
    const body = await readJsonBody(request);
    const parsed = ExportSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "내보내기 요청 데이터가 올바르지 않습니다." },
        { status: 400 }
      );
    }
    if (parsed.data.tracks.length > MAX_EXPORT_TRACKS) {
      return NextResponse.json(
        {
          error: `한 번에 ${MAX_EXPORT_TRACKS}곡까지 저장할 수 있습니다. 지금 셋리는 ${parsed.data.tracks.length}곡입니다.`,
        },
        { status: 400 }
      );
    }

    const result = await createSpotifyPlaylist({
      accessToken: session.accessToken,
      title: parsed.data.title,
      description: parsed.data.description,
      isPublic: parsed.data.isPublic,
      tracks: parsed.data.tracks,
    });

    const addedCount = result.results.filter(
      (r) => r.status === "added"
    ).length;
    const response: PlaylistExportResponse = {
      platform: "spotify",
      playlistId: result.playlistId,
      playlistUrl: result.spotifyUrl,
      addedCount,
      totalCount: result.results.length,
      results: result.results,
    };

    return NextResponse.json(response);
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/export/spotify",
      "Spotify 플레이리스트 내보내기에 실패했습니다."
    );
  }
}
