import { enrichTracksWithAniList } from "@/lib/anilist";
import { mergeKnownTrackLists } from "@/lib/gemini-curator";
import { getValidYouTubeSession } from "@/lib/oauth";
import { readUserData, resolveUserAccountKey } from "@/lib/profile-store";
import type { YouTubeSearchGuard } from "@/lib/server/youtube-search-guard";
import {
  enrichTracksWithYouTube,
  getYouTubeThumbnailUrl,
} from "@/lib/youtube";
import { getUserKnownTrackKeys } from "@/lib/youtube-cache";
import type { KnownTrackItem, PlaylistTrack } from "@/types/playlist";

export async function loadUserTrackContext(): Promise<{
  accountKey: string;
  knownTracks: KnownTrackItem[];
  userKnownKeys: Set<string>;
  ytAuth: { accessToken?: string; apiKey?: string };
}> {
  const accountKey = await resolveUserAccountKey();
  const [stored, userKnownKeys, ytSession] = await Promise.all([
    readUserData(accountKey),
    getUserKnownTrackKeys(accountKey),
    getValidYouTubeSession(),
  ]);

  const knownTracks = mergeKnownTrackLists(
    stored.tasteProfile?.knownTracks ?? [],
    stored.manualKnownTracks ?? []
  );

  const ytAuth = ytSession
    ? { accessToken: ytSession.accessToken }
    : process.env.YOUTUBE_API_KEY
      ? { apiKey: process.env.YOUTUBE_API_KEY }
      : {};

  return { accountKey, knownTracks, userKnownKeys, ytAuth };
}

export async function enrichPlaylistTracks(
  tracks: PlaylistTrack[],
  ytAuth: { accessToken?: string; apiKey?: string },
  knownTracks: KnownTrackItem[],
  beforeSearch?: YouTubeSearchGuard
): Promise<PlaylistTrack[]> {
  const [aniListEnriched, ytEnriched] = await Promise.all([
    enrichTracksWithAniList(tracks),
    enrichTracksWithYouTube(tracks, ytAuth, { knownTracks, beforeSearch }),
  ]);

  return tracks.map((track, idx) => {
    const resolvedVideoId =
      ytEnriched[idx]?.youtubeVideoId ?? track.youtubeVideoId;
    return {
      ...track,
      coverImage:
        aniListEnriched[idx]?.coverImage ??
        track.coverImage ??
        (resolvedVideoId ? getYouTubeThumbnailUrl(resolvedVideoId) : null),
      year: aniListEnriched[idx]?.year ?? track.year,
      needsCheck: ytEnriched[idx]?.needsCheck,
      youtubeVideoId: resolvedVideoId,
      youtubeCandidateIds:
        ytEnriched[idx]?.youtubeCandidateIds ?? track.youtubeCandidateIds,
      youtubeUrl: ytEnriched[idx]?.youtubeUrl ?? track.youtubeUrl,
      youtubeMusicUrl: ytEnriched[idx]?.youtubeMusicUrl ?? track.youtubeMusicUrl,
    };
  });
}
