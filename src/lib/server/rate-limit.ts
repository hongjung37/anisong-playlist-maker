import { isIP } from "node:net";
import { isPublicDeployment } from "@/lib/server/deployment";
import { PublicError } from "@/lib/server/errors";

export interface RateLimitRule {
  name: string;
  limit: number;
  windowMs: number;
  /**
   * 정해진 시각에 한도가 통째로 되살아난다. 값은 UTC보다 앞선 시간이다.
   * 없으면 직전 창의 횟수를 함께 세는 슬라이딩 윈도를 쓴다.
   */
  resetsAtMidnightOffsetMs?: number;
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
  // AniList는 서버 전체에 분당 90회까지 답한다. 한 사람이 다 쓰지 못하게 한다.
  search: { name: "search", limit: 30, windowMs: MINUTE },
  write: { name: "write", limit: 240, windowMs: 10 * MINUTE },
  read: { name: "read", limit: 600, windowMs: 10 * MINUTE },
  /** 쿠키를 지우며 보관함 파일을 계속 새로 만드는 것을 막는다. */
  newVisitor: { name: "new-visitor", limit: 30, windowMs: HOUR },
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
    now = Date.now(),
    cost = 1,
    /** 쓸 수 있는지만 보고 세지 않는다. */
    checkOnly = false
  ): { allowed: boolean; retryAfterSec: number } {
    const key = `${rule.name}:${subject}`;
    const offset = rule.resetsAtMidnightOffsetMs ?? 0;
    const windowStart =
      Math.floor((now + offset) / rule.windowMs) * rule.windowMs - offset;
    const isSliding = rule.resetsAtMidnightOffsetMs === undefined;
    let bucket = this.buckets.get(key);

    if (!bucket || bucket.windowStart !== windowStart) {
      const isAdjacent = bucket?.windowStart === windowStart - rule.windowMs;
      bucket = {
        windowStart,
        count: 0,
        previousCount: isSliding && isAdjacent && bucket ? bucket.count : 0,
      };
      this.buckets.delete(key);
      this.buckets.set(key, bucket);
      this.evict();
    }

    const elapsed = (now - windowStart) / rule.windowMs;
    const estimated = bucket.count + bucket.previousCount * (1 - elapsed);
    if (estimated + cost - 1 >= rule.limit) {
      return {
        allowed: false,
        retryAfterSec: Math.max(
          1,
          Math.ceil((windowStart + rule.windowMs - now) / 1000)
        ),
      };
    }
    if (!checkOnly) bucket.count += cost;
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
  __anituneServiceLimiter?: MemoryRateLimiter;
};

function getLimiter(): MemoryRateLimiter {
  globalLimiter.__anituneRateLimiter ??= new MemoryRateLimiter();
  return globalLimiter.__anituneRateLimiter;
}

/**
 * 서비스 전체 상한은 따로 센다. 방문자 기록과 섞어 두면 방문자가 많을 때 오래된
 * 항목으로 밀려나 하루 상한이 0부터 다시 시작한다.
 */
function getServiceLimiter(): MemoryRateLimiter {
  globalLimiter.__anituneServiceLimiter ??= new MemoryRateLimiter();
  return globalLimiter.__anituneServiceLimiter;
}

/** 신뢰하는 앞단 프록시 수. 0이면 X-Forwarded-For를 아예 믿지 않는다. */
function getTrustedProxyHops(): number {
  const raw = process.env.TRUSTED_PROXY_HOPS?.trim();
  const parsed = raw ? Number(raw) : 1;
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : 1;
}

/**
 * 같은 회선이면 같은 값이 되도록 주소를 정리한다. IPv6는 한 사람이 /64를 통째로
 * 받아 주소를 얼마든지 바꿀 수 있으므로 앞 64비트만 남긴다.
 */
