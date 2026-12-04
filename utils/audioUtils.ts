/**
 * Downsamples audio data from a source rate to a target rate.
 */
export function downsampleBuffer(buffer: Float32Array, inputRate: number, outputRate: number): Float32Array {
  if (outputRate === inputRate) {
    return buffer;
  }
  const sampleRateRatio = inputRate / outputRate;
  const newLength = Math.round(buffer.length / sampleRateRatio);
  const result = new Float32Array(newLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  
  while (offsetResult < result.length) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * sampleRateRatio);
    // Simple averaging (decimation) for downsampling
    let accum = 0, count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < buffer.length; i++) {
      accum += buffer[i];
      count++;
    }
    result[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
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