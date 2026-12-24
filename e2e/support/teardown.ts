import { externalCalls } from "./fixtures";

/** 시험이 실제 서비스에 닿으려 했다면 다른 시험이 통과해도 실패로 본다. */
export default function checkExternalCalls() {
  for (const mode of ["local", "public"] as const) {
    const blocked = externalCalls(mode).filter((c) => c.kind === "blocked");
    if (blocked.length > 0) {
      const urls = Array.from(new Set(blocked.map((c) => c.url))).join("\n");
      throw new Error(`준비하지 않은 외부 요청이 있었습니다 (${mode}):\n${urls}`);
    }
  }
}
