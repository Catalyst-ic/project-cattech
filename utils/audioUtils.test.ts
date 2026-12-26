import test from "node:test";
import assert from "node:assert/strict";
import {
  analyzeVoiceBand,
  createVadState,
  downsampleBuffer,
  evaluateVoiceActivity,
} from "./audioUtils";

function makeBins(sampleRate: number, fftSize: number, fillFn: (freqHz: number) => number): Uint8Array {
  const bins = new Uint8Array(fftSize / 2);
  const binHz = sampleRate / fftSize;
  for (let i = 0; i < bins.length; i++) {
    bins[i] = Math.max(0, Math.min(255, Math.round(fillFn(i * binHz))));
  }
  return bins;
}

test("analyzeVoiceBand distinguishes harmonic human speech from rumble, fan hiss, dense music, and broadband noise", () => {
  const sampleRate = 48000;
  const fftSize = 1024;

  // Typical conversational voice with F0 ~150Hz and formants in 450-1400Hz
  const speechBins = makeBins(sampleRate, fftSize, (hz) => {
    if (hz >= 140 && hz <= 200) return 95;
    if (hz >= 450 && hz <= 650) return 110;
    if (hz >= 1100 && hz <= 1400) return 80;
    if (hz >= 100 && hz <= 3600) return 12;
    return 5;
  });
  const speech = analyzeVoiceBand(speechBins, sampleRate, fftSize);
  assert.equal(speech.hasSpectrumData, true);
  assert.ok(speech.voiceDominanceRatio > 0.6);
  assert.ok(speech.speechPeakContrast > 2.0);
  assert.ok(speech.voiceBandDensity < 0.35);

  const fanNoiseBins = makeBins(sampleRate, fftSize, (hz) => {
    if (hz < 95) return 110;
    if (hz > 4200) return 85;
    return 72;
  });
  const fan = analyzeVoiceBand(fanNoiseBins, sampleRate, fftSize);
  assert.ok(fan.voiceDominanceRatio < 0.34);

  const clicksBins = makeBins(sampleRate, fftSize, (hz) => (hz > 4500 ? 150 : 12));
  const clicks = analyzeVoiceBand(clicksBins, sampleRate, fftSize);
  assert.ok(clicks.voiceDominanceRatio < 0.25);

  const rumbleBins = makeBins(sampleRate, fftSize, (hz) => (hz >= 35 && hz < 95 ? 170 : 15));
  const rumble = analyzeVoiceBand(rumbleBins, sampleRate, fftSize);
  assert.ok(rumble.voiceDominanceRatio < 0.25);
});

test("evaluateVoiceActivity rejects background noise while detecting soft/conversational voice and adapting to continuous background music", () => {
  const sampleRate = 48000;
  const fftSize = 1024;

  const conversationalSpeech = analyzeVoiceBand(
    makeBins(sampleRate, fftSize, (hz) => {
      if (hz >= 450 && hz <= 650) return 75;
      if (hz >= 95 && hz <= 3800) return 10;
      return 4;
    }),
    sampleRate,
    fftSize
  );

  const fanSpectrum = analyzeVoiceBand(
    makeBins(sampleRate, fftSize, (hz) => (hz < 95 ? 110 : hz > 4500 ? 85 : 70)),
    sampleRate,
    fftSize
  );

  const quietRes = evaluateVoiceActivity({
    rms: 0.011,
    noiseFloor: 0.006,
    isCurrentlySpeaking: false,
    isMusicActive: false,
    spectrum: conversationalSpeech,
  });
  assert.equal(quietRes.isVoiceDetected, false);
  assert.ok(quietRes.nextNoiseFloor > 0.006);

  const loudFanRes = evaluateVoiceActivity({
    rms: 0.045,
    noiseFloor: 0.012,
    isCurrentlySpeaking: false,
    isMusicActive: false,
    spectrum: fanSpectrum,
  });
  assert.equal(loudFanRes.isVoiceDetected, false);
  assert.ok(loudFanRes.nextNoiseFloor > 0.012);

  const softVoiceRes = evaluateVoiceActivity({
    rms: 0.013,
    noiseFloor: 0.006,
    isCurrentlySpeaking: false,
    isMusicActive: false,
    spectrum: conversationalSpeech,
  });
  assert.equal(softVoiceRes.isVoiceDetected, true);

  const softSyllable = evaluateVoiceActivity({
    rms: 0.011,
    noiseFloor: 0.007,
    isCurrentlySpeaking: true,
    isMusicActive: false,
    spectrum: conversationalSpeech,
  });
  assert.equal(softSyllable.isVoiceDetected, true);

  // Continuous background music (vocal/melody bed ~0.018-0.028) adapts ambient floor and stops triggering
  const bgMusicState = createVadState();
  let floor = 0.006;
  let speaking = false;
  for (let frame = 0; frame < 45; frame++) {
    const musicRms = 0.018 + (frame % 4) * 0.003; // 0.018 .. 0.027
    const res = evaluateVoiceActivity({
      rms: musicRms,
      noiseFloor: floor,
      isCurrentlySpeaking: speaking,
      isMusicActive: false,
      spectrum: conversationalSpeech,
      vadState: bgMusicState,
    });
    floor = res.nextNoiseFloor;
    speaking = res.isVoiceDetected;
  }
  assert.equal(speaking, false);
  assert.ok(floor > 0.014);

  // Real person speaking clearly above the background music bed still gets detected
  const voiceOverMusic = evaluateVoiceActivity({
    rms: 0.055,
    noiseFloor: floor,
    isCurrentlySpeaking: false,
    isMusicActive: false,
    spectrum: conversationalSpeech,
    vadState: bgMusicState,
  });
  assert.equal(voiceOverMusic.isVoiceDetected, true);
});

