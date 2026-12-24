import {
  createSetlist,
  expect,
  mockBrowserRequests,
  openRowMenu,
  rowAt,
  test,
  toast,
  trackRows,
  trackTitles,
  waitForSave,
} from "./support/fixtures";
import type { Page } from "@playwright/test";

const openArchive = (page: Page) =>
  page.getByRole("button", { name: /^보관함/ }).click();
const historyItems = (page: Page) =>
  page.getByRole("listitem").filter({ hasText: "시험 셋리" });
const titleValue = (page: Page) =>
  page.getByLabel("플레이리스트 제목").inputValue();

async function createAnother(page: Page) {
  await page.getByRole("button", { name: "새 셋리", exact: true }).click();
  await page
    .getByRole("dialog", { name: "선곡 조건" })
    .getByRole("button", { name: /^셋리 만들기/ })
    .click();
  // 만드는 동안에는 이전 곡 목록이 사라진다.
  await expect(page.getByLabel("플레이리스트 제목")).toBeHidden();
  await expect(trackRows(page)).toHaveCount(8);
}

test("보관함에서 예전 셋리를 찾아 열고, 고정하고, 지웠다 되돌린다", async ({
  page,
}) => {
  await createSetlist(page);
  const first = { title: await titleValue(page), tracks: await trackTitles(page) };
  await createAnother(page);
  const second = await titleValue(page);
  expect(second).not.toBe(first.title);

  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(2);
  await expect(historyItems(page).first()).toContainText(second);
  await expect(historyItems(page).first()).toContainText("현재 열림");

  // 고정하면 위로 올라오고 새로고침해도 그대로다.
  await historyItems(page)
    .filter({ hasText: first.title })
    .getByRole("button", { name: "상단 고정" })
    .click();
  await expect(historyItems(page).first()).toContainText(first.title);
  await page.reload();
  await expect(trackRows(page)).toHaveCount(8);
  await openArchive(page);
  await expect(historyItems(page).first()).toContainText(first.title);

  await page.getByPlaceholder("셋리 · 곡 · 작품 검색").fill(second);
  await expect(historyItems(page)).toHaveCount(1);
  await page.getByPlaceholder("셋리 · 곡 · 작품 검색").fill("");

  await page.getByRole("button", { name: `${second} 이력 삭제` }).click();
  await expect(historyItems(page)).toHaveCount(1);
  await toast(page).getByRole("button", { name: "실행 취소" }).click();
  await expect(historyItems(page)).toHaveCount(2);

  await waitForSave(page, () =>
    historyItems(page).first().getByText(first.title).click()
  );
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(first.title);
  expect(await trackTitles(page)).toEqual(first.tracks);
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(first.title);
});

test("고친 셋리는 새 셋리를 만들거나 다른 셋리를 열어도 보관함에 남는다", async ({
  page,
}) => {
  await createSetlist(page);
  // 연결이 느려 저장이 늦게 닿아도 순서가 뒤바뀌지 않아야 한다.
  await page.route("**/api/user/state", async (route) => {
    if (route.request().method() === "PUT") {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await route.continue();
  });
  const original = await titleValue(page);
  await page.getByLabel("플레이리스트 제목").fill("시험 셋리 고친 판");
  await createAnother(page);

  // 원본과 고친 판이 둘 다 있고, 고치지 않은 새 셋리는 한 번만 있다.
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(3);
  await waitForSave(page, () =>
    historyItems(page).getByText("시험 셋리 고친 판").click()
  );
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "시험 셋리 고친 판"
  );
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(3);

  // 저장을 기다리지 않고 곧바로 다른 셋리를 열어도 남는다.
  await page.getByRole("button", { name: "셋리", exact: true }).click();
  await page.getByLabel("플레이리스트 제목").fill("시험 셋리 다시 고침");
  await openArchive(page);
  await historyItems(page).getByText(original).click();
  // 고친 내용을 저장한 다음에 넘어간다.
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(original);
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(4);
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(original);
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(4);
});

test("열려 있는 셋리를 보관함에서 지우면 다른 셋리를 열어도 되살아나지 않는다", async ({
  page,
}) => {
  await createSetlist(page);
  const first = await titleValue(page);
  await createAnother(page);
  const second = await titleValue(page);
  await openArchive(page);
  await page.getByRole("button", { name: `${second} 이력 삭제` }).click();
  await expect(historyItems(page)).toHaveCount(1);
  await waitForSave(page, () => historyItems(page).getByText(first).click());
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(1);
  await page.reload();
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(1);
});

test("저장이 안 될 때는 다른 셋리로 넘어가지 않아 고친 내용을 지킨다", async ({
  page,
}) => {
  await createSetlist(page);
  const first = await titleValue(page);
  await createAnother(page);
  await page.route("**/api/user/state", (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue()
  );
  await page.getByLabel("플레이리스트 제목").fill("시험 셋리 끊긴 사이");
  await openArchive(page);
  await historyItems(page).getByText(first).click();
  await expect(toast(page)).toContainText("다른 셋리를 열지 않았습니다");

  await page.unroute("**/api/user/state");
  await historyItems(page).getByText(first).click();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(first);
  await openArchive(page);
  await expect(historyItems(page)).toHaveCount(3);
});

test("교체를 기다리다 다른 셋리를 열면, 늦게 온 곡이 섞이지 않는다", async ({
  page,
}) => {
  await createSetlist(page);
  const first = { title: await titleValue(page), tracks: await trackTitles(page) };
  await createAnother(page);

  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/playlist/reroll", async (route) => {
    await held;
    await route.continue();
  });
  await openRowMenu(rowAt(page, 0));
  await page.getByRole("button", { name: "다른 곡으로 바로 교체" }).click();
  await openArchive(page);
  await waitForSave(page, () =>
    historyItems(page).filter({ hasText: first.title }).getByText(first.title).click()
  );
  expect(await trackTitles(page)).toEqual(first.tracks);

  const replaced = page.waitForResponse("**/api/playlist/reroll");
  release();
  await (await replaced).finished();
  // 늦은 응답이 화면이나 저장된 셋리를 바꾸는지 저장 대기 시간보다 오래 본다.
  await page.waitForTimeout(800);
  expect(await trackTitles(page)).toEqual(first.tracks);
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(first.title);
  expect(await trackTitles(page)).toEqual(first.tracks);
});

test("교체를 기다리는 동안 보관함을 보고 와도 교체된다", async ({ page }) => {
  await createSetlist(page);
  await page.route("**/api/playlist/reroll", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await openRowMenu(rowAt(page, 0));
  await page.getByRole("button", { name: "다른 곡으로 바로 교체" }).click();
  await openArchive(page);
  await expect(toast(page)).toContainText("교체됨");
  await page.getByRole("button", { name: "셋리", exact: true }).click();
  await expect(rowAt(page, 0)).toContainText("交換");
});

test("조건을 프리셋으로 저장해 다시 쓴다", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "질주감 / 열혈" }).click();
  await page.getByRole("button", { name: "16곡", exact: true }).click();
  await page.getByRole("button", { name: "조건 저장" }).click();
  await page.getByPlaceholder(/프리셋 이름/).fill("아침 달리기");
  const saved = page.waitForResponse(
    (res) => res.url().endsWith("/api/user/state") && res.ok()
  );
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await saved;

  await page.reload();
  await openArchive(page);
  await page.getByRole("button", { name: /^아침 달리기 / }).first().click();
  await expect(
    page.getByRole("button", { name: "셋리 만들기 (16곡)" })
  ).toBeVisible();
});

test("링크로 공유한 셋리를 다른 사람이 가져가고, 지우면 닫힌다", async ({
  page,
  browser,
  contextOptions,
}) => {
  await createSetlist(page);
  await openRowMenu(rowAt(page, 0));
  await page.getByRole("button", { name: "아는 곡으로 등록" }).click();
  await expect(rowAt(page, 0).getByText("아는 곡")).toBeVisible();
  const tracks = await trackTitles(page);
  const title = await titleValue(page);

  await page.getByRole("button", { name: "공유", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "셋리 공유" });
  await expect(dialog.getByAltText(`${title} 이미지 카드 미리보기`)).toBeVisible();
  await dialog.getByRole("button", { name: "링크 만들고 복사" }).click();
  const link = await dialog.getByLabel("공유 링크").inputValue();
  expect(link).toMatch(/\/s\/[0-9a-z]{12}$/);

  const strangerContext = await browser.newContext(contextOptions);
  await mockBrowserRequests(strangerContext);
  const stranger = await strangerContext.newPage();
  await stranger.goto(link);
  await expect(stranger.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(stranger.locator("li[id^='shared-']")).toHaveCount(8);
  await expect(stranger.getByText("아는 곡")).toHaveCount(0);

  const preview = await stranger.request.get(`${link}/opengraph-image`);
  expect(preview.headers()["content-type"]).toBe("image/png");

  await stranger.getByRole("button", { name: "가져와서 고치기" }).click();
  await expect(trackRows(stranger)).toHaveCount(8);
  expect(await trackTitles(stranger)).toEqual(tracks);
  await expect(stranger.getByRole("button", { name: /^보관함/ })).toContainText(
    "1"
  );

  // 받은 사람이 고쳐도 만든 사람의 셋리와 링크는 그대로다.
  await waitForSave(stranger, () =>
    stranger.getByLabel("플레이리스트 제목").fill("받아서 고침")
  );
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(title);

  // 다시 열어도 만든 링크를 찾아 지울 수 있다.
  await page.getByRole("button", { name: "공유", exact: true }).click();
  await dialog.getByRole("button", { name: `${title} 링크 지우기` }).click();
  await expect(
    dialog.getByRole("button", { name: `${title} 링크 지우기` })
  ).toBeHidden();
  await stranger.goto(link);
  await expect(stranger.locator("li[id^='shared-']")).toHaveCount(0);
  await expect(stranger.getByRole("heading", { level: 1 })).not.toHaveText(title);
  await strangerContext.close();
});
