import crypto from "node:crypto";
import { z } from "zod";
import { buildPlatformSearchLinks } from "@/lib/platform-links";
import { requestGeminiJson } from "@/lib/server/gemini";
import {
  ARC_ROLE_LABELS,
  arrangeByArc,
  assignRoles,
  ensureSections,
  estimateEnergy,
  planAddedRoles,
  trimSetlist,
  type ArcRole,
} from "@/lib/setlist-arc";
import { getRatingWeight } from "@/lib/watched-anime-store";
import { buildTrackCacheKeys } from "@/lib/youtube-cache";
import type {
  ExcludedTrackRef,
  FamiliarityLevel,
  GeneratedPlaylist,
  KnownTrackItem,
  PlaylistGenerateRequest,
  PlaylistTrack,
  PopularityLevel,
  PreviewTrack,
  SceneDomain,
  ThemeType,
  VocaloidVocalMode,
  WatchedAnimeItem,
  WatchedAnimeMode,
} from "@/types/playlist";
import {
  FALLBACK_CATALOG,
  type CuratedCatalogEntry,
} from "@/lib/curated-catalog";

const VALID_SCENES: SceneDomain[] = ["anime", "vocaloid", "rhythm_doujin"];

const ANIME_THEME_TYPES: ThemeType[] = [
  "OP",
  "ED",
  "OST",
  "INSERT",
  "CHARACTER",
];

export function normalizeScenes(scenes?: SceneDomain[]): SceneDomain[] {
  if (!Array.isArray(scenes) || scenes.length === 0) {
    return ["anime"];
  }
  const unique = Array.from(
    new Set(scenes.filter((s): s is SceneDomain => VALID_SCENES.includes(s)))
  );
  return unique.length > 0 ? unique : ["anime"];
}

export function getAllowedThemeTypes(
  scenes: SceneDomain[],
  vocaloidVocalMode: VocaloidVocalMode = "original_only"
): ThemeType[] {
  const normalized = normalizeScenes(scenes);
  const allowed: ThemeType[] = [];

  if (normalized.includes("anime")) {
    allowed.push(...ANIME_THEME_TYPES);
  }
  if (normalized.includes("vocaloid")) {
    allowed.push("VOCALOID");
    if (vocaloidVocalMode !== "original_only") {
      allowed.push("UTAITE");
    }
  }
  if (normalized.includes("rhythm_doujin")) {
    allowed.push("RHYTHM", "DOUJIN");
  }

  return Array.from(new Set(allowed));
}

export function inferSceneFromThemeType(themeType: ThemeType): SceneDomain {
  if (themeType === "VOCALOID" || themeType === "UTAITE") {
    return "vocaloid";
  }
  if (themeType === "RHYTHM" || themeType === "DOUJIN") {
    return "rhythm_doujin";
  }
  return "anime";
}

const TrackSchema = z.object({
  scene: z.enum(["anime", "vocaloid", "rhythm_doujin"]).optional(),
  title: z.string().min(1),
  titleRomaji: z.string().min(1),
  artist: z.string().min(1),
  artistRomaji: z.string().min(1),
  animeTitle: z.string().min(1),
  animeTitleJapanese: z.string().min(1),
  animeTitleRomaji: z.string().min(1),
  themeType: z.enum([
    "OP",
    "ED",
    "OST",
    "INSERT",
    "CHARACTER",
    "VOCALOID",
    "UTAITE",
    "RHYTHM",
    "DOUJIN",
  ]),
  themeLabel: z.string().min(1),
  year: z.number().int().nullable(),
  bpmVibe: z.string().min(1),
  reason: z.string().min(1),
  setlistSection: z.string().optional(),
  // 보조 정보가 어긋났다고 셋리 전체를 버리지 않는다.
  composer: z.string().trim().min(1).max(120).optional().catch(undefined),
  energy: z.number().min(0).max(100).optional().catch(undefined),
});

const GeminiPlaylistSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  curatorSummary: z.string().min(1),
  tracks: z.array(TrackSchema).min(1),
});

export function buildTrackJsonSchema(
  scenesInput?: SceneDomain[],
  vocaloidVocalMode: VocaloidVocalMode = "original_only"
) {
  const scenes = normalizeScenes(scenesInput);
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const allowedThemes = getAllowedThemeTypes(scenes, vocaloidVocalMode);

  return {
    type: "object",
    properties: {
      scene: {
        type: "string",
        enum: scenes,
        description: isAnimeOnly
          ? "Scene domain ('anime')."
          : "Scene domain of this track ('anime', 'vocaloid', or 'rhythm_doujin').",
      },
      title: {
        type: "string",
        description:
          "Official song title in original script (Japanese kanji/kana or English as officially released).",
      },
      titleRomaji: {
        type: "string",
        description:
          "Romanized or English song title for reliable Spotify/YouTube matching.",
      },
      artist: {
        type: "string",
        description: isAnimeOnly
          ? "Official artist or band/seiyuu unit name in original script."
          : "Official artist, producer (P) + vocal synth, or collaboration credit (e.g., 'かめりあ feat. ななひら', 'DECO*27 feat. 初音ミク') in original script.",
      },
      artistRomaji: {
        type: "string",
        description: "Romanized artist name.",
      },
      animeTitle: {
        type: "string",
        description: isAnimeOnly
          ? "Anime title in Korean (as commonly known in Korea)."
          : "Origin title in Korean: anime title for 'anime'; vocal synth/project name (e.g. '하츠네 미쿠', '프로젝트 세카이', '카후') for 'vocaloid'; rhythm game title or doujin circle/series (e.g. 'SOUND VOLTEX', 'maimai', 'BMS', 'Confetto', '동방 프로젝트') for 'rhythm_doujin'.",
      },
      animeTitleJapanese: {
        type: "string",
        description: isAnimeOnly
          ? "Official Japanese anime title."
          : "Origin title in official Japanese script (e.g. '葬送のフリーレン', '初音ミク', 'SOUND VOLTEX', '東方Project').",
      },
      animeTitleRomaji: {
        type: "string",
        description: isAnimeOnly
          ? "Official Romaji/English anime title used on AniList."
          : "Origin title in Romaji/English (e.g. 'Sousou no Frieren', 'Hatsune Miku', 'SOUND VOLTEX', 'Touhou Project').",
      },
      themeType: {
        type: "string",
        enum: allowedThemes,
      },
      themeLabel: {
        type: "string",
        description: isAnimeOnly
          ? "Specific role like OP1, OP2, ED1, 삽입곡, 최종화 ED, 극중가, OST."
          : "Specific role label, e.g. OP1, ED1, 삽입곡, 보카로 오리지널, 우타이테 커버, SDVX 수록, 전파 동인곡, 동방 어레인지.",
      },
      year: {
        type: ["integer", "null"],
        description: isAnimeOnly
          ? "Release or anime broadcast year."
          : "Release or anime broadcast year.",
      },
      bpmVibe: {
        type: "string",
        description:
          "Concise tempo & sonic vibe tag, e.g. '190 BPM · 질주 기타록' or '84 BPM · 몽환 피아노'.",
      },
      reason: {
        type: "string",
        description:
          "1-2 sentences in Korean explaining why this track fits the user's seeds, moods, and flow.",
      },
      setlistSection: {
        type: "string",
        enum: Object.values(ARC_ROLE_LABELS),
        description:
          "Short Korean setlist arc label such as '오프닝', '빌드업', '피크', '감정 전환', or '앵콜'.",
      },
      composer: {
        type: "string",
        description:
          "Composer credited for this exact song, in original script. Omit this field unless you are certain.",
      },
      energy: {
        type: "integer",
        description:
          "Perceived intensity from 0 (hushed ballad) to 100 (explosive peak), judged by tempo, density and vocal delivery relative to the rest of the setlist.",
      },
    },
    required: [
      ...(isAnimeOnly ? [] : ["scene"]),
      "title",
      "titleRomaji",
      "artist",
      "artistRomaji",
      "animeTitle",
      "animeTitleJapanese",
      "animeTitleRomaji",
      "themeType",
      "themeLabel",
      "year",
      "bpmVibe",
      "reason",
      "setlistSection",
    ],
  };
}

