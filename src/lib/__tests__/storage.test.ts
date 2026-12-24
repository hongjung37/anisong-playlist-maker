import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as healthCheck } from "@/app/api/health/route";
import { getRepositories } from "@/lib/storage";
import {
  JsonFileRepository,
  StorageReadError,
} from "@/lib/storage/json-file-repository";
import { MemoryRepository } from "@/lib/storage/memory-repository";
import type { DocumentRepository } from "@/lib/storage/types";

vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  connection: async () => undefined,
}));

interface Counter {
  count: number;
}

let dir = "";
beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "anitune-storage-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

const fileRepository = (options: { memoize?: boolean } = {}) =>
  new JsonFileRepository<Counter>({
    resolvePath: (key) => path.join(dir, `${key}.json`),
    resolveDirectory: () => dir,
    ...options,
  });

// DB 구현을 추가하면 이 표에 한 줄을 더해 같은 계약을 지키는지 확인한다.
const implementations: Array<[string, () => DocumentRepository<Counter>]> = [
  ["json file", () => fileRepository()],
  ["json file (memoized)", () => fileRepository({ memoize: true })],
  ["memory", () => new MemoryRepository<Counter>()],
];

describe.each(implementations)(
  "DocumentRepository contract: %s",
  (_, create) => {
    it("creates, reads, lists and deletes documents", async () => {
      const repo = create();
      expect(await repo.get("a")).toBeNull();
      expect(await repo.listKeys()).toEqual([]);
      await repo.update("a", () => ({ count: 1 }));
      expect(await repo.get("a")).toEqual({ count: 1 });
      expect(await repo.listKeys()).toEqual(["a"]);
      expect(await repo.delete("a")).toBe(true);
      expect(await repo.delete("a")).toBe(false);
      expect(await repo.get("a")).toBeNull();
    });

    it("probes writability without leaving a document", async () => {
      const repo = create();
      await repo.assertWritable();
      expect(await repo.listKeys()).toEqual([]);
    });

    it("does not lose concurrent updates to one key", async () => {
      const repo = create();
      await Promise.all(
        Array.from({ length: 25 }, () =>
          repo.update("a", (current) => ({ count: (current?.count ?? 0) + 1 }))
        )
      );
      expect(await repo.get("a")).toEqual({ count: 25 });
    });

    it("skips the write when the mutator returns null", async () => {
      const repo = create();
      expect(await repo.update("a", () => null)).toBeNull();
      expect(await repo.get("a")).toBeNull();
    });

    it("keeps the queue alive and the document intact after a failed mutation", async () => {
      const repo = create();
      await repo.update("a", () => ({ count: 1 }));
      await expect(
        repo.update("a", (current) => {
          if (current) current.count = 99;
          throw new Error("boom");
        })
      ).rejects.toThrow("boom");
      expect(await repo.get("a")).toEqual({ count: 1 });
      await repo.update("a", (c) => ({ count: (c?.count ?? 0) + 1 }));
      expect(await repo.get("a")).toEqual({ count: 2 });
    });
  }
);

describe("JsonFileRepository", () => {
  it("sets a corrupt file aside instead of overwriting it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await fs.writeFile(path.join(dir, "a.json"), '{"count": 41');
    const repo = fileRepository();
    await repo.update("a", (c) => ({ count: (c?.count ?? 0) + 1 }));

    expect(await repo.get("a")).toEqual({ count: 1 });
    const backup = (await fs.readdir(dir)).find((n) => n.includes(".corrupt-"));
    expect(await fs.readFile(path.join(dir, backup!), "utf8")).toBe(
      '{"count": 41'
    );
  });

  it("reports an unreadable path rather than treating it as empty", async () => {
    await fs.mkdir(path.join(dir, "a.json"));
    await expect(fileRepository().get("a")).rejects.toBeInstanceOf(
      StorageReadError
    );
  });

  it("picks up changes made outside the process when memoized", async () => {
    const repo = fileRepository({ memoize: true });
    await repo.update("a", () => ({ count: 1 }));
    expect(await repo.get("a")).toEqual({ count: 1 });
    await fs.writeFile(path.join(dir, "a.json"), '{"count": 12345}');
    expect(await repo.get("a")).toEqual({ count: 12345 });
  });

  it("leaves no temporary files behind", async () => {
    const repo = fileRepository();
    await repo.update("a", () => ({ count: 1 }));
    expect(await fs.readdir(dir)).toEqual(["a.json"]);
  });
});

describe("getRepositories", () => {
  it("honors ANITUNE_DATA_DIR and keeps the existing file layout", async () => {
    vi.stubEnv("ANITUNE_DATA_DIR", dir);
    await getRepositories().watchedAnime.update("default", () => ({
      version: 1,
      updatedAt: "",
      items: [],
    }));
    await getRepositories().watchedAnime.update("anon_x", () => ({
      version: 1,
      updatedAt: "",
      items: [],
    }));
    expect((await fs.readdir(dir)).sort()).toEqual([
      "watched",
      "watched-anime.json",
    ]);
  });

  it("rejects an unknown driver by name", () => {
    vi.stubEnv("ANITUNE_STORAGE", "redis");
    expect(() => getRepositories()).toThrow(/redis/);
  });
});

describe("read-only storage", () => {
  it("is reported even though nothing needs saving", async () => {
    const repo = fileRepository();
    const readOnly = Object.assign(new Error("read-only"), { code: "EROFS" });
    vi.spyOn(fs, "writeFile").mockRejectedValue(readOnly);
    await expect(repo.update("a", () => null)).resolves.toBeNull();
    await expect(repo.assertWritable()).rejects.toThrow("read-only");
  });

  it("turns the health check red", async () => {
    vi.stubEnv("ANITUNE_DATA_DIR", dir);
    expect((await healthCheck()).status).toBe(200);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(fs, "writeFile").mockRejectedValue(new Error("read-only"));
    const response = await healthCheck();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      ok: false,
      storage: "error",
    });
  });
});
