import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createShare,
  deleteShare,
  getShare,
  isAllowedCoverUrl,
  isShareId,
  toPublicPlaylist,
} from "@/lib/share";
import { readUserData } from "@/lib/profile-store";
import { makePlaylist, makeTrack } from "./helpers";

beforeEach(() => {
  vi.stubEnv("ANITUNE_STORAGE", "memory");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe("toPublicPlaylist", () => {
  it("drops private fields", () => {
    const shared = toPublicPlaylist(
      makePlaylist(
        [makeTrack({ inUserLibrary: true, youtubeCandidateIds: ["x"] })],
        {
          sourceRequest: {
            seeds: ["비밀 시드"],
            moods: [],
            themeTypes: ["OP"],
            era: "ALL",
            trackCount: 5,
            prompt: "비밀 메모",
          },
        }
      )
    );
    const json = JSON.stringify(shared);
    expect(json).not.toContain("비밀");
    expect(json).not.toContain("inUserLibrary");
    expect(json).not.toContain("youtubeCandidateIds");
  });

  it("rebuilds links and refuses covers from unknown hosts", () => {
    const [track] = toPublicPlaylist(
      makePlaylist([
        makeTrack({
          youtubeUrl: "javascript:alert(1)",
          youtubeMusicUrl: "https://evil.example/",
          spotifyUrl: "javascript:alert(2)",
          coverImage: "http://169.254.169.254/latest/meta-data",
          youtubeVideoId: "abcdefghijk",
        }),
      ])
    ).tracks;
    expect(track.youtubeUrl).toBe(
      "https://www.youtube.com/watch?v=abcdefghijk"
    );
    expect(track.youtubeMusicUrl).toMatch(/^https:\/\/music\.youtube\.com\//);
    expect(track.spotifyUrl).toMatch(/^https:\/\/open\.spotify\.com\//);
    expect(track.coverImage).toBeNull();
  });

  it("checks the exact cover host, not a lookalike", () => {
    expect(isAllowedCoverUrl("https://s4.anilist.co/a.jpg")).toBe(true);
    expect(isAllowedCoverUrl("https://s4.anilist.co.evil.example/a.jpg")).toBe(
      false
    );
    expect(isAllowedCoverUrl("http://i.ytimg.com/a.jpg")).toBe(false);
    expect(isAllowedCoverUrl("not a url")).toBe(false);
  });
});

describe("share links", () => {
  const playlist = makePlaylist([makeTrack()]);

  it("reuses the link for identical content and separates owners", async () => {
    const first = await createShare(playlist, "owner-a");
    const again = await createShare(playlist, "owner-a");
    const other = await createShare(playlist, "owner-b");
    const edited = await createShare(
      { ...playlist, title: "고친 셋리" },
      "owner-a"
    );

    expect(isShareId(first.id)).toBe(true);
    expect(again.id).toBe(first.id);
    expect(again.createdAt).toBe(first.createdAt);
    expect(new Set([first.id, other.id, edited.id]).size).toBe(3);
  });

  it("lets only the owner delete", async () => {
    const share = await createShare(playlist, "owner-c");
    expect(await deleteShare(share.id, "someone-else")).toBe(false);
    expect(await getShare(share.id)).not.toBeNull();
    expect(await deleteShare(share.id, "owner-c")).toBe(true);
    expect(await getShare(share.id)).toBeNull();
  });

  it("lists every link its owner made, even after the setlist changed", async () => {
    const owner = "owner-list";
    const ids = async () =>
      (await readUserData(owner)).shares?.map((item) => item.id);
    const first = await createShare(playlist, owner);
    const second = await createShare({ ...playlist, title: "나중" }, owner);
    await createShare(playlist, owner);
    expect(await ids()).toEqual([second.id, first.id]);

    expect(await deleteShare(first.id, owner)).toBe(true);
    expect(await getShare(first.id)).toBeNull();
    expect(await ids()).toEqual([second.id]);
  });

  it("rejects malformed ids before touching storage", async () => {
    for (const id of ["../users/local", "", "ABCDEFGHIJKL", "short"]) {
      expect(await getShare(id)).toBeNull();
    }
  });

  it("refuses an empty setlist with a user-facing message", async () => {
    await expect(createShare(makePlaylist([]), "owner")).rejects.toMatchObject({
      name: "PublicError",
      status: 400,
    });
  });
});
