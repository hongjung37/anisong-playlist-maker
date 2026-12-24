export type SceneDomain = "anime" | "vocaloid" | "rhythm_doujin";

export type VocaloidVocalMode =
  | "original_only"
  | "allow_covers"
  | "covers_focus";

export type ThemeType =
  | "OP"
  | "ED"
  | "OST"
  | "INSERT"
  | "CHARACTER"
  | "VOCALOID"
  | "UTAITE"
  | "RHYTHM"
  | "DOUJIN";

export type EraFilter = "ALL" | "2020s" | "2010s" | "2000s" | "classic";

export type FamiliarityLevel = 1 | 2 | 3 | 4 | 5;

export type PopularityLevel = 1 | 2 | 3 | 4;

export interface AnimeSearchItem {
  id: number;
  titleRomaji: string;
  titleNative: string;
  titleEnglish: string | null;
  seasonYear: number | null;
  genres: string[];
  coverImage: string | null;
}

export interface YouTubePlaylistSummary {
  id: string;
  title: string;
  itemCount: number;
  thumbnail: string | null;
  kind: "playlist" | "likes";
}

export interface KnownTrackItem {
  rawTitle: string;
  channelTitle?: string;
  videoId?: string;
  sourceName: string;
  scene?: SceneDomain;
}

export interface TasteDNA {
  summary: string;
  sonicTraits: string[];
  favoriteArtists: string[];
  eraPreference: string;
  recommendedSeeds: string[];
}

export interface TasteProfile {
  version: 1;
  sourceSignature: string;
  updatedAt: string;
  selectedSources: Array<{ id: string; title: string; count: number }>;
  dna: TasteDNA;
  knownTracks: KnownTrackItem[];
}

export interface ExcludedTrackRef {
  title: string;
  titleRomaji?: string;
  artist: string;
  artistRomaji?: string;
  animeTitle?: string;
  scene?: SceneDomain;
}

export type WatchedAnimeStatus = "완료" | "보는 중";

export interface WatchedAnimeItem {
  id: string;
  title: string;
  status: WatchedAnimeStatus;
  rating: string | null;
  genre: string | null;
  rank: number | null;
  note: string | null;
  source: "notion" | "manual";
  addedAt: string;
}

export type WatchedAnimeMode =
  | "ignore"
  | "prefer_watched"
  | "discover_unwatched";

export interface PlaylistGenerateRequest {
  scenes?: SceneDomain[];
  vocaloidVocalMode?: VocaloidVocalMode;
  seeds: string[];
  moods: string[];
  genres?: string[];
  themeTypes: ThemeType[];
  era: EraFilter;
  trackCount: number;
  prompt?: string;
  includeHiddenGems?: boolean;
  popularityLevel?: PopularityLevel;
  familiarityLevel?: FamiliarityLevel;
  excludeRecentTurns?: number;
  watchedAnimeMode?: WatchedAnimeMode;
  tasteProfile?: {
    dna: TasteDNA;
    knownTracks: KnownTrackItem[];
  } | null;
}

export interface PlaylistTrack {
  id: string;
  scene?: SceneDomain;
  title: string;
  titleRomaji: string;
  artist: string;
  artistRomaji: string;
  animeTitle: string;
  animeTitleJapanese: string;
  animeTitleRomaji: string;
  themeType: ThemeType;
  themeLabel: string;
  year: number | null;
  bpmVibe: string;
  reason: string;
  setlistSection?: string;
  /** 작곡가·편곡가. AI가 확신할 때만 채운다. */
  composer?: string;
  /** 0(잔잔함)~100(폭발). AI가 매긴 값이 없으면 BPM과 사운드 묘사로 추정한다. */
  energy?: number;
  inUserLibrary?: boolean;
  /** 이 곡명으로 맞는 영상을 찾지 못했다. AI가 제목을 틀렸을 수 있다. */
  needsCheck?: boolean;
  coverImage: string | null;
  youtubeVideoId: string | null;
  youtubeCandidateIds?: string[];
  youtubeUrl: string;
  youtubeMusicUrl: string;
  spotifyUri: string | null;
  spotifyUrl: string;
}

export interface GeneratedPlaylist {
  title: string;
  description: string;
  curatorSummary: string;
  mode: "gemini" | "demo-fallback";
  scenes?: SceneDomain[];
  sourceRequest?: Omit<PlaylistGenerateRequest, "tasteProfile">;
  tracks: PlaylistTrack[];
  /** 흐름 다듬기를 누르기 직전의 순서. 되돌리고 나면 비운다. */
  orderBeforeArrange?: TrackPosition[];
}

