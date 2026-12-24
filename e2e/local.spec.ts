import type { APIRequestContext } from "@playwright/test";
import {
  createSetlist,
  expect,
  mockConsentScreen,
  test,
  trackRows,
  trackTitles,
  uniqueName,
  waitForSave,
} from "./support/fixtures";

/**
 * 내 컴퓨터에서 혼자 쓰는 모드. 로그인하지 않으면 보관함이 하나라 차례로 돌고,
 * 시험마다 비운다. 서버는 시험용 데이터 폴더만 본다.
 */
test.describe.configure({ mode: "serial" });

async function emptyLibrary(request: APIRequestContext) {
  const state = await (await request.get("/api/user/state")).json();
  for (const { id } of state.playlistHistory) {
    await request.delete(`/api/user/state?target=historyEntry&id=${id}`);
  }
  await request.delete("/api/user/state?target=lastPlaylist");
}

test.beforeEach(async ({ request }) => emptyLibrary(request));

test("만든 셋리를 브라우저를 닫았다 열어도 이어서 고친다", async ({
  page,
  browser,
}) => {
  await createSetlist(page);
  await waitForSave(page, () =>
    page.getByLabel("플레이리스트 제목").fill("내 컴퓨터의 셋리")
  );
  const tracks = await trackTitles(page);

  const later = await browser.newContext();
  const state = await later.request.get(
    new URL("/api/user/state", page.url()).href
  );
  const { lastPlaylist } = await state.json();
  expect(lastPlaylist.title).toBe("내 컴퓨터의 셋리");
  expect(lastPlaylist.tracks.map((t: { title: string }) => t.title)).toEqual(
    tracks
  );
  await later.close();
});

test("로그인해도 만들던 셋리가 이어지고, 로그아웃해도 그대로 있다", async ({
  page,
}) => {
  await createSetlist(page);
  const tracks = await trackTitles(page);

  await mockConsentScreen(page, uniqueName());
  await page.goto("/api/auth/youtube/login");
  await expect(page.getByText("YouTube 계정이 연결되었습니다")).toBeVisible();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(tracks);
  await expect(page.getByRole("button", { name: /^보관함/ })).toContainText("1");

  await page.request.post("/api/auth/youtube/logout");
  await page.reload();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(tracks);
});
