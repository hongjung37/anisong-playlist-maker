"use client";

import { useMemo, useState } from "react";
import { areaPath, smoothPath, type PlotPoint } from "@/lib/arc-geometry";
import { buildSetlistArc, describeArc, type ArcRole } from "@/lib/setlist-arc";
import type { PlaylistTrack } from "@/types/playlist";

type Metric = "energy" | "brightness";

const METRICS: Record<Metric, { label: string; high: string; low: string }> = {
  energy: { label: "에너지", high: "폭발", low: "잔잔" },
  brightness: { label: "분위기", high: "밝음", low: "어두움" },
};

/** 좁은 화면에서 한 곡짜리 섹션에 들어가는 두세 글자 이름 */
const SHORT_LABELS: Record<ArcRole, string> = {
  opening: "시작",
  build: "상승",
  peak: "피크",
  shift: "전환",
  encore: "앵콜",
};

/** 커버가 위아래로 잘리지 않도록 그래프 높이의 이만큼을 비워 둔다(%). */
const PADDING = 17;

interface SetlistArcChartProps {
  tracks: PlaylistTrack[];
  activeTrackId?: string | null;
  selectedTrackId?: string | null;
  onSelectTrack?: (trackId: string) => void;
  /** 제목 줄 오른쪽에 붙는 버튼 */
  actions?: React.ReactNode;
}

export function SetlistArcChart({
  tracks,
  activeTrackId = null,
  selectedTrackId = null,
  onSelectTrack,
  actions,
}: SetlistArcChartProps) {
  const [metric, setMetric] = useState<Metric>("energy");
  const [hovered, setHovered] = useState<number | null>(null);
  const arc = useMemo(() => buildSetlistArc(tracks), [tracks]);

  const count = arc.points.length;
  if (count < 2) return null;

  const values = arc.points.map((point) => point[metric]);
  const low = Math.min(...values);
  // 비슷한 값만 모인 셋리에서 작은 차이가 큰 굴곡처럼 보이지 않게 한다.
  const span = Math.max(35, Math.max(...values) - low);
  const plotted: PlotPoint[] = values.map((value, i) => ({
    x: ((i + 0.5) / count) * 100,
    y: 100 - PADDING - ((value - low) / span) * (100 - PADDING * 2),
  }));
  const edges: PlotPoint[] = [
    { x: 0, y: plotted[0].y },
    ...plotted,
    { x: 100, y: plotted[count - 1].y },
  ];

  const { label, high, low: lowLabel } = METRICS[metric];
  const focusIndex = hovered !== null && hovered < count ? hovered : null;
  const focus = focusIndex === null ? null : arc.points[focusIndex];

  return (
    <section aria-label="셋리 흐름">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-3">
          <h2 className="text-[15px] font-bold tracking-[-0.01em] text-ink">
            셋리 흐름
          </h2>
          <div
            role="group"
            aria-label="그래프에 표시할 값"
            className="inline-flex rounded-[2px] border border-hairline p-0.5"
          >
            {(Object.keys(METRICS) as Metric[]).map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={metric === key}
                onClick={() => setMetric(key)}
                className={`rounded-[1px] px-2.5 py-1 text-xs transition-colors ${
                  metric === key
                    ? "bg-accent font-semibold text-accent-contrast"
                    : "font-medium text-muted hover:text-ink"
                }`}
              >
                {METRICS[key].label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="mr-1 hidden text-xs text-subtle md:inline">
            위쪽 {high}, 아래쪽 {lowLabel}
          </span>
          {actions}
        </div>
      </div>

      <p className="mt-2 min-h-10 text-[13px] leading-5 text-muted sm:min-h-5">
        {focus ? (
          <>
            <span className="tabular-nums">{focus.index + 1}</span>{" "}
            <strong lang="ja" className="font-semibold text-ink">
              {focus.title}
            </strong>{" "}
            <span lang="ja">{focus.artist}</span>, {label}{" "}
            <span className="tabular-nums">{focus[metric]}</span>
            {focus.bpm !== null && `, ${Math.round(focus.bpm)} BPM`},{" "}
            {focus.mood}
          </>
        ) : metric === "energy" ? (
          describeArc(arc)
        ) : (
          "위로 갈수록 밝고 가벼운 곡, 아래로 갈수록 어둡고 무거운 곡입니다."
        )}
      </p>

      <div className="-mx-5 mt-3 overflow-x-auto sm:mx-0">
        <div
          className="relative"
          style={{ minWidth: `${count * 30}px` }}
          onMouseLeave={() => setHovered(null)}
        >
          <div className="relative h-44 sm:h-56">
            {arc.sections.map((section, i) => (
              <div
                key={section.start}
                aria-hidden="true"
                className={`absolute inset-y-0 ${i % 2 === 0 ? "bg-sheet-muted" : ""}`}
                style={{
                  left: `${(section.start / count) * 100}%`,
                  width: `${((section.end - section.start + 1) / count) * 100}%`,
                }}
              />
            ))}

            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
              className="absolute inset-0 h-full w-full"
            >
              <path d={areaPath(edges, 100)} className="fill-accent-soft" />
              <path
                d={smoothPath(edges)}
                fill="none"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                className="stroke-ink"
              />
            </svg>

            {arc.points.map((point, i) => {
              const track = tracks[i];
              const isActive = activeTrackId === point.trackId;
              const isSelected = selectedTrackId === point.trackId;
              const isPeak = metric === "energy" && i === arc.peakIndex;
              return (
                <button
                  key={point.trackId}
                  type="button"
                  onClick={() => onSelectTrack?.(point.trackId)}
                  onMouseEnter={() => setHovered(i)}
                  onFocus={() => setHovered(i)}
                  onBlur={() => setHovered(null)}
                  aria-label={`${i + 1}번 ${point.title}, ${point.section}, ${label} ${point[metric]}, ${point.mood}`}
                  className="group/point absolute inset-y-0 cursor-pointer outline-none"
                  style={{
                    left: `${(i / count) * 100}%`,
                    width: `${100 / count}%`,
                  }}
                >
                  <span
                    className={`absolute left-1/2 flex aspect-[5/7] w-[min(46px,84%)] -translate-x-1/2 -translate-y-1/2 items-center justify-center overflow-hidden rounded-[2px] bg-hairline-strong text-xs font-bold text-ink ring-2 transition-[top,scale] duration-300 ease-out group-hover/point:z-10 group-hover/point:scale-110 group-focus-visible/point:scale-110 group-focus-visible/point:ring-ink ${
                      isActive || isSelected
                        ? "ring-ink"
                        : isPeak
                          ? "ring-obi"
                          : "ring-paper"
                    }`}
                    style={{ top: `${plotted[i].y}%` }}
                  >
                    {track.coverImage ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={track.coverImage}
                        alt=""
                        loading="lazy"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      i + 1
                    )}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative h-7 border-t border-hairline">
            {arc.sections.map((section) => (
              <span
                key={section.start}
                title={section.label}
                className="absolute top-1.5 truncate pl-1 text-xs font-medium text-muted sm:pl-2"
                style={{
                  left: `${(section.start / count) * 100}%`,
                  width: `${((section.end - section.start + 1) / count) * 100}%`,
                }}
              >
                {section.start === section.end && section.role ? (
                  <>
                    <span className="sm:hidden">
                      {SHORT_LABELS[section.role]}
                    </span>
                    <span className="hidden sm:inline">{section.label}</span>
                  </>
                ) : (
                  section.label
                )}
              </span>
            ))}
          </div>
        </div>
      </div>
      <p className="mt-1 text-xs text-subtle">
        음원을 분석한 값이 아니라 BPM과 사운드 묘사로 추정한 값입니다.
      </p>
    </section>
  );
}
