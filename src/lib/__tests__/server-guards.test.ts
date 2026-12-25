import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decryptPayload, encryptPayload } from "@/lib/oauth";
import {
  canIssueSessions,
  getDeploymentMode,
  shouldUseSecureCookies,
} from "@/lib/server/deployment";
import { apiErrorResponse, PublicError } from "@/lib/server/errors";
import {
  enforceRateLimit,
  getClientAddress,
  MemoryRateLimiter,
} from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { addWatchedAnime, readWatchedAnime } from "@/lib/watched-anime-store";
import { getNextResetKstLabel } from "@/lib/youtube-quota";

beforeEach(() => {
  vi.stubEnv("ANITUNE_MODE", "");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
  vi.stubEnv("VERCEL", "");
  vi.stubEnv("AUTH_COOKIE_SECRET", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("deployment mode", () => {
  it("is local on loopback and public on a real domain", () => {
    expect(getDeploymentMode()).toBe("local");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "http://127.0.0.1:3000");
    expect(getDeploymentMode()).toBe("local");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://anitune.example");
    expect(getDeploymentMode()).toBe("public");
    vi.stubEnv("ANITUNE_MODE", "local");
    expect(getDeploymentMode()).toBe("local");
  });

  it("refuses sessions signed with a weak secret in public", () => {
    const token = encryptPayload({ accountId: "victim" });
    expect(decryptPayload(token)).toEqual({ accountId: "victim" });

    vi.stubEnv("ANITUNE_MODE", "public");
    expect(canIssueSessions()).toBe(false);
    expect(decryptPayload(token)).toBeNull();
    vi.stubEnv("AUTH_COOKIE_SECRET", "replace-with-a-random-32-char-secret");
    expect(canIssueSessions()).toBe(false);
    vi.stubEnv("AUTH_COOKIE_SECRET", "x".repeat(40));
    expect(canIssueSessions()).toBe(true);
  });

  it.each([
    ["", "", false],
    ["http://localhost:3000", "", false],
    ["http://192.168.0.10:3000", "", false],
    ["https://anitune.example", "", true],
    ["", "public", true],
    ["http://localhost:3000", "public", true],
  ])("decides Secure cookies for %j in mode %j", (appUrl, mode, expected) => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", appUrl);
    vi.stubEnv("ANITUNE_MODE", mode);
    expect(shouldUseSecureCookies()).toBe(expected);
  });

  it("keeps watched-anime lists apart for public visitors", async () => {
    vi.stubEnv("ANITUNE_STORAGE", "memory");
    vi.stubEnv("ANITUNE_MODE", "public");
    await addWatchedAnime({ title: "프리렌" }, "anon_a");
    expect(await readWatchedAnime("anon_a")).toHaveLength(1);
    expect(await readWatchedAnime("anon_b")).toHaveLength(0);
  });
});

describe("rate limiting", () => {
  const rule = { name: "test", limit: 3, windowMs: 1000 };

  it("blocks past the limit and recovers later", () => {
    const limiter = new MemoryRateLimiter();
    const hit = (now: number, who = "a") =>
      limiter.consume(rule, who, now).allowed;
    expect([hit(0), hit(1), hit(2), hit(3)]).toEqual([true, true, true, false]);
    expect(hit(3, "b")).toBe(true);
    // 창이 막 바뀐 순간에 한도가 통째로 되살아나지 않는다.
    expect(hit(1001)).toBe(true);
    expect(hit(1002)).toBe(false);
    expect(hit(2500)).toBe(true);
  });

  it("restores a daily limit at once at midnight in Korea", () => {
    const limiter = new MemoryRateLimiter();
    const daily = {
      name: "daily",
      limit: 5,
      windowMs: 86_400_000,
      resetsAtMidnightOffsetMs: 9 * 3_600_000,
    };
    const burst = (at: string) =>
      Array.from({ length: 6 }, () =>
        limiter.consume(daily, "all", Date.parse(at))
      );
    const allowed = (at: string) => burst(at).filter((r) => r.allowed).length;

    expect(allowed("2026-01-14T12:00:00Z")).toBe(5);
    const [blocked] = burst("2026-01-14T14:59:00Z");
    expect(blocked).toEqual({ allowed: false, retryAfterSec: 60 });
    expect(allowed("2026-01-14T15:00:00Z")).toBe(5);
  });

  it("ignores spoofed entries on the left of X-Forwarded-For", () => {
    const headers = new Headers({ "x-forwarded-for": "6.6.6.6, 1.2.3.4" });
    expect(getClientAddress(headers)).toBe("1.2.3.4");
    vi.stubEnv("TRUSTED_PROXY_HOPS", "2");
    expect(getClientAddress(headers)).toBe("6.6.6.6");
    expect(getClientAddress(new Headers())).toBe("unknown");
  });

  it("applies only to public deployments", () => {
    const headers = new Headers({ "x-forwarded-for": "9.9.9.9" });
    const burst = () => {
      for (let i = 0; i < 13; i += 1) enforceRateLimit(headers, "generate");
    };
    expect(burst).not.toThrow();
    vi.stubEnv("ANITUNE_MODE", "public");
    expect(burst).toThrow(PublicError);
  });
});

describe("request and error handling", () => {
  const request = (body: string) =>
    new NextRequest("http://localhost/api", { method: "POST", body });

  it("rejects oversized and malformed bodies", async () => {
    await expect(readJsonBody(request('{"a":1}'))).resolves.toEqual({ a: 1 });
    await expect(readJsonBody(request("{"))).rejects.toMatchObject({
      status: 400,
    });
    await expect(
      readJsonBody(request(JSON.stringify("x".repeat(200))), 100)
    ).rejects.toMatchObject({ status: 413 });
  });

  it("never sends internal error text to the browser", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const internal = apiErrorResponse(
      new Error("key=AIza-secret"),
      "t",
      "실패"
    );
    expect(internal.status).toBe(500);
    expect(await internal.json()).toEqual({ error: "실패" });

    const visible = apiErrorResponse(
      new PublicError("잠시 뒤에", { status: 429, retryAfterSec: 30 }),
      "t",
      "실패"
    );
    expect(visible.headers.get("Retry-After")).toBe("30");
    expect(await visible.json()).toEqual({ error: "잠시 뒤에" });
  });
});

describe("quota reset label", () => {
  it("says today between midnight and the reset hour in Korea", () => {
    // 2026-01-15 00:30 KST. 태평양 자정은 한국 시간 17시다.
    expect(getNextResetKstLabel(new Date("2026-01-14T15:30:00Z"))).toBe(
      "오늘 17:00 KST 초기화"
    );
    expect(getNextResetKstLabel(new Date("2026-01-15T09:00:00Z"))).toBe(
      "내일 17:00 KST 초기화"
    );
  });
});
