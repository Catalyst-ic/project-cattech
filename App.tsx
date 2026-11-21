import React, { useEffect, useRef, useState, useCallback } from 'react';
import { CatTechFace } from './components/CatTechFace';
import { GeminiLiveService } from './services/geminiLiveService';
import { EmoEmotion, EmoState, DynamicFaceConfig, VoiceConfig } from './types';
import { Power, Loader2, Mic, MicOff, Activity, Sliders, Settings, Key, X, Eye, EyeOff, Trash2, Camera, CameraOff, Square, Volume2, Zap, PlayCircle, MessageSquare } from 'lucide-react';
import { downsampleBuffer } from './utils/audioUtils';
import { BluetoothRobotService } from './services/bluetoothRobotService';
import { MusicStage } from './components/MusicStage';
import { searchTrack } from './services/musicSearchService';
import { EdgeDetectionService } from './services/edgeDetection';
import { SpeechTranscriptionService } from './services/speechTranscriptionService';

const App: React.FC = () => {
  const [emoState, setEmoState] = useState<EmoState>({
    emotion: EmoEmotion.SLEEPY,
    isListening: false,
    isSpeaking: false,
    isThinking: false,
    isConnected: false,
    volumeLevel: 0,
    dynamicConfig: { label: 'SLEEPY' },
    isMoving: false,
    movementDirection: undefined,
    obstacleDetected: false,
    obstacleDirection: undefined,
    avoidanceEnabled: true,
    musicState: { isActive: false },
    edgeDetected: false,
    edgeDirection: undefined,
    edgeDistance: undefined
  });

  // Voice Configuration State
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfig>(() => {
    const saved = localStorage.getItem("cattech_voice_config");
    return saved ? JSON.parse(saved) : {
      pitch: 1.0,      // Default human-like
      timbre: 0,       // Default neutral
      robotic: 0.0,    // Default no effect
      scramble: 0.0    // Default clean
    };
  });

  // Persist Voice Config
  useEffect(() => {
    localStorage.setItem("cattech_voice_config", JSON.stringify(voiceConfig));
  }, [voiceConfig]);

  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isRealMode, setIsRealMode] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);

  const [apiKey, setApiKey] = useState<string>(() => {
    const stored = localStorage.getItem("gemini_api_key") || "";
    // Clear garbage keys left from testing
    const isValid = stored.length > 20
      && stored !== 'undefined'
      && /^[A-Za-z0-9_\-]+$/.test(stored);
    if (!isValid && stored) {
      localStorage.removeItem("gemini_api_key");
      return "";
    }
    return stored;
  });
  const [isRobotConnected, setIsRobotConnected] = useState(false);
  const [avoidanceEnabled, setAvoidanceEnabled] = useState(true);
  const [autonomousMotionEnabled, setAutonomousMotionEnabled] = useState(true);
  const [enableCamera, setEnableCamera] = useState(true);
  const [isCameraStreaming, setIsCameraStreaming] = useState(false);
  const [conversationFeed, setConversationFeed] = useState<Array<{
    id: string;
    role: 'user' | 'ai';
    text: string;
  }>>([]);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [liveAIResponse, setLiveAIResponse] = useState('');

  const audioContextRef = useRef<AudioContext | null>(null);
  const bluetoothRobotRef = useRef<BluetoothRobotService | null>(null);
  const geminiServiceRef = useRef<GeminiLiveService | null>(null);
  const speechTranscriptionRef = useRef<SpeechTranscriptionService | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const analyzerRef = useRef<AnalyserNode | null>(null);
  const inputProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoIntervalRef = useRef<any>(null);

  // Use a Ref for enableCamera so the callback always sees the current value
  const enableCameraRef = useRef(enableCamera);
  const musicActiveRef = useRef(false);
  const musicModeRef = useRef<'original' | 'karaoke'>('original');
  const voiceConfigRef = useRef<VoiceConfig>(voiceConfig);
  const isAISpeakingRef = useRef<boolean>(false);
  const lastFaceUpdateAtRef = useRef<number>(0);
  const pendingFaceUpdateTimerRef = useRef<any>(null);

  const lastVolumeUpdateRef = useRef<number>(0);
  const isMicMutedRef = useRef(false);

  // Advanced VAD & Silence Logic Refs
  const lastVoiceActivityTimeRef = useRef<number>(0);
  const lastInteractionTimeRef = useRef<number>(Date.now());
  const isUserSpeakingRef = useRef<boolean>(false);
  const wasUserSpeakingRef = useRef<boolean>(false);
  const pendingAIAudioBuffersRef = useRef<AudioBuffer[]>([]);
  const isHoldingAIResponseRef = useRef<boolean>(false);
  const SILENCE_TIMEOUT = 3000;
  const RESPONSE_RELEASE_DELAY_MS = 450;
  const TURN_END_SILENCE_MS = 1100;
  const TRANSCRIPT_COMMIT_DEBOUNCE_MS = 520;
  const TRANSCRIPT_COMMIT_RECHECK_MS = 180;
  const SPEECH_START_DEBOUNCE = 150;
  const speechStartTimeRef = useRef<number>(0);
  const noiseFloorRef = useRef<number>(0.01);
  const hasCompletedAudioTurnRef = useRef<boolean>(false);
  const sentAudioChunksInCurrentTurnRef = useRef<number>(0);
  const transcriptionInputEnabledRef = useRef<boolean>(false);
  const transcriptFinalPartsRef = useRef<string[]>([]);
  const transcriptInterimRef = useRef<string>('');
  const lastFinalChunkRef = useRef<string>('');
  const transcriptCommitTimerRef = useRef<number | null>(null);
  const lastCommittedTranscriptRef = useRef<string>('');
  const conversationFeedLimit = 6;

  // Autonomous Motion & Nap Refs
  const autoMoveTimeoutRef = useRef<any>(null);
  const napCheckIntervalRef = useRef<any>(null);

  useEffect(() => {
    voiceConfigRef.current = voiceConfig;
  }, [voiceConfig]);

  useEffect(() => {
    isAISpeakingRef.current = emoState.isSpeaking;
  }, [emoState.isSpeaking]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
  }, [isMicMuted]);

  useEffect(() => {
    enableCameraRef.current = enableCamera;
  }, [enableCamera]);

  useEffect(() => {
    musicActiveRef.current = emoState.musicState?.isActive || false;
    if (emoState.musicState?.mode) {
      musicModeRef.current = emoState.musicState.mode;
    }
  }, [emoState.musicState?.isActive, emoState.musicState?.mode]);

  useEffect(() => {
    if (emoState.isSpeaking || emoState.isListening || emoState.isMoving || emoState.isThinking) {
      lastInteractionTimeRef.current = Date.now();
    }
  }, [emoState.isSpeaking, emoState.isListening, emoState.isMoving, emoState.isThinking]);

  useEffect(() => {
    if (!emoState.isConnected) {
      if (napCheckIntervalRef.current) clearInterval(napCheckIntervalRef.current);
      return;
    }

    const checkInactivity = () => {
      if (emoState.emotion === EmoEmotion.NAP || emoState.musicState?.isActive) return;

      const now = Date.now();
      const idleTime = now - lastInteractionTimeRef.current;

      if (idleTime > 60000 && geminiServiceRef.current && !emoState.isSpeaking && !isUserSpeakingRef.current) {
        console.log("[App] System Idle - Suggesting Nap Mode");
        lastInteractionTimeRef.current = Date.now();
        geminiServiceRef.current.sendText("(System: You have been idle for a while. Yawn and use the `enter_nap_mode` tool to go to sleep.)");
      }
    };

    napCheckIntervalRef.current = setInterval(checkInactivity, 10000);
    return () => {
      if (napCheckIntervalRef.current) clearInterval(napCheckIntervalRef.current);
    };
  }, [emoState.isConnected, emoState.emotion, emoState.musicState?.isActive, emoState.isSpeaking]);

  useEffect(() => {
    const clearTimer = () => {
      if (autoMoveTimeoutRef.current) {
        clearTimeout(autoMoveTimeoutRef.current);
        autoMoveTimeoutRef.current = null;
      }
    };

    const isBusy = emoState.isSpeaking || emoState.isListening || emoState.isThinking || emoState.isMoving || emoState.emotion === EmoEmotion.NAP;
    const canMove = emoState.isConnected && isRobotConnected && autonomousMotionEnabled;

    if (isBusy || !canMove) {
      clearTimer();
      return;
    }

    clearTimer();

    const scheduleMove = () => {
      const delay = 15000 + Math.random() * 25000;
      autoMoveTimeoutRef.current = setTimeout(() => {
        if (geminiServiceRef.current) {
          console.log("[App] Triggering autonomous body language check");
          geminiServiceRef.current.sendText("(System: Context: You are currently idle. If appropriate for your personality, spontaneously perform a very subtle, brief 'control_robot' action (short duration <500ms, e.g., action='left' or 'right') to simulate 'breathing' or aliveness. Do NOT speak. Do NOT output audio. ONLY call the tool.)");
        }
        scheduleMove();
      }, delay);
    };

    scheduleMove();

    return () => clearTimer();
  }, [
    emoState.isConnected,
    isRobotConnected,
    autonomousMotionEnabled,
    emoState.isSpeaking,
    emoState.isListening,
    emoState.isThinking,
    emoState.isMoving,
    emoState.emotion
  ]);

  const handleApiKeyChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value.trim();
    setApiKey(val);
    localStorage.setItem("gemini_api_key", val);
  };

  const getEnvKey = () => {
    return (import.meta as any).env?.VITE_GEMINI_API_KEY;
  };

  const playAudioBuffer = useCallback(async (buffer: AudioBuffer) => {
    if (!audioContextRef.current || audioContextRef.current.state === 'closed') {
      // Init context if needed (rare case if called from test button before start)
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      audioContextRef.current = new AudioContextClass();
    }

    const ctx = audioContextRef.current;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch (error) {
        console.warn('[App] Failed to resume audio context', error);
        return;
      }
    }

    const now = ctx.currentTime;
    const isStartOfResponse = audioSourcesRef.current.length === 0;
    const BRIDGE_DURATION = 0.03; // Keep a tiny bridge to avoid audio clicks while feeling immediate
    const MAX_GAP_TOLERANCE = 0.1; // 100ms tolerance to consider chunks consecutive

    if (isStartOfResponse) {
      // If the last scheduled time is recent, don't add another bridge delay
      if (nextStartTimeRef.current > now - MAX_GAP_TOLERANCE) {
        // Keep flowing from last scheduled time
        if (nextStartTimeRef.current < now) nextStartTimeRef.current = now;
      } else {
        // Truly a new response start or a long silence
        nextStartTimeRef.current = now + BRIDGE_DURATION;
      }

      setEmoState(prev => ({ ...prev, isThinking: true, isListening: false, isSpeaking: false }));

      setTimeout(() => {
        setEmoState(prev => {
          if (prev.isThinking) {
            isUserSpeakingRef.current = false;
            return { ...prev, isThinking: false, isSpeaking: true };
          }
          return prev;
        });
      }, BRIDGE_DURATION * 1000);
    } else {
      setEmoState(prev => {
        if (!prev.isSpeaking) return { ...prev, isSpeaking: true, isListening: false, isThinking: false };
        return prev;
      });
    }

    // USE VOICE CONFIG
    const config = voiceConfigRef.current;

    const source = ctx.createBufferSource();
    source.buffer = buffer;

    // 1. PITCH / SPEED
    source.playbackRate.value = config.pitch;

    // 2. TIMBRE (EQ)
    const eq = ctx.createBiquadFilter();
    eq.type = 'highshelf';
    eq.frequency.value = 8000; // Shifted higher for cleaner sparkle
    eq.gain.value = Math.min(12, config.timbre); // CAPPED at +12dB to prevent digital clipping/cracking

    source.connect(eq);

    // 3. ROBOTIC EFFECT & MIXING
    let lastNode: AudioNode = eq;

    if (config.robotic > 0) {
      const delay = ctx.createDelay();
      delay.delayTime.value = 0.010; // 10ms for metallic resonance

      const feedback = ctx.createGain();
      feedback.gain.value = Math.min(0.8, config.robotic * 0.85); // LOWER feedback cap to prevent oscillation/cracking

      const wetGain = ctx.createGain();
      wetGain.gain.value = config.robotic; // 0.0 to 1.0

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1.0;

      // Split
      eq.connect(dryGain);
      eq.connect(delay);

      // Delay Loop
      delay.connect(feedback);
      feedback.connect(delay);

      // Output
      delay.connect(wetGain);

      // Merge
      const master = ctx.createGain();
      dryGain.connect(master);
      wetGain.connect(master);

      lastNode = master;
    }

    lastNode.connect(ctx.destination);

    source.start(nextStartTimeRef.current);
    // Adjustment for duration based on pitch/speed
    const scaledDuration = buffer.duration / config.pitch;
    nextStartTimeRef.current += scaledDuration;

    audioSourcesRef.current.push(source);

    source.onended = () => {
      audioSourcesRef.current = audioSourcesRef.current.filter(s => s !== source);
      if (audioSourcesRef.current.length === 0) {
        setEmoState(prev => ({ ...prev, isSpeaking: false, isListening: true }));
        isUserSpeakingRef.current = false;
        lastVoiceActivityTimeRef.current = 0;
      }
    };
  }, []);

  const startSpeechTranscription = useCallback(async () => {
    if (!SpeechTranscriptionService.isSupported() || !streamRef.current || isMicMutedRef.current) {
      transcriptionInputEnabledRef.current = false;
      return false;
    }

    if (!speechTranscriptionRef.current) {
      speechTranscriptionRef.current = new SpeechTranscriptionService({
        onTranscript: (transcript, isFinal) => {
          if (!transcript.trim()) {
            return;
          }

          const chunk = transcript.trim();

          if (isFinal) {
            if (lastFinalChunkRef.current !== chunk) {
              transcriptFinalPartsRef.current.push(chunk);
              lastFinalChunkRef.current = chunk;
            }
            transcriptInterimRef.current = '';
          } else {
            transcriptInterimRef.current = chunk;
          }

          const finalPrefix = transcriptFinalPartsRef.current.join(' ').trim();
          const currentTranscript = `${finalPrefix}${transcriptInterimRef.current ? `${finalPrefix ? ' ' : ''}${transcriptInterimRef.current}` : ''}`.trim();

          // Keep the UI live while the user speaks.
          setLiveTranscript(currentTranscript);

          if (transcriptCommitTimerRef.current) {
            window.clearTimeout(transcriptCommitTimerRef.current);
          }

          const tryCommitTranscript = () => {
            const now = Date.now();
            const recentlyActive = lastVoiceActivityTimeRef.current > 0
              && (now - lastVoiceActivityTimeRef.current < TURN_END_SILENCE_MS);
            const userStillSpeaking = isUserSpeakingRef.current || recentlyActive;

            if (userStillSpeaking) {
              transcriptCommitTimerRef.current = window.setTimeout(tryCommitTranscript, TRANSCRIPT_COMMIT_RECHECK_MS);
              return;
            }

            const finalPrefix = transcriptFinalPartsRef.current.join(' ').trim();
            if (!finalPrefix) {
              transcriptCommitTimerRef.current = window.setTimeout(tryCommitTranscript, TRANSCRIPT_COMMIT_RECHECK_MS);
              return;
            }

            const finalTranscript = finalPrefix;
            transcriptCommitTimerRef.current = null;

            if (!finalTranscript || finalTranscript === lastCommittedTranscriptRef.current) {
              return;
            }

            lastCommittedTranscriptRef.current = finalTranscript;
            setLiveAIResponse('');
            pushConversationEntry('user', finalTranscript);
            lastInteractionTimeRef.current = Date.now();
            transcriptionInputEnabledRef.current = true;
            hasCompletedAudioTurnRef.current = true;
            sentAudioChunksInCurrentTurnRef.current = 0;
            isUserSpeakingRef.current = false;
            wasUserSpeakingRef.current = false;

            geminiServiceRef.current?.sendUserTranscript(finalTranscript);
            transcriptFinalPartsRef.current = [];
            transcriptInterimRef.current = '';
            lastFinalChunkRef.current = '';
          };

          transcriptCommitTimerRef.current = window.setTimeout(tryCommitTranscript, TRANSCRIPT_COMMIT_DEBOUNCE_MS);
        },
        onListeningChange: (isListening) => {
          if (isMicMutedRef.current) {
            return;
          }

          setEmoState(prev => {
            if (prev.isSpeaking) {
              return prev;
            }

            return { ...prev, isListening };
          });
        },
        onError: (message) => {
          console.warn('[SpeechTranscription]', message);
          transcriptionInputEnabledRef.current = false;
        }
      });
    }

    const started = await speechTranscriptionRef.current.start();
    transcriptionInputEnabledRef.current = started;
    return started;
  }, []);

  const stopSpeechTranscription = useCallback(() => {
    transcriptionInputEnabledRef.current = false;
    transcriptFinalPartsRef.current = [];
    transcriptInterimRef.current = '';
    lastFinalChunkRef.current = '';
    lastCommittedTranscriptRef.current = '';
    if (transcriptCommitTimerRef.current) {
      window.clearTimeout(transcriptCommitTimerRef.current);
      transcriptCommitTimerRef.current = null;
    }
    speechTranscriptionRef.current?.stop();
  }, []);

  const pushConversationEntry = useCallback((role: 'user' | 'ai', text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      return;
    }

    setConversationFeed(prev => {
      const next = [...prev, {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        role,
        text: trimmed
      }];

      return next.slice(-conversationFeedLimit);
    });
  }, []);

  // Synthetic Voice Tester for Settings
  const handleVoiceTest = useCallback((type: 'greeting' | 'chirp') => {
    if (!audioContextRef.current) {
      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      audioContextRef.current = new AudioContextClass();
    }
    const ctx = audioContextRef.current;
    const sampleRate = ctx.sampleRate;
    const duration = 0.5;
    const frameCount = sampleRate * duration;
    const buffer = ctx.createBuffer(1, frameCount, sampleRate);
    const data = buffer.getChannelData(0);

    for (let i = 0; i < frameCount; i++) {
      const t = i / sampleRate;
      if (type === 'greeting') {
        // Simple sine sweep "Hello-ish" tone
        const freq = 400 + (t > 0.25 ? 200 : 0) - (t * 100);
        data[i] = Math.sin(t * freq * 2 * Math.PI) * 0.3;
      } else {
        // Robotic Chirp
        const mod = Math.sin(t * 50 * 2 * Math.PI) * 200;
        data[i] = Math.sin(t * (800 + mod) * 2 * Math.PI) * 0.3 * (1 - t / duration);
      }
    }

    playAudioBuffer(buffer);
  }, [playAudioBuffer]);

  const stopAudioPlayback = useCallback(() => {
    audioSourcesRef.current.forEach(source => {
      try { source.stop(); } catch (e) { }
    });
    audioSourcesRef.current = [];
    nextStartTimeRef.current = 0;
    setEmoState(prev => ({ ...prev, isSpeaking: false, isThinking: false }));
  }, []);

  const flushQueuedAIAudio = useCallback(() => {
    if (pendingAIAudioBuffersRef.current.length === 0) return;
    const queued = pendingAIAudioBuffersRef.current;
    pendingAIAudioBuffersRef.current = [];
    isHoldingAIResponseRef.current = false;
    for (const chunk of queued) {
      playAudioBuffer(chunk);
    }
  }, [playAudioBuffer]);

  const handleToggleCamera = useCallback(async (active: boolean) => {
    if (active && !enableCameraRef.current) {
      console.warn("[App] Camera enablement blocked by user setting");
      return;
    }

    if (active) {
      if (videoStreamRef.current) return;
      try {
        const vidStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 5 } }
        });
        videoStreamRef.current = vidStream;

        if (videoRef.current) {
          videoRef.current.srcObject = vidStream;
          await videoRef.current.play();
          setIsCameraStreaming(true);

          videoIntervalRef.current = setInterval(() => {
            if (canvasRef.current && videoRef.current && geminiServiceRef.current) {
              const context = canvasRef.current.getContext('2d');
              if (context && videoRef.current.readyState === 4) {
                canvasRef.current.width = videoRef.current.videoWidth;
                canvasRef.current.height = videoRef.current.videoHeight;
                context.drawImage(videoRef.current, 0, 0);

                const base64Data = canvasRef.current.toDataURL('image/jpeg', 0.5);
                const cleanData = base64Data.split(',')[1];
                geminiServiceRef.current.sendImageChunk(cleanData);
              }
            }
          }, 1000);
        }
      } catch (e) { console.error("[App] Camera start failed", e); }
    } else {
      if (videoIntervalRef.current) {
        clearInterval(videoIntervalRef.current);
        videoIntervalRef.current = null;
      }
      if (videoStreamRef.current) {
        videoStreamRef.current.getTracks().forEach(t => t.stop());
        videoStreamRef.current = null;
      }
      if (videoRef.current) {
        videoRef.current.srcObject = null;
      }
      setIsCameraStreaming(false);
    }
  }, []);

  const handlePlaybackError = useCallback(() => {
    stopAudioPlayback();
    setEmoState(prev => ({
      ...prev,
      musicState: { ...prev.musicState, isActive: false },
      isSpeaking: false
    }));
    musicActiveRef.current = false;

    if (geminiServiceRef.current) {
      const phrases = [
        "Oof… I lost the rhythm for a second.",
        "Hmm, my music brain wandered off for a moment.",
        "Looks like I need a tiny breather—want to try again?"
      ];
      const phrase = phrases[Math.floor(Math.random() * phrases.length)];
      geminiServiceRef.current.sendText(`(System: Playback failed. Say EXACTLY: "${phrase}" then wait for instructions.)`);
    }
  }, [stopAudioPlayback]);

  const startSession = async () => {
    if (emoState.isConnected || isConnecting) return;

    try {
      setIsConnecting(true);
      setError(null);

      const envKey = getEnvKey();
      const storedKey = localStorage.getItem("gemini_api_key") || "";

      // SANITIZE: Remove any stored key that is clearly garbage
      const isStoredKeyValid = storedKey.length > 20
        && storedKey !== 'undefined'
        && storedKey !== 'null'
        && /^[A-Za-z0-9_\-]+$/.test(storedKey); // Gemini keys are alphanumeric

      if (!isStoredKeyValid && storedKey) {
        // Silently clear the bad key
        localStorage.removeItem("gemini_api_key");
        setApiKey("");
      }

      const effectiveKey = (isStoredKeyValid ? storedKey : null)
        || envKey
        || 'MOCK_KEY';

      const isReal = effectiveKey !== 'MOCK_KEY'
        && effectiveKey !== 'undefined'
        && effectiveKey.length > 20;

      setIsRealMode(isReal);
      if (!isReal && !apiKey)
        setShowSettings(true);

      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioContextClass();
      audioContextRef.current = ctx;

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      let stream;
      try {
        const constraints: MediaStreamConstraints = {
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
            sampleRate: 48000
          }
        };

        stream = await navigator.mediaDevices.getUserMedia(constraints);
        streamRef.current = stream;

      } catch (err) {
        console.warn("Media access failed.", err);
        if (isReal) throw new Error("Microphone access is required for Real Mode.");
      }

      if (stream) {
        const analyzer = ctx.createAnalyser();
        analyzer.fftSize = 256;
        analyzerRef.current = analyzer;

        const micSource = ctx.createMediaStreamSource(stream);

        const hpf = ctx.createBiquadFilter();
        hpf.type = 'highpass';
        hpf.frequency.value = 80;

        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = 7600;

        micSource.connect(hpf);
        hpf.connect(lpf);
        lpf.connect(analyzer);

        const processor = ctx.createScriptProcessor(4096, 1, 1);

        processor.onaudioprocess = (e) => {
          if (ctx.state === 'suspended') ctx.resume();

          if (isMicMutedRef.current) return;

          const inputData = e.inputBuffer.getChannelData(0);
          const inputSampleRate = ctx.sampleRate;
          const targetRate = 16000;
          const downsampledData = downsampleBuffer(inputData, inputSampleRate, targetRate);
          const now = Date.now();
          let sum = 0;
          for (let i = 0; i < inputData.length; i += 10) sum += inputData[i] * inputData[i];
          const rms = Math.sqrt(sum / (inputData.length / 10));

          // Half-duplex guard: avoid feeding AI output back into ASR input.
          if (isAISpeakingRef.current || audioSourcesRef.current.length > 0) {
            speechStartTimeRef.current = 0;
            isUserSpeakingRef.current = false;
            wasUserSpeakingRef.current = false;
            return;
          }

          if (rms < noiseFloorRef.current) {
            noiseFloorRef.current = noiseFloorRef.current * 0.95 + rms * 0.05;
          } else {
            noiseFloorRef.current = noiseFloorRef.current * 0.999 + rms * 0.001;
          }

          const MIN_LOUDNESS_THRESHOLD = 0.015;
          const dynamicThreshold = Math.max(MIN_LOUDNESS_THRESHOLD, noiseFloorRef.current * 1.6);
          const isSignalAboveNoise = rms > dynamicThreshold;

          if (isSignalAboveNoise) {
            if (speechStartTimeRef.current === 0) {
              speechStartTimeRef.current = now;
            }
            if (now - speechStartTimeRef.current > SPEECH_START_DEBOUNCE) {
              lastVoiceActivityTimeRef.current = now;
              isUserSpeakingRef.current = true;
              lastInteractionTimeRef.current = now;
            }
          } else {
            speechStartTimeRef.current = 0;
          }

          const STREAM_SILENCE_TAIL_MS = 350;
          const withinStreamTail = isUserSpeakingRef.current && (now - lastVoiceActivityTimeRef.current < STREAM_SILENCE_TAIL_MS);

          if (!transcriptionInputEnabledRef.current && geminiServiceRef.current && (isSignalAboveNoise || withinStreamTail)) {
            geminiServiceRef.current.sendAudioChunk(downsampledData);
            hasCompletedAudioTurnRef.current = false;
            sentAudioChunksInCurrentTurnRef.current += 1;
          }

          if (now - lastVolumeUpdateRef.current > 50) {
            setEmoState(prev => {
              if (prev.isSpeaking) return prev;

              const withinSilenceWindow = isUserSpeakingRef.current && (now - lastVoiceActivityTimeRef.current < SILENCE_TIMEOUT);
              const isListening = isSignalAboveNoise || withinSilenceWindow;
              const timeSinceVoice = now - lastVoiceActivityTimeRef.current;
              const userLikelySpeaking = isUserSpeakingRef.current && (timeSinceVoice < RESPONSE_RELEASE_DELAY_MS);
              const speakingTurnActive = isUserSpeakingRef.current && (timeSinceVoice < TURN_END_SILENCE_MS);

              let isThinking = prev.isThinking;

              if (isSignalAboveNoise) {
                isThinking = false;
              } else if (isUserSpeakingRef.current && !withinSilenceWindow) {
                isThinking = true;
                isUserSpeakingRef.current = false;
              }

              const userJustStopped = wasUserSpeakingRef.current && !speakingTurnActive;
              if (userJustStopped) {
                isThinking = true;
                if (!transcriptionInputEnabledRef.current && geminiServiceRef.current && !hasCompletedAudioTurnRef.current) {
                  if (sentAudioChunksInCurrentTurnRef.current >= 3) {
                    console.log(`[App] Completing audio turn after ${Math.round(timeSinceVoice)}ms silence (chunks=${sentAudioChunksInCurrentTurnRef.current})`);
                    geminiServiceRef.current.completeAudioTurn();
                    hasCompletedAudioTurnRef.current = true;
                  }
                }
                // Mark end of this utterance only after sustained silence.
                isUserSpeakingRef.current = false;
                sentAudioChunksInCurrentTurnRef.current = 0;
              }

              if (userJustStopped) {
                flushQueuedAIAudio();
              }
              wasUserSpeakingRef.current = speakingTurnActive;

              return { ...prev, volumeLevel: rms * 6, isListening, isThinking };
            });
            lastVolumeUpdateRef.current = now;
          }
        };

        const muteNode = ctx.createGain();
        muteNode.gain.value = 0;
        lpf.connect(processor);
        processor.connect(muteNode);
        muteNode.connect(ctx.destination);
        inputProcessorRef.current = processor;
      }

      if (!bluetoothRobotRef.current) {
        bluetoothRobotRef.current = new BluetoothRobotService(
          (direction, isMoving) => {
            setEmoState(prev => ({
              ...prev,
              isMoving,
              movementDirection: direction,
              obstacleDetected: false
            }));
          },
          (direction, distance) => {
            console.log(`[App] Obstacle detected: ${direction} at ${distance}cm`);
            setEmoState(prev => ({
              ...prev,
              emotion: EmoEmotion.ANGRY,
              dynamicConfig: { label: 'OBSTACLE!' },
              obstacleDetected: true,
              obstacleDirection: direction,
              isMoving: false
            }));

            setTimeout(() => {
              setEmoState(prev => {
                if (prev.obstacleDetected) {
                  return {
                    ...prev,
                    emotion: EmoEmotion.NEUTRAL,
                    dynamicConfig: { label: 'NEUTRAL' },
                    obstacleDetected: false
                  };
                }
                return prev;
              });
            }, 2000);
          },
          (newDirection) => {
            console.log(`[App] Avoiding obstacle, new direction: ${newDirection}`);
            setEmoState(prev => ({
              ...prev,
              emotion: EmoEmotion.RELIEVED,
              dynamicConfig: { label: 'AVOIDED!' },
              movementDirection: newDirection
            }));
          }
        );
      }

      const edgeDetection = new EdgeDetectionService(true);

      const applyFaceUpdateSmoothly = (emotion: EmoEmotion, config: DynamicFaceConfig) => {
        const now = Date.now();
        const elapsed = now - lastFaceUpdateAtRef.current;
        const MIN_FACE_UPDATE_GAP_MS = 90;

        if (pendingFaceUpdateTimerRef.current) {
          clearTimeout(pendingFaceUpdateTimerRef.current);
          pendingFaceUpdateTimerRef.current = null;
        }

        const commit = () => {
          setEmoState(prev => {
            const sameEmotion = prev.emotion === emotion;
            const sameLabel = (prev.dynamicConfig?.label || "") === (config?.label || "");
            if (sameEmotion && sameLabel) {
              return prev;
            }
            return { ...prev, emotion, dynamicConfig: config };
          });
          lastFaceUpdateAtRef.current = Date.now();
        };

        if (elapsed >= MIN_FACE_UPDATE_GAP_MS) {
          commit();
          return;
        }

        pendingFaceUpdateTimerRef.current = setTimeout(commit, MIN_FACE_UPDATE_GAP_MS - elapsed);
      };

      const gemini = new GeminiLiveService(effectiveKey, ctx, {
        onAudioData: (buffer) => {
          if (musicActiveRef.current && musicModeRef.current === 'original') {
            return;
          }

          const now = Date.now();
          const userLikelySpeaking = isUserSpeakingRef.current && (now - lastVoiceActivityTimeRef.current < RESPONSE_RELEASE_DELAY_MS);
          const shouldHoldForBargeIn = userLikelySpeaking && !hasCompletedAudioTurnRef.current;

          if (shouldHoldForBargeIn) {
            isHoldingAIResponseRef.current = true;
            pendingAIAudioBuffersRef.current.push(buffer);
            if (pendingAIAudioBuffersRef.current.length > 120) {
              pendingAIAudioBuffersRef.current.shift();
            }
            return;
          }

          if (pendingAIAudioBuffersRef.current.length > 0) {
            flushQueuedAIAudio();
          }

          playAudioBuffer(buffer);
        },
        onModelText: (text) => {
          const cleanText = text.trim();
          if (!cleanText) {
            return;
          }

          setLiveAIResponse(cleanText);
          pushConversationEntry('ai', cleanText);
        },
        onFaceUpdate: (emotion, config) => {
          applyFaceUpdateSmoothly(emotion, config);
        },
        onInterrupted: () => {
          stopAudioPlayback();
          sentAudioChunksInCurrentTurnRef.current = 0;
          setEmoState(prev => ({
            ...prev,
            isSpeaking: false,
            isThinking: false,
            emotion: EmoEmotion.SURPRISED,
            dynamicConfig: { label: 'SURPRISED' }
          }));
          setTimeout(() => setEmoState(prev => ({
            ...prev,
            emotion: EmoEmotion.NEUTRAL,
            dynamicConfig: { label: 'NEUTRAL' }
          })), 1500);
        },
        onTurnComplete: () => {
          const now = Date.now();
          const userLikelySpeaking = isUserSpeakingRef.current && (now - lastVoiceActivityTimeRef.current < TURN_END_SILENCE_MS);
          const canFlushAfterTurn = hasCompletedAudioTurnRef.current || !userLikelySpeaking;
          if (canFlushAfterTurn && pendingAIAudioBuffersRef.current.length > 0) {
            console.log(`[App] Flushing ${pendingAIAudioBuffersRef.current.length} queued AI audio chunk(s) after turn complete`);
            flushQueuedAIAudio();
          }
        },
        onRobotControl: async (action: string, duration?: number) => {
          if (bluetoothRobotRef.current && isRobotConnected) {
            console.log('[App] Robot command:', action);
            await bluetoothRobotRef.current.sendCommand(action);

            if (duration) {
              setTimeout(() => {
                bluetoothRobotRef.current?.sendCommand('stop');
              }, duration);
            }
          } else {
            console.warn('[App] Robot not connected');
          }
        },
        onToggleMute: (muted) => {
          setIsMicMuted(muted);
        },
        onToggleCamera: handleToggleCamera,
        onMusicControl: async (action, metadata) => {
          if (action === 'start') {
            if (metadata?.search_query) {
              musicActiveRef.current = true;
              if (metadata.mode) musicModeRef.current = metadata.mode;

              setEmoState(prev => ({
                ...prev,
                musicState: {
                  isActive: true,
                  songName: "Searching...",
                  artist: metadata.search_query,
                  audioUrl: undefined,
                  mode: metadata.mode,
                  startOffset: metadata.start_offset || 0
                }
              }));

              const track = await searchTrack(metadata.search_query, metadata.mode || 'original');

              if (track) {
                setEmoState(prev => ({
                  ...prev,
                  musicState: {
                    ...prev.musicState!,
                    songName: track.title,
                    artist: track.artist,
                    coverArtUrl: track.coverUrl,
                    audioUrl: track.audioUrl,
                    genre: track.genre || prev.musicState?.genre
                  }
                }));
              } else {
                musicActiveRef.current = false;
                setEmoState(prev => ({
                  ...prev,
                  musicState: {
                    ...prev.musicState!,
                    songName: "Track Not Found",
                    artist: "Try another song",
                    audioUrl: undefined
                  }
                }));
                if (geminiServiceRef.current) {
                  geminiServiceRef.current.sendText("(System: Music search returned no results. Inform the user and ask for an alternative.)");
                }
              }
            }
          } else {
            musicActiveRef.current = false;
            setEmoState(prev => ({ ...prev, musicState: { isActive: false } }));
          }
        },
        onEdgeCheck: async (direction: string) => {
          const result = await edgeDetection.checkEdge(direction);

          setEmoState(prev => ({
            ...prev,
            edgeDetected: result.detected,
            edgeDirection: result.direction,
            edgeDistance: result.distance
          }));

          return result;
        }
      });

      await gemini.connect();
      geminiServiceRef.current = gemini;

      await startSpeechTranscription();

      setEmoState(prev => ({ ...prev, isConnected: true, emotion: EmoEmotion.HAPPY, dynamicConfig: { label: 'HAPPY' } }));
      setTimeout(() => {
        setEmoState(prev => prev.isConnected ? ({ ...prev, emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } }) : prev);
      }, 2000);

    } catch (e: any) {
      console.error(e);
      if (audioContextRef.current) audioContextRef.current.close();
      if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
      setError(e.message || "Initialization failed.");
    } finally {
      setIsConnecting(false);
    }
  };

  const endSession = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();

    if (videoIntervalRef.current) clearInterval(videoIntervalRef.current);
    if (napCheckIntervalRef.current) clearInterval(napCheckIntervalRef.current);
    if (autoMoveTimeoutRef.current) clearTimeout(autoMoveTimeoutRef.current);
    if (pendingFaceUpdateTimerRef.current) {
      clearTimeout(pendingFaceUpdateTimerRef.current);
      pendingFaceUpdateTimerRef.current = null;
    }

    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach(t => t.stop());
      videoStreamRef.current = null;
    }
    setIsCameraStreaming(false);

    if (geminiServiceRef.current) geminiServiceRef.current.disconnect();
    stopSpeechTranscription();
    if (speechTranscriptionRef.current) {
      speechTranscriptionRef.current.destroy();
      speechTranscriptionRef.current = null;
    }
    if (streamRef.current) streamRef.current.getTracks().forEach(t => t.stop());
    if (audioContextRef.current) audioContextRef.current.close();
    if (inputProcessorRef.current) inputProcessorRef.current.disconnect();

    audioSourcesRef.current = [];
    geminiServiceRef.current = null;
    isUserSpeakingRef.current = false;
    wasUserSpeakingRef.current = false;
    isHoldingAIResponseRef.current = false;
    hasCompletedAudioTurnRef.current = false;
    sentAudioChunksInCurrentTurnRef.current = 0;
    pendingAIAudioBuffersRef.current = [];
    lastVoiceActivityTimeRef.current = 0;
    transcriptionInputEnabledRef.current = false;
    transcriptFinalPartsRef.current = [];
    transcriptInterimRef.current = '';
    lastFinalChunkRef.current = '';
    lastCommittedTranscriptRef.current = '';
    if (transcriptCommitTimerRef.current) {
      clearTimeout(transcriptCommitTimerRef.current);
      transcriptCommitTimerRef.current = null;
    }
    setConversationFeed([]);
    setLiveTranscript('');
    setLiveAIResponse('');
    setEmoState({
      emotion: EmoEmotion.SLEEPY,
      isListening: false,
      isSpeaking: false,
      isThinking: false,
      isConnected: false,
      volumeLevel: 0,
      dynamicConfig: { label: 'SLEEPY' },
      isMoving: false,
      movementDirection: undefined,
      obstacleDetected: false,
      obstacleDirection: undefined,
      avoidanceEnabled: true,
      musicState: { isActive: false },
      edgeDetected: false,
      edgeDirection: undefined,
      edgeDistance: undefined
    });
    setIsConnecting(false);
    setShowSettings(false);
    setIsMicMuted(false);
    musicActiveRef.current = false;
    musicModeRef.current = 'original';
  };

  useEffect(() => { return () => endSession(); }, []);

  useEffect(() => {
    if (!emoState.isConnected || !geminiServiceRef.current) {
      return;
    }

    if (isMicMuted) {
      stopSpeechTranscription();
      return;
    }

    void startSpeechTranscription();
  }, [emoState.isConnected, isMicMuted, startSpeechTranscription, stopSpeechTranscription]);

  const envKey = getEnvKey();
  const hasValidKey = (!!apiKey && apiKey.length > 20) || (!!envKey && envKey.length > 20);

  return (
    <div
      className="w-screen h-screen bg-black overflow-hidden relative cursor-pointer select-none"
      onClick={!emoState.isConnected && !isConnecting && !showSettings ? startSession : undefined}
    >
      <div className={`w-full h-full transition-all duration-1000 ${emoState.isConnected ? 'opacity-100' : 'opacity-40'} ${emoState.musicState?.isActive ? 'scale-75' : ''} ${emoState.emotion === EmoEmotion.NAP ? 'opacity-40 grayscale-[0.5]' : ''}`}>
        <CatTechFace state={emoState} />
      </div>

      <MusicStage
        musicState={emoState.musicState || { isActive: false }}
        volume={emoState.volumeLevel}
        isSpeaking={emoState.isSpeaking}
        onPlaybackError={handlePlaybackError}
      />

      
      {emoState.musicState?.isActive && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            stopAudioPlayback();
            setEmoState(prev => ({
              ...prev,
              musicState: { ...prev.musicState, isActive: false },
              isSpeaking: false
            }));
            musicActiveRef.current = false;
            if (geminiServiceRef.current) {
              geminiServiceRef.current.sendText("(System: User clicked STOP MUSIC. Immediately stop singing and exit music mode.)");
            }
          }}
          className="absolute bottom-24 left-1/2 -translate-x-1/2 z-[60] bg-red-500 hover:bg-red-600 text-white px-8 py-3 rounded-full font-bold shadow-[0_0_20px_rgba(239,68,68,0.5)] flex items-center gap-3 transition-all hover:scale-105 active:scale-95 animate-in slide-in-from-bottom-4 fade-in duration-300 border border-red-400/50 backdrop-blur-md"
        >
          <Square fill="currentColor" size={16} />
          STOP MUSIC
        </button>
      )}

      <video ref={videoRef} className="hidden" muted playsInline />
      <canvas ref={canvasRef} className="hidden" />

      <video
        ref={videoRef}
        className={emoState.isConnected && isCameraStreaming ? "fixed bottom-4 right-4 w-32 h-24 object-cover rounded-lg border border-yellow-500/30 shadow-[0_0_15px_rgba(0,0,0,0.5)] z-40 bg-black/50 backdrop-blur-sm transition-all duration-500 animate-in fade-in slide-in-from-bottom-4 pointer-events-none" : "hidden"}
        muted
        playsInline
      />

      {!emoState.isConnected && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="text-cyan-500/80 font-mono text-sm tracking-widest flex flex-col items-center gap-4">
            {isConnecting ? (
              <>
                <Loader2 className="animate-spin w-8 h-8" />
                <span>INITIALIZING AI...</span>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 animate-pulse">
                <Mic className="w-6 h-6" />
                <span>TAP SCREEN TO WAKE</span>
                <span className="text-xs opacity-50 text-cyan-700 mt-2">
                  {hasValidKey ? "SYSTEM READY (REAL)" : "SYSTEM READY (MOCK)"}
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="absolute top-6 right-6 z-50 flex gap-4 pointer-events-auto">
        <button
          onClick={(e) => { e.stopPropagation(); setShowSettings(prev => !prev); }}
          className={`p-3 rounded-full transition-all duration-300 backdrop-blur-md border border-transparent hover:border-white/20 ${showSettings ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/50' : 'bg-white/5 text-white/50 hover:bg-white/10'} ${!hasValidKey ? 'animate-pulse ring-2 ring-cyan-500/50' : ''}`}
        >
          <Settings size={24} />
        </button>

        {emoState.isConnected && (
          <>
            <button
              onClick={(e) => { e.stopPropagation(); setIsMicMuted(prev => !prev); }}
              className={`p-3 rounded-full transition-all duration-300 backdrop-blur-md border border-transparent hover:border-white/20 ${isMicMuted ? 'bg-red-500/80 text-white border-red-500' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
            >
              {isMicMuted ? <MicOff size={24} /> : <Mic size={24} />}
            </button>

            <button
              onClick={endSession}
              className="p-3 bg-red-500/10 rounded-full text-red-400 hover:bg-red-500/20 transition-colors backdrop-blur-md border border-red-500/20"
            >
              <Power size={24} />
            </button>
          </>
        )}
      </div>

      {emoState.isConnected && (
        <>
          <div className="absolute top-6 left-6 z-50 text-cyan-500/40 flex items-center gap-2 pointer-events-none">
            <Activity size={16} />
            <span className={`text-xs font-mono ${isRealMode ? "text-green-500" : "text-cyan-500"}`}>
              {isRealMode ? "LIVE_REAL" : "LIVE_MOCK"}
            </span>
            {isRobotConnected && (
              <span className="ml-2 text-xs font-mono text-purple-400">🤖 BODY</span>
            )}
            {isCameraStreaming && (
              <span className="ml-2 text-xs font-mono text-yellow-400 animate-pulse">👁️ VISION</span>
            )}
            {emoState.musicState?.isActive && (
              <span className="ml-2 text-xs font-mono text-pink-400 animate-bounce">♫ MUSIC MODE</span>
            )}
            {emoState.emotion === EmoEmotion.NAP && (
              <span className="ml-2 text-xs font-mono text-purple-300 animate-pulse">☾ SLEEP MODE</span>
            )}
          </div>

          <div className="absolute bottom-8 left-1/2 -translate-x-1/2 text-cyan-500/30 text-xs font-mono pointer-events-none">
            {isMicMuted ? (
              <span className="text-red-500 font-bold tracking-widest animate-pulse">MIC MUTED</span>
            ) : (
              <>
                {emoState.obstacleDetected && (
                  <div className="mb-2 text-red-500 font-bold animate-pulse">
                    ⚠️ OBSTACLE: {emoState.obstacleDirection?.toUpperCase()} ⚠️
                  </div>
                )}
                {emoState.edgeDetected && (
                  <div className="mb-2 text-red-500 font-bold animate-pulse">
                    🚨 EDGE DETECTED: {emoState.edgeDirection?.toUpperCase()} 🚨
                  </div>
                )}
                {emoState.isSpeaking ? "SPEAKING" : (emoState.isListening ? "LISTENING" : (emoState.emotion === EmoEmotion.THINKING ? "THINKING" : (emoState.isThinking ? "PROCESSING" : (emoState.emotion === EmoEmotion.NAP ? "NAPPING..." : "ACTIVE"))))}
                {emoState.dynamicConfig?.label && (
                  <span className="block text-center text-[10px] opacity-70 mt-1 uppercase tracking-widest text-white/50">
                    {emoState.dynamicConfig.label}
                  </span>
                )}
                {emoState.isMoving && (
                  <span className="block text-center text-[10px] text-purple-400 mt-1">
                    MOVING: {emoState.movementDirection?.toUpperCase()}
                  </span>
                )}
                {emoState.avoidanceEnabled !== undefined && (
                  <span className={`block text-center text-[9px] mt-1 ${emoState.avoidanceEnabled ? 'text-green-400' : 'text-gray-500'}`}>
                    {emoState.avoidanceEnabled ? '🛡️ PROTECTED' : '⚠️ MANUAL'}
                  </span>
                )}
                {liveTranscript && (
                  <span className="block text-center text-[11px] text-cyan-400/90 mt-3 font-semibold tracking-wide">
                    You: {liveTranscript}
                  </span>
                )}
                {liveAIResponse && (
                  <span className="block text-center text-[11px] text-violet-400/90 mt-1 font-semibold tracking-wide">
                    Cattech: {liveAIResponse}
                  </span>
                )}
              </>
            )}
          </div>

          {emoState.isListening && !emoState.isSpeaking && !isMicMuted && (
            <div className="absolute bottom-12 left-1/2 -translate-x-1/2 flex gap-2 h-2 items-end pointer-events-none">
              {[...Array(3)].map((_, i) => (
                <div
                  key={i}
                  className="w-2 bg-cyan-500/60 rounded-full transition-all duration-75"
                  style={{ height: `${Math.max(4, emoState.volumeLevel * (20 + i * 10))}px` }}
                />
              ))}
            </div>
          )}
        </>
      )}

      {showSettings && (
        <div className="absolute inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200 p-4" onClick={() => setShowSettings(false)}>
          <div className="bg-[#0a0a0a] border border-white/10 rounded-3xl w-[90%] max-w-md shadow-2xl relative flex flex-col max-h-[85vh] overflow-hidden" onClick={e => e.stopPropagation()}>

            <div className="flex justify-between items-center p-6 pb-4 border-b border-white/5 shrink-0 bg-[#0a0a0a] z-10">
              <h2 className="text-lg font-bold text-white flex items-center gap-2 tracking-wide">
                <Settings className="text-cyan-400 w-5 h-5" /> SYSTEM CONFIG
              </h2>
              <button onClick={() => setShowSettings(false)} className="text-white/40 hover:text-white transition-colors">
                <X size={24} />
              </button>
            </div>

            <div className="overflow-y-auto custom-scrollbar p-6 space-y-8">

              {/* API Key */}
              <div className="relative group">
                <label className="block text-[10px] font-mono text-cyan-500/70 mb-2 uppercase tracking-widest font-semibold">Gemini API Key</label>
                <div className="relative">
                  <Key className="absolute left-4 top-1/2 -translate-y-1/2 text-white/20 w-4 h-4 group-focus-within:text-cyan-400 transition-colors" />
                  <input
                    type={showKey ? "text" : "password"}
                    value={apiKey}
                    onChange={handleApiKeyChange}
                    placeholder={envKey ? "Using Env Key (Override here...)" : "Enter API Key to activate Real Mode"}
                    className="w-full bg-white/5 border border-white/10 rounded-xl py-4 pl-12 pr-12 text-sm text-white focus:outline-none focus:border-cyan-500/50 focus:bg-white/10 transition-all font-mono shadow-inner"
                    autoComplete="off"
                    spellCheck="false"
                  />
                  <button
                    onClick={() => setShowKey(!showKey)}
                    className="absolute right-4 top-1/2 -translate-y-1/2 text-white/20 hover:text-white/60 transition-colors p-1"
                  >
                    {showKey ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              {/* VOICE SYNTHESIS SETTINGS */}
              <div className="pt-6 border-t border-white/10">
                <div className="flex items-center gap-2 mb-4 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
                  <Volume2 size={12} />
                  <span>Voice Synthesis Engine</span>
                </div>

                <div className="space-y-6">
                  {/* Pitch & Speed */}
                  <div>
                    <div className="flex justify-between mb-2">
                      <label className="text-xs text-white/70 font-medium">Cute Factor (Pitch & Speed)</label>
                      <span className="text-xs font-mono text-cyan-400">{Math.round(voiceConfig.pitch * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0.8" max="1.5" step="0.05"
                      value={voiceConfig.pitch}
                      onChange={(e) => setVoiceConfig(prev => ({ ...prev, pitch: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-cyan-400 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-125"
                    />
                    <p className="text-[9px] text-white/30 mt-1">Adjusts playback rate. Higher = cuter/faster.</p>
                  </div>

                  {/* Timbre */}
                  <div>
                    <div className="flex justify-between mb-2">
                      <label className="text-xs text-white/70 font-medium">Digital Timbre (Brightness)</label>
                      <span className="text-xs font-mono text-cyan-400">{voiceConfig.timbre > 0 ? '+' : ''}{voiceConfig.timbre}dB</span>
                    </div>
                    <input
                      type="range"
                      min="-10" max="20" step="1"
                      value={voiceConfig.timbre}
                      onChange={(e) => setVoiceConfig(prev => ({ ...prev, timbre: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-cyan-400 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-125"
                    />
                    <p className="text-[9px] text-white/30 mt-1">High-frequency boost for crisp robotic articulation.</p>
                  </div>

                  {/* Roboticness */}
                  <div>
                    <div className="flex justify-between mb-2">
                      <label className="text-xs text-white/70 font-medium">Robotic Resonance</label>
                      <span className="text-xs font-mono text-cyan-400">{Math.round(voiceConfig.robotic * 100)}%</span>
                    </div>
                    <input
                      type="range"
                      min="0" max="0.9" step="0.05"
                      value={voiceConfig.robotic}
                      onChange={(e) => setVoiceConfig(prev => ({ ...prev, robotic: parseFloat(e.target.value) }))}
                      className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-4 [&::-webkit-slider-thumb]:h-4 [&::-webkit-slider-thumb]:bg-cyan-400 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-125"
                    />
                    <p className="text-[9px] text-white/30 mt-1">Adds metallic comb-filter feedback loop.</p>
                  </div>

                  {/* Test Buttons */}
                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={() => handleVoiceTest('greeting')}
                      className="flex-1 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-cyan-500/50 py-3 rounded-xl text-[10px] font-bold text-white/80 transition-all flex items-center justify-center gap-2 group"
                    >
                      <PlayCircle className="w-4 h-4 text-cyan-400 group-hover:scale-110 transition-transform" />
                      TEST HELLO
                    </button>
                    <button
                      onClick={() => handleVoiceTest('chirp')}
                      className="flex-1 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-cyan-500/50 py-3 rounded-xl text-[10px] font-bold text-white/80 transition-all flex items-center justify-center gap-2 group"
                    >
                      <Activity className="w-4 h-4 text-green-400 group-hover:scale-110 transition-transform" />
                      TEST CHIRP
                    </button>
                  </div>
                </div>
              </div>

              {/* Robot Body */}
              <div className="pt-6 border-t border-white/10">
                <label className="block text-[10px] font-mono text-purple-500/70 mb-2 uppercase tracking-widest font-semibold">Robot Body Connection</label>
                <button
                  onClick={async () => {
                    if (isRobotConnected) {
                      bluetoothRobotRef.current?.disconnect();
                      setIsRobotConnected(false);
                    } else {
                      if (!bluetoothRobotRef.current) {
                        bluetoothRobotRef.current = new BluetoothRobotService((direction, isMoving) => {
                          setEmoState(prev => ({ ...prev, isMoving, movementDirection: direction }));
                        });
                      }
                      const connected = await bluetoothRobotRef.current.connect();
                      setIsRobotConnected(connected);
                    }
                  }}
                  className={`w-full py-4 rounded-xl text-sm font-mono transition-all ${isRobotConnected
                    ? 'bg-green-500/20 border-2 border-green-500/50 text-green-400 hover:bg-green-500/30'
                    : 'bg-purple-500/10 border-2 border-purple-500/30 text-purple-400 hover:bg-purple-500/20'
                    }`}
                >
                  {isRobotConnected ? '✓ Robot Connected (Click to Disconnect)' : '🤖 Connect Robot Body'}
                </button>
                <p className="text-[10px] text-white/30 mt-2">
                  {isRobotConnected ? 'HC-05 Bluetooth connected' : 'Connect via HC-05 module'}
                </p>

                {isRobotConnected && (
                  <div className="mt-4 space-y-3">
                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-[10px] font-mono text-purple-500/70 uppercase tracking-widest">
                        Obstacle Avoidance
                      </span>
                      <div className="relative">
                        <input
                          type="checkbox"
                          checked={avoidanceEnabled}
                          onChange={async (e) => {
                            const enabled = e.target.checked;
                            setAvoidanceEnabled(enabled);
                            await bluetoothRobotRef.current?.toggleAvoidance(enabled);
                            setEmoState(prev => ({ ...prev, avoidanceEnabled: enabled }));
                          }}
                          className="sr-only"
                        />
                        <div className={`w-14 h-7 rounded-full transition-colors ${avoidanceEnabled ? 'bg-green-500' : 'bg-gray-600'
                          }`}>
                          <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${avoidanceEnabled ? 'translate-x-7' : 'translate-x-0'
                            }`}></div>
                        </div>
                      </div>
                    </label>

                    <label className="flex items-center justify-between cursor-pointer">
                      <span className="text-[10px] font-mono text-purple-500/70 uppercase tracking-widest">
                        Autonomous Body Language
                      </span>
                      <div className="relative">
                        <input
                          type="checkbox"
                          checked={autonomousMotionEnabled}
                          onChange={(e) => setAutonomousMotionEnabled(e.target.checked)}
                          className="sr-only"
                        />
                        <div className={`w-14 h-7 rounded-full transition-colors ${autonomousMotionEnabled ? 'bg-cyan-500' : 'bg-gray-600'
                          }`}>
                          <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${autonomousMotionEnabled ? 'translate-x-7' : 'translate-x-0'
                            }`}></div>
                        </div>
                      </div>
                    </label>
                  </div>
                )}

                <div className="mt-4 border-t border-white/10 pt-4">
                  <label className="flex items-center justify-between cursor-pointer">
                    <span className="text-[10px] font-mono text-yellow-500/70 uppercase tracking-widest flex items-center gap-2">
                      <Camera size={12} />
                      Visual Perception (Camera)
                    </span>
                    <div className="relative">
                      <input
                        type="checkbox"
                        checked={enableCamera}
                        onChange={(e) => setEnableCamera(e.target.checked)}
                        className="sr-only"
                      />
                      <div className={`w-14 h-7 rounded-full transition-colors ${enableCamera ? 'bg-yellow-500' : 'bg-gray-600'
                        }`}>
                        <div className={`w-5 h-5 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${enableCamera ? 'translate-x-7' : 'translate-x-0'
                          }`}></div>
                      </div>
                    </div>
                  </label>
                  <p className="text-[9px] text-white/30 mt-2">
                    {enableCamera ? 'Permission for AI to auto-enable camera' : 'Camera access blocked'}
                  </p>
                </div>
              </div>

              {/* Visual Diagnostics */}
              <div className="pt-6 border-t border-white/10">
                <div className="flex items-center gap-2 mb-4 text-[10px] font-mono text-cyan-400 opacity-60 uppercase tracking-widest">
                  <Sliders size={12} />
                  <span>Visual Diagnostics</span>
                </div>
                <div className="grid grid-cols-4 gap-2 max-h-[120px] overflow-y-auto pr-2 custom-scrollbar">
                  {(Object.values(EmoEmotion) as EmoEmotion[]).map((emo) => (
                    <button
                      key={emo}
                      onClick={() => setEmoState(prev => ({ ...prev, emotion: emo, dynamicConfig: { label: emo.toUpperCase() } }))}
                      className={`px-2 py-2 rounded-lg text-[10px] font-mono border transition-all uppercase truncate ${emoState.emotion === emo
                        ? 'bg-cyan-500 text-black border-cyan-400 font-bold shadow-[0_0_15px_rgba(34,211,238,0.4)]'
                        : 'bg-white/5 text-gray-400 border-white/5 hover:bg-white/10 hover:text-white'
                        }`}
                    >
                      {emo}
                    </button>
                  ))}
                </div>
              </div>

              {/* Memory */}
              <div className="pt-6 border-t border-white/10">
                <h3 className="text-[10px] font-mono text-cyan-500/70 mb-2 uppercase tracking-widest font-semibold">Memory Management</h3>
                <button
                  onClick={() => {
                    if (window.confirm("Are you sure you want to clear all long-term memory? Cattech will forget everything you've told it.")) {
                      localStorage.removeItem("cattech_memory");
                      alert("Robot memory has been wiped.");
                    }
                  }}
                  className="w-full bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 py-3 rounded-xl text-xs font-mono flex items-center justify-center gap-2 transition-all group"
                >
                  <Trash2 size={14} className="group-hover:scale-110 transition-transform" />
                  CLEAR ROBOT MEMORY
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {error && (
        <div className="absolute top-20 left-1/2 -translate-x-1/2 bg-red-950/90 text-red-200 px-6 py-4 rounded-xl text-sm border border-red-500/30 z-[70] shadow-xl flex items-center gap-3 backdrop-blur-md">
          <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse"></div>
          {error}
        </div>
      )}

      {emoState.isConnected && isRobotConnected && (
        <div className="absolute bottom-8 left-8 z-50 pointer-events-auto">
          <div className="bg-black/80 backdrop-blur-md border border-purple-500/30 rounded-2xl p-4 shadow-2xl">
            <div className="text-[10px] text-purple-400 font-mono mb-3 uppercase tracking-widest text-center">
              Manual Override
            </div>

            <div className="grid grid-cols-3 gap-2 w-[140px]">
              <div></div>
              <button
                onMouseDown={() => bluetoothRobotRef.current?.sendCommand('forward')}
                onMouseUp={() => bluetoothRobotRef.current?.sendCommand('stop')}
                onTouchStart={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('forward'); }}
                onTouchEnd={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('stop'); }}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">↑</div>
              </button>
              <div></div>

              <button
                onMouseDown={() => bluetoothRobotRef.current?.sendCommand('left')}
                onMouseUp={() => bluetoothRobotRef.current?.sendCommand('stop')}
                onTouchStart={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('left'); }}
                onTouchEnd={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('stop'); }}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">←</div>
              </button>
              <button
                onClick={() => bluetoothRobotRef.current?.sendCommand('stop')}
                className="p-3 bg-red-500/20 hover:bg-red-500/40 rounded-lg border border-red-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-lg">■</div>
              </button>
              <button
                onMouseDown={() => bluetoothRobotRef.current?.sendCommand('right')}
                onMouseUp={() => bluetoothRobotRef.current?.sendCommand('stop')}
                onTouchStart={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('right'); }}
                onTouchEnd={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('stop'); }}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">→</div>
              </button>

              <div></div>
              <button
                onMouseDown={() => bluetoothRobotRef.current?.sendCommand('backward')}
                onMouseUp={() => bluetoothRobotRef.current?.sendCommand('stop')}
                onTouchStart={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('backward'); }}
                onTouchEnd={(e) => { e.preventDefault(); bluetoothRobotRef.current?.sendCommand('stop'); }}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">↓</div>
              </button>
              <div></div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;