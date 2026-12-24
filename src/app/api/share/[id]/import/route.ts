import { NextRequest, NextResponse } from "next/server";
import {
  resolveUserAccountKey,
  saveUserLastPlaylist,
} from "@/lib/profile-store";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getShare } from "@/lib/share";

/** 공유받은 셋리를 방문자의 보관함에 복사하고 작업 화면에 띄운다. */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    enforceRateLimit(request.headers, "write");
    const { id } = await params;
    const share = await getShare(id);
    if (!share) {
      return NextResponse.json(
        { error: "지워졌거나 없는 셋리입니다." },
        { status: 404 }
      );
    }

    const playlist = {
      ...share.playlist,
      // 보관함의 다른 셋리와 곡 ID가 겹치면 재생 상태가 섞인다.
      tracks: share.playlist.tracks.map((track) => ({
        ...track,
        id: `${share.id}-${track.id}`,
      })),
    };
    await saveUserLastPlaylist(playlist, {
      appendHistory: true,
      accountKey: await resolveUserAccountKey(),
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/share/[id]/import",
      "셋리를 가져오지 못했습니다."
    );
  }
}
