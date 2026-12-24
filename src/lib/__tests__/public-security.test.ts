import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { GET as youtubeCallback } from "@/app/api/auth/youtube/callback/route";
import { POST as generate } from "@/app/api/playlist/generate/route";
import { POST as resolveVideos } from "@/app/api/youtube/resolve/route";
import { getShareImage } from "@/lib/card/share-image";
import { renderSetlistCard } from "@/lib/card/render";
import { createOAuthState, encryptPayload } from "@/lib/oauth";
import { resolveUserAccountKey } from "@/lib/profile-store";
import { requestGeminiJson } from "@/lib/server/gemini";
import {
  enforceDailyAiLimit,
  enforceRateLimit,
  getClientAddress,
} from "@/lib/server/rate-limit";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { createYouTubePlaylist } from "@/lib/youtube";
import {
  lookupCachedYouTubeMatch,
  saveCachedYouTubeMatch,
} from "@/lib/youtube-cache";
import { getYouTubeQuotaStatus } from "@/lib/youtube-quota";
import { makePlaylist, makeTrack } from "./helpers";

let jar = new Map<string, string>();

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));
vi.mock("@/lib/card/render", () => ({ renderSetlistCard: vi.fn() }));

const from = (ip: string) => new Headers({ "x-forwarded-for": ip });
const post = (body: unknown, ip = "1.1.1.1") =>
  new NextRequest("http://localhost:3000/api/test", {
    method: "POST",
    headers: from(ip),
    body: JSON.stringify(body),
  });

interface FakeVideo {
  id: string;
  title: string;
  channel?: string;
}
/** 검색에는 주어진 영상을 돌려주고, 검색 횟수를 센다. */
function stubYouTube(search: (query: string) => FakeVideo[]) {
  const calls = { search: 0 };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (!url.pathname.endsWith("/search")) {
        return Response.json({ id: "PL1", items: [] });
      }
      calls.search += 1;
      return Response.json({
        items: search(url.searchParams.get("q") ?? "").map((video) => ({
          id: { videoId: video.id },
          snippet: { title: video.title, channelTitle: video.channel ?? "" },
        })),
      });
    })
  );
  return calls;
}

const setUsedUnits = async (usedUnits: number) => {
  const { ptDate } = await getYouTubeQuotaStatus();
  await getRepositories().youtubeQuota.update(SINGLETON_KEY, () => ({
    ptDate,
    usedUnits,
    exhausted: false,
    searchCalls: 0,
    writeCalls: 0,
    readCalls: 0,
    cacheHits: 0,
    updatedAt: "",
  }));
};

beforeEach(async () => {
  jar = new Map();
  Object.assign(globalThis, {
    __anituneRateLimiter: undefined,
    __anituneServiceLimiter: undefined,
  });
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.stubEnv("ANITUNE_MODE", "public");
  vi.stubEnv("AUTH_COOKIE_SECRET", "x".repeat(40));
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("YOUTUBE_API_KEY", "k");
  vi.stubEnv("YOUTUBE_DAILY_QUOTA", "");
  vi.stubEnv("TRUSTED_PROXY_HOPS", "");
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await getRepositories().youtubeCache.delete(SINGLETON_KEY);
  await setUsedUnits(0);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("유튜브 로그인 계정 구분", () => {
  const login = async (channel: () => Response) => {
    jar = new Map();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) =>
        String(input).includes("oauth2")
          ? Response.json({ access_token: "t" })
          : channel()
      )
    );
    const state = await createOAuthState("youtube", {
      origin: "http://localhost:3000",
    });
    const res = await youtubeCallback(
      new NextRequest(
        `http://localhost:3000/api/auth/youtube/callback?code=c&state=${encodeURIComponent(state)}`
      )
    );
    return {
      location: res.headers.get("location") ?? "",
      accountKey: await resolveUserAccountKey(),
    };
  };
  const noChannel = () => Response.json({ items: [] });
  const quotaExceeded = () => new Response("{}", { status: 403 });

  it("채널을 확인하지 못하면 연결하지 않아 보관함이 섞이지 않는다", async () => {
    const first = await login(noChannel);
    const second = await login(quotaExceeded);
    for (const result of [first, second]) {
      expect(result.location).toContain("auth_error=youtube_channel_unavailable");
      expect(result.accountKey).toMatch(/^anon_/);
    }
    expect(first.accountKey).not.toBe(second.accountKey);
  });

  it("채널이 있으면 그 채널로 연결한다", async () => {
    const result = await login(() =>
      Response.json({ items: [{ id: "UC1", snippet: { title: "채널" } }] })
    );
    expect(result.location).toContain("connected=youtube");
    expect(result.accountKey).toBe("yt_UC1");
  });

  it("예전에 발급한 이름뿐인 세션도 공용 보관함을 열지 못한다", async () => {
    jar.set(
      "anitune_yt_session",
      encryptPayload({
        accessToken: "t",
        expiresAt: Date.now() + 3_600_000,
        displayName: "YouTube 계정",
      })
    );
    expect(await resolveUserAccountKey()).toMatch(/^anon_/);
    // 혼자 쓰는 로컬 모드에서는 쓰던 보관함을 그대로 연다.
    vi.stubEnv("ANITUNE_MODE", "local");
    expect(await resolveUserAccountKey()).toMatch(/^yt_[0-9a-f]{12}$/);
  });
});

