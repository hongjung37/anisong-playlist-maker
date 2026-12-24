import crypto from "node:crypto";
import { mapWithConcurrency } from "@/lib/concurrency";
import { isGenericOriginLabel } from "@/lib/platform-links";
import { isPublicDeployment } from "@/lib/server/deployment";
import { PublicError } from "@/lib/server/errors";
import { fetchExternal } from "@/lib/server/http";
import type {
  YouTubeSearchGuard,
  YouTubeUnitGuard,
} from "@/lib/server/youtube-search-guard";
import {
  lookupCachedYouTubeMatch,
  saveCachedYouTubeBatch,
} from "@/lib/youtube-cache";
import {
  markYouTubeQuotaExhausted,
  recordYouTubeCacheHit,
  recordYouTubeQuotaUsage,
  YOUTUBE_SEARCH_UNITS,
  YOUTUBE_WRITE_UNITS,
} from "@/lib/youtube-quota";
import type {
  ExportTrackResult,
  KnownTrackItem,
  PlaylistTrack,
  SceneDomain,
  ThemeType,
  YouTubePlaylistSummary,
} from "@/types/playlist";

export { mapWithConcurrency } from "@/lib/concurrency";

interface YouTubeSearchItem {
  id?: { videoId?: string };
  snippet?: { title?: string; channelTitle?: string };
}

interface YouTubeVideoDetailItem {
  id?: string;
  status?: { embeddable?: boolean };
  contentDetails?: {
    duration?: string;
    regionRestriction?: {
      allowed?: string[];
      blocked?: string[];
    };
  };
}

interface VideoEmbedStatus {
  embeddable: boolean;
  blockedInKr: boolean;
  durationSec: number;
}

export function parseIsoDurationSec(iso?: string): number {
  if (!iso) return 0;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

function buildSearchUrls(track: PlaylistTrack) {
  const originRaw = track.animeTitleJapanese || track.animeTitle;
  const includeOrigin =
    !track.scene ||
    track.scene === "anime" ||
    !isGenericOriginLabel(originRaw);
  const q = encodeURIComponent(
    `${track.title} ${track.artist}${includeOrigin && originRaw ? ` ${originRaw}` : ""}`
  );
  return {
    youtubeUrl: `https://www.youtube.com/results?search_query=${q}`,
    youtubeMusicUrl: `https://music.youtube.com/search?q=${q}`,
  };
}

function decodeCodePoint(code: number): string {
  // fromCharCode는 이모지처럼 U+FFFF를 넘는 문자를 깨뜨린다.
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
}

export function decodeHtmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, dec) => decodeCodePoint(Number(dec)))
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) =>
      decodeCodePoint(parseInt(hex, 16))
    )
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

export function isLowQualityMatch(
  title: string,
  options?: { scene?: SceneDomain; themeType?: ThemeType }
): boolean {
  const lower = title.toLowerCase();
  const allowInstrumental =
    options?.scene === "rhythm_doujin" ||
    options?.themeType === "RHYTHM" ||
    options?.themeType === "OST";

  if (
    lower.includes("nightcore") ||
    lower.includes("sped up") ||
    lower.includes("slowed") ||
    lower.includes("1 hour") ||
    lower.includes("1시간") ||
    lower.includes("hour loop") ||
    lower.includes("時間耐久") ||
    lower.includes("作業用") ||
    lower.includes("bgm集") ||
    lower.includes("op集") ||
    lower.includes("ed集") ||
    lower.includes("karaoke") ||
    lower.includes("nicokara") ||
    lower.includes("ニコカラ") ||
    lower.includes("dam音源") ||
    lower.includes("joysound") ||
    lower.includes("off vocal") ||
    lower.includes("on vocal") ||
    lower.includes("ガイドメロディ") ||
    lower.includes("반주") ||
    lower.includes("노래방") ||
    lower.includes("금영") ||
    lower.includes("태진") ||
    lower.includes("カラオケ") ||
    lower.includes("オフボーカル") ||
    lower.includes("オフボ") ||
    lower.includes("歌なし") ||
    lower.includes("歌無し") ||
    lower.includes("ボーカルなし") ||
    lower.includes("弾いてみた") ||
    lower.includes("叩いてみた") ||
    lower.includes("吹いてみた") ||
    lower.includes("피아노 커버") ||
    lower.includes("기타 커버") ||
    lower.includes("드럼 커버") ||
    lower.includes("with guitar") ||
    lower.includes("tab譜") ||
    lower.includes("music box") ||
    lower.includes("オルゴール") ||
    lower.includes("8d audio") ||
    lower.includes("#shorts") ||
    lower.includes("視聴動画") ||
    lower.includes("medley") ||
    lower.includes("メドレー") ||
    lower.includes("메들리")
  ) {
    return true;
  }

  if (
    !allowInstrumental &&
    (lower.includes("instrumental") ||
      lower.includes("インスト") ||
      lower.includes("8bit") ||
      lower.includes("chiptune") ||
      /\binst\.?\b/i.test(title))
  ) {
    return true;
  }

  return (
    /\bmr\b/i.test(title) ||
    // "Bass TAB", "guitar tabs" 같은 연주 악보 영상
    /\btabs?\b|タブ譜|ベース譜|ギター譜|楽譜/i.test(title) ||
    /\b(piano|guitar|bass|drum|violin|sax|flute|acoustic)\s*covers?\b/i.test(title)
  );
}

export function isRhythmGameplayVideo(title: string): boolean {
  return /手元|ハンドカム|プレイ動画|譜面確認|譜面|chart\s*view|all\s*perfect|full\s*combo|\bpuc\b|\bpfc\b|플레이\s*영상|채보|손캠|핸드캠/i.test(
    title
  );
}

