import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  expect,
  test as base,
  type BrowserContext,
  type Locator,
  type Page,
  type Request,
} from "@playwright/test";
import type { GeneratedPlaylist, StoredUserData } from "../../src/types/playlist";
import { externalLogFor } from "./env.mjs";
import { PIXEL_PNG } from "./pixel.mjs";

export { expect };

/** 시험마다 겹치지 않는 이름. 계정과 방문자 주소를 구분할 때 쓴다. */
export const uniqueName = (prefix = "user") =>
  `${prefix}${randomBytes(5).toString("hex")}`;

/** 요청 제한이 시험끼리 섞이지 않도록 방문자마다 다른 주소를 준다. */
const randomAddress = () => `10.${Array.from(randomBytes(3)).join(".")}`;

const PLAYER_STUB = `
  window.YT = {
    PlayerState: { ENDED: 0, PLAYING: 1, PAUSED: 2 },
    Player: class {
      constructor(target, options) {
        this.options = options;
        window.__e2ePlayer = this;
        this.videos = [options.videoId];
        // 실제 플레이어도 준비되는 데 시간이 걸린다. 그 사이 다른 곡을 고를 수 있다.
        setTimeout(() => { options.events?.onReady?.({ target: this }); this.emit(1); }, 600);
      }
      emit(state) { this.state = state; this.options.events?.onStateChange?.({ target: this, data: state }); }
      loadVideoById(v) { this.videos.push(typeof v === "string" ? v : v.videoId); this.emit(1); }
      cueVideoById(v) { this.loadVideoById(v); }
      playVideo() { this.emit(1); } pauseVideo() { this.emit(2); } stopVideo() { this.emit(2); }
      seekTo() {} setVolume() {} mute() {} unMute() {} isMuted() { return false; }
      getVolume() { return 80; } getCurrentTime() { return 1; } getDuration() { return 240; }
      getPlayerState() { return this.state; } getIframe() { return document.createElement("iframe"); }
      destroy() {}
    },
  };
  window.onYouTubeIframeAPIReady?.();
`;

/** 브라우저에서 나가는 외부 요청도 막는다. 커버와 플레이어만 가짜로 답한다. */
export async function mockBrowserRequests(context: BrowserContext) {
  await context.route(
    (url) => url.hostname !== "localhost" && url.protocol.startsWith("http"),
    async (route) => {
      const url = new URL(route.request().url());
      if (url.hostname === "s4.anilist.co" || url.hostname === "i.ytimg.com") {
        return route.fulfill({ contentType: "image/png", body: PIXEL_PNG });
      }
      if (url.hostname === "cdn.jsdelivr.net") {
        return route.fulfill({ contentType: "text/css", body: "" });
      }
      if (url.pathname === "/iframe_api") {
        return route.fulfill({
          contentType: "text/javascript",
          body: PLAYER_STUB,
        });
      }
      return route.abort();
    }
  );
}

/**
 * Google과 Spotify의 동의 화면을 대신한다. 앱의 로그인 주소가 내준 state와
 * 쿠키는 그대로 두고, 동의를 마친 것처럼 콜백으로 돌려보낸다.
 */
export async function mockConsentScreen(page: Page, code: string) {
  await page.route("**/api/auth/*/login", async (route) => {
    const response = await route.fetch({ maxRedirects: 0 });
    const consent = new URL(response.headers()["location"]);
    expect(["accounts.google.com", "accounts.spotify.com"]).toContain(
      consent.hostname
    );
    const callback = new URL(consent.searchParams.get("redirect_uri")!);
    callback.search = new URLSearchParams({
      code,
      state: consent.searchParams.get("state")!,
    }).toString();
    await route.fulfill({
      headers: {
        "set-cookie": response.headers()["set-cookie"],
        "content-type": "text/html",
      },
      // 사람이 동의 버튼을 누르는 데 걸리는 시간
      body: `<script>setTimeout(() => location.replace(${JSON.stringify(callback.href)}), 500)</script>`,
    });
  });
}

export const test = base.extend<{ consoleErrors: string[] }>({
  context: async ({ context }, provide) => {
    await context.setExtraHTTPHeaders({ "x-forwarded-for": randomAddress() });
    await mockBrowserRequests(context);
    await provide(context);
  },
  // 화면은 멀쩡해 보여도 콘솔 오류가 나면 실패로 본다.
  consoleErrors: [
    async ({ page }, provide) => {
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(String(error)));
      page.on("console", (message) => {
        // 4xx 응답은 시험이 일부러 만드는 경우가 있어 화면에서 확인한다.
        if (
          message.type() === "error" &&
          !message.text().startsWith("Failed to load resource")
        ) {
          errors.push(message.text());
        }
      });
      await provide(errors);
      expect(errors, "브라우저 콘솔 오류").toEqual([]);
    },
    { auto: true },
  ],
});

export const isMobile = (page: Page) => page.viewportSize()!.width < 640;

// ------------------------------------------------------------ 화면 조작

export const trackRows = (page: Page) => page.locator("li[id^='track-row-']");
export const rowAt = (page: Page, index: number) => trackRows(page).nth(index);
export const titleIn = (row: Locator) =>
  row.locator("button[aria-expanded] span[lang='ja']").first();

export async function trackTitles(page: Page): Promise<string[]> {
  return trackRows(page)
    .locator("button[aria-expanded] span[lang='ja']:first-child")
    .allInnerTexts();
}

export async function sectionNames(page: Page): Promise<string[]> {
  return trackRows(page).locator("h3").allInnerTexts();
}

/** 저장이 끝난 뒤에 이어 가야 하는 시험에서 쓴다. */
export async function waitForSave(page: Page, action: () => Promise<unknown>) {
  // 앞서 보낸 저장의 늦은 응답을 이번 저장으로 착각하지 않게 한다.
  const started = new Set<Request>();
  const onRequest = (request: Request) => void started.add(request);
  page.on("request", onRequest);
  const saved = page.waitForResponse(
    (res) =>
      res.url().endsWith("/api/user/state") &&
      res.request().method() === "PUT" &&
      started.has(res.request()) &&
      res.ok()
  );
  await action();
  await saved;
  page.off("request", onRequest);
}

/** 저장된 셋리를 고쳐 놓고 다시 연다. 만들기로는 나오지 않는 셋리를 준비한다. */
export async function reopenWith(
  page: Page,
  edit: (playlist: GeneratedPlaylist) => GeneratedPlaylist
): Promise<GeneratedPlaylist> {
  const { lastPlaylist } = await savedState(page);
  const next = edit(lastPlaylist!);
  const saved = await page.request.put("/api/user/state", {
    data: { lastPlaylist: next },
  });
  expect(saved.ok()).toBe(true);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(next.tracks.length);
  return next;
}

export async function savedState(page: Page): Promise<StoredUserData> {
  return (await page.request.get("/api/user/state")).json();
}

/** 플레이어에 지금까지 올라간 영상과 상태(1 재생, 2 정지) */
export const playerState = (page: Page) =>
  page.evaluate(() => {
    const player = (
      window as unknown as {
        __e2ePlayer?: { videos: string[]; state: number };
      }
    ).__e2ePlayer;
    return { video: player?.videos.at(-1), state: player?.state };
  });

/** 지금 곡이 끝난 것처럼 플레이어가 알리게 한다. */
export const finishSong = (page: Page) =>
  page.evaluate(() =>
    (
      window as unknown as { __e2ePlayer: { emit: (state: number) => void } }
    ).__e2ePlayer.emit(0)
  );

/** 첫 화면에서 조건을 고르지 않고 8곡짜리 셋리를 만든다. */
export async function createSetlist(page: Page, tracks: 8 | 12 = 8) {
  await page.goto("/");
  await page.getByRole("button", { name: `${tracks}곡`, exact: true }).click();
  await page.getByRole("button", { name: /^셋리 만들기/ }).click();
  await expect(trackRows(page)).toHaveCount(tracks);
}

export async function openRowMenu(row: Locator) {
  await row.getByRole("button", { name: "트랙 더보기" }).click();
}

export const toast = (page: Page) =>
  page.getByRole("status").filter({ has: page.getByLabel("알림 닫기") });

// ------------------------------------------------------------ 외부 요청 기록

export interface ExternalCall {
  kind: "call" | "blocked";
  host?: string;
  path?: string;
  method?: string;
  account?: string;
  body?: Record<string, unknown>;
  url?: string;
}

export function externalCalls(mode: "local" | "public"): ExternalCall[] {
  try {
    return readFileSync(externalLogFor(mode), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ExternalCall);
  } catch {
    return [];
  }
}
