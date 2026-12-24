"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Plus, X } from "lucide-react";
import { ArchiveView } from "@/components/ArchiveView";
import {
  PlaylistBuilder,
  type PlaylistBuilderHandle,
} from "@/components/PlaylistBuilder";
import {
  PlaylistPlayer,
  type PlayerViewMode,
  type PlaylistPlayerHandle,
} from "@/components/PlaylistPlayer";
import { PlaylistWorkspace } from "@/components/PlaylistWorkspace";
import { SetupModal } from "@/components/SetupModal";
import { ToolsMenu } from "@/components/ToolsMenu";
import { UndoToast, type ToastState } from "@/components/UndoToast";
import type {
  AuthStatus,
  CustomPreset,
  GeneratedPlaylist,
  GenerationProgressState,
  PlaylistGenerateRequest,
  PlaylistHistoryEntry,
  PlaylistTrack,
  StoredUserData,
  TasteProfile,
  WatchedAnimeItem,
  YouTubeQuotaStatus,
} from "@/types/playlist";

const LEGACY_TASTE_KEY = "anitune_taste_profile_v1";
const LEGACY_PLAYLIST_KEY = "anitune_last_playlist_v1";

type ActiveView = "setlist" | "archive";

const SHORTCUT_ITEMS = [
  { key: "/", desc: "트랙 · 보관함 · 시드 검색 포커스" },
  { key: "Space", desc: "재생 / 일시정지 (플레이어 활성 시)" },
  { key: "Shift + ← / →", desc: "이전 / 다음 트랙 이동" },
  { key: "N", desc: "선곡 조건 드로어 열기 / 닫기" },
  { key: "?", desc: "단축키 안내 열기 / 닫기" },
  { key: "Esc", desc: "열린 드로어 · 메뉴 · 모달 닫기" },
];

export default function HomePage() {
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [youtubeQuota, setYoutubeQuota] = useState<YouTubeQuotaStatus | null>(
    null
  );
  const [tasteProfile, setTasteProfile] = useState<TasteProfile | null>(null);
  const [playlist, setPlaylist] = useState<GeneratedPlaylist | null>(null);
  const [playlistHistory, setPlaylistHistory] = useState<
    PlaylistHistoryEntry[]
  >([]);
  const [customPresets, setCustomPresets] = useState<CustomPreset[]>([]);
  const [watchedAnime, setWatchedAnime] = useState<WatchedAnimeItem[]>([]);
  const [anilistUsername, setAnilistUsername] = useState<string | null>(null);
  const [hasOtherAccountData, setHasOtherAccountData] = useState(false);

  const [loading, setLoading] = useState(false);
  const [generationProgress, setGenerationProgress] =
    useState<GenerationProgressState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const [activeView, setActiveView] = useState<ActiveView>("setlist");
  const [builderDrawerOpen, setBuilderDrawerOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  // Persistent playback queue kept in HomePage so Archive browsing never stops audio
  const [queueTracks, setQueueTracks] = useState<PlaylistTrack[]>([]);
  const [playingPlaylistTitle, setPlayingPlaylistTitle] = useState<
    string | null
  >(null);
  const [playingPlaylistSnapshot, setPlayingPlaylistSnapshot] =
    useState<GeneratedPlaylist | null>(null);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [repeatAll, setRepeatAll] = useState(false);
  const [queueMatchesViewed, setQueueMatchesViewed] = useState(false);
  const [playerViewMode, setPlayerViewMode] = useState<PlayerViewMode>("full");

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("anitune_player_mode");
      if (saved === "full" || saved === "mini" || saved === "panel") {
        // Defer via queueMicrotask to satisfy react-hooks/set-state-in-effect
        queueMicrotask(() => setPlayerViewMode(saved));
      }
    } catch {
      // Ignore
    }
  }, []);

  const handleChangePlayerViewMode = (mode: PlayerViewMode) => {
    setPlayerViewMode(mode);
    try {
      window.localStorage.setItem("anitune_player_mode", mode);
    } catch {
      // Ignore
    }
  };

  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const builderRef = useRef<PlaylistBuilderHandle | null>(null);
  const playerRef = useRef<PlaylistPlayerHandle | null>(null);
  const toastSeqRef = useRef(0);

  const showToast = useCallback((next: Omit<ToastState, "id">) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, ...next });
  }, []);

  const fetchAuthAndUserState = useCallback(async () => {
    try {
      const [authRes, stateRes, watchedRes] = await Promise.all([
        fetch("/api/auth/status", { cache: "no-store" }),
        fetch("/api/user/state", { cache: "no-store" }),
        fetch("/api/user/watched-anime", { cache: "no-store" }),
      ]);

      if (authRes.ok) {
        const authData = (await authRes.json()) as AuthStatus;
        setAuthStatus(authData);
        if (authData.youtubeQuota) setYoutubeQuota(authData.youtubeQuota);
      }

      if (watchedRes.ok) {
        const watchedData = (await watchedRes.json()) as {
          items?: WatchedAnimeItem[];
        };
        if (Array.isArray(watchedData.items)) {
          setWatchedAnime(watchedData.items);
        }
      }

      if (stateRes.ok) {
        let userData = (await stateRes.json()) as StoredUserData;

        if (!userData.tasteProfile) {
          try {
            const legacyRaw = window.localStorage.getItem(LEGACY_TASTE_KEY);
            if (legacyRaw) {
              const legacyProfile = JSON.parse(legacyRaw) as TasteProfile;
              if (legacyProfile?.dna) {
                const migRes = await fetch("/api/user/state", {
                  method: "PUT",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ tasteProfile: legacyProfile }),
                });
                if (migRes.ok) {
                  userData = (await migRes.json()) as StoredUserData;
                }
              }
              window.localStorage.removeItem(LEGACY_TASTE_KEY);
            }
          } catch {
            // Ignore
          }
        }

        try {
          window.sessionStorage.removeItem(LEGACY_PLAYLIST_KEY);
        } catch {
          // Ignore
        }

        setTasteProfile(userData.tasteProfile);
        setPlaylist(userData.lastPlaylist);
        setPlaylistHistory(userData.playlistHistory ?? []);
        setCustomPresets(userData.customPresets ?? []);
        setAnilistUsername(userData.anilistUsername ?? null);
        setHasOtherAccountData(Boolean(userData.hasOtherAccountData));
      }
    } catch {
      // Ignore transient network errors
    }
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrateClientState() {
      const params = new URLSearchParams(window.location.search);
      const connected = params.get("connected");
      const authError = params.get("auth_error");
      if (active) {
        if (connected === "youtube") {
          setBanner({
            type: "ok",
            text: "YouTube 계정이 연결되었습니다. 내 플리를 불러오거나 완성된 셋리를 바로 저장할 수 있습니다.",
          });
        } else if (connected === "spotify") {
          setBanner({
            type: "ok",
            text: "Spotify 계정이 연결되었습니다. 이제 완성된 셋리를 바로 저장할 수 있습니다.",
          });
        } else if (authError) {
          setBanner({
            type: "err",
            text: `계정 연결 중 오류가 발생했습니다 (${authError}). 연동 설정 안내를 확인해 주세요.`,
          });
        }
      }

      if (connected || authError) {
        window.history.replaceState({}, "", "/");
      }

      if (active) await fetchAuthAndUserState();
    }

    void hydrateClientState();

    const refreshQuota = async () => {
      try {
        const res = await fetch("/api/youtube/quota", { cache: "no-store" });
        if (res.ok && active) {
          setYoutubeQuota((await res.json()) as YouTubeQuotaStatus);
        }
      } catch {
        // Ignore
      }
    };
    window.addEventListener("anitune:quota-updated", refreshQuota);

    return () => {
      active = false;
      window.removeEventListener("anitune:quota-updated", refreshQuota);
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [fetchAuthAndUserState]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable);

      if (e.key === "Escape") {
        if (shortcutsOpen) {
          setShortcutsOpen(false);
          return;
        }
        if (setupOpen) {
          setSetupOpen(false);
          return;
        }
        if (builderDrawerOpen) {
          setBuilderDrawerOpen(false);
          return;
        }
        return;
      }

      if (isInput || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === "?") {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      } else if (e.key === "n" || e.key === "N") {
        if (playlist || loading) {
          e.preventDefault();
          setActiveView("setlist");
          setBuilderDrawerOpen((prev) => !prev);
        }
      } else if (e.key === "/") {
        const seedSearch = document.getElementById(
          "seed-search-input"
        ) as HTMLInputElement | null;
        const trackSearch = document.getElementById(
          "track-search-input"
        ) as HTMLInputElement | null;
        const archiveSearch = document.getElementById(
          "archive-search-input"
        ) as HTMLInputElement | null;
        if (builderDrawerOpen && seedSearch) {
          e.preventDefault();
          seedSearch.focus();
        } else if (activeView === "archive" && archiveSearch) {
          e.preventDefault();
          archiveSearch.focus();
        } else if (activeView === "setlist" && trackSearch) {
          e.preventDefault();
          trackSearch.focus();
        } else if (seedSearch) {
          e.preventDefault();
          seedSearch.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeView,
    builderDrawerOpen,
    loading,
    playlist,
    setupOpen,
    shortcutsOpen,
  ]);

  const toggleTheme = () => {
    const isDark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("anitune_theme", isDark ? "dark" : "light");
    } catch {
      // Ignore
    }
  };

  const syncPlaylistToServer = (next: GeneratedPlaylist | null) => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(async () => {
      try {
        await fetch("/api/user/state", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lastPlaylist: next }),
        });
      } catch {
        // Ignore
      }
    }, 350);
  };

  const updatePlaylist = (next: GeneratedPlaylist | null) => {
    setPlaylist(next);
    if (next && queueMatchesViewed) {
      setQueueTracks(next.tracks);
      setPlayingPlaylistTitle(next.title);
      setPlayingPlaylistSnapshot(next);
    }
    syncPlaylistToServer(next);
  };

  const openHistoryPlaylist = (next: GeneratedPlaylist) => {
    setQueueMatchesViewed(
      Boolean(playingPlaylistSnapshot) &&
        next.title === playingPlaylistSnapshot?.title &&
        next.tracks[0]?.id === playingPlaylistSnapshot?.tracks[0]?.id
    );
    setPlaylist(next);
    setActiveView("setlist");
    syncPlaylistToServer(next);
  };

  const handleReturnToPlayingSetlist = () => {
    if (playingPlaylistSnapshot && !queueMatchesViewed) {
      setPlaylist(playingPlaylistSnapshot);
      setQueueMatchesViewed(true);
      syncPlaylistToServer(playingPlaylistSnapshot);
    }
    setActiveView("setlist");
  };

  const handleSelectTrackFromWorkspace = (trackId: string) => {
    if (playlist) {
      setQueueTracks(playlist.tracks);
      setPlayingPlaylistTitle(playlist.title);
      setPlayingPlaylistSnapshot(playlist);
      setQueueMatchesViewed(true);
    }
    setActiveTrackId(trackId);
  };

  const handleReplaceActiveTrack = (
    nextTrackId: string | null,
    stopPlaying = false
  ) => {
    setActiveTrackId(nextTrackId);
    if (stopPlaying) setIsPlaying(false);
  };

  const handleTrackResolved = (
    trackId: string,
    patch: Pick<
      PlaylistTrack,
      "youtubeVideoId" | "youtubeCandidateIds" | "youtubeUrl" | "youtubeMusicUrl"
    >
  ) => {
    const patchTrack = (t: PlaylistTrack): PlaylistTrack => {
      if (t.id !== trackId) return t;
      const fallbackCover =
        !t.coverImage &&
        patch.youtubeVideoId &&
        t.scene &&
        t.scene !== "anime"
          ? `https://i.ytimg.com/vi/${patch.youtubeVideoId}/hqdefault.jpg`
          : t.coverImage;
      return { ...t, ...patch, coverImage: fallbackCover };
    };

    setQueueTracks((prev) => prev.map(patchTrack));
    setPlayingPlaylistSnapshot((prev) =>
      prev && prev.tracks.some((t) => t.id === trackId)
        ? { ...prev, tracks: prev.tracks.map(patchTrack) }
        : prev
    );
    setPlaylist((prev) => {
      if (!prev || !prev.tracks.some((t) => t.id === trackId)) return prev;
      const updated = { ...prev, tracks: prev.tracks.map(patchTrack) };
      syncPlaylistToServer(updated);
      return updated;
    });
  };

  const handleUpdateCustomPresets = async (next: CustomPreset[]) => {
    setCustomPresets(next);
    try {
      await fetch("/api/user/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customPresets: next }),
      });
    } catch {
      // Ignore
    }
  };

  const handleTogglePinEntry = async (entryId: string) => {
    setPlaylistHistory((prev) =>
      prev.map((e) => (e.id === entryId ? { ...e, pinned: !e.pinned } : e))
    );
    try {
      const res = await fetch("/api/user/state", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "togglePin", id: entryId }),
      });
      if (res.ok) {
        const updated = (await res.json()) as StoredUserData;
        setPlaylistHistory(updated.playlistHistory ?? []);
      }
    } catch {
      // Ignore
    }
  };

  const handleDeleteHistoryEntry = async (entryId: string) => {
    const idx = playlistHistory.findIndex((entry) => entry.id === entryId);
    const removed = playlistHistory[idx];
    if (!removed) return;

    setPlaylistHistory((prev) => prev.filter((entry) => entry.id !== entryId));
    try {
      await fetch(
        `/api/user/state?target=historyEntry&id=${encodeURIComponent(entryId)}`,
        { method: "DELETE" }
      );
      showToast({
        message: `「${removed.title}」 보관함에서 삭제됨`,
        onUndo: () => {
          void (async () => {
            try {
              const res = await fetch("/api/user/state", {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  action: "restoreHistoryEntry",
                  entry: removed,
                  index: idx,
                }),
              });
              if (res.ok) {
                const updated = (await res.json()) as StoredUserData;
                setPlaylistHistory(updated.playlistHistory ?? []);
              }
            } catch {
              // Ignore
            }
          })();
        },
      });
    } catch {
      // Ignore
    }
  };

  const handleGenerate = async (request: PlaylistGenerateRequest) => {
    setBuilderDrawerOpen(false);
    setActiveView("setlist");
    setLoading(true);
    setGenerationProgress({
      stage: "preparing",
      message: "생성 요청을 서버로 전송 중입니다",
      percent: 8,
    });
    setError(null);
    setBanner(null);

    try {
      const res = await fetch("/api/playlist/generate", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/x-ndjson",
        },
        body: JSON.stringify(request),
      });

      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.includes("application/x-ndjson") || !res.body) {
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "플레이리스트 생성에 실패했습니다.");
        }

        const { playlistHistory: updatedHistory, ...generated } =
          data as GeneratedPlaylist & {
            playlistHistory?: PlaylistHistoryEntry[];
          };
        setQueueMatchesViewed(false);
        setPlaylist(generated);
        if (Array.isArray(updatedHistory)) setPlaylistHistory(updatedHistory);
        return;
      }

      type GenerateResultPayload = GeneratedPlaylist & {
        playlistHistory?: PlaylistHistoryEntry[];
      };

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finalPayload: GenerateResultPayload | null = null;

      const processLine = (line: string): GenerateResultPayload | null => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        const event = JSON.parse(trimmed) as
          | { type: "progress"; progress: GenerationProgressState }
          | { type: "result"; data: GenerateResultPayload }
          | { type: "error"; error: string };

        if (event.type === "progress") {
          setGenerationProgress(event.progress);
        } else if (event.type === "error") {
          throw new Error(event.error || "플레이리스트 생성에 실패했습니다.");
        } else if (event.type === "result") {
          return event.data;
        }
        return null;
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const maybeResult = processLine(line);
          if (maybeResult) finalPayload = maybeResult;
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        const maybeResult = processLine(buffer);
        if (maybeResult) finalPayload = maybeResult;
      }

      if (!finalPayload) {
        throw new Error("서버 응답에서 완성된 플레이리스트를 받지 못했습니다.");
      }

      const { playlistHistory: updatedHistory, ...generated } = finalPayload;
      setQueueMatchesViewed(false);
      setPlaylist(generated);
      if (Array.isArray(updatedHistory)) setPlaylistHistory(updatedHistory);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "요청 처리 중 오류가 발생했습니다."
      );
    } finally {
      setLoading(false);
      setGenerationProgress(null);
      window.dispatchEvent(new Event("anitune:quota-updated"));
    }
  };

  const handleLogout = async (provider: "youtube" | "spotify") => {
    await fetch(`/api/auth/${provider}/logout`, { method: "POST" });
    await fetchAuthAndUserState();
  };

  const hasPlaylistOrLoading = Boolean(playlist || loading);
  const showInlineBuilder = activeView === "setlist" && !hasPlaylistOrLoading;
  const knownTrackCount = playlist
    ? playlist.tracks.filter((t) => t.inUserLibrary).length
    : 0;
  const canResolveYouTube = Boolean(
    authStatus?.youtubeConnected || authStatus?.youtubeApiKeyConfigured
  );
  const effectiveActiveTrackId =
    activeTrackId && queueTracks.some((t) => t.id === activeTrackId)
      ? activeTrackId
      : null;

  return (
    <div className="min-h-screen bg-paper text-ink-soft">
      {/* Minimal 3-Column Editorial Header */}
      <header
        className={`sticky top-0 z-40 h-16 bg-paper/92 backdrop-blur-md transition-shadow ${
          scrolled
            ? "shadow-[0_1px_0_var(--hairline),0_4px_18px_rgba(1,43,85,0.05)] dark:shadow-[0_1px_0_var(--hairline),0_6px_24px_rgba(0,0,0,0.35)]"
            : "border-b border-hairline/70"
        }`}
      >
        <div className="mx-auto grid h-full max-w-[1440px] grid-cols-[1fr_auto_1fr] items-center gap-4 px-5 sm:px-7">
          <nav className="flex min-w-0 items-center gap-5" aria-label="주요 보기">
            <button
              type="button"
              onClick={() => setActiveView("setlist")}
              className={`relative whitespace-nowrap py-1.5 text-[13px] tracking-[-0.01em] transition ${
                activeView === "setlist"
                  ? "font-bold text-ink"
                  : "font-normal text-muted hover:text-ink"
              }`}
            >
              셋리
              <span
                className={`absolute bottom-0 left-0 right-0 h-[1.5px] bg-ink transition-transform duration-200 ${
                  activeView === "setlist" ? "scale-x-100" : "scale-x-0"
                }`}
              />
            </button>
            <button
              type="button"
              onClick={() => setActiveView("archive")}
              className={`relative inline-flex items-center gap-1.5 whitespace-nowrap py-1.5 text-[13px] tracking-[-0.01em] transition ${
                activeView === "archive"
                  ? "font-bold text-ink"
                  : "font-normal text-muted hover:text-ink"
              }`}
            >
              <span>보관함</span>
              {playlistHistory.length > 0 && (
                <span className="text-[11px] font-normal tabular-nums text-subtle">
                  {playlistHistory.length}
                </span>
              )}
              <span
                className={`absolute bottom-0 left-0 right-0 h-[1.5px] bg-ink transition-transform duration-200 ${
                  activeView === "archive" ? "scale-x-100" : "scale-x-0"
                }`}
              />
            </button>
          </nav>

          <div className="flex flex-col items-center justify-center text-center">
            <button
              type="button"
              onClick={() => setActiveView("setlist")}
              className="inline-flex items-baseline gap-2 leading-tight"
            >
              <span className="text-[18px] font-extrabold tracking-[-0.03em] text-ink">
                AniTune
              </span>
              <span className="hidden text-[11px] font-medium tracking-[0.06em] text-subtle sm:inline">
                Archive
              </span>
            </button>
            <div className="hidden items-center gap-3 text-[11px] text-muted sm:flex">
              {playlist ? (
                <>
                  <span>
                    트랙{" "}
                    <strong className="font-semibold tabular-nums text-ink">
                      {playlist.tracks.length}
                    </strong>
                    곡
                  </span>
                  {knownTrackCount > 0 && (
                    <span>
                      아는 곡{" "}
                      <strong className="font-semibold tabular-nums text-ink">
                        {knownTrackCount}
                      </strong>
                    </span>
                  )}
                </>
              ) : (
                <span>애니송 셋리 큐레이션</span>
              )}
              {authStatus?.youtubeConnected && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-pos" />
                  <span>YT</span>
                </span>
              )}
              {authStatus?.spotifyConnected && (
                <span className="inline-flex items-center gap-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-pos" />
                  <span>SP</span>
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-sm text-muted transition hover:bg-accent-soft hover:text-ink"
              title="다크룸 / 라이트 모드 전환"
              aria-label="다크룸 / 라이트 모드 전환"
            >
              ◐
            </button>

            <ToolsMenu
              authStatus={authStatus}
              youtubeQuota={youtubeQuota}
              onUpdateQuota={setYoutubeQuota}
              onLogout={(provider) => void handleLogout(provider)}
              onOpenSetup={() => setSetupOpen(true)}
              onOpenShortcuts={() => setShortcutsOpen(true)}
            />

            {hasPlaylistOrLoading && (
              <button
                type="button"
                onClick={() => {
                  setActiveView("setlist");
                  setBuilderDrawerOpen(true);
                }}
                className="inline-flex items-center gap-1 rounded-[2px] bg-accent px-3 py-1.5 text-xs font-semibold text-accent-contrast transition hover:opacity-85"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>새 셋리</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main
        className={`mx-auto px-5 py-6 sm:px-7 sm:py-8 ${
          effectiveActiveTrackId && playerViewMode === "panel"
            ? "max-w-[1440px] pb-28 xl:pr-[348px]"
            : effectiveActiveTrackId
              ? "max-w-[1280px] pb-28"
              : "max-w-[1280px]"
        }`}
      >
        {banner && (
          <div
            className={`mb-6 flex items-center justify-between gap-3 rounded-[2px] border px-4 py-2.5 text-xs ${
              banner.type === "ok"
                ? "border-pos/25 bg-pos-soft text-pos"
                : "border-neg/25 bg-neg-soft text-neg"
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.type === "ok" ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-medium opacity-75 hover:opacity-100"
            >
              닫기
            </button>
          </div>
        )}

        {error && (
          <div className="mb-6 flex items-center justify-between gap-2 rounded-[2px] border border-neg/25 bg-neg-soft px-4 py-2.5 text-xs text-neg">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button
              type="button"
              onClick={() => setError(null)}
              className="opacity-75 hover:opacity-100"
              aria-label="오류 닫기"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {/* Persistent Sequential Web Player */}
        {effectiveActiveTrackId && (
          <PlaylistPlayer
            ref={playerRef}
            tracks={queueTracks}
            activeTrackId={effectiveActiveTrackId}
            isPlaying={isPlaying}
            repeatAll={repeatAll}
            canResolveYouTube={canResolveYouTube}
            viewMode={playerViewMode}
            onChangeViewMode={handleChangePlayerViewMode}
            forceDocked={
              activeView !== "setlist" || !queueMatchesViewed
            }
            playingPlaylistTitle={
              activeView !== "setlist" || !queueMatchesViewed
                ? playingPlaylistTitle
                : null
            }
            onBackToSetlist={handleReturnToPlayingSetlist}
            onSelectTrack={(trackId) => setActiveTrackId(trackId)}
            onPlayingChange={setIsPlaying}
            onToggleRepeatAll={() => setRepeatAll((prev) => !prev)}
            onClosePlayer={() => {
              setActiveTrackId(null);
              setIsPlaying(false);
            }}
            onTrackResolved={handleTrackResolved}
            onVideoConfirmed={(title) =>
              showToast({
                tone: "ok",
                message: `「${title}」 연결 영상을 확정하고 캐시에 저장했습니다.`,
              })
            }
            onOpenSetup={() => setSetupOpen(true)}
          />
        )}

        {/* Setlist View */}
        {activeView === "setlist" && hasPlaylistOrLoading && (
          <PlaylistWorkspace
            playlist={playlist}
            loading={loading}
            generationProgress={generationProgress}
            authStatus={authStatus}
            activeTrackId={effectiveActiveTrackId}
            isPlaying={isPlaying}
            onSelectTrack={handleSelectTrackFromWorkspace}
            onTogglePlayPause={() => playerRef.current?.togglePlayPause()}
            onReplaceActiveTrack={handleReplaceActiveTrack}
            onUpdatePlaylist={updatePlaylist}
            onNotify={showToast}
            onGenerateSpinoff={(req) => void handleGenerate(req)}
            onOpenSetup={() => setSetupOpen(true)}
            onOpenBuilder={() => setBuilderDrawerOpen(true)}
          />
        )}

        {/* First-time centered intro */}
        {showInlineBuilder && (
          <div className="mx-auto max-w-2xl">
            <div className="mb-6 border-b border-hairline pb-5">
              <h1 className="text-2xl font-bold tracking-[-0.03em] text-ink sm:text-[26px]">
                작품의 흐름이 이어지는 애니송 셋리
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">
                좋아하는 작품과 분위기를 고르면 OP·ED·삽입곡의 결을 맞춘 셋리를 만들고 YouTube Music·Spotify에 바로 저장합니다.
              </p>
            </div>
          </div>
        )}

        {/* Persistent Builder */}
        <div
          className={
            showInlineBuilder
              ? "mx-auto max-w-2xl"
              : builderDrawerOpen
                ? "fixed inset-0 z-50 flex justify-end bg-[#0e2032]/40 backdrop-blur-[1px] dark:bg-black/65"
                : "hidden"
          }
          onClick={
            !showInlineBuilder && builderDrawerOpen
              ? (e) => {
                  if (e.target === e.currentTarget) setBuilderDrawerOpen(false);
                }
              : undefined
          }
        >
          <div
            className={
              showInlineBuilder
                ? "w-full"
                : "ed-fade-in relative h-full w-full max-w-[520px] overflow-y-auto border-l border-hairline bg-paper shadow-[0_0_48px_rgba(1,43,85,0.16)] dark:shadow-[0_0_48px_rgba(0,0,0,0.6)]"
            }
          >
            <PlaylistBuilder
              ref={builderRef}
              loading={loading}
              authStatus={authStatus}
              tasteProfile={tasteProfile}
              playlistHistory={playlistHistory}
              customPresets={customPresets}
              watchedAnime={watchedAnime}
              initialAnilistUsername={anilistUsername}
              isDrawer={!showInlineBuilder}
              onCloseDrawer={() => setBuilderDrawerOpen(false)}
              onChangeTasteProfile={setTasteProfile}
              onChangeCustomPresets={handleUpdateCustomPresets}
              onChangeWatchedAnime={setWatchedAnime}
              onGenerate={handleGenerate}
            />
          </div>
        </div>

        {/* Archive View */}
        {activeView === "archive" && (
          <ArchiveView
            playlist={playlist}
            playlistHistory={playlistHistory}
            customPresets={customPresets}
            authStatus={authStatus}
            hasOtherAccountData={hasOtherAccountData}
            hasPlaylistOrLoading={hasPlaylistOrLoading}
            onOpenHistoryPlaylist={openHistoryPlaylist}
            onTogglePinEntry={(id) => void handleTogglePinEntry(id)}
            onDeleteHistoryEntry={(id) => void handleDeleteHistoryEntry(id)}
            onRegenerateFromRequest={(req) => void handleGenerate(req)}
            onApplyPreset={(preset) => {
              builderRef.current?.applyPreset(preset.data);
              setActiveView("setlist");
              if (hasPlaylistOrLoading) setBuilderDrawerOpen(true);
            }}
            onDeletePreset={(id) =>
              void handleUpdateCustomPresets(
                customPresets.filter((p) => p.id !== id)
              )
            }
            onGoCreate={() => {
              setActiveView("setlist");
              if (hasPlaylistOrLoading) setBuilderDrawerOpen(true);
            }}
          />
        )}
      </main>

      <SetupModal
        open={setupOpen}
        onClose={() => setSetupOpen(false)}
        authStatus={authStatus}
      />

      <UndoToast
        toast={toast}
        hasDockedPlayer={Boolean(effectiveActiveTrackId)}
        onDismiss={() => setToast(null)}
      />

      {shortcutsOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0e2032]/45 p-4 backdrop-blur-[2px] dark:bg-black/70"
          role="dialog"
          aria-modal="true"
          aria-label="단축키 안내"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShortcutsOpen(false);
          }}
        >
          <div className="ed-fade-in relative w-full max-w-sm rounded-[2px] border border-hairline bg-sheet p-6 shadow-[0_20px_50px_rgba(1,43,85,0.14)] dark:shadow-[0_24px_60px_rgba(0,0,0,0.6)]">
            <button
              type="button"
              onClick={() => setShortcutsOpen(false)}
              className="absolute right-4 top-4 rounded-full p-1 text-muted hover:bg-accent-soft hover:text-ink"
              aria-label="닫기"
            >
              <X className="h-4 w-4" />
            </button>
            <h2 className="mb-4 text-sm font-bold text-ink">키보드 단축키</h2>
            <ul className="divide-y divide-hairline">
              {SHORTCUT_ITEMS.map((item) => (
                <li
                  key={item.key}
                  className="flex items-center justify-between gap-4 py-2.5 text-xs"
                >
                  <span className="text-muted">{item.desc}</span>
                  <kbd className="shrink-0 rounded-[2px] border border-hairline-strong bg-sheet-muted px-2 py-0.5 font-sans text-[11px] font-semibold text-ink">
                    {item.key}
                  </kbd>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
