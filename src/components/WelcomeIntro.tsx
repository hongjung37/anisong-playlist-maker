"use client";

import { PRESETS } from "@/lib/presets";
import type { PlaylistGenerateRequest } from "@/types/playlist";

/** 처음 온 사람이 조건을 고르지 않고도 결과부터 볼 수 있는 출발점 */
const STARTERS = [
  {
    preset: "청춘 밴드 록",
    works: "봇치 더 록!, 걸즈 밴드 크라이",
    curve: "M0 30C14 28 20 14 34 12S52 4 64 5 80 26 88 26 96 14 100 12",
  },
  {
    preset: "새벽 감성 ED",
    works: "장송의 프리렌, 바케모노가타리",
    curve: "M0 32C16 31 26 26 40 20S56 9 66 12 82 30 90 31 97 29 100 29",
  },
  {
    preset: "리듬게임 보스곡",
    works: "SOUND VOLTEX, maimai, BMS",
    curve: "M0 24C10 22 18 16 30 13S48 3 62 3 76 15 84 14 94 4 100 3",
  },
] as const;

export function WelcomeIntro({
  onStart,
}: {
  onStart: (request: PlaylistGenerateRequest) => void;
}) {
  return (
    <div className="mx-auto mb-10 max-w-2xl">
      <h1 className="text-[28px] font-bold leading-tight tracking-[-0.035em] text-ink sm:text-[36px]">
        오프닝에서 앵콜까지,
        <br />
        흐름이 있는 애니송 셋리
      </h1>
      <p className="mt-3 max-w-[52ch] text-[15px] leading-relaxed text-muted">
        좋아하는 작품을 고르면 곡의 온도를 맞춰 순서까지 짜 줍니다. 완성한
        셋리는 링크와 이미지로 공유하고, YouTube Music과 Spotify에 저장할 수
        있습니다.
      </p>

      <h2 className="mt-8 text-[13px] font-semibold text-ink">
        하나 골라 바로 만들어 보기
      </h2>
      <ul className="mt-2 grid gap-2 sm:grid-cols-3">
        {STARTERS.map((starter) => {
          const preset = PRESETS.find((p) => p.label === starter.preset);
          if (!preset) return null;
          return (
            <li key={starter.preset}>
              <button
                type="button"
                onClick={() =>
                  onStart({
                    seeds: [],
                    moods: [],
                    themeTypes: ["OP", "ED", "INSERT"],
                    era: "ALL",
                    trackCount: 12,
                    ...preset.data,
                  })
                }
                className="group flex h-full w-full items-center gap-4 rounded-[2px] border border-hairline-strong px-4 py-3 text-left transition-colors hover:border-ink sm:flex-col sm:items-stretch sm:gap-3 sm:py-4"
              >
                <svg
                  viewBox="0 0 100 36"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="h-9 w-20 shrink-0 sm:h-12 sm:w-full"
                >
                  <path
                    d={`${starter.curve}V36H0Z`}
                    className="fill-accent-soft"
                  />
                  <path
                    d={starter.curve}
                    fill="none"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                    className="stroke-ink"
                  />
                </svg>
                <span>
                  <span className="block text-sm font-semibold text-ink">
                    {starter.preset}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted">
                    {starter.works}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
