import { mapWithConcurrency } from "@/lib/concurrency";
import { isAllowedCoverUrl } from "@/lib/share";

const MAX_COVER_BYTES = 1_500_000;
const FETCH_TIMEOUT_MS = 3000;
const CACHE_LIMIT = 120;
const SUPPORTED_TYPES = new Set(["image/jpeg", "image/png"]);

const cache = new Map<string, string>();

async function fetchCover(url: string): Promise<string | null> {
  const cached = cache.get(url);
  if (cached) return cached;
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "error",
      cache: "no-store",
    });
    const type = res.headers.get("content-type")?.split(";")[0].trim() ?? "";
    if (!res.ok || !SUPPORTED_TYPES.has(type)) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.byteLength > MAX_COVER_BYTES) return null;

    const dataUri = `data:${type};base64,${bytes.toString("base64")}`;
    cache.set(url, dataUri);
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return dataUri;
  } catch {
    return null;
  }
}

/**
 * 카드에 넣을 커버를 미리 받아 둔다. 렌더러가 직접 받게 하면 한 장만 실패해도
 * 이미지 전체가 실패한다.
 */
export async function loadCovers(
  urls: Array<string | null>
): Promise<{ covers: Map<string, string>; complete: boolean }> {
  const wanted = Array.from(
    new Set(urls.filter((url): url is string => isAllowedCoverUrl(url)))
  );
  const loaded = await mapWithConcurrency(wanted, 8, fetchCover);
  const covers = new Map<string, string>();
  loaded.forEach((dataUri, i) => {
    if (dataUri) covers.set(wanted[i], dataUri);
  });
  return { covers, complete: covers.size === wanted.length };
}
