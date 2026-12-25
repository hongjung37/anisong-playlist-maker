import { describe, expect, it } from "vitest";
import { smoothPath } from "@/lib/arc-geometry";
import { withRo } from "@/lib/josa";
import {
  arrangeByArc,
  buildSetlistArc,
  describeArc,
  ensureSections,
  estimateBrightness,
  estimateEnergy,
  keepSectionsInPlace,
  moveTrack,
  parseBpm,
  planArcRoles,
  resolveArcRole,
  trimSetlist,
} from "@/lib/setlist-arc";
import { makeTrack, makeTracks } from "./helpers";

describe("energy estimation", () => {
  it("reads BPM from the vibe text and rejects impossible values", () => {
    expect(parseBpm("222.22 BPM · 해피하드코어")).toBe(222.22);
    expect(parseBpm("서정적인 발라드")).toBeNull();
    expect(parseBpm("999 BPM")).toBeNull();
  });

  it("ranks a fast hardcore track above a slow ballad and stays in 0-100", () => {
    const fast = estimateEnergy({ bpmVibe: "222 BPM · 하드코어 질주 폭발" });
    const slow = estimateEnergy({ bpmVibe: "70 BPM · 잔잔한 서정 발라드" });
    expect(fast).toBeGreaterThan(slow + 50);
    expect(fast).toBeLessThanOrEqual(100);
    expect(slow).toBeGreaterThanOrEqual(0);
  });

  it("prefers the value given by the curator over the estimate", () => {
    expect(estimateEnergy({ bpmVibe: "200 BPM · 질주", energy: 12 })).toBe(12);
    expect(estimateEnergy({ bpmVibe: "130 BPM", energy: NaN })).toBe(55);
  });

  it("separates bright from dark vibes", () => {
    expect(estimateBrightness({ bpmVibe: "청량한 해피 팝" })).toBeGreaterThan(
      70
    );
    expect(estimateBrightness({ bpmVibe: "다크 고딕" })).toBeLessThan(35);
  });
});

describe("sections", () => {
  it("maps free-form labels onto roles", () => {
    expect(resolveArcRole("오프닝")).toBe("opening");
    expect(resolveArcRole("앵콜 확장")).toBe("encore");
    expect(resolveArcRole("감정 전환")).toBe("shift");
    expect(resolveArcRole("클라이맥스")).toBe("peak");
    expect(resolveArcRole("알 수 없음")).toBeNull();
  });

  it("plans exactly one role per track for every setlist size", () => {
    for (let count = 0; count <= 60; count += 1) {
      const roles = planArcRoles(count);
      expect(roles).toHaveLength(count);
      if (count >= 5) expect(new Set(roles).size).toBe(5);
    }
  });

  it("fills sections only when none exist", () => {
    const plain = makeTracks([50, 60, 70, 80, 60]);
    expect(ensureSections(plain).every((t) => t.setlistSection)).toBe(true);
    const labelled = [{ ...plain[0], setlistSection: "내 섹션" }, plain[1]];
    expect(ensureSections(labelled)).toBe(labelled);
  });
});

describe("arrangeByArc", () => {
  const tracks = makeTracks([20, 95, 40, 70, 88, 55, 62, 75, 91, 35, 66, 80]);

  it("keeps the same songs and puts the strongest ones in the peak", () => {
    const arranged = arrangeByArc(tracks);
    expect(arranged.map((t) => t.id).sort()).toEqual(
      tracks.map((t) => t.id).sort()
    );
    const arc = buildSetlistArc(arranged);
    expect(arc.points[arc.peakIndex].role).toBe("peak");
    expect(arc.sections.map((s) => s.role)).toEqual([
      "opening",
      "build",
      "peak",
      "shift",
      "encore",
    ]);
  });

  it("is deterministic", () => {
    const once = arrangeByArc(tracks);
    expect(arrangeByArc(tracks)).toEqual(once);
    // 에너지가 같은 곡이 많아도, 다듬은 셋리를 또 다듬으면 그대로다.
    const ties = arrangeByArc(makeTracks([50, 80, 50, 80, 50, 80, 50, 50, 90]));
    expect(arrangeByArc(ties)).toEqual(ties);
    expect(arrangeByArc([...ties].reverse())).toEqual(ties);
  });

  it("separates back-to-back songs by one artist when a similar song exists", () => {
    const sameArtist = makeTracks([60, 61, 62, 63, 64, 65, 66, 67]).map(
      (track, i) => (i < 2 ? { ...track, artist: "같은 가수" } : track)
    );
    const arranged = arrangeByArc(sameArtist);
    const adjacent = arranged.some(
      (track, i) => i > 0 && track.artist === arranged[i - 1].artist
    );
    expect(adjacent).toBe(false);
  });
});