export function isLivePerformance(videoTitle: string, trackTitle: string): boolean {
  if (/\blive\b|라이브|ライブ/i.test(trackTitle)) {
    return false;
  }
  return /\blive\b|라이브|ライブ|first\s*take|animelo|アニサマ|武道館|budokan|concert|コンサート|\btour\b|\bfes\.?\b/i.test(
    videoTitle
  );
}

export function isCoverMatch(
  videoTitle: string,
  channelTitle: string,
  trackTitle: string,
  trackArtist: string,
  animeName = "",
  options?: { themeType?: ThemeType }
): boolean {
  const combinedTrack = `${trackTitle} ${trackArtist} ${animeName}`;
  const combinedVideo = `${videoTitle} ${channelTitle}`;

  // Always filter AI covers / RVC voice models
  if (
    !/\bai\b/i.test(combinedTrack) &&
    /aiカバー|ai歌ってみた|ai\s*커버|ai\s*합성|\b(ai\s*cover|rvc)\b|ai[^\s]{1,12}(?:たちの|が歌う)/i.test(
      combinedVideo
    )
  ) {
    return true;
  }

  if (options?.themeType === "UTAITE") {
    return false;
  }

  if (
    !/\bcovers?\b|커버|歌ってみた/i.test(combinedTrack) &&
    /\bcovers?\b|\bcovered\s+by\b|커버|歌ってみた/i.test(combinedVideo)
  ) {
    return true;
  }

  const vtuberPattern =
    /切り抜き|歌枠|弾き語り|hololive|ホロライブ|ホロ音|にじさんじ|nijisanji|vtuber|ぶいすぽ|vspo/i;
  if (!vtuberPattern.test(combinedTrack) && vtuberPattern.test(combinedVideo)) {
    return true;
  }

  return false;
}

export function isTopicChannel(channelTitle: string): boolean {
  const trimmed = channelTitle.trim();
  return trimmed.endsWith("- Topic") || trimmed.endsWith("- 주제");
}

