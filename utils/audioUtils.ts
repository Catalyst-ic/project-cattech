const MAX_SINC_HALF_WIDTH = 24;
const cachedIntegerKernels = new Map<string, Float32Array>();

function getNormalizedSincKernel(
  ratio: number,
  cutoffRatio: number,
  halfWidth: number,
  phase: number
): Float32Array {
  const len = halfWidth * 2 + 1;
  const kernel = new Float32Array(len);
  let sum = 0;

  for (let k = -halfWidth; k <= halfWidth; k++) {
    const x = k - phase;
    const sincArg = 2 * cutoffRatio * x;
    const sinc =
      Math.abs(sincArg) < 1e-8 ? 1 : Math.sin(Math.PI * sincArg) / (Math.PI * sincArg);

    // Symmetric Blackman window spanning [-halfWidth, +halfWidth]
    const wPos = (k + halfWidth - phase) / (2 * halfWidth);
    let w = 0;
    if (wPos >= 0 && wPos <= 1) {
      w =
        0.42 -
        0.5 * Math.cos(2 * Math.PI * wPos) +
        0.08 * Math.cos(4 * Math.PI * wPos);
    }

    const coeff = sinc * w;
    kernel[k + halfWidth] = coeff;
    sum += coeff;
  }

  if (Math.abs(sum) > 1e-8) {
    const invSum = 1 / sum;
    for (let i = 0; i < len; i++) {
      kernel[i] *= invSum;
    }
  }
  return kernel;
}

/**
 * Downsamples audio data from a source rate to a target rate using a
 * DC-normalized Blackman-windowed sinc anti-aliasing filter so high-frequency
 * consonant detail (4–6.5 kHz) is preserved without aliasing noise > Nyquist.
 */
export function downsampleBuffer(
  buffer: Float32Array,
  inputRate: number,
  outputRate: number
): Float32Array {
  if (
    outputRate === inputRate ||
    buffer.length === 0 ||
    inputRate <= 0 ||
    outputRate <= 0 ||
    outputRate > inputRate
  ) {
    return buffer;
  }

  const sampleRateRatio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  const srcLen = buffer.length;
  const lastIdx = srcLen - 1;

  // Cutoff at 0.45 * outputRate keeps 4–6.5 kHz speech flat while attenuating >= 8 kHz aliases
  const cutoffRatio = (0.45 * outputRate) / inputRate;
  // Scale window width with ratio so transition bandwidth stays tight at 44.1 / 48 kHz
  const halfWidth = Math.min(MAX_SINC_HALF_WIDTH, Math.max(8, Math.ceil(6 * sampleRateRatio)));

  const roundedRatio = Math.round(sampleRateRatio);
  if (Math.abs(sampleRateRatio - roundedRatio) < 1e-6) {
    const key = `${inputRate}:${outputRate}:${halfWidth}`;
    let kernel = cachedIntegerKernels.get(key);
    if (!kernel) {
      kernel = getNormalizedSincKernel(roundedRatio, cutoffRatio, halfWidth, 0);
      cachedIntegerKernels.set(key, kernel);
    }

    for (let outIdx = 0; outIdx < newLength; outIdx++) {
      const center = outIdx * roundedRatio;
      let acc = 0;
      if (center >= halfWidth && center + halfWidth <= lastIdx) {
        const start = center - halfWidth;
        for (let t = 0; t < kernel.length; t++) {
          acc += buffer[start + t] * kernel[t];
        }
      } else {
        for (let k = -halfWidth; k <= halfWidth; k++) {
          let idx = center + k;
          if (idx < 0) idx = 0;
          else if (idx > lastIdx) idx = lastIdx;
          acc += buffer[idx] * kernel[k + halfWidth];
        }
      }
      result[outIdx] = acc;
    }
    return result;
  }

  // Fractional ratio path (e.g., 44.1 kHz -> 16 kHz) with continuous phase interpolation
  for (let outIdx = 0; outIdx < newLength; outIdx++) {
    const exactPos = outIdx * sampleRateRatio;
    const center = Math.floor(exactPos);
    const phase = exactPos - center;
    let acc = 0;
    let weightSum = 0;

    for (let k = -halfWidth; k <= halfWidth; k++) {
      const x = k - phase;
      const wPos = (x + halfWidth) / (2 * halfWidth);
      if (wPos < 0 || wPos > 1) continue;

      const sincArg = 2 * cutoffRatio * x;
      const sinc =
        Math.abs(sincArg) < 1e-8 ? 1 : Math.sin(Math.PI * sincArg) / (Math.PI * sincArg);
      const w =
        0.42 -
        0.5 * Math.cos(2 * Math.PI * wPos) +
        0.08 * Math.cos(4 * Math.PI * wPos);
      const coeff = sinc * w;

      let idx = center + k;
      if (idx < 0) idx = 0;
      else if (idx > lastIdx) idx = lastIdx;

      acc += buffer[idx] * coeff;
      weightSum += coeff;
    }

    result[outIdx] = Math.abs(weightSum) > 1e-8 ? acc / weightSum : 0;
  }

  return result;
}

