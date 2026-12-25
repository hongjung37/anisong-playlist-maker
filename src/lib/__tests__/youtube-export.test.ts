import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readOAuthError } from "@/lib/server/http";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import { createYouTubePlaylist, explainYouTubeWriteError } from "@/lib/youtube";
import { getYouTubeQuotaStatus } from "@/lib/youtube-quota";
import { makeTrack } from "./helpers";

const failure = (status: number, reason: string) =>
  Response.json({ error: { errors: [{ reason }] } }, { status });

const save = () =>
  createYouTubePlaylist({
    accessToken: "t",
    title: "셋리",
    description: "",
    privacyStatus: "private",
    tracks: ["a", "b", "c"].map((id) =>
      makeTrack({ id, youtubeVideoId: `video-${id}` })
    ),
  });

/** 재생목록 만들기는 성공하고, 곡 추가만 차례대로 주어진 응답을 돌려준다. */
function stubInserts(respond: (nth: number) => Response) {
  let inserts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (!url.includes("/playlistItems")) return Response.json({ id: "PL1" });
      inserts += 1;
      return respond(inserts);
    })
  );
  return () => inserts;
}

beforeEach(async () => {
  vi.stubEnv("ANITUNE_STORAGE", "memory");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  await getRepositories().youtubeQuota.update(SINGLETON_KEY, () => ({
    ptDate: "2000-01-01",
    usedUnits: 0,
    exhausted: false,
    searchCalls: 0,
    writeCalls: 0,
    readCalls: 0,
    cacheHits: 0,
    updatedAt: "",
  }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("YouTube 저장", () => {
  it("할당량이 끝나면 남은 곡을 시도하지 않고 링크와 이유를 남긴다", async () => {
    const insertCount = stubInserts((nth) =>
      nth === 2 ? failure(403, "quotaExceeded") : Response.json({})
    );
    const result = await save();

    expect(insertCount()).toBe(2);
    expect(result.playlistId).toBe("PL1");
    expect(result.results.map((r) => r.status)).toEqual([
      "added",
      "failed",
      "failed",
    ]);
    expect(result.results[2].reason).toContain("할당량");
    expect((await getYouTubeQuotaStatus()).exhausted).toBe(true);
  });

  it("한 곡만의 문제면 나머지는 계속 저장한다", async () => {
    const insertCount = stubInserts((nth) =>
      nth === 1 ? failure(404, "videoNotFound") : Response.json({})
    );
    const result = await save();

    expect(insertCount()).toBe(3);
    expect(result.results.map((r) => r.status)).toEqual([
      "failed",
      "added",
      "added",
    ]);
    expect(result.results[0].reason).toContain("삭제");
    expect((await getYouTubeQuotaStatus()).exhausted).toBe(false);
  });

  it("재생목록을 못 만들면 원인을 알려 준다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => failure(403, "insufficientPermissions"))
    );
    await expect(save()).rejects.toThrow("다시 연결");
  });
});

describe("explainYouTubeWriteError", () => {
  it("같은 403이라도 원인을 구분한다", () => {
    const explain = (status: number, reason: string) =>
      explainYouTubeWriteError(
        status,
        JSON.stringify({ error: { errors: [{ reason }] } })
      );
    expect(explain(403, "quotaExceeded").quota).toBe(true);
    expect(explain(403, "accessNotConfigured").message).toContain(
      "YouTube Data API"
    );
    expect(explain(401, "youtubeSignupRequired").message).toContain("채널");
    expect(explain(401, "authError").message).toContain("만료");
    expect(explain(403, "playlistItemsNotAccessible")).toMatchObject({
      fatal: false,
      message: expect.stringContaining("playlistItemsNotAccessible"),
    });
  });

  it("본문이 비었거나 JSON이 아니어도 답한다", () => {
    expect(explainYouTubeWriteError(undefined, "").message).toContain(
      "응답하지"
    );
    expect(explainYouTubeWriteError(500, "<html>").message).toContain("500");
  });
});

describe("readOAuthError", () => {
  it("오류 코드만 꺼내고 나머지 본문은 버린다", async () => {
    const text = await readOAuthError(
      Response.json(
        { error: "redirect_uri_mismatch", error_description: "비밀" },
        { status: 400 }
      )
    );
    expect(text).toBe("HTTP 400 redirect_uri_mismatch");
    expect(await readOAuthError(null)).toBe("응답 없음");
  });
});