export function normalizeMatchText(str: string): string {
  return str
    .toLowerCase()
    .replace(/[\s\-_'"`~!@#$%^&*+=[\]{}();:,.<>?/\\|！？・〜～『』「」【】]/g, "");
}

export function cleanSearchText(str: string): string {
  return str
    .replace(/[（(][^）)]*cv[:：]?[^）)]*[）)]/gi, " ")
    .replace(/[☆★×～〜・、,（）()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 유튜브 검색은 -, |, "와 intitle: 같은 말을 명령으로 읽는다. 곡명에 들어 있으면
 * 엉뚱한 결과가 나오고, 방문자가 일부러 넣으면 원하는 영상을 고르게 할 수 있다.
 */
export function toPlainSearchQuery(query: string): string {
  return query
    .replace(/["|]/g, " ")
    .replace(/\b(allintitle|intitle|inurl|site|before|after|channel):/gi, "$1 ")
    .replace(/(^|\s)[-+]+(?=\S)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

export class YouTubeApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** 응답 본문에서 YouTube가 알려 준 오류 코드(quotaExceeded 등)를 꺼낸다. */
function parseYouTubeErrorReason(body: string): string {
  try {
    const parsed = JSON.parse(body) as {
      error?: { errors?: Array<{ reason?: string }>; status?: string };
    };
    return parsed.error?.errors?.[0]?.reason ?? parsed.error?.status ?? "";
  } catch {
    return "";
  }
}

/**
 * 저장 요청이 거절된 이유를 사용자가 할 일로 옮긴다.
 * fatal이면 남은 곡도 같은 이유로 실패하므로 더 시도하지 않는다.
 */
export function explainYouTubeWriteError(
  status: number | undefined,
  body: string
): { reason: string; message: string; fatal: boolean; quota: boolean } {
  const reason = parseYouTubeErrorReason(body);
  const fatal = (message: string, quota = false) => ({
    reason,
    message,
    fatal: true,
    quota,
  });

  if (/^(quotaExceeded|dailyLimitExceeded)$/i.test(reason)) {
    return fatal("YouTube 하루 할당량이 끝났습니다.", true);
  }
  if (/^(youtubeSignupRequired|channelNotFound)$/i.test(reason)) {
    return fatal(
      "이 Google 계정에는 YouTube 채널이 없습니다. YouTube에서 채널을 만든 뒤 다시 시도해 주세요."
    );
  }
  if (/^accessNotConfigured$/i.test(reason)) {
    return fatal(
      "Google 콘솔에서 YouTube Data API v3를 사용하도록 설정해 주세요."
    );
  }
  if (/^insufficientPermissions$/i.test(reason)) {
    return fatal(
      "재생목록을 만들 권한이 없습니다. 계정을 다시 연결하면서 YouTube 권한을 허용해 주세요."
    );
  }
  if (status === 401) {
    return fatal("YouTube 로그인이 만료되었습니다. 계정을 다시 연결해 주세요.");
  }
  const message =
    status === undefined
      ? "YouTube가 응답하지 않았습니다."
      : status === 404 && /^videoNotFound$/i.test(reason)
        ? "영상이 삭제되었거나 비공개입니다."
        : `YouTube가 요청을 거절했습니다 (${status}${reason ? ` ${reason}` : ""}).`;
  return { reason, message, fatal: false, quota: false };
}

function buildAuthHeadersAndParams(
  params: URLSearchParams,
  auth: { accessToken?: string; apiKey?: string }
): Record<string, string> | null {
  const headers: Record<string, string> = {};
  if (auth.accessToken) {
    headers.Authorization = `Bearer ${auth.accessToken}`;
  } else if (auth.apiKey) {
    params.set("key", auth.apiKey);
  } else {
    return null;
  }
  return headers;
}

async function queryYouTubeSearch(
  query: string,
  auth: { accessToken?: string; apiKey?: string },
  options: {
    musicOnly: boolean;
    embeddableOnly?: boolean;
    maxResults?: number;
    throwOnError?: boolean;
  }
): Promise<YouTubeSearchItem[]> {
  const params = new URLSearchParams({
    part: "snippet",
    type: "video",
    maxResults: String(options.maxResults ?? 15),
    q: toPlainSearchQuery(query),
  });

  if (options.musicOnly) {
    params.set("videoCategoryId", "10");
  }
  if (options.embeddableOnly) {
    params.set("videoEmbeddable", "true");
  }

  const headers = buildAuthHeadersAndParams(params, auth);
  if (!headers) return [];

  await recordYouTubeQuotaUsage({
    units: YOUTUBE_SEARCH_UNITS,
    category: "search",
  });

  const res = await fetchExternal(
    `https://www.googleapis.com/youtube/v3/search?${params.toString()}`,
      { headers }
  );

  if (!res) {
    if (options.throwOnError) {
      throw new YouTubeApiError(
        503,
        "YouTube에 연결하지 못했습니다. 잠시 뒤 다시 시도해 주세요."
      );
    }
    return [];
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    console.warn(`[YouTube search.list] HTTP ${res.status} for "${query}": ${errText.slice(0, 200)}`);
    if (res.status === 403 && /quotaExceeded|dailyLimitExceeded/i.test(errText)) {
      await markYouTubeQuotaExhausted();
    }
    if (options.throwOnError && (res.status === 401 || res.status === 403)) {
      throw new YouTubeApiError(
        res.status,
        res.status === 401
          ? "YouTube 로그인 세션이 만료되었습니다. 다시 연결해 주세요."
          : "YouTube API 일일 할당량이 초과되었거나 권한이 없습니다."
      );
    }
    if (options.throwOnError) {
      throw new YouTubeApiError(
        res.status,
        `YouTube 검색이 실패했습니다 (${res.status}). 잠시 뒤 다시 시도해 주세요.`
      );
    }
    return [];
  }
  const data = (await res.json()) as { items?: YouTubeSearchItem[] };
  return data.items ?? [];
}

export async function fetchVideoEmbedStatuses(
  videoIds: string[],
  auth: { accessToken?: string; apiKey?: string }
): Promise<Map<string, VideoEmbedStatus>> {
  const statusMap = new Map<string, VideoEmbedStatus>();
  const uniqueIds = Array.from(new Set(videoIds)).slice(0, 50);
  if (uniqueIds.length === 0) return statusMap;

  const params = new URLSearchParams({
    part: "status,contentDetails",
    id: uniqueIds.join(","),
  });
  const headers = buildAuthHeadersAndParams(params, auth);
  if (!headers) return statusMap;

  try {
    await recordYouTubeQuotaUsage({ units: 1, category: "read" });
    const res = await fetchExternal(
      `https://www.googleapis.com/youtube/v3/videos?${params.toString()}`,
      { headers }
    );
    if (!res?.ok) return statusMap;

    const data = (await res.json()) as { items?: YouTubeVideoDetailItem[] };
    for (const item of data.items ?? []) {
      if (!item.id) continue;
      const restriction = item.contentDetails?.regionRestriction;
      const blockedInKr = Boolean(
        restriction?.blocked?.includes("KR") ||
          (restriction?.allowed && !restriction.allowed.includes("KR"))
      );
      statusMap.set(item.id, {
        embeddable: item.status?.embeddable !== false,
        blockedInKr,
        durationSec: parseIsoDurationSec(item.contentDetails?.duration),
      });
    }
  } catch {
    // Graceful fallback: keep search results usable if videos.list fails
  }

  return statusMap;
}

/** 영상 제목이나 채널에 곡명 또는 아티스트가 하나라도 나오는지 */
export function mentionsTrack(
  videoText: string,
  track: Pick<
    PlaylistTrack,
    "title" | "titleRomaji" | "artist" | "artistRomaji"
  >
): boolean {
  const haystack = normalizeMatchText(videoText);
  return [track.title, track.titleRomaji, track.artist, track.artistRomaji]
    .map((name) => normalizeMatchText(name ?? ""))
    .some((name) => name.length > 0 && haystack.includes(name));
}

/** 캐시에 저장된 영상이 이 곡과 무관해 보이는지. 새로 검색할 때와 같은 기준이다. */
export function isCachedMatchDoubtful(
  cached: { title: string; channelTitle?: string },
  track: Parameters<typeof mentionsTrack>[1]
): boolean {
  return !mentionsTrack(`${cached.title} ${cached.channelTitle ?? ""}`, track);
}

export type YouTubeSearchableTrack = Pick<
  PlaylistTrack,
  | "title"
  | "titleRomaji"
  | "artist"
  | "artistRomaji"
  | "animeTitleJapanese"
  | "animeTitleRomaji"
  | "themeLabel"
> & {
  scene?: SceneDomain;
  themeType?: ThemeType;
};

interface CollectedCandidate {
  videoId: string;
  title: string;
  channelTitle: string;
  musicOnly: boolean;
  rankIndex: number;
  lowQuality: boolean;
  livePerformance: boolean;
  coverMatch: boolean;
  rhythmGameplay: boolean;
  topicChannel: boolean;
}

export async function searchYouTubeTrack(
  track: YouTubeSearchableTrack,
  auth: { accessToken?: string; apiKey?: string },
  options?: {
    embeddableOnly?: boolean;
    excludeVideoIds?: string[];
    maxStepCount?: number;
    maxCandidates?: number;
    stopAtGoodCount?: number;
    throwOnError?: boolean;
    beforeSearch?: YouTubeSearchGuard;
  }
): Promise<{
  videoId: string;
  title: string;
  channelTitle: string;
  candidateVideoIds: string[];
  /** 곡명과 아티스트만으로 검색해 찾았는지 */
  foundByName: boolean;
} | null> {
  const excluded = new Set(options?.excludeVideoIds ?? []);
  const embeddableOnly = Boolean(options?.embeddableOnly);
  const maxStepCount = options?.maxStepCount ?? (embeddableOnly ? 4 : 2);
  const maxCandidates = options?.maxCandidates ?? 8;
  const stopAtGoodCount = options?.stopAtGoodCount ?? 2;

  const isAnime = !track.scene || track.scene === "anime";
  const cleanArtist = cleanSearchText(track.artist);
  const cleanArtistRomaji = cleanSearchText(track.artistRomaji || "");
  const cleanAnimeJp = cleanSearchText(track.animeTitleJapanese || "");
  const cleanAnimeRomaji = cleanSearchText(track.animeTitleRomaji || "");
  const rawOriginName = cleanAnimeJp || cleanAnimeRomaji;
  const animeName =
    isAnime || !isGenericOriginLabel(rawOriginName) ? rawOriginName : "";
  const originRomaji =
    isAnime || !isGenericOriginLabel(cleanAnimeRomaji) ? cleanAnimeRomaji : "";

  const romajiStep = {
    query: `${track.titleRomaji || track.title} ${cleanArtistRomaji || cleanArtist}`,
    musicOnly: false,
    useEmbedFilter: embeddableOnly,
  };

  const searchSteps: Array<{
    query: string;
    musicOnly: boolean;
    useEmbedFilter: boolean;
  }> = [
    {
      query: `${track.title} ${cleanArtist || track.artist}`,
      musicOnly: true,
      useEmbedFilter: embeddableOnly,
    },
    ...(isAnime ? [] : [romajiStep]),
    ...(animeName
      ? [
          {
            query: `${track.title} ${animeName}`,
            musicOnly: false,
            useEmbedFilter: embeddableOnly,
          },
        ]
      : []),
    ...(originRomaji && originRomaji !== animeName
      ? [
          {
            query: `${track.titleRomaji || track.title} ${originRomaji}`,
            musicOnly: false,
            useEmbedFilter: embeddableOnly,
          },
        ]
      : []),
    ...(isAnime ? [romajiStep] : []),
    ...(embeddableOnly
      ? [
          {
            query: `${track.title} ${animeName || cleanArtist}`.trim(),
            musicOnly: false,
            useEmbedFilter: false,
          },
        ]
      : []),
  ]
    .map((step) => ({ ...step, query: step.query.trim() }))
    .filter(
      (step, idx, arr) =>
        step.query.length > 0 &&
        arr.findIndex(
          (other) =>
            other.query === step.query &&
            other.musicOnly === step.musicOnly &&
            other.useEmbedFilter === step.useEmbedFilter
        ) === idx
    )
    .slice(0, maxStepCount);

  const collected = new Map<string, CollectedCandidate>();
  const verifiedStatus = new Map<string, VideoEmbedStatus>();

  const normTitles = [track.title, track.titleRomaji]
    .map(normalizeMatchText)
    .filter((t) => t.length >= 2);
  const normArtists = [track.artist, track.artistRomaji]
    .map(normalizeMatchText)
    .filter((a) => a.length >= 2);

  let searchError: unknown = null;
  for (const step of searchSteps) {
    let items: YouTubeSearchItem[];
    try {
      await options?.beforeSearch?.();
      items = await queryYouTubeSearch(step.query, auth, {
        musicOnly: step.musicOnly,
        embeddableOnly: step.useEmbedFilter,
        maxResults: 15,
        throwOnError: options?.throwOnError,
      });
    } catch (err) {
      // 앞 단계에서 찾은 후보가 있으면 그것으로 고르고, 없을 때만 실패로 알린다.
      searchError = err;
      break;
    }

    const newIds: string[] = [];
    items.forEach((item, rankIndex) => {
      const videoId = item.id?.videoId;
      if (!videoId || excluded.has(videoId) || collected.has(videoId)) return;
      const title = decodeHtmlEntities(item.snippet?.title ?? track.title);
      const channelTitle = decodeHtmlEntities(item.snippet?.channelTitle ?? "");
      collected.set(videoId, {
        videoId,
        title,
        channelTitle,
        musicOnly: step.musicOnly,
        rankIndex,
        lowQuality: isLowQualityMatch(title, {
          scene: track.scene,
          themeType: track.themeType,
        }),
        livePerformance: isLivePerformance(title, track.title),
        coverMatch: isCoverMatch(
          title,
          channelTitle,
          track.title,
          track.artist,
          animeName,
          { themeType: track.themeType }
        ),
        rhythmGameplay:
          (track.scene === "rhythm_doujin" ||
            track.scene === "vocaloid" ||
            track.themeType === "RHYTHM") &&
          isRhythmGameplayVideo(title),
        topicChannel: isTopicChannel(channelTitle),
      });
      newIds.push(videoId);
    });

    if (embeddableOnly && newIds.length > 0) {
      const batchStatuses = await fetchVideoEmbedStatuses(newIds, auth);
      for (const [id, st] of batchStatuses.entries()) {
        verifiedStatus.set(id, st);
      }
    }

    // Stop early only when we have enough clean, studio-original, embeddable candidates.
    const goodCount = Array.from(collected.values()).filter((c) => {
      // 아래에서 버릴 영상까지 세면 정답이 나올 다음 검색을 하지 않고 끝난다.
      if (!mentionsTrack(`${c.title} ${c.channelTitle}`, track)) return false;
      if (c.lowQuality || c.livePerformance || c.coverMatch || c.rhythmGameplay) {
        return false;
      }
      if (!embeddableOnly) return true;
      const st = verifiedStatus.get(c.videoId);
      if (st) {
        if (!st.embeddable || st.blockedInKr) return false;
        if (st.durationSec > 0 && (st.durationSec < 45 || st.durationSec > 600)) {
          return false;
        }
      }
      return !c.topicChannel;
    }).length;

    if (goodCount >= stopAtGoodCount) {
      break;
    }
  }

  const allCandidates = Array.from(collected.values()).filter((c) => {
    // 곡명도 아티스트도 나오지 않는 영상은 다른 곡이다. 틀린 곡을 트는 것보다
    // 못 찾았다고 알리는 편이 낫다.
    if (!mentionsTrack(`${c.title} ${c.channelTitle}`, track)) return false;
    if (!embeddableOnly) return true;
    const st = verifiedStatus.get(c.videoId);
    return st ? st.embeddable : true;
  });

  if (allCandidates.length === 0) {
    if (searchError) throw searchError;
    return null;
  }

  const hasCleanCandidate = allCandidates.some((c) => !c.lowQuality);
  let pool = hasCleanCandidate
    ? allCandidates.filter((c) => !c.lowQuality)
    : allCandidates;

  const titleMatchedPool =
    normTitles.length > 0
      ? pool.filter((c) => {
          const normTitle = normalizeMatchText(c.title);
          return normTitles.some((t) => normTitle.includes(t));
        })
      : [];
  if (titleMatchedPool.length > 0) {
    pool = titleMatchedPool;
  }

  const scored = pool
    .map((c) => {
      let score = 30 - c.rankIndex;
      const normTitle = normalizeMatchText(c.title);
      if (normTitles.some((t) => normTitle.includes(t))) {
        score += 25;
      }
      const normChannel = normalizeMatchText(c.channelTitle);
      if (normArtists.some((a) => normChannel.includes(a))) {
        score += 18;
      }
      if (c.musicOnly) {
        score += 5;
      }
      if (c.lowQuality) {
        score -= 120;
      }
      if (c.livePerformance) {
        score -= 45;
      }
      if (c.coverMatch) {
        score -= 55;
      }
      if (c.rhythmGameplay) {
        score -= 45;
      }
      if (embeddableOnly) {
        const st = verifiedStatus.get(c.videoId);
        if (st?.blockedInKr) {
          score -= 500;
        }
        if (st && st.durationSec > 0 && (st.durationSec < 45 || st.durationSec > 600)) {
          score -= 150;
        }
        // Slightly prefer non-Topic embeddable uploads while keeping Topic in fallbacks
        score += c.topicChannel ? -12 : 12;
      } else if (c.topicChannel) {
        score += 10;
      }
      return { candidate: c, score };
    })
    .sort((a, b) => b.score - a.score);

  const topCandidates = scored.slice(0, maxCandidates).map((s) => s.candidate);
  const best = topCandidates[0];
  if (!best) return null;

  return {
    videoId: best.videoId,
    title: best.title,
    channelTitle: best.channelTitle,
    candidateVideoIds: topCandidates.map((c) => c.videoId),
    // 첫 검색만 음악 분류를 쓰고, 검색어도 곡명과 아티스트뿐이다.
    foundByName: best.musicOnly,
  };
}

/**
 * 새로 검색해 찾은 영상을 공용 캐시에 저장한다. 공개 서버에서는 방문자가 곡 정보를
 * 바꿔 보내 엉뚱한 영상을 다른 곡 이름으로 심을 수 있다. 그래서 영상에 곡명이 나올
 * 때만, 첫 검색어로 쓴 곡명과 가수로, 이미 있는 영상은 바꾸지 않고 저장한다.
 * 작품명은 방문자가 아무 말이나 넣을 수 있어, 그것으로 찾은 영상은 가수까지 확인한다.
 */
export async function saveSearchedMatches(
  items: Array<
    Parameters<typeof saveCachedYouTubeBatch>[0][number] & {
      match: { foundByName?: boolean };
    }
  >
): Promise<void> {
  if (!isPublicDeployment()) {
    await saveCachedYouTubeBatch(items);
    return;
  }
  const trusted = items.flatMap(({ track, match }) => {
    const title = normalizeMatchText(track.title);
    const videoText = normalizeMatchText(
      `${match.title ?? ""} ${match.channelTitle ?? ""}`
    );
    if (title.length < 2 || !videoText.includes(title)) return [];
    const artist = normalizeMatchText(track.artist);
    const mentionsArtist = artist.length >= 2 && videoText.includes(artist);
    if (!match.foundByName && !mentionsArtist) return [];
    return [{ track: { title: track.title, artist: track.artist }, match }];
  });
  await saveCachedYouTubeBatch(trusted, { preserveExistingPrimary: true });
}

function findMatchingKnownVideoId(
  track: PlaylistTrack,
  knownTracks: KnownTrackItem[]
): string | null {
  if (knownTracks.length === 0) return null;
  const titles = [track.title, track.titleRomaji]
    .map(normalizeMatchText)
    .filter((t) => t.length >= 2);
  const artists = [track.artist, track.artistRomaji]
    .map(normalizeMatchText)
    .filter((a) => a.length >= 2);

  for (const known of knownTracks) {
    if (!known.videoId) continue;
    const rawNorm = normalizeMatchText(known.rawTitle);
    if (!rawNorm) continue;

    const strongTitleMatch = titles.some(
      (t) =>
        t.length >= 4 &&
        (rawNorm === t || rawNorm.includes(t) || t.includes(rawNorm))
    );
    if (strongTitleMatch) {
      return known.videoId;
    }

    const shortTitleMatch = titles.some((t) => rawNorm === t);
    if (shortTitleMatch && known.channelTitle) {
      const chNorm = normalizeMatchText(known.channelTitle);
      if (artists.some((a) => chNorm.includes(a) || a.includes(chNorm))) {
        return known.videoId;
      }
    }
  }
  return null;
}

export async function enrichTracksWithYouTube(
  tracks: PlaylistTrack[],
  auth: { accessToken?: string; apiKey?: string },
  options?: {
    knownTracks?: KnownTrackItem[];
    beforeSearch?: YouTubeSearchGuard;
  }
): Promise<PlaylistTrack[]> {
  const knownTracks = options?.knownTracks ?? [];
  const hasAuth = Boolean(auth.accessToken || auth.apiKey);

  // 1. Zero-quota lookup from persistent local YouTube cache for ALL tracks
  let cacheHits = 0;
  const afterCache = await Promise.all(
    tracks.map(async (track) => {
      const fallback = buildSearchUrls(track);
      if (track.youtubeVideoId) {
        return {
          ...track,
          youtubeUrl: `https://www.youtube.com/watch?v=${track.youtubeVideoId}`,
          youtubeMusicUrl: `https://music.youtube.com/watch?v=${track.youtubeVideoId}`,
        };
      }

      const cached = await lookupCachedYouTubeMatch(track);
      if (cached) {
        cacheHits += 1;
        return {
          ...track,
          youtubeVideoId: cached.videoId,
          youtubeCandidateIds: cached.candidateVideoIds,
          needsCheck: isCachedMatchDoubtful(cached, track) || undefined,
          youtubeUrl: `https://www.youtube.com/watch?v=${cached.videoId}`,
          youtubeMusicUrl: `https://music.youtube.com/watch?v=${cached.videoId}`,
        };
      }

      return { ...track, ...fallback };
    })
  );

  if (cacheHits > 0) {
    await recordYouTubeCacheHit(cacheHits);
  }

  if (!hasAuth) {
    return afterCache;
  }

  // 2. Reuse videoId from user's knownTracks (verified via single 1-unit videos.list call)
  const knownCandidates = new Map<number, string>();
  afterCache.forEach((track, idx) => {
    if (track.youtubeVideoId) return;
    const knownId = findMatchingKnownVideoId(track, knownTracks);
    if (knownId) knownCandidates.set(idx, knownId);
  });

  const knownStatuses =
    knownCandidates.size > 0
      ? await fetchVideoEmbedStatuses(Array.from(knownCandidates.values()), auth)
      : new Map<string, VideoEmbedStatus>();

  const toSaveToCache: Array<{
    track: PlaylistTrack;
    match: {
      videoId: string;
      candidateVideoIds?: string[];
      title?: string;
      channelTitle?: string;
    };
  }> = [];

  const afterKnown = afterCache.map((track, idx) => {
    const knownId = knownCandidates.get(idx);
    if (!knownId) return track;
    const st = knownStatuses.get(knownId);
    if (st && (!st.embeddable || st.blockedInKr)) {
      return track;
    }

    // 보관함의 영상 ID는 방문자가 보낸 값이다. 공개 서버에서는 본인 셋리에만 쓴다.
    if (!isPublicDeployment()) {
      toSaveToCache.push({
        track,
        match: {
          videoId: knownId,
          candidateVideoIds: [knownId],
          title: track.title,
        },
      });
    }
    return {
      ...track,
      youtubeVideoId: knownId,
      youtubeCandidateIds: [knownId],
      youtubeUrl: `https://www.youtube.com/watch?v=${knownId}`,
      youtubeMusicUrl: `https://music.youtube.com/watch?v=${knownId}`,
    };
  });

  // 3. Live search only for first 3 still-unresolved tracks; rest prefetch lazily during playback
  const LIVE_SEARCH_LIMIT = 3;
  const unresolvedIndices: number[] = [];
  afterKnown.forEach((track, idx) => {
    if (!track.youtubeVideoId && unresolvedIndices.length < LIVE_SEARCH_LIMIT) {
      unresolvedIndices.push(idx);
    }
  });
  const liveSearchSet = new Set(unresolvedIndices);

  const enriched = await Promise.all(
    afterKnown.map(async (track, idx) => {
      if (!liveSearchSet.has(idx)) {
        return track;
      }

      let match: Awaited<ReturnType<typeof searchYouTubeTrack>>;
      try {
        match = await searchYouTubeTrack(track, auth, {
          embeddableOnly: true,
          maxStepCount: 2,
          stopAtGoodCount: 1,
          throwOnError: true,
          beforeSearch: options?.beforeSearch,
        });
      } catch (err) {
        // 장애나 할당량 초과는 곡명이 틀렸다는 뜻이 아니다. 재생할 때 다시 찾는다.
        if (err instanceof YouTubeApiError) return track;
        throw err;
      }
      if (!match) {
        return { ...track, needsCheck: true };
      }

      toSaveToCache.push({ track, match });
      return {
        ...track,
        youtubeVideoId: match.videoId,
        youtubeCandidateIds: match.candidateVideoIds,
        youtubeUrl: `https://www.youtube.com/watch?v=${match.videoId}`,
        youtubeMusicUrl: `https://music.youtube.com/watch?v=${match.videoId}`,
      };
    })
  );

  if (toSaveToCache.length > 0) {
    await saveSearchedMatches(toSaveToCache).catch((err) => {
      console.warn("[youtube-cache] Failed to save batch:", err);
    });
  }

  return enriched;
}

export async function createYouTubePlaylist(params: {
  accessToken: string;
  title: string;
  description: string;
  privacyStatus: "private" | "unlisted" | "public";
  tracks: PlaylistTrack[];
  beforeSearch?: YouTubeSearchGuard;
  beforeWrite?: YouTubeUnitGuard;
}): Promise<{
  playlistId: string;
  youtubeUrl: string;
  youtubeMusicUrl: string;
  results: ExportTrackResult[];
}> {
  const {
    accessToken,
    title,
    description,
    privacyStatus,
    tracks,
    beforeSearch,
    beforeWrite,
  } = params;

  // 검색 한도에 걸려도 이미 영상을 아는 곡은 저장한다.
  let searchLimitMessage: string | null = null;

  // Phase 1: Resolve all tracks (with bounded concurrency) before creating/populating playlist items
  const resolvedTracks = await mapWithConcurrency(
    tracks,
    4,
    async (track) => {
      if (track.youtubeVideoId) {
        return {
          track,
          videoId: track.youtubeVideoId,
          matchedTitle: track.title,
          cacheHit: false,
          freshMatch: null as Awaited<ReturnType<typeof searchYouTubeTrack>>,
        };
      }

      const cached = await lookupCachedYouTubeMatch(track);
      if (cached) {
        return {
          track,
          videoId: cached.videoId,
          matchedTitle: cached.title,
          cacheHit: true,
          freshMatch: null,
        };
      }

      const match = await searchYouTubeTrack(
        track,
        { accessToken },
        { beforeSearch }
      ).catch((err: unknown) => {
        if (!(err instanceof YouTubeApiError)) throw err;
        searchLimitMessage = err.message;
        return null;
      });
      if (match) {
        return {
          track,
          videoId: match.videoId,
          matchedTitle: match.title,
          cacheHit: false,
          freshMatch: match,
        };
      }

      return {
        track,
        videoId: null as string | null,
        matchedTitle: track.title,
        cacheHit: false,
        freshMatch: null,
      };
    }
  );

  const cacheHitCount = resolvedTracks.filter((item) => item.cacheHit).length;
  if (cacheHitCount > 0) {
    await recordYouTubeCacheHit(cacheHitCount);
  }

  const newlyMatched = resolvedTracks
    .filter(
      (
        item
      ): item is typeof item & {
        freshMatch: NonNullable<typeof item.freshMatch>;
      } => Boolean(item.freshMatch)
    )
    .map((item) => ({
      track: item.track,
      match: item.freshMatch,
    }));

  if (newlyMatched.length > 0) {
    await saveSearchedMatches(newlyMatched).catch((err) => {
      console.warn("[youtube-cache] Failed to save export matches:", err);
    });
  }

  // Phase 2: Create playlist and insert items sequentially to preserve setlist order
  // 중간에 멈춘 재생목록이 남지 않도록 만들기 전에 전부 쓸 수 있는지 본다.
  const writeCount = 1 + resolvedTracks.filter((item) => item.videoId).length;
  await beforeWrite?.(writeCount * YOUTUBE_WRITE_UNITS);
  await recordYouTubeQuotaUsage({
    units: YOUTUBE_WRITE_UNITS,
    category: "write",
  });
  const createRes = await fetchExternal(
    "https://www.googleapis.com/youtube/v3/playlists?part=snippet,status",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        snippet: {
          title: title.slice(0, 150),
          description: description.slice(0, 4900),
        },
        status: {
          privacyStatus,
        },
      }),
    }
  );

  if (!createRes?.ok) {
    const errText = (await createRes?.text().catch(() => "")) ?? "no response";
    const problem = explainYouTubeWriteError(createRes?.status, errText);
    if (problem.quota) await markYouTubeQuotaExhausted();
    throw new PublicError(
      `재생목록을 만들지 못했습니다. ${problem.message}`,
      { status: 502, cause: errText.slice(0, 500) }
    );
  }

  const created = (await createRes.json()) as { id: string };
  const playlistId = created.id;
  const results: ExportTrackResult[] = [];
  let stoppedBy: string | null = null;

  for (const resolved of resolvedTracks) {
    const { track, videoId, matchedTitle } = resolved;

    if (!videoId) {
      results.push({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        status: "not_found",
        reason: searchLimitMessage ?? "YouTube 검색 결과를 찾지 못했습니다.",
      });
      continue;
    }

    if (stoppedBy) {
      results.push({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        status: "failed",
        reason: stoppedBy,
      });
      continue;
    }

    await recordYouTubeQuotaUsage({
      units: YOUTUBE_WRITE_UNITS,
      category: "write",
    });
    const insertRes = await fetchExternal(
      "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          snippet: {
            playlistId,
            resourceId: {
              kind: "youtube#video",
              videoId,
            },
          },
        }),
      }
    );

    // 한 곡이 실패해도 멈추지 않는다. 이미 만든 재생목록의 링크를 잃으면 안 된다.
    if (!insertRes?.ok) {
      const errText = (await insertRes?.text().catch(() => "")) ?? "";
      const problem = explainYouTubeWriteError(insertRes?.status, errText);
      console.warn(
        `[YouTube playlistItems.insert] HTTP ${insertRes?.status ?? "응답 없음"} ${problem.reason} (${videoId}):`,
        errText.slice(0, 200)
      );
      if (problem.quota) await markYouTubeQuotaExhausted();
      if (problem.fatal) stoppedBy = problem.message;
      results.push({
        trackId: track.id,
        title: track.title,
        artist: track.artist,
        status: "failed",
        reason: problem.message,
      });
      continue;
    }

    results.push({
      trackId: track.id,
      title: track.title,
      artist: track.artist,
      status: "added",
      matchedTitle,
      externalUrl: `https://music.youtube.com/watch?v=${videoId}`,
    });
  }

  return {
    playlistId,
    youtubeUrl: `https://www.youtube.com/playlist?list=${playlistId}`,
    youtubeMusicUrl: `https://music.youtube.com/playlist?list=${playlistId}`,
    results,
  };
}

