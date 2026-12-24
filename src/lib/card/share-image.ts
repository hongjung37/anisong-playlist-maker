import { renderSetlistCard } from "@/lib/card/render";
import type { GeneratedPlaylist } from "@/types/playlist";

const CACHE_LIMIT = 60;

interface CachedImage {
  body: ArrayBuffer;
  headers: Headers;
  expiresAt: number;
}

const cache = new Map<string, Promise<CachedImage>>();

async function render(playlist: GeneratedPlaylist): Promise<CachedImage> {
  const response = await renderSetlistCard(playlist, {
    format: "wide",
    theme: "light",
  });
  const headers = new Headers(response.headers);
  // 커버를 다 받지 못한 이미지는 짧은 max-age가 붙어 나오므로 곧 다시 그린다.
  const maxAge = /max-age=(\d+)/.exec(headers.get("cache-control") ?? "")?.[1];
  return {
    body: await response.arrayBuffer(),
    headers,
    expiresAt: Date.now() + Number(maxAge ?? 0) * 1000,
  };
}

/**
 * 공유 미리보기 이미지. 메신저의 수집기는 적은 IP로 많은 링크를 읽어 가므로 요청
 * 수를 막는 대신, 내용이 바뀌지 않는 공유본의 그림을 보관해 한 번만 그린다.
 */
export async function getShareImage(
  shareId: string,
  playlist: GeneratedPlaylist
): Promise<Response> {
  let pending = cache.get(shareId);
  if (pending && (await pending).expiresAt <= Date.now()) {
    if (cache.get(shareId) === pending) cache.delete(shareId);
    pending = cache.get(shareId);
  }
  if (!pending) {
    pending = render(playlist);
    cache.set(shareId, pending);
    // 실패는 보관하지 않는다.
    pending.catch(() => cache.delete(shareId));
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
  }
  const { body, headers } = await pending;
  return new Response(body.slice(0), { headers });
}
