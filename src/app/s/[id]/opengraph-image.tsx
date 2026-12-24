import { ImageResponse } from "next/og";
import { CARD_FORMATS } from "@/lib/card/options";
import { renderSetlistCard } from "@/lib/card/render";
import { getShare } from "@/lib/share";

export const alt = "AniTune 셋리의 에너지 커브와 커버";
export const size = {
  width: CARD_FORMATS.wide.width,
  height: CARD_FORMATS.wide.height,
};
export const contentType = "image/png";

export default async function Image({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const share = await getShare((await params).id);
  if (!share) {
    return new ImageResponse(
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          background: "#fff",
        }}
      />,
      { ...size, status: 404 }
    );
  }
  return renderSetlistCard(share.playlist, { format: "wide", theme: "light" });
}
