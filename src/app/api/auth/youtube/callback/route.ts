import { NextRequest, NextResponse } from "next/server";
import {
  getAppOrigin,
  verifyOAuthState,
  writeSessionCookie,
  YOUTUBE_COOKIE_NAME,
} from "@/lib/oauth";
import { isPublicDeployment } from "@/lib/server/deployment";
import { peekUserAccountKey, resolveUserAccountKey } from "@/lib/profile-store";
import { adoptVisitorData } from "@/lib/visitor-adoption";
import { fetchExternal, readOAuthError } from "@/lib/server/http";

export async function GET(request: NextRequest) {
  const origin = getAppOrigin(request);
  const code = request.nextUrl.searchParams.get("code");
  const state = request.nextUrl.searchParams.get("state");
  const error = request.nextUrl.searchParams.get("error");

  if (error) {
    return NextResponse.redirect(
      `${origin}/?auth_error=${encodeURIComponent(`youtube:${error}`)}`
    );
  }

  const statePayload = await verifyOAuthState("youtube", state);
  if (!statePayload || !code) {
    return NextResponse.redirect(`${origin}/?auth_error=youtube_invalid_state`);
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    return NextResponse.redirect(
      `${origin}/?auth_error=youtube_not_configured`
    );
  }

  const redirectUri = `${statePayload.origin || origin}/api/auth/youtube/callback`;

  const tokenRes = await fetchExternal("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes?.ok) {
    // redirect_uri_mismatch, invalid_client 같은 설정 실수를 여기서 알 수 있다.
    console.error(
      "[GET /api/auth/youtube/callback] 토큰 교환 실패:",
      await readOAuthError(tokenRes)
    );
    return NextResponse.redirect(`${origin}/?auth_error=youtube_token_failed`);
  }

  const tokens = (await tokenRes.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
  };

  let channelName = "YouTube 계정";
  let accountId: string | undefined;
  try {
    const channelRes = await fetchExternal(
      "https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true",
      {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      }
    );
    if (channelRes?.ok) {
      const channelData = (await channelRes.json()) as {
        items?: Array<{ id?: string; snippet?: { title?: string } }>;
      };
      const ch = channelData.items?.[0];
      if (ch?.snippet?.title) channelName = ch.snippet.title;
      if (ch?.id) accountId = ch.id;
    }
    if (!accountId) {
      console.warn(
        "[GET /api/auth/youtube/callback] 채널을 확인하지 못했습니다:",
        channelRes ? `HTTP ${channelRes.status}` : "응답 없음"
      );
    }
  } catch {
    // Non-fatal; channel name stays default
  }

  // 누구인지 모르는 채로 로그인시키면 보관함을 구분할 수 없다.
  if (!accountId && isPublicDeployment()) {
    return NextResponse.redirect(
      `${origin}/?auth_error=youtube_channel_unavailable`
    );
  }

  const previousKey = await peekUserAccountKey();
  await writeSessionCookie(YOUTUBE_COOKIE_NAME, {
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresAt: Date.now() + (tokens.expires_in ?? 3600) * 1000,
    displayName: channelName,
    accountId,
  });

  try {
    await adoptVisitorData(await resolveUserAccountKey(), previousKey);
  } catch (err) {
    // 원본은 남아 있으므로 로그인은 마치고 다음 로그인 때 다시 옮긴다.
    console.error("[GET /api/auth/youtube/callback] 방문자 데이터 이전 실패:", err);
  }

  return NextResponse.redirect(`${origin}/?connected=youtube`);
}
