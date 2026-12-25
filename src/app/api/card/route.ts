import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { renderSetlistCard } from "@/lib/card/render";
import { GeneratedPlaylistSchema } from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { toPublicPlaylist } from "@/lib/share";

const CardSchema = z.object({
  playlist: GeneratedPlaylistSchema,
  format: z.enum(["wide", "square", "story"]).default("wide"),
  theme: z.enum(["light", "dark"]).default("light"),
  includeCovers: z.boolean().default(true),
});

/** 셋리를 저장하거나 공개하지 않고 이미지만 만들어 돌려준다. */
export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "card");
    const parsed = CardSchema.safeParse(await readJsonBody(request));
    if (!parsed.success || parsed.data.playlist.tracks.length === 0) {
      return NextResponse.json(
        { error: "이미지로 만들 곡이 없습니다." },
        { status: 400 }
      );
    }

    const { playlist, ...options } = parsed.data;
    const image = await renderSetlistCard(toPublicPlaylist(playlist), options);
    // 본문을 여기서 다 만들어야 렌더링 오류를 JSON 오류로 돌려줄 수 있다.
    return new NextResponse(await image.arrayBuffer(), {
      headers: { "Content-Type": "image/png", "Cache-Control": "no-store" },
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/card",
      "이미지를 만들지 못했습니다. 다시 시도해 주세요."
    );
  }
}
