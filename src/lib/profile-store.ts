import crypto from "node:crypto";
import {
  readSessionCookie,
  SPOTIFY_COOKIE_NAME,
  YOUTUBE_COOKIE_NAME,
} from "@/lib/oauth";
import { isPublicDeployment } from "@/lib/server/deployment";
import { PublicError } from "@/lib/server/errors";
import { peekVisitorKey, resolveVisitorKey } from "@/lib/server/visitor";
import { getRepositories, sanitizeStorageKey } from "@/lib/storage";
import type {
  GeneratedPlaylist,
  KnownTrackItem,
  PlaylistGenerateRequest,
  PlaylistHistoryEntry,
  ShareSummary,
  StoredUserData,
  TasteProfile,
} from "@/types/playlist";

export const LOCAL_ACCOUNT_KEY = "local_default";

async function readLoginKey(): Promise<string | null> {
  // 누구인지는 암호화된 쿠키로 충분하다. 토큰 갱신에 묶어 두면 Google이 잠깐
  // 응답하지 않을 때 다른 계정의 보관함이 열린다.
  const [ytSession, spSession] = await Promise.all([
    readSessionCookie(YOUTUBE_COOKIE_NAME),
    readSessionCookie(SPOTIFY_COOKIE_NAME),
  ]);

  if (ytSession?.accountId) {
    return `yt_${sanitizeStorageKey(ytSession.accountId)}`;
  }
  // 이름은 사람마다 다르다는 보장이 없다. 채널을 확인하지 못한 방문자는 모두
  // 같은 기본 이름이라, 공개 서버에서 키로 쓰면 보관함 하나를 함께 쓰게 된다.
  if (ytSession?.displayName && !isPublicDeployment()) {
    const hash = crypto
      .createHash("sha256")
      .update(ytSession.displayName)
      .digest("hex")
      .slice(0, 12);
    return `yt_${hash}`;
  }
  if (spSession?.accountId) {
    return `sp_${sanitizeStorageKey(spSession.accountId)}`;
  }
  return null;
}

/** 저장할 보관함. 처음 온 방문자에게는 쿠키를 새로 준다. */
export async function resolveUserAccountKey(): Promise<string> {
  const loginKey = await readLoginKey();
  if (loginKey) return loginKey;
  return isPublicDeployment() ? resolveVisitorKey() : LOCAL_ACCOUNT_KEY;
}

/** 읽을 보관함. 아직 아무것도 저장하지 않은 방문자는 null이다. */
export async function peekUserAccountKey(): Promise<string | null> {
  const loginKey = await readLoginKey();
  if (loginKey) return loginKey;
  return isPublicDeployment() ? peekVisitorKey() : LOCAL_ACCOUNT_KEY;
}

function createEmptyUserData(accountKey: string): StoredUserData {
  return {
    accountKey,
    updatedAt: new Date().toISOString(),
    tasteProfile: null,
    lastPlaylist: null,
    playlistHistory: [],
    customPresets: [],
    manualKnownTracks: [],
    anilistUsername: null,
    shares: [],
    removedPlaylistHash: null,
  };
}

function normalizeUserData(
  accountKey: string,
  stored: Partial<StoredUserData> | null
): StoredUserData {
  if (!stored) return createEmptyUserData(accountKey);
  const list = <T>(value: T[] | undefined): T[] =>
    Array.isArray(value) ? value : [];
  return {
    accountKey,
    updatedAt: stored.updatedAt ?? new Date().toISOString(),
    tasteProfile: stored.tasteProfile ?? null,
    lastPlaylist: stored.lastPlaylist ?? null,
    playlistHistory: list(stored.playlistHistory),
    customPresets: list(stored.customPresets),
    manualKnownTracks: list(stored.manualKnownTracks),
    anilistUsername:
      typeof stored.anilistUsername === "string"
        ? stored.anilistUsername
        : null,
    shares: list(stored.shares),
    removedPlaylistHash: stored.removedPlaylistHash ?? null,
  };
}

export async function readUserData(
  accountKey?: string
): Promise<StoredUserData> {
  const key = accountKey ?? (await peekUserAccountKey());
  if (!key) return createEmptyUserData("");
  return normalizeUserData(key, await getRepositories().users.get(key));
}

/** null을 반환하는 mutator는 "바뀐 것 없음"을 뜻하며 파일을 쓰지 않는다. */
async function mutateUserData(
  accountKey: string | undefined,
  mutator: (current: StoredUserData) => StoredUserData | null
): Promise<StoredUserData> {
  const key = accountKey ?? (await resolveUserAccountKey());
  const saved = await getRepositories().users.update(key, (stored) => {
    const next = mutator(normalizeUserData(key, stored));
    return (
      next && {
        ...fitStorage(next, stored),
        updatedAt: new Date().toISOString(),
      }
    );
  });
  return normalizeUserData(key, saved);
}

