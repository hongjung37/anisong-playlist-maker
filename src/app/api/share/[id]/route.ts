import { NextRequest, NextResponse } from "next/server";
import { resolveUserAccountKey } from "@/lib/profile-store";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { deleteShare } from "@/lib/share";

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    enforceRateLimit(request.headers, "share");
    const { id } = await params;
    const deleted = await deleteShare(id, await resolveUserAccountKey());
    if (!deleted) {
      return NextResponse.json(
        { error: "이미 지워졌거나 지울 수 없는 링크입니다." },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(
      err,
      "DELETE /api/share/[id]",
      "공유 링크를 지우지 못했습니다."
    );
  }
}
