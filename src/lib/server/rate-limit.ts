import { isPublicDeployment } from "@/lib/server/deployment";
import { PublicError } from "@/lib/server/errors";

export interface RateLimitRule {
  name: string;
  limit: number;
  windowMs: number;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** 비용이 큰 순서대로 빡빡하게 잡는다. 한도는 방문자(IP) 한 명 기준이다. */
export const RATE_LIMITS = {
  generate: { name: "generate", limit: 12, windowMs: HOUR },
  edit: { name: "edit", limit: 40, windowMs: HOUR },
  export: { name: "export", limit: 10, windowMs: HOUR },
  share: { name: "share", limit: 30, windowMs: HOUR },
  card: { name: "card", limit: 60, windowMs: 10 * MINUTE },
  resolve: { name: "resolve", limit: 120, windowMs: HOUR },
  library: { name: "library", limit: 30, windowMs: HOUR },
  search: { name: "search", limit: 60, windowMs: MINUTE },
  write: { name: "write", limit: 240, windowMs: 10 * MINUTE },
} satisfies Record<string, RateLimitRule>;

export type RateLimitName = keyof typeof RATE_LIMITS;

interface Bucket {
  /** 현재 창의 시작 시각과 횟수, 직전 창의 횟수로 슬라이딩 윈도를 근사한다. */
  windowStart: number;
  count: number;
  previousCount: number;
}

const MAX_BUCKETS = 20_000;

/**
 * 프로세스 메모리에 두는 제한기. 인스턴스가 여러 개면 한도가 인스턴스 수만큼
 * 늘어난다. 그때는 같은 consume 시그니처로 Redis 구현을 끼운다.
 */
export class MemoryRateLimiter {
  private readonly buckets = new Map<string, Bucket>();

  consume(
    rule: RateLimitRule,
    subject: string,
    now = Date.now()
  ): { allowed: boolean; retryAfterSec: number } {
    const key = `${rule.name}:${subject}`;
    const windowStart = Math.floor(now / rule.windowMs) * rule.windowMs;
    let bucket = this.buckets.get(key);

    if (!bucket || bucket.windowStart !== windowStart) {
      const isAdjacent = bucket?.windowStart === windowStart - rule.windowMs;
      bucket = {
        windowStart,
        count: 0,
        previousCount: isAdjacent && bucket ? bucket.count : 0,
      };
      this.buckets.delete(key);
      this.buckets.set(key, bucket);
      this.evict();
    }

    const elapsed = (now - windowStart) / rule.windowMs;
    const estimated = bucket.count + bucket.previousCount * (1 - elapsed);
    if (estimated >= rule.limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(
          1,
          Math.ceil((windowStart + rule.windowMs - now) / 1000)
        ),
      };
    }
    bucket.count += 1;
    return { allowed: true, retryAfterSec: 0 };
  }

  private evict() {
    while (this.buckets.size > MAX_BUCKETS) {
      const oldest = this.buckets.keys().next().value;
      if (oldest === undefined) return;
      this.buckets.delete(oldest);
    }
  }
}

const globalLimiter = globalThis as typeof globalThis & {
  __anituneRateLimiter?: MemoryRateLimiter;
};

function getLimiter(): MemoryRateLimiter {
  globalLimiter.__anituneRateLimiter ??= new MemoryRateLimiter();
  return globalLimiter.__anituneRateLimiter;
}

/**
 * 앞단 프록시가 붙인 X-Forwarded-For에서 방문자 주소를 고른다.
 * 왼쪽 값은 방문자가 마음대로 써 넣을 수 있으므로, 신뢰하는 프록시 수만큼
 * 오른쪽에서 센다.
 */
export function getClientAddress(headers: Headers): string {
  const hops = Math.max(1, Number(process.env.TRUSTED_PROXY_HOPS) || 1);
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length === 0) return "unknown";
  return chain[Math.max(0, chain.length - hops)];
}

function getDailyAiLimit(): number {
  const parsed = Number(process.env.ANITUNE_DAILY_AI_LIMIT);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 500;
}

function formatWait(seconds: number): string {
  if (seconds < 90) return `${seconds}초`;
  const minutes = Math.ceil(seconds / 60);
  return minutes < 90 ? `${minutes}분` : `${Math.ceil(minutes / 60)}시간`;
}

/** 공개 서버에서만 적용한다. 한도를 넘으면 429 PublicError를 던진다. */
export function enforceRateLimit(headers: Headers, name: RateLimitName): void {
  if (!isPublicDeployment()) return;

  const limiter = getLimiter();
  const result = limiter.consume(RATE_LIMITS[name], getClientAddress(headers));
  if (!result.allowed) {
    throw new PublicError(
      `요청이 너무 잦습니다. 약 ${formatWait(result.retryAfterSec)} 뒤에 다시 시도해 주세요.`,
      { status: 429, retryAfterSec: result.retryAfterSec }
    );
  }

  // 한 사람이 아니라 서비스 전체의 하루 Gemini 비용을 막는 상한.
  if ((name === "generate" || name === "edit") && process.env.GEMINI_API_KEY) {
    const daily = limiter.consume(
      { name: "ai-daily", limit: getDailyAiLimit(), windowMs: 24 * HOUR },
      "all"
    );
    if (!daily.allowed) {
      throw new PublicError(
        "오늘 준비된 AI 선곡이 모두 사용되었습니다. 내일 다시 만들 수 있습니다.",
        { status: 429, retryAfterSec: daily.retryAfterSec }
      );
    }
  }
}
