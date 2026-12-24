import { defineConfig, devices } from "@playwright/test";
import { LOCAL_URL, PUBLIC_URL } from "./e2e/support/env.mjs";

const isCI = Boolean(process.env.CI);

/**
 * 서버 두 개를 띄운다. 둘 다 e2e/support/serve.mjs가 외부 요청을 가짜로 바꾼다.
 * - public: 방문자마다 보관함이 달라 시험을 한꺼번에 돌릴 수 있다.
 * - local: 보관함이 하나라 local.spec.ts만 차례로 돈다.
 */
export default defineConfig({
  testDir: "./e2e",
  globalTeardown: "./e2e/support/teardown.ts",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  workers: isCI ? 2 : 8,
  timeout: 30_000,
  expect: { timeout: 7_000 },
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: PUBLIC_URL,
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "desktop",
      testIgnore: /local\.spec/,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile",
      testIgnore: /local\.spec/,
      use: { ...devices["Pixel 7"] },
    },
    {
      name: "local-mode",
      testMatch: /local\.spec/,
      use: { ...devices["Desktop Chrome"], baseURL: LOCAL_URL },
    },
  ],
  webServer: (["public", "local"] as const).map((mode) => ({
    command: `node e2e/support/serve.mjs ${mode}`,
    url: `${mode === "public" ? PUBLIC_URL : LOCAL_URL}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  })),
});
