import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as youtubeCallback } from "@/app/api/auth/youtube/callback/route";
import { PUT as putState } from "@/app/api/user/state/route";
import { createOAuthState, encryptPayload } from "@/lib/oauth";
import {
  readUserData,
  resolveUserAccountKey,
  saveUserLastPlaylist,
  saveUserState,
  toggleUserManualKnownTrack,
} from "@/lib/profile-store";
import { createShare, deleteShare } from "@/lib/share";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { addWatchedAnime, readWatchedAnime } from "@/lib/watched-anime-store";
import {
  getUserKnownTrackKeys,
  markTrackKnownInCache,
  saveCachedYouTubeMatch,
} from "@/lib/youtube-cache";
import { searchYouTubeTrack } from "@/lib/youtube";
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

const ACCOUNT = "yt_UC1";

async function login() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) =>
      String(input).includes("oauth2")
        ? Response.json({ access_token: "t" })
        : Response.json({ items: [{ id: "UC1", snippet: { title: "나" } }] })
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
  expect(res.headers.get("location")).toContain("connected=youtube");
  expect(await resolveUserAccountKey()).toBe(ACCOUNT);
}
const logout = () => jar.delete("anitune_yt_session");
const titled = (title: string) => makePlaylist([makeTrack()], { title });

beforeEach(async () => {
  jar = new Map();
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.stubEnv("ANITUNE_MODE", "public");
  vi.stubEnv("AUTH_COOKIE_SECRET", "x".repeat(40));
  vi.stubEnv("GOOGLE_CLIENT_ID", "id");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "secret");
  const { users, watchedAnime, youtubeCache } = getRepositories();
  await users.delete(ACCOUNT);
  await watchedAnime.delete(ACCOUNT);
  await youtubeCache.delete(SINGLETON_KEY);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("로그인할 때 방문자 데이터 옮기기", () => {
  it("만들던 셋리, 보관함, 공유 링크, 본 작품, 아는 곡이 따라온다", async () => {
    const visitor = await resolveUserAccountKey();
    expect(visitor).toMatch(/^anon_/);
    const track = makeTrack({ title: "知ってる曲", artist: "歌手A" });
    await saveUserLastPlaylist(titled("만들던 셋리"), {
      appendHistory: true,
      accountKey: visitor,
    });
    const share = await createShare(titled("만들던 셋리"), visitor);
    await addWatchedAnime({ title: "프리렌" }, visitor);
    await toggleUserManualKnownTrack(
      { rawTitle: "知ってる曲", sourceName: "직접" },
      true,
      visitor
    );
    await saveCachedYouTubeMatch(track, { videoId: "goodvideo01" });
    await markTrackKnownInCache(track, visitor, true);

    await login();

    const moved = await readUserData(ACCOUNT);
    expect(moved.lastPlaylist?.title).toBe("만들던 셋리");
    expect(moved.playlistHistory).toHaveLength(1);
    expect(moved.manualKnownTracks).toHaveLength(1);
    expect(moved.shares?.map((s) => s.id)).toEqual([share.id]);
    expect(await readWatchedAnime(ACCOUNT)).toHaveLength(1);
    expect((await getUserKnownTrackKeys(ACCOUNT)).size).toBeGreaterThan(0);
    expect((await getUserKnownTrackKeys(visitor)).size).toBe(0);
    expect(await deleteShare(share.id, ACCOUNT)).toBe(true);
  });

  it("계정에 있던 것을 잃지 않는다", async () => {
    await saveUserLastPlaylist(titled("예전 셋리"), {
      appendHistory: true,
      accountKey: ACCOUNT,
    });
    await saveUserState({ lastPlaylist: titled("고치던 셋리") }, ACCOUNT);
    await addWatchedAnime({ title: "봇치", rating: "명작" }, ACCOUNT);
    const visitor = await resolveUserAccountKey();
    await saveUserLastPlaylist(titled("새 셋리"), {
      appendHistory: true,
      accountKey: visitor,
    });
    await addWatchedAnime({ title: "봇치" }, visitor);

    await login();

    const { lastPlaylist, playlistHistory } = await readUserData(ACCOUNT);
    expect(lastPlaylist?.title).toBe("새 셋리");
    expect(playlistHistory.map((e) => e.title).sort()).toEqual(
      ["고치던 셋리", "새 셋리", "예전 셋리"].sort()
    );
    expect(await readWatchedAnime(ACCOUNT)).toMatchObject([
      { title: "봇치", rating: "명작" },
    ]);
  });

  it("옮긴 뒤에는 비워, 다시 로그인하거나 다른 사람이 써도 넘어가지 않는다", async () => {
    const visitor = await resolveUserAccountKey();
    await saveUserLastPlaylist(titled("새 셋리"), {
      appendHistory: true,
      accountKey: visitor,
    });
    await login();
    await saveUserState({ lastPlaylist: titled("고친 셋리") }, ACCOUNT);
    logout();
    expect(await resolveUserAccountKey()).toBe(visitor);
    expect((await readUserData(visitor)).playlistHistory).toEqual([]);

    await login();
    const after = await readUserData(ACCOUNT);
    expect(after.lastPlaylist?.title).toBe("고친 셋리");
    expect(after.playlistHistory).toHaveLength(1);
  });

  it("옮기다 실패해도 로그인은 되고 원본이 남아 다음에 옮긴다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const visitor = await resolveUserAccountKey();
    await saveUserLastPlaylist(titled("새 셋리"), {
      appendHistory: true,
      accountKey: visitor,
    });
    vi.spyOn(getRepositories().youtubeCache, "update").mockRejectedValueOnce(
      new Error("디스크")
    );
    await login();
    expect((await readUserData(visitor)).playlistHistory).toHaveLength(1);

    logout();
    await login();
    expect((await readUserData(ACCOUNT)).playlistHistory).toHaveLength(1);
    expect((await readUserData(visitor)).playlistHistory).toEqual([]);
  });
});

