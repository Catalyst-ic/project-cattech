import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceGate } from './voiceGate';

const SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 800; // 50 ms at 16 kHz

function createSyntheticNoiseFrame(amplitude: number, seedStart: number): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  let s = seedStart >>> 0;
  for (let i = 0; i < frame.length; i++) {
    // Deterministic LCG pseudo-random noise in [-1, 1]
    s = (1664525 * s + 1013904223) >>> 0;
    const u = (s / 0xffffffff) * 2 - 1;
    frame[i] = u * amplitude;
  }
  return frame;
}

function createHarmonic150HzSpeechFrame(
  amplitude: number,
  phaseOffsetSamples = 0
): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  // 150 Hz pitch with strong speech-band harmonics (300–1200 Hz)
  const harmonics: Array<[number, number]> = [
    [150, 0.25],
    [300, 0.45],
    [450, 0.60],
    [600, 0.50],
    [750, 0.40],
    [900, 0.35],
    [1200, 0.25],
  ];
  let sumSq = 0;
  for (let i = 0; i < frame.length; i++) {
    const t = (i + phaseOffsetSamples) / SAMPLE_RATE;
    let val = 0;
    for (const [freq, weight] of harmonics) {
      val += weight * Math.sin(2 * Math.PI * freq * t);
    }
    frame[i] = val;
    sumSq += val * val;
  }
  const rawRms = Math.sqrt(sumSq / frame.length);
  const scale = rawRms > 0 ? amplitude / rawRms : 0;
  for (let i = 0; i < frame.length; i++) {
    frame[i] *= scale;
  }
  return frame;
}

test('synthetic noise never passes voice gate', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let frameIdx = 0; frameIdx < 30; frameIdx++) {
    const noise = createSyntheticNoiseFrame(0.06, 1000 + frameIdx * 7919);
    const res = gate.process(noise, 0, false);
    assert.equal(res.voiced, false, `noise frame ${frameIdx} should not be voiced`);
    assert.equal(res.passed, false, `noise frame ${frameIdx} should not pass`);
  }
});

test('150 Hz harmonic tone with speech-band energy passes after ~300-350 ms and resets after 800 ms silence', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // First feed 5 quiet ambient frames so noise floor settles naturally
  for (let i = 0; i < 5; i++) {
    const ambient = createSyntheticNoiseFrame(0.004, 500 + i * 131);
    const r = gate.process(ambient, 0, false);
    assert.equal(r.passed, false);
  }

  let passedAtMs = -1;
  for (let frameIdx = 0; frameIdx < 10; frameIdx++) {
    const tone = createHarmonic150HzSpeechFrame(0.05, frameIdx * FRAME_SAMPLES);
    const res = gate.process(tone, 0, false);
    assert.equal(res.voiced, true, `harmonic tone frame ${frameIdx} should be voiced`);
    if (res.passed && passedAtMs < 0) {
      passedAtMs = (frameIdx + 1) * 50;
    }
  }

  assert.ok(passedAtMs >= 300 && passedAtMs <= 400, `expected pass around 300-350 ms, got ${passedAtMs} ms`);

  // Hangover keeps passed=true until 800 ms of non-voiced frames elapse
  for (let i = 0; i < 15; i++) {
    const silent = new Float32Array(FRAME_SAMPLES);
    const res = gate.process(silent, 0, false);
    assert.equal(res.passed, true, `should stay passed during <800 ms gap (step ${i})`);
  }
  const after800Ms = gate.process(new Float32Array(FRAME_SAMPLES), 0, false);
  assert.equal(after800Ms.passed, false, 'should reset after 800 ms of non-voiced frames');
});

test('same 150 Hz harmonic tone at low level does not pass while musicActive', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // Establish a quiet floor (~0.005 RMS), then test a low-level 150 Hz tone (~0.012 RMS):
  // 0.012 >= 0.004 * 2.5 (would pass normal threshold) yet < 0.004 * 4 (blocked in music mode)
  for (let i = 0; i < 20; i++) {
    const lowTone = createHarmonic150HzSpeechFrame(0.012, i * FRAME_SAMPLES);
    const res = gate.process(lowTone, 0, true);
    assert.equal(res.voiced, false, `low-level tone frame ${i} should be blocked in musicActive`);
    assert.equal(res.passed, false, `low-level tone frame ${i} must not pass in musicActive`);
  }

  // Loud clear speech while musicActive requires 8 of 10 voiced frames (~400 ms)
  gate.reset();
  let musicPassFrame = -1;
  for (let i = 0; i < 12; i++) {
    const loudTone = createHarmonic150HzSpeechFrame(0.08, i * FRAME_SAMPLES);
    const res = gate.process(loudTone, 0, true);
    assert.equal(res.voiced, true);
    if (res.passed && musicPassFrame < 0) {
      musicPassFrame = i + 1;
    }
  }
  assert.equal(musicPassFrame, 8, 'musicActive should require 8 of last 10 voiced frames');
});

test('echo coupling estimate blocks residual speaker echo while allowing stronger user barge-in', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE, initialCoupling: 0.5 });

  // Cattech speaks (outputLevel = 0.20); mic hears residual 150 Hz echo at 0.06 RMS (< 0.20 * 0.5 * 1.8 = 0.18)
  for (let i = 0; i < 20; i++) {
    const echoFrame = createHarmonic150HzSpeechFrame(0.06, i * FRAME_SAMPLES);
    const res = gate.process(echoFrame, 0.20, false);
    assert.equal(res.voiced, false);
    assert.equal(res.passed, false);
  }

  // Learned coupling moved closer to 0.06 / 0.20 = 0.30, so expectedEcho ~ 0.06-0.07
  const diag = gate.getDiagnostics();
  assert.ok(diag.coupling < 0.4, `expected coupling to adapt below 0.4, got ${diag.coupling}`);

  // User speaks loudly over Cattech (0.20 RMS > expectedEcho * 1.8)
  let bargedIn = false;
  for (let i = 0; i < 8; i++) {
    const userSpeech = createHarmonic150HzSpeechFrame(0.20, i * FRAME_SAMPLES);
    const res = gate.process(userSpeech, 0.20, false);
    if (res.passed) bargedIn = true;
  }
  assert.equal(bargedIn, true);
});
