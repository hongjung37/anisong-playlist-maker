export const CARD_FORMATS = {
  wide: { width: 1200, height: 630, label: "가로", hint: "X, 디스코드" },
  square: { width: 1080, height: 1080, label: "정사각", hint: "인스타 피드" },
  story: { width: 1080, height: 1920, label: "세로", hint: "스토리" },
} as const;

export type CardFormat = keyof typeof CARD_FORMATS;
export type CardTheme = "light" | "dark";