/** 순서를 되돌릴 때 쓰는 곡 하나의 자리. */
export interface TrackPosition {
  id: string;
  section?: string;
}

export interface ExportTrackResult {
  trackId: string;
  title: string;
  artist: string;
  status: "added" | "not_found" | "failed";
  matchedTitle?: string;
  externalUrl?: string;
  reason?: string;
}

export interface PlaylistExportResponse {
  platform: "youtube" | "spotify";
  playlistId: string;
  playlistUrl: string;
  secondaryUrl?: string;
  addedCount: number;
  totalCount: number;
  results: ExportTrackResult[];
}

export interface PlaylistHistoryEntry {
  id: string;
  createdAt: string;
  title: string;
  trackCount: number;
  mode: "gemini" | "demo-fallback";
  pinned?: boolean;
  request?: Omit<PlaylistGenerateRequest, "tasteProfile">;
  playlist: GeneratedPlaylist;
}

export interface CustomPreset {
  id: string;
  label: string;
  createdAt: string;
  data: {
    scenes?: SceneDomain[];
    vocaloidVocalMode?: VocaloidVocalMode;
    seeds: string[];
    moods: string[];
    genres: string[];
    themeTypes: ThemeType[];
    era: EraFilter;
    trackCount: number;
    popularityLevel: PopularityLevel;
    prompt: string;
  };
}

export interface AniListUserMediaItem {
  mediaId: number;
  status: "CURRENT" | "COMPLETED" | "PAUSED" | "PLANNING" | "REPEATING";
  score: number;
  titleRomaji: string;
  titleNative: string;
  titleEnglish: string | null;
  seasonYear: number | null;
  genres: string[];
  coverImage: string | null;
}

export type GenerationStage =
  | "preparing"
  | "curating"
  | "enriching_anilist"
  | "enriching_youtube"
  | "saving"
  | "done"
  | "error";

/** 생성이 끝나기 전에 먼저 보여 주는 곡. 영상과 커버는 아직 없다. */
export type PreviewTrack = Pick<
  PlaylistTrack,
  "title" | "artist" | "animeTitle" | "themeLabel" | "setlistSection"
>;

export interface GenerationProgressState {
  stage: GenerationStage;
  message: string;
  detail?: string;
  percent: number;
  /** 지금까지 고른 곡 전체. */
  previewTracks?: PreviewTrack[];
}

export interface StoredUserData {
  accountKey: string;
  updatedAt: string;
  tasteProfile: TasteProfile | null;
  lastPlaylist: GeneratedPlaylist | null;
  playlistHistory: PlaylistHistoryEntry[];
  customPresets?: CustomPreset[];
  manualKnownTracks?: KnownTrackItem[];
  anilistUsername?: string | null;
  /** 이 계정이 만든 공유 링크. 셋리를 고친 뒤에도 예전 링크를 지울 수 있게 한다. */
  shares?: ShareSummary[];
  /** 보관함에서 지웠지만 아직 열려 있는 셋리. 다시 담지 않으려고 적어 둔다. */
  removedPlaylistHash?: string | null;
  hasOtherAccountData?: boolean;
}

export interface ShareSummary {
  id: string;
  title: string;
  trackCount: number;
  createdAt: string;
}

export interface YouTubeQuotaStatus {
  ptDate: string;
  dailyLimit: number;
  usedUnits: number;
  remainingUnits: number;
  exhausted: boolean;
  searchCalls: number;
  writeCalls: number;
  readCalls: number;
  cacheHits: number;
  updatedAt: string;
  nextResetKstLabel: string;
}

export interface AuthStatus {
  deploymentMode?: "local" | "public";
  geminiConfigured: boolean;
  youtubeConfigured: boolean;
  youtubeApiKeyConfigured: boolean;
  spotifyConfigured: boolean;
  youtubeConnected: boolean;
  youtubeChannelName?: string;
  spotifyConnected: boolean;
  spotifyDisplayName?: string;
  appUrl: string;
  youtubeQuota?: YouTubeQuotaStatus;
}

export interface ShareLinkResponse {
  id: string;
  url: string;
  createdAt: string;
  /** localhost 주소라 다른 사람이 열 수 없으면 false */
  reachable: boolean;
}
