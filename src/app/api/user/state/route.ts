import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  CustomPresetSchema,
  GeneratedPlaylistSchema,
  HistoryEntrySchema,
  TasteProfileSchema,
} from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import {
  hasOtherAccountFiles,
  LOCAL_ACCOUNT_KEY,
  readUserData,
  removeUserPlaylistHistoryEntry,
  resolveUserAccountKey,
  restoreUserPlaylistHistoryEntry,
  saveUserAniListUsername,
  saveUserCustomPresets,
  saveUserLastPlaylist,
  saveUserTasteProfile,
  toggleUserPlaylistHistoryPin,
} from "@/lib/profile-store";

const PutStateSchema = z.object({
  tasteProfile: TasteProfileSchema.nullable().optional(),
  lastPlaylist: GeneratedPlaylistSchema.nullable().optional(),
  customPresets: z.array(CustomPresetSchema).max(30).optional(),
  anilistUsername: z.string().max(50).nullable().optional(),
});

const PatchStateSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("togglePin"),
    id: z.string().min(1),
    pinned: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("restoreHistoryEntry"),
    entry: HistoryEntrySchema,
    index: z.number().int().min(0).optional(),
  }),
]);

export async function GET() {
  try {
    const accountKey = await resolveUserAccountKey();
    const data = await readUserData(accountKey);
    const hasOtherAccountData =
      accountKey === LOCAL_ACCOUNT_KEY
        ? await hasOtherAccountFiles(accountKey)
        : false;
    return NextResponse.json({
      ...data,
      ...(hasOtherAccountData ? { hasOtherAccountData: true } : {}),
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "GET /api/user/state",
      "저장된 사용자 데이터를 불러오지 못했습니다."
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "write");
    const body = await readJsonBody(request);
    const parsed = PutStateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "상태 저장 요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const accountKey = await resolveUserAccountKey();
    let updated = await readUserData(accountKey);

    if (parsed.data.tasteProfile !== undefined) {
      updated = await saveUserTasteProfile(
        parsed.data.tasteProfile,
        accountKey
      );
    }

    if (parsed.data.lastPlaylist !== undefined) {
      updated = await saveUserLastPlaylist(parsed.data.lastPlaylist, {
        appendHistory: false,
        accountKey,
      });
    }

    if (parsed.data.customPresets !== undefined) {
      updated = await saveUserCustomPresets(
        parsed.data.customPresets,
        accountKey
      );
    }

    if (parsed.data.anilistUsername !== undefined) {
      updated = await saveUserAniListUsername(
        parsed.data.anilistUsername,
        accountKey
      );
    }

    return NextResponse.json(updated);
  } catch (err) {
    return apiErrorResponse(
      err,
      "PUT /api/user/state",
      "상태 저장 중 오류가 발생했습니다."
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "write");
    const body = await readJsonBody(request);
    const parsed = PatchStateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "요청 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    const accountKey = await resolveUserAccountKey();
    if (parsed.data.action === "togglePin") {
      const updated = await toggleUserPlaylistHistoryPin(
        parsed.data.id,
        parsed.data.pinned,
        accountKey
      );
      return NextResponse.json(updated);
    }

    if (parsed.data.action === "restoreHistoryEntry") {
      const updated = await restoreUserPlaylistHistoryEntry(
        parsed.data.entry,
        parsed.data.index,
        accountKey
      );
      return NextResponse.json(updated);
    }

    return NextResponse.json(
      { error: "지원하지 않는 요청입니다." },
      { status: 400 }
    );
  } catch (err) {
    return apiErrorResponse(
      err,
      "PATCH /api/user/state",
      "상태 업데이트 중 오류가 발생했습니다."
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "write");
    const target = request.nextUrl.searchParams.get("target");
    const accountKey = await resolveUserAccountKey();

    if (target === "tasteProfile") {
      const updated = await saveUserTasteProfile(null, accountKey);
      return NextResponse.json(updated);
    }

    if (target === "lastPlaylist") {
      const updated = await saveUserLastPlaylist(null, {
        appendHistory: false,
        accountKey,
      });
      return NextResponse.json(updated);
    }

    if (target === "historyEntry") {
      const id = (request.nextUrl.searchParams.get("id") ?? "").trim();
      if (!id) {
        return NextResponse.json(
          { error: "삭제할 히스토리 ID를 지정해 주세요." },
          { status: 400 }
        );
      }
      const updated = await removeUserPlaylistHistoryEntry(id, accountKey);
      return NextResponse.json(updated);
    }

    return NextResponse.json(
      { error: "삭제 대상(target)을 지정해 주세요." },
      { status: 400 }
    );
  } catch (err) {
    return apiErrorResponse(
      err,
      "DELETE /api/user/state",
      "데이터 삭제 중 오류가 발생했습니다."
    );
  }
}
