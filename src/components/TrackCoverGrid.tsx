"use client";

import Image from "next/image";
import { Disc3, ExternalLink, Pause, Play } from "lucide-react";
import type { PlaylistTrack } from "@/types/playlist";

interface TrackCoverGridProps {
  entries: Array<{ track: PlaylistTrack; index: number }>;
  effectiveActiveTrackId: string | null;
  isPlaying: boolean;
  canResolveYouTube: boolean;
  onPlayOrToggle: (trackId: string, isCurrent: boolean) => void;
}

export function TrackCoverGrid({
  entries,
  effectiveActiveTrackId,
  isPlaying,
  canResolveYouTube,
  onPlayOrToggle,
}: TrackCoverGridProps) {
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-6 pt-5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
      {entries.map(({ track, index: idx }) => {
        const isCurrent = effectiveActiveTrackId === track.id;
        const playableOnWeb = Boolean(track.youtubeVideoId || canResolveYouTube);
        return (
          <article key={track.id} className="group flex flex-col">
            <div className="relative aspect-[3/4] w-full overflow-hidden rounded-[2px] bg-sheet-muted">
              {track.coverImage ? (
                <Image
                  src={track.coverImage}
                  alt={track.animeTitle}
                  fill
                  sizes="(max-width: 640px) 50vw, (max-width: 1024px) 25vw, 20vw"
                  unoptimized
                  className="object-cover transition duration-300 group-hover:scale-[1.03]"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-subtle">
                  <Disc3 className="h-8 w-8" />
                </div>
              )}

              <div
                className={`absolute inset-0 flex flex-col justify-between bg-[#0e2032]/55 p-3 text-white transition ${
                  isCurrent ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                }`}
              >
                <div className="flex items-center justify-between text-[11px] font-semibold tabular-nums">
                  <span>{String(idx + 1).padStart(2, "0")}</span>
                  <span className="rounded-[2px] border border-white/30 px-1.5 py-0.5 text-[10px]">
                    {track.themeLabel}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2">
                  {playableOnWeb ? (
                    <button
                      type="button"
                      onClick={() => onPlayOrToggle(track.id, isCurrent)}
                      className="inline-flex items-center gap-1 rounded-[2px] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#012b55] transition hover:opacity-90"
                    >
                      {isCurrent && isPlaying ? (
                        <>
                          <Pause className="h-3 w-3 fill-current" />
                          일시정지
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3 fill-current" />
                          재생
                        </>
                      )}
                    </button>
                  ) : (
                    <a
                      href={track.youtubeMusicUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-[2px] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#012b55]"
                    >
                      YT Music <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-2 min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="shrink-0 text-[10px] font-medium tabular-nums text-subtle">
                  {String(idx + 1).padStart(2, "0")}
                </span>
                <h3 className="truncate text-xs font-semibold text-ink">
                  {track.title}
                </h3>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-muted">
                {track.animeTitle}
              </p>
            </div>
          </article>
        );
      })}
    </div>
  );
}
