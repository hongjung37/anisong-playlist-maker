import { NextRequest, NextResponse } from "next/server";
import {
  getAppOrigin,
  getValidSpotifySession,
  getValidYouTubeSession,
} from "@/lib/oauth";
import { canIssueSessions, getDeploymentMode } from "@/lib/server/deployment";
import { getYouTubeQuotaStatus } from "@/lib/youtube-quota";
import type { AuthStatus } from "@/types/playlist";

export async function GET(request: NextRequest) {
  const [ytSession, spSession, youtubeQuota] = await Promise.all([
    getValidYouTubeSession(),
    getValidSpotifySession(),
    getYouTubeQuotaStatus(),
  ]);

  const sessionsAllowed = canIssueSessions();
  const status: AuthStatus = {
    deploymentMode: getDeploymentMode(),
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    youtubeConfigured: Boolean(
      sessionsAllowed &&
      process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET
    ),
    youtubeApiKeyConfigured: Boolean(process.env.YOUTUBE_API_KEY),
    spotifyConfigured: Boolean(
      sessionsAllowed &&
      process.env.SPOTIFY_CLIENT_ID &&
      process.env.SPOTIFY_CLIENT_SECRET
    ),
    youtubeConnected: Boolean(ytSession),
    youtubeChannelName: ytSession?.displayName,
    spotifyConnected: Boolean(spSession),
    spotifyDisplayName: spSession?.displayName,
    appUrl: getAppOrigin(request),
    youtubeQuota,
  };

  return NextResponse.json(status);
}
