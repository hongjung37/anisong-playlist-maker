import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import type {
  YouTubeCacheDocument,
  YouTubeCacheEntry,
} from "@/lib/storage/types";
import type { PlaylistTrack } from "@/types/playlist";

export type { YouTubeCacheEntry } from "@/lib/storage/types";

export type CacheableTrack = Pick<PlaylistTrack, "title" | "artist"> & {
  titleRomaji?: string;
  artistRomaji?: string;
};

export function normalizeCacheToken(str: string): string {
  return str
    .toLowerCase()
    .replace(
      /[\s\-_'"`~!@#$%^&*+=[\]{}();:,.<>?/\\|！？・〜～『』「」【】（）()]/g,
      ""
    );
}

export function buildTrackCacheKeys(track: CacheableTrack): string[] {
  const titles = [track.title, track.titleRomaji ?? ""]
    .map(normalizeCacheToken)
    .filter((s) => s.length >= 2);
  const artists = [track.artist, track.artistRomaji ?? ""]
    .map(normalizeCacheToken)
    .filter((s) => s.length >= 2);

  const keys: string[] = [];
  for (const t of titles) {
    for (const a of artists) {
      const k = `${t}::${a}`;
      if (!keys.includes(k)) keys.push(k);
    }
  }
  return keys;
}

function normalizeCache(
  stored: Partial<YouTubeCacheDocument> | null
): YouTubeCacheDocument {
  return {
    version: 1,
    entries:
      stored?.entries && typeof stored.entries === "object"
        ? stored.entries
        : {},
  };
}

async function readCache(): Promise<YouTubeCacheDocument> {
  return normalizeCache(
    await getRepositories().youtubeCache.get(SINGLETON_KEY)
  );
}

/** mutator가 false를 반환하면 바뀐 것이 없다고 보고 파일을 쓰지 않는다. */
async function mutateCache(
  mutator: (cache: YouTubeCacheDocument) => boolean
): Promise<void> {
  await getRepositories().youtubeCache.update(SINGLETON_KEY, (stored) => {
    const cache = normalizeCache(stored);
    return mutator(cache) ? cache : null;
  });
}

export async function lookupCachedYouTubeMatch(
  track: CacheableTrack,
  excludeVideoIds: string[] = []
): Promise<{
  videoId: string;
  title: string;
  channelTitle?: string;
  candidateVideoIds: string[];
} | null> {
  const keys = buildTrackCacheKeys(track);
  if (keys.length === 0) return null;

  const cache = await readCache();
  const excluded = new Set(excludeVideoIds);

  for (const key of keys) {
    const entry = cache.entries[key];
    if (!entry) continue;

    const pool = Array.from(
      new Set([entry.videoId, ...(entry.candidateVideoIds ?? [])])
    ).filter((id) => Boolean(id) && !excluded.has(id));

    if (pool.length > 0) {
      return {
        videoId: pool[0],
        title: entry.title || track.title,
        channelTitle: entry.channelTitle,
        candidateVideoIds: pool,
      };
    }
  }

  return null;
}

export async function getUserKnownTrackKeys(
  accountKey?: string
): Promise<Set<string>> {
  const cache = await readCache();
  const keys = new Set<string>();
  for (const [key, entry] of Object.entries(cache.entries)) {
    if (accountKey) {
      if (Array.isArray(entry.knownByAccounts)) {
        if (entry.knownByAccounts.includes(accountKey)) {
          keys.add(key);
        }
      } else if (entry.isUserKnown) {
        keys.add(key);
      }
    } else if (entry.isUserKnown || (entry.knownByAccounts?.length ?? 0) > 0) {
      keys.add(key);
    }
  }
  return keys;
}

interface CacheableMatch {
  videoId: string;
  candidateVideoIds?: string[];
  title?: string;
  channelTitle?: string;
}

export async function saveCachedYouTubeMatch(
  track: CacheableTrack,
  match: CacheableMatch,
  options?: { isUserKnown?: boolean; accountKey?: string }
): Promise<void> {
  await saveCachedYouTubeBatch(
    [{ track, match, isUserKnown: options?.isUserKnown }],
    { accountKey: options?.accountKey }
  );
}

export async function saveCachedYouTubeBatch(
  items: Array<{
    track: CacheableTrack;
    match: CacheableMatch;
    isUserKnown?: boolean;
  }>,
  options?: { preserveExistingPrimary?: boolean; accountKey?: string }
): Promise<number> {
  if (items.length === 0) return 0;

  let updatedCount = 0;
  await mutateCache((cache) => {
    const now = new Date().toISOString();

    for (const { track, match, isUserKnown } of items) {
      const keys = buildTrackCacheKeys(track);
      if (keys.length === 0 || !match.videoId) continue;

      for (const key of keys) {
        const existing = cache.entries[key];
        const mergedIds =
          options?.preserveExistingPrimary && existing?.videoId
            ? Array.from(
                new Set([
                  existing.videoId,
                  ...(existing.candidateVideoIds ?? []),
                  match.videoId,
                  ...(match.candidateVideoIds ?? []),
                ])
              ).slice(0, 8)
            : Array.from(
                new Set([
                  match.videoId,
                  ...(match.candidateVideoIds ?? []),
                  ...(options?.preserveExistingPrimary
                    ? (existing?.candidateVideoIds ?? [])
                    : []),
                ])
              ).slice(0, 8);

        let nextKnownByAccounts = existing?.knownByAccounts
          ? [...existing.knownByAccounts]
          : undefined;
        let nextIsUserKnown = existing?.isUserKnown;

        if (typeof isUserKnown === "boolean") {
          if (options?.accountKey) {
            const set = new Set(nextKnownByAccounts ?? []);
            if (isUserKnown) {
              set.add(options.accountKey);
            } else {
              set.delete(options.accountKey);
            }
            nextKnownByAccounts = Array.from(set);
            nextIsUserKnown = nextKnownByAccounts.length > 0;
          } else {
            nextIsUserKnown = isUserKnown;
          }
        }

        const channelTitle =
          options?.preserveExistingPrimary && existing?.title
            ? existing.channelTitle
            : match.channelTitle;
        const entry: YouTubeCacheEntry = {
          videoId: mergedIds[0],
          candidateVideoIds: mergedIds,
          title:
            options?.preserveExistingPrimary && existing?.title
              ? existing.title
              : match.title || track.title,
          ...(channelTitle ? { channelTitle } : {}),
          artist:
            options?.preserveExistingPrimary && existing?.artist
              ? existing.artist
              : track.artist,
          updatedAt: now,
          isUserKnown: nextIsUserKnown,
          ...(nextKnownByAccounts !== undefined
            ? { knownByAccounts: nextKnownByAccounts }
            : {}),
        };
        cache.entries[key] = entry;
      }
      updatedCount += 1;
    }

    return updatedCount > 0;
  });
  return updatedCount;
}

/** "아는 곡" 표시를 다른 계정 키로 옮긴다. */
export async function transferKnownTracks(
  fromKey: string,
  toKey: string
): Promise<void> {
  await mutateCache((cache) => {
    let changed = false;
    for (const entry of Object.values(cache.entries)) {
      if (!entry.knownByAccounts?.includes(fromKey)) continue;
      const accounts = entry.knownByAccounts.filter((key) => key !== fromKey);
      entry.knownByAccounts = Array.from(new Set([...accounts, toKey]));
      changed = true;
    }
    return changed;
  });
}

export async function markTrackKnownInCache(
  track: CacheableTrack,
  accountKey: string,
  known: boolean,
  videoId?: string
): Promise<void> {
  const keys = buildTrackCacheKeys(track);
  if (keys.length === 0) return;

  await mutateCache((cache) => {
    const now = new Date().toISOString();
    let changed = false;

    for (const key of keys) {
      const existing = cache.entries[key];
      if (!existing && (!known || !videoId)) continue;

      if (existing) {
        const set = new Set(existing.knownByAccounts ?? []);
        if (known) set.add(accountKey);
        else set.delete(accountKey);
        const nextKnownByAccounts = Array.from(set);
        cache.entries[key] = {
          ...existing,
          updatedAt: now,
          knownByAccounts: nextKnownByAccounts,
          isUserKnown: nextKnownByAccounts.length > 0,
        };
        changed = true;
      } else if (known && videoId) {
        cache.entries[key] = {
          videoId,
          candidateVideoIds: [videoId],
          title: track.title,
          artist: track.artist,
          updatedAt: now,
          isUserKnown: true,
          knownByAccounts: [accountKey],
        };
        changed = true;
      }
    }

    return changed;
  });
}
