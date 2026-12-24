"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { classifyMood, estimateEnergy, parseBpm } from "@/lib/setlist-arc";
import {
  CONNECTION_LABELS,
  describeTransition,
  findTrackConnections,
  type ConnectionKind,
  type TrackConnection,
} from "@/lib/track-connections";
import type { PlaylistTrack } from "@/types/playlist";

interface TrackDetailProps {
  track: PlaylistTrack;
  tracks: PlaylistTrack[];
  onSelectTrack?: (trackId: string) => void;
}

function CopyableName({ value, lang }: { value: string; lang?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // 클립보드 권한이 없으면 글자를 직접 골라 복사할 수 있다.
    }
  };
  return (
    <span className="group/copy inline-flex items-baseline gap-1">
      <span lang={lang}>{value}</span>
      <button
        type="button"
        onClick={() => void copy()}
        aria-label={copied ? "복사됨" : `${value} 복사`}
        className="inline-flex h-5 w-5 translate-y-0.5 items-center justify-center rounded-[2px] text-subtle transition-colors hover:bg-accent-soft hover:text-ink"
      >
        {copied ? (
          <Check className="h-3 w-3 text-pos" />
        ) : (
          <Copy className="h-3 w-3" />
        )}
      </button>
    </span>
  );
}

interface ConnectionGroup {
  kind: ConnectionKind;
  detail: string;
  items: TrackConnection[];
}

function groupConnections(connections: TrackConnection[]): ConnectionGroup[] {
  const groups: ConnectionGroup[] = [];
  for (const connection of connections) {
    const group = groups.find(
      (g) =>
        g.kind === connection.kind &&
        (g.kind === "work" || g.detail === connection.detail)
    );
    if (group) group.items.push(connection);
    else
      groups.push({
        kind: connection.kind,
        detail: connection.detail,
        items: [connection],
      });
  }
  return groups;
}

export function TrackDetail({
  track,
  tracks,
  onSelectTrack,
}: TrackDetailProps) {
  const index = tracks.findIndex((t) => t.id === track.id);
  const next = index >= 0 ? tracks[index + 1] : undefined;
  const groups = groupConnections(findTrackConnections(tracks, track.id, 12));
  const transition = next ? describeTransition(track, next) : null;
  const bpm = parseBpm(track.bpmVibe);
  const energy = estimateEnergy(track);

  const work = [track.animeTitleJapanese, track.animeTitleRomaji]
    .filter((name) => name && name !== track.animeTitle)
    .filter((name, i, all) => all.indexOf(name) === i);

  const facts: Array<{ term: string; value: React.ReactNode }> = [
    {
      term: "곡명",
      value: (
        <>
          <CopyableName value={track.title} lang="ja" />
          {track.titleRomaji && track.titleRomaji !== track.title && (
            <span className="block text-muted">{track.titleRomaji}</span>
          )}
        </>
      ),
    },
    {
      term: "아티스트",
      value: (
        <>
          <CopyableName value={track.artist} lang="ja" />
          {track.artistRomaji && track.artistRomaji !== track.artist && (
            <span className="block text-muted">{track.artistRomaji}</span>
          )}
        </>
      ),
    },
    ...(track.composer
      ? [{ term: "작곡", value: <span lang="ja">{track.composer}</span> }]
      : []),
    {
      term: "작품",
      value: (
        <>
          {track.animeTitle}
          {track.year ? ` (${track.year})` : ""}
          {work.length > 0 && (
            <span lang="ja" className="block text-muted">
              {work.join(", ")}
            </span>
          )}
        </>
      ),
    },
  ];

  return (
    <div className="grid gap-x-10 gap-y-6 border-t border-hairline bg-sheet-muted px-4 py-5 text-[13px] leading-relaxed text-ink-soft sm:px-6 lg:grid-cols-[1.15fr_1fr]">
      <div className="space-y-5">
        <div>
          <h4 className="mb-1 font-semibold text-ink">이 자리에 고른 이유</h4>
          <p className="max-w-[60ch] text-sm leading-relaxed">{track.reason}</p>
        </div>

        <dl className="grid grid-cols-[4.5rem_1fr] gap-x-3 gap-y-2">
          {facts.map((fact) => (
            <div key={fact.term} className="contents">
              <dt className="text-subtle">{fact.term}</dt>
              <dd className="min-w-0 break-words">{fact.value}</dd>
            </div>
          ))}
        </dl>
      </div>

      <div className="space-y-5">
        <div>
          <h4 className="mb-1.5 font-semibold text-ink">소리</h4>
          <div className="flex items-center gap-3">
            <div
              role="img"
              aria-label={`에너지 ${energy}`}
              className="h-1.5 w-28 bg-hairline-strong"
            >
              <div className="h-full bg-ink" style={{ width: `${energy}%` }} />
            </div>
            <span className="tabular-nums">
              에너지 {energy}
              {bpm !== null && `, ${Math.round(bpm)} BPM`},{" "}
              {classifyMood(track)}
            </span>
          </div>
        </div>

        {groups.length > 0 && (
          <div>
            <h4 className="mb-1.5 font-semibold text-ink">
              셋리 안에서 이어지는 곡
            </h4>
            <ul className="space-y-2">
              {groups.map((group) => (
                <li key={`${group.kind}-${group.detail}`}>
                  <span className="text-muted">
                    {group.kind !== "lineage" &&
                      `${CONNECTION_LABELS[group.kind]} `}
                    <span lang="ja" className="text-ink-soft">
                      {group.kind === "work" ? track.animeTitle : group.detail}
                    </span>
                  </span>
                  <span className="mt-1 flex flex-wrap gap-1.5">
                    {group.items.map((item) => {
                      const content = (
                        <>
                          <span className="tabular-nums text-subtle">
                            {item.trackIndex + 1}
                          </span>{" "}
                          <span lang="ja">{item.trackTitle}</span>
                        </>
                      );
                      return onSelectTrack ? (
                        <button
                          key={item.trackId}
                          type="button"
                          onClick={() => onSelectTrack(item.trackId)}
                          className="rounded-[2px] border border-hairline-strong bg-paper px-2 py-0.5 text-left text-xs font-medium text-ink transition-colors hover:border-ink"
                        >
                          {content}
                        </button>
                      ) : (
                        <span
                          key={item.trackId}
                          className="rounded-[2px] border border-hairline bg-paper px-2 py-0.5 text-xs text-ink"
                        >
                          {content}
                        </span>
                      );
                    })}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {transition && (
          <div>
            <h4 className="mb-1 font-semibold text-ink">
              다음 곡{" "}
              <span lang="ja" className="font-medium">
                {transition.trackTitle}
              </span>
            </h4>
            <p>
              {transition.summary}
              {transition.bpmFrom !== null && transition.bpmTo !== null && (
                <span className="tabular-nums text-muted">
                  {" "}
                  ({Math.round(transition.bpmFrom)}에서{" "}
                  {Math.round(transition.bpmTo)} BPM)
                </span>
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
