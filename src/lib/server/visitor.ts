import crypto from "node:crypto";
import { cookies } from "next/headers";
import { shouldUseSecureCookies } from "@/lib/server/deployment";

const VISITOR_COOKIE = "anitune_visitor";
const VISITOR_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const ONE_YEAR_SEC = 60 * 60 * 24 * 365;

/** 이미 받은 방문자 키만 읽는다. 없어도 새로 만들지 않는다. */
export async function peekVisitorKey(): Promise<string | null> {
  const existing = (await cookies()).get(VISITOR_COOKIE)?.value;
  return existing && VISITOR_ID_PATTERN.test(existing)
    ? `anon_${existing}`
    : null;
}

/**
 * 로그인하지 않은 방문자를 구분하는 무작위 ID. 추측할 수 없는 128비트 값이라
 * 쿠키를 가진 브라우저만 자기 보관함을 열 수 있다.
 * 쿠키를 새로 심을 수 있어야 하므로 응답을 보내기 전에 호출한다.
 */
export async function resolveVisitorKey(): Promise<string> {
  const existing = await peekVisitorKey();
  if (existing) return existing;

  const store = await cookies();
  const id = crypto.randomBytes(16).toString("base64url");
  store.set(VISITOR_COOKIE, id, {
    httpOnly: true,
    sameSite: "lax",
    secure: shouldUseSecureCookies(),
    path: "/",
    maxAge: ONE_YEAR_SEC,
  });
  return `anon_${id}`;
}
