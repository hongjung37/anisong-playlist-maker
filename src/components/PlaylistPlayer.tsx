"use client";

import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import {
  AlertCircle,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Music2,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  SkipBack,
  SkipForward,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type { TrackVideoPatch } from "@/lib/playlist-utils";
import type { PlaylistTrack } from "@/types/playlist";

export type PlayerViewMode = "full" | "mini" | "panel";

interface YTPlayerInstance {
  loadVideoById: (videoId: string) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getVolume: () => number;
  setVolume: (volume: number) => void;
  isMuted: () => boolean;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    element: HTMLElement,
    options: {
      height?: string | number;
      width?: string | number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: () => void;
        onStateChange?: (event: { data: number }) => void;
        onError?: (event: { data: number }) => void;
      };
    }
  ) => YTPlayerInstance;
  PlayerState: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Browser only"));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytApiPromise) {
    return ytApiPromise;
  }

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT) {
        resolve(window.YT);
      } else {
        reject(new Error("YouTube IFrame API failed to initialize"));
      }
    };

    const existingScript = document.querySelector(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        ytApiPromise = null;
        reject(new Error("Failed to load YouTube IFrame API"));
      };
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "0:00";
  const whole = Math.floor(sec);
  const m = Math.floor(whole / 60);
  const s = whole % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export interface PlaylistPlayerHandle {
  togglePlayPause: () => void;
}

interface PlaylistPlayerProps {
  ref?: Ref<PlaylistPlayerHandle>;
  tracks: PlaylistTrack[];
  activeTrackId: string;
  isPlaying: boolean;
  repeatAll: boolean;
  canResolveYouTube: boolean;
  viewMode?: PlayerViewMode;
  onChangeViewMode?: (mode: PlayerViewMode) => void;
  forceDocked?: boolean;
  playingPlaylistTitle?: string | null;
  onBackToSetlist?: () => void;
  onSelectTrack: (trackId: string) => void;
  onPlayingChange: (playing: boolean) => void;
  onToggleRepeatAll: () => void;
  onClosePlayer: () => void;
  onTrackResolved: (trackId: string, patch: TrackVideoPatch) => void;
  onVideoConfirmed?: (trackTitle: string, videoId: string) => void;
  onOpenSetup: () => void;
}

