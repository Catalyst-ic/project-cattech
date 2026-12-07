export const DUCK_GAIN = 0.2;
export const DUCK_TRIGGER_FRAMES = 3; // ~96 ms at 32 ms per 512-sample frame
export const DUCK_RISE_RATIO = 1.35;
export const DUCK_MIN_RMS = 0.02;
export const DUCK_PROB = 0.5;
export const DUCK_RELEASE_MS = 700;
export const DUCK_MAX_MS_WITHOUT_TURN = 1500;
export const DUCK_COOLDOWN_MS = 3000;
export const BASELINE_TAU_MS = 3000;
export const MUSIC_WARMUP_MS = 1000;

export const BASELINE_INIT_RMS_FLOOR = 0.002;

export type MusicDuckReason =
  | 'inactive'
  | 'warmup'
  | 'idle'
  | 'triggered'
  | 'turn_active'
  | 'holding'
  | 'released'
  | 'failsafe'
  | 'cooldown';

export interface MusicDuckFrameInput {
  rms: number;
  speechProb: number | null;
  nowMs: number;
  musicActive: boolean;
  turnActive: boolean;
  ducked: boolean;
}

export interface MusicDuckResult {
  targetGain: number;
  musicBaselineRms: number;
  reason: MusicDuckReason;
  musicWarmup: boolean;
}

export interface MusicDucker {
  processFrame: (input: MusicDuckFrameInput) => MusicDuckResult;
  reset: () => void;
  getBaselineRms: () => number;
}

