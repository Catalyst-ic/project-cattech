import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Loader2,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Send,
  SkipForward,
  Square,
  X,
} from 'lucide-react';
import { MusicPlaybackRequest, MusicState, VideoChatMessage } from '../types';
import {
  cleanTrackTitle,
  getCachedClientTrack,
  resolveQueueItemMeta,
} from '../services/musicSearchService';
import {
  getCachedQueueMeta,
  getQueueItemDisplay,
  normalizeQueueMetaKey,
  setCachedQueueMeta,
} from '../utils/musicQueueUtils';
import { formatVideoDuration } from '../utils/videoSearchUtils';

interface YTPlayerOptions {
  width?: string | number;
  height?: string | number;
  videoId?: string;
  playerVars?: {
    autoplay?: 0 | 1;
    controls?: 0 | 1;
    playsinline?: 0 | 1;
    rel?: 0 | 1;
    modestbranding?: 0 | 1;
    enablejsapi?: 0 | 1;
    cc_load_policy?: 0 | 1;
    origin?: string;
    start?: number;
  };
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
  };
}

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number; suggestedQuality?: string }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getPlayerState: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  setVolume: (volume: number) => void;
  getVolume: () => number;
  mute?: () => void;
  unMute?: () => void;
  setPlaybackQuality?: (suggestedQuality: string) => void;
  loadModule?: (moduleName: string) => void;
  unloadModule?: (moduleName: string) => void;
  getIframe?: () => HTMLIFrameElement | null;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (element: HTMLElement, options: YTPlayerOptions) => YTPlayerInstance;
  PlayerState?: {
    ENDED: number;
    PLAYING: number;
    PAUSED: number;
    BUFFERING: number;
    CUED: number;
  };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const YT_PLAYER_STATE = {
  ENDED: 0,
  PLAYING: 1,
  PAUSED: 2,
  BUFFERING: 3,
} as const;

const RETRYABLE_YT_ERROR_CODES = new Set([2, 5, 100, 101, 150]);

let ytIframeApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window is not available'));
  }
  if (window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (ytIframeApiPromise) {
    return ytIframeApiPromise;
  }

  ytIframeApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      ytIframeApiPromise = null;
      reject(new Error('YouTube IFrame API timed out'));
    }, 6000);

    const finishResolve = (yt: YTNamespace) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(yt);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      ytIframeApiPromise = null;
      reject(err);
    };

    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousCallback?.();
      if (window.YT?.Player) {
        finishResolve(window.YT);
      } else {
        finishReject(new Error('YouTube IFrame API loaded without YT.Player'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (existingScript) {
      // Script tag exists from an earlier attempt; poll briefly in case it already loaded
      const pollId = setInterval(() => {
        if (window.YT?.Player) {
          clearInterval(pollId);
          finishResolve(window.YT);
        }
      }, 150);
      setTimeout(() => clearInterval(pollId), 5800);
    } else {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        finishReject(new Error('Failed to load YouTube IFrame API script'));
      };
      document.head.appendChild(script);
    }
  });

  return ytIframeApiPromise;
}

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return '00:00';
  }
  const total = Math.floor(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

interface MusicStageProps {
  musicState: MusicState;
  volume?: number;
  duckGain?: number;
  isSpeaking?: boolean;
  isListening?: boolean;
  isMicMuted?: boolean;
  isQueueOpen?: boolean;
  videoCaptions?: boolean;
  videoMessages?: VideoChatMessage[];
  onAskAboutVideo?: (question: string, currentTimeSec: number) => void;
  onVideoTimeUpdate?: (seconds: number) => void;
  onToggleVideoCaptions?: (enabled: boolean) => void;
  onPlaybackError: () => void;
  onTrackEnded: () => void;
  onStop?: () => void;
  onNext?: () => void;
  onToggleQueueOpen?: () => void;
  onCloseQueue?: () => void;
  onRemoveQueueItem?: (index: number) => void;
  onPlayQueueItem?: (index: number) => void;
  onPlayNextQueueItem?: (index: number) => void;
  onMoveQueueItem?: (fromIndex: number, toIndex: number) => void;
  onClearQueue?: () => void;
  onToggleVideoFullscreen?: (fullscreen: boolean) => void;
}

const DUCK_STEP_MS = 30;
const DUCK_ATTACK_MS = 120;
const DUCK_RELEASE_RAMP_MS = 500;

export const MusicStage: React.FC<MusicStageProps> = ({
  musicState,
  duckGain = 1,
  isSpeaking = false,
  isListening = false,
  isMicMuted = false,
  isQueueOpen = false,
  videoCaptions = false,
  videoMessages = [],
  onAskAboutVideo,
  onVideoTimeUpdate,
  onToggleVideoCaptions,
  onPlaybackError,
  onTrackEnded,
  onStop,
  onNext,
  onToggleQueueOpen,
  onCloseQueue,
  onRemoveQueueItem,
  onPlayQueueItem,
  onPlayNextQueueItem,
  onMoveQueueItem,
  onClearQueue,
  onToggleVideoFullscreen,
}) => {
  const {
    isActive,
    mediaType,
    songName,
    artist,
    genre,
    album,
    year,
    videoId,
    candidates,
    durationSec,
    coverArtUrl,
    startOffset,
    playbackRequest,
    queue,
    mode,
    isVideoFullscreen,
    description,
    publishedAt,
    chapters,
  } = musicState;

  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const isInitializingPlayerRef = useRef(false);
  const playerReadyRef = useRef(false);
  const hasLoadedVideoRef = useRef(false);
  const hasPlayedAnyRef = useRef(false);
  const hasPlayedCurrentRef = useRef(false);
  const bufferingCountRef = useRef(0);
  const loadedVideoIdRef = useRef<string | undefined>(undefined);
  const loadedStartOffsetRef = useRef<number>(0);
  const triedVideoIdsRef = useRef<Set<string>>(new Set());
  const isCancelledRef = useRef(false);

  const clampedDuckGain =
    typeof duckGain === 'number' && Number.isFinite(duckGain)
      ? Math.max(0, Math.min(1, duckGain))
      : 1;
  const duckGainRef = useRef<number>(clampedDuckGain);
  duckGainRef.current = clampedDuckGain;
  const baseVolumeRef = useRef<number>(100);
  const hasReadBaseVolumeRef = useRef<boolean>(false);
  const currentAppliedVolumeRef = useRef<number | null>(null);
  const volumeRampTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const volumeVerifyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeUnsupportedRef = useRef<boolean>(false);
  const volumeSupportCheckedRef = useRef<boolean>(false);

  const [playbackStatus, setPlaybackStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>('idle');
  const [showLoadingBadge, setShowLoadingBadge] = useState(false);
  const [showTapToPlay, setShowTapToPlay] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [playerDurationSec, setPlayerDurationSec] = useState(0);
  const [coverError, setCoverError] = useState(false);
  const [backdropLoaded, setBackdropLoaded] = useState(false);
  const [backdropError, setBackdropError] = useState(false);
  const [questionDraft, setQuestionDraft] = useState('');
  const [showFullDescription, setShowFullDescription] = useState(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const [, setQueueMetaVersion] = useState(0);
  const [queueCoverErrors, setQueueCoverErrors] = useState<Record<string, boolean>>({});
  const [dragState, setDragState] = useState<{ fromIndex: number; dropIndex: number } | null>(null);
  const dragStateRef = useRef<{ fromIndex: number; dropIndex: number } | null>(null);
  const rowRefs = useRef<Array<HTMLDivElement | null>>([]);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const [isDesktopSidePanel, setIsDesktopSidePanel] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true;
    }
    return window.matchMedia('(min-width: 1000px) and (orientation: landscape)').matches;
  });

  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;

  const onTrackEndedRef = useRef(onTrackEnded);
  onTrackEndedRef.current = onTrackEnded;

  const onVideoTimeUpdateRef = useRef(onVideoTimeUpdate);
  onVideoTimeUpdateRef.current = onVideoTimeUpdate;

  const videoCaptionsEnabled = Boolean(videoCaptions);
  const videoCaptionsRef = useRef(videoCaptionsEnabled);
  videoCaptionsRef.current = videoCaptionsEnabled;

  const latestVideoIdRef = useRef(videoId);
  latestVideoIdRef.current = videoId;

  const latestCandidatesRef = useRef(candidates);
  latestCandidatesRef.current = candidates;

  const latestStartOffsetRef = useRef(startOffset);
  latestStartOffsetRef.current = startOffset;

  const isVideoFullscreenRef = useRef(Boolean(isVideoFullscreen));
  isVideoFullscreenRef.current = Boolean(isVideoFullscreen);

  const currentTimeSecRef = useRef(0);
  currentTimeSecRef.current = currentTimeSec;

  const durationSecRef = useRef(0);
  durationSecRef.current = playerDurationSec > 0 ? playerDurationSec : (durationSec || 0);

  const pendingPlaybackRequestRef = useRef<MusicPlaybackRequest | null>(null);
  const lastHandledPlaybackNonceRef = useRef<number>(0);

  const applyPlayerCaptions = (player: YTPlayerInstance | null, enabled: boolean) => {
    if (!player || !playerReadyRef.current) return;
    try {
      if (enabled) {
        player.loadModule?.('captions');
        player.loadModule?.('cc');
      } else {
        player.unloadModule?.('captions');
        player.unloadModule?.('cc');
      }
    } catch {
      // Ignore unsupported YouTube module calls
    }
    try {
      const win = player.getIframe?.()?.contentWindow;
      if (win) {
        const func = enabled ? 'loadModule' : 'unloadModule';
        win.postMessage(JSON.stringify({ event: 'command', func, args: ['captions'] }), '*');
        win.postMessage(JSON.stringify({ event: 'command', func, args: ['cc'] }), '*');
      }
    } catch {
      // Ignore postMessage errors
    }
  };

  const executePlaybackRequest = (player: YTPlayerInstance, req: MusicPlaybackRequest) => {
    try {
      if (req.action === 'pause') {
        setShowTapToPlay(false);
        setShowLoadingBadge(false);
        player.pauseVideo();
        setPlaybackStatus('paused');
        return;
      }
      if (req.action === 'resume') {
        setShowTapToPlay(false);
        player.playVideo();
        return;
      }
      if (req.action === 'restart') {
        loadedStartOffsetRef.current = 0;
        setCurrentTimeSec(0);
        setShowTapToPlay(false);
        player.seekTo(0, true);
        player.playVideo();
        return;
      }
      if (req.action === 'seek') {
        const dur = (() => {
          try {
            return player.getDuration?.() || durationSecRef.current || 0;
          } catch {
            return durationSecRef.current || 0;
          }
        })();
        let targetSec = 0;
        if (typeof req.offsetSeconds === 'number' && Number.isFinite(req.offsetSeconds)) {
          const cur = (() => {
            try {
              return player.getCurrentTime?.() ?? currentTimeSecRef.current;
            } catch {
              return currentTimeSecRef.current;
            }
          })();
          targetSec = Math.max(0, cur + req.offsetSeconds);
        } else if (typeof req.seconds === 'number' && Number.isFinite(req.seconds)) {
          targetSec = Math.max(0, req.seconds);
        }
        if (dur > 0) {
          targetSec = Math.min(dur, targetSec);
        }
        loadedStartOffsetRef.current = targetSec;
        setCurrentTimeSec(targetSec);
        setShowTapToPlay(false);
        player.seekTo(targetSec, true);
        player.playVideo();
      }
    } catch {
      // Ignore transient YouTube IFrame command errors
    }
  };

  const clearVolumeTimers = () => {
    if (volumeRampTimerRef.current) {
      clearInterval(volumeRampTimerRef.current);
      volumeRampTimerRef.current = null;
    }
    if (volumeVerifyTimerRef.current) {
      clearTimeout(volumeVerifyTimerRef.current);
      volumeVerifyTimerRef.current = null;
    }
  };

  const computeTargetPlayerVolume = (gain: number): number => {
    const safeGain = Number.isFinite(gain) ? Math.max(0, Math.min(1, gain)) : 1;
    return Math.round(Math.max(0, Math.min(100, baseVolumeRef.current * safeGain)));
  };

  const safeReadBaseVolume = (player: YTPlayerInstance | null) => {
    if (!player || hasReadBaseVolumeRef.current) return;
    let initialVol = 100;
    try {
      const v = player.getVolume?.();
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100) {
        initialVol = v;
      }
    } catch {
      initialVol = 100;
    }
    baseVolumeRef.current = initialVol;
    hasReadBaseVolumeRef.current = true;
    currentAppliedVolumeRef.current = initialVol;
  };

  const scheduleVolumeSupportCheck = (
    player: YTPlayerInstance,
    baselineBeforeChange: number,
    expectedTarget: number,
    delayMs: number
  ) => {
    if (volumeSupportCheckedRef.current || Math.abs(expectedTarget - baselineBeforeChange) < 5) {
      return;
    }
    if (volumeVerifyTimerRef.current) {
      clearTimeout(volumeVerifyTimerRef.current);
      volumeVerifyTimerRef.current = null;
    }
    volumeVerifyTimerRef.current = setTimeout(() => {
      volumeVerifyTimerRef.current = null;
      volumeSupportCheckedRef.current = true;
      if (playerRef.current !== player || !playerReadyRef.current) return;
      try {
        const readBack = player.getVolume?.();
        if (typeof readBack === 'number' && Number.isFinite(readBack)) {
          if (Math.abs(readBack - baselineBeforeChange) < 1) {
            volumeUnsupportedRef.current = true;
            clearVolumeTimers();
          }
        }
      } catch {
        volumeUnsupportedRef.current = true;
        clearVolumeTimers();
      }
    }, delayMs);
  };

  const applyCurrentDuckVolumeImmediate = (player: YTPlayerInstance | null) => {
    if (!player || !playerReadyRef.current || volumeUnsupportedRef.current) return;
    const target = computeTargetPlayerVolume(duckGainRef.current);
    const prevVol = currentAppliedVolumeRef.current ?? baseVolumeRef.current;
    try {
      player.setVolume?.(target);
      currentAppliedVolumeRef.current = target;
      scheduleVolumeSupportCheck(player, prevVol, target, 150);
    } catch {
      // Ignore YT volume errors
    }
  };

  const rampPlayerVolumeToGain = (player: YTPlayerInstance | null, nextGain: number) => {
    if (!player || !playerReadyRef.current || volumeUnsupportedRef.current) return;
    if (volumeRampTimerRef.current) {
      clearInterval(volumeRampTimerRef.current);
      volumeRampTimerRef.current = null;
    }
    let startVol = currentAppliedVolumeRef.current;
    if (startVol === null) {
      try {
        const cur = player.getVolume?.();
        startVol =
          typeof cur === 'number' && Number.isFinite(cur) && cur >= 0 && cur <= 100
            ? cur
            : baseVolumeRef.current;
      } catch {
        startVol = baseVolumeRef.current;
      }
    }
    const targetVol = computeTargetPlayerVolume(nextGain);
    if (startVol === targetVol) {
      try {
        player.setVolume?.(targetVol);
        currentAppliedVolumeRef.current = targetVol;
      } catch {
        // Ignore YT volume errors
      }
      return;
    }

    const durationMs = targetVol < startVol ? DUCK_ATTACK_MS : DUCK_RELEASE_RAMP_MS;
    const totalSteps = Math.max(1, Math.round(durationMs / DUCK_STEP_MS));
    scheduleVolumeSupportCheck(player, startVol, targetVol, durationMs + 60);

    let step = 0;
    volumeRampTimerRef.current = setInterval(() => {
      if (playerRef.current !== player || !playerReadyRef.current || volumeUnsupportedRef.current) {
        if (volumeRampTimerRef.current) {
          clearInterval(volumeRampTimerRef.current);
          volumeRampTimerRef.current = null;
        }
        return;
      }
      step += 1;
      const progress = Math.min(1, step / totalSteps);
      const nextVol = Math.round(startVol! + (targetVol - startVol!) * progress);
      try {
        player.setVolume?.(nextVol);
        currentAppliedVolumeRef.current = nextVol;
      } catch {
        // Ignore YT volume errors
      }
      if (step >= totalSteps) {
        if (volumeRampTimerRef.current) {
          clearInterval(volumeRampTimerRef.current);
          volumeRampTimerRef.current = null;
        }
      }
    }, DUCK_STEP_MS);
  };

  const restoreBaseVolume = (player: YTPlayerInstance | null) => {
    clearVolumeTimers();
    if (!player || !playerReadyRef.current || volumeUnsupportedRef.current || !hasReadBaseVolumeRef.current) {
      return;
    }
    try {
      player.setVolume?.(baseVolumeRef.current);
      currentAppliedVolumeRef.current = baseVolumeRef.current;
    } catch {
      // Ignore YT restore errors
    }
  };

  const applyPreferredQuality = (player: YTPlayerInstance | null) => {
    if (!player?.setPlaybackQuality) return;
    try {
      if (isVideoFullscreenRef.current) {
        player.setPlaybackQuality('default');
      } else {
        player.setPlaybackQuality(bufferingCountRef.current > 0 ? 'small' : 'medium');
      }
    } catch {
      // Ignore unsupported quality hints
    }
  };

  const destroyPlayerInstance = () => {
    restoreBaseVolume(playerRef.current);
    isInitializingPlayerRef.current = false;
    playerReadyRef.current = false;
    hasLoadedVideoRef.current = false;
    loadedVideoIdRef.current = undefined;
    loadedStartOffsetRef.current = 0;
    if (playerRef.current) {
      try {
        playerRef.current.destroy();
      } catch {
        // Ignore teardown errors
      }
      playerRef.current = null;
    }
    if (playerContainerRef.current) {
      playerContainerRef.current.innerHTML = '';
    }
  };

  const tryNextCandidate = (): boolean => {
    const candidateList = latestCandidatesRef.current || [];
    const nextId = candidateList.find((id) => id && !triedVideoIdsRef.current.has(id));
    if (!nextId) {
      return false;
    }
    triedVideoIdsRef.current.add(nextId);
    hasLoadedVideoRef.current = true;
    hasPlayedCurrentRef.current = false;
    bufferingCountRef.current = 0;
    loadedVideoIdRef.current = nextId;
    loadedStartOffsetRef.current = latestStartOffsetRef.current || 0;
    setPlaybackStatus('loading');
    setShowTapToPlay(false);
    setLoadAttempt((n) => n + 1);

    const player = playerRef.current;
    if (player && playerReadyRef.current) {
      try {
        applyPreferredQuality(player);
        player.loadVideoById({
          videoId: nextId,
          startSeconds: latestStartOffsetRef.current || 0,
          ...(isVideoFullscreenRef.current ? {} : { suggestedQuality: 'small' }),
        });
        applyCurrentDuckVolumeImmediate(player);
        if (!videoCaptionsRef.current) {
          applyPlayerCaptions(player, false);
        }
        return true;
      } catch {
        // Fall through to recreate player if loadVideoById fails
      }
    }

    destroyPlayerInstance();
    void initPlayerWithVideo(nextId, latestStartOffsetRef.current || 0);
    return true;
  };

  const initPlayerWithVideo = async (initialVideoId: string, initialStartOffset: number) => {
    if (isInitializingPlayerRef.current || !playerContainerRef.current || isCancelledRef.current) {
      return;
    }
    isInitializingPlayerRef.current = true;
    try {
      const YT = await loadYouTubeIframeApi();
      if (isCancelledRef.current || !playerContainerRef.current) {
        isInitializingPlayerRef.current = false;
        return;
      }

      const activeVideoId = latestVideoIdRef.current || initialVideoId;
      const activeStartOffset = latestStartOffsetRef.current || initialStartOffset || 0;
      if (!activeVideoId) {
        isInitializingPlayerRef.current = false;
        return;
      }

      const hostEl = document.createElement('div');
      hostEl.className = 'w-full h-full';
      playerContainerRef.current.innerHTML = '';
      playerContainerRef.current.appendChild(hostEl);

      playerReadyRef.current = false;
      hasPlayedCurrentRef.current = false;
      bufferingCountRef.current = 0;
      triedVideoIdsRef.current.add(activeVideoId);
      loadedVideoIdRef.current = activeVideoId;
      loadedStartOffsetRef.current = activeStartOffset;
      hasLoadedVideoRef.current = true;

      const origin = typeof window !== 'undefined' ? window.location.origin : undefined;

      const player = new YT.Player(hostEl, {
        width: '100%',
        height: '100%',
        videoId: activeVideoId,
        playerVars: {
          autoplay: 1,
          controls: 0,
          playsinline: 1,
          rel: 0,
          modestbranding: 1,
          enablejsapi: 1,
          cc_load_policy: videoCaptionsRef.current ? 1 : 0,
          ...(origin ? { origin } : {}),
          ...(activeStartOffset > 0 ? { start: Math.floor(activeStartOffset) } : {}),
        },
        events: {
          onReady: () => {
            if (isCancelledRef.current) return;
            playerReadyRef.current = true;
            isInitializingPlayerRef.current = false;
            safeReadBaseVolume(player);
            applyCurrentDuckVolumeImmediate(player);
            applyPreferredQuality(player);
            applyPlayerCaptions(player, videoCaptionsRef.current);
            if (!videoCaptionsRef.current) {
              setTimeout(() => {
                if (!isCancelledRef.current && playerRef.current === player && !videoCaptionsRef.current) {
                  applyPlayerCaptions(player, false);
                }
              }, 350);
            }
            const targetVideoId = latestVideoIdRef.current;
            const targetOffset = latestStartOffsetRef.current || 0;

            if (targetVideoId && targetVideoId !== loadedVideoIdRef.current) {
              triedVideoIdsRef.current.add(targetVideoId);
              hasPlayedCurrentRef.current = false;
              bufferingCountRef.current = 0;
              loadedVideoIdRef.current = targetVideoId;
              loadedStartOffsetRef.current = targetOffset;
              hasLoadedVideoRef.current = true;
              setPlaybackStatus('loading');
              try {
                player.loadVideoById({
                  videoId: targetVideoId,
                  startSeconds: targetOffset,
                  ...(isVideoFullscreenRef.current ? {} : { suggestedQuality: 'medium' }),
                });
              } catch {
                // Ignore loadVideoById error
              }
              applyCurrentDuckVolumeImmediate(player);
              if (!videoCaptionsRef.current) {
                applyPlayerCaptions(player, false);
              }
              return;
            }

            try {
              const state = player.getPlayerState?.();
              const playingState = window.YT?.PlayerState?.PLAYING ?? YT_PLAYER_STATE.PLAYING;
              const bufferingState = window.YT?.PlayerState?.BUFFERING ?? YT_PLAYER_STATE.BUFFERING;
              if (state === playingState) {
                hasPlayedAnyRef.current = true;
                hasPlayedCurrentRef.current = true;
                setShowTapToPlay(false);
                setShowLoadingBadge(false);
                setPlaybackStatus('playing');
              } else if (state === bufferingState) {
                setPlaybackStatus('loading');
              } else {
                setPlaybackStatus('loading');
                player.playVideo();
              }
            } catch {
              setPlaybackStatus('loading');
            }
            if (pendingPlaybackRequestRef.current) {
              const pendingReq = pendingPlaybackRequestRef.current;
              pendingPlaybackRequestRef.current = null;
              executePlaybackRequest(player, pendingReq);
            }
          },
          onStateChange: (event) => {
            if (isCancelledRef.current) return;
            const playingState = window.YT?.PlayerState?.PLAYING ?? YT_PLAYER_STATE.PLAYING;
            const pausedState = window.YT?.PlayerState?.PAUSED ?? YT_PLAYER_STATE.PAUSED;
            const bufferingState = window.YT?.PlayerState?.BUFFERING ?? YT_PLAYER_STATE.BUFFERING;
            const endedState = window.YT?.PlayerState?.ENDED ?? YT_PLAYER_STATE.ENDED;

            if (event.data === playingState) {
              const isFirstPlay = !hasPlayedCurrentRef.current;
              hasPlayedAnyRef.current = true;
              hasPlayedCurrentRef.current = true;
              setShowTapToPlay(false);
              setShowLoadingBadge(false);
              setPlaybackStatus('playing');
              applyPreferredQuality(player);
              if (isFirstPlay || !videoCaptionsRef.current) {
                applyPlayerCaptions(player, videoCaptionsRef.current);
              }
              if (duckGainRef.current < 1) {
                applyCurrentDuckVolumeImmediate(player);
              }
            } else if (event.data === pausedState) {
              setShowTapToPlay(false);
              setShowLoadingBadge(false);
              setPlaybackStatus('paused');
            } else if (event.data === bufferingState) {
              setShowTapToPlay(false);
              if (hasPlayedCurrentRef.current) {
                bufferingCountRef.current += 1;
                if (!isVideoFullscreenRef.current) {
                  applyPreferredQuality(player);
                }
              }
              setPlaybackStatus('loading');
            } else if (event.data === endedState) {
              setShowTapToPlay(false);
              setShowLoadingBadge(false);
              setPlaybackStatus('idle');
              onTrackEndedRef.current();
            }
          },
          onError: (event) => {
            if (isCancelledRef.current) return;
            if (RETRYABLE_YT_ERROR_CODES.has(event.data) && tryNextCandidate()) {
              return;
            }
            setShowTapToPlay(false);
            setShowLoadingBadge(false);
            setPlaybackStatus('error');
            onPlaybackErrorRef.current();
          },
        },
      });

      playerRef.current = player;
      isInitializingPlayerRef.current = false;
    } catch {
      isInitializingPlayerRef.current = false;
      if (!isCancelledRef.current) {
        setShowLoadingBadge(false);
        setPlaybackStatus('error');
        onPlaybackErrorRef.current();
      }
    }
  };

  useEffect(() => {
    setCoverError(false);
    setBackdropLoaded(false);
    setBackdropError(false);
  }, [coverArtUrl]);

  // Preload YouTube IFrame API immediately on mount so first playback starts fast
  useEffect(() => {
    loadYouTubeIframeApi().catch(() => {});
  }, []);

  // Track responsive layout: side panel only on >=1000px landscape, bottom sheet otherwise
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(min-width: 1000px) and (orientation: landscape)');
    const handleChange = () => setIsDesktopSidePanel(mq.matches);
    handleChange();
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, []);

  const queueLength = queue?.length ?? 0;

  useEffect(() => {
    if (isActive) {
      console.log('[MusicStage] Queue panel state:', {
        isQueueOpen,
        isVideoFullscreen: Boolean(isVideoFullscreen),
        queueLength,
        isDesktopSidePanel,
      });
    }
  }, [isActive, isQueueOpen, isVideoFullscreen, queueLength, isDesktopSidePanel]);

  useEffect(() => {
    if (!isActive || !isQueueOpen || isVideoFullscreen) {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      dragStateRef.current = null;
      setDragState(null);
    }
  }, [isActive, isQueueOpen, isVideoFullscreen]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  // Background prefetch iTunes + YouTube metadata for the first 6 queued songs sequentially, 300ms apart, cached by query
  const queuePrefetchAttemptedRef = useRef<Set<string>>(new Set());
  const musicMode = mode || 'original';
  const queuePrefetchKey =
    isActive && queue && queue.length > 0
      ? queue
          .slice(0, 6)
          .map((item) => normalizeQueueMetaKey(item.query))
          .join('|')
      : '';

  useEffect(() => {
    if (!isActive || !queue || queue.length === 0) return;

    const queries = queue
      .slice(0, 6)
      .map((item) => item.query.trim())
      .filter(Boolean);
    if (queries.length === 0) return;

    let cancelled = false;
    void (async () => {
      let fetchedCount = 0;
      for (const rawQuery of queries) {
        if (cancelled) return;
        const metaKey = `${musicMode}::${normalizeQueueMetaKey(rawQuery)}`;
        const existing = getCachedQueueMeta(rawQuery);
        if (existing?.coverUrl && existing?.artist) continue;
        if (queuePrefetchAttemptedRef.current.has(metaKey) && existing) continue;

        const cachedYt =
          getCachedClientTrack(rawQuery, musicMode) ??
          (musicMode !== 'original' ? getCachedClientTrack(rawQuery, 'original') : null);
        if (cachedYt) {
          const ytCleaned = cleanTrackTitle(cachedYt.title, cachedYt.artist);
          setCachedQueueMeta(rawQuery, {
            title: existing?.title || ytCleaned.title || rawQuery,
            artist: existing?.artist || ytCleaned.artist || '',
            coverUrl: existing?.coverUrl || cachedYt.coverUrl || undefined,
          });
          setQueueMetaVersion((v) => v + 1);
        }

        if (fetchedCount > 0) {
          await new Promise<void>((resolve) => setTimeout(resolve, 300));
          if (cancelled) return;
        }
        fetchedCount += 1;
        queuePrefetchAttemptedRef.current.add(metaKey);

        try {
          const meta = await resolveQueueItemMeta(rawQuery, musicMode);
          if (cancelled) return;
          if (meta) {
            setCachedQueueMeta(rawQuery, {
              title: meta.title?.trim() || rawQuery,
              artist: meta.artist?.trim() || '',
              coverUrl: meta.coverUrl,
            });
            setQueueMetaVersion((v) => v + 1);
          }
        } catch {
          // Ignore transient metadata failures; fallback stays visible
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isActive, queuePrefetchKey, musicMode]);

  // Only show loading pill when loading genuinely takes noticeable time and we aren't waiting for tap
  useEffect(() => {
    if (!isActive || playbackStatus !== 'loading' || showTapToPlay) {
      setShowLoadingBadge(false);
      return;
    }
    const delayMs = hasPlayedCurrentRef.current ? 1500 : (hasPlayedAnyRef.current ? 700 : 450);
    const timer = setTimeout(() => {
      setShowLoadingBadge(true);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [isActive, playbackStatus, videoId, showTapToPlay]);

  // Adjust suggested quality smoothly when entering/exiting fullscreen
  useEffect(() => {
    if (!isActive || !playerRef.current || !playerReadyRef.current) return;
    applyPreferredQuality(playerRef.current);
  }, [isActive, isVideoFullscreen]);

  // Sync YouTube closed captions visibility with videoCaptions state
  useEffect(() => {
    if (!isActive || !playerRef.current || !playerReadyRef.current) return;
    applyPlayerCaptions(playerRef.current, videoCaptionsEnabled);
  }, [isActive, videoCaptionsEnabled]);

  // Teardown player when music mode exits
  useEffect(() => {
    if (!isActive) {
      isCancelledRef.current = true;
      setShowTapToPlay(false);
      setShowLoadingBadge(false);
      setPlaybackStatus('idle');
      setCurrentTimeSec(0);
      setPlayerDurationSec(0);
      hasPlayedAnyRef.current = false;
      hasPlayedCurrentRef.current = false;
      bufferingCountRef.current = 0;
      triedVideoIdsRef.current.clear();
      destroyPlayerInstance();
      baseVolumeRef.current = 100;
      hasReadBaseVolumeRef.current = false;
      currentAppliedVolumeRef.current = null;
      volumeUnsupportedRef.current = false;
      volumeSupportCheckedRef.current = false;
      return;
    }
    isCancelledRef.current = false;

    return () => {
      isCancelledRef.current = true;
      destroyPlayerInstance();
      baseVolumeRef.current = 100;
      hasReadBaseVolumeRef.current = false;
      currentAppliedVolumeRef.current = null;
      volumeUnsupportedRef.current = false;
      volumeSupportCheckedRef.current = false;
    };
  }, [isActive]);

  // Smoothly ramp player volume whenever duckGain changes while music is active
  useEffect(() => {
    if (!isActive || !playerRef.current || !playerReadyRef.current) return;
    rampPlayerVolumeToGain(playerRef.current, clampedDuckGain);
  }, [isActive, clampedDuckGain]);

  // Create YT.Player only once a real videoId exists, or swap tracks in-place with loadVideoById
  useEffect(() => {
    if (!isActive) return;

    setShowTapToPlay(false);

    if (!videoId) {
      hasPlayedCurrentRef.current = false;
      bufferingCountRef.current = 0;
      setPlaybackStatus('loading');
      setCurrentTimeSec(startOffset || 0);
      setPlayerDurationSec(durationSec || 0);
      loadedVideoIdRef.current = undefined;
      loadedStartOffsetRef.current = 0;
      if (playerRef.current && playerReadyRef.current && hasLoadedVideoRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {
          // Ignore pause errors
        }
      }
      hasLoadedVideoRef.current = false;
      return;
    }

    if (playerRef.current && playerReadyRef.current) {
      if (loadedVideoIdRef.current === videoId) {
        const nextOffset = startOffset || 0;
        if (Math.abs((loadedStartOffsetRef.current || 0) - nextOffset) >= 1) {
          loadedStartOffsetRef.current = nextOffset;
          setCurrentTimeSec(nextOffset);
          try {
            playerRef.current.seekTo(nextOffset, true);
          } catch {
            // Ignore seek errors
          }
        }
        return;
      }

      triedVideoIdsRef.current = new Set([videoId]);
      hasPlayedCurrentRef.current = false;
      bufferingCountRef.current = 0;
      loadedVideoIdRef.current = videoId;
      loadedStartOffsetRef.current = startOffset || 0;
      hasLoadedVideoRef.current = true;
      setPlaybackStatus('loading');
      setCurrentTimeSec(startOffset || 0);
      setPlayerDurationSec(durationSec || 0);
      applyPreferredQuality(playerRef.current);
      try {
        playerRef.current.loadVideoById({
          videoId,
          startSeconds: startOffset || 0,
          ...(isVideoFullscreenRef.current ? {} : { suggestedQuality: 'medium' }),
        });
      } catch {
        // Ignore loadVideoById error
      }
      applyCurrentDuckVolumeImmediate(playerRef.current);
      if (!videoCaptionsRef.current) {
        applyPlayerCaptions(playerRef.current, false);
      }
    } else if (!playerRef.current && !isInitializingPlayerRef.current) {
      triedVideoIdsRef.current = new Set([videoId]);
      hasPlayedCurrentRef.current = false;
      bufferingCountRef.current = 0;
      setPlaybackStatus('loading');
      setCurrentTimeSec(startOffset || 0);
      setPlayerDurationSec(durationSec || 0);
      void initPlayerWithVideo(videoId, startOffset || 0);
    }
  }, [isActive, videoId, startOffset]);

  // Execute explicit playback commands (pause, resume, restart from start, seek)
  useEffect(() => {
    if (!isActive) {
      pendingPlaybackRequestRef.current = null;
      return;
    }
    if (!playbackRequest || playbackRequest.nonce === lastHandledPlaybackNonceRef.current) {
      return;
    }
    lastHandledPlaybackNonceRef.current = playbackRequest.nonce;

    const player = playerRef.current;
    if (player && playerReadyRef.current && hasLoadedVideoRef.current) {
      pendingPlaybackRequestRef.current = null;
      executePlaybackRequest(player, playbackRequest);
    } else {
      pendingPlaybackRequestRef.current = playbackRequest;
    }
  }, [isActive, playbackRequest?.nonce]);

  // Initial-start watchdog: prompt Tap To Play if unstarted, or try next candidate ONLY if initial playback stalls
  useEffect(() => {
    if (!isActive || !videoId || playbackStatus !== 'loading' || showTapToPlay || hasPlayedCurrentRef.current) {
      return;
    }

    const nudgeTimer = setTimeout(() => {
      if (isCancelledRef.current || hasPlayedCurrentRef.current) return;
      const player = playerRef.current;
      if (!player || !playerReadyRef.current) return;
      try {
        const state = player.getPlayerState?.();
        const playingState = window.YT?.PlayerState?.PLAYING ?? YT_PLAYER_STATE.PLAYING;
        const bufferingState = window.YT?.PlayerState?.BUFFERING ?? YT_PLAYER_STATE.BUFFERING;
        if (state !== playingState && state !== bufferingState) {
          player.playVideo();
          setShowTapToPlay(true);
          setShowLoadingBadge(false);
        }
      } catch {
        // Ignore transient nudge error
      }
    }, 3000);

    const stallTimer = setTimeout(() => {
      if (isCancelledRef.current || hasPlayedCurrentRef.current) return;
      if (tryNextCandidate()) {
        return;
      }
      if (playerRef.current && playerReadyRef.current) {
        setShowTapToPlay(true);
        setShowLoadingBadge(false);
      } else {
        setShowLoadingBadge(false);
        setPlaybackStatus('error');
        onPlaybackErrorRef.current();
      }
    }, 8000);

    return () => {
      clearTimeout(nudgeTimer);
      clearTimeout(stallTimer);
    };
  }, [isActive, videoId, playbackStatus, showTapToPlay, loadAttempt]);

  // Poll playback progress at 500ms only while playing to minimize DOM/iframe compositor churn
  useEffect(() => {
    if (!isActive || !videoId || playbackStatus !== 'playing') return;

    const timer = setInterval(() => {
      const player = playerRef.current;
      if (!player || !playerReadyRef.current) return;
      try {
        const cur = player.getCurrentTime?.() ?? 0;
        const dur = player.getDuration?.() ?? 0;
        if (Number.isFinite(cur) && cur >= 0) {
          setCurrentTimeSec(cur);
          onVideoTimeUpdateRef.current?.(cur);
        }
        if (Number.isFinite(dur) && dur > 0) {
          setPlayerDurationSec(dur);
        }
      } catch {
        // Ignore transient player polling errors
      }
    }, 500);

    return () => clearInterval(timer);
  }, [isActive, videoId, playbackStatus]);

  useEffect(() => {
    if (!isActive || !isVideoFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onToggleVideoFullscreen?.(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isActive, isVideoFullscreen, onToggleVideoFullscreen]);

  useEffect(() => {
    setShowFullDescription(false);
  }, [videoId]);

  useEffect(() => {
    if (mediaType === 'video' && !isVideoFullscreen && videoMessages.length > 0) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [mediaType, isVideoFullscreen, videoMessages.length, videoMessages[videoMessages.length - 1]?.text]);

  if (!isActive) return null;

  const isVideoMode = mediaType === 'video';
  const isVideoCompanionMode = isVideoMode && !isVideoFullscreen;
  const isPlaying = playbackStatus === 'playing';
  const isPaused = playbackStatus === 'paused';
  const queueItems = queue ?? [];
  const hasQueue = queueItems.length > 0;
  const visibleQueueItems = queueItems.slice(0, 5);
  const remainingQueueCount = Math.max(0, queueItems.length - 5);
  const showQueuePanel = Boolean(isActive && !isVideoMode && !isVideoFullscreen && isQueueOpen);
  const totalSec = playerDurationSec > 0 ? playerDurationSec : (durationSec || 0);
  const progressPct = totalSec > 0 ? Math.min(100, Math.max(0, (currentTimeSec / totalSec) * 100)) : 0;
  const metaParts = [album, year, genre].filter((part): part is string => Boolean(part && part.trim()));
  const publishedYear =
    typeof publishedAt === 'string' && /^\d{4}/.test(publishedAt)
      ? publishedAt.slice(0, 4)
      : '';
  const videoMetaParts = [
    artist?.trim(),
    totalSec > 0 ? formatVideoDuration(totalSec) : '',
    publishedYear,
  ].filter(Boolean);
  const videoChapters = Array.isArray(chapters) ? chapters : [];
  const activeChapterIndex = (() => {
    let idx = -1;
    for (let i = 0; i < videoChapters.length; i++) {
      if (currentTimeSec + 0.5 >= videoChapters[i].timeSec) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  })();
  const nextQueueDisplay = hasQueue ? getQueueItemDisplay(queueItems[0]) : null;
  const nextQueueTitle = nextQueueDisplay?.title || '';
  const showCoverBackdrop = Boolean(coverArtUrl && !backdropError);
  const showCardCover = Boolean(coverArtUrl && !coverError);
  const companionStatusLabel = isMicMuted
    ? 'Mic muted'
    : isSpeaking
      ? 'Speaking'
      : isListening
        ? 'Listening'
        : 'Ready';

  const handleRowPointerDown = (e: React.PointerEvent, fromIndex: number) => {
    e.stopPropagation();
    e.preventDefault();
    if (!showQueuePanel || visibleQueueItems.length < 2) return;

    dragCleanupRef.current?.();

    const visibleCount = visibleQueueItems.length;
    const initial = { fromIndex, dropIndex: fromIndex };
    dragStateRef.current = initial;
    setDragState(initial);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      let nextDrop = visibleCount;
      for (let i = 0; i < visibleCount; i++) {
        const el = rowRefs.current[i];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (moveEvent.clientY < midY) {
          nextDrop = i;
          break;
        }
      }
      const cur = dragStateRef.current;
      if (cur && cur.dropIndex !== nextDrop) {
        const updated = { fromIndex: cur.fromIndex, dropIndex: nextDrop };
        dragStateRef.current = updated;
        setDragState(updated);
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      dragCleanupRef.current = null;
    };

    const handlePointerUp = () => {
      cleanup();
      const finished = dragStateRef.current;
      dragStateRef.current = null;
      setDragState(null);
      if (!finished) return;
      const { fromIndex: src, dropIndex } = finished;
      if (dropIndex === src || dropIndex === src + 1) return;
      const toIndex = dropIndex > src ? dropIndex - 1 : dropIndex;
      if (toIndex !== src && toIndex >= 0 && toIndex < visibleCount) {
        onMoveQueueItem?.(src, toIndex);
      }
    };

    const handlePointerCancel = () => {
      cleanup();
      dragStateRef.current = null;
      setDragState(null);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
  };

  const renderQueueListBody = (compact: boolean) => {
    if (!hasQueue) {
      return (
        <div className="px-2 py-4 text-center text-xs text-white/45">
          Queue is empty
        </div>
      );
    }

    return (
      <>
        {visibleQueueItems.map((item, idx) => {
          const cachedMeta = getCachedQueueMeta(item.query);
          const cachedYt =
            !cachedMeta?.coverUrl || !cachedMeta?.artist
              ? getCachedClientTrack(item.query, musicMode) ??
                (musicMode !== 'original' ? getCachedClientTrack(item.query, 'original') : null)
              : null;
          const ytFallbackMeta = cachedYt
            ? (() => {
                const ytCleaned = cleanTrackTitle(cachedYt.title, cachedYt.artist);
                return {
                  title: cachedMeta?.title || ytCleaned.title || item.query.trim(),
                  artist: cachedMeta?.artist || ytCleaned.artist || '',
                  coverUrl: cachedMeta?.coverUrl || cachedYt.coverUrl || undefined,
                };
              })()
            : cachedMeta;
          const display = getQueueItemDisplay(item, ytFallbackMeta);
          const metaKey = normalizeQueueMetaKey(item.query);
          const coverUrl = display.coverUrl;
          const showThumb = Boolean(coverUrl && !queueCoverErrors[coverUrl]);
          const isBeingDragged = dragState?.fromIndex === idx;
          const showLineBefore =
            dragState !== null &&
            dragState.dropIndex === idx &&
            dragState.dropIndex !== dragState.fromIndex &&
            dragState.dropIndex !== dragState.fromIndex + 1;

          return (
            <React.Fragment key={`${metaKey}-${idx}`}>
              {showLineBefore && (
                <div className="h-[2px] mx-1 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)] transition-opacity duration-150 ease-out" />
              )}
              <div
                ref={(el) => {
                  rowRefs.current[idx] = el;
                }}
                className={`flex items-center ${compact ? 'gap-1.5 px-1.5 py-1.5' : 'gap-2 px-2 py-1.5'} rounded-xl transition-all duration-150 ease-out ${
                  isBeingDragged ? 'opacity-50 bg-cyan-400/10' : 'hover:bg-white/10'
                }`}
              >
                <div
                  role="button"
                  tabIndex={showQueuePanel ? 0 : -1}
                  aria-label={`Drag to reorder ${display.title}`}
                  onPointerDown={(e) => handleRowPointerDown(e, idx)}
                  onClick={(e) => e.stopPropagation()}
                  className="touch-none w-3.5 h-8 flex items-center justify-center text-white/35 hover:text-white/75 cursor-grab active:cursor-grabbing shrink-0 pointer-events-auto select-none"
                >
                  <GripVertical size={compact ? 12 : 14} />
                </div>

                <button
                  type="button"
                  tabIndex={showQueuePanel ? 0 : -1}
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayQueueItem?.(idx);
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2 text-left cursor-pointer pointer-events-auto"
                >
                  <span className="w-3 text-[11px] font-mono text-white/45 tabular-nums shrink-0 text-center">
                    {idx + 1}
                  </span>
                  <div className={`${compact ? 'w-10 h-10' : 'w-11 h-11'} rounded-lg overflow-hidden bg-white/10 border border-white/15 shrink-0 flex items-center justify-center`}>
                    {showThumb ? (
                      <img
                        src={coverUrl}
                        alt={display.title}
                        referrerPolicy="no-referrer"
                        onError={() =>
                          coverUrl &&
                          setQueueCoverErrors((prev) =>
                            prev[coverUrl] ? prev : { ...prev, [coverUrl]: true }
                          )
                        }
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <Music className="w-4 h-4 text-white/40" aria-hidden="true" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={`${compact ? 'text-[13px]' : 'text-sm'} font-medium text-white truncate leading-snug`}>
                      {display.title}
                    </div>
                    {display.artist && (
                      <div className={`${compact ? 'text-[11px]' : 'text-xs'} text-white/60 truncate leading-snug mt-0.5`}>
                        {display.artist}
                      </div>
                    )}
                  </div>
                </button>

                <div className={`flex ${compact ? 'flex-col gap-0.5' : 'items-center gap-1'} shrink-0`}>
                  <button
                    type="button"
                    tabIndex={showQueuePanel ? 0 : -1}
                    title="Play next"
                    aria-label={`Play ${display.title} next`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPlayNextQueueItem?.(idx);
                    }}
                    className={`${compact ? 'w-5 h-5' : 'w-7 h-7'} rounded-full flex items-center justify-center text-cyan-300/70 hover:text-cyan-200 hover:bg-cyan-400/15 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto`}
                  >
                    <ArrowUpToLine size={compact ? 11 : 14} />
                  </button>
                  <button
                    type="button"
                    tabIndex={showQueuePanel ? 0 : -1}
                    aria-label={`Remove ${display.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveQueueItem?.(idx);
                    }}
                    className={`${compact ? 'w-5 h-5' : 'w-7 h-7'} rounded-full flex items-center justify-center text-white/45 hover:text-white hover:bg-white/15 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto`}
                  >
                    <X size={compact ? 11 : 14} />
                  </button>
                </div>
              </div>
            </React.Fragment>
          );
        })}
        {dragState !== null &&
          dragState.dropIndex === visibleQueueItems.length &&
          dragState.dropIndex !== dragState.fromIndex + 1 && (
            <div className="h-[2px] mx-1 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.85)] transition-opacity duration-150 ease-out" />
          )}
      </>
    );
  };

  const handleTogglePlayPause = (e: React.MouseEvent) => {
    e.stopPropagation();
    const player = playerRef.current;
    if (!player || !playerReadyRef.current) return;
    try {
      if (isPlaying) {
        player.pauseVideo();
      } else {
        setShowTapToPlay(false);
        player.playVideo();
      }
    } catch {
      // Ignore toggle errors while buffering
    }
  };

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const player = playerRef.current;
    if (!player || !playerReadyRef.current || totalSec <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const targetSec = ratio * totalSec;
    setCurrentTimeSec(targetSec);
    try {
      player.seekTo(targetSec, true);
    } catch {
      // Ignore seek errors
    }
  };

  const handleSeekToSeconds = (seconds: number) => {
    const player = playerRef.current;
    const clamped = totalSec > 0 ? Math.min(totalSec, Math.max(0, seconds)) : Math.max(0, seconds);
    setCurrentTimeSec(clamped);
    loadedStartOffsetRef.current = clamped;
    if (!player || !playerReadyRef.current) return;
    try {
      player.seekTo(clamped, true);
      player.playVideo();
    } catch {
      // Ignore seek errors while buffering
    }
  };

  const handleSeekRelative = (e: React.MouseEvent, deltaSec: number) => {
    e.stopPropagation();
    const player = playerRef.current;
    let base = currentTimeSec;
    try {
      const liveTime = player?.getCurrentTime?.();
      if (typeof liveTime === 'number' && Number.isFinite(liveTime)) {
        base = liveTime;
      }
    } catch {
      // Fallback to state timestamp
    }
    handleSeekToSeconds(base + deltaSec);
  };

  const handleSubmitQuestion = (e: React.FormEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const q = questionDraft.trim();
    if (!q) return;
    setQuestionDraft('');
    onAskAboutVideo?.(q, currentTimeSec);
  };

  const handleQuickPrompt = (prompt: string) => {
    onAskAboutVideo?.(prompt, currentTimeSec);
  };

  const quickPrompts = ['Summarize', 'Key points', 'Explain this part'];

  return (
    <div
      className={`absolute inset-0 ${
        isVideoCompanionMode ? 'pointer-events-auto z-30' : 'pointer-events-none'
      } ${isVideoFullscreen ? 'z-40' : isVideoCompanionMode ? 'z-30' : 'z-20'} overflow-hidden transition-opacity duration-300 ease-out`}
    >
      {/* Slot 0: Ambient Music Background Glow (hidden in video modes) */}
      {!isVideoMode && !isVideoFullscreen ? (
        showCoverBackdrop ? (
          <img
            key={coverArtUrl}
            src={coverArtUrl}
            alt=""
            referrerPolicy="no-referrer"
            onLoad={() => setBackdropLoaded(true)}
            onError={() => setBackdropError(true)}
            className={`absolute inset-0 w-full h-full object-cover blur-xl scale-105 pointer-events-none transition-opacity duration-700 ease-out ${
              backdropLoaded ? 'opacity-20' : 'opacity-0'
            }`}
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-t from-indigo-950/90 via-transparent to-transparent z-0 transition-opacity duration-300 ease-out" />
        )
      ) : null}

      {/* Slot 1: Desktop Left-Edge Queue Panel (>=1000px landscape, music only) */}
      {isDesktopSidePanel && !isVideoMode && !isVideoFullscreen ? (
        <div
          aria-hidden={!showQueuePanel}
          onClick={(e) => e.stopPropagation()}
          className={`fixed left-6 top-24 w-[min(296px,27vw)] min-w-[264px] max-h-[45vh] z-30 rounded-2xl bg-black/40 backdrop-blur-xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.65)] flex flex-col overflow-hidden transition-opacity duration-200 ease-out ${
            showQueuePanel ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
          }`}
        >
          <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between border-b border-white/10 shrink-0">
            <span className="font-mono text-[10px] tracking-[0.18em] uppercase text-cyan-300/80">
              Queue ({queueItems.length})
            </span>
            <button
              type="button"
              tabIndex={showQueuePanel ? 0 : -1}
              aria-label="Close queue panel"
              onClick={(e) => {
                e.stopPropagation();
                onCloseQueue?.();
              }}
              className="w-5 h-5 rounded-full flex items-center justify-center text-white/40 hover:text-white hover:bg-white/10 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto"
            >
              <X size={12} />
            </button>
          </div>

          <div className="p-1.5 flex flex-col gap-1 overflow-y-auto min-h-0">
            {renderQueueListBody(true)}
          </div>

          {hasQueue && (
            <div className="px-3 py-2 border-t border-white/10 flex items-center justify-between gap-2 shrink-0">
              {remainingQueueCount > 0 ? (
                <span className="text-[11px] font-mono text-white/50">+{remainingQueueCount} more</span>
              ) : (
                <span />
              )}
              <button
                type="button"
                tabIndex={showQueuePanel ? 0 : -1}
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseQueue?.();
                  onClearQueue?.();
                }}
                className="text-[11px] text-white/55 hover:text-white underline underline-offset-2 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto"
              >
                Clear
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* Slot 2: Portrait / <1000px Queue Bottom Sheet (music only) */}
      {!isDesktopSidePanel && !isVideoMode && !isVideoFullscreen ? (
        <>
          <div
            aria-hidden={!showQueuePanel}
            onClick={(e) => {
              e.stopPropagation();
              onCloseQueue?.();
            }}
            className={`fixed inset-0 z-30 bg-black/30 transition-opacity duration-200 ease-out ${
              showQueuePanel ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
          />
          <div
            aria-hidden={!showQueuePanel}
            onClick={(e) => e.stopPropagation()}
            className={`fixed inset-x-0 bottom-0 max-h-[45vh] z-40 rounded-t-3xl bg-black/80 backdrop-blur-xl border-t border-white/15 shadow-[0_-20px_50px_rgba(0,0,0,0.75)] flex flex-col overflow-hidden transition-opacity duration-200 ease-out ${
              showQueuePanel ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
            }`}
          >
            <div className="px-4 pt-3 pb-2 flex items-center justify-between border-b border-white/10 shrink-0">
              <span className="font-mono text-[11px] tracking-[0.18em] uppercase text-cyan-300/85">
                Queue ({queueItems.length})
              </span>
              <button
                type="button"
                tabIndex={showQueuePanel ? 0 : -1}
                aria-label="Close queue sheet"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseQueue?.();
                }}
                className="w-7 h-7 rounded-full flex items-center justify-center text-white/50 hover:text-white hover:bg-white/10 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto"
              >
                <X size={15} />
              </button>
            </div>

            <div className="px-3 py-2 flex flex-col gap-1 overflow-y-auto min-h-0">
              {renderQueueListBody(false)}
            </div>

            {hasQueue && (
              <div className="px-4 py-2.5 border-t border-white/10 flex items-center justify-between gap-2 shrink-0">
                {remainingQueueCount > 0 ? (
                  <span className="text-xs font-mono text-white/50">+{remainingQueueCount} more</span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  tabIndex={showQueuePanel ? 0 : -1}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseQueue?.();
                    onClearQueue?.();
                  }}
                  className="text-xs text-white/60 hover:text-white underline underline-offset-2 transition-colors duration-150 ease-out cursor-pointer pointer-events-auto"
                >
                  Clear
                </button>
              </div>
            )}
          </div>
        </>
      ) : null}

      {/* Slot 3: Main Layout Shell (stable ancestor for persistent playerContainerRef) */}
      <div
        onClick={isVideoCompanionMode ? (e) => e.stopPropagation() : undefined}
        className={
          isVideoCompanionMode
            ? 'fixed inset-0 bg-[#050608] z-30 flex flex-col overflow-hidden pointer-events-auto'
            : 'absolute inset-0 p-4 sm:p-6 z-30 flex flex-col items-center justify-end gap-3 pointer-events-none'
        }
      >
        {/* Child 0: Loading Indicator */}
        {!isVideoFullscreen && !isVideoCompanionMode && showLoadingBadge ? (
          <div className="flex items-center gap-2 text-cyan-300 font-mono text-[10px] tracking-widest bg-black/50 px-3.5 py-1.5 rounded-full backdrop-blur-md border border-cyan-400/25 transition-opacity duration-200 ease-out">
            <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
            <span>LOADING STREAM...</span>
          </div>
        ) : null}

        {/* Child 1: Video Companion Header Bar */}
        {isVideoCompanionMode ? (
          <header className="h-14 shrink-0 px-4 sm:px-6 border-b border-white/10 bg-[#080a0f] flex items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="text-sm font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
                Video Companion
              </span>
              <span className="text-white/25 hidden sm:inline" aria-hidden="true">·</span>
              <span className="text-xs text-white/60 truncate hidden sm:inline">
                {songName || 'YouTube Video'}
              </span>
            </div>

            <div className="flex items-center gap-2 shrink-0 pr-40 sm:pr-44">
              <span className="text-xs text-white/55 whitespace-nowrap shrink-0 hidden md:inline mr-2">
                {companionStatusLabel}
              </span>
              <button
                type="button"
                aria-label="Enter fullscreen video"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleVideoFullscreen?.(true);
                }}
                className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/85 hover:text-white border border-white/10 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
              >
                <Maximize2 size={14} />
                <span>Fullscreen</span>
              </button>
              <button
                type="button"
                aria-label="Close video"
                onClick={(e) => {
                  e.stopPropagation();
                  onStop?.();
                }}
                className="h-9 px-3 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-200 border border-red-400/25 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors duration-150 cursor-pointer"
              >
                <Square size={12} fill="currentColor" />
                <span>Close</span>
              </button>
            </div>
          </header>
        ) : null}

        {/* Child 2: Content Row / Grid */}
        <div
          className={
            isVideoCompanionMode
              ? 'flex-1 min-h-0 flex flex-col lg:grid lg:grid-cols-[minmax(0,1.65fr)_minmax(340px,1fr)] overflow-hidden'
              : 'w-[min(94vw,940px)] flex flex-col-reverse sm:flex-row items-center sm:items-end justify-center gap-3 pointer-events-none'
          }
        >
          {/* Child 2.0: Music Now Playing Card (Music Mode docked only) */}
          {!isVideoMode && !isVideoFullscreen ? (
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full sm:flex-1 sm:max-w-[720px] min-w-0 rounded-3xl bg-black/40 backdrop-blur-xl border border-white/10 shadow-[0_20px_50px_rgba(0,0,0,0.65)] p-4 pointer-events-auto transition-opacity duration-300 ease-out"
            >
              <div className="flex items-center gap-4">
                <div className="w-24 h-24 shrink-0 rounded-2xl overflow-hidden shadow-lg border border-white/10 bg-white/5 flex items-center justify-center">
                  {showCardCover ? (
                    <img
                      src={coverArtUrl}
                      alt={songName || 'Album cover'}
                      referrerPolicy="no-referrer"
                      onError={() => setCoverError(true)}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Music className="w-8 h-8 text-white/40" aria-hidden="true" />
                  )}
                </div>

                <div className="flex-1 min-w-0 flex flex-col justify-center">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className="font-mono text-[10px] tracking-[0.2em] uppercase text-cyan-300/80">
                      NOW PLAYING
                    </span>
                    <span className="flex items-end gap-[2px] h-2.5" aria-hidden="true">
                      {[0, 1, 2, 3].map((barIdx) => (
                        <span
                          key={barIdx}
                          className="w-[2px] h-full rounded-full bg-cyan-400 origin-bottom"
                          style={{
                            animation: isPlaying
                              ? `music-eq ${0.65 + barIdx * 0.14}s ease-in-out ${barIdx * 0.12}s infinite`
                              : 'none',
                            transform: isPlaying ? undefined : `scaleY(${0.35 + (barIdx % 2) * 0.25})`,
                          }}
                        />
                      ))}
                    </span>
                  </div>

                  <div className="text-xl font-semibold text-white truncate leading-tight">
                    {songName || 'Unknown Track'}
                  </div>

                  <div className="text-sm text-white/70 truncate">
                    {artist || 'Unknown Artist'}
                  </div>

                  {metaParts.length > 0 && (
                    <div className="text-[11px] uppercase tracking-wider text-white/45 truncate mt-0.5">
                      {metaParts.join(' · ')}
                    </div>
                  )}

                  <div className="mt-2 flex items-center gap-2.5">
                    <span className="font-mono text-[10px] text-white/50 tabular-nums shrink-0">
                      {formatTime(currentTimeSec)}
                    </span>
                    <div
                      role="slider"
                      aria-label="Seek track progress"
                      aria-valuemin={0}
                      aria-valuemax={Math.round(totalSec)}
                      aria-valuenow={Math.round(currentTimeSec)}
                      tabIndex={0}
                      onClick={handleSeek}
                      className="flex-1 h-5 flex items-center cursor-pointer pointer-events-auto"
                    >
                      <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-cyan-400 transition-opacity duration-200 ease-out"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-white/50 tabular-nums shrink-0">
                      {formatTime(totalSec)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-col lg:flex-row items-end lg:items-center gap-2 shrink-0">
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      aria-label={isPlaying ? 'Pause music' : 'Play music'}
                      onClick={handleTogglePlayPause}
                      className="w-11 h-11 rounded-full bg-cyan-400 hover:bg-cyan-300 text-black flex items-center justify-center shadow-[0_0_20px_rgba(34,211,238,0.35)] transition-colors duration-200 ease-out active:scale-95 cursor-pointer pointer-events-auto"
                    >
                      {isPlaying && !isPaused ? (
                        <Pause size={18} fill="currentColor" />
                      ) : (
                        <Play size={18} fill="currentColor" className="ml-0.5" />
                      )}
                    </button>

                    {hasQueue && (
                      <button
                        type="button"
                        aria-label="Next song"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNext?.();
                        }}
                        className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer pointer-events-auto"
                      >
                        <SkipForward size={18} fill="currentColor" />
                      </button>
                    )}

                    <button
                      type="button"
                      aria-label="Stop music"
                      onClick={(e) => {
                        e.stopPropagation();
                        onStop?.();
                      }}
                      className="w-11 h-11 rounded-full bg-red-500/20 hover:bg-red-500/30 text-red-300 border border-red-400/30 flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer pointer-events-auto"
                    >
                      <Square size={16} fill="currentColor" />
                    </button>
                  </div>

                  {hasQueue ? (
                    <button
                      type="button"
                      aria-expanded={isQueueOpen}
                      aria-label={`Toggle queue (${queueItems.length} songs)`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleQueueOpen?.();
                      }}
                      className={`px-3 py-1.5 rounded-full text-[11px] font-medium tracking-wide border transition-colors duration-200 ease-out cursor-pointer pointer-events-auto whitespace-nowrap ${
                        isQueueOpen
                          ? 'bg-cyan-400/20 text-cyan-200 border-cyan-400/40 hover:bg-cyan-400/30'
                          : 'bg-white/10 text-white/80 border-white/15 hover:bg-white/20'
                      }`}
                    >
                      Queue ({queueItems.length})
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-expanded={isQueueOpen}
                      aria-label="Queue empty"
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isQueueOpen) onCloseQueue?.();
                      }}
                      className="px-3 py-1.5 rounded-full text-[11px] font-medium text-white/30 bg-white/[0.04] border border-white/10 cursor-default pointer-events-auto whitespace-nowrap"
                    >
                      Queue empty
                    </button>
                  )}
                </div>
              </div>

              {hasQueue && (
                <div className="mt-3 pt-2.5 border-t border-white/10 flex items-center justify-between gap-2 text-xs text-cyan-300/80">
                  <span className="truncate">Up next: {nextQueueTitle || queueItems[0].query}</span>
                  {queueItems.length > 1 && (
                    <span className="shrink-0 font-mono text-[11px] text-cyan-300/70">
                      +{queueItems.length - 1} more
                    </span>
                  )}
                </div>
              )}
            </div>
          ) : null}

          {/* Child 2.1: Persistent Video Column (same fiber slot in ALL 3 modes) */}
          <div
            className={
              isVideoCompanionMode
                ? 'flex flex-col min-h-0 shrink-0 max-h-[54vh] lg:max-h-none lg:flex-1 overflow-y-auto p-4 sm:p-6 gap-4'
                : isVideoFullscreen
                  ? 'contents'
                  : 'shrink-0 flex flex-col items-center gap-1'
            }
          >
            {/* Child 2.1.0: Persistent YouTube Player Container */}
            <div
              data-testid="youtube-player-container"
              onClick={(e) => e.stopPropagation()}
              className={
                isVideoFullscreen
                  ? 'fixed inset-0 w-screen h-screen bg-black z-40 pointer-events-auto'
                  : isVideoCompanionMode
                    ? 'relative w-full aspect-video rounded-2xl overflow-hidden border border-white/10 bg-black shadow-[0_24px_60px_rgba(0,0,0,0.7)] shrink-0 pointer-events-auto'
                    : 'relative w-[200px] h-[200px] rounded-2xl overflow-hidden border border-white/10 bg-black/80 shadow-[0_20px_50px_rgba(0,0,0,0.65)] pointer-events-auto'
              }
            >
              <div
                ref={playerContainerRef}
                className="w-full h-full [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:block"
              />

              {showTapToPlay && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/75 backdrop-blur-sm z-10 transition-opacity duration-200 ease-out">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowTapToPlay(false);
                      playerRef.current?.playVideo();
                    }}
                    className="pointer-events-auto px-4 py-2 rounded-full bg-cyan-400 hover:bg-cyan-300 text-black font-mono text-xs font-bold tracking-wider shadow-[0_0_15px_rgba(34,211,238,0.4)] transition-colors duration-200 ease-out cursor-pointer"
                  >
                    TAP TO PLAY
                  </button>
                </div>
              )}

              {!isVideoFullscreen && !isVideoCompanionMode && (
                <button
                  type="button"
                  aria-label="Fullscreen video"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleVideoFullscreen?.(true);
                  }}
                  className="absolute top-2 right-2 z-20 w-9 h-9 rounded-xl bg-black/60 hover:bg-black/85 text-white/85 hover:text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-colors duration-200 ease-out cursor-pointer pointer-events-auto"
                >
                  <Maximize2 size={15} />
                </button>
              )}

              {isVideoFullscreen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="fixed bottom-6 right-6 z-50 flex items-center gap-2 p-2 rounded-full bg-black/75 backdrop-blur-xl border border-white/15 shadow-[0_12px_36px_rgba(0,0,0,0.75)] pointer-events-auto"
                >
                  <div className="hidden sm:flex flex-col max-w-[200px] pl-3 pr-1">
                    <span className="text-xs font-semibold text-white truncate">
                      {songName || (isVideoMode ? 'YouTube Video' : 'Unknown Track')}
                    </span>
                    <span className="text-[10px] text-white/60 truncate">
                      {artist || (isVideoMode ? 'YouTube' : 'Unknown Artist')}
                    </span>
                  </div>

                  {isVideoMode && (
                    <button
                      type="button"
                      aria-label="Rewind 10 seconds"
                      onClick={(e) => handleSeekRelative(e, -10)}
                      className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0"
                    >
                      <RotateCcw size={16} />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label={isPlaying ? 'Pause' : 'Play'}
                    onClick={handleTogglePlayPause}
                    className="w-11 h-11 rounded-full bg-cyan-400 hover:bg-cyan-300 text-black flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer shrink-0"
                  >
                    {isPlaying && !isPaused ? (
                      <Pause size={18} fill="currentColor" />
                    ) : (
                      <Play size={18} fill="currentColor" className="ml-0.5" />
                    )}
                  </button>

                  {isVideoMode && (
                    <button
                      type="button"
                      aria-label="Forward 10 seconds"
                      onClick={(e) => handleSeekRelative(e, 10)}
                      className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0"
                    >
                      <RotateCw size={16} />
                    </button>
                  )}

                  {isVideoMode && onToggleVideoCaptions && (
                    <button
                      type="button"
                      aria-label={videoCaptionsEnabled ? 'Turn off video captions' : 'Turn on video captions'}
                      aria-pressed={videoCaptionsEnabled}
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleVideoCaptions(!videoCaptionsEnabled);
                      }}
                      className={`w-10 h-10 rounded-full border font-mono text-[11px] font-bold flex items-center justify-center transition-colors duration-150 cursor-pointer shrink-0 ${
                        videoCaptionsEnabled
                          ? 'bg-cyan-400/25 text-cyan-200 border-cyan-400/45 hover:bg-cyan-400/35'
                          : 'bg-white/10 hover:bg-white/20 text-white/75 border-white/10'
                      }`}
                    >
                      CC
                    </button>
                  )}

                  {!isVideoMode && hasQueue && (
                    <button
                      type="button"
                      aria-label="Next song"
                      onClick={(e) => {
                        e.stopPropagation();
                        onNext?.();
                      }}
                      className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/10 flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer shrink-0"
                    >
                      <SkipForward size={18} fill="currentColor" />
                    </button>
                  )}

                  <button
                    type="button"
                    aria-label={isVideoMode ? 'Exit fullscreen to Video Companion' : 'Exit fullscreen video'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleVideoFullscreen?.(false);
                    }}
                    className="w-11 h-11 rounded-full bg-white/10 hover:bg-white/20 text-white border border-white/15 flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer shrink-0"
                  >
                    <Minimize2 size={18} />
                  </button>

                  <button
                    type="button"
                    aria-label={isVideoMode ? 'Stop video' : 'Stop music'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onStop?.();
                    }}
                    className="w-11 h-11 rounded-full bg-red-500/20 hover:bg-red-500/35 text-red-300 border border-red-400/30 flex items-center justify-center transition-colors duration-200 ease-out active:scale-95 cursor-pointer shrink-0"
                  >
                    <Square size={16} fill="currentColor" />
                  </button>
                </div>
              )}
            </div>

            {/* Child 2.1.1: Video Companion Details, Transport Bar, Chapters & Description */}
            {isVideoCompanionMode ? (
              <div className="flex flex-col gap-4 pb-2">
                <div className="flex flex-col gap-1">
                  <h1 className="text-lg sm:text-xl font-semibold text-white leading-snug tracking-tight">
                    {songName || 'YouTube Video'}
                  </h1>
                  {videoMetaParts.length > 0 && (
                    <p className="text-xs text-white/55 tabular-nums">
                      {videoMetaParts.join(' · ')}
                    </p>
                  )}
                </div>

                {/* Seek Bar + Transport Controls */}
                <div className="flex flex-col gap-2.5 pb-4 border-b border-white/10">
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[11px] text-white/55 tabular-nums shrink-0">
                      {formatVideoDuration(currentTimeSec)}
                    </span>
                    <div
                      role="slider"
                      aria-label="Seek video progress"
                      aria-valuemin={0}
                      aria-valuemax={Math.round(totalSec)}
                      aria-valuenow={Math.round(currentTimeSec)}
                      tabIndex={0}
                      onClick={handleSeek}
                      className="flex-1 h-6 flex items-center cursor-pointer"
                    >
                      <div className="w-full h-1.5 rounded-full bg-white/12 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-cyan-400"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                    <span className="font-mono text-[11px] text-white/55 tabular-nums shrink-0">
                      {formatVideoDuration(totalSec)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        aria-label="Rewind 10 seconds"
                        onClick={(e) => handleSeekRelative(e, -10)}
                        className="h-10 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/85 border border-white/10 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        <RotateCcw size={14} />
                        <span className="tabular-nums">-10s</span>
                      </button>

                      <button
                        type="button"
                        aria-label={isPlaying ? 'Pause video' : 'Play video'}
                        onClick={handleTogglePlayPause}
                        className="h-10 px-4 rounded-lg bg-cyan-400 hover:bg-cyan-300 text-black text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        {isPlaying && !isPaused ? (
                          <>
                            <Pause size={15} fill="currentColor" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play size={15} fill="currentColor" />
                            <span>Play</span>
                          </>
                        )}
                      </button>

                      <button
                        type="button"
                        aria-label="Forward 10 seconds"
                        onClick={(e) => handleSeekRelative(e, 10)}
                        className="h-10 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/85 border border-white/10 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                      >
                        <span className="tabular-nums">+10s</span>
                        <RotateCw size={14} />
                      </button>

                      {onToggleVideoCaptions && (
                        <button
                          type="button"
                          aria-label={videoCaptionsEnabled ? 'Turn off video captions' : 'Turn on video captions'}
                          aria-pressed={videoCaptionsEnabled}
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleVideoCaptions(!videoCaptionsEnabled);
                          }}
                          className={`h-10 px-3 rounded-lg border text-xs font-mono font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                            videoCaptionsEnabled
                              ? 'bg-cyan-400/20 text-cyan-200 border-cyan-400/40 hover:bg-cyan-400/30'
                              : 'bg-white/[0.06] hover:bg-white/[0.12] text-white/70 hover:text-white border-white/10'
                          }`}
                        >
                          CC
                        </button>
                      )}
                    </div>

                    {showLoadingBadge && (
                      <span className="text-xs text-cyan-300/80 flex items-center gap-1.5 whitespace-nowrap shrink-0">
                        <Loader2 size={13} className="animate-spin" />
                        <span>Buffering</span>
                      </span>
                    )}
                  </div>
                </div>

                {/* Parsed Clickable Chapters */}
                {videoChapters.length > 0 && (
                  <div className="flex flex-col gap-2 pb-4 border-b border-white/10">
                    <span className="text-[11px] font-medium uppercase tracking-[0.16em] text-white/45">
                      Chapters
                    </span>
                    <div className="flex flex-col divide-y divide-white/[0.06]">
                      {videoChapters.map((ch, idx) => {
                        const isActiveChapter = idx === activeChapterIndex;
                        return (
                          <button
                            key={`${ch.timeSec}-${idx}`}
                            type="button"
                            onClick={() => handleSeekToSeconds(ch.timeSec)}
                            className={`w-full py-2 px-2 -mx-2 rounded-lg flex items-center gap-3 text-left transition-colors cursor-pointer ${
                              isActiveChapter
                                ? 'bg-cyan-400/10 text-cyan-200'
                                : 'text-white/75 hover:bg-white/[0.05] hover:text-white'
                            }`}
                          >
                            <span
                              className={`font-mono text-xs tabular-nums shrink-0 w-14 ${
                                isActiveChapter ? 'text-cyan-300' : 'text-white/45'
                              }`}
                            >
                              {formatVideoDuration(ch.timeSec)}
                            </span>
                            <span className="text-xs sm:text-sm truncate">{ch.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Expandable Description */}
                {description && description.trim().length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={() => setShowFullDescription((prev) => !prev)}
                      className="flex items-center justify-between text-left text-[11px] font-medium uppercase tracking-[0.16em] text-white/45 hover:text-white/75 transition-colors cursor-pointer py-1"
                    >
                      <span>Description</span>
                      {showFullDescription ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                    <p
                      className={`text-xs sm:text-sm text-white/65 leading-relaxed whitespace-pre-line ${
                        showFullDescription ? '' : 'line-clamp-3'
                      }`}
                    >
                      {description}
                    </p>
                  </div>
                )}
              </div>
            ) : null}

            {/* Child 2.1.2: Music Docked Label */}
            {!isVideoMode && !isVideoFullscreen ? (
              <span className="font-mono text-[9px] tracking-widest text-white/40 uppercase">VIDEO</span>
            ) : null}
          </div>

          {/* Child 2.2: Video Companion AI Q&A Panel */}
          {isVideoCompanionMode ? (
            <aside className="flex-1 min-h-0 flex flex-col border-t lg:border-t-0 lg:border-l border-white/10 bg-[#080a0f] overflow-hidden">
              <div className="px-4 sm:px-5 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
                <div className="flex flex-col min-w-0">
                  <span className="text-sm font-semibold text-white">Ask about this video</span>
                  <span className="text-xs text-white/50 truncate">
                    Talk by voice or type a question below
                  </span>
                </div>
                <span className="text-[11px] font-medium text-cyan-300/85 whitespace-nowrap shrink-0">
                  {companionStatusLabel}
                </span>
              </div>

              {/* Scrollable Q&A Feed */}
              <div className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 flex flex-col gap-3">
                {videoMessages.length === 0 ? (
                  <div className="my-auto flex flex-col items-start gap-2 max-w-sm py-6">
                    <p className="text-sm text-white/75 leading-relaxed">
                      Exit fullscreen anytime to talk through what you are watching.
                    </p>
                    <p className="text-xs text-white/45 leading-relaxed">
                      Questions use this video&apos;s title, channel, chapters, description, and your current timestamp.
                    </p>
                  </div>
                ) : (
                  videoMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col gap-1 ${
                        msg.role === 'user' ? 'items-end' : 'items-start'
                      }`}
                    >
                      <div className="flex items-center gap-2 px-1">
                        <span className="text-[11px] font-medium text-white/45">
                          {msg.role === 'user' ? 'You' : 'Cattech'}
                        </span>
                        {typeof msg.timestampSec === 'number' && msg.timestampSec > 0 && (
                          <span className="text-[10px] font-mono text-white/35 tabular-nums">
                            {formatVideoDuration(msg.timestampSec)}
                          </span>
                        )}
                      </div>
                      <div
                        className={`max-w-[90%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap ${
                          msg.role === 'user'
                            ? 'bg-cyan-400/15 text-cyan-50 border border-cyan-400/25'
                            : 'bg-white/[0.06] text-white/90 border border-white/10'
                        }`}
                      >
                        {msg.text}
                      </div>
                    </div>
                  ))
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Quick Prompts + Typed Input */}
              <div className="shrink-0 border-t border-white/10 px-4 sm:px-5 py-3 flex flex-col gap-2.5 bg-[#06080c]">
                <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                  {quickPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleQuickPrompt(prompt)}
                      className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-white/75 hover:text-white border border-white/10 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>

                <form onSubmit={handleSubmitQuestion} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={questionDraft}
                    onChange={(e) => setQuestionDraft(e.target.value)}
                    placeholder="Ask about this video..."
                    aria-label="Ask about this video"
                    className="flex-1 min-w-0 h-11 px-3.5 rounded-xl bg-white/[0.06] border border-white/12 text-sm text-white placeholder:text-white/35 focus:outline-none focus:border-cyan-400/60 transition-colors"
                  />
                  <button
                    type="submit"
                    disabled={!questionDraft.trim()}
                    aria-label="Send question"
                    className="w-11 h-11 rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:bg-white/10 disabled:text-white/30 text-black flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Send size={16} />
                  </button>
                </form>
              </div>
            </aside>
          ) : null}
        </div>
      </div>

      <style>{`
        @keyframes music-eq {
          0%, 100% { transform: scaleY(0.3); }
          50% { transform: scaleY(1); }
        }
      `}</style>
    </div>
  );
};