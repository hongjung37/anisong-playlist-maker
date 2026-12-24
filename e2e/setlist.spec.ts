import type { PlaylistGenerateRequest } from "../src/types/playlist";
import type { Page } from "@playwright/test";
import {
  createSetlist,
  expect,
  finishSong,
  isMobile,
  openRowMenu,
  playerState,
  reopenWith,
  rowAt,
  savedState,
  sectionNames,
  test,
  titleIn,
  toast,
  trackRows,
  trackTitles,
  waitForSave,
} from "./support/fixtures";

const ARC = ["오프닝", "빌드업", "피크", "감정 전환", "앵콜"];

test("고른 조건대로 셋리를 만든다", async ({ page }) => {
  await page.goto("/");

  await page.getByLabel("기준 작품 · 곡 · 아티스트").fill("Bocchi");
  await page.getByRole("button", { name: /Bocchi TV/ }).click();
  await expect(
    page.getByRole("button", { name: "Bocchi TV 제거" })
  ).toBeVisible();

  await page.getByRole("button", { name: "질주감 / 열혈" }).click();
  await page.getByRole("button", { name: "8곡", exact: true }).click();
  await page.getByRole("button", { name: /장르 · 세부 튜닝 · 메모/ }).click();
  await page.getByLabel("발표 / 방영 연대").selectOption("2010s");
  await page.getByRole("button", { name: "숨은 명곡", exact: true }).click();
  await page.getByLabel(/큐레이션 메모/).fill("마지막은 잔잔하게");

  const sent = page.waitForRequest("**/api/playlist/generate");
  await page.getByRole("button", { name: "셋리 만들기 (8곡)" }).click();
  const request = (await sent).postDataJSON() as PlaylistGenerateRequest;
  expect(request).toMatchObject({
    seeds: ["Bocchi TV"],
    moods: ["질주감 / 열혈"],
    era: "2010s",
    trackCount: 8,
    popularityLevel: 3,
    prompt: "마지막은 잔잔하게",
  });

  // 다 만들기 전에도 고른 곡이 먼저 보인다.
  await expect(
    page.getByRole("list", { name: "지금까지 고른 곡" }).getByRole("listitem")
  ).not.toHaveCount(0);

  await expect(trackRows(page)).toHaveCount(8);
  expect(await sectionNames(page)).toEqual(ARC);
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(/^시험 셋리/);
  await expect(page.getByText("AI 큐레이션")).toBeVisible();
});

test("AI가 실패하면 이유를 알리고 조건을 고쳐 다시 만들 수 있다", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "8곡", exact: true }).click();
  await page.getByRole("button", { name: /장르 · 세부 튜닝 · 메모/ }).click();
  await page.getByLabel(/큐레이션 메모/).fill("E2E_GEMINI_FAIL");
  await page.getByRole("button", { name: /^셋리 만들기/ }).click();
  await expect(page.getByText("AI 선곡에 연결하지 못했습니다")).toBeVisible();

  // 조건이 남아 있어야 고쳐서 다시 만들 수 있다.
  await expect(page.getByLabel(/큐레이션 메모/)).toHaveValue("E2E_GEMINI_FAIL");
  await page.getByLabel(/큐레이션 메모/).fill("");
  await page.getByRole("button", { name: /^셋리 만들기/ }).click();
  await expect(trackRows(page)).toHaveCount(8);
  await expect(page.getByText("AI 선곡에 연결하지 못했습니다")).toBeHidden();
});

test("곡을 더하면 섹션 흐름 안에 끼워 넣고, 취소할 수 있다", async ({
  page,
}) => {
  await createSetlist(page);
  const before = await trackTitles(page);

  await page.getByRole("button", { name: "비슷한 결로 5곡 더 추가" }).click();
  await expect(trackRows(page)).toHaveCount(13);
  await expect(toast(page)).toContainText("5곡을 추가했습니다");
  // 섹션이 한 번씩만 나와야 흐름이 끊기지 않은 것이다.
  expect(await sectionNames(page)).toEqual(ARC);
  const after = await trackTitles(page);
  expect(after.filter((title) => before.includes(title))).toEqual(before);

  await toast(page).getByRole("button", { name: "실행 취소" }).click();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(before);
});

