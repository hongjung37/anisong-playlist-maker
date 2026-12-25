import type {
  GeneratedPlaylist,
  StoredUserData,
  WatchedAnimeItem,
} from "@/types/playlist";

/**
 * 키 하나에 JSON 문서 하나를 두는 저장소.
 *
 * 도메인 모듈(profile-store, youtube-cache, …)은 이 인터페이스만 알고, 실제로
 * 파일에 쓰는지 DB에 쓰는지는 모른다. DB로 옮길 때 필요한 매핑은
 * docs/storage-and-migration.md 에 정리되어 있다.
 */
export interface DocumentRepository<T> {
  /** 문서가 없으면 null. 반환값은 공유될 수 있으므로 호출자가 수정하면 안 된다. */
  get(key: string): Promise<T | null>;
  /**
   * 같은 key에 대한 읽기-수정-쓰기를 직렬화한다.
   * mutator가 null을 반환하면 아무것도 쓰지 않는다. 최종 상태를 반환한다.
   */
  update(
    key: string,
    mutator: (current: T | null) => T | null | Promise<T | null>
  ): Promise<T | null>;
  /** 문서가 있어서 지웠으면 true. */
  delete(key: string): Promise<boolean>;
  listKeys(): Promise<string[]>;
  /** 지금 쓸 수 있는지 문서를 남기지 않고 확인한다. 쓸 수 없으면 던진다. */
  assertWritable(): Promise<void>;
}

export interface WatchedAnimeDocument {
  version: 1;
  updatedAt: string;
  items: WatchedAnimeItem[];
}

export interface YouTubeCacheEntry {
  videoId: string;
  candidateVideoIds: string[];
  title: string;
  /** 영상을 올린 채널. 검색으로 찾은 항목에만 있다. */
  channelTitle?: string;
  artist: string;
  updatedAt: string;
  isUserKnown?: boolean;
  knownByAccounts?: string[];
}

export interface YouTubeCacheDocument {
  version: 1;
  entries: Record<string, YouTubeCacheEntry>;
}

export interface YouTubeQuotaDocument {
  ptDate: string;
  usedUnits: number;
  exhausted: boolean;
  searchCalls: number;
  writeCalls: number;
  readCalls: number;
  cacheHits: number;
  updatedAt: string;
}

export interface ShareDocument {
  version: 1;
  id: string;
  createdAt: string;
  /** 같은 사람이 같은 내용을 다시 공유하면 같은 링크를 돌려주기 위한 해시. */
  contentHash: string;
  /** 링크를 지울 권한 확인용. 클라이언트로 내보내지 않는다. */
  ownerKey: string;
  playlist: GeneratedPlaylist;
}

export interface Repositories {
  users: DocumentRepository<StoredUserData>;
  watchedAnime: DocumentRepository<WatchedAnimeDocument>;
  youtubeCache: DocumentRepository<YouTubeCacheDocument>;
  youtubeQuota: DocumentRepository<YouTubeQuotaDocument>;
  shares: DocumentRepository<ShareDocument>;
}

/** 한 프로세스에 문서가 하나뿐인 저장소에서 쓰는 키. */
export const SINGLETON_KEY = "default";
