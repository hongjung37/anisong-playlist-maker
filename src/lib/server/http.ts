/** 토큰 요청이 실패한 이유. 토큰이나 비밀값은 담지 않고 오류 코드만 꺼낸다. */
export async function readOAuthError(res: Response | null): Promise<string> {
  if (!res) return "응답 없음";
  const body = (await res.json().catch(() => ({}))) as { error?: unknown };
  const code = typeof body?.error === "string" ? body.error : "";
  return `HTTP ${res.status}${code ? ` ${code}` : ""}`;
}

/**
 * 외부 API 호출. 상대 서버가 답하지 않을 때 요청이 끝없이 매달리지 않게 한다.
 * 연결 실패와 시간 초과는 null로 돌려주므로 호출자는 두 경우를 함께 처리한다.
 */
export async function fetchExternal(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12_000
): Promise<Response | null> {
  try {
    return await fetch(url, {
      cache: "no-store",
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    console.warn(
      `[fetch] ${new URL(url).host}:`,
      err instanceof Error ? err.message : err
    );
    return null;
  }
}
