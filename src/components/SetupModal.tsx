"use client";

import { AlertCircle, CheckCircle2, ExternalLink } from "lucide-react";
import { Dialog } from "@/components/ui/Dialog";
import type { AuthStatus } from "@/types/playlist";

interface SetupModalProps {
  onClose: () => void;
  authStatus: AuthStatus | null;
}

export function SetupModal({ onClose, authStatus }: SetupModalProps) {
  if (authStatus?.deploymentMode === "public") {
    return <AccountDialog onClose={onClose} authStatus={authStatus} />;
  }
  return <DeveloperSetupDialog onClose={onClose} authStatus={authStatus} />;
}

/** 서비스에 접속한 사람에게는 서버 설정이 아니라 계정 연결만 보여 준다. */
function AccountDialog({
  onClose,
  authStatus,
}: {
  onClose: () => void;
  authStatus: AuthStatus;
}) {
  const services = [
    {
      name: "YouTube",
      purpose: "웹에서 이어 듣고, YouTube Music에 재생목록으로 저장합니다.",
      available: authStatus.youtubeConfigured,
      connected: authStatus.youtubeConnected,
      account: authStatus.youtubeChannelName,
      href: "/api/auth/youtube/login",
    },
    {
      name: "Spotify",
      purpose: "완성한 셋리를 Spotify 재생목록으로 저장합니다.",
      available: authStatus.spotifyConfigured,
      connected: authStatus.spotifyConnected,
      account: authStatus.spotifyDisplayName,
      href: "/api/auth/spotify/login",
    },
  ];
  return (
    <Dialog
      title="계정 연결"
      description="연결하지 않아도 셋리를 만들고 공유할 수 있습니다."
      size="sm"
      onClose={onClose}
    >
      <ul className="divide-y divide-hairline">
        {services.map((service) => (
          <li
            key={service.name}
            className="flex items-center justify-between gap-4 py-4 first:pt-0 last:pb-0"
          >
            <div>
              <p className="text-sm font-semibold text-ink">{service.name}</p>
              <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
                {service.connected
                  ? `${service.account ?? "계정"}에 연결되어 있습니다.`
                  : service.purpose}
              </p>
            </div>
            {service.connected ? (
              <CheckCircle2
                className="h-5 w-5 shrink-0 text-pos"
                aria-label="연결됨"
              />
            ) : service.available ? (
              <a
                href={service.href}
                className="shrink-0 rounded-[2px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-accent-contrast transition-opacity hover:opacity-85"
              >
                연결
              </a>
            ) : (
              <span className="shrink-0 text-[13px] text-subtle">준비 중</span>
            )}
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function DeveloperSetupDialog({ onClose, authStatus }: SetupModalProps) {
  const origin = authStatus?.appUrl || "http://localhost:3000";

  return (
    <Dialog
      title="연동 및 API 키 설정"
      description={
        <>
          프로젝트 루트의 <code className="text-ink">.env.local</code>에 키를
          넣고 서버를 다시 시작하면 켜집니다.
        </>
      }
      onClose={onClose}
    >
      <div className="divide-y divide-hairline">
        {/* Gemini */}
        <div className="py-4 first:pt-0">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-ink">
              AI 선곡 엔진 (Gemini API)
            </span>
            {authStatus?.geminiConfigured ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-pos">
                <CheckCircle2 className="h-3.5 w-3.5" /> 연결됨
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
                <AlertCircle className="h-3.5 w-3.5" /> 미설정 (샘플 모드 동작
                중)
              </span>
            )}
          </div>
          <p className="text-xs leading-relaxed text-muted">
            Google AI Studio에서 발급한 키를{" "}
            <code className="rounded-[2px] bg-sheet-muted px-1.5 py-0.5 text-ink">
              GEMINI_API_KEY
            </code>
            에 입력하면 시드 작품과 조건에 맞춘 실시간 AI 큐레이션이 동작합니다.
          </p>
        </div>

        {/* YouTube */}
        <div className="py-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-ink">
              YouTube / YouTube Music 계정 저장
            </span>
            {authStatus?.youtubeConfigured ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-pos">
                <CheckCircle2 className="h-3.5 w-3.5" /> OAuth 준비됨
              </span>
            ) : (
              <span className="text-xs text-subtle">미설정</span>
            )}
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
            <li>
              • Google Cloud Console에서{" "}
              <strong className="text-ink-soft">YouTube Data API v3</strong>를
              사용 설정하고{" "}
              <strong className="text-ink-soft">
                OAuth 2.0 클라이언트 ID (웹 애플리케이션)
              </strong>
              를 생성하세요.
            </li>
            <li>
              • 승인된 리디렉션 URI 등록:
              <code className="mt-1 block rounded-[2px] border border-hairline bg-sheet-muted px-2.5 py-1.5 text-xs text-ink">
                {origin}/api/auth/youtube/callback
              </code>
            </li>
            <li>
              • 앱이 테스트 중 상태라면{" "}
              <strong className="text-ink-soft">
                대상(Audience) → 테스트 사용자
              </strong>
              에 본인 Gmail을 추가해야 403 오류가 나지 않습니다.
            </li>
            <li>
              • <code className="text-ink">GOOGLE_CLIENT_ID</code>,{" "}
              <code className="text-ink">GOOGLE_CLIENT_SECRET</code> (및
              선택적으로 <code className="text-ink">YOUTUBE_API_KEY</code>)를
              저장하세요.
            </li>
          </ul>
        </div>

        {/* Spotify */}
        <div className="py-4 last:pb-0">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-ink">
              Spotify 계정 저장
            </span>
            {authStatus?.spotifyConfigured ? (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-pos">
                <CheckCircle2 className="h-3.5 w-3.5" /> OAuth 준비됨
              </span>
            ) : (
              <span className="text-xs text-subtle">미설정</span>
            )}
          </div>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted">
            <li>
              • Spotify Developer Dashboard에서 앱을 만들고 Redirect URI를
              등록하세요:
              <code className="mt-1 block rounded-[2px] border border-hairline bg-sheet-muted px-2.5 py-1.5 text-xs text-ink">
                {origin}/api/auth/spotify/callback
              </code>
            </li>
            <li>
              • <code className="text-ink">127.0.0.1</code> 주소를 요구하는 경우{" "}
              <code className="text-ink">
                NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000
              </code>
              으로 맞추고 해당 주소로 접속하세요.
            </li>
            <li>
              • <code className="text-ink">SPOTIFY_CLIENT_ID</code>,{" "}
              <code className="text-ink">SPOTIFY_CLIENT_SECRET</code>를
              입력하세요.
            </li>
          </ul>
        </div>
      </div>

      <div className="mt-6 flex items-center justify-between border-t border-hairline pt-4 text-xs text-muted">
        <span>작품 검색과 커버 아트는 별도 키 없이 자동으로 불러옵니다.</span>
        <a
          href="https://aistudio.google.com/apikey"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 font-medium text-ink underline-offset-4 hover:underline"
        >
          Google AI Studio 열기 <ExternalLink className="h-3.5 w-3.5" />
        </a>
      </div>
    </Dialog>
  );
}
