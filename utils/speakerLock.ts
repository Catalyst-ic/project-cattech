export const VOICEPRINT_NUM_BANDS = 12;
export const VOICEPRINT_SAMPLE_RATE = 16000;
export const VOICEPRINT_MIN_RMS = 0.012;
export const VOICEPRINT_MIN_PITCH_CORR = 0.25;
export const VOICEPRINT_ENROLL_DURATION_MS = 2800;
export const VOICEPRINT_ENROLL_MIN_VOICED_MS = 900;
export const VOICEPRINT_DEFAULT_THRESHOLD = 0.72;
export const VOICEPRINT_STORAGE_KEY = 'cattech_speaker_voiceprint';

export interface VoiceprintFeatures {
  /** Zero-mean, unit-norm log-band energies across 80-4000 Hz. */
  bands: number[];
  /** Normalized spectral centroid [0, 1]. */
  centroid: number;
  /** Normalized 85% spectral rolloff [0, 1]. */
  rolloff: number;
  /** Normalized zero-crossing rate [0, 1]. */
  zcr: number;
  /** Normalized fundamental pitch F0 across 80-400 Hz. */
  pitchNorm: number;
  /** Autocorrelation peak strength [0, 1]. */
  pitchCorr: number;
  rms: number;
}

export interface VoiceprintProfile {
  bands: number[];
  centroid: number;
  rolloff: number;
  zcr: number;
  pitchNorm: number;
  sampleCount: number;
  voicedMs: number;
  createdAtMs: number;
}

const BAND_EDGES_HZ: readonly number[] = [
  80, 140, 210, 300, 420, 580, 790, 1060, 1410, 1870, 2480, 3250, 4000,
];

function computeRms(frame: Float32Array): number {
  if (!frame.length) return 0;
  let sum = 0;
  for (let i = 0; i < frame.length; i++) {
    sum += frame[i] * frame[i];
  }
  return Math.sqrt(sum / frame.length);
}

function estimatePitch(
  frame: Float32Array,
  sampleRate: number
): { pitchNorm: number; pitchCorr: number } {
  const n = frame.length;
  const minLag = Math.max(2, Math.floor(sampleRate / 400));
  const maxLag = Math.min(n - 2, Math.floor(sampleRate / 80));
  if (maxLag <= minLag) {
    return { pitchNorm: 0, pitchCorr: 0 };
  }

  let zeroLagEnergy = 0;
  for (let i = 0; i < n; i++) {
    zeroLagEnergy += frame[i] * frame[i];
  }
  if (zeroLagEnergy <= 1e-8) {
    return { pitchNorm: 0, pitchCorr: 0 };
  }

  let bestLag = minLag;
  let bestCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    let e1 = 0;
    let e2 = 0;
    const len = n - lag;
    for (let i = 0; i < len; i++) {
      const a = frame[i];
      const b = frame[i + lag];
      sum += a * b;
      e1 += a * a;
      e2 += b * b;
    }
    const denom = Math.sqrt(e1 * e2);
    const corr = denom > 1e-8 ? sum / denom : 0;
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  const hz = sampleRate / bestLag;
  const pitchNorm = Math.max(0, Math.min(1, (hz - 80) / (400 - 80)));
  return { pitchNorm, pitchCorr: Math.max(0, Math.min(1, bestCorr)) };
}

