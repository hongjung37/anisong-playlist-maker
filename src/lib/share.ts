import crypto from "node:crypto";
import { buildPlatformLinks } from "@/lib/platform-links";
import { addUserShare, removeUserShare } from "@/lib/profile-store";
import { PublicError } from "@/lib/server/errors";
import { ensureSections } from "@/lib/setlist-arc";
import { getRepositories } from "@/lib/storage";
import type { ShareDocument } from "@/lib/storage/types";
import type { GeneratedPlaylist, PlaylistTrack } from "@/types/playlist";

const SHARE_ID_LENGTH = 12;
const SHARE_ID_PATTERN = /^[0-9a-z]{12}$/;
const COVER_HOSTS = new Set(["s4.anilist.co", "i.ytimg.com"]);

export function isShareId(value: string): boolean {
  return SHARE_ID_PATTERN.test(value);
}

/** 앱이 커버를 가져오는 곳만 허용한다. 임의 주소를 서버나 방문자가 부르지 않게 한다. */
export function isAllowedCoverUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && COVER_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

function toPublicTrack(track: PlaylistTrack, index: number): PlaylistTrack {
  return {
    id: `s${index + 1}`,
    ...(track.scene ? { scene: track.scene } : {}),
    title: track.title,
    titleRomaji: track.titleRomaji,
    artist: track.artist,
    artistRomaji: track.artistRomaji,
    animeTitle: track.animeTitle,
    animeTitleJapanese: track.animeTitleJapanese,
    animeTitleRomaji: track.animeTitleRomaji,
    themeType: track.themeType,
    themeLabel: track.themeLabel,
    year: track.year,
    bpmVibe: track.bpmVibe,
    reason: track.reason,
    ...(track.setlistSection ? { setlistSection: track.setlistSection } : {}),
    ...(track.composer ? { composer: track.composer } : {}),
    ...(track.energy !== undefined ? { energy: track.energy } : {}),
    coverImage: isAllowedCoverUrl(track.coverImage) ? track.coverImage : null,
    youtubeVideoId: track.youtubeVideoId,
    spotifyUri: null,
    // 브라우저가 보낸 링크는 믿지 않고 곡 정보에서 다시 만든다.
    ...buildPlatformLinks(track),
  };
}

/**
 * 공유해도 되는 정보만 새 객체에 옮겨 담는다. 선곡 조건과 메모(sourceRequest),
 * 아는 곡 여부(inUserLibrary)는 개인 정보라 넣지 않는다.
 */
export function toPublicPlaylist(
  playlist: GeneratedPlaylist
): GeneratedPlaylist {
  return {
    title: playlist.title.trim() || "제목 없는 셋리",
    description: playlist.description.trim(),
    curatorSummary: playlist.curatorSummary.trim(),
    mode: playlist.mode,
    ...(playlist.scenes ? { scenes: playlist.scenes } : {}),
    tracks: ensureSections(playlist.tracks).map(toPublicTrack),
  };
}

/** 같은 사람이 같은 셋리를 공유하면 항상 같은 ID가 나온다. */
function deriveShareId(ownerKey: string, contentHash: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(`${ownerKey}\0${contentHash}`)
    .digest("hex");
  // Windows·macOS 파일 시스템은 대소문자를 구분하지 않으므로 소문자만 쓴다.
  return BigInt(`0x${digest}`).toString(36).slice(-SHARE_ID_LENGTH);
}

export async function createShare(
  playlist: GeneratedPlaylist,
  ownerKey: string
): Promise<ShareDocument> {
  if (playlist.tracks.length === 0) {
    throw new PublicError("곡이 없는 셋리는 공유할 수 없습니다.", {
      status: 400,
    });
  }
  const publicPlaylist = toPublicPlaylist(playlist);
  const contentHash = crypto
    .createHash("sha256")
    .update(JSON.stringify(publicPlaylist))
    .digest("hex");
  const id = deriveShareId(ownerKey, contentHash);

  const { shares } = getRepositories();
  const existing = await shares.get(id);
  const saved = await shares.update(id, (current) =>
    current
      ? null
      : {
          version: 1,
          id,
          createdAt: new Date().toISOString(),
          contentHash,
          ownerKey,
          playlist: publicPlaylist,
        }
  );
  if (!saved) throw new Error("Share document was not saved");
  try {
    await addUserShare(
      {
        id,
        title: saved.playlist.title,
        trackCount: saved.playlist.tracks.length,
        createdAt: saved.createdAt,
      },
      ownerKey
    );
  } catch (err) {
    // 내 목록에 없는 링크는 지울 방법이 없다. 방금 만든 것은 남기지 않는다.
    if (!existing) await shares.delete(id);
    throw err;
  }
  return saved;
}

export async function getShare(id: string): Promise<ShareDocument | null> {
  if (!isShareId(id)) return null;
  return getRepositories().shares.get(id);
}

/** 만든 사람만 지울 수 있다. 남의 링크인지 여부는 알려 주지 않는다. */
export async function deleteShare(
  id: string,
  ownerKey: string
): Promise<boolean> {
  const share = await getShare(id);
  if (share && share.ownerKey !== ownerKey) return false;
  const deleted = share ? await getRepositories().shares.delete(id) : false;
  await removeUserShare(id, ownerKey);
  return deleted;
}

export async function transferShare(
  id: string,
  fromKey: string,
  toKey: string
): Promise<void> {
  await getRepositories().shares.update(id, (share) =>
    share?.ownerKey === fromKey ? { ...share, ownerKey: toKey } : null
  );
}