function measureRms(signal: Float32Array, trim = 32): number {
  const start = Math.min(trim, Math.floor(signal.length / 4));
  const end = Math.max(start + 1, signal.length - start);
  let sumSq = 0;
  for (let i = start; i < end; i++) {
    sumSq += signal[i] * signal[i];
  }
  return Math.sqrt(sumSq / (end - start));
}

function makeSine(sampleRate: number, length: number, freqHz: number, amp = 0.5): Float32Array {
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    out[i] = amp * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

test("downsampleBuffer preserves Nepali consonant passband, rejects aliases, and keeps DC/VAD gain stable", () => {
  // Same-rate passthrough
  const same = makeSine(16000, 512, 1000, 0.4);
  assert.equal(downsampleBuffer(same, 16000, 16000), same);

  // DC unity gain (no amplitude shift for VAD noise floor)
  const dc = new Float32Array(2048).fill(0.25);
  const dcOut = downsampleBuffer(dc, 48000, 16000);
  assert.equal(dcOut.length, Math.round(2048 / 3));
  for (let i = 0; i < dcOut.length; i++) {
    assert.ok(Math.abs(dcOut[i] - 0.25) < 1e-4, `Expected DC=0.25, got ${dcOut[i]} at ${i}`);
  }

  // 48 kHz -> 16 kHz: preserve 5 kHz & 6 kHz speech/aspirates while suppressing 10 kHz & 12 kHz aliases
  const in5k = makeSine(48000, 2048, 5000, 0.5);
  const out5k = downsampleBuffer(in5k, 48000, 16000);
  const ratio5k = measureRms(out5k) / measureRms(in5k);
  assert.ok(ratio5k > 0.92, `Expected 5 kHz passband ratio > 0.92, got ${ratio5k.toFixed(3)}`);

  const in10k = makeSine(48000, 2048, 10000, 0.5);
  const out10k = downsampleBuffer(in10k, 48000, 16000);
  const ratio10k = measureRms(out10k) / measureRms(in10k);
  assert.ok(ratio10k < 0.08, `Expected 10 kHz alias ratio < 0.08, got ${ratio10k.toFixed(3)}`);

  const in12k = makeSine(48000, 2048, 12000, 0.5);
  const out12k = downsampleBuffer(in12k, 48000, 16000);
  const ratio12k = measureRms(out12k) / measureRms(in12k);
  assert.ok(ratio12k < 0.03, `Expected 12 kHz alias ratio < 0.03, got ${ratio12k.toFixed(3)}`);

  // 44.1 kHz -> 16 kHz fractional ratio preserves 5 kHz cleanly and rejects 10 kHz aliases
  const in44_5k = makeSine(44100, 2048, 5000, 0.5);
  const out44_5k = downsampleBuffer(in44_5k, 44100, 16000);
  assert.equal(out44_5k.length, Math.round(2048 / (44100 / 16000)));
  const ratio44_5k = measureRms(out44_5k) / measureRms(in44_5k);
  assert.ok(ratio44_5k > 0.92, `Expected 44.1 kHz 5 kHz ratio > 0.92, got ${ratio44_5k.toFixed(3)}`);

  const in44_10k = makeSine(44100, 2048, 10000, 0.5);
  const out44_10k = downsampleBuffer(in44_10k, 44100, 16000);
  const ratio44_10k = measureRms(out44_10k) / measureRms(in44_10k);
  assert.ok(ratio44_10k < 0.08, `Expected 44.1 kHz 10 kHz alias ratio < 0.08, got ${ratio44_10k.toFixed(3)}`);
});
