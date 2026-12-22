// Assistant mode voice defaults (kept completely normal/unchanged).
export const ASSISTANT_VOICE_NAME = 'Aoede';
export const ASSISTANT_VOICE_PITCH = 1.0;
export const ASSISTANT_VOICE_SPEED = 1.0;

// Tweak these to tune Pet mode's cute Emo/Looi-style voice feel.
// PET_VOICE_PITCH: pitch multiplier (1.18–1.26 ≈ +2.9 to +4.0 semitones).
// PET_VOICE_SPEED: final speaking speed multiplier (1.0–1.05 keeps words clear).
export const PET_VOICE_NAME = 'Leda';
export const PET_VOICE_PITCH = 1.20;
export const PET_VOICE_SPEED = 1.03;

export interface VoicePlaybackParams {
  voiceName: string;
  pitch: number;
  speed: number;
  usePetPreset: boolean;
}

export function getVoicePlaybackParams(personality: 'assistant' | 'pet'): VoicePlaybackParams {
  if (personality === 'pet') {
    return {
      voiceName: PET_VOICE_NAME,
      pitch: PET_VOICE_PITCH,
      speed: PET_VOICE_SPEED,
      usePetPreset: true,
    };
  }
  return {
    voiceName: ASSISTANT_VOICE_NAME,
    pitch: ASSISTANT_VOICE_PITCH,
    speed: ASSISTANT_VOICE_SPEED,
    usePetPreset: false,
  };
}

export interface StreamingTimeStretcher {
  /**
   * Time-stretches a mono PCM chunk by `stretchFactor` (>1 makes it longer, <1 shorter)
   * without changing its pitch. Returns an empty Float32Array if more samples are buffered.
   */
  process: (input: Float32Array, stretchFactor: number, sampleRate?: number) => Float32Array;
  /** Emits any remaining buffered tail samples and resets internal state. */
  flush: () => Float32Array;
  /** Drops all buffered state immediately (use on interrupt/stop/mode switch). */
  reset: () => void;
}

/**
 * Lightweight streaming WSOLA (Waveform Similarity Overlap-Add) time-scaler for speech.
 * Used with AudioBufferSourceNode.playbackRate = pitch so pitch and speed stay decoupled:
 *   stretch by (pitch / speed), then play at playbackRate = pitch => final speed = speed.
 */
export function createStreamingTimeStretcher(): StreamingTimeStretcher {
  let activeSampleRate = 24000;
  let windowSize = 768;   // 32 ms @ 24 kHz
  let overlap = 256;      // ~10.7 ms @ 24 kHz
  let synthesisHop = 512; // ~21.3 ms @ 24 kHz
  let searchRadius = 192; // 8 ms @ 24 kHz
  let fadeIn = new Float32Array(overlap);
  let fadeOut = new Float32Array(overlap);

  let inBuf = new Float32Array(0);
  let prevTail = new Float32Array(0);
  let hasPrevTail = false;
  let analysisPos = 0;

  const rebuildWindow = (sampleRate: number) => {
    activeSampleRate = sampleRate;
    const rawOverlap = Math.max(64, Math.round(sampleRate * 0.0106667));
    const rawHop = Math.max(rawOverlap * 2, Math.round(sampleRate * 0.0213333));
    overlap = rawOverlap;
    synthesisHop = rawHop;
    windowSize = synthesisHop + overlap;
    searchRadius = Math.max(32, Math.round(sampleRate * 0.008));

    fadeIn = new Float32Array(overlap);
    fadeOut = new Float32Array(overlap);
    for (let i = 0; i < overlap; i++) {
      // Raised-cosine complementary crossfade (fadeIn[i] + fadeOut[i] === 1).
      const w = 0.5 - 0.5 * Math.cos((Math.PI * i) / overlap);
      fadeIn[i] = w;
      fadeOut[i] = 1 - w;
    }
  };

  rebuildWindow(24000);

  const reset = () => {
    inBuf = new Float32Array(0);
    prevTail = new Float32Array(0);
    hasPrevTail = false;
    analysisPos = 0;
  };

  const appendInput = (chunk: Float32Array) => {
    if (chunk.length === 0) return;
    const merged = new Float32Array(inBuf.length + chunk.length);
    merged.set(inBuf, 0);
    merged.set(chunk, inBuf.length);
    inBuf = merged;
  };

  const findBestOffset = (basePos: number): number => {
    const minStart = Math.max(0, basePos - searchRadius);
    const maxStart = Math.min(inBuf.length - windowSize, basePos + searchRadius);
    if (maxStart <= minStart) return Math.max(0, Math.min(basePos, inBuf.length - windowSize));

    let refEnergy = 0;
    for (let i = 0; i < overlap; i++) {
      const s = prevTail[i];
      refEnergy += s * s;
    }
    if (refEnergy < 1e-7) {
      return Math.max(minStart, Math.min(basePos, maxStart));
    }

    let bestStart = Math.max(minStart, Math.min(basePos, maxStart));
    let bestScore = -Infinity;

    for (let cand = minStart; cand <= maxStart; cand++) {
      let dot = 0;
      let candEnergy = 0;
      for (let i = 0; i < overlap; i += 2) {
        const a = prevTail[i];
        const b = inBuf[cand + i];
        dot += a * b;
        candEnergy += b * b;
      }
      const denom = Math.sqrt(refEnergy * 0.5 * candEnergy) + 1e-7;
      const score = dot / denom;
      if (score > bestScore) {
        bestScore = score;
        bestStart = cand;
      }
    }

    return bestStart;
  };

  const process = (
    input: Float32Array,
    stretchFactor: number,
    sampleRate = activeSampleRate
  ): Float32Array => {
    const safeFactor = Math.max(0.5, Math.min(2.0, Number.isFinite(stretchFactor) ? stretchFactor : 1.0));
    if (Math.abs(safeFactor - 1.0) < 0.01) {
      reset();
      return input;
    }

    if (sampleRate > 0 && sampleRate !== activeSampleRate) {
      reset();
      rebuildWindow(sampleRate);
    }

    appendInput(input);

    const analysisHop = synthesisHop / safeFactor;
    const frames: Float32Array[] = [];

    if (!hasPrevTail) {
      if (inBuf.length < windowSize) {
        return new Float32Array(0);
      }
      const firstFrame = new Float32Array(synthesisHop);
      firstFrame.set(inBuf.subarray(0, synthesisHop), 0);
      prevTail = inBuf.slice(synthesisHop, windowSize);
      hasPrevTail = true;
      analysisPos = analysisHop;
      frames.push(firstFrame);
    }

    while (true) {
      const basePos = Math.round(analysisPos);
      if (basePos + searchRadius + windowSize > inBuf.length) {
        break;
      }
      const bestStart = findBestOffset(basePos);
      const outFrame = new Float32Array(synthesisHop);

      for (let i = 0; i < overlap; i++) {
        outFrame[i] = prevTail[i] * fadeOut[i] + inBuf[bestStart + i] * fadeIn[i];
      }
      const middleLen = synthesisHop - overlap;
      if (middleLen > 0) {
        outFrame.set(inBuf.subarray(bestStart + overlap, bestStart + synthesisHop), overlap);
      }

      prevTail = inBuf.slice(bestStart + synthesisHop, bestStart + windowSize);
      analysisPos += analysisHop;
      frames.push(outFrame);
    }

    // Trim consumed input samples so the rolling buffer stays tiny.
    const safeTrim = Math.floor(analysisPos) - searchRadius;
    if (safeTrim > 0 && safeTrim <= inBuf.length) {
      inBuf = inBuf.slice(safeTrim);
      analysisPos -= safeTrim;
    }

    if (frames.length === 0) {
      return new Float32Array(0);
    }

    const totalLen = frames.length * synthesisHop;
    const output = new Float32Array(totalLen);
    let writeOffset = 0;
    for (let i = 0; i < frames.length; i++) {
      output.set(frames[i], writeOffset);
      writeOffset += frames[i].length;
    }
    return output;
  };

  const flush = (): Float32Array => {
    if (!hasPrevTail) {
      const leftover = inBuf;
      reset();
      return leftover;
    }

    const tailLen = prevTail.length;
    const remainStart = Math.max(0, Math.min(Math.round(analysisPos), inBuf.length));
    const remain = inBuf.subarray(remainStart);

    if (remain.length === 0) {
      const out = prevTail.slice();
      reset();
      return out;
    }

    const outLen = Math.max(tailLen, remain.length);
    const out = new Float32Array(outLen);
    const xfade = Math.min(tailLen, remain.length);
    for (let i = 0; i < xfade; i++) {
      const w = i / xfade;
      out[i] = prevTail[i] * (1 - w) + remain[i] * w;
    }
    if (remain.length > xfade) {
      out.set(remain.subarray(xfade), xfade);
    } else if (tailLen > xfade) {
      out.set(prevTail.subarray(xfade), xfade);
    }

    reset();
    return out;
  };

  return { process, flush, reset };
}
