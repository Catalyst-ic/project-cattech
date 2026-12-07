import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASELINE_TAU_MS,
  createMusicDucker,
  DUCK_COOLDOWN_MS,
  DUCK_GAIN,
  DUCK_MAX_MS_WITHOUT_TURN,
  DUCK_RELEASE_MS,
  MUSIC_WARMUP_MS,
} from './musicDuck';

const FRAME_MS = 32;

test('warm-up never ducks even with loud high-probability frames, and learns baseline', () => {
  const ducker = createMusicDucker();
  let t = 0;
  let lastResult = null;

  // Feed 992 ms (< MUSIC_WARMUP_MS = 1000) of loud high-probability audio
  for (let i = 0; i < Math.floor(MUSIC_WARMUP_MS / FRAME_MS); i++) {
    lastResult = ducker.processFrame({
      rms: 0.04,
      speechProb: 0.95,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    assert.equal(lastResult.targetGain, 1);
    assert.equal(lastResult.musicWarmup, true);
    assert.equal(lastResult.reason, 'warmup');
    t += FRAME_MS;
  }

  assert.ok(lastResult);
  assert.ok(Math.abs(lastResult.musicBaselineRms - 0.04) < 0.002);
});

test('steady song-only frames with high speech probability never duck', () => {
  const ducker = createMusicDucker();
  let t = 0;

  // Warm-up at steady 0.04 song
  while (t < MUSIC_WARMUP_MS + FRAME_MS) {
    ducker.processFrame({
      rms: 0.04,
      speechProb: 0.85,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    t += FRAME_MS;
  }

  // 3 seconds of steady song-only frames (including minor fluctuations within <1.35x baseline) with high vocal probability
  for (let i = 0; i < 100; i++) {
    const rms = 0.04 + (i % 2 === 0 ? 0.002 : -0.002);
    const res = ducker.processFrame({
      rms,
      speechProb: 0.9,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    assert.equal(res.targetGain, 1);
    assert.equal(res.musicWarmup, false);
    assert.equal(res.reason, 'idle');
    t += FRAME_MS;
  }
});

test('voice adding energy ducks within ~100 ms, freezes baseline, and releases after DUCK_RELEASE_MS', () => {
  const ducker = createMusicDucker();
  let t = 0;

  // Learn steady 0.04 baseline through warm-up
  for (let i = 0; i < 40; i++) {
    ducker.processFrame({
      rms: 0.04,
      speechProb: 0.3,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    t += FRAME_MS;
  }
  const baselineBeforeDuck = ducker.getBaselineRms();
  assert.ok(Math.abs(baselineBeforeDuck - 0.04) < 0.002);

  // User voice adds energy -> RMS 0.07 >= 1.35 * 0.04 (0.054), prob 0.75
  // Should duck on frame 3 (~96 ms)
  let duckedAtOffsetMs = -1;
  let baselineAtDuck = 0;
  const voiceStartMs = t;
  for (let i = 0; i < 4; i++) {
    const res = ducker.processFrame({
      rms: 0.07,
      speechProb: 0.75,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: duckedAtOffsetMs >= 0,
    });
    if (res.targetGain === DUCK_GAIN && duckedAtOffsetMs < 0) {
      duckedAtOffsetMs = t - voiceStartMs;
      baselineAtDuck = res.musicBaselineRms;
    }
    t += FRAME_MS;
  }
  assert.ok(
    duckedAtOffsetMs >= 0 && duckedAtOffsetMs <= 100,
    `expected duck within 100 ms, got ${duckedAtOffsetMs} ms`
  );

  // Simulate accepted turn while ducked, feeding high/varied RMS; baseline must remain frozen!
  for (let i = 0; i < 15; i++) {
    const res = ducker.processFrame({
      rms: 0.09,
      speechProb: 0.85,
      nowMs: t,
      musicActive: true,
      turnActive: true,
      ducked: true,
    });
    assert.equal(res.targetGain, DUCK_GAIN);
    assert.equal(res.reason, 'turn_active');
    assert.equal(res.musicBaselineRms, baselineAtDuck);
    t += FRAME_MS;
  }

  // Turn ends and signal drops back to ducked song level (~0.008) with low speechProb
  // Should hold until DUCK_RELEASE_MS (700 ms) has elapsed
  const releaseWaitStartMs = t;
  let releasedAtOffsetMs = -1;
  for (let i = 0; i < 30; i++) {
    const res = ducker.processFrame({
      rms: 0.008,
      speechProb: 0.1,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: releasedAtOffsetMs < 0,
    });
    if (releasedAtOffsetMs < 0) {
      assert.equal(res.musicBaselineRms, baselineAtDuck, 'baseline must stay frozen while ducked');
    }
    if (res.targetGain === 1 && releasedAtOffsetMs < 0) {
      releasedAtOffsetMs = t - releaseWaitStartMs;
      assert.equal(res.reason, 'released');
    }
    t += FRAME_MS;
  }

  assert.ok(
    releasedAtOffsetMs >= DUCK_RELEASE_MS - FRAME_MS && releasedAtOffsetMs <= DUCK_RELEASE_MS + FRAME_MS,
    `expected release near ${DUCK_RELEASE_MS} ms, got ${releasedAtOffsetMs} ms`
  );
});

test('failsafe releases after DUCK_MAX_MS_WITHOUT_TURN and enforces DUCK_COOLDOWN_MS', () => {
  const ducker = createMusicDucker();
  let t = 0;

  // Warm-up at 0.03
  for (let i = 0; i < 40; i++) {
    ducker.processFrame({
      rms: 0.03,
      speechProb: 0.2,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    t += FRAME_MS;
  }

  // Trigger duck without ever getting turnActive=true (e.g. expressive song vocals)
  let duckStartMs = -1;
  for (let i = 0; i < 5; i++) {
    const res = ducker.processFrame({
      rms: 0.06,
      speechProb: 0.65,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: duckStartMs >= 0,
    });
    if (res.targetGain === DUCK_GAIN && duckStartMs < 0) {
      duckStartMs = t;
    }
    t += FRAME_MS;
  }
  assert.ok(duckStartMs >= 0);

  // Keep feeding triggering frames with turnActive=false until failsafe fires
  let failsafeAtMs = -1;
  while (t - duckStartMs <= DUCK_MAX_MS_WITHOUT_TURN + 200) {
    const res = ducker.processFrame({
      rms: 0.06,
      speechProb: 0.65,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: failsafeAtMs < 0,
    });
    if (res.reason === 'failsafe') {
      failsafeAtMs = t;
      assert.equal(res.targetGain, 1);
      break;
    }
    t += FRAME_MS;
  }

  assert.ok(failsafeAtMs >= 0, 'failsafe must fire');
  assert.ok(
    failsafeAtMs - duckStartMs >= DUCK_MAX_MS_WITHOUT_TURN &&
      failsafeAtMs - duckStartMs <= DUCK_MAX_MS_WITHOUT_TURN + FRAME_MS
  );

  // During DUCK_COOLDOWN_MS, trigger frames must be ignored (no duck)
  t += FRAME_MS;
  const cooldownEndMs = failsafeAtMs + DUCK_COOLDOWN_MS;
  let cooldownFrames = 0;
  while (t < cooldownEndMs) {
    // First ~500ms of cooldown keeps triggering level (0.08, prob 0.85) to confirm ignore;
    // remaining cooldown stays at song baseline 0.03 before user speaks after cooldown.
    const rms = cooldownFrames < 15 ? 0.08 : 0.03;
    const res = ducker.processFrame({
      rms,
      speechProb: 0.85,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    assert.equal(res.targetGain, 1);
    assert.equal(res.reason, 'cooldown');
    cooldownFrames += 1;
    t += FRAME_MS;
  }

  // After cooldown expires, new triggers can duck again
  let reDucked = false;
  for (let i = 0; i < 5; i++) {
    const res = ducker.processFrame({
      rms: 0.08,
      speechProb: 0.85,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    if (res.targetGain === DUCK_GAIN) reDucked = true;
    t += FRAME_MS;
  }
  assert.equal(reDucked, true, 'should duck again once cooldown finishes');
});

test('when music stops, targetGain returns to 1 and baseline resets', () => {
  const ducker = createMusicDucker();
  let t = 0;

  for (let i = 0; i < 40; i++) {
    ducker.processFrame({
      rms: 0.04,
      speechProb: 0.4,
      nowMs: t,
      musicActive: true,
      turnActive: false,
      ducked: false,
    });
    t += FRAME_MS;
  }
  assert.ok(ducker.getBaselineRms() > 0.03);

  const stopRes = ducker.processFrame({
    rms: 0.04,
    speechProb: 0.8,
    nowMs: t,
    musicActive: false,
    turnActive: false,
    ducked: true,
  });
  assert.equal(stopRes.targetGain, 1);
  assert.equal(stopRes.musicBaselineRms, 0);
  assert.equal(stopRes.reason, 'inactive');
  assert.equal(stopRes.musicWarmup, false);
  assert.equal(ducker.getBaselineRms(), 0);
  assert.ok(BASELINE_TAU_MS > 0);
});
