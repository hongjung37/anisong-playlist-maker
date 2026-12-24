import { NextResponse } from "next/server";

/** 메시지를 사용자에게 그대로 보여 줘도 되는 오류. */
export class PublicError extends Error {
  readonly status: number;
  readonly retryAfterSec?: number;

  constructor(
    message: string,
    options: { status?: number; retryAfterSec?: number; cause?: unknown } = {}
  ) {
    super(message, { cause: options.cause });
    this.name = "PublicError";
    this.status = options.status ?? 500;
    this.retryAfterSec = options.retryAfterSec;
  }
}

/** 외부 API 응답 본문이나 검증 상세가 화면에 새어 나가지 않게 한다. */
export function toPublicMessage(err: unknown, fallback: string): string {
  return err instanceof PublicError ? err.message : fallback;
}

export function apiErrorResponse(
  err: unknown,
  tag: string,
  fallback: string
): NextResponse {
  if (err instanceof PublicError) {
    if (err.status >= 500)
      console.error(`[${tag}]`, err.message, err.cause ?? "");
    return NextResponse.json(
      { error: err.message },
      {
        status: err.status,
        ...(err.retryAfterSec
          ? { headers: { "Retry-After": String(err.retryAfterSec) } }
          : {}),
      }
    );
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: fallback }, { status: 500 });
}
