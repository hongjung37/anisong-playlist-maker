import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extendPlaylistWithGemini } from "@/lib/gemini-curator";
import {
  ARC_ROLE_LABELS,
  assignRoles,
  buildSetlistArc,
  insertByArc,
  planAddedRoles,
  planArcRoles,
} from "@/lib/setlist-arc";
import type { PlaylistTrack } from "@/types/playlist";
import { makePlaylist, makeTrack, makeTracks } from "./helpers";

const create = vi.hoisted(() => vi.fn());
vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    interactions = { create };
  },
}));

beforeEach(() => create.mockReset());
afterEach(() => vi.unstubAllEnvs());

const ENERGY = { opening: 60, build: 70, peak: 94, shift: 40, encore: 75 };
const ORDER = ["opening", "build", "peak", "shift", "encore"];

const setlist = (count: number) =>
  planArcRoles(count).map((role, i) =>
    makeTrack({
      id: `old${i}`,
      title: `기존 ${i}`,
      artist: `가수 ${i}`,
      energy: ENERGY[role],
      setlistSection: ARC_ROLE_LABELS[role],
    })
  );
const labelled = (labels: string[]) =>
  labels.map((setlistSection, i) =>
    makeTrack({ id: `old${i}`, artist: `가수 ${i}`, setlistSection })
  );
const fresh = (labels: string[]) =>
  labels.map((setlistSection, i) =>
    makeTrack({
      id: `new${i}`,
      title: `새 곡 ${i}`,
      artist: `새 가수 ${i}`,
      setlistSection,
    })
  );
const oldIds = (tracks: PlaylistTrack[]) =>
  tracks.map((t) => t.id).filter((id) => id.startsWith("old"));
const sectionRoles = (tracks: PlaylistTrack[]) =>
  buildSetlistArc(tracks).sections.map((s) => s.role);

describe("planAddedRoles", () => {
  it("어떤 길이에서도 요청한 곡 수만큼 자리를 정한다", () => {
    for (let count = 1; count <= 55; count += 1) {
      expect(planAddedRoles(setlist(count), 5)).toHaveLength(5);
    }
  });

  it("앵콜 없이 끝난 셋리에는 앵콜을 채운다", () => {
    const tracks = labelled([
      "오프닝",
      "빌드업",
      "빌드업",
      "피크",
      "피크",
      "감정 전환",
      "감정 전환",
    ]);
    expect(planAddedRoles(tracks, 5)).toContain("encore");
  });

  it("섹션이 되돌아가거나 읽을 수 없으면 정하지 않는다", () => {
    expect(planAddedRoles(labelled(["피크", "빌드업"]), 5)).toBeNull();
    expect(planAddedRoles(labelled(["오프닝", "내 섹션"]), 5)).toBeNull();
  });
});

describe("assignRoles", () => {
  it("맞는 섹션은 그대로 쓰고 나머지는 에너지로 채운다", () => {
    const [calm, loud] = makeTracks([20, 95]);
    const encore = makeTrack({ id: "e", setlistSection: "앵콜" });
    const result = assignRoles(
      [loud, calm, encore],
      ["peak", "shift", "encore"]
    );
    expect(result.map((t) => [t.id, t.setlistSection])).toEqual([
      [loud.id, "피크"],
      [calm.id, "감정 전환"],
      ["e", "앵콜"],
    ]);
  });
});

describe("insertByArc", () => {
  it("5곡씩 거듭 추가해도 흐름이 되돌아가지 않는다", () => {
    let tracks = setlist(12);
    for (let round = 0; round < 6; round += 1) {
      const roles = planAddedRoles(tracks, 5)!;
      const added = roles.map((role, i) =>
        makeTrack({
          id: `new${round}-${i}`,
          artist: `새 가수 ${round}-${i}`,
          energy: ENERGY[role] + i,
          setlistSection: ARC_ROLE_LABELS[role],
        })
      );
      tracks = insertByArc(tracks, added);
      expect(sectionRoles(tracks)).toEqual(ORDER);
    }
    expect(tracks).toHaveLength(42);
    expect(oldIds(tracks)).toEqual(setlist(12).map((t) => t.id));
    expect(tracks[0].id).toBe("old0");
    expect(tracks[41].id).toBe("old11");
  });

  it("없던 섹션은 제자리에 새로 만든다", () => {
    const tracks = insertByArc(
      labelled(["오프닝", "피크"]),
      fresh(["빌드업", "감정 전환", "앵콜"])
    );
    expect(sectionRoles(tracks)).toEqual(ORDER);
  });

  it("사용자가 쓰던 섹션 이름을 따른다", () => {
    const tracks = insertByArc(
      labelled(["도입", "클라이맥스", "클라이맥스"]),
      fresh(["피크"])
    );
    expect(tracks.map((t) => t.setlistSection)).toEqual([
      "도입",
      "클라이맥스",
      "클라이맥스",
      "클라이맥스",
    ]);
  });

  it("섹션 안에서 에너지가 가장 매끄러운 자리를 고른다", () => {
    const tracks = [60, 65, 85, 95].map((energy, i) =>
      makeTrack({
        id: `old${i}`,
        artist: `가수 ${i}`,
        energy,
        setlistSection: ["오프닝", "빌드업", "빌드업", "피크"][i],
      })
    );
    const [added] = fresh(["빌드업"]);
    const result = insertByArc(tracks, [{ ...added, energy: 75 }]);
    expect(result.map((t) => t.energy)).toEqual([60, 65, 75, 85, 95]);
  });

  it("섹션이 뒤섞인 셋리는 순서를 두고 뒤에 잇는다", () => {
    const mixed = labelled(["피크", "빌드업", "감정 전환"]);
    const result = insertByArc(mixed, fresh(["오프닝", "피크"]));
    expect(result.map((t) => t.id)).toEqual([
      "old0",
      "old1",
      "old2",
      "new0",
      "new1",
    ]);
    expect(result.slice(-2).map((t) => t.setlistSection)).toEqual([
      "감정 전환",
      "감정 전환",
    ]);
  });

  it("섹션 이름이 없는 셋리와 한 곡짜리 셋리도 받는다", () => {
    const plain = insertByArc(
      makeTracks([50, 60, 90, 40, 70]),
      fresh(["피크"])
    );
    expect(sectionRoles(plain)).toEqual(ORDER);
    const single = insertByArc(labelled(["앵콜"]), fresh(["앵콜"]));
    expect(single.map((t) => t.id)).toEqual(["old0", "new0"]);
  });
});

describe("extendPlaylistWithGemini", () => {
  it("AI가 피크부터 다시 시작해도 셋리는 한 번만 흐른다", async () => {
    vi.stubEnv("GEMINI_API_KEY", "key");
    // 실제로 겪은 답: 이미 끝난 셋리 뒤에서 피크 → 감정 전환 → 앵콜을 반복했다.
    const answer = [
      "피크",
      "피크",
      "감정 전환",
      "앵콜",
      "앵콜",
      "앵콜",
      "앵콜",
    ];
    create.mockResolvedValue({
      output_text: JSON.stringify({ tracks: fresh(answer) }),
    });
    const tracks = setlist(12);
    const added = await extendPlaylistWithGemini({
      currentPlaylist: makePlaylist(tracks),
      addCount: 5,
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].input).toContain("필요한 자리:");
    expect(added).toHaveLength(5);
    const result = insertByArc(tracks, added);
    expect(sectionRoles(result)).toEqual(ORDER);
    expect(result[16].id).toBe("old11");
  });

  it("키가 없는 샘플 모드도 같은 흐름을 지킨다", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const tracks = setlist(12);
    const added = await extendPlaylistWithGemini({
      currentPlaylist: makePlaylist(tracks),
      addCount: 5,
    });
    expect(added).toHaveLength(5);
    expect(sectionRoles(insertByArc(tracks, added))).toEqual(ORDER);
  });
});
