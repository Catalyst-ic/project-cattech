import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  VOICEPRINT_NUM_BANDS,
  VOICEPRINT_SAMPLE_RATE,
  extractVoiceprintFeatures,
  isValidVoiceprintProfile,
  scoreVoiceprintSimilarity,
  createVoiceprintEnroller,
  createSpeakerLockGate,
} from './speakerLock';

function synthesizeHarmonicVoice(
  f0Hz: number,
  amp: number,
  harmonicWeights: number[],
  length = 512,
  phaseOffset = 0,
  sampleRate = VOICEPRINT_SAMPLE_RATE
): Float32Array {
  const frame = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    let val = 0;
    for (let h = 0; h < harmonicWeights.length; h++) {
      val += harmonicWeights[h] * Math.sin(2 * Math.PI * f0Hz * (h + 1) * t + phaseOffset * (h + 1));
    }
    frame[i] = val * amp;
  }
  return frame;
}

describe('extractVoiceprintFeatures', () => {
  it('returns null for silence or too-short frames', () => {
    assert.equal(extractVoiceprintFeatures(new Float32Array(64)), null);
    assert.equal(extractVoiceprintFeatures(new Float32Array(512)), null);
  });

  it('returns normalized 12-band features for a harmonic voice frame', () => {
    const frame = synthesizeHarmonicVoice(140, 0.25, [1.0, 0.7, 0.4, 0.2]);
    const feat = extractVoiceprintFeatures(frame, VOICEPRINT_SAMPLE_RATE);
    assert.ok(feat);
    assert.equal(feat.bands.length, VOICEPRINT_NUM_BANDS);
    assert.ok(feat.pitchCorr > 0.5);

    const normSq = feat.bands.reduce((acc, v) => acc + v * v, 0);
    assert.ok(Math.abs(Math.sqrt(normSq) - 1) < 1e-4);
  });
});

describe('createVoiceprintEnroller & scoreVoiceprintSimilarity', () => {
  it('fails enrollment when fed only silence', () => {
    const enroller = createVoiceprintEnroller({ durationMs: 1200, minVoicedMs: 400 });
    const silent = new Float32Array(512);
    let last = enroller.pushFrame(silent, 400, 0);
    while (!last.done) {
      last = enroller.pushFrame(silent, 400, 0);
    }
    assert.equal(last.done, true);
    assert.equal(last.profile, null);
    assert.ok(last.error);
  });

  it('enrolls a synthetic speaker and scores same speaker higher than a different speaker', () => {
    const enroller = createVoiceprintEnroller({ durationMs: 1200, minVoicedMs: 600 });
    const speakerAWeights = [1.0, 0.85, 0.5, 0.2, 0.1];
    const speakerBWeights = [0.1, 0.2, 0.5, 1.0, 0.9, 0.6, 0.4];

    let res = enroller.pushFrame(synthesizeHarmonicVoice(135, 0.2, speakerAWeights, 512, 0.1), 100);
    let step = 1;
    while (!res.done) {
      res = enroller.pushFrame(
        synthesizeHarmonicVoice(135 + (step % 3) * 2, 0.2, speakerAWeights, 512, step * 0.2),
        100
      );
      step += 1;
    }

    assert.equal(res.done, true);
    assert.ok(res.profile);
    assert.equal(isValidVoiceprintProfile(res.profile), true);
    assert.equal(isValidVoiceprintProfile({ bands: [1, 2] }), false);

    // Same speaker at a different loudness
    const sameQuiet = extractVoiceprintFeatures(
      synthesizeHarmonicVoice(137, 0.08, speakerAWeights, 512, 0.5)
    );
    // Different speaker with higher fundamental and brighter timbre
    const different = extractVoiceprintFeatures(
      synthesizeHarmonicVoice(295, 0.22, speakerBWeights, 512, 0.3)
    );
    assert.ok(sameQuiet && different);

    const sameScore = scoreVoiceprintSimilarity(sameQuiet, res.profile);
    const diffScore = scoreVoiceprintSimilarity(different, res.profile);
    assert.ok(
      sameScore > diffScore + 0.15,
      `expected sameScore (${sameScore.toFixed(3)}) to exceed diffScore (${diffScore.toFixed(3)})`
    );
  });
});

describe('createSpeakerLockGate', () => {
  it('allows frames when disabled, unenrolled, bypassed, or quiet', () => {
    const gate = createSpeakerLockGate();
    const voice = synthesizeHarmonicVoice(290, 0.2, [0.1, 0.3, 1.0, 0.8]);

    assert.equal(gate.evaluateFrame(voice, { rms: 0.2, enabled: false }).reason, 'disabled');
    assert.equal(gate.evaluateFrame(voice, { rms: 0.2, enabled: true }).reason, 'unenrolled');

    const enroller = createVoiceprintEnroller({ durationMs: 1000, minVoicedMs: 500 });
    const base = synthesizeHarmonicVoice(130, 0.2, [1.0, 0.8, 0.3, 0.1]);
    let p = null;
    for (let i = 0; i < 12; i++) {
      const r = enroller.pushFrame(base, 100);
      if (r.profile) p = r.profile;
    }
    assert.ok(p);
    gate.setProfile(p);

    assert.equal(
      gate.evaluateFrame(voice, { rms: 0.2, enabled: true, bypass: true }).reason,
      'bypass'
    );
    assert.equal(
      gate.evaluateFrame(new Float32Array(512), { rms: 0.001, enabled: true }).reason,
      'unvoiced_pass'
    );
  });

  it('passes enrolled voice, rejects a distinct background voice, and clears on reset', () => {
    const gate = createSpeakerLockGate();
    const speakerA = [1.0, 0.85, 0.45, 0.15, 0.05];
    const speakerB = [0.05, 0.15, 0.45, 1.0, 0.9, 0.65, 0.4];

    const enroller = createVoiceprintEnroller({ durationMs: 1000, minVoicedMs: 500 });
    let profile = null;
    for (let i = 0; i < 12; i++) {
      const r = enroller.pushFrame(synthesizeHarmonicVoice(135, 0.2, speakerA, 512, i * 0.15), 100);
      if (r.profile) profile = r.profile;
    }
    assert.ok(profile);
    gate.setProfile(profile);

    const matchEval = gate.evaluateFrame(synthesizeHarmonicVoice(138, 0.12, speakerA, 512, 0.4), {
      rms: 0.12,
      enabled: true,
      threshold: 0.72,
    });
    assert.equal(matchEval.allowed, true);
    assert.equal(matchEval.reason, 'matched');

    // Feed enough frames of a distinct speaker to clear the 6-frame sliding window.
    let otherEval = matchEval;
    for (let i = 0; i < 8; i++) {
      otherEval = gate.evaluateFrame(synthesizeHarmonicVoice(300, 0.22, speakerB, 512, i * 0.2), {
        rms: 0.22,
        enabled: true,
        threshold: 0.72,
      });
    }
    assert.equal(otherEval.allowed, false);
    assert.equal(otherEval.reason, 'rejected');

    gate.reset();
    assert.equal(gate.getProfile(), null);
    assert.equal(
      gate.evaluateFrame(synthesizeHarmonicVoice(300, 0.22, speakerB), {
        rms: 0.22,
        enabled: true,
      }).reason,
      'unenrolled'
    );
  });
});