export async function listUserYouTubePlaylists(
  accessToken: string
): Promise<YouTubePlaylistSummary[]> {
  const summaries: YouTubePlaylistSummary[] = [];

  // 1. Fetch "Likes" special playlist ID from user's channel
  try {
    await recordYouTubeQuotaUsage({ units: 1, category: "read" });
    const chRes = await fetchExternal(
      "https://www.googleapis.com/youtube/v3/channels?part=contentDetails&mine=true",
      {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      }
    );
    if (chRes?.ok) {
      const chData = (await chRes.json()) as {
        items?: Array<{
          contentDetails?: { relatedPlaylists?: { likes?: string } };
        }>;
      };
      const likesId = chData.items?.[0]?.contentDetails?.relatedPlaylists?.likes;
      if (likesId) {
        summaries.push({
          id: likesId,
          title: "좋아요 표시한 동영상 / 음악",
          itemCount: 50,
          thumbnail: null,
          kind: "likes",
        });
      }
    }
  } catch {
    // Non-fatal
  }

  // 2. Fetch user's playlists (paginated up to 2 pages / 100 playlists)
  let pageToken: string | undefined;
  for (let page = 0; page < 2; page += 1) {
    const url = new URL("https://www.googleapis.com/youtube/v3/playlists");
    url.searchParams.set("part", "snippet,contentDetails");
    url.searchParams.set("mine", "true");
    url.searchParams.set("maxResults", "50");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    await recordYouTubeQuotaUsage({ units: 1, category: "read" });
    const plRes = await fetchExternal(url.toString(), {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });

    if (!plRes?.ok) {
      if (page === 0) {
        const errText = (await plRes?.text()) ?? "no response";
        throw new PublicError(
          `YouTube 재생목록을 불러오지 못했습니다 (${plRes?.status ?? "응답 없음"}). 계정을 다시 연결해 보세요.`,
          { status: 502, cause: errText.slice(0, 500) }
        );
      }
      break;
    }

    const plData = (await plRes.json()) as {
      nextPageToken?: string;
      items?: Array<{
        id: string;
        snippet?: {
          title?: string;
          thumbnails?: { medium?: { url?: string }; default?: { url?: string } };
        };
        contentDetails?: { itemCount?: number };
      }>;
    };

    for (const item of plData.items ?? []) {
      summaries.push({
        id: item.id,
        title: item.snippet?.title ?? "제목 없는 플레이리스트",
        itemCount: item.contentDetails?.itemCount ?? 0,
        thumbnail:
          item.snippet?.thumbnails?.medium?.url ??
          item.snippet?.thumbnails?.default?.url ??
          null,
        kind: "playlist",
      });
    }

    pageToken = plData.nextPageToken;
    if (!pageToken) break;
  }

  return summaries;
}

