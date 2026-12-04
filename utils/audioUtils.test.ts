import test from "node:test";
import assert from "node:assert/strict";
import { analyzeVoiceBand, createVadState, evaluateVoiceActivity } from "./audioUtils";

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
