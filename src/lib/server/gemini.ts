import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import { PublicError } from "@/lib/server/errors";

const MODEL = "gemini-3.8-flash";
// 실측으로 15곡에 약 60초가 걸린다. 25곡과 바쁜 시간대까지 여유를 둔다.
const TIMEOUT_MS = 180_000;

function errorStatus(err: unknown): number | undefined {
  if (typeof err !== "object" || err === null) return undefined;
  const { status, statusCode } = err as {
    status?: unknown;
    statusCode?: unknown;
  };
  const value = status ?? statusCode;
  return typeof value === "number" ? value : undefined;
}

function toGeminiError(err: unknown): PublicError {
  const status = errorStatus(err);
  if (status === 429) {
    return new PublicError(
      "AI 선곡 요청이 한꺼번에 몰렸습니다. 1분쯤 뒤에 다시 시도해 주세요.",
      { status: 503, cause: err }
    );
  }
  if (status === 400 || status === 401 || status === 403) {
    return new PublicError(
      "AI 선곡에 연결하지 못했습니다. GEMINI_API_KEY 설정을 확인해 주세요.",
      { status: 502, cause: err }
    );
  }
  return new PublicError(
    "AI가 제때 답하지 않았습니다. 같은 조건으로 다시 시도해 주세요.",
    { status: 502, cause: err }
  );
}

/**
 * JSON 스키마 응답을 받아 검증까지 마친 값을 돌려준다.
 * 형식이 어긋난 응답은 한 번만 다시 요청한다.
 */
export async function requestGeminiJson<T>(params: {
  apiKey: string;
  systemInstruction: string;
  input: string;
  jsonSchema: object;
  validator: z.ZodType<T>;
}): Promise<T> {
  const ai = new GoogleGenAI({ apiKey: params.apiKey });
  let lastProblem: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let text: string | undefined;
    try {
      const interaction = await ai.interactions.create(
        {
          model: MODEL,
          store: false,
          system_instruction: params.systemInstruction,
          input: params.input,
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: params.jsonSchema,
          },
        },
        { timeout_ms: TIMEOUT_MS }
      );
      text = interaction.output_text;
    } catch (err) {
      throw toGeminiError(err);
    }

    try {
      return params.validator.parse(JSON.parse(text ?? ""));
    } catch (err) {
      lastProblem = err;
      // 재시도도 호출 한 번이다. 사용량을 따질 수 있게 남긴다.
      console.warn(`[gemini] 형식에 맞지 않는 응답 (${attempt + 1}/2회)`);
    }
  }

  throw new PublicError(
    "AI가 셋리 형식에 맞지 않는 답을 보냈습니다. 다시 시도해 주세요.",
    { status: 502, cause: lastProblem }
  );
}
