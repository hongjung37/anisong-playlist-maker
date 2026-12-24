import { isPublicDeployment } from "@/lib/server/deployment";
import { PublicError } from "@/lib/server/errors";
import { consumeVisitorLimit } from "@/lib/server/rate-limit";
import { YouTubeApiError } from "@/lib/youtube";
import {
  getYouTubeDailyQuota,
  getYouTubeQuotaStatus,
  YOUTUBE_SEARCH_UNITS,
} from "@/lib/youtube-quota";

/** search.list를 부르기 직전에 실행한다. 더 찾으면 안 되면 던진다. */
export type YouTubeSearchGuard = () => Promise<void>;
/** 할당량 units를 쓰기 직전에 실행한다. 더 쓰면 안 되면 던진다. */
export type YouTubeUnitGuard = (units: number) => Promise<void>;

/** 로그인과 재생목록 저장이 막히지 않도록 검색은 할당량의 이만큼까지만 쓴다. */
const SEARCH_SHARE = 0.8;
/** 한 방문자가 하루에 쓸 수 있는 몫 */
const VISITOR_SHARE = 0.4;
/** 재생목록 저장은 50곡에 2,550유닛이다. 한 번은 끝까지 저장할 수 있게 둔다. */
const EXPORT_SHARE = 0.3;
const LIBRARY_SHARE = 0.05;

const DAY_MS = 24 * 60 * 60_000;

/**
 * 유튜브 할당량은 서비스 전체가 나눠 쓴다. 요청 수로 막으면 요청 하나가 검색을
 * 20번까지 하므로, 공개 서버에서는 실제 검색 횟수를 센다.
 */
export function createYouTubeSearchGuard(
  headers: Headers
): YouTubeSearchGuard | undefined {
  if (!isPublicDeployment()) return undefined;

  return async () => {
    const dailyQuota = getYouTubeDailyQuota();
    // 사용량을 읽지 못해도 방문자별 한도는 그대로 적용된다.
    const quota = await getYouTubeQuotaStatus().catch(() => null);
    if (
      quota &&
      (quota.exhausted ||
        quota.usedUnits + YOUTUBE_SEARCH_UNITS > dailyQuota * SEARCH_SHARE)
    ) {
      throw new YouTubeApiError(
        429,
        `오늘 새 영상을 찾을 수 있는 횟수를 모두 썼습니다 (${quota.nextResetKstLabel}).`
      );
    }

    const visitor = consumeVisitorLimit(headers, {
      name: "video-search",
      limit: Math.max(
        1,
        Math.floor((dailyQuota * VISITOR_SHARE) / YOUTUBE_SEARCH_UNITS)
      ),
      windowMs: DAY_MS,
    });
    if (!visitor.allowed) {
      throw new YouTubeApiError(
        429,
        "영상 찾기를 너무 많이 했습니다. 이미 찾은 곡은 계속 들을 수 있습니다."
      );
    }
  };
}

/**
 * 로그인한 사람의 저장과 불러오기도 앱의 할당량을 쓴다. 한 계정이 하루치를 다
 * 쓰지 못하도록, 공개 서버에서는 방문자와 계정 양쪽으로 쓴 유닛을 센다.
 */
export function createYouTubeUnitGuard(
  headers: Headers,
  accountKey: string,
  purpose: "export" | "library"
): YouTubeUnitGuard | undefined {
  if (!isPublicDeployment()) return undefined;
  const isExport = purpose === "export";

  return async (units) => {
    const quota = await getYouTubeQuotaStatus().catch(() => null);
    if (quota && (quota.exhausted || quota.remainingUnits < units)) {
      throw new PublicError(
        `오늘 쓸 수 있는 YouTube 할당량이 모자랍니다 (${quota.nextResetKstLabel}).`,
        { status: 429 }
      );
    }

    const { allowed } = consumeVisitorLimit(
      headers,
      {
        name: `youtube-${purpose}`,
        limit: Math.floor(
          getYouTubeDailyQuota() * (isExport ? EXPORT_SHARE : LIBRARY_SHARE)
        ),
        windowMs: DAY_MS,
      },
      { cost: units, accountKey }
    );
    if (!allowed) {
      throw new PublicError(
        isExport
          ? "오늘 YouTube에 저장할 수 있는 곡 수를 넘었습니다. 곡을 줄이거나 내일 다시 저장해 주세요."
          : "오늘 YouTube 재생목록을 불러올 수 있는 횟수를 모두 썼습니다. 내일 다시 시도해 주세요.",
        { status: 429 }
      );
    }
  };
}
