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

function createHarmonicToneFrame(
  fundamentalHz: number,
  amplitude: number,
  phaseOffsetSamples = 0
): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  const harmonics: Array<[number, number]> = [
    [fundamentalHz, 0.35],
    [fundamentalHz * 2, 0.50],
    [fundamentalHz * 3, 0.60],
    [fundamentalHz * 4, 0.50],
    [fundamentalHz * 5, 0.40],
    [fundamentalHz * 6, 0.35],
    [fundamentalHz * 8, 0.25],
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

function createHarmonic150HzSpeechFrame(
  amplitude: number,
  phaseOffsetSamples = 0
): Float32Array {
  return createHarmonicToneFrame(150, amplitude, phaseOffsetSamples);
}

function createHighCrestImpulseFrame(rmsTarget: number): Float32Array {
  const frame = new Float32Array(FRAME_SAMPLES);
  // Short clap-like burst concentrated in 10 samples -> crest factor ~ sqrt(800 / 10) ~ 8.9 > 6
  const burstLen = 8;
  const amp = rmsTarget * Math.sqrt(FRAME_SAMPLES / burstLen);
  for (let i = 0; i < burstLen; i++) {
    frame[100 + i] = amp * (i % 2 === 0 ? 1 : -1);
  }
  const mean = frame.reduce((a, b) => a + b, 0) / frame.length;
  for (let i = 0; i < frame.length; i++) {
    frame[i] -= mean;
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

test('steady low-level noise never passes voice gate', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let frameIdx = 0; frameIdx < 40; frameIdx++) {
    const lowNoise = createSyntheticNoiseFrame(0.005, 4242 + frameIdx * 3571);
    const res = gate.process(lowNoise, 0, false);
    assert.equal(res.voiced, false, `low noise frame ${frameIdx} should not be voiced`);
    assert.equal(res.passed, false, `low noise frame ${frameIdx} should not pass`);
  }
});

test('high crest factor impulsive spikes (> 6) are rejected even at loud RMS', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let i = 0; i < 6; i++) {
    const spike = createHighCrestImpulseFrame(0.05);
    const res = gate.process(spike, 0, false);
    assert.ok(gate.getDiagnostics().crestFactor > 6);
    assert.equal(res.voiced, false);
    assert.equal(res.passed, false);
  }
});

test('decaying 120 Hz thud sequence (loud first frame then rapid >60% decay) resets window and must not pass', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // Typical desk thud: loud low-mid onset, then rapidly decaying frames (>60% drop per frame)
  const thudRmsSequence = [0.24, 0.08, 0.025, 0.009, 0.004];
  thudRmsSequence.forEach((amp, idx) => {
    const thudFrame = createHarmonicToneFrame(120, amp, idx * FRAME_SAMPLES);
    const res = gate.process(thudFrame, 0, false);
    assert.equal(res.passed, false, `decaying thud frame ${idx} (amp=${amp}) must not pass`);
  });
});

test('decaying 150 Hz low-harmonic thud with almost no energy above 500 Hz must not pass', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });
  const createLowThudFrame = (amp: number, phaseOffsetSamples: number): Float32Array => {
    const frame = new Float32Array(FRAME_SAMPLES);
    let sumSq = 0;
    for (let i = 0; i < frame.length; i++) {
      const t = (i + phaseOffsetSamples) / SAMPLE_RATE;
      // Only 150 Hz and 300 Hz (< 500 Hz), virtually zero > 500 Hz energy
      const val =
        0.85 * Math.sin(2 * Math.PI * 150 * t) +
        0.15 * Math.sin(2 * Math.PI * 300 * t);
      frame[i] = val;
      sumSq += val * val;
    }
    const scale = amp / Math.sqrt(sumSq / frame.length);
    for (let i = 0; i < frame.length; i++) frame[i] *= scale;
    return frame;
  };

  // Decaying low-harmonic thud (even if tail stays > 40% but < 60%)
  const amps = [0.22, 0.11, 0.08, 0.05];
  amps.forEach((amp, idx) => {
    const res = gate.process(createLowThudFrame(amp, idx * FRAME_SAMPLES), 0, false);
    assert.ok(gate.getDiagnostics().midBandRatio < 0.12);
    assert.equal(res.voiced, false, `low-harmonic thud frame ${idx} must not be voiced`);
    assert.equal(res.passed, false, `low-harmonic thud frame ${idx} must not pass`);
  });
});

