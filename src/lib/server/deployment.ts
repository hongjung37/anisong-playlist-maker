/**
 * 배포 형태에 따라 달라지는 규칙을 한곳에서 판단한다.
 *
 * - local: 내 컴퓨터에서 혼자 쓰는 기본 모드. 기존 `.data` 파일을 그대로 쓴다.
 * - public: 여러 사람이 접속하는 서버. 방문자별 데이터 분리, 요청 제한,
 *   서버 전체에 영향을 주는 기능 차단이 켜진다.
 */
export type DeploymentMode = "local" | "public";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

export function isLoopbackUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith(".localhost");
  } catch {
    return false;
  }
}

export function getDeploymentMode(): DeploymentMode {
  const explicit = process.env.ANITUNE_MODE?.trim();
  if (explicit === "public" || explicit === "local") return explicit;

  // 모드 설정을 잊고 도메인만 붙인 경우에도 방문자 데이터가 섞이지 않게 한다.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (appUrl && !isLoopbackUrl(appUrl)) return "public";
  if (process.env.VERCEL) return "public";
  return "local";
}

export function isPublicDeployment(): boolean {
  return getDeploymentMode() === "public";
}

const PLACEHOLDER_SECRET = "replace-with-a-random-32-char-secret";

export function hasStrongCookieSecret(): boolean {
  const secret = process.env.AUTH_COOKIE_SECRET?.trim() ?? "";
  return secret.length >= 32 && secret !== PLACEHOLDER_SECRET;
}

/** 공개 서버에서 약한 비밀값으로 로그인 쿠키를 발급하면 세션을 위조할 수 있다. */
export function canIssueSessions(): boolean {
  return !isPublicDeployment() || hasStrongCookieSecret();
}