export function buildPlaylistJsonSchema(
  scenesInput?: SceneDomain[],
  vocaloidVocalMode: VocaloidVocalMode = "original_only"
) {
  const scenes = normalizeScenes(scenesInput);
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";

  return {
    type: "object",
    properties: {
      title: {
        type: "string",
        description:
          "Catchy playlist title in Korean (optionally with an anime/music vibe).",
      },
      description: {
        type: "string",
        description:
          "Short playlist description in Korean suitable for YouTube / Spotify playlist description.",
      },
      curatorSummary: {
        type: "string",
        description: isAnimeOnly
          ? "2-3 sentences in Korean explaining the curation flow, mood arc, and why these anisongs fit together."
          : "2-3 sentences in Korean explaining the curation flow, mood arc, and how tracks across the selected scenes connect together.",
      },
      tracks: {
        type: "array",
        items: buildTrackJsonSchema(scenes, vocaloidVocalMode),
      },
    },
    required: ["title", "description", "curatorSummary", "tracks"],
  };
}

export function buildExtendJsonSchema(
  scenesInput?: SceneDomain[],
  vocaloidVocalMode: VocaloidVocalMode = "original_only"
) {
  return {
    type: "object",
    properties: {
      tracks: {
        type: "array",
        items: buildTrackJsonSchema(scenesInput, vocaloidVocalMode),
      },
    },
    required: ["tracks"],
  };
}

