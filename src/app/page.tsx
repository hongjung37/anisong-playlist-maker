"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Moon, Plus, Sun, X } from "lucide-react";
import { ArchiveView } from "@/components/ArchiveView";
import { BrandMark } from "@/components/BrandMark";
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
import { ShareDialog } from "@/components/ShareDialog";
import { ShortcutsDialog } from "@/components/ShortcutsDialog";
import { ToolsMenu } from "@/components/ToolsMenu";
import { UndoToast, type ToastState } from "@/components/UndoToast";
import { WelcomeIntro } from "@/components/WelcomeIntro";
import { WorkspaceSkeleton } from "@/components/WorkspaceSkeleton";
import { useFocusTrap } from "@/components/ui/useFocusTrap";
import { applyVideoPatch, type TrackVideoPatch } from "@/lib/playlist-utils";
import { isTypingEvent, shouldIgnoreShortcut } from "@/lib/shortcuts";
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

const KEEPALIVE_MAX_BYTES = 60_000;
/** 떠나면서 보내지 못한 긴 셋리. 같은 탭에서 다시 열면 이어서 저장한다. */
const UNSENT_KEY = "anitune_unsent_state_v1";

function writeUnsent(body: string | null) {
  try {
    if (body === null) window.sessionStorage.removeItem(UNSENT_KEY);
    else window.sessionStorage.setItem(UNSENT_KEY, body);
  } catch {
    // 저장 공간을 막아 둔 브라우저
  }
}

async function resendUnsent() {
  try {
    const body = window.sessionStorage.getItem(UNSENT_KEY);
    if (!body) return;
    const res = await fetch("/api/user/state", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body,
    });
    if (res.ok || res.status === 400) writeUnsent(null);
  } catch {
    // 연결되면 다음에 다시 보낸다.
  }
}

type ActiveView = "setlist" | "archive";

