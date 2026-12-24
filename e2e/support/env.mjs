import path from "node:path";

export const LOCAL_PORT = 43170;
export const PUBLIC_PORT = 43171;
export const LOCAL_URL = `http://localhost:${LOCAL_PORT}`;
export const PUBLIC_URL = `http://localhost:${PUBLIC_PORT}`;

/** 시험이 만드는 파일은 모두 여기 둔다. 사용자의 .data와 .next는 쓰지 않는다. */
export const E2E_DIST_DIR = ".next-e2e";
export const E2E_TMP_DIR = path.resolve(".e2e-data");

/** @param {"local" | "public"} mode */
export const dataDirFor = (mode) =>
  path.join(E2E_TMP_DIR, mode);
/** @param {"local" | "public"} mode */
export const externalLogFor = (mode) =>
  path.join(E2E_TMP_DIR, `${mode}-external.jsonl`);

/**
 * 빌드와 서버가 함께 쓰는 환경 변수. Next.js는 이미 있는 값을 .env.local로 덮지
 * 않으므로, 앱이 읽는 이름을 빠짐없이 적어 실제 키가 섞이지 않게 한다.
 *
 * @type {Record<string, string>}
 */
export const BASE_ENV = {
  ANITUNE_DIST_DIR: E2E_DIST_DIR,
  NEXT_TELEMETRY_DISABLED: "1",
  // 빌드 하나로 두 포트를 쓰려고 비워 둔다. 앱은 접속한 주소를 기준으로 삼는다.
  NEXT_PUBLIC_APP_URL: "",
  GEMINI_API_KEY: "e2e-not-a-real-key",
  GOOGLE_CLIENT_ID: "e2e-google-client",
  GOOGLE_CLIENT_SECRET: "e2e-google-secret",
  YOUTUBE_API_KEY: "e2e-youtube-key",
  SPOTIFY_CLIENT_ID: "e2e-spotify-client",
  SPOTIFY_CLIENT_SECRET: "e2e-spotify-secret",
  AUTH_COOKIE_SECRET: "e2e-only-cookie-secret-0123456789abcdef",
  ANITUNE_STORAGE: "json",
  // 시험 전체가 한 서버를 나눠 쓰므로 서비스 전체 상한은 넉넉히 둔다.
  ANITUNE_DAILY_AI_LIMIT: "100000",
  YOUTUBE_DAILY_QUOTA: "100000000",
  TRUSTED_PROXY_HOPS: "1",
};

/**
 * @param {"local" | "public"} mode
 * @returns {Record<string, string>}
 */
export function serverEnv(mode) {
  return {
    ...BASE_ENV,
    ANITUNE_MODE: mode,
    ANITUNE_DATA_DIR: dataDirFor(mode),
    ANITUNE_E2E_LOG: externalLogFor(mode),
  };
}
