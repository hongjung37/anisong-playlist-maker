"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import type {
  GenerationProgressState,
  GenerationStage,
  PreviewTrack,
} from "@/types/playlist";

const GENERATION_STEPS: Array<{ stage: GenerationStage; label: string }> = [
  { stage: "curating", label: "선곡" },
  { stage: "enriching_anilist", label: "출처 · 커버" },
  { stage: "enriching_youtube", label: "영상 확인" },
  { stage: "saving", label: "저장" },
];

const STAGE_ORDER: GenerationStage[] = [
  "preparing",
  "curating",
  "enriching_anilist",
  "enriching_youtube",
  "saving",
  "done",
];

export function GenerationProgress({
  progress: generationProgress,
}: {
  progress: GenerationProgressState | null;
}) {
  const activeStage = generationProgress?.stage ?? "preparing";
  const activeStageIndex = STAGE_ORDER.indexOf(activeStage);
  const reported = generationProgress?.percent ?? 15;

  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAt) / 1000)),
      1000
    );
    return () => clearInterval(timer);
  }, []);
  // 첫 곡이 나오기 전이나 곡 사이가 길어질 때 멈춘 것처럼 보이지 않게
  // 다음 단계(65%) 직전까지 천천히 채운다.
  const percent =
    activeStage === "curating"
      ? Math.max(reported, 32 + 30 * (1 - Math.exp(-elapsed / 35)))
      : reported;
  const previewTracks = generationProgress?.previewTracks ?? [];

  return (
    <div className="border-y border-hairline">
      <div
        className={`flex flex-col items-center justify-center text-center ${
          previewTracks.length > 0 ? "py-10" : "min-h-[420px] py-16"
        }`}
      >
        <Loader2 className="mb-4 h-6 w-6 animate-spin text-ink" />
        <h3 className="text-lg font-bold tracking-[-0.02em] text-ink">
          {generationProgress?.message ?? "셋리를 구성하는 중입니다"}
        </h3>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-muted">
          {generationProgress?.detail ??
            "원어 곡명과 로마자 표기, 작품 커버 아트를 맞춰 정리하고 있습니다."}
        </p>

        {activeStage === "curating" && elapsed >= 5 && (
          <p className="mt-1 text-xs tabular-nums text-subtle">
            {elapsed}초 지남
            {previewTracks.length === 0 && ", 보통 1분 안팎 걸립니다"}
          </p>
        )}

        <div className="mt-7 w-full max-w-md space-y-4">
          <div className="h-[2px] w-full overflow-hidden bg-hairline">
            <div
              className="h-full bg-accent transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(5, percent))}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs">
            {GENERATION_STEPS.map((step) => {
              const stepIdx = STAGE_ORDER.indexOf(step.stage);
              const isDone = activeStageIndex > stepIdx;
              const isCurrent = activeStageIndex === stepIdx;
              return (
                <div
                  key={step.stage}
                  className={`inline-flex items-center gap-1.5 transition ${
                    isDone
                      ? "font-medium text-pos"
                      : isCurrent
                        ? "font-semibold text-ink"
                        : "text-subtle"
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                  ) : isCurrent ? (
                    <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                  ) : (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-hairline-strong" />
                  )}
                  <span>{step.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {previewTracks.length > 0 && <PreviewList tracks={previewTracks} />}
    </div>
  );
}

/** 고르는 중인 곡 목록. 영상과 커버가 아직 없어 누를 수 있는 것은 없다. */
function PreviewList({ tracks }: { tracks: PreviewTrack[] }) {
  return (
    <ol
      aria-label="지금까지 고른 곡"
      className="mx-auto w-full max-w-2xl border-t border-hairline pb-8"
    >
      {tracks.map((track, index) => (
        <li
          key={`${index}::${track.title}`}
          className="ed-fade-in flex items-baseline gap-4 border-b border-hairline px-2 py-3"
        >
          <span className="w-5 shrink-0 text-right text-xs tabular-nums text-subtle">
            {index + 1}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-ink">
              {track.title}
              <span className="ml-2 font-normal text-muted">
                {track.artist}
              </span>
            </span>
            <span className="mt-0.5 block truncate text-xs text-muted">
              {track.animeTitle} · {track.themeLabel}
            </span>
          </span>
          {track.setlistSection && (
            <span className="shrink-0 text-xs text-subtle">
              {track.setlistSection}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}
