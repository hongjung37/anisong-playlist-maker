import {
  createSetlist,
  expect,
  externalCalls,
  mockConsentScreen,
  savedState,
  test,
  trackRows,
  trackTitles,
  uniqueName,
  waitForSave,
} from "./support/fixtures";

const SERVICES = [
  {
    name: "YouTube",
    link: "Google 로그인",
    connected: "YouTube 계정이 연결되었습니다",
    save: "YouTube Music에 저장",
    result: /YouTube Music에 8 \/ 8곡이\s*저장되었습니다/,
  },
  {
    name: "Spotify",
    link: "Spotify 계정 연결하기",
    connected: "Spotify 계정이 연결되었습니다",
    save: "Spotify에 저장",
    result: /Spotify에 8 \/ 8곡이\s*저장되었습니다/,
  },
];

for (const service of SERVICES) {
  test(`로그인 전에 만든 셋리가 ${service.name} 로그인 뒤에도 남는다`, async ({
    page,
  }) => {
    const account = uniqueName();
    await createSetlist(page);
    await waitForSave(page, () =>
      page.getByRole("button", { name: "흐름 다듬기" }).click()
    );
    const tracks = await trackTitles(page);

    // 마지막으로 고친 내용이 저장되기 전에 로그인하러 떠나는 경우까지 본다.
    await mockConsentScreen(page, account);
    await page.getByRole("button", { name: "계정에 저장" }).click();
    await page.getByLabel("플레이리스트 제목").fill("로그인 전에 고친 제목");
    const login = page.getByRole("link", { name: service.link });
    if (!(await login.isVisible())) {
      await page.getByRole("button", { name: "계정에 저장" }).click();
    }
    await login.click();

    await expect(page.getByText(service.connected)).toBeVisible();
    await expect(page).toHaveURL("/");
    await expect(trackRows(page)).toHaveCount(8);
    expect(await trackTitles(page)).toEqual(tracks);
    await expect(page.getByLabel("플레이리스트 제목")).toHaveValue(
      "로그인 전에 고친 제목"
    );
    await expect(
      page.getByRole("button", { name: "다듬기 전으로" })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /^보관함/ })).toContainText(
      "1"
    );

    await page.getByRole("button", { name: "계정에 저장" }).click();
    await page.getByRole("button", { name: service.save }).click();
    await expect(page.getByText(service.result)).toBeVisible();

    const added = externalCalls("public").filter(
      (call) =>
        call.account === account &&
        call.method === "POST" &&
        /playlistItems$|playlists\/[^/]+\/tracks$/.test(call.path ?? "")
    );
    // 셋리 순서 그대로 들어가야 한다.
    const { lastPlaylist } = await savedState(page);
    if (service.name === "YouTube") {
      const videos = added.map(
        ({ body }) =>
          (body as { snippet: { resourceId: { videoId: string } } }).snippet
            .resourceId.videoId
      );
      expect(videos).toHaveLength(8);
      expect(new Set(videos).size).toBe(8);
      lastPlaylist!.tracks.forEach((track, i) => {
        if (track.youtubeVideoId) expect(videos[i]).toBe(track.youtubeVideoId);
      });
    } else {
      expect(added).toHaveLength(1);
      expect((added[0].body as { uris: string[] }).uris).toHaveLength(8);
    }
  });
}

test("로그아웃하면 계정의 셋리가 보이지 않고, 다시 로그인하면 돌아온다", async ({
  page,
}) => {
  await createSetlist(page);
  const tracks = await trackTitles(page);
  await mockConsentScreen(page, uniqueName());
  await page.goto("/api/auth/youtube/login");
  await expect(trackRows(page)).toHaveCount(8);

  await page.request.post("/api/auth/youtube/logout");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /흐름이 있는 애니송 셋리/ })
  ).toBeVisible();

  await page.goto("/api/auth/youtube/login");
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(tracks);
});

test("로그인을 거절당해도 만들던 셋리는 그대로다", async ({ page }) => {
  await createSetlist(page);
  const tracks = await trackTitles(page);
  await mockConsentScreen(page, "denied");
  await page.goto("/api/auth/youtube/login");
  await expect(page.getByText("계정 연결 중 오류가 발생했습니다")).toBeVisible();
  await expect(trackRows(page)).toHaveCount(8);
  expect(await trackTitles(page)).toEqual(tracks);
});

test("다른 브라우저의 방문자에게는 내 셋리가 보이지 않는다", async ({
  page,
  browser,
}) => {
  await createSetlist(page);
  const other = await browser.newContext();
  const state = await other.request.get(
    new URL("/api/user/state", page.url()).href
  );
  expect(await state.json()).toMatchObject({
    lastPlaylist: null,
    playlistHistory: [],
  });
  await other.close();
});
