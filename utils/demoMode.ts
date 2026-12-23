export const DEMO_CONFIG_STORAGE_KEY = 'cattech_demo_audio_config';
export const DEFAULT_PTT_PRE_ROLL_MS = 400;
export const DEFAULT_SPEAKER_LOCK_THRESHOLD = 0.72;
export const MIC_HIGHPASS_HZ = 70;
export const MIC_LOWPASS_HZ = 7500;

export interface DemoAudioConfig {
  /** Browser noiseSuppression constraint. Defaults to false to avoid distorting Nepali consonants. */
  noiseSuppression: boolean;
  /** Browser AGC constraint. Defaults to true (existing behavior). */
  autoGainControl: boolean;
  /** Empty string means system default microphone. */
  selectedMicDeviceId: string;
  /** Push-to-talk Demo Mode (Spacebar / button). Defaults to false. */
  holdToTalkEnabled: boolean;
  /** Optional Live API manual VAD (activityStart/activityEnd). Defaults to false. */
  manualVadEnabled: boolean;
  /** Optional acoustic voiceprint guard during open-mic listening. Defaults to false. */
  speakerLockEnabled: boolean;
  /** Cosine/weighted similarity threshold in [0.4, 0.95]. */
  speakerLockThreshold: number;
}

export const DEFAULT_DEMO_AUDIO_CONFIG: DemoAudioConfig = {
  noiseSuppression: false,
  autoGainControl: true,
  selectedMicDeviceId: '',
  holdToTalkEnabled: false,
  manualVadEnabled: false,
  speakerLockEnabled: false,
  speakerLockThreshold: DEFAULT_SPEAKER_LOCK_THRESHOLD,
};

function parseOptionalBool(raw: string | undefined, fallback: boolean): boolean {
  if (typeof raw !== 'string') return fallback;
  const norm = raw.trim().toLowerCase();
  if (!norm) return fallback;
  if (norm === 'true' || norm === '1' || norm === 'on' || norm === 'yes') return true;
  if (norm === 'false' || norm === '0' || norm === 'off' || norm === 'no') return false;
  return fallback;
}

/**
 * Resolves initial demo audio config from optional env flags while keeping
 * existing behavior whenever flags are unset.
 */
export function resolveInitialDemoAudioConfig(
  env: Readonly<Record<string, string | undefined>> = {}
): DemoAudioConfig {
  return {
    noiseSuppression: parseOptionalBool(env.VITE_DEMO_NOISE_SUPPRESSION, false),
    autoGainControl: parseOptionalBool(env.VITE_DEMO_AUTO_GAIN_CONTROL, true),
    selectedMicDeviceId: '',
    holdToTalkEnabled: parseOptionalBool(env.VITE_DEMO_HOLD_TO_TALK, false),
    manualVadEnabled: parseOptionalBool(env.VITE_DEMO_MANUAL_VAD, false),
    speakerLockEnabled: parseOptionalBool(env.VITE_DEMO_SPEAKER_LOCK, false),
    speakerLockThreshold: DEFAULT_SPEAKER_LOCK_THRESHOLD,
  };
}

/**
 * Merges a persisted config fragment safely over defaults.
 */
export function sanitizeDemoAudioConfig(
  input: unknown,
  fallback: DemoAudioConfig = DEFAULT_DEMO_AUDIO_CONFIG
): DemoAudioConfig {
  if (!input || typeof input !== 'object') {
    return { ...fallback };
  }
  const obj = input as Record<string, unknown>;
  const threshold =
    typeof obj.speakerLockThreshold === 'number' && Number.isFinite(obj.speakerLockThreshold)
      ? Math.max(0.4, Math.min(0.95, obj.speakerLockThreshold))
      : fallback.speakerLockThreshold;

  return {
    noiseSuppression:
      typeof obj.noiseSuppression === 'boolean' ? obj.noiseSuppression : fallback.noiseSuppression,
    autoGainControl:
      typeof obj.autoGainControl === 'boolean' ? obj.autoGainControl : fallback.autoGainControl,
    selectedMicDeviceId:
      typeof obj.selectedMicDeviceId === 'string'
        ? obj.selectedMicDeviceId.trim()
        : fallback.selectedMicDeviceId,
    holdToTalkEnabled:
      typeof obj.holdToTalkEnabled === 'boolean'
        ? obj.holdToTalkEnabled
        : fallback.holdToTalkEnabled,
    manualVadEnabled:
      typeof obj.manualVadEnabled === 'boolean' ? obj.manualVadEnabled : fallback.manualVadEnabled,
    speakerLockEnabled:
      typeof obj.speakerLockEnabled === 'boolean'
        ? obj.speakerLockEnabled
        : fallback.speakerLockEnabled,
    speakerLockThreshold: threshold,
  };
}

/**
 * Builds getUserMedia audio constraints preserving echoCancellation, configurable noiseSuppression,
 * mono channelCount, configurable autoGainControl, and optional selected deviceId.
 */
export function buildAudioConstraints(
  config: Pick<DemoAudioConfig, 'autoGainControl' | 'selectedMicDeviceId'> &
    Partial<Pick<DemoAudioConfig, 'noiseSuppression'>>,
  includeDeviceId = true
): MediaStreamConstraints {
  const audio: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: Boolean(config.noiseSuppression),
    autoGainControl: Boolean(config.autoGainControl),
    channelCount: 1,
  };
  if (includeDeviceId && config.selectedMicDeviceId) {
    audio.deviceId = { ideal: config.selectedMicDeviceId };
  }
  return { audio };
}

/**
 * Returns true when a keyboard event originated inside a text-editable element
 * so Spacebar does not hijack typing.
 */
export function isEditableKeyboardTarget(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean; getAttribute?: (name: string) => string | null };
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  const role = el.getAttribute?.('role');
  if (role === 'textbox' || role === 'combobox' || role === 'searchbox') return true;
  return false;
}

export interface HoldToTalkPressResult {
  started: boolean;
  preRollFrames: Float32Array[];
  emitActivityStart: boolean;
}

export interface HoldToTalkReleaseResult {
  ended: boolean;
  emitActivityEnd: boolean;
  emitAudioStreamEnd: boolean;
}

export interface HoldToTalkController {
  isActive: () => boolean;
  pushIdleFrame: (frame: Float32Array, durationMs: number) => void;
  press: (useManualVad: boolean) => HoldToTalkPressResult;
  release: (useManualVad: boolean) => HoldToTalkReleaseResult;
  getPreRollDurationMs: () => number;
  reset: () => void;
}

/**
 * Pure push-to-talk state machine with pre-roll buffering so opening syllables
 * are preserved when server automatic VAD (and its prefixPaddingMs) is disabled.
 */
export function createHoldToTalkController(
  options: { preRollMaxMs?: number } = {}
): HoldToTalkController {
  const preRollMaxMs = Math.max(0, options.preRollMaxMs ?? DEFAULT_PTT_PRE_ROLL_MS);
  let active = false;
  let preRollEntries: Array<{ frame: Float32Array; durationMs: number }> = [];
  let preRollDurationMs = 0;

  const clearPreRoll = () => {
    preRollEntries = [];
    preRollDurationMs = 0;
  };

  return {
    isActive: () => active,
    pushIdleFrame: (frame: Float32Array, durationMs: number) => {
      if (active || preRollMaxMs <= 0 || !frame || frame.length === 0) return;
      const safeDur = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 32;
      preRollEntries.push({ frame: new Float32Array(frame), durationMs: safeDur });
      preRollDurationMs += safeDur;
      while (preRollEntries.length > 1 && preRollDurationMs > preRollMaxMs) {
        const dropped = preRollEntries.shift();
        if (dropped) {
          preRollDurationMs = Math.max(0, preRollDurationMs - dropped.durationMs);
        }
      }
    },
    press: (useManualVad: boolean): HoldToTalkPressResult => {
      if (active) {
        return {
          started: false,
          preRollFrames: [],
          emitActivityStart: false,
        };
      }
      active = true;
      const preRollFrames = preRollEntries.map((entry) => entry.frame);
      clearPreRoll();
      return {
        started: true,
        preRollFrames,
        emitActivityStart: Boolean(useManualVad),
      };
    },
    release: (useManualVad: boolean): HoldToTalkReleaseResult => {
      if (!active) {
        return {
          ended: false,
          emitActivityEnd: false,
          emitAudioStreamEnd: false,
        };
      }
      active = false;
      clearPreRoll();
      return {
        ended: true,
        emitActivityEnd: Boolean(useManualVad),
        emitAudioStreamEnd: !useManualVad,
      };
    },
    getPreRollDurationMs: () => preRollDurationMs,
    reset: () => {
      active = false;
      clearPreRoll();
    },
  };
}

const EMERGENCY_STOP_TRANSCRIPT_REGEX =
  /\b(?:stop|halt|freeze|emergency|cancel|abort|wait)\b|रोक्नुहोस्|रोक|बन्द|रुको|रुक\s*जाओ|बंद/i;

/**
 * Ensures robot stop commands and active-playback barge-in are never blocked
 * by Speaker Lock.
 */
export function shouldBypassSpeakerLockForSafety(params: {
  cattechSpeakingOrQueued: boolean;
  latestTranscript?: string;
  holdToTalkActive?: boolean;
}): boolean {
  if (params.holdToTalkActive) return true;
  if (params.cattechSpeakingOrQueued) return true;
  const text = (params.latestTranscript || '').trim();
  if (text && EMERGENCY_STOP_TRANSCRIPT_REGEX.test(text)) {
    return true;
  }
  return false;
}
