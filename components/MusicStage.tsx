import React, { useEffect, useRef, useState } from 'react';
import { MusicState } from '../types';

interface MusicStageProps {
  musicState: MusicState;
  volume: number;
  isSpeaking: boolean;
  onPlaybackError: () => void;
}

export const MusicStage: React.FC<MusicStageProps> = ({ musicState, volume, isSpeaking, onPlaybackError }) => {
  const { isActive, songName, artist, tempo = 100, genre, audioUrl, coverArtUrl, startOffset } = musicState;
  
  // Audio Engine Refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  
  // State
  const [playbackStatus, setPlaybackStatus] = useState<'idle' | 'loading' | 'playing' | 'error'>('idle');
  const [errorMessage, setErrorMessage] = useState<string>("");
  
  // Visuals
  const [beatScale, setBeatScale] = useState(1);
  const [strumY, setStrumY] = useState(0);

  const onPlaybackErrorRef = useRef(onPlaybackError);
  onPlaybackErrorRef.current = onPlaybackError;

  // Cleanup Function
  const cleanup = () => {
    if (animFrameRef.current) {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
    }
    
    if (sourceRef.current) {
        try { sourceRef.current.disconnect(); } catch(e) {}
        sourceRef.current = null;
    }

    if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.src = "";
        audioRef.current.load();
        audioRef.current = null;
    }

    if (audioCtxRef.current) {
        if (audioCtxRef.current.state !== 'closed') {
            void audioCtxRef.current.close().catch(() => {});
        }
        audioCtxRef.current = null;
    }
    analyserRef.current = null;
  };

  useEffect(() => {
    if (!isActive || !audioUrl) {
        cleanup();
        setPlaybackStatus('idle');
        return;
    }

    let isCancelled = false;

    // New Track Requested
    cleanup();
    setPlaybackStatus('loading');
    setErrorMessage("");

    const initAudio = async () => {
        try {
            const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
            const ctx = new AudioContextClass();
            audioCtxRef.current = ctx;

            const audio = new Audio();
            audio.crossOrigin = "anonymous"; // Try for visuals
            audio.src = audioUrl;
            
            // ENFORCE START TIME RULE:
            // Always set currentTime to either the explicit offset or 0.
            // This prevents any residual state or browser caching from starting elsewhere.
            audio.currentTime = startOffset || 0;
            
            audioRef.current = audio;

            // ANALYSER SETUP
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            analyserRef.current = analyser;

            // Event Listeners
            const handleCanPlay = async () => {
                if (isCancelled) return;
                try {
                    // Try to hook up visualizer - ONLY if CORS is enabled
                    // If we had to strip CORS in the error handler, we skip this to avoid silencing output
                    if (audio.crossOrigin === "anonymous" && !sourceRef.current) {
                        try {
                            const source = ctx.createMediaElementSource(audio);
                            source.connect(analyser);
                            analyser.connect(ctx.destination);
                            sourceRef.current = source;
                        } catch (e) {
                            console.warn("Visualizer hook failed (CORS likely), playing audio directly.", e);
                        }
                    }

                    await audio.play();
                    if (!isCancelled) {
                        setPlaybackStatus('playing');
                        startVisualizer();
                    }
                } catch (e: any) {
                    if (!isCancelled) {
                        onPlaybackErrorRef.current();
                    }
                }
            };

            const handleError = (e: Event) => {
                if (isCancelled) return;
                const target = e.target as HTMLAudioElement;
                
                // RETRY LOGIC FOR CORS/NETWORK ERRORS
                // If loading failed with CORS enabled, retry without it.
                // This sacrifices visuals but guarantees the user hears the audio.
                if (audio.crossOrigin === "anonymous" && (target.error?.code === 2 || target.error?.code === 4)) {
                     console.warn("CORS load failed. Retrying without CORS (Visualizer disabled).");
                     audio.crossOrigin = null; 
                     audio.src = audioUrl;
                     audio.load();
                     return;
                }

                // Call parent callback to handle error gracefully
                onPlaybackErrorRef.current();
            };
            
            // Force start time on metadata load as a failsafe
            audio.addEventListener('loadedmetadata', () => {
                if (audio.currentTime !== (startOffset || 0)) {
                    audio.currentTime = startOffset || 0;
                }
            });

            audio.addEventListener('canplay', handleCanPlay);
            audio.addEventListener('error', handleError);
            
            // Trigger load
            audio.load();

        } catch (e: any) {
             if (!isCancelled) {
                 onPlaybackErrorRef.current();
             }
        }
    };

    initAudio();

    return () => {
        isCancelled = true;
        cleanup();
    };
  }, [isActive, audioUrl, startOffset]); // Re-run if offset changes

  const startVisualizer = () => {
      const update = () => {
          if (!analyserRef.current || !audioCtxRef.current) return;
          
          const dataArray = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(dataArray);

          // Bass
          let bassSum = 0;
          for(let i = 0; i < 10; i++) bassSum += dataArray[i];
          const bassAvg = bassSum / 10;
          const scale = 1 + (bassAvg / 255) * 0.15;
          setBeatScale(scale);

          // Mids
          let midSum = 0;
          for(let i = 20; i < 50; i++) midSum += dataArray[i];
          const midAvg = midSum / 30;
          const strum = (midAvg / 255) * 10;
          setStrumY(Math.sin(Date.now() / 100) * strum);

          animFrameRef.current = requestAnimationFrame(update);
      };
      update();
  };

  if (!isActive) return null;

  return (
    <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden animate-in fade-in duration-1000">
      
      {/* Dynamic Background */}
      <div className="absolute inset-0 bg-gradient-to-t from-indigo-950/90 via-transparent to-transparent z-0"></div>
      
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
                    <div className="text-white/80 font-mono text-[10px] tracking-[0.2em] uppercase">NOW PLAYING</div>
                    <div className="text-cyan-300 font-bold text-lg drop-shadow-[0_0_10px_rgba(34,211,238,0.8)] max-w-xs truncate text-left">
                        {songName || "Unknown Track"} 
                    </div>
                    <div className="text-white/60 text-sm font-normal truncate max-w-xs">
                        {artist || "Instrumental"}
                    </div>
                    <div className="text-white/40 text-[9px] font-mono mt-0.5">
                        {tempo} BPM • {musicState.musicKey} • {genre}
                    </div>
                </div>
            </div>

            {/* Visual Elements - Instruments */}
            
            {/* DRUM KIT (Left) */}
            <div 
                className="absolute bottom-10 left-8 w-64 h-64 transition-all duration-1000 origin-bottom"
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
                    className={(beatScale > 1.1) ? "origin-center animate-[cymbal_0.2s_infinite]" : ""}
                />
                {(isSpeaking || beatScale > 1.1) && (
                    <>
                        <rect x="90" y="80" width="4" height="55" rx="2" fill="#e5e5e5" className="origin-bottom animate-[drum-stick-l_0.3s_infinite]" />
                        <rect x="130" y="80" width="4" height="55" rx="2" fill="#e5e5e5" className="origin-bottom animate-[drum-stick-r_0.3s_infinite]" />
                    </>
                )}
                </svg>
            </div>

            {/* ELECTRIC GUITAR (Right) */}
            <div 
                className="absolute bottom-12 right-8 w-52 h-72 transition-all duration-1000"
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
                        x1={x} y1="-20" x2={x+4} y2="165" 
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