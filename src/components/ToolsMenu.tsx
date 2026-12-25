"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, KeyRound, Keyboard, LogOut } from "lucide-react";
import { returnFocusToMenuButton } from "@/components/ui/menu-focus";
import { YouTubeQuotaBadge } from "@/components/YouTubeQuotaBadge";
import type { AuthStatus, YouTubeQuotaStatus } from "@/types/playlist";

interface ToolsMenuProps {
  authStatus: AuthStatus | null;
  youtubeQuota: YouTubeQuotaStatus | null;
  onUpdateQuota: (next: YouTubeQuotaStatus) => void;
  onLogout: (provider: "youtube" | "spotify") => void;
  onOpenSetup: () => void;
  onOpenShortcuts: () => void;
}

export function ToolsMenu({
  authStatus,
  youtubeQuota,
  onUpdateQuota,
  onLogout,
  onOpenSetup,
  onOpenShortcuts,
}: ToolsMenuProps) {
  const [open, setOpen] = useState(false);
  const isPublicSite = authStatus?.deploymentMode === "public";
  const hasAccounts = Boolean(
    authStatus?.youtubeConfigured ||
    authStatus?.spotifyConfigured ||
    authStatus?.youtubeConnected ||
    authStatus?.spotifyConnected
  );
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      returnFocusToMenuButton();
      setOpen(false);
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={menuRef} data-menu className="relative">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-[2px] border border-hairline-strong bg-transparent px-2.5 text-[13px] font-medium text-ink transition hover:border-ink hover:bg-accent-soft"
      >
        <span>도구</span>
        <ChevronDown className="h-3 w-3 opacity-70" />
      </button>

      {open && (
        <div className="ed-fade-in absolute right-0 top-[calc(100%+8px)] z-50 w-72 rounded-[2px] border border-hairline bg-sheet py-1.5 shadow-[var(--shadow-pop)]">
          {hasAccounts && (
            <div className="px-4 py-1.5 text-[11px] font-semibold tracking-[0.04em] text-subtle">
              계정 연결
            </div>
          )}

          {authStatus?.youtubeConnected ? (
            <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-ink-soft">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-pos" />
                <span className="truncate font-medium text-ink">
                  {authStatus.youtubeChannelName}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout("youtube");
                }}
                className="inline-flex shrink-0 items-center gap-1 text-xs text-muted hover:text-neg"
              >
                <LogOut className="h-3 w-3" /> 해제
              </button>
            </div>
          ) : authStatus?.youtubeConfigured ? (
            <a
              href="/api/auth/youtube/login"
              onClick={() => setOpen(false)}
              className="flex items-center justify-between px-4 py-2 text-xs font-medium text-ink-soft transition hover:bg-accent-soft hover:text-ink"
            >
              <span>YouTube 계정 연결</span>
              <span className="text-[11px] text-subtle">Google</span>
            </a>
          ) : null}

          {authStatus?.spotifyConnected ? (
            <div className="flex items-center justify-between gap-2 px-4 py-2 text-xs text-ink-soft">
              <span className="inline-flex min-w-0 items-center gap-2">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-pos" />
                <span className="truncate font-medium text-ink">
                  {authStatus.spotifyDisplayName}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onLogout("spotify");
                }}
                className="inline-flex shrink-0 items-center gap-1 text-xs text-muted hover:text-neg"
              >
                <LogOut className="h-3 w-3" /> 해제
              </button>
            </div>
          ) : authStatus?.spotifyConfigured ? (
            <a
              href="/api/auth/spotify/login"
              onClick={() => setOpen(false)}
              className="flex items-center justify-between px-4 py-2 text-xs font-medium text-ink-soft transition hover:bg-accent-soft hover:text-ink"
            >
              <span>Spotify 계정 연결</span>
              <span className="text-[11px] text-subtle">OAuth</span>
            </a>
          ) : null}

          {youtubeQuota && !isPublicSite && (
            <>
              {hasAccounts && <div className="my-1 h-px bg-hairline" />}
              <YouTubeQuotaBadge
                quota={youtubeQuota}
                onUpdateQuota={onUpdateQuota}
                embedded
              />
            </>
          )}

          <div className="my-1 h-px bg-hairline" />

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenSetup();
            }}
            className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-medium text-ink-soft transition hover:bg-accent-soft hover:text-ink"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRound className="h-3.5 w-3.5 text-muted" />
              {isPublicSite ? "계정 연결" : "연동 및 API 키 설정"}
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setOpen(false);
              onOpenShortcuts();
            }}
            className="flex w-full items-center justify-between px-4 py-2 text-left text-xs font-medium text-ink-soft transition hover:bg-accent-soft hover:text-ink"
          >
            <span className="inline-flex items-center gap-2">
              <Keyboard className="h-3.5 w-3.5 text-muted" />
              단축키 안내
            </span>
            <span className="text-[11px] text-subtle">?</span>
          </button>
        </div>
      )}
    </div>
  );
}