function toNetworkKey(raw: string): string {
  const address = raw
    .replace(/^\[(.+)\](?::\d+)?$/, "$1")
    .replace(/^(\d+(?:\.\d+){3}):\d+$/, "$1")
    .replace(/%.*$/, "");
  if (isIP(address) !== 6) return address;

  // URL 파서가 0을 줄이고 IPv4 표기를 16진수로 바꿔 표기를 하나로 맞춘다.
  const canonical = new URL(`http://[${address}]`).hostname.slice(1, -1);
  const [head, tail] = canonical.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const groups = [
    ...left,
    ...Array<string>(8 - left.length - right.length).fill("0"),
    ...right,
  ];
  const isMappedIpv4 =
    groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff";
  if (isMappedIpv4) {
    return groups
      .slice(6)
      .flatMap((group) => {
        const value = parseInt(group, 16);
        return [value >> 8, value & 255];
      })
      .join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * 앞단 프록시가 붙인 X-Forwarded-For에서 방문자 주소를 고른다.
 * 왼쪽 값은 방문자가 마음대로 써 넣을 수 있으므로, 신뢰하는 프록시 수만큼
 * 오른쪽에서 센다. 프록시가 없으면 믿을 주소가 없어 모두를 한 방문자로 센다.
 */
export function getClientAddress(headers: Headers): string {
  const hops = getTrustedProxyHops();
  if (hops === 0) return "unknown";
  const chain = (headers.get("x-forwarded-for") ?? "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (chain.length === 0) return "unknown";
  return toNetworkKey(chain[Math.max(0, chain.length - hops)]);
}

/** 계정을 함께 주면 주소를 바꿔 가며 쓰는 계정도 같은 한도에 걸린다. */
export function consumeVisitorLimit(
  headers: Headers,
  rule: RateLimitRule,
  options: { cost?: number; accountKey?: string } = {}
): { allowed: boolean; retryAfterSec: number } {
  const limiter = getLimiter();
  const now = Date.now();
  const address = getClientAddress(headers);
  if (options.accountKey) {
    const account = `account:${options.accountKey}`;
    // 한쪽에서 막힌 요청이 다른 쪽 한도를 깎으면, 같은 회선의 다른 사람이 손해 본다.
    const byAddress = limiter.consume(rule, address, now, options.cost, true);
    if (!byAddress.allowed) return byAddress;
    const byAccount = limiter.consume(rule, account, now, options.cost);
    if (!byAccount.allowed) return byAccount;
  }
  return limiter.consume(rule, address, now, options.cost);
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

  const result = consumeVisitorLimit(headers, RATE_LIMITS[name]);
  if (!result.allowed) {
    throw new PublicError(
      `요청이 너무 잦습니다. 약 ${formatWait(result.retryAfterSec)} 뒤에 다시 시도해 주세요.`,
      { status: 429, retryAfterSec: result.retryAfterSec }
    );
  }
}

/** 한 방문자가 하루 AI 상한에서 쓸 수 있는 몫 */
const VISITOR_AI_SHARE = 0.2;

/** 한 사람이 서비스 전체의 하루 상한을 혼자 다 쓰지 못하게 한다. */
export function enforceVisitorAiLimit(headers: Headers): void {
  if (!isPublicDeployment()) return;

  const visitor = consumeVisitorLimit(headers, {
    name: "ai-daily",
    limit: Math.max(1, Math.floor(getDailyAiLimit() * VISITOR_AI_SHARE)),
    windowMs: 24 * HOUR,
    resetsAtMidnightOffsetMs: 9 * HOUR,
  });
  if (!visitor.allowed) {
    throw new PublicError(
      "오늘 쓸 수 있는 AI 선곡을 모두 썼습니다. 내일 다시 만들 수 있습니다.",
      { status: 429, retryAfterSec: visitor.retryAfterSec }
    );
  }
}

/**
 * 한 사람이 아니라 서비스 전체의 하루 Gemini 비용을 막는 상한. 잘못된 요청이
 * 상한을 깎지 않도록 Gemini를 부르기 직전에만 센다.
 */
export function enforceDailyAiLimit(): void {
  if (!isPublicDeployment()) return;

  const daily = getServiceLimiter().consume(
    {
      name: "ai-daily",
      limit: getDailyAiLimit(),
      windowMs: 24 * HOUR,
      // "내일 다시 만들 수 있습니다"라는 안내대로 한국 시간 자정에 풀린다.
      resetsAtMidnightOffsetMs: 9 * HOUR,
    },
    "all"
  );
  if (!daily.allowed) {
    throw new PublicError(
      "오늘 준비된 AI 선곡이 모두 사용되었습니다. 내일 다시 만들 수 있습니다.",
      { status: 429, retryAfterSec: daily.retryAfterSec }
    );
  }
}
