import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as extend } from "@/app/api/playlist/extend/route";
import { POST as reroll } from "@/app/api/playlist/reroll/route";
import {
  PATCH as confirmVideo,
  POST as resolveVideo,
} from "@/app/api/youtube/resolve/route";
import { applyVideoPatch } from "@/lib/playlist-utils";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { enrichTracksWithYouTube } from "@/lib/youtube";
import { saveCachedYouTubeMatch } from "@/lib/youtube-cache";
import type { PlaylistTrack } from "@/types/playlist";
import { makePlaylist, makeTrack } from "./helpers";

const create = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create };
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => undefined }),
}));

const song = (n: number, overrides: Partial<PlaylistTrack> = {}) =>
  makeTrack({
    id: `s${n}`,
    title: `架空の歌${n}`,
    titleRomaji: `Kakuu no Uta ${n}`,
    artist: `架空歌手${n}`,
    artistRomaji: `Kakuu Kashu ${n}`,
    setlistSection: "피크",
    ...overrides,
  });

const post = (body: unknown) =>
  new NextRequest("http://localhost:3000/api/test", {
    method: "POST",
    body: JSON.stringify(body),
  });

type Video = { id: string; title: string; channel?: string };

/** YouTube 검색 결과를 정해 두고, 그 밖의 외부 요청에는 빈 답을 준다. */
function stubYouTube(search: (query: string) => Video[] | Response) {
  const queries: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (!url.pathname.endsWith("/youtube/v3/search")) {
        return Response.json({});
      }
      const query = url.searchParams.get("q") ?? "";
      queries.push(query);
      const found = search(query);
      if (found instanceof Response) return found;
      return Response.json({
        items: found.map((video) => ({
          id: { videoId: video.id },
          snippet: { title: video.title, channelTitle: video.channel ?? "ch" },
        })),
      });
    })
  );
  return queries;
}

const unrelated: Video[] = [{ id: "unrelated1", title: "Something else" }];

beforeEach(async () => {
  create.mockReset();
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.stubEnv("GEMINI_API_KEY", "key");
  vi.stubEnv("YOUTUBE_API_KEY", "key");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await getRepositories().youtubeCache.delete(SINGLETON_KEY);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("곡 교체와 추가의 '곡명 확인 필요'", () => {
  it("교체한 곡의 영상을 못 찾으면 표시한다", async () => {
    stubYouTube(() => unrelated);
    create.mockResolvedValue({ output_text: JSON.stringify(song(9)) });
    const res = await reroll(
      post({ playlist: makePlaylist([song(1), song(2)]), trackId: "s1" })
    );
    const { track } = (await res.json()) as { track: PlaylistTrack };
    expect(track.title).toBe("架空の歌9");
    expect(track.youtubeVideoId).toBeNull();
    expect(track.needsCheck).toBe(true);
  });

  it("추가한 곡 중 못 찾은 곡에만 표시한다", async () => {
    stubYouTube((query) =>
      query.includes("11")
        ? [{ id: "found11", title: "架空の歌11" }]
        : unrelated
    );
    create.mockResolvedValue({
      output_text: JSON.stringify({ tracks: [song(11), song(12)] }),
    });
    const res = await extend(
      post({ playlist: makePlaylist([song(1)]), addCount: 2 })
    );
    const { tracks } = (await res.json()) as { tracks: PlaylistTrack[] };
    const flags = Object.fromEntries(
      tracks.map((t) => [t.title, Boolean(t.needsCheck)])
    );
    expect(flags).toEqual({ 架空の歌11: false, 架空の歌12: true });
  });

  it("장애나 할당량 초과는 곡명 문제로 보지 않는다", async () => {
    for (const status of [403, 429, 500]) {
      stubYouTube(() => new Response("{}", { status }));
      const [track] = await enrichTracksWithYouTube([song(20)], {
        apiKey: "k",
      });
      expect(track.youtubeVideoId).toBeNull();
      expect(track.needsCheck).toBeUndefined();
    }
  });

  it("뒷단계 검색만 실패하면 앞에서 찾은 영상을 쓴다", async () => {
    let calls = 0;
    // 라이브 영상뿐이면 더 나은 후보를 찾으려고 한 번 더 검색한다.
    stubYouTube(() =>
      (calls += 1) === 1
        ? [{ id: "live21", title: "架空の歌21 LIVE" }]
        : new Response("{}", { status: 500 })
    );
    const [track] = await enrichTracksWithYouTube([song(21)], { apiKey: "k" });
    expect(calls).toBe(2);
    expect(track.youtubeVideoId).toBe("live21");
  });
});

describe("재생하면서 찾을 때", () => {
  const resolve = async (track: PlaylistTrack) => {
    const res = await resolveVideo(post({ tracks: [track] }));
    const data = (await res.json()) as {
      resolved?: Record<string, { needsCheck?: boolean }>;
    };
    return { status: res.status, found: data.resolved?.[track.id] };
  };

  it("못 찾은 것과 검색 실패를 구분해 돌려준다", async () => {
    stubYouTube(() => unrelated);
    expect(await resolve(song(30))).toEqual({ status: 200, found: undefined });
    stubYouTube(() => new Response("{}", { status: 500 }));
    expect((await resolve(song(30))).status).toBe(500);
  });

  it("캐시에 무관한 영상이 있으면 표시를 함께 보낸다", async () => {
    stubYouTube(() => []);
    await saveCachedYouTubeMatch(song(31), {
      videoId: "wrong31",
      title: "Something else",
    });
    expect((await resolve(song(31))).found?.needsCheck).toBe(true);
  });
});

describe("표시가 사라지는 때", () => {
  it("채널 이름으로 맞춘 영상은 캐시에서 다시 꺼내도 표시하지 않는다", async () => {
    const queries = stubYouTube(() => [
      { id: "byChannel", title: "Official MV", channel: "架空歌手40" },
    ]);
    const [first] = await enrichTracksWithYouTube([song(40)], { apiKey: "k" });
    const searched = queries.length;
    const [again] = await enrichTracksWithYouTube([song(40)], { apiKey: "k" });
    expect(queries).toHaveLength(searched);
    expect([first.needsCheck, again.needsCheck]).toEqual([
      undefined,
      undefined,
    ]);
    expect(again.youtubeVideoId).toBe("byChannel");
  });

  it("다른 영상을 확정하면 사라지고, 같은 곡이 다시 나와도 뜨지 않는다", async () => {
    stubYouTube(() => []);
    await saveCachedYouTubeMatch(song(41), {
      videoId: "wrong41",
      candidateVideoIds: ["wrong41", "right41"],
      title: "Something else",
    });
    const [flagged] = await enrichTracksWithYouTube([song(41)], {
      apiKey: "k",
    });
    expect(flagged.needsCheck).toBe(true);

    const res = await confirmVideo(
      post({ track: song(41), videoId: "right41" })
    );
    const patch = (await res.json()) as Partial<PlaylistTrack>;
    expect(applyVideoPatch(flagged, patch)).toMatchObject({
      youtubeVideoId: "right41",
      needsCheck: undefined,
    });

    const [again] = await enrichTracksWithYouTube([song(41)], { apiKey: "k" });
    expect(again.youtubeVideoId).toBe("right41");
    expect(again.needsCheck).toBeUndefined();
  });

  it("못 찾았다는 결과는 곡 정보를 지우지 않고 표시만 남긴다", () => {
    const track = song(42, { youtubeCandidateIds: ["a"] });
    expect(applyVideoPatch(track, { needsCheck: true })).toEqual({
      ...track,
      needsCheck: true,
    });
  });
});