/**
 * Converts a Float32Array of audio data to a PCM16 Blob expected by Gemini.
 */
export function float32ToPCM16(float32: Float32Array): DataView {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
  }
  return new DataView(int16.buffer);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes;
}

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Decodes raw PCM16 data into an AudioBuffer.
 */
export async function decodeAudioData(
  data: Uint8Array,
  ctx: AudioContext,
  sampleRate: number = 24000,
  numChannels: number = 1
): Promise<AudioBuffer> {
  const dataInt16 = new Int16Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 2));
  const frameCount = Math.floor(dataInt16.length / numChannels);
  const buffer = ctx.createBuffer(numChannels, frameCount, sampleRate);

  for (let channel = 0; channel < numChannels; channel++) {
    const channelData = buffer.getChannelData(channel);
    for (let i = 0; i < frameCount; i++) {
      channelData[i] = dataInt16[i * numChannels + channel] / 32768.0;
    }
  }
  return buffer;
}

export interface VoiceBandMetrics {
  voiceEnergy: number;
  lowNoiseEnergy: number;
  highNoiseEnergy: number;
  voiceDominanceRatio: number;
  speechPeakContrast: number;
  voiceBandDensity: number;
  hasSpectrumData: boolean;
}

/**
 * Analyzes FFT frequency bins to measure whether energy is concentrated in
 * sparse human speech harmonics/formants (95–3800 Hz) rather than sub-bass
 * rumble (<95 Hz), high-frequency hiss/clatter (>4200 Hz), flat fan noise,
 * or dense polyphonic music mixes.
 */
export function analyzeVoiceBand(
  freqBins: Uint8Array,
  sampleRate: number,
  fftSize: number
): VoiceBandMetrics {
  if (!freqBins || freqBins.length === 0 || sampleRate <= 0 || fftSize <= 0) {
    return {
      voiceEnergy: 0,
      lowNoiseEnergy: 0,
      highNoiseEnergy: 0,
      voiceDominanceRatio: 0,
      speechPeakContrast: 0,
      voiceBandDensity: 0,
      hasSpectrumData: false,
    };
  }

  const binHz = sampleRate / fftSize;
  let lowSum = 0;
  let lowCount = 0;
  let voiceSum = 0;
  let voiceCount = 0;
  let voicePeak = 0;
  let highSum = 0;
  let highCount = 0;
  let maxAnyBin = 0;

  for (let i = 1; i < freqBins.length; i++) {
    const val = freqBins[i];
    if (val > maxAnyBin) maxAnyBin = val;
    const freq = i * binHz;

    if (freq >= 35 && freq < 95) {
      lowSum += val;
      lowCount++;
    } else if (freq >= 95 && freq <= 3800) {
      voiceSum += val;
      voiceCount++;
      if (val > voicePeak) voicePeak = val;
    } else if (freq > 4200 && freq <= 8000) {
      highSum += val;
      highCount++;
    }
  }

  if (maxAnyBin === 0) {
    return {
      voiceEnergy: 0,
      lowNoiseEnergy: 0,
      highNoiseEnergy: 0,
      voiceDominanceRatio: 0,
      speechPeakContrast: 0,
      voiceBandDensity: 0,
      hasSpectrumData: false,
    };
  }

  let denseVoiceBins = 0;
  const denseThreshold = Math.max(12, voicePeak * 0.35);
  for (let i = 1; i < freqBins.length; i++) {
    const freq = i * binHz;
    if (freq >= 95 && freq <= 3800 && freqBins[i] >= denseThreshold) {
      denseVoiceBins++;
    }
  }

  const lowNoiseEnergy = lowCount > 0 ? lowSum / lowCount : 0;
  const voiceEnergy = voiceCount > 0 ? voiceSum / voiceCount : 0;
  const highNoiseEnergy = highCount > 0 ? highSum / highCount : 0;
  const voiceSignal = Math.max(voiceEnergy, voicePeak * 0.35);
  const voiceDominanceRatio =
    voiceSignal / (lowNoiseEnergy * 0.7 + voiceSignal + highNoiseEnergy * 0.9 + 1);
  const speechPeakContrast = voicePeak / (voiceEnergy + 1);
  const voiceBandDensity = voiceCount > 0 ? denseVoiceBins / voiceCount : 0;

  return {
    voiceEnergy: voicePeak,
    lowNoiseEnergy,
    highNoiseEnergy,
    voiceDominanceRatio,
    speechPeakContrast,
    voiceBandDensity,
    hasSpectrumData: true,
  };
}

export interface VadState {
  ambientRmsHistory: number[];
}

export function createVadState(): VadState {
  return { ambientRmsHistory: [] };
}

