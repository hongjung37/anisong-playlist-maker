import { CARD_FORMATS } from "@/lib/card/options";
import { getShareImage } from "@/lib/card/share-image";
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
  const { id } = await params;
  const share = await getShare(id);
  if (!share) return new Response(null, { status: 404 });
  return getShareImage(id, share.playlist);
}