function normalizeBands(rawLogBands: number[]): number[] {
  const n = rawLogBands.length;
  let mean = 0;
  for (let i = 0; i < n; i++) {
    mean += rawLogBands[i];
  }
  mean /= Math.max(1, n);

  const centered = new Array<number>(n);
  let normSq = 0;
  for (let i = 0; i < n; i++) {
    const v = rawLogBands[i] - mean;
    centered[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (norm <= 1e-8) {
    return centered.fill(0);
  }
  for (let i = 0; i < n; i++) {
    centered[i] /= norm;
  }
  return centered;
}

/**
 * Computes a compact, loudness-normalized acoustic/spectral feature vector
 * using Goertzel-free direct DFT magnitudes over a Hann-windowed frame.
 */
export function extractVoiceprintFeatures(
  frame: Float32Array,
  sampleRate: number = VOICEPRINT_SAMPLE_RATE
): VoiceprintFeatures | null {
  if (!frame || frame.length < 128) return null;
  const rms = computeRms(frame);
  if (rms < 1e-5) return null;

  const n = frame.length;
  const windowSize = Math.min(n, 512);
  const offset = n - windowSize;

  // Apply Hann window and compute zero-crossing rate.
  const windowed = new Float32Array(windowSize);
  let zc = 0;
  for (let i = 0; i < windowSize; i++) {
    const s = frame[offset + i];
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
    windowed[i] = s * w;
    if (i > 0) {
      const prev = frame[offset + i - 1];
      if ((s >= 0 && prev < 0) || (s < 0 && prev >= 0)) {
        zc += 1;
      }
    }
  }
  const zcr = Math.max(0, Math.min(1, zc / (windowSize - 1)));

  // Evaluate DFT bins up to 4200 Hz (sufficient for human voice formants).
  const freqStep = sampleRate / windowSize;
  const maxBin = Math.min(Math.floor(windowSize / 2), Math.ceil(4200 / freqStep));
  const mags = new Float32Array(maxBin + 1);
  let totalEnergy = 0;
  let weightedFreqSum = 0;

  for (let k = 1; k <= maxBin; k++) {
    let re = 0;
    let im = 0;
    const angleStep = (-2 * Math.PI * k) / windowSize;
    for (let i = 0; i < windowSize; i++) {
      const angle = angleStep * i;
      const x = windowed[i];
      re += x * Math.cos(angle);
      im += x * Math.sin(angle);
    }
    const power = re * re + im * im;
    const mag = Math.sqrt(power);
    mags[k] = mag;
    const hz = k * freqStep;
    totalEnergy += mag;
    weightedFreqSum += mag * hz;
  }

  const rawLogBands = new Array<number>(VOICEPRINT_NUM_BANDS).fill(0);
  for (let b = 0; b < VOICEPRINT_NUM_BANDS; b++) {
    const lowHz = BAND_EDGES_HZ[b];
    const highHz = BAND_EDGES_HZ[b + 1];
    const lowBin = Math.max(1, Math.floor(lowHz / freqStep));
    const highBin = Math.min(maxBin, Math.max(lowBin, Math.ceil(highHz / freqStep)));
    let sum = 0;
    let count = 0;
    for (let k = lowBin; k <= highBin; k++) {
      sum += mags[k];
      count += 1;
    }
    const meanMag = count > 0 ? sum / count : 0;
    rawLogBands[b] = Math.log(meanMag + 1e-4);
  }

  const bands = normalizeBands(rawLogBands);
  const centroidHz = totalEnergy > 1e-8 ? weightedFreqSum / totalEnergy : 0;
  const centroid = Math.max(0, Math.min(1, centroidHz / 4000));

  let rolloffHz = 0;
  if (totalEnergy > 1e-8) {
    const target = totalEnergy * 0.85;
    let cumulative = 0;
    for (let k = 1; k <= maxBin; k++) {
      cumulative += mags[k];
      if (cumulative >= target) {
        rolloffHz = k * freqStep;
        break;
      }
    }
  }
  const rolloff = Math.max(0, Math.min(1, rolloffHz / 4000));

  const { pitchNorm, pitchCorr } = estimatePitch(windowed, sampleRate);

  return {
    bands,
    centroid,
    rolloff,
    zcr,
    pitchNorm,
    pitchCorr,
    rms,
  };
}

export function isValidVoiceprintProfile(input: unknown): input is VoiceprintProfile {
  if (!input || typeof input !== 'object') return false;
  const obj = input as Partial<VoiceprintProfile>;
  return (
    Array.isArray(obj.bands) &&
    obj.bands.length === VOICEPRINT_NUM_BANDS &&
    obj.bands.every((v) => typeof v === 'number' && Number.isFinite(v)) &&
    typeof obj.centroid === 'number' &&
    Number.isFinite(obj.centroid) &&
    typeof obj.rolloff === 'number' &&
    Number.isFinite(obj.rolloff) &&
    typeof obj.zcr === 'number' &&
    Number.isFinite(obj.zcr) &&
    typeof obj.pitchNorm === 'number' &&
    Number.isFinite(obj.pitchNorm) &&
    typeof obj.sampleCount === 'number' &&
    obj.sampleCount > 0
  );
}

/**
 * Computes similarity in [0, 1] between a frame feature vector and an enrolled profile.
 */
export function scoreVoiceprintSimilarity(
  features: VoiceprintFeatures,
  profile: VoiceprintProfile
): number {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < VOICEPRINT_NUM_BANDS; i++) {
    const a = features.bands[i] ?? 0;
    const b = profile.bands[i] ?? 0;
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA * normB);
  const cosine = denom > 1e-8 ? dot / denom : 0;
  const bandSim = Math.max(0, Math.min(1, (cosine + 1) * 0.5));

  const centroidSim = 1 - Math.min(1, Math.abs(features.centroid - profile.centroid) * 2.5);
  const rolloffSim = 1 - Math.min(1, Math.abs(features.rolloff - profile.rolloff) * 2.2);
  const zcrSim = 1 - Math.min(1, Math.abs(features.zcr - profile.zcr) * 3.0);
  const spectralShapeSim = (centroidSim + rolloffSim + zcrSim) / 3;

  const pitchSim = 1 - Math.min(1, Math.abs(features.pitchNorm - profile.pitchNorm) * 2.6);
  const pitchWeight = features.pitchCorr >= VOICEPRINT_MIN_PITCH_CORR ? 0.22 : 0.05;
  const bandWeight = 0.60;
  const shapeWeight = 1 - bandWeight - pitchWeight;

  const total = bandWeight * bandSim + shapeWeight * spectralShapeSim + pitchWeight * pitchSim;
  return Math.max(0, Math.min(1, total));
}

export interface VoiceprintEnrollmentProgress {
  done: boolean;
  progress: number;
  voicedMs: number;
  profile: VoiceprintProfile | null;
  error?: string;
}

export interface VoiceprintEnroller {
  pushFrame: (frame: Float32Array, durationMs: number, rms?: number) => VoiceprintEnrollmentProgress;
  finalize: (nowMs?: number) => VoiceprintProfile | null;
  getVoicedMs: () => number;
  reset: () => void;
}

export function createVoiceprintEnroller(
  options: {
    sampleRate?: number;
    durationMs?: number;
    minVoicedMs?: number;
  } = {}
): VoiceprintEnroller {
  const sampleRate = options.sampleRate ?? VOICEPRINT_SAMPLE_RATE;
  const targetDurationMs = Math.max(1000, options.durationMs ?? VOICEPRINT_ENROLL_DURATION_MS);
  const minVoicedMs = Math.max(300, options.minVoicedMs ?? VOICEPRINT_ENROLL_MIN_VOICED_MS);

  let elapsedMs = 0;
  let voicedMs = 0;
  let sampleCount = 0;
  let bandSum = new Array<number>(VOICEPRINT_NUM_BANDS).fill(0);
  let centroidSum = 0;
  let rolloffSum = 0;
  let zcrSum = 0;
  let pitchWeightSum = 0;
  let pitchWeightedNormSum = 0;

  const finalize = (nowMs: number = Date.now()): VoiceprintProfile | null => {
    if (sampleCount === 0 || voicedMs < minVoicedMs) {
      return null;
    }
    const meanBands = bandSum.map((v) => v / sampleCount);
    const normalizedBands = normalizeBands(meanBands);
    return {
      bands: normalizedBands,
      centroid: centroidSum / sampleCount,
      rolloff: rolloffSum / sampleCount,
      zcr: zcrSum / sampleCount,
      pitchNorm: pitchWeightSum > 0 ? pitchWeightedNormSum / pitchWeightSum : 0.3,
      sampleCount,
      voicedMs,
      createdAtMs: nowMs,
    };
  };

  const reset = () => {
    elapsedMs = 0;
    voicedMs = 0;
    sampleCount = 0;
    bandSum = new Array<number>(VOICEPRINT_NUM_BANDS).fill(0);
    centroidSum = 0;
    rolloffSum = 0;
    zcrSum = 0;
    pitchWeightSum = 0;
    pitchWeightedNormSum = 0;
  };

  return {
    pushFrame: (frame: Float32Array, durationMs: number, rmsOverride?: number) => {
      const safeDur = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 32;
      elapsedMs += safeDur;

      const rms = typeof rmsOverride === 'number' ? rmsOverride : computeRms(frame);
      if (rms >= VOICEPRINT_MIN_RMS) {
        const feat = extractVoiceprintFeatures(frame, sampleRate);
        if (feat && feat.pitchCorr >= VOICEPRINT_MIN_PITCH_CORR) {
          for (let i = 0; i < VOICEPRINT_NUM_BANDS; i++) {
            bandSum[i] += feat.bands[i];
          }
          centroidSum += feat.centroid;
          rolloffSum += feat.rolloff;
          zcrSum += feat.zcr;
          pitchWeightedNormSum += feat.pitchNorm * feat.pitchCorr;
          pitchWeightSum += feat.pitchCorr;
          sampleCount += 1;
          voicedMs += safeDur;
        }
      }

      const progress = Math.min(1, elapsedMs / targetDurationMs);
      if (elapsedMs >= targetDurationMs) {
        const profile = finalize();
        return {
          done: true,
          progress: 1,
          voicedMs,
          profile,
          ...(profile ? {} : { error: 'Not enough clear voice detected. Speak steadily and try again.' }),
        };
      }
      return {
        done: false,
        progress,
        voicedMs,
        profile: null,
      };
    },
    finalize,
    getVoicedMs: () => voicedMs,
    reset,
  };
}

export interface SpeakerLockEvaluation {
  allowed: boolean;
  similarity: number | null;
  reason: 'disabled' | 'unenrolled' | 'bypass' | 'matched' | 'rejected' | 'unvoiced_pass';
}

export interface SpeakerLockGate {
  setProfile: (profile: VoiceprintProfile | null) => void;
  getProfile: () => VoiceprintProfile | null;
  reset: () => void;
  resetWindow: () => void;
  evaluateFrame: (
    frame: Float32Array,
    ctx: {
      rms: number;
      enabled: boolean;
      threshold?: number;
      bypass?: boolean;
    }
  ) => SpeakerLockEvaluation;
}

/**
 * Sliding-window speaker similarity gate with hysteresis so normal unvoiced
 * consonants of the enrolled speaker pass smoothly while persistent background
 * talkers are suppressed.
 */
export function createSpeakerLockGate(sampleRate: number = VOICEPRINT_SAMPLE_RATE): SpeakerLockGate {
  let profile: VoiceprintProfile | null = null;
  let recentScores: number[] = [];
  let lockedMatch = false;
  const maxWindow = 6;

  const resetWindow = () => {
    recentScores = [];
    lockedMatch = false;
  };

  return {
    setProfile: (next: VoiceprintProfile | null) => {
      profile = next;
      resetWindow();
    },
    getProfile: () => profile,
    reset: () => {
      profile = null;
      resetWindow();
    },
    resetWindow,
    evaluateFrame: (frame, ctx) => {
      if (!ctx.enabled) {
        return { allowed: true, similarity: null, reason: 'disabled' };
      }
      if (!profile) {
        return { allowed: true, similarity: null, reason: 'unenrolled' };
      }
      if (ctx.bypass) {
        return { allowed: true, similarity: null, reason: 'bypass' };
      }
      if (ctx.rms < VOICEPRINT_MIN_RMS) {
        return { allowed: true, similarity: null, reason: 'unvoiced_pass' };
      }

      const feat = extractVoiceprintFeatures(frame, sampleRate);
      if (!feat) {
        return { allowed: true, similarity: null, reason: 'unvoiced_pass' };
      }

      const score = scoreVoiceprintSimilarity(feat, profile);
      recentScores.push(score);
      if (recentScores.length > maxWindow) {
        recentScores.shift();
      }
      let avg = 0;
      for (let i = 0; i < recentScores.length; i++) {
        avg += recentScores[i];
      }
      avg /= recentScores.length;

      const threshold =
        typeof ctx.threshold === 'number' && Number.isFinite(ctx.threshold)
          ? ctx.threshold
          : VOICEPRINT_DEFAULT_THRESHOLD;
      const effectiveThreshold = lockedMatch ? threshold - 0.08 : threshold;

      if (avg >= effectiveThreshold) {
        lockedMatch = true;
        return { allowed: true, similarity: avg, reason: 'matched' };
      }
      lockedMatch = false;
      return { allowed: false, similarity: avg, reason: 'rejected' };
    },
  };
}