/**
 * 공개 서버에서만 적용하는 한 사람 몫. 상한이 없으면 고정과 공유를 되풀이하는
 * 것만으로 서버 디스크를 채울 수 있다.
 */
export const MAX_PINNED_HISTORY = 50;
export const MAX_SHARES = 100;
export const MAX_USER_DATA_BYTES = 10_000_000;

/** 용량을 넘으면 고정하지 않은 오래된 셋리부터 뺀다. 그래도 넘으면 거절한다. */
function fitStorage(
  next: StoredUserData,
  stored: Partial<StoredUserData> | null
): StoredUserData {
  if (!isPublicDeployment()) return next;
  const sizeOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  let size = sizeOf(next);
  if (size <= MAX_USER_DATA_BYTES) return next;

  const playlistHistory = [...next.playlistHistory];
  // 방금 만든 셋리(0번)는 빼지 않는다.
  for (let i = playlistHistory.length - 1; i > 0; i -= 1) {
    if (size <= MAX_USER_DATA_BYTES) break;
    if (playlistHistory[i].pinned) continue;
    size -= sizeOf(playlistHistory[i]);
    playlistHistory.splice(i, 1);
  }
  // 이미 넘친 보관함에서도 지우는 것은 할 수 있어야 한다.
  if (size > MAX_USER_DATA_BYTES && size >= sizeOf(stored)) {
    throw new PublicError(
      "보관함이 가득 찼습니다. 고정한 셋리를 몇 개 지운 뒤 다시 시도해 주세요.",
      { status: 413 }
    );
  }
  return { ...next, playlistHistory };
}

export async function saveUserTasteProfile(
  tasteProfile: TasteProfile | null,
  accountKey?: string
): Promise<StoredUserData> {
  return saveUserState({ tasteProfile }, accountKey);
}

export const MAX_UNPINNED_HISTORY = 50;
const MAX_CUSTOM_PRESETS = 15;
const MAX_MANUAL_KNOWN_TRACKS = 500;

export async function hasOtherAccountFiles(
  currentKey: string
): Promise<boolean> {
  const ownKey = sanitizeStorageKey(currentKey);
  const keys = await getRepositories()
    .users.listKeys()
    .catch(() => []);
  return keys.some((key) => key !== ownKey);
}

function capPlaylistHistory(
  history: PlaylistHistoryEntry[]
): PlaylistHistoryEntry[] {
  let unpinnedSeen = 0;
  return history.filter((entry) => {
    if (entry.pinned) return true;
    unpinnedSeen += 1;
    return unpinnedSeen <= MAX_UNPINNED_HISTORY;
  });
}

export async function saveUserLastPlaylist(
  playlist: GeneratedPlaylist | null,
  options?: {
    appendHistory?: boolean;
    accountKey?: string;
    sourceRequest?: Omit<PlaylistGenerateRequest, "tasteProfile">;
  }
): Promise<StoredUserData> {
  return mutateUserData(options?.accountKey, (current) => {
    let nextHistory = current.playlistHistory;
    if (playlist && options?.appendHistory) {
      const entry: PlaylistHistoryEntry = {
        id: `pl-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`,
        createdAt: new Date().toISOString(),
        title: playlist.title,
        trackCount: playlist.tracks.length,
        mode: playlist.mode,
        ...(options.sourceRequest || playlist.sourceRequest
          ? { request: options.sourceRequest ?? playlist.sourceRequest }
          : {}),
        playlist,
      };
      nextHistory = capPlaylistHistory([
        entry,
        ...keepReplacedPlaylist(current, playlist),
      ]);
    }

    return {
      ...current,
      lastPlaylist: playlist,
      playlistHistory: nextHistory,
    };
  });
}

function canPinMore({ playlistHistory }: StoredUserData): boolean {
  return (
    !isPublicDeployment() ||
    playlistHistory.filter((entry) => entry.pinned).length < MAX_PINNED_HISTORY
  );
}

export async function toggleUserPlaylistHistoryPin(
  entryId: string,
  pinned?: boolean,
  accountKey?: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const target = current.playlistHistory.find((e) => e.id === entryId);
    if (!target) return null;
    const nextPinned = pinned ?? !target.pinned;
    if (nextPinned && !target.pinned && !canPinMore(current)) {
      throw new PublicError(
        `셋리는 ${MAX_PINNED_HISTORY}개까지 고정할 수 있습니다. 다른 셋리의 고정을 풀고 다시 시도해 주세요.`,
        { status: 400 }
      );
    }
    return {
      ...current,
      playlistHistory: current.playlistHistory.map((entry) =>
        entry === target ? { ...entry, pinned: nextPinned } : entry
      ),
    };
  });
}

