import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getAppOrigin } from "@/lib/oauth";
import { readUserData, resolveUserAccountKey } from "@/lib/profile-store";
import { GeneratedPlaylistSchema } from "@/lib/schemas";
import { isLoopbackUrl } from "@/lib/server/deployment";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { createShare } from "@/lib/share";
import type { ShareLinkResponse } from "@/types/playlist";

const CreateShareSchema = z.object({ playlist: GeneratedPlaylistSchema });

/** 내가 만든 링크 목록 */
export async function GET(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "read");
    const { shares } = await readUserData();
    return NextResponse.json({ shares: shares ?? [] });
  } catch (err) {
    return apiErrorResponse(
      err,
      "GET /api/share",
      "만든 링크를 불러오지 못했습니다."
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "share");
    const parsed = CreateShareSchema.safeParse(await readJsonBody(request));
    if (!parsed.success) {
      return NextResponse.json(
        { error: "공유할 셋리 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const share = await createShare(
      parsed.data.playlist,
      await resolveUserAccountKey()
    );
    const url = `${getAppOrigin(request)}/s/${share.id}`;
    return NextResponse.json({
      id: share.id,
      url,
      createdAt: share.createdAt,
      reachable: !isLoopbackUrl(url),
    } satisfies ShareLinkResponse);
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/share",
      "공유 링크를 만들지 못했습니다."
    );
  }
}
