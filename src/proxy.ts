import { NextResponse, type NextRequest } from "next/server";
import { isTrustedHost, isUnwantedCrossSite } from "@/lib/server/request-origin";

/**
 * API는 이 앱의 화면만 부른다. 다른 사이트가 방문자의 브라우저를 시켜 AI와 유튜브
 * 할당량을 쓰거나 보관함을 바꾸지 못하게, 경로에 닿기 전에 돌려보낸다.
 */
export function proxy(request: NextRequest) {
  const reject = (error: string) =>
    NextResponse.json({ error }, { status: 403 });

  if (!isTrustedHost(request.headers)) {
    return reject(
      "이 주소로는 쓸 수 없습니다. NEXT_PUBLIC_APP_URL에 접속하는 주소를 넣고 다시 빌드해 주세요."
    );
  }
  if (isUnwantedCrossSite(request.headers, request.nextUrl.pathname)) {
    return reject("다른 사이트에서 보낸 요청은 받지 않습니다.");
  }
  return NextResponse.next();
}

export const config = { matcher: "/api/:path*" };