export function normalizeForCompare(str: string): string {
  return str
    .toLowerCase()
    .replace(/【[^】]*】|\[[^\]]*\]|\([^)]*\)/g, " ")
    .replace(/[\s\-_'"`~!@#$%^&*+=[\]{};:,.<>?/\\|！？・〜～『』「」]/g, "");
}

export function isTrackInKnownLibrary(
  track: {
    title: string;
    titleRomaji: string;
    artist: string;
    artistRomaji?: string;
  },
  knownTracks: KnownTrackItem[]
): boolean {
  if (knownTracks.length === 0) return false;
  const titleTargets = [track.title, track.titleRomaji]
    .map(normalizeForCompare)
    .filter((s) => s.length >= 2);
  const artistTargets = [track.artist, track.artistRomaji ?? ""]
    .map(normalizeForCompare)
    .filter((s) => s.length >= 2);

  for (const known of knownTracks) {
    const rawNorm = normalizeForCompare(known.rawTitle);
    if (!rawNorm) continue;
    const channelNorm = normalizeForCompare(known.channelTitle ?? "");
    for (const target of titleTargets) {
      if (rawNorm === target) return true;
      if (target.length >= 4 && rawNorm.includes(target)) return true;
      if (rawNorm.length >= 4 && target.includes(rawNorm)) return true;
      // "紅蓮" 같은 짧은 제목은 "紅蓮華"에도 들어 있으므로 아티스트까지 맞아야 한다.
      if (
        rawNorm.includes(target) &&
        artistTargets.some(
          (artist) => rawNorm.includes(artist) || channelNorm.includes(artist)
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

export function isTrackExcluded(
  track: {
    title: string;
    titleRomaji?: string;
    artist: string;
    artistRomaji?: string;
  },
  excludedTracks: ExcludedTrackRef[]
): boolean {
  if (excludedTracks.length === 0) return false;
  const trackTitles = [track.title, track.titleRomaji ?? ""]
    .map(normalizeForCompare)
    .filter((s) => s.length >= 2);
  const trackArtists = [track.artist, track.artistRomaji ?? ""]
    .map(normalizeForCompare)
    .filter((s) => s.length >= 2);

  for (const ex of excludedTracks) {
    const exTitles = [ex.title, ex.titleRomaji ?? ""]
      .map(normalizeForCompare)
      .filter((s) => s.length >= 2);

    let strongTitleMatch = false;
    let shortTitleMatch = false;

    for (const tt of trackTitles) {
      for (const et of exTitles) {
        if (tt === et) {
          if (tt.length >= 5) strongTitleMatch = true;
          else shortTitleMatch = true;
        } else if (
          tt.length >= 5 &&
          et.length >= 5 &&
          (tt.includes(et) || et.includes(tt))
        ) {
          strongTitleMatch = true;
        }
      }
    }

    if (strongTitleMatch) return true;
    if (!shortTitleMatch) continue;

    const exArtists = [ex.artist, ex.artistRomaji ?? ""]
      .map(normalizeForCompare)
      .filter((s) => s.length >= 2);
    const artistMatch = trackArtists.some((ta) =>
      exArtists.some((ea) => ta === ea || ta.includes(ea) || ea.includes(ta))
    );
    if (artistMatch) return true;
  }

  return false;
}

function describeFamiliarity(
  level: FamiliarityLevel | undefined,
  trackCount: number,
  scenes: SceneDomain[] = ["anime"]
): string {
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const targetDomainLabel = isAnimeOnly ? "애니송" : "선택된 씬의 곡";

  switch (level) {
    case 1:
      return `1단계 (전부 새로움 0%): 아래 사용자 기존 라이브러리(knownTracks)에 이미 포함된 곡은 절대 넣지 말고 100% 새로운 곡으로만 선곡하세요.`;
    case 2: {
      const target = Math.max(1, Math.round(trackCount * 0.25));
      return `2단계 (발굴 위주 ~25%): 전체 ${trackCount}곡 중 약 ${target}곡 정도만 사용자 라이브러리(knownTracks)에서 셋리의 오프닝/피크/앵콜 앵커로 선택하고, 나머지 약 ${trackCount - target}곡은 라이브러리에 없는 새로운 곡으로 채우세요.`;
    }
    case 4: {
      const target = Math.max(1, Math.round(trackCount * 0.75));
      return `4단계 (내 애청곡 재구성 ~75%): 전체 ${trackCount}곡 중 약 ${target}곡을 사용자 라이브러리(knownTracks) 속 검증된 곡들로 선별해 라이브 셋리 흐름으로 재배치하고, 나머지 약 ${trackCount - target}곡만 연결감 좋은 새 곡으로 보충하세요.`;
    }
    case 5:
      return `5단계 (내 애청곡 100% — 라이브러리 전용 셋리): 반드시 아래 사용자 기존 라이브러리(knownTracks)에 포함된 곡들만 사용해서 ${trackCount}곡 셋리를 구성하세요. 라이브러리에 없는 새로운 곡은 넣지 말고, 요청한 분위기·장르·흐름(오프닝/빌드업/피크/앵콜)에 가장 잘 맞게 배치하세요. (단, 라이브러리의 ${targetDomainLabel} 수가 ${trackCount}곡보다 부족할 때만 부족분만 결이 맞는 곡으로 채우세요.)`;
    case 3:
    default: {
      const target = Math.max(1, Math.round(trackCount * 0.5));
      return `3단계 (황금 밸런스 ~50%): 전체 ${trackCount}곡 중 약 ${target}곡은 사용자 라이브러리(knownTracks)에 있는 익숙한 애청곡에서 고르고, 나머지 약 ${trackCount - target}곡은 그와 결이 맞지만 라이브러리에 없는 신규 곡으로 교차 배치하세요.`;
    }
  }
}

function resolvePopularityLevel(
  input: PlaylistGenerateRequest
): PopularityLevel {
  if (input.popularityLevel) return input.popularityLevel;
  return input.includeHiddenGems === false ? 2 : 3;
}

function describePopularity(
  level: PopularityLevel,
  scenes: SceneDomain[] = ["anime"]
): string {
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  if (isAnimeOnly) {
    switch (level) {
      case 1:
        return "1단계 (메이저·대표곡 위주): 각 작품과 애니송 씬을 대표하는 메가히트곡, 1쿨 메인 OP/ED 등 대중적 인지도가 가장 높은 곡 위주로 구성하세요.";
      case 2:
        return "2단계 (대중곡 + 명곡 밸런스): 널리 알려진 대표곡과 팬층에서 꾸준히 사랑받는 명곡을 절반씩 균형 있게 배합하세요.";
      case 3:
        return "3단계 (숨은 명곡·중견 트랙 중심): 뻔한 메가히트곡(예: 아이돌, 홍련화, 잔혹한 천사의 테제 등) 비중을 낮추고, 팬들이 극찬하는 2쿨/후반부 OP·ED나 극중 삽입곡·명품 OST를 절반 이상 포함하세요.";
      case 4:
        return "4단계 (마이너·코어 딥컷 중심): 누구나 아는 대표 메가히트곡은 배제하고, B-side 수록곡·특정 화수 극중 삽입곡·캐릭터송·비주류 명작/OVA 타이업 등 코어 팬이 꼽는 딥컷 위주로 선곡하세요. (단, 실존 여부와 정확한 공식 제목이 확실한 곡만 선택할 것)";
    }
  }

  switch (level) {
    case 1:
      return "1단계 (메이저·대표곡 위주): 선택된 씬을 대표하는 메가히트곡, 전설적 대표곡, 대중적 인지도가 가장 높은 트랙 위주로 구성하세요.";
    case 2:
      return "2단계 (대중곡 + 명곡 밸런스): 널리 알려진 대표곡과 씬 팬층에서 꾸준히 사랑받는 명곡을 절반씩 균형 있게 배합하세요.";
    case 3:
      return "3단계 (숨은 명곡·중견 트랙 중심): 뻔한 입문 메가히트곡 비중을 낮추고, 팬들이 극찬하는 정규/후반부 타이업, 마니아 명반 수록곡, 인기 아케이드/BMS·중견 프로듀서 명곡을 절반 이상 포함하세요.";
    case 4:
      return "4단계 (마이너·코어 딥컷 중심): 누구나 아는 대표 히트곡은 배제하고, B-side·비주류 명작 타이업·프로듀서의 숨은 명곡·BMS 이벤트 출품곡·코미케/M3 동인 앨범·해금 보스곡 등 코어 팬이 꼽는 딥컷 위주로 선곡하세요. (단, 실존 여부와 공식 원어 제목·콜라보 표기가 확실한 곡만 선택할 것)";
  }
}

export function hydrateTracks(
  rawTracks: z.infer<typeof TrackSchema>[],
  knownTracks: KnownTrackItem[] = [],
  userKnownKeys: Set<string> = new Set(),
  idSeedOffset = 0
): PlaylistTrack[] {
  const seen = new Set<string>();
  const result: PlaylistTrack[] = [];

  for (const item of rawTracks) {
    const dedupeKey = `${item.title.toLowerCase()}::${item.artist.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const scene = item.scene ?? inferSceneFromThemeType(item.themeType);

    const inKnownList =
      knownTracks.length > 0 && isTrackInKnownLibrary(item, knownTracks);
    const inUserKnownCache =
      userKnownKeys.size > 0 &&
      buildTrackCacheKeys(item).some((k) => userKnownKeys.has(k));

    const urls = buildPlatformSearchLinks({ ...item, scene });
    result.push({
      // 앞 몇 글자만 쓰면 첫 글자가 같은 다른 곡과 ID가 겹쳐 재생 영상이 섞인다.
      id: `trk-${idSeedOffset + result.length + 1}-${crypto
        .createHash("sha256")
        .update(dedupeKey)
        .digest("hex")
        .slice(0, 12)}`,
      ...item,
      scene,
      inUserLibrary:
        knownTracks.length > 0 || userKnownKeys.size > 0
          ? inKnownList || inUserKnownCache
          : undefined,
      coverImage: null,
      youtubeVideoId: null,
      spotifyUri: null,
      ...urls,
    });
  }

  return result;
}

function describeEra(
  era: PlaylistGenerateRequest["era"],
  scenes: SceneDomain[] = ["anime"]
): string {
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const noun = isAnimeOnly ? "방영작" : "발표·수록곡";

  switch (era) {
    case "2020s":
      return `2020년~현재 ${noun} 위주`;
    case "2010s":
      return `2010년대(2010~2019) ${noun} 위주`;
    case "2000s":
      return `2000년대(2000~2009) ${noun} 위주`;
    case "classic":
      return isAnimeOnly
        ? "1990년대 및 그 이전 클래식 애니송 위주"
        : "1990년대 및 그 이전 클래식 트랙 위주";
    default:
      return "연대 제한 없음 (전 시대 명곡 조화)";
  }
}

export function mergeKnownTrackLists(
  primary: KnownTrackItem[],
  extra: KnownTrackItem[]
): KnownTrackItem[] {
  if (extra.length === 0) return primary;
  if (primary.length === 0) return extra;
  const seen = new Set<string>();
  const merged: KnownTrackItem[] = [];
  for (const item of [...primary, ...extra]) {
    const norm = normalizeForCompare(item.rawTitle);
    const key = item.videoId ? `id:${item.videoId}` : `t:${norm}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(item);
  }
  return merged;
}

function buildWatchedAnimeContextBlock(
  mode: WatchedAnimeMode | undefined,
  watchedAnime: WatchedAnimeItem[]
): string {
  if (!mode || mode === "ignore" || watchedAnime.length === 0) {
    return "";
  }

  if (mode === "prefer_watched") {
    const positive = watchedAnime.filter(
      (item) => getRatingWeight(item.rating) > 0
    );
    const list = (positive.length > 0 ? positive : watchedAnime)
      .slice(0, 95)
      .map((item, i) => {
        const meta = [
          item.rank ? `#${item.rank}` : null,
          item.rating,
          item.genre,
        ]
          .filter(Boolean)
          .join(" · ");
        return `  ${i + 1}. ${item.title}${meta ? ` [${meta}]` : ""}`;
      })
      .join("\n");

    return `\n[사용자 시청 완료/시청 중 작품 보관함 — 본 작품 위주 선곡]
- 아래 목록은 사용자가 실제로 본 애니메이션입니다(평점·선호 순위 높은 작품이 상단에 정렬됨).
- 요청된 분위기·장르·연대와 어울리는 선에서 가능한 한 아래 본 작품들의 OP/ED/삽입곡/OST 위주로 우선 선곡하고, 특히 [⭐️인생작⭐️], [명작⭐️], 순위권 작품의 비중을 높여 주세요.
${list}\n`;
  }

  const topRef = watchedAnime
    .filter((item) => getRatingWeight(item.rating) >= 4)
    .slice(0, 20)
    .map((item) => item.title)
    .join(", ");

  const allExcluded = watchedAnime
    .slice(0, 120)
    .map((item, i) => `  ${i + 1}. ${item.title}`)
    .join("\n");

  return `\n[사용자 본 작품 보관함 — 아직 안 본 작품 위주 발굴]
${topRef ? `- 사용자가 특히 높게 평가한 취향 기준작(참고용): ${topRef}\n` : ""}- 아래 목록은 사용자가 이미 본 작품입니다. 이번 셋리에는 아래 작품들의 곡을 제외하고, 사용자가 아직 보지 않았을 만한 다른 애니메이션의 곡 위주로 선곡해 주세요:
${allExcluded}\n`;
}

function formatSceneNames(scenes: SceneDomain[]): string {
  const labels: Record<SceneDomain, string> = {
    anime: "애니송(OP/ED/삽입곡/OST/캐릭터송)",
    vocaloid: "보컬로이드(합성음성 오리지널·프로세카·우타이테)",
    rhythm_doujin: "리듬게임·동인 음악(SDVX/maimai/BMS·나나히라·동방 등)",
  };
  return scenes.map((s) => labels[s]).join(" + ");
}

function buildMultiSceneSystemInstruction(
  scenes: SceneDomain[],
  vocaloidVocalMode: VocaloidVocalMode
): string {
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  if (isAnimeOnly) {
    return `당신은 일본 애니메이션 음악(애니송, OP/ED, 극중 삽입곡, BGM/OST, 캐릭터송) 전문 큐레이터 'AniTune'입니다.
유튜브 뮤직이나 스포티파이의 일반 추천 알고리즘이 놓치는 '작품의 맥락, 밴드/작곡가 계보(예: 사와노 히로유키, 료/supercell, 키타니 타츠야, ZAQ, OxT, KANA-BOON, 요루시카, 미나미, 호시노 겐 등), 음향적 질감, 감정선'을 정확히 짚어내어 플레이리스트를 설계합니다.

반드시 지켜야 할 규칙:
1. 실제로 존재하는 정확한 애니메이션과 실제 타이업(OP/ED/삽입곡/OST/캐릭터송) 곡만 추천하세요. 존재하지 않는 곡이나 다른 작품의 곡을 섞어 지어내면 안 됩니다.
2. YouTube와 Spotify 검색 정확도를 높이기 위해 원어 곡명/아티스트명과 로마자(영어) 표기를 모두 정확히 채우세요.
3. 사용자가 선택한 테마 타입(OP, ED, OST, INSERT, CHARACTER), 연대, 분위기에 최대한 맞추세요.
4. 트랙 순서에도 신경 쓰세요 (오프닝으로 분위기를 열고, 중간에 감정 변주를 주며, 마지막 트랙으로 여운을 남기는 흐름).
5. 중복된 곡은 넣지 말고, 요청한 트랙 수에 정확히 맞추세요.
6. 인지도/대중성(메이저↔마이너 4단계) 지침을 반드시 반영하되, 마이너 단계일수록 존재하지 않는 곡이나 불확실한 제목을 지어내지 말고 실존과 공식 음원명이 확실한 곡만 고르세요.
7. 선호 장르/스타일(예: 전파송, 기타록, 심포닉 오케스트라, 유로비트, 보컬로이드계 등)이 지정되면 편곡 문법과 사운드 질감이 해당 장르에 정확히 부합하는 곡을 우선 선택하세요.
8. [최근 생성 플레이리스트 중복 제외 목록]이 주어지면 해당 곡들은 직전/최근 생성 셋리에 이미 들어간 곡이므로 이번 셋리에서 반드시 제외하세요.
9. 사용자 라이브러리(knownTracks)에 일반 J-POP·보컬로이드·유튜브 커버 등 애니메이션 타이업이 아닌 곡이 섞여 있더라도, 선곡 결과에는 반드시 실제 애니메이션 공식 타이업(OP/ED/OST/삽입곡/캐릭터송)인 곡만 포함하세요. 비애니송을 끼워 넣거나 타이업을 지어내지 마세요.`;
  }

  const sceneRules: string[] = [];

  if (scenes.includes("anime")) {
    sceneRules.push(
      `- [애니송 (scene: "anime")]: 실제로 존재하는 정확한 애니메이션과 공식 타이업(OP/ED/OST/INSERT/CHARACTER) 곡만 선곡하고, animeTitle* 필드에 작품명을 채우세요.`
    );
  }

  if (scenes.includes("vocaloid")) {
    const vocalRule =
      vocaloidVocalMode === "original_only"
        ? "반드시 보컬로이드·합성음성(初音ミク, 鏡音リン, IA, 可不 등) 원곡(VOCALOID)만 선택하고, 인간 보컬·우타이테 커버(UTAITE)는 절대 포함하지 마세요."
        : vocaloidVocalMode === "covers_focus"
          ? "우타이테·인간 보컬 커버(UTAITE) 버전을 중심으로 선곡하되 필요 시 대표 오리지널 곡을 곁들이세요."
          : "보컬로이드·합성음성 원곡(VOCALOID)을 중심으로 구성하되, 인지도 높은 명품 우타이테 커버(UTAITE)를 자연스럽게 섞어도 됩니다.";
    sceneRules.push(
      `- [보컬로이드 (scene: "vocaloid")]: 실존 프로듀서(P) 계보(예: ryo, wowaka, DECO*27, Orangestar, いよわ, ナユタン星人, jin, sasakure.UK 등)와 정확한 보컬 라이브러리/프로젝트명(예: 初音ミク, 可不, プロジェクトセカイ)을 animeTitle* 필드에 채우세요. ${vocalRule}`
    );
  }

  if (scenes.includes("rhythm_doujin")) {
    sceneRules.push(
      `- [리듬게임 · 동인 (scene: "rhythm_doujin")]: 나나히라(ななひら/Confetto), かめりあ(Camellia), t+pazolite, USAO, xi, LeaF, HARDCORE TANO*C, IOSYS, 森羅万象, Alstroemeria Records 등 실존 리듬게임(SDVX/maimai/CHUNITHM/BMS/Arcaea) 수록곡 및 동인·전파·동방 어레인지 곡을 선곡하세요. 마이너/딥컷일수록 존재하지 않는 제목을 절대 지어내지 말고, 공식 콜라보 표기(예: 'かめりあ feat. ななひら')와 실존 수록 기종·서클명을 animeTitle* 필드에 정확히 채우세요.`
    );
  }

  const crossoverRule =
    scenes.length > 1
      ? `\n10. [크로스오버 브리지 규칙]: 복수 씬(${formatSceneNames(scenes)})이 선택되었습니다. 모든 선택 씬을 균형 있게 배합하되, 단순히 각 씬의 유명곡을 나열하지 말고 **BPM 대역, 편곡 질감(기타 리프/신스/전파/하드코어), 보컬 톤, 작곡가·프로듀서 계보**를 다리 삼아 씬 전환이 매끄럽게 이어지는 셋리를 설계하세요.`
      : "";

  return `당신은 일본 서브컬처 음악(${formatSceneNames(scenes)}) 전문 큐레이터 'AniTune'입니다.
스트리밍 앱의 일반 추천 알고리즘이 놓치는 '작품·프로듀서(P)·동인 서클·리듬게임 수록 맥락, 작곡가 계보, 음향적 질감, 셋리 감정선'을 정확히 짚어내어 플레이리스트를 설계합니다.

반드시 지켜야 할 규칙:
1. 각 트랙의 \`scene\`은 반드시 허용된 씬(${scenes.join(", ")}) 중 하나로 정확히 지정하세요. 허용되지 않은 씬의 곡을 끼워 넣지 마세요.
${sceneRules.join("\n")}
2. YouTube와 Spotify 검색 정확도를 높이기 위해 원어 곡명/아티스트명과 로마자(영어) 표기를 모두 정확히 채우세요.
3. 사용자가 선택한 곡 유형(themeType), 연대, 분위기에 최대한 맞추세요.
4. 트랙 순서에도 신경 쓰세요 (오프닝으로 분위기를 열고, 중간에 에너지·감정 변주를 주며, 마지막 트랙으로 여운을 남기는 흐름).
5. 중복된 곡은 넣지 말고, 요청한 트랙 수에 정확히 맞추세요.
6. 인지도/대중성(메이저↔마이너 4단계) 지침을 반드시 반영하되, 마이너 단계일수록 불확실한 곡을 지어내지 말고 실존과 공식 음원명이 확실한 곡만 고르세요.
7. 선호 장르/스타일(예: 전파송, 기타록, 하이테크/유로비트, 보컬로이드계 등)이 지정되면 편곡 문법과 사운드 질감이 해당 장르에 정확히 부합하는 곡을 우선 선택하세요.
8. [최근 생성 플레이리스트 중복 제외 목록]이 주어지면 해당 곡들은 이번 셋리에서 반드시 제외하세요.
9. 사용자 라이브러리(knownTracks)에 선택된 씬과 무관한 일반 영상이나 다른 장르 곡이 섞여 있더라도, 반드시 허용된 씬(${scenes.join(", ")})에 속하는 실존 곡만 선곡하세요.${crossoverRule}`;
}

export function toPreviewTrack(track: PlaylistTrack): PreviewTrack {
  const { title, artist, animeTitle, themeLabel, setlistSection } = track;
  return { title, artist, animeTitle, themeLabel, setlistSection };
}

export async function generatePlaylistWithGemini(
  input: PlaylistGenerateRequest,
  options?: {
    excludedRecentTracks?: ExcludedTrackRef[];
    userKnownKeys?: Set<string>;
    extraKnownTracks?: KnownTrackItem[];
    watchedAnime?: WatchedAnimeItem[];
    /**
     * AI가 곡을 하나 고를 때마다 지금까지 고른 곡 전체를 받는다. 여유분을 덜어 내기
     * 전이라 최종 셋리와 다를 수 있고, 답을 다시 받으면 빈 목록으로 돌아간다.
     */
    onPreview?: (tracks: PreviewTrack[]) => void;
  }
): Promise<GeneratedPlaylist> {
  const scenes = normalizeScenes(input.scenes);
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const vocaloidVocalMode = input.vocaloidVocalMode ?? "original_only";
  const allowedThemes = getAllowedThemeTypes(scenes, vocaloidVocalMode);
  const effectiveThemeTypes = input.themeTypes.filter((t) =>
    allowedThemes.includes(t)
  );
  const promptThemeTypes =
    effectiveThemeTypes.length > 0 ? effectiveThemeTypes : allowedThemes;

  const excludedRecentTracks = options?.excludedRecentTracks ?? [];
  const userKnownKeys = options?.userKnownKeys ?? new Set<string>();
  const onPreview = options?.onPreview;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return generateFallbackPlaylist(input, options);
  }

  const systemInstruction = buildMultiSceneSystemInstruction(
    scenes,
    vocaloidVocalMode
  );

  const allKnownTracks = mergeKnownTrackLists(
    input.tasteProfile?.knownTracks ?? [],
    options?.extraKnownTracks ?? []
  );
  // Keep untagged YouTube library tracks, but prevent manual non-anime tracks from crowding out anime-only slots (and vice versa)
  const knownTracksForPrompt = allKnownTracks.filter(
    (k) => !k.scene || scenes.includes(k.scene)
  );

  const tasteDna = input.tasteProfile?.dna ?? null;
  const familiarityLevel = input.familiarityLevel ?? 3;
  const popularityLevel = resolvePopularityLevel(input);
  const genres = input.genres ?? [];
  const requestedCount =
    excludedRecentTracks.length > 0
      ? Math.min(30, input.trackCount + 3)
      : input.trackCount;

  const excludedBlock =
    excludedRecentTracks.length > 0
      ? `\n[최근 생성 플레이리스트 중복 제외 목록 (총 ${excludedRecentTracks.length}곡 중 최대 120곡 표기 — 절대 중복 선곡 금지)]
- 아래 곡들은 취향/라이브러리 목록에 들어있더라도 최근 생성한 셋리에 이미 포함되었으므로 이번 셋리에는 절대 넣지 마세요.
${excludedRecentTracks
  .slice(0, 120)
  .map(
    (ex, i) =>
      `  ${i + 1}. ${ex.title}${ex.titleRomaji && ex.titleRomaji !== ex.title ? ` (${ex.titleRomaji})` : ""} - ${ex.artist}${ex.animeTitle ? ` [${ex.animeTitle}]` : ""}`
  )
  .join("\n")}\n`
      : "";

  const tasteContextBlock = tasteDna
    ? `\n[사용자 취향 DNA 프로파일]
- 요약: ${tasteDna.summary}
- 선호 음향/분위기 특징: ${tasteDna.sonicTraits.join(", ")}
- 자주 듣는 아티스트/계보: ${tasteDna.favoriteArtists.join(", ") || "특정 불가"}
- 주력 시대감: ${tasteDna.eraPreference}
- 아는 곡 비중 지침: ${describeFamiliarity(familiarityLevel, input.trackCount, scenes)}
- 사용자 라이브러리 곡 목록(참고 및 비중 조절용, 최대 100곡):
${knownTracksForPrompt
  .slice(0, 100)
  .map(
    (k, i) =>
      `  ${i + 1}. ${k.rawTitle}${k.channelTitle ? ` (${k.channelTitle})` : ""}`
  )
  .join("\n")}\n`
    : "";

  const rawWatchedBlock = scenes.includes("anime")
    ? buildWatchedAnimeContextBlock(
        input.watchedAnimeMode,
        options?.watchedAnime ?? []
      )
    : "";
  const watchedContextBlock =
    rawWatchedBlock && scenes.length > 1
      ? `${rawWatchedBlock}- 참고: 위 본 작품 조건은 'anime' 씬 트랙에만 적용하고, 다른 씬(${scenes.filter((s) => s !== "anime").join(", ")}) 트랙은 자유롭게 선곡하세요.\n`
      : rawWatchedBlock;

  const sceneScopeLine = isAnimeOnly
    ? ""
    : `- 포함할 음악 씬: ${formatSceneNames(scenes)}\n`;
  const vocalModeLine = scenes.includes("vocaloid")
    ? `- 보컬로이드 보컬 모드: ${
        vocaloidVocalMode === "original_only"
          ? "합성음성(보컬로이드) 원곡만"
          : vocaloidVocalMode === "covers_focus"
            ? "우타이테/인간 보컬 커버 중심"
            : "합성음성 원곡 + 우타이테 커버 병행"
      }\n`
    : "";

  const userPrompt = `다음 조건에 맞는 ${isAnimeOnly ? "애니송 " : ""}셋리(플레이리스트)를 ${requestedCount}곡으로 큐레이션해 주세요.${
    requestedCount > input.trackCount
      ? ` (중복 제외 후 최종 ${input.trackCount}곡 선별용 여유분 포함)`
      : ""
  }

${sceneScopeLine}${vocalModeLine}- 시드(기준 작품 / 아티스트 / 서클 / 기종 / 곡): ${input.seeds.length > 0 ? input.seeds.join(", ") : "지정 없음 (취향 DNA와 분위기 중심으로 자유 선곡)"}
- 원하는 분위기/무드: ${input.moods.length > 0 ? input.moods.join(", ") : isAnimeOnly ? "밸런스 있는 애니송 명곡 흐름" : "선택된 씬의 밸런스 있는 명곡 흐름"}
- 선호 장르/스타일: ${genres.length > 0 ? genres.join(", ") : "장르 제한 없음 (시드와 무드에 맞게 자유 배합)"}
- 포함할 곡 유형(Theme Types): ${promptThemeTypes.join(", ")}
- 시대/연대: ${describeEra(input.era, scenes)}
- 대중성/인지도 (메이저 ↔ 마이너): ${describePopularity(popularityLevel, scenes)}
- 추가 요청 사항: ${input.prompt?.trim() ? input.prompt.trim() : "없음"}
- 요청 곡 수: ${requestedCount}곡
- 섹션(setlistSection)은 오프닝 → 빌드업 → 피크 → 감정 전환 → 앵콜 순서로 한 번씩만 지나가고, 되돌아가지 않게 배치하세요.
- 제목·설명·요약에는 곡 수를 적지 마세요.
- 정식 곡명이 확실하지 않은 곡은 넣지 말고, 확실히 아는 다른 곡으로 바꾸세요.
${excludedBlock}${tasteContextBlock}${watchedContextBlock}`;

  const parsed = await requestGeminiJson({
    apiKey,
    systemInstruction,
    input: userPrompt,
    jsonSchema: buildPlaylistJsonSchema(scenes, vocaloidVocalMode),
    validator: GeminiPlaylistSchema,
    partial: onPreview && {
      arrayKey: "tracks",
      onItems: (items) => {
        const valid = items.flatMap((item) => {
          const result = TrackSchema.safeParse(item);
          return result.success ? [result.data] : [];
        });
        onPreview(
          hydrateTracks(valid)
            .filter((t) => !isTrackExcluded(t, excludedRecentTracks))
            .map(toPreviewTrack)
        );
      },
    },
  });
  let hydrated = hydrateTracks(parsed.tracks, allKnownTracks, userKnownKeys);

  // Deterministically exclude any track from recent generated playlists when enabled
  if (excludedRecentTracks.length > 0) {
    const nonExcluded = hydrated.filter(
      (t) => !isTrackExcluded(t, excludedRecentTracks)
    );
    if (nonExcluded.length > 0) {
      hydrated = nonExcluded;
    }
  }

  // Enforce strict 0% familiarity for level 1 and 100% library-only for level 5
  if (
    (allKnownTracks.length > 0 || userKnownKeys.size > 0) &&
    familiarityLevel === 1
  ) {
    const filtered = hydrated.filter((t) => !t.inUserLibrary);
    if (filtered.length >= Math.min(4, input.trackCount)) {
      hydrated = filtered;
    }
  } else if (
    allKnownTracks.length >= input.trackCount &&
    familiarityLevel === 5
  ) {
    const onlyLibrary = hydrated.filter((t) => t.inUserLibrary);
    if (onlyLibrary.length >= Math.min(4, input.trackCount)) {
      hydrated = onlyLibrary;
    }
  }

  return {
    title: parsed.title,
    description: parsed.description,
    curatorSummary: parsed.curatorSummary,
    mode: "gemini",
    scenes,
    tracks: ensureSections(
      trimSetlist(
        hydrated,
        input.trackCount,
        `${parsed.description} ${parsed.curatorSummary}`
      )
    ),
  };
}

function getCatalogEntryScene(entry: CuratedCatalogEntry): SceneDomain {
  return entry.scene ?? inferSceneFromThemeType(entry.themeType);
}

function matchEra(
  year: number | null,
  era: PlaylistGenerateRequest["era"]
): boolean {
  if (!year || era === "ALL") return true;
  if (era === "2020s") return year >= 2020;
  if (era === "2010s") return year >= 2010 && year <= 2019;
  if (era === "2000s") return year >= 2000 && year <= 2009;
  return year < 2000;
}

export function generateFallbackPlaylist(
  input: PlaylistGenerateRequest,
  options?: {
    excludedRecentTracks?: ExcludedTrackRef[];
    userKnownKeys?: Set<string>;
    extraKnownTracks?: KnownTrackItem[];
    watchedAnime?: WatchedAnimeItem[];
  }
): GeneratedPlaylist {
  const scenes = normalizeScenes(input.scenes);
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const vocaloidVocalMode = input.vocaloidVocalMode ?? "original_only";
  const excludedRecentTracks = options?.excludedRecentTracks ?? [];
  const userKnownKeys = options?.userKnownKeys ?? new Set<string>();
  const watchedAnime = options?.watchedAnime ?? [];
  const watchedMode = input.watchedAnimeMode ?? "ignore";
  const seedLower = input.seeds.map((s) => s.toLowerCase());
  const promptLower = (input.prompt ?? "").toLowerCase();
  const genres = input.genres ?? [];

  const knownTracks = mergeKnownTrackLists(
    input.tasteProfile?.knownTracks ?? [],
    options?.extraKnownTracks ?? []
  );
  const familiarityLevel = input.familiarityLevel ?? 3;
  const popularityLevel = resolvePopularityLevel(input);

  const sceneFilteredCatalog = FALLBACK_CATALOG.filter((item) => {
    const itemScene = getCatalogEntryScene(item);
    if (!scenes.includes(itemScene)) return false;
    if (
      itemScene === "vocaloid" &&
      vocaloidVocalMode === "original_only" &&
      item.themeType === "UTAITE"
    ) {
      return false;
    }
    return true;
  });

  const nonExcluded = sceneFilteredCatalog.filter(
    (item) =>
      excludedRecentTracks.length === 0 ||
      !isTrackExcluded(item, excludedRecentTracks)
  );
  const pool =
    nonExcluded.length >= Math.min(4, input.trackCount)
      ? nonExcluded
      : sceneFilteredCatalog;

  const scoredList = pool
    .map((item) => {
      let score = 0;

      if (input.themeTypes.includes(item.themeType)) score += 30;
      if (matchEra(item.year, input.era)) score += 25;

      for (const mood of input.moods) {
        if (item.tags.includes(mood)) score += 25;
      }

      if (
        getCatalogEntryScene(item) === "vocaloid" &&
        vocaloidVocalMode === "covers_focus" &&
        item.themeType === "UTAITE"
      ) {
        score += 35;
      }

      const haystack =
        `${item.animeTitle} ${item.animeTitleRomaji} ${item.animeTitleJapanese} ${item.title} ${item.titleRomaji} ${item.artist} ${item.artistRomaji} ${item.bpmVibe} ${item.tags.join(" ")}`.toLowerCase();
      for (const genre of genres) {
        const tokens = genre
          .toLowerCase()
          .split(/[\s/·]+/)
          .filter((t) => t.length >= 2);
        if (tokens.some((tok) => haystack.includes(tok))) {
          score += 25;
        }
      }
      for (const seed of seedLower) {
        if (seed && haystack.includes(seed)) score += 50;
      }
      if (promptLower) {
        for (const token of promptLower.split(/\s+/)) {
          if (token.length >= 2 && haystack.includes(token)) score += 20;
        }
      }

      const isDeepCutType =
        item.themeType === "INSERT" ||
        item.themeType === "OST" ||
        item.themeType === "CHARACTER" ||
        item.themeType === "DOUJIN";
      if (popularityLevel === 1 && item.themeType === "OP") score += 15;
      if (popularityLevel >= 3 && isDeepCutType) {
        score += popularityLevel === 4 ? 24 : 12;
      }

      const inLib =
        knownTracks.length > 0 && isTrackInKnownLibrary(item, knownTracks);
      if (familiarityLevel === 1 && inLib) score -= 120;
      if (familiarityLevel === 4 && inLib) score += 40;
      if (familiarityLevel === 5) score += inLib ? 80 : -80;

      if (
        getCatalogEntryScene(item) === "anime" &&
        watchedMode !== "ignore" &&
        watchedAnime.length > 0
      ) {
        const animeTokens = [
          item.animeTitle,
          item.animeTitleRomaji,
          item.animeTitleJapanese,
        ]
          .map(normalizeForCompare)
          .filter((t) => t.length >= 2);
        const matchedWatched = watchedAnime.find((w) => {
          const wNorm = normalizeForCompare(w.title);
          if (wNorm.length < 2) return false;
          return animeTokens.some(
            (t) =>
              t === wNorm ||
              (wNorm.length >= 3 && (t.includes(wNorm) || wNorm.includes(t)))
          );
        });
        if (matchedWatched) {
          if (
            watchedMode === "prefer_watched" &&
            getRatingWeight(matchedWatched.rating) > 0
          ) {
            score += 45 + getRatingWeight(matchedWatched.rating) * 4;
          } else if (watchedMode === "discover_unwatched") {
            score -= 120;
          }
        }
      }

      return { item, score };
    })
    .sort((a, b) => b.score - a.score);

  let selectedEntries: CuratedCatalogEntry[];
  if (scenes.length > 1) {
    // Round-robin across selected scenes so crossover fallback includes all enabled scenes
    const buckets = new Map<SceneDomain, CuratedCatalogEntry[]>();
    for (const sc of scenes) buckets.set(sc, []);
    for (const { item } of scoredList) {
      const sc = getCatalogEntryScene(item);
      buckets.get(sc)?.push(item);
    }
    const picked: CuratedCatalogEntry[] = [];
    const pickedSet = new Set<CuratedCatalogEntry>();
    let round = 0;
    while (picked.length < input.trackCount) {
      let addedInRound = false;
      for (const sc of scenes) {
        const list = buckets.get(sc) ?? [];
        if (round < list.length) {
          const candidate = list[round];
          if (!pickedSet.has(candidate)) {
            picked.push(candidate);
            pickedSet.add(candidate);
            addedInRound = true;
            if (picked.length >= input.trackCount) break;
          }
        }
      }
      if (!addedInRound) break;
      round += 1;
    }
    selectedEntries = picked;
  } else {
    selectedEntries = scoredList.slice(0, input.trackCount).map((s) => s.item);
  }

  const scored = selectedEntries.map((item) => {
    const { tags: _tags, ...trackData } = item;
    void _tags;
    return trackData;
  });

  const sceneLabel = isAnimeOnly
    ? "애니송"
    : scenes
        .map((s) =>
          s === "anime" ? "애니송" : s === "vocaloid" ? "보카로" : "리듬·동인"
        )
        .join(" × ");
  const seedName = input.seeds[0];
  const moodName = input.moods[0]?.split("/")[0].trim();
  const title = seedName
    ? `${seedName}에서 시작하는 ${sceneLabel} 셋리`
    : moodName
      ? `${moodName} ${sceneLabel} 셋리`
      : `처음 만나는 ${sceneLabel} 셋리`;

  const tracks = arrangeByArc(
    hydrateTracks(scored, knownTracks, userKnownKeys)
  );
  const artistCount = new Set(tracks.map((t) => t.artist)).size;

  return {
    title,
    description: `${[...input.moods, ...genres].slice(0, 3).join(", ") || "오프닝부터 앵콜까지"}`,
    curatorSummary: `AniTune이 미리 골라 둔 카탈로그에서 조건에 가까운 ${tracks.length}곡, ${artistCount}팀을 뽑아 오프닝에서 앵콜까지 에너지가 이어지도록 배치한 샘플 셋리입니다.`,
    mode: "demo-fallback",
    scenes,
    tracks,
  };
}

function toExcludedTrackRefs(tracks: PlaylistTrack[]): ExcludedTrackRef[] {
  return tracks.map((t) => ({
    title: t.title,
    titleRomaji: t.titleRomaji,
    artist: t.artist,
    artistRomaji: t.artistRomaji,
    animeTitle: t.animeTitle,
    scene: t.scene,
  }));
}

function inferPlaylistScenes(playlist: GeneratedPlaylist): SceneDomain[] {
  if (playlist.scenes && playlist.scenes.length > 0) {
    return normalizeScenes(playlist.scenes);
  }
  const fromTracks = playlist.tracks
    .map((t) => t.scene ?? inferSceneFromThemeType(t.themeType))
    .filter(Boolean);
  return normalizeScenes(fromTracks);
}

/** 샘플 모드의 교체. 힌트를 조건으로 바꾸고 원래 곡의 자리에 어울리는 곡을 고른다. */
function pickFallbackReplacement(
  pool: CuratedCatalogEntry[],
  target: PlaylistTrack,
  hint = ""
): CuratedCatalogEntry {
  const baseEnergy = estimateEnergy(target);
  const wanted = /빠른|빠르|신나|강렬|업템포/.test(hint)
    ? baseEnergy + 18
    : /잔잔|느린|차분|발라드/.test(hint)
      ? baseEnergy - 25
      : baseEnergy;
  const wantsSameWork = /같은 작품/.test(hint);
  const wantsDeepCut = /마이너|딥컷|숨은/.test(hint);

  const ranked = pool
    .map((entry) => {
      let distance = Math.abs(estimateEnergy(entry) - wanted);
      if (entry.themeType !== target.themeType) distance += 6;
      if (wantsSameWork && entry.animeTitle !== target.animeTitle)
        distance += 100;
      if (wantsDeepCut && entry.themeType === "OP") distance += 40;
      return { entry, distance };
    })
    .sort((a, b) => a.distance - b.distance);
  // 같은 버튼을 다시 눌렀을 때 다른 곡이 나오도록 상위 몇 곡 중에서 고른다.
  const shortlist = ranked.slice(0, wantsSameWork ? 1 : 4);
  return shortlist[Math.floor(Math.random() * shortlist.length)].entry;
}

export async function rerollSingleTrackWithGemini(params: {
  currentPlaylist: GeneratedPlaylist;
  targetTrack: PlaylistTrack;
  hint?: string;
  knownTracks?: KnownTrackItem[];
  userKnownKeys?: Set<string>;
}): Promise<PlaylistTrack> {
  const {
    currentPlaylist,
    targetTrack,
    hint,
    knownTracks = [],
    userKnownKeys = new Set<string>(),
  } = params;

  const playlistScenes = inferPlaylistScenes(currentPlaylist);
  const targetScene =
    targetTrack.scene ?? inferSceneFromThemeType(targetTrack.themeType);
  const rerollScenes = normalizeScenes(
    playlistScenes.includes(targetScene) ? [targetScene] : playlistScenes
  );
  const isAnimeOnly = rerollScenes.length === 1 && rerollScenes[0] === "anime";
  const vocalMode: VocaloidVocalMode =
    targetTrack.themeType === "UTAITE" ? "allow_covers" : "original_only";

  const existingRefs = toExcludedTrackRefs(currentPlaylist.tracks);
  const idOffset = Date.now() % 100000;
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    const scenePool = FALLBACK_CATALOG.filter((item) =>
      rerollScenes.includes(getCatalogEntryScene(item))
    );
    const activeCatalog = scenePool.length > 0 ? scenePool : FALLBACK_CATALOG;
    const candidates = activeCatalog.filter(
      (item) => !isTrackExcluded(item, existingRefs)
    );
    const pool = candidates.length > 0 ? candidates : activeCatalog;
    const picked = pickFallbackReplacement(pool, targetTrack, hint);
    const { tags: _tags, ...rawTrack } = picked;
    void _tags;
    const [hydrated] = hydrateTracks(
      [
        {
          ...rawTrack,
          setlistSection: targetTrack.setlistSection ?? rawTrack.setlistSection,
        },
      ],
      knownTracks,
      userKnownKeys,
      idOffset
    );
    return hydrated;
  }

  const trackListSummary = currentPlaylist.tracks
    .map(
      (t, i) =>
        `${i + 1}. ${t.title} - ${t.artist} [${t.animeTitle} · ${t.themeLabel}]`
    )
    .join("\n");

  const sceneConstraint = isAnimeOnly
    ? "반드시 실제로 존재하는 애니메이션 공식 타이업 곡 1곡만 반환하세요."
    : `반드시 허용된 씬(${formatSceneNames(rerollScenes)})에 속하는 실존 곡 1곡만 반환하세요.`;

  const userPrompt = `현재 플레이리스트의 특정 트랙 1곡을 다른 어울리는 ${isAnimeOnly ? "애니송" : "트랙"}으로 교체하려고 합니다.

[현재 플레이리스트]
- 제목: ${currentPlaylist.title}
- 요약: ${currentPlaylist.curatorSummary}
- 전체 곡 목록 (아래 곡들은 절대 중복 선곡 금지):
${trackListSummary}

[교체할 대상 트랙]
- 곡명: ${targetTrack.title} (${targetTrack.titleRomaji}) - ${targetTrack.artist}
- 출처/작품: ${targetTrack.animeTitle} (${targetTrack.themeLabel})
- 섹션/분위기: ${targetTrack.setlistSection ?? "중간 흐름"} / ${targetTrack.bpmVibe}
- 교체 요청 메모: ${hint?.trim() ? hint.trim() : "기존 셋리 분위기와 섹션 흐름에 자연스럽게 어울리지만 신선한 다른 곡으로 교체"}

${sceneConstraint}`;

  const parsed = await requestGeminiJson({
    apiKey,
    systemInstruction: isAnimeOnly
      ? "당신은 일본 애니메이션 음악 전문 큐레이터 'AniTune'입니다. 기존 플레이리스트 목록과 중복되지 않으며 해당 섹션과 분위기에 딱 맞는 실존 애니송 1곡을 JSON 스키마로 정확히 제안하세요."
      : `당신은 일본 서브컬처 음악(${formatSceneNames(rerollScenes)}) 전문 큐레이터 'AniTune'입니다. 기존 플레이리스트 목록과 중복되지 않으며 해당 섹션과 사운드 결에 딱 맞는 실존 트랙 1곡을 JSON 스키마로 정확히 제안하세요.`,
    input: userPrompt,
    jsonSchema: buildTrackJsonSchema(rerollScenes, vocalMode),
    validator: TrackSchema,
  });
  const [hydrated] = hydrateTracks(
    [
      {
        ...parsed,
        setlistSection: targetTrack.setlistSection ?? parsed.setlistSection,
      },
    ],
    knownTracks,
    userKnownKeys,
    idOffset
  );
  return hydrated;
}

const ExtendResponseSchema = z.object({
  tracks: z.array(TrackSchema).min(1),
});

/** 모자란 섹션을 "빌드업 2곡, 피크 1곡"처럼 적는다. */
function describeAddedRoles(roles: ArcRole[]): string {
  return Array.from(new Set(roles))
    .map(
      (role) =>
        `${ARC_ROLE_LABELS[role]} ${roles.filter((r) => r === role).length}곡`
    )
    .join(", ");
}

/**
 * 추가할 곡을 고른다. 섹션 이름은 AI의 답과 상관없이 셋리에 모자란 자리에 맞춰
 * 확정하므로, 화면은 insertByArc로 그 섹션 안에 끼워 넣기만 하면 된다.
 */
export async function extendPlaylistWithGemini(params: {
  currentPlaylist: GeneratedPlaylist;
  addCount: number;
  instruction?: string;
  knownTracks?: KnownTrackItem[];
  userKnownKeys?: Set<string>;
}): Promise<PlaylistTrack[]> {
  const {
    currentPlaylist,
    addCount,
    instruction,
    knownTracks = [],
    userKnownKeys = new Set<string>(),
  } = params;

  const scenes = inferPlaylistScenes(currentPlaylist);
  const isAnimeOnly = scenes.length === 1 && scenes[0] === "anime";
  const hasUtaite = currentPlaylist.tracks.some(
    (t) => t.themeType === "UTAITE"
  );
  const vocalMode: VocaloidVocalMode = hasUtaite
    ? "allow_covers"
    : "original_only";

  const existingRefs = toExcludedTrackRefs(currentPlaylist.tracks);
  const idOffset = Date.now() % 100000;
  const apiKey = process.env.GEMINI_API_KEY;
  const addedRoles = planAddedRoles(currentPlaylist.tracks, addCount);
  const selectTracks = (candidates: PlaylistTrack[]) =>
    addedRoles
      ? assignRoles(candidates, addedRoles)
      : candidates.slice(0, addCount);

  if (!apiKey) {
    const scenePool = FALLBACK_CATALOG.filter((item) =>
      scenes.includes(getCatalogEntryScene(item))
    );
    const activeCatalog = scenePool.length > 0 ? scenePool : FALLBACK_CATALOG;
    const candidates = activeCatalog.filter(
      (item) => !isTrackExcluded(item, existingRefs)
    );
    const picked = (candidates.length > 0 ? candidates : activeCatalog)
      .slice(0, addCount)
      .map((item) => {
        const { tags: _tags, ...raw } = item;
        void _tags;
        return {
          ...raw,
          setlistSection: raw.setlistSection ?? "앵콜 확장",
        };
      });
    return selectTracks(
      hydrateTracks(picked, knownTracks, userKnownKeys, idOffset)
    );
  }

  const existingSummary = currentPlaylist.tracks
    .map(
      (t, i) =>
        `${i + 1}. ${t.title} - ${t.artist} [${t.setlistSection ? `${t.setlistSection} · ` : ""}${t.animeTitle} · ${t.themeLabel} · ${t.bpmVibe}]`
    )
    .join("\n");

  const requestCount = Math.min(12, addCount + 2);
  const sceneConstraint = isAnimeOnly
    ? "반드시 실제로 존재하는 애니메이션 공식 타이업 곡만 반환하세요."
    : `반드시 허용된 씬(${formatSceneNames(scenes)})에 속하는 실존 곡만 반환하세요.`;

  const placementLine = addedRoles
    ? `- 새 곡은 뒤에 붙이지 않고 기존 섹션 사이에 끼워 넣습니다. 필요한 자리: ${describeAddedRoles(addedRoles)}. 각 곡의 setlistSection과 energy를 들어갈 자리에 맞추고, 여유분도 이 섹션 중에서 고르세요.`
    : "- 새 곡은 셋리 맨 뒤에 붙습니다. 마지막 곡의 분위기를 이어 가고 오프닝이나 피크로 되돌아가지 마세요.";

  const userPrompt = `기존 ${isAnimeOnly ? "애니송 " : ""}플레이리스트${addedRoles ? "에 끼워 넣을" : "의 뒷부분을 자연스럽게 이어가는"} 추가 트랙 ${requestCount}곡(중복 제외 후 ${addCount}곡 선별)을 추천해 주세요.

[기존 플레이리스트 정보]
- 제목: ${currentPlaylist.title}
- 설명: ${currentPlaylist.description}
- 큐레이션 요약: ${currentPlaylist.curatorSummary}
- 기존 트랙 목록 (절대 중복 선곡 금지):
${existingSummary}

${placementLine}
- 추가 지시사항: ${instruction?.trim() ? instruction.trim() : "기존 셋리의 사운드 결, 에너지, 감정선에 자연스럽게 어울리는 신선한 곡을 골라 주세요."}
- 정식 곡명이 확실하지 않은 곡은 넣지 말고, 확실히 아는 다른 곡으로 바꾸세요.

${sceneConstraint}`;

  const parsed = await requestGeminiJson({
    apiKey,
    systemInstruction: isAnimeOnly
      ? "당신은 일본 애니메이션 음악 전문 큐레이터 'AniTune'입니다. 기존 트랙 목록과 절대 중복되지 않으면서 셋리의 흐름을 매끄럽게 잇는 실존 애니송만 선별하세요."
      : `당신은 일본 서브컬처 음악(${formatSceneNames(scenes)}) 전문 큐레이터 'AniTune'입니다. 기존 트랙 목록과 절대 중복되지 않으면서 셋리의 흐름을 매끄럽게 잇는 실존 곡만 선별하세요.`,
    input: userPrompt,
    jsonSchema: buildExtendJsonSchema(scenes, vocalMode),
    validator: ExtendResponseSchema,
  });
  const hydrated = hydrateTracks(
    parsed.tracks,
    knownTracks,
    userKnownKeys,
    idOffset
  );
  const nonDuplicate = hydrated.filter(
    (t) => !isTrackExcluded(t, existingRefs)
  );
  return selectTracks(nonDuplicate.length > 0 ? nonDuplicate : hydrated);
}
