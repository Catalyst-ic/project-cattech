import test from 'node:test';
import assert from 'node:assert/strict';
import { createVoiceGate } from './voiceGate';

const SAMPLE_RATE = 16000;
const FRAME_SAMPLES = 800; // 50 ms at 16 kHz

function createSyntheticNoiseFrame(amplitude: number, seedStart: number): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  let s = seedStart >>> 0;
  for (let i = 0; i < frame.length; i++) {
    s = (1664525 * s + 1013904223) >>> 0;
    const u = (s / 0xffffffff) * 2 - 1;
    frame[i] = u * amplitude;
  }
  const mean = frame.reduce((a, b) => a + b, 0) / frame.length;
  let sumSq = 0;
  for (let i = 0; i < frame.length; i++) {
    frame[i] -= mean;
    sumSq += frame[i] * frame[i];
  }
  const rms = Math.sqrt(sumSq / frame.length);
  const scale = rms > 0 ? amplitude / rms : 0;
  for (let i = 0; i < frame.length; i++) {
    frame[i] *= scale;
  }
  return frame;
}

function createHarmonic150HzSpeechFrame(
  amplitude: number,
  phaseOffsetSamples = 0
): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  // 150 Hz pitch with strong speech-band harmonics (150–1200 Hz inside 100–3400 Hz)
  const harmonics: Array<[number, number]> = [
    [150, 0.35],
    [300, 0.50],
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

  // Above normal rmsThreshold (0.004 * 2 = 0.008) yet below 3x loud-close bypass (0.024)
  for (let frameIdx = 0; frameIdx < 30; frameIdx++) {
    const noise = createSyntheticNoiseFrame(0.015, 1000 + frameIdx * 7919);
    const res = gate.process(noise, 0, false);
    assert.equal(res.voiced, false, `noise frame ${frameIdx} should not be voiced`);
    assert.equal(res.passed, false, `noise frame ${frameIdx} should not pass`);
  }

  // Loud ambient noise once noise floor matches environment also never passes
  const noisyRoomGate = createVoiceGate({ sampleRate: SAMPLE_RATE, initialNoiseFloor: 0.05 });
  for (let frameIdx = 0; frameIdx < 30; frameIdx++) {
    const noise = createSyntheticNoiseFrame(0.06, 2000 + frameIdx * 7919);
    const res = noisyRoomGate.process(noise, 0, false);
    assert.equal(res.voiced, false, `ambient noise frame ${frameIdx} should not be voiced`);
    assert.equal(res.passed, false, `ambient noise frame ${frameIdx} should not pass`);
  }
});

test('steady low-level noise never passes voice gate', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let frameIdx = 0; frameIdx < 40; frameIdx++) {
    const lowNoise = createSyntheticNoiseFrame(0.005, 4242 + frameIdx * 3571);
    const res = gate.process(lowNoise, 0, false);
    assert.equal(res.voiced, false, `low noise frame ${frameIdx} should not be voiced`);
    assert.equal(res.passed, false, `low noise frame ${frameIdx} should not pass`);
  }
});

test('150 Hz harmonic tone passes in normal mode (3 of 6) and resets after 800 ms silence', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let i = 0; i < 5; i++) {
    const ambient = createSyntheticNoiseFrame(0.004, 500 + i * 131);
    const r = gate.process(ambient, 0, false);
    assert.equal(r.passed, false);
  }

  let passedAtFrame = -1;
  for (let frameIdx = 0; frameIdx < 6; frameIdx++) {
    const tone = createHarmonic150HzSpeechFrame(0.05, frameIdx * FRAME_SAMPLES);
    const res = gate.process(tone, 0, false);
    assert.equal(res.voiced, true, `harmonic tone frame ${frameIdx} should be voiced`);
    if (res.passed && passedAtFrame < 0) {
      passedAtFrame = frameIdx + 1;
    }
  }

  assert.equal(passedAtFrame, 3, 'normal mode should pass on 3rd voiced frame (3 of 6)');

  for (let i = 0; i < 15; i++) {
    const silent = new Float32Array(FRAME_SAMPLES);
    const res = gate.process(silent, 0, false);
    assert.equal(res.passed, true, `should stay passed during <800 ms gap (step ${i})`);
  }
  const after800Ms = gate.process(new Float32Array(FRAME_SAMPLES), 0, false);
  assert.equal(after800Ms.passed, false, 'should reset after 800 ms of non-voiced frames');
});

