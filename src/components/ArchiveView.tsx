"use client";

import { useState } from "react";
import {
  Bookmark,
  History,
  Info,
  Pin,
  Plus,
  RotateCw,
  Search,
  Trash2,
} from "lucide-react";
import { MiniArc } from "@/components/MiniArc";
import type {
  AuthStatus,
  CustomPreset,
  GeneratedPlaylist,
  PlaylistGenerateRequest,
  PlaylistHistoryEntry,
} from "@/types/playlist";

interface ArchiveViewProps {
  playlist: GeneratedPlaylist | null;
  playlistHistory: PlaylistHistoryEntry[];
  customPresets: CustomPreset[];
  authStatus: AuthStatus | null;
  hasOtherAccountData: boolean;
  hasPlaylistOrLoading: boolean;
  onOpenHistoryPlaylist: (playlist: GeneratedPlaylist) => void;
  onTogglePinEntry: (entryId: string) => void;
  onDeleteHistoryEntry: (entryId: string) => void;
  onRegenerateFromRequest: (req: PlaylistGenerateRequest) => void;
  onApplyPreset: (preset: CustomPreset) => void;
  onDeletePreset: (presetId: string) => void;
  onGoCreate: () => void;
}

export function ArchiveView({
  playlist,
  playlistHistory,
  customPresets,
  authStatus,
  hasOtherAccountData,
  onOpenHistoryPlaylist,
  onTogglePinEntry,
  onDeleteHistoryEntry,
  onRegenerateFromRequest,
  onApplyPreset,
  onDeletePreset,
  onGoCreate,
}: ArchiveViewProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [pinnedOnly, setPinnedOnly] = useState(false);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const pinnedCount = playlistHistory.filter((e) => e.pinned).length;

  const filteredHistory = [...playlistHistory]
    .sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return b.createdAt.localeCompare(a.createdAt);
    })
    .filter((entry) => {
      if (pinnedOnly && !entry.pinned) return false;
      if (!normalizedQuery) return true;
      return (
        entry.title.toLowerCase().includes(normalizedQuery) ||
        entry.playlist.description.toLowerCase().includes(normalizedQuery) ||
        entry.playlist.tracks.some(
          (t) =>
            t.title.toLowerCase().includes(normalizedQuery) ||
            t.artist.toLowerCase().includes(normalizedQuery) ||
            t.animeTitle.toLowerCase().includes(normalizedQuery)
        )
      );
    });

  return (
    <div className="space-y-10">
      {/* Gentle hint when logged out and account-scoped history exists */}
      {hasOtherAccountData && !authStatus?.youtubeConnected && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-accent-border bg-accent-soft px-4 py-3 text-xs text-ink">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 shrink-0 text-ink" />
            <span>
              저장된 계정 데이터가 있습니다. YouTube 계정을 연결하면 이전
              보관함과 취향 DNA를 바로 불러올 수 있습니다.
            </span>
          </div>
          {authStatus?.youtubeConfigured && (
            <a
              href="/api/auth/youtube/login"
              className="shrink-0 rounded-[2px] bg-accent px-3 py-1.5 text-xs font-semibold text-accent-contrast transition hover:opacity-85"
            >
              YouTube 연결
            </a>
          )}
        </div>
      )}

      {/* History Section */}
      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-hairline pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-[-0.02em] text-ink">
              <History className="h-4 w-4 text-muted" />
              최근 생성 셋리
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              최근 50개까지 보관합니다. 고정한 셋리는 지워지지 않습니다.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {playlistHistory.length > 0 && (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
                  <input
                    id="archive-search-input"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="셋리 · 곡 · 작품 검색"
                    className="w-44 rounded-[2px] border border-hairline bg-paper py-1 pl-8 pr-2.5 text-xs text-ink placeholder:text-subtle focus:border-ink focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  aria-pressed={pinnedOnly}
                  onClick={() => setPinnedOnly((prev) => !prev)}
                  className={`inline-flex items-center gap-1 rounded-[2px] border px-2.5 py-1 text-xs font-medium tabular-nums transition ${
                    pinnedOnly
                      ? "border-accent bg-accent text-accent-contrast"
                      : "border-hairline text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  <Pin className="h-3 w-3" />
                  고정됨 ({pinnedCount})
                </button>
              </>
            )}
            <span className="text-xs tabular-nums text-subtle">
              {filteredHistory.length}개
            </span>
          </div>
        </div>

        {playlistHistory.length === 0 ? (
          <div className="border-b border-hairline py-12 text-center">
            <p className="text-sm text-muted">아직 생성된 셋리가 없습니다.</p>
            <button
              type="button"
              onClick={onGoCreate}
              className="mt-4 inline-flex items-center gap-1 rounded-[2px] bg-accent px-4 py-2 text-xs font-semibold text-accent-contrast transition hover:opacity-85"
            >
              <Plus className="h-3.5 w-3.5" /> 첫 셋리 만들기
            </button>
          </div>
        ) : filteredHistory.length === 0 ? (
          <div className="border-b border-hairline py-10 text-center text-xs text-muted">
            검색 조건에 맞는 셋리가 없습니다.{" "}
            <button
              type="button"
              onClick={() => {
                setSearchQuery("");
                setPinnedOnly(false);
              }}
              className="font-semibold text-ink underline underline-offset-4"
            >
              필터 초기화
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-hairline">
            {filteredHistory.map((entry) => {
              const isActive =
                playlist?.title === entry.title &&
                playlist.tracks[0]?.id === entry.playlist.tracks[0]?.id;
              return (
                <li
                  key={entry.id}
                  className="group flex items-center justify-between gap-3 py-3.5 transition hover:bg-accent-soft/60"
                >
                  <button
                    type="button"
                    onClick={() => onOpenHistoryPlaylist(entry.playlist)}
                    className="flex min-w-0 flex-1 items-center gap-4 px-2 text-left"
                  >
                    <MiniArc
                      tracks={entry.playlist.tracks}
                      className="h-10 w-20 shrink-0 sm:w-28"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {entry.pinned && (
                          <Pin
                            className="h-3 w-3 shrink-0 text-ink"
                            aria-label="고정된 셋리"
                          />
                        )}
                        <span className="truncate text-sm font-semibold text-ink">
                          {entry.title}
                        </span>
                        {isActive && (
                          <span className="shrink-0 rounded-[2px] border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                            현재 열림
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted">
                        {entry.playlist.description}
                      </div>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2 px-2">
                    <span className="hidden text-xs tabular-nums text-muted sm:inline">
                      {entry.trackCount}곡
                    </span>
                    <span className="hidden text-xs tabular-nums text-subtle md:inline">
                      {new Date(entry.createdAt).toLocaleDateString("ko-KR")}
                    </span>

                    {entry.request && (
                      <button
                        type="button"
                        onClick={() =>
                          onRegenerateFromRequest({
                            ...entry.request!,
                            tasteProfile: undefined,
                          })
                        }
                        title="이 셋리를 만든 조건으로 다시 뽑기"
                        className="hidden items-center gap-1 rounded-[2px] border border-hairline px-2 py-1 text-xs font-medium text-muted opacity-0 transition hover:border-ink hover:text-ink group-hover:opacity-100 sm:inline-flex"
                      >
                        <RotateCw className="h-3 w-3" />
                        다시 뽑기
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onTogglePinEntry(entry.id)}
                      aria-label={entry.pinned ? "고정 해제" : "상단 고정"}
                      title={entry.pinned ? "고정 해제" : "상단 고정"}
                      className={`rounded-[2px] p-1.5 transition ${
                        entry.pinned
                          ? "text-ink hover:bg-accent-soft"
                          : "text-subtle opacity-60 hover:bg-accent-soft hover:text-ink group-hover:opacity-100"
                      }`}
                    >
                      <Pin className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteHistoryEntry(entry.id)}
                      className="rounded-[2px] p-1.5 text-subtle opacity-60 transition hover:bg-neg-soft hover:text-neg group-hover:opacity-100"
                      aria-label={`${entry.title} 이력 삭제`}
                      title="이력 삭제"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Custom Presets Section */}
      <section>
        <div className="mb-4 flex items-end justify-between border-b border-hairline pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold tracking-[-0.02em] text-ink">
              <Bookmark className="h-4 w-4 text-muted" />
              저장한 커스텀 프리셋
            </h2>
            <p className="mt-0.5 text-xs text-muted">
              프리셋을 선택하면 조건 빌더에 해당 설정을 바로 채웁니다.
            </p>
          </div>
          <span className="text-xs tabular-nums text-subtle">
            {customPresets.length}개
          </span>
        </div>

        {customPresets.length === 0 ? (
          <p className="py-8 text-center text-xs text-muted">
            조건 빌더에서 &lsquo;조건 저장&rsquo;을 눌러 나만의 프리셋을 보관할
            수 있습니다.
          </p>
        ) : (
          <ul className="divide-y divide-hairline">
            {customPresets.map((preset) => (
              <li
                key={preset.id}
                className="group flex items-center justify-between gap-4 py-3.5 transition hover:bg-accent-soft/60"
              >
                <button
                  type="button"
                  onClick={() => onApplyPreset(preset)}
                  className="min-w-0 flex-1 px-2 text-left"
                >
                  <div className="text-sm font-semibold text-ink">
                    {preset.label}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-muted">
                    {preset.data.seeds.length > 0
                      ? preset.data.seeds.join(", ")
                      : "자유 시드"}
                    {" · "}
                    {preset.data.trackCount}곡
                  </div>
                </button>

                <div className="flex shrink-0 items-center gap-3 px-2">
                  <span className="hidden text-xs tabular-nums text-subtle sm:inline">
                    {new Date(preset.createdAt).toLocaleDateString("ko-KR")}
                  </span>
                  <button
                    type="button"
                    onClick={() => onDeletePreset(preset.id)}
                    className="rounded-[2px] p-1.5 text-subtle opacity-60 transition hover:bg-neg-soft hover:text-neg group-hover:opacity-100"
                    aria-label={`${preset.label} 삭제`}
                    title="프리셋 삭제"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
