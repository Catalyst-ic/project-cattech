import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ASSISTANT_VOICE_NAME,
  ASSISTANT_VOICE_PITCH,
  ASSISTANT_VOICE_SPEED,
  PET_VOICE_NAME,
  PET_VOICE_PITCH,
  PET_VOICE_SPEED,
  createStreamingTimeStretcher,
  getVoicePlaybackParams,
} from './petVoice';

function countPositiveZeroCrossings(samples: Float32Array): number {
  let count = 0;
  for (let i = 1; i < samples.length; i++) {
    if (samples[i - 1] <= 0 && samples[i] > 0) count++;
  }
  return count;
}

test('Pet and Assistant voice constants match expected ranges and defaults', () => {
  assert.equal(ASSISTANT_VOICE_NAME, 'Aoede');
  assert.equal(ASSISTANT_VOICE_PITCH, 1.0);
  assert.equal(ASSISTANT_VOICE_SPEED, 1.0);

  assert.equal(PET_VOICE_NAME, 'Leda');
  assert.ok(PET_VOICE_PITCH >= 1.18 && PET_VOICE_PITCH <= 1.26);
  assert.ok(PET_VOICE_SPEED >= 1.0 && PET_VOICE_SPEED <= 1.05);

  assert.deepEqual(getVoicePlaybackParams('assistant'), {
    voiceName: 'Aoede',
    pitch: 1.0,
    speed: 1.0,
    usePetPreset: false,
  });
  assert.deepEqual(getVoicePlaybackParams('pet'), {
    voiceName: 'Leda',
    pitch: PET_VOICE_PITCH,
    speed: PET_VOICE_SPEED,
    usePetPreset: true,
  });
});

test('createStreamingTimeStretcher passes audio through unchanged when stretchFactor is 1.0', () => {
  const shifter = createStreamingTimeStretcher();
  const input = new Float32Array([0.1, -0.2, 0.3, -0.4]);
  const output = shifter.process(input, 1.0, 24000);
  assert.equal(output, input);
});

test('createStreamingTimeStretcher stretches duration accurately while preserving pitch across streaming chunks', () => {
  const sampleRate = 24000;
  const freq = 220;
  const totalSamples = sampleRate; // 1.0 s sine wave
  const input = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    input[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / sampleRate);
  }

  const stretchFactor = PET_VOICE_PITCH / PET_VOICE_SPEED;
  const shifter = createStreamingTimeStretcher();
  const chunkSize = 1200; // 50 ms chunks like live streaming PCM
  const pieces: Float32Array[] = [];

  for (let i = 0; i < input.length; i += chunkSize) {
    const out = shifter.process(input.subarray(i, i + chunkSize), stretchFactor, sampleRate);
    if (out.length > 0) pieces.push(out);
  }
  const tail = shifter.flush();
  if (tail.length > 0) pieces.push(tail);

  const totalOut = pieces.reduce((acc, p) => acc + p.length, 0);
  const combined = new Float32Array(totalOut);
  let pos = 0;
  for (const p of pieces) {
    combined.set(p, pos);
    pos += p.length;
  }

  // Output duration matches stretchFactor within 5%
  const actualRatio = combined.length / input.length;
  assert.ok(
    Math.abs(actualRatio - stretchFactor) < 0.05,
    `Expected stretch ratio ~${stretchFactor.toFixed(3)}, got ${actualRatio.toFixed(3)}`
  );

  // When played back at playbackRate = PET_VOICE_PITCH, final speed matches PET_VOICE_SPEED
  const finalDurationSec = combined.length / sampleRate / PET_VOICE_PITCH;
  const expectedDurationSec = 1.0 / PET_VOICE_SPEED;
  assert.ok(
    Math.abs(finalDurationSec - expectedDurationSec) < 0.05,
    `Expected final duration ~${expectedDurationSec.toFixed(3)}s, got ${finalDurationSec.toFixed(3)}s`
  );

  // Every sample finite & bounded (no clipping or NaN)
  for (let i = 0; i < combined.length; i++) {
    assert.ok(Number.isFinite(combined[i]), `Non-finite sample at ${i}`);
    assert.ok(Math.abs(combined[i]) <= 0.65, `Unexpected amplitude spike ${combined[i]} at ${i}`);
  }

  // Frequency before playbackRate stays close to 220 Hz (pitch decoupled from stretch)
  const measuredFreq = (countPositiveZeroCrossings(combined) / combined.length) * sampleRate;
  assert.ok(
    Math.abs(measuredFreq - freq) < 12,
    `Expected preserved frequency ~${freq}Hz, got ${measuredFreq.toFixed(1)}Hz`
  );
});

test('createStreamingTimeStretcher reset drops buffered tail cleanly', () => {
  const shifter = createStreamingTimeStretcher();
  const tiny = new Float32Array(200).fill(0.25);
  const out = shifter.process(tiny, PET_VOICE_PITCH / PET_VOICE_SPEED, 24000);
  assert.equal(out.length, 0);
  shifter.reset();
  assert.equal(shifter.flush().length, 0);
});
