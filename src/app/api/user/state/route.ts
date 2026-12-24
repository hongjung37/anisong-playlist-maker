import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  hasOtherAccountFiles,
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
import type {
  CustomPreset,
  GeneratedPlaylist,
  PlaylistHistoryEntry,
  TasteProfile,
} from "@/types/playlist";

const PutStateSchema = z.object({
  tasteProfile: z.any().optional(),
  lastPlaylist: z.any().optional(),
  customPresets: z.any().optional(),
  anilistUsername: z.string().nullable().optional(),
});

const PatchStateSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("togglePin"),
    id: z.string().min(1),
    pinned: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("restoreHistoryEntry"),
    entry: z.any(),
    index: z.number().int().min(0).optional(),
  }),
]);

export async function GET() {
  try {
    const accountKey = await resolveUserAccountKey();
    const data = await readUserData(accountKey);
    const hasOtherAccountData =
      accountKey === "local_default"
        ? await hasOtherAccountFiles(accountKey)
        : false;
    return NextResponse.json({
      ...data,
      ...(hasOtherAccountData ? { hasOtherAccountData: true } : {}),
    });
  } catch (err) {
    console.error("[GET /api/user/state] Error:", err);
    return NextResponse.json(
      { error: "저장된 사용자 데이터를 불러오지 못했습니다." },
      { status: 500 }
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const body = await request.json();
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
        parsed.data.tasteProfile as TasteProfile | null,
        accountKey
      );
    }

    if (parsed.data.lastPlaylist !== undefined) {
      updated = await saveUserLastPlaylist(
        parsed.data.lastPlaylist as GeneratedPlaylist | null,
        { appendHistory: false, accountKey }
      );
    }

    if (parsed.data.customPresets !== undefined) {
      updated = await saveUserCustomPresets(
        Array.isArray(parsed.data.customPresets)
          ? (parsed.data.customPresets as CustomPreset[])
          : [],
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
    console.error("[PUT /api/user/state] Error:", err);
    return NextResponse.json(
      { error: "상태 저장 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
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
      const entry = parsed.data.entry as PlaylistHistoryEntry | undefined;
      if (!entry?.id || !entry.playlist?.tracks) {
        return NextResponse.json(
          { error: "복원할 셋리 데이터가 올바르지 않습니다." },
          { status: 400 }
        );
      }
      const updated = await restoreUserPlaylistHistoryEntry(
        entry,
        parsed.data.index,
        accountKey
      );
      return NextResponse.json(updated);
    }

    return NextResponse.json({ error: "지원하지 않는 요청입니다." }, { status: 400 });
  } catch (err) {
    console.error("[PATCH /api/user/state] Error:", err);
    return NextResponse.json(
      { error: "상태 업데이트 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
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
    console.error("[DELETE /api/user/state] Error:", err);
    return NextResponse.json(
      { error: "데이터 삭제 중 오류가 발생했습니다." },
      { status: 500 }
    );
  }
}
