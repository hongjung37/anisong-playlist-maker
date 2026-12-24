import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import {
  createSetlist,
  expect,
  isMobile,
  openRowMenu,
  rowAt,
  test,
  titleIn,
  trackRows,
  trackTitles,
} from "./support/fixtures";

async function expectNoViolations(page: Page, view: string) {
  // 나타나는 중에 재면 반투명한 글자의 대비가 낮게 나온다.
  await page.evaluate(() =>
    Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))
  );
  const { violations } = await new AxeBuilder({ page })
    // 글꼴 CSS를 axe가 직접 받으려다 CSP에 막혀 콘솔 오류를 남긴다.
    .options({ preload: false })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = violations.flatMap((violation) =>
    violation.nodes.map(
      (node) => `${violation.id}: ${node.target.join(" ")} | ${node.failureSummary?.split("\n")[1]?.trim()}`
    )
  );
  expect.soft(summary, view).toEqual([]);
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`${colorScheme === "light" ? "밝은" : "어두운"} 화면이 WCAG AA 자동 검사를 통과한다`, async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await page.getByRole("button", { name: /장르 · 세부 튜닝 · 메모/ }).click();
    await expectNoViolations(page, "첫 화면");

    await createSetlist(page);
    await expectNoViolations(page, "셋리");
    await titleIn(rowAt(page, 0)).click();
    await expectNoViolations(page, "곡 상세");
    await openRowMenu(rowAt(page, 1));
    await expectNoViolations(page, "곡 메뉴");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "전체 재생" }).click();
    await expect(rowAt(page, 0)).toHaveAttribute("aria-current", "true");
    await expectNoViolations(page, "재생 중");

    await page.getByRole("button", { name: "공유", exact: true }).click();
    const share = page.getByRole("dialog", { name: "셋리 공유" });
    await expect(share.getByAltText(/이미지 카드 미리보기/)).toBeVisible();
    await share.getByRole("button", { name: "링크 만들고 복사" }).click();
    const link = await share.getByLabel("공유 링크").inputValue();
    await expectNoViolations(page, "공유 창");
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "새 셋리", exact: true }).click();
    await expectNoViolations(page, "선곡 조건 서랍");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^보관함/ }).click();
    await expectNoViolations(page, "보관함");

    await page.goto(link);
    await expect(page.locator("li[id^='shared-']")).toHaveCount(8);
    await expectNoViolations(page, "공유 페이지");
  });
}

test("키보드만으로 셋리를 만들고 고친다", async ({ page }) => {
  test.skip(isMobile(page), "키보드가 있는 화면에서만 본다");
  await page.goto("/");
  const seedInput = page.getByLabel("기준 작품 · 곡 · 아티스트");
  // 저장된 셋리를 확인하는 동안에는 조건 입력란이 숨어 있다.
  await expect(seedInput).toBeVisible();
  await seedInput.focus();
  await page.keyboard.type("Frieren");
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("button", { name: "Frieren 제거" })
  ).toBeVisible();
  await page.getByRole("button", { name: "8곡", exact: true }).focus();
  await page.keyboard.press("Space");
  await page.getByRole("button", { name: "셋리 만들기 (8곡)" }).focus();
  await page.keyboard.press("Enter");
  await expect(trackRows(page)).toHaveCount(8);
  const before = await trackTitles(page);

  // J로 고르고 Shift+J로 내린다. 옮긴 뒤에도 같은 곡을 잡고 있어야 한다.
  await page.keyboard.press("j");
  await expect(rowAt(page, 0)).toBeFocused();
  await page.keyboard.press("Shift+J");
  await expect(titleIn(rowAt(page, 1))).toHaveText(before[0]);
  await expect(rowAt(page, 1)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(
    rowAt(page, 1).getByRole("button", { expanded: true })
  ).toBeVisible();
  await page.keyboard.press("x");
  await expect(trackRows(page)).toHaveCount(7);

  // 창이 열리면 포커스가 갇히고, 닫으면 원래 자리로 돌아온다.
  const shareButton = page.getByRole("button", { name: "공유", exact: true });
  await shareButton.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "셋리 공유" });
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 20; i += 1) {
    await page.keyboard.press("Tab");
    expect(
      await dialog.evaluate((el) => el.contains(document.activeElement))
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(shareButton).toBeFocused();
});

test("곡 메뉴를 키보드로 열고 닫으면 포커스를 잃지 않는다", async ({
  page,
}) => {
  test.skip(isMobile(page), "키보드가 있는 화면에서만 본다");
  await createSetlist(page);
  const menuButton = rowAt(page, 1).getByRole("button", { name: "트랙 더보기" });
  await menuButton.focus();
  await page.keyboard.press("Enter");
  await expect(menuButton).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "다른 곡으로 바로 교체" })
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menuButton).toBeFocused();
  await expect(menuButton).toHaveAttribute("aria-expanded", "false");
});
