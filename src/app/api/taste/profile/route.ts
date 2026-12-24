import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { KnownTrackSchema } from "@/lib/schemas";
import { apiErrorResponse } from "@/lib/server/errors";
import {
  enforceRateLimit,
  enforceVisitorAiLimit,
} from "@/lib/server/rate-limit";
import { readJsonBody } from "@/lib/server/request";
import { saveUserTasteProfile } from "@/lib/profile-store";
import { analyzeTasteDNA } from "@/lib/taste-profiler";
import type { TasteProfile } from "@/types/playlist";

const ProfileRequestSchema = z.object({
  tracks: z
    .array(KnownTrackSchema.extend({ rawTitle: z.string().min(1).max(300) }))
    .min(1)
    .max(600),
  sourceSignature: z.string().max(200).optional().default(""),
  selectedSources: z
    .array(
      z.object({
        id: z.string().max(200),
        title: z.string().max(300),
        count: z.number().int().nonnegative(),
      })
    )
    .max(100)
    .optional()
    .default([]),
});

export async function POST(request: NextRequest) {
  try {
    enforceRateLimit(request.headers, "edit");
    const body = await readJsonBody(request);
    const parsed = ProfileRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "분석할 트랙 목록 형식이 올바르지 않습니다." },
        { status: 400 }
      );
    }

    enforceVisitorAiLimit(request.headers);
    const dna = await analyzeTasteDNA(parsed.data.tracks);

    const tasteProfile: TasteProfile = {
      version: 1,
      sourceSignature: parsed.data.sourceSignature,
      updatedAt: new Date().toISOString(),
      selectedSources: parsed.data.selectedSources,
      dna,
      knownTracks: parsed.data.tracks,
    };

    const saved = await saveUserTasteProfile(tasteProfile);

    return NextResponse.json({
      dna,
      tasteProfile: saved.tasteProfile,
      accountKey: saved.accountKey,
    });
  } catch (err) {
    return apiErrorResponse(
      err,
      "POST /api/taste/profile",
      "취향 DNA 분석 중 오류가 발생했습니다."
    );
  }
}
