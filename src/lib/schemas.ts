import { z } from "zod";
import type {
  CustomPreset,
  GeneratedPlaylist,
  PlaylistHistoryEntry,
  TasteProfile,
} from "@/types/playlist";

/** 셋리 하나에 담을 수 있는 최대 곡 수. "5곡 추가"를 반복해도 여기서 멈춘다. */
/** AI로 늘릴 수 있는 곡 수 */
export const MAX_SETLIST_TRACKS = 60;
/** 받아 주는 곡 수. 상한이 없던 때 길게 늘린 셋리도 고치고 저장할 수 있어야 한다. */
export const MAX_STORED_TRACKS = 200;
export const MAX_EXPORT_TRACKS = 50;

export const SceneSchema = z.enum(["anime", "vocaloid", "rhythm_doujin"]);

export const ThemeTypeSchema = z.enum([
  "OP",
  "ED",
  "OST",
  "INSERT",
  "CHARACTER",
  "VOCALOID",
  "UTAITE",
  "RHYTHM",
  "DOUJIN",
]);

export const YouTubeVideoIdSchema = z.string().regex(/^[a-zA-Z0-9_-]{6,20}$/);

const text = (max: number) => z.string().max(max);
const optionalText = (max: number) => text(max).optional().default("");

/**
 * 브라우저가 돌려보내는 트랙. 예전 버전에서 저장한 셋리에는 없는 필드가 있어
 * 검색과 표시에 꼭 필요한 값만 필수로 두고 나머지는 기본값을 채운다.
 */
export const PlaylistTrackSchema = z.object({
  id: text(80).min(1),
  scene: SceneSchema.optional(),
  title: text(200).min(1),
  titleRomaji: optionalText(200),
  artist: text(300).min(1),
  artistRomaji: optionalText(300),
  animeTitle: optionalText(200),
  animeTitleJapanese: optionalText(200),
  animeTitleRomaji: optionalText(200),
  themeType: ThemeTypeSchema,
  // AI가 쓴 글이라 길이가 들쭉날쭉하다. 빡빡하게 잡으면 셋리 전체가 저장되지 않는다.
  themeLabel: optionalText(300),
  year: z.number().int().nullable().optional().default(null),
  bpmVibe: optionalText(300),
  reason: optionalText(3000),
  setlistSection: text(120).optional(),
  composer: text(300).optional(),
  energy: z.number().min(0).max(100).optional(),
  inUserLibrary: z.boolean().optional(),
  needsCheck: z.boolean().optional(),
  coverImage: text(500).nullable().optional().default(null),
  youtubeVideoId: YouTubeVideoIdSchema.nullable().optional().default(null),
  youtubeCandidateIds: z.array(z.string().max(20)).max(60).optional(),
  youtubeUrl: optionalText(3000),
  youtubeMusicUrl: optionalText(3000),
  spotifyUri: text(100).nullable().optional().default(null),
  spotifyUrl: optionalText(3000),
});

/**
 * 저장되는 셋리는 모두 내보낼 수 있어야 한다. 서비스마다 다른 길이 제한에는
 * 보내기 직전에 맞춰 자른다.
 */
export const ExportTitleSchema = text(200).transform(
  (title) => title.trim() || "제목 없는 셋리"
);
export const ExportDescriptionSchema = optionalText(2000);

const SourceRequestSchema = z.looseObject({});

export const GeneratedPlaylistSchema = z.object({
  title: text(200),
  description: optionalText(2000),
  curatorSummary: optionalText(4000),
  mode: z.enum(["gemini", "demo-fallback"]),
  scenes: z.array(SceneSchema).max(3).optional(),
  sourceRequest: SourceRequestSchema.optional(),
  tracks: z.array(PlaylistTrackSchema).max(MAX_STORED_TRACKS),
  orderBeforeArrange: z
    .array(z.object({ id: text(80).min(1), section: text(120).optional() }))
    .max(MAX_STORED_TRACKS)
    .optional(),
}) as unknown as z.ZodType<GeneratedPlaylist>;

export const HistoryEntrySchema = z.object({
  id: text(80).min(1),
  createdAt: text(40),
  title: text(200),
  trackCount: z.number().int().nonnegative(),
  mode: z.enum(["gemini", "demo-fallback"]),
  pinned: z.boolean().optional(),
  request: SourceRequestSchema.optional(),
  playlist: GeneratedPlaylistSchema,
}) as unknown as z.ZodType<PlaylistHistoryEntry>;

export const TasteDnaSchema = z.object({
  summary: text(2000),
  sonicTraits: z.array(text(120)).max(12),
  favoriteArtists: z.array(text(200)).max(20),
  eraPreference: text(300),
  recommendedSeeds: z.array(text(200)).max(12),
});

export const KnownTrackSchema = z.object({
  rawTitle: text(300),
  channelTitle: text(200).optional(),
  videoId: text(20).optional(),
  sourceName: text(200),
  scene: SceneSchema.optional(),
});

export const TasteProfileSchema = z.object({
  version: z.literal(1),
  sourceSignature: optionalText(200),
  updatedAt: text(40),
  selectedSources: z
    .array(z.object({ id: text(200), title: text(300), count: z.number() }))
    .max(100)
    .optional()
    .default([]),
  dna: TasteDnaSchema,
  knownTracks: z.array(KnownTrackSchema).max(1000),
}) as unknown as z.ZodType<TasteProfile>;

export const CustomPresetSchema = z.object({
  id: text(80).min(1),
  label: text(80).min(1),
  createdAt: text(40),
  data: z.looseObject({
    seeds: z.array(text(200)).max(12),
    moods: z.array(text(60)).max(20),
    genres: z.array(text(60)).max(20),
    themeTypes: z.array(ThemeTypeSchema).max(9),
    prompt: optionalText(600),
  }),
}) as unknown as z.ZodType<CustomPreset>;