describe("공용 영상 캐시 보호", () => {
  const song = {
    id: "s1",
    title: "本物の歌",
    titleRomaji: "Honmono no Uta",
    artist: "本物歌手",
    artistRomaji: "Honmono Kashu",
  };
  const cachedId = async () =>
    (await lookupCachedYouTubeMatch(song))?.videoId ?? null;

  it("다른 영상 찾기는 공용 영상을 바꾸지 않는다", async () => {
    await saveCachedYouTubeMatch(song, { videoId: "goodvideo01" });
    stubYouTube(() => [{ id: "othervideo1", title: "本物の歌 本物歌手" }]);
    const res = await resolveVideos(
      post({ tracks: [song], excludeVideoIds: ["goodvideo01"] })
    );
    expect((await res.json()).resolved.s1.youtubeVideoId).toBe("othervideo1");
    expect(await cachedId()).toBe("goodvideo01");
  });

  it("다른 곡의 이름을 함께 보내도 그 곡에 영상을 심지 못한다", async () => {
    stubYouTube(() => [{ id: "badvideo001", title: "attack clip 本物の歌" }]);
    const res = await resolveVideos(
      post({
        tracks: [
          {
            id: "a",
            title: "attack clip",
            titleRomaji: song.title,
            artist: "attacker",
            artistRomaji: song.artist,
          },
        ],
      })
    );
    expect((await res.json()).resolved.a.youtubeVideoId).toBe("badvideo001");
    expect(await cachedId()).toBeNull();
  });

  it("곡명이 나오는 영상은 저장해 다음 검색을 아낀다", async () => {
    const calls = stubYouTube(() => [
      { id: "goodvideo01", title: "本物の歌", channel: "本物歌手" },
      { id: "goodvideo02", title: "本物の歌 MV", channel: "本物歌手" },
    ]);
    await resolveVideos(post({ tracks: [song] }));
    await resolveVideos(post({ tracks: [song] }));
    expect(await cachedId()).toBe("goodvideo01");
    expect(calls.search).toBe(1);
  });
});

describe("유튜브 할당량 보호", () => {
  const missing = (round: number) => ({
    tracks: Array.from({ length: 5 }, (_, i) => ({
      id: `m${i}`,
      title: `없는 곡 ${round}-${i}`,
      titleRomaji: `missing ${round}-${i}`,
      artist: `없는 가수 ${i}`,
      animeTitleJapanese: "架空作品",
      animeTitleRomaji: "Kakuu",
    })),
  });

  it("한 방문자는 하루 할당량의 40%까지만 검색한다", async () => {
    const calls = stubYouTube(() => []);
    const statuses: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      statuses.push((await resolveVideos(post(missing(round)))).status);
    }
    expect(calls.search).toBe(40);
    expect(statuses.at(-1)).toBe(429);
    expect((await resolveVideos(post(missing(9), "2.2.2.2"))).status).toBe(200);
  });

  it("검색이 로그인과 저장에 쓸 몫까지 쓰지 않는다", async () => {
    const calls = stubYouTube(() => []);
    await setUsedUnits(8_000);
    expect((await resolveVideos(post(missing(0)))).status).toBe(429);
    expect(calls.search).toBe(0);

    vi.stubEnv("YOUTUBE_DAILY_QUOTA", "100000");
    expect((await resolveVideos(post(missing(0)))).status).toBe(200);
    expect(calls.search).toBeGreaterThan(0);
  });

  it("로컬 모드에서는 막지 않는다", async () => {
    vi.stubEnv("ANITUNE_MODE", "local");
    stubYouTube(() => []);
    await setUsedUnits(9_000);
    expect((await resolveVideos(post(missing(0)))).status).toBe(200);
  });

  it("저장할 때 검색 한도에 걸려도 아는 영상은 저장한다", async () => {
    stubYouTube(() => []);
    const { YouTubeApiError } = await import("@/lib/youtube");
    const { results } = await createYouTubePlaylist({
      accessToken: "t",
      title: "셋리",
      description: "",
      privacyStatus: "private",
      tracks: [
        makeTrack({ id: "known", youtubeVideoId: "goodvideo01" }),
        makeTrack({ id: "unknown", title: "모르는 곡" }),
      ],
      beforeSearch: async () => {
        throw new YouTubeApiError(429, "한도");
      },
    });
    expect(results.map((r) => [r.status, r.reason])).toEqual([
      ["added", undefined],
      ["not_found", "한도"],
    ]);
  });
});

describe("하루 AI 한도", () => {
  beforeEach(() => vi.stubEnv("ANITUNE_DAILY_AI_LIMIT", "3"));

  it("형식이 틀린 요청은 한도를 깎지 않는다", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    for (let i = 0; i < 6; i += 1) {
      const res = await generate(post({ trackCount: "bad" }, `3.3.3.${i}`));
      expect(res.status).toBe(400);
    }
    expect(enforceDailyAiLimit).not.toThrow();
  });

  it("한도를 다 쓰면 Gemini를 부르지 않는다", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (let i = 0; i < 3; i += 1) enforceDailyAiLimit();
    await expect(
      requestGeminiJson({
        apiKey: "k",
        systemInstruction: "",
        input: "",
        jsonSchema: {},
        validator: z.any(),
      })
    ).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("방문자가 아무리 많아도 다시 0부터 세지 않는다", () => {
    for (let i = 0; i < 3; i += 1) enforceDailyAiLimit();
    for (let i = 0; i < 20_001; i += 1) {
      enforceRateLimit(from(`10.${i >> 16}.${(i >> 8) & 255}.${i & 255}`), "write");
    }
    expect(enforceDailyAiLimit).toThrow();
  });
});

describe("방문자 주소", () => {
  it.each([
    ["2001:db8:1:2::1", "2001:db8:1:2::/64"],
    ["2001:0DB8:1:2:ffff::9", "2001:db8:1:2::/64"],
    ["[2001:db8:1:2::1]:443", "2001:db8:1:2::/64"],
    ["2001:db8:1:3::1", "2001:db8:1:3::/64"],
    ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ["::1", "0:0:0:0::/64"],
    ["::ffff:1.2.3.4", "1.2.3.4"],
    ["1.2.3.4:5678", "1.2.3.4"],
    ["1.2.3.4", "1.2.3.4"],
    ["이상한 값", "이상한 값"],
  ])("%s를 %s로 센다", (raw, expected) => {
    // 헤더에는 한글을 넣을 수 없어 get만 흉내 낸다.
    const headers = { get: () => raw } as unknown as Headers;
    expect(getClientAddress(headers)).toBe(expected);
  });

  it("프록시가 없다고 적으면 헤더를 바꿔도 한도를 피하지 못한다", () => {
    vi.stubEnv("TRUSTED_PROXY_HOPS", "0");
    const attempt = (i: number) => () =>
      enforceRateLimit(from(`9.9.9.${i}`), "generate");
    for (let i = 0; i < 12; i += 1) attempt(i)();
    expect(attempt(13)).toThrow();
  });
});

describe("공유 미리보기 이미지", () => {
  const playlist = makePlaylist([makeTrack()]);
  const stubRender = (maxAge: number) =>
    vi.mocked(renderSetlistCard).mockReset().mockImplementation(
      async () =>
        new Response("png", {
          headers: { "Cache-Control": `public, max-age=${maxAge}, s-maxage=9` },
        }) as Awaited<ReturnType<typeof renderSetlistCard>>
    );

  it("같은 공유본은 동시에 요청해도 한 번만 그린다", async () => {
    const render = stubRender(3600);
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => getShareImage("same", playlist))
    );
    expect(await Promise.all(responses.map((r) => r.text()))).toEqual(
      Array(10).fill("png")
    );
    expect(responses[0].headers.get("cache-control")).toContain("max-age=3600");
    expect(render).toHaveBeenCalledTimes(1);
  });

  it("커버가 빠진 그림은 기한이 지나면, 실패한 그림은 바로 다시 그린다", async () => {
    const render = stubRender(60);
    await getShareImage("partial", playlist);
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 61_000);
    await getShareImage("partial", playlist);
    expect(render).toHaveBeenCalledTimes(2);

    render.mockRejectedValueOnce(new Error("실패"));
    await expect(getShareImage("broken", playlist)).rejects.toThrow("실패");
    expect((await getShareImage("broken", playlist)).status).toBe(200);
  });
});
