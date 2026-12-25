import { describe, expect, it } from "vitest";
import { replaceTrack } from "@/lib/playlist-utils";
import { GeneratedPlaylistSchema } from "@/lib/schemas";
import {
  arrangeByArc,
  captureOrder,
  ensureSections,
  moveTrack,
  restoreOrder,
} from "@/lib/setlist-arc";
import { toPublicPlaylist } from "@/lib/share";
import type { PlaylistTrack } from "@/types/playlist";
import { makePlaylist, makeTrack, makeTracks } from "./helpers";

const original = ensureSections(
  makeTracks([95, 40, 70, 55, 88, 62, 91, 47, 76, 83])
);
const order = captureOrder(original);
const arranged = arrangeByArc(original);
const ids = (tracks: PlaylistTrack[]) => tracks.map((t) => t.id);

describe("흐름 다듬기 되돌리기", () => {
  it("순서와 섹션을 다듬기 전 그대로 돌려놓는다", () => {
    expect(ids(arranged)).not.toEqual(ids(original));
    expect(restoreOrder(arranged, order)).toEqual(original);
  });

  it("다듬은 뒤 손으로 옮긴 곡이 있어도 원래 순서로 돌아간다", () => {
    const moved = moveTrack(arranged, 0, 7);
    expect(restoreOrder(moved, order)).toEqual(original);
  });

  it("그 사이 찾은 영상은 남기고, 지운 곡은 되살리지 않는다", () => {
    const edited = arranged
      .filter((t) => t.id !== "t3")
      .map((t) =>
        t.id === "t0" ? { ...t, youtubeVideoId: "abcdefghijk" } : t
      );
    const restored = restoreOrder(edited, order);
    expect(ids(restored)).toEqual(ids(original).filter((id) => id !== "t3"));
    expect(restored[0].youtubeVideoId).toBe("abcdefghijk");
  });

  it("그 사이 추가한 곡은 원래 곡의 순서를 건드리지 않고 남긴다", () => {
    const added = makeTrack({
      id: "new",
      title: "새 곡",
      artist: "새 가수",
      energy: 90,
      setlistSection: "피크",
    });
    const restored = restoreOrder([...arranged, added], order);
    expect(restored).toHaveLength(original.length + 1);
    expect(ids(restored).filter((id) => id !== "new")).toEqual(ids(original));
    expect(restored.find((t) => t.id === "new")?.setlistSection).toBe("피크");
  });

  it("교체한 곡은 원래 곡이 있던 자리로 돌아간다", () => {
    const playlist = makePlaylist(arranged, { orderBeforeArrange: order });
    const replacement = makeTrack({ id: "swap", title: "바꾼 곡" });
    const next = replaceTrack(playlist, "t4", replacement);
    const restored = restoreOrder(next.tracks, next.orderBeforeArrange!);
    expect(ids(restored)).toEqual(
      ids(original).map((id) => (id === "t4" ? "swap" : id))
    );
  });

  it("저장할 때는 남고 공유할 때는 빠진다", () => {
    const playlist = makePlaylist(arranged, { orderBeforeArrange: order });
    const saved = GeneratedPlaylistSchema.parse(
      JSON.parse(JSON.stringify(playlist))
    );
    expect(saved.orderBeforeArrange).toEqual(order);
    expect(toPublicPlaylist(playlist)).not.toHaveProperty("orderBeforeArrange");
  });
});
