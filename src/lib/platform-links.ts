import type { SceneDomain } from "@/types/playlist";

const GENERIC_ORIGIN_LABELS = new Set([
  "보컬로이드",
  "vocaloid",
  "우타이테",
  "utaite",
  "동인",
  "동인곡",
  "doujin",
  "리듬게임",
  "rhythm",
  "rhythmgame",
  "original",
  "오리지널",
]);

/** "보컬로이드", "동인곡"처럼 검색을 넓히기만 하는 출처 이름인지. */
export function isGenericOriginLabel(value?: string): boolean {
  const normalized = (value ?? "").trim().toLowerCase().replace(/\s+/g, "");
  return !normalized || GENERIC_ORIGIN_LABELS.has(normalized);
}

export interface PlatformLinks {
  youtubeUrl: string;
  youtubeMusicUrl: string;
  spotifyUrl: string;
}

export function buildPlatformSearchLinks(track: {
  scene?: SceneDomain;
  title: string;
  artist: string;
  animeTitleJapanese: string;
  animeTitleRomaji: string;
}): PlatformLinks {
  const origin = track.animeTitleJapanese || track.animeTitleRomaji;
  const includeOrigin =
    !track.scene || track.scene === "anime" || !isGenericOriginLabel(origin);
  const youtubeQuery = encodeURIComponent(
    `${track.title} ${track.artist}${includeOrigin && origin ? ` ${origin}` : ""}`
  );
  const spotifyQuery = encodeURIComponent(`${track.title} ${track.artist}`);
  return {
    youtubeUrl: `https://www.youtube.com/results?search_query=${youtubeQuery}`,
    youtubeMusicUrl: `https://music.youtube.com/search?q=${youtubeQuery}`,
    spotifyUrl: `https://open.spotify.com/search/${spotifyQuery}`,
  };
}

export function buildPlatformLinks(
  track: Parameters<typeof buildPlatformSearchLinks>[0] & {
    youtubeVideoId: string | null;
  }
): PlatformLinks {
  const links = buildPlatformSearchLinks(track);
  if (!track.youtubeVideoId) return links;
  return {
    ...links,
    youtubeUrl: `https://www.youtube.com/watch?v=${track.youtubeVideoId}`,
    youtubeMusicUrl: `https://music.youtube.com/watch?v=${track.youtubeVideoId}`,
  };
}
