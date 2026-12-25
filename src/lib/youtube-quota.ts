import { getRepositories, SINGLETON_KEY } from "@/lib/storage";
import type { YouTubeQuotaDocument } from "@/lib/storage/types";
import type { YouTubeQuotaStatus } from "@/types/playlist";

/** search.list 한 번에 드는 유닛 */
export const YOUTUBE_SEARCH_UNITS = 100;
/** 재생목록을 만들거나 곡 하나를 넣는 데 드는 유닛 */
export const YOUTUBE_WRITE_UNITS = 50;

/** Google에서 증액을 받았으면 YOUTUBE_DAILY_QUOTA에 받은 값을 넣는다. */
export function getYouTubeDailyQuota(): number {
  const parsed = Number(process.env.YOUTUBE_DAILY_QUOTA);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 10_000;
}

function getPacificDateKey(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function getNextResetKstLabel(date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    timeZoneName: "shortOffset",
  }).formatToParts(date);
  const offsetStr =
    parts.find((p) => p.type === "timeZoneName")?.value ?? "GMT-8";
  const match = offsetStr.match(/GMT([+-]\d+)/);
  const ptOffsetHours = match ? Number(match[1]) : -8;
  // KST is UTC+9; PT midnight is (9 - ptOffsetHours) in KST
  const resetKstHour = (9 - ptOffsetHours + 24) % 24;
  const currentKstHour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "Asia/Seoul",
      hour: "2-digit",
      // hour12: false는 자정을 "24"로 돌려줘 0시대에 날짜가 하루 밀린다.
      hourCycle: "h23",
    }).format(date)
  );
  const dayWord = currentKstHour < resetKstHour ? "오늘" : "내일";
  return `${dayWord} ${String(resetKstHour).padStart(2, "0")}:00 KST 초기화`;
}

function createEmptyRecord(ptDate: string): YouTubeQuotaDocument {
  return {
    ptDate,
    usedUnits: 0,
    exhausted: false,
    searchCalls: 0,
    writeCalls: 0,
    readCalls: 0,
    cacheHits: 0,
    updatedAt: new Date().toISOString(),
  };
}

function toQuotaStatus(rec: YouTubeQuotaDocument): YouTubeQuotaStatus {
  const dailyLimit = getYouTubeDailyQuota();
  const remaining = rec.exhausted
    ? 0
    : Math.max(0, dailyLimit - rec.usedUnits);
  return {
    ptDate: rec.ptDate,
    dailyLimit,
    usedUnits: rec.usedUnits,
    remainingUnits: remaining,
    exhausted: rec.exhausted || rec.usedUnits >= dailyLimit,
    searchCalls: rec.searchCalls,
    writeCalls: rec.writeCalls,
    readCalls: rec.readCalls,
    cacheHits: rec.cacheHits,
    updatedAt: rec.updatedAt,
    nextResetKstLabel: getNextResetKstLabel(),
  };
}

function normalizeRecord(
  stored: Partial<YouTubeQuotaDocument> | null
): YouTubeQuotaDocument {
  const todayPt = getPacificDateKey();
  if (stored?.ptDate !== todayPt) return createEmptyRecord(todayPt);
  const count = (value: unknown) => Math.max(0, Number(value) || 0);
  return {
    ptDate: todayPt,
    usedUnits: count(stored.usedUnits),
    exhausted: Boolean(stored.exhausted),
    searchCalls: count(stored.searchCalls),
    writeCalls: count(stored.writeCalls),
    readCalls: count(stored.readCalls),
    cacheHits: count(stored.cacheHits),
    updatedAt: stored.updatedAt ?? new Date().toISOString(),
  };
}

async function mutateQuota(
  mutator: (rec: YouTubeQuotaDocument) => void
): Promise<YouTubeQuotaDocument> {
  const saved = await getRepositories().youtubeQuota.update(
    SINGLETON_KEY,
    (stored) => {
      const rec = normalizeRecord(stored);
      mutator(rec);
      rec.updatedAt = new Date().toISOString();
      return rec;
    }
  );
  return normalizeRecord(saved);
}

export async function getYouTubeQuotaStatus(): Promise<YouTubeQuotaStatus> {
  const stored = await getRepositories().youtubeQuota.get(SINGLETON_KEY);
  return toQuotaStatus(normalizeRecord(stored));
}

export async function recordYouTubeQuotaUsage(delta: {
  units: number;
  category: "search" | "write" | "read";
}): Promise<void> {
  if (delta.units <= 0) return;
  await mutateQuota((rec) => {
    rec.usedUnits += delta.units;
    if (delta.category === "search") rec.searchCalls += 1;
    else if (delta.category === "write") rec.writeCalls += 1;
    else rec.readCalls += 1;
    if (rec.usedUnits >= getYouTubeDailyQuota()) {
      rec.exhausted = true;
    }
  }).catch(() => undefined);
}

export async function recordYouTubeCacheHit(count = 1): Promise<void> {
  if (count <= 0) return;
  await mutateQuota((rec) => {
    rec.cacheHits += count;
  }).catch(() => undefined);
}

export async function markYouTubeQuotaExhausted(): Promise<void> {
  await mutateQuota((rec) => {
    rec.exhausted = true;
    rec.usedUnits = Math.max(rec.usedUnits, getYouTubeDailyQuota());
  }).catch(() => undefined);
}

export async function setManualYouTubeQuotaUsed(
  usedUnits: number
): Promise<YouTubeQuotaStatus> {
  const dailyLimit = getYouTubeDailyQuota();
  const rec = await mutateQuota((rec) => {
    const clamped = Math.max(
      0,
      Math.min(dailyLimit, Math.round(usedUnits))
    );
    rec.usedUnits = clamped;
    rec.exhausted = clamped >= dailyLimit;
  });
  return toQuotaStatus(rec);
}
