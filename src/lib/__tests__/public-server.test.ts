import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as generate } from "@/app/api/playlist/generate/route";
import { POST as setKnownTrack } from "@/app/api/user/known-track/route";
import { GET as listLibrary } from "@/app/api/youtube/library/route";
import { getValidYouTubeSession } from "@/lib/oauth";
import { readUserData } from "@/lib/profile-store";
import { RATE_LIMITS } from "@/lib/server/rate-limit";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { enrichTracksWithYouTube } from "@/lib/youtube";
import {
  getUserKnownTrackKeys,
  lookupCachedYouTubeMatch,
  saveCachedYouTubeMatch,
} from "@/lib/youtube-cache";
import { makeTrack } from "./helpers";

const VISITOR = "v".repeat(22);
const ACCOUNT = `anon_${VISITOR}`;

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) =>
      name === "anitune_visitor" ? { value: VISITOR } : undefined,
    set: () => undefined,
  }),
}));
vi.mock("@/lib/oauth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/oauth")>()),
  getValidYouTubeSession: vi.fn(async () => null),
}));

const post = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost:3000/api/test", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });

beforeEach(async () => {
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.stubEnv("ANITUNE_MODE", "public");
  vi.stubEnv("GEMINI_API_KEY", "");
  vi.stubEnv("YOUTUBE_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({}))
  );
  vi.spyOn(console, "info").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await getRepositories().youtubeCache.delete(SINGLETON_KEY);
  await getRepositories().users.delete(ACCOUNT);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("공용 영상 캐시", () => {
  const track = makeTrack({ title: "架空の歌", artist: "架空歌手" });
  const videoId = "visitorVid1";
  const markKnown = () =>
    setKnownTrack(
      post({ track: { ...track, youtubeVideoId: videoId }, known: true })
    );

  it("공개 서버에서는 아는 곡으로 보낸 영상 ID를 넣지 않는다", async () => {
    expect((await markKnown()).status).toBe(200);
    expect(await lookupCachedYouTubeMatch(track)).toBeNull();
    const { manualKnownTracks } = await readUserData(ACCOUNT);
    expect(manualKnownTracks?.[0]).toMatchObject({ videoId });
  });

  it("이미 있는 곡에는 표시만 남기고 영상은 그대로 둔다", async () => {
    await saveCachedYouTubeMatch(track, { videoId: "original123" });
    await markKnown();
    expect((await lookupCachedYouTubeMatch(track))?.candidateVideoIds).toEqual([
      "original123",
    ]);
    expect((await getUserKnownTrackKeys(ACCOUNT)).size).toBeGreaterThan(0);
  });

  it.each([
    ["public", null],
    ["local", videoId],
  ])("%s 모드에서 보관함 영상을 재사용할 때", async (mode, cachedId) => {
    vi.stubEnv("ANITUNE_MODE", mode);
    const [result] = await enrichTracksWithYouTube(
      [track],
      { apiKey: "k" },
      {
        knownTracks: [
          { rawTitle: "架空の歌", sourceName: "좋아요", videoId },
        ],
      }
    );
    expect(result.youtubeVideoId).toBe(videoId);
    expect((await lookupCachedYouTubeMatch(track))?.videoId ?? null).toBe(
      cachedId
    );
  });
});

describe("생성 중 연결 끊김", () => {
  const start = () =>
    generate(post({ trackCount: 5 }, { accept: "application/x-ndjson" }));
  const waitForSave = () =>
    vi.waitFor(async () =>
      expect((await readUserData(ACCOUNT)).playlistHistory).toHaveLength(1)
    );

  it("받는 쪽이 닫아도 보관함에 저장한다", async () => {
    const res = await start();
    await res.body?.cancel();
    await waitForSave();
  });

  it("보내기가 실패해도 보관함에 저장한다", async () => {
    vi.spyOn(
      ReadableStreamDefaultController.prototype,
      "enqueue"
    ).mockImplementation(() => {
      throw new TypeError("Invalid state: Controller is already closed");
    });
    await start();
    await waitForSave();
  });
});

describe("유튜브 보관함", () => {
  it("한도를 넘으면 429를 준다", async () => {
    vi.mocked(getValidYouTubeSession).mockResolvedValue({
      accessToken: "t",
      accountId: "me",
    } as Awaited<ReturnType<typeof getValidYouTubeSession>>);
    const statuses: number[] = [];
    for (let i = 0; i <= RATE_LIMITS.library.limit; i += 1) {
      const res = await listLibrary(
        new NextRequest("http://localhost:3000/api/youtube/library")
      );
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 429)).toHaveLength(1);
    expect(statuses.at(-1)).toBe(429);
  });
});
