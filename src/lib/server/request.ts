import type { NextRequest } from "next/server";
import { PublicError } from "@/lib/server/errors";

const DEFAULT_MAX_BYTES = 1_000_000;

/** 크기 상한을 지키면서 JSON 본문을 읽는다. */
export async function readJsonBody(
  request: NextRequest,
  maxBytes = DEFAULT_MAX_BYTES
): Promise<unknown> {
  const tooLarge = () =>
    new PublicError("요청 데이터가 너무 큽니다.", { status: 413 });
  if (Number(request.headers.get("content-length") ?? 0) > maxBytes) {
    throw tooLarge();
  }

  const reader = request.body?.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw tooLarge();
    }
    chunks.push(value);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (cause) {
    throw new PublicError("요청 형식이 올바르지 않습니다.", {
      status: 400,
      cause,
    });
  }
}
