import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { getValidYouTubeSession } from "@/lib/oauth";
import {
  fetchYouTubePlaylistTracks,
  listUserYouTubePlaylists,
} from "@/lib/youtube";

const FetchTracksSchema = z.object({
  sources: z
    .array(
      z.object({
        id: z.string().min(1).max(200),
        title: z.string().min(1).max(300),
      })
    )
    .min(1)
    .max(10),
});

export async function GET(request: NextRequest) {
  const session = await getValidYouTubeSession();
  if (!session) {
    return NextResponse.json(
      { error: "YouTube 계정이 연결되어 있지 않습니다." },
      { status: 401 }
    );
  }

  try {
    enforceRateLimit(request.headers, "library");
    const playlists = await listUserYouTubePlaylists(session.accessToken);
    return NextResponse.json({ playlists });
  } catch (err) {
    return apiErrorResponse(
      err,
      "/api/youtube/library",
      "YouTube 라이브러리를 불러오지 못했습니다."
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getValidYouTubeSession();
  if (!session) {
    return NextResponse.json(
      { error: "YouTube 계정이 연결되어 있지 않습니다." },
      { status: 401 }
    );
  }

  try {
    enforceRateLimit(request.headers, "library");
    const body = await readJsonBody(request);
    const parsed = FetchTracksSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "선택한 플레이리스트 정보가 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const result = await fetchYouTubePlaylistTracks({
      accessToken: session.accessToken,
      sources: parsed.data.sources,
      maxTotalTracks: 500,
    });

    return NextResponse.json(result);
  } catch (err) {
    return apiErrorResponse(
      err,
      "/api/youtube/library",
      "플레이리스트 곡을 불러오지 못했습니다."
    );
  }
}
