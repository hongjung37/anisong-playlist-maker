import { describe, expect, it } from "vitest";
import { findLineages } from "@/lib/artist-lineage";
import {
  describeTransition,
  findTrackConnections,
} from "@/lib/track-connections";
import { makeTrack } from "./helpers";

describe("findTrackConnections", () => {
  const tracks = [
    makeTrack({
      id: "a",
      artist: "結束バンド",
      animeTitle: "봇치 더 록!",
      bpmVibe: "188 BPM · 질주 기타록",
    }),
    makeTrack({
      id: "b",
      artist: "結束バンド",
      animeTitle: "봇치 더 록!",
      bpmVibe: "128 BPM · 그루브",
    }),
    makeTrack({
      id: "c",
      artist: "トゲナシトゲアリ",
      animeTitle: "걸즈 밴드 크라이",
      bpmVibe: "90 BPM · 발라드",
    }),
    makeTrack({
      id: "d",
      artist: "無関係",
      animeTitle: "다른 작품",
      bpmVibe: "60 BPM · 앰비언트",
    }),
  ];

  it("orders links from strongest evidence to weakest and omits unrelated songs", () => {
    const links = findTrackConnections(tracks, "a");
    expect(links.map((l) => [l.trackId, l.kind])).toEqual([
      ["b", "artist"],
      ["c", "lineage"],
    ]);
    expect(findTrackConnections(tracks, "d")).toEqual([]);
    expect(findTrackConnections(tracks, "missing")).toEqual([]);
  });

  it("treats seasons of one show as the same work", () => {
    const seasons = [
      makeTrack({ id: "a", artist: "X", animeTitle: "주술회전" }),
      makeTrack({ id: "b", artist: "Y", animeTitle: "주술회전 2기" }),
      makeTrack({
        id: "c",
        artist: "Z",
        animeTitle: "주술사 이야기",
        bpmVibe: "",
      }),
    ];
    expect(findTrackConnections(seasons, "a").map((l) => l.trackId)).toEqual([
      "b",
    ]);
  });

  it("does not treat a shared vocal synth as the same work", () => {
    const miku = { scene: "vocaloid", animeTitle: "하츠네 미쿠" } as const;
    const pair = [
      makeTrack({ ...miku, id: "a", artist: "Neru", bpmVibe: "162 BPM · 록" }),
      makeTrack({ ...miku, id: "b", artist: "Omoi", bpmVibe: "90 BPM · 팝" }),
    ];
    expect(findTrackConnections(pair, "a")).toEqual([]);
    expect(describeTransition(pair[0], pair[1]).summary).not.toContain("작품");

    // 작품 이름에 가려지던 계보가 드러난다.
    const producers = [
      makeTrack({ ...miku, id: "a", artist: "wowaka" }),
      makeTrack({ ...miku, id: "b", artist: "DECO*27" }),
    ];
    expect(findTrackConnections(producers, "a")[0].kind).toBe("lineage");
  });

  it("matches a shared composer across different performers", () => {
    const pair = [
      makeTrack({
        id: "a",
        artist: "X",
        animeTitle: "가나다라",
        composer: "神前暁",
      }),
      makeTrack({
        id: "b",
        artist: "Y",
        animeTitle: "마바사아",
        composer: "神前暁",
      }),
    ];
    expect(findTrackConnections(pair, "a")[0]).toMatchObject({
      kind: "composer",
      detail: "神前暁",
    });
  });
});

describe("findLineages", () => {
  it("does not match a name inside another English word", () => {
    const ids = (artist: string) =>
      findLineages(makeTrack({ artist, artistRomaji: "" })).map((l) => l.id);
    expect(ids("SawanoHiroyuki[nZk]:Aimer")).toContain("sawano");
    expect(ids("SawanoHiroyuki[nZk]:mizuki")).toEqual(["sawano"]);
    expect(ids("Aimersoft")).toEqual([]);
    expect(ids("supercell")).toEqual(["vocaloid-producers", "ryo-supercell"]);
  });
});

describe("findLineages with Japanese names", () => {
  const ids = (artist: string, artistRomaji = "") =>
    findLineages(makeTrack({ artist, artistRomaji })).map((l) => l.id);

  it("does not confuse artists who share part of a name", () => {
    expect(ids("水樹奈々", "Nana Mizuki")).toEqual([]);
    expect(ids("ハチミツロケット")).toEqual([]);
  });

  it("still finds names next to separators", () => {
    expect(ids("ハチ feat. 初音ミク")).toEqual(["vocaloid-producers"]);
    expect(ids("ハチミツロケット × ハチ")).toEqual(["vocaloid-producers"]);
    expect(ids("放課後ティータイム[平沢唯(CV:豊崎愛生)]")).toEqual([
      "girls-band",
    ]);
  });
});

describe("describeTransition", () => {
  it("reports the direction of the energy change", () => {
    const calm = makeTrack({
      id: "a",
      artist: "X",
      animeTitle: "가",
      energy: 30,
    });
    const loud = makeTrack({
      id: "b",
      artist: "Y",
      animeTitle: "나",
      energy: 90,
      bpmVibe: "190 BPM",
    });
    expect(describeTransition(calm, loud).summary).toContain("끌어올립니다");
    expect(describeTransition(loud, calm).energyDelta).toBe(-60);
  });
});
