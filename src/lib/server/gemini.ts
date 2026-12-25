import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import { createArrayItemReader } from "@/lib/json-stream";
import { PublicError } from "@/lib/server/errors";
import { enforceDailyAiLimit } from "@/lib/server/rate-limit";

const MODEL = "gemini-helium";
// 이 모델의 기본값은 high다. 비교 시험을 medium으로 했으므로 그대로 고정한다.
// 3.8 Flash에서는 생각을 건너뛴 셋리에 틀린 곡이 섞였으니 낮출 때는 곡도 확인한다.
const THINKING_LEVEL = "medium";
// 실측으로 15곡에 약 35초가 걸린다. 25곡과 바쁜 시간대까지 여유를 둔다.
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

/**
 * 스트리밍 도중의 오류는 HTTP 200 안에서 이벤트로 오고 상태 코드 대신
 * snake_case 코드만 담는다. 안내 문구가 갈리는 코드만 상태로 옮긴다.
 */
const STREAM_ERROR_STATUS = new Map<string, number>([
  ["authentication", 401],
  ["unauthorized", 401],
  ["permission_denied", 403],
  ["forbidden", 403],
  ["rate_limit_exceeded", 429],
  ["quota_exceeded", 429],
  ["too_many_requests", 429],
]);

function toStreamError(error?: { code?: string; message?: string }): Error {
  const code = error?.code ?? "";
  return Object.assign(new Error(error?.message ?? "Gemini stream error"), {
    code,
    status: STREAM_ERROR_STATUS.get(code),
  });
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

interface GeminiJsonParams<T> {
  apiKey: string;
  systemInstruction: string;
  input: string;
  jsonSchema: object;
  validator: z.ZodType<T>;
  /**
   * 지정하면 답을 스트리밍으로 받으면서, 최상위 배열 `arrayKey`에서 지금까지
   * 완성된 항목 전체를 넘긴다. 검증 전 값이고, 다시 요청하면 빈 배열부터 시작한다.
   */
  partial?: { arrayKey: string; onItems: (items: unknown[]) => void };
}

interface GeminiReply {
  text: string;
  outputTokens?: number;
  thoughtTokens?: number;
  /** 첫 글자가 올 때까지 걸린 시간. 스트리밍일 때만 있다. */
  firstTextMs?: number;
}

async function requestReply<T>(
  ai: GoogleGenAI,
  params: GeminiJsonParams<T>
): Promise<GeminiReply> {
  const startedAt = Date.now();
  const request = {
    model: MODEL,
    store: false,
    system_instruction: params.systemInstruction,
    input: params.input,
    generation_config: { thinking_level: THINKING_LEVEL } as const,
    response_format: {
      type: "text" as const,
      mime_type: "application/json" as const,
      schema: params.jsonSchema,
    },
  };

  if (!params.partial) {
    const interaction = await ai.interactions.create(request, {
      timeout_ms: TIMEOUT_MS,
    });
    return {
      text: interaction.output_text ?? "",
      outputTokens: interaction.usage?.total_output_tokens,
      thoughtTokens: interaction.usage?.total_thought_tokens,
    };
  }

  const { arrayKey, onItems } = params.partial;
  const readItems = createArrayItemReader(arrayKey);
  const items: unknown[] = [];
  const reply: GeminiReply = { text: "" };
  onItems([]);

  const events = await ai.interactions.create(
    { ...request, stream: true },
    { timeout_ms: TIMEOUT_MS }
  );
  for await (const event of events) {
    if (event.event_type === "error") {
      throw toStreamError(event.error);
    }
    if (event.event_type === "interaction.completed") {
      reply.outputTokens = event.interaction.usage?.total_output_tokens;
      reply.thoughtTokens = event.interaction.usage?.total_thought_tokens;
    }
    if (event.event_type !== "step.delta" || event.delta.type !== "text") {
      continue;
    }
    reply.firstTextMs ??= Date.now() - startedAt;
    reply.text += event.delta.text;
    const completed = readItems(event.delta.text);
    if (completed.length > 0) {
      items.push(...completed);
      onItems([...items]);
    }
  }
  return reply;
}

function seconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}초`;
}

/**
 * JSON 스키마 응답을 받아 검증까지 마친 값을 돌려준다.
 * 형식이 어긋난 응답은 한 번만 다시 요청한다.
 */
export async function requestGeminiJson<T>(
  params: GeminiJsonParams<T>
): Promise<T> {
  // SDK는 서버가 바쁘면 알아서 여러 번 다시 보낸다. 실제로 나간 횟수를 센다.
  let httpStatuses: Array<number | string> = [];
  const ai = new GoogleGenAI({
    apiKey: params.apiKey,
    httpOptions: {
      fetch: async (input, init) => {
        try {
          const res = await fetch(input, init);
          httpStatuses.push(res.status);
          return res;
        } catch (err) {
          httpStatuses.push("연결 실패");
          throw err;
        }
      },
    },
  });
  let lastProblem: unknown;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    // 형식이 틀려 다시 묻는 것도 비용이 드는 호출이다.
    enforceDailyAiLimit();
    const startedAt = Date.now();
    httpStatuses = [];
    const describeCall = () =>
      `${seconds(Date.now() - startedAt)} · HTTP ${httpStatuses.length}번 (${httpStatuses.join(", ")})`;

    let reply: GeminiReply;
    try {
      reply = await requestReply(ai, params);
    } catch (err) {
      console.warn(`[gemini] 실패 ${describeCall()}`);
      throw toGeminiError(err);
    }
    console.info(
      [
        `[gemini] ${describeCall()}`,
        reply.firstTextMs !== undefined &&
          `첫 글자 ${seconds(reply.firstTextMs)}`,
        `출력 ${reply.outputTokens ?? "?"}토큰`,
        `생각 ${reply.thoughtTokens ?? "?"}토큰`,
      ]
        .filter(Boolean)
        .join(" · ")
    );

    try {
      return params.validator.parse(JSON.parse(reply.text));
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
