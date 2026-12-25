import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { enrichTracksWithAniList, simplifyWorkTitle } from "@/lib/anilist";
import {
  generateFallbackPlaylist,
  hydrateTracks,
  isTrackInKnownLibrary,
  rerollSingleTrackWithGemini,
} from "@/lib/gemini-curator";
import { requestGeminiJson } from "@/lib/server/gemini";
import { estimateEnergy } from "@/lib/setlist-arc";
import {
  createYouTubePlaylist,
  decodeHtmlEntities,
  enrichTracksWithYouTube,
  mentionsTrack,
} from "@/lib/youtube";
import { makePlaylist, makeTrack } from "./helpers";

const create = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create };
  },
}));

beforeEach(() => {
  create.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("requestGeminiJson", () => {
  const params = {
    apiKey: "key",
    systemInstruction: "s",
    input: "i",
    jsonSchema: {},
    validator: z.object({ ok: z.boolean() }),
  };

  it("retries once when the reply does not match the schema", async () => {
    create
      .mockResolvedValueOnce({ output_text: "not json" })
      .mockResolvedValueOnce({ output_text: '{"ok":true}' });
    await expect(requestGeminiJson(params)).resolves.toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[0][1]).toMatchObject({ timeout_ms: 180_000 });
    // 지정하지 않으면 모델 기본값(high)으로 느리고 비싸게 돌아간다.
    expect(create.mock.calls[0][0]).toMatchObject({
      generation_config: { thinking_level: "medium" },
    });
  });

  it("does not retry API failures and hides the raw reason", async () => {
    create.mockRejectedValue(
      Object.assign(new Error("quota for key AIza..."), { status: 429 })
    );
    await expect(requestGeminiJson(params)).rejects.toMatchObject({
      name: "PublicError",
      status: 503,
      message: expect.not.stringContaining("AIza"),
    });
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe("known library matching", () => {
  const isKnown = (title: string, artist: string, rawTitle: string) =>
    isTrackInKnownLibrary({ title, titleRomaji: "", artist }, [
      { rawTitle, sourceName: "좋아요" },
    ]);

  it("does not confuse a short title with a longer one", () => {
    expect(isKnown("紅蓮", "DOES", "紅蓮華 - LiSA")).toBe(false);
    expect(isKnown("紅蓮", "DOES", "DOES「紅蓮」MV")).toBe(true);
    expect(isKnown("メルト", "supercell", "メルト")).toBe(true);
  });
});

describe("track ids", () => {
  it("differ for songs that share a first character", () => {
    const { id: _id, ...raw } = makeTrack({ year: 2020 });
    void _id;
    const [a] = hydrateTracks([{ ...raw, title: "青のすみか" }]);
    const [b] = hydrateTracks([{ ...raw, title: "青春コンプレックス" }]);
    expect(a.id).not.toBe(b.id);
  });
});

describe("sample setlists", () => {
  it("come out arranged with every section and no doubled words in the title", () => {
    const playlist = generateFallbackPlaylist({
      seeds: [],
      moods: [],
      themeTypes: ["OP", "ED", "INSERT"],
      era: "ALL",
      trackCount: 12,
    });
    expect(playlist.tracks).toHaveLength(12);
    expect(new Set(playlist.tracks.map((t) => t.setlistSection)).size).toBe(5);
    expect(playlist.title).not.toMatch(/애니송 애니송/);
    expect(playlist.curatorSummary).not.toMatch(/env|API_KEY/);
  });

  it("follows the hint when replacing a song without an AI key", async () => {
    const target = makeTrack({
      id: "x",
      bpmVibe: "130 BPM · 록",
      setlistSection: "빌드업",
    });
    const energies = async (hint: string) => {
      const picks = await Promise.all(
        Array.from({ length: 8 }, () =>
          rerollSingleTrackWithGemini({
            currentPlaylist: makePlaylist([target]),
            targetTrack: target,
            hint,
          })
        )
      );
      expect(picks.every((t) => t.setlistSection === "빌드업")).toBe(true);
      return picks.reduce((sum, t) => sum + estimateEnergy(t), 0) / 8;
    };
    expect(await energies("더 빠른 템포로")).toBeGreaterThan(
      await energies("더 잔잔하게")
    );
  });
});

describe("AniList enrichment", () => {
  it("limits parallel requests, asks once per work and remembers answers", async () => {
    let active = 0;
    let peak = 0;
    const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 5));
      active -= 1;
      const { search } = JSON.parse(init.body).variables;
      return Response.json({
        data: {
          Page: {
            media: [
              {
                id: 1,
                seasonYear: 2020,
                coverImage: { large: `https://s4.anilist.co/${search}.jpg` },
              },
            ],
          },
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const tracks = Array.from({ length: 24 }, (_, i) =>
      makeTrack({ id: `t${i}`, animeTitleRomaji: `Work ${i % 12}`, year: null })
    );
    const enriched = await enrichTracksWithAniList(tracks);
    expect(enriched[13].coverImage).toBe("https://s4.anilist.co/Work 1.jpg");
    expect(enriched[13].year).toBe(2020);
    expect(fetchMock).toHaveBeenCalledTimes(12);
    expect(peak).toBeLessThanOrEqual(4);

    await enrichTracksWithAniList(tracks);
    expect(fetchMock).toHaveBeenCalledTimes(12);
  });
});

describe("work title fallback", () => {
  it("drops episode names that AniList does not index", () => {
    expect(
      simplifyWorkTitle("Monogatari Series: Second Season - Koimonogatari")
    ).toBe("Monogatari Series: Second Season");
    expect(simplifyWorkTitle("Re:Zero")).toBe("Re:Zero");
  });
});

describe("wrong video detection", () => {
  const invented = makeTrack({
    title: "きみの名前",
    titleRomaji: "Kimi no Namae",
    artist: "Chima",
    artistRomaji: "Chima",
  });

  it("recognizes a video by title or artist in either script", () => {
    expect(
      mentionsTrack("Zenzenzense in Multilanguages #yourname", invented)
    ).toBe(false);
    expect(mentionsTrack("Chima - はじまりのしるし", invented)).toBe(true);
    expect(mentionsTrack("KIMI NO NAMAE full", invented)).toBe(true);
  });

  it("flags the song instead of attaching an unrelated video", async () => {
    vi.stubEnv("ANITUNE_STORAGE", "memory");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json({
          items: url.includes("/search")
            ? [
                {
                  id: { videoId: "zenzenzense" },
                  snippet: {
                    title: "Zenzenzense in Multilanguages",
                    channelTitle: "someone",
                  },
                },
              ]
            : [],
        })
      )
    );
    const [track] = await enrichTracksWithYouTube([invented], { apiKey: "k" });
    expect(track.youtubeVideoId).toBeNull();
    expect(track.needsCheck).toBe(true);
  });
});

describe("decodeHtmlEntities", () => {
  it("keeps characters outside the basic plane intact", () => {
    expect(decodeHtmlEntities("&#127925; &#x1F3B5; A&amp;B")).toBe("🎵 🎵 A&B");
  });
});

describe("YouTube outages", () => {
  beforeEach(() => {
    vi.stubEnv("ANITUNE_STORAGE", "memory");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("still returns the setlist when YouTube cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("fetch failed"))
    );
    const tracks = [makeTrack({ title: "장애 중인 곡" })];
    const result = await enrichTracksWithYouTube(tracks, { apiKey: "k" });
    expect(result[0].title).toBe("장애 중인 곡");
    expect(result[0].youtubeVideoId).toBeNull();
  });

  it("keeps the playlist link when one song fails to insert", async () => {
    let inserts = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/playlistItems")) {
          inserts += 1;
          if (inserts === 2) throw new TypeError("fetch failed");
          return Response.json({});
        }
        return Response.json({ id: "PL123" });
      })
    );
    const result = await createYouTubePlaylist({
      accessToken: "t",
      title: "셋리",
      description: "",
      privacyStatus: "private",
      tracks: ["a", "b", "c"].map((id) =>
        makeTrack({ id, youtubeVideoId: `video-${id}` })
      ),
    });
    expect(result.playlistId).toBe("PL123");
    expect(result.results.map((r) => r.status)).toEqual([
      "added",
      "failed",
      "added",
    ]);
  });
});