/** 제목은 샘플 셋리끼리 같을 수 있으므로 담긴 곡까지 비교한다. */
function isSameSetlist(
  a: GeneratedPlaylist | null,
  b: GeneratedPlaylist | null
): boolean {
  if (!a || !b) return false;
  return (
    a.title === b.title &&
    a.tracks.length === b.tracks.length &&
    a.tracks.every((track, i) => track.id === b.tracks[i].id)
  );
}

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

  const [stateStatus, setStateStatus] = useState<"loading" | "ready" | "error">(
    "loading"
  );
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
  const [shareOpen, setShareOpen] = useState(false);
  // 다른 셋리를 열면 편집 화면의 임시 상태(내보내기 결과, 필터)를 비우는 key
  const [playlistEpoch, setPlaylistEpoch] = useState(0);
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

  const [saveFailed, setSaveFailed] = useState(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 서버가 아직 받았다고 답하지 않은 셋리 */
  const unsavedRef = useRef<{
    playlist: GeneratedPlaylist | null;
    opensAnotherPlaylist?: boolean;
  } | null>(null);
  const builderRef = useRef<PlaylistBuilderHandle | null>(null);
  const drawerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<PlaylistPlayerHandle | null>(null);
  const toastSeqRef = useRef(0);

  const showToast = useCallback((next: Omit<ToastState, "id">) => {
    toastSeqRef.current += 1;
    setToast({ id: toastSeqRef.current, ...next });
  }, []);

  /** 남은 수정이 없거나 모두 저장했으면 true */
  const saveNow = useCallback(async (options?: { leaving?: boolean }) => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    const unsaved = unsavedRef.current;
    if (!unsaved) return true;
    const body = JSON.stringify({
      lastPlaylist: unsaved.playlist,
      opensAnotherPlaylist: unsaved.opensAnotherPlaylist,
    });
    // 페이지를 떠난 뒤에도 전송을 마친다. 브라우저가 64KB까지만 받아 주므로
    // 더 긴 셋리는 이 탭에 적어 두고 다시 열 때 보낸다.
    const keepalive =
      options?.leaving && new Blob([body]).size < KEEPALIVE_MAX_BYTES;
    if (options?.leaving && !keepalive) writeUnsent(body);
    try {
      const res = await fetch("/api/user/state", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body,
        keepalive,
      });
      if (res.ok && unsavedRef.current === unsaved) {
        unsavedRef.current = null;
        writeUnsent(null);
      }
      if (res.ok && unsaved.opensAnotherPlaylist && !options?.leaving) {
        const { playlistHistory: history } =
          (await res.json()) as StoredUserData;
        setPlaylistHistory(history);
      }
      setSaveFailed(!res.ok);
      return res.ok;
    } catch {
      setSaveFailed(true);
      return false;
    }
  }, []);

  // 고친 직후 새로고침하거나 로그인하러 떠나면 기다리던 저장이 사라진다.
  useEffect(() => {
    const onPageHide = () => void saveNow({ leaving: true });
    // 뒤로 가기로 화면이 그대로 돌아오면 끊긴 저장을 다시 보낸다.
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) void saveNow();
    };
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
      void saveNow({ leaving: true });
    };
  }, [saveNow]);

  // 늦게 도착한 상태 응답이 그 사이 새로 만든 셋리를 덮어쓰지 않게 하는 순번
  const stateRequestRef = useRef(0);

  const fetchAuthAndUserState = useCallback(async () => {
    stateRequestRef.current += 1;
    const requestId = stateRequestRef.current;
    const isStale = () => stateRequestRef.current !== requestId;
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

        if (isStale()) return;
        setTasteProfile(userData.tasteProfile);
        setPlaylist(userData.lastPlaylist);
        setPlaylistHistory(userData.playlistHistory ?? []);
        setCustomPresets(userData.customPresets ?? []);
        setAnilistUsername(userData.anilistUsername ?? null);
        setHasOtherAccountData(Boolean(userData.hasOtherAccountData));
        setStateStatus("ready");
      } else if (!isStale()) {
        setStateStatus("error");
      }
    } catch {
      if (isStale()) return;
      setStateStatus((prev) => (prev === "ready" ? prev : "error"));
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
            text:
              authError === "youtube_channel_unavailable"
                ? "YouTube 채널을 확인하지 못해 연결하지 않았습니다. 채널이 있는 계정인지 확인하고 잠시 뒤 다시 시도해 주세요."
                : `계정 연결 중 오류가 발생했습니다 (${authError}). 연동 설정 안내를 확인해 주세요.`,
          });
        }
      }

      if (connected || authError) {
        window.history.replaceState({}, "", "/");
      }

      await resendUnsent();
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
    };
  }, [fetchAuthAndUserState]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // 화면 전체 단축키. 곡에 대한 단축키는 PlaylistWorkspace가 처리한다.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat) return;
      if (builderDrawerOpen) {
        // 드로어 위에 다른 창이 떠 있으면 그 창이 먼저 처리한다.
        if (document.querySelectorAll('[role="dialog"]').length > 1) return;
        if (event.key === "Escape") {
          setBuilderDrawerOpen(false);
        } else if (event.code === "KeyN" && !isTypingEvent(event)) {
          event.preventDefault();
          setBuilderDrawerOpen(false);
        } else if (event.code === "Slash" && !isTypingEvent(event)) {
          event.preventDefault();
          document.getElementById("seed-search-input")?.focus();
        }
        return;
      }

      const isHelpKey = event.code === "Slash" && event.shiftKey;
      if (isHelpKey && shortcutsOpen) {
        event.preventDefault();
        setShortcutsOpen(false);
        return;
      }
      if (shouldIgnoreShortcut(event)) return;

      if (isHelpKey) {
        event.preventDefault();
        setShortcutsOpen(true);
      } else if (event.code === "KeyN" && !event.shiftKey) {
        if (playlist || loading) {
          event.preventDefault();
          setActiveView("setlist");
          setBuilderDrawerOpen(true);
        }
      } else if (event.code === "Slash") {
        const inputId =
          activeView === "archive"
            ? "archive-search-input"
            : "track-search-input";
        const input =
          document.getElementById(inputId) ??
          document.getElementById("seed-search-input");
        if (input) {
          event.preventDefault();
          input.focus();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeView, builderDrawerOpen, loading, playlist, shortcutsOpen]);

  const toggleTheme = () => {
    const isDark = document.documentElement.classList.toggle("dark");
    try {
      localStorage.setItem("anitune_theme", isDark ? "dark" : "light");
    } catch {
      // Ignore
    }
  };

  const syncPlaylistToServer = (next: GeneratedPlaylist | null) => {
    unsavedRef.current = { ...unsavedRef.current, playlist: next };
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => void saveNow(), 350);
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

  /** 다른 셋리로 넘어간다. 앞 셋리의 "실행 취소"가 새 셋리를 덮지 않게 한다. */
  const startNewEditor = () => {
    setPlaylistEpoch((n) => n + 1);
    setToast(null);
  };

  /**
   * 응답을 기다린 뒤나 "실행 취소"에서 셋리를 고칠 때 쓴다. 그 사이 바뀐 내용
   * 위에 적용하고, 다른 셋리로 넘어갔으면 아무것도 하지 않는다.
   */
  const latestRef = useRef({ playlist, playlistEpoch, updatePlaylist });
  useEffect(() => {
    latestRef.current = { playlist, playlistEpoch, updatePlaylist };
  });
  const editLatestPlaylist = (
    edit: (latest: GeneratedPlaylist) => GeneratedPlaylist
  ): boolean => {
    const latest = latestRef.current;
    if (!latest.playlist || latest.playlistEpoch !== playlistEpoch) {
      return false;
    }
    latest.updatePlaylist(edit(latest.playlist));
    return true;
  };

  /** 이미 있는 다른 셋리를 연다. 보던 셋리의 마지막 수정부터 저장한다. */
  const openPlaylist = async (
    next: GeneratedPlaylist,
    matchesQueue: boolean
  ) => {
    // 저장하지 못한 채 넘어가면 방금 고친 내용이 사라진다.
    // 저장하는 사이 또 고쳤으면 한 번 더 보낸다.
    if (!(await saveNow()) || !(await saveNow())) {
      showToast({
        message:
          "고친 내용을 저장하지 못해 다른 셋리를 열지 않았습니다. 연결을 확인하고 다시 눌러 주세요.",
      });
      return;
    }
    startNewEditor();
    setPlaylist(next);
    setQueueMatchesViewed(matchesQueue);
    setActiveView("setlist");
    unsavedRef.current = { playlist: next, opensAnotherPlaylist: true };
    void saveNow();
  };

  const openHistoryPlaylist = (next: GeneratedPlaylist) => {
    void openPlaylist(next, isSameSetlist(next, playingPlaylistSnapshot));
  };

  const handleReturnToPlayingSetlist = () => {
    if (playingPlaylistSnapshot && !queueMatchesViewed) {
      void openPlaylist(playingPlaylistSnapshot, true);
    } else {
      setActiveView("setlist");
    }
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

  const handleTrackResolved = (trackId: string, patch: TrackVideoPatch) => {
    const patchTrack = (t: PlaylistTrack): PlaylistTrack =>
      t.id === trackId ? applyVideoPatch(t, patch) : t;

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
      const data = (await res.json()) as StoredUserData & { error?: string };
      if (!res.ok) throw new Error(data.error);
      setPlaylistHistory(data.playlistHistory ?? []);
    } catch (err) {
      setPlaylistHistory((prev) =>
        prev.map((e) => (e.id === entryId ? { ...e, pinned: !e.pinned } : e))
      );
      showToast({
        message:
          (err instanceof Error && err.message) ||
          "고정하지 못했습니다. 연결을 확인해 주세요.",
      });
    }
  };

  const handleDeleteHistoryEntry = async (entryId: string) => {
    const idx = playlistHistory.findIndex((entry) => entry.id === entryId);
    const removed = playlistHistory[idx];
    if (!removed) return;

    setPlaylistHistory((prev) => prev.filter((entry) => entry.id !== entryId));
    try {
      const deleteRes = await fetch(
        `/api/user/state?target=historyEntry&id=${encodeURIComponent(entryId)}`,
        { method: "DELETE" }
      );
      if (!deleteRes.ok) throw new Error("delete failed");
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
      setPlaylistHistory((prev) =>
        prev.some((entry) => entry.id === entryId)
          ? prev
          : [...prev.slice(0, idx), removed, ...prev.slice(idx)]
      );
      showToast({ message: "삭제하지 못했습니다. 연결을 확인해 주세요." });
    }
  };

  /** 서버가 이미 저장한 새 셋리를 화면에 띄운다. */
  const showGenerated = ({
    playlistHistory: updatedHistory,
    ...generated
  }: GeneratedPlaylist & { playlistHistory?: PlaylistHistoryEntry[] }) => {
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    unsavedRef.current = null;
    writeUnsent(null);
    setQueueMatchesViewed(false);
    startNewEditor();
    setPlaylist(generated);
    setSaveFailed(false);
    if (Array.isArray(updatedHistory)) setPlaylistHistory(updatedHistory);
  };

  // 만드는 중에도 월드컵 결과 화면에서는 생성을 다시 누를 수 있다.
  const generatingRef = useRef(false);

  const handleGenerate = async (request: PlaylistGenerateRequest) => {
    setBuilderDrawerOpen(false);
    setActiveView("setlist");
    if (generatingRef.current) {
      showToast({
        message: "이미 셋리를 만들고 있습니다. 끝난 뒤 다시 시도해 주세요.",
      });
      return;
    }
    generatingRef.current = true;
    stateRequestRef.current += 1;
    startNewEditor();
    setStateStatus("ready");
    setLoading(true);
    setGenerationProgress({
      stage: "preparing",
      message: "생성 요청을 서버로 전송 중입니다",
      percent: 8,
    });
    setError(null);
    setBanner(null);

    try {
      // 저장이 생성보다 늦게 닿으면 고친 셋리가 보관함에 남지 않고 새 셋리를 덮는다.
      if (!(await saveNow())) {
        throw new Error(
          "고친 내용을 저장하지 못해 새 셋리를 만들지 않았습니다. 연결을 확인하고 다시 시도해 주세요."
        );
      }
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
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || "플레이리스트 생성에 실패했습니다.");
        }

        showGenerated(
          data as GeneratedPlaylist & {
            playlistHistory?: PlaylistHistoryEntry[];
          }
        );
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

      showGenerated(finalPayload);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "요청 처리 중 오류가 발생했습니다."
      );
    } finally {
      generatingRef.current = false;
      setLoading(false);
      setGenerationProgress(null);
      window.dispatchEvent(new Event("anitune:quota-updated"));
    }
  };

  const handleLogout = async (provider: "youtube" | "spotify") => {
    // 계정이 바뀐 뒤에 저장하면 다른 보관함에 들어간다.
    await saveNow();
    await fetch(`/api/auth/${provider}/logout`, { method: "POST" });
    await fetchAuthAndUserState();
  };

  const hasPlaylistOrLoading = Boolean(playlist || loading);
  const isRestoring =
    stateStatus === "loading" &&
    !hasPlaylistOrLoading &&
    activeView === "setlist";
  const showInlineBuilder =
    activeView === "setlist" && !hasPlaylistOrLoading && !isRestoring;
  const isDrawerVisible = builderDrawerOpen && !showInlineBuilder;
  useFocusTrap(drawerRef, isDrawerVisible);
  const canResolveYouTube = Boolean(
    authStatus?.youtubeConnected || authStatus?.youtubeApiKeyConfigured
  );
  const effectiveActiveTrackId =
    activeTrackId && queueTracks.some((t) => t.id === activeTrackId)
      ? activeTrackId
      : null;

  return (
    <div className="min-h-screen bg-paper text-ink-soft">
      <header
        className={`sticky top-0 z-40 h-14 border-b bg-paper transition-colors sm:h-16 ${
          scrolled ? "border-hairline-strong" : "border-hairline"
        }`}
      >
        <div className="mx-auto flex h-full max-w-[1440px] items-center gap-5 px-5 sm:gap-8 sm:px-7">
          <button
            type="button"
            onClick={() => setActiveView("setlist")}
            aria-label="AniTune 셋리 화면으로"
            className="flex shrink-0 items-center gap-2"
          >
            <BrandMark className="h-6 w-6" />
            <span className="hidden text-[17px] font-extrabold tracking-[-0.03em] text-ink sm:inline">
              AniTune
            </span>
          </button>

          <nav
            className="flex h-full min-w-0 items-stretch gap-5"
            aria-label="주요 보기"
          >
            {(
              [
                { view: "setlist", label: "셋리", count: 0 },
                {
                  view: "archive",
                  label: "보관함",
                  count: playlistHistory.length,
                },
              ] as const
            ).map(({ view, label, count }) => (
              <button
                key={view}
                type="button"
                aria-current={activeView === view ? "page" : undefined}
                onClick={() => setActiveView(view)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 pt-0.5 text-sm transition-colors ${
                  activeView === view
                    ? "border-ink font-bold text-ink"
                    : "border-transparent font-medium text-muted hover:text-ink"
                }`}
              >
                {label}
                {count > 0 && (
                  <span className="text-xs font-normal tabular-nums text-subtle">
                    {count}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex h-9 w-9 items-center justify-center rounded-[2px] text-muted transition-colors hover:bg-accent-soft hover:text-ink"
              title="밝은 화면과 어두운 화면 전환"
              aria-label="밝은 화면과 어두운 화면 전환"
            >
              <Sun className="hidden h-4 w-4 dark:block" />
              <Moon className="h-4 w-4 dark:hidden" />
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
                aria-label="새 셋리"
                onClick={() => {
                  setActiveView("setlist");
                  setBuilderDrawerOpen(true);
                }}
                className="inline-flex h-9 items-center gap-1 whitespace-nowrap rounded-[2px] bg-accent px-2.5 text-[13px] font-semibold text-accent-contrast transition-opacity hover:opacity-85 sm:px-3.5"
              >
                <Plus className="h-4 w-4" />
                <span className="hidden sm:inline">새 셋리</span>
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

        {stateStatus === "error" && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-warn/30 bg-warn-soft px-4 py-3 text-[13px] text-warn"
          >
            <span>
              저장된 셋리를 불러오지 못했습니다. 지금 새로 만들 수는 있지만 이전
              보관함은 보이지 않습니다.
            </span>
            <button
              type="button"
              onClick={() => {
                setStateStatus("loading");
                void fetchAuthAndUserState();
              }}
              className="font-semibold underline underline-offset-4"
            >
              다시 불러오기
            </button>
          </div>
        )}

        {saveFailed && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-[2px] border border-warn/30 bg-warn-soft px-4 py-3 text-[13px] text-warn"
          >
            <span>
              마지막으로 고친 내용을 저장하지 못했습니다. 새로고침하면 사라질 수
              있습니다.
            </span>
            <button
              type="button"
              onClick={() => void saveNow()}
              className="font-semibold underline underline-offset-4"
            >
              다시 저장
            </button>
          </div>
        )}

        {isRestoring && <WorkspaceSkeleton />}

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
            forceDocked={activeView !== "setlist" || !queueMatchesViewed}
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
            key={playlistEpoch}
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
            onEditLatest={editLatestPlaylist}
            onNotify={showToast}
            onGenerateSpinoff={(req) => void handleGenerate(req)}
            onOpenSetup={() => setSetupOpen(true)}
            onOpenBuilder={() => setBuilderDrawerOpen(true)}
            onOpenShare={() => setShareOpen(true)}
          />
        )}

        {showInlineBuilder && (
          <WelcomeIntro onStart={(request) => void handleGenerate(request)} />
        )}

        {/* Persistent Builder */}
        <div
          className={
            showInlineBuilder
              ? "mx-auto max-w-2xl"
              : builderDrawerOpen
                ? "fixed inset-0 z-50 flex justify-end bg-scrim"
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
            ref={drawerRef}
            {...(isDrawerVisible
              ? {
                  role: "dialog",
                  "aria-modal": true,
                  "aria-label": "선곡 조건",
                  tabIndex: -1,
                }
              : {})}
            className={
              showInlineBuilder
                ? "w-full"
                : "ed-fade-in relative h-full w-full max-w-[520px] outline-none overflow-y-auto border-l border-hairline bg-paper shadow-[var(--shadow-overlay)]"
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

      {setupOpen && (
        <SetupModal
          onClose={() => setSetupOpen(false)}
          authStatus={authStatus}
        />
      )}

      {shareOpen && playlist && (
        <ShareDialog playlist={playlist} onClose={() => setShareOpen(false)} />
      )}

      <UndoToast
        toast={toast}
        hasDockedPlayer={Boolean(effectiveActiveTrackId)}
        onDismiss={() => setToast(null)}
      />

      {shortcutsOpen && (
        <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />
      )}
    </div>
  );
}
