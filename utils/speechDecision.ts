import { SILERO_FRAME_SAMPLES, SILERO_SAMPLE_RATE } from './sileroVad';

// ============================================================================
// Tuneable Constants & Debug Flag
// ============================================================================
export const VOICE_DEBUG = false;
export const VOICE_DEBUG_LOG_INTERVAL_MS = 500;
export const VOICE_DEBUG_HISTORY_LIMIT = 200;

export const MUSIC_VOICE_V2 = true;
export const PROB_ONSET_NORMAL = 0.60;
export const PROB_ONSET_GATED = 0.75; // when musicActive (v1) || cattechSpeaking
export const PROB_ONSET_MUSIC_DUCKED = 0.60;
export const PROB_ONSET_MUSIC_UNDUCKED = 0.70;
export const PROB_SUSTAIN = 0.35;

export const TURN_START_WINDOW_FRAMES = 14;
export const TURN_START_MIN_VOICED_FRAMES = 8;
export const TURN_START_MIN_SPEECH_MS = 300;
export const SHORT_EXCEPTION_MIN_VOICED_FRAMES = 6;
export const SHORT_EXCEPTION_MIN_SPEECH_MS = 200;
export const PRE_TURN_SILENCE_RESET_FRAMES = 8;
export const PRE_ROLL_MAX_MS = 1000;

export const MIN_REAL_TURN_MS = 350;
export const SHORT_TURN_EXCEPTION_MS = 200;
export const QUESTION_EXCEPTION_WINDOW_MS = 8000;
export const TURN_HANGOVER_MS = 1500;

export const NOISE_FLOOR_PROB_CUTOFF = 0.30;
export const NOISE_FLOOR_INITIAL = 0.004;
export const NOISE_FLOOR_ALPHA_UP = 0.015;
export const NOISE_FLOOR_ALPHA_DOWN = 0.06;
export const NOISE_FLOOR_MIN = 0.002;
export const NOISE_FLOOR_MAX = 0.04;

export const BG_SPEECH_INITIAL = 0;
export const BG_SPEECH_ATTACK_ALPHA = 0.25;
export const BG_SPEECH_MAX = 0.05;
export const BG_SPEECH_DECAY_TAU_MS = 6000;

export const MARGIN_MIN_ABS_RMS = 0.014;
export const MARGIN_NOISE_FLOOR_MULT = 2.5;
export const MARGIN_BG_SPEECH_MULT = 2.2;
export const MARGIN_HYSTERESIS_RATIO = 0.60;
export const MARGIN_MUSIC_MULT = 1.6;
export const MUSIC_NOISE_FLOOR_MAX = 0.012;
export const MUSIC_MIN_ABS_RMS = 0.02;
export const MUSIC_BASELINE_MULT = 1.35;

export type SpeechRejectReason =
  | 'accepted'
  | 'low_prob'
  | 'too_short'
  | 'below_margin'
  | 'music_strict'
  | 'echo';

export type SpeechDecisionState = 'idle' | 'pre_roll' | 'speaking' | 'hangover';

export interface SpeechDecisionContext {
  rms: number;
  outputLevel: number;
  musicActive: boolean;
  cattechSpeaking: boolean;
  nowMs: number;
  echoAllowed?: boolean;
  fallbackVoiceDetected?: boolean;
  fallbackNonVoiceSpectrum?: boolean;
  questionAskedAtMs?: number | null;
  frameDurationMs?: number;
  duckGain?: number;
  musicBaselineRms?: number;
  musicWarmup?: boolean;
}

export interface SpeechDecisionDiagnostics {
  speechProb: number | null;
  rms: number;
  noiseFloor: number;
  backgroundSpeechLevel: number;
  requiredMargin: number;
  effectiveMargin: number;
  state: SpeechDecisionState;
  rejectReason: SpeechRejectReason;
  preTurnSpeechMs: number;
  turnTotalSpeechMs: number;
  voicedInWindow: number;
  musicActive: boolean;
  cattechSpeaking: boolean;
  echoAllowed: boolean;
  duckGain: number;
  musicBaselineRms: number;
  musicWarmup: boolean;
  nowMs: number;
}

export interface SpeechDecisionResult {
  speechProb: number | null;
  isSpeech: boolean;
  passed: boolean;
  reason: SpeechRejectReason;
  justAcceptedTurn: boolean;
  justEndedTurn: boolean;
  isRealTurn: boolean;
  preRollFrames: Float32Array[];
  diagnostics: SpeechDecisionDiagnostics;
}

export type SpeechProbProvider = (
  frame: Float32Array,
  ctx: SpeechDecisionContext
) => number | null;

export interface CreateSpeechDecisionOptions {
  getSpeechProb?: SpeechProbProvider;
  sampleRate?: number;
  hangoverMs?: number;
  initialNoiseFloor?: number;
  debug?: boolean;
  musicVoiceV2?: boolean;
}

export interface SpeechDecisionController {
  processFrame: (frame: Float32Array, ctx: SpeechDecisionContext) => SpeechDecisionResult;
  getDiagnostics: () => SpeechDecisionDiagnostics;
  resetWindow: () => void;
  reset: () => void;
}

function computeRms(frame: Float32Array): number {
  if (!frame || frame.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    const s = frame[i];
    sum += s * s;
  }
  return Math.sqrt(sum / frame.length);
}

function isVoiceDebugEnabled(explicitDebug?: boolean): boolean {
  if (explicitDebug !== undefined) return explicitDebug;
  if (VOICE_DEBUG) return true;
  if (typeof globalThis !== 'undefined' && Boolean((globalThis as any).__VOICE_DEBUG)) {
    return true;
  }
  return false;
}

export function createSpeechDecision(
  options: CreateSpeechDecisionOptions = {}
): SpeechDecisionController {
  const sampleRate = Math.max(8000, options.sampleRate ?? SILERO_SAMPLE_RATE);
  const hangoverMs = Math.max(200, options.hangoverMs ?? TURN_HANGOVER_MS);
  const initialNoiseFloor = Math.max(
    NOISE_FLOOR_MIN,
    Math.min(NOISE_FLOOR_MAX, options.initialNoiseFloor ?? NOISE_FLOOR_INITIAL)
  );
  const getSpeechProb: SpeechProbProvider = options.getSpeechProb ?? (() => null);
  const musicVoiceV2 = options.musicVoiceV2 ?? MUSIC_VOICE_V2;

  let noiseFloor = initialNoiseFloor;
  let backgroundSpeechLevel = BG_SPEECH_INITIAL;
  let probActive = false;
  let turnAccepted = false;
  let turnHadShortException = false;
  let recentQualified: boolean[] = [];
  let consecutiveNonQualified = 0;
  let preTurnSpeechMs = 0;
  let turnTotalSpeechMs = 0;
  let lastQualifiedSpeechAtMs = 0;
  let prevNowMs: number | null = null;
  let lastDebugLogAtMs = -Infinity;
  let preRollEntries: Array<{ frame: Float32Array; durationMs: number }> = [];
  let preRollDurationMs = 0;
  let debugHistory: SpeechDecisionDiagnostics[] = [];

  let lastDiagnostics: SpeechDecisionDiagnostics = {
    speechProb: null,
    rms: 0,
    noiseFloor,
    backgroundSpeechLevel,
    requiredMargin: MARGIN_MIN_ABS_RMS,
    effectiveMargin: MARGIN_MIN_ABS_RMS,
    state: 'idle',
    rejectReason: 'low_prob',
    preTurnSpeechMs: 0,
    turnTotalSpeechMs: 0,
    voicedInWindow: 0,
    musicActive: false,
    cattechSpeaking: false,
    echoAllowed: true,
    duckGain: 1,
    musicBaselineRms: 0,
    musicWarmup: false,
    nowMs: 0,
  };

  const pushPreRoll = (frame: Float32Array, durationMs: number) => {
    if (!frame || frame.length === 0) return;
    preRollEntries.push({ frame: new Float32Array(frame), durationMs });
    preRollDurationMs += durationMs;
    while (preRollEntries.length > 1 && preRollDurationMs > PRE_ROLL_MAX_MS) {
      const removed = preRollEntries.shift();
      if (removed) {
        preRollDurationMs = Math.max(0, preRollDurationMs - removed.durationMs);
      }
    }
  };

  const clearPreRoll = () => {
    preRollEntries = [];
    preRollDurationMs = 0;
  };

  const resetWindow = () => {
    probActive = false;
    turnAccepted = false;
    turnHadShortException = false;
    recentQualified = [];
    consecutiveNonQualified = 0;
    preTurnSpeechMs = 0;
    turnTotalSpeechMs = 0;
    lastQualifiedSpeechAtMs = 0;
    clearPreRoll();
  };

  const reset = () => {
    noiseFloor = initialNoiseFloor;
    backgroundSpeechLevel = BG_SPEECH_INITIAL;
    prevNowMs = null;
    lastDebugLogAtMs = -Infinity;
    debugHistory = [];
    resetWindow();
    lastDiagnostics = {
      speechProb: null,
      rms: 0,
      noiseFloor,
      backgroundSpeechLevel,
      requiredMargin: MARGIN_MIN_ABS_RMS,
      effectiveMargin: MARGIN_MIN_ABS_RMS,
      state: 'idle',
      rejectReason: 'low_prob',
      preTurnSpeechMs: 0,
      turnTotalSpeechMs: 0,
      voicedInWindow: 0,
      musicActive: false,
      cattechSpeaking: false,
      echoAllowed: true,
      duckGain: 1,
      musicBaselineRms: 0,
      musicWarmup: false,
      nowMs: 0,
    };
    if (typeof globalThis !== 'undefined' && (globalThis as any).__voiceDebug) {
      (globalThis as any).__voiceDebug = {
        decisions: [],
        latest: lastDiagnostics,
        noiseFloor,
        backgroundSpeechLevel,
      };
    }
  };

  const processFrame = (
    frame: Float32Array,
    ctx: SpeechDecisionContext
  ): SpeechDecisionResult => {
    const nowMs = Number.isFinite(ctx.nowMs) ? ctx.nowMs : 0;
    const frameDurationMs =
      typeof ctx.frameDurationMs === 'number' && ctx.frameDurationMs > 0
        ? ctx.frameDurationMs
        : ((frame?.length || SILERO_FRAME_SAMPLES) / sampleRate) * 1000;
    const dtMs = prevNowMs !== null ? Math.max(0, nowMs - prevNowMs) : frameDurationMs;
    prevNowMs = nowMs;

    const frameRms =
      typeof ctx.rms === 'number' && Number.isFinite(ctx.rms) && ctx.rms >= 0
        ? ctx.rms
        : computeRms(frame);

    const rawProb = getSpeechProb(frame, ctx);
    const speechProb =
      typeof rawProb === 'number' && Number.isFinite(rawProb)
        ? Math.max(0, Math.min(1, rawProb))
        : null;

    const musicV2Active = Boolean(ctx.musicActive && musicVoiceV2);
    const safeDuckGain =
      typeof ctx.duckGain === 'number' && Number.isFinite(ctx.duckGain)
        ? Math.max(0, Math.min(1, ctx.duckGain))
        : 1;
    const safeMusicBaseline =
      typeof ctx.musicBaselineRms === 'number' &&
      Number.isFinite(ctx.musicBaselineRms) &&
      ctx.musicBaselineRms >= 0
        ? ctx.musicBaselineRms
        : 0;
    const inMusicWarmup = musicV2Active && Boolean(ctx.musicWarmup);

    // 1. Decay backgroundSpeechLevel over ~6s when no new background speech refreshes it.
    if (dtMs > 0 && backgroundSpeechLevel > 0) {
      backgroundSpeechLevel *= Math.exp(-dtMs / BG_SPEECH_DECAY_TAU_MS);
      if (backgroundSpeechLevel < 1e-6) backgroundSpeechLevel = 0;
    }

    // 2. Neural probability hysteresis (or fallback when model unavailable).
    const onsetProbThreshold = musicV2Active
      ? ctx.cattechSpeaking
        ? PROB_ONSET_GATED
        : safeDuckGain < 0.5
          ? PROB_ONSET_MUSIC_DUCKED
          : PROB_ONSET_MUSIC_UNDUCKED
      : ctx.musicActive || ctx.cattechSpeaking
        ? PROB_ONSET_GATED
        : PROB_ONSET_NORMAL;

    let isModelSpeech = false;
    if (speechProb !== null) {
      if (probActive) {
        probActive = speechProb >= PROB_SUSTAIN;
      } else {
        probActive = speechProb >= onsetProbThreshold;
      }
      isModelSpeech = probActive;
    } else {
      const baseFallbackOk =
        ctx.fallbackVoiceDetected !== undefined
          ? Boolean(ctx.fallbackVoiceDetected)
          : frameRms >= MARGIN_MIN_ABS_RMS;
      // Rule (e): old spectrum rules can only add extra rejection when neural prob is unavailable.
      isModelSpeech = baseFallbackOk && !Boolean(ctx.fallbackNonVoiceSpectrum);
      probActive = isModelSpeech;
    }

    // 3. Foreground margin calculation (Rule d).
    if (musicV2Active && noiseFloor > MUSIC_NOISE_FLOOR_MAX) {
      noiseFloor = MUSIC_NOISE_FLOOR_MAX;
    }

    const staticMargin = Math.max(
      MARGIN_MIN_ABS_RMS,
      MARGIN_NOISE_FLOOR_MULT * noiseFloor
    );
    const baseMargin = Math.max(
      staticMargin,
      MARGIN_BG_SPEECH_MULT * backgroundSpeechLevel
    );
    const requiredMargin = musicV2Active
      ? Math.max(
          MUSIC_MIN_ABS_RMS,
          MUSIC_BASELINE_MULT * safeMusicBaseline * safeDuckGain
        )
      : ctx.musicActive
        ? baseMargin * MARGIN_MUSIC_MULT
        : baseMargin;
    const baseEffectiveMargin = turnAccepted ? baseMargin * MARGIN_HYSTERESIS_RATIO : baseMargin;
    const effectiveMargin = turnAccepted
      ? requiredMargin * MARGIN_HYSTERESIS_RATIO
      : requiredMargin;

    const passesMargin = frameRms >= effectiveMargin;

    // 4. Update adaptive noiseFloor when model says non-speech (< 0.3), ignoring loud transients.
    //    In music mode (v2), skip upward updates and never let noiseFloor exceed 0.012.
    if (
      (speechProb !== null && speechProb < NOISE_FLOOR_PROB_CUTOFF) ||
      (speechProb === null && !isModelSpeech)
    ) {
      if (!turnAccepted && frameRms <= noiseFloor * 6) {
        if (musicV2Active) {
          if (frameRms < noiseFloor) {
            const nextFloor =
              noiseFloor * (1 - NOISE_FLOOR_ALPHA_DOWN) +
              frameRms * NOISE_FLOOR_ALPHA_DOWN;
            noiseFloor = Math.max(
              NOISE_FLOOR_MIN,
              Math.min(MUSIC_NOISE_FLOOR_MAX, nextFloor)
            );
          } else {
            noiseFloor = Math.min(MUSIC_NOISE_FLOOR_MAX, noiseFloor);
          }
        } else {
          const alpha = frameRms < noiseFloor ? NOISE_FLOOR_ALPHA_DOWN : NOISE_FLOOR_ALPHA_UP;
          const nextFloor = noiseFloor * (1 - alpha) + frameRms * alpha;
          noiseFloor = Math.max(NOISE_FLOOR_MIN, Math.min(NOISE_FLOOR_MAX, nextFloor));
        }
      }
    }

    // 5. Echo-coupling check from voiceGate.ts when Cattech speaks or music plays (Rule f).
    const gatedMode = Boolean(ctx.cattechSpeaking || ctx.musicActive);
    const echoAllowed = gatedMode ? ctx.echoAllowed !== false : true;

    // 6. Update backgroundSpeechLevel only from steady low-level background speech
    //    (below staticMargin or within 1.25x of current backgroundSpeechLevel) so normal/louder
    //    foreground speech cannot trigger a self-amplifying 2.2x lockout ratchet.
    if (
      !musicV2Active &&
      !turnAccepted &&
      isModelSpeech &&
      echoAllowed &&
      !passesMargin &&
      (frameRms < staticMargin || frameRms <= backgroundSpeechLevel * 1.25)
    ) {
      const alpha = frameRms > backgroundSpeechLevel ? BG_SPEECH_ATTACK_ALPHA : 0.15;
      const nextBg = backgroundSpeechLevel * (1 - alpha) + frameRms * alpha;
      backgroundSpeechLevel = Math.min(BG_SPEECH_MAX, Math.max(0, nextBg));
    }

    // 7. Determine frame qualification & reject reason.
    let frameQualified = false;
    let frameRejectReason: SpeechRejectReason = 'accepted';
    if (inMusicWarmup && !turnAccepted) {
      frameRejectReason = 'music_strict';
    } else if (!isModelSpeech) {
      frameRejectReason = 'low_prob';
    } else if (!echoAllowed) {
      frameRejectReason = 'echo';
    } else if (!passesMargin) {
      frameRejectReason =
        musicV2Active || (ctx.musicActive && frameRms >= baseEffectiveMargin)
          ? 'music_strict'
          : 'below_margin';
    } else {
      frameQualified = true;
    }

    const questionAskedRecently =
      typeof ctx.questionAskedAtMs === 'number' &&
      Number.isFinite(ctx.questionAskedAtMs) &&
      nowMs >= ctx.questionAskedAtMs &&
      nowMs - ctx.questionAskedAtMs <= QUESTION_EXCEPTION_WINDOW_MS;
    const hasShortTurnException = Boolean(ctx.cattechSpeaking || questionAskedRecently);
    if (hasShortTurnException) {
      turnHadShortException = true;
    }

    let justAcceptedTurn = false;
    let justEndedTurn = false;
    let isRealTurn = false;
    let preRollFrames: Float32Array[] = [];
    let finalReason: SpeechRejectReason = frameRejectReason;

    if (!turnAccepted) {
      if (echoAllowed) {
        pushPreRoll(frame, frameDurationMs);
      }

      recentQualified.push(frameQualified);
      if (recentQualified.length > TURN_START_WINDOW_FRAMES) {
        recentQualified.shift();
      }

      if (frameQualified) {
        consecutiveNonQualified = 0;
        preTurnSpeechMs += frameDurationMs;
      } else {
        consecutiveNonQualified++;
        if (consecutiveNonQualified >= PRE_TURN_SILENCE_RESET_FRAMES) {
          preTurnSpeechMs = 0;
          turnHadShortException = hasShortTurnException;
        }
      }

      let voicedInWindow = 0;
      for (let i = 0; i < recentQualified.length; i++) {
        if (recentQualified[i]) voicedInWindow++;
      }

      const startMinFrames = hasShortTurnException
        ? SHORT_EXCEPTION_MIN_VOICED_FRAMES
        : TURN_START_MIN_VOICED_FRAMES;
      const startMinMs = hasShortTurnException
        ? SHORT_EXCEPTION_MIN_SPEECH_MS
        : TURN_START_MIN_SPEECH_MS;

      if (inMusicWarmup) {
        preTurnSpeechMs = 0;
        consecutiveNonQualified = 0;
        finalReason = 'music_strict';
      } else if (
        frameQualified &&
        voicedInWindow >= startMinFrames &&
        preTurnSpeechMs >= startMinMs
      ) {
        turnAccepted = true;
        justAcceptedTurn = true;
        turnTotalSpeechMs = preTurnSpeechMs;
        lastQualifiedSpeechAtMs = nowMs;
        turnHadShortException = hasShortTurnException;
        preRollFrames = preRollEntries.map((entry) => entry.frame);
        clearPreRoll();
        finalReason = 'accepted';
      } else if (frameQualified) {
        finalReason = 'too_short';
      }
    } else {
      recentQualified.push(frameQualified);
      if (recentQualified.length > TURN_START_WINDOW_FRAMES) {
        recentQualified.shift();
      }

      if (frameQualified) {
        turnTotalSpeechMs += frameDurationMs;
        lastQualifiedSpeechAtMs = nowMs;
        finalReason = 'accepted';
      } else if (nowMs - lastQualifiedSpeechAtMs < hangoverMs) {
        finalReason = 'accepted';
      } else {
        justEndedTurn = true;
        const requiredRealMs = turnHadShortException
          ? SHORT_TURN_EXCEPTION_MS
          : MIN_REAL_TURN_MS;
        isRealTurn = turnTotalSpeechMs >= requiredRealMs;
        resetWindow();
        finalReason = frameRejectReason === 'accepted' ? 'low_prob' : frameRejectReason;
      }
    }

    const passed = turnAccepted;
    const state: SpeechDecisionState = turnAccepted
      ? frameQualified
        ? 'speaking'
        : 'hangover'
      : preTurnSpeechMs > 0
        ? 'pre_roll'
        : 'idle';

    let voicedInWindowCount = 0;
    for (let i = 0; i < recentQualified.length; i++) {
      if (recentQualified[i]) voicedInWindowCount++;
    }

    const diagnostics: SpeechDecisionDiagnostics = {
      speechProb,
      rms: frameRms,
      noiseFloor,
      backgroundSpeechLevel,
      requiredMargin,
      effectiveMargin,
      state,
      rejectReason: finalReason,
      preTurnSpeechMs,
      turnTotalSpeechMs,
      voicedInWindow: voicedInWindowCount,
      musicActive: Boolean(ctx.musicActive),
      cattechSpeaking: Boolean(ctx.cattechSpeaking),
      echoAllowed,
      duckGain: safeDuckGain,
      musicBaselineRms: safeMusicBaseline,
      musicWarmup: inMusicWarmup,
      nowMs,
    };
    lastDiagnostics = diagnostics;

    debugHistory.push(diagnostics);
    if (debugHistory.length > VOICE_DEBUG_HISTORY_LIMIT) {
      debugHistory.shift();
    }
    if (typeof globalThis !== 'undefined') {
      (globalThis as any).__voiceDebug = {
        decisions: [...debugHistory],
        latest: diagnostics,
        noiseFloor,
        backgroundSpeechLevel,
        duckGain: safeDuckGain,
        musicBaselineRms: safeMusicBaseline,
        musicWarmup: inMusicWarmup,
      };
    }

    if (
      isVoiceDebugEnabled(options.debug) &&
      nowMs - lastDebugLogAtMs >= VOICE_DEBUG_LOG_INTERVAL_MS
    ) {
      lastDebugLogAtMs = nowMs;
      console.log('[voiceDebug]', {
        speechProb,
        rms: Number(frameRms.toFixed(5)),
        noiseFloor: Number(noiseFloor.toFixed(5)),
        backgroundSpeechLevel: Number(backgroundSpeechLevel.toFixed(5)),
        requiredMargin: Number(requiredMargin.toFixed(5)),
        duckGain: Number(safeDuckGain.toFixed(3)),
        musicBaselineRms: Number(safeMusicBaseline.toFixed(5)),
        musicWarmup: inMusicWarmup,
        state,
        rejectReason: finalReason,
      });
    }

    return {
      speechProb,
      isSpeech: frameQualified,
      passed,
      reason: finalReason,
      justAcceptedTurn,
      justEndedTurn,
      isRealTurn,
      preRollFrames,
      diagnostics,
    };
  };

  return {
    processFrame,
    getDiagnostics: () => ({ ...lastDiagnostics }),
    resetWindow,
    reset,
  };
}
