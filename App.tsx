import React, { useEffect, useRef, useState, useCallback } from 'react';
import { CatTechFace } from './components/CatTechFace';
import {
  GeminiLiveService,
  PERSONALITY_STORAGE_KEY,
  readStoredPersonality,
  isStandaloneNoSpeechOutput,
  sanitizeTranscriptChunk,
  type CattechPersonality,
  type MusicControlResult,
  type QueueControlResult,
  type VideoContextResult,
  type VideoControlResult,
  type WebSearchSource
} from './services/geminiLiveService';
import { EmoEmotion, EmoState, DynamicFaceConfig, VoiceConfig, QueueItem, VideoChapter, VideoChatMessage } from './types';
import { Power, Loader2, Mic, MicOff, Activity, Sliders, Settings, X, Trash2, Camera, Volume2, PlayCircle, MessageSquare, Mail } from 'lucide-react';
import { analyzeVoiceBand, createVadState, downsampleBuffer, evaluateVoiceActivity, resetVadState } from './utils/audioUtils';
import {
  createStreamingTimeStretcher,
  getVoicePlaybackParams,
} from './utils/petVoice';
import {
  DEFAULT_PET_PERSONA_MODEL,
  readStoredPetPersonaConfig,
  saveStoredPetPersonaConfig,
  type PetBrainMode,
  type PetPersonaConfig,
} from './utils/petPersona';
import {
  decodePcm24kToAudioBuffer,
  requestPetPersonaStream,
} from './services/petPersonaClient';
import { BluetoothRobotService } from './services/bluetoothRobotService';
import { MusicStage } from './components/MusicStage';
import { MediaCandidatePicker } from './components/MediaCandidatePicker';
import { ApiUsageMeter } from './components/ApiUsageMeter';
import { cleanTrackTitle, fetchTrackMeta, getCachedClientTrack, prefetchTrack, searchTrack, searchYouTubeVideo } from './services/musicSearchService';
import { clampStartOffset, normalizeMusicQuery } from './utils/musicSearchUtils';
import { buildVideoContextPrompt, doesTitleMatchQuery, type MediaPickerCandidate } from './utils/videoSearchUtils';
import {
  validatePublicWebUrl,
  type WebSearchMode,
  type WebSearchResultItem,
} from './utils/webSearchUtils';
import { ContextOverlayCard, type ContextOverlayState } from './components/ContextOverlayCard';
import { GoogleSignInButton } from './components/GoogleSignInButton';
import {
  clearWorkspaceAccessToken,
  connectWorkspace,
  disconnectWorkspace,
  getWorkspaceAccessToken,
  initWorkspaceAuth,
  isWorkspaceAuthConfigured,
  switchWorkspaceAccount,
} from './services/googleWorkspaceAuth';
import type {
  WorkspaceCalendarListResult,
  WorkspaceContactsSearchResult,
  WorkspaceGmailSearchResult,
  WorkspaceTasksCreateResult,
  WorkspaceTasksListResult,
  WorkspaceToolStatus,
} from './utils/workspaceUtils';
import { formatWorkspaceAuthError, sanitizePhoneForTel } from './utils/workspaceUtils';
import { getQueueItemDisplay, insertQueueItemsAtPlacement, moveQueueItemAtIndex, resolveMoveDestinationIndex, resolveQueueIndex } from './utils/musicQueueUtils';
import {
  computeQuestionOffAt,
  countWords,
  endsWithQuestionMark,
  extractLatestPhrase,
  getTrailingQuestionIndex,
  hasLatinOrDevanagariLetters,
  isBackchannelOnlyTranscript,
  isExplicitEmotionCommand,
  isImmediateInterruptTranscript,
  quickAffect,
  type AffectResult,
} from './utils/affect';
import { mapDynamicLabelToEngineEmotion, mapEmoStateToEngineEmotion } from './utils/emotionMapper';
import { createVoiceGate } from './utils/voiceGate';
import {
  createFrameChunker,
  createSileroVad,
  SILERO_FRAME_SAMPLES,
} from './utils/sileroVad';
import {
  createSpeechDecision,
  MIN_REAL_TURN_MS,
  MUSIC_VOICE_V2,
  QUESTION_EXCEPTION_WINDOW_MS,
  SHORT_TURN_EXCEPTION_MS,
  TURN_HANGOVER_MS,
} from './utils/speechDecision';
import { createMusicDucker } from './utils/musicDuck';
import {
  buildAudioConstraints,
  createHoldToTalkController,
  DEMO_CONFIG_STORAGE_KEY,
  isEditableKeyboardTarget,
  MIC_HIGHPASS_HZ,
  MIC_LOWPASS_HZ,
  resolveInitialDemoAudioConfig,
  sanitizeDemoAudioConfig,
  shouldBypassSpeakerLockForSafety,
  type DemoAudioConfig,
} from './utils/demoMode';
import {
  createSpeakerLockGate,
  createVoiceprintEnroller,
  isValidVoiceprintProfile,
  VOICEPRINT_STORAGE_KEY,
  type VoiceprintProfile,
} from './utils/speakerLock';
import {
  buildFalseInterruptContinueInstruction,
  buildDroppedUserTurnRetryInstruction,
  buildInterruptedRetryInstruction,
  CONTINUE_DEDUPE_WINDOW_MS,
  getLastPlayedWords,
  INTERRUPT_RETRY_WINDOW_MS,
  shouldCancelSoftInterruptOnTurnComplete,
  shouldRetryConfirmedInterrupt,
  shouldRetryDroppedUserTurn,
  SUPPRESS_FAILSAFE_MS,
  type AudioTimelineSnapshot,
  type ConfirmedInterruptState,
} from './utils/interruptUtils';
import { VisionSafetyService, type VisionSafetyReading } from './services/edgeDetection';
import { VisionDebugOverlay } from './components/VisionDebugOverlay';
import {
  RobotSafetyController,
  performClosedLoopHalfTurn,
  readStoredHalfTurnMs,
  saveStoredHalfTurnMs,
  type SafetyCheckOutcome,
} from './utils/robotSafetyController';
import { RobotJoystick, JoystickDirection } from './components/RobotJoystick';
import { AnimatePresence, motion } from 'framer-motion';

interface CaptionChunk {
  start: number;
  end: number;
  text: string;
}

function splitLongCaptionPhrase(phrase: string, maxChars: number): string[] {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  const result: string[] = [];
  let current = '';

  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          result.push(word.slice(i, i + maxChars));
        }
      }
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      result.push(current);
      if (word.length <= maxChars) {
        current = word;
      } else {
        current = '';
        for (let i = 0; i < word.length; i += maxChars) {
          result.push(word.slice(i, i + maxChars));
        }
      }
    }
  }

  if (current) result.push(current);
  return result;
}

function splitCaptionChunks(rawText: string, maxChars = 56): CaptionChunk[] {
  const clean = rawText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const sentences = clean.split(/(?<=[.!?।…]+)\s+/).filter(Boolean);
  const beats: string[] = [];
  let packed = '';

  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      if (packed) {
        beats.push(packed);
        packed = '';
      }
      const clauses = sentence.split(/(?<=[,;:])\s+/).filter(Boolean);
      let clauseBuf = '';
      for (const clause of clauses) {
        if (clause.length > maxChars) {
          if (clauseBuf) {
            beats.push(clauseBuf);
            clauseBuf = '';
          }
          beats.push(...splitLongCaptionPhrase(clause, maxChars));
        } else if (!clauseBuf) {
          clauseBuf = clause;
        } else if (clauseBuf.length + 1 + clause.length <= maxChars) {
          clauseBuf += ' ' + clause;
        } else {
          beats.push(clauseBuf);
          clauseBuf = clause;
        }
      }
      if (clauseBuf) beats.push(clauseBuf);
    } else if (!packed) {
      packed = sentence;
    } else if (packed.length + 1 + sentence.length <= 36) {
      packed += ' ' + sentence;
    } else {
      beats.push(packed);
      packed = sentence;
    }
  }

  if (packed) beats.push(packed);

  const chunks: CaptionChunk[] = [];
  let offset = 0;
  for (const beat of beats) {
    const start = offset;
    const end = start + beat.length;
    chunks.push({ start, end, text: beat });
    offset = end;
  }
  return chunks;
}

const App: React.FC = () => {
  const [emoState, setEmoState] = useState<EmoState>({
    emotion: EmoEmotion.SLEEPY,
    isListening: false,
    isSpeaking: false,
    isThinking: false,
    isQuestioning: false,
    isConnected: false,
    volumeLevel: 0,
    dynamicConfig: { label: 'SLEEPY' },
    isMoving: false,
    movementDirection: undefined,
    obstacleDetected: false,
    obstacleDirection: undefined,
    musicState: { isActive: false },
    edgeDetected: false,
    edgeDirection: undefined,
    edgeDistance: undefined
  });

  // Voice Configuration State (pitch & speed are now automatic per personality mode)
  const [voiceConfig, setVoiceConfig] = useState<VoiceConfig>(() => {
    const fallback: VoiceConfig = {
      timbre: 0,       // Default neutral
      robotic: 0.0,    // Default no effect
      scramble: 0.0    // Default clean
    };
    try {
      const saved = localStorage.getItem("cattech_voice_config");
      if (!saved) return fallback;
      const parsed = JSON.parse(saved) as Partial<VoiceConfig>;
      return {
        timbre: typeof parsed.timbre === 'number' && Number.isFinite(parsed.timbre) ? parsed.timbre : fallback.timbre,
        robotic: typeof parsed.robotic === 'number' && Number.isFinite(parsed.robotic) ? parsed.robotic : fallback.robotic,
        scramble: typeof parsed.scramble === 'number' && Number.isFinite(parsed.scramble) ? parsed.scramble : fallback.scramble,
      };
    } catch {
      return fallback;
    }
  });

  // Persist Voice Config (strips any legacy saved `pitch` override automatically)
  useEffect(() => {
    try {
      localStorage.setItem("cattech_voice_config", JSON.stringify(voiceConfig));
    } catch {
      // Ignore storage errors
    }
  }, [voiceConfig]);

  const [personality, setPersonality] = useState<CattechPersonality>(() => readStoredPersonality());
  const [petPersonaConfig, setPetPersonaConfig] = useState<PetPersonaConfig>(() => readStoredPetPersonaConfig());
  const [petPersonaTestStatus, setPetPersonaTestStatus] = useState<{
    running: boolean;
    reply?: string;
    metrics?: string;
    error?: string;
  }>({ running: false });
  const personalityReconnectInFlightRef = useRef(false);
  const petTimeStretcherRef = useRef(createStreamingTimeStretcher());
  const petLastSampleRateRef = useRef<number>(24000);
  const petIdleNextTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const petIdleStepTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const petIdleRunningRef = useRef(false);
  const cancelPetIdleRef = useRef<(restoreFace?: boolean) => void>(() => {});

  useEffect(() => {
    const clean = saveStoredPetPersonaConfig(petPersonaConfig);
    if (personality === 'pet') {
      geminiServiceRef.current?.sendPetPersonaUpdate(clean);
    }
  }, [petPersonaConfig, personality]);

  const handlePersonalityChange = useCallback(async (next: CattechPersonality) => {
    if (next === personality) return;
    cancelPetIdleRef.current(true);
    petTimeStretcherRef.current.reset();
    setPersonality(next);
    try {
      localStorage.setItem(PERSONALITY_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }

    if (!musicActiveRef.current && latestFaceRef.current.emotion !== EmoEmotion.NAP) {
      const nextResting = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
      lastGeminiFaceRef.current = nextResting;
      setEmoState(prev =>
        prev.emotion === EmoEmotion.NAP || prev.musicState?.isActive
          ? prev
          : { ...prev, emotion: nextResting.emotion, dynamicConfig: nextResting.dynamicConfig }
      );
    }

    const activeService = geminiServiceRef.current;
    if (!activeService || !isSessionStartingOrActiveRef.current || personalityReconnectInFlightRef.current) {
      return;
    }

    personalityReconnectInFlightRef.current = true;
    try {
      activeService.disconnect();
      await activeService.connect();
    } catch (err: any) {
      console.warn('[App] Failed to reconnect after personality change:', err?.message || err);
    } finally {
      personalityReconnectInFlightRef.current = false;
    }
  }, [personality]);

  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const showSettingsRef = useRef(showSettings);
  showSettingsRef.current = showSettings;
  const [showCaptions, setShowCaptions] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('cattech_show_captions');
      return saved === null ? true : saved !== 'false';
    } catch {
      return true;
    }
  });
  const showCaptionsRef = useRef(showCaptions);
  showCaptionsRef.current = showCaptions;
  useEffect(() => {
    try {
      localStorage.setItem('cattech_show_captions', String(showCaptions));
    } catch {
      // Ignore storage errors
    }
    if (!showCaptions) {
      activeChatAssistantMsgIdRef.current = null;
      activeVideoAssistantMsgIdRef.current = null;
    }
  }, [showCaptions]);
  const [showUserTranscription, setShowUserTranscription] = useState<boolean>(() => {
    try {
      localStorage.removeItem('cattech_show_transcription');
      const saved = localStorage.getItem('cattech_show_user_transcription');
      return saved === 'true';
    } catch {
      return false;
    }
  });
  const showUserTranscriptionRef = useRef(showUserTranscription);
  showUserTranscriptionRef.current = showUserTranscription;
  useEffect(() => {
    try {
      localStorage.setItem('cattech_show_user_transcription', String(showUserTranscription));
    } catch {
      // Ignore storage errors
    }
    if (!showUserTranscription) {
      if (liveUserTranscriptTimerRef.current) {
        clearTimeout(liveUserTranscriptTimerRef.current);
        liveUserTranscriptTimerRef.current = null;
      }
      setLiveUserTranscript('');
      activeChatUserMsgIdRef.current = null;
      activeVideoUserMsgIdRef.current = null;
    }
  }, [showUserTranscription]);
  const [showTranscriptPanel, setShowTranscriptPanel] = useState(false);
  useEffect(() => {
    if (!showCaptions && !showUserTranscription) {
      setShowTranscriptPanel(false);
    }
  }, [showCaptions, showUserTranscription]);
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const liveUserTranscriptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [chatTranscriptMessages, setChatTranscriptMessages] = useState<
    Array<{ id: string; role: 'user' | 'assistant'; text: string; time: string }>
  >([]);
  const chatTranscriptIdSeqRef = useRef(0);
  const activeChatUserMsgIdRef = useRef<string | null>(null);
  const activeChatAssistantMsgIdRef = useRef<string | null>(null);
  const chatTranscriptEndRef = useRef<HTMLDivElement | null>(null);
  const scheduleLiveUserTranscriptClear = useCallback((delayMs = 4000) => {
    if (liveUserTranscriptTimerRef.current) {
      clearTimeout(liveUserTranscriptTimerRef.current);
    }
    liveUserTranscriptTimerRef.current = setTimeout(() => {
      liveUserTranscriptTimerRef.current = null;
      setLiveUserTranscript('');
    }, delayMs);
  }, []);
  useEffect(() => {
    if (showTranscriptPanel) {
      chatTranscriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [chatTranscriptMessages, showTranscriptPanel]);
  useEffect(() => {
    return () => {
      if (liveUserTranscriptTimerRef.current) {
        clearTimeout(liveUserTranscriptTimerRef.current);
        liveUserTranscriptTimerRef.current = null;
      }
    };
  }, []);
  const [videoCaptions, setVideoCaptions] = useState<boolean>(false);
  const videoCaptionsRef = useRef(videoCaptions);
  videoCaptionsRef.current = videoCaptions;
  const [showStatusOverlay, setShowStatusOverlay] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('cattech_show_status_overlay');
      return saved === null ? true : saved !== 'false';
    } catch {
      return true;
    }
  });
  const showStatusOverlayRef = useRef(showStatusOverlay);
  showStatusOverlayRef.current = showStatusOverlay;
  useEffect(() => {
    try {
      localStorage.setItem('cattech_show_status_overlay', String(showStatusOverlay));
    } catch {
      // Ignore storage errors
    }
  }, [showStatusOverlay]);
  const [confirmClearMemory, setConfirmClearMemory] = useState(false);
  const [memoryClearedNotice, setMemoryClearedNotice] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [isRobotConnected, setIsRobotConnected] = useState(false);
  const [autonomousMotionEnabled, setAutonomousMotionEnabled] = useState(true);
  const [enableCamera, setEnableCamera] = useState(true);
  const [isCameraStreaming, setIsCameraStreaming] = useState(false);
  const [floorCalStatus, setFloorCalStatus] = useState<string | null>(null);
  const [halfTurnMs, setHalfTurnMs] = useState<number>(() => readStoredHalfTurnMs());
  const halfTurnMsRef = useRef<number>(halfTurnMs);
  halfTurnMsRef.current = halfTurnMs;
  const [isCalibratingTurn, setIsCalibratingTurn] = useState(false);
  const turnCalStartedAtRef = useRef<number>(0);
  const isVisionDebug = React.useMemo(() => {
    try {
      return typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('visiondebug') === '1';
    } catch {
      return false;
    }
  }, []);
  const [visionDebugReading, setVisionDebugReading] = useState<VisionSafetyReading | null>(null);
  const [liveAIResponse, setLiveAIResponse] = useState('');
  const liveAIResponseRef = useRef<string>('');
  liveAIResponseRef.current = liveAIResponse;
  const [typedCount, setTypedCount] = useState(0);
  const [isAudioBlocked, setIsAudioBlocked] = useState(false);
  const [blinkTrigger, setBlinkTrigger] = useState(0);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const queueAutoCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const audioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const outputGainRef = useRef<GainNode | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const outputLevelRef = useRef<number>(0);
  const bluetoothRobotRef = useRef<BluetoothRobotService | null>(null);
  const visionSafetyRef = useRef<VisionSafetyService | null>(null);
  const robotSafetyControllerRef = useRef<RobotSafetyController | null>(null);
  const geminiServiceRef = useRef<GeminiLiveService | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const audioSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const pendingOutputBuffersRef = useRef<AudioBuffer[]>([]);
  const isResumingOutputRef = useRef<boolean>(false);
  const speakingWatchdogTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const analyzerRef = useRef<AnalyserNode | null>(null);
  const inputProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoIntervalRef = useRef<any>(null);

  const getVisionSafety = useCallback((): VisionSafetyService => {
    if (!visionSafetyRef.current) {
      visionSafetyRef.current = new VisionSafetyService({
        getVideoElement: () => videoRef.current,
        getVideoStream: () => videoStreamRef.current,
        onDebugUpdate: isVisionDebug
          ? (reading) => setVisionDebugReading(reading)
          : undefined,
      });
    }
    return visionSafetyRef.current;
  }, [isVisionDebug]);

  const handleHazardStop = useCallback((outcome: SafetyCheckOutcome) => {
    const isCliff = outcome.hazardType === 'cliff';
    const dir = outcome.direction || 'front';
    const note = outcome.reason || `Camera detected ${isCliff ? 'drop-off' : 'obstacle'} (${dir}); robot stopped.`;
    setEmoState((prev) => ({
      ...prev,
      emotion: EmoEmotion.DYNAMIC,
      dynamicConfig: { label: 'worried', intensity: 'soft' },
      isMoving: false,
      movementDirection: 'stop',
      obstacleDetected: !isCliff,
      obstacleDirection: !isCliff ? dir : undefined,
      edgeDetected: isCliff,
      edgeDirection: isCliff ? dir : undefined,
      edgeDistance: isCliff ? 200 : 20,
    }));
    // Non-response-triggering contextUpdate so the model knows why movement stopped without firing a turn
    geminiServiceRef.current?.pushSafetyContextNote(note);
  }, []);

  const getRobotSafetyController = useCallback((): RobotSafetyController => {
    if (!robotSafetyControllerRef.current) {
      robotSafetyControllerRef.current = new RobotSafetyController({
        sendCommand: async (cmd) => {
          if (!bluetoothRobotRef.current?.getConnectionStatus()) return false;
          return bluetoothRobotRef.current.sendCommand(cmd);
        },
        checkFront: async () => {
          const reading = await getVisionSafety().checkEdge('front');
          return {
            detected: reading.detected,
            hazardType: reading.hazardType,
            direction: reading.direction === 'left' || reading.direction === 'right' ? reading.direction : reading.detected ? 'front' : undefined,
            clearestSide: reading.clearestSide,
            reason: reading.reason,
          };
        },
        startMonitoring: (onHazard) => {
          getVisionSafety().startMonitoring((reading) => {
            onHazard({
              detected: reading.detected,
              hazardType: reading.hazardType,
              direction: reading.direction === 'left' || reading.direction === 'right' ? reading.direction : reading.detected ? 'front' : undefined,
              clearestSide: reading.clearestSide,
              reason: reading.reason,
            });
          });
        },
        stopMonitoring: () => {
          getVisionSafety().stopMonitoring();
        },
        onHazardStop: handleHazardStop,
        turnHalf: async ({ isCancelled }) => {
          await performClosedLoopHalfTurn({
            sendCommand: async (cmd) => {
              if (!bluetoothRobotRef.current?.getConnectionStatus()) return false;
              return bluetoothRobotRef.current.sendCommand(cmd);
            },
            fallbackMs: halfTurnMsRef.current,
            isCancelled,
          });
        },
      });
    }
    return robotSafetyControllerRef.current;
  }, [getVisionSafety, handleHazardStop]);

  useEffect(() => {
    return () => {
      visionSafetyRef.current?.dispose();
    };
  }, []);

  useEffect(() => {
    visionSafetyRef.current?.notifyMotionState(Boolean(emoState.isMoving));
  }, [emoState.isMoving]);

  // Use a Ref for enableCamera so the callback always sees the current value
  const enableCameraRef = useRef(enableCamera);
  const musicActiveRef = useRef(false);
  const musicMediaTypeRef = useRef<'music' | 'video'>('music');
  const videoFullscreenRef = useRef(false);
  const musicModeRef = useRef<'original' | 'karaoke'>('original');
  const musicQueueRef = useRef<QueueItem[]>([]);
  const musicHistoryRef = useRef<QueueItem[]>([]);
  const musicCurrentQueryRef = useRef<string | undefined>(undefined);
  const musicSearchEpochRef = useRef<number>(0);
  const musicPlaybackNonceRef = useRef<number>(0);
  const activeTrackMetaRef = useRef<{ queryKey: string; mode: 'original' | 'karaoke'; videoId?: string; title?: string; artist?: string } | null>(null);
  const latestVideoTimeSecRef = useRef<number>(0);
  const latestVideoMetaRef = useRef<{
    videoId?: string;
    title: string;
    channel: string;
    durationSec: number;
    description: string;
    chapters: VideoChapter[];
    transcriptText?: string;
    transcriptFetched?: boolean;
    transcriptPromise?: Promise<string>;
  } | null>(null);
  const [videoChatMessages, setVideoChatMessages] = useState<VideoChatMessage[]>([]);
  const videoChatIdSeqRef = useRef(0);
  const activeVideoUserMsgIdRef = useRef<string | null>(null);
  const activeVideoAssistantMsgIdRef = useRef<string | null>(null);
  const pendingMediaChoiceRef = useRef<{
    query: string;
    mediaType: 'music' | 'video';
    mode: 'original' | 'karaoke';
    startOffset: number;
    items: MediaPickerCandidate[];
  } | null>(null);
  const lastDroppedTurnRetryRef = useRef<{ transcript: string; at: number }>({
    transcript: '',
    at: 0,
  });
  const [mediaPickerState, setMediaPickerState] = useState<{
    isOpen: boolean;
    query: string;
    mediaType: 'music' | 'video';
    items: MediaPickerCandidate[];
  }>({
    isOpen: false,
    query: '',
    mediaType: 'music',
    items: [],
  });
  const WEB_SOURCES_AUTO_DISMISS_MS = 7000;
  const WEB_SOURCES_UNSPOKEN_SAFETY_MS = 12000;
  const [webSourcesState, setWebSourcesState] = useState<ContextOverlayState | null>(null);
  const webSourcesStateRef = useRef<ContextOverlayState | null>(webSourcesState);
  webSourcesStateRef.current = webSourcesState;
  const webSourcesDismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const webSourcesTurnSpokenRef = useRef(false);
  const webSourcesShownAtRef = useRef(0);
  const clearWebSourcesDismissTimer = useCallback(() => {
    if (webSourcesDismissTimerRef.current) {
      clearTimeout(webSourcesDismissTimerRef.current);
      webSourcesDismissTimerRef.current = null;
    }
  }, []);
  const dismissWebSources = useCallback(() => {
    clearWebSourcesDismissTimer();
    webSourcesTurnSpokenRef.current = false;
    webSourcesShownAtRef.current = 0;
    if (webSourcesStateRef.current !== null) {
      webSourcesStateRef.current = null;
      setWebSourcesState(null);
    }
  }, [clearWebSourcesDismissTimer]);
  const showContextOverlay = useCallback((next: ContextOverlayState) => {
    clearWebSourcesDismissTimer();
    webSourcesTurnSpokenRef.current = false;
    webSourcesShownAtRef.current = Date.now();
    webSourcesStateRef.current = next;
    setWebSourcesState(next);
  }, [clearWebSourcesDismissTimer]);
  useEffect(() => {
    return () => clearWebSourcesDismissTimer();
  }, [clearWebSourcesDismissTimer]);
  const workspaceConfigured = isWorkspaceAuthConfigured();
  const [workspaceEmail, setWorkspaceEmail] = useState<string | null>(null);
  const [workspaceConnected, setWorkspaceConnected] = useState<boolean>(false);
  const [workspaceConnecting, setWorkspaceConnecting] = useState<boolean>(false);
  const [workspaceNotice, setWorkspaceNotice] = useState<string | null>(null);
  const workspaceTokenRef = useRef<string | null>(null);
  useEffect(() => {
    return initWorkspaceAuth(
      (signedInUser, accessToken) => {
        workspaceTokenRef.current = accessToken;
        setWorkspaceEmail(signedInUser.email || signedInUser.displayName || 'Google Account');
        setWorkspaceConnected(true);
      },
      () => {
        workspaceTokenRef.current = null;
        setWorkspaceEmail(null);
        setWorkspaceConnected(false);
      }
    );
  }, []);
  const handleConnectWorkspace = useCallback(async (options?: { forceConsent?: boolean; selectAccount?: boolean }) => {
    if (!isWorkspaceAuthConfigured()) {
      setWorkspaceNotice('Google Workspace OAuth setup is still finishing. Please try again after setup completes.');
      return;
    }
    setWorkspaceConnecting(true);
    setWorkspaceNotice(null);
    workspaceTokenRef.current = null;
    try {
      const result = await connectWorkspace({
        forceConsent: options?.forceConsent,
        selectAccount: options?.selectAccount ?? true,
      });
      workspaceTokenRef.current = result.accessToken;
      setWorkspaceEmail(result.user.email || result.user.displayName || 'Google Account');
      setWorkspaceConnected(true);
    } catch (err) {
      setWorkspaceNotice(formatWorkspaceAuthError(err));
    } finally {
      setWorkspaceConnecting(false);
    }
  }, []);
  const handleSwitchWorkspaceAccount = useCallback(async () => {
    if (!isWorkspaceAuthConfigured()) {
      setWorkspaceNotice('Google Workspace OAuth setup is still finishing. Please try again after setup completes.');
      return;
    }
    setWorkspaceConnecting(true);
    setWorkspaceNotice(null);
    workspaceTokenRef.current = null;
    try {
      const result = await switchWorkspaceAccount();
      workspaceTokenRef.current = result.accessToken;
      setWorkspaceEmail(result.user.email || result.user.displayName || 'Google Account');
      setWorkspaceConnected(true);
    } catch (err) {
      workspaceTokenRef.current = null;
      setWorkspaceEmail(null);
      setWorkspaceConnected(false);
      setWorkspaceNotice(formatWorkspaceAuthError(err));
    } finally {
      setWorkspaceConnecting(false);
    }
  }, []);
  const handleDisconnectWorkspace = useCallback(async () => {
    workspaceTokenRef.current = null;
    setWorkspaceEmail(null);
    setWorkspaceConnected(false);
    setWorkspaceNotice(null);
    await disconnectWorkspace();
  }, []);
  const callWorkspaceProxy = useCallback(
    async <T extends { status: WorkspaceToolStatus; message?: string; error?: string }>(
      endpoint: string,
      payload: Record<string, unknown>
    ): Promise<T> => {
      if (!isWorkspaceAuthConfigured()) {
        return {
          status: 'not_configured',
          message:
            'Google Workspace is not set up in this app yet. Finish connecting Google Workspace in Settings first.',
        } as T;
      }
      const token = getWorkspaceAccessToken() || workspaceTokenRef.current;
      if (!token) {
        return {
          status: 'not_connected',
          message:
            'Google Workspace is not connected yet. Open Settings and click Sign in with Google to allow access.',
        } as T;
      }
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
        if (response.status === 401 || data?.status === 'auth_required') {
          clearWorkspaceAccessToken();
          workspaceTokenRef.current = null;
          setWorkspaceEmail(null);
          setWorkspaceConnected(false);
          const msg =
            typeof data?.error === 'string' && data.error.trim()
              ? data.error.trim()
              : 'Your Google Workspace session expired. Please reconnect in Settings.';
          setWorkspaceNotice(msg);
          return { status: 'auth_required', message: msg } as T;
        }
        if (!response.ok) {
          const msg =
            typeof data?.error === 'string' && data.error.trim()
              ? data.error.trim()
              : `Google Workspace request failed (HTTP ${response.status}).`;
          return { status: 'error', error: msg, message: msg } as T;
        }
        return data as T;
      } catch (err) {
        const isAbort = err instanceof DOMException && err.name === 'AbortError';
        const msg = isAbort
          ? 'Google Workspace request timed out. Please try again.'
          : 'Could not reach Google Workspace right now.';
        return { status: 'error', error: msg, message: msg } as T;
      } finally {
        window.clearTimeout(timeoutId);
      }
    },
    []
  );
  const [musicDuckGain, setMusicDuckGain] = useState<number>(1);
  const musicDuckerRef = useRef(createMusicDucker());
  const musicDuckGainRef = useRef<number>(1);
  const musicBaselineRmsRef = useRef<number>(0);
  const musicWarmupRef = useRef<boolean>(false);
  const musicActivePrevForDuckRef = useRef<boolean>(false);
  const [demoAudioConfig, setDemoAudioConfig] = useState<DemoAudioConfig>(() => {
    const envDefaults = resolveInitialDemoAudioConfig(
      (typeof import.meta !== 'undefined' && (import.meta as any).env) || {}
    );
    try {
      const saved = localStorage.getItem(DEMO_CONFIG_STORAGE_KEY);
      return saved ? sanitizeDemoAudioConfig(JSON.parse(saved), envDefaults) : envDefaults;
    } catch {
      return envDefaults;
    }
  });
  const demoAudioConfigRef = useRef<DemoAudioConfig>(demoAudioConfig);
  demoAudioConfigRef.current = demoAudioConfig;
  useEffect(() => {
    try {
      localStorage.setItem(DEMO_CONFIG_STORAGE_KEY, JSON.stringify(demoAudioConfig));
    } catch {
      // Ignore storage errors
    }
  }, [demoAudioConfig]);

  const [audioInputDevices, setAudioInputDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [micDeviceError, setMicDeviceError] = useState<string | null>(null);
  const [isPttPressed, setIsPttPressed] = useState(false);
  const holdToTalkRef = useRef(createHoldToTalkController());

  const [speakerProfile, setSpeakerProfile] = useState<VoiceprintProfile | null>(() => {
    try {
      const saved = localStorage.getItem(VOICEPRINT_STORAGE_KEY);
      if (!saved) return null;
      const parsed = JSON.parse(saved);
      return isValidVoiceprintProfile(parsed) ? parsed : null;
    } catch {
      return null;
    }
  });
  const speakerProfileRef = useRef<VoiceprintProfile | null>(speakerProfile);
  speakerProfileRef.current = speakerProfile;
  const speakerLockGateRef = useRef(createSpeakerLockGate());
  useEffect(() => {
    speakerLockGateRef.current.setProfile(speakerProfile);
  }, [speakerProfile]);
  const voiceprintEnrollerRef = useRef(createVoiceprintEnroller());
  const isEnrollingVoiceprintRef = useRef(false);
  const [isEnrollingVoiceprint, setIsEnrollingVoiceprint] = useState(false);
  const [enrollmentProgress, setEnrollmentProgress] = useState(0);
  const [enrollmentNotice, setEnrollmentNotice] = useState<string | null>(null);
  const lastEnrollProgressUiRef = useRef(0);
  const voiceConfigRef = useRef<VoiceConfig>(voiceConfig);
  const isAISpeakingRef = useRef<boolean>(false);
  const prevSpeakingLoggedRef = useRef<boolean>(false);
  const outputStateChangeHandlerRef = useRef<(() => void) | null>(null);
  const echoCooldownUntilRef = useRef<number>(0);
  const isSessionStartingOrActiveRef = useRef<boolean>(false);
  const lastFaceUpdateAtRef = useRef<number>(0);
  const pendingFaceUpdateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const blinkSwapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const emotionSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestFaceRef = useRef<{ emotion: EmoEmotion; dynamicConfig?: DynamicFaceConfig }>({
    emotion: EmoEmotion.SLEEPY,
    dynamicConfig: { label: 'SLEEPY' }
  });
  const lastGeminiFaceRef = useRef<{ emotion: EmoEmotion; dynamicConfig?: DynamicFaceConfig }>({
    emotion: EmoEmotion.SLEEPY,
    dynamicConfig: { label: 'SLEEPY' }
  });
  const geminiFaceEpochRef = useRef<number>(0);
  const lastAccentAtRef = useRef<number>(0);
  const accentRestoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const obstacleActiveRef = useRef<boolean>(false);
  const isStandbyRef = useRef<boolean>(false);
  const modelCalledFaceInTurnRef = useRef<boolean>(false);
  const modelAffectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const modelAffectInFlightRef = useRef<boolean>(false);
  const modelAffectTurnEpochRef = useRef<number>(0);
  const lastModelAffectPhraseRef = useRef<string>('');
  const questionActiveRef = useRef<{
    qIndex: number;
    startedAt: number;
    moreTextAt: number | null;
    stoppedSpeakingAt: number | null;
  } | null>(null);
  const lastHandledQuestionIndexRef = useRef<number>(-1);
  const questionOffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const affectDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const affectInFlightRef = useRef<boolean>(false);
  const userAffectEpochRef = useRef<number>(0);
  const lastUserAffectPhraseRef = useRef<string>('');
  const explicitAffectActiveRef = useRef<boolean>(false);
  const aiTurnCompletedRef = useRef<boolean>(false);
  const turnAudioCompletedRef = useRef<boolean>(false);
  const turnAudioStartCtxTimeRef = useRef<number | null>(null);
  const turnAudioScheduledEndCtxTimeRef = useRef<number>(0);
  const turnAudioWallStartMsRef = useRef<number | null>(null);
  const turnHasAudioRef = useRef<boolean>(false);
  const lastAudioResumeAttemptRef = useRef<number>(0);
  const micWarmupUntilRef = useRef<number>(0);
  const manualActiveDirRef = useRef<string | null>(null);
  const lastJoystickCommandRef = useRef<JoystickDirection>('stop');

  const lastVolumeUpdateRef = useRef<number>(0);
  const isMicMutedRef = useRef(false);

  // Advanced VAD & Silence Logic Refs
  const lastVoiceActivityTimeRef = useRef<number>(0);
  const lastInteractionTimeRef = useRef<number>(Date.now());
  const isUserSpeakingRef = useRef<boolean>(false);
  const wasUserSpeakingRef = useRef<boolean>(false);
  const ECHO_TAIL_GUARD_MS = 900;
  const noiseFloorRef = useRef<number>(0.006);
  const peakRmsSinceUpdateRef = useRef<number>(0);
  const vadStateRef = useRef(createVadState());
  const isStreamingAudioTurnRef = useRef<boolean>(false);
  const voicedMsInTurnRef = useRef<number>(0);
  const turnHadCattechSpeakingRef = useRef<boolean>(false);
  const lastQuestionAskedAtRef = useRef<number | null>(null);
  const voiceGateRef = useRef(createVoiceGate({ sampleRate: 16000 }));
  const sileroVadRef = useRef(createSileroVad());
  const frameChunkerRef = useRef(createFrameChunker(SILERO_FRAME_SAMPLES));
  const latestNeuralProbRef = useRef<number | null>(null);
  const speechDecisionRef = useRef(
    createSpeechDecision({
      getSpeechProb: () => latestNeuralProbRef.current,
      sampleRate: 16000,
      hangoverMs: TURN_HANGOVER_MS,
    })
  );
  const vadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const vadQueuedFramesRef = useRef<number>(0);
  const gateActivePrevRef = useRef<boolean>(false);
  const gatePassedPrevRef = useRef<boolean>(false);
  const lastGatePassedAtRef = useRef<number>(0);
  const manualInterruptAtRef = useRef<number>(0);
  const pendingInterruptRef = useRef<boolean>(false);
  const pendingInterruptStartedAtRef = useRef<number>(0);
  const isSoftAudioSuspendedRef = useRef<boolean>(false);
  const continuousVoicedStartAtRef = useRef<number>(0);
  const pendingInterruptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingInterruptGateStayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const softPauseWallStartMsRef = useRef<number | null>(null);
  const outputSuspendPromiseRef = useRef<Promise<void> | null>(null);
  const lastGateVoicedAtRef = useRef<number>(0);
  const serverSentInterruptedDuringPauseRef = useRef<boolean>(false);
  const serverSentReplyOrToolDuringPauseRef = useRef<boolean>(false);
  const hasNonBackchannelTranscriptInPauseRef = useRef<boolean>(false);
  const backchannelTranscriptDuringPauseRef = useRef<boolean>(false);
  const sawRealUserTranscriptInPauseRef = useRef<boolean>(false);
  const turnCompletedBeforeServerInterruptRef = useRef<boolean>(false);
  const suppressInterruptedTurnRef = useRef<boolean>(false);
  const suppressedAtRef = useRef<number>(0);
  const suppressFailsafeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressFirstTranscriptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const firstConfirmingTranscriptAtRef = useRef<number | null>(null);
  const latestUtteranceFirstTranscriptAtRef = useRef<number | null>(null);
  const lastServerBoundaryAtRef = useRef<number>(0);
  const sawServerBoundarySinceSuppressRef = useRef<boolean>(false);
  const heldSuppressedChunksRef = useRef<
    Array<{ buffer: AudioBuffer; arrivedAt: number; durationSec: number }>
  >([]);
  const heldSuppressedDurationSecRef = useRef<number>(0);
  const heldSuppressedCaptionRef = useRef<string>('');
  const heldSuppressedCaptionAtRef = useRef<number>(0);
  const HELD_SUPPRESSED_MAX_SEC = 12;
  const playAudioBufferRef = useRef<(buffer: AudioBuffer) => void>(() => {});
  const applyReplayedModelTextRef = useRef<(cleanText: string) => void>(() => {});
  const audioDropStatsRef = useRef<{
    total: number;
    lastLoggedAt: number;
    counts: Record<'suppress' | 'music' | 'ctx suspended' | 'paused', number>;
  }>({
    total: 0,
    lastLoggedAt: 0,
    counts: { suppress: 0, music: 0, 'ctx suspended': 0, paused: 0 },
  });
  const turnPlayedAudibleAudioRef = useRef<boolean>(false);
  const turnCaptionAppearedRef = useRef<boolean>(false);
  const turnLoggedNoAudibleAudioRef = useRef<boolean>(false);
  const noAudibleAudioCheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingContinueAfterPlaybackRef = useRef<{ allowed: boolean } | null>(null);
  const lastContinueSentRef = useRef<{ instruction: string; sentAt: number } | null>(null);
  const latestUtteranceTranscriptRef = useRef<string>('');
  const lastConfirmedInterruptRef = useRef<ConfirmedInterruptState | null>(null);
  const hasRealAiReplyAfterConfirmRef = useRef<boolean>(false);

  const resetTurnAudioStats = useCallback(() => {
    audioDropStatsRef.current = {
      total: 0,
      lastLoggedAt: 0,
      counts: { suppress: 0, music: 0, 'ctx suspended': 0, paused: 0 },
    };
    turnPlayedAudibleAudioRef.current = false;
    turnCaptionAppearedRef.current = false;
    turnLoggedNoAudibleAudioRef.current = false;
    if (noAudibleAudioCheckTimerRef.current) {
      clearTimeout(noAudibleAudioCheckTimerRef.current);
      noAudibleAudioCheckTimerRef.current = null;
    }
  }, []);

  const recordAudioDrop = useCallback(
    (reason: 'suppress' | 'music' | 'ctx suspended' | 'paused') => {
      const stats = audioDropStatsRef.current;
      const prevCount = stats.counts[reason];
      stats.counts[reason] = prevCount + 1;
      stats.total += 1;
      const now = Date.now();
      if (prevCount === 0 || now - stats.lastLoggedAt >= 400) {
        stats.lastLoggedAt = now;
        console.log('[audio] drop', reason, {
          count: stats.counts[reason],
          counts: { ...stats.counts },
        });
      }
    },
    []
  );

  const checkNoAudibleAudioPlayed = useCallback(() => {
    if (
      turnCaptionAppearedRef.current &&
      !turnPlayedAudibleAudioRef.current &&
      !turnLoggedNoAudibleAudioRef.current
    ) {
      turnLoggedNoAudibleAudioRef.current = true;
      console.log('[audio] reply had text but no audible chunk played');
    }
  }, []);

  const pushHeldSuppressedChunk = useCallback((buffer: AudioBuffer) => {
    const durationSec = Number.isFinite(buffer.duration) ? Math.max(0, buffer.duration) : 0;
    heldSuppressedChunksRef.current.push({
      buffer,
      arrivedAt: Date.now(),
      durationSec,
    });
    heldSuppressedDurationSecRef.current += durationSec;
    while (
      heldSuppressedChunksRef.current.length > 1 &&
      heldSuppressedDurationSecRef.current > HELD_SUPPRESSED_MAX_SEC
    ) {
      const removed = heldSuppressedChunksRef.current.shift();
      if (removed) {
        heldSuppressedDurationSecRef.current = Math.max(
          0,
          heldSuppressedDurationSecRef.current - removed.durationSec
        );
      }
    }
  }, []);

  const clearSuppressInterruptedTurn = useCallback(
    (reason: string, options?: { boundaryAt?: number }) => {
      if (suppressFailsafeTimerRef.current) {
        clearTimeout(suppressFailsafeTimerRef.current);
        suppressFailsafeTimerRef.current = null;
      }
      if (suppressFirstTranscriptTimerRef.current) {
        clearTimeout(suppressFirstTranscriptTimerRef.current);
        suppressFirstTranscriptTimerRef.current = null;
      }
      const wasSuppressed = suppressInterruptedTurnRef.current;
      const heldChunks = heldSuppressedChunksRef.current;
      const heldCaption = heldSuppressedCaptionRef.current;
      const heldCaptionAt = heldSuppressedCaptionAtRef.current;
      const firstTranscriptAt = firstConfirmingTranscriptAtRef.current;
      const sawBoundary = sawServerBoundarySinceSuppressRef.current;
      const boundaryAt = options?.boundaryAt ?? lastServerBoundaryAtRef.current;

      suppressInterruptedTurnRef.current = false;
      suppressedAtRef.current = 0;
      firstConfirmingTranscriptAtRef.current = null;
      lastServerBoundaryAtRef.current = 0;
      sawServerBoundarySinceSuppressRef.current = false;
      heldSuppressedChunksRef.current = [];
      heldSuppressedDurationSecRef.current = 0;
      heldSuppressedCaptionRef.current = '';
      heldSuppressedCaptionAtRef.current = 0;

      if (wasSuppressed) {
        console.log('[suppress]', 'cleared', reason);
      }

      if (!wasSuppressed || (heldChunks.length === 0 && !heldCaption)) {
        return;
      }

      if (reason === 'session_reset' || reason === 'manual_interrupt') {
        return;
      }

      const hasBoundary = options?.boundaryAt !== undefined || sawBoundary;
      const toReplay = hasBoundary
        ? heldChunks.filter(c => c.arrivedAt > boundaryAt)
        : firstTranscriptAt !== null
          ? heldChunks.filter(c => c.arrivedAt >= firstTranscriptAt)
          : heldChunks;
      const canReplayHeldCaptionFromTranscript =
        reason === 'turn_complete' &&
        firstTranscriptAt !== null &&
        heldCaptionAt >= firstTranscriptAt;

      if (
        toReplay.length > 0 &&
        !(musicActiveRef.current && musicMediaTypeRef.current !== 'video' && musicModeRef.current === 'original')
      ) {
        for (const item of toReplay) {
          const ch = item.buffer.getChannelData(0);
          for (let i = 0; i < ch.length; i++) {
            if (Math.abs(ch[i]) >= 0.01) {
              hasRealAiReplyAfterConfirmRef.current = true;
              break;
            }
          }
          playAudioBufferRef.current(item.buffer);
        }
        if (heldCaption) {
          applyReplayedModelTextRef.current(heldCaption);
        }
      } else if ((!hasBoundary || canReplayHeldCaptionFromTranscript) && heldCaption) {
        applyReplayedModelTextRef.current(heldCaption);
      }
    },
    []
  );

  const scheduleFirstTranscriptSuppressClear = useCallback(
    (firstTranscriptAt: number) => {
      if (suppressFirstTranscriptTimerRef.current) {
        clearTimeout(suppressFirstTranscriptTimerRef.current);
        suppressFirstTranscriptTimerRef.current = null;
      }
      const delayMs = Math.max(0, firstTranscriptAt + 400 - Date.now());
      suppressFirstTranscriptTimerRef.current = setTimeout(() => {
        suppressFirstTranscriptTimerRef.current = null;
        clearSuppressInterruptedTurn('first_transcript_400ms');
      }, delayMs);
    },
    [clearSuppressInterruptedTurn]
  );

  const setSuppressInterruptedTurn = useCallback(
    (reason: string, firstConfirmingTranscriptAt?: number | null) => {
      if (suppressFailsafeTimerRef.current) {
        clearTimeout(suppressFailsafeTimerRef.current);
        suppressFailsafeTimerRef.current = null;
      }
      if (suppressFirstTranscriptTimerRef.current) {
        clearTimeout(suppressFirstTranscriptTimerRef.current);
        suppressFirstTranscriptTimerRef.current = null;
      }
      suppressInterruptedTurnRef.current = true;
      suppressedAtRef.current = Date.now();
      firstConfirmingTranscriptAtRef.current = firstConfirmingTranscriptAt ?? null;
      lastServerBoundaryAtRef.current = 0;
      sawServerBoundarySinceSuppressRef.current = false;
      heldSuppressedChunksRef.current = [];
      heldSuppressedDurationSecRef.current = 0;
      heldSuppressedCaptionRef.current = '';
      console.log('[suppress]', 'set', reason);
      suppressFailsafeTimerRef.current = setTimeout(() => {
        suppressFailsafeTimerRef.current = null;
        clearSuppressInterruptedTurn('failsafe_2.5s');
      }, SUPPRESS_FAILSAFE_MS);
      if (firstConfirmingTranscriptAtRef.current !== null) {
        scheduleFirstTranscriptSuppressClear(firstConfirmingTranscriptAtRef.current);
      }
    },
    [clearSuppressInterruptedTurn, scheduleFirstTranscriptSuppressClear]
  );

  // Autonomous Motion Ref
  const autoMoveTimeoutRef = useRef<any>(null);

  const resetMusicDucking = useCallback(() => {
    musicDuckerRef.current.reset();
    musicBaselineRmsRef.current = 0;
    musicWarmupRef.current = false;
    musicActivePrevForDuckRef.current = false;
    if (musicDuckGainRef.current !== 1) {
      musicDuckGainRef.current = 1;
      setMusicDuckGain(1);
    }
  }, []);

  useEffect(() => {
    voiceConfigRef.current = voiceConfig;
  }, [voiceConfig]);

  useEffect(() => {
    isMicMutedRef.current = isMicMuted;
    if (isMicMuted) {
      isUserSpeakingRef.current = false;
      wasUserSpeakingRef.current = false;
      gateActivePrevRef.current = false;
      gatePassedPrevRef.current = false;
      turnHadCattechSpeakingRef.current = false;
      frameChunkerRef.current.reset();
      sileroVadRef.current.reset();
      speechDecisionRef.current.resetWindow();
      latestNeuralProbRef.current = null;
      voiceGateRef.current.resetWindow();
      resetMusicDucking();
      clearSuppressInterruptedTurn('voice_gate_reset');
      holdToTalkRef.current.reset();
      setIsPttPressed(false);
      speakerLockGateRef.current.resetWindow();
      setEmoState(prev => {
        if (!prev.isListening && !prev.isThinking && prev.volumeLevel === 0) return prev;
        return { ...prev, isListening: false, isThinking: false, volumeLevel: 0 };
      });
    }
  }, [clearSuppressInterruptedTurn, isMicMuted, resetMusicDucking]);

  const refreshAudioInputDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setAudioInputDevices([]);
      setMicDeviceError('Microphone device list unavailable in this browser.');
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const inputs = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Microphone ${idx + 1}`,
        }));
      setAudioInputDevices(inputs);
      setMicDeviceError(null);
    } catch {
      setMicDeviceError('Unable to list microphones. Check browser permissions.');
    }
  }, []);

  useEffect(() => {
    if (showSettings) {
      void refreshAudioInputDevices();
    }
  }, [showSettings, refreshAudioInputDevices]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.addEventListener) return;
    const handleDeviceChange = () => {
      void refreshAudioInputDevices();
    };
    navigator.mediaDevices.addEventListener('devicechange', handleDeviceChange);
    return () => {
      navigator.mediaDevices.removeEventListener('devicechange', handleDeviceChange);
    };
  }, [refreshAudioInputDevices]);

  const startVoiceprintEnrollment = useCallback(() => {
    if (!isSessionStartingOrActiveRef.current) {
      setEnrollmentNotice('Start a session first to record a 2.8s voice sample.');
      return;
    }
    voiceprintEnrollerRef.current.reset();
    isEnrollingVoiceprintRef.current = true;
    lastEnrollProgressUiRef.current = 0;
    setIsEnrollingVoiceprint(true);
    setEnrollmentProgress(0);
    setEnrollmentNotice('Speak naturally for ~3 seconds...');
  }, []);

  const resetVoiceprint = useCallback(() => {
    isEnrollingVoiceprintRef.current = false;
    voiceprintEnrollerRef.current.reset();
    speakerLockGateRef.current.reset();
    setIsEnrollingVoiceprint(false);
    setEnrollmentProgress(0);
    setSpeakerProfile(null);
    setEnrollmentNotice('Voiceprint cleared.');
    try {
      localStorage.removeItem(VOICEPRINT_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleHoldToTalkStart = useCallback(() => {
    if (!demoAudioConfigRef.current.holdToTalkEnabled || !isSessionStartingOrActiveRef.current || isMicMutedRef.current) {
      return;
    }
    const useManualVad = Boolean(demoAudioConfigRef.current.manualVadEnabled);
    const res = holdToTalkRef.current.press(useManualVad);
    if (!res.started) return;
    setIsPttPressed(true);
    if (
      isAISpeakingRef.current ||
      audioSourcesRef.current.length > 0 ||
      pendingOutputBuffersRef.current.length > 0
    ) {
      triggerManualInterrupt();
    }
    if (geminiServiceRef.current && audioContextRef.current?.state === 'running') {
      if (res.emitActivityStart) {
        geminiServiceRef.current.sendActivityStart();
      }
      for (const preFrame of res.preRollFrames) {
        geminiServiceRef.current.sendAudioChunk(preFrame, false);
      }
    }
    isStreamingAudioTurnRef.current = true;
    isUserSpeakingRef.current = true;
    wasUserSpeakingRef.current = true;
    cancelPetIdleRef.current(true);
    lastInteractionTimeRef.current = Date.now();
    lastVoiceActivityTimeRef.current = Date.now();
    setEmoState(prev => (prev.isListening ? prev : { ...prev, isListening: true, isThinking: false }));
  }, []);

  const handleHoldToTalkEnd = useCallback(() => {
    const useManualVad = Boolean(demoAudioConfigRef.current.manualVadEnabled);
    const res = holdToTalkRef.current.release(useManualVad);
    if (!res.ended) return;
    setIsPttPressed(false);
    const wasStreaming = isStreamingAudioTurnRef.current;
    isStreamingAudioTurnRef.current = false;
    isUserSpeakingRef.current = false;
    wasUserSpeakingRef.current = false;
    voicedMsInTurnRef.current = 0;
    if (geminiServiceRef.current && (wasStreaming || res.emitActivityEnd)) {
      if (res.emitActivityEnd) {
        geminiServiceRef.current.sendActivityEnd();
      } else if (res.emitAudioStreamEnd) {
        geminiServiceRef.current.completeAudioTurn();
      }
      clearSuppressInterruptedTurn('complete_audio_turn');
    }
    setEmoState(prev => {
      if (prev.isSpeaking) return prev;
      return { ...prev, isListening: false, isThinking: wasStreaming, volumeLevel: 0 };
    });
  }, [clearSuppressInterruptedTurn]);

  useEffect(() => {
    if (!emoState.isConnected || !demoAudioConfig.holdToTalkEnabled) {
      if (holdToTalkRef.current.isActive()) {
        handleHoldToTalkEnd();
      }
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat) return;
      if (isEditableKeyboardTarget(e.target)) return;
      e.preventDefault();
      handleHoldToTalkStart();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      if (isEditableKeyboardTarget(e.target)) return;
      e.preventDefault();
      handleHoldToTalkEnd();
    };
    const onBlur = () => {
      if (holdToTalkRef.current.isActive()) {
        handleHoldToTalkEnd();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [emoState.isConnected, demoAudioConfig.holdToTalkEnabled, handleHoldToTalkStart, handleHoldToTalkEnd]);

  useEffect(() => {
    if (!error) return;
    const timer = setTimeout(() => {
      setError(null);
    }, 7000);
    return () => clearTimeout(timer);
  }, [error]);

  useEffect(() => {
    enableCameraRef.current = enableCamera;
  }, [enableCamera]);

  useEffect(() => {
    const nextMusicActive = emoState.musicState?.isActive || false;
    musicActiveRef.current = nextMusicActive;
    musicMediaTypeRef.current = emoState.musicState?.mediaType === 'video' ? 'video' : 'music';
    videoFullscreenRef.current = Boolean(emoState.musicState?.isVideoFullscreen);
    if (!nextMusicActive) {
      resetMusicDucking();
    }
    if (emoState.musicState?.mode) {
      musicModeRef.current = emoState.musicState.mode;
    }
  }, [emoState.musicState?.isActive, emoState.musicState?.mediaType, emoState.musicState?.isVideoFullscreen, emoState.musicState?.mode, resetMusicDucking]);

  useEffect(() => {
    latestFaceRef.current = { emotion: emoState.emotion, dynamicConfig: emoState.dynamicConfig };
  }, [emoState.emotion, emoState.dynamicConfig]);

  useEffect(() => {
    obstacleActiveRef.current = emoState.obstacleDetected || false;
  }, [emoState.obstacleDetected]);

  useEffect(() => {
    const buffer = new Float32Array(new ArrayBuffer(256 * 4));
    let rafId = 0;

    const tick = () => {
      const analyser = outputAnalyserRef.current;
      const ctx = outputAudioContextRef.current;
      let rms = 0;

      if (analyser && ctx && ctx.state === 'running') {
        analyser.getFloatTimeDomainData(buffer);
        let sum = 0;
        for (let i = 0; i < buffer.length; i++) {
          const sample = buffer[i];
          sum += sample * sample;
        }
        rms = Math.sqrt(sum / buffer.length);
      }

      const prev = outputLevelRef.current;
      const alpha = rms > prev ? 0.55 : 0.14;
      const smoothed = prev + alpha * (rms - prev);
      outputLevelRef.current = smoothed < 0.0005 ? 0 : smoothed;

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, []);

  useEffect(() => {
    if (emoState.isSpeaking || emoState.isListening || emoState.isMoving || emoState.isThinking) {
      lastInteractionTimeRef.current = Date.now();
    }
  }, [emoState.isSpeaking, emoState.isListening, emoState.isMoving, emoState.isThinking]);

  useEffect(() => {
    clearWebSourcesDismissTimer();
    if (!webSourcesState) {
      webSourcesTurnSpokenRef.current = false;
      webSourcesShownAtRef.current = 0;
      return;
    }
    if (emoState.isSpeaking) {
      webSourcesTurnSpokenRef.current = true;
      return;
    }
    const delayMs = webSourcesTurnSpokenRef.current
      ? WEB_SOURCES_AUTO_DISMISS_MS
      : WEB_SOURCES_UNSPOKEN_SAFETY_MS;
    webSourcesDismissTimerRef.current = setTimeout(() => {
      webSourcesDismissTimerRef.current = null;
      webSourcesTurnSpokenRef.current = false;
      webSourcesShownAtRef.current = 0;
      webSourcesStateRef.current = null;
      setWebSourcesState(null);
    }, delayMs);
    return () => clearWebSourcesDismissTimer();
  }, [webSourcesState, emoState.isSpeaking, clearWebSourcesDismissTimer]);

  const captionChunks = React.useMemo(() => splitCaptionChunks(liveAIResponse), [liveAIResponse]);
  const totalCaptionChars = captionChunks.length > 0 ? captionChunks[captionChunks.length - 1].end : 0;

  const typedCountRef = useRef(0);
  typedCountRef.current = typedCount;

  useEffect(() => {
    if (!liveAIResponse) {
      if (typedCountRef.current !== 0) setTypedCount(0);
      return;
    }
    if (typedCountRef.current > totalCaptionChars) {
      setTypedCount(totalCaptionChars);
      return;
    }
    if (typedCountRef.current >= totalCaptionChars) {
      return;
    }

    let rafId = 0;
    let lastFallbackAt = performance.now();

    const step = (nowMs: number) => {
      if (pendingInterruptRef.current && isSoftAudioSuspendedRef.current) {
        lastFallbackAt = nowMs;
        rafId = requestAnimationFrame(step);
        return;
      }
      const current = typedCountRef.current;
      if (current >= totalCaptionChars) {
        return;
      }

      const ctx = outputAudioContextRef.current;
      const startTime = turnAudioStartCtxTimeRef.current;
      const endTime = turnAudioScheduledEndCtxTimeRef.current;

      if (turnHasAudioRef.current && ctx && startTime !== null && endTime > startTime && totalCaptionChars > 0) {
        const duration = Math.max(0.05, endTime - startTime);
        const ctxElapsed = Math.max(0, ctx.currentTime - startTime);
        const wallElapsed =
          turnAudioWallStartMsRef.current !== null &&
          nowMs - turnAudioWallStartMsRef.current > 180
            ? (nowMs - turnAudioWallStartMsRef.current) / 1000
            : 0;
        const elapsed = Math.max(ctxElapsed, wallElapsed);
        const overallProgress = Math.min(1, elapsed / duration);
        const linearPos = overallProgress * totalCaptionChars;

        const chunkIdx = captionChunks.findIndex(c => linearPos <= c.end);
        const idx = chunkIdx >= 0 ? chunkIdx : captionChunks.length - 1;
        const chunk = captionChunks[idx];

        let nextTarget = Math.min(totalCaptionChars, Math.round(linearPos));
        if (chunk) {
          const chunkLen = Math.max(1, chunk.end - chunk.start);
          const chunkDurationSec = (chunkLen / totalCaptionChars) * duration;
          const isLastChunk = idx === captionChunks.length - 1;
          const holdTargetSec = isLastChunk ? 0.22 : 0.34;
          const maxHoldFraction = isLastChunk ? 0.18 : 0.28;
          const holdFraction = Math.min(maxHoldFraction, holdTargetSec / Math.max(0.4, chunkDurationSec));
          const localProgress = Math.max(0, Math.min(1, (linearPos - chunk.start) / chunkLen));
          const typingProgress = Math.min(1, localProgress / Math.max(0.5, 1 - holdFraction));
          nextTarget = Math.min(chunk.end, chunk.start + Math.round(typingProgress * chunkLen));
        }

        if (nextTarget > current) {
          let next = Math.min(nextTarget, current + 2);
          if (chunk && current < chunk.end && next > chunk.end) {
            next = chunk.end;
          }
          if (chunk) {
            const localStart = Math.max(0, current - chunk.start);
            const localEnd = Math.max(localStart, next - chunk.start);
            for (let i = localStart; i < localEnd - 1; i++) {
              const ch = chunk.text[i];
              if (ch === '?' || ch === '？') {
                next = chunk.start + i + 1;
                break;
              }
            }
          }
          typedCountRef.current = next;
          setTypedCount(next);
        }
      } else if (
        !isAISpeakingRef.current &&
        audioSourcesRef.current.length === 0 &&
        (aiTurnCompletedRef.current || turnAudioCompletedRef.current)
      ) {
        if (nowMs - lastFallbackAt >= 18) {
          lastFallbackAt = nowMs;
          const next = Math.min(totalCaptionChars, current + 1);
          typedCountRef.current = next;
          setTypedCount(next);
        }
      } else if (nowMs - lastFallbackAt >= 55) {
        lastFallbackAt = nowMs;
        const next = Math.min(totalCaptionChars, current + 1);
        typedCountRef.current = next;
        setTypedCount(next);
      }

      if (typedCountRef.current < totalCaptionChars) {
        rafId = requestAnimationFrame(step);
      }
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [liveAIResponse, captionChunks, totalCaptionChars]);

  useEffect(() => {
    if (!liveAIResponse || emoState.isSpeaking || typedCount < totalCaptionChars) {
      return;
    }
    const timer = setTimeout(() => {
      liveAIResponseRef.current = '';
      setLiveAIResponse('');
      setTypedCount(0);
    }, 3500);
    return () => clearTimeout(timer);
  }, [liveAIResponse, emoState.isSpeaking, typedCount, totalCaptionChars]);

  const cumulativeShownCaption = React.useMemo(() => {
    if (!liveAIResponse || typedCount <= 0 || captionChunks.length === 0) return '';
    const parts: string[] = [];
    for (const chunk of captionChunks) {
      if (typedCount <= chunk.start) break;
      parts.push(chunk.text.slice(0, Math.min(chunk.text.length, typedCount - chunk.start)));
    }
    return parts.join(' ');
  }, [liveAIResponse, captionChunks, typedCount]);

  const activeCaptionChunk = captionChunks.find(c => typedCount <= c.end) ?? captionChunks[captionChunks.length - 1];
  const visibleCaption = activeCaptionChunk
    ? activeCaptionChunk.text.slice(0, Math.max(0, Math.min(activeCaptionChunk.text.length, typedCount - activeCaptionChunk.start)))
    : '';
  const isTypingCaption = Boolean(liveAIResponse && activeCaptionChunk && typedCount < activeCaptionChunk.end);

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
        const robot = bluetoothRobotRef.current;
        if (robot?.getConnectionStatus()) {
          const action = Math.random() < 0.5 ? 'left' : 'right';
          void robot.sendCommand(action).then(() => {
            setTimeout(() => {
              void robot.sendCommand('stop');
            }, 300);
          });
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


  const clearEmotionSettleTimer = useCallback(() => {
    if (emotionSettleTimerRef.current) {
      clearTimeout(emotionSettleTimerRef.current);
      emotionSettleTimerRef.current = null;
    }
  }, []);

  const swapEmotion = useCallback((
    emotion: EmoEmotion,
    config: DynamicFaceConfig,
    options?: {
      guard?: (prev: EmoState) => boolean;
      afterSwap?: () => void;
    }
  ) => {
    const current = latestFaceRef.current;
    const nextConfigJson = JSON.stringify(config || {});
    if (current.emotion === emotion && JSON.stringify(current.dynamicConfig || {}) === nextConfigJson) {
      return;
    }

    setBlinkTrigger(n => n + 1);
    if (blinkSwapTimerRef.current) {
      clearTimeout(blinkSwapTimerRef.current);
    }
    blinkSwapTimerRef.current = setTimeout(() => {
      blinkSwapTimerRef.current = null;
      setEmoState(prev => {
        if (options?.guard && !options.guard(prev)) {
          return prev;
        }
        if (prev.emotion === emotion && JSON.stringify(prev.dynamicConfig || {}) === nextConfigJson) {
          return prev;
        }
        return { ...prev, emotion, dynamicConfig: config };
      });
      options?.afterSwap?.();
    }, 90);
  }, []);

  const logSpeakingChange = useCallback(
    (nextSpeaking: boolean, reason: 'chunk' | 'onended' | 'watchdog' | 'interrupt' | 'stop') => {
      if (prevSpeakingLoggedRef.current !== nextSpeaking) {
        prevSpeakingLoggedRef.current = nextSpeaking;
        console.log(`[App] isSpeaking -> ${nextSpeaking} (${reason}) @ ${new Date().toISOString()}`);
      }
    },
    []
  );

  const clearQueueAutoCloseTimer = useCallback(() => {
    if (queueAutoCloseTimerRef.current) {
      clearTimeout(queueAutoCloseTimerRef.current);
      queueAutoCloseTimerRef.current = null;
    }
  }, []);

  const openQueuePanelFor8s = useCallback(() => {
    console.log('[App] openQueuePanelFor8s -> isQueueOpen = true (8s timer)');
    clearQueueAutoCloseTimer();
    setIsQueueOpen(true);
    queueAutoCloseTimerRef.current = setTimeout(() => {
      queueAutoCloseTimerRef.current = null;
      setIsQueueOpen(false);
    }, 8000);
  }, [clearQueueAutoCloseTimer]);

  const closeQueuePanel = useCallback(() => {
    console.log('[App] closeQueuePanel -> isQueueOpen = false');
    clearQueueAutoCloseTimer();
    setIsQueueOpen(false);
  }, [clearQueueAutoCloseTimer]);

  const handleToggleQueueOpen = useCallback(() => {
    clearQueueAutoCloseTimer();
    setIsQueueOpen(prev => {
      const next = !prev;
      console.log('[App] handleToggleQueueOpen ->', next);
      return next;
    });
  }, [clearQueueAutoCloseTimer]);

  const resetFaceToNeutralForMusic = useCallback(() => {
    clearEmotionSettleTimer();
    if (pendingFaceUpdateTimerRef.current) {
      clearTimeout(pendingFaceUpdateTimerRef.current);
      pendingFaceUpdateTimerRef.current = null;
    }
    if (accentRestoreTimerRef.current) {
      clearTimeout(accentRestoreTimerRef.current);
      accentRestoreTimerRef.current = null;
    }
    if (blinkSwapTimerRef.current) {
      clearTimeout(blinkSwapTimerRef.current);
      blinkSwapTimerRef.current = null;
    }
    geminiFaceEpochRef.current += 1;
    lastGeminiFaceRef.current = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
    setEmoState(prev =>
      prev.isThinking || prev.isQuestioning
        ? { ...prev, isThinking: false, isQuestioning: false }
        : prev
    );
    swapEmotion(EmoEmotion.NEUTRAL, { label: 'NEUTRAL' });
  }, [clearEmotionSettleTimer, swapEmotion]);

  const resumeRestingFaceAfterMusic = useCallback(() => {
    clearEmotionSettleTimer();
    if (pendingFaceUpdateTimerRef.current) {
      clearTimeout(pendingFaceUpdateTimerRef.current);
      pendingFaceUpdateTimerRef.current = null;
    }
    if (accentRestoreTimerRef.current) {
      clearTimeout(accentRestoreTimerRef.current);
      accentRestoreTimerRef.current = null;
    }
    if (blinkSwapTimerRef.current) {
      clearTimeout(blinkSwapTimerRef.current);
      blinkSwapTimerRef.current = null;
    }
    geminiFaceEpochRef.current += 1;
    lastGeminiFaceRef.current = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
    swapEmotion(EmoEmotion.NEUTRAL, { label: 'NEUTRAL' });
  }, [clearEmotionSettleTimer, swapEmotion]);

  const scheduleEmotionSettle = useCallback((emotionHint?: EmoEmotion) => {
    clearEmotionSettleTimer();
    if (musicActiveRef.current) {
      return;
    }
    let delayMs = 3800;
    if (emotionHint === EmoEmotion.EXCITED || emotionHint === EmoEmotion.FUNNY || emotionHint === EmoEmotion.HAPPY) {
      delayMs = 5000;
    } else if (emotionHint === EmoEmotion.ANGRY) {
      delayMs = 4000;
    } else if (emotionHint === EmoEmotion.SAD) {
      delayMs = 6000;
    }

    emotionSettleTimerRef.current = setTimeout(() => {
      emotionSettleTimerRef.current = null;
      if (musicActiveRef.current) {
        return;
      }
      const current = latestFaceRef.current;
      if (
        current.emotion === EmoEmotion.NEUTRAL ||
        current.emotion === EmoEmotion.SLEEPY ||
        current.emotion === EmoEmotion.NAP
      ) {
        return;
      }

      swapEmotion(
        EmoEmotion.NEUTRAL,
        { label: 'NEUTRAL' },
        {
          guard: prev =>
            prev.isConnected &&
            !prev.isSpeaking &&
            !prev.isThinking &&
            !prev.musicState?.isActive &&
            prev.emotion !== EmoEmotion.NEUTRAL &&
            prev.emotion !== EmoEmotion.SLEEPY &&
            prev.emotion !== EmoEmotion.NAP,
          afterSwap: () => {
            lastGeminiFaceRef.current = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
          }
        }
      );
    }, delayMs);
  }, [clearEmotionSettleTimer, swapEmotion]);

  const applyFaceUpdateSmoothly = useCallback((emotion: EmoEmotion, config: DynamicFaceConfig) => {
    const now = Date.now();
    const elapsed = now - lastFaceUpdateAtRef.current;
    const MIN_FACE_UPDATE_GAP_MS = 150;

    clearEmotionSettleTimer();

    if (pendingFaceUpdateTimerRef.current) {
      clearTimeout(pendingFaceUpdateTimerRef.current);
      pendingFaceUpdateTimerRef.current = null;
    }

    const commit = () => {
      if (musicActiveRef.current) {
        return;
      }
      swapEmotion(emotion, config, {
        afterSwap: () => {
          lastFaceUpdateAtRef.current = Date.now();
          if (!musicActiveRef.current && !isAISpeakingRef.current && audioSourcesRef.current.length === 0) {
            scheduleEmotionSettle(emotion);
          }
        }
      });
    };

    if (elapsed >= MIN_FACE_UPDATE_GAP_MS) {
      commit();
      return;
    }

    pendingFaceUpdateTimerRef.current = setTimeout(commit, MIN_FACE_UPDATE_GAP_MS - elapsed);
  }, [clearEmotionSettleTimer, scheduleEmotionSettle, swapEmotion]);

  const clearQuestionOffTimer = useCallback(() => {
    if (questionOffTimerRef.current) {
      clearTimeout(questionOffTimerRef.current);
      questionOffTimerRef.current = null;
    }
  }, []);

  const restoreLastModelFace = useCallback(() => {
    if (musicActiveRef.current) return;
    const last = lastGeminiFaceRef.current;
    if (!last || latestFaceRef.current.emotion === EmoEmotion.NAP) return;
    swapEmotion(last.emotion, last.dynamicConfig ?? { label: String(last.emotion).toUpperCase() }, {
      guard: prev =>
        prev.isConnected &&
        !prev.musicState?.isActive &&
        prev.emotion !== EmoEmotion.NAP,
    });
  }, [swapEmotion]);

  const cancelPetIdleBehavior = useCallback((restoreFace = true) => {
    if (petIdleNextTimerRef.current) {
      clearTimeout(petIdleNextTimerRef.current);
      petIdleNextTimerRef.current = null;
    }
    if (petIdleStepTimersRef.current.length > 0) {
      for (const timer of petIdleStepTimersRef.current) {
        clearTimeout(timer);
      }
      petIdleStepTimersRef.current = [];
    }
    const wasRunning = petIdleRunningRef.current;
    petIdleRunningRef.current = false;
    if (wasRunning && restoreFace) {
      restoreLastModelFace();
    }
  }, [restoreLastModelFace]);

  useEffect(() => {
    cancelPetIdleRef.current = cancelPetIdleBehavior;
  }, [cancelPetIdleBehavior]);

  useEffect(() => {
    const canRunIdle =
      personality === 'pet' &&
      readStoredPersonality() === 'pet' &&
      emoState.isConnected &&
      !emoState.isSpeaking &&
      !emoState.isListening &&
      !emoState.musicState?.isActive &&
      emoState.emotion !== EmoEmotion.NAP;

    if (!canRunIdle) {
      cancelPetIdleBehavior(personality !== 'pet' ? true : false);
      return;
    }

    let disposed = false;

    const isStillIdle = () =>
      !disposed &&
      readStoredPersonality() === 'pet' &&
      !isAISpeakingRef.current &&
      audioSourcesRef.current.length === 0 &&
      !isUserSpeakingRef.current &&
      !musicActiveRef.current &&
      latestFaceRef.current.emotion !== EmoEmotion.NAP;

    const scheduleStep = (fn: () => void, ms: number) => {
      const id = setTimeout(() => {
        petIdleStepTimersRef.current = petIdleStepTimersRef.current.filter(t => t !== id);
        if (!isStillIdle()) {
          cancelPetIdleBehavior(false);
          return;
        }
        fn();
      }, ms);
      petIdleStepTimersRef.current.push(id);
    };

    const setIdleFace = (emotion: EmoEmotion, config: DynamicFaceConfig) => {
      swapEmotion(emotion, config, {
        guard: prev =>
          prev.isConnected &&
          !prev.isSpeaking &&
          !prev.isListening &&
          !prev.musicState?.isActive &&
          prev.emotion !== EmoEmotion.NAP,
      });
    };

    const pickBehavior = (): 'look_around' | 'yawn' | 'breathe' => {
      const idleMs = Date.now() - lastInteractionTimeRef.current;
      const sleepyBias = idleMs >= 60_000;
      const weights: Array<{ id: 'look_around' | 'yawn' | 'breathe'; w: number }> = sleepyBias
        ? [
            { id: 'yawn', w: 4 },
            { id: 'breathe', w: 4 },
            { id: 'look_around', w: 1 },
          ]
        : [
            { id: 'breathe', w: 3 },
            { id: 'look_around', w: 2 },
          ];
      const total = weights.reduce((acc, item) => acc + item.w, 0);
      let roll = Math.random() * total;
      for (const item of weights) {
        roll -= item.w;
        if (roll <= 0) return item.id;
      }
      return 'breathe';
    };

    const runBehavior = () => {
      if (!isStillIdle()) {
        cancelPetIdleBehavior(false);
        return;
      }
      const behavior = pickBehavior();
      petIdleRunningRef.current = true;
      let durationMs = 2000;

      if (behavior === 'look_around') {
        durationMs = 2400;
        setIdleFace(EmoEmotion.DYNAMIC, { label: 'neutral', animation: 'tilt_left' });
        scheduleStep(() => {
          setIdleFace(EmoEmotion.DYNAMIC, { label: 'neutral', animation: 'tilt_right' });
        }, 1200);
      } else if (behavior === 'yawn') {
        durationMs = 2000;
        setIdleFace(EmoEmotion.DYNAMIC, { label: 'sleepy', eyeShape: 'squint', mouthType: 'open' });
      } else {
        durationMs = 2800;
        setIdleFace(EmoEmotion.DYNAMIC, { label: 'neutral', animation: 'breathe' });
      }

      scheduleStep(() => {
        petIdleRunningRef.current = false;
        restoreLastModelFace();
        scheduleNext();
      }, durationMs);
    };

    const scheduleNext = () => {
      if (disposed) return;
      if (petIdleNextTimerRef.current) {
        clearTimeout(petIdleNextTimerRef.current);
      }
      const delayMs = 8000 + Math.random() * 17000;
      petIdleNextTimerRef.current = setTimeout(() => {
        petIdleNextTimerRef.current = null;
        runBehavior();
      }, delayMs);
    };

    scheduleNext();

    return () => {
      disposed = true;
      cancelPetIdleBehavior(false);
    };
  }, [
    personality,
    emoState.isConnected,
    emoState.isSpeaking,
    emoState.isListening,
    emoState.musicState?.isActive,
    emoState.emotion === EmoEmotion.NAP,
    cancelPetIdleBehavior,
    restoreLastModelFace,
    swapEmotion,
  ]);

  const resetQuestionFace = useCallback(() => {
    clearQuestionOffTimer();
    questionActiveRef.current = null;
    lastHandledQuestionIndexRef.current = -1;
    setEmoState(prev => (prev.isQuestioning ? { ...prev, isQuestioning: false } : prev));
  }, [clearQuestionOffTimer]);

  useEffect(() => {
    const disallowed =
      !emoState.isConnected ||
      Boolean(emoState.musicState?.isActive) ||
      Boolean(emoState.obstacleDetected) ||
      emoState.emotion === EmoEmotion.NAP ||
      emoState.emotion === EmoEmotion.SLEEPY ||
      emoState.emotion === EmoEmotion.CURIOUS;

    if (disallowed) {
      clearQuestionOffTimer();
      questionActiveRef.current = null;
      setEmoState(prev => (prev.isQuestioning ? { ...prev, isQuestioning: false } : prev));
      return;
    }

    const now = Date.now();
    const qIndex = getTrailingQuestionIndex(cumulativeShownCaption);

    if (!questionActiveRef.current) {
      if (qIndex >= 0 && qIndex > lastHandledQuestionIndexRef.current) {
        lastHandledQuestionIndexRef.current = qIndex;
        lastQuestionAskedAtRef.current = now;
        questionActiveRef.current = {
          qIndex,
          startedAt: now,
          moreTextAt: null,
          stoppedSpeakingAt: emoState.isSpeaking ? null : now,
        };
        setEmoState(prev => (prev.isQuestioning ? prev : { ...prev, isQuestioning: true }));
      }
    } else {
      const active = questionActiveRef.current;
      if (qIndex >= 0 && qIndex > active.qIndex) {
        lastHandledQuestionIndexRef.current = qIndex;
        lastQuestionAskedAtRef.current = now;
        questionActiveRef.current = {
          qIndex,
          startedAt: now,
          moreTextAt: null,
          stoppedSpeakingAt: emoState.isSpeaking ? null : now,
        };
      } else {
        if (cumulativeShownCaption && qIndex !== active.qIndex && active.moreTextAt === null) {
          active.moreTextAt = now;
        }
        if (!emoState.isSpeaking && active.stoppedSpeakingAt === null) {
          active.stoppedSpeakingAt = now;
        } else if (emoState.isSpeaking && active.stoppedSpeakingAt !== null) {
          active.stoppedSpeakingAt = null;
        }
      }
    }

    if (questionActiveRef.current) {
      const offAt = computeQuestionOffAt(questionActiveRef.current);
      const delay = offAt - now;
      clearQuestionOffTimer();
      if (delay <= 0) {
        questionActiveRef.current = null;
        setEmoState(prev => (prev.isQuestioning ? { ...prev, isQuestioning: false } : prev));
      } else {
        questionOffTimerRef.current = setTimeout(() => {
          questionOffTimerRef.current = null;
          questionActiveRef.current = null;
          setEmoState(prev => (prev.isQuestioning ? { ...prev, isQuestioning: false } : prev));
        }, delay);
      }
    }
  }, [
    clearQuestionOffTimer,
    cumulativeShownCaption,
    emoState.emotion,
    emoState.isConnected,
    emoState.isSpeaking,
    emoState.musicState?.isActive,
    emoState.obstacleDetected,
  ]);

  const canReactToUserAffect = useCallback(() => {
    if (!isSessionStartingOrActiveRef.current) return false;
    if (isAISpeakingRef.current || audioSourcesRef.current.length > 0) return false;
    if (musicActiveRef.current) return false;
    if (latestFaceRef.current.emotion === EmoEmotion.NAP) return false;
    if (isStandbyRef.current) return false;
    if (obstacleActiveRef.current) return false;
    return true;
  }, []);

  const applyUserAffectResult = useCallback((result: AffectResult, options: { isExplicit: boolean }) => {
    if (!canReactToUserAffect()) return;
    if (result.conf < 0.6) return;
    if (!options.isExplicit && explicitAffectActiveRef.current) return;

    const intensity: DynamicFaceConfig['intensity'] =
      result.level === 0 ? 'soft' : result.level === 2 ? 'strong' : 'normal';
    const nextMapped = mapDynamicLabelToEngineEmotion(result.emotion, intensity);
    const currentMapped = mapEmoStateToEngineEmotion(
      latestFaceRef.current.emotion,
      latestFaceRef.current.dynamicConfig
    );

    if (currentMapped.name === nextMapped.name && currentMapped.level === nextMapped.level) {
      return;
    }

    if (options.isExplicit) {
      explicitAffectActiveRef.current = true;
    }
    const nextConfig: DynamicFaceConfig = {
      label: result.emotion,
      intensity,
    };
    lastGeminiFaceRef.current = { emotion: EmoEmotion.DYNAMIC, dynamicConfig: nextConfig };
    geminiFaceEpochRef.current += 1;
    if (accentRestoreTimerRef.current) {
      clearTimeout(accentRestoreTimerRef.current);
      accentRestoreTimerRef.current = null;
    }
    applyFaceUpdateSmoothly(EmoEmotion.DYNAMIC, nextConfig);
  }, [applyFaceUpdateSmoothly, canReactToUserAffect]);

  const ensureOutputAudioContext = useCallback((): AudioContext => {
    const existing = outputAudioContextRef.current;
    if (existing && existing.state !== 'closed') {
      if (!outputAnalyserRef.current) {
        const analyser = existing.createAnalyser();
        analyser.fftSize = 256;
        analyser.connect(existing.destination);
        outputAnalyserRef.current = analyser;
      }
      if (!outputGainRef.current) {
        const gainNode = existing.createGain();
        gainNode.gain.value = 1.0;
        gainNode.connect(outputAnalyserRef.current);
        outputGainRef.current = gainNode;
      }
      return existing;
    }

    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    let outCtx: AudioContext;
    try {
      outCtx = new AudioContextClass({ sampleRate: 24000 });
    } catch {
      outCtx = new AudioContextClass();
    }
    const analyser = outCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.connect(outCtx.destination);
    const gainNode = outCtx.createGain();
    gainNode.gain.value = 1.0;
    gainNode.connect(analyser);
    outputAnalyserRef.current = analyser;
    outputGainRef.current = gainNode;
    outputAudioContextRef.current = outCtx;
    outCtx.addEventListener('statechange', () => {
      outputStateChangeHandlerRef.current?.();
    });
    return outCtx;
  }, []);

  const unlockOutputAudio = useCallback(async (outCtx?: AudioContext) => {
    const ctx = outCtx || ensureOutputAudioContext();
    if (ctx.state === 'closed') return false;

    if (ctx.state === 'suspended') {
      try {
        // Trigger resume synchronously inside the calling gesture frame before awaiting
        const resumePromise = ctx.resume();
        await resumePromise;
      } catch (err) {
        console.warn('[App] Output audio context resume blocked until user tap', err);
      }
    }

    if (ctx.state === 'running') {
      setIsAudioBlocked(false);
      // Play a 1-sample silent buffer to ensure Safari/Chrome audio output stays unlocked
      try {
        const silent = ctx.createBuffer(1, 1, ctx.sampleRate);
        const silentSrc = ctx.createBufferSource();
        silentSrc.buffer = silent;
        silentSrc.connect(ctx.destination);
        silentSrc.start(0);
      } catch {
        // Ignore unlock helper errors
      }
      return true;
    }

    setIsAudioBlocked(true);
    return false;
  }, [ensureOutputAudioContext]);

  const getShownCaptionCharCount = useCallback((rawText: string, typedChars: number): number => {
    const clean = rawText.replace(/\s+/g, ' ').trim();
    if (!clean || typedChars <= 0) return 0;
    const chunks = splitCaptionChunks(clean);
    if (chunks.length === 0) return Math.min(clean.length, Math.max(0, Math.floor(typedChars)));
    const parts: string[] = [];
    for (const chunk of chunks) {
      if (typedChars <= chunk.start) break;
      parts.push(chunk.text.slice(0, Math.min(chunk.text.length, typedChars - chunk.start)));
    }
    return parts.join(' ').length;
  }, []);

  const capturePlaybackSnapshot = useCallback((): {
    cumulativeText: string;
    typedCount: number;
    timeline: AudioTimelineSnapshot;
  } => {
    const cumulativeText = liveAIResponseRef.current;
    const captionCharOffset = getShownCaptionCharCount(cumulativeText, typedCountRef.current);
    const curCtx = outputAudioContextRef.current;
    return {
      cumulativeText,
      typedCount: captionCharOffset,
      timeline: {
        startCtxTimeSec: turnAudioStartCtxTimeRef.current,
        endCtxTimeSec: turnAudioScheduledEndCtxTimeRef.current,
        currentCtxTimeSec: curCtx ? curCtx.currentTime : 0,
        hasAudio: turnHasAudioRef.current,
      },
    };
  }, [getShownCaptionCharCount]);

  const maybeSendFalseInterruptContinue = useCallback(
    (snapshot: { cumulativeText: string; typedCount: number; timeline: AudioTimelineSnapshot }) => {
      const pending = pendingContinueAfterPlaybackRef.current;
      pendingContinueAfterPlaybackRef.current = null;
      if (!pending?.allowed) return;
      const words = getLastPlayedWords({
        cumulativeText: snapshot.cumulativeText,
        typedCount: snapshot.typedCount,
        timeline: snapshot.timeline,
        maxWords: 12,
      });
      if (!words) return;
      const instruction = buildFalseInterruptContinueInstruction(words);
      const nowMs = Date.now();
      const prev = lastContinueSentRef.current;
      if (prev && prev.instruction === instruction && nowMs - prev.sentAt < CONTINUE_DEDUPE_WINDOW_MS) {
        return;
      }
      lastContinueSentRef.current = { instruction, sentAt: nowMs };
      console.log('[continue]', words);
      geminiServiceRef.current?.sendText(instruction);
    },
    []
  );

  const clearActivePlaybackState = useCallback(
    (
      reason: 'onended' | 'watchdog' | 'interrupt' | 'stop',
      options?: { stopSources?: boolean; keepCooldownMs?: number; resumeListening?: boolean }
    ) => {
      if (reason === 'interrupt' || reason === 'stop') {
        pendingContinueAfterPlaybackRef.current = null;
      }
      const playbackSnapshot = capturePlaybackSnapshot();
      if (speakingWatchdogTimerRef.current) {
        clearTimeout(speakingWatchdogTimerRef.current);
        speakingWatchdogTimerRef.current = null;
      }
      if (options?.stopSources) {
        audioSourcesRef.current.forEach(source => {
          source.onended = null;
          try { source.stop(); } catch {}
          try { source.disconnect(); } catch {}
        });
      }
      audioSourcesRef.current = [];
      nextStartTimeRef.current = 0;
      isAISpeakingRef.current = false;
      turnAudioStartCtxTimeRef.current = null;
      turnAudioScheduledEndCtxTimeRef.current = 0;
      turnAudioWallStartMsRef.current = null;
      turnHasAudioRef.current = false;
      turnAudioCompletedRef.current = true;
      if (liveAIResponseRef.current && endsWithQuestionMark(liveAIResponseRef.current)) {
        lastQuestionAskedAtRef.current = Date.now();
      }
      logSpeakingChange(false, reason);
      const cooldownMs = options?.keepCooldownMs ?? ECHO_TAIL_GUARD_MS;
      echoCooldownUntilRef.current = cooldownMs > 0 ? Date.now() + cooldownMs : 0;
      isUserSpeakingRef.current = false;
      lastVoiceActivityTimeRef.current = 0;
      setEmoState(prev => {
        if (reason !== 'stop' && reason !== 'interrupt') {
          scheduleEmotionSettle(prev.emotion);
        }
        return {
          ...prev,
          isSpeaking: false,
          isThinking: false,
          isQuestioning: reason === 'stop' || reason === 'interrupt' ? false : prev.isQuestioning,
          isListening: options?.resumeListening ?? isUserSpeakingRef.current
        };
      });
      if (reason === 'onended' || reason === 'watchdog') {
        maybeSendFalseInterruptContinue(playbackSnapshot);
      }
    },
    [capturePlaybackSnapshot, logSpeakingChange, maybeSendFalseInterruptContinue, scheduleEmotionSettle]
  );

  const armSpeakingWatchdog = useCallback(
    (ctx: AudioContext, prevCtxTime: number, delayMs: number) => {
      if (speakingWatchdogTimerRef.current) {
        clearTimeout(speakingWatchdogTimerRef.current);
        speakingWatchdogTimerRef.current = null;
      }
      const clampedDelayMs = Math.max(250, Math.min(20000, delayMs));
      speakingWatchdogTimerRef.current = setTimeout(() => {
        speakingWatchdogTimerRef.current = null;
        if (pendingInterruptRef.current && isSoftAudioSuspendedRef.current) {
          return;
        }
        if (audioSourcesRef.current.length === 0) {
          if (isAISpeakingRef.current) {
            clearActivePlaybackState('watchdog', { keepCooldownMs: ECHO_TAIL_GUARD_MS });
          }
          return;
        }

        const nowCtxTime = ctx.currentTime;
        const clockStalled = ctx.state !== 'running' || nowCtxTime <= prevCtxTime + 0.02;
        const playbackFinished = nowCtxTime >= nextStartTimeRef.current - 0.05;

        if (clockStalled || playbackFinished) {
          if (ctx.state !== 'running' && ctx.state !== 'closed') {
            setIsAudioBlocked(true);
            void ctx.resume().catch(() => {});
          }
          clearActivePlaybackState('watchdog', {
            stopSources: true,
            keepCooldownMs: clockStalled ? 0 : ECHO_TAIL_GUARD_MS
          });
          return;
        }

        const remainingMs = (nextStartTimeRef.current - nowCtxTime) * 1000 + 400;
        armSpeakingWatchdog(ctx, nowCtxTime, remainingMs);
      }, clampedDelayMs);
    },
    [clearActivePlaybackState]
  );

  const scheduleBufferOnOutputCtx = useCallback((ctx: AudioContext, buffer: AudioBuffer, skipTimeStretch = false) => {
    if (!buffer || buffer.length === 0 || ctx.state !== 'running') return;

    // Automatic voice preset: Pet mode uses Emo/Looi-style higher pitch + natural/bouncy speed;
    // Assistant mode stays completely untouched at 1.0x pitch and 1.0x speed.
    const voiceParams = getVoicePlaybackParams(readStoredPersonality());
    const targetPitch = Math.max(0.5, Math.min(2.0, voiceParams.pitch));
    const targetSpeed = Math.max(0.5, Math.min(2.0, voiceParams.speed));
    let playBuffer = buffer;

    if (voiceParams.usePetPreset && !skipTimeStretch) {
      petLastSampleRateRef.current = buffer.sampleRate;
      const stretchFactor = targetPitch / targetSpeed;
      const stretched = petTimeStretcherRef.current.process(
        buffer.getChannelData(0),
        stretchFactor,
        buffer.sampleRate
      );
      if (stretched.length === 0) {
        return;
      }
      playBuffer = ctx.createBuffer(1, stretched.length, buffer.sampleRate);
      playBuffer.getChannelData(0).set(stretched);
    }

    const channelData = playBuffer.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < channelData.length; i++) {
      const abs = Math.abs(channelData[i]);
      if (abs > peak) peak = abs;
    }
    const isNearSilent = peak < 0.01;

    if (!isNearSilent) {
      clearEmotionSettleTimer();
      isAISpeakingRef.current = true;
      isUserSpeakingRef.current = false;
    }

    const now = ctx.currentTime;
    const isStartOfResponse = audioSourcesRef.current.length === 0;
    const BRIDGE_DURATION = 0.08; // Small jitter lead-in to avoid clicks and start-of-turn underrun stutters
    const MAX_GAP_TOLERANCE = 0.1; // 100ms tolerance to consider chunks consecutive

    if (isStartOfResponse) {
      if (nextStartTimeRef.current > now + 0.5) {
        nextStartTimeRef.current = now + BRIDGE_DURATION;
      } else if (nextStartTimeRef.current > now - MAX_GAP_TOLERANCE) {
        if (nextStartTimeRef.current < now) nextStartTimeRef.current = now;
      } else {
        nextStartTimeRef.current = now + BRIDGE_DURATION;
      }
      if (turnAudioStartCtxTimeRef.current === null) {
        turnAudioStartCtxTimeRef.current = nextStartTimeRef.current;
        turnAudioWallStartMsRef.current = performance.now();
      }
    } else if (nextStartTimeRef.current < now) {
      nextStartTimeRef.current = now;
    }

    if (!isNearSilent) {
      if (turnAudioStartCtxTimeRef.current === null) {
        turnAudioStartCtxTimeRef.current = nextStartTimeRef.current;
      }
      if (turnAudioWallStartMsRef.current === null) {
        turnAudioWallStartMsRef.current = performance.now();
      }
      turnHasAudioRef.current = true;
      turnAudioCompletedRef.current = false;
    }

    // USE VOICE CONFIG (timbre/robotic only; pitch/speed come from personality preset above)
    const config = voiceConfigRef.current;
    const safePitch = targetPitch;
    const safeTimbre = Math.max(-12, Math.min(12, Number(config.timbre) || 0));
    const safeRobotic = Math.max(0, Math.min(0.95, Number(config.robotic) || 0));

    const source = ctx.createBufferSource();
    source.buffer = playBuffer;

    // 1. PITCH / SPEED (Pet mode plays stretched buffer at PET_VOICE_PITCH => net speed = PET_VOICE_SPEED)
    source.playbackRate.value = safePitch;

    // 2. TIMBRE (EQ)
    const eq = ctx.createBiquadFilter();
    eq.type = 'highshelf';
    eq.frequency.value = 8000;
    eq.gain.value = safeTimbre;

    source.connect(eq);

    // 3. ROBOTIC EFFECT & MIXING
    let lastNode: AudioNode = eq;

    if (safeRobotic > 0) {
      const delay = ctx.createDelay();
      delay.delayTime.value = 0.010;

      const feedback = ctx.createGain();
      feedback.gain.value = Math.min(0.8, safeRobotic * 0.85);

      const wetGain = ctx.createGain();
      wetGain.gain.value = safeRobotic;

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1.0;

      eq.connect(dryGain);
      eq.connect(delay);
      delay.connect(feedback);
      feedback.connect(delay);
      delay.connect(wetGain);

      const master = ctx.createGain();
      dryGain.connect(master);
      wetGain.connect(master);

      lastNode = master;
    }

    if (outputGainRef.current) {
      lastNode.connect(outputGainRef.current);
    } else if (outputAnalyserRef.current) {
      lastNode.connect(outputAnalyserRef.current);
    } else {
      lastNode.connect(ctx.destination);
    }

    try {
      source.start(nextStartTimeRef.current);
    } catch (err) {
      console.error('[App] Failed to start audio source:', err);
      try { source.disconnect(); } catch {}
      if (audioSourcesRef.current.length === 0) {
        isAISpeakingRef.current = false;
        logSpeakingChange(false, 'stop');
        setEmoState(prev => ({ ...prev, isSpeaking: false, isThinking: false, isListening: false }));
      }
      return;
    }

    if (!isNearSilent) {
      turnPlayedAudibleAudioRef.current = true;
      if (noAudibleAudioCheckTimerRef.current) {
        clearTimeout(noAudibleAudioCheckTimerRef.current);
        noAudibleAudioCheckTimerRef.current = null;
      }
      logSpeakingChange(true, 'chunk');
      userAffectEpochRef.current += 1;
      explicitAffectActiveRef.current = false;
      if (affectDebounceTimerRef.current) {
        clearTimeout(affectDebounceTimerRef.current);
        affectDebounceTimerRef.current = null;
      }
      setEmoState(prev => {
        if (prev.isSpeaking && !prev.isListening && !prev.isThinking) {
          return prev;
        }
        return { ...prev, isSpeaking: true, isListening: false, isThinking: false };
      });
    }

    const scaledDuration = playBuffer.duration / safePitch;
    nextStartTimeRef.current += scaledDuration;
    turnAudioScheduledEndCtxTimeRef.current = nextStartTimeRef.current;

    const remainingPlaybackMs = Math.max(0, (nextStartTimeRef.current - ctx.currentTime) * 1000);
    echoCooldownUntilRef.current = Math.max(
      echoCooldownUntilRef.current,
      Date.now() + remainingPlaybackMs + ECHO_TAIL_GUARD_MS
    );

    audioSourcesRef.current.push(source);
    armSpeakingWatchdog(ctx, ctx.currentTime, remainingPlaybackMs + 700);

    source.onended = () => {
      try { source.disconnect(); } catch {}
      audioSourcesRef.current = audioSourcesRef.current.filter(s => s !== source);
      if (audioSourcesRef.current.length === 0) {
        clearActivePlaybackState('onended', { keepCooldownMs: ECHO_TAIL_GUARD_MS });
      }
    };
  }, [armSpeakingWatchdog, clearActivePlaybackState, clearEmotionSettleTimer, logSpeakingChange]);

  const flushPendingOutputBuffers = useCallback(() => {
    const ctx = outputAudioContextRef.current;
    if (!ctx || ctx.state !== 'running') return;
    setIsAudioBlocked(false);
    while (pendingOutputBuffersRef.current.length > 0) {
      const nextBuf = pendingOutputBuffersRef.current.shift();
      if (nextBuf) {
        scheduleBufferOnOutputCtx(ctx, nextBuf);
      }
    }
  }, [scheduleBufferOnOutputCtx]);

  const playAudioBuffer = useCallback((buffer: AudioBuffer) => {
    if (!buffer || buffer.length === 0) return;

    const ctx = ensureOutputAudioContext();
    if (ctx.state === 'closed') return;

    if (pendingInterruptRef.current && isSoftAudioSuspendedRef.current) {
      if (pendingOutputBuffersRef.current.length >= 256) {
        pendingOutputBuffersRef.current.shift();
      }
      pendingOutputBuffersRef.current.push(buffer);
      recordAudioDrop('paused');
      return;
    }

    if (ctx.state === 'suspended') {
      // Queue instead of moving lips silently while AudioContext is suspended
      if (pendingOutputBuffersRef.current.length >= 256) {
        pendingOutputBuffersRef.current.shift();
      }
      pendingOutputBuffersRef.current.push(buffer);
      if (isResumingOutputRef.current) {
        // A soft-interrupt resume is already in flight; queue silently until it resolves
        return;
      }
      recordAudioDrop('ctx suspended');
      setIsAudioBlocked(true);

      isResumingOutputRef.current = true;
      void ctx.resume()
        .then(() => {
          isResumingOutputRef.current = false;
          if (ctx.state === 'running') {
            flushPendingOutputBuffers();
          } else {
            setIsAudioBlocked(true);
          }
        })
        .catch(() => {
          isResumingOutputRef.current = false;
          setIsAudioBlocked(true);
        });
      return;
    }

    if (pendingOutputBuffersRef.current.length > 0) {
      flushPendingOutputBuffers();
    }
    scheduleBufferOnOutputCtx(ctx, buffer);
  }, [ensureOutputAudioContext, flushPendingOutputBuffers, recordAudioDrop, scheduleBufferOnOutputCtx]);
  playAudioBufferRef.current = playAudioBuffer;

  useEffect(() => {
    if (!isAudioBlocked) return;
    const handleUnlockGesture = () => {
      const outCtx = outputAudioContextRef.current;
      if (outCtx && outCtx.state !== 'closed') {
        void unlockOutputAudio(outCtx).then((ok) => {
          if (ok) flushPendingOutputBuffers();
        });
      }
    };
    window.addEventListener('pointerdown', handleUnlockGesture, { passive: true });
    window.addEventListener('keydown', handleUnlockGesture, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlockGesture);
      window.removeEventListener('keydown', handleUnlockGesture);
    };
  }, [isAudioBlocked, unlockOutputAudio, flushPendingOutputBuffers]);

  useEffect(() => {
    outputStateChangeHandlerRef.current = () => {
      const ctx = outputAudioContextRef.current;
      if (!ctx || ctx.state === 'closed') return;
      if (pendingInterruptRef.current && isSoftAudioSuspendedRef.current) {
        return;
      }
      if (ctx.state === 'running') {
        flushPendingOutputBuffers();
        return;
      }
      if (isAISpeakingRef.current || audioSourcesRef.current.length > 0) {
        void ctx.resume().catch(() => {});
        setTimeout(() => {
          const cur = outputAudioContextRef.current;
          if (
            cur &&
            !(pendingInterruptRef.current && isSoftAudioSuspendedRef.current) &&
            cur.state !== 'running' &&
            cur.state !== 'closed' &&
            (isAISpeakingRef.current || audioSourcesRef.current.length > 0)
          ) {
            setIsAudioBlocked(true);
            clearActivePlaybackState('watchdog', { stopSources: true, keepCooldownMs: 0 });
          }
        }, 300);
      }
    };
  }, [clearActivePlaybackState, flushPendingOutputBuffers]);

  const flushPetTimeStretcher = useCallback(() => {
    if (readStoredPersonality() !== 'pet') {
      petTimeStretcherRef.current.reset();
      return;
    }
    const tail = petTimeStretcherRef.current.flush();
    if (tail.length === 0) return;
    const ctx = outputAudioContextRef.current;
    if (!ctx || ctx.state !== 'running') return;
    const sampleRate = petLastSampleRateRef.current || ctx.sampleRate || 24000;
    const tailBuffer = ctx.createBuffer(1, tail.length, sampleRate);
    tailBuffer.getChannelData(0).set(tail);
    scheduleBufferOnOutputCtx(ctx, tailBuffer, true);
  }, [scheduleBufferOnOutputCtx]);

  // Synthetic Voice Tester for Settings
  const handleVoiceTest = useCallback((type: 'greeting' | 'chirp') => {
    const ctx = ensureOutputAudioContext();
    void unlockOutputAudio(ctx).then(() => {
      const sampleRate = ctx.sampleRate;
      const duration = 0.5;
      const frameCount = Math.floor(sampleRate * duration);
      const buffer = ctx.createBuffer(1, frameCount, sampleRate);
      const data = buffer.getChannelData(0);

      for (let i = 0; i < frameCount; i++) {
        const t = i / sampleRate;
        if (type === 'greeting') {
          const freq = 400 + (t > 0.25 ? 200 : 0) - (t * 100);
          data[i] = Math.sin(t * freq * 2 * Math.PI) * 0.3;
        } else {
          const mod = Math.sin(t * 50 * 2 * Math.PI) * 200;
          data[i] = Math.sin(t * (800 + mod) * 2 * Math.PI) * 0.3 * (1 - t / duration);
        }
      }

      playAudioBuffer(buffer);
      flushPetTimeStretcher();
    });
  }, [ensureOutputAudioContext, flushPetTimeStretcher, playAudioBuffer, unlockOutputAudio]);

  const handleTestPetBrain = useCallback(async () => {
    if (personality !== 'pet' || petPersonaTestStatus.running) return;
    const ctx = ensureOutputAudioContext();
    await unlockOutputAudio(ctx);
    setPetPersonaTestStatus({ running: true });
    let storedMemory = '';
    try {
      storedMemory = localStorage.getItem('cattech_memory') || '';
    } catch {
      storedMemory = '';
    }

    const result = await requestPetPersonaStream({
      userText: 'कस्तो छ?',
      config: petPersonaConfig,
      memory: storedMemory,
      includeAudio: true,
      onFace: (emotion, faceConfig) => {
        applyFaceUpdateSmoothly(emotion, faceConfig);
      },
      onAudioChunk: (base64Pcm) => {
        const outCtx = ensureOutputAudioContext();
        const buf = decodePcm24kToAudioBuffer(outCtx, base64Pcm);
        if (buf) {
          playAudioBuffer(buf);
        }
      },
    });
    flushPetTimeStretcher();

    if (result.ok) {
      const ttsPart =
        result.metrics.pet_persona_tts_ttfb_ms !== null
          ? ` · TTS ${result.metrics.pet_persona_tts_ttfb_ms}ms`
          : '';
      setPetPersonaTestStatus({
        running: false,
        reply: result.text,
        metrics: `TTFB ${result.metrics.pet_persona_ttfb_ms}ms${ttsPart} · Total ${result.metrics.pet_persona_total_ms}ms`,
      });
    } else {
      setPetPersonaTestStatus({
        running: false,
        error: result.fallbackReason || 'Fallback triggered',
        metrics: `Fallback in ${result.metrics.pet_persona_total_ms}ms`,
      });
    }
  }, [
    applyFaceUpdateSmoothly,
    ensureOutputAudioContext,
    flushPetTimeStretcher,
    personality,
    petPersonaConfig,
    petPersonaTestStatus.running,
    playAudioBuffer,
    unlockOutputAudio,
  ]);

  const stopAudioPlayback = useCallback((reason: 'stop' | 'interrupt' = 'stop') => {
    clearEmotionSettleTimer();
    petTimeStretcherRef.current.reset();
    pendingOutputBuffersRef.current = [];
    clearActivePlaybackState(reason, {
      stopSources: true,
      keepCooldownMs: 250,
      resumeListening: false
    });
  }, [clearActivePlaybackState, clearEmotionSettleTimer]);

  const performPlaybackInterrupt = useCallback(() => {
    stopAudioPlayback('interrupt');
    resetTurnAudioStats();
    echoCooldownUntilRef.current = 0;
    clearEmotionSettleTimer();
    resetQuestionFace();
    userAffectEpochRef.current += 1;
    explicitAffectActiveRef.current = false;
    lastUserAffectPhraseRef.current = '';
    if (affectDebounceTimerRef.current) {
      clearTimeout(affectDebounceTimerRef.current);
      affectDebounceTimerRef.current = null;
    }
    modelCalledFaceInTurnRef.current = false;
    modelAffectTurnEpochRef.current += 1;
    lastModelAffectPhraseRef.current = '';
    if (modelAffectTimerRef.current) {
      clearTimeout(modelAffectTimerRef.current);
      modelAffectTimerRef.current = null;
    }
    aiTurnCompletedRef.current = true;
    liveAIResponseRef.current = '';
    setLiveAIResponse('');
    setTypedCount(0);
    activeChatAssistantMsgIdRef.current = null;
    if (accentRestoreTimerRef.current) {
      clearTimeout(accentRestoreTimerRef.current);
      accentRestoreTimerRef.current = null;
    }
    geminiFaceEpochRef.current += 1;
    setEmoState(prev => {
      if (prev.emotion !== EmoEmotion.NAP) {
        lastGeminiFaceRef.current = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
      }
      return {
        ...prev,
        isSpeaking: false,
        isThinking: false,
        isQuestioning: false,
        isListening: isUserSpeakingRef.current,
        emotion: prev.emotion === EmoEmotion.NAP ? EmoEmotion.NAP : EmoEmotion.NEUTRAL,
        dynamicConfig: prev.emotion === EmoEmotion.NAP ? prev.dynamicConfig : { label: 'NEUTRAL' }
      };
    });
  }, [clearEmotionSettleTimer, resetQuestionFace, resetTurnAudioStats, stopAudioPlayback]);

  const clearSoftInterruptTimers = useCallback(() => {
    if (pendingInterruptTimerRef.current) {
      clearTimeout(pendingInterruptTimerRef.current);
      pendingInterruptTimerRef.current = null;
    }
    if (pendingInterruptGateStayTimerRef.current) {
      clearTimeout(pendingInterruptGateStayTimerRef.current);
      pendingInterruptGateStayTimerRef.current = null;
    }
  }, []);

  const resetPauseTrackingFlags = useCallback(() => {
    serverSentInterruptedDuringPauseRef.current = false;
    serverSentReplyOrToolDuringPauseRef.current = false;
    hasNonBackchannelTranscriptInPauseRef.current = false;
    backchannelTranscriptDuringPauseRef.current = false;
    sawRealUserTranscriptInPauseRef.current = false;
    turnCompletedBeforeServerInterruptRef.current = false;
  }, []);

  const rampOutputGain = useCallback((targetGain: number, durationSec: number) => {
    const gainNode = outputGainRef.current;
    const ctx = outputAudioContextRef.current;
    if (!gainNode || !ctx || ctx.state === 'closed') return;
    const clampedTarget = Math.max(0, Math.min(1, targetGain));
    const t = ctx.currentTime;
    try {
      gainNode.gain.cancelScheduledValues(t);
      gainNode.gain.setValueAtTime(gainNode.gain.value, t);
      gainNode.gain.linearRampToValueAtTime(clampedTarget, t + Math.max(0.005, durationSec));
    } catch {
      gainNode.gain.value = clampedTarget;
    }
  }, []);

  const suspendOutputCtxForConfirm = useCallback(() => {
    if (isSoftAudioSuspendedRef.current) return;
    isSoftAudioSuspendedRef.current = true;
    softPauseWallStartMsRef.current = performance.now();
    if (speakingWatchdogTimerRef.current) {
      clearTimeout(speakingWatchdogTimerRef.current);
      speakingWatchdogTimerRef.current = null;
    }
    const outCtx = outputAudioContextRef.current;
    if (outCtx && outCtx.state === 'running') {
      const suspendPromise = outCtx
        .suspend()
        .catch(() => {})
        .finally(() => {
          if (outputSuspendPromiseRef.current === suspendPromise) {
            outputSuspendPromiseRef.current = null;
          }
        });
      outputSuspendPromiseRef.current = suspendPromise;
    }
    console.log('[softInterrupt] Suspended playback on confirm signal');
  }, []);

  const resumeOutputCtxAfterPause = useCallback((onRunning?: () => void) => {
    const pendingSuspend = outputSuspendPromiseRef.current;
    const doResume = () => {
      if (pendingInterruptRef.current) {
        isResumingOutputRef.current = false;
        return;
      }
      const outCtx = outputAudioContextRef.current;
      if (outCtx && outCtx.state !== 'running' && outCtx.state !== 'closed') {
        isResumingOutputRef.current = true;
        void outCtx.resume()
          .then(() => {
            isResumingOutputRef.current = false;
            onRunning?.();
          })
          .catch(() => {
            isResumingOutputRef.current = false;
          });
      } else {
        isResumingOutputRef.current = false;
        onRunning?.();
      }
    };
    if (pendingSuspend) {
      isResumingOutputRef.current = true;
      void pendingSuspend.finally(doResume);
    } else {
      doResume();
    }
  }, []);

  const confirmSoftInterrupt = useCallback(
    (options?: { fromServerInterrupted?: boolean; fromServerReply?: boolean; confirmingTranscript?: string }) => {
      clearSoftInterruptTimers();
      pendingContinueAfterPlaybackRef.current = null;
      const wasPending = pendingInterruptRef.current;
      const hadServerInterrupted = serverSentInterruptedDuringPauseRef.current;
      const elapsedMs =
        pendingInterruptStartedAtRef.current > 0
          ? Math.max(0, Date.now() - pendingInterruptStartedAtRef.current)
          : 0;
      pendingInterruptRef.current = false;
      pendingInterruptStartedAtRef.current = 0;
      isSoftAudioSuspendedRef.current = false;
      continuousVoicedStartAtRef.current = 0;
      softPauseWallStartMsRef.current = null;
      resetPauseTrackingFlags();

      if (wasPending) {
        const confirmReason = options?.fromServerReply
          ? 'server_reply'
          : options?.fromServerInterrupted
            ? 'server_interrupted'
            : options?.confirmingTranscript
              ? 'transcript'
              : 'voice';
        console.log(`[softInterrupt] Confirmed (${confirmReason}) elapsed=${elapsedMs}ms`);
        const initialTranscript = (
          options?.confirmingTranscript ||
          latestUtteranceTranscriptRef.current ||
          ''
        ).trim();
        hasRealAiReplyAfterConfirmRef.current = Boolean(options?.fromServerReply);
        lastConfirmedInterruptRef.current = {
          at: Date.now(),
          transcript: initialTranscript,
          retried: Boolean(options?.fromServerReply),
        };
      }

      if (options?.fromServerInterrupted || options?.fromServerReply || hadServerInterrupted) {
        const boundaryAt = Date.now();
        lastServerBoundaryAtRef.current = boundaryAt;
        sawServerBoundarySinceSuppressRef.current = true;
        clearSuppressInterruptedTurn(
          options?.fromServerReply ? 'server_reply' : 'server_interrupted',
          { boundaryAt }
        );
      } else if (!aiTurnCompletedRef.current) {
        setSuppressInterruptedTurn('confirm_interrupt', latestUtteranceFirstTranscriptAtRef.current);
      }

      const keepUserSpeaking = gatePassedPrevRef.current;
      const keepVoiceActivityAt = lastVoiceActivityTimeRef.current;
      performPlaybackInterrupt();
      rampOutputGain(1.0, 0.02);
      if (keepUserSpeaking) {
        isUserSpeakingRef.current = true;
        lastVoiceActivityTimeRef.current = keepVoiceActivityAt || Date.now();
      }

      const outCtx = outputAudioContextRef.current;
      if (outCtx) {
        console.log('[audio] ctx', outCtx.state);
        if (outCtx.state !== 'running' && outCtx.state !== 'closed') {
          resumeOutputCtxAfterPause(() => {
            setIsAudioBlocked(false);
            rampOutputGain(1.0, 0.02);
            flushPendingOutputBuffers();
          });
        } else {
          setIsAudioBlocked(false);
          flushPendingOutputBuffers();
        }
      }
    },
    [
      clearSoftInterruptTimers,
      clearSuppressInterruptedTurn,
      flushPendingOutputBuffers,
      performPlaybackInterrupt,
      rampOutputGain,
      resetPauseTrackingFlags,
      resumeOutputCtxAfterPause,
      setSuppressInterruptedTurn,
    ]
  );

  const cancelSoftInterrupt = useCallback(() => {
    clearSoftInterruptTimers();
    if (!pendingInterruptRef.current) return;

    const hadServerInterrupted = serverSentInterruptedDuringPauseRef.current;
    const hadRealUserTranscript =
      sawRealUserTranscriptInPauseRef.current || hasNonBackchannelTranscriptInPauseRef.current;
    const turnAlreadyCompleted = turnCompletedBeforeServerInterruptRef.current;
    const elapsedMs =
      pendingInterruptStartedAtRef.current > 0
        ? Math.max(0, Date.now() - pendingInterruptStartedAtRef.current)
        : 0;
    pendingInterruptStartedAtRef.current = 0;

    console.log(`[softInterrupt] Resuming paused playback from exact point elapsed=${elapsedMs}ms`);
    pendingInterruptRef.current = false;
    isSoftAudioSuspendedRef.current = false;
    continuousVoicedStartAtRef.current = 0;
    resetPauseTrackingFlags();
    if (softPauseWallStartMsRef.current !== null) {
      const pauseDelta = Math.max(0, performance.now() - softPauseWallStartMsRef.current);
      if (turnAudioWallStartMsRef.current !== null) {
        turnAudioWallStartMsRef.current += pauseDelta;
      }
      softPauseWallStartMsRef.current = null;
    }

    voiceGateRef.current.resetWindow();
    speechDecisionRef.current.resetWindow();
    gatePassedPrevRef.current = false;
    if (isStreamingAudioTurnRef.current) {
      isStreamingAudioTurnRef.current = false;
      geminiServiceRef.current?.completeAudioTurn();
      clearSuppressInterruptedTurn('complete_audio_turn');
    }
    clearSuppressInterruptedTurn('voice_gate_reset');
    voicedMsInTurnRef.current = 0;
    turnHadCattechSpeakingRef.current = false;
    isUserSpeakingRef.current = false;
    wasUserSpeakingRef.current = false;

    const canContinueAfterFalseInterrupt =
      hadServerInterrupted && !hadRealUserTranscript && !turnAlreadyCompleted;
    if (canContinueAfterFalseInterrupt) {
      pendingContinueAfterPlaybackRef.current = { allowed: true };
    } else {
      pendingContinueAfterPlaybackRef.current = null;
    }

    const resumePlaying = () => {
      if (pendingInterruptRef.current) return;
      setIsAudioBlocked(false);
      rampOutputGain(1.0, 0.15);
      flushPendingOutputBuffers();
      const curCtx = outputAudioContextRef.current;
      if (curCtx && curCtx.state === 'running') {
        if (audioSourcesRef.current.length > 0) {
          const remainingMs = Math.max(0, (nextStartTimeRef.current - curCtx.currentTime) * 1000);
          echoCooldownUntilRef.current = Math.max(
            echoCooldownUntilRef.current,
            Date.now() + remainingMs + ECHO_TAIL_GUARD_MS
          );
          armSpeakingWatchdog(curCtx, curCtx.currentTime, remainingMs + 700);
          return;
        }
        if (isAISpeakingRef.current && pendingOutputBuffersRef.current.length === 0) {
          clearActivePlaybackState('onended', { keepCooldownMs: ECHO_TAIL_GUARD_MS });
          return;
        }
      }
      if (
        pendingContinueAfterPlaybackRef.current?.allowed &&
        audioSourcesRef.current.length === 0 &&
        pendingOutputBuffersRef.current.length === 0
      ) {
        maybeSendFalseInterruptContinue(capturePlaybackSnapshot());
      }
    };

    resumeOutputCtxAfterPause(resumePlaying);
  }, [
    armSpeakingWatchdog,
    capturePlaybackSnapshot,
    clearActivePlaybackState,
    clearSoftInterruptTimers,
    clearSuppressInterruptedTurn,
    flushPendingOutputBuffers,
    maybeSendFalseInterruptContinue,
    rampOutputGain,
    resetPauseTrackingFlags,
    resumeOutputCtxAfterPause
  ]);

  const rescheduleSoftInterruptTimeout = useCallback(
    (delayMs: number) => {
      if (pendingInterruptTimerRef.current) {
        clearTimeout(pendingInterruptTimerRef.current);
        pendingInterruptTimerRef.current = null;
      }
      pendingInterruptTimerRef.current = setTimeout(() => {
        pendingInterruptTimerRef.current = null;
        if (!pendingInterruptRef.current) return;
        if (isUserSpeakingRef.current || gatePassedPrevRef.current) {
          const now = Date.now();
          const pauseElapsed =
            pendingInterruptStartedAtRef.current > 0
              ? now - pendingInterruptStartedAtRef.current
              : 0;
          const voicedRecently =
            lastGateVoicedAtRef.current > pendingInterruptStartedAtRef.current &&
            now - lastGateVoicedAtRef.current <= 350;
          if (pauseElapsed >= 700 && voicedRecently) {
            console.log('[softInterrupt] Confirming via continued user speech');
            confirmSoftInterrupt();
            return;
          }
          rescheduleSoftInterruptTimeout(450);
          return;
        }
        cancelSoftInterrupt();
      }, delayMs);
    },
    [cancelSoftInterrupt, confirmSoftInterrupt]
  );

  const armGateStayConfirmTimer = useCallback(() => {
    if (pendingInterruptGateStayTimerRef.current) {
      clearTimeout(pendingInterruptGateStayTimerRef.current);
      pendingInterruptGateStayTimerRef.current = null;
    }
    pendingInterruptGateStayTimerRef.current = setTimeout(() => {
      pendingInterruptGateStayTimerRef.current = null;
      if (!pendingInterruptRef.current) return;
      if (serverSentInterruptedDuringPauseRef.current || backchannelTranscriptDuringPauseRef.current) {
        return;
      }
      const now = Date.now();
      const voicedRecently =
        lastGateVoicedAtRef.current > pendingInterruptStartedAtRef.current &&
        now - lastGateVoicedAtRef.current <= 200;
      if (gatePassedPrevRef.current && voicedRecently) {
        console.log('[softInterrupt] Confirming via 700ms continuous voiced speech');
        confirmSoftInterrupt();
      }
    }, 700);
  }, [confirmSoftInterrupt]);

  const startSoftInterrupt = useCallback((now: number) => {
    if (pendingInterruptRef.current) {
      if (
        !pendingInterruptGateStayTimerRef.current &&
        !serverSentInterruptedDuringPauseRef.current &&
        !backchannelTranscriptDuringPauseRef.current
      ) {
        armGateStayConfirmTimer();
      }
      return;
    }

    clearSoftInterruptTimers();
    resetPauseTrackingFlags();
    latestUtteranceTranscriptRef.current = '';
    latestUtteranceFirstTranscriptAtRef.current = null;
    pendingContinueAfterPlaybackRef.current = null;

    pendingInterruptRef.current = true;
    pendingInterruptStartedAtRef.current = now;
    isSoftAudioSuspendedRef.current = false;
    softPauseWallStartMsRef.current = null;

    rampOutputGain(0.25, 0.08);

    console.log('[softInterrupt] Ducked playback to 25%, awaiting confirmation');
    rescheduleSoftInterruptTimeout(900);
    armGateStayConfirmTimer();
  }, [armGateStayConfirmTimer, clearSoftInterruptTimers, rampOutputGain, rescheduleSoftInterruptTimeout, resetPauseTrackingFlags]);

  const triggerManualInterrupt = useCallback(() => {
    clearSoftInterruptTimers();
    pendingContinueAfterPlaybackRef.current = null;
    const wasPending = pendingInterruptRef.current;
    pendingInterruptRef.current = false;
    pendingInterruptStartedAtRef.current = 0;
    isSoftAudioSuspendedRef.current = false;
    continuousVoicedStartAtRef.current = 0;
    softPauseWallStartMsRef.current = null;
    resetPauseTrackingFlags();
    manualInterruptAtRef.current = Date.now();
    const hasActiveOrPendingAudio =
      isAISpeakingRef.current ||
      audioSourcesRef.current.length > 0 ||
      pendingOutputBuffersRef.current.length > 0;
    if (hasActiveOrPendingAudio || wasPending) {
      if (!aiTurnCompletedRef.current) {
        setSuppressInterruptedTurn('manual_interrupt', latestUtteranceFirstTranscriptAtRef.current);
      }
      performPlaybackInterrupt();
      rampOutputGain(1.0, 0.02);
      resumeOutputCtxAfterPause(() => {
        setIsAudioBlocked(false);
        rampOutputGain(1.0, 0.02);
      });
    }
  }, [clearSoftInterruptTimers, performPlaybackInterrupt, rampOutputGain, resetPauseTrackingFlags, resumeOutputCtxAfterPause, setSuppressInterruptedTurn]);

  const handleToggleCamera = useCallback(async (active: boolean) => {
    if (active && !enableCameraRef.current) {
      console.warn("[App] Camera enablement blocked by user setting");
      return;
    }

    if (active) {
      if (videoStreamRef.current) return;
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          console.warn("[App] Camera access is unavailable in this browser context");
          return;
        }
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
              if (context && videoRef.current.readyState >= 2 && videoRef.current.videoWidth > 0 && videoRef.current.videoHeight > 0) {
                canvasRef.current.width = videoRef.current.videoWidth;
                canvasRef.current.height = videoRef.current.videoHeight;
                context.drawImage(videoRef.current, 0, 0);

                const base64Data = canvasRef.current.toDataURL('image/jpeg', 0.5);
                const cleanData = base64Data.split(',')[1];
                if (cleanData) {
                  geminiServiceRef.current.sendImageChunk(cleanData);
                }
              }
            }
          }, 1000);
        }
      } catch (e: any) {
        console.warn("[App] Camera start failed", e?.name || e?.message || e);
      }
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

  const triggerHaptic = useCallback((pattern: number | number[]) => {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // Ignore unsupported or blocked Vibration API calls
    }
  }, []);

  const handleManualMoveStart = useCallback((direction: 'forward' | 'backward' | 'left' | 'right') => {
    manualActiveDirRef.current = direction;
    triggerHaptic(25);
    void getRobotSafetyController().dispatch(direction, { holdUntilRelease: true });
  }, [triggerHaptic, getRobotSafetyController]);

  const handleManualMoveEnd = useCallback((direction?: string) => {
    if (direction && manualActiveDirRef.current !== direction) {
      return;
    }
    manualActiveDirRef.current = null;
    triggerHaptic(12);
    void getRobotSafetyController().stop();
  }, [triggerHaptic, getRobotSafetyController]);

  const handleManualStop = useCallback(() => {
    manualActiveDirRef.current = null;
    triggerHaptic([20, 30, 20]);
    void getRobotSafetyController().stop();
  }, [triggerHaptic, getRobotSafetyController]);

  const handleJoystickChange = useCallback((direction: JoystickDirection, vector: { x: number; y: number }) => {
    const isMoving = direction !== 'stop';
    setEmoState(prev => ({
      ...prev,
      isMoving,
      movementDirection: isMoving ? direction : undefined,
      movementVector: isMoving ? vector : undefined,
      obstacleDetected: false,
      edgeDetected: false,
    }));

    if (direction !== lastJoystickCommandRef.current) {
      lastJoystickCommandRef.current = direction;
      if (bluetoothRobotRef.current?.getConnectionStatus()) {
        void getRobotSafetyController().dispatch(direction, { holdUntilRelease: direction !== 'stop' });
      }
    }
  }, [getRobotSafetyController]);

  const prefetchUpcomingQueue = useCallback((mode: 'original' | 'karaoke') => {
    const upcoming = musicQueueRef.current.slice(0, 2);
    for (const item of upcoming) {
      if (item?.query) {
        prefetchTrack(item.query, mode);
      }
    }
  }, []);

  const playTrackFromQuery = useCallback(async (
    query: string,
    startOffset = 0,
    meta?: {
      tempo?: number;
      genre?: string;
      chords?: string[];
      key?: string;
      mode?: 'original' | 'karaoke';
      confirmed?: boolean;
      confirmIfMismatch?: boolean;
    }
  ): Promise<MusicControlResult> => {
    const cleanQuery = query.trim();
    if (!cleanQuery) {
      return { status: 'not_found' };
    }

    const queryKey = normalizeMusicQuery(cleanQuery);
    const effectiveMode = meta?.mode || musicModeRef.current || 'original';

    if (
      musicActiveRef.current &&
      activeTrackMetaRef.current &&
      activeTrackMetaRef.current.queryKey === queryKey &&
      activeTrackMetaRef.current.mode === effectiveMode &&
      activeTrackMetaRef.current.videoId
    ) {
      musicCurrentQueryRef.current = cleanQuery;
      const playbackNonce = ++musicPlaybackNonceRef.current;
      setEmoState(prev => {
        const clampedOffset = clampStartOffset(startOffset, prev.musicState?.durationSec);
        return {
          ...prev,
          musicState: prev.musicState?.isActive
            ? {
                ...prev.musicState,
                startOffset: clampedOffset,
                playbackRequest: {
                  action: clampedOffset === 0 ? 'restart' : 'seek',
                  seconds: clampedOffset,
                  nonce: playbackNonce,
                },
                queue: [...musicQueueRef.current],
                history: [...musicHistoryRef.current],
                currentQuery: cleanQuery,
              }
            : prev.musicState
        };
      });
      prefetchUpcomingQueue(effectiveMode);
      return {
        status: 'playing',
        title: activeTrackMetaRef.current.title || cleanQuery,
        artist: activeTrackMetaRef.current.artist || '',
        queueLength: musicQueueRef.current.length,
      };
    }

    const epoch = ++musicSearchEpochRef.current;
    const wasAlreadyActive = musicActiveRef.current;
    musicActiveRef.current = true;
    musicMediaTypeRef.current = 'music';
    latestVideoMetaRef.current = null;
    latestVideoTimeSecRef.current = 0;
    setVideoChatMessages([]);
    activeVideoUserMsgIdRef.current = null;
    activeVideoAssistantMsgIdRef.current = null;
    cancelPetIdleRef.current(true);
    musicCurrentQueryRef.current = cleanQuery;
    if (meta?.mode) musicModeRef.current = meta.mode;

    if (!wasAlreadyActive) {
      resetFaceToNeutralForMusic();
    }

    prefetchUpcomingQueue(effectiveMode);

    const cachedTrack = getCachedClientTrack(cleanQuery, effectiveMode);
    if (!cachedTrack && !wasAlreadyActive) {
      activeTrackMetaRef.current = null;
      setEmoState(prev => ({
        ...prev,
        musicState: {
          isActive: true,
          mediaType: 'music',
          songName: "Searching...",
          artist: cleanQuery,
          album: undefined,
          year: undefined,
          genre: undefined,
          coverArtUrl: undefined,
          videoId: undefined,
          candidates: undefined,
          durationSec: undefined,
          mode: meta?.mode ?? prev.musicState?.mode ?? musicModeRef.current,
          startOffset,
          queue: [...musicQueueRef.current],
          history: [...musicHistoryRef.current],
          currentQuery: cleanQuery,
          isVideoFullscreen: prev.musicState?.isVideoFullscreen,
          description: undefined,
          publishedAt: undefined,
          chapters: undefined,
        }
      }));
    }

    const track = cachedTrack ?? (await searchTrack(cleanQuery, effectiveMode));
    if (epoch !== musicSearchEpochRef.current) {
      return { status: 'superseded' };
    }

    if (track) {
      const cleaned = cleanTrackTitle(track.title, track.artist);
      if (
        meta?.confirmIfMismatch &&
        !meta?.confirmed &&
        !doesTitleMatchQuery(cleanQuery, cleaned.title, cleaned.artist)
      ) {
        const items: MediaPickerCandidate[] =
          track.candidateItems && track.candidateItems.length > 0
            ? track.candidateItems.slice(0, 5)
            : [
                {
                  videoId: track.videoId,
                  title: cleaned.title,
                  subtitle: cleaned.artist,
                  durationSec: track.durationSec || 0,
                  thumbnail: track.coverUrl || '',
                  mediaType: 'music',
                },
              ];
        pendingMediaChoiceRef.current = {
          query: cleanQuery,
          mediaType: 'music',
          mode: effectiveMode,
          startOffset,
          items,
        };
        activeTrackMetaRef.current = null;
        musicActiveRef.current = false;
        resetMusicDucking();
        closeQueuePanel();
        setEmoState(prev => ({
          ...prev,
          musicState: { isActive: false },
        }));
        resumeRestingFaceAfterMusic();
        return {
          status: 'needs_confirmation',
          title: cleaned.title,
          artist: cleaned.artist,
          reason: 'no_title_match',
          hasAlternatives: items.length > 1,
          candidateCount: items.length,
        };
      }
      pendingMediaChoiceRef.current = null;
      setMediaPickerState(prev => (prev.isOpen ? { ...prev, isOpen: false } : prev));
      const clampedStartOffset = clampStartOffset(startOffset, track.durationSec);
      activeTrackMetaRef.current = {
        queryKey,
        mode: effectiveMode,
        videoId: track.videoId,
        title: cleaned.title,
        artist: cleaned.artist,
      };

      setEmoState(prev => ({
        ...prev,
        isThinking: false,
        isListening: false,
        isQuestioning: false,
        musicState: {
          ...(prev.musicState ?? { isActive: false }),
          isActive: true,
          mediaType: 'music',
          songName: cleaned.title,
          artist: cleaned.artist,
          album: undefined,
          year: undefined,
          genre: undefined,
          coverArtUrl: track.coverUrl,
          videoId: track.videoId,
          candidates: track.candidates,
          durationSec: track.durationSec,
          mode: meta?.mode ?? prev.musicState?.mode ?? effectiveMode,
          startOffset: clampedStartOffset,
          queue: [...musicQueueRef.current],
          history: [...musicHistoryRef.current],
          currentQuery: musicCurrentQueryRef.current,
          isVideoFullscreen: prev.musicState?.isVideoFullscreen,
          description: undefined,
          publishedAt: undefined,
          chapters: undefined,
        }
      }));

      void fetchTrackMeta(cleaned.title, cleaned.artist).then((trackMeta) => {
        if (!trackMeta || epoch !== musicSearchEpochRef.current || !musicActiveRef.current) return;
        if (activeTrackMetaRef.current?.videoId === track.videoId) {
          activeTrackMetaRef.current.title = trackMeta.title || activeTrackMetaRef.current.title;
          activeTrackMetaRef.current.artist = trackMeta.artist || activeTrackMetaRef.current.artist;
        }
        setEmoState(prev => ({
          ...prev,
          musicState: prev.musicState?.isActive
            ? {
                ...prev.musicState,
                songName: trackMeta.title || prev.musicState.songName,
                artist: trackMeta.artist || prev.musicState.artist,
                album: trackMeta.album,
                year: trackMeta.year,
                genre: trackMeta.genre,
                coverArtUrl: trackMeta.coverUrl || prev.musicState.coverArtUrl
              }
            : prev.musicState
        }));
      });

      return {
        status: 'playing',
        title: cleaned.title,
        artist: cleaned.artist,
        queueLength: musicQueueRef.current.length,
      };
    } else {
      activeTrackMetaRef.current = null;
      musicActiveRef.current = false;
      resetMusicDucking();
      closeQueuePanel();
      setEmoState(prev => ({
        ...prev,
        musicState: {
          isActive: false,
          songName: "Track Not Found",
          artist: "Try another song",
          videoId: undefined,
          candidates: undefined,
          durationSec: undefined,
          queue: [...musicQueueRef.current],
          history: [...musicHistoryRef.current],
          currentQuery: musicCurrentQueryRef.current
        }
      }));
      resumeRestingFaceAfterMusic();
      return { status: 'not_found' };
    }
  }, [closeQueuePanel, prefetchUpcomingQueue, resetFaceToNeutralForMusic, resetMusicDucking, resumeRestingFaceAfterMusic]);

  const advanceQueue = useCallback(() => {
    if (musicQueueRef.current.length > 0) {
      if (musicCurrentQueryRef.current) {
        musicHistoryRef.current = [...musicHistoryRef.current, { query: musicCurrentQueryRef.current }];
      }
      const [nextItem, ...rest] = musicQueueRef.current;
      musicQueueRef.current = rest;
      musicCurrentQueryRef.current = nextItem.query;
      resetFaceToNeutralForMusic();
      if (rest.length > 0) {
        openQueuePanelFor8s();
      } else {
        closeQueuePanel();
      }
      void playTrackFromQuery(nextItem.query, 0);
      return;
    }

    musicSearchEpochRef.current += 1;
    activeTrackMetaRef.current = null;
    musicActiveRef.current = false;
    resetMusicDucking();
    musicCurrentQueryRef.current = undefined;
    closeQueuePanel();
    setEmoState(prev => ({
      ...prev,
      musicState: {
        isActive: false,
        queue: [],
        history: [...musicHistoryRef.current],
        currentQuery: undefined
      }
    }));
    resumeRestingFaceAfterMusic();
    geminiServiceRef.current?.sendText("(System: The queue finished. Say one short cheerful line.)");
  }, [closeQueuePanel, openQueuePanelFor8s, playTrackFromQuery, resetFaceToNeutralForMusic, resetMusicDucking, resumeRestingFaceAfterMusic]);

  const getNowPlayingTitle = useCallback((): string | null => {
    return activeTrackMetaRef.current?.title || musicCurrentQueryRef.current || null;
  }, []);

  const getQueueTitles = useCallback((items: readonly QueueItem[]): string[] => {
    return items.map(item => getQueueItemDisplay(item).title || item.query);
  }, []);

  const removeFromQueue = useCallback((target: number | string): QueueControlResult => {
    const idx = resolveQueueIndex(musicQueueRef.current, target);
    if (idx === null) {
      return {
        status: 'not_found',
        nowPlaying: getNowPlayingTitle(),
        queue: getQueueTitles(musicQueueRef.current),
        removed: null,
      };
    }

    const nextQueue = [...musicQueueRef.current];
    const [removedItem] = nextQueue.splice(idx, 1);
    const removedTitle = getQueueItemDisplay(removedItem).title || removedItem.query;
    musicQueueRef.current = nextQueue;

    if (musicActiveRef.current) {
      prefetchUpcomingQueue(musicModeRef.current || 'original');
    }

    setEmoState(prev => ({
      ...prev,
      musicState: prev.musicState
        ? { ...prev.musicState, queue: [...nextQueue] }
        : prev.musicState
    }));
    if (nextQueue.length > 0) {
      openQueuePanelFor8s();
    } else {
      closeQueuePanel();
    }

    return {
      status: 'removed',
      nowPlaying: getNowPlayingTitle(),
      queue: getQueueTitles(nextQueue),
      removed: removedTitle,
    };
  }, [closeQueuePanel, getNowPlayingTitle, getQueueTitles, openQueuePanelFor8s, prefetchUpcomingQueue]);

  const reorderQueueItem = useCallback((fromIndex: number, toIndex: number): QueueControlResult => {
    const currentQueue = musicQueueRef.current;
    if (
      fromIndex < 0 ||
      fromIndex >= currentQueue.length ||
      toIndex < 0 ||
      toIndex >= currentQueue.length
    ) {
      return {
        status: 'not_found',
        nowPlaying: getNowPlayingTitle(),
        queue: getQueueTitles(currentQueue),
      };
    }

    const nextQueue = moveQueueItemAtIndex(currentQueue, fromIndex, toIndex);
    musicQueueRef.current = nextQueue;

    if (musicActiveRef.current) {
      prefetchUpcomingQueue(musicModeRef.current || 'original');
    }

    setEmoState(prev => ({
      ...prev,
      musicState: prev.musicState
        ? { ...prev.musicState, queue: [...nextQueue] }
        : prev.musicState
    }));
    openQueuePanelFor8s();

    return {
      status: 'moved',
      nowPlaying: getNowPlayingTitle(),
      queue: getQueueTitles(nextQueue),
    };
  }, [getNowPlayingTitle, getQueueTitles, openQueuePanelFor8s, prefetchUpcomingQueue]);

  const handleRemoveQueueItem = useCallback((index: number) => {
    void removeFromQueue(index + 1);
  }, [removeFromQueue]);

  const handlePlayQueueItem = useCallback((index: number) => {
    const currentQueue = musicQueueRef.current;
    if (index < 0 || index >= currentQueue.length) return;
    if (index > 0) {
      musicQueueRef.current = moveQueueItemAtIndex(currentQueue, index, 0);
    }
    advanceQueue();
  }, [advanceQueue]);

  const handlePlayNextQueueItem = useCallback((index: number) => {
    void reorderQueueItem(index, 0);
  }, [reorderQueueItem]);

  const handleMoveQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    void reorderQueueItem(fromIndex, toIndex);
  }, [reorderQueueItem]);

  const handleClearQueue = useCallback(() => {
    musicQueueRef.current = [];
    closeQueuePanel();
    setEmoState(prev => ({
      ...prev,
      musicState: prev.musicState ? { ...prev.musicState, queue: [] } : prev.musicState
    }));
  }, [closeQueuePanel]);

  const handlePlaybackError = useCallback(() => {
    if (musicQueueRef.current.length > 0) {
      advanceQueue();
      return;
    }

    stopAudioPlayback();
    musicSearchEpochRef.current += 1;
    activeTrackMetaRef.current = null;
    musicCurrentQueryRef.current = undefined;
    musicActiveRef.current = false;
    resetMusicDucking();
    closeQueuePanel();
    setEmoState(prev => ({
      ...prev,
      musicState: { ...prev.musicState, isActive: false },
      isSpeaking: false
    }));
    resumeRestingFaceAfterMusic();

    if (geminiServiceRef.current) {
      const phrases = [
        "Oof… I lost the rhythm for a second.",
        "Hmm, my music brain wandered off for a moment.",
        "Looks like I need a tiny breather—want to try again?"
      ];
      const phrase = phrases[Math.floor(Math.random() * phrases.length)];
      geminiServiceRef.current.sendText(`(System: Playback failed. Say EXACTLY: "${phrase}" then wait for instructions.)`);
    }
  }, [advanceQueue, closeQueuePanel, resetMusicDucking, resumeRestingFaceAfterMusic, stopAudioPlayback]);

  const handleTrackEnded = useCallback(() => {
    advanceQueue();
  }, [advanceQueue]);

  const fetchVideoTranscriptText = useCallback(async (videoId: string): Promise<string> => {
    if (!videoId) return '';
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    try {
      const res = await fetch(`/api/video/transcript?videoId=${encodeURIComponent(videoId)}`, {
        signal: controller.signal,
      });
      if (!res.ok) return '';
      const data = await res.json().catch(() => null) as { transcriptText?: string } | null;
      const text = typeof data?.transcriptText === 'string' ? data.transcriptText.trim() : '';
      if (latestVideoMetaRef.current?.videoId === videoId) {
        latestVideoMetaRef.current.transcriptText = text;
        latestVideoMetaRef.current.transcriptFetched = true;
      }
      return text;
    } catch {
      return '';
    } finally {
      window.clearTimeout(timer);
    }
  }, []);

  const ensureActiveVideoTranscript = useCallback(async (maxWaitMs = 3500): Promise<string> => {
    const meta = latestVideoMetaRef.current;
    if (!meta) return '';
    if (meta.transcriptFetched) {
      return meta.transcriptText || '';
    }
    const videoId = meta.videoId || activeTrackMetaRef.current?.videoId;
    if (!videoId) return '';
    if (!meta.transcriptPromise) {
      meta.transcriptPromise = fetchVideoTranscriptText(videoId).finally(() => {
        if (latestVideoMetaRef.current?.videoId === videoId) {
          latestVideoMetaRef.current.transcriptFetched = true;
        }
      });
    }
    try {
      return await Promise.race([
        meta.transcriptPromise,
        new Promise<string>((resolve) => window.setTimeout(() => resolve(meta.transcriptText || ''), maxWaitMs)),
      ]);
    } catch {
      return meta.transcriptText || '';
    }
  }, [fetchVideoTranscriptText]);

  const playYouTubeVideoFromQuery = useCallback(async (
    rawQuery: string,
    startOffset: number = 0,
    confirmed: boolean = false
  ): Promise<VideoControlResult> => {
    const cleanQuery = rawQuery.trim();
    if (!cleanQuery) return { status: 'not_found' };

    const epoch = ++musicSearchEpochRef.current;
    musicActiveRef.current = true;
    musicMediaTypeRef.current = 'video';
    musicModeRef.current = 'original';
    videoFullscreenRef.current = true;
    musicQueueRef.current = [];
    musicHistoryRef.current = [];
    musicCurrentQueryRef.current = cleanQuery;
    activeTrackMetaRef.current = null;
    latestVideoMetaRef.current = null;
    latestVideoTimeSecRef.current = Math.max(0, startOffset);
    setVideoChatMessages([]);
    activeVideoUserMsgIdRef.current = null;
    activeVideoAssistantMsgIdRef.current = null;
    cancelPetIdleRef.current(true);
    closeQueuePanel();
    stopAudioPlayback();
    resetFaceToNeutralForMusic();

    setEmoState(prev => ({
      ...prev,
      isThinking: false,
      isListening: false,
      isQuestioning: false,
      musicState: {
        isActive: true,
        mediaType: 'video',
        songName: 'Searching YouTube...',
        artist: cleanQuery,
        videoId: undefined,
        candidates: undefined,
        durationSec: undefined,
        mode: 'original',
        startOffset: Math.max(0, startOffset),
        queue: [],
        history: [],
        currentQuery: cleanQuery,
        isVideoFullscreen: true,
        description: undefined,
        publishedAt: undefined,
        chapters: undefined,
      },
    }));

    const video = await searchYouTubeVideo(cleanQuery);
    if (epoch !== musicSearchEpochRef.current) {
      return { status: 'superseded' };
    }

    if (!video) {
      musicActiveRef.current = false;
      musicMediaTypeRef.current = 'music';
      videoFullscreenRef.current = false;
      resetMusicDucking();
      setEmoState(prev => ({
        ...prev,
        musicState: { isActive: false },
      }));
      resumeRestingFaceAfterMusic();
      return { status: 'not_found' };
    }

    if (!confirmed && !doesTitleMatchQuery(cleanQuery, video.title, video.channel)) {
      const items: MediaPickerCandidate[] =
        video.candidateItems && video.candidateItems.length > 0
          ? video.candidateItems.slice(0, 5)
          : [
              {
                videoId: video.videoId,
                title: video.title,
                subtitle: video.channel,
                durationSec: video.durationSec || 0,
                thumbnail: video.thumbnail || '',
                mediaType: 'video',
                description: video.description || '',
                publishedAt: video.publishedAt,
                chapters: video.chapters,
              },
            ];
      pendingMediaChoiceRef.current = {
        query: cleanQuery,
        mediaType: 'video',
        mode: 'original',
        startOffset,
        items,
      };
      musicActiveRef.current = false;
      musicMediaTypeRef.current = 'music';
      videoFullscreenRef.current = false;
      latestVideoMetaRef.current = null;
      resetMusicDucking();
      setEmoState(prev => ({
        ...prev,
        musicState: { isActive: false },
      }));
      resumeRestingFaceAfterMusic();
      return {
        status: 'needs_confirmation',
        title: video.title,
        channel: video.channel,
        durationSec: video.durationSec,
        reason: 'no_title_match',
        hasAlternatives: items.length > 1,
        candidateCount: items.length,
      };
    }

    pendingMediaChoiceRef.current = null;
    setMediaPickerState(prev => (prev.isOpen ? { ...prev, isOpen: false } : prev));
    const clampedStartOffset = clampStartOffset(startOffset, video.durationSec);
    activeTrackMetaRef.current = {
      queryKey: normalizeMusicQuery(cleanQuery),
      mode: 'original',
      videoId: video.videoId,
      title: video.title,
      artist: video.channel,
    };
    latestVideoTimeSecRef.current = clampedStartOffset;
    const transcriptPromise = fetchVideoTranscriptText(video.videoId);
    latestVideoMetaRef.current = {
      videoId: video.videoId,
      title: video.title,
      channel: video.channel,
      durationSec: video.durationSec,
      description: video.description,
      chapters: video.chapters,
      transcriptPromise,
    };

    setEmoState(prev => ({
      ...prev,
      isThinking: false,
      isListening: false,
      isQuestioning: false,
      musicState: {
        isActive: true,
        mediaType: 'video',
        songName: video.title,
        artist: video.channel,
        coverArtUrl: video.thumbnail,
        videoId: video.videoId,
        candidates: video.candidates,
        durationSec: video.durationSec,
        mode: 'original',
        startOffset: clampedStartOffset,
        queue: [],
        history: [],
        currentQuery: cleanQuery,
        isVideoFullscreen: true,
        description: video.description,
        publishedAt: video.publishedAt,
        chapters: video.chapters,
      },
    }));

    return {
      status: 'playing',
      title: video.title,
      channel: video.channel,
      durationSec: video.durationSec,
      description: video.description.slice(0, 1200),
      chapters: video.chapters.slice(0, 16),
    };
  }, [closeQueuePanel, fetchVideoTranscriptText, resetFaceToNeutralForMusic, resetMusicDucking, resumeRestingFaceAfterMusic, stopAudioPlayback]);

  const dismissMediaPicker = useCallback(() => {
    setMediaPickerState(prev => (prev.isOpen ? { ...prev, isOpen: false } : prev));
  }, []);

  const playSelectedMediaCandidate = useCallback((candidate: MediaPickerCandidate) => {
    const pending = pendingMediaChoiceRef.current;
    const query = pending?.query || candidate.title;
    const mode = pending?.mode || 'original';
    const startOffset = clampStartOffset(pending?.startOffset || 0, candidate.durationSec);
    const fallbackIds = (pending?.items || [])
      .map(item => item.videoId)
      .filter(id => id && id !== candidate.videoId);

    pendingMediaChoiceRef.current = null;
    setMediaPickerState(prev => ({ ...prev, isOpen: false }));
    musicSearchEpochRef.current += 1;
    musicActiveRef.current = true;
    musicCurrentQueryRef.current = query;
    cancelPetIdleRef.current(true);
    closeQueuePanel();
    stopAudioPlayback();
    resetFaceToNeutralForMusic();

    if (candidate.mediaType === 'video') {
      musicMediaTypeRef.current = 'video';
      musicModeRef.current = 'original';
      videoFullscreenRef.current = true;
      musicQueueRef.current = [];
      musicHistoryRef.current = [];
      setVideoChatMessages([]);
      activeVideoUserMsgIdRef.current = null;
      activeVideoAssistantMsgIdRef.current = null;
      activeTrackMetaRef.current = {
        queryKey: normalizeMusicQuery(query),
        mode: 'original',
        videoId: candidate.videoId,
        title: candidate.title,
        artist: candidate.subtitle,
      };
      latestVideoTimeSecRef.current = startOffset;
      latestVideoMetaRef.current = {
        videoId: candidate.videoId,
        title: candidate.title,
        channel: candidate.subtitle,
        durationSec: candidate.durationSec || 0,
        description: candidate.description || '',
        chapters: candidate.chapters || [],
        transcriptPromise: fetchVideoTranscriptText(candidate.videoId),
      };
      setEmoState(prev => ({
        ...prev,
        isThinking: false,
        isListening: false,
        isQuestioning: false,
        musicState: {
          isActive: true,
          mediaType: 'video',
          songName: candidate.title,
          artist: candidate.subtitle,
          coverArtUrl: candidate.thumbnail,
          videoId: candidate.videoId,
          candidates: fallbackIds,
          durationSec: candidate.durationSec,
          mode: 'original',
          startOffset,
          queue: [],
          history: [],
          currentQuery: query,
          isVideoFullscreen: true,
          description: candidate.description || '',
          publishedAt: candidate.publishedAt,
          chapters: candidate.chapters || [],
        },
      }));
    } else {
      musicMediaTypeRef.current = 'music';
      musicModeRef.current = mode;
      latestVideoMetaRef.current = null;
      latestVideoTimeSecRef.current = 0;
      activeTrackMetaRef.current = {
        queryKey: normalizeMusicQuery(query),
        mode,
        videoId: candidate.videoId,
        title: candidate.title,
        artist: candidate.subtitle,
      };
      setEmoState(prev => ({
        ...prev,
        isThinking: false,
        isListening: false,
        isQuestioning: false,
        musicState: {
          ...(prev.musicState ?? { isActive: false }),
          isActive: true,
          mediaType: 'music',
          songName: candidate.title,
          artist: candidate.subtitle,
          coverArtUrl: candidate.thumbnail,
          videoId: candidate.videoId,
          candidates: fallbackIds,
          durationSec: candidate.durationSec,
          mode,
          startOffset,
          queue: [...musicQueueRef.current],
          history: [...musicHistoryRef.current],
          currentQuery: query,
          isVideoFullscreen: prev.musicState?.isVideoFullscreen,
          description: undefined,
          publishedAt: undefined,
          chapters: undefined,
        },
      }));
    }
  }, [closeQueuePanel, fetchVideoTranscriptText, resetFaceToNeutralForMusic, stopAudioPlayback]);

  const handleAskAboutVideo = useCallback(async (question: string, currentTimeSec: number) => {
    const cleanQuestion = question.trim();
    if (!cleanQuestion) return;

    const msgId = `vid-u-${++videoChatIdSeqRef.current}`;
    activeVideoUserMsgIdRef.current = null;
    activeVideoAssistantMsgIdRef.current = null;

    setVideoChatMessages(prev => [
      ...prev.slice(-49),
      {
        id: msgId,
        role: 'user',
        text: cleanQuestion,
        timestampSec: Math.max(0, Math.round(currentTimeSec)),
      },
    ]);

    const transcript = await ensureActiveVideoTranscript(3200);
    const meta = latestVideoMetaRef.current;
    const prompt = buildVideoContextPrompt({
      title: meta?.title || activeTrackMetaRef.current?.title || 'YouTube Video',
      channel: meta?.channel || activeTrackMetaRef.current?.artist,
      durationSec: meta?.durationSec,
      currentTimeSec,
      description: meta?.description,
      chapters: meta?.chapters,
      transcript,
      question: cleanQuestion,
    });

    geminiServiceRef.current?.sendText(prompt);
  }, [ensureActiveVideoTranscript]);

  const handleStopMusic = useCallback(() => {
    stopAudioPlayback();
    musicSearchEpochRef.current += 1;
    activeTrackMetaRef.current = null;
    latestVideoMetaRef.current = null;
    latestVideoTimeSecRef.current = 0;
    musicQueueRef.current = [];
    musicHistoryRef.current = [];
    musicCurrentQueryRef.current = undefined;
    musicActiveRef.current = false;
    musicMediaTypeRef.current = 'music';
    videoFullscreenRef.current = false;
    setVideoChatMessages([]);
    activeVideoUserMsgIdRef.current = null;
    activeVideoAssistantMsgIdRef.current = null;
    resetMusicDucking();
    closeQueuePanel();
    setEmoState(prev => ({
      ...prev,
      musicState: { isActive: false },
      isSpeaking: false
    }));
    resumeRestingFaceAfterMusic();
    if (geminiServiceRef.current) {
      geminiServiceRef.current.sendText("(System: User clicked STOP. Immediately exit music/video playback mode.)");
    }
  }, [closeQueuePanel, resetMusicDucking, resumeRestingFaceAfterMusic, stopAudioPlayback]);

  const startSession = async () => {
    if (isSessionStartingOrActiveRef.current || emoState.isConnected || isConnecting) return;
    isSessionStartingOrActiveRef.current = true;

    try {
      setIsConnecting(true);
      setError(null);
      nextStartTimeRef.current = 0;
      echoCooldownUntilRef.current = 0;
      isAISpeakingRef.current = false;
      audioSourcesRef.current = [];
      pendingOutputBuffersRef.current = [];

      voiceGateRef.current.reset();
      frameChunkerRef.current.reset();
      sileroVadRef.current.reset();
      speechDecisionRef.current.reset();
      resetMusicDucking();
      latestNeuralProbRef.current = null;
      vadQueuedFramesRef.current = 0;
      vadQueueRef.current = Promise.resolve();
      void sileroVadRef.current.load();
      lastQuestionAskedAtRef.current = null;
      turnHadCattechSpeakingRef.current = false;
      gateActivePrevRef.current = false;
      gatePassedPrevRef.current = false;
      lastGatePassedAtRef.current = 0;
      manualInterruptAtRef.current = 0;
      clearSoftInterruptTimers();
      pendingInterruptRef.current = false;
      pendingInterruptStartedAtRef.current = 0;
      isSoftAudioSuspendedRef.current = false;
      continuousVoicedStartAtRef.current = 0;
      softPauseWallStartMsRef.current = null;
      outputSuspendPromiseRef.current = null;
      lastGateVoicedAtRef.current = 0;
      resetPauseTrackingFlags();
      latestUtteranceTranscriptRef.current = '';
      latestUtteranceFirstTranscriptAtRef.current = null;
      lastConfirmedInterruptRef.current = null;
      hasRealAiReplyAfterConfirmRef.current = false;
      pendingContinueAfterPlaybackRef.current = null;
      lastContinueSentRef.current = null;
      resetTurnAudioStats();
      clearSuppressInterruptedTurn('session_reset');

      // Start microphone request synchronously inside user click before any await preserves user gesture activation
      const micAvailable = Boolean(navigator.mediaDevices?.getUserMedia);
      const initialMicPromise: Promise<MediaStream> | null = micAvailable
        ? navigator.mediaDevices.getUserMedia(buildAudioConstraints(demoAudioConfigRef.current, true))
        : null;

      // Initialize & unlock dedicated 24kHz playback AudioContext synchronously inside user click
      const outCtx = ensureOutputAudioContext();
      const outUnlockPromise = unlockOutputAudio(outCtx);

      const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
      const ctx = new AudioContextClass();
      audioContextRef.current = ctx;
      const ctxResumePromise = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();

      let stream: MediaStream | null = null;
      try {
        if (!initialMicPromise) {
          console.warn("[App] Microphone API unavailable in this browser context.");
          isSessionStartingOrActiveRef.current = false;
          if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
            void audioContextRef.current.close().catch(() => {});
          }
          audioContextRef.current = null;
          if (outputAudioContextRef.current && outputAudioContextRef.current.state !== 'closed') {
            void outputAudioContextRef.current.close().catch(() => {});
          }
          outputAudioContextRef.current = null;
          setError("Microphone access is required in a secure browser context.");
          return;
        }
        try {
          stream = await initialMicPromise;
        } catch (constraintErr: any) {
          if (constraintErr?.name === 'NotAllowedError' || constraintErr?.name === 'PermissionDeniedError') {
            throw constraintErr;
          }
          try {
            stream = await navigator.mediaDevices.getUserMedia(
              buildAudioConstraints(demoAudioConfigRef.current, false)
            );
          } catch (basicErr: any) {
            if (basicErr?.name === 'NotAllowedError' || basicErr?.name === 'PermissionDeniedError') {
              throw basicErr;
            }
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          }
        }
        streamRef.current = stream;
        void refreshAudioInputDevices();
        await Promise.all([ctxResumePromise, outUnlockPromise]);
      } catch (err: any) {
        console.warn("Media access failed.", err?.name || err?.message || err);
        isSessionStartingOrActiveRef.current = false;
        if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
          void audioContextRef.current.close().catch(() => {});
        }
        audioContextRef.current = null;
        if (outputAudioContextRef.current && outputAudioContextRef.current.state !== 'closed') {
          void outputAudioContextRef.current.close().catch(() => {});
        }
        outputAudioContextRef.current = null;
        if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
          const msgLower = String(err?.message || '').toLowerCase();
          const inIframe = window.self !== window.top;
          if (msgLower.includes('system')) {
            setError("Microphone is blocked in your device/OS Privacy Settings for this browser.");
          } else if (inIframe) {
            setError("Microphone blocked in preview frame. Open the app in a new tab or check browser OS permissions.");
          } else {
            setError("Microphone permission denied. Please allow microphone access.");
          }
        } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
          setError("No microphone found on this device.");
        } else {
          setError("Microphone access is required.");
        }
        return;
      }

      // Re-verify output audio context wasn't suspended by mic permission / route change
      await unlockOutputAudio(outCtx);

      if (stream) {
        const analyzer = ctx.createAnalyser();
        analyzer.fftSize = 1024;
        analyzer.smoothingTimeConstant = 0.25;
        analyzerRef.current = analyzer;
        const freqBins = new Uint8Array(analyzer.frequencyBinCount);

        const micSource = ctx.createMediaStreamSource(stream);

        const hpf = ctx.createBiquadFilter();
        hpf.type = 'highpass';
        hpf.frequency.value = MIC_HIGHPASS_HZ;

        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.value = MIC_LOWPASS_HZ;

        micSource.connect(hpf);
        hpf.connect(lpf);
        lpf.connect(analyzer);

        const activeTrack = stream.getAudioTracks()[0];
        const trackSettings = activeTrack?.getSettings?.() ?? {};
        console.info(
          `[AudioCapture] hpf=${MIC_HIGHPASS_HZ}Hz lpf=${MIC_LOWPASS_HZ}Hz ` +
            `noiseSuppression=${trackSettings.noiseSuppression ?? demoAudioConfigRef.current.noiseSuppression} ` +
            `(configured=${demoAudioConfigRef.current.noiseSuppression}) ` +
            `autoGainControl=${trackSettings.autoGainControl ?? demoAudioConfigRef.current.autoGainControl} ` +
            `echoCancellation=${trackSettings.echoCancellation ?? true} ` +
            `sampleRate=${ctx.sampleRate} mic=${demoAudioConfigRef.current.selectedMicDeviceId || 'default'}`
        );

        const processor = ctx.createScriptProcessor(2048, 1, 1);

        processor.onaudioprocess = (e) => {
          if (!isSessionStartingOrActiveRef.current) return;
          if (ctx.state === 'closed') return;
          if (ctx.state === 'suspended') {
            const nowMs = Date.now();
            if (nowMs - lastAudioResumeAttemptRef.current > 1000) {
              lastAudioResumeAttemptRef.current = nowMs;
              void ctx.resume().catch(() => {});
            }
          }

          if (isMicMutedRef.current) {
            frameChunkerRef.current.reset();
            sileroVadRef.current.reset();
            speechDecisionRef.current.resetWindow();
            latestNeuralProbRef.current = null;
            voiceGateRef.current.resetWindow();
            resetMusicDucking();
            continuousVoicedStartAtRef.current = 0;
            gateActivePrevRef.current = false;
            gatePassedPrevRef.current = false;
            if (isStreamingAudioTurnRef.current) {
              isStreamingAudioTurnRef.current = false;
              geminiServiceRef.current?.completeAudioTurn();
              clearSuppressInterruptedTurn('complete_audio_turn');
            }
            voicedMsInTurnRef.current = 0;
            turnHadCattechSpeakingRef.current = false;
            clearSuppressInterruptedTurn('voice_gate_reset');
            isUserSpeakingRef.current = false;
            wasUserSpeakingRef.current = false;
            setEmoState(prev => {
              if (!prev.isListening && !prev.isThinking && prev.volumeLevel === 0) return prev;
              return { ...prev, isListening: false, isThinking: false, volumeLevel: 0 };
            });
            return;
          }

          const inputData = e.inputBuffer.getChannelData(0);
          const inputSampleRate = ctx.sampleRate;
          const targetRate = 16000;
          const downsampledData = downsampleBuffer(inputData, inputSampleRate, targetRate);
          const downsampledCopy =
            inputSampleRate === targetRate ? new Float32Array(downsampledData) : downsampledData;
          const frames512 = frameChunkerRef.current.push(downsampledCopy);
          if (frames512.length === 0) {
            return;
          }

          analyzer.getByteFrequencyData(freqBins);
          const spectrumSnapshot = analyzeVoiceBand(freqBins, inputSampleRate, analyzer.fftSize);

          // Drop oldest backlog if browser stalls so VAD stays real-time.
          if (vadQueuedFramesRef.current > 16) {
            return;
          }
          vadQueuedFramesRef.current += frames512.length;

          vadQueueRef.current = vadQueueRef.current
            .then(async () => {
              for (const frame512 of frames512) {
                vadQueuedFramesRef.current = Math.max(0, vadQueuedFramesRef.current - 1);
                if (
                  !isSessionStartingOrActiveRef.current ||
                  audioContextRef.current !== ctx ||
                  (ctx.state as AudioContextState) === 'closed' ||
                  isMicMutedRef.current
                ) {
                  continue;
                }

                if (!demoAudioConfigRef.current.holdToTalkEnabled) {
                  const neuralProb = await sileroVadRef.current.prob(frame512);
                  if (
                    !isSessionStartingOrActiveRef.current ||
                    audioContextRef.current !== ctx ||
                    (ctx.state as AudioContextState) === 'closed' ||
                    isMicMutedRef.current
                  ) {
                    continue;
                  }
                  latestNeuralProbRef.current = neuralProb;
                }

                const now = Date.now();
                let sumSq = 0;
                for (let i = 0; i < frame512.length; i++) {
                  sumSq += frame512[i] * frame512[i];
                }
                const frameRms = Math.sqrt(sumSq / frame512.length);
                const frameDurationMs = (frame512.length / targetRate) * 1000;
                if (frameRms > peakRmsSinceUpdateRef.current) {
                  peakRmsSinceUpdateRef.current = frameRms;
                }

                if (
                  !pendingInterruptRef.current &&
                  isAISpeakingRef.current &&
                  audioSourcesRef.current.length === 0 &&
                  pendingOutputBuffersRef.current.length === 0
                ) {
                  clearActivePlaybackState('watchdog', { keepCooldownMs: 0 });
                }

                const isInWarmup = now < micWarmupUntilRef.current;
                const cattechSpeakingOrQueued =
                  isAISpeakingRef.current ||
                  audioSourcesRef.current.length > 0 ||
                  pendingOutputBuffersRef.current.length > 0 ||
                  now < echoCooldownUntilRef.current;
                const musicV2Active = MUSIC_VOICE_V2 && musicActiveRef.current;
                if (musicV2Active && !musicActivePrevForDuckRef.current) {
                  musicWarmupRef.current = true;
                  musicBaselineRmsRef.current = 0;
                } else if (!musicV2Active && musicActivePrevForDuckRef.current) {
                  resetMusicDucking();
                }
                musicActivePrevForDuckRef.current = musicV2Active;

                const gateActive = cattechSpeakingOrQueued || musicActiveRef.current;

                if (gateActive && !gateActivePrevRef.current) {
                  voiceGateRef.current.resetWindow();
                  clearSuppressInterruptedTurn('voice_gate_reset');
                  gatePassedPrevRef.current = false;
                }
                gateActivePrevRef.current = gateActive;

                if (isInWarmup) {
                  const wasStreamingAudioTurn = isStreamingAudioTurnRef.current;
                  speechDecisionRef.current.resetWindow();
                  voicedMsInTurnRef.current = 0;
                  turnHadCattechSpeakingRef.current = false;
                  isStreamingAudioTurnRef.current = false;
                  if (wasStreamingAudioTurn) {
                    geminiServiceRef.current?.completeAudioTurn();
                    clearSuppressInterruptedTurn('complete_audio_turn');
                  }
                  isUserSpeakingRef.current = false;
                  wasUserSpeakingRef.current = false;
                  continue;
                }

                // Voiceprint enrollment capture (does not send audio to Gemini while recording sample)
                if (isEnrollingVoiceprintRef.current) {
                  const enrollRes = voiceprintEnrollerRef.current.pushFrame(frame512, frameDurationMs, frameRms);
                  if (enrollRes.done) {
                    isEnrollingVoiceprintRef.current = false;
                    setIsEnrollingVoiceprint(false);
                    setEnrollmentProgress(1);
                    if (enrollRes.profile) {
                      speakerLockGateRef.current.setProfile(enrollRes.profile);
                      setSpeakerProfile(enrollRes.profile);
                      setEnrollmentNotice('Voiceprint locked and ready.');
                      try {
                        localStorage.setItem(VOICEPRINT_STORAGE_KEY, JSON.stringify(enrollRes.profile));
                      } catch {
                        // Ignore storage errors
                      }
                    } else {
                      setEnrollmentNotice(enrollRes.error || 'Enrollment failed. Try again.');
                    }
                  } else if (now - lastEnrollProgressUiRef.current >= 120) {
                    lastEnrollProgressUiRef.current = now;
                    setEnrollmentProgress(enrollRes.progress);
                  }
                  continue;
                }

                // Hold-to-Talk Demo Mode (bypasses open-mic VAD gating; streams strictly while held)
                if (demoAudioConfigRef.current.holdToTalkEnabled) {
                  if (!holdToTalkRef.current.isActive()) {
                    holdToTalkRef.current.pushIdleFrame(frame512, frameDurationMs);
                    continue;
                  }
                  if (geminiServiceRef.current && ctx.state === 'running') {
                    geminiServiceRef.current.sendAudioChunk(frame512, true);
                  }
                  isStreamingAudioTurnRef.current = true;
                  isUserSpeakingRef.current = true;
                  wasUserSpeakingRef.current = true;
                  cancelPetIdleRef.current(true);
                  lastVoiceActivityTimeRef.current = now;
                  lastInteractionTimeRef.current = now;
                  voicedMsInTurnRef.current += frameDurationMs;
                  continue;
                }

                // Optional Speaker Lock (off by default). Always bypasses for active barge-in / emergency stop.
                if (
                  demoAudioConfigRef.current.speakerLockEnabled &&
                  speakerProfileRef.current &&
                  !isUserSpeakingRef.current
                ) {
                  const bypassForSafety = shouldBypassSpeakerLockForSafety({
                    cattechSpeakingOrQueued,
                    latestTranscript: latestUtteranceTranscriptRef.current,
                    holdToTalkActive: false,
                  });
                  const speakerEval = speakerLockGateRef.current.evaluateFrame(frame512, {
                    rms: frameRms,
                    enabled: true,
                    threshold: demoAudioConfigRef.current.speakerLockThreshold,
                    bypass: bypassForSafety,
                  });
                  if (!speakerEval.allowed) {
                    speechDecisionRef.current.resetWindow();
                    continue;
                  }
                }

                // Legacy fallback VAD + spectrum (used ONLY as fallback when Silero probability is unavailable).
                const fallbackVad = evaluateVoiceActivity({
                  rms: frameRms,
                  noiseFloor: noiseFloorRef.current,
                  isCurrentlySpeaking: isUserSpeakingRef.current,
                  isMusicActive: musicActiveRef.current,
                  spectrum: spectrumSnapshot,
                  vadState: vadStateRef.current,
                });
                const fallbackNonVoiceSpectrum =
                  spectrumSnapshot.hasSpectrumData &&
                  ((spectrumSnapshot.highNoiseEnergy > 42 &&
                    spectrumSnapshot.voiceEnergy < 30 &&
                    spectrumSnapshot.voiceDominanceRatio < 0.28) ||
                    (spectrumSnapshot.lowNoiseEnergy > 50 &&
                      spectrumSnapshot.voiceEnergy < 35 &&
                      spectrumSnapshot.voiceDominanceRatio < 0.30) ||
                    (spectrumSnapshot.lowNoiseEnergy > 35 &&
                      spectrumSnapshot.highNoiseEnergy > 35 &&
                      spectrumSnapshot.speechPeakContrast < 1.65) ||
                    (spectrumSnapshot.voiceDominanceRatio < 0.30 &&
                      spectrumSnapshot.speechPeakContrast < 1.30));

                // Music-only case (Cattech NOT speaking/queued/cooldown and outputLevel <= 0.01):
                // bypass voiceGate so its noise floor never learns the song.
                const musicOnlyNoCattechEcho =
                  musicV2Active &&
                  !cattechSpeakingOrQueued &&
                  outputLevelRef.current <= 0.01;

                // Echo-coupling check from voiceGate.ts stays active while Cattech audio is outputting.
                let echoAllowed = true;
                if (musicOnlyNoCattechEcho) {
                  echoAllowed = true;
                } else {
                  const echoRiskActive =
                    isAISpeakingRef.current ||
                    audioSourcesRef.current.length > 0 ||
                    pendingOutputBuffersRef.current.length > 0 ||
                    musicActiveRef.current ||
                    outputLevelRef.current > 0.01 ||
                    now < echoCooldownUntilRef.current - 500;
                  if (gateActive) {
                    const gateResult = voiceGateRef.current.process(
                      frame512,
                      outputLevelRef.current,
                      musicActiveRef.current,
                      now
                    );
                    echoAllowed = !echoRiskActive || gateResult.voiced || gateResult.passed;
                    if (gateResult.voiced) {
                      lastGateVoicedAtRef.current = now;
                    }
                  } else if (!isUserSpeakingRef.current) {
                    voiceGateRef.current.process(frame512, outputLevelRef.current, false, now);
                  }
                }

                const decision = speechDecisionRef.current.processFrame(frame512, {
                  rms: frameRms,
                  outputLevel: outputLevelRef.current,
                  musicActive: musicActiveRef.current,
                  cattechSpeaking: cattechSpeakingOrQueued,
                  nowMs: now,
                  echoAllowed,
                  fallbackVoiceDetected: fallbackVad.isVoiceDetected,
                  fallbackNonVoiceSpectrum,
                  questionAskedAtMs: lastQuestionAskedAtRef.current,
                  frameDurationMs,
                  duckGain: musicV2Active ? musicDuckGainRef.current : 1,
                  musicBaselineRms: musicV2Active ? musicBaselineRmsRef.current : 0,
                  musicWarmup: musicV2Active ? musicWarmupRef.current : false,
                });
                noiseFloorRef.current = decision.diagnostics.noiseFloor;

                if (musicV2Active) {
                  const duckResult = musicDuckerRef.current.processFrame({
                    rms: frameRms,
                    speechProb: decision.speechProb,
                    nowMs: now,
                    musicActive: true,
                    turnActive: decision.passed,
                    ducked: musicDuckGainRef.current < 1,
                  });
                  musicBaselineRmsRef.current = duckResult.musicBaselineRms;
                  musicWarmupRef.current = duckResult.musicWarmup;
                  if (duckResult.targetGain !== musicDuckGainRef.current) {
                    musicDuckGainRef.current = duckResult.targetGain;
                    setMusicDuckGain(duckResult.targetGain);
                  }
                }

                if (decision.justAcceptedTurn) {
                  if (cattechSpeakingOrQueued) {
                    turnHadCattechSpeakingRef.current = true;
                  }

                  const currentEmotion = latestFaceRef.current.emotion;
                  const isPetTurnStart = readStoredPersonality() === 'pet';
                  if (
                    !gateActive &&
                    currentEmotion !== EmoEmotion.NEUTRAL &&
                    currentEmotion !== EmoEmotion.SLEEPY &&
                    !musicActiveRef.current &&
                    !explicitAffectActiveRef.current &&
                    (currentEmotion === EmoEmotion.NAP || (!isPetTurnStart && now - lastFaceUpdateAtRef.current > 2500))
                  ) {
                    if (accentRestoreTimerRef.current) {
                      clearTimeout(accentRestoreTimerRef.current);
                      accentRestoreTimerRef.current = null;
                    }
                    geminiFaceEpochRef.current += 1;
                    lastGeminiFaceRef.current = {
                      emotion: EmoEmotion.NEUTRAL,
                      dynamicConfig: { label: 'NEUTRAL' },
                    };
                    swapEmotion(EmoEmotion.NEUTRAL, { label: 'NEUTRAL' });
                  }

                  if (geminiServiceRef.current && ctx.state === 'running') {
                    for (const preFrame of decision.preRollFrames) {
                      geminiServiceRef.current.sendAudioChunk(preFrame);
                    }
                  }

                  if (gateActive) {
                    lastGatePassedAtRef.current = now;
                    gatePassedPrevRef.current = true;
                    if (
                      isAISpeakingRef.current ||
                      audioSourcesRef.current.length > 0 ||
                      pendingOutputBuffersRef.current.length > 0
                    ) {
                      startSoftInterrupt(now);
                    } else if (now < echoCooldownUntilRef.current) {
                      echoCooldownUntilRef.current = 0;
                    }
                  }

                  pendingContinueAfterPlaybackRef.current = null;
                  isStreamingAudioTurnRef.current = true;
                  isUserSpeakingRef.current = true;
                  wasUserSpeakingRef.current = true;
                  cancelPetIdleRef.current(true);
                  lastVoiceActivityTimeRef.current = now;
                  lastInteractionTimeRef.current = now;
                  voicedMsInTurnRef.current = Math.max(
                    voicedMsInTurnRef.current,
                    decision.diagnostics.turnTotalSpeechMs
                  );
                } else if (decision.passed) {
                  if (cattechSpeakingOrQueued) {
                    turnHadCattechSpeakingRef.current = true;
                  }
                  if (geminiServiceRef.current && ctx.state === 'running') {
                    geminiServiceRef.current.sendAudioChunk(frame512, decision.isSpeech);
                  }
                  isStreamingAudioTurnRef.current = true;
                  isUserSpeakingRef.current = true;
                  wasUserSpeakingRef.current = true;
                  cancelPetIdleRef.current(true);
                  lastInteractionTimeRef.current = now;
                  if (decision.isSpeech) {
                    lastVoiceActivityTimeRef.current = now;
                    voicedMsInTurnRef.current += frameDurationMs;
                  }

                  if (gateActive) {
                    lastGatePassedAtRef.current = now;
                    gatePassedPrevRef.current = true;
                    const gateDiag = voiceGateRef.current.getDiagnostics();
                    if (decision.isSpeech && echoAllowed && gateDiag.midBandRatio >= 0.12) {
                      if (continuousVoicedStartAtRef.current === 0) {
                        continuousVoicedStartAtRef.current = now;
                      }
                      if (
                        pendingInterruptRef.current &&
                        !isSoftAudioSuspendedRef.current &&
                        now - continuousVoicedStartAtRef.current >= 400
                      ) {
                        suspendOutputCtxForConfirm();
                      }
                    } else {
                      continuousVoicedStartAtRef.current = 0;
                    }
                  }
                } else {
                  continuousVoicedStartAtRef.current = 0;
                  const wasGatePassed = gatePassedPrevRef.current;
                  gatePassedPrevRef.current = false;
                  if (pendingInterruptRef.current && pendingInterruptGateStayTimerRef.current) {
                    clearTimeout(pendingInterruptGateStayTimerRef.current);
                    pendingInterruptGateStayTimerRef.current = null;
                  }

                  if (decision.justEndedTurn) {
                    const wasStreamingAudioTurn = isStreamingAudioTurnRef.current;
                    const shouldComplete = decision.isRealTurn || wasStreamingAudioTurn;
                    isStreamingAudioTurnRef.current = false;
                    voicedMsInTurnRef.current = 0;
                    turnHadCattechSpeakingRef.current = false;
                    isUserSpeakingRef.current = false;
                    wasUserSpeakingRef.current = false;
                    if (shouldComplete) {
                      geminiServiceRef.current?.completeAudioTurn();
                      clearSuppressInterruptedTurn('complete_audio_turn');
                    }
                    if (wasGatePassed) {
                      clearSuppressInterruptedTurn('voice_gate_reset');
                    }
                    if (!cattechSpeakingOrQueued) {
                      setEmoState(prev => {
                        if (prev.isSpeaking) return prev;
                        const nextThinking = shouldComplete;
                        if (!prev.isListening && prev.isThinking === nextThinking && prev.volumeLevel === 0) {
                          return prev;
                        }
                        return { ...prev, isListening: false, isThinking: nextThinking, volumeLevel: 0 };
                      });
                    }
                  } else {
                    const wasStreamingAudioTurn = isStreamingAudioTurnRef.current;
                    isStreamingAudioTurnRef.current = false;
                    if (wasStreamingAudioTurn) {
                      geminiServiceRef.current?.completeAudioTurn();
                      clearSuppressInterruptedTurn('complete_audio_turn');
                    }
                    isUserSpeakingRef.current = false;
                    wasUserSpeakingRef.current = false;
                    voicedMsInTurnRef.current = 0;
                    if (!cattechSpeakingOrQueued) {
                      setEmoState(prev => {
                        if (prev.isSpeaking) return prev;
                        if (!prev.isListening && prev.volumeLevel === 0) return prev;
                        return { ...prev, isListening: false, volumeLevel: 0 };
                      });
                    }
                  }
                  continue;
                }

                // Rule (b): listening & volume UI only appear once the turn is accepted (`decision.passed`).
                if (decision.justAcceptedTurn || now - lastVolumeUpdateRef.current >= 55) {
                  lastVolumeUpdateRef.current = now;
                  const measuredRms = Math.max(frameRms, peakRmsSinceUpdateRef.current);
                  peakRmsSinceUpdateRef.current = 0;
                  const excess = Math.max(0, measuredRms - noiseFloorRef.current);
                  const nextVolume = Math.min(1, Math.max(0.18, excess * 18));
                  setEmoState(prev => {
                    if (prev.isSpeaking) return prev;
                    if (
                      prev.isListening &&
                      !prev.isThinking &&
                      Math.abs(prev.volumeLevel - nextVolume) < 0.03
                    ) {
                      return prev;
                    }
                    return { ...prev, isListening: true, isThinking: false, volumeLevel: nextVolume };
                  });
                }
              }
            })
            .catch(() => {
              vadQueuedFramesRef.current = 0;
            });
        };

        const muteNode = ctx.createGain();
        muteNode.gain.value = 0;
        analyzer.connect(processor);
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
              ...(isMoving ? { obstacleDetected: false, edgeDetected: false } : {})
            }));
          }
        );
      }

      const visionSafety = getVisionSafety();

      const gemini = new GeminiLiveService(outCtx, {
        manualVad: Boolean(
          demoAudioConfigRef.current.holdToTalkEnabled && demoAudioConfigRef.current.manualVadEnabled
        ),
        onAudioData: (buffer) => {
          cancelPetIdleRef.current(true);
          if (
            pendingInterruptRef.current &&
            (serverSentInterruptedDuringPauseRef.current || aiTurnCompletedRef.current)
          ) {
            const channelData = buffer.getChannelData(0);
            let audible = false;
            for (let i = 0; i < channelData.length; i++) {
              if (Math.abs(channelData[i]) >= 0.01) {
                audible = true;
                break;
              }
            }
            if (!audible) {
              return;
            }
            serverSentReplyOrToolDuringPauseRef.current = true;
            confirmSoftInterrupt({ fromServerReply: true });
          }
          if (suppressInterruptedTurnRef.current) {
            if (Date.now() - suppressedAtRef.current >= SUPPRESS_FAILSAFE_MS) {
              clearSuppressInterruptedTurn('failsafe_2.5s');
            } else {
              pushHeldSuppressedChunk(buffer);
              recordAudioDrop('suppress');
              return;
            }
          }
          if (musicActiveRef.current && musicMediaTypeRef.current !== 'video' && musicModeRef.current === 'original') {
            recordAudioDrop('music');
            return;
          }

          {
            const channelData = buffer.getChannelData(0);
            for (let i = 0; i < channelData.length; i++) {
              if (Math.abs(channelData[i]) >= 0.01) {
                hasRealAiReplyAfterConfirmRef.current = true;
                break;
              }
            }
          }

          playAudioBuffer(buffer);
        },
        onInputTranscript: (transcript) => {
          const trimmedTranscript = transcript.trim();
          if (trimmedTranscript && !hasLatinOrDevanagariLetters(trimmedTranscript)) {
            if (pendingInterruptRef.current) {
              console.log(
                '[softInterrupt] Cancelling on non-Latin/non-Devanagari transcript:',
                trimmedTranscript
              );
              cancelSoftInterrupt();
            }
            return;
          }
          if (trimmedTranscript) {
            if (!isBackchannelOnlyTranscript(trimmedTranscript)) {
              pendingContinueAfterPlaybackRef.current = null;
              const activeWebSources = webSourcesStateRef.current;
              if (
                activeWebSources &&
                webSourcesTurnSpokenRef.current &&
                Date.now() - webSourcesShownAtRef.current >= 1500 &&
                countWords(trimmedTranscript) >= 2
              ) {
                const lowerTranscript = trimmedTranscript.toLowerCase();
                const isExplicitFollowUp =
                  /\b(more|details?|source|sources|link|links|website|article|that|it|this|email|emails|inbox|mail|sender|calendar|event|events|meeting|meetings|schedule|task|tasks|reminder|reminders|call|dial|phone|contact|contacts|number|yes|confirm|first|second)\b|(?:अझ|थप|त्यो|यसको|त्यसको|लिंक|स्रोत|जानकारी|इमेल|मेल|क्यालेन्डर|मिटिङ|रिमाइन्डर|टास्क|कल|फोन|नम्बर|सम्पर्क|कन्ट्याक्ट|हो)/iu.test(
                    lowerTranscript
                  );
                const topicText =
                  activeWebSources.kind === 'web'
                    ? activeWebSources.query
                    : activeWebSources.kind === 'gmail'
                      ? `${activeWebSources.query} ${activeWebSources.messages.map((m) => `${m.from} ${m.subject}`).join(' ')}`
                      : activeWebSources.kind === 'calendar'
                        ? `${activeWebSources.query || ''} ${activeWebSources.events.map((e) => e.title).join(' ')}`
                        : activeWebSources.kind === 'contacts'
                          ? `${activeWebSources.query} ${activeWebSources.contacts.map((c) => c.displayName).join(' ')}`
                          : activeWebSources.tasks.map((t) => t.title).join(' ');
                const queryTokens = topicText
                  .toLowerCase()
                  .split(/[^\p{L}\p{M}\p{N}]+/u)
                  .filter(
                    (tok) =>
                      tok.length >= 3 &&
                      !['the', 'and', 'for', 'with', 'about', 'what', 'where', 'when', 'who', 'how', 'from', 'nepal', 'news', 'today', 'latest', 'inbox'].includes(tok)
                  );
                const sharesTopic = queryTokens.some((tok) => lowerTranscript.includes(tok));
                if (!isExplicitFollowUp && !sharesTopic) {
                  dismissWebSources();
                }
              }
            }
            if (!latestUtteranceTranscriptRef.current || latestUtteranceFirstTranscriptAtRef.current === null) {
              latestUtteranceFirstTranscriptAtRef.current = Date.now();
            }
            latestUtteranceTranscriptRef.current = trimmedTranscript;
            if (
              lastConfirmedInterruptRef.current &&
              !lastConfirmedInterruptRef.current.retried &&
              !hasRealAiReplyAfterConfirmRef.current &&
              Date.now() - lastConfirmedInterruptRef.current.at <= INTERRUPT_RETRY_WINDOW_MS
            ) {
              lastConfirmedInterruptRef.current.transcript = trimmedTranscript;
            }
            if (showUserTranscriptionRef.current) {
              if (liveUserTranscriptTimerRef.current) {
                clearTimeout(liveUserTranscriptTimerRef.current);
                liveUserTranscriptTimerRef.current = null;
              }
              setLiveUserTranscript(trimmedTranscript);
              const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              if (!activeChatUserMsgIdRef.current) {
                const newMsgId = `chat-u-${++chatTranscriptIdSeqRef.current}`;
                activeChatUserMsgIdRef.current = newMsgId;
                setChatTranscriptMessages(prev => [
                  ...prev.slice(-99),
                  { id: newMsgId, role: 'user', text: trimmedTranscript, time: nowTime },
                ]);
              } else {
                const targetId = activeChatUserMsgIdRef.current;
                setChatTranscriptMessages(prev =>
                  prev.map(msg => (msg.id === targetId ? { ...msg, text: trimmedTranscript } : msg))
                );
              }
            }
            if (showUserTranscriptionRef.current && musicActiveRef.current && musicMediaTypeRef.current === 'video' && !videoFullscreenRef.current) {
              if (!activeVideoUserMsgIdRef.current) {
                const newUserMsgId = `vid-u-${++videoChatIdSeqRef.current}`;
                activeVideoUserMsgIdRef.current = newUserMsgId;
                activeVideoAssistantMsgIdRef.current = null;
                setVideoChatMessages(prev => [
                  ...prev.slice(-49),
                  { id: newUserMsgId, role: 'user', text: trimmedTranscript },
                ]);
              } else {
                const targetId = activeVideoUserMsgIdRef.current;
                setVideoChatMessages(prev =>
                  prev.map(msg => (msg.id === targetId ? { ...msg, text: trimmedTranscript } : msg))
                );
              }
            }
          }
          if (countWords(transcript) >= 1) {
            if (pendingInterruptRef.current) {
              if (isImmediateInterruptTranscript(transcript)) {
                console.log('[softInterrupt] Confirming via command/multi-word transcript:', transcript);
                hasNonBackchannelTranscriptInPauseRef.current = true;
                sawRealUserTranscriptInPauseRef.current = true;
                confirmSoftInterrupt({ confirmingTranscript: trimmedTranscript });
              } else {
                suspendOutputCtxForConfirm();
                if (!isBackchannelOnlyTranscript(transcript)) {
                  sawRealUserTranscriptInPauseRef.current = true;
                }
                console.log('[softInterrupt] Deferring confirm for backchannel/ambiguous transcript:', transcript);
                backchannelTranscriptDuringPauseRef.current = true;
                if (pendingInterruptGateStayTimerRef.current) {
                  clearTimeout(pendingInterruptGateStayTimerRef.current);
                  pendingInterruptGateStayTimerRef.current = null;
                }
                if (serverSentInterruptedDuringPauseRef.current) {
                  rescheduleSoftInterruptTimeout(1200);
                }
              }
            } else if (suppressInterruptedTurnRef.current) {
              const nowMs = Date.now();
              if (firstConfirmingTranscriptAtRef.current === null) {
                firstConfirmingTranscriptAtRef.current = nowMs;
                scheduleFirstTranscriptSuppressClear(nowMs);
              } else if (nowMs - firstConfirmingTranscriptAtRef.current >= 400) {
                clearSuppressInterruptedTurn('first_transcript_400ms');
              }
            }
          }

          if (!canReactToUserAffect()) {
            return;
          }

          const latestPhrase = extractLatestPhrase(transcript);
          if (!latestPhrase) return;

          if (affectDebounceTimerRef.current) {
            clearTimeout(affectDebounceTimerRef.current);
          }

          const scheduledEpoch = userAffectEpochRef.current;
          affectDebounceTimerRef.current = setTimeout(() => {
            affectDebounceTimerRef.current = null;
            if (scheduledEpoch !== userAffectEpochRef.current || !canReactToUserAffect()) {
              return;
            }

            const normalizedPhrase = latestPhrase.trim().toLowerCase().replace(/\s+/g, ' ');
            if (!normalizedPhrase || normalizedPhrase === lastUserAffectPhraseRef.current) {
              return;
            }
            lastUserAffectPhraseRef.current = normalizedPhrase;

            const isExplicit = isExplicitEmotionCommand(latestPhrase);
            const fast = quickAffect(latestPhrase, 'user');
            if (fast) {
              applyUserAffectResult(fast, { isExplicit });
              return;
            }

            if (explicitAffectActiveRef.current) {
              return;
            }

            if (countWords(latestPhrase) < 4 || affectInFlightRef.current) {
              return;
            }

            affectInFlightRef.current = true;
            void fetch('/api/affect', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ text: latestPhrase, speaker: 'user' }),
            })
              .then(async (res) => {
                if (res.status === 204 || !res.ok) return null;
                return (await res.json()) as AffectResult;
              })
              .then((remote) => {
                if (!remote) return;
                if (scheduledEpoch !== userAffectEpochRef.current || !canReactToUserAffect()) {
                  return;
                }
                applyUserAffectResult(remote, { isExplicit: false });
              })
              .catch(() => {})
              .finally(() => {
                affectInFlightRef.current = false;
              });
          }, 300);
        },
        onModelText: (text) => {
          const cleanText = sanitizeTranscriptChunk(text).trim();
          const isRealSpeechText = Boolean(cleanText) && !isStandaloneNoSpeechOutput(text);
          const applyModelText = (validText: string) => {
            if (aiTurnCompletedRef.current) {
              aiTurnCompletedRef.current = false;
              turnAudioCompletedRef.current = false;
              userAffectEpochRef.current += 1;
              explicitAffectActiveRef.current = false;
              lastUserAffectPhraseRef.current = '';
              if (affectDebounceTimerRef.current) {
                clearTimeout(affectDebounceTimerRef.current);
                affectDebounceTimerRef.current = null;
              }
              resetQuestionFace();
              setTypedCount(0);
              activeVideoAssistantMsgIdRef.current = null;
              activeChatAssistantMsgIdRef.current = null;
            }
            if (!pendingInterruptRef.current) {
              pendingContinueAfterPlaybackRef.current = null;
            }
            hasRealAiReplyAfterConfirmRef.current = true;
            turnCaptionAppearedRef.current = true;
            if (!turnPlayedAudibleAudioRef.current && !noAudibleAudioCheckTimerRef.current) {
              noAudibleAudioCheckTimerRef.current = setTimeout(() => {
                noAudibleAudioCheckTimerRef.current = null;
                checkNoAudibleAudioPlayed();
              }, 1500);
            }
            if (!liveAIResponseRef.current && typedCountRef.current !== 0) {
              setTypedCount(0);
            }
            liveAIResponseRef.current = validText;
            setLiveAIResponse(validText);
            if (showUserTranscriptionRef.current) {
              activeChatUserMsgIdRef.current = null;
              scheduleLiveUserTranscriptClear(3500);
            }
            if (showCaptionsRef.current) {
              const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
              if (!activeChatAssistantMsgIdRef.current) {
                const newMsgId = `chat-a-${++chatTranscriptIdSeqRef.current}`;
                activeChatAssistantMsgIdRef.current = newMsgId;
                setChatTranscriptMessages(prev => [
                  ...prev.slice(-99),
                  { id: newMsgId, role: 'assistant', text: validText, time: nowTime },
                ]);
              } else {
                const targetId = activeChatAssistantMsgIdRef.current;
                setChatTranscriptMessages(prev =>
                  prev.map(msg => (msg.id === targetId ? { ...msg, text: validText } : msg))
                );
              }
            }
            if (showCaptionsRef.current && musicActiveRef.current && musicMediaTypeRef.current === 'video' && !videoFullscreenRef.current) {
              activeVideoUserMsgIdRef.current = null;
              if (!activeVideoAssistantMsgIdRef.current) {
                const newAssistantMsgId = `vid-a-${++videoChatIdSeqRef.current}`;
                activeVideoAssistantMsgIdRef.current = newAssistantMsgId;
                setVideoChatMessages(prev => [
                  ...prev.slice(-49),
                  { id: newAssistantMsgId, role: 'assistant', text: validText },
                ]);
              } else {
                const targetId = activeVideoAssistantMsgIdRef.current;
                setVideoChatMessages(prev =>
                  prev.map(msg => (msg.id === targetId ? { ...msg, text: validText } : msg))
                );
              }
            }

            if (
              !modelCalledFaceInTurnRef.current &&
              isSessionStartingOrActiveRef.current &&
              !musicActiveRef.current &&
              latestFaceRef.current.emotion !== EmoEmotion.NAP &&
              !isStandbyRef.current &&
              !obstacleActiveRef.current
            ) {
              const latestModelPhrase = extractLatestPhrase(validText).trim();
              const normModelPhrase = latestModelPhrase.toLowerCase().replace(/\s+/g, ' ');
              if (normModelPhrase && normModelPhrase !== lastModelAffectPhraseRef.current) {
                const fastModel = quickAffect(latestModelPhrase, 'model');
                if (fastModel && fastModel.emotion !== 'neutral') {
                  lastModelAffectPhraseRef.current = normModelPhrase;
                  const intensity: DynamicFaceConfig['intensity'] =
                    readStoredPersonality() === 'pet'
                      ? 'strong'
                      : fastModel.level === 0 ? 'soft' : fastModel.level === 2 ? 'strong' : 'normal';
                  const nextConfig: DynamicFaceConfig = { label: fastModel.emotion, intensity };
                  lastGeminiFaceRef.current = { emotion: EmoEmotion.DYNAMIC, dynamicConfig: nextConfig };
                  geminiFaceEpochRef.current += 1;
                  applyFaceUpdateSmoothly(EmoEmotion.DYNAMIC, nextConfig);
                } else if (countWords(latestModelPhrase) >= 3 && !modelAffectInFlightRef.current) {
                  if (modelAffectTimerRef.current) {
                    clearTimeout(modelAffectTimerRef.current);
                  }
                  const scheduledModelEpoch = modelAffectTurnEpochRef.current;
                  modelAffectTimerRef.current = setTimeout(() => {
                    modelAffectTimerRef.current = null;
                    if (
                      scheduledModelEpoch !== modelAffectTurnEpochRef.current ||
                      modelCalledFaceInTurnRef.current ||
                      musicActiveRef.current ||
                      latestFaceRef.current.emotion === EmoEmotion.NAP ||
                      isStandbyRef.current ||
                      obstacleActiveRef.current
                    ) {
                      return;
                    }
                    lastModelAffectPhraseRef.current = normModelPhrase;
                    modelAffectInFlightRef.current = true;
                    void fetch('/api/affect', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ text: latestModelPhrase, speaker: 'model' }),
                    })
                      .then(async (res) => {
                        if (res.status === 204 || !res.ok) return null;
                        return (await res.json()) as AffectResult;
                      })
                      .then((remote) => {
                        if (!remote || remote.conf < 0.6 || remote.emotion === 'neutral') return;
                        if (
                          scheduledModelEpoch !== modelAffectTurnEpochRef.current ||
                          modelCalledFaceInTurnRef.current ||
                          musicActiveRef.current ||
                          latestFaceRef.current.emotion === EmoEmotion.NAP ||
                          isStandbyRef.current ||
                          obstacleActiveRef.current
                        ) {
                          return;
                        }
                        const intensity: DynamicFaceConfig['intensity'] =
                          readStoredPersonality() === 'pet' && remote.level >= 1
                            ? 'strong'
                            : remote.level === 0 ? 'soft' : remote.level === 2 ? 'strong' : 'normal';
                        const nextConfig: DynamicFaceConfig = { label: remote.emotion, intensity };
                        lastGeminiFaceRef.current = { emotion: EmoEmotion.DYNAMIC, dynamicConfig: nextConfig };
                        geminiFaceEpochRef.current += 1;
                        applyFaceUpdateSmoothly(EmoEmotion.DYNAMIC, nextConfig);
                      })
                      .catch(() => {})
                      .finally(() => {
                        modelAffectInFlightRef.current = false;
                      });
                  }, 250);
                }
              }
            }
          };
          applyReplayedModelTextRef.current = applyModelText;

          if (
            pendingInterruptRef.current &&
            isRealSpeechText &&
            (serverSentInterruptedDuringPauseRef.current || aiTurnCompletedRef.current)
          ) {
            serverSentReplyOrToolDuringPauseRef.current = true;
            confirmSoftInterrupt({ fromServerReply: true });
          }
          if (suppressInterruptedTurnRef.current) {
            if (Date.now() - suppressedAtRef.current >= SUPPRESS_FAILSAFE_MS) {
              clearSuppressInterruptedTurn('failsafe_2.5s');
            } else {
              if (isRealSpeechText) {
                heldSuppressedCaptionRef.current = cleanText;
                heldSuppressedCaptionAtRef.current = Date.now();
              }
              return;
            }
          }
          if (!isRealSpeechText) {
            liveAIResponseRef.current = '';
            setLiveAIResponse('');
            setTypedCount(0);
            if (activeVideoAssistantMsgIdRef.current) {
              const suppressedMsgId = activeVideoAssistantMsgIdRef.current;
              activeVideoAssistantMsgIdRef.current = null;
              setVideoChatMessages((prev) => prev.filter((msg) => msg.id !== suppressedMsgId));
            }
            if (activeChatAssistantMsgIdRef.current) {
              const suppressedChatMsgId = activeChatAssistantMsgIdRef.current;
              activeChatAssistantMsgIdRef.current = null;
              setChatTranscriptMessages((prev) => prev.filter((msg) => msg.id !== suppressedChatMsgId));
            }
            return;
          }

          applyModelText(cleanText);
        },
        onFaceUpdate: (emotion, config) => {
          cancelPetIdleRef.current(false);
          const isExplicitNeutral =
            emotion === EmoEmotion.NEUTRAL ||
            (emotion === EmoEmotion.DYNAMIC && (!config?.label || config.label.toLowerCase() === 'neutral'));
          if (!isExplicitNeutral) {
            modelCalledFaceInTurnRef.current = true;
            if (modelAffectTimerRef.current) {
              clearTimeout(modelAffectTimerRef.current);
              modelAffectTimerRef.current = null;
            }
          }
          if (musicActiveRef.current) {
            return;
          }
          userAffectEpochRef.current += 1;
          explicitAffectActiveRef.current = false;
          if (affectDebounceTimerRef.current) {
            clearTimeout(affectDebounceTimerRef.current);
            affectDebounceTimerRef.current = null;
          }
          lastGeminiFaceRef.current = { emotion, dynamicConfig: config };
          geminiFaceEpochRef.current += 1;
          if (accentRestoreTimerRef.current) {
            clearTimeout(accentRestoreTimerRef.current);
            accentRestoreTimerRef.current = null;
          }
          if (emotion === EmoEmotion.NAP || emotion === EmoEmotion.SLEEPY || emotion === EmoEmotion.CURIOUS) {
            setEmoState(prev => (prev.isQuestioning ? { ...prev, isQuestioning: false } : prev));
          }
          applyFaceUpdateSmoothly(emotion, config);
        },
        onCommandToolCall: () => {
          cancelPetIdleRef.current(true);
          pendingContinueAfterPlaybackRef.current = null;
          if (pendingInterruptRef.current) {
            serverSentReplyOrToolDuringPauseRef.current = true;
            confirmSoftInterrupt({ fromServerReply: true });
          }
        },
        onEmptyOrNoSpeechModelTurn: (_reason, info) => {
          if (pendingInterruptRef.current || hasRealAiReplyAfterConfirmRef.current) {
            return;
          }
          const now = Date.now();
          const confirmed = lastConfirmedInterruptRef.current;
          if (
            confirmed &&
            shouldRetryConfirmedInterrupt(
              confirmed,
              now,
              isImmediateInterruptTranscript,
              countWords
            )
          ) {
            const transcriptToRetry = confirmed.transcript.trim();
            confirmed.retried = true;
            console.log('[retry]', transcriptToRetry);
            geminiServiceRef.current?.sendText(
              buildInterruptedRetryInstruction(transcriptToRetry)
            );
            return;
          }
          const droppedTranscript = info?.userTranscript?.trim() || '';
          if (
            shouldRetryDroppedUserTurn({
              transcript: droppedTranscript,
              musicActive: musicActiveRef.current,
              isVideoFullscreen: videoFullscreenRef.current,
              isNapMode: latestFaceRef.current.emotion === EmoEmotion.NAP,
              isBackchannelOnly: isBackchannelOnlyTranscript(droppedTranscript),
              hasLetters: hasLatinOrDevanagariLetters(droppedTranscript),
              lastRetriedTranscript: lastDroppedTurnRetryRef.current.transcript,
              lastRetriedAt: lastDroppedTurnRetryRef.current.at,
              now,
            })
          ) {
            lastDroppedTurnRetryRef.current = {
              transcript: droppedTranscript.toLowerCase().replace(/\s+/g, ' '),
              at: now,
            };
            console.log('[retry-dropped-turn]', droppedTranscript);
            geminiServiceRef.current?.sendText(
              buildDroppedUserTurnRetryInstruction(droppedTranscript)
            );
          }
        },
        onInterrupted: (source) => {
          const now = Date.now();
          if (pendingInterruptRef.current) {
            if (source === 'suppressed') {
              if (serverSentInterruptedDuringPauseRef.current && !serverSentReplyOrToolDuringPauseRef.current) {
                console.log('[softInterrupt] Resuming paused speech (server turn suppressed)');
                cancelSoftInterrupt();
              } else {
                confirmSoftInterrupt({ fromServerInterrupted: true });
              }
              return;
            }
            if (hasNonBackchannelTranscriptInPauseRef.current) {
              confirmSoftInterrupt({ fromServerInterrupted: true });
              return;
            }
            console.log('[softInterrupt] Server interrupted while paused; waiting for command or reply');
            if (!serverSentInterruptedDuringPauseRef.current) {
              turnCompletedBeforeServerInterruptRef.current = aiTurnCompletedRef.current;
            }
            serverSentInterruptedDuringPauseRef.current = true;
            if (pendingInterruptGateStayTimerRef.current) {
              clearTimeout(pendingInterruptGateStayTimerRef.current);
              pendingInterruptGateStayTimerRef.current = null;
            }
            rescheduleSoftInterruptTimeout(1400);
            return;
          }
          if (source !== 'suppressed') {
            if (suppressInterruptedTurnRef.current) {
              lastServerBoundaryAtRef.current = now;
              sawServerBoundarySinceSuppressRef.current = true;
              clearSuppressInterruptedTurn('server_interrupted', { boundaryAt: now });
              performPlaybackInterrupt();
              return;
            }
            const gatePassedRecently = now - lastGatePassedAtRef.current <= 1500;
            const manualTapRecently = now - manualInterruptAtRef.current <= 1500;
            if (!gatePassedRecently && !manualTapRecently) {
              console.log('[App] Ignored Live API interrupted (voice gate did not pass in last 1.5s)');
              return;
            }
          }
          if (suppressInterruptedTurnRef.current) {
            lastServerBoundaryAtRef.current = now;
            sawServerBoundarySinceSuppressRef.current = true;
          }
          clearSuppressInterruptedTurn(source === 'suppressed' ? 'suppressed' : 'server_interrupted', {
            boundaryAt: now,
          });
          performPlaybackInterrupt();
        },
        onTurnComplete: (info) => {
          const boundaryAt = Date.now();
          if (suppressInterruptedTurnRef.current) {
            lastServerBoundaryAtRef.current = boundaryAt;
            sawServerBoundarySinceSuppressRef.current = true;
          }
          if (info?.isToolOnlySubTurn) {
            clearSuppressInterruptedTurn('turn_complete', { boundaryAt });
            return;
          }
          const prevTurnAlreadyCompleted = aiTurnCompletedRef.current;
          aiTurnCompletedRef.current = true;
          activeChatUserMsgIdRef.current = null;
          activeChatAssistantMsgIdRef.current = null;
          scheduleLiveUserTranscriptClear(3500);
          flushPetTimeStretcher();
          modelCalledFaceInTurnRef.current = false;
          modelAffectTurnEpochRef.current += 1;
          lastModelAffectPhraseRef.current = '';
          if (modelAffectTimerRef.current) {
            clearTimeout(modelAffectTimerRef.current);
            modelAffectTimerRef.current = null;
          }
          clearSuppressInterruptedTurn('turn_complete', { boundaryAt });
          lastUserAffectPhraseRef.current = '';
          if (!pendingInterruptRef.current) {
            latestUtteranceTranscriptRef.current = '';
            latestUtteranceFirstTranscriptAtRef.current = null;
            if (hasRealAiReplyAfterConfirmRef.current) {
              lastConfirmedInterruptRef.current = null;
            }
            checkNoAudibleAudioPlayed();
            resetTurnAudioStats();
          }
          if (pendingInterruptRef.current) {
            const pauseElapsedMs =
              pendingInterruptStartedAtRef.current > 0
                ? Date.now() - pendingInterruptStartedAtRef.current
                : 0;
            if (
              shouldCancelSoftInterruptOnTurnComplete({
                stillSpeaking: isUserSpeakingRef.current || gatePassedPrevRef.current,
                pauseElapsedMs,
                backchannelTranscriptDuringPause: backchannelTranscriptDuringPauseRef.current,
                serverSentInterruptedDuringPause: serverSentInterruptedDuringPauseRef.current,
                prevTurnAlreadyCompleted,
                serverSentReplyOrToolDuringPause: serverSentReplyOrToolDuringPauseRef.current,
                hasNonBackchannelTranscriptInPause: hasNonBackchannelTranscriptInPauseRef.current,
                sawRealUserTranscriptInPause: sawRealUserTranscriptInPauseRef.current,
              })
            ) {
              console.log('[softInterrupt] Resuming paused speech (turnComplete with no reply/command)');
              cancelSoftInterrupt();
            }
            return;
          }
          if (audioSourcesRef.current.length === 0 && isAISpeakingRef.current) {
            clearActivePlaybackState('onended', { keepCooldownMs: ECHO_TAIL_GUARD_MS });
          } else if (audioSourcesRef.current.length === 0 && !isAISpeakingRef.current) {
            setEmoState(prev => {
              if (!prev.isThinking) return prev;
              return { ...prev, isThinking: false };
            });
          } else if (audioSourcesRef.current.length > 0) {
            const curOutCtx = outputAudioContextRef.current;
            if (!curOutCtx || curOutCtx.state !== 'running') {
              if (curOutCtx && curOutCtx.state === 'suspended') {
                setIsAudioBlocked(true);
                void curOutCtx.resume().catch(() => {});
              }
              clearActivePlaybackState('watchdog', { stopSources: true, keepCooldownMs: 0 });
            }
          }
        },
        onConnected: () => {
          setError(null);
        },
        onDisconnected: () => {
          endSession(undefined, true);
        },
        onError: (message: string) => {
          setError(message);
        },
        onRobotControl: async (action: string, duration?: number) => {
          if (bluetoothRobotRef.current && bluetoothRobotRef.current.getConnectionStatus()) {
            console.log('[App] Robot command:', action);
            await getRobotSafetyController().dispatch(action, {
              durationMs: typeof duration === 'number' && duration > 0 ? duration : undefined,
            });
          } else {
            console.warn('[App] Robot not connected');
          }
        },
        onToggleMute: (muted) => {
          setIsMicMuted(muted);
        },
        onToggleCamera: handleToggleCamera,
        onAppControl: ({ action, setting, enabled }) => {
          const buildStateSnapshot = (overrides?: Record<string, unknown>) => ({
            captions: showCaptionsRef.current,
            video_captions: videoCaptionsRef.current,
            status_overlay: showStatusOverlayRef.current,
            settings_panel: showSettingsRef.current,
            camera_enabled: enableCameraRef.current,
            noise_suppression: demoAudioConfigRef.current.noiseSuppression,
            auto_gain_control: demoAudioConfigRef.current.autoGainControl,
            mic_muted: isMicMutedRef.current,
            media_active: musicActiveRef.current,
            media_type: musicActiveRef.current ? musicMediaTypeRef.current : null,
            video_fullscreen: musicActiveRef.current ? videoFullscreenRef.current : false,
            ...overrides,
          });

          if (action === 'get_state') {
            return { status: 'ok', state: buildStateSnapshot() };
          }

          if (!setting || typeof enabled !== 'boolean') {
            return {
              status: 'invalid_setting',
              error: 'setting and boolean enabled are required for set_setting',
              state: buildStateSnapshot(),
            };
          }

          const extraOverrides: Record<string, unknown> = {};
          switch (setting) {
            case 'captions':
              showCaptionsRef.current = enabled;
              setShowCaptions(enabled);
              // Safety net: if user says "turn off captions" during active YouTube video, turn off YT captions too
              if (!enabled && musicActiveRef.current && musicMediaTypeRef.current === 'video') {
                videoCaptionsRef.current = false;
                setVideoCaptions(false);
                extraOverrides.video_captions = false;
              }
              break;
            case 'video_captions':
              videoCaptionsRef.current = enabled;
              setVideoCaptions(enabled);
              break;
            case 'status_overlay':
              showStatusOverlayRef.current = enabled;
              setShowStatusOverlay(enabled);
              break;
            case 'settings_panel':
              showSettingsRef.current = enabled;
              setShowSettings(enabled);
              break;
            case 'camera_enabled':
              enableCameraRef.current = enabled;
              setEnableCamera(enabled);
              void handleToggleCamera(enabled);
              break;
            case 'noise_suppression': {
              demoAudioConfigRef.current = {
                ...demoAudioConfigRef.current,
                noiseSuppression: enabled,
              };
              setDemoAudioConfig(prev => ({ ...prev, noiseSuppression: enabled }));
              const track = streamRef.current?.getAudioTracks?.()[0];
              if (track?.applyConstraints) {
                void track.applyConstraints({ noiseSuppression: enabled }).catch(() => {});
              }
              break;
            }
            case 'auto_gain_control': {
              demoAudioConfigRef.current = {
                ...demoAudioConfigRef.current,
                autoGainControl: enabled,
              };
              setDemoAudioConfig(prev => ({ ...prev, autoGainControl: enabled }));
              const track = streamRef.current?.getAudioTracks?.()[0];
              if (track?.applyConstraints) {
                void track.applyConstraints({ autoGainControl: enabled }).catch(() => {});
              }
              break;
            }
            case 'mic_muted':
              isMicMutedRef.current = enabled;
              setIsMicMuted(enabled);
              break;
            default:
              return { status: 'invalid_setting', state: buildStateSnapshot() };
          }

          return {
            status: 'ok',
            state: buildStateSnapshot({ [setting]: enabled, ...extraOverrides }),
          };
        },
        onMusicControl: async (action, metadata) => {
          if (action === 'start') {
            if (metadata?.search_query) {
              const nextQueue: QueueItem[] = Array.isArray(metadata.queue)
                ? metadata.queue
                    .map(q => (typeof q === 'string' ? q.trim() : ''))
                    .filter(Boolean)
                    .map(query => ({ query }))
                : [];
              musicQueueRef.current = nextQueue;
              musicHistoryRef.current = [];
              musicCurrentQueryRef.current = metadata.search_query;
              if (nextQueue.length > 0) {
                openQueuePanelFor8s();
              }
              return await playTrackFromQuery(metadata.search_query, metadata.start_offset || 0, {
                ...metadata,
                confirmIfMismatch: true,
              });
            }
            return { status: 'not_found' };
          } else {
            musicSearchEpochRef.current += 1;
            activeTrackMetaRef.current = null;
            latestVideoMetaRef.current = null;
            latestVideoTimeSecRef.current = 0;
            musicActiveRef.current = false;
            musicMediaTypeRef.current = 'music';
            videoFullscreenRef.current = false;
            setVideoChatMessages([]);
            activeVideoUserMsgIdRef.current = null;
            activeVideoAssistantMsgIdRef.current = null;
            resetMusicDucking();
            musicQueueRef.current = [];
            musicHistoryRef.current = [];
            musicCurrentQueryRef.current = undefined;
            closeQueuePanel();
            setEmoState(prev => ({ ...prev, musicState: { isActive: false } }));
            resumeRestingFaceAfterMusic();
            return { status: 'stopped' };
          }
        },
        onQueueControl: (action, args) => {
          console.log('[App] onQueueControl received:', action, args, {
            isMusicActive: musicActiveRef.current,
            queueLength: musicQueueRef.current.length,
          });

          if (action === 'next') {
            advanceQueue();
            return { status: 'ok', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
          } else if (action === 'previous') {
            if (musicHistoryRef.current.length > 0) {
              const prevItem = musicHistoryRef.current[musicHistoryRef.current.length - 1];
              musicHistoryRef.current = musicHistoryRef.current.slice(0, -1);
              if (musicCurrentQueryRef.current) {
                musicQueueRef.current = [{ query: musicCurrentQueryRef.current }, ...musicQueueRef.current];
              }
              musicCurrentQueryRef.current = prevItem.query;
              resetFaceToNeutralForMusic();
              if (musicQueueRef.current.length > 0) {
                openQueuePanelFor8s();
              }
              void playTrackFromQuery(prevItem.query, 0);
            }
            return { status: 'ok', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
          } else if (action === 'add') {
            const added: QueueItem[] = Array.isArray(args?.songs)
              ? args.songs
                  .map(s => (typeof s === 'string' ? s.trim() : ''))
                  .filter(Boolean)
                  .map(query => ({ query }))
              : [];
            if (added.length === 0) {
              return { status: 'empty', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
            }

            if (!musicActiveRef.current) {
              const [first, ...rest] = added;
              musicQueueRef.current = [...musicQueueRef.current, ...rest];
              musicCurrentQueryRef.current = first.query;
              if (musicQueueRef.current.length > 0) {
                openQueuePanelFor8s();
              }
              void playTrackFromQuery(first.query, 0);
              return { status: 'added', nowPlaying: first.query, queue: getQueueTitles(musicQueueRef.current) };
            }

            const { queue: nextQueue, resolved } = insertQueueItemsAtPlacement(
              musicQueueRef.current,
              added,
              {
                position: args?.position,
                before: args?.before,
                after: args?.after,
                next: args?.next,
              }
            );
            if (!resolved) {
              return { status: 'not_found', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
            }

            musicQueueRef.current = nextQueue;
            prefetchUpcomingQueue(musicModeRef.current || 'original');
            setEmoState(prev => ({
              ...prev,
              musicState: prev.musicState
                ? { ...prev.musicState, queue: [...nextQueue] }
                : prev.musicState
            }));
            openQueuePanelFor8s();
            return { status: 'added', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(nextQueue) };
          } else if (action === 'remove') {
            return removeFromQueue(args?.target ?? '');
          } else if (action === 'move') {
            const currentQueue = musicQueueRef.current;
            const fromIndex = args?.target != null ? resolveQueueIndex(currentQueue, args.target) : null;
            if (fromIndex === null) {
              return { status: 'not_found', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(currentQueue) };
            }
            const toIndex = resolveMoveDestinationIndex(currentQueue, fromIndex, {
              position: args?.position,
              before: args?.before,
              after: args?.after,
              to: args?.to,
            });
            if (toIndex === null) {
              return { status: 'not_found', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(currentQueue) };
            }
            return reorderQueueItem(fromIndex, toIndex);
          } else if (action === 'show') {
            console.log('[App] onQueueControl SHOW -> calling openQueuePanelFor8s()');
            openQueuePanelFor8s();
            return { status: 'shown', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
          } else if (action === 'hide') {
            console.log('[App] onQueueControl HIDE -> calling closeQueuePanel()');
            closeQueuePanel();
            return { status: 'hidden', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
          } else if (action === 'clear') {
            handleClearQueue();
            return { status: 'cleared', nowPlaying: getNowPlayingTitle(), queue: [] };
          }
          return { status: 'ok', nowPlaying: getNowPlayingTitle(), queue: getQueueTitles(musicQueueRef.current) };
        },
        onPlaybackControl: async (action, args) => {
          if (!musicActiveRef.current) {
            if (action === 'restart' && musicHistoryRef.current.length > 0) {
              const lastItem = musicHistoryRef.current[musicHistoryRef.current.length - 1];
              const res = await playTrackFromQuery(lastItem.query, 0);
              return {
                status: res.status === 'playing' ? 'restarted' : 'no_active_song',
                nowPlaying: res.title || lastItem.query,
              };
            }
            return { status: 'no_active_song', nowPlaying: null };
          }

          const playbackNonce = ++musicPlaybackNonceRef.current;
          const seconds = typeof args?.seconds === 'number' && Number.isFinite(args.seconds)
            ? Math.max(0, args.seconds)
            : undefined;
          const offsetSeconds = typeof args?.offset_seconds === 'number' && Number.isFinite(args.offset_seconds)
            ? args.offset_seconds
            : undefined;

          setEmoState(prev => ({
            ...prev,
            musicState: prev.musicState?.isActive
              ? {
                  ...prev.musicState,
                  ...(action === 'restart' ? { startOffset: 0 } : {}),
                  playbackRequest: {
                    action,
                    seconds,
                    offsetSeconds,
                    nonce: playbackNonce,
                  },
                }
              : prev.musicState
          }));

          const statusMap = {
            pause: 'paused',
            resume: 'playing',
            restart: 'restarted',
            seek: 'seeked',
          } as const;

          return {
            status: statusMap[action],
            nowPlaying: getNowPlayingTitle(),
          };
        },
        onVideoPlay: async (metadata) => {
          return await playYouTubeVideoFromQuery(
            metadata.search_query,
            metadata.start_offset || 0,
            metadata.confirmed === true
          );
        },
        onMediaOptions: async (action, index, args) => {
          if (action === 'dismiss') {
            dismissMediaPicker();
            return { status: 'dismissed' };
          }
          if (action === 'show' && args?.search_query) {
            const cleanQuery = args.search_query.trim();
            const mediaType: 'music' | 'video' = args.media_type === 'music' ? 'music' : 'video';
            if (mediaType === 'video') {
              const video = await searchYouTubeVideo(cleanQuery);
              if (!video) {
                return { status: 'not_found', mediaType: 'video' };
              }
              const items: MediaPickerCandidate[] =
                video.candidateItems && video.candidateItems.length > 0
                  ? video.candidateItems.slice(0, 5)
                  : [
                      {
                        videoId: video.videoId,
                        title: video.title,
                        subtitle: video.channel,
                        durationSec: video.durationSec || 0,
                        thumbnail: video.thumbnail || '',
                        mediaType: 'video',
                        description: video.description || '',
                        publishedAt: video.publishedAt,
                        chapters: video.chapters,
                      },
                    ];
              pendingMediaChoiceRef.current = {
                query: cleanQuery,
                mediaType: 'video',
                mode: 'original',
                startOffset: 0,
                items,
              };
              setMediaPickerState({
                isOpen: true,
                query: cleanQuery,
                mediaType: 'video',
                items,
              });
              return {
                status: 'shown',
                count: items.length,
                mediaType: 'video',
                options: items.map((item, idx) => ({
                  index: idx + 1,
                  title: item.title,
                  subtitle: item.subtitle,
                  durationSec: item.durationSec,
                })),
              };
            } else {
              const track = await searchTrack(cleanQuery);
              if (!track) {
                return { status: 'not_found', mediaType: 'music' };
              }
              const cleaned = cleanTrackTitle(track.title, track.artist);
              const items: MediaPickerCandidate[] =
                track.candidateItems && track.candidateItems.length > 0
                  ? track.candidateItems.slice(0, 5)
                  : [
                      {
                        videoId: track.videoId,
                        title: cleaned.title,
                        subtitle: cleaned.artist,
                        durationSec: track.durationSec || 0,
                        thumbnail: track.coverUrl || '',
                        mediaType: 'music',
                      },
                    ];
              pendingMediaChoiceRef.current = {
                query: cleanQuery,
                mediaType: 'music',
                mode: 'original',
                startOffset: 0,
                items,
              };
              setMediaPickerState({
                isOpen: true,
                query: cleanQuery,
                mediaType: 'music',
                items,
              });
              return {
                status: 'shown',
                count: items.length,
                mediaType: 'music',
                options: items.map((item, idx) => ({
                  index: idx + 1,
                  title: item.title,
                  subtitle: item.subtitle,
                  durationSec: item.durationSec,
                })),
              };
            }
          }
          const pending = pendingMediaChoiceRef.current;
          if (!pending || pending.items.length === 0) {
            return { status: 'empty' };
          }
          if (action === 'select') {
            if (typeof index !== 'number' || index < 1 || index > pending.items.length) {
              return { status: 'invalid_index', count: pending.items.length };
            }
            const chosen = pending.items[index - 1];
            playSelectedMediaCandidate(chosen);
            return { status: 'playing', title: chosen.title };
          }
          setMediaPickerState({
            isOpen: true,
            query: pending.query,
            mediaType: pending.mediaType,
            items: pending.items.slice(0, 5),
          });
          return {
            status: 'shown',
            count: pending.items.length,
            mediaType: pending.mediaType,
            options: pending.items.slice(0, 5).map((item, idx) => ({
              index: idx + 1,
              title: item.title,
              subtitle: item.subtitle,
              durationSec: item.durationSec,
            })),
          };
        },
        onWebSearch: async (args) => {
          clearWebSourcesDismissTimer();
          webSourcesTurnSpokenRef.current = false;
          if (
            webSourcesStateRef.current &&
            (webSourcesStateRef.current.kind !== 'web' ||
              webSourcesStateRef.current.query.trim().toLowerCase() !== args.query.trim().toLowerCase())
          ) {
            dismissWebSources();
          }
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), 16_000);
          try {
            const response = await fetch('/api/web/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(args),
              signal: controller.signal,
            });
            const data = await response.json().catch(() => ({} as Record<string, unknown>));
            if (response.status === 404 || data?.status === 'no_results') {
              dismissWebSources();
              const message =
                typeof data?.error === 'string' && data.error.trim()
                  ? data.error.trim()
                  : 'No matching public web results were found for that query.';
              return {
                status: 'no_results',
                found: false,
                query: typeof data?.query === 'string' ? data.query : args.query,
                message,
              };
            }
            if (!response.ok) {
              dismissWebSources();
              const message =
                typeof data?.error === 'string' && data.error.trim()
                  ? data.error.trim()
                  : `Web search failed (HTTP ${response.status}).`;
              return {
                status: 'error',
                found: false,
                error: message,
                quotaExceeded: Boolean(data?.quotaExceeded || response.status === 429 || response.status === 403),
              };
            }
            const safeSources: WebSearchSource[] = Array.isArray(data?.sources)
              ? data.sources
                  .map((s: unknown) => {
                    if (!s || typeof s !== 'object') return null;
                    const rec = s as Record<string, unknown>;
                    const validUrl = validatePublicWebUrl(rec.url);
                    if (!validUrl) return null;
                    const hostname =
                      typeof rec.hostname === 'string' && rec.hostname.trim()
                        ? rec.hostname.trim()
                        : new URL(validUrl).hostname.replace(/^www\./, '');
                    const title =
                      typeof rec.title === 'string' && rec.title.trim()
                        ? rec.title.trim().slice(0, 120)
                        : hostname;
                    return { url: validUrl, title, hostname };
                  })
                  .filter((item: WebSearchSource | null): item is WebSearchSource => item !== null)
                  .slice(0, 6)
              : [];
            const safeResults: WebSearchResultItem[] = Array.isArray(data?.results)
              ? data.results
                  .map((r: unknown): WebSearchResultItem | null => {
                    if (!r || typeof r !== 'object') return null;
                    const rec = r as Record<string, unknown>;
                    const validUrl = validatePublicWebUrl(rec.url);
                    if (!validUrl) return null;
                    const snippet = typeof rec.snippet === 'string' ? rec.snippet.trim() : '';
                    if (!snippet) return null;
                    const hostname =
                      typeof rec.hostname === 'string' && rec.hostname.trim()
                        ? rec.hostname.trim()
                        : new URL(validUrl).hostname.replace(/^www\./, '');
                    const title =
                      typeof rec.title === 'string' && rec.title.trim()
                        ? rec.title.trim().slice(0, 120)
                        : hostname;
                    const origin: WebSearchResultItem['origin'] =
                      rec.origin === 'wikipedia' || rec.origin === 'openstreetmap' || rec.origin === 'google_news'
                        ? rec.origin
                        : hostname.includes('wikipedia.org')
                          ? 'wikipedia'
                          : hostname.includes('openstreetmap.org')
                            ? 'openstreetmap'
                            : 'google_news';
                    return { title, snippet, origin, url: validUrl, hostname };
                  })
                  .filter((item: WebSearchResultItem | null): item is WebSearchResultItem => item !== null)
                  .slice(0, 6)
              : [];
            const mode: WebSearchMode =
              data?.mode === 'public_fallback' ? 'public_fallback' : 'google_search';
            const rawAnswer =
              (typeof data?.answer === 'string' && data.answer.trim()) ||
              (typeof data?.summary === 'string' && data.summary.trim()) ||
              '';
            const resolvedAnswer =
              rawAnswer ||
              (safeResults.length > 0
                ? safeResults.slice(0, 3).map((r) => r.snippet).join(' | ')
                : safeSources.length > 0
                  ? safeSources.slice(0, 4).map((s) => `${s.title} (${s.hostname})`).join(' | ')
                  : '');
            if (!resolvedAnswer && safeResults.length === 0 && safeSources.length === 0) {
              dismissWebSources();
              return {
                status: 'no_results',
                found: false,
                query: typeof data?.query === 'string' ? data.query : args.query,
                message: 'No matching public web results were found for that query.',
              };
            }
            if (safeSources.length > 0 || resolvedAnswer) {
              showContextOverlay({
                kind: 'web',
                query: args.query,
                ...(resolvedAnswer ? { summary: resolvedAnswer } : {}),
                sources: safeSources,
                ...(safeResults.length > 0 ? { results: safeResults } : {}),
              });
            } else {
              dismissWebSources();
            }
            return {
              status: 'ok',
              found: true,
              query: typeof data?.query === 'string' ? data.query : args.query,
              mode,
              answer: resolvedAnswer,
              summary: resolvedAnswer,
              sources: safeSources,
              ...(safeResults.length > 0 ? { results: safeResults } : {}),
              cached: Boolean(data?.cached),
            };
          } catch (err) {
            dismissWebSources();
            const isAbort = err instanceof DOMException && err.name === 'AbortError';
            if (isAbort) {
              return {
                status: 'error',
                found: false,
                error: 'Web search timed out. Please try again in a moment.',
              };
            }
            console.error('[App] Web search request failed:', err);
            return { status: 'error', found: false, error: 'Could not reach the web search service.' };
          } finally {
            window.clearTimeout(timeoutId);
          }
        },
        onWorkspaceGmailSearch: async (args) => {
          const res = await callWorkspaceProxy<WorkspaceGmailSearchResult>('/api/workspace/gmail/search', {
            query: args.query,
            maxResults: args.maxResults,
          });
          if (res.status === 'ok' && Array.isArray(res.messages) && res.messages.length > 0) {
            showContextOverlay({
              kind: 'gmail',
              query: res.query || args.query || 'in:inbox',
              messages: res.messages.slice(0, 8),
            });
          } else {
            dismissWebSources();
          }
          return res;
        },
        onWorkspaceCalendarList: async (args) => {
          const res = await callWorkspaceProxy<WorkspaceCalendarListResult>('/api/workspace/calendar/events', {
            timeMin: args.timeMin,
            timeMax: args.timeMax,
            query: args.query,
            maxResults: args.maxResults,
          });
          if (res.status === 'ok' && Array.isArray(res.events) && res.events.length > 0) {
            showContextOverlay({
              kind: 'calendar',
              query: args.query,
              events: res.events.slice(0, 10),
            });
          } else {
            dismissWebSources();
          }
          return res;
        },
        onWorkspaceTasksList: async (args) => {
          const res = await callWorkspaceProxy<WorkspaceTasksListResult>('/api/workspace/tasks/list', {
            showCompleted: args.showCompleted,
            maxResults: args.maxResults,
          });
          if (res.status === 'ok' && Array.isArray(res.tasks) && res.tasks.length > 0) {
            showContextOverlay({
              kind: 'tasks',
              mode: 'list',
              tasks: res.tasks.slice(0, 15),
            });
          } else {
            dismissWebSources();
          }
          return res;
        },
        onWorkspaceTasksCreate: async (args) => {
          const res = await callWorkspaceProxy<WorkspaceTasksCreateResult>('/api/workspace/tasks/create', {
            title: args.title,
            notes: args.notes,
            due: args.due,
          });
          if (res.status === 'ok' && res.task) {
            showContextOverlay({
              kind: 'tasks',
              mode: 'created',
              tasks: [res.task],
            });
          } else {
            dismissWebSources();
          }
          return res;
        },
        onWorkspaceContactsSearch: async (args) => {
          const res = await callWorkspaceProxy<WorkspaceContactsSearchResult>('/api/workspace/contacts/search', {
            query: args.query,
            maxResults: args.maxResults,
          });
          if (res.status === 'ok' && Array.isArray(res.contacts) && res.contacts.length > 0) {
            showContextOverlay({
              kind: 'contacts',
              query: res.query || args.query,
              matchType: res.matchType || 'needs_confirmation',
              contacts: res.contacts.slice(0, 10),
            });
          } else {
            dismissWebSources();
          }
          return res;
        },
        onInitiatePhoneCall: async (args) => {
          const sanitized = sanitizePhoneForTel(args.phoneNumber);
          if (!sanitized) {
            return {
              status: 'invalid_number',
              message: 'Invalid phone number provided.',
            };
          }
          const telUri = `tel:${sanitized}`;
          const contactLabel = args.contactName?.trim() || sanitized;
          const prevOverlay = webSourcesStateRef.current;
          const existingContacts =
            prevOverlay && prevOverlay.kind === 'contacts' && prevOverlay.contacts.length > 0
              ? prevOverlay.contacts
              : [
                  {
                    id: `dial-${sanitized}`,
                    displayName: contactLabel,
                    phoneNumbers: [{ value: args.phoneNumber.trim() || sanitized, telUri }],
                  },
                ];
          showContextOverlay({
            kind: 'contacts',
            query: prevOverlay?.kind === 'contacts' ? prevOverlay.query : contactLabel,
            matchType: 'exact_unique',
            contacts: existingContacts,
            dialTarget: {
              contactName: contactLabel,
              phoneNumber: args.phoneNumber.trim() || sanitized,
              telUri,
            },
          });
          try {
            const dialLink = document.createElement('a');
            dialLink.href = telUri;
            dialLink.style.display = 'none';
            document.body.appendChild(dialLink);
            dialLink.click();
            dialLink.remove();
          } catch {
            // If browser blocks non-tap tel: trigger, the on-screen Call button stays ready for direct tap.
          }
          return {
            status: 'ok',
            contactName: contactLabel,
            phoneNumber: args.phoneNumber.trim() || sanitized,
            telUri,
            message:
              'Android dialer link opened. On Android browsers, the phone dialer/confirmation prompt opens for the user to confirm the call (tap the Call button on screen if the dialer did not open automatically).',
          };
        },
        onVideoControl: async (fullscreen) => {
          videoFullscreenRef.current = fullscreen;
          setEmoState(prev => ({
            ...prev,
            musicState: prev.musicState?.isActive
              ? { ...prev.musicState, isVideoFullscreen: fullscreen }
              : prev.musicState
          }));
          if (!fullscreen && musicActiveRef.current && musicMediaTypeRef.current === 'video') {
            const meta = latestVideoMetaRef.current;
            const transcript = await ensureActiveVideoTranscript(2500);
            return {
              title: meta?.title || activeTrackMetaRef.current?.title || 'YouTube Video',
              channel: meta?.channel || activeTrackMetaRef.current?.artist || '',
              durationSec: meta?.durationSec || 0,
              currentTimeSec: Math.max(0, Math.round(latestVideoTimeSecRef.current || 0)),
              chapters: (meta?.chapters || []).slice(0, 16),
              description: (meta?.description || '').slice(0, 1200),
              transcript: transcript || undefined,
              transcriptAvailable: Boolean(transcript),
              videoCaptions: videoCaptionsRef.current,
            };
          }
        },
        onGetVideoContext: async (): Promise<VideoContextResult> => {
          if (!musicActiveRef.current || musicMediaTypeRef.current !== 'video') {
            return { status: 'no_active_video' };
          }
          const meta = latestVideoMetaRef.current;
          const transcript = await ensureActiveVideoTranscript(4000);
          return {
            status: 'ok',
            title: meta?.title || activeTrackMetaRef.current?.title || 'YouTube Video',
            channel: meta?.channel || activeTrackMetaRef.current?.artist || '',
            durationSec: meta?.durationSec || 0,
            currentTimeSec: Math.max(0, Math.round(latestVideoTimeSecRef.current || 0)),
            description: (meta?.description || '').slice(0, 1200),
            chapters: (meta?.chapters || []).slice(0, 16),
            transcript: transcript || undefined,
            transcriptAvailable: Boolean(transcript),
            videoCaptions: videoCaptionsRef.current,
          };
        },
        onEdgeCheck: async (direction: string) => {
          const result = await visionSafety.checkEdge(direction);

          setEmoState(prev => ({
            ...prev,
            edgeDetected: result.detected && result.hazardType === 'cliff',
            edgeDirection: result.detected && result.hazardType === 'cliff' ? result.direction : undefined,
            edgeDistance: result.distance,
            obstacleDetected: result.detected && result.hazardType === 'obstacle',
            obstacleDirection: result.detected && result.hazardType === 'obstacle' ? result.direction : undefined,
          }));

          return result;
        }
      });

      await gemini.connect();
      micWarmupUntilRef.current = Date.now() + 600;
      noiseFloorRef.current = 0.006;
      peakRmsSinceUpdateRef.current = 0;
      resetVadState(vadStateRef.current);
      lastInteractionTimeRef.current = Date.now();
      voicedMsInTurnRef.current = 0;
      isStreamingAudioTurnRef.current = false;
      geminiServiceRef.current = gemini;
      await unlockOutputAudio(outCtx);
      flushPendingOutputBuffers();
      lastGeminiFaceRef.current = { emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } };
      geminiFaceEpochRef.current = 0;
      lastAccentAtRef.current = 0;

      setEmoState(prev => ({ ...prev, isConnected: true, emotion: EmoEmotion.HAPPY, dynamicConfig: { label: 'HAPPY', intensity: readStoredPersonality() === 'pet' ? 'strong' : undefined } }));
      setTimeout(() => {
        setEmoState(prev =>
          prev.isConnected && prev.emotion === EmoEmotion.HAPPY && prev.dynamicConfig?.label === 'HAPPY'
            ? { ...prev, emotion: EmoEmotion.NEUTRAL, dynamicConfig: { label: 'NEUTRAL' } }
            : prev
        );
      }, 2000);

    } catch (e: any) {
      console.warn("[App] Session initialization failed:", e?.message || e);
      isSessionStartingOrActiveRef.current = false;
      if (inputProcessorRef.current) {
        inputProcessorRef.current.onaudioprocess = null;
        try { inputProcessorRef.current.disconnect(); } catch {}
        inputProcessorRef.current = null;
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        void audioContextRef.current.close().catch(() => {});
      }
      audioContextRef.current = null;
      if (outputAudioContextRef.current && outputAudioContextRef.current.state !== 'closed') {
        void outputAudioContextRef.current.close().catch(() => {});
      }
      outputAudioContextRef.current = null;
      outputGainRef.current = null;
      outputAnalyserRef.current = null;
      outputLevelRef.current = 0;
      petTimeStretcherRef.current.reset();
      pendingOutputBuffersRef.current = [];
      resetTurnAudioStats();
      if (speakingWatchdogTimerRef.current) {
        clearTimeout(speakingWatchdogTimerRef.current);
        speakingWatchdogTimerRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
      geminiServiceRef.current = null;
      vadQueuedFramesRef.current = 0;
      vadQueueRef.current = Promise.resolve();
      frameChunkerRef.current.reset();
      sileroVadRef.current.reset();
      speechDecisionRef.current.reset();
      latestNeuralProbRef.current = null;
      setError(e.message || "Initialization failed.");
    } finally {
      setIsConnecting(false);
    }
  };

  const endSession = (e?: React.MouseEvent, preserveError = false) => {
    if (e) e.stopPropagation();
    cancelPetIdleRef.current(false);
    isSessionStartingOrActiveRef.current = false;
    isAISpeakingRef.current = false;
    echoCooldownUntilRef.current = 0;
    if (!preserveError) {
      setError(null);
    }

    if (videoIntervalRef.current) clearInterval(videoIntervalRef.current);
    if (autoMoveTimeoutRef.current) clearTimeout(autoMoveTimeoutRef.current);
    if (pendingFaceUpdateTimerRef.current) {
      clearTimeout(pendingFaceUpdateTimerRef.current);
      pendingFaceUpdateTimerRef.current = null;
    }
    if (blinkSwapTimerRef.current) {
      clearTimeout(blinkSwapTimerRef.current);
      blinkSwapTimerRef.current = null;
    }
    if (accentRestoreTimerRef.current) {
      clearTimeout(accentRestoreTimerRef.current);
      accentRestoreTimerRef.current = null;
    }
    lastAccentAtRef.current = 0;
    lastGeminiFaceRef.current = { emotion: EmoEmotion.SLEEPY, dynamicConfig: { label: 'SLEEPY' } };
    if (speakingWatchdogTimerRef.current) {
      clearTimeout(speakingWatchdogTimerRef.current);
      speakingWatchdogTimerRef.current = null;
    }
    clearEmotionSettleTimer();
    clearQuestionOffTimer();
    questionActiveRef.current = null;
    lastHandledQuestionIndexRef.current = -1;
    if (affectDebounceTimerRef.current) {
      clearTimeout(affectDebounceTimerRef.current);
      affectDebounceTimerRef.current = null;
    }
    if (modelAffectTimerRef.current) {
      clearTimeout(modelAffectTimerRef.current);
      modelAffectTimerRef.current = null;
    }
    modelCalledFaceInTurnRef.current = false;
    modelAffectInFlightRef.current = false;
    modelAffectTurnEpochRef.current += 1;
    lastModelAffectPhraseRef.current = '';
    affectInFlightRef.current = false;
    userAffectEpochRef.current += 1;
    lastUserAffectPhraseRef.current = '';
    explicitAffectActiveRef.current = false;
    pendingOutputBuffersRef.current = [];
    logSpeakingChange(false, 'stop');
    setIsAudioBlocked(false);

    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach(t => t.stop());
      videoStreamRef.current = null;
    }
    setIsCameraStreaming(false);

    if (geminiServiceRef.current) geminiServiceRef.current.disconnect();
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
      void audioContextRef.current.close().catch(() => {});
    }
    audioContextRef.current = null;
    if (outputAudioContextRef.current && outputAudioContextRef.current.state !== 'closed') {
      void outputAudioContextRef.current.close().catch(() => {});
    }
    outputAudioContextRef.current = null;
    outputGainRef.current = null;
    outputAnalyserRef.current = null;
    outputLevelRef.current = 0;
    if (inputProcessorRef.current) {
      inputProcessorRef.current.onaudioprocess = null;
      try { inputProcessorRef.current.disconnect(); } catch {}
      inputProcessorRef.current = null;
    }

    audioSourcesRef.current.forEach(source => {
      source.onended = null;
      try { source.stop(); } catch {}
      try { source.disconnect(); } catch {}
    });
    audioSourcesRef.current = [];
    petTimeStretcherRef.current.reset();
    nextStartTimeRef.current = 0;
    geminiServiceRef.current = null;
    isUserSpeakingRef.current = false;
    wasUserSpeakingRef.current = false;
    lastVoiceActivityTimeRef.current = 0;
    aiTurnCompletedRef.current = false;
    turnAudioCompletedRef.current = false;
    turnAudioStartCtxTimeRef.current = null;
    turnAudioScheduledEndCtxTimeRef.current = 0;
    turnAudioWallStartMsRef.current = null;
    turnHasAudioRef.current = false;
    micWarmupUntilRef.current = 0;
    noiseFloorRef.current = 0.006;
    peakRmsSinceUpdateRef.current = 0;
    resetVadState(vadStateRef.current);
    voiceGateRef.current.reset();
    frameChunkerRef.current.reset();
    sileroVadRef.current.reset();
    speechDecisionRef.current.reset();
    latestNeuralProbRef.current = null;
    vadQueuedFramesRef.current = 0;
    vadQueueRef.current = Promise.resolve();
    lastQuestionAskedAtRef.current = null;
    turnHadCattechSpeakingRef.current = false;
    gateActivePrevRef.current = false;
    gatePassedPrevRef.current = false;
    lastGatePassedAtRef.current = 0;
    manualInterruptAtRef.current = 0;
    clearSoftInterruptTimers();
    pendingInterruptRef.current = false;
    pendingInterruptStartedAtRef.current = 0;
    isSoftAudioSuspendedRef.current = false;
    continuousVoicedStartAtRef.current = 0;
    softPauseWallStartMsRef.current = null;
    outputSuspendPromiseRef.current = null;
    lastGateVoicedAtRef.current = 0;
    resetPauseTrackingFlags();
    latestUtteranceTranscriptRef.current = '';
    latestUtteranceFirstTranscriptAtRef.current = null;
    lastConfirmedInterruptRef.current = null;
    hasRealAiReplyAfterConfirmRef.current = false;
    pendingContinueAfterPlaybackRef.current = null;
    lastContinueSentRef.current = null;
    resetTurnAudioStats();
    clearSuppressInterruptedTurn('session_reset');
    holdToTalkRef.current.reset();
    setIsPttPressed(false);
    isEnrollingVoiceprintRef.current = false;
    setIsEnrollingVoiceprint(false);
    setEnrollmentProgress(0);
    speakerLockGateRef.current.resetWindow();
    isStreamingAudioTurnRef.current = false;
    liveAIResponseRef.current = '';
    setLiveAIResponse('');
    setTypedCount(0);
    setEmoState({
      emotion: EmoEmotion.SLEEPY,
      isListening: false,
      isSpeaking: false,
      isThinking: false,
      isQuestioning: false,
      isConnected: false,
      volumeLevel: 0,
      dynamicConfig: { label: 'SLEEPY' },
      isMoving: false,
      movementDirection: undefined,
      obstacleDetected: false,
      obstacleDirection: undefined,
      musicState: { isActive: false },
      edgeDetected: false,
      edgeDirection: undefined,
      edgeDistance: undefined
    });
    setIsConnecting(false);
    setShowSettings(false);
    setIsMicMuted(false);
    musicSearchEpochRef.current += 1;
    musicActiveRef.current = false;
    musicMediaTypeRef.current = 'music';
    videoFullscreenRef.current = false;
    latestVideoMetaRef.current = null;
    latestVideoTimeSecRef.current = 0;
    setVideoChatMessages([]);
    activeVideoUserMsgIdRef.current = null;
    activeVideoAssistantMsgIdRef.current = null;
    if (liveUserTranscriptTimerRef.current) {
      clearTimeout(liveUserTranscriptTimerRef.current);
      liveUserTranscriptTimerRef.current = null;
    }
    setLiveUserTranscript('');
    setChatTranscriptMessages([]);
    setShowTranscriptPanel(false);
    dismissWebSources();
    activeChatUserMsgIdRef.current = null;
    activeChatAssistantMsgIdRef.current = null;
    resetMusicDucking();
    closeQueuePanel();
    musicModeRef.current = 'original';
    musicQueueRef.current = [];
    musicHistoryRef.current = [];
    musicCurrentQueryRef.current = undefined;
  };

  useEffect(() => { return () => endSession(); }, []);

  const handleScreenTap = () => {
    if (!emoState.isConnected && !isConnecting && !showSettings) {
      void startSession();
      return;
    }
    const outCtx = outputAudioContextRef.current;
    if (outCtx && outCtx.state === 'suspended' && !pendingInterruptRef.current) {
      void unlockOutputAudio(outCtx).then((ok) => {
        if (ok) flushPendingOutputBuffers();
      });
      return;
    }
    if (emoState.isConnected && !showSettings) {
      triggerManualInterrupt();
    }
  };

  return (
    <div
      className="w-screen h-screen bg-black overflow-hidden relative cursor-pointer select-none"
      onClick={handleScreenTap}
    >
      <div
        className={`w-full h-full transition-all duration-300 ease-out ${
          emoState.musicState?.isActive
            ? 'opacity-100 scale-[0.6] -translate-y-[20%] sm:-translate-y-[14%] min-[1000px]:landscape:scale-75 min-[1000px]:landscape:translate-y-0'
            : `${emoState.isConnected ? 'opacity-100' : 'opacity-40'} ${emoState.emotion === EmoEmotion.NAP ? 'opacity-40 grayscale-[0.5]' : ''}`
        }`}
      >
        <CatTechFace
          state={emoState}
          blinkTrigger={blinkTrigger}
          outputLevelRef={outputLevelRef}
          onStandbyChange={(asleep) => {
            isStandbyRef.current = asleep;
          }}
        />
      </div>

      <MusicStage
        musicState={emoState.musicState || { isActive: false }}
        volume={emoState.volumeLevel}
        duckGain={musicDuckGain}
        isSpeaking={emoState.isSpeaking}
        isListening={emoState.isListening}
        isMicMuted={isMicMuted}
        isQueueOpen={isQueueOpen}
        videoCaptions={videoCaptions}
        videoMessages={videoChatMessages}
        onAskAboutVideo={handleAskAboutVideo}
        onVideoTimeUpdate={(sec) => {
          latestVideoTimeSecRef.current = sec;
        }}
        onToggleVideoCaptions={(enabled) => {
          videoCaptionsRef.current = enabled;
          setVideoCaptions(enabled);
        }}
        onPlaybackError={handlePlaybackError}
        onTrackEnded={handleTrackEnded}
        onStop={handleStopMusic}
        onNext={advanceQueue}
        onToggleQueueOpen={handleToggleQueueOpen}
        onCloseQueue={closeQueuePanel}
        onRemoveQueueItem={handleRemoveQueueItem}
        onPlayQueueItem={handlePlayQueueItem}
        onPlayNextQueueItem={handlePlayNextQueueItem}
        onMoveQueueItem={handleMoveQueueItem}
        onClearQueue={handleClearQueue}
        onToggleVideoFullscreen={(fullscreen) => {
          videoFullscreenRef.current = fullscreen;
          setEmoState(prev => ({
            ...prev,
            musicState: prev.musicState?.isActive
              ? { ...prev.musicState, isVideoFullscreen: fullscreen }
              : prev.musicState
          }));
        }}
      />

      <MediaCandidatePicker
        isOpen={mediaPickerState.isOpen}
        query={mediaPickerState.query}
        mediaType={mediaPickerState.mediaType}
        candidates={mediaPickerState.items}
        onSelect={(candidate) => playSelectedMediaCandidate(candidate)}
        onClose={dismissMediaPicker}
      />

      {webSourcesState && (
        <ContextOverlayCard state={webSourcesState} onDismiss={dismissWebSources} />
      )}

      <canvas ref={canvasRef} className="hidden" />

      <video
        ref={videoRef}
        className={emoState.isConnected && isCameraStreaming ? "fixed bottom-4 right-4 w-32 h-24 object-cover rounded-lg border border-yellow-500/30 shadow-[0_0_15px_rgba(0,0,0,0.5)] z-40 bg-black/50 backdrop-blur-sm transition-all duration-500 animate-in fade-in slide-in-from-bottom-4 pointer-events-none" : "hidden"}
        muted
        playsInline
      />

      {isVisionDebug && <VisionDebugOverlay reading={visionDebugReading} />}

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
                  SYSTEM READY
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      <div className="absolute top-6 right-6 z-50 flex gap-4 pointer-events-auto">
        <button
          onClick={(e) => { e.stopPropagation(); setShowSettings(prev => !prev); }}
          className={`p-3 rounded-full transition-all duration-300 backdrop-blur-md border border-transparent hover:border-white/20 ${showSettings ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/50' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
        >
          <Settings size={24} />
        </button>

        {emoState.isConnected && (
          <>
            {(showCaptions || showUserTranscription) && (
              <button
                type="button"
                aria-label={showTranscriptPanel ? 'Hide live transcript' : 'Show live transcript'}
                aria-pressed={showTranscriptPanel}
                title="Live Transcript"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowTranscriptPanel(prev => !prev);
                }}
                className={`p-3 rounded-full transition-all duration-300 backdrop-blur-md border border-transparent hover:border-white/20 ${showTranscriptPanel ? 'bg-cyan-500/20 text-cyan-400 border-cyan-500/50' : 'bg-white/5 text-white/50 hover:bg-white/10'}`}
              >
                <MessageSquare size={24} />
              </button>
            )}

            <button
              onClick={(e) => {
                e.stopPropagation();
                triggerManualInterrupt();
                setIsMicMuted(prev => !prev);
              }}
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

      {emoState.isConnected && (showCaptions || showUserTranscription) && showTranscriptPanel && !showSettings && (
        <aside
          aria-label="Live chat transcript"
          onClick={(e) => e.stopPropagation()}
          className="fixed top-20 right-6 bottom-24 z-50 w-[min(92vw,340px)] flex flex-col rounded-2xl border border-white/10 bg-black/80 backdrop-blur-xl shadow-2xl overflow-hidden pointer-events-auto"
        >
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-cyan-300">
              <MessageSquare size={14} />
              <span>Live Transcript</span>
            </div>
            <div className="flex items-center gap-1">
              {chatTranscriptMessages.length > 0 && (
                <button
                  type="button"
                  aria-label="Clear transcript"
                  title="Clear transcript"
                  onClick={() => {
                    setChatTranscriptMessages([]);
                    setLiveUserTranscript('');
                    activeChatUserMsgIdRef.current = null;
                    activeChatAssistantMsgIdRef.current = null;
                  }}
                  className="p-1.5 rounded-lg text-white/40 hover:text-white/80 hover:bg-white/10 transition-colors"
                >
                  <Trash2 size={14} />
                </button>
              )}
              <button
                type="button"
                aria-label="Close transcript"
                onClick={() => setShowTranscriptPanel(false)}
                className="p-1.5 rounded-lg text-white/40 hover:text-white/80 hover:bg-white/10 transition-colors"
              >
                <X size={14} />
              </button>
            </div>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar px-3.5 py-3 flex flex-col gap-2.5">
            {chatTranscriptMessages.length === 0 ? (
              <p className="text-xs text-white/35 text-center my-auto px-4 leading-relaxed">
                Cattech&apos;s replies and enabled live transcripts will appear here.
              </p>
            ) : (
              chatTranscriptMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col gap-0.5 ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-1.5 px-1">
                    <span className="text-[10px] font-medium text-white/45">
                      {msg.role === 'user' ? 'You' : 'Cattech'}
                    </span>
                    <span className="text-[9px] font-mono text-white/25 tabular-nums">
                      {msg.time}
                    </span>
                  </div>
                  <div
                    className={`max-w-[90%] rounded-xl px-3 py-2 text-xs leading-relaxed whitespace-pre-wrap select-text ${
                      msg.role === 'user'
                        ? 'bg-cyan-500/15 text-cyan-100 border border-cyan-400/25'
                        : 'bg-violet-500/15 text-violet-100 border border-violet-400/25'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              ))
            )}
            <div ref={chatTranscriptEndRef} />
          </div>
        </aside>
      )}

      {emoState.isConnected && demoAudioConfig.holdToTalkEnabled && !showSettings && (
        <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-50 pointer-events-auto">
          <button
            type="button"
            onPointerDown={(e) => {
              e.stopPropagation();
              handleHoldToTalkStart();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              handleHoldToTalkEnd();
            }}
            onPointerCancel={(e) => {
              e.stopPropagation();
              handleHoldToTalkEnd();
            }}
            onPointerLeave={(e) => {
              if (isPttPressed) {
                e.stopPropagation();
                handleHoldToTalkEnd();
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className={`px-5 py-2.5 rounded-full text-xs font-mono tracking-wider uppercase border backdrop-blur-md transition-all select-none ${
              isPttPressed
                ? 'bg-cyan-500/30 border-cyan-400 text-cyan-100 scale-95 shadow-[0_0_20px_rgba(34,211,238,0.45)]'
                : 'bg-black/60 border-white/20 text-white/80 hover:border-cyan-400/50 hover:text-white'
            }`}
          >
            {isPttPressed ? 'Listening... Release to Send' : 'Hold Space / Press to Talk'}
          </button>
        </div>
      )}

      {emoState.isConnected && (
        <>
          <div className="absolute top-6 left-6 z-50 text-cyan-500/40 flex items-center gap-2 pointer-events-none">
            <Activity size={16} />
            <span className="text-xs font-mono text-green-500">
              LIVE
            </span>
            {isRobotConnected && (
              <span className="ml-2 text-xs font-mono text-purple-400">🤖 BODY</span>
            )}
            {isCameraStreaming && (
              <span className="ml-2 text-xs font-mono text-yellow-400 animate-pulse">👁️ VISION</span>
            )}
            {emoState.musicState?.isActive && emoState.musicState.mediaType !== 'video' && (
              <span className="ml-2 text-xs font-mono text-pink-400 animate-[pulse_3s_ease-in-out_infinite]">♫ MUSIC MODE</span>
            )}
            {emoState.emotion === EmoEmotion.NAP && (
              <span className="ml-2 text-xs font-mono text-purple-300 animate-pulse">☾ SLEEP MODE</span>
            )}
          </div>

          {(!(emoState.musicState?.isActive && emoState.musicState.mediaType === 'video' && !emoState.musicState.isVideoFullscreen) &&
            (!emoState.musicState?.isActive || isMicMuted || emoState.obstacleDetected || emoState.edgeDetected)) && (
            <div
              className={`absolute left-1/2 -translate-x-1/2 text-cyan-500/30 text-xs font-mono pointer-events-none flex flex-col items-center max-w-[90vw] ${
                emoState.musicState?.isActive
                  ? emoState.musicState.isVideoFullscreen
                    ? 'top-16 z-50'
                    : 'bottom-[465px] sm:bottom-[245px] z-40'
                  : demoAudioConfig.holdToTalkEnabled && !showSettings
                    ? 'bottom-20 z-30'
                    : 'bottom-8 z-30'
              }`}
            >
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
                  {!emoState.musicState?.isActive && (
                    <>
                      {showStatusOverlay && (
                        <>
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
                        </>
                      )}
                      {showUserTranscription && liveUserTranscript && (
                        <div className="mt-2.5 flex items-stretch justify-center max-w-[min(86vw,360px)] border-l-2 border-cyan-400/75 pl-2.5">
                          <span className="text-left text-[11px] leading-relaxed text-cyan-200/90 font-medium tracking-wide">
                            {liveUserTranscript}
                          </span>
                        </div>
                      )}
                      {showCaptions && liveAIResponse && (visibleCaption || isTypingCaption) && (
                        <div className="mt-3 flex items-stretch justify-center max-w-[min(86vw,360px)] border-l-2 border-violet-400 pl-2.5">
                          <span className="text-left text-[11px] leading-relaxed text-violet-300/95 font-semibold tracking-wide">
                            {visibleCaption}
                            {isTypingCaption && (
                              <span className="inline-block w-[5px] h-[11px] bg-violet-400/80 ml-1 align-middle animate-pulse" />
                            )}
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}

          {emoState.isListening && !emoState.isSpeaking && !isMicMuted && !emoState.musicState?.isActive && (
            <div
              className={`absolute left-1/2 -translate-x-1/2 flex gap-2 h-2 items-end pointer-events-none ${
                demoAudioConfig.holdToTalkEnabled && !showSettings ? 'bottom-16' : 'bottom-12'
              }`}
            >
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

      <AnimatePresence>
        {showSettings && (
          <motion.div
            key="settings-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="absolute inset-0 z-[60] flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
            onClick={() => setShowSettings(false)}
          >
            <motion.div
              key="settings-modal"
              initial={{ opacity: 0, scale: 0.94, y: 14 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 10 }}
              transition={{ type: 'spring', stiffness: 380, damping: 28 }}
              className="bg-[#0a0a0a] border border-white/10 rounded-3xl w-[90%] max-w-md shadow-2xl relative flex flex-col max-h-[85vh] overflow-hidden"
              onClick={e => e.stopPropagation()}
            >

            <div className="flex justify-between items-center p-6 pb-4 border-b border-white/5 shrink-0 bg-[#0a0a0a] z-10">
              <h2 className="text-lg font-bold text-white flex items-center gap-2 tracking-wide">
                <Settings className="text-cyan-400 w-5 h-5" /> SYSTEM CONFIG
              </h2>
              <button onClick={() => setShowSettings(false)} className="text-white/40 hover:text-white transition-colors">
                <X size={24} />
              </button>
            </div>

            <div className="overflow-y-auto custom-scrollbar p-6 space-y-8">

              {/* PERSONALITY SELECTOR */}
              <div>
                <div className="flex items-center gap-2 mb-3 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
                  <Activity size={12} />
                  <span>Personality</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(['assistant', 'pet'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => void handlePersonalityChange(mode)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-mono uppercase tracking-wider border transition-all ${
                        personality === mode
                          ? 'bg-cyan-500 text-black border-cyan-400 font-bold shadow-[0_0_15px_rgba(34,211,238,0.3)]'
                          : 'bg-white/5 text-white/70 border-white/10 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {mode === 'assistant' ? 'Assistant' : 'Pet'}
                    </button>
                  ))}
                </div>

                {/* PET MODE PERSONA / BRAIN */}
                <div className="mt-4 pt-4 border-t border-white/10 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono text-pink-400/90 uppercase tracking-widest font-semibold">
                      Pet Mode Persona / Brain
                    </span>
                    <span className="text-[9px] font-mono text-white/40 uppercase">
                      {personality === 'pet'
                        ? petPersonaConfig.brainMode === 'decoupled_persona'
                          ? 'Decoupled'
                          : 'Live Direct'
                        : 'Pet Only'}
                    </span>
                  </div>

                  {personality !== 'pet' ? (
                    <p className="text-[10px] text-white/40 bg-white/5 border border-white/10 rounded-xl px-3 py-2.5">
                      Switch Personality to <span className="text-white/70 font-semibold">Pet</span> to configure or use the decoupled persona pipeline. Assistant mode always stays normal.
                    </p>
                  ) : (
                    <div className="space-y-3">
                      <div className="grid grid-cols-2 gap-2">
                        {(
                          [
                            { id: 'live_direct', label: 'Live Direct' },
                            { id: 'decoupled_persona', label: 'Decoupled Persona' },
                          ] as const satisfies ReadonlyArray<{ id: PetBrainMode; label: string }>
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() =>
                              setPetPersonaConfig((prev) => ({ ...prev, brainMode: opt.id }))
                            }
                            className={`py-2 px-2.5 rounded-xl text-[11px] font-mono uppercase tracking-wider border transition-all ${
                              petPersonaConfig.brainMode === opt.id
                                ? 'bg-pink-500/25 text-pink-200 border-pink-400/70 font-bold'
                                : 'bg-white/5 text-white/60 border-white/10 hover:bg-white/10 hover:text-white/90'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <label className="block text-[11px] text-white/70 font-medium mb-1">
                            Persona Model ID
                          </label>
                          <input
                            type="text"
                            value={petPersonaConfig.modelId}
                            onChange={(e) =>
                              setPetPersonaConfig((prev) => ({ ...prev, modelId: e.target.value }))
                            }
                            placeholder={DEFAULT_PET_PERSONA_MODEL}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white/90 placeholder:text-white/25 focus:outline-none focus:border-pink-400/60"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-white/70 font-medium mb-1">
                            Persona Endpoint URL (Optional)
                          </label>
                          <input
                            type="url"
                            value={petPersonaConfig.endpointUrl}
                            onChange={(e) =>
                              setPetPersonaConfig((prev) => ({ ...prev, endpointUrl: e.target.value }))
                            }
                            placeholder={`Blank = built-in ${DEFAULT_PET_PERSONA_MODEL}`}
                            className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs font-mono text-white/90 placeholder:text-white/25 focus:outline-none focus:border-pink-400/60"
                          />
                          <p className="text-[9px] text-white/35 mt-1">
                            API keys stay server-side (.env: GEMINI_API_KEY / PET_PERSONA_API_KEY). Auto-falls back to Live if unreachable.
                          </p>
                        </div>

                        <label className="flex items-center justify-between cursor-pointer pt-1">
                          <div>
                            <span className="text-[11px] text-white/75 font-medium block">
                              Low-Latency Streaming &amp; Concise Replies
                            </span>
                            <span className="text-[9px] text-white/35 block">
                              Streams first clause immediately into Pet TTS (Leda)
                            </span>
                          </div>
                          <div className="relative shrink-0 ml-3">
                            <input
                              type="checkbox"
                              checked={petPersonaConfig.conciseStreaming}
                              onChange={(e) =>
                                setPetPersonaConfig((prev) => ({
                                  ...prev,
                                  conciseStreaming: e.target.checked,
                                }))
                              }
                              className="sr-only"
                            />
                            <div
                              className={`w-11 h-6 rounded-full transition-colors ${
                                petPersonaConfig.conciseStreaming ? 'bg-pink-500' : 'bg-gray-600'
                              }`}
                            >
                              <div
                                className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${
                                  petPersonaConfig.conciseStreaming ? 'translate-x-5' : 'translate-x-0'
                                }`}
                              />
                            </div>
                          </div>
                        </label>

                        <div className="pt-1 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={petPersonaTestStatus.running}
                            onClick={() => void handleTestPetBrain()}
                            className="flex-1 bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 hover:border-pink-400/50 py-2.5 px-3 rounded-xl text-[10px] font-mono uppercase tracking-wider text-pink-200 transition-all flex items-center justify-center gap-2"
                          >
                            <PlayCircle className="w-3.5 h-3.5 text-pink-400" />
                            {petPersonaTestStatus.running ? 'TESTING PET BRAIN...' : 'TEST PET BRAIN'}
                          </button>
                        </div>

                        {(petPersonaTestStatus.reply || petPersonaTestStatus.error || petPersonaTestStatus.metrics) && (
                          <div className="bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-[10px] space-y-1">
                            {petPersonaTestStatus.reply && (
                              <p className="text-white/90 font-medium">&ldquo;{petPersonaTestStatus.reply}&rdquo;</p>
                            )}
                            {petPersonaTestStatus.error && (
                              <p className="text-amber-300/90">Fallback: {petPersonaTestStatus.error}</p>
                            )}
                            {petPersonaTestStatus.metrics && (
                              <p className="text-white/45 font-mono">{petPersonaTestStatus.metrics}</p>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* VOICE SYNTHESIS SETTINGS */}
              <div className="pt-6 border-t border-white/10">
                <div className="flex items-center gap-2 mb-4 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
                  <Volume2 size={12} />
                  <span>Voice Synthesis Engine</span>
                </div>

                <div className="space-y-6">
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

              {/* Google Workspace (Optional) */}
              <div className="pt-6 border-t border-white/10">
                <div className="flex items-center gap-2 mb-2 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
                  <Mail size={12} />
                  <span>Google Workspace (Optional)</span>
                </div>
                <p className="text-[10px] text-white/45 mb-3 leading-relaxed">
                  Off by default. Connect only if you want Cattech to search Gmail (read-only), check Calendar events (read-only), list/create Google Tasks reminders, or look up Google Contacts (read-only) when you explicitly ask.
                </p>
                {workspaceConnected ? (
                  <div className="space-y-2.5">
                    <div className="bg-white/5 border border-emerald-500/30 rounded-xl px-3 py-2.5 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-300">
                            Connected Account
                          </div>
                          <div className="text-xs font-medium text-white/90 truncate">
                            {workspaceEmail || 'Google Account'}
                          </div>
                          <div className="text-[9.5px] text-white/45 mt-0.5">
                            Scopes: Gmail, Calendar, Tasks, Contacts
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={workspaceConnecting}
                          onClick={() => void handleSwitchWorkspaceAccount()}
                          className="flex-1 px-2.5 py-1.5 rounded-lg bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-400/30 hover:border-cyan-400/50 text-[10px] font-mono uppercase tracking-wider text-cyan-200 transition-colors disabled:opacity-50"
                          title="Clear active session and open Google account chooser with fresh permissions"
                        >
                          {workspaceConnecting ? 'Switching...' : 'Switch Account'}
                        </button>
                        <button
                          type="button"
                          disabled={workspaceConnecting}
                          onClick={() => void handleDisconnectWorkspace()}
                          className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-red-500/20 border border-white/10 hover:border-red-400/40 text-[10px] font-mono uppercase tracking-wider text-white/80 hover:text-red-200 transition-colors disabled:opacity-50"
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <GoogleSignInButton
                      onClick={() => void handleConnectWorkspace({ selectAccount: true, forceConsent: true })}
                      loading={workspaceConnecting}
                      disabled={!workspaceConfigured}
                      label="Connect Google Workspace"
                    />
                    <p className="text-[9.5px] text-white/40 leading-relaxed">
                      Opens Google&apos;s account chooser so you can pick any authorized Google account with Gmail, Calendar, Tasks, and Contacts access.
                    </p>
                  </div>
                )}
                {!workspaceConfigured && !workspaceConnected && (
                  <p className="text-[10px] text-amber-300/80 mt-2">
                    OAuth client configuration is pending. Once finished, you can sign in here anytime.
                  </p>
                )}
                {workspaceNotice && (
                  <div className="mt-2.5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[10px] leading-relaxed text-amber-200">
                    {workspaceNotice}
                  </div>
                )}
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

                <div className="mt-4 space-y-2.5">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const ok = getVisionSafety().calibrateFloor();
                        setFloorCalStatus(
                          ok
                            ? 'Floor reference updated from current camera frame.'
                            : 'Turn on camera first to calibrate the floor.'
                        );
                      }}
                      className="flex-1 rounded-xl border border-cyan-500/30 bg-cyan-500/10 hover:bg-cyan-500/20 px-3 py-2 text-[10px] font-mono uppercase tracking-wider text-cyan-200 transition-colors"
                    >
                      Calibrate floor
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!isCalibratingTurn) {
                          if (!bluetoothRobotRef.current?.getConnectionStatus()) {
                            setFloorCalStatus('Connect the robot body first to calibrate a half turn.');
                            return;
                          }
                          turnCalStartedAtRef.current = Date.now();
                          setIsCalibratingTurn(true);
                          setFloorCalStatus('Tap again once the robot finishes ~180°.');
                          void bluetoothRobotRef.current.sendCommand('rotate_right');
                        } else {
                          const elapsed = Math.max(250, Date.now() - turnCalStartedAtRef.current);
                          const saved = saveStoredHalfTurnMs(elapsed);
                          setHalfTurnMs(saved);
                          setIsCalibratingTurn(false);
                          setFloorCalStatus(`Saved half-turn fallback: ${saved}ms.`);
                          void bluetoothRobotRef.current?.sendCommand('stop');
                        }
                      }}
                      className={`flex-1 rounded-xl border px-3 py-2 text-[10px] font-mono uppercase tracking-wider transition-colors ${
                        isCalibratingTurn
                          ? 'border-amber-400/60 bg-amber-500/25 text-amber-200 animate-pulse'
                          : 'border-purple-500/30 bg-purple-500/10 hover:bg-purple-500/20 text-purple-200'
                      }`}
                    >
                      {isCalibratingTurn ? 'Stop turn' : 'Calibrate turn'}
                    </button>
                  </div>
                  <p className="text-[9px] text-white/35">
                    {floorCalStatus || `Camera safety active while moving. Half-turn fallback: ${halfTurnMs}ms.`}
                  </p>
                </div>

                {isRobotConnected && (
                  <div className="mt-4 space-y-3">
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

                <RobotJoystick
                  isHardwareConnected={isRobotConnected}
                  onVectorChange={handleJoystickChange}
                  onHaptic={triggerHaptic}
                />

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

                {/* Display Toggles */}
                <div className="mt-4 border-t border-white/10 pt-4 space-y-3">
                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <span className="text-xs text-white/70 font-medium block">Cattech Reply Transcription</span>
                      <span className="text-[9px] text-white/30 block">Show Cattech&apos;s spoken reply captions &amp; transcript log</span>
                    </div>
                    <div className="relative shrink-0 ml-3">
                      <input
                        type="checkbox"
                        checked={showCaptions}
                        onChange={(e) => setShowCaptions(e.target.checked)}
                        className="sr-only"
                      />
                      <div className={`w-12 h-6 rounded-full transition-colors ${showCaptions ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                        <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${showCaptions ? 'translate-x-6' : 'translate-x-0'}`} />
                      </div>
                    </div>
                  </label>

                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <span className="text-xs text-white/70 font-medium block">User Speech Transcription</span>
                      <span className="text-[9px] text-white/30 block">Show your own live spoken speech transcript</span>
                    </div>
                    <div className="relative shrink-0 ml-3">
                      <input
                        type="checkbox"
                        checked={showUserTranscription}
                        onChange={(e) => setShowUserTranscription(e.target.checked)}
                        className="sr-only"
                      />
                      <div className={`w-12 h-6 rounded-full transition-colors ${showUserTranscription ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                        <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${showUserTranscription ? 'translate-x-6' : 'translate-x-0'}`} />
                      </div>
                    </div>
                  </label>

                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <span className="text-xs text-white/70 font-medium block">Status Overlay</span>
                      <span className="text-[9px] text-white/30 block">Show listening/speaking status label below the face</span>
                    </div>
                    <div className="relative shrink-0 ml-3">
                      <input
                        type="checkbox"
                        checked={showStatusOverlay}
                        onChange={(e) => setShowStatusOverlay(e.target.checked)}
                        className="sr-only"
                      />
                      <div className={`w-12 h-6 rounded-full transition-colors ${showStatusOverlay ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                        <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${showStatusOverlay ? 'translate-x-6' : 'translate-x-0'}`} />
                      </div>
                    </div>
                  </label>
                </div>
              </div>

              {/* Noisy Room / Demo Mode */}
              <div className="pt-6 border-t border-white/10 space-y-4">
                <div className="flex items-center gap-2 text-[10px] font-mono text-cyan-400 opacity-80 uppercase tracking-widest font-semibold">
                  <Mic size={12} />
                  <span>Noisy Room / Demo Mode</span>
                </div>

                {/* Microphone Selector */}
                <div>
                  <label className="block text-xs text-white/70 font-medium mb-1.5">
                    Microphone Input
                  </label>
                  <select
                    value={demoAudioConfig.selectedMicDeviceId}
                    onChange={(e) =>
                      setDemoAudioConfig(prev => ({ ...prev, selectedMicDeviceId: e.target.value }))
                    }
                    className="w-full bg-white/5 border border-white/10 rounded-xl px-3 py-2 text-xs text-white/90 focus:outline-none focus:border-cyan-400/60"
                  >
                    <option value="" className="bg-[#0a0a0a]">System Default</option>
                    {audioInputDevices.map((d) => (
                      <option key={d.deviceId} value={d.deviceId} className="bg-[#0a0a0a]">
                        {d.label}
                      </option>
                    ))}
                  </select>
                  {micDeviceError ? (
                    <p className="text-[9px] text-amber-400/80 mt-1">{micDeviceError}</p>
                  ) : (
                    <p className="text-[9px] text-white/30 mt-1">
                      Reconnect session after switching microphone.
                    </p>
                  )}
                </div>

                {/* Browser Noise Suppression */}
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <span className="text-xs text-white/70 font-medium block">Browser Noise Suppression</span>
                    <span className="text-[9px] text-white/30 block">Keep OFF (default) to preserve Nepali consonants; turn ON in noisy rooms</span>
                  </div>
                  <div className="relative shrink-0 ml-3">
                    <input
                      type="checkbox"
                      checked={demoAudioConfig.noiseSuppression}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setDemoAudioConfig(prev => ({ ...prev, noiseSuppression: enabled }));
                        const track = streamRef.current?.getAudioTracks?.()[0];
                        if (track?.applyConstraints) {
                          void track.applyConstraints({ noiseSuppression: enabled }).catch(() => {});
                        }
                        console.info(`[AudioCapture] noiseSuppression=${enabled} (filter=${MIC_HIGHPASS_HZ}-${MIC_LOWPASS_HZ}Hz)`);
                      }}
                      className="sr-only"
                    />
                    <div className={`w-12 h-6 rounded-full transition-colors ${demoAudioConfig.noiseSuppression ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${demoAudioConfig.noiseSuppression ? 'translate-x-6' : 'translate-x-0'}`} />
                    </div>
                  </div>
                </label>

                {/* Auto Gain Control */}
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <span className="text-xs text-white/70 font-medium block">Auto Gain Control (AGC)</span>
                    <span className="text-[9px] text-white/30 block">Turn OFF in noisy rooms to avoid boosting distant voices</span>
                  </div>
                  <div className="relative shrink-0 ml-3">
                    <input
                      type="checkbox"
                      checked={demoAudioConfig.autoGainControl}
                      onChange={(e) => {
                        const enabled = e.target.checked;
                        setDemoAudioConfig(prev => ({ ...prev, autoGainControl: enabled }));
                        const track = streamRef.current?.getAudioTracks?.()[0];
                        if (track?.applyConstraints) {
                          void track.applyConstraints({ autoGainControl: enabled }).catch(() => {});
                        }
                        console.info(`[AudioCapture] autoGainControl=${enabled} (filter=${MIC_HIGHPASS_HZ}-${MIC_LOWPASS_HZ}Hz)`);
                      }}
                      className="sr-only"
                    />
                    <div className={`w-12 h-6 rounded-full transition-colors ${demoAudioConfig.autoGainControl ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${demoAudioConfig.autoGainControl ? 'translate-x-6' : 'translate-x-0'}`} />
                    </div>
                  </div>
                </label>

                {/* Hold-to-Talk */}
                <label className="flex items-center justify-between cursor-pointer">
                  <div>
                    <span className="text-xs text-white/70 font-medium block">Hold-to-Talk (Space)</span>
                    <span className="text-[9px] text-white/30 block">Only sends audio while holding Space or the button</span>
                  </div>
                  <div className="relative shrink-0 ml-3">
                    <input
                      type="checkbox"
                      checked={demoAudioConfig.holdToTalkEnabled}
                      onChange={(e) =>
                        setDemoAudioConfig(prev => ({ ...prev, holdToTalkEnabled: e.target.checked }))
                      }
                      className="sr-only"
                    />
                    <div className={`w-12 h-6 rounded-full transition-colors ${demoAudioConfig.holdToTalkEnabled ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                      <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${demoAudioConfig.holdToTalkEnabled ? 'translate-x-6' : 'translate-x-0'}`} />
                    </div>
                  </div>
                </label>

                {/* Optional Manual Live VAD */}
                {demoAudioConfig.holdToTalkEnabled && (
                  <label className="flex items-center justify-between cursor-pointer pl-3 border-l border-cyan-500/30">
                    <div>
                      <span className="text-[11px] text-white/70 font-medium block">Manual Live VAD (Advanced)</span>
                      <span className="text-[9px] text-white/30 block">Uses activityStart/activityEnd (applies on next session)</span>
                    </div>
                    <div className="relative shrink-0 ml-3">
                      <input
                        type="checkbox"
                        checked={demoAudioConfig.manualVadEnabled}
                        onChange={(e) =>
                          setDemoAudioConfig(prev => ({ ...prev, manualVadEnabled: e.target.checked }))
                        }
                        className="sr-only"
                      />
                      <div className={`w-10 h-5 rounded-full transition-colors ${demoAudioConfig.manualVadEnabled ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                        <div className={`w-3.5 h-3.5 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-[3px] ml-[3px] ${demoAudioConfig.manualVadEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                      </div>
                    </div>
                  </label>
                )}

                {/* Lightweight Speaker Lock */}
                <div className="pt-2 border-t border-white/5 space-y-2.5">
                  <label className="flex items-center justify-between cursor-pointer">
                    <div>
                      <span className="text-xs text-white/70 font-medium block">Lock to My Voice</span>
                      <span className="text-[9px] text-white/30 block">
                        Filters non-matching talkers; stop/barge-in always allowed
                      </span>
                    </div>
                    <div className="relative shrink-0 ml-3">
                      <input
                        type="checkbox"
                        checked={demoAudioConfig.speakerLockEnabled}
                        onChange={(e) =>
                          setDemoAudioConfig(prev => ({ ...prev, speakerLockEnabled: e.target.checked }))
                        }
                        className="sr-only"
                      />
                      <div className={`w-12 h-6 rounded-full transition-colors ${demoAudioConfig.speakerLockEnabled ? 'bg-cyan-500' : 'bg-gray-600'}`}>
                        <div className={`w-4 h-4 bg-white rounded-full shadow-md transform transition-transform duration-200 mt-1 ml-1 ${demoAudioConfig.speakerLockEnabled ? 'translate-x-6' : 'translate-x-0'}`} />
                      </div>
                    </div>
                  </label>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={isEnrollingVoiceprint}
                      onClick={startVoiceprintEnrollment}
                      className="flex-1 bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 hover:border-cyan-500/40 py-2 rounded-xl text-[10px] font-mono uppercase tracking-wider text-white/80 transition-all"
                    >
                      {isEnrollingVoiceprint
                        ? `Recording ${Math.round(enrollmentProgress * 100)}%`
                        : speakerProfile
                          ? 'Re-Enroll Voice'
                          : 'Enroll Voice (~3s)'}
                    </button>
                    <button
                      type="button"
                      disabled={!speakerProfile && !isEnrollingVoiceprint}
                      onClick={resetVoiceprint}
                      className="px-3 bg-white/5 hover:bg-red-500/15 disabled:opacity-40 border border-white/10 hover:border-red-500/40 py-2 rounded-xl text-[10px] font-mono uppercase tracking-wider text-white/70 hover:text-red-300 transition-all"
                    >
                      Reset Voiceprint
                    </button>
                  </div>
                  {enrollmentNotice && (
                    <p className="text-[9px] text-cyan-300/80">{enrollmentNotice}</p>
                  )}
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
                      onClick={() =>
                        setEmoState(prev => ({
                          ...prev,
                          emotion: emo,
                          dynamicConfig:
                            emo === EmoEmotion.DYNAMIC
                              ? {
                                  label: 'STARSTRUCK',
                                  eyeColor: 'bg-purple-400',
                                  eyeShape: 'wide',
                                  pupilType: 'star',
                                  mouthType: 'smirk',
                                  animation: 'bounce',
                                }
                              : { label: emo.toUpperCase() },
                        }))
                      }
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

              {/* API Usage & Cost Estimate */}
              <ApiUsageMeter isOpen={showSettings} />

              {/* Memory */}
              <div className="pt-6 border-t border-white/10">
                <h3 className="text-[10px] font-mono text-cyan-500/70 mb-2 uppercase tracking-widest font-semibold">Memory Management</h3>
                {confirmClearMemory ? (
                  <div className="flex gap-2">
                    <button
                      onClick={() => {
                        try {
                          localStorage.removeItem("cattech_memory");
                          localStorage.removeItem("cattech_recent_conversation");
                        } catch {
                          // Ignore storage errors
                        }
                        setConfirmClearMemory(false);
                        setMemoryClearedNotice(true);
                        setTimeout(() => setMemoryClearedNotice(false), 3000);
                      }}
                      className="flex-1 bg-red-500/20 border border-red-500/50 text-red-300 hover:bg-red-500/30 py-3 rounded-xl text-xs font-mono font-bold transition-all"
                    >
                      CONFIRM WIPE
                    </button>
                    <button
                      onClick={() => setConfirmClearMemory(false)}
                      className="px-4 bg-white/5 border border-white/10 text-white/70 hover:bg-white/10 py-3 rounded-xl text-xs font-mono transition-all"
                    >
                      CANCEL
                    </button>
                  </div>
                ) : (
                  <button
                    onClick={() => setConfirmClearMemory(true)}
                    className="w-full bg-red-500/10 border border-red-500/20 text-red-400 hover:bg-red-500/20 py-3 rounded-xl text-xs font-mono flex items-center justify-center gap-2 transition-all group"
                  >
                    <Trash2 size={14} className="group-hover:scale-110 transition-transform" />
                    {memoryClearedNotice ? "ROBOT MEMORY WIPED" : "CLEAR ROBOT MEMORY"}
                  </button>
                )}
              </div>
            </div>

            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {isAudioBlocked && emoState.isConnected && !error && (
        <button
          onClick={() => {
            const outCtx = outputAudioContextRef.current;
            if (outCtx) {
              void unlockOutputAudio(outCtx).then((ok) => {
                if (ok) flushPendingOutputBuffers();
              });
            }
          }}
          className="absolute top-20 left-1/2 -translate-x-1/2 bg-cyan-950/90 text-cyan-200 px-5 py-2.5 rounded-xl text-xs font-mono tracking-wider border border-cyan-500/40 z-[70] shadow-xl flex items-center gap-2 backdrop-blur-md hover:bg-cyan-900/90 transition-colors"
        >
          <Volume2 size={14} className="text-cyan-400 animate-pulse" />
          TAP ANYWHERE TO ENABLE SOUND
        </button>
      )}

      {error && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-20 left-1/2 -translate-x-1/2 bg-red-950/90 text-red-200 px-5 py-3 rounded-xl text-sm border border-red-500/30 z-[70] shadow-xl flex items-center gap-3 backdrop-blur-md max-w-[90vw]"
        >
          <div className="w-2 h-2 bg-red-500 rounded-full animate-pulse shrink-0"></div>
          <span className="truncate">{error}</span>
          <button
            onClick={() => setError(null)}
            aria-label="Dismiss error"
            className="text-red-300/70 hover:text-white transition-colors ml-1 shrink-0"
          >
            <X size={16} />
          </button>
        </div>
      )}

      <AnimatePresence>
        {emoState.isConnected && isRobotConnected && (
          <motion.div
            key="manual-override"
            initial={{ opacity: 0, y: 20, scale: 0.92 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.94 }}
            transition={{ type: 'spring', stiffness: 360, damping: 26 }}
            className="absolute bottom-8 left-8 z-50 pointer-events-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="bg-black/80 backdrop-blur-md border border-purple-500/30 rounded-2xl p-4 shadow-2xl">
            <div className="text-[10px] text-purple-400 font-mono mb-3 uppercase tracking-widest text-center">
              Manual Override
            </div>

            <div className="grid grid-cols-3 gap-2 w-[140px]">
              <div></div>
              <button
                aria-label="Move forward"
                onMouseDown={() => handleManualMoveStart('forward')}
                onMouseUp={() => handleManualMoveEnd('forward')}
                onMouseLeave={() => handleManualMoveEnd('forward')}
                onTouchStart={(e) => { e.preventDefault(); handleManualMoveStart('forward'); }}
                onTouchEnd={(e) => { e.preventDefault(); handleManualMoveEnd('forward'); }}
                onTouchCancel={() => handleManualMoveEnd('forward')}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">↑</div>
              </button>
              <div></div>

              <button
                aria-label="Turn left"
                onMouseDown={() => handleManualMoveStart('left')}
                onMouseUp={() => handleManualMoveEnd('left')}
                onMouseLeave={() => handleManualMoveEnd('left')}
                onTouchStart={(e) => { e.preventDefault(); handleManualMoveStart('left'); }}
                onTouchEnd={(e) => { e.preventDefault(); handleManualMoveEnd('left'); }}
                onTouchCancel={() => handleManualMoveEnd('left')}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">←</div>
              </button>
              <button
                aria-label="Stop movement"
                onClick={handleManualStop}
                className="p-3 bg-red-500/20 hover:bg-red-500/40 rounded-lg border border-red-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-lg">■</div>
              </button>
              <button
                aria-label="Turn right"
                onMouseDown={() => handleManualMoveStart('right')}
                onMouseUp={() => handleManualMoveEnd('right')}
                onMouseLeave={() => handleManualMoveEnd('right')}
                onTouchStart={(e) => { e.preventDefault(); handleManualMoveStart('right'); }}
                onTouchEnd={(e) => { e.preventDefault(); handleManualMoveEnd('right'); }}
                onTouchCancel={() => handleManualMoveEnd('right')}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">→</div>
              </button>

              <div></div>
              <button
                aria-label="Move backward"
                onMouseDown={() => handleManualMoveStart('backward')}
                onMouseUp={() => handleManualMoveEnd('backward')}
                onMouseLeave={() => handleManualMoveEnd('backward')}
                onTouchStart={(e) => { e.preventDefault(); handleManualMoveStart('backward'); }}
                onTouchEnd={(e) => { e.preventDefault(); handleManualMoveEnd('backward'); }}
                onTouchCancel={() => handleManualMoveEnd('backward')}
                className="p-3 bg-purple-500/20 hover:bg-purple-500/40 rounded-lg border border-purple-500/30 transition-all active:scale-95"
              >
                <div className="text-white text-xl">↓</div>
              </button>
              <div></div>
            </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default App;