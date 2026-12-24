import type { DocumentRepository } from "@/lib/storage/types";

/**
 * 디스크에 쓸 수 없는 환경(읽기 전용 파일 시스템의 데모 등)과 테스트용 구현.
 * 프로세스가 끝나면 데이터도 사라진다.
 */
export class MemoryRepository<T> implements DocumentRepository<T> {
  private readonly documents = new Map<string, string>();
  private readonly chains = new Map<string, Promise<unknown>>();

  async get(key: string): Promise<T | null> {
    const raw = this.documents.get(key);
    return raw === undefined ? null : (JSON.parse(raw) as T);
  }

  update(
    key: string,
    mutator: (current: T | null) => T | null | Promise<T | null>
  ): Promise<T | null> {
    const run = async () => {
      const current = await this.get(key);
      const next = await mutator(current);
      if (next === null) return current;
      this.documents.set(key, JSON.stringify(next));
      return next;
    };
    const prev = this.chains.get(key) ?? Promise.resolve();
    const result = prev.then(run, run);
    this.chains.set(
      key,
      result.then(
        () => undefined,
        () => undefined
      )
    );
    return result;
  }

  async delete(key: string): Promise<boolean> {
    return this.documents.delete(key);
  }

  async listKeys(): Promise<string[]> {
    return Array.from(this.documents.keys());
  }

  async assertWritable(): Promise<void> {}
}