test('4-frame envelope check rejects voiced-harmonic thud falling below 60% of first voiced rms on all later frames', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });
  // 50% decay (0.20 -> 0.10 -> 0.08 -> 0.07): avoids >60% single-frame impulse rule, caught by 4-frame <60% envelope check
  const amps = [0.20, 0.10, 0.08, 0.07];
  const results = amps.map((amp, idx) =>
    gate.process(createHarmonic150HzSpeechFrame(amp, idx * FRAME_SAMPLES), 0, false)
  );
  assert.equal(results[0].passed, false);
  assert.equal(results[1].voiced, false);
  assert.equal(results[2].voiced, false);
  assert.equal(results[3].voiced, false);
  assert.ok(results.every(r => !r.passed), 'decaying 4-frame thud must not pass');
});

test('150 Hz harmonic tone passes in normal mode (3 of 6) and resets after 1200 ms silence', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let i = 0; i < 5; i++) {
    const ambient = createSyntheticNoiseFrame(0.004, 500 + i * 131);
    const r = gate.process(ambient, 0, false);
    assert.equal(r.passed, false);
  }

  let passedAtFrame = -1;
  for (let frameIdx = 0; frameIdx < 6; frameIdx++) {
    const tone = createHarmonic150HzSpeechFrame(0.04, frameIdx * FRAME_SAMPLES);
    const res = gate.process(tone, 0, false);
    assert.equal(res.voiced, true, `harmonic tone frame ${frameIdx} should be voiced`);
    if (res.passed && passedAtFrame < 0) {
      passedAtFrame = frameIdx + 1;
    }
  }

  assert.equal(passedAtFrame, 3, 'normal mode should pass on 3rd voiced frame (3 of 6)');

  for (let i = 0; i < 23; i++) {
    const silent = new Float32Array(FRAME_SAMPLES);
    const res = gate.process(silent, 0, false);
    assert.equal(res.passed, true, `should stay passed during <1200 ms gap (step ${i})`);
  }
  const after1200Ms = gate.process(new Float32Array(FRAME_SAMPLES), 0, false);
  assert.equal(after1200Ms.passed, false, 'should reset after 1200 ms of non-voiced frames');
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

test('loud close speech passes in 3 frames only when pitch, band ratio, and crest factor also qualify', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  // Loud close harmonic voice passes on 3rd consecutive frame
  for (let i = 0; i < 3; i++) {
    const res = gate.process(createHarmonic150HzSpeechFrame(0.06, i * FRAME_SAMPLES), 0, true);
    if (i < 2) {
      assert.equal(res.passed, false);
    } else {
      assert.equal(res.passed, true, '3 consecutive speech-qualified loud frames should pass');
    }
  }
});

test('low-level 150 Hz harmonic tone does not pass while musicActive, while loud speech requires 5 of 8', () => {
  const gate = createVoiceGate({ sampleRate: SAMPLE_RATE });

  for (let i = 0; i < 20; i++) {
    const lowTone = createHarmonic150HzSpeechFrame(0.010, i * FRAME_SAMPLES);
    const res = gate.process(lowTone, 0, true);
    assert.equal(res.voiced, false, `low-level tone frame ${i} should be blocked in musicActive`);
    assert.equal(res.passed, false, `low-level tone frame ${i} must not pass in musicActive`);
  }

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

  for (let i = 0; i < 15; i++) {
    const echoFrame = createHarmonic150HzSpeechFrame(0.03, i * FRAME_SAMPLES);
    const res = gate.process(echoFrame, 0.25, false);
    assert.equal(res.voiced, false);
    assert.equal(res.passed, false);
  }
  const afterDrop = gate.getDiagnostics();
  assert.ok(afterDrop.coupling < 0.2, `expected fast downward coupling adaptation, got ${afterDrop.coupling}`);

  const beforeSpike = afterDrop.coupling;
  gate.process(createSyntheticNoiseFrame(0.12, 777), 0.25, false);
  const afterSpike = gate.getDiagnostics();
  assert.ok(
    afterSpike.coupling - beforeSpike < 0.01,
    `expected slow upward coupling growth, delta was ${afterSpike.coupling - beforeSpike}`
  );

  let bargedIn = false;
  for (let i = 0; i < 6; i++) {
    const userSpeech = createHarmonic150HzSpeechFrame(0.12, i * FRAME_SAMPLES);
    const res = gate.process(userSpeech, 0.25, false);
    if (res.passed) bargedIn = true;
  }
  assert.equal(bargedIn, true);
});