export function resetVadState(state: VadState): void {
  state.ambientRmsHistory = [];
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

export interface VoiceActivityInput {
  rms: number;
  noiseFloor: number;
  isCurrentlySpeaking: boolean;
  isMusicActive: boolean;
  spectrum?: VoiceBandMetrics;
  vadState?: VadState;
}

export interface VoiceActivityResult {
  isVoiceDetected: boolean;
  nextNoiseFloor: number;
  onsetThreshold: number;
  sustainThreshold: number;
}

const AMBIENT_HISTORY_MAX_FRAMES = 42; // ~1.8s at 2048/48kHz

/**
 * Adaptive two-threshold + voice-band + rolling ambient-floor VAD that rejects
 * steady room noise, fans, sub-bass rumble, key clicks, and continuous background
 * music while picking up conversational human voices cleanly.
 */
export function evaluateVoiceActivity(input: VoiceActivityInput): VoiceActivityResult {
  const { rms, noiseFloor, isCurrentlySpeaking, isMusicActive, spectrum, vadState } = input;

  let ambientP20 = noiseFloor;
  let modulationRatio = 3.0;
  let hasEnoughAmbientHistory = false;

  if (vadState) {
    vadState.ambientRmsHistory.push(rms);
    if (vadState.ambientRmsHistory.length > AMBIENT_HISTORY_MAX_FRAMES) {
      vadState.ambientRmsHistory.shift();
    }
    if (vadState.ambientRmsHistory.length >= 16) {
      hasEnoughAmbientHistory = true;
      const sorted = [...vadState.ambientRmsHistory].sort((a, b) => a - b);
      ambientP20 = percentile(sorted, 0.2);
      const ambientP80 = percentile(sorted, 0.8);
      modulationRatio = ambientP80 / Math.max(ambientP20, 0.003);
    }
  }

  let effectiveNoiseFloor = noiseFloor;
  if (hasEnoughAmbientHistory && ambientP20 > effectiveNoiseFloor) {
    const looksLikeContinuousBgAudio =
      modulationRatio < 2.7 || (ambientP20 > 0.011 && modulationRatio < 3.6);
    if (looksLikeContinuousBgAudio) {
      effectiveNoiseFloor = Math.max(effectiveNoiseFloor, effectiveNoiseFloor * 0.8 + ambientP20 * 0.2);
    }
  }

  const baseOnset = isMusicActive ? 0.035 : 0.011;
  const baseSustain = isMusicActive ? 0.022 : 0.0075;
  const hasElevatedBgFloor = effectiveNoiseFloor > 0.011;
  const onsetMultiplier = isMusicActive ? 2.4 : (hasElevatedBgFloor ? 2.05 : 1.65);
  const sustainMultiplier = isMusicActive ? 1.85 : (hasElevatedBgFloor ? 1.65 : 1.35);

  const onsetThreshold = Math.max(baseOnset, effectiveNoiseFloor * onsetMultiplier);
  const sustainThreshold = Math.max(baseSustain, effectiveNoiseFloor * sustainMultiplier);

  const hasValidSpectrum = Boolean(spectrum && spectrum.hasSpectrumData);
  const isNonVoiceNoiseSpectrum =
    hasValidSpectrum &&
    Boolean(spectrum) &&
    ((spectrum!.highNoiseEnergy > 42 && spectrum!.voiceEnergy < 30 && spectrum!.voiceDominanceRatio < 0.28) ||
      (spectrum!.lowNoiseEnergy > 50 && spectrum!.voiceEnergy < 35 && spectrum!.voiceDominanceRatio < 0.30) ||
      (spectrum!.lowNoiseEnergy > 35 && spectrum!.highNoiseEnergy > 35 && spectrum!.speechPeakContrast < 1.65) ||
      (spectrum!.voiceDominanceRatio < 0.30 && spectrum!.speechPeakContrast < 1.30));

  const passesVoiceBand = !hasValidSpectrum || !spectrum
    ? true
    : spectrum.voiceEnergy >= 5 && !isNonVoiceNoiseSpectrum;

  let isVoiceDetected = false;
  if (isCurrentlySpeaking) {
    isVoiceDetected =
      rms > sustainThreshold &&
      (!isNonVoiceNoiseSpectrum || rms > onsetThreshold * 1.25);
  } else {
    isVoiceDetected = rms > onsetThreshold && passesVoiceBand;
  }

  let nextNoiseFloor = effectiveNoiseFloor;
  if (rms < effectiveNoiseFloor) {
    nextNoiseFloor = effectiveNoiseFloor * 0.92 + rms * 0.08;
  } else if (!isCurrentlySpeaking && !isVoiceDetected && rms < 0.08) {
    nextNoiseFloor = effectiveNoiseFloor * 0.90 + rms * 0.10;
  } else if (!isVoiceDetected) {
    nextNoiseFloor = effectiveNoiseFloor * 0.999 + rms * 0.001;
  }

  return {
    isVoiceDetected,
    nextNoiseFloor: Math.max(0.004, Math.min(0.08, nextNoiseFloor)),
    onsetThreshold,
    sustainThreshold,
  };
}