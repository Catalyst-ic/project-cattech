export interface VoiceGateOptions {
  sampleRate?: number;
  initialNoiseFloor?: number;
  initialCoupling?: number;
}

export interface VoiceGateResult {
  voiced: boolean;
  passed: boolean;
}

export interface VoiceGateDiagnostics {
  voiced: boolean;
  passed: boolean;
  rms: number;
  rmsThreshold: number;
  peak: number;
  crestFactor: number;
  noiseFloor: number;
  expectedEcho: number;
  coupling: number;
  speechBandRatio: number;
  midBandRatio: number;
  spectralFlatness: number;
  pitchCorrelation: number;
}

export interface VoiceGate {
  process: (
    frame: Float32Array,
    outputLevel: number,
    musicActive: boolean,
    nowMs?: number
  ) => VoiceGateResult;
  getDiagnostics: () => VoiceGateDiagnostics;
  resetWindow: () => void;
  reset: () => void;
}

const DEFAULT_SAMPLE_RATE = 16000;
const DEFAULT_NOISE_FLOOR = 0.004;
const MIN_NOISE_FLOOR = 0.002;
const MAX_NOISE_FLOOR = 0.25;
const DEFAULT_COUPLING = 0.12;
const MIN_COUPLING = 0.02;
const MAX_COUPLING = 0.6;
const SPEECH_MIN_HZ = 100;
const MID_BAND_MIN_HZ = 500;
const SPEECH_MAX_HZ = 3400;
const TOTAL_BAND_MIN_HZ = 80;
const TOTAL_BAND_MAX_HZ = 8000;
const PITCH_MIN_HZ = 80;
const PITCH_MAX_HZ = 400;
const MAX_VOICED_CREST_FACTOR = 6;
const MIN_MID_BAND_RATIO = 0.12;
const ENVELOPE_WINDOW_FRAMES = 4;
const ENVELOPE_DECAY_RATIO = 0.6;
const PASS_HANGOVER_RESET_MS = 1200;
const DIAGNOSTIC_LOG_INTERVAL_MS = 400;

function nextPowerOfTwo(n: number): number {
  let p = 1;
  while (p < n) p <<= 1;
  return p;
}

/**
 * In-place iterative radix-2 Cooley-Tukey FFT.
 */
function fftRadix2(real: Float64Array, imag: Float64Array): void {
  const n = real.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
    if (i < j) {
      const tr = real[i];
      real[i] = real[j];
      real[j] = tr;
      const ti = imag[i];
      imag[i] = imag[j];
      imag[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const halfLen = len >> 1;
    const angle = (-2 * Math.PI) / len;
    const wStepRe = Math.cos(angle);
    const wStepIm = Math.sin(angle);

    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let j = 0; j < halfLen; j++) {
        const evenIdx = i + j;
        const oddIdx = evenIdx + halfLen;
        const oddRe = real[oddIdx] * wRe - imag[oddIdx] * wIm;
        const oddIm = real[oddIdx] * wIm + imag[oddIdx] * wRe;

        real[oddIdx] = real[evenIdx] - oddRe;
        imag[oddIdx] = imag[evenIdx] - oddIm;
        real[evenIdx] += oddRe;
        imag[evenIdx] += oddIm;

        const nextWRe = wRe * wStepRe - wIm * wStepIm;
        wIm = wRe * wStepIm + wIm * wStepRe;
        wRe = nextWRe;
      }
    }
  }
}

function computeNormalizedAutocorrelationPeak(
  centered: Float64Array,
  sampleRate: number
): number {
  const n = centered.length;
  if (n < 16 || sampleRate <= 0) return 0;

  const minLag = Math.max(1, Math.floor(sampleRate / PITCH_MAX_HZ));
  const maxLag = Math.min(n - 2, Math.ceil(sampleRate / PITCH_MIN_HZ));
  if (maxLag < minLag) return 0;

  let peak = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const overlap = n - lag;
    let num = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < overlap; i++) {
      const a = centered[i];
      const b = centered[i + lag];
      num += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    if (e0 > 1e-12 && e1 > 1e-12) {
      const r = num / Math.sqrt(e0 * e1);
      if (r > peak) {
        peak = r;
      }
    }
  }
  return peak;
}

export function createVoiceGate(options: VoiceGateOptions = {}): VoiceGate {
  const sampleRate = Math.max(8000, options.sampleRate ?? DEFAULT_SAMPLE_RATE);
  const initialNoiseFloor = Math.max(
    MIN_NOISE_FLOOR,
    options.initialNoiseFloor ?? DEFAULT_NOISE_FLOOR
  );
  const initialCoupling = Math.max(
    MIN_COUPLING,
    Math.min(MAX_COUPLING, options.initialCoupling ?? DEFAULT_COUPLING)
  );

  let noiseFloor = initialNoiseFloor;
  let coupling = initialCoupling;
  let passed = false;
  let recentVoiced: boolean[] = [];
  let recentEnvelope: Array<{ rms: number; candidateVoiced: boolean }> = [];
  let consecutiveQualifiedLoudFrames = 0;
  let lastVoicedAtMs: number | null = null;
  let prevRms = 0;
  let prevLoudOnset = false;
  let virtualTimeMs = 0;
  let lastDiagnosticLogAtMs = -Infinity;

  let lastDiagnostics: VoiceGateDiagnostics = {
    voiced: false,
    passed: false,
    rms: 0,
    rmsThreshold: initialNoiseFloor * 2,
    peak: 0,
    crestFactor: 0,
    noiseFloor,
    expectedEcho: 0,
    coupling,
    speechBandRatio: 0,
    midBandRatio: 0,
    spectralFlatness: 1,
    pitchCorrelation: 0,
  };

  const resetWindow = () => {
    passed = false;
    recentVoiced = [];
    recentEnvelope = [];
    consecutiveQualifiedLoudFrames = 0;
    lastVoicedAtMs = null;
  };

  const reset = () => {
    noiseFloor = initialNoiseFloor;
    coupling = initialCoupling;
    prevRms = 0;
    prevLoudOnset = false;
    virtualTimeMs = 0;
    lastDiagnosticLogAtMs = -Infinity;
    resetWindow();
    lastDiagnostics = {
      voiced: false,
      passed: false,
      rms: 0,
      rmsThreshold: initialNoiseFloor * 2,
      peak: 0,
      crestFactor: 0,
      noiseFloor,
      expectedEcho: 0,
      coupling,
      speechBandRatio: 0,
      midBandRatio: 0,
      spectralFlatness: 1,
      pitchCorrelation: 0,
    };
  };

  const process = (
    frame: Float32Array,
    outputLevel: number,
    musicActive: boolean,
    nowMs?: number
  ): VoiceGateResult => {
    const n = frame.length;
    const frameMs = n > 0 ? (n / sampleRate) * 1000 : 50;
    virtualTimeMs += frameMs;
    const currentMs =
      typeof nowMs === 'number' && Number.isFinite(nowMs) ? nowMs : virtualTimeMs;

    const safeOutputLevel = Math.max(0, Number.isFinite(outputLevel) ? outputLevel : 0);
    const expectedEcho = safeOutputLevel * coupling;
    const rmsThreshold = musicActive
      ? Math.max(noiseFloor * 3.5, expectedEcho * 2.2)
      : Math.max(noiseFloor * 2, expectedEcho * 1.5);

    if (n === 0) {
      recentVoiced.push(false);
      if (recentVoiced.length > 8) recentVoiced.shift();
      consecutiveQualifiedLoudFrames = 0;
      prevRms = 0;
      prevLoudOnset = false;
      if (passed && lastVoicedAtMs !== null && currentMs - lastVoicedAtMs >= PASS_HANGOVER_RESET_MS) {
        resetWindow();
      }
      return { voiced: false, passed };
    }

    let mean = 0;
    for (let i = 0; i < n; i++) {
      mean += frame[i];
    }
    mean /= n;

    const centered = new Float64Array(n);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < n; i++) {
      const v = frame[i] - mean;
      centered[i] = v;
      sumSq += v * v;
      const absV = Math.abs(v);
      if (absV > peak) peak = absV;
    }
    const rms = Math.sqrt(sumSq / n);
    const crestFactor = rms > 1e-8 ? peak / rms : 0;

    const isImpulseDecay =
      prevLoudOnset && prevRms > 1e-5 && rms < prevRms * 0.4;

    const isSpeakingOrMusic = safeOutputLevel > 0.01 || musicActive;
    const shouldInspectDiagnostics = isSpeakingOrMusic && rms > noiseFloor * 1.5;

    let speechBandRatio = 0;
    let midBandRatio = 0;
    let spectralFlatness = 1;
    let pitchCorrelation = 0;
    let candidateVoiced = false;
    let voiced = false;

    if (rms > 1e-5 && (rms >= rmsThreshold || shouldInspectDiagnostics)) {
      const fftSize = Math.min(2048, Math.max(1024, nextPowerOfTwo(n)));
      const real = new Float64Array(fftSize);
      const imag = new Float64Array(fftSize);
      const winLen = Math.min(n, fftSize);
      const denom = Math.max(1, winLen - 1);
      for (let i = 0; i < winLen; i++) {
        const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / denom));
        real[i] = centered[i] * hann;
      }

      fftRadix2(real, imag);

      const binHz = sampleRate / fftSize;
      const halfBins = fftSize >> 1;
      let totalBandEnergy = 0;
      let speechEnergy = 0;
      let midBandEnergy = 0;
      let speechBinCount = 0;
      let speechLogSum = 0;
      const eps = 1e-18;

      for (let k = 1; k < halfBins; k++) {
        const freq = k * binHz;
        if (freq < TOTAL_BAND_MIN_HZ || freq > TOTAL_BAND_MAX_HZ) {
          continue;
        }
        const power = real[k] * real[k] + imag[k] * imag[k];
        totalBandEnergy += power;
        if (freq >= SPEECH_MIN_HZ && freq <= SPEECH_MAX_HZ) {
          speechEnergy += power;
          speechBinCount++;
          speechLogSum += Math.log(power + eps);
          if (freq >= MID_BAND_MIN_HZ) {
            midBandEnergy += power;
          }
        }
      }

      speechBandRatio = totalBandEnergy > 0 ? speechEnergy / totalBandEnergy : 0;
      midBandRatio = speechEnergy > 0 ? midBandEnergy / speechEnergy : 0;
      if (speechBinCount > 0 && speechEnergy > 0) {
        const geomMean = Math.exp(speechLogSum / speechBinCount);
        const arithMean = speechEnergy / speechBinCount;
        spectralFlatness = Math.min(1, geomMean / (arithMean + eps));
      }

      if (
        (speechBandRatio >= 0.5 &&
          midBandRatio >= MIN_MID_BAND_RATIO &&
          crestFactor <= MAX_VOICED_CREST_FACTOR) ||
        shouldInspectDiagnostics
      ) {
        pitchCorrelation = computeNormalizedAutocorrelationPeak(centered, sampleRate);
      }

      if (
        !isImpulseDecay &&
        rms >= rmsThreshold &&
        crestFactor > 0 &&
        crestFactor <= MAX_VOICED_CREST_FACTOR &&
        speechBandRatio >= 0.5 &&
        midBandRatio >= MIN_MID_BAND_RATIO &&
        spectralFlatness <= 0.5 &&
        pitchCorrelation >= 0.3
      ) {
        candidateVoiced = true;
      }
    }

    recentEnvelope.push({ rms, candidateVoiced });
    if (recentEnvelope.length > ENVELOPE_WINDOW_FRAMES) {
      recentEnvelope.shift();
    }

    let envelopeRejected = false;
    const firstVoicedIdx = recentEnvelope.findIndex((entry) => entry.candidateVoiced);
    if (firstVoicedIdx >= 0 && firstVoicedIdx < recentEnvelope.length - 1) {
      const peakVoicedRms = recentEnvelope[firstVoicedIdx].rms;
      const isPeakHighest = recentEnvelope.every(
        (entry, idx) => idx === firstVoicedIdx || entry.rms <= peakVoicedRms
      );
      if (isPeakHighest) {
        let allLaterDecayed = true;
        for (let idx = firstVoicedIdx + 1; idx < recentEnvelope.length; idx++) {
          if (recentEnvelope[idx].rms >= peakVoicedRms * ENVELOPE_DECAY_RATIO) {
            allLaterDecayed = false;
            break;
          }
        }
        if (allLaterDecayed) {
          envelopeRejected = true;
        }
      }
    }

    voiced = candidateVoiced && !envelopeRejected;

    const isQualifiedLoudVoice =
      !isImpulseDecay &&
      !envelopeRejected &&
      rms > 1e-5 &&
      rms >= rmsThreshold * 3 &&
      crestFactor > 0 &&
      crestFactor <= MAX_VOICED_CREST_FACTOR &&
      speechBandRatio >= 0.5 &&
      midBandRatio >= MIN_MID_BAND_RATIO &&
      pitchCorrelation >= 0.3;

    if (isImpulseDecay) {
      resetWindow();
    } else {
      if (isQualifiedLoudVoice) {
        consecutiveQualifiedLoudFrames++;
      } else {
        consecutiveQualifiedLoudFrames = 0;
      }

      recentVoiced.push(voiced);
      if (recentVoiced.length > 8) {
        recentVoiced.shift();
      }

      if (envelopeRejected && firstVoicedIdx >= 0) {
        const laterFramesCount = recentEnvelope.length - 1 - firstVoicedIdx;
        const maxClear = Math.min(laterFramesCount, recentVoiced.length);
        for (let offset = 0; offset < maxClear; offset++) {
          recentVoiced[recentVoiced.length - 1 - offset] = false;
        }
      }

      if (voiced || consecutiveQualifiedLoudFrames >= 3) {
        lastVoicedAtMs = currentMs;
      }

      if (consecutiveQualifiedLoudFrames >= 3) {
        passed = true;
      } else if (voiced) {
        const windowSize = musicActive ? 8 : 6;
        const requiredVoiced = musicActive ? 5 : 3;
        const slice = recentVoiced.slice(-windowSize);
        let count = 0;
        for (let i = 0; i < slice.length; i++) {
          if (slice[i]) count++;
        }
        if (count >= requiredVoiced) {
          passed = true;
        }
      } else if (
        passed &&
        lastVoicedAtMs !== null &&
        currentMs - lastVoicedAtMs >= PASS_HANGOVER_RESET_MS
      ) {
        resetWindow();
      }
    }

    if (!passed && !voiced && !isQualifiedLoudVoice) {
      if (safeOutputLevel > 0.02) {
        const observedCoupling = Math.min(
          MAX_COUPLING,
          Math.max(MIN_COUPLING, rms / safeOutputLevel)
        );
        const alpha = observedCoupling < coupling ? 0.15 : 0.01;
        coupling = coupling * (1 - alpha) + observedCoupling * alpha;
      } else {
        const alpha = rms < noiseFloor ? 0.08 : 0.05;
        noiseFloor = Math.max(
          MIN_NOISE_FLOOR,
          Math.min(MAX_NOISE_FLOOR, noiseFloor * (1 - alpha) + rms * alpha)
        );
      }
    }

    prevLoudOnset = rms >= Math.max(rmsThreshold * 3, 0.05);
    prevRms = rms;

    if (
      shouldInspectDiagnostics &&
      currentMs - lastDiagnosticLogAtMs >= DIAGNOSTIC_LOG_INTERVAL_MS
    ) {
      lastDiagnosticLogAtMs = currentMs;
      console.log('[voiceGate]', {
        rms,
        rmsThreshold,
        crestFactor,
        speechBandRatio,
        midBandRatio,
        spectralFlatness,
        pitchCorrelation,
        voiced,
        passed,
        noiseFloor,
        expectedEcho,
        coupling,
      });
    }

    lastDiagnostics = {
      voiced,
      passed,
      rms,
      rmsThreshold,
      peak,
      crestFactor,
      noiseFloor,
      expectedEcho,
      coupling,
      speechBandRatio,
      midBandRatio,
      spectralFlatness,
      pitchCorrelation,
    };

    return { voiced, passed };
  };

  return {
    process,
    getDiagnostics: () => ({ ...lastDiagnostics }),
    resetWindow,
    reset,
  };
}
