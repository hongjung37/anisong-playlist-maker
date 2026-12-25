import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { POST as exportSpotify } from "@/app/api/export/spotify/route";
import { POST as exportYouTube } from "@/app/api/export/youtube/route";
import { POST as readLibrary } from "@/app/api/youtube/library/route";
import { GET as getState } from "@/app/api/user/state/route";
import { GET as getWatched } from "@/app/api/user/watched-anime/route";
import { encryptPayload } from "@/lib/oauth";
import {
  MAX_PINNED_HISTORY,
  MAX_SHARES,
  MAX_USER_DATA_BYTES,
  readUserData,
  removeUserPlaylistHistoryEntry,
  resolveUserAccountKey,
  restoreUserPlaylistHistoryEntry,
  saveUserLastPlaylist,
  saveUserState,
  toggleUserPlaylistHistoryPin,
} from "@/lib/profile-store";
import { requestGeminiJson } from "@/lib/server/gemini";
import { enforceVisitorAiLimit } from "@/lib/server/rate-limit";
import { createShare } from "@/lib/share";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { saveSearchedMatches, toPlainSearchQuery } from "@/lib/youtube";
import { lookupCachedYouTubeMatch } from "@/lib/youtube-cache";
import { getYouTubeQuotaStatus } from "@/lib/youtube-quota";
import type { GeneratedPlaylist } from "@/types/playlist";
import { makePlaylist, makeTrack } from "./helpers";

let jar = new Map<string, string>();
let address = "1.1.1.1";

vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "x-forwarded-for": address }),
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name) } : undefined,
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
}));

const request = (body?: unknown) =>
  new NextRequest("http://localhost:3000/api/test", {
    headers: { "x-forwarded-for": address },
    ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
  });

function loginAs(provider: "yt" | "sp", accountId: string, expiresAt?: number) {
  jar.set(
    `anitune_${provider}_session`,
    encryptPayload({
      accessToken: "t",
      accountId,
      expiresAt: expiresAt ?? Date.now() + 3_600_000,
    })
  );
}

const usedUnits = async () => (await getYouTubeQuotaStatus()).usedUnits;
const ACCOUNT = "anon_test";
const titled = (title: string): GeneratedPlaylist =>
  makePlaylist([makeTrack()], { title });
const add = (playlist: GeneratedPlaylist) =>
  saveUserLastPlaylist(playlist, { appendHistory: true, accountKey: ACCOUNT });

beforeEach(async () => {
  jar = new Map();
  address = "1.1.1.1";
  Object.assign(globalThis, {
    __anituneRateLimiter: undefined,
    __anituneServiceLimiter: undefined,
  });
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.stubEnv("ANITUNE_MODE", "public");
  vi.stubEnv("AUTH_COOKIE_SECRET", "x".repeat(40));
  vi.stubEnv("YOUTUBE_DAILY_QUOTA", "");
  for (const level of ["info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation(() => undefined);
  }
  const { users, youtubeCache, youtubeQuota } = getRepositories();
  await users.delete(ACCOUNT);
  await youtubeCache.delete(SINGLETON_KEY);
  await youtubeQuota.delete(SINGLETON_KEY);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("로그인한 사람의 유튜브 할당량", () => {
  const setlist = {
    title: "셋리",
    tracks: Array.from({ length: 50 }, (_, i) =>
      makeTrack({ id: `t${i}`, youtubeVideoId: `video-${i}` })
    ),
  };
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ id: "PL1", items: [] }))
    );
  });

  it("50곡은 한 번에 저장하지만, 하루치를 혼자 다 쓰지는 못한다", async () => {
    loginAs("yt", "UC1");
    expect((await exportYouTube(request(setlist))).status).toBe(200);
    expect(await usedUnits()).toBe(2_550);

    // 재생목록을 만들기 전에 막아야 반쯤 채운 것이 남지 않는다.
    const blocked = await exportYouTube(request(setlist));
    expect(blocked.status).toBe(429);
    address = "2.2.2.2";
    expect((await exportYouTube(request(setlist))).status).toBe(429);
    expect(await usedUnits()).toBe(2_550);

    loginAs("yt", "UC2");
    expect((await exportYouTube(request(setlist))).status).toBe(200);
  });

  it("남은 할당량보다 많이 쓰는 저장은 시작하지 않는다", async () => {
    vi.stubEnv("YOUTUBE_DAILY_QUOTA", "2000");
    loginAs("yt", "UC1");
    expect((await exportYouTube(request(setlist))).status).toBe(429);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("같은 재생목록을 여러 번 보내도 한 번만 읽고, 끝없이 넘기지 않는다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ nextPageToken: "more", items: [] }))
    );
    loginAs("yt", "UC1");
    const same = { id: "PL1", title: "플리" };
    const sources = Array.from({ length: 10 }, () => same);
    expect((await readLibrary(request({ sources }))).status).toBe(200);
    expect(await usedUnits()).toBe(20);

    let status = 200;
    for (let i = 0; i < 30 && status === 200; i += 1) {
      status = (await readLibrary(request({ sources }))).status;
    }
    expect(status).toBe(429);
    expect(await usedUnits()).toBeLessThanOrEqual(500);
  });
});

describe("저장되는 셋리는 모두 내보낼 수 있다", () => {
  it.each([
    ["빈 제목", { title: "  ", description: "" }, "제목 없는 셋리"],
    ["긴 제목과 설명", { title: "가".repeat(150), description: "나".repeat(2000) }, "가".repeat(100)],
  ])("%s", async (_name, text, expected) => {
    const sent: Array<{ name?: string; description?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (/\/playlists$/.test(url)) sent.push(JSON.parse(String(init?.body)));
        return Response.json({
          id: "PL1",
          external_urls: { spotify: "https://open.spotify.com/x" },
          tracks: { items: [] },
          items: [],
        });
      })
    );
    loginAs("sp", "me");
    loginAs("yt", "UC1");
    const body = { ...text, tracks: [makeTrack({ youtubeVideoId: "video-1" })] };
    expect((await exportSpotify(request(body))).status).toBe(200);
    expect(sent[0].name).toBe(expected);
    expect(sent[0].description?.length).toBeLessThanOrEqual(300);
    expect((await exportYouTube(request(body))).status).toBe(200);
  });
});

describe("한 사람이 차지하는 저장 공간", () => {
  it("읽기만 한 방문자에게는 쿠키도 파일도 만들지 않는다", async () => {
    expect(await (await getState(request())).json()).toMatchObject({
      lastPlaylist: null,
      playlistHistory: [],
    });
    expect(await (await getWatched(request())).json()).toEqual({ items: [] });
    expect(jar.size).toBe(0);
  });

  it("쿠키를 지우며 새 방문자가 되는 것을 막는다", async () => {
    for (let i = 0; i < 30; i += 1) {
      jar = new Map();
      await resolveUserAccountKey();
    }
    jar = new Map();
    await expect(resolveUserAccountKey()).rejects.toMatchObject({ status: 429 });
    address = "2.2.2.2";
    await expect(resolveUserAccountKey()).resolves.toMatch(/^anon_/);
  });

  it("고정은 정해진 수까지만 받고, 있던 고정은 풀지 않는다", async () => {
    for (let i = 0; i <= MAX_PINNED_HISTORY; i += 1) {
      const { playlistHistory } = await add(titled(`셋리 ${i}`));
      if (i === MAX_PINNED_HISTORY) break;
      await toggleUserPlaylistHistoryPin(playlistHistory[0].id, true, ACCOUNT);
    }
    const [latest] = (await readUserData(ACCOUNT)).playlistHistory;
    await expect(
      toggleUserPlaylistHistoryPin(latest.id, true, ACCOUNT)
    ).rejects.toMatchObject({ status: 400 });
    // 되돌리기로 우회하지 못한다.
    const restored = await restoreUserPlaylistHistoryEntry(
      { ...latest, id: "other", pinned: true },
      0,
      ACCOUNT
    );
    expect(restored.playlistHistory.filter((e) => e.pinned)).toHaveLength(
      MAX_PINNED_HISTORY
    );

    vi.stubEnv("ANITUNE_MODE", "local");
    await expect(
      toggleUserPlaylistHistoryPin(latest.id, true, ACCOUNT)
    ).resolves.toBeTruthy();
  });

  it("용량을 넘으면 고정하지 않은 오래된 셋리부터 빼고, 못 줄이면 거절한다", async () => {
    const big = (title: string) =>
      makePlaylist(
        Array.from({ length: 200 }, (_, i) =>
          makeTrack({ id: `${title}${i}`, reason: "x".repeat(5_000) })
        ),
        { title }
      );
    const pinned = await add(big("고정"));
    await toggleUserPlaylistHistoryPin(
      pinned.playlistHistory[0].id,
      true,
      ACCOUNT
    );
    for (let i = 0; i < 12; i += 1) await add(big(`셋리 ${i}`));
    const stored = await readUserData(ACCOUNT);
    expect(JSON.stringify(stored).length).toBeLessThanOrEqual(
      MAX_USER_DATA_BYTES
    );
    const titles = stored.playlistHistory.map((e) => e.title);
    expect(titles[0]).toBe("셋리 11");
    expect(titles).toContain("고정");
    expect(titles).not.toContain("셋리 0");

    for (const entry of stored.playlistHistory) {
      await toggleUserPlaylistHistoryPin(entry.id, true, ACCOUNT);
    }
    await expect(add(big("더"))).rejects.toMatchObject({ status: 413 });
    await expect(
      removeUserPlaylistHistoryEntry(stored.playlistHistory[0].id, ACCOUNT)
    ).resolves.toBeTruthy();
  });

  it("공유 링크가 가득 차면 파일도 남기지 않는다", async () => {
    for (let i = 0; i < MAX_SHARES; i += 1) {
      await createShare(titled(`공유 ${i}`), ACCOUNT);
    }
    const before = (await getRepositories().shares.listKeys()).length;
    await expect(createShare(titled("하나 더"), ACCOUNT)).rejects.toMatchObject({
      status: 400,
    });
    expect(await getRepositories().shares.listKeys()).toHaveLength(before);
    // 이미 만든 셋리는 같은 링크를 다시 받는다.
    await expect(createShare(titled("공유 0"), ACCOUNT)).resolves.toBeTruthy();
  });
});

