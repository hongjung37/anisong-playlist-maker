import { connection, NextResponse } from "next/server";
import { canIssueSessions, getDeploymentMode } from "@/lib/server/deployment";
import { getRepositories } from "@/lib/storage";

/** 배포 직후와 모니터링에서 부르는 점검용 주소. 비밀값은 내보내지 않는다. */
export async function GET() {
  await connection();
  let storage: "ok" | "error" = "ok";
  try {
    const { users, shares } = getRepositories();
    await Promise.all([users.assertWritable(), shares.assertWritable()]);
    await users.listKeys();
  } catch (err) {
    console.error("[GET /api/health] storage:", err);
    storage = "error";
  }

  const sessions = canIssueSessions() ? "ok" : "weak-secret";
  const ok = storage === "ok" && sessions === "ok";
  return NextResponse.json(
    { ok, mode: getDeploymentMode(), storage, sessions },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
