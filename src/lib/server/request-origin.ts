import { isIP } from "node:net";
import { isPublicDeployment } from "@/lib/server/deployment";

/** 로그인은 Google과 Spotify에서 돌아오고, 상태 확인은 외부 감시 도구가 부른다. */
const OPEN_PATHS = /^\/api\/(health|auth\/(youtube|spotify)\/(login|callback))$/;

function hostOf(url: string | null | undefined): string | null {
  try {
    return url ? new URL(url).host.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * 다른 사이트의 화면이 보낸 요청인지. 브라우저가 붙이는 Sec-Fetch-Site를 보고,
 * 없으면(예전 브라우저, HTTPS가 아닌 사설 주소) Origin을 접속 주소와 견준다.
 * localhost의 다른 포트는 same-site로 오므로 same-origin만 받는다.
 * 둘 다 없으면 브라우저가 아니라서 남의 쿠키를 실어 보낼 수 없다.
 */
export function isUnwantedCrossSite(
  headers: Headers,
  pathname: string
): boolean {
  if (OPEN_PATHS.test(pathname)) return false;

  const site = headers.get("sec-fetch-site");
  if (site) return site !== "same-origin" && site !== "none";

  const origin = headers.get("origin");
  if (!origin) return false;
  const ownHosts = [
    headers.get("host"),
    headers.get("x-forwarded-host"),
    hostOf(process.env.NEXT_PUBLIC_APP_URL?.trim()),
  ].map((host) => host?.toLowerCase());
  return !ownHosts.includes(hostOf(origin) ?? "null");
}

/**
 * 로컬 모드는 로그인 없이 보관함을 연다. 남의 도메인을 내 컴퓨터 주소로 돌려
 * 같은 출처인 척하는 공격(DNS rebinding)을 막으려고, 도메인으로 들어온 요청은
 * 직접 적어 둔 주소일 때만 받는다. IP와 점 없는 컴퓨터 이름은 위조할 수 없다.
 */
export function isTrustedHost(headers: Headers): boolean {
  if (isPublicDeployment()) return true;
  const host = hostOf(`http://${headers.get("host") ?? ""}`);
  if (!host) return true;
  if (host === hostOf(process.env.NEXT_PUBLIC_APP_URL?.trim())) return true;

  const name = host.replace(/:\d+$/, "");
  return (
    isIP(name.replace(/^\[|\]$/g, "")) !== 0 ||
    !name.includes(".") ||
    /\.(localhost|local)$/.test(name)
  );
}