describe("보고 있던 셋리는 로그인한 뒤에도 이어진다", () => {
  const LOCAL = "local_default";
  beforeEach(async () => void (await getRepositories().users.delete(LOCAL)));

  it("로컬 모드에서는 원래 보관함을 두고 복사한다", async () => {
    vi.stubEnv("ANITUNE_MODE", "local");
    await saveUserLastPlaylist(titled("다른 셋리"), {
      appendHistory: true,
      accountKey: LOCAL,
    });
    await saveUserLastPlaylist(titled("보던 셋리"), {
      appendHistory: true,
      accountKey: LOCAL,
    });
    await saveUserLastPlaylist(titled("계정 셋리"), {
      appendHistory: false,
      accountKey: ACCOUNT,
    });
    await login();

    const account = await readUserData(ACCOUNT);
    expect(account.lastPlaylist?.title).toBe("보던 셋리");
    expect(account.playlistHistory.map((e) => e.title).sort()).toEqual(
      ["보던 셋리", "계정 셋리"].sort()
    );
    logout();
    const local = await readUserData(LOCAL);
    expect(local.lastPlaylist?.title).toBe("보던 셋리");
    expect(local.playlistHistory).toHaveLength(2);

    await login();
    expect((await readUserData(ACCOUNT)).playlistHistory).toHaveLength(2);
  });

  it("Spotify로 쓰다가 YouTube를 연결해도 이어진다", async () => {
    jar.set(
      "anitune_sp_session",
      encryptPayload({
        accessToken: "s",
        expiresAt: Date.now() + 3_600_000,
        accountId: "sp-user",
      })
    );
    await saveUserLastPlaylist(titled("스포티파이에서 만든 셋리"), {
      appendHistory: true,
      accountKey: "sp_sp-user",
    });
    await login();
    const account = await readUserData(ACCOUNT);
    expect(account.lastPlaylist?.title).toBe("스포티파이에서 만든 셋리");
    expect(account.playlistHistory).toHaveLength(1);
  });
});

describe("긴 셋리 저장", () => {
  it("60곡이 넘거나 AI가 길게 적은 셋리도 저장한다", async () => {
    const tracks = Array.from({ length: 80 }, (_, i) =>
      makeTrack({ id: `t${i}`, themeLabel: "가".repeat(120) })
    );
    const res = await putState(
      new NextRequest("http://localhost:3000/api/user/state", {
        method: "PUT",
        body: JSON.stringify({ lastPlaylist: makePlaylist(tracks) }),
      })
    );
    expect(res.status).toBe(200);
    expect((await res.json()).lastPlaylist.tracks).toHaveLength(80);
  });
});

describe("영상 검색 조기 종료", () => {
  it("무관한 영상만 나오면 다음 검색까지 해 본다", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        if (!input.includes("/search")) return Response.json({ items: [] });
        calls += 1;
        const [id, title] =
          calls === 1 ? ["wrongvideo1", "요리 영상"] : ["rightvideo1", "正解の歌"];
        return Response.json({
          items: [{ id: { videoId: id }, snippet: { title } }],
        });
      })
    );
    const match = await searchYouTubeTrack(
      makeTrack({ title: "正解の歌", artist: "正解歌手" }),
      { apiKey: "k" },
      { embeddableOnly: true, stopAtGoodCount: 1 }
    );
    expect(match?.videoId).toBe("rightvideo1");
    expect(calls).toBe(2);
  });
});
