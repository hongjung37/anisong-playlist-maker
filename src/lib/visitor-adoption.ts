import {
  copyOpenPlaylist,
  mergeUserData,
  readUserData,
} from "@/lib/profile-store";
import { isPublicDeployment } from "@/lib/server/deployment";
import { peekVisitorKey } from "@/lib/server/visitor";
import { transferShare } from "@/lib/share";
import { getRepositories } from "@/lib/storage";
import { mergeWatchedAnime } from "@/lib/watched-anime-store";
import { transferKnownTracks } from "@/lib/youtube-cache";

/**
 * 로그인하면 계정 키가 바뀌어, 저장하려고 만든 셋리가 화면에서 사라진다.
 * 로그인하기 전에 만든 것을 계정으로 옮긴다. 복사하지 않고 옮겨야 같은
 * 브라우저에서 다음에 로그인한 사람에게 넘어가지 않는다.
 *
 * 원본은 모두 옮긴 뒤에 지운다. 중간에 실패하면 다음 로그인 때 다시 옮기고,
 * 이미 옮긴 항목은 두 번 들어가지 않는다.
 *
 * previousKey는 로그인하기 직전의 보관함이다. 로컬 모드의 보관함이나 다른 계정에서
 * 넘어왔으면 그쪽을 비우지 않고, 보고 있던 셋리만 복사한다.
 */
export async function adoptVisitorData(
  accountKey: string,
  previousKey: string | null
): Promise<void> {
  if (accountKey.startsWith("anon_")) return;
  if (
    previousKey &&
    previousKey !== accountKey &&
    !previousKey.startsWith("anon_")
  ) {
    await copyOpenPlaylist(previousKey, accountKey);
  }

  if (!isPublicDeployment()) return;
  const visitorKey = await peekVisitorKey();
  if (!visitorKey) return;

  const { users, watchedAnime } = getRepositories();
  if (await users.get(visitorKey)) {
    const visitor = await readUserData(visitorKey);
    await mergeUserData(visitor, accountKey);
    for (const share of visitor.shares ?? []) {
      await transferShare(share.id, visitorKey, accountKey);
    }
  }
  await mergeWatchedAnime(visitorKey, accountKey);
  await transferKnownTracks(visitorKey, accountKey);

  await users.delete(visitorKey);
  await watchedAnime.delete(visitorKey);
}
