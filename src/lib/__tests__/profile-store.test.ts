import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  hasOtherAccountFiles,
  MAX_UNPINNED_HISTORY,
  readUserData,
  removeUserPlaylistHistoryEntry,
  restoreUserPlaylistHistoryEntry,
  saveUserLastPlaylist,
  saveUserState,
  toggleUserPlaylistHistoryPin,
} from "@/lib/profile-store";
import type { GeneratedPlaylist } from "@/types/playlist";

function makePlaylist(title: string): GeneratedPlaylist {
  return {
    title,
    description: `${title} description`,
    curatorSummary: "summary",
    mode: "demo-fallback",
    tracks: [
      {
        id: `t-${title}`,
        title: `Song ${title}`,
        titleRomaji: `Song ${title}`,
        artist: "Artist",
        artistRomaji: "Artist",
        animeTitle: "Anime",
        animeTitleJapanese: "アニメ",
        animeTitleRomaji: "Anime",
        themeType: "OP",
        themeLabel: "OP1",
        year: 2024,
        bpmVibe: "fast",
        reason: "good",
        coverImage: null,
        youtubeVideoId: "abc123def45",
        youtubeUrl: "https://www.youtube.com/watch?v=abc123def45",
        youtubeMusicUrl: "https://music.youtube.com/watch?v=abc123def45",
        spotifyUri: null,
        spotifyUrl: "https://open.spotify.com",
      },
    ],
  };
}

describe("profile-store history pin, cap, restore & account hint", () => {
  let tempDir = "";

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "anitune-profile-test-"));
    vi.spyOn(process, "cwd").mockReturnValue(tempDir);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it("saves several fields with one write and leaves the rest alone", async () => {
    const accountKey = "local_default";
    await saveUserLastPlaylist(makePlaylist("Kept"), { accountKey });
    const writes = vi.spyOn(fs, "writeFile");
    const saved = await saveUserState(
      { anilistUsername: "  jung  ", customPresets: [], tasteProfile: null },
      accountKey
    );
    expect(writes).toHaveBeenCalledTimes(1);
    expect(saved.anilistUsername).toBe("jung");
    expect(saved.lastPlaylist?.title).toBe("Kept");

    await saveUserState({}, accountKey);
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("saves sourceRequest, pins entries, and never evicts pinned items past MAX_UNPINNED_HISTORY", async () => {
    const accountKey = "test_user";

    await saveUserLastPlaylist(makePlaylist("Favorite Set"), {
      appendHistory: true,
      accountKey,
      sourceRequest: {
        scenes: ["anime"],
        seeds: ["Bocchi"],
        moods: [],
        themeTypes: ["OP"],
        era: "2020s",
        trackCount: 12,
      },
    });

    const initial = await readUserData(accountKey);
    expect(initial.playlistHistory).toHaveLength(1);
    const favId = initial.playlistHistory[0].id;
    expect(initial.playlistHistory[0].request?.seeds).toEqual(["Bocchi"]);

    const pinnedState = await toggleUserPlaylistHistoryPin(
      favId,
      true,
      accountKey
    );
    expect(pinnedState.playlistHistory[0].pinned).toBe(true);

    for (let i = 0; i < MAX_UNPINNED_HISTORY + 5; i += 1) {
      await saveUserLastPlaylist(makePlaylist(`Set ${i}`), {
        appendHistory: true,
        accountKey,
      });
    }

    const after = await readUserData(accountKey);
    expect(after.playlistHistory.some((e) => e.id === favId)).toBe(true);
    const unpinnedCount = after.playlistHistory.filter((e) => !e.pinned).length;
    expect(unpinnedCount).toBe(MAX_UNPINNED_HISTORY);
  });

  it("removes and restores history entry at its previous index", async () => {
    const accountKey = "test_restore";
    await saveUserLastPlaylist(makePlaylist("First"), {
      appendHistory: true,
      accountKey,
    });
    await saveUserLastPlaylist(makePlaylist("Second"), {
      appendHistory: true,
      accountKey,
    });
    await saveUserLastPlaylist(makePlaylist("Third"), {
      appendHistory: true,
      accountKey,
    });

    const before = await readUserData(accountKey);
    const removedEntry = before.playlistHistory[1]; // "Second"
    expect(removedEntry.title).toBe("Second");

    const afterDelete = await removeUserPlaylistHistoryEntry(
      removedEntry.id,
      accountKey
    );
    expect(afterDelete.playlistHistory.map((e) => e.title)).toEqual([
      "Third",
      "First",
    ]);

    const afterRestore = await restoreUserPlaylistHistoryEntry(
      removedEntry,
      1,
      accountKey
    );
    expect(afterRestore.playlistHistory.map((e) => e.title)).toEqual([
      "Third",
      "Second",
      "First",
    ]);
  });

  it("detects when another account json file exists", async () => {
    expect(await hasOtherAccountFiles("local_default")).toBe(false);

    await saveUserLastPlaylist(makePlaylist("YT Saved"), {
      appendHistory: true,
      accountKey: "yt_sample123",
    });

    expect(await hasOtherAccountFiles("local_default")).toBe(true);
    expect(await hasOtherAccountFiles("yt_sample123")).toBe(false);
  });
});