describe("AI 하루 상한", () => {
  it("한 방문자는 전체의 일부만 쓴다", () => {
    vi.stubEnv("ANITUNE_DAILY_AI_LIMIT", "10");
    const from = (ip: string) => new Headers({ "x-forwarded-for": ip });
    enforceVisitorAiLimit(from("3.3.3.3"));
    enforceVisitorAiLimit(from("3.3.3.3"));
    expect(() => enforceVisitorAiLimit(from("3.3.3.3"))).toThrow();
    expect(() => enforceVisitorAiLimit(from("4.4.4.4"))).not.toThrow();
  });

  it("형식이 틀려 다시 물은 것도 한 번으로 센다", async () => {
    vi.stubEnv("ANITUNE_DAILY_AI_LIMIT", "3");
    const fetchMock = vi.fn(async () =>
      Response.json({
        id: "x",
        status: "completed",
        steps: [{ type: "model_output", content: [{ type: "text", text: "{}" }] }],
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const ask = () =>
      requestGeminiJson({
        apiKey: "k",
        systemInstruction: "",
        input: "",
        jsonSchema: {},
        validator: z.object({ needed: z.string() }),
      });
    await expect(ask()).rejects.toMatchObject({ status: 502 });
    await expect(ask()).rejects.toMatchObject({ status: 429 });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("영상 검색어와 공용 캐시", () => {
  it.each([
    ["-OZONE- 歌手", "OZONE- 歌手"],
    ['"君の知らない物語" | -supercell', "君の知らない物語 supercell"],
    ["intitle:attack Re:ゼロ", "intitle attack Re:ゼロ"],
    ["Hero's Come Back!! nobodyknows+", "Hero's Come Back!! nobodyknows+"],
  ])("%s", (query, expected) => {
    expect(toPlainSearchQuery(query)).toBe(expected);
  });

  it("작품명으로 찾은 영상은 가수까지 나올 때만 함께 쓴다", async () => {
    const save = async (title: string, video: string, foundByName: boolean) => {
      const track = makeTrack({ title, artist: "本物歌手" });
      await saveSearchedMatches([
        {
          track,
          match: { videoId: "somevideo01", title: video, foundByName },
        },
      ]);
      return Boolean(await lookupCachedYouTubeMatch(track));
    };
    expect(await save("歌その一", "歌その一 attack", false)).toBe(false);
    expect(await save("歌その二", "歌その二 本物歌手", false)).toBe(true);
    expect(await save("歌その三", "歌その三 MV", true)).toBe(true);
  });
});

describe("보관함에서 지운 열린 셋리", () => {
  it("다른 셋리로 넘어가도 되살아나지 않고, 더 고쳤으면 남는다", async () => {
    await add(titled("A"));
    const { playlistHistory } = await add(titled("B"));
    await removeUserPlaylistHistoryEntry(playlistHistory[0].id, ACCOUNT);
    const opened = await saveUserState(
      { lastPlaylist: titled("A"), opensAnotherPlaylist: true },
      ACCOUNT
    );
    expect(opened.playlistHistory.map((e) => e.title)).toEqual(["A"]);

    const again = await add(titled("C"));
    await removeUserPlaylistHistoryEntry(again.playlistHistory[0].id, ACCOUNT);
    await saveUserState({ lastPlaylist: titled("C를 고침") }, ACCOUNT);
    const next = await add(titled("D"));
    expect(next.playlistHistory.map((e) => e.title)).toEqual([
      "D",
      "C를 고침",
      "A",
    ]);
  });
});

describe("오래된 로그인 쿠키", () => {
  it("브라우저가 지웠어야 할 쿠키는 받지 않는다", async () => {
    const day = 24 * 3_600_000;
    loginAs("yt", "UC1", Date.now() - 13 * day);
    expect(await resolveUserAccountKey()).toBe("yt_UC1");
    loginAs("yt", "UC1", Date.now() - 15 * day);
    expect(await resolveUserAccountKey()).toMatch(/^anon_/);
  });
});
