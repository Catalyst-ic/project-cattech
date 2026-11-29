import React, { useEffect, useRef, useState } from 'react';
import { MusicState } from '../types';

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
    start?: number;
  };
  events?: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
  };
}

interface YTPlayerInstance {
  loadVideoById: (options: { videoId: string; startSeconds?: number }) => void;
  playVideo: () => void;
  pauseVideo: () => void;
  getPlayerState: () => number;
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
    const previousCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previousCallback?.();
      if (window.YT?.Player) {
        resolve(window.YT);
      } else {
        ytIframeApiPromise = null;
        reject(new Error('YouTube IFrame API loaded without YT.Player'));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        ytIframeApiPromise = null;
        reject(new Error('Failed to load YouTube IFrame API script'));
      };
      document.head.appendChild(script);
    }
  });

  return ytIframeApiPromise;
}

interface MusicStageProps {
  musicState: MusicState;
  volume: number;
  isSpeaking: boolean;
  onPlaybackError: () => void;
  onTrackEnded: () => void;
}

export const MusicStage: React.FC<MusicStageProps> = ({
  musicState,
  volume: _volume,
  isSpeaking,
  onPlaybackError,
  onTrackEnded,
}) => {
  const { isActive, songName, artist, tempo = 100, genre, videoId, candidates, coverArtUrl, startOffset } = musicState;

  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const playerReadyRef = useRef(false);
  const hasLoadedVideoRef = useRef(false);
  const tapToPlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const candidateIndexRef = useRef(0);
  const animFrameRef = useRef<number | null>(null);

  const [playbackStatus, setPlaybackStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [showTapToPlay, setShowTapToPlay] = useState(false);

  // Visuals
  const [beatScale, setBeatScale] = useState(1);
  const [strumY, setStrumY] = useState(0);

  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;

  const onTrackEndedRef = useRef(onTrackEnded);
  onTrackEndedRef.current = onTrackEnded;

  const latestVideoIdRef = useRef(videoId);
  latestVideoIdRef.current = videoId;

  const latestCandidatesRef = useRef(candidates);
  latestCandidatesRef.current = candidates;

  const latestStartOffsetRef = useRef(startOffset);
  latestStartOffsetRef.current = startOffset;

  const clearTapToPlayTimer = () => {
    if (tapToPlayTimerRef.current) {
      clearTimeout(tapToPlayTimerRef.current);
      tapToPlayTimerRef.current = null;
    }
  };

  const scheduleTapToPlayCheck = () => {
    clearTapToPlayTimer();
    tapToPlayTimerRef.current = setTimeout(() => {
      const state = playerRef.current?.getPlayerState?.();
      const playingState = window.YT?.PlayerState?.PLAYING ?? YT_PLAYER_STATE.PLAYING;
      const bufferingState = window.YT?.PlayerState?.BUFFERING ?? YT_PLAYER_STATE.BUFFERING;
      if (state !== playingState && state !== bufferingState) {
        setShowTapToPlay(true);
      }
    }, 3000);
  };

  // Create and destroy the single YT.Player instance with isActive lifecycle
  useEffect(() => {
    if (!isActive) {
      clearTapToPlayTimer();
      setShowTapToPlay(false);
      setPlaybackStatus('idle');
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown errors
        }
        playerRef.current = null;
      }
      playerReadyRef.current = false;
      if (playerContainerRef.current) {
        playerContainerRef.current.innerHTML = '';
      }
      return;
    }

    let isCancelled = false;

    const initPlayer = async () => {
      try {
        const YT = await loadYouTubeIframeApi();
        if (isCancelled || !playerContainerRef.current) return;

        // Mount into an owned child element so YouTube replacing it with an iframe does not disturb React's DOM node
        const hostEl = document.createElement('div');
        hostEl.className = 'w-full h-full';
        playerContainerRef.current.innerHTML = '';
        playerContainerRef.current.appendChild(hostEl);

        playerReadyRef.current = false;

        const player = new YT.Player(hostEl, {
          width: '200',
          height: '200',
          playerVars: {
            autoplay: 1,
            controls: 0,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
          },
          events: {
            onReady: () => {
              if (isCancelled) return;
              playerReadyRef.current = true;
              const currentVideoId = latestVideoIdRef.current;
              if (currentVideoId) {
                hasLoadedVideoRef.current = true;
                setPlaybackStatus('loading');
                setShowTapToPlay(false);
                scheduleTapToPlayCheck();
                player.loadVideoById({
                  videoId: currentVideoId,
                  startSeconds: latestStartOffsetRef.current || 0,
                });
              } else {
                hasLoadedVideoRef.current = false;
                setPlaybackStatus('loading');
              }
            },
            onStateChange: (event) => {
              if (isCancelled) return;
              const playingState = window.YT?.PlayerState?.PLAYING ?? YT_PLAYER_STATE.PLAYING;
              const bufferingState = window.YT?.PlayerState?.BUFFERING ?? YT_PLAYER_STATE.BUFFERING;
              const endedState = window.YT?.PlayerState?.ENDED ?? YT_PLAYER_STATE.ENDED;

              if (event.data === playingState) {
                clearTapToPlayTimer();
                setShowTapToPlay(false);
                setPlaybackStatus('playing');
              } else if (event.data === bufferingState) {
                clearTapToPlayTimer();
                setShowTapToPlay(false);
              } else if (event.data === endedState) {
                clearTapToPlayTimer();
                setShowTapToPlay(false);
                setPlaybackStatus('idle');
                onTrackEndedRef.current();
              }
            },
            onError: (event) => {
              if (isCancelled) return;
              if (RETRYABLE_YT_ERROR_CODES.has(event.data)) {
                const candidateList = latestCandidatesRef.current || [];
                const nextId = candidateList[candidateIndexRef.current];
                if (nextId) {
                  candidateIndexRef.current += 1;
                  hasLoadedVideoRef.current = true;
                  setPlaybackStatus('loading');
                  setShowTapToPlay(false);
                  scheduleTapToPlayCheck();
                  player.loadVideoById({
                    videoId: nextId,
                    startSeconds: latestStartOffsetRef.current || 0,
                  });
                  return;
                }
              }
              clearTapToPlayTimer();
              setShowTapToPlay(false);
              setPlaybackStatus('error');
              onPlaybackErrorRef.current();
            },
          },
        });

        playerRef.current = player;
      } catch {
        if (!isCancelled) {
          clearTapToPlayTimer();
          setPlaybackStatus('error');
          onPlaybackErrorRef.current();
        }
      }
    };

    void initPlayer();

    return () => {
      isCancelled = true;
      clearTapToPlayTimer();
      playerReadyRef.current = false;
      hasLoadedVideoRef.current = false;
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
  }, [isActive]);

  // Load new videoId / startOffset without recreating the YT.Player
  useEffect(() => {
    if (!isActive) return;

    candidateIndexRef.current = 0;
    setShowTapToPlay(false);
    setPlaybackStatus('loading');

    if (!videoId) {
      clearTapToPlayTimer();
      if (playerRef.current && playerReadyRef.current && hasLoadedVideoRef.current) {
        try {
          playerRef.current.pauseVideo();
        } catch {
          // Ignore pause errors while uninitialized
        }
      }
      hasLoadedVideoRef.current = false;
      return;
    }

    if (playerRef.current && playerReadyRef.current) {
      hasLoadedVideoRef.current = true;
      scheduleTapToPlayCheck();
      playerRef.current.loadVideoById({
        videoId,
        startSeconds: startOffset || 0,
      });
    }
  }, [isActive, videoId, startOffset]);

  // Smooth sine-wave visuals driven by tempo when playing
  useEffect(() => {
    if (animFrameRef.current) {
      cancelAnimationFrame(animFrameRef.current);
      animFrameRef.current = null;
    }

    if (!isActive || playbackStatus !== 'playing') {
      setBeatScale(1);
      setStrumY(0);
      return;
    }

    const startTime = performance.now();
    const safeTempo = tempo > 0 ? tempo : 100;
    const freqHz = safeTempo / 60;

    const update = (now: number) => {
      const elapsedSec = (now - startTime) / 1000;
      const phase = 2 * Math.PI * freqHz * elapsedSec;
      const normalizedBeat = (Math.sin(phase) + 1) / 2; // 0..1 smooth sine, no overshoot
      setBeatScale(1 + normalizedBeat * 0.08); // 1 to 1.08
      setStrumY(Math.sin(phase * 2) * 5);
      animFrameRef.current = requestAnimationFrame(update);
    };

    animFrameRef.current = requestAnimationFrame(update);

    return () => {
      if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
    };
  }, [isActive, playbackStatus, tempo]);

  if (!isActive) return null;

  return (
    <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden animate-in fade-in duration-1000">
      {/* Dynamic Background */}
      <div className="absolute inset-0 bg-gradient-to-t from-indigo-950/90 via-transparent to-transparent z-0"></div>

      {/* Visible YouTube Player Container (200x200 rounded at top-24 right-6) */}
      <div
        data-testid="youtube-player-container"
        onClick={(e) => e.stopPropagation()}
        className="absolute top-24 right-6 w-[200px] h-[200px] rounded-2xl overflow-hidden border border-white/15 bg-black/80 shadow-[0_0_30px_rgba(0,0,0,0.65)] pointer-events-auto z-30"
      >
        <div ref={playerContainerRef} className="w-full h-full" />
        {showTapToPlay && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 backdrop-blur-sm z-10">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setShowTapToPlay(false);
                playerRef.current?.playVideo();
              }}
              className="pointer-events-auto px-4 py-2 rounded-full bg-cyan-500 hover:bg-cyan-400 text-black font-mono text-xs font-bold tracking-wider shadow-[0_0_15px_rgba(34,211,238,0.6)] transition-colors cursor-pointer"
            >
              TAP TO PLAY
            </button>
          </div>
        )}
      </div>

      {/* LOADING STATE */}
      {playbackStatus === 'loading' && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 flex flex-col items-center gap-3 z-30">
          <div className="flex items-center gap-2 text-cyan-400 font-mono text-xs tracking-widest bg-black/50 px-4 py-2 rounded-full backdrop-blur-md border border-cyan-500/30">
            <div className="w-2 h-2 bg-cyan-400 rounded-full animate-ping"></div>
            LOADING STREAM...
          </div>
        </div>
      )}

      {/* PLAYING STATE - Metadata & Visuals */}
      {playbackStatus === 'playing' && (
        <>
          {/* Song Info Overlay - Only if Playing */}
          <div className="absolute top-20 left-1/2 -translate-x-1/2 flex items-center gap-4 z-30 animate-in slide-in-from-top-4 fade-in duration-700 w-full max-w-lg justify-center">
            {/* Cover Art */}
            {coverArtUrl && (
              <div className="w-16 h-16 rounded-lg shadow-[0_0_20px_rgba(0,0,0,0.5)] overflow-hidden border border-white/10 relative group">
                <img src={coverArtUrl} alt="Cover" className="w-full h-full object-cover" />
                <div className="absolute inset-0 bg-black/20 group-hover:bg-transparent transition-all"></div>
              </div>
            )}

            <div className="flex flex-col items-start gap-1">
              {musicState.queue && musicState.queue.length > 0 && (
                <div className="text-cyan-400/80 font-mono text-[10px] tracking-wider uppercase truncate max-w-xs">
                  NEXT: {musicState.queue[0].query}
                </div>
              )}
              <div className="text-white/80 font-mono text-[10px] tracking-[0.2em] uppercase">NOW PLAYING</div>
              <div className="text-cyan-300 font-bold text-lg drop-shadow-[0_0_10px_rgba(34,211,238,0.8)] max-w-xs truncate text-left">
                {songName || "Unknown Track"}
              </div>
              <div className="text-white/60 text-sm font-normal truncate max-w-xs">
                {artist || "Instrumental"}
              </div>
              <div className="text-white/40 text-[9px] font-mono mt-0.5">
                {tempo} BPM • {musicState.musicKey}{genre ? ` • ${genre}` : ''}
              </div>
            </div>
          </div>

          {/* Visual Elements - Instruments */}

          {/* DRUM KIT (Left) */}
          <div
            className="absolute bottom-10 left-8 w-64 h-64 origin-bottom"
            style={{ transform: `scale(${beatScale})` }}
          >
            <svg viewBox="0 0 250 250" className="w-full h-full drop-shadow-[0_20px_40px_rgba(0,0,0,0.6)]">
              <defs>
                <linearGradient id="drumShell" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#1a1a1a" />
                  <stop offset="50%" stopColor="#444" />
                  <stop offset="100%" stopColor="#1a1a1a" />
                </linearGradient>
                <linearGradient id="goldCymbal" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#fbbf24" />
                  <stop offset="50%" stopColor="#fffbeb" />
                  <stop offset="100%" stopColor="#d97706" />
                </linearGradient>
              </defs>

              <circle cx="125" cy="160" r="60" fill="url(#drumShell)" stroke="#222" strokeWidth="2" />
              <circle cx="125" cy="160" r="54" fill="#eee" stroke="#999" strokeWidth="3" strokeDasharray="4,2" />
              <ellipse cx="80" cy="105" rx="22" ry="10" fill="#ddd" stroke="#666" strokeWidth="2" />
              <path d="M58,105 L58,140 Q80,150 102,140 L102,105" fill="url(#drumShell)" />
              <ellipse cx="200" cy="145" rx="22" ry="10" fill="#ddd" stroke="#666" strokeWidth="2" />
              <path d="M178,145 L178,190 Q200,200 222,190 L222,145" fill="url(#drumShell)" />
              <rect x="30" y="90" width="4" height="120" fill="#888" transform="rotate(-5 32 150)" />
              <ellipse
                cx="32" cy="60" rx="38" ry="6"
                fill="url(#goldCymbal)"
                className={(beatScale > 1.06) ? "origin-center animate-[cymbal_0.2s_infinite]" : ""}
              />
              {(isSpeaking || beatScale > 1.05) && (
                <>
                  <rect x="90" y="80" width="4" height="55" rx="2" fill="#e5e5e5" className="origin-bottom animate-[drum-stick-l_0.3s_infinite]" />
                  <rect x="130" y="80" width="4" height="55" rx="2" fill="#e5e5e5" className="origin-bottom animate-[drum-stick-r_0.3s_infinite]" />
                </>
              )}
            </svg>
          </div>

          {/* ELECTRIC GUITAR (Right) */}
          <div
            className="absolute bottom-12 right-8 w-52 h-72"
            style={{ transform: `rotate(-12deg) translateY(${strumY}px)` }}
          >
            <svg viewBox="0 0 150 250" className="w-full h-full drop-shadow-[0_0_30px_rgba(236,72,153,0.4)]">
              <defs>
                <linearGradient id="bodyRed" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ef4444" />
                  <stop offset="100%" stopColor="#991b1b" />
                </linearGradient>
                <linearGradient id="neckWood" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#fcd34d" />
                  <stop offset="100%" stopColor="#d97706" />
                </linearGradient>
              </defs>

              <path d="M50,80 C20,80 10,120 30,150 C10,180 50,220 90,200 C120,180 120,130 100,100 C110,80 80,70 70,80 Z" fill="url(#bodyRed)" stroke="#500" strokeWidth="1" />
              <path d="M55,95 C45,105 50,130 55,150 C60,170 90,160 95,140 C100,120 90,100 85,90 Z" fill="#fff" opacity="0.9" />
              <rect x="65" y="0" width="20" height="90" fill="url(#neckWood)" />
              <path d="M65,0 L55,-25 C70,-40 95,-30 85,0 Z" fill="url(#neckWood)" />
              <rect x="70" y="160" width="20" height="10" fill="#ccc" rx="1" />
              <rect x="68" y="110" width="24" height="6" fill="#222" rx="2" transform="rotate(-5 80 113)" />
              <rect x="72" y="140" width="24" height="6" fill="#222" rx="2" transform="rotate(-5 84 143)" />

              {[67, 70, 73, 76, 79, 82].map((x, i) => (
                <line
                  key={i}
                  x1={x} y1="-20" x2={x + 4} y2="165"
                  stroke="#eee"
                  strokeWidth="0.5"
                  className={(strumY !== 0) ? "animate-[vibrate_0.05s_infinite]" : ""}
                />
              ))}
            </svg>
          </div>

          {/* PRO MICROPHONE (Center) */}
          <div className="absolute bottom-0 left-1/2 -translate-x-1/2 w-28 h-80 z-20 transition-all duration-700">
            <svg viewBox="0 0 80 250" className="w-full h-full">
              <defs>
                <radialGradient id="micGrille" cx="30%" cy="30%" r="60%">
                  <stop offset="0%" stopColor="#e5e7eb" />
                  <stop offset="100%" stopColor="#374151" />
                </radialGradient>
              </defs>

              <rect x="38" y="100" width="4" height="150" fill="#374151" />
              <path d="M20,250 L60,250 L40,100 Z" fill="#1f2937" opacity="0.8" />
              <path d="M30,90 L50,90 L45,110 L35,110 Z" fill="#111" />
              <rect x="32" y="50" width="16" height="40" fill="#1f2937" rx="2" />
              <circle cx="40" cy="35" r="18" fill="url(#micGrille)" stroke="#9ca3af" strokeWidth="1" />
            </svg>
          </div>
        </>
      )}

      <style>{`
        @keyframes drum-stick-l {
          0%, 100% { transform: rotate(-10deg) translateY(0); }
          50% { transform: rotate(-35deg) translateY(-8px); }
        }
        @keyframes drum-stick-r {
          0%, 100% { transform: rotate(10deg) translateY(0); }
          50% { transform: rotate(35deg) translateY(-8px); }
        }
        @keyframes vibrate {
          0% { transform: translateX(0); }
          50% { transform: translateX(1px); }
          100% { transform: translateX(-1px); }
        }
        @keyframes cymbal {
          0% { transform: rotate(0deg) scale(1); }
          20% { transform: rotate(-5deg) scale(1.02); }
          40% { transform: rotate(5deg) scale(1.02); }
          60% { transform: rotate(-2deg); }
          100% { transform: rotate(0deg); }
        }
      `}</style>
    </div>
  );
};