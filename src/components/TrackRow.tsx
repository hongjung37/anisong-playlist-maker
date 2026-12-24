"use client";

import Image from "next/image";
import { useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookmarkCheck,
  BookmarkPlus,
  Disc3,
  ExternalLink,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { TrackDetail } from "@/components/TrackDetail";
import {
  buildTrackSpinoffRequest,
  type TrackSpinoffMode,
} from "@/lib/spinoff-tournament";
import type { PlaylistGenerateRequest, PlaylistTrack } from "@/types/playlist";

const QUICK_REROLL_HINTS = [
  "더 빠른 템포로",
  "더 잔잔하게",
  "같은 작품 다른 곡",
  "더 마이너한 곡으로",
];

interface TrackRowProps {
  track: PlaylistTrack;
  idx: number;
  tracks: PlaylistTrack[];
  isSelected: boolean;
  isExpanded: boolean;
  onToggleExpanded: () => void;
  onSelectConnected: (trackId: string) => void;
  isCurrent: boolean;
  isPlaying: boolean;
  playableOnWeb: boolean;
  showSpotify: boolean;
  isFiltered: boolean;
  showSectionHeader: boolean;
  isRerolling: boolean;
  isTogglingKnown: boolean;
  isMenuOpen: boolean;
  isSpinoffOpen: boolean;
  isDragTarget: boolean;
  isDragging: boolean;
  extending: boolean;
  hasSpinoffHandler: boolean;
  onDragStart: (e: React.DragEvent) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => void;
  onDragEnd: () => void;
  onPlayOrToggle: () => void;
  onReroll: (hint?: string) => void;
  onToggleKnown: () => void;
  onToggleMenu: () => void;
  onCloseMenu: () => void;
  onToggleSpinoff: () => void;
  onCloseSpinoff: () => void;
  onGenerateSpinoff?: (req: PlaylistGenerateRequest) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
}

export function TrackRow({
  track,
  idx,
  tracks,
  isSelected,
  isExpanded,
  onToggleExpanded,
  onSelectConnected,
  isCurrent,
  isPlaying,
  playableOnWeb,
  showSpotify,
  isFiltered,
  showSectionHeader,
  isRerolling,
  isTogglingKnown,
  isMenuOpen,
  isSpinoffOpen,
  isDragTarget,
  isDragging,
  extending,
  hasSpinoffHandler,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onPlayOrToggle,
  onReroll,
  onToggleKnown,
  onToggleMenu,
  onCloseMenu,
  onToggleSpinoff,
  onCloseSpinoff,
  onGenerateSpinoff,
  onMove,
  onRemove,
}: TrackRowProps) {
  const [rerollHintOpen, setRerollHintOpen] = useState(false);
  const [customHint, setCustomHint] = useState("");

  return (
    <li
      id={`track-row-${track.id}`}
      tabIndex={-1}
      aria-current={isCurrent ? "true" : undefined}
      draggable={!isFiltered}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
      className={`group scroll-my-24 outline-none transition-colors ${
        isCurrent ? "bg-accent-soft" : "hover:bg-accent-soft/50"
      } ${isSelected ? "shadow-[inset_2px_0_0_var(--ink)]" : ""} ${isDragTarget ? "border-t-2 border-t-ink" : ""} ${
        isDragging ? "opacity-50" : ""
      }`}
    >
      {showSectionHeader && (
        <h3 className="bg-sheet-muted px-3 py-2 text-[13px] font-semibold text-ink">
          {track.setlistSection}
        </h3>
      )}

      <div className="flex items-start gap-3 px-2 py-4 sm:items-center sm:gap-4 sm:px-3">
        {/* Grip (hover) + Index */}
        <div className="flex shrink-0 items-center gap-1 pt-1 sm:pt-0">
          {!isFiltered && (
            <span
              className="hidden cursor-grab text-subtle opacity-0 transition group-hover:opacity-70 hover:!opacity-100 active:cursor-grabbing sm:inline-flex"
              title="드래그해서 순서 이동"
            >
              <GripVertical className="h-3.5 w-3.5" />
            </span>
          )}
          <span
            className={`w-6 text-right text-xs tabular-nums ${
              isCurrent ? "font-bold text-ink" : "font-medium text-subtle"
            }`}
          >
            {idx + 1}
          </span>
        </div>

        {/* Cover Thumbnail */}
        {track.coverImage ? (
          <Image
            src={track.coverImage}
            alt={track.animeTitle}
            width={44}
            height={60}
            unoptimized
            className="h-[60px] w-[44px] shrink-0 rounded-[2px] border border-hairline object-cover"
          />
        ) : (
          <div className="flex h-[60px] w-[44px] shrink-0 items-center justify-center rounded-[2px] border border-hairline bg-sheet-muted text-subtle">
            <Disc3 className="h-4 w-4" />
          </div>
        )}

        {/* Main Track Typography */}
        <button
          type="button"
          onClick={onToggleExpanded}
          aria-expanded={isExpanded}
          aria-controls={`track-detail-${track.id}`}
          className="min-w-0 flex-1 cursor-pointer rounded-[2px] text-left"
        >
          <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span
              lang="ja"
              className="text-[15px] font-semibold tracking-[-0.01em] text-ink"
            >
              {track.title}
            </span>
            {track.titleRomaji && track.titleRomaji !== track.title && (
              <span className="hidden text-xs text-subtle md:inline">
                {track.titleRomaji}
              </span>
            )}
            <span lang="ja" className="text-[13px] text-muted">
              {track.artist}
            </span>
            {track.needsCheck && (
              <span
                className="inline-flex items-center gap-1 text-xs font-medium text-warn"
                title="이 곡명으로 맞는 영상을 찾지 못했습니다. AI가 제목을 잘못 적었을 수 있습니다."
              >
                <AlertTriangle className="h-3 w-3" />
                곡명 확인 필요
              </span>
            )}
            {track.inUserLibrary && (
              <span
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-pos"
                title="내 아는 곡에 등록됨"
              >
                <BookmarkCheck className="h-3 w-3" />
                아는 곡
              </span>
            )}
          </span>

          <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <span className="font-medium text-ink-soft">
              {track.animeTitle}
            </span>
            <span
              className={`rounded-[2px] border px-1.5 py-px text-[11px] ${
                track.themeType === "OP"
                  ? "border-accent-border bg-accent-soft font-semibold text-ink"
                  : "border-hairline text-muted"
              }`}
            >
              {track.themeLabel}
            </span>
            {track.year && (
              <span className="hidden tabular-nums text-subtle sm:inline">
                {track.year}
              </span>
            )}
            <span className="hidden text-subtle sm:inline">
              {track.bpmVibe}
            </span>
          </span>

          {!isExpanded && (
            <span className="mt-1.5 line-clamp-1 max-w-[78ch] text-[13px] text-muted">
              {track.reason}
            </span>
          )}
        </button>

        {/* Right Actions: Play/Pause + Hover Reroll + Overflow Menu */}
        <div
          className="relative flex shrink-0 items-center gap-1"
          data-menu
          data-track-menu
        >
          {playableOnWeb && (
            <button
              type="button"
              onClick={onPlayOrToggle}
              aria-label={
                isCurrent && isPlaying
                  ? `${track.title} 일시정지`
                  : `${track.title} 재생`
              }
              className={`inline-flex h-8 items-center gap-1 rounded-[2px] px-2.5 text-xs font-semibold transition ${
                isCurrent
                  ? "bg-accent text-accent-contrast"
                  : "border border-hairline text-ink hover:border-ink hover:bg-accent hover:text-accent-contrast"
              }`}
            >
              {isCurrent && isPlaying ? (
                <>
                  <Pause className="h-3 w-3 fill-current" />
                  <span className="hidden sm:inline">일시정지</span>
                </>
              ) : (
                <>
                  <Play className="h-3 w-3 fill-current" />
                  <span className="hidden sm:inline">재생</span>
                </>
              )}
            </button>
          )}

          {!playableOnWeb && (
            <a
              href={track.youtubeMusicUrl}
              target="_blank"
              rel="noreferrer"
              aria-label={`${track.title} YouTube Music에서 듣기`}
              className="inline-flex h-8 items-center gap-1 rounded-[2px] border border-hairline px-2.5 text-xs font-semibold text-ink transition-colors hover:border-ink"
            >
              <ExternalLink className="h-3 w-3" />
              <span className="hidden sm:inline">듣기</span>
            </a>
          )}

          <button
            type="button"
            disabled={isRerolling || extending}
            onClick={() => onReroll()}
            title="다른 곡으로 교체 (R)"
            aria-label={`${track.title} 교체`}
            className={`hidden h-8 w-8 items-center justify-center rounded-[2px] text-subtle transition hover:bg-accent-soft hover:text-ink group-hover:opacity-100 focus-visible:opacity-100 sm:inline-flex ${
              isRerolling ? "opacity-100" : "opacity-0"
            }`}
          >
            {isRerolling ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin opacity-100" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={onToggleMenu}
            aria-label="트랙 더보기"
            aria-expanded={isMenuOpen}
            className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] text-muted transition hover:bg-accent-soft hover:text-ink"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {isMenuOpen && (
            <div className="ed-fade-in absolute right-0 top-[calc(100%+4px)] z-30 w-52 rounded-[2px] border border-hairline bg-sheet py-1 text-xs shadow-[var(--shadow-pop)]">
              <button
                type="button"
                disabled={isRerolling || extending}
                onClick={() => onReroll()}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink disabled:opacity-45"
              >
                <RefreshCw className="h-3.5 w-3.5 text-muted" />
                다른 곡으로 바로 교체
              </button>

              <button
                type="button"
                disabled={isRerolling || extending}
                onClick={() => {
                  onCloseMenu();
                  setRerollHintOpen(true);
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink disabled:opacity-45"
              >
                <RefreshCw className="h-3.5 w-3.5 text-muted" />
                힌트 주고 교체…
              </button>

              {hasSpinoffHandler && (
                <button
                  type="button"
                  onClick={() => {
                    onCloseMenu();
                    onToggleSpinoff();
                  }}
                  className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink"
                >
                  <Sparkles className="h-3.5 w-3.5 text-muted" />이 곡 결로 파생
                  셋리
                </button>
              )}

              <button
                type="button"
                disabled={isTogglingKnown}
                onClick={() => {
                  onCloseMenu();
                  onToggleKnown();
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink disabled:opacity-45"
              >
                {track.inUserLibrary ? (
                  <>
                    <BookmarkCheck className="h-3.5 w-3.5 text-pos" />
                    아는 곡 해제
                  </>
                ) : (
                  <>
                    <BookmarkPlus className="h-3.5 w-3.5 text-muted" />
                    아는 곡으로 등록
                  </>
                )}
              </button>

              <div className="my-1 h-px bg-hairline" />

              <a
                href={track.youtubeMusicUrl}
                target="_blank"
                rel="noreferrer"
                onClick={onCloseMenu}
                className="flex w-full items-center justify-between px-3.5 py-2 text-ink-soft hover:bg-accent-soft hover:text-ink"
              >
                <span>YT Music 열기</span>
                <ExternalLink className="h-3 w-3 text-subtle" />
              </a>

              {showSpotify && (
                <a
                  href={track.spotifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={onCloseMenu}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-ink-soft hover:bg-accent-soft hover:text-ink"
                >
                  <span>Spotify 열기</span>
                  <ExternalLink className="h-3 w-3 text-subtle" />
                </a>
              )}

              {!isFiltered && (
                <>
                  <div className="my-1 h-px bg-hairline" />
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => {
                      onMove(-1);
                      onCloseMenu();
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink disabled:opacity-35"
                  >
                    <ArrowUp className="h-3.5 w-3.5 text-muted" />
                    위로 이동
                  </button>
                  <button
                    type="button"
                    disabled={idx === tracks.length - 1}
                    onClick={() => {
                      onMove(1);
                      onCloseMenu();
                    }}
                    className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-ink-soft hover:bg-accent-soft hover:text-ink disabled:opacity-35"
                  >
                    <ArrowDown className="h-3.5 w-3.5 text-muted" />
                    아래로 이동
                  </button>
                </>
              )}

              <div className="my-1 h-px bg-hairline" />

              <button
                type="button"
                onClick={() => {
                  onCloseMenu();
                  onRemove();
                }}
                className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-neg hover:bg-neg-soft"
              >
                <Trash2 className="h-3.5 w-3.5" />
                트랙 삭제
              </button>
            </div>
          )}
        </div>
      </div>

      {isExpanded && (
        <div id={`track-detail-${track.id}`} className="ed-fade-in">
          <TrackDetail
            track={track}
            tracks={tracks}
            onSelectTrack={onSelectConnected}
          />
        </div>
      )}

      {/* Inline Reroll Hint Panel */}
      {rerollHintOpen && (
        <div className="border-t border-hairline bg-sheet-muted px-4 py-3 sm:px-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink">
              「{track.title}」 교체 방향
            </span>
            <button
              type="button"
              onClick={() => setRerollHintOpen(false)}
              className="rounded-full p-1 text-muted hover:text-ink"
              aria-label="교체 힌트 닫기"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {QUICK_REROLL_HINTS.map((hint) => (
              <button
                key={hint}
                type="button"
                onClick={() => {
                  setRerollHintOpen(false);
                  onReroll(hint);
                }}
                className="rounded-[2px] border border-hairline bg-paper px-2.5 py-1 text-xs font-medium text-ink-soft transition hover:border-ink hover:text-ink"
              >
                {hint}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = customHint.trim();
              setRerollHintOpen(false);
              setCustomHint("");
              onReroll(trimmed || undefined);
            }}
            className="flex gap-1.5"
          >
            <input
              type="text"
              value={customHint}
              onChange={(e) => setCustomHint(e.target.value)}
              maxLength={300}
              placeholder="직접 요청 (예: 여성 보컬 밴드곡으로)"
              className="min-w-0 flex-1 rounded-[2px] border border-hairline bg-paper px-2.5 py-1.5 text-xs text-ink placeholder:text-subtle focus:border-ink focus:outline-none"
            />
            <button
              type="submit"
              className="shrink-0 rounded-[2px] bg-accent px-3 py-1.5 text-xs font-semibold text-accent-contrast transition hover:opacity-85"
            >
              교체
            </button>
          </form>
        </div>
      )}

      {/* Inline Spinoff Selector */}
      {isSpinoffOpen && onGenerateSpinoff && (
        <div className="border-t border-hairline bg-sheet-muted px-4 py-3 sm:px-5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink">
              <Sparkles className="h-3.5 w-3.5 text-muted" />「{track.title}」
              결로 새 셋리 파생 생성
            </span>
            <button
              type="button"
              onClick={onCloseSpinoff}
              className="rounded-full p-1 text-muted hover:text-ink"
              aria-label="파생 셋리 메뉴 닫기"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {(
              [
                {
                  mode: "lineage" as TrackSpinoffMode,
                  title: "작곡가 · 밴드 계보",
                  desc: `${track.artist} 계보와 편곡 문법`,
                },
                {
                  mode: "sonic_clone" as TrackSpinoffMode,
                  title: "BPM · 사운드 질감 클론",
                  desc: `${track.bpmVibe} 텐션 복제`,
                },
                {
                  mode: "anime_deep_dive" as TrackSpinoffMode,
                  title: "이 작품 전곡 털기",
                  desc: `${track.animeTitle} OP·ED·OST 스페셜`,
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.mode}
                type="button"
                onClick={() => {
                  onCloseSpinoff();
                  onGenerateSpinoff(buildTrackSpinoffRequest(track, opt.mode));
                }}
                className="rounded-[2px] border border-hairline bg-paper px-3 py-2.5 text-left transition hover:border-ink hover:bg-accent-soft"
              >
                <div className="text-xs font-semibold text-ink">
                  {opt.title}
                </div>
                <div className="mt-0.5 truncate text-xs text-muted">
                  {opt.desc}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </li>
  );
}
