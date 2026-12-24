import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generatePlaylistWithGemini } from "@/lib/gemini-curator";
import { createArrayItemReader } from "@/lib/json-stream";
import type { PlaylistGenerateRequest, PreviewTrack } from "@/types/playlist";
import { makeTrack } from "./helpers";

const create = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create };
  },
}));

beforeEach(() => {
  create.mockReset();
  vi.stubEnv("GEMINI_API_KEY", "key");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("createArrayItemReader", () => {
  const doc = JSON.stringify({
    title: '괄호 "tracks": [{ 가 든 제목',
    other: [{ n: 0 }],
    tracks: [
      { n: 1, text: 'a } ] " \\ 끝', nested: { list: [{ x: 1 }] } },
      { n: 2 },
    ],
    after: { tracks: [{ n: 9 }] },
  });
  const { tracks } = JSON.parse(doc);

  it("returns the same items however the text is cut", () => {
    for (const size of [1, 2, 7, doc.length]) {
      const read = createArrayItemReader("tracks");
      const items: unknown[] = [];
      for (let i = 0; i < doc.length; i += size) {
        items.push(...read(doc.slice(i, i + size)));
      }
      expect(items, `조각 길이 ${size}`).toEqual(tracks);
    }
  });

  it("hands over an item as soon as it is closed", () => {
    const read = createArrayItemReader("tracks");
    expect(read('{"tracks":[{"n":1')).toEqual([]);
    expect(read('},{"n":')).toEqual([{ n: 1 }]);
    expect(read("2}")).toEqual([{ n: 2 }]);
  });
});

describe("setlist preview", () => {
  const request: PlaylistGenerateRequest = {
    seeds: [],
    moods: [],
    themeTypes: ["OP"],
    era: "ALL",
    trackCount: 5,
  };
  const reply = (titles: string[]) =>
    JSON.stringify({
      title: "셋리",
      description: "설명",
      curatorSummary: "요약",
      tracks: titles.map((title) => ({
        ...makeTrack({ title, titleRomaji: title, artist: `${title} 가수` }),
        id: undefined,
      })),
    });

  async function* events(text: string, size = 40) {
    for (let i = 0; i < text.length; i += size) {
      yield {
        event_type: "step.delta",
        index: 0,
        delta: { type: "text", text: text.slice(i, i + size) },
      };
    }
    yield {
      event_type: "interaction.completed",
      interaction: {
        usage: { total_output_tokens: 10, total_thought_tokens: 0 },
      },
    };
  }
  const titlesOf = (previews: PreviewTrack[][]) =>
    previews.map((tracks) => tracks.map((t) => t.title));

  it("grows one song at a time and ends with the same songs", async () => {
    create.mockResolvedValueOnce(events(reply(["가나", "다라", "마바"])));
    const previews: PreviewTrack[][] = [];
    const playlist = await generatePlaylistWithGemini(request, {
      onPreview: (tracks) => previews.push(tracks),
    });
    expect(titlesOf(previews)).toEqual([
      [],
      ["가나"],
      ["가나", "다라"],
      ["가나", "다라", "마바"],
    ]);
    expect(playlist.tracks.map((t) => t.title)).toEqual(titlesOf(previews)[3]);
    expect(create.mock.calls[0][0]).toMatchObject({ stream: true });
  });

  it("never shows a song that recent setlists rule out", async () => {
    create.mockResolvedValueOnce(events(reply(["가나", "다라"])));
    const previews: PreviewTrack[][] = [];
    await generatePlaylistWithGemini(request, {
      excludedRecentTracks: [
        { title: "가나", artist: "가나 가수", animeTitle: "작품" },
      ],
      onPreview: (tracks) => previews.push(tracks),
    });
    expect(titlesOf(previews).at(-1)).toEqual(["다라"]);
  });

  it("starts over when the first reply is cut off", async () => {
    create
      .mockResolvedValueOnce(events(reply(["가나", "다라"]).slice(0, -5)))
      .mockResolvedValueOnce(events(reply(["사아"])));
    const previews: PreviewTrack[][] = [];
    const playlist = await generatePlaylistWithGemini(request, {
      onPreview: (tracks) => previews.push(tracks),
    });
    expect(titlesOf(previews).slice(-2)).toEqual([[], ["사아"]]);
    expect(playlist.tracks.map((t) => t.title)).toEqual(["사아"]);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it("turns a failure in the middle of the stream into a public message", async () => {
    create.mockResolvedValueOnce(
      (async function* () {
        yield { event_type: "error", error: { message: "secret detail" } };
      })()
    );
    await expect(
      generatePlaylistWithGemini(request, { onPreview: () => {} })
    ).rejects.toMatchObject({
      name: "PublicError",
      message: expect.not.stringContaining("secret"),
    });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["rate_limit_exceeded", 503, "한꺼번에 몰렸습니다"],
    ["permission_denied", 502, "GEMINI_API_KEY"],
    ["api_error", 502, "제때 답하지 않았습니다"],
  ])("explains a %s event in the stream", async (code, status, message) => {
    create.mockResolvedValueOnce(
      (async function* () {
        yield { event_type: "error", error: { code, message: "raw" } };
      })()
    );
    await expect(
      generatePlaylistWithGemini(request, { onPreview: () => {} })
    ).rejects.toMatchObject({
      status,
      message: expect.stringContaining(message),
    });
  });

  it("does not stream when nobody is watching", async () => {
    create.mockResolvedValueOnce({ output_text: reply(["가나"]) });
    await generatePlaylistWithGemini(request);
    expect(create.mock.calls[0][0]).not.toHaveProperty("stream");
  });
});