/** 500곡이면 10쪽이다. 비공개나 중복 영상으로 비는 쪽까지 여유를 둔다. */
export const MAX_LIBRARY_PAGES = 20;

export async function fetchYouTubePlaylistTracks(params: {
  accessToken: string;
  sources: Array<{ id: string; title: string }>;
  maxTotalTracks?: number;
}): Promise<{ tracks: KnownTrackItem[]; sourceSignature: string }> {
  const { accessToken, maxTotalTracks = 500 } = params;
  const sources = Array.from(
    new Map(params.sources.map((source) => [source.id, source])).values()
  );
  let pagesLeft = MAX_LIBRARY_PAGES;
  const seenVideoIds = new Set<string>();
  const tracks: KnownTrackItem[] = [];

  for (const src of sources) {
    if (tracks.length >= maxTotalTracks) break;

    let pageToken: string | undefined;
    while (pagesLeft > 0) {
      if (tracks.length >= maxTotalTracks) break;
      pagesLeft -= 1;

      const url = new URL(
        "https://www.googleapis.com/youtube/v3/playlistItems"
      );
      url.searchParams.set("part", "snippet,contentDetails");
      url.searchParams.set("playlistId", src.id);
      url.searchParams.set("maxResults", "50");
      if (pageToken) {
        url.searchParams.set("pageToken", pageToken);
      }

      await recordYouTubeQuotaUsage({ units: 1, category: "read" });
      const res = await fetchExternal(url.toString(), {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });

      if (!res?.ok) break;

      const data = (await res.json()) as {
        nextPageToken?: string;
        items?: Array<{
          snippet?: {
            title?: string;
            videoOwnerChannelTitle?: string;
            channelTitle?: string;
          };
          contentDetails?: { videoId?: string };
        }>;
      };

      for (const item of data.items ?? []) {
        const title = item.snippet?.title?.trim() ?? "";
        const videoId = item.contentDetails?.videoId;
        if (
          !title ||
          title === "Deleted video" ||
          title === "Private video" ||
          (videoId && seenVideoIds.has(videoId))
        ) {
          continue;
        }

        if (videoId) seenVideoIds.add(videoId);
        const channelTitle =
          item.snippet?.videoOwnerChannelTitle ?? item.snippet?.channelTitle;

        tracks.push({
          rawTitle: title,
          channelTitle: channelTitle?.replace(/\s*-\s*Topic$/i, "").trim(),
          videoId,
          sourceName: src.title,
        });

        if (tracks.length >= maxTotalTracks) break;
      }

      pageToken = data.nextPageToken;
      if (!pageToken) break;
    }
  }

  const signatureInput = JSON.stringify({
    sources: sources.map((s) => s.id).sort(),
    sample: tracks.slice(0, 40).map((t) => t.videoId ?? t.rawTitle),
    total: tracks.length,
  });
  const sourceSignature = crypto
    .createHash("sha256")
    .update(signatureInput)
    .digest("hex")
    .slice(0, 16);

  return { tracks, sourceSignature };
}
