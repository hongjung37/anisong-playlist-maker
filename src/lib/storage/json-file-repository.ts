import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { DocumentRepository } from "@/lib/storage/types";

export function sanitizeStorageKey(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80);
}

/** 저장 파일을 읽을 수 없는 상태. 빈 데이터로 덮어쓰지 않도록 별도 타입으로 둔다. */
export class StorageReadError extends Error {
  constructor(filePath: string, cause: unknown) {
    super(`저장 파일을 읽지 못했습니다: ${path.basename(filePath)}`, { cause });
    this.name = "StorageReadError";
  }
}

const TRANSIENT_FS_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

function errorCode(err: unknown): string | undefined {
  return typeof err === "object" && err !== null && "code" in err
    ? String((err as { code: unknown }).code)
    : undefined;
}

/**
 * Windows에서는 다른 요청이 파일을 읽는 순간 rename/read가 EPERM·EBUSY로
 * 실패할 수 있다. 짧게 물러났다가 다시 시도한다.
 */
async function withTransientRetry<T>(fn: () => Promise<T>): Promise<T> {
  let delay = 15;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 5 || !TRANSIENT_FS_CODES.has(errorCode(err) ?? "")) {
        throw err;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay *= 2;
    }
  }
}

interface JsonFileRepositoryOptions {
  /** key → 절대 경로. DATA_DIR이 바뀔 수 있어 매 호출마다 계산한다. */
  resolvePath: (key: string) => string;
  /** listKeys에서 훑을 디렉터리. 단일 문서 저장소면 생략한다. */
  resolveDirectory?: () => string;
  /** 큰 문서는 공백 없이 저장한다. */
  pretty?: boolean;
  /** mtime·크기가 같으면 파싱 결과를 재사용한다. 큰 읽기 위주 문서에만 켠다. */
  memoize?: boolean;
}

export class JsonFileRepository<T> implements DocumentRepository<T> {
  private readonly chains = new Map<string, Promise<unknown>>();
  private readonly memo = new Map<
    string,
    { mtimeMs: number; size: number; value: T }
  >();

  constructor(private readonly options: JsonFileRepositoryOptions) {}

  async get(key: string): Promise<T | null> {
    const filePath = this.options.resolvePath(key);
    if (!this.options.memoize) return this.readFile(filePath);

    const stat = await fs.stat(filePath).catch((err) => {
      if (errorCode(err) === "ENOENT") return null;
      throw new StorageReadError(filePath, err);
    });
    if (!stat) return null;
    const cached = this.memo.get(filePath);
    if (
      cached &&
      cached.mtimeMs === stat.mtimeMs &&
      cached.size === stat.size
    ) {
      return cached.value;
    }
    const value = await this.readFile(filePath);
    if (value) {
      this.memo.set(filePath, {
        mtimeMs: stat.mtimeMs,
        size: stat.size,
        value,
      });
    }
    return value;
  }

  update(
    key: string,
    mutator: (current: T | null) => T | null | Promise<T | null>
  ): Promise<T | null> {
    const filePath = this.options.resolvePath(key);
    return this.enqueue(filePath, async () => {
      // 메모된 객체를 mutator가 고치지 않도록 항상 디스크에서 새로 읽는다.
      const current = await this.readFile(filePath);
      const next = await mutator(current);
      if (next === null) return current;
      await this.writeFile(filePath, next);
      return next;
    });
  }

  delete(key: string): Promise<boolean> {
    const filePath = this.options.resolvePath(key);
    return this.enqueue(filePath, async () => {
      try {
        await withTransientRetry(() => fs.unlink(filePath));
        this.memo.delete(filePath);
        return true;
      } catch (err) {
        if (errorCode(err) === "ENOENT") return false;
        throw err;
      }
    });
  }

  async listKeys(): Promise<string[]> {
    const directory = this.options.resolveDirectory?.();
    if (!directory) return [];
    try {
      const names = await fs.readdir(directory);
      return names
        .filter((name) => name.endsWith(".json"))
        .map((name) => name.slice(0, -".json".length));
    } catch (err) {
      if (errorCode(err) === "ENOENT") return [];
      throw err;
    }
  }

  async assertWritable(): Promise<void> {
    // 읽기 전용 파일 시스템이나 가득 찬 디스크는 실제로 써 봐야 드러난다.
    const probe = this.options.resolvePath(
      `write-probe-${crypto.randomBytes(4).toString("hex")}`
    );
    const tmpPath = `${probe}.tmp`;
    await fs.mkdir(path.dirname(tmpPath), { recursive: true });
    try {
      await fs.writeFile(tmpPath, "ok", "utf8");
    } finally {
      await withTransientRetry(() => fs.unlink(tmpPath)).catch(() => undefined);
    }
  }

  private enqueue<R>(filePath: string, fn: () => Promise<R>): Promise<R> {
    const prev = this.chains.get(filePath) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const settled = next.then(
      () => undefined,
      () => undefined
    );
    this.chains.set(filePath, settled);
    void settled.then(() => {
      if (this.chains.get(filePath) === settled) this.chains.delete(filePath);
    });
    return next;
  }

  private async readFile(filePath: string): Promise<T | null> {
    let raw: string;
    try {
      raw = await withTransientRetry(() => fs.readFile(filePath, "utf8"));
    } catch (err) {
      if (errorCode(err) === "ENOENT") return null;
      throw new StorageReadError(filePath, err);
    }
    try {
      return JSON.parse(raw) as T;
    } catch (err) {
      // 깨진 파일을 "데이터 없음"으로 취급하면 다음 쓰기가 원본을 지워 버린다.
      // 원본은 옆에 보관하고 새로 시작한다.
      const backup = `${filePath}.corrupt-${Date.now()}`;
      try {
        await fs.rename(filePath, backup);
        console.error(
          `[storage] ${path.basename(filePath)} 파싱 실패 — ${path.basename(backup)}로 보관했습니다.`
        );
        return null;
      } catch {
        throw new StorageReadError(filePath, err);
      }
    }
  }

  private async writeFile(filePath: string, value: T): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      await fs.writeFile(
        tmpPath,
        this.options.pretty === false
          ? JSON.stringify(value)
          : JSON.stringify(value, null, 2),
        "utf8"
      );
      await withTransientRetry(() => fs.rename(tmpPath, filePath));
    } catch (err) {
      await fs.unlink(tmpPath).catch(() => undefined);
      throw err;
    }
    this.memo.delete(filePath);
  }
}
