import { withRo } from "@/lib/josa";
import type { PlaylistTrack } from "@/types/playlist";

/**
 * 셋리의 흐름을 숫자로 바꾸는 계산. 화면·공유 페이지·이미지 카드가 같은 값을 쓰도록
 * 서버와 브라우저 양쪽에서 부르는 순수 함수만 둔다.
 *
 * 음원을 분석한 값이 아니다. AI가 매긴 energy가 있으면 그 값을, 없으면 BPM과
 * 사운드 묘사(bpmVibe)에서 추정한 값을 쓴다.
 */

export type ArcRole = "opening" | "build" | "peak" | "shift" | "encore";

export const ARC_ROLE_LABELS: Record<ArcRole, string> = {
  opening: "오프닝",
  build: "빌드업",
  peak: "피크",
  shift: "감정 전환",
  encore: "앵콜",
};

export type MoodLabel =
  | "질주"
  | "다크"
  | "웅장"
  | "몽환"
  | "서정"
  | "청량"
  | "발랄"
  | "그루브"
  | "차분"
  | "경쾌";

export interface ArcPoint {
  trackId: string;
  index: number;
  title: string;
  artist: string;
  section: string;
  role: ArcRole | null;
  bpm: number | null;
  /** 0~100 */
  energy: number;
  /** 0(어두움)~100(밝음) */
  brightness: number;
  mood: MoodLabel;
}

export interface ArcSection {
  label: string;
  role: ArcRole | null;
  start: number;
  end: number;
}

export interface SetlistArc {
  points: ArcPoint[];
  sections: ArcSection[];
  peakIndex: number;
  /** 바로 앞 곡보다 에너지가 가장 크게 바뀌는 지점(뒤쪽 곡의 index). */
  sharpestTurn: { index: number; delta: number } | null;
  averageEnergy: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

export function parseBpm(vibe: string): number | null {
  const match = vibe.match(/(\d{2,3}(?:\.\d+)?)\s*BPM/i);
  if (!match) return null;
  const bpm = Number(match[1]);
  return bpm >= 40 && bpm <= 400 ? bpm : null;
}

const ENERGY_CUES: Array<[RegExp, number]> = [
  [/발라드|자장가|앰비언트/, -20],
  [/어쿠스틱|잔잔|칠\b|네오 ?소울|로우파이|보사노바/, -14],
  [/서정|몽환|아련|애절|새벽|추억|여운/, -8],
  [/그루브|시부야|시티|재즈|스윙/, -2],
  [/웅장|오케스트라|심포닉|드라마틱/, 4],
  [/질주|스피드|초고속|드라이브/, 9],
  [/폭발|격정|격렬|광기|열혈|공격적|분노/, 11],
  [/하드코어|메탈|헤비|하드스텝|하이테크|스피드코어/, 13],
];

const BRIGHTNESS_CUES: Array<[RegExp, number]> = [
  [/해피|발랄|신나|경쾌|행진곡/, 26],
  [/청량|상쾌|푸른|여름|맑은/, 22],
  [/전파|덴파|팝|펑크|펑키|칩튠|8bit|아이돌|댄스|스윙|브라스/, 14],
  [/해방|희망|따뜻|열혈/, 10],
  [/서정|몽환|피아노/, -4],
  [/아련|애절|새벽|밤|이별|감성|추억/, -12],
  [/격정|광기|분노|날카로|공격적|격렬|거친/, -14],
  [/다크|고딕|비장|어둠|허스키|헤비/, -26],
];

/** 같은 계열의 낱말이 겹쳐도 한 번만 더한다. */
function applyCues(text: string, cues: Array<[RegExp, number]>): number {
  return cues.reduce(
    (total, [pattern, weight]) => total + (pattern.test(text) ? weight : 0),
    0
  );
}

export function estimateEnergy(
  track: Pick<PlaylistTrack, "bpmVibe" | "energy">
): number {
  if (typeof track.energy === "number" && Number.isFinite(track.energy)) {
    return Math.round(clamp(track.energy, 0, 100));
  }
  const bpm = parseBpm(track.bpmVibe);
  // 70 BPM ≈ 28, 130 BPM ≈ 55, 190 BPM ≈ 82
  const base = bpm === null ? 55 : 28 + ((clamp(bpm, 60, 220) - 70) / 120) * 54;
  return Math.round(clamp(base + applyCues(track.bpmVibe, ENERGY_CUES), 5, 98));
}

export function estimateBrightness(
  track: Pick<PlaylistTrack, "bpmVibe">
): number {
  return Math.round(
    clamp(50 + applyCues(track.bpmVibe, BRIGHTNESS_CUES), 5, 95)
  );
}

export function classifyMood(
  track: Pick<PlaylistTrack, "bpmVibe" | "energy">
): MoodLabel {
  const vibe = track.bpmVibe;
  if (/다크|고딕|비장|광기/.test(vibe)) return "다크";
  if (/웅장|오케스트라|심포닉/.test(vibe)) return "웅장";
  if (/몽환|앰비언트|우주/.test(vibe)) return "몽환";
  if (/청량|상쾌|여름/.test(vibe)) return "청량";
  if (/질주|스피드|초고속|하드코어|열혈|폭발|격정|격렬/.test(vibe))
    return "질주";
  if (/전파|발랄|해피|8bit|칩튠/.test(vibe)) return "발랄";
  if (/그루브|펑크|재즈|스윙|소울|시티|시부야/.test(vibe)) return "그루브";
  if (/발라드|서정|아련|애절|감성|밤하늘|새벽|추억/.test(vibe)) return "서정";
  const energy = estimateEnergy(track);
  if (energy >= 72) return "질주";
  return estimateBrightness(track) >= 50 && energy >= 45 ? "경쾌" : "차분";
}

/** AI가 붙인 자유로운 섹션 이름을 다섯 가지 역할로 읽는다. */
export function resolveArcRole(label: string | undefined): ArcRole | null {
  const value = label?.trim() ?? "";
  if (!value) return null;
  if (/앵콜|앙코르|엔딩|마무리|클로징|피날레|여운|encore/i.test(value))
    return "encore";
  if (/전환|브레이크|숨|쿨다운|감정|interlude/i.test(value)) return "shift";
  if (/피크|절정|클라이맥스|하이라이트|peak/i.test(value)) return "peak";
  if (/빌드|상승|고조|전개|build/i.test(value)) return "build";
  if (/오프닝|도입|시작|인트로|open|intro/i.test(value)) return "opening";
  return null;
}

/** 곡 수에 맞춰 섹션별 곡 수를 나눈다. 합은 항상 count다. */
export function planArcRoles(count: number): ArcRole[] {
  if (count <= 0) return [];
  if (count === 1) return ["peak"];
  if (count === 2) return ["opening", "peak"];
  if (count === 3) return ["opening", "peak", "encore"];
  if (count === 4) return ["opening", "build", "peak", "encore"];

  const shares: Array<[ArcRole, number]> = [
    ["opening", 0.15],
    ["build", 0.27],
    ["peak", 0.26],
    ["shift", 0.16],
    ["encore", 0.16],
  ];
  const sizes = shares.map(([, share]) =>
    Math.max(1, Math.floor(count * share))
  );
  let remaining = count - sizes.reduce((a, b) => a + b, 0);
  // 남는 곡은 빌드업과 피크에 먼저 준다.
  const priority = [1, 2, 4, 0, 3];
  for (let i = 0; remaining > 0; i += 1, remaining -= 1) {
    sizes[priority[i % priority.length]] += 1;
  }
  return shares.flatMap(([role], i) => Array<ArcRole>(sizes[i]).fill(role));
}

/** 섹션이 하나도 없는 셋리(예전 버전, 샘플)에 위치 기준으로 섹션을 붙인다. */
export function ensureSections(tracks: PlaylistTrack[]): PlaylistTrack[] {
  if (tracks.some((track) => track.setlistSection?.trim())) return tracks;
  const roles = planArcRoles(tracks.length);
  return tracks.map((track, i) => ({
    ...track,
    setlistSection: ARC_ROLE_LABELS[roles[i]],
  }));
}

export function buildSetlistArc(tracks: PlaylistTrack[]): SetlistArc {
  const points = ensureSections(tracks).map((track, index): ArcPoint => {
    const section = track.setlistSection?.trim() || "셋리";
    return {
      trackId: track.id,
      index,
      title: track.title,
      artist: track.artist,
      section,
      role: resolveArcRole(section),
      bpm: parseBpm(track.bpmVibe),
      energy: estimateEnergy(track),
      brightness: estimateBrightness(track),
      mood: classifyMood(track),
    };
  });

  const sections: ArcSection[] = [];
  let peakIndex = points.length > 0 ? 0 : -1;
  let sharpestTurn: SetlistArc["sharpestTurn"] = null;

  points.forEach((point, i) => {
    const last = sections[sections.length - 1];
    if (last?.label === point.section) last.end = i;
    else
      sections.push({
        label: point.section,
        role: point.role,
        start: i,
        end: i,
      });

    if (point.energy > points[peakIndex].energy) peakIndex = i;
    if (i > 0) {
      const delta = point.energy - points[i - 1].energy;
      if (Math.abs(delta) > Math.abs(sharpestTurn?.delta ?? 0)) {
        sharpestTurn = { index: i, delta };
      }
    }
  });

  return {
    points,
    sections,
    peakIndex,
    sharpestTurn,
    averageEnergy:
      points.length > 0
        ? Math.round(
            points.reduce((sum, p) => sum + p.energy, 0) / points.length
          )
        : 0,
  };
}

/** 커브를 읽어 주는 한 문장. 그래프를 못 보는 사람에게도 같은 내용을 전한다. */
export function describeArc(arc: SetlistArc): string {
  const { points, peakIndex, sharpestTurn } = arc;
  if (points.length === 0) return "아직 곡이 없습니다.";
  if (points.length === 1)
    return `${points[0].title} 한 곡으로 이루어진 셋리입니다.`;

  const peak = points[peakIndex];
  const first = points[0];
  const last = points[points.length - 1];
  const lowest = Math.min(...points.map((point) => point.energy));
  if (peak.energy - lowest < 12) {
    return `큰 굴곡 없이 에너지 ${lowest}에서 ${peak.energy} 사이로 고르게 이어집니다.`;
  }

  const position = peakIndex / (points.length - 1);
  const where = position < 0.34 ? "초반" : position < 0.67 ? "중반" : "후반";
  const ending =
    last.energy <= peak.energy - 25
      ? "차분하게 가라앉으며 끝납니다"
      : last.energy >= peak.energy - 8
        ? "달아오른 채로 끝납니다"
        : "조금 숨을 고르며 끝납니다";

  let sentence = `에너지 ${first.energy}에서 출발해 ${where} ${peakIndex + 1}번 ${peak.title}에서 ${withRo(peak.energy)} 가장 높고, ${ending}.`;
  if (sharpestTurn && Math.abs(sharpestTurn.delta) >= 30) {
    const { index, delta } = sharpestTurn;
    sentence += ` ${index}번에서 ${index + 1}번으로 넘어갈 때 ${delta > 0 ? "가장 크게 치솟습니다" : "가장 크게 떨어집니다"}.`;
  }
  return sentence;
}

/**
 * 여유분으로 받은 곡을 덜어 낸다. 뒤에서 자르면 앵콜이 통째로 사라지므로
 * 첫 곡과 마지막 곡, 섹션마다 한 곡씩은 남기고 가장 긴 섹션에서 뺀다.
 * 소개 글에 나온 곡(mentionedIn)은 되도록 남긴다.
 */
export function trimSetlist(
  tracks: PlaylistTrack[],
  count: number,
  mentionedIn = ""
): PlaylistTrack[] {
  const kept = [...tracks];
  while (kept.length > Math.max(count, 1)) {
    const sizes = new Map<string, number>();
    for (const track of kept) {
      const section = track.setlistSection ?? "";
      sizes.set(section, (sizes.get(section) ?? 0) + 1);
    }
    let removeAt = -1;
    let bestScore = -Infinity;
    for (let i = 1; i < kept.length - 1; i += 1) {
      const size = sizes.get(kept[i].setlistSection ?? "") ?? 0;
      const score =
        size * 10 -
        (size === 1 ? 1000 : 0) -
        (mentionedIn.includes(kept[i].title) ? 500 : 0);
      if (score >= bestScore) {
        bestScore = score;
        removeAt = i;
      }
    }
    // 두 곡 이하로 줄일 때만 가운데가 없다.
    kept.splice(removeAt < 0 ? kept.length - 1 : removeAt, 1);
  }
  return kept;
}

/** 흐름 다듬기가 목표로 하는 이상적인 에너지. 0~1 구간의 섹션 내 위치를 받는다. */
function targetEnergy(role: ArcRole, progress: number): number {
  switch (role) {
    case "opening":
      return 58 + progress * 4;
    case "build":
      return 62 + progress * 18;
    case "peak":
      return 90 + Math.sin(progress * Math.PI) * 8;
    case "shift":
      return 44 - Math.sin(progress * Math.PI) * 8;
    case "encore":
      return 72 + progress * 8;
  }
}

/**
 * 곡을 바꾸지 않고 순서만 다듬어 오프닝 → 빌드업 → 피크 → 감정 전환 → 앵콜
 * 곡선에 맞춘다. 같은 입력이면 항상 같은 결과가 나온다.
 */
export function arrangeByArc(tracks: PlaylistTrack[]): PlaylistTrack[] {
  if (tracks.length < 3) return ensureSections(tracks);

  const roles = planArcRoles(tracks.length);
  const slots = roles.map((role, index) => {
    const start = roles.indexOf(role);
    const size = roles.lastIndexOf(role) - start + 1;
    return {
      index,
      role,
      target: targetEnergy(role, size > 1 ? (index - start) / (size - 1) : 0.5),
    };
  });

  // 목표와 실제의 차이 합을 가장 작게 하는 배정은 양쪽을 정렬해 짝짓는 것이다.
  const slotsByTarget = [...slots].sort((a, b) => a.target - b.target);
  const tracksByEnergy = tracks
    .map((track, order) => ({ track, order, energy: estimateEnergy(track) }))
    .sort((a, b) => a.energy - b.energy || a.order - b.order);

  const placed = new Array<PlaylistTrack>(tracks.length);
  slotsByTarget.forEach((slot, i) => {
    placed[slot.index] = tracksByEnergy[i].track;
  });

  separateNeighbors(placed);
  return placed.map((track, i) => ({
    ...track,
    setlistSection: ARC_ROLE_LABELS[roles[i]],
  }));
}

/** 같은 아티스트가 연달아 나오면 에너지가 비슷한 다른 곡과 자리를 바꾼다. */
function separateNeighbors(tracks: PlaylistTrack[]) {
  const clashes = (i: number) =>
    (i > 0 && tracks[i].artist === tracks[i - 1].artist ? 1 : 0) +
    (i < tracks.length - 1 && tracks[i].artist === tracks[i + 1].artist
      ? 1
      : 0);

  for (let i = 1; i < tracks.length; i += 1) {
    if (tracks[i].artist !== tracks[i - 1].artist) continue;
    const energy = estimateEnergy(tracks[i]);
    const candidates = tracks
      .map((track, j) => ({ j, gap: Math.abs(estimateEnergy(track) - energy) }))
      .filter(({ j, gap }) => j !== i && gap <= 14)
      .sort((a, b) => a.gap - b.gap || a.j - b.j);

    for (const { j } of candidates) {
      const before = clashes(i) + clashes(j);
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
      if (clashes(i) + clashes(j) < before) break;
      [tracks[i], tracks[j]] = [tracks[j], tracks[i]];
    }
  }
}

/**
 * 곡을 옮긴다. 섹션은 곡이 아니라 자리에 붙은 이름이므로, 옮긴 곡은 새 자리의
 * 섹션을 따른다. 그러지 않으면 "피크" 한가운데 "오프닝" 머리글이 끼어든다.
 */
export function moveTrack(
  tracks: PlaylistTrack[],
  from: number,
  to: number
): PlaylistTrack[] {
  if (
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= tracks.length ||
    to >= tracks.length
  ) {
    return tracks;
  }
  const next = [...tracks];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, { ...moved, setlistSection: tracks[to].setlistSection });
  return next;
}

/** 순서가 통째로 바뀐 뒤(셔플) 원래 섹션 구성을 자리 기준으로 다시 입힌다. */
export function keepSectionsInPlace(
  original: PlaylistTrack[],
  reordered: PlaylistTrack[]
): PlaylistTrack[] {
  return reordered.map((track, i) => ({
    ...track,
    setlistSection: original[i]?.setlistSection,
  }));
}
