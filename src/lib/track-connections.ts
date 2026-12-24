import { findLineages } from "@/lib/artist-lineage";
import { isGenericOriginLabel } from "@/lib/platform-links";
import { classifyMood, estimateEnergy, parseBpm } from "@/lib/setlist-arc";
import type { PlaylistTrack } from "@/types/playlist";

export type ConnectionKind =
  "artist" | "composer" | "work" | "lineage" | "sound";

export interface TrackConnection {
  kind: ConnectionKind;
  /** "같은 아티스트 · 結束バンド"처럼 화면에 그대로 쓰는 설명 */
  label: string;
  detail: string;
  trackId: string;
  trackIndex: number;
  trackTitle: string;
}

export interface TrackTransition {
  trackTitle: string;
  energyDelta: number;
  bpmFrom: number | null;
  bpmTo: number | null;
  summary: string;
}

export const CONNECTION_LABELS: Record<ConnectionKind, string> = {
  artist: "같은 아티스트",
  composer: "같은 작곡가",
  work: "같은 작품",
  lineage: "같은 계보",
  sound: "비슷한 사운드",
};

const KIND_ORDER: ConnectionKind[] = [
  "artist",
  "composer",
  "work",
  "lineage",
  "sound",
];

const normalize = (value: string | undefined) =>
  (value ?? "").toLowerCase().replace(/[\s·・\-_'"!！?？.,:：/()（）]/g, "");

/** 보컬로이드 곡의 animeTitle은 작품이 아니라 "하츠네 미쿠" 같은 보컬 이름이다. */
function hasRealWork(track: PlaylistTrack): boolean {
  return (
    track.scene !== "vocaloid" &&
    track.themeType !== "VOCALOID" &&
    track.themeType !== "UTAITE" &&
    !isGenericOriginLabel(track.animeTitle)
  );
}

/** "주술회전 2기", "주술회전 시부야 사변"을 같은 작품으로 본다. */
function isSameWork(a: PlaylistTrack, b: PlaylistTrack): boolean {
  if (!hasRealWork(a) || !hasRealWork(b)) return false;
  const first = normalize(a.animeTitle);
  const second = normalize(b.animeTitle);
  if (first.length < 2 || second.length < 2) return false;
  if (first === second) return true;
  const [short, long] =
    first.length <= second.length ? [first, second] : [second, first];
  return short.length >= 4 && long.startsWith(short);
}

function connect(
  source: PlaylistTrack,
  target: PlaylistTrack
): { kind: ConnectionKind; detail: string } | null {
  const sourceArtist = normalize(source.artist);
  if (sourceArtist && sourceArtist === normalize(target.artist)) {
    return { kind: "artist", detail: source.artist };
  }

  const sourceComposer = normalize(source.composer);
  if (sourceComposer && sourceComposer === normalize(target.composer)) {
    return { kind: "composer", detail: source.composer ?? "" };
  }

  if (isSameWork(source, target)) {
    return { kind: "work", detail: target.animeTitle };
  }

  const targetLineages = new Set(findLineages(target).map((l) => l.id));
  const shared = findLineages(source).find((l) => targetLineages.has(l.id));
  if (shared) return { kind: "lineage", detail: shared.label };

  const sourceBpm = parseBpm(source.bpmVibe);
  const targetBpm = parseBpm(target.bpmVibe);
  if (
    sourceBpm !== null &&
    targetBpm !== null &&
    Math.abs(sourceBpm - targetBpm) <= 6 &&
    classifyMood(source) === classifyMood(target)
  ) {
    return {
      kind: "sound",
      detail: `${classifyMood(source)}, ${Math.round(targetBpm)} BPM`,
    };
  }
  return null;
}

/** 셋리 안에서 이 곡과 이어지는 다른 곡을, 확실한 근거부터 순서대로 찾는다. */
export function findTrackConnections(
  tracks: PlaylistTrack[],
  trackId: string,
  limit = 4
): TrackConnection[] {
  const sourceIndex = tracks.findIndex((track) => track.id === trackId);
  if (sourceIndex < 0) return [];
  const source = tracks[sourceIndex];

  return tracks
    .flatMap((target, trackIndex): TrackConnection[] => {
      if (trackIndex === sourceIndex) return [];
      const found = connect(source, target);
      if (!found) return [];
      return [
        {
          ...found,
          label: CONNECTION_LABELS[found.kind],
          trackId: target.id,
          trackIndex,
          trackTitle: target.title,
        },
      ];
    })
    .sort(
      (a, b) =>
        KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
        Math.abs(a.trackIndex - sourceIndex) -
          Math.abs(b.trackIndex - sourceIndex)
    )
    .slice(0, limit);
}

export function describeTransition(
  from: PlaylistTrack,
  to: PlaylistTrack
): TrackTransition {
  const energyDelta = estimateEnergy(to) - estimateEnergy(from);
  const bpmFrom = parseBpm(from.bpmVibe);
  const bpmTo = parseBpm(to.bpmVibe);
  const link = connect(from, to);

  const motion =
    energyDelta >= 25
      ? "단숨에 끌어올립니다"
      : energyDelta >= 8
        ? "한 단계 올라갑니다"
        : energyDelta <= -25
          ? "크게 숨을 고릅니다"
          : energyDelta <= -8
            ? "살짝 내려놓습니다"
            : "텐션을 유지합니다";
  return {
    trackTitle: to.title,
    energyDelta,
    bpmFrom,
    bpmTo,
    summary: link
      ? `${CONNECTION_LABELS[link.kind]}(${link.detail})로 이어지며 ${motion}`
      : motion,
  };
}
