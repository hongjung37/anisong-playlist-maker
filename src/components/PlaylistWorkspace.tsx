"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Pause,
  Play,
  Plus,
  Search,
  Share2,
  Shuffle,
  SlidersHorizontal,
  TrendingUp,
  Undo2,
  X,
  XCircle,
} from "lucide-react";
import { TrackCoverGrid } from "@/components/TrackCoverGrid";
import { TrackRow } from "@/components/TrackRow";
import type { ToastState } from "@/components/UndoToast";
import { GenerationProgress } from "@/components/GenerationProgress";
import { AutoGrowTextarea } from "@/components/ui/AutoGrowTextarea";
import { returnFocusToMenuButton } from "@/components/ui/menu-focus";
import { SetlistArcChart } from "@/components/SetlistArcChart";
import {
  arrangeByArc,
  captureOrder,
  insertByArc,
  keepSectionsInPlace,
  moveTrack,
  restoreOrder,
} from "@/lib/setlist-arc";
import { shouldIgnoreShortcut } from "@/lib/shortcuts";
import {
  getVisibleTrackEntries,
  replaceTrack,
  shuffleTracks,
} from "@/lib/playlist-utils";
import type {
  AuthStatus,
  GeneratedPlaylist,
  GenerationProgressState,
  PlaylistExportResponse,
  PlaylistGenerateRequest,
  PlaylistTrack,
  ThemeType,
  TrackPosition,
} from "@/types/playlist";

const THEME_FILTER_LABELS: Partial<Record<ThemeType, string>> = {
  OP: "OP",
  ED: "ED",
  INSERT: "삽입곡",
  OST: "OST",
  CHARACTER: "캐릭터송",
  VOCALOID: "보카로",
  UTAITE: "우타이테",
  RHYTHM: "리듬게임",
  DOUJIN: "동인",
};

const POPULARITY_LABELS: Record<number, string> = {
  1: "메이저",
  2: "밸런스",
  3: "마이너",
  4: "딥컷",
};

function summarizeSourceRequest(
  req?: GeneratedPlaylist["sourceRequest"]
): string | null {
  if (!req) return null;
  const parts: string[] = [];
  if (req.seeds?.length) parts.push(req.seeds.slice(0, 3).join(", "));
  if (req.moods?.length) parts.push(req.moods.slice(0, 2).join(" · "));
  if (req.popularityLevel) parts.push(POPULARITY_LABELS[req.popularityLevel]);
  if (req.era && req.era !== "ALL") parts.push(req.era);
  if (parts.length === 0) return null;
  return parts.join(" · ");
}

interface PlaylistWorkspaceProps extends Omit<SetlistEditorProps, "playlist"> {
  playlist: GeneratedPlaylist | null;
  loading: boolean;
  generationProgress?: GenerationProgressState | null;
}

export function PlaylistWorkspace({
  playlist,
  loading,
  generationProgress = null,
  ...editorProps
}: PlaylistWorkspaceProps) {
  if (loading) return <GenerationProgress progress={generationProgress} />;
  if (!playlist) return null;
  return <SetlistEditor playlist={playlist} {...editorProps} />;
}

interface SetlistEditorProps {
  playlist: GeneratedPlaylist;
  authStatus: AuthStatus | null;
  activeTrackId: string | null;
  isPlaying: boolean;
  onSelectTrack: (trackId: string) => void;
  onTogglePlayPause: () => void;
  onReplaceActiveTrack: (
    nextTrackId: string | null,
    stopPlaying?: boolean
  ) => void;
  onUpdatePlaylist: (updated: GeneratedPlaylist) => void;
  /** 가장 최근 셋리를 고친다. 그 사이 다른 셋리로 넘어갔으면 false. */
  onEditLatest: (
    edit: (latest: GeneratedPlaylist) => GeneratedPlaylist
  ) => boolean;
  onNotify?: (toast: Omit<ToastState, "id">) => void;
  onKnownTracksChanged?: () => void;
  onGenerateSpinoff?: (request: PlaylistGenerateRequest) => void;
  onOpenSetup: () => void;
  onOpenBuilder?: () => void;
  onOpenShare: () => void;
}

function SetlistEditor({
  playlist,
  authStatus,
  activeTrackId,
  isPlaying,
  onSelectTrack,
  onTogglePlayPause,
  onReplaceActiveTrack,
  onUpdatePlaylist,
  onEditLatest,
  onNotify,
  onKnownTracksChanged,
  onGenerateSpinoff,
  onOpenSetup,
  onOpenBuilder,
  onOpenShare,
}: SetlistEditorProps) {
  const [copied, setCopied] = useState(false);

  const [ytPrivacy, setYtPrivacy] = useState<"private" | "unlisted" | "public">(
    "private"
  );
  const [spPublic, setSpPublic] = useState<boolean>(false);

  const [exportingPlatform, setExportingPlatform] = useState<
    "youtube" | "spotify" | null
  >(null);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportResult, setExportResult] =
    useState<PlaylistExportResponse | null>(null);

  const [saveMenuOpen, setSaveMenuOpen] = useState(false);
  const [utilityMenuOpen, setUtilityMenuOpen] = useState(false);
  const [openActionMenuTrackId, setOpenActionMenuTrackId] = useState<
    string | null
  >(null);
  const [openSpinoffTrackId, setOpenSpinoffTrackId] = useState<string | null>(
    null
  );

  const [rerollingTrackId, setRerollingTrackId] = useState<string | null>(null);
  const [togglingKnownTrackId, setTogglingKnownTrackId] = useState<
    string | null
  >(null);
  const [extending, setExtending] = useState(false);
  const [extendInstruction, setExtendInstruction] = useState("");
  const [trackActionError, setTrackActionError] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<"list" | "covers">("list");
  const [themeFilter, setThemeFilter] = useState<ThemeType | "ALL">("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [onlyUnknown, setOnlyUnknown] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [selectedTrackId, setSelectedTrackId] = useState<string | null>(null);
  const [expandedTrackId, setExpandedTrackId] = useState<string | null>(null);
  const [showArc, setShowArc] = useState(true);

  const saveMenuRef = useRef<HTMLDivElement | null>(null);
  const utilityMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (saveMenuRef.current && !saveMenuRef.current.contains(target)) {
        setSaveMenuOpen(false);
      }
      if (utilityMenuRef.current && !utilityMenuRef.current.contains(target)) {
        setUtilityMenuOpen(false);
      }
      const el = e.target as HTMLElement | null;
      if (!el?.closest?.("[data-track-menu]")) {
        setOpenActionMenuTrackId(null);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        returnFocusToMenuButton();
        setSaveMenuOpen(false);
        setUtilityMenuOpen(false);
        setOpenActionMenuTrackId(null);
        setOpenSpinoffTrackId(null);
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const canResolveYouTube = Boolean(
    authStatus?.youtubeConnected || authStatus?.youtubeApiKeyConfigured
  );
  const effectiveActiveTrackId =
    activeTrackId && playlist.tracks.some((t) => t.id === activeTrackId)
      ? activeTrackId
      : null;

  // 응답을 기다리는 동안 재생이 다른 곡으로 넘어갈 수 있어 그때그때 읽는다.
  const activeTrackIdRef = useRef(effectiveActiveTrackId);
  useEffect(() => {
    activeTrackIdRef.current = effectiveActiveTrackId;
  });

  const handlePlayOrToggle = (trackId: string, isCurrent: boolean) => {
    if (isCurrent) {
      onTogglePlayPause();
    } else {
      onSelectTrack(trackId);
    }
  };

  const reorderTracks = (from: number, to: number) => {
    const next = moveTrack(playlist.tracks, from, to);
    if (next !== playlist.tracks) {
      onUpdatePlaylist({ ...playlist, tracks: next });
    }
  };

  /**
   * 되돌리기를 붙인 순서 변경. 셔플과 흐름 다듬기가 함께 쓴다.
   * 되돌릴 때는 그 사이 찾은 영상 같은 변경을 지우지 않도록 순서만 돌려놓는다.
   */
  const replaceOrder = (
    tracks: PlaylistTrack[],
    message: string,
    orderBeforeArrange: TrackPosition[] | undefined
  ) => {
    const previousOrder = captureOrder(playlist.tracks);
    const previousSaved = playlist.orderBeforeArrange;
    onUpdatePlaylist({ ...playlist, tracks, orderBeforeArrange });
    onNotify?.({
      message,
      onUndo: () =>
        onEditLatest((latest) => ({
          ...latest,
          tracks: restoreOrder(latest.tracks, previousOrder),
          orderBeforeArrange: previousSaved,
        })),
    });
  };

  const handleArrange = () => {
    const arranged = arrangeByArc(playlist.tracks);
    const unchanged = arranged.every(
      (track, i) =>
        track.id === playlist.tracks[i].id &&
        track.setlistSection === playlist.tracks[i].setlistSection
    );
    if (unchanged) {
      onNotify?.({ message: "이미 흐름에 맞게 정렬되어 있습니다." });
      return;
    }
    replaceOrder(
      arranged,
      "오프닝에서 앵콜까지 순서를 다듬었습니다.",
      // 다듬은 뒤 몇 곡을 옮기고 또 다듬어도 처음 순서로 돌아갈 수 있어야 한다.
      playlist.orderBeforeArrange ?? captureOrder(playlist.tracks)
    );
  };

  const handleRestoreOrder = () => {
    if (!playlist.orderBeforeArrange) return;
    replaceOrder(
      restoreOrder(playlist.tracks, playlist.orderBeforeArrange),
      "흐름을 다듬기 전 순서로 되돌렸습니다.",
      undefined
    );
  };

  /** 곡을 선택하고, 그 행이 화면에 보이도록 옮긴다. */
  const focusTrack = (trackId: string, options?: { expand?: boolean }) => {
    setSelectedTrackId(trackId);
    if (options?.expand) {
      setViewMode("list");
      setThemeFilter("ALL");
      setSearchQuery("");
      setOnlyUnknown(false);
      setExpandedTrackId(trackId);
    }
    // 상세 카드가 펼쳐진 다음 위치를 잡는다.
    requestAnimationFrame(() => {
      const row = document.getElementById(`track-row-${trackId}`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({
        behavior: "smooth",
        block: options?.expand ? "center" : "nearest",
      });
    });
  };

  const handleRerollTrack = async (track: PlaylistTrack, hint?: string) => {
    setOpenActionMenuTrackId(null);
    setRerollingTrackId(track.id);
    setTrackActionError(null);

    try {
      const res = await fetch("/api/playlist/reroll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playlist,
          trackId: track.id,
          ...(hint ? { hint } : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        track?: PlaylistTrack;
        error?: string;
      };
      if (!res.ok || !data.track) {
        throw new Error(data.error || "트랙 교체에 실패했습니다.");
      }

      const replacement = data.track;
      // 교체는 수십 초가 걸린다. 그동안 바뀐 순서나 제목 위에 반영한다.
      let stillThere = false;
      const applied = onEditLatest((latest) => {
        stillThere = latest.tracks.some((t) => t.id === track.id);
        return stillThere ? replaceTrack(latest, track.id, replacement) : latest;
      });
      if (!applied) return;
      if (!stillThere) {
        onNotify?.({
          message: `「${track.title}」 곡이 그 사이 빠져 교체하지 않았습니다.`,
        });
        return;
      }
      setSelectedTrackId((prev) => (prev === track.id ? replacement.id : prev));
      setExpandedTrackId((prev) => (prev === track.id ? replacement.id : prev));
      if (activeTrackIdRef.current === track.id) {
        onReplaceActiveTrack(replacement.id);
      }
      onNotify?.({
        message: `「${track.title}」 → 「${replacement.title}」 교체됨`,
        onUndo: () => {
          onEditLatest((latest) => replaceTrack(latest, replacement.id, track));
          if (activeTrackIdRef.current === replacement.id) {
            onReplaceActiveTrack(track.id);
          }
        },
      });
    } catch (err) {
      setTrackActionError(
        err instanceof Error ? err.message : "트랙 교체 중 오류가 발생했습니다."
      );
    } finally {
      setRerollingTrackId(null);
      window.dispatchEvent(new Event("anitune:quota-updated"));
    }
  };

  const handleToggleKnown = async (track: PlaylistTrack) => {
    const nextKnown = !track.inUserLibrary;
    setTogglingKnownTrackId(track.id);
    setTrackActionError(null);
    try {
      const res = await fetch("/api/user/known-track", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          track: {
            title: track.title,
            titleRomaji: track.titleRomaji,
            artist: track.artist,
            artistRomaji: track.artistRomaji,
            animeTitle: track.animeTitle,
            youtubeVideoId: track.youtubeVideoId,
            scene: track.scene,
          },
          known: nextKnown,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        throw new Error(data.error || "아는 곡 저장에 실패했습니다.");
      }

      onEditLatest((latest) => ({
        ...latest,
        tracks: latest.tracks.map((t) =>
          t.id === track.id ? { ...t, inUserLibrary: nextKnown } : t
        ),
      }));
      onKnownTracksChanged?.();
    } catch (err) {
      setTrackActionError(
        err instanceof Error
          ? err.message
          : "아는 곡 등록 중 오류가 발생했습니다."
      );
    } finally {
      setTogglingKnownTrackId(null);
    }
  };

  const handleExtendPlaylist = async () => {
    setExtending(true);
    setTrackActionError(null);
    try {
      const res = await fetch("/api/playlist/extend", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          playlist,
          addCount: 5,
          instruction: extendInstruction.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        tracks?: PlaylistTrack[];
        error?: string;
      };
      if (!res.ok || !Array.isArray(data.tracks)) {
        throw new Error(data.error || "곡 추가에 실패했습니다.");
      }

      const added = data.tracks;
      const addedIds = new Set(added.map((t) => t.id));
      let tracks: PlaylistTrack[] = [];
      const applied = onEditLatest((latest) => {
        tracks = insertByArc(latest.tracks, added);
        return { ...latest, tracks };
      });
      if (!applied) return;
      setExtendInstruction("");

      const perSection = new Map<string, number>();
      for (const track of tracks) {
        if (!addedIds.has(track.id)) continue;
        const section = track.setlistSection ?? "셋리";
        perSection.set(section, (perSection.get(section) ?? 0) + 1);
      }
      const summary = Array.from(perSection)
        .map(([section, count]) => `${section} ${count}곡`)
        .join(", ");
      onNotify?.({
        tone: "ok",
        message: `${added.length}곡을 추가했습니다: ${summary}`,
        onUndo: () =>
          onEditLatest((latest) => ({
            ...latest,
            tracks: latest.tracks.filter((t) => !addedIds.has(t.id)),
          })),
      });
    } catch (err) {
      setTrackActionError(
        err instanceof Error ? err.message : "셋리 확장 중 오류가 발생했습니다."
      );
    } finally {
      setExtending(false);
      window.dispatchEvent(new Event("anitune:quota-updated"));
    }
  };

  const removeTrack = (trackId: string) => {
    setOpenActionMenuTrackId(null);
    const removedIdx = playlist.tracks.findIndex((t) => t.id === trackId);
    const removedTrack = playlist.tracks[removedIdx];
    if (!removedTrack) return;

    const next = playlist.tracks.filter((t) => t.id !== trackId);
    const wasActive = effectiveActiveTrackId === trackId;

    onUpdatePlaylist({ ...playlist, tracks: next });
    if (selectedTrackId === trackId) {
      const neighbor = next[Math.min(removedIdx, next.length - 1)];
      if (neighbor) focusTrack(neighbor.id);
    }
    if (wasActive) {
      if (next.length === 0) {
        onReplaceActiveTrack(null, true);
      } else {
        const nextIdx = Math.min(removedIdx, next.length - 1);
        onReplaceActiveTrack(next[nextIdx].id);
      }
    }

    onNotify?.({
      message: `「${removedTrack.title}」 삭제됨`,
      onUndo: () => {
        const applied = onEditLatest((latest) => ({
          ...latest,
          tracks: [
            ...latest.tracks.slice(0, removedIdx),
            removedTrack,
            ...latest.tracks.slice(removedIdx),
          ],
        }));
        if (applied && wasActive) {
          onReplaceActiveTrack(removedTrack.id);
        }
      },
    });
  };

  const handlePlayAll = () => {
    if (playlist.tracks.length === 0) return;
    if (effectiveActiveTrackId) {
      onTogglePlayPause();
      return;
    }
    onSelectTrack(playlist.tracks[0].id);
  };

  const handleCopyText = async () => {
    setUtilityMenuOpen(false);
    const lines = [
      playlist.title,
      playlist.description,
      "",
      ...playlist.tracks.map(
        (t, i) =>
          `${i + 1}. ${t.title} - ${t.artist} [${t.animeTitle} ${t.themeLabel}]`
      ),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.({
        message: "브라우저가 복사를 막았습니다. 주소창의 권한을 확인해 주세요.",
      });
    }
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    setUtilityMenuOpen(false);
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    downloadFile(
      `${playlist.title.replace(/[^\w가-힣-]+/g, "_")}.json`,
      JSON.stringify(playlist, null, 2),
      "application/json"
    );
  };

  const handleDownloadM3u = () => {
    const lines = [
      "#EXTM3U",
      `#PLAYLIST:${playlist.title}`,
      ...playlist.tracks.flatMap((t) => [
        `#EXTINF:-1,${t.artist} - ${t.title} (${t.animeTitle} ${t.themeLabel})`,
        t.youtubeUrl,
      ]),
    ];
    downloadFile(
      `${playlist.title.replace(/[^\w가-힣-]+/g, "_")}.m3u8`,
      lines.join("\n"),
      "audio/x-mpegurl"
    );
  };

  const handleExport = async (platform: "youtube" | "spotify") => {
    setSaveMenuOpen(false);
    setExportingPlatform(platform);
    setExportError(null);
    setExportResult(null);

    try {
      const endpoint =
        platform === "youtube" ? "/api/export/youtube" : "/api/export/spotify";
      const body =
        platform === "youtube"
          ? {
              title: playlist.title,
              description: playlist.description,
              privacyStatus: ytPrivacy,
              tracks: playlist.tracks,
            }
          : {
              title: playlist.title,
              description: playlist.description,
              isPublic: spPublic,
              tracks: playlist.tracks,
            };

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "내보내기 중 오류가 발생했습니다.");
      }

      setExportResult(data as PlaylistExportResponse);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : "내보내기 요청에 실패했습니다."
      );
    } finally {
      setExportingPlatform(null);
      if (platform === "youtube") {
        window.dispatchEvent(new Event("anitune:quota-updated"));
      }
    }
  };

  const firstCover = playlist.tracks.find((t) => t.coverImage)?.coverImage;
  const showSpotify = Boolean(authStatus?.spotifyConnected);
  const conditionSummary = summarizeSourceRequest(playlist.sourceRequest);

  const availableThemeTypes = Array.from(
    new Set(playlist.tracks.map((t) => t.themeType))
  );
  const hasKnownMetadata = playlist.tracks.some(
    (t) => t.inUserLibrary !== undefined
  );
  const knownCount = playlist.tracks.filter((t) => t.inUserLibrary).length;
  const unknownCount = playlist.tracks.length - knownCount;
  const showOnlyUnknown = onlyUnknown && hasKnownMetadata && knownCount > 0;
  const baseEntries = getVisibleTrackEntries(playlist.tracks, showOnlyUnknown);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleEntries = baseEntries.filter(({ track }) => {
    if (themeFilter !== "ALL" && track.themeType !== themeFilter) return false;
    if (!normalizedQuery) return true;
    return [
      track.title,
      track.titleRomaji,
      track.artist,
      track.artistRomaji,
      track.animeTitle,
      track.themeLabel,
      track.reason,
    ]
      .filter(Boolean)
      .some((v) => v!.toLowerCase().includes(normalizedQuery));
  });

  const isFiltered =
    showOnlyUnknown || themeFilter !== "ALL" || Boolean(normalizedQuery);

  const handleShuffleTracks = () => {
    if (playlist.tracks.length < 2) return;
    replaceOrder(
      keepSectionsInPlace(
        playlist.tracks,
        shuffleTracks(playlist.tracks, effectiveActiveTrackId)
      ),
      "순서를 섞었습니다.",
      playlist.orderBeforeArrange
    );
  };

  const hasPlayableTrack =
    canResolveYouTube || playlist.tracks.some((t) => t.youtubeVideoId);
  const isPublicSite = authStatus?.deploymentMode === "public";

  const handleShortcut = (event: KeyboardEvent) => {
    if (shouldIgnoreShortcut(event)) return;
    // 한글 입력 상태에서도 동작하도록 글자가 아니라 키 위치로 판단한다.
    const { code, shiftKey } = event;
    // 누르고 있을 때 반복해도 되는 것은 이동뿐이다. X가 반복되면 곡이 줄줄이 빠진다.
    if (event.repeat && code !== "KeyJ" && code !== "KeyK") return;
    const run = (action: () => void) => {
      event.preventDefault();
      action();
    };

    if (code === "KeyS" && !shiftKey) return run(onOpenShare);
    if (code === "KeyG" && !shiftKey) {
      return run(() =>
        setViewMode((prev) => (prev === "list" ? "covers" : "list"))
      );
    }

    const position = visibleEntries.findIndex(
      ({ track }) => track.id === selectedTrackId
    );
    const selected = visibleEntries[position]?.track;

    if (code === "KeyJ" || code === "KeyK") {
      const step = code === "KeyJ" ? 1 : -1;
      if (shiftKey) {
        if (!selected || isFiltered) return;
        const from = visibleEntries[position].index;
        return run(() => {
          reorderTracks(from, from + step);
          focusTrack(selected.id);
        });
      }
      const target =
        position < 0
          ? visibleEntries[0]
          : visibleEntries[
              Math.min(visibleEntries.length - 1, Math.max(0, position + step))
            ];
      if (target) return run(() => focusTrack(target.track.id));
      return;
    }

    if (!selected || shiftKey) return;
    if (code === "Enter") {
      // 버튼과 링크 위에서는 원래 동작에 맡긴다.
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === "BUTTON" || tag === "A") return;
      return run(() => {
        setViewMode("list");
        setExpandedTrackId((prev) =>
          prev === selected.id ? null : selected.id
        );
      });
    }
    if (code === "KeyP") {
      if (!selected.youtubeVideoId && !canResolveYouTube) return;
      return run(() =>
        handlePlayOrToggle(selected.id, effectiveActiveTrackId === selected.id)
      );
    }
    if (code === "KeyR" && !rerollingTrackId && !extending) {
      return run(() => void handleRerollTrack(selected));
    }
    if (code === "KeyB" && !togglingKnownTrackId) {
      return run(() => void handleToggleKnown(selected));
    }
    if (code === "KeyX") return run(() => removeTrack(selected.id));
  };

  const handleShortcutRef = useRef(handleShortcut);
  useEffect(() => {
    handleShortcutRef.current = handleShortcut;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) =>
      handleShortcutRef.current(event);
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="space-y-6">
      {/* Editorial Liner Header */}
      <section className="border-b border-hairline pb-6">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          {firstCover && (
            <Image
              src={firstCover}
              alt={playlist.title}
              width={92}
              height={126}
              unoptimized
              className="hidden h-[126px] w-[92px] shrink-0 rounded-[2px] border border-hairline object-cover sm:block"
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span className="font-medium text-muted">
                {playlist.tracks.length}곡
              </span>
              {playlist.mode === "gemini" ? (
                <span className="rounded-[2px] border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-ink">
                  AI 큐레이션
                </span>
              ) : isPublicSite ? (
                <span className="rounded-[2px] border border-hairline-strong px-1.5 py-0.5 text-[11px] font-medium text-muted">
                  샘플 셋리
                </span>
              ) : (
                <button
                  type="button"
                  onClick={onOpenSetup}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-warn/30 bg-warn-soft px-1.5 py-0.5 text-[11px] font-medium text-warn hover:opacity-85"
                >
                  <AlertTriangle className="h-3 w-3" /> 샘플 셋리, AI 키
                  설정하기
                </button>
              )}
              {copied && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-pos">
                  <Check className="h-3 w-3" /> 목록 복사됨
                </span>
              )}
            </div>

            <AutoGrowTextarea
              value={playlist.title}
              maxLength={150}
              onChange={(e) =>
                onUpdatePlaylist({
                  ...playlist,
                  title: e.target.value.replace(/\n/g, " "),
                })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  e.currentTarget.blur();
                }
              }}
              aria-label="플레이리스트 제목"
              className="rounded-[2px] border border-transparent bg-transparent py-0.5 text-2xl font-bold leading-tight tracking-[-0.03em] text-ink transition-colors hover:border-hairline focus:border-ink focus:bg-sheet-muted focus:px-1.5 focus:outline-none sm:text-[32px]"
            />
            <AutoGrowTextarea
              value={playlist.description}
              maxLength={2000}
              onChange={(e) =>
                onUpdatePlaylist({
                  ...playlist,
                  description: e.target.value.replace(/\n/g, " "),
                })
              }
              aria-label="플레이리스트 설명"
              className="mt-1 max-w-[80ch] rounded-[2px] border border-transparent bg-transparent py-0.5 text-[13px] leading-relaxed text-muted transition-colors hover:border-hairline focus:border-ink focus:bg-sheet-muted focus:px-1.5 focus:outline-none"
            />
            <p className="mt-3 max-w-[74ch] border-l-2 border-hairline-strong pl-3 text-xs leading-relaxed text-ink-soft">
              {playlist.curatorSummary}
            </p>

            {/* Quiet one-line condition summary (clickable to open drawer) */}
            {conditionSummary && onOpenBuilder && (
              <button
                type="button"
                onClick={onOpenBuilder}
                className="mt-3 inline-flex max-w-full items-center gap-1.5 text-xs text-subtle transition hover:text-ink"
                title="선곡 조건 열기 (N)"
              >
                <SlidersHorizontal className="h-3 w-3 shrink-0" />
                <span className="truncate">{conditionSummary}</span>
              </button>
            )}

            {/* Action Strip */}
            <div className="mt-5 flex flex-wrap items-center gap-2">
              {hasPlayableTrack ? (
                <button
                  type="button"
                  onClick={handlePlayAll}
                  disabled={playlist.tracks.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-[2px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-accent-contrast transition hover:opacity-85 disabled:opacity-40"
                >
                  {effectiveActiveTrackId && isPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  {effectiveActiveTrackId
                    ? isPlaying
                      ? "일시정지"
                      : "이어서 재생"
                    : "전체 재생"}
                </button>
              ) : authStatus?.youtubeConfigured ? (
                <a
                  href="/api/auth/youtube/login"
                  className="inline-flex items-center gap-1.5 rounded-[2px] bg-accent px-3.5 py-2 text-[13px] font-semibold text-accent-contrast transition hover:opacity-85"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  YouTube 연결하고 재생
                </a>
              ) : null}

              <button
                type="button"
                onClick={onOpenShare}
                disabled={playlist.tracks.length === 0}
                title="공유 (S)"
                className={`inline-flex items-center gap-1.5 rounded-[2px] px-3.5 py-2 text-[13px] font-semibold transition disabled:opacity-40 ${
                  hasPlayableTrack || authStatus?.youtubeConfigured
                    ? "border border-ink text-ink hover:bg-accent-soft"
                    : "bg-accent text-accent-contrast hover:opacity-85"
                }`}
              >
                <Share2 className="h-3.5 w-3.5" />
                공유
              </button>

              {/* Unified Save Dropdown */}
              <div ref={saveMenuRef} data-menu className="relative">
                <button
                  type="button"
                  aria-expanded={saveMenuOpen}
                  onClick={() => setSaveMenuOpen((prev) => !prev)}
                  disabled={exportingPlatform !== null}
                  className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong bg-paper px-3 py-2 text-xs font-medium text-ink transition hover:border-ink hover:bg-accent-soft disabled:opacity-50"
                >
                  {exportingPlatform ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      저장 중...
                    </>
                  ) : (
                    <>
                      계정에 저장
                      <ChevronDown className="h-3 w-3 opacity-70" />
                    </>
                  )}
                </button>

                {saveMenuOpen && (
                  <div className="ed-fade-in absolute left-0 top-[calc(100%+6px)] z-40 w-72 rounded-[2px] border border-hairline bg-sheet p-3 shadow-[var(--shadow-pop)]">
                    <div className="space-y-3 text-xs">
                      <div>
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                authStatus?.youtubeConnected
                                  ? "bg-pos"
                                  : "bg-hairline-strong"
                              }`}
                            />
                            YouTube Music
                          </span>
                          <select
                            value={ytPrivacy}
                            onChange={(e) =>
                              setYtPrivacy(
                                e.target.value as
                                  "private" | "unlisted" | "public"
                              )
                            }
                            aria-label="YouTube 공개 설정"
                            className="rounded-[2px] border border-hairline bg-paper px-1.5 py-0.5 text-xs text-ink-soft"
                          >
                            <option value="private">비공개</option>
                            <option value="unlisted">일부 공개</option>
                            <option value="public">공개</option>
                          </select>
                        </div>
                        {authStatus?.youtubeConnected ? (
                          <button
                            type="button"
                            disabled={
                              exportingPlatform !== null ||
                              playlist.tracks.length === 0
                            }
                            onClick={() => void handleExport("youtube")}
                            className="w-full rounded-[2px] bg-accent py-1.5 text-xs font-semibold text-accent-contrast transition hover:opacity-85 disabled:opacity-45"
                          >
                            YouTube Music에 저장
                          </button>
                        ) : authStatus?.youtubeConfigured ? (
                          <a
                            href="/api/auth/youtube/login"
                            className="block w-full rounded-[2px] border border-hairline-strong py-1.5 text-center text-xs font-medium text-ink transition hover:border-ink hover:bg-accent-soft"
                          >
                            Google 로그인
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSaveMenuOpen(false);
                              onOpenSetup();
                            }}
                            className="w-full rounded-[2px] border border-hairline py-1.5 text-xs text-muted hover:border-ink hover:text-ink"
                          >
                            연동 설정 필요
                          </button>
                        )}
                      </div>

                      <div className="border-t border-hairline pt-3">
                        <div className="mb-1.5 flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                showSpotify ? "bg-pos" : "bg-hairline-strong"
                              }`}
                            />
                            Spotify
                          </span>
                          {showSpotify && (
                            <select
                              value={spPublic ? "public" : "private"}
                              onChange={(e) =>
                                setSpPublic(e.target.value === "public")
                              }
                              aria-label="Spotify 공개 설정"
                              className="rounded-[2px] border border-hairline bg-paper px-1.5 py-0.5 text-xs text-ink-soft"
                            >
                              <option value="private">비공개</option>
                              <option value="public">공개</option>
                            </select>
                          )}
                        </div>
                        {showSpotify ? (
                          <button
                            type="button"
                            disabled={
                              exportingPlatform !== null ||
                              playlist.tracks.length === 0
                            }
                            onClick={() => void handleExport("spotify")}
                            className="w-full rounded-[2px] border border-ink bg-paper py-1.5 text-xs font-semibold text-ink transition hover:bg-accent hover:text-accent-contrast disabled:opacity-45"
                          >
                            Spotify에 저장
                          </button>
                        ) : authStatus?.spotifyConfigured ? (
                          <a
                            href="/api/auth/spotify/login"
                            className="block w-full rounded-[2px] border border-hairline py-1.5 text-center text-xs text-muted transition hover:border-ink hover:text-ink"
                          >
                            Spotify 계정 연결하기
                          </a>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              setSaveMenuOpen(false);
                              onOpenSetup();
                            }}
                            className="w-full rounded-[2px] border border-hairline py-1.5 text-xs text-muted hover:border-ink hover:text-ink"
                          >
                            연동 설정 필요
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Copy / File Export Dropdown */}
              <div ref={utilityMenuRef} data-menu className="relative">
                <button
                  type="button"
                  aria-expanded={utilityMenuOpen}
                  onClick={() => setUtilityMenuOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-[2px] border border-hairline bg-paper px-3 py-2 text-xs font-medium text-muted transition hover:border-ink hover:text-ink"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>내보내기</span>
                </button>

                {utilityMenuOpen && (
                  <div className="ed-fade-in absolute left-0 top-[calc(100%+6px)] z-40 w-44 rounded-[2px] border border-hairline bg-sheet py-1 shadow-[var(--shadow-pop)]">
                    <button
                      type="button"
                      onClick={() => void handleCopyText()}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-ink-soft hover:bg-accent-soft hover:text-ink"
                    >
                      <Copy className="h-3.5 w-3.5 text-muted" />
                      텍스트 목록 복사
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadM3u}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-ink-soft hover:bg-accent-soft hover:text-ink"
                    >
                      <Download className="h-3.5 w-3.5 text-muted" />
                      M3U8 다운로드
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadJson}
                      className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-xs text-ink-soft hover:bg-accent-soft hover:text-ink"
                    >
                      <Download className="h-3.5 w-3.5 text-muted" />
                      JSON 다운로드
                    </button>
                  </div>
                )}
              </div>

              {onOpenBuilder && (
                <button
                  type="button"
                  onClick={onOpenBuilder}
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-[2px] border border-hairline bg-paper px-3 py-2 text-xs font-medium text-muted transition hover:border-ink hover:text-ink"
                  title="선곡 조건 열기 (N)"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  <span>조건 편집</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {exportError && (
          <div className="mt-4 flex items-start gap-2 rounded-[2px] border border-neg/25 bg-neg-soft p-3 text-xs text-neg">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{exportError}</span>
          </div>
        )}

        {exportResult && (
          <div className="mt-4 rounded-[2px] border border-pos/25 bg-pos-soft p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-pos">
                <CheckCircle2 className="h-4 w-4" />
                {exportResult.platform === "youtube"
                  ? "YouTube Music"
                  : "Spotify"}
                에 {exportResult.addedCount} / {exportResult.totalCount}곡이
                저장되었습니다
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={exportResult.playlistUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-[2px] bg-accent px-3 py-1 text-xs font-semibold text-accent-contrast hover:opacity-85"
                >
                  {exportResult.platform === "youtube"
                    ? "YouTube Music 열기"
                    : "Spotify 열기"}
                  <ExternalLink className="h-3 w-3" />
                </a>
                {exportResult.secondaryUrl && (
                  <a
                    href={exportResult.secondaryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-[2px] border border-hairline-strong bg-sheet px-2.5 py-1 text-xs font-medium text-ink-soft hover:text-ink"
                  >
                    YouTube 열기 <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            </div>

            {exportResult.results.some((r) => r.status !== "added") && (
              <div className="mt-2.5 space-y-1 border-t border-pos/20 pt-2 text-xs text-ink-soft">
                <div className="font-semibold text-warn">
                  저장하지 못한 곡 (
                  {exportResult.totalCount - exportResult.addedCount}곡)
                </div>
                {exportResult.results
                  .filter((r) => r.status !== "added")
                  .map((r) => (
                    <div key={r.trackId}>
                      • {r.title} ({r.artist}) — {r.reason}
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </section>

      {playlist.tracks.length > 1 && (
        <div className="border-b border-hairline pb-6">
          {showArc ? (
            <SetlistArcChart
              tracks={playlist.tracks}
              activeTrackId={effectiveActiveTrackId}
              selectedTrackId={selectedTrackId}
              onSelectTrack={(id) => focusTrack(id, { expand: true })}
              actions={
                <>
                  <button
                    type="button"
                    onClick={handleArrange}
                    disabled={playlist.tracks.length < 3}
                    title="곡은 그대로 두고 순서만 바꿉니다"
                    className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-ink disabled:opacity-40"
                  >
                    <TrendingUp className="h-3.5 w-3.5" />
                    흐름 다듬기
                  </button>
                  {playlist.orderBeforeArrange && (
                    <button
                      type="button"
                      onClick={handleRestoreOrder}
                      title="흐름을 다듬기 전 순서로 되돌립니다"
                      className="inline-flex items-center gap-1.5 rounded-[2px] border border-hairline-strong px-2.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-ink"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                      다듬기 전으로
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowArc(false)}
                    className="rounded-[2px] px-2 py-1.5 text-xs text-muted transition-colors hover:bg-accent-soft hover:text-ink"
                  >
                    접기
                  </button>
                </>
              }
            />
          ) : (
            <button
              type="button"
              onClick={() => setShowArc(true)}
              className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted transition-colors hover:text-ink"
            >
              <TrendingUp className="h-3.5 w-3.5" />
              셋리 흐름 펼치기
            </button>
          )}
        </div>
      )}

      {/* Filter Toolbar */}
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline pb-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                aria-pressed={themeFilter === "ALL"}
                onClick={() => setThemeFilter("ALL")}
                className={`border-b-[1.5px] pb-1 text-xs transition ${
                  themeFilter === "ALL"
                    ? "border-ink font-bold text-ink"
                    : "border-transparent text-muted hover:text-ink"
                }`}
              >
                전체
              </button>
              {availableThemeTypes.map((type) => (
                <button
                  key={type}
                  type="button"
                  aria-pressed={themeFilter === type}
                  onClick={() => setThemeFilter(type)}
                  className={`border-b-[1.5px] pb-1 text-xs transition ${
                    themeFilter === type
                      ? "border-ink font-bold text-ink"
                      : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {THEME_FILTER_LABELS[type] ?? type}
                </button>
              ))}
            </div>

            {hasKnownMetadata && knownCount > 0 && (
              <>
                <span className="h-3.5 w-px bg-hairline" aria-hidden="true" />
                <button
                  type="button"
                  aria-pressed={showOnlyUnknown}
                  onClick={() => setOnlyUnknown((prev) => !prev)}
                  className={`rounded-[2px] border px-2 py-0.5 text-xs font-medium tabular-nums transition ${
                    showOnlyUnknown
                      ? "border-accent bg-accent text-accent-contrast"
                      : "border-hairline text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  모르는 곡만 ({unknownCount})
                </button>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
              <input
                id="track-search-input"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="트랙 검색"
                aria-label="트랙 검색"
                className="w-40 rounded-[2px] border border-hairline bg-paper py-1 pl-8 pr-6 text-xs text-ink placeholder:text-subtle focus:w-52 focus:border-ink focus:outline-none sm:transition-[width]"
              />
              {!searchQuery && (
                <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-subtle">
                  /
                </kbd>
              )}
            </div>

            <div
              className="inline-flex items-center gap-0.5 rounded-[2px] border border-hairline p-0.5"
              role="group"
              aria-label="트랙 보기 방식"
            >
              <button
                type="button"
                aria-pressed={viewMode === "list"}
                onClick={() => setViewMode("list")}
                className={`rounded-[1px] px-2.5 py-0.5 text-xs font-medium transition ${
                  viewMode === "list"
                    ? "bg-accent font-semibold text-accent-contrast"
                    : "text-muted hover:text-ink"
                }`}
              >
                리스트
              </button>
              <button
                type="button"
                aria-pressed={viewMode === "covers"}
                onClick={() => setViewMode("covers")}
                className={`rounded-[1px] px-2.5 py-0.5 text-xs font-medium transition ${
                  viewMode === "covers"
                    ? "bg-accent font-semibold text-accent-contrast"
                    : "text-muted hover:text-ink"
                }`}
              >
                커버
              </button>
            </div>

            <button
              type="button"
              onClick={handleShuffleTracks}
              disabled={playlist.tracks.length < 2}
              title={
                effectiveActiveTrackId
                  ? "재생 중인 곡은 유지하고 나머지 트랙 순서 섞기"
                  : "트랙 순서 랜덤 셔플"
              }
              className="inline-flex items-center gap-1 rounded-[2px] border border-hairline px-2 py-1 text-xs font-medium text-muted transition hover:border-ink hover:text-ink disabled:opacity-40"
            >
              <Shuffle className="h-3 w-3" />
              <span className="hidden sm:inline">셔플</span>
            </button>
          </div>
        </div>

        {trackActionError && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-[2px] border border-neg/25 bg-neg-soft px-4 py-2 text-xs text-neg">
            <div className="flex items-center gap-2">
              <XCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{trackActionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setTrackActionError(null)}
              aria-label="오류 알림 닫기"
              className="opacity-75 hover:opacity-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

        {playlist.tracks.length === 0 ? (
          <div className="border-b border-hairline py-16 text-center">
            <p className="text-sm font-semibold text-ink">
              셋리가 비어 있습니다
            </p>
            <p className="mt-1 text-[13px] text-muted">
              방금 뺀 곡은 아래 알림에서 되돌릴 수 있습니다. 조건을 바꿔 새로
              만들어도 됩니다.
            </p>
            {onOpenBuilder && (
              <button
                type="button"
                onClick={onOpenBuilder}
                className="mt-4 rounded-[2px] bg-accent px-4 py-2 text-[13px] font-semibold text-accent-contrast transition hover:opacity-85"
              >
                새 셋리 만들기
              </button>
            )}
          </div>
        ) : visibleEntries.length === 0 ? (
          <div className="border-b border-hairline py-14 text-center text-xs text-muted">
            조건에 맞는 트랙이 없습니다.{" "}
            <button
              type="button"
              onClick={() => {
                setThemeFilter("ALL");
                setSearchQuery("");
                setOnlyUnknown(false);
              }}
              className="font-semibold text-ink underline underline-offset-4"
            >
              필터 초기화
            </button>
          </div>
        ) : viewMode === "covers" ? (
          <TrackCoverGrid
            entries={visibleEntries}
            effectiveActiveTrackId={effectiveActiveTrackId}
            isPlaying={isPlaying}
            canResolveYouTube={canResolveYouTube}
            onPlayOrToggle={handlePlayOrToggle}
          />
        ) : (
          <ol className="divide-y divide-hairline">
            {visibleEntries.map(({ track, index: idx }, visibleIdx) => {
              const isCurrent = effectiveActiveTrackId === track.id;
              const playableOnWeb = Boolean(
                track.youtubeVideoId || canResolveYouTube
              );
              const prevSection =
                visibleIdx > 0
                  ? visibleEntries[visibleIdx - 1]?.track.setlistSection
                  : null;
              const showSectionHeader =
                !isFiltered &&
                Boolean(track.setlistSection) &&
                track.setlistSection !== prevSection;

              return (
                <TrackRow
                  key={track.id}
                  track={track}
                  idx={idx}
                  tracks={playlist.tracks}
                  isSelected={selectedTrackId === track.id}
                  isExpanded={expandedTrackId === track.id}
                  onToggleExpanded={() => {
                    setSelectedTrackId(track.id);
                    setExpandedTrackId((prev) =>
                      prev === track.id ? null : track.id
                    );
                  }}
                  onSelectConnected={(id) => focusTrack(id, { expand: true })}
                  isCurrent={isCurrent}
                  isPlaying={isPlaying}
                  playableOnWeb={playableOnWeb}
                  showSpotify={showSpotify}
                  isFiltered={isFiltered}
                  showSectionHeader={showSectionHeader}
                  isRerolling={rerollingTrackId === track.id}
                  isTogglingKnown={togglingKnownTrackId === track.id}
                  isMenuOpen={openActionMenuTrackId === track.id}
                  isSpinoffOpen={openSpinoffTrackId === track.id}
                  isDragTarget={
                    !isFiltered &&
                    dragOverIndex === idx &&
                    dragIndex !== null &&
                    dragIndex !== idx
                  }
                  isDragging={dragIndex === idx}
                  extending={extending}
                  hasSpinoffHandler={Boolean(onGenerateSpinoff)}
                  onDragStart={(e) => {
                    if (isFiltered) return;
                    setDragIndex(idx);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", String(idx));
                  }}
                  onDragOver={(e) => {
                    if (isFiltered) return;
                    e.preventDefault();
                    if (dragOverIndex !== idx) setDragOverIndex(idx);
                  }}
                  onDrop={(e) => {
                    if (isFiltered) return;
                    e.preventDefault();
                    if (dragIndex !== null) reorderTracks(dragIndex, idx);
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onDragEnd={() => {
                    setDragIndex(null);
                    setDragOverIndex(null);
                  }}
                  onPlayOrToggle={() => handlePlayOrToggle(track.id, isCurrent)}
                  onReroll={(hint) => void handleRerollTrack(track, hint)}
                  onToggleKnown={() => void handleToggleKnown(track)}
                  onToggleMenu={() =>
                    setOpenActionMenuTrackId((prev) =>
                      prev === track.id ? null : track.id
                    )
                  }
                  onCloseMenu={() => {
                    returnFocusToMenuButton();
                    setOpenActionMenuTrackId(null);
                  }}
                  onToggleSpinoff={() =>
                    setOpenSpinoffTrackId((prev) =>
                      prev === track.id ? null : track.id
                    )
                  }
                  onCloseSpinoff={() => setOpenSpinoffTrackId(null)}
                  onGenerateSpinoff={onGenerateSpinoff}
                  onMove={(delta) => reorderTracks(idx, idx + delta)}
                  onRemove={() => removeTrack(track.id)}
                />
              );
            })}
          </ol>
        )}

        {/* Extend Bar */}
        <div className="mt-6 flex flex-col gap-2 border-t border-hairline pt-5 sm:flex-row sm:items-center">
          <input
            type="text"
            value={extendInstruction}
            onChange={(e) => setExtendInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (!extending && playlist.tracks.length > 0) {
                  void handleExtendPlaylist();
                }
              }
            }}
            maxLength={300}
            placeholder="추가 요청 메모 (선택: 후반부는 좀 더 빠른 템포로 이어줘)"
            className="min-w-0 flex-1 rounded-[2px] border border-hairline bg-paper px-3 py-2 text-xs text-ink placeholder:text-subtle focus:border-ink focus:outline-none"
          />
          <button
            type="button"
            disabled={extending || playlist.tracks.length === 0}
            onClick={() => void handleExtendPlaylist()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[2px] border border-hairline-strong bg-paper px-4 py-2 text-xs font-semibold text-ink transition hover:border-ink hover:bg-accent-soft disabled:opacity-45"
          >
            {extending ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                5곡 추가 중...
              </>
            ) : (
              <>
                <Plus className="h-3.5 w-3.5" />
                비슷한 결로 5곡 더 추가
              </>
            )}
          </button>
        </div>
      </section>
    </div>
  );
}