export function createMusicDucker(): MusicDucker {
  let musicBaselineRms = 0;
  let baselineSamples = 0;
  let musicStartedAtMs: number | null = null;
  let prevNowMs: number | null = null;
  let consecutiveTriggerFrames = 0;
  let internalDucked = false;
  let duckStartedAtMs: number | null = null;
  let lastConditionOrTurnAtMs = 0;
  let cooldownUntilMs = 0;
  let hadTurnSinceDuck = false;

  const reset = () => {
    musicBaselineRms = 0;
    baselineSamples = 0;
    musicStartedAtMs = null;
    prevNowMs = null;
    consecutiveTriggerFrames = 0;
    internalDucked = false;
    duckStartedAtMs = null;
    lastConditionOrTurnAtMs = 0;
    cooldownUntilMs = 0;
    hadTurnSinceDuck = false;
  };

  const processFrame = (input: MusicDuckFrameInput): MusicDuckResult => {
    const nowMs = Number.isFinite(input.nowMs) ? input.nowMs : 0;
    const rms =
      typeof input.rms === 'number' && Number.isFinite(input.rms) && input.rms >= 0
        ? input.rms
        : 0;
    const speechProb =
      typeof input.speechProb === 'number' && Number.isFinite(input.speechProb)
        ? Math.max(0, Math.min(1, input.speechProb))
        : null;

    if (!input.musicActive) {
      reset();
      return {
        targetGain: 1,
        musicBaselineRms: 0,
        reason: 'inactive',
        musicWarmup: false,
      };
    }

    if (musicStartedAtMs === null) {
      musicStartedAtMs = nowMs;
    }

    const dtMs = prevNowMs !== null ? Math.max(0, nowMs - prevNowMs) : 32;
    prevNowMs = nowMs;

    const currentlyDucked = Boolean(input.ducked || internalDucked);

    // Update musicBaselineRms only when not ducked and no turn is active.
    if (!currentlyDucked && !input.turnActive) {
      if (baselineSamples > 0 || rms > BASELINE_INIT_RMS_FLOOR) {
        baselineSamples += 1;
        const emaAlpha = 1 - Math.exp(-dtMs / BASELINE_TAU_MS);
        const alpha = Math.max(1 / baselineSamples, emaAlpha);
        musicBaselineRms =
          baselineSamples === 1
            ? rms
            : musicBaselineRms * (1 - alpha) + rms * alpha;
      }
    }

    const inWarmup = nowMs - musicStartedAtMs < MUSIC_WARMUP_MS;
    if (inWarmup) {
      consecutiveTriggerFrames = 0;
      internalDucked = false;
      duckStartedAtMs = null;
      hadTurnSinceDuck = false;
      return {
        targetGain: 1,
        musicBaselineRms,
        reason: 'warmup',
        musicWarmup: true,
      };
    }

    const currentDuckGain = currentlyDucked ? DUCK_GAIN : 1;
    const expectedBaseline = musicBaselineRms * currentDuckGain;
    const rmsThreshold = Math.max(DUCK_MIN_RMS, DUCK_RISE_RATIO * expectedBaseline);
    const probOk = speechProb !== null && speechProb >= DUCK_PROB;
    const frameMeetsCondition = probOk && rms >= rmsThreshold;

    if (input.turnActive) {
      hadTurnSinceDuck = true;
      lastConditionOrTurnAtMs = nowMs;
      if (!internalDucked) {
        internalDucked = true;
        duckStartedAtMs = nowMs;
      }
      consecutiveTriggerFrames = frameMeetsCondition ? consecutiveTriggerFrames + 1 : 0;
      return {
        targetGain: DUCK_GAIN,
        musicBaselineRms,
        reason: 'turn_active',
        musicWarmup: false,
      };
    }

    // Failsafe: if ducked for DUCK_MAX_MS_WITHOUT_TURN without an accepted turn,
    // release and ignore new duck triggers for DUCK_COOLDOWN_MS.
    if (
      internalDucked &&
      !hadTurnSinceDuck &&
      duckStartedAtMs !== null &&
      nowMs - duckStartedAtMs >= DUCK_MAX_MS_WITHOUT_TURN
    ) {
      internalDucked = false;
      duckStartedAtMs = null;
      consecutiveTriggerFrames = 0;
      cooldownUntilMs = nowMs + DUCK_COOLDOWN_MS;
      return {
        targetGain: 1,
        musicBaselineRms,
        reason: 'failsafe',
        musicWarmup: false,
      };
    }

    const inCooldown = nowMs < cooldownUntilMs;

    if (!inCooldown && frameMeetsCondition) {
      consecutiveTriggerFrames += 1;
    } else {
      consecutiveTriggerFrames = 0;
    }

    if (internalDucked) {
      if (frameMeetsCondition) {
        lastConditionOrTurnAtMs = nowMs;
        return {
          targetGain: DUCK_GAIN,
          musicBaselineRms,
          reason: 'holding',
          musicWarmup: false,
        };
      }
      if (nowMs - lastConditionOrTurnAtMs >= DUCK_RELEASE_MS) {
        internalDucked = false;
        duckStartedAtMs = null;
        hadTurnSinceDuck = false;
        consecutiveTriggerFrames = 0;
        return {
          targetGain: 1,
          musicBaselineRms,
          reason: 'released',
          musicWarmup: false,
        };
      }
      return {
        targetGain: DUCK_GAIN,
        musicBaselineRms,
        reason: 'holding',
        musicWarmup: false,
      };
    }

    if (inCooldown) {
      return {
        targetGain: 1,
        musicBaselineRms,
        reason: 'cooldown',
        musicWarmup: false,
      };
    }

    if (consecutiveTriggerFrames >= DUCK_TRIGGER_FRAMES) {
      internalDucked = true;
      duckStartedAtMs = nowMs;
      hadTurnSinceDuck = false;
      lastConditionOrTurnAtMs = nowMs;
      return {
        targetGain: DUCK_GAIN,
        musicBaselineRms,
        reason: 'triggered',
        musicWarmup: false,
      };
    }

    return {
      targetGain: 1,
      musicBaselineRms,
      reason: 'idle',
      musicWarmup: false,
    };
  };

  return {
    processFrame,
    reset,
    getBaselineRms: () => musicBaselineRms,
  };
}