export async function restoreUserPlaylistHistoryEntry(
  entry: PlaylistHistoryEntry,
  index?: number,
  accountKey?: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const filtered = current.playlistHistory.filter(
      (item) => item.id !== entry.id
    );
    const insertAt =
      typeof index === "number" && index >= 0 && index <= filtered.length
        ? index
        : 0;
    const nextHistory = [...filtered];
    const pinned =
      entry.pinned && canPinMore({ ...current, playlistHistory: filtered });
    nextHistory.splice(insertAt, 0, { ...entry, pinned });
    return {
      ...current,
      playlistHistory: capPlaylistHistory(nextHistory),
    };
  });
}

export type UserStatePatch = Partial<
  Pick<
    StoredUserData,
    "tasteProfile" | "lastPlaylist" | "customPresets" | "anilistUsername"
  >
> & {
  /** 고친 것이 아니라 다른 셋리를 연 것이다. 보던 셋리의 수정본을 남긴다. */
  opensAnotherPlaylist?: boolean;
};

/** 넘어온 필드만 한 번의 쓰기로 바꾼다. 일부만 저장되는 상태가 생기지 않는다. */
export async function saveUserState(
  patch: UserStatePatch,
  accountKey?: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const next = { ...current };
    if (patch.tasteProfile !== undefined) {
      next.tasteProfile = patch.tasteProfile;
    }
    if (patch.lastPlaylist !== undefined) {
      if (patch.opensAnotherPlaylist && patch.lastPlaylist) {
        next.playlistHistory = capPlaylistHistory(
          keepReplacedPlaylist(current, patch.lastPlaylist)
        );
      }
      next.lastPlaylist = patch.lastPlaylist;
    }
    if (patch.customPresets !== undefined) {
      next.customPresets = patch.customPresets.slice(0, MAX_CUSTOM_PRESETS);
    }
    if (patch.anilistUsername !== undefined) {
      next.anilistUsername = patch.anilistUsername?.trim() || null;
    }
    const changed = Object.values(patch).some((value) => value !== undefined);
    return changed ? next : null;
  });
}

export async function removeUserPlaylistHistoryEntry(
  entryId: string,
  accountKey?: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const removed = current.playlistHistory.find((e) => e.id === entryId);
    if (!removed) return null;
    // 열려 있는 셋리를 지웠으면, 다른 셋리로 넘어갈 때 다시 담지 않는다.
    // 지운 뒤에 더 고치면 해시가 달라져 새 셋리로 남는다.
    const removedHash = hashEdits(removed.playlist);
    const isOpen =
      current.lastPlaylist && hashEdits(current.lastPlaylist) === removedHash;
    return {
      ...current,
      playlistHistory: current.playlistHistory.filter((e) => e !== removed),
      ...(isOpen ? { removedPlaylistHash: removedHash } : {}),
    };
  });
}

export async function saveUserAniListUsername(
  anilistUsername: string | null,
  accountKey?: string
): Promise<StoredUserData> {
  return saveUserState({ anilistUsername }, accountKey);
}

function normalizeKnownTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(
      /[\s\-_'"`~!@#$%^&*+=[\]{}();:,.<>?/\\|！？・〜～『』「」【】（）()]/g,
      ""
    );
}

export async function addUserShare(
  share: ShareSummary,
  accountKey: string
): Promise<void> {
  await mutateUserData(accountKey, (current) => {
    const shares = current.shares ?? [];
    if (shares.some((item) => item.id === share.id)) return null;
    if (isPublicDeployment() && shares.length >= MAX_SHARES) {
      throw new PublicError(
        `공유 링크는 ${MAX_SHARES}개까지 만들 수 있습니다. 쓰지 않는 링크를 지우고 다시 시도해 주세요.`,
        { status: 400 }
      );
    }
    return { ...current, shares: [share, ...shares] };
  });
}

export async function removeUserShare(
  id: string,
  accountKey: string
): Promise<void> {
  await mutateUserData(accountKey, (current) => {
    const shares = (current.shares ?? []).filter((item) => item.id !== id);
    if (shares.length === (current.shares ?? []).length) return null;
    return { ...current, shares };
  });
}

/**
 * 사람이 고친 부분만 비교한다. 재생하면서 찾은 영상까지 따지면 듣기만 한 셋리도
 * 보관함에 한 번 더 들어간다.
 */
function describeEdits(playlist: GeneratedPlaylist): string {
  return JSON.stringify([
    playlist.title,
    playlist.description,
    playlist.tracks.map((track) => track.id),
  ]);
}

function hashEdits(playlist: GeneratedPlaylist): string {
  return crypto
    .createHash("sha256")
    .update(describeEdits(playlist))
    .digest("hex")
    .slice(0, 16);
}

