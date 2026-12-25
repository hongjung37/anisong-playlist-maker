import { useMemo } from "react";
import { areaPath, smoothPath } from "@/lib/arc-geometry";
import { estimateEnergy } from "@/lib/setlist-arc";
import type { PlaylistTrack } from "@/types/playlist";

/** 목록에서 셋리를 모양으로 알아보게 하는 작은 커브. 눈금은 모든 셋리가 같다. */
export function MiniArc({
  tracks,
  className,
}: {
  tracks: PlaylistTrack[];
  className?: string;
}) {
  const points = useMemo(
    () =>
      tracks.map((track, i) => ({
        x: tracks.length > 1 ? (i / (tracks.length - 1)) * 100 : 50,
        y: 94 - (estimateEnergy(track) / 100) * 88,
      })),
    [tracks]
  );
  if (points.length < 2) return null;
  return (
    <svg
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={className}
    >
      <path d={areaPath(points, 100)} className="fill-accent-soft" />
      <path
        d={smoothPath(points)}
        fill="none"
        strokeWidth={1.75}
        vectorEffect="non-scaling-stroke"
        className="stroke-ink"
      />
    </svg>
  );
}