export function PlaylistPlayer({
  ref,
  tracks,
  activeTrackId,
  isPlaying,
  repeatAll,
  canResolveYouTube,
  viewMode: controlledViewMode,
  onChangeViewMode,
  forceDocked = false,
  playingPlaylistTitle = null,
  onBackToSetlist,
  onSelectTrack,
  onPlayingChange,
  onToggleRepeatAll,
  onClosePlayer,
  onTrackResolved,
  onVideoConfirmed,
  onOpenSetup,
}: PlaylistPlayerProps) {
  const activeIndex = tracks.findIndex((t) => t.id === activeTrackId);
  const currentTrack = activeIndex >= 0 ? tracks[activeIndex] : tracks[0];
  const nextTrack =
    tracks.length > 0 && activeIndex >= 0
      ? activeIndex + 1 < tracks.length
        ? tracks[activeIndex + 1]
        : repeatAll
          ? tracks[0]
          : null
      : null;

  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const playerSectionRef = useRef<HTMLElement | null>(null);
  const hostWrapperRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const playerReadyRef = useRef(false);
  const loadedVideoIdRef = useRef<string | null>(null);

  const failedVideoIdsRef = useRef<Set<string>>(new Set());
  const retriedTrackIdsRef = useRef<Set<string>>(new Set());
  const resolvedAttemptedIdsRef = useRef<Set<string>>(new Set());
  /** 찾아봤지만 영상이 없던 곡. 재생 순서가 오면 건너뛴다. */
  const missingVideoIdsRef = useRef<Set<string>>(new Set());
  const consecutiveSkipsRef = useRef(0);
  const autoAdvanceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  const [resolving, setResolving] = useState(false);
  const [searchingMore, setSearchingMore] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [internalViewMode, setInternalViewMode] =
    useState<PlayerViewMode>("full");
  const [showVideoInPanel, setShowVideoInPanel] = useState(false);
  const [isScrolledPast, setIsScrolledPast] = useState(false);
  const [placeholderHeight, setPlaceholderHeight] = useState(0);

  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (next: PlayerViewMode) => {
    setInternalViewMode(next);
    onChangeViewMode?.(next);
  };

  // Playback progress & volume
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSeeking, setIsSeeking] = useState(false);
  const [volume, setVolume] = useState(80);
  const [muted, setMuted] = useState(false);

  // Manual candidate preview state (never modifies saved link until user clicks 확정)
  const [previewState, setPreviewState] = useState<{
    trackId: string;
    videoId: string;
  } | null>(null);
  const [extraCandidatesByTrack, setExtraCandidatesByTrack] = useState<
    Record<string, string[]>
  >({});

  const tracksRef = useRef(tracks);
  const currentTrackRef = useRef(currentTrack);
  const repeatAllRef = useRef(repeatAll);
  const canResolveRef = useRef(canResolveYouTube);
  const onSelectTrackRef = useRef(onSelectTrack);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const onTrackResolvedRef = useRef(onTrackResolved);

  useEffect(() => {
    tracksRef.current = tracks;
    currentTrackRef.current = currentTrack;
    repeatAllRef.current = repeatAll;
    canResolveRef.current = canResolveYouTube;
    onSelectTrackRef.current = onSelectTrack;
    onPlayingChangeRef.current = onPlayingChange;
    onTrackResolvedRef.current = onTrackResolved;
  }, [
    tracks,
    currentTrack,
    repeatAll,
    canResolveYouTube,
    onSelectTrack,
    onPlayingChange,
    onTrackResolved,
  ]);

  const savedVideoId = currentTrack?.youtubeVideoId ?? null;
  const candidatePool = currentTrack
    ? Array.from(
        new Set(
          [
            ...(savedVideoId ? [savedVideoId] : []),
            ...(currentTrack.youtubeCandidateIds ?? []),
            ...(extraCandidatesByTrack[currentTrack.id] ?? []),
          ].filter(Boolean)
        )
      )
    : [];

  const activePreviewVideoId =
    currentTrack && previewState?.trackId === currentTrack.id
      ? previewState.videoId
      : null;
  const currentVideoId = activePreviewVideoId ?? savedVideoId;
  const isPreviewDirty =
    Boolean(activePreviewVideoId) && activePreviewVideoId !== savedVideoId;
  const currentVideoIdRef = useRef(currentVideoId);
  useEffect(() => {
    currentVideoIdRef.current = currentVideoId;
  });
  const currentCandidateIdx = currentVideoId
    ? Math.max(0, candidatePool.indexOf(currentVideoId))
    : 0;

  const clearAutoAdvanceTimer = useCallback(() => {
    if (autoAdvanceTimerRef.current) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, []);

  const stepToAdjacent = useCallback(
    (delta: -1 | 1, reason: "user" | "ended" | "skip") => {
      clearAutoAdvanceTimer();
      const list = tracksRef.current;
      const cur = currentTrackRef.current;
      if (!cur || list.length === 0) return;

      const idx = list.findIndex((t) => t.id === cur.id);
      if (idx < 0) return;

      if (reason === "user") {
        consecutiveSkipsRef.current = 0;
        setNotice(null);
      }

      const candidateIdx = idx + delta;
      if (candidateIdx >= 0 && candidateIdx < list.length) {
        setPreviewState(null);
        setCurrentTime(0);
        setDuration(0);
        onSelectTrackRef.current(list[candidateIdx].id);
        return;
      }

      if (delta === 1 && candidateIdx >= list.length) {
        if (repeatAllRef.current) {
          setPreviewState(null);
          setCurrentTime(0);
          setDuration(0);
          onSelectTrackRef.current(list[0].id);
        } else {
          onPlayingChangeRef.current(false);
          if (reason === "ended") {
            setNotice("플레이리스트의 마지막 곡까지 재생했습니다.");
          } else if (reason === "skip") {
            setNotice("재생 가능한 다음 곡을 찾지 못해 종료했습니다.");
          }
        }
      }
    },
    [clearAutoAdvanceTimer]
  );

  const resolveSingleTrack = useCallback(
    async (track: PlaylistTrack, excludeVideoIds: string[] = []) => {
      const res = await fetch("/api/youtube/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tracks: [
            {
              id: track.id,
              scene: track.scene,
              themeType: track.themeType,
              title: track.title,
              titleRomaji: track.titleRomaji,
              artist: track.artist,
              artistRomaji: track.artistRomaji,
              animeTitleJapanese: track.animeTitleJapanese,
              animeTitleRomaji: track.animeTitleRomaji,
              themeLabel: track.themeLabel,
            },
          ],
          excludeVideoIds,
        }),
      });

      window.dispatchEvent(new Event("anitune:quota-updated"));

      const data = (await res.json().catch(() => ({}))) as {
        resolved?: Record<
          string,
          {
            youtubeVideoId: string;
            youtubeCandidateIds?: string[];
            youtubeUrl: string;
            youtubeMusicUrl: string;
            needsCheck?: boolean;
          }
        >;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || "영상 ID를 찾지 못했습니다.");
      }

      return data.resolved?.[track.id] ?? null;
    },
    []
  );

  /** 틀 수 없는 곡을 잠깐 보여 준 뒤 넘어간다. 모든 곡이 그러면 멈춘다. */
  const skipUnplayable = useCallback(
    (track: PlaylistTrack, reason: string) => {
      clearAutoAdvanceTimer();
      if (consecutiveSkipsRef.current + 1 >= tracksRef.current.length) {
        onPlayingChangeRef.current(false);
        setNotice(
          "재생 가능한 임베드 영상을 찾지 못했습니다. YT Music 외부 링크를 이용해 주세요."
        );
        return;
      }
      setNotice(`"${track.title}" ${reason} 1.2초 후 다음 곡으로 넘어갑니다.`);
      autoAdvanceTimerRef.current = setTimeout(() => {
        // 그 사이 다른 곡을 골랐으면 그 곡을 건너뛰지 않는다.
        if (currentTrackRef.current?.id !== track.id) return;
        consecutiveSkipsRef.current += 1;
        stepToAdjacent(1, "skip");
      }, 1200);
    },
    [clearAutoAdvanceTimer, stepToAdjacent]
  );

  const handlePlayerStateChangeRef = useRef<(state: number) => void>(() => {});
  const handlePlayerErrorRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    handlePlayerStateChangeRef.current = (state: number) => {
      const YT = window.YT;
      if (!YT) return;
      if (state === YT.PlayerState.PLAYING) {
        consecutiveSkipsRef.current = 0;
        setNotice(null);
        onPlayingChangeRef.current(true);
      } else if (state === YT.PlayerState.PAUSED) {
        onPlayingChangeRef.current(false);
      } else if (state === YT.PlayerState.ENDED) {
        onPlayingChangeRef.current(false);
        stepToAdjacent(1, "ended");
      }
    };
  }, [stepToAdjacent]);

  useEffect(() => {
    handlePlayerErrorRef.current = async () => {
      const cur = currentTrackRef.current;
      if (!cur) return;
      const failedId = loadedVideoIdRef.current ?? cur.youtubeVideoId;
      if (failedId) {
        failedVideoIdsRef.current.add(failedId);
      }

      // If previewing a candidate manually, just notify user instead of auto-mutating saved videoId
      if (
        previewState?.trackId === cur.id &&
        previewState.videoId !== cur.youtubeVideoId
      ) {
        setNotice(
          "이 후보 영상은 임베드 재생이 제한되어 있습니다. 다른 후보로 넘겨보세요."
        );
        return;
      }

      const nextLocalCandidate = cur.youtubeCandidateIds?.find(
        (id) => id && !failedVideoIdsRef.current.has(id)
      );
      if (nextLocalCandidate) {
        setNotice("임베드 제한 영상이라 대체 후보 영상으로 전환합니다...");
        onTrackResolvedRef.current(cur.id, {
          youtubeVideoId: nextLocalCandidate,
          youtubeCandidateIds: cur.youtubeCandidateIds,
          youtubeUrl: `https://www.youtube.com/watch?v=${nextLocalCandidate}`,
          youtubeMusicUrl: `https://music.youtube.com/watch?v=${nextLocalCandidate}`,
          // 재생이 막혀 자동으로 바꾼 것이지 곡명을 확인한 것은 아니다.
          needsCheck: cur.needsCheck,
        });
        return;
      }

      if (canResolveRef.current && !retriedTrackIdsRef.current.has(cur.id)) {
        retriedTrackIdsRef.current.add(cur.id);
        setResolving(true);
        setNotice(
          `"${cur.title}" 영상이 임베드 제한되어 대체 영상을 찾는 중...`
        );
        try {
          const found = await resolveSingleTrack(
            cur,
            Array.from(failedVideoIdsRef.current)
          );
          if (found && !failedVideoIdsRef.current.has(found.youtubeVideoId)) {
            onTrackResolvedRef.current(cur.id, {
              youtubeVideoId: found.youtubeVideoId,
              youtubeCandidateIds: found.youtubeCandidateIds,
              youtubeUrl: found.youtubeUrl,
              youtubeMusicUrl: found.youtubeMusicUrl,
              needsCheck: found.needsCheck,
            });
            setNotice(null);
            return;
          }
        } catch {
          // Fall through to auto-skip
        } finally {
          setResolving(false);
        }
      }

      skipUnplayable(cur, "재생이 제한되어");
    };
  }, [previewState, resolveSingleTrack, skipUnplayable]);

  // Resolve current track if missing youtubeVideoId
  useEffect(() => {
    if (!currentTrack || currentTrack.youtubeVideoId) return;
    if (!canResolveYouTube) return;
    if (missingVideoIdsRef.current.has(currentTrack.id)) {
      skipUnplayable(currentTrack, "영상을 찾지 못해");
      return;
    }
    if (resolvedAttemptedIdsRef.current.has(currentTrack.id)) return;

    const attemptedIds = resolvedAttemptedIdsRef.current;
    attemptedIds.add(currentTrack.id);
    let cancelled = false;
    let settled = false;

    async function runResolve() {
      setResolving(true);
      setNotice(`"${currentTrack.title}" 재생 영상을 찾는 중...`);
      try {
        const found = await resolveSingleTrack(currentTrack);
        settled = true;
        if (cancelled) return;
        if (found) {
          onTrackResolvedRef.current(currentTrack.id, {
            youtubeVideoId: found.youtubeVideoId,
            youtubeCandidateIds: found.youtubeCandidateIds,
            youtubeUrl: found.youtubeUrl,
            youtubeMusicUrl: found.youtubeMusicUrl,
            needsCheck: found.needsCheck,
          });
          setNotice(null);
        } else {
          // 곡 정보가 바뀌면서 이 effect가 다시 돌아 다음 곡으로 넘긴다.
          missingVideoIdsRef.current.add(currentTrack.id);
          onTrackResolvedRef.current(currentTrack.id, { needsCheck: true });
        }
      } catch (err) {
        if (!cancelled) {
          setNotice(
            err instanceof Error
              ? err.message
              : "영상 ID 조회 중 오류가 발생했습니다."
          );
        }
      } finally {
        if (!cancelled) setResolving(false);
      }
    }

    void runResolve();
    return () => {
      cancelled = true;
      // 답을 받기 전에 다른 곡으로 넘어갔다면 돌아왔을 때 다시 찾는다.
      if (!settled) attemptedIds.delete(currentTrack.id);
    };
  }, [canResolveYouTube, currentTrack, resolveSingleTrack, skipUnplayable]);

  // Silently prefetch next track when current track has a videoId
  useEffect(() => {
    if (!nextTrack || nextTrack.youtubeVideoId || !currentVideoId) return;
    if (!canResolveYouTube) return;
    if (resolvedAttemptedIdsRef.current.has(nextTrack.id)) return;

    const timer = setTimeout(() => {
      // 타이머가 실제로 돈 다음에 표시한다. 먼저 표시하면 1.5초 안에 곡을 넘겼을 때
      // 조회한 적 없는 곡이 "이미 시도함"으로 남아 끝내 재생되지 않는다.
      resolvedAttemptedIdsRef.current.add(nextTrack.id);
      void resolveSingleTrack(nextTrack)
        .then((found) => {
          if (found) {
            onTrackResolvedRef.current(nextTrack.id, {
              youtubeVideoId: found.youtubeVideoId,
              youtubeCandidateIds: found.youtubeCandidateIds,
              youtubeUrl: found.youtubeUrl,
              youtubeMusicUrl: found.youtubeMusicUrl,
              needsCheck: found.needsCheck,
            });
          } else {
            missingVideoIdsRef.current.add(nextTrack.id);
            onTrackResolvedRef.current(nextTrack.id, { needsCheck: true });
          }
        })
        .catch(() => {
          // 이 곡 차례가 오면 다시 찾고, 그때도 안 되면 이유를 보여 준다.
          resolvedAttemptedIdsRef.current.delete(nextTrack.id);
        });
    }, 1500);

    return () => clearTimeout(timer);
  }, [canResolveYouTube, currentVideoId, nextTrack, resolveSingleTrack]);

  // Initialize YT.Player once on first available videoId, then reuse loadVideoById
  useEffect(() => {
    if (!currentVideoId) {
      // 영상이 없는 곡의 이름 아래에서 앞 곡이 계속 나오지 않게 한다.
      if (playerRef.current && playerReadyRef.current) {
        loadedVideoIdRef.current = null;
        playerRef.current.pauseVideo();
      }
      return;
    }
    if (!hostWrapperRef.current) return;

    if (playerRef.current && playerReadyRef.current) {
      if (loadedVideoIdRef.current !== currentVideoId) {
        loadedVideoIdRef.current = currentVideoId;
        playerRef.current.loadVideoById(currentVideoId);
      }
      return;
    }

    if (playerRef.current) return;

    let cancelled = false;
    const wrapper = hostWrapperRef.current;

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !wrapper || playerRef.current) return;

        wrapper.innerHTML = "";
        const targetEl = document.createElement("div");
        wrapper.appendChild(targetEl);

        loadedVideoIdRef.current = currentVideoId;
        const player = new YT.Player(targetEl, {
          width: "100%",
          height: "100%",
          videoId: currentVideoId,
          playerVars: {
            autoplay: 1,
            rel: 0,
            playsinline: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: () => {
              if (playerRef.current !== player) return;
              playerReadyRef.current = true;
              try {
                player.setVolume(volume);
              } catch {
                // Ignore volume init issues
              }
              // 준비되는 사이 다른 곡을 골랐으면 그 곡을 튼다.
              const latestId = currentVideoIdRef.current;
              if (latestId === loadedVideoIdRef.current) return;
              loadedVideoIdRef.current = latestId;
              if (latestId) player.loadVideoById(latestId);
              else player.pauseVideo();
            },
            onStateChange: (event) => {
              handlePlayerStateChangeRef.current(event.data);
            },
            onError: () => {
              void handlePlayerErrorRef.current();
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          setNotice("YouTube 플레이어를 불러오지 못했습니다.");
        }
      });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentVideoId]);

  // Poll playback progress while playing
  useEffect(() => {
    if (!isPlaying || isSeeking) return;
    const timer = setInterval(() => {
      const p = playerRef.current;
      if (!p || !playerReadyRef.current) return;
      try {
        const cur = p.getCurrentTime?.() ?? 0;
        const dur = p.getDuration?.() ?? 0;
        setCurrentTime(cur);
        if (dur > 0) setDuration(dur);
      } catch {
        // Ignore transient API reads
      }
    }, 500);
    return () => clearInterval(timer);
  }, [isPlaying, isSeeking]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        const scrolledPast =
          !entry.isIntersecting && entry.boundingClientRect.top < 0;
        if (scrolledPast) {
          const measured = playerSectionRef.current?.offsetHeight ?? 0;
          if (measured > 0) {
            setPlaceholderHeight(measured);
          }
        }
        setIsScrolledPast(scrolledPast);
      },
      { threshold: 0 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const wrapper = hostWrapperRef.current;
    return () => {
      clearAutoAdvanceTimer();
      playerReadyRef.current = false;
      loadedVideoIdRef.current = null;
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      if (wrapper) {
        wrapper.innerHTML = "";
      }
    };
  }, [clearAutoAdvanceTimer]);

  const handleTogglePlayPause = useCallback(() => {
    if (!playerRef.current || !playerReadyRef.current) return;
    if (isPlaying) {
      playerRef.current.pauseVideo();
    } else {
      playerRef.current.playVideo();
    }
  }, [isPlaying]);

  useImperativeHandle(ref, () => ({
    togglePlayPause: handleTogglePlayPause,
  }), [handleTogglePlayPause]);

  const handleSeekCommit = (nextSec: number) => {
    setIsSeeking(false);
    setCurrentTime(nextSec);
    try {
      playerRef.current?.seekTo?.(nextSec, true);
    } catch {
      // Ignore seek errors
    }
  };

  const handleVolumeChange = (nextVol: number) => {
    setVolume(nextVol);
    if (nextVol > 0 && muted) {
      setMuted(false);
      try {
        playerRef.current?.unMute?.();
      } catch {
        // Ignore
      }
    }
    try {
      playerRef.current?.setVolume?.(nextVol);
    } catch {
      // Ignore
    }
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    try {
      if (nextMuted) playerRef.current?.mute?.();
      else playerRef.current?.unMute?.();
    } catch {
      // Ignore
    }
  };

  const handleCycleCandidate = (delta: -1 | 1) => {
    if (!currentTrack || candidatePool.length <= 1) return;
    const nextIdx =
      (currentCandidateIdx + delta + candidatePool.length) %
      candidatePool.length;
    setNotice(null);
    setPreviewState({
      trackId: currentTrack.id,
      videoId: candidatePool[nextIdx],
    });
  };

  const handleSearchMoreCandidates = async () => {
    if (!currentTrack || searchingMore) return;
    if (!canResolveYouTube) {
      onOpenSetup();
      return;
    }
    setSearchingMore(true);
    setNotice("다른 YouTube 영상 후보를 찾는 중...");
    try {
      const found = await resolveSingleTrack(currentTrack, candidatePool);
      if (found) {
        const merged = Array.from(
          new Set([
            ...candidatePool,
            found.youtubeVideoId,
            ...(found.youtubeCandidateIds ?? []),
          ])
        ).filter(Boolean);
        setExtraCandidatesByTrack((prev) => ({
          ...prev,
          [currentTrack.id]: merged,
        }));
        setPreviewState({
          trackId: currentTrack.id,
          videoId: found.youtubeVideoId,
        });
        setNotice("새 후보를 불러왔습니다. 마음에 들면 '확정'을 눌러 저장하세요.");
      } else {
        setNotice("추가로 찾은 영상 후보가 없습니다.");
      }
    } catch (err) {
      setNotice(
        err instanceof Error
          ? err.message
          : "추가 후보 검색 중 오류가 발생했습니다."
      );
    } finally {
      setSearchingMore(false);
    }
  };

  const handleConfirmCandidate = async () => {
    if (!currentTrack || !activePreviewVideoId || confirming) return;
    setConfirming(true);
    try {
      const res = await fetch("/api/youtube/resolve", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          track: {
            title: currentTrack.title,
            titleRomaji: currentTrack.titleRomaji,
            artist: currentTrack.artist,
            artistRomaji: currentTrack.artistRomaji,
          },
          videoId: activePreviewVideoId,
          candidateVideoIds: candidatePool,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        youtubeVideoId?: string;
        youtubeCandidateIds?: string[];
        youtubeUrl?: string;
        youtubeMusicUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.youtubeVideoId) {
        throw new Error(data.error || "영상 확정에 실패했습니다.");
      }

      onTrackResolved(currentTrack.id, {
        youtubeVideoId: data.youtubeVideoId,
        youtubeCandidateIds: data.youtubeCandidateIds,
        youtubeUrl:
          data.youtubeUrl ??
          `https://www.youtube.com/watch?v=${data.youtubeVideoId}`,
        youtubeMusicUrl:
          data.youtubeMusicUrl ??
          `https://music.youtube.com/watch?v=${data.youtubeVideoId}`,
      });
      setPreviewState(null);
      setNotice(null);
      onVideoConfirmed?.(currentTrack.title, data.youtubeVideoId);
    } catch (err) {
      setNotice(
        err instanceof Error ? err.message : "영상 확정 중 오류가 발생했습니다."
      );
    } finally {
      setConfirming(false);
    }
  };

  // Global keyboard shortcuts while web player is open
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT", "BUTTON", "A"].includes(
            target.tagName
          ) ||
          target.closest('[role="dialog"]'))
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;

      if (event.code === "Space" && !event.shiftKey) {
        if (!currentVideoId) return;
        event.preventDefault();
        handleTogglePlayPause();
      } else if (event.shiftKey && event.key === "ArrowLeft") {
        event.preventDefault();
        stepToAdjacent(-1, "user");
      } else if (event.shiftKey && event.key === "ArrowRight") {
        event.preventDefault();
        stepToAdjacent(1, "user");
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [currentVideoId, handleTogglePlayPause, stepToAdjacent]);

  // Sync Media Session
  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !("mediaSession" in navigator) ||
      !currentTrack
    ) {
      return;
    }
    const mediaSession = navigator.mediaSession;
    if (typeof MediaMetadata !== "undefined") {
      mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: `${currentTrack.animeTitle} · ${currentTrack.themeLabel}`,
        artwork: currentTrack.coverImage
          ? [{ src: currentTrack.coverImage }]
          : [],
      });
    }
    mediaSession.playbackState = isPlaying ? "playing" : "paused";

    const safeSetHandler = (
      action: MediaSessionAction,
      handler: (() => void) | null
    ) => {
      try {
        mediaSession.setActionHandler(action, handler);
      } catch {
        // Ignore
      }
    };
    safeSetHandler("play", () => playerRef.current?.playVideo());
    safeSetHandler("pause", () => playerRef.current?.pauseVideo());
    safeSetHandler("previoustrack", () => stepToAdjacent(-1, "user"));
    safeSetHandler("nexttrack", () => stepToAdjacent(1, "user"));

    return () => {
      safeSetHandler("play", null);
      safeSetHandler("pause", null);
      safeSetHandler("previoustrack", null);
      safeSetHandler("nexttrack", null);
    };
  }, [currentTrack, isPlaying, stepToAdjacent]);

  if (!currentTrack) return null;

  const displayedNotice =
    notice ??
    (!currentVideoId
      ? resolving
        ? `"${currentTrack.title}" 재생 영상을 찾는 중...`
        : !canResolveYouTube
          ? "이 곡의 재생 영상 ID가 없습니다. YouTube 계정을 연결하거나 YOUTUBE_API_KEY를 설정하면 웹에서 바로 이어 듣기가 가능합니다."
          : null
      : null);

  const isPanelMode = viewMode === "panel";
  const isDocked = !isPanelMode && (forceDocked || isScrolledPast);
  const compactMode = !isPanelMode && (isDocked || viewMode === "mini");
  const safeDuration = duration > 0 ? duration : 0;
  const clampedTime = safeDuration > 0 ? Math.min(currentTime, safeDuration) : 0;
  const panelCoverUrl =
    currentTrack.coverImage ||
    (currentVideoId
      ? `https://i.ytimg.com/vi/${currentVideoId}/hqdefault.jpg`
      : null);

  const scrollToPlayerAnchor = () => {
    if (forceDocked && onBackToSetlist) {
      onBackToSetlist();
      return;
    }
    sentinelRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <div
      ref={sentinelRef}
      className={!forceDocked && !isPanelMode ? "mb-6" : undefined}
      style={
        !isPanelMode && !forceDocked && isDocked && placeholderHeight > 0
          ? { minHeight: `${placeholderHeight}px` }
          : undefined
      }
    >
      <section
        ref={playerSectionRef}
        aria-label="웹 순차 재생 플레이어"
        className={
          isPanelMode
            ? "fixed bottom-5 right-5 z-40 w-[296px] overflow-hidden rounded-[2px] border border-hairline-strong bg-sheet/95 text-ink shadow-[0_18px_48px_rgba(1,43,85,0.14)] backdrop-blur-md dark:shadow-[0_20px_54px_rgba(0,0,0,0.6)] xl:top-20 xl:bottom-auto xl:w-[308px]"
            : isDocked
              ? "fixed bottom-3 left-3 right-3 z-40 mx-auto max-w-5xl overflow-hidden rounded-[2px] border border-hairline-strong bg-sheet/95 text-ink shadow-[0_14px_40px_rgba(1,43,85,0.14)] backdrop-blur-md dark:shadow-[0_18px_44px_rgba(0,0,0,0.55)]"
              : "overflow-hidden rounded-[2px] border border-hairline bg-sheet-muted text-ink"
        }
      >
        {/* Top Bar (full mode & panel mode) */}
        {isPanelMode ? (
          <div className="flex items-center justify-between border-b border-hairline px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2 text-xs">
              <Music2 className="h-3.5 w-3.5 shrink-0 text-ink" />
              <span className="shrink-0 font-semibold tabular-nums text-subtle">
                {String(activeIndex + 1).padStart(2, "0")} /{" "}
                {String(tracks.length).padStart(2, "0")}
              </span>
              {playingPlaylistTitle && (
                <button
                  type="button"
                  onClick={onBackToSetlist}
                  className="truncate text-muted hover:text-ink hover:underline"
                  title="재생 중인 셋리로 이동"
                >
                  {playingPlaylistTitle}
                </button>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              <button
                type="button"
                onClick={() => setViewMode("mini")}
                title="하단 미니 바로 전환"
                aria-label="하단 미니 바로 전환"
                className="rounded-[2px] p-1 text-muted transition hover:bg-accent-soft hover:text-ink"
              >
                <Minimize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("full")}
                title="상단 기본 플레이어로 전환"
                aria-label="상단 기본 플레이어로 전환"
                className="rounded-[2px] p-1 text-muted transition hover:bg-accent-soft hover:text-ink"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={onClosePlayer}
                title="플레이어 닫기"
                aria-label="플레이어 닫기"
                className="rounded-[2px] p-1 text-muted transition hover:bg-accent-soft hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : !compactMode ? (
          <div className="flex items-center justify-between border-b border-hairline bg-paper px-4 py-2">
            <div className="flex min-w-0 items-center gap-2.5 text-xs">
              <Tv className="h-3.5 w-3.5 shrink-0 text-muted" />
              <span className="shrink-0 text-xs font-semibold tabular-nums text-subtle">
                {String(activeIndex + 1).padStart(2, "0")} /{" "}
                {String(tracks.length).padStart(2, "0")}
              </span>
              <span className="truncate font-semibold text-ink">
                {currentTrack.title}
              </span>
              <span className="hidden truncate text-muted sm:inline">
                {currentTrack.artist}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setViewMode("panel")}
                className="inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-xs text-muted transition hover:bg-accent-soft hover:text-ink"
                title="우측 뮤직앱 배너 모드"
              >
                <PanelRight className="h-3 w-3" />
                <span className="hidden sm:inline">뮤직앱</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("mini")}
                className="inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-xs text-muted transition hover:bg-accent-soft hover:text-ink"
                title="영상 접기 (미니 모드)"
              >
                <Minimize2 className="h-3 w-3" />
                <span className="hidden sm:inline">미니</span>
              </button>
              <button
                type="button"
                onClick={onClosePlayer}
                className="inline-flex items-center gap-1 rounded-[2px] px-2 py-0.5 text-xs text-muted transition hover:bg-accent-soft hover:text-ink"
              >
                <X className="h-3 w-3" />
                닫기
              </button>
            </div>
          </div>
        ) : null}

        {/* Slim top progress line in compact docked mode */}
        {compactMode && safeDuration > 0 && (
          <div className="h-[2px] w-full bg-hairline">
            <div
              className="h-full bg-accent transition-[width] duration-300"
              style={{ width: `${(clampedTime / safeDuration) * 100}%` }}
            />
          </div>
        )}

        {/* Player Deck */}
        <div
          className={
            isPanelMode
              ? "flex flex-col"
              : compactMode
                ? "flex flex-wrap items-center gap-3 px-3 py-2.5 sm:flex-nowrap sm:px-4"
                : "flex flex-col sm:flex-row"
          }
        >
          {/* Video Viewport (ALWAYS mounted; artwork overlays it in panel cover view) */}
          <div
            className={
              isPanelMode
                ? "relative aspect-square w-full shrink-0 overflow-hidden bg-sheet-muted"
                : compactMode
                  ? "relative h-12 w-20 shrink-0 overflow-hidden rounded-[2px] bg-black sm:h-12 sm:w-[84px]"
                  : "relative aspect-video w-full shrink-0 bg-black sm:w-[340px]"
            }
          >
            <div
              ref={hostWrapperRef}
              className={`h-full w-full ${
                isPanelMode && !showVideoInPanel ? "opacity-0" : "opacity-100"
              }`}
            />

            {/* Music-App Cover Art Overlay in panel mode */}
            {isPanelMode && !showVideoInPanel && (
              <div className="absolute inset-0 z-10 flex items-center justify-center bg-sheet-muted">
                {panelCoverUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={panelCoverUrl}
                    alt={currentTrack.animeTitle}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Music2 className="h-12 w-12 text-subtle" />
                )}
              </div>
            )}

            {/* Subtle 커버 / 영상 toggle chip in panel mode */}
            {isPanelMode && currentVideoId && (
              <button
                type="button"
                onClick={() => setShowVideoInPanel((prev) => !prev)}
                className="absolute right-2.5 top-2.5 z-20 rounded-[2px] border border-hairline-strong bg-sheet/88 px-2 py-0.5 text-[11px] font-semibold text-ink backdrop-blur-sm transition hover:bg-sheet"
              >
                {showVideoInPanel ? "커버 보기" : "영상 보기"}
              </button>
            )}

            {!currentVideoId && (
              <div className="absolute inset-0 z-20 flex flex-col items-center justify-center gap-1 bg-sheet-muted p-3 text-center">
                {resolving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin text-ink" />
                    {!compactMode && (
                      <span className="text-xs text-muted">
                        재생 영상을 찾는 중...
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <AlertCircle className="h-4 w-4 text-warn" />
                    {!compactMode && (
                      <>
                        <span className="text-xs text-muted">
                          {canResolveYouTube
                            ? "임베드 가능한 영상을 준비 중입니다"
                            : "YouTube 연결이 필요합니다"}
                        </span>
                        {!canResolveYouTube && (
                          <button
                            type="button"
                            onClick={onOpenSetup}
                            className="mt-1 rounded-[2px] bg-accent px-2.5 py-1 text-xs font-semibold text-accent-contrast hover:opacity-85"
                          >
                            연결 설정 열기
                          </button>
                        )}
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          {isPanelMode ? (
            /* Music App Focus Panel Body */
            <div className="flex flex-col gap-3.5 p-4">
              {/* Track Meta */}
              <div className="min-w-0">
                <div className="mb-0.5 flex items-center justify-between gap-2 text-[11px] text-subtle">
                  <span className="truncate">
                    {currentTrack.animeTitle} · {currentTrack.themeLabel}
                  </span>
                  {candidatePool.length > 1 && showVideoInPanel && (
                    <span className="shrink-0 tabular-nums">
                      {currentCandidateIdx + 1}/{candidatePool.length}
                    </span>
                  )}
                </div>
                <h3 className="truncate text-[16px] font-bold tracking-[-0.02em] text-ink">
                  {currentTrack.title}
                </h3>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {currentTrack.artist}
                </p>
              </div>

              {showVideoInPanel && (
                <div className="flex flex-wrap items-center gap-1 border-t border-hairline pt-2.5">
                  {candidatePool.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCycleCandidate(-1)}
                        aria-label="이전 영상 후보"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft hover:border-ink hover:text-ink"
                      >
                        <ChevronLeft className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleCandidate(1)}
                        aria-label="다음 영상 후보"
                        className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft hover:border-ink hover:text-ink"
                      >
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={searchingMore}
                    onClick={() => void handleSearchMoreCandidates()}
                    className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-hairline bg-paper px-2 text-[11px] font-medium text-ink-soft hover:border-ink hover:text-ink disabled:opacity-45"
                  >
                    <RefreshCw
                      className={`h-2.5 w-2.5 ${searchingMore ? "animate-spin" : ""}`}
                    />
                    다른 영상
                  </button>
                  {isPreviewDirty && (
                    <button
                      type="button"
                      disabled={confirming}
                      onClick={() => void handleConfirmCandidate()}
                      className="inline-flex h-6 items-center gap-1 rounded-[2px] bg-pos px-2 text-[11px] font-bold text-white dark:text-[#0b111a]"
                    >
                      <Check className="h-2.5 w-2.5" />
                      확정
                    </button>
                  )}
                </div>
              )}

              {displayedNotice && (
                <div className="rounded-[2px] border border-warn/30 bg-warn-soft px-2.5 py-1.5 text-[11px] leading-snug text-warn">
                  {displayedNotice}
                </div>
              )}

              {/* Seek Bar */}
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={safeDuration || 100}
                  step={1}
                  disabled={safeDuration === 0}
                  value={clampedTime}
                  aria-label="재생 구간 이동"
                  onMouseDown={() => setIsSeeking(true)}
                  onTouchStart={() => setIsSeeking(true)}
                  onChange={(e) => setCurrentTime(Number(e.target.value))}
                  onMouseUp={(e) =>
                    handleSeekCommit(Number((e.target as HTMLInputElement).value))
                  }
                  onTouchEnd={(e) =>
                    handleSeekCommit(Number((e.target as HTMLInputElement).value))
                  }
                  className="h-1 w-full cursor-pointer accent-accent disabled:cursor-default disabled:opacity-40"
                />
                <div className="flex items-center justify-between text-[11px] tabular-nums text-subtle">
                  <span>{formatTime(clampedTime)}</span>
                  <span>{safeDuration > 0 ? formatTime(safeDuration) : "--:--"}</span>
                </div>
              </div>

              {/* Centered Music-App Transport */}
              <div className="flex items-center justify-between px-1">
                <button
                  type="button"
                  onClick={onToggleRepeatAll}
                  aria-pressed={repeatAll}
                  title="전곡 반복"
                  className={`rounded-full p-2 transition ${
                    repeatAll
                      ? "bg-accent-soft-strong text-ink"
                      : "text-muted hover:bg-accent-soft hover:text-ink"
                  }`}
                >
                  <Repeat className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => stepToAdjacent(-1, "user")}
                  disabled={activeIndex <= 0}
                  aria-label="이전 곡"
                  className="rounded-full p-2 text-ink transition hover:bg-accent-soft disabled:opacity-30"
                >
                  <SkipBack className="h-5 w-5 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  disabled={!currentVideoId}
                  aria-label={isPlaying ? "일시정지" : "재생"}
                  className="flex h-12 w-12 items-center justify-center rounded-full bg-accent text-accent-contrast transition hover:opacity-85 disabled:opacity-40"
                >
                  {isPlaying ? (
                    <Pause className="h-5 w-5 fill-current" />
                  ) : (
                    <Play className="ml-0.5 h-5 w-5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => stepToAdjacent(1, "user")}
                  disabled={activeIndex >= tracks.length - 1 && !repeatAll}
                  aria-label="다음 곡"
                  className="rounded-full p-2 text-ink transition hover:bg-accent-soft disabled:opacity-30"
                >
                  <SkipForward className="h-5 w-5 fill-current" />
                </button>

                <button
                  type="button"
                  onClick={handleToggleMute}
                  aria-label={muted ? "음소거 해제" : "음소거"}
                  className="rounded-full p-2 text-muted transition hover:bg-accent-soft hover:text-ink"
                >
                  {muted || volume === 0 ? (
                    <VolumeX className="h-4 w-4" />
                  ) : (
                    <Volume2 className="h-4 w-4" />
                  )}
                </button>
              </div>

              {/* Quiet Up Next & Volume Bar */}
              <div className="flex items-center justify-between gap-2 border-t border-hairline pt-2.5 text-xs">
                <span className="min-w-0 truncate text-subtle">
                  {nextTrack ? (
                    <>
                      다음{" "}
                      <span className="font-medium text-ink-soft">
                        {nextTrack.title}
                      </span>
                    </>
                  ) : (
                    "마지막 곡"
                  )}
                </span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={muted ? 0 : volume}
                  aria-label="볼륨"
                  onChange={(e) => handleVolumeChange(Number(e.target.value))}
                  className="h-6 w-16 shrink-0 cursor-pointer accent-accent"
                />
              </div>
            </div>
          ) : compactMode ? (
            <>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 text-[11px] text-muted">
                  <span className="font-semibold tabular-nums text-ink">
                    {String(activeIndex + 1).padStart(2, "0")}/
                    {String(tracks.length).padStart(2, "0")}
                  </span>
                  {playingPlaylistTitle && (
                    <span className="hidden max-w-[140px] truncate rounded-[2px] border border-hairline-strong px-1 text-[11px] text-ink-soft md:inline">
                      {playingPlaylistTitle}
                    </span>
                  )}
                  <span className="truncate text-muted">
                    {currentTrack.animeTitle}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs font-semibold text-ink sm:text-[13px]">
                  {currentTrack.title}
                </div>
                <div className="flex items-center gap-2 truncate text-xs text-muted">
                  <span className="truncate">{currentTrack.artist}</span>
                  {safeDuration > 0 && (
                    <span className="shrink-0 text-[11px] tabular-nums text-subtle">
                      {formatTime(clampedTime)} / {formatTime(safeDuration)}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepToAdjacent(-1, "user")}
                  disabled={activeIndex <= 0}
                  aria-label="이전 곡"
                  title="이전 곡 (Shift+←)"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink disabled:opacity-35"
                >
                  <SkipBack className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={handleTogglePlayPause}
                  disabled={!currentVideoId}
                  aria-label={isPlaying ? "일시정지" : "재생"}
                  title="재생 / 일시정지 (Space)"
                  className="inline-flex h-8 items-center gap-1 rounded-[2px] bg-accent px-3 text-xs font-semibold text-accent-contrast transition hover:opacity-85 disabled:opacity-40"
                >
                  {isPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => stepToAdjacent(1, "user")}
                  disabled={activeIndex >= tracks.length - 1 && !repeatAll}
                  aria-label="다음 곡"
                  title="다음 곡 (Shift+→)"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink disabled:opacity-35"
                >
                  <SkipForward className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={onToggleRepeatAll}
                  aria-pressed={repeatAll}
                  title="전곡 반복"
                  className={`hidden h-8 w-8 items-center justify-center rounded-[2px] border transition sm:inline-flex ${
                    repeatAll
                      ? "border-accent-border bg-accent-soft-strong text-ink"
                      : "border-hairline bg-paper text-muted hover:border-ink hover:text-ink"
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setViewMode("panel")}
                  className="inline-flex h-8 items-center gap-1 rounded-[2px] border border-hairline bg-paper px-2 text-xs font-medium text-ink-soft transition hover:border-ink hover:text-ink"
                  title="우측 뮤직앱 배너 모드"
                >
                  <PanelRight className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">뮤직앱</span>
                </button>

                {isDocked ? (
                  <button
                    type="button"
                    onClick={scrollToPlayerAnchor}
                    className="inline-flex h-8 items-center gap-1 rounded-[2px] border border-hairline bg-paper px-2 text-xs font-medium text-ink-soft transition hover:border-ink hover:text-ink"
                    title={
                      forceDocked && onBackToSetlist
                        ? "셋리 화면으로 돌아가기"
                        : "상단 플레이어로 이동"
                    }
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">
                      {forceDocked && onBackToSetlist ? "셋리" : "위로"}
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setViewMode("full")}
                    className="inline-flex h-8 items-center gap-1 rounded-[2px] border border-hairline bg-paper px-2 text-xs font-medium text-ink-soft transition hover:border-ink hover:text-ink"
                    title="영상 펼치기"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                    <span className="hidden md:inline">펼치기</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClosePlayer}
                  aria-label="플레이어 닫기"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-hairline bg-paper text-muted transition hover:border-ink hover:text-ink"
                  title="플레이어 닫기"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </>
          ) : (
            /* Full Mode */
            <div className="flex min-w-0 flex-1 flex-col justify-between gap-2.5 p-4">
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-ink-soft">
                      {currentTrack.animeTitle}
                    </span>
                    <span className="rounded-[2px] border border-hairline bg-paper px-1.5 py-0.5 text-[11px] text-muted">
                      {currentTrack.themeLabel}
                    </span>
                    {currentTrack.setlistSection && (
                      <span className="text-subtle">
                        · {currentTrack.setlistSection}
                      </span>
                    )}
                  </div>

                  {/* Manual Video Candidate Switcher + Lock/Confirm */}
                  <div className="flex items-center gap-1">
                    {candidatePool.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleCycleCandidate(-1)}
                          title="이전 영상 후보 미리보기"
                          aria-label="이전 영상 후보"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <span className="px-1 text-[11px] tabular-nums text-muted">
                          후보 {currentCandidateIdx + 1}/{candidatePool.length}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleCycleCandidate(1)}
                          title="다음 영상 후보 미리보기"
                          aria-label="다음 영상 후보"
                          className="inline-flex h-6 w-6 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink"
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}

                    <button
                      type="button"
                      disabled={searchingMore}
                      onClick={() => void handleSearchMoreCandidates()}
                      title="다른 YouTube 영상 후보 더 검색"
                      className="inline-flex h-6 items-center gap-1 rounded-[2px] border border-hairline bg-paper px-2 text-[11px] font-medium text-ink-soft transition hover:border-ink hover:text-ink disabled:opacity-45"
                    >
                      {searchingMore ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : (
                        <RefreshCw className="h-2.5 w-2.5" />
                      )}
                      다른 영상
                    </button>

                    {isPreviewDirty && (
                      <>
                        <button
                          type="button"
                          disabled={confirming}
                          onClick={() => void handleConfirmCandidate()}
                          className="inline-flex h-6 items-center gap-1 rounded-[2px] bg-pos px-2 text-[11px] font-bold text-white transition hover:opacity-90 disabled:opacity-50 dark:text-[#0b111a]"
                          title="이 영상으로 링크와 캐시를 영구 확정"
                        >
                          {confirming ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : (
                            <Check className="h-2.5 w-2.5" />
                          )}
                          확정
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewState(null);
                            setNotice(null);
                          }}
                          className="inline-flex h-6 items-center rounded-[2px] border border-hairline bg-paper px-1.5 text-[11px] text-muted hover:border-ink hover:text-ink"
                        >
                          취소
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <h3 className="mt-1 truncate text-base font-bold text-ink">
                  {currentTrack.title}
                </h3>
                <p className="truncate text-xs text-muted">
                  {currentTrack.artist}
                </p>
              </div>

              {displayedNotice && (
                <div className="flex items-center justify-between gap-2 rounded-[2px] border border-warn/30 bg-warn-soft px-2.5 py-1.5 text-xs text-warn">
                  <span className="truncate">{displayedNotice}</span>
                  <a
                    href={currentTrack.youtubeMusicUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 font-semibold underline hover:opacity-80"
                  >
                    YT Music <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                </div>
              )}

              {/* Seek Bar */}
              <div className="space-y-1">
                <input
                  type="range"
                  min={0}
                  max={safeDuration || 100}
                  step={1}
                  disabled={safeDuration === 0}
                  value={clampedTime}
                  aria-label="재생 구간 이동"
                  onMouseDown={() => setIsSeeking(true)}
                  onTouchStart={() => setIsSeeking(true)}
                  onChange={(e) => setCurrentTime(Number(e.target.value))}
                  onMouseUp={(e) =>
                    handleSeekCommit(Number((e.target as HTMLInputElement).value))
                  }
                  onTouchEnd={(e) =>
                    handleSeekCommit(Number((e.target as HTMLInputElement).value))
                  }
                  className="h-1 w-full cursor-pointer accent-accent disabled:cursor-default disabled:opacity-40"
                />
                <div className="flex items-center justify-between text-[11px] tabular-nums text-subtle">
                  <span>{formatTime(clampedTime)}</span>
                  <span>{safeDuration > 0 ? formatTime(safeDuration) : "--:--"}</span>
                </div>
              </div>

              {/* Transport + Volume + Up Next */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-2.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => stepToAdjacent(-1, "user")}
                    disabled={activeIndex <= 0}
                    aria-label="이전 곡"
                    title="이전 곡 (Shift+←)"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink disabled:opacity-35"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleTogglePlayPause}
                    disabled={!currentVideoId}
                    title="재생 / 일시정지 (Space)"
                    className="inline-flex h-8 items-center gap-1.5 rounded-[2px] bg-accent px-3.5 text-xs font-semibold text-accent-contrast transition hover:opacity-85 disabled:opacity-40"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-3.5 w-3.5 fill-current" />
                        일시정지
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        재생
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => stepToAdjacent(1, "user")}
                    disabled={activeIndex >= tracks.length - 1 && !repeatAll}
                    aria-label="다음 곡"
                    title="다음 곡 (Shift+→)"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-[2px] border border-hairline bg-paper text-ink-soft transition hover:border-ink hover:text-ink disabled:opacity-35"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={onToggleRepeatAll}
                    aria-pressed={repeatAll}
                    title="전곡 반복"
                    className={`inline-flex h-8 items-center gap-1 rounded-[2px] border px-2.5 text-xs font-medium transition ${
                      repeatAll
                        ? "border-accent-border bg-accent-soft-strong text-ink"
                        : "border-hairline bg-paper text-muted hover:border-ink hover:text-ink"
                    }`}
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    반복
                  </button>
                </div>

                {/* Volume Control */}
                <div className="hidden items-center gap-1.5 sm:flex">
                  <button
                    type="button"
                    onClick={handleToggleMute}
                    aria-label={muted ? "음소거 해제" : "음소거"}
                    className="rounded-[2px] p-1 text-muted transition hover:text-ink"
                  >
                    {muted || volume === 0 ? (
                      <VolumeX className="h-3.5 w-3.5" />
                    ) : (
                      <Volume2 className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    step={5}
                    value={muted ? 0 : volume}
                    aria-label="볼륨"
                    onChange={(e) => handleVolumeChange(Number(e.target.value))}
                    className="h-6 w-20 cursor-pointer accent-accent"
                  />
                </div>

                <div className="min-w-0 text-right text-xs text-subtle">
                  {nextTrack ? (
                    <span className="block truncate">
                      다음:{" "}
                      <strong className="font-medium text-ink-soft">
                        {nextTrack.title}
                      </strong>
                    </span>
                  ) : (
                    <span>마지막 곡</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