test("곡 하나를 교체하고, 취소할 수 있다", async ({ page }) => {
  await createSetlist(page);
  const before = await trackTitles(page);

  await openRowMenu(rowAt(page, 2));
  await page.getByRole("button", { name: "다른 곡으로 바로 교체" }).click();
  await expect(titleIn(rowAt(page, 2))).toHaveText(/^交換/);
  const after = await trackTitles(page);
  expect(after.toSpliced(2, 1)).toEqual(before.toSpliced(2, 1));

  await toast(page).getByRole("button", { name: "실행 취소" }).click();
  await expect(titleIn(rowAt(page, 2))).toHaveText(before[2]);
  expect(await trackTitles(page)).toEqual(before);
});

test("교체를 기다리는 동안 고친 제목이 지워지지 않는다", async ({ page }) => {
  await createSetlist(page);
  await openRowMenu(rowAt(page, 1));
  await page.getByRole("button", { name: "힌트 주고 교체…" }).click();
  await page.getByPlaceholder(/직접 요청/).fill("E2E_SLOW");
  await page.getByRole("button", { name: "교체", exact: true }).click();
  await page.getByLabel("플레이리스트 제목").fill("기다리는 동안 고친 제목");

  await expect(titleIn(rowAt(page, 1))).toHaveText(/^交換/);
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "기다리는 동안 고친 제목"
  );
});

test("뺀 곡을 되돌려도 그 사이 고친 제목은 남는다", async ({ page }) => {
  await createSetlist(page);
  const before = await trackTitles(page);
  await openRowMenu(rowAt(page, 3));
  await page.getByRole("button", { name: "트랙 삭제" }).click();
  await expect(trackRows(page)).toHaveCount(7);
  await page.getByLabel("플레이리스트 제목").fill("빼고 나서 고친 제목");

  await toast(page).getByRole("button", { name: "실행 취소" }).click();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(before);
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "빼고 나서 고친 제목"
  );
});

test("아는 곡으로 표시하는 동안 고친 제목이 지워지지 않는다", async ({
  page,
}) => {
  await createSetlist(page);
  await page.route("**/api/user/known-track", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await openRowMenu(rowAt(page, 0));
  await page.getByRole("button", { name: "아는 곡으로 등록" }).click();
  await page.getByLabel("플레이리스트 제목").fill("표시하는 동안 고친 제목");

  await expect(rowAt(page, 0).getByText("아는 곡")).toBeVisible();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "표시하는 동안 고친 제목"
  );
});

test("순서를 바꾸면 새로고침해도 남는다", async ({ page }) => {
  await createSetlist(page);
  const before = await trackTitles(page);

  if (isMobile(page)) {
    // 터치 화면에는 끌어서 옮기기가 없어 메뉴로 옮긴다.
    await waitForSave(page, async () => {
      await openRowMenu(rowAt(page, 0));
      await page.getByRole("button", { name: "아래로 이동" }).click();
    });
  } else {
    // 끄는 도중 화면이 밀리면 다른 행을 잡으므로 두 행을 먼저 보이게 한다.
    await rowAt(page, 0).evaluate((row) =>
      row.scrollIntoView({ block: "start", behavior: "instant" })
    );
    await waitForSave(page, () =>
      titleIn(rowAt(page, 0)).dragTo(titleIn(rowAt(page, 2)))
    );
  }

  const [moved, ...rest] = before;
  const expected = rest.toSpliced(isMobile(page) ? 1 : 2, 0, moved);
  expect(await trackTitles(page)).toEqual(expected);
  expect(await sectionNames(page)).toEqual(ARC);

  await page.reload();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(expected);
});

