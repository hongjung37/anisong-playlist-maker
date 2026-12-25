import crypto from "node:crypto";
import { isPublicDeployment } from "@/lib/server/deployment";
import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import type { WatchedAnimeDocument } from "@/lib/storage/types";
import type { WatchedAnimeItem, WatchedAnimeStatus } from "@/types/playlist";

/** 혼자 쓰는 로컬 모드에서는 계정과 무관한 보관함 하나를 쓴다. */
function resolveStoreKey(accountKey?: string): string {
  return accountKey && isPublicDeployment() ? accountKey : SINGLETON_KEY;
}

export const MAX_WATCHED_ANIME = 2_000;

export function getRatingWeight(rating: string | null): number {
  if (!rating) return 1;
  if (rating.includes("인생작")) return 5;
  if (rating.includes("명작")) return 4;
  if (rating.includes("수작")) return 3;
  if (rating.includes("킬링타임")) return 2;
  if (rating.includes("시간이아깝다") || rating.includes("쓰레기")) return 0;
  return 1;
}

export function sortWatchedAnime(
  items: WatchedAnimeItem[]
): WatchedAnimeItem[] {
  return [...items].sort((a, b) => {
    const aHasRank = typeof a.rank === "number" && Number.isFinite(a.rank);
    const bHasRank = typeof b.rank === "number" && Number.isFinite(b.rank);
    if (aHasRank && bHasRank && a.rank !== b.rank) {
      return (a.rank as number) - (b.rank as number);
    }
    if (aHasRank !== bHasRank) {
      return aHasRank ? -1 : 1;
    }

    const weightDiff = getRatingWeight(b.rating) - getRatingWeight(a.rating);
    if (weightDiff !== 0) return weightDiff;

    return a.title.localeCompare(b.title, "ko");
  });
}

function normalizeTitleKey(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function toDocument(items: WatchedAnimeItem[]): WatchedAnimeDocument {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    items: sortWatchedAnime(items).slice(0, MAX_WATCHED_ANIME),
  };
}

async function mutateItems(
  accountKey: string | undefined,
  mutator: (items: WatchedAnimeItem[]) => WatchedAnimeItem[] | null
): Promise<WatchedAnimeItem[]> {
  const saved = await getRepositories().watchedAnime.update(
    resolveStoreKey(accountKey),
    (stored) => {
      const next = mutator(Array.isArray(stored?.items) ? stored.items : []);
      return next && toDocument(next);
    }
  );
  return sortWatchedAnime(saved?.items ?? []);
}

export async function readWatchedAnime(
  accountKey?: string
): Promise<WatchedAnimeItem[]> {
  const stored = await getRepositories().watchedAnime.get(
    resolveStoreKey(accountKey)
  );
  return Array.isArray(stored?.items) ? sortWatchedAnime(stored.items) : [];
}

export async function saveWatchedAnimeList(
  items: WatchedAnimeItem[],
  accountKey?: string
): Promise<WatchedAnimeItem[]> {
  return mutateItems(accountKey, () => items);
}

export async function addWatchedAnime(
  input: {
    title: string;
    status?: WatchedAnimeStatus;
    rating?: string | null;
    genre?: string | null;
    rank?: number | null;
    note?: string | null;
    source?: "notion" | "manual";
  },
  accountKey?: string
): Promise<WatchedAnimeItem[]> {
  const cleanTitle = input.title.trim();
  if (!cleanTitle) return readWatchedAnime(accountKey);

  return mutateItems(accountKey, (current) => {
    const targetKey = normalizeTitleKey(cleanTitle);
    const existing = current.find(
      (item) => normalizeTitleKey(item.title) === targetKey
    );

    const nextItem: WatchedAnimeItem = {
      id:
        existing?.id ??
        `wa-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
      title: cleanTitle,
      status: input.status ?? existing?.status ?? "완료",
      rating:
        input.rating !== undefined ? input.rating : (existing?.rating ?? null),
      genre:
        input.genre !== undefined ? input.genre : (existing?.genre ?? null),
      rank: input.rank !== undefined ? input.rank : (existing?.rank ?? null),
      note: input.note !== undefined ? input.note : (existing?.note ?? null),
      source: input.source ?? existing?.source ?? "manual",
      addedAt: existing?.addedAt ?? new Date().toISOString(),
    };

    return [
      nextItem,
      ...current.filter((item) => normalizeTitleKey(item.title) !== targetKey),
    ];
  });
}

/** 같은 작품이 양쪽에 있으면 toKey에 있던 기록을 남긴다. */
export async function mergeWatchedAnime(
  fromKey: string,
  toKey: string
): Promise<void> {
  const incoming = await readWatchedAnime(fromKey);
  if (incoming.length === 0) return;
  await mutateItems(toKey, (current) => {
    const known = new Set(current.map((item) => normalizeTitleKey(item.title)));
    const added = incoming.filter(
      (item) => !known.has(normalizeTitleKey(item.title))
    );
    return added.length > 0 ? [...current, ...added] : null;
  });
}

export async function removeWatchedAnime(
  id: string,
  accountKey?: string
): Promise<WatchedAnimeItem[]> {
  return mutateItems(accountKey, (current) => {
    const next = current.filter((item) => item.id !== id);
    return next.length === current.length ? null : next;
  });
}
