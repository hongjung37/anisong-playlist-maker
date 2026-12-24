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
import {
  createYouTubeSearchGuard,
  createYouTubeUnitGuard,
} from "@/lib/server/youtube-search-guard";
import { getValidYouTubeSession } from "@/lib/oauth";
import { resolveUserAccountKey } from "@/lib/profile-store";
import { createYouTubePlaylist } from "@/lib/youtube";
import type { PlaylistExportResponse } from "@/types/playlist";

const ExportSchema = z.object({
  title: ExportTitleSchema,
  description: ExportDescriptionSchema,
  privacyStatus: z.enum(["private", "unlisted", "public"]).default("private"),
  tracks: z.array(PlaylistTrackSchema).min(1).max(MAX_STORED_TRACKS),
});

export async function POST(request: NextRequest) {
  const session = await getValidYouTubeSession();
  if (!session) {
    return NextResponse.json(
      { error: "YouTube 계정이 연결되어 있지 않습니다. 먼저 로그인해 주세요." },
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

    const result = await createYouTubePlaylist({
      accessToken: session.accessToken,
      title: parsed.data.title,
      description: parsed.data.description,
      privacyStatus: parsed.data.privacyStatus,
      tracks: parsed.data.tracks,
      beforeSearch: createYouTubeSearchGuard(request.headers),
      beforeWrite: createYouTubeUnitGuard(
        request.headers,
        await resolveUserAccountKey(),
        "export"
      ),
    });

    const addedCount = result.results.filter(
      (r) => r.status === "added"
    ).length;
    const response: PlaylistExportResponse = {
      platform: "youtube",
      playlistId: result.playlistId,
      playlistUrl: result.youtubeMusicUrl,
      secondaryUrl: result.youtubeUrl,
      addedCount,
      totalCount: result.results.length,
      results: result.results,
    };

    return NextResponse.json(response);
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/export/youtube",
      "YouTube 플레이리스트 내보내기에 실패했습니다."
    );
  }
}