test("흐름을 다듬고, 새로고침한 뒤에도 다듬기 전으로 되돌린다", async ({
  page,
}) => {
  await createSetlist(page);
  const before = await trackTitles(page);
  const restore = page.getByRole("button", { name: "다듬기 전으로" });
  await expect(restore).toBeHidden();

  await waitForSave(page, () =>
    page.getByRole("button", { name: "흐름 다듬기" }).click()
  );
  const arranged = await trackTitles(page);
  expect(arranged).not.toEqual(before);
  expect(arranged.toSorted()).toEqual(before.toSorted());
  expect(await sectionNames(page)).toEqual(ARC);

  await page.reload();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(arranged);

  await waitForSave(page, () => restore.click());
  expect(await trackTitles(page)).toEqual(before);
  await expect(restore).toBeHidden();

  await page.reload();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(before);
});

test("다듬은 뒤 더한 곡은 다듬기 전으로 되돌려도 남는다", async ({ page }) => {
  await createSetlist(page);
  const before = await trackTitles(page);
  await page.getByRole("button", { name: "흐름 다듬기" }).click();
  await page.getByRole("button", { name: "비슷한 결로 5곡 더 추가" }).click();
  await expect(trackRows(page)).toHaveCount(13);

  await page.getByRole("button", { name: "다듬기 전으로" }).click();
  const restored = await trackTitles(page);
  expect(restored).toHaveLength(13);
  expect(restored.filter((title) => before.includes(title))).toEqual(before);
});

test("고친 직후 바로 새로고침해도 남는다", async ({ page }) => {
  await createSetlist(page);
  await page.getByLabel("플레이리스트 제목").fill("저장 전에 새로고침");
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "저장 전에 새로고침"
  );
});

test("브라우저가 떠나면서 보내지 못하는 긴 셋리도 남는다", async ({ page }) => {
  await createSetlist(page);
  await reopenWith(page, (playlist) => ({
    ...playlist,
    tracks: Array.from({ length: 60 }, (_, i) => ({
      ...playlist.tracks[i % 8],
      id: `long-${i}`,
      reason: "긴 설명 ".repeat(60),
    })),
  }));
  await page.getByLabel("플레이리스트 제목").fill("60곡을 고치고 새로고침");
  await page.reload();
  await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
    "60곡을 고치고 새로고침"
  );
  expect((await savedState(page)).lastPlaylist?.title).toBe(
    "60곡을 고치고 새로고침"
  );
});

test("다듬은 뒤 곡을 옮기고 또 다듬어도 처음 순서로 되돌린다", async ({
  page,
}) => {
  await createSetlist(page);
  const before = await trackTitles(page);
  const arrange = page.getByRole("button", { name: "흐름 다듬기" });
  await arrange.click();
  const arranged = await trackTitles(page);
  await openRowMenu(rowAt(page, 0));
  await page.getByRole("button", { name: "아래로 이동" }).click();
  expect(await trackTitles(page)).not.toEqual(arranged);
  await arrange.click();
  expect(await trackTitles(page)).toEqual(arranged);

  await page.getByRole("button", { name: "다듬기 전으로" }).click();
  expect(await trackTitles(page)).toEqual(before);
});

test("저장에 실패하면 알리고 다시 저장할 수 있다", async ({ page }) => {
  await createSetlist(page);
  await page.route("**/api/user/state", (route) =>
    route.request().method() === "PUT"
      ? route.fulfill({ status: 500, json: { error: "x" } })
      : route.continue()
  );
  await page.getByLabel("플레이리스트 제목").fill("저장 실패");
  const alert = page.getByRole("alert").filter({ hasText: "저장하지 못했습니다" });
  await expect(alert).toBeVisible();

  await page.unroute("**/api/user/state");
  await waitForSave(page, () =>
    alert.getByRole("button", { name: "다시 저장" }).click()
  );
  await expect(alert).toBeHidden();
});

/** 곡마다 다른 영상이 이미 정해진 셋리로 다시 연다. */
const withVideos = (page: Page) =>
  reopenWith(page, (playlist) => ({
    ...playlist,
    tracks: playlist.tracks.map((track, i) => ({
      ...track,
      youtubeVideoId: `e2evideo-0${i}`,
    })),
  }));
const isActive = (page: Page, index: number) =>
  expect(rowAt(page, index)).toHaveAttribute("aria-current", "true");
const playRow = (page: Page, index: number) =>
  rowAt(page, index).getByRole("button", { name: /재생$/ }).first().click();

