"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  Disc3,
  ExternalLink,
  Link2,
  Loader2,
  Play,
  Plus,
} from "lucide-react";
import { SetlistArcChart } from "@/components/SetlistArcChart";
import { TrackDetail } from "@/components/TrackDetail";
import type { GeneratedPlaylist } from "@/types/playlist";

interface SharedSetlistProps {
  shareId: string;
  playlist: GeneratedPlaylist;
  createdAt: string;
}

/** YouTube가 로그인 없이 여는 임시 재생목록 주소는 50곡까지 받는다. */
const MAX_QUEUE = 50;

export function SharedSetlist({
  shareId,
  playlist,
  createdAt,
}: SharedSetlistProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const { tracks } = playlist;
  const videoIds = tracks
    .map((track) => track.youtubeVideoId)
    .filter((id): id is string => Boolean(id))
    .slice(0, MAX_QUEUE);

  const openTrack = (trackId: string) => {
    setExpandedId(trackId);
    requestAnimationFrame(() => {
      document
        .getElementById(`shared-${trackId}`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  const handleImport = async () => {
    setImporting(true);
    setError(null);
    try {
      const res = await fetch(`/api/share/${shareId}/import`, {
        method: "POST",
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new Error(data.error || "셋리를 가져오지 못했습니다.");
      }
      // 이미 열어 둔 작업 화면이 있으면 라우터가 예전 상태를 되살리므로 새로 불러온다.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/");
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "셋리를 가져오지 못했습니다."
      );
      setImporting(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("브라우저가 복사를 막았습니다. 주소창의 주소를 복사해 주세요.");
    }
  };

  return (
    <article>
      <p className="text-[13px] tabular-nums text-muted">
        {tracks.length}곡,{" "}
        {new Date(createdAt).toLocaleDateString("ko-KR", {
          timeZone: "Asia/Seoul",
        })}
      </p>
      <h1 className="mt-1.5 text-[28px] font-bold leading-tight tracking-[-0.035em] text-ink sm:text-[40px]">
        {playlist.title}
      </h1>
      {playlist.curatorSummary && (
        <p className="mt-4 max-w-[62ch] text-[15px] leading-relaxed text-ink-soft">
          {playlist.curatorSummary}
        </p>
      )}

      <div className="mt-6 flex flex-wrap items-center gap-2">
        {videoIds.length > 0 && (
          <a
            href={`https://www.youtube.com/watch_videos?video_ids=${videoIds.join(",")}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-[2px] bg-accent px-4 py-2.5 text-[13px] font-semibold text-accent-contrast transition-opacity hover:opacity-85"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            YouTube에서{" "}
            {videoIds.length === tracks.length
              ? "이어 듣기"
              : `${videoIds.length}곡 이어 듣기`}
          </a>
        )}
        <button
          type="button"
          disabled={importing}
          onClick={() => void handleImport()}
          className={`inline-flex items-center gap-1.5 rounded-[2px] px-4 py-2.5 text-[13px] font-semibold transition disabled:opacity-50 ${
            videoIds.length > 0
              ? "border border-ink text-ink hover:bg-accent-soft"
              : "bg-accent text-accent-contrast hover:opacity-85"
          }`}
        >
          {importing ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
          가져와서 고치기
        </button>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-4 py-2.5 text-[13px] font-medium text-ink transition-colors hover:border-ink"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-pos" />
          ) : (
            <Link2 className="h-3.5 w-3.5" />
          )}
          {copied ? "복사됨" : "링크 복사"}
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-[13px] text-neg">
          {error}
        </p>
      )}

      <div className="mt-10">
        <SetlistArcChart
          tracks={tracks}
          selectedTrackId={expandedId}
          onSelectTrack={openTrack}
        />
      </div>

      <ol className="mt-10 border-t border-hairline">
        {tracks.map((track, i) => {
          const isExpanded = expandedId === track.id;
          const startsSection =
            Boolean(track.setlistSection) &&
            track.setlistSection !== tracks[i - 1]?.setlistSection;
          return (
            <li
              key={track.id}
              id={`shared-${track.id}`}
              className="border-b border-hairline"
            >
              {startsSection && (
                <h2 className="bg-sheet-muted px-3 py-2 text-[13px] font-semibold text-ink">
                  {track.setlistSection}
                </h2>
              )}
              <div className="flex items-center gap-3 px-1 py-3 sm:gap-4 sm:px-3">
                <span className="w-5 shrink-0 text-right text-[13px] tabular-nums text-subtle">
                  {i + 1}
                </span>
                {track.coverImage ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={track.coverImage}
                    alt=""
                    width={44}
                    height={60}
                    loading="lazy"
                    className="h-[60px] w-[44px] shrink-0 rounded-[2px] border border-hairline object-cover"
                  />
                ) : (
                  <span className="flex h-[60px] w-[44px] shrink-0 items-center justify-center rounded-[2px] border border-hairline bg-sheet-muted text-subtle">
                    <Disc3 className="h-4 w-4" />
                  </span>
                )}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => setExpandedId(isExpanded ? null : track.id)}
                  className="group flex min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                >
                  <span className="min-w-0 flex-1">
                    <span
                      lang="ja"
                      className="block text-[15px] font-semibold leading-snug tracking-[-0.01em] text-ink"
                    >
                      {track.title}
                    </span>
                    <span className="mt-0.5 block truncate text-[13px] text-muted">
                      <span lang="ja">{track.artist}</span>, {track.animeTitle}{" "}
                      {track.themeLabel}
                    </span>
                  </span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-subtle transition-transform group-hover:text-ink ${
                      isExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>
                <a
                  href={track.youtubeMusicUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`${track.title} YouTube Music에서 듣기`}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-[2px] border border-hairline-strong px-2.5 text-xs font-semibold text-ink transition-colors hover:border-ink sm:px-3"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">듣기</span>
                </a>
              </div>
              {isExpanded && (
                <TrackDetail
                  track={track}
                  tracks={tracks}
                  onSelectTrack={openTrack}
                />
              )}
            </li>
          );
        })}
      </ol>
    </article>
  );
}
