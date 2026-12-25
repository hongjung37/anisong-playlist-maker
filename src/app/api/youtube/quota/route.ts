import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isPublicDeployment } from "@/lib/server/deployment";
import { apiErrorResponse } from "@/lib/server/errors";
import { readJsonBody } from "@/lib/server/request";
import {
  getYouTubeDailyQuota,
  getYouTubeQuotaStatus,
  setManualYouTubeQuotaUsed,
} from "@/lib/youtube-quota";

export async function GET() {
  const status = await getYouTubeQuotaStatus();
  return NextResponse.json(status);
}

const PatchSchema = z.object({
  usedUnits: z.number().min(0).optional(),
  remainingUnits: z.number().min(0).optional(),
});

export async function PATCH(request: NextRequest) {
  try {
    // 할당량은 서버 전체가 함께 쓰는 값이라 방문자가 바꿀 수 없다.
    if (isPublicDeployment()) {
      return NextResponse.json(
        { error: "할당량 보정은 로컬 모드에서만 사용할 수 있습니다." },
        { status: 403 }
      );
    }
    const body = await readJsonBody(request);
    const parsed = PatchSchema.safeParse(body);
    const dailyQuota = getYouTubeDailyQuota();
    if (
      !parsed.success ||
      Math.max(parsed.data.usedUnits ?? 0, parsed.data.remainingUnits ?? 0) >
        dailyQuota
    ) {
      return NextResponse.json(
        {
          error: `유효한 유닛 값을 입력해 주세요 (0 ~ ${dailyQuota.toLocaleString("ko-KR")}).`,
        },
        { status: 400 }
      );
    }

    const used =
      parsed.data.usedUnits !== undefined
        ? parsed.data.usedUnits
        : parsed.data.remainingUnits !== undefined
          ? dailyQuota - parsed.data.remainingUnits
          : null;

    if (used === null) {
      return NextResponse.json(
        { error: "usedUnits 또는 remainingUnits가 필요합니다." },
        { status: 400 }
      );
    }

    const updated = await setManualYouTubeQuotaUsed(used);
    return NextResponse.json(updated);
  } catch (err) {
    return apiErrorResponse(
      err,
      "PATCH /api/youtube/quota",
      "할당량 보정 저장 중 오류가 발생했습니다."
    );
  }
}
