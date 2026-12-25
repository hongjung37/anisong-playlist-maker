import { generateFallbackPlaylist } from "@/lib/gemini-curator";
import { CARD_FORMATS } from "@/lib/card/options";
import { renderSetlistCard } from "@/lib/card/render";

export const alt = "AniTune, 흐름이 있는 애니송 셋리";
export const size = {
  width: CARD_FORMATS.wide.width,
  height: CARD_FORMATS.wide.height,
};
export const contentType = "image/png";

/** 첫 화면 링크의 미리보기. 샘플 셋리로 실제 결과물이 어떤지 보여 준다. */
export default async function Image() {
  const sample = generateFallbackPlaylist({
    seeds: [],
    moods: ["질주감 / 열혈"],
    themeTypes: ["OP", "ED", "INSERT"],
    era: "ALL",
    trackCount: 14,
  });
  return renderSetlistCard(
    { ...sample, title: "흐름이 있는 애니송 셋리" },
    { format: "wide", theme: "light", includeCovers: false }
  );
}