/** 고치던 셋리는 보관함의 원본과 다를 수 있다. 다르면 한 항목으로 남긴다. */
function keepReplacedPlaylist(
  current: StoredUserData,
  replacement: GeneratedPlaylist
): PlaylistHistoryEntry[] {
  const { lastPlaylist, playlistHistory, updatedAt } = current;
  if (!lastPlaylist || lastPlaylist.tracks.length === 0) return playlistHistory;
  const saved = hashEdits(lastPlaylist);
  const alreadyKept = [replacement, ...playlistHistory.map((e) => e.playlist)];
  if (
    current.removedPlaylistHash === saved ||
    alreadyKept.some((playlist) => hashEdits(playlist) === saved)
  ) {
    return playlistHistory;
  }
  return [
    {
      id: `pl-kept-${saved}`,
      createdAt: updatedAt,
      title: lastPlaylist.title,
      trackCount: lastPlaylist.tracks.length,
      mode: lastPlaylist.mode,
      ...(lastPlaylist.sourceRequest
        ? { request: lastPlaylist.sourceRequest }
        : {}),
      playlist: lastPlaylist,
    },
    ...playlistHistory,
  ];
}

/**
 * 보고 있던 셋리만 다른 보관함으로 복사한다. 원래 보관함은 그대로 둔다.
 * 계정 화면에서 바로 저장할 수 있게 셋리와 그 보관함 항목만 가져간다.
 */
export async function copyOpenPlaylist(
  fromKey: string,
  toKey: string
): Promise<void> {
  const source = await readUserData(fromKey);
  if (!source.lastPlaylist) return;
  const open = hashEdits(source.lastPlaylist);
  await mergeUserData(
    {
      ...createEmptyUserData(fromKey),
      lastPlaylist: source.lastPlaylist,
      removedPlaylistHash: source.removedPlaylistHash,
      playlistHistory: source.playlistHistory
        .filter((entry) => hashEdits(entry.playlist) === open)
        .slice(0, 1),
    },
    toKey
  );
}

/**
 * source의 내용을 계정에 합친다. 방금 보던 셋리는 그대로 이어서 보여 주고,
 * 취향이나 프리셋처럼 겹치는 설정은 계정에 있던 것을 앞세운다.
 */
export async function mergeUserData(
  source: StoredUserData,
  accountKey: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const uniqueBy = <T>(items: T[], keyOf: (item: T) => string): T[] => {
      const seen = new Set<string>();
      return items.filter((item) => {
        const key = keyOf(item);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    };
    const history = uniqueBy(
      [
        ...source.playlistHistory,
        ...(source.lastPlaylist
          ? keepReplacedPlaylist(current, source.lastPlaylist)
          : current.playlistHistory),
      ],
      (entry) => entry.id
    ).sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    return {
      ...current,
      lastPlaylist: source.lastPlaylist ?? current.lastPlaylist,
      removedPlaylistHash: source.lastPlaylist
        ? source.removedPlaylistHash
        : current.removedPlaylistHash,
      playlistHistory: capPlaylistHistory(history),
      tasteProfile: current.tasteProfile ?? source.tasteProfile,
      anilistUsername: current.anilistUsername ?? source.anilistUsername,
      customPresets: uniqueBy(
        [...(current.customPresets ?? []), ...(source.customPresets ?? [])],
        (preset) => preset.id
      ).slice(0, MAX_CUSTOM_PRESETS),
      manualKnownTracks: uniqueBy(
        [
          ...(source.manualKnownTracks ?? []),
          ...(current.manualKnownTracks ?? []),
        ],
        (track) => track.videoId ?? normalizeKnownTitle(track.rawTitle)
      ).slice(0, MAX_MANUAL_KNOWN_TRACKS),
      shares: uniqueBy(
        [...(source.shares ?? []), ...(current.shares ?? [])],
        (share) => share.id
      ),
    };
  });
}

export async function toggleUserManualKnownTrack(
  track: KnownTrackItem,
  known: boolean,
  accountKey?: string
): Promise<StoredUserData> {
  return mutateUserData(accountKey, (current) => {
    const existing = current.manualKnownTracks ?? [];
    const targetNorm = normalizeKnownTitle(track.rawTitle);

    const matchesTrack = (item: KnownTrackItem) => {
      if (track.videoId && item.videoId && track.videoId === item.videoId) {
        return true;
      }
      return (
        targetNorm.length >= 2 &&
        normalizeKnownTitle(item.rawTitle) === targetNorm
      );
    };

    let nextList: KnownTrackItem[];
    if (known) {
      const filtered = existing.filter((item) => !matchesTrack(item));
      nextList = [track, ...filtered].slice(0, MAX_MANUAL_KNOWN_TRACKS);
    } else {
      nextList = existing.filter((item) => !matchesTrack(item));
    }

    return {
      ...current,
      manualKnownTracks: nextList,
    };
  });
}
