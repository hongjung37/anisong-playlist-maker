import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

const status = (
  headers: Record<string, string>,
  path = "/api/playlist/generate"
) =>
  proxy(
    new NextRequest(`http://localhost:3000${path}`, {
      method: "POST",
      headers: { host: "localhost:3000", ...headers },
    })
  ).status;

beforeEach(() => {
  vi.stubEnv("ANITUNE_MODE", "local");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
});
afterEach(() => vi.unstubAllEnvs());

describe("다른 사이트가 보낸 요청", () => {
  it.each([
    ["같은 화면", { "sec-fetch-site": "same-origin" }, 200],
    ["주소창", { "sec-fetch-site": "none" }, 200],
    ["다른 사이트", { "sec-fetch-site": "cross-site" }, 403],
    ["localhost의 다른 포트", { "sec-fetch-site": "same-site" }, 403],
    ["예전 브라우저의 같은 화면", { origin: "http://localhost:3000" }, 200],
    ["예전 브라우저의 다른 사이트", { origin: "https://evil.example" }, 403],
    ["출처를 숨긴 화면", { origin: "null" }, 403],
    ["브라우저가 아닌 도구", {}, 200],
  ])("%s", (_name, headers, expected) => {
    expect(status(headers as Record<string, string>)).toBe(expected);
  });

  it("로그인에서 돌아오는 길과 상태 확인은 열어 둔다", () => {
    const cross = { "sec-fetch-site": "cross-site" };
    expect(status(cross, "/api/auth/youtube/callback")).toBe(200);
    expect(status(cross, "/api/auth/spotify/login")).toBe(200);
    expect(status(cross, "/api/health")).toBe(200);
    expect(status(cross, "/api/auth/youtube/logout")).toBe(403);
  });

  it("프록시가 Host를 바꿔도 실제 주소와 견준다", () => {
    vi.stubEnv("ANITUNE_MODE", "public");
    const headers = { host: "app:3000", origin: "https://anitune.example" };
    expect(status(headers)).toBe(403);
    expect(
      status({ ...headers, "x-forwarded-host": "anitune.example" })
    ).toBe(200);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://anitune.example");
    expect(status(headers)).toBe(200);
  });
});

describe("로컬 모드의 접속 주소", () => {
  it.each([
    ["localhost:3000", 200],
    ["127.0.0.1:3000", 200],
    ["[::1]:3000", 200],
    ["192.168.0.10:3000", 200],
    ["my-pc:3000", 200],
    ["my-pc.local:3000", 200],
    ["rebind.evil.example:3000", 403],
  ])("%s", (host, expected) => {
    expect(status({ host, "sec-fetch-site": "same-origin" })).toBe(expected);
  });

  it("직접 적어 둔 도메인과 공개 모드는 막지 않는다", () => {
    const headers = { host: "music.example" };
    expect(status(headers)).toBe(403);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://music.example");
    expect(status(headers)).toBe(200);
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "");
    vi.stubEnv("ANITUNE_MODE", "public");
    expect(status(headers)).toBe(200);
  });
});
