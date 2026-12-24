import path from "node:path";
import {
  JsonFileRepository,
  sanitizeStorageKey,
} from "@/lib/storage/json-file-repository";
import { MemoryRepository } from "@/lib/storage/memory-repository";
import { SINGLETON_KEY, type Repositories } from "@/lib/storage/types";

export { SINGLETON_KEY } from "@/lib/storage/types";
export { sanitizeStorageKey } from "@/lib/storage/json-file-repository";

/** 볼륨을 마운트한 서버에서는 ANITUNE_DATA_DIR로 저장 위치를 바꾼다. */
export function getDataDir(): string {
  const configured = process.env.ANITUNE_DATA_DIR?.trim();
  return configured
    ? path.resolve(/* turbopackIgnore: true */ configured)
    : path.join(process.cwd(), ".data");
}

function createJsonRepositories(): Repositories {
  const inDataDir = (...segments: string[]) =>
    path.join(getDataDir(), ...segments);
  const fileFor = (key: string) => `${sanitizeStorageKey(key)}.json`;

  return {
    users: new JsonFileRepository({
      resolvePath: (key) => inDataDir("users", fileFor(key)),
      resolveDirectory: () => inDataDir("users"),
    }),
    // 혼자 쓰는 로컬 모드의 기존 파일(.data/watched-anime.json)을 그대로 읽는다.
    watchedAnime: new JsonFileRepository({
      resolvePath: (key) =>
        key === SINGLETON_KEY
          ? inDataDir("watched-anime.json")
          : inDataDir("watched", fileFor(key)),
      resolveDirectory: () => inDataDir("watched"),
    }),
    youtubeCache: new JsonFileRepository({
      resolvePath: () => inDataDir("youtube-cache.json"),
      pretty: false,
      memoize: true,
    }),
    youtubeQuota: new JsonFileRepository({
      resolvePath: () => inDataDir("youtube-quota.json"),
    }),
    shares: new JsonFileRepository({
      resolvePath: (key) => inDataDir("shares", fileFor(key)),
      resolveDirectory: () => inDataDir("shares"),
      pretty: false,
    }),
  };
}

function createMemoryRepositories(): Repositories {
  return {
    users: new MemoryRepository(),
    watchedAnime: new MemoryRepository(),
    youtubeCache: new MemoryRepository(),
    youtubeQuota: new MemoryRepository(),
    shares: new MemoryRepository(),
  };
}

// 라우트별 번들과 개발 서버의 HMR이 모듈을 여러 번 평가해도 쓰기 큐는 하나여야 한다.
const globalStore = globalThis as typeof globalThis & {
  __anituneRepositories?: { driver: string; repositories: Repositories };
};

export function getRepositories(): Repositories {
  const driver = process.env.ANITUNE_STORAGE?.trim() || "json";
  const existing = globalStore.__anituneRepositories;
  if (existing?.driver === driver) return existing.repositories;

  let repositories: Repositories;
  if (driver === "json") repositories = createJsonRepositories();
  else if (driver === "memory") repositories = createMemoryRepositories();
  else {
    throw new Error(
      `ANITUNE_STORAGE="${driver}"는 지원하지 않습니다. json 또는 memory를 사용하세요.`
    );
  }
  globalStore.__anituneRepositories = { driver, repositories };
  return repositories;
}
