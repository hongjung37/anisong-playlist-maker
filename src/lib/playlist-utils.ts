import type { GeneratedPlaylist, PlaylistTrack } from "@/types/playlist";

/**
 * Shuffles tracks using Fisher-Yates.
 * When `pinnedTrackId` matches a track, that track stays at index 0 so active playback is uninterrupted.
 * When 2+ tracks can move, guarantees the resulting order differs from the input order if possible.
 */
export function shuffleTracks(
  tracks: PlaylistTrack[],
  pinnedTrackId?: string | null,
  random: () => number = Math.random
): PlaylistTrack[] {
  if (tracks.length <= 1) {
    return [...tracks];
  }

  const pinnedIndex = pinnedTrackId
    ? tracks.findIndex((t) => t.id === pinnedTrackId)
    : -1;

  const pool =
    pinnedIndex >= 0
      ? tracks.filter((_, idx) => idx !== pinnedIndex)
      : [...tracks];

  if (pool.length <= 1) {
    return pinnedIndex >= 0 ? [tracks[pinnedIndex], ...pool] : pool;
  }

  const originalOrderIds = pool.map((t) => t.id);

  for (let i = pool.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }

  // Ensure a visible shuffle when pool has >= 2 distinct tracks and RNG produced the same order
  const unchanged = pool.every((t, idx) => t.id === originalOrderIds[idx]);
  if (unchanged) {
    [pool[0], pool[pool.length - 1]] = [pool[pool.length - 1], pool[0]];
  }

  return pinnedIndex >= 0 ? [tracks[pinnedIndex], ...pool] : pool;
}

/** 곡 하나를 같은 자리에서 바꾼다. 적어 둔 원래 순서도 새 곡을 가리키게 한다. */
export function replaceTrack(
  playlist: GeneratedPlaylist,
  trackId: string,
  replacement: PlaylistTrack
): GeneratedPlaylist {
  return {
    ...playlist,
    tracks: playlist.tracks.map((track) =>
      track.id === trackId ? replacement : track
    ),
    orderBeforeArrange: playlist.orderBeforeArrange?.map((position) =>
      position.id === trackId ? { ...position, id: replacement.id } : position
    ),
  };
}

/** 재생 영상이 정해졌거나, 찾지 못했다는 결과. */
export type TrackVideoPatch = Partial<
  Pick<
    PlaylistTrack,
    | "youtubeVideoId"
    | "youtubeCandidateIds"
    | "youtubeUrl"
    | "youtubeMusicUrl"
    | "needsCheck"
  >
>;

/**
 * 영상 조회 결과를 곡에 반영한다. "곡명 확인 필요"는 결과가 그렇다고 할 때만 남고,
 * 맞는 영상을 찾았거나 사용자가 직접 골랐으면 사라진다.
 */
export function applyVideoPatch(
  track: PlaylistTrack,
  patch: TrackVideoPatch
): PlaylistTrack {
  const fallbackCover =
    !track.coverImage &&
    patch.youtubeVideoId &&
    track.scene &&
    track.scene !== "anime"
      ? `https://i.ytimg.com/vi/${patch.youtubeVideoId}/hqdefault.jpg`
      : track.coverImage;
  return {
    ...track,
    ...patch,
    needsCheck: patch.needsCheck || undefined,
    coverImage: fallbackCover,
  };
}

/**
 * Filters tracks when `onlyUnknown` is enabled, keeping original 0-based indices for actions.
 */
export function getVisibleTrackEntries(
  tracks: PlaylistTrack[],
  onlyUnknown: boolean
): Array<{ track: PlaylistTrack; index: number }> {
  return tracks.flatMap((track, index) => {
    if (onlyUnknown && track.inUserLibrary) {
      return [];
    }
    return [{ track, index }];
  });
}