describe("reordering", () => {
  const tracks = ["오프닝", "오프닝", "피크", "피크"].map((section, i) =>
    makeTrack({ id: `t${i}`, setlistSection: section })
  );

  it("gives a moved track the section of its new position", () => {
    const moved = moveTrack(tracks, 0, 3);
    expect(moved.map((t) => t.id)).toEqual(["t1", "t2", "t3", "t0"]);
    expect(moved[3].setlistSection).toBe("피크");
    expect(buildSetlistArc(moved).sections).toHaveLength(2);
  });

  it("returns the same array for out-of-range moves", () => {
    expect(moveTrack(tracks, 0, -1)).toBe(tracks);
    expect(moveTrack(tracks, 3, 4)).toBe(tracks);
  });

  it("keeps section layout after a shuffle", () => {
    const shuffled = keepSectionsInPlace(tracks, [...tracks].reverse());
    expect(shuffled.map((t) => t.setlistSection)).toEqual(
      tracks.map((t) => t.setlistSection)
    );
  });
});

describe("describeArc", () => {
  it("names the peak and the sharpest turn", () => {
    const text = describeArc(buildSetlistArc(makeTracks([50, 60, 90, 30, 70])));
    expect(text).toContain("3번 곡 2에서 90으로 가장 높고");
    expect(text).toContain("3번에서 4번으로 넘어갈 때 가장 크게 떨어집니다");
  });

  it("does not invent drama for a flat setlist", () => {
    expect(describeArc(buildSetlistArc(makeTracks([52, 55, 50, 54])))).toBe(
      "큰 굴곡 없이 에너지 50에서 55 사이로 고르게 이어집니다."
    );
  });

  it("handles empty and single-track setlists", () => {
    expect(describeArc(buildSetlistArc([]))).toBe("아직 곡이 없습니다.");
    expect(describeArc(buildSetlistArc(makeTracks([50])))).toContain("한 곡");
  });

  it("attaches the right particle to numbers", () => {
    expect([90, 91, 93, 96, 98, 100].map(withRo)).toEqual([
      "90으로",
      "91로",
      "93으로",
      "96으로",
      "98로",
      "100으로",
    ]);
  });
});

describe("smoothPath", () => {
  it("never overshoots the plotted range", () => {
    const path = smoothPath([
      { x: 0, y: 10 },
      { x: 10, y: 90 },
      { x: 20, y: 90 },
      { x: 30, y: 10 },
    ]);
    const ys = path
      .match(/-?\d+(?:\.\d+)? -?\d+(?:\.\d+)?/g)!
      .map((pair) => Number(pair.split(" ")[1]));
    expect(Math.max(...ys)).toBeLessThanOrEqual(90);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(10);
  });
});

describe("trimSetlist", () => {
  const sections = [
    ...Array<string>(2).fill("오프닝"),
    ...Array<string>(6).fill("빌드업"),
    ...Array<string>(3).fill("피크"),
    "감정 전환",
    ...Array<string>(3).fill("앵콜"),
  ];
  const tracks = sections.map((setlistSection, i) =>
    makeTrack({ id: `t${i}`, title: `노래${i}번`, setlistSection })
  );

  it("removes spares from the longest section and keeps the ending", () => {
    const trimmed = trimSetlist(tracks, 12);
    expect(trimmed).toHaveLength(12);
    expect(trimmed[0].id).toBe("t0");
    expect(trimmed.slice(-3).map((t) => t.id)).toEqual(["t12", "t13", "t14"]);
    expect(new Set(trimmed.map((t) => t.setlistSection)).size).toBe(5);
  });

  it("prefers to keep songs named in the introduction", () => {
    const trimmed = trimSetlist(tracks, 12, "노래7번에서 고조됩니다");
    expect(trimmed.some((t) => t.id === "t7")).toBe(true);
  });

  it("leaves a short setlist untouched and never empties one", () => {
    expect(trimSetlist(tracks, 20)).toHaveLength(15);
    expect(trimSetlist(tracks.slice(0, 3), 1)).toHaveLength(1);
  });
});