test('half-voiced speech pattern (voiced, noise burst, voiced, voiced, noise, voiced) passes in normal mode', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  const pattern: Array<{ kind: 'voiced' | 'noise'; amp: number }> = [
    { kind: 'voiced', amp: 0.04 },
    { kind: 'noise', amp: 0.015 },
    { kind: 'voiced', amp: 0.04 },
    { kind: 'voiced', amp: 0.04 },
    { kind: 'noise', amp: 0.015 },
    { kind: 'voiced', amp: 0.04 },
  ];

  const results = pattern.map((step, idx) => {
    const frame =
      step.kind === 'voiced'
        ? createHarmonic150HzSpeechFrame(step.amp, idx * FRAME_SAMPLES)
        : createSyntheticNoiseFrame(step.amp, 9001 + idx * 997);
    return gate.process(frame, 0, false);
  });

  assert.equal(results[0].passed, false);
  assert.equal(results[1].passed, false);
  assert.equal(results[2].passed, false);
  assert.equal(results[3].passed, true, '3rd voiced frame out of 4 should pass (3 of last 6)');
  assert.equal(results[5].passed, true, 'should remain passed through half-voiced pattern');
});

test('loud close voice (>= 3x rms threshold for 3 consecutive frames) passes immediately regardless of spectrum', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // White noise has flat spectrum (non-voiced), but 3x normal threshold (0.004 * 2 * 3 = 0.024) triggers after 3 consecutive frames
  const r1 = gate.process(createSyntheticNoiseFrame(0.03, 111), 0, false);
  const r2 = gate.process(createSyntheticNoiseFrame(0.03, 222), 0, false);
  assert.equal(r1.passed, false);
  assert.equal(r2.passed, false);

  const r3 = gate.process(createSyntheticNoiseFrame(0.03, 333), 0, false);
  assert.equal(r3.passed, true, '3 consecutive >=3x threshold frames should pass immediately');
});

test('low-level 150 Hz harmonic tone does not pass while musicActive, while loud speech requires 5 of 8', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // Normal threshold is max(0.004 * 2 = 0.008, 0); music threshold is max(0.004 * 3.5 = 0.014, 0)
  // Tone at 0.010 RMS passes normal mode but must be rejected while musicActive
  for (let i = 0; i < 20; i++) {
    const lowTone = createHarmonic150HzSpeechFrame(0.010, i * FRAME_SAMPLES);
    const res = gate.process(lowTone, 0, true);
    assert.equal(res.voiced, false, `low-level tone frame ${i} should be blocked in musicActive`);
    assert.equal(res.passed, false, `low-level tone frame ${i} must not pass in musicActive`);
  }

  // Loud clear speech (below 3x threshold = 0.014 * 3 = 0.042, e.g. 0.025) requires 5 of last 8 voiced frames
  gate.reset();
  let musicPassFrame = -1;
  for (let i = 0; i < 10; i++) {
    const speechTone = createHarmonic150HzSpeechFrame(0.025, i * FRAME_SAMPLES);
    const res = gate.process(speechTone, 0, true);
    assert.equal(res.voiced, true);
    if (res.passed && musicPassFrame < 0) {
      musicPassFrame = i + 1;
    }
  }
  assert.equal(musicPassFrame, 5, 'musicActive should require 5 of last 8 voiced frames');
});

test('echo coupling adapts downward fast, upward slowly, and blocks residual echo while allowing user barge-in', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE, initialCoupling: 0.4 });

  // Cattech speaks (outputLevel = 0.25); residual echo = 0.03 (< 0.25 * 0.4 * 1.5 = 0.15)
  // Coupling should drop quickly toward 0.12 (downward alpha 0.15)
  for (let i = 0; i < 15; i++) {
    const echoFrame = createHarmonic150HzSpeechFrame(0.03, i * FRAME_SAMPLES);
    const res = gate.process(echoFrame, 0.25, false);
    assert.equal(res.voiced, false);
    assert.equal(res.passed, false);
  }
  const afterDrop = gate.getDiagnostics();
  assert.ok(afterDrop.coupling < 0.2, `expected fast downward coupling adaptation, got ${afterDrop.coupling}`);

  // Single non-voiced loud frame (<3x) with higher observed ratio shouldn't inflate coupling rapidly (upward alpha 0.01)
  const beforeSpike = afterDrop.coupling;
  gate.process(createSyntheticNoiseFrame(0.12, 777), 0.25, false);
  const afterSpike = gate.getDiagnostics();
  assert.ok(
    afterSpike.coupling - beforeSpike < 0.01,
    `expected slow upward coupling growth, delta was ${afterSpike.coupling - beforeSpike}`
  );

  // User speaks clearly above expectedEcho * 1.5 (3 voiced frames pass)
  let bargedIn = false;
  for (let i = 0; i < 6; i++) {
    const userSpeech = createHarmonic150HzSpeechFrame(0.12, i * FRAME_SAMPLES);
    const res = gate.process(userSpeech, 0.25, false);
    if (res.passed) bargedIn = true;
  }
  assert.equal(bargedIn, true);
});
