import { NextRequest, NextResponse } from "next/server";
import { searchAnime } from "@/lib/anilist";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";

export async function GET(request: NextRequest) {
  const q = (request.nextUrl.searchParams.get("q") ?? "").slice(0, 100);
  if (q.trim().length < 2) {
    return NextResponse.json({ items: [] });
  }

  try {
    enforceRateLimit(request.headers, "search");
    const items = await searchAnime(q, 7);
    return NextResponse.json({ items });
  } catch (err) {
    return apiErrorResponse(
      err,
      "GET /api/anime/search",
      "작품을 검색하지 못했습니다."
    );
  }
}