test("웹에서 재생하고 다음 곡으로 넘어간다", async ({ page }) => {
  await createSetlist(page);
  await withVideos(page);
  await page.getByRole("button", { name: "전체 재생" }).click();
  await expect(rowAt(page, 0)).toHaveAttribute("aria-current", "true");
  await expect(
    page.getByRole("button", { name: "일시정지", exact: true }).first()
  ).toBeVisible();

  await expect.poll(() => playerState(page)).toEqual({
    video: "e2evideo-00",
    state: 1,
  });

  await finishSong(page);
  await isActive(page, 1);
  await expect.poll(() => playerState(page)).toEqual({
    video: "e2evideo-01",
    state: 1,
  });
});

test("플레이어가 준비되기 전에 다른 곡을 골라도 그 곡이 나온다", async ({
  page,
}) => {
  await createSetlist(page);
  await withVideos(page);
  await playRow(page, 0);
  await page.waitForFunction(() => "__e2ePlayer" in window);
  await playRow(page, 2);
  await isActive(page, 2);
  await expect.poll(() => playerState(page)).toEqual({
    video: "e2evideo-02",
    state: 1,
  });
  await page
    .getByRole("button", { name: "일시정지", exact: true })
    .first()
    .click();
  await expect.poll(async () => (await playerState(page)).state).toBe(2);
});

test("영상이 없는 곡은 앞 곡을 멈추고 건너뛴다", async ({ page }) => {
  await createSetlist(page);
  await reopenWith(page, (playlist) => ({
    ...playlist,
    tracks: playlist.tracks.map((track, i) =>
      i === 1
        ? {
            ...track,
            title: "E2E_NO_VIDEO",
            titleRomaji: "E2E_NO_VIDEO",
            youtubeVideoId: null,
          }
        : { ...track, youtubeVideoId: `e2evideo-0${i}` }
    ),
  }));
  await playRow(page, 0);
  await expect.poll(async () => (await playerState(page)).state).toBe(1);
  await playRow(page, 1);
  await isActive(page, 1);
  await expect.poll(async () => (await playerState(page)).state).toBe(2);
  await isActive(page, 2);
  await expect.poll(() => playerState(page)).toEqual({
    video: "e2evideo-02",
    state: 1,
  });
});

test("교체하는 동안 다른 곡으로 넘어갔으면 재생을 빼앗지 않는다", async ({
  page,
}) => {
  await createSetlist(page);
  await withVideos(page);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/playlist/reroll", async (route) => {
    await held;
    await route.continue();
  });
  const reroll = async (index: number) => {
    await openRowMenu(rowAt(page, index));
    await page.getByRole("button", { name: "다른 곡으로 바로 교체" }).click();
  };

  await playRow(page, 0);
  await isActive(page, 0);
  await reroll(0);
  await playRow(page, 3);
  await isActive(page, 3);
  release();
  await expect(titleIn(rowAt(page, 0))).toHaveText(/^交換/);
  await isActive(page, 3);
  await expect.poll(() => playerState(page)).toEqual({
    video: "e2evideo-03",
    state: 1,
  });

  // 기다리는 동안 재생하기 시작한 곡이면 새 곡으로 이어서 튼다.
  await page.unroute("**/api/playlist/reroll");
  await page.route("**/api/playlist/reroll", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await reroll(4);
  await playRow(page, 4);
  await expect(titleIn(rowAt(page, 4))).toHaveText(/^交換/);
  await isActive(page, 4);
});

test("다른 사이트가 보낸 요청은 거절한다", async ({ page, baseURL }) => {
  await page.goto(
    `data:text/html;charset=utf-8,<form method="post" enctype="text/plain" action="${baseURL}/api/playlist/generate"><button>경품 받기</button></form>`
  );
  const answered = page.waitForResponse("**/api/playlist/generate");
  await page.getByRole("button", { name: "경품 받기" }).click();
  expect((await answered).status()).toBe(403);
  await expect(
    page.getByText("다른 사이트에서 보낸 요청은 받지 않습니다")
  ).toBeVisible();
});
