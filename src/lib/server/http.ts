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
