import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFrameChunker,
  inspectSileroModelSpec,
  SILERO_FRAME_SAMPLES,
} from './sileroVad';
import {
  createSpeechDecision,
  MUSIC_NOISE_FLOOR_MAX,
  MUSIC_VOICE_V2,
  PRE_ROLL_MAX_MS,
  VOICE_DEBUG_HISTORY_LIMIT,
  type SpeechDecisionContext,
} from './speechDecision';

const FRAME_MS = 32; // 512 samples at 16 kHz

function makeFrame(amplitude: number, tag = 0): Float32Array {
  const frame = new Float32Array(SILERO_FRAME_SAMPLES);
  for (let i = 0; i < frame.length; i++) {
    frame[i] = Math.sin((2 * Math.PI * 180 * i) / 16000) * amplitude * Math.SQRT2;
  }
  if (tag !== 0) frame[0] = tag;
  return frame;
}

function makeCtx(
  nowMs: number,
  overrides: Partial<SpeechDecisionContext> = {}
): SpeechDecisionContext {
  return {
    rms: 0.04,
    outputLevel: 0,
    musicActive: false,
    cattechSpeaking: false,
    nowMs,
    ...overrides,
  };
}

test('createFrameChunker converts ~683-sample callbacks into exact 512-sample frames keeping leftovers', () => {
  const chunker = createFrameChunker(512);
  const seq1 = new Float32Array(683);
  seq1.forEach((_, idx) => {
    seq1[idx] = idx;
  });
  const frames1 = chunker.push(seq1);
  assert.equal(frames1.length, 1);
  assert.equal(frames1[0].length, 512);
  assert.equal(frames1[0][511], 511);
  assert.equal(chunker.getBufferedSamplesCount(), 171);

  const seq2 = new Float32Array(683);
  seq2.forEach((_, idx) => {
    seq2[idx] = 683 + idx;
  });
  const frames2 = chunker.push(seq2);
  assert.equal(frames2.length, 1);
  assert.equal(frames2[0][0], 512);
  assert.equal(chunker.getBufferedSamplesCount(), 342);

  const seq3 = new Float32Array(683);
  seq3.forEach((_, idx) => {
    seq3[idx] = 1366 + idx;
  });
  const frames3 = chunker.push(seq3);
  assert.equal(frames3.length, 2);
  assert.equal(frames3[0].length, 512);
  assert.equal(frames3[1].length, 512);
  assert.equal(chunker.getBufferedSamplesCount(), 1);

  chunker.reset();
  assert.equal(chunker.getBufferedSamplesCount(), 0);
});

test('inspectSileroModelSpec reads real input/output names and shapes from model metadata', () => {
  const spec = inspectSileroModelSpec({
    inputNames: ['input', 'state', 'sr'],
    outputNames: ['output', 'stateN'],
    inputMetadata: [
      { name: 'input', type: 'float32', shape: [4294967295, 4294967295] },
      { name: 'state', type: 'float32', shape: [2, 4294967295, 128] },
      { name: 'sr', type: 'int64', shape: [] },
    ],
    outputMetadata: [
      { name: 'output', type: 'float32', shape: ['batch', 1] },
      { name: 'stateN', type: 'float32', shape: [2, 'batch', 128] },
    ],
    run: async () => ({}),
  });

  assert.equal(spec.inputName, 'input');
  assert.equal(spec.srName, 'sr');
  assert.deepEqual(spec.srDims, []);
  assert.equal(spec.outputName, 'output');
  assert.equal(spec.contextSize, 64);
  assert.deepEqual(spec.stateSpecs, [
    { inputName: 'state', outputName: 'stateN', dims: [2, 1, 128], size: 256 },
  ]);
});

test('silence, white noise, and steady hum are rejected', () => {
  let prob = 0.05;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  for (let i = 0; i < 40; i++) {
    const res = dec.processFrame(
      makeFrame(0.001),
      makeCtx(i * FRAME_MS, { rms: 0.001 })
    );
    assert.equal(res.isSpeech, false);
    assert.equal(res.passed, false);
    assert.equal(res.reason, 'low_prob');
  }

  // Loud white noise or steady hum (high RMS, low speech probability)
  prob = 0.18;
  for (let i = 40; i < 80; i++) {
    const res = dec.processFrame(
      makeFrame(0.08),
      makeCtx(i * FRAME_MS, { rms: 0.08 })
    );
    assert.equal(res.isSpeech, false);
    assert.equal(res.passed, false);
    assert.equal(res.reason, 'low_prob');
  }
});

test('150 ms speech burst is rejected silently without starting a turn', () => {
  let prob = 0.9;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // 5 frames * 32 ms = 160 ms (~150 ms burst)
  for (let i = 0; i < 5; i++) {
    const res = dec.processFrame(
      makeFrame(0.05),
      makeCtx(i * FRAME_MS, { rms: 0.05 })
    );
    assert.equal(res.isSpeech, true);
    assert.equal(res.passed, false);
    assert.equal(res.justAcceptedTurn, false);
    assert.equal(res.reason, 'too_short');
  }

  // Followed by silence
  prob = 0.05;
  for (let i = 5; i < 50; i++) {
    const res = dec.processFrame(
      makeFrame(0.003),
      makeCtx(i * FRAME_MS, { rms: 0.003 })
    );
    assert.equal(res.passed, false);
    assert.equal(res.justEndedTurn, false);
  }
});

test('500 ms speech segment is accepted and flushes pre-roll (up to 1000 ms)', () => {
  let prob = 0.05;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // 15 frames (480 ms) of initial quiet/ambient lead-in stored in pre-roll
  for (let i = 0; i < 15; i++) {
    const res = dec.processFrame(
      makeFrame(0.005, i + 1),
      makeCtx(i * FRAME_MS, { rms: 0.005 })
    );
    assert.equal(res.passed, false);
  }

  // 16 frames (~512 ms) of speech -> accepts around 300-320 ms (10th speech frame) and flushes pre-roll
  prob = 0.88;
  let acceptStep = -1;
  let flushedCount = 0;
  let firstFlushedTag = 0;
  for (let i = 15; i < 31; i++) {
    const res = dec.processFrame(
      makeFrame(0.05, i + 1),
      makeCtx(i * FRAME_MS, { rms: 0.05 })
    );
    if (res.justAcceptedTurn) {
      acceptStep = i - 15;
      flushedCount = res.preRollFrames.length;
      firstFlushedTag = res.preRollFrames[0][0];
    }
    if (acceptStep >= 0) {
      assert.equal(res.passed, true);
    }
  }

  assert.ok(acceptStep >= 9 && acceptStep <= 11, `expected turn start near 300ms, got step ${acceptStep}`);
  assert.ok(flushedCount > 15, 'pre-roll should include lead-in frames + onset speech frames');
  assert.ok(flushedCount * FRAME_MS <= PRE_ROLL_MAX_MS + FRAME_MS);
  assert.equal(firstFlushedTag, 1, 'earliest lead-in sample should be preserved in pre-roll');
});

test('steady background speech raises backgroundSpeechLevel and never starts a turn, while louder foreground voice beats it', () => {
  let prob = 0.85;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // Phase 1: background TV/talker stays below 0.014 static margin (rms 0.012), then drifts up to 0.014
  for (let i = 0; i < 20; i++) {
    const res = dec.processFrame(
      makeFrame(0.012),
      makeCtx(i * FRAME_MS, { rms: 0.012 })
    );
    assert.equal(res.isSpeech, false);
    assert.equal(res.passed, false);
    assert.equal(res.reason, 'below_margin');
  }
  const bgDiag = dec.getDiagnostics();
  assert.ok(bgDiag.backgroundSpeechLevel > 0.009);
  assert.ok(bgDiag.requiredMargin > 0.02);

  // Fluctuation of same background talker up to 0.019 still fails margin (2.2 * backgroundSpeechLevel)
  for (let i = 20; i < 35; i++) {
    const res = dec.processFrame(
      makeFrame(0.019),
      makeCtx(i * FRAME_MS, { rms: 0.019 })
    );
    assert.equal(res.isSpeech, false);
    assert.equal(res.passed, false);
    assert.equal(res.reason, 'below_margin');
  }

  // Phase 2: louder foreground speaker (rms 0.06) easily beats 2.2x margin and starts turn
  let accepted = false;
  for (let i = 35; i < 55; i++) {
    const res = dec.processFrame(
      makeFrame(0.06),
      makeCtx(i * FRAME_MS, { rms: 0.06 })
    );
    if (res.justAcceptedTurn) accepted = true;
  }
  assert.equal(accepted, true, 'foreground voice louder than 2.2x backgroundSpeechLevel must be accepted');
});

test('rejected soft/rising speech syllables never ratchet backgroundSpeechLevel into permanent lockout', () => {
  const prob = 0.85;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // First, background speech at 0.012 pushes margin to ~0.026
  let t = 0;
  for (let i = 0; i < 20; i++) {
    dec.processFrame(makeFrame(0.012), makeCtx(t, { rms: 0.012 }));
    t += FRAME_MS;
  }
  // Then repeated speech attempts around 0.024 (above static margin) must NOT ratchet
  // backgroundSpeechLevel up to 0.055 -> 0.12!
  let accepted = false;
  for (let i = 0; i < 30; i++) {
    const r = dec.processFrame(makeFrame(0.024), makeCtx(t, { rms: 0.024 }));
    if (r.justAcceptedTurn) accepted = true;
    t += FRAME_MS;
  }
  assert.ok(dec.getDiagnostics().requiredMargin < 0.035, 'margin must not runaway-ratchet on rejected attempts');

  // Normal foreground voice at 0.045 must be accepted/passing cleanly
  let passedInPhase3 = false;
  for (let i = 0; i < 15; i++) {
    const r = dec.processFrame(makeFrame(0.045), makeCtx(t, { rms: 0.045 }));
    if (r.justAcceptedTurn) accepted = true;
    if (r.passed) passedInPhase3 = true;
    t += FRAME_MS;
  }
  assert.equal(accepted, true, 'user voice must never be locked out after soft/rejected attempts');
  assert.equal(passedInPhase3, true, 'foreground voice at 0.045 must pass');
});

test('hysteresis keeps an active turn alive through quieter words and lower probability', () => {
  let prob = 0.85;
  let rms = 0.04;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // Raise noiseFloor slightly via non-speech noise (rms 0.018) so requiredMargin >= 0.028 (2.5 * noiseFloor)
  prob = 0.1;
  rms = 0.018;
  for (let i = 0; i < 100; i++) {
    dec.processFrame(makeFrame(rms), makeCtx(i * FRAME_MS, { rms }));
  }
  const preDiag = dec.getDiagnostics();
  assert.ok(preDiag.requiredMargin >= 0.028, `expected margin >= 0.028, got ${preDiag.requiredMargin}`);

  // Accept foreground turn with loud speech
  prob = 0.85;
  rms = 0.06;
  let accepted = false;
  let t = 100 * FRAME_MS;
  for (let i = 0; i < 12; i++) {
    const res = dec.processFrame(makeFrame(rms), makeCtx(t, { rms }));
    if (res.justAcceptedTurn) accepted = true;
    t += FRAME_MS;
  }
  assert.equal(accepted, true);

  // Drop to quieter words inside the sentence (rms = 0.025 < requiredMargin ~0.034, >= 0.6 * requiredMargin ~0.020)
  // and prob = 0.42 (below onset 0.60, >= sustain 0.35)
  prob = 0.42;
  rms = 0.025;
  for (let i = 0; i < 20; i++) {
    const res = dec.processFrame(makeFrame(rms), makeCtx(t, { rms }));
    assert.ok(rms < res.diagnostics.requiredMargin);
    assert.ok(rms >= res.diagnostics.effectiveMargin);
    assert.equal(res.isSpeech, true, `hysteresis should keep frame ${i} qualified`);
    assert.equal(res.passed, true, `hysteresis should keep active turn alive at frame ${i}`);
    t += FRAME_MS;
  }
});

test('short-turn exceptions drop <350 ms turns in silence but allow >=200 ms turns after question or during Cattech speech', () => {
  let prob = 0.88;
  const dec = createSpeechDecision({
    getSpeechProb: () => prob,
    hangoverMs: 300,
  });

  // Case 1: Normal silent mode -> 320 ms (10 frames) starts turn at 320 ms, ends at 320 ms (< 350 ms) => dropped silently!
  let t = 0;
  let acceptedNormal = false;
  for (let i = 0; i < 10; i++) {
    const r = dec.processFrame(makeFrame(0.05), makeCtx(t, { rms: 0.05 }));
    if (r.justAcceptedTurn) acceptedNormal = true;
    t += FRAME_MS;
  }
  assert.equal(acceptedNormal, true);

  prob = 0.05;
  let endedRealNormal: boolean | null = null;
  for (let i = 0; i < 15; i++) {
    const r = dec.processFrame(makeFrame(0.002), makeCtx(t, { rms: 0.002 }));
    if (r.justEndedTurn) endedRealNormal = r.isRealTurn;
    t += FRAME_MS;
  }
  assert.equal(endedRealNormal, false, '320 ms turn without exception must drop silently (< 350 ms)');

  // Case 2: Cattech asked a question 3s ago -> ~224 ms (7 frames) "yes" starts and ends as real turn
  dec.reset();
  prob = 0.88;
  t = 10000;
  let acceptedQuestion = false;
  for (let i = 0; i < 7; i++) {
    const r = dec.processFrame(
      makeFrame(0.05),
      makeCtx(t, { rms: 0.05, questionAskedAtMs: 7000 })
    );
    if (r.justAcceptedTurn) acceptedQuestion = true;
    t += FRAME_MS;
  }
  assert.equal(acceptedQuestion, true, '224 ms reply within 8s of question should start turn');

  prob = 0.05;
  let endedRealQuestion: boolean | null = null;
  for (let i = 0; i < 15; i++) {
    const r = dec.processFrame(
      makeFrame(0.002),
      makeCtx(t, { rms: 0.002, questionAskedAtMs: 7000 })
    );
    if (r.justEndedTurn) endedRealQuestion = r.isRealTurn;
    t += FRAME_MS;
  }
  assert.equal(endedRealQuestion, true, '>= 200 ms reply after question must be kept as real turn');

  // Case 3: While Cattech is speaking -> ~224 ms "stop" is accepted as real turn
  dec.reset();
  prob = 0.88;
  t = 20000;
  let acceptedInterrupt = false;
  for (let i = 0; i < 7; i++) {
    const r = dec.processFrame(
      makeFrame(0.06),
      makeCtx(t, { rms: 0.06, cattechSpeaking: true, echoAllowed: true })
    );
    if (r.justAcceptedTurn) acceptedInterrupt = true;
    t += FRAME_MS;
  }
  assert.equal(acceptedInterrupt, true);

  prob = 0.05;
  let endedRealInterrupt: boolean | null = null;
  for (let i = 0; i < 15; i++) {
    const r = dec.processFrame(
      makeFrame(0.002),
      makeCtx(t, { rms: 0.002, cattechSpeaking: true, echoAllowed: true })
    );
    if (r.justEndedTurn) endedRealInterrupt = r.isRealTurn;
    t += FRAME_MS;
  }
  assert.equal(endedRealInterrupt, true, '>= 200 ms interruption while Cattech speaks must be real');
});

test('musicActive enforces 1.6x margin & 0.75 prob, echoAllowed=false rejects with echo', () => {
  const dec = createSpeechDecision({ getSpeechProb: () => 0.82 });

  // Normal margin 0.014 -> in musicActive requires 0.0224. RMS 0.019 fails with 'music_strict'
  const musicRes = dec.processFrame(
    makeFrame(0.019),
    makeCtx(0, { rms: 0.019, musicActive: true, echoAllowed: true })
  );
  assert.equal(musicRes.isSpeech, false);
  assert.equal(musicRes.reason, 'music_strict');

  // High prob and high RMS during Cattech speaking, but voiceGate disagrees (echoAllowed=false)
  const echoRes = dec.processFrame(
    makeFrame(0.06),
    makeCtx(FRAME_MS, { rms: 0.06, cattechSpeaking: true, echoAllowed: false })
  );
  assert.equal(echoRes.isSpeech, false);
  assert.equal(echoRes.reason, 'echo');
});

test('fallback path works when model returns null and uses spectrum only as extra rejection', () => {
  const dec = createSpeechDecision({ getSpeechProb: () => null });

  // Even if fallbackVoiceDetected is true, fallbackNonVoiceSpectrum rejects it
  const rejectedSpectrum = dec.processFrame(
    makeFrame(0.06),
    makeCtx(0, {
      rms: 0.06,
      fallbackVoiceDetected: true,
      fallbackNonVoiceSpectrum: true,
    })
  );
  assert.equal(rejectedSpectrum.speechProb, null);
  assert.equal(rejectedSpectrum.isSpeech, false);
  assert.equal(rejectedSpectrum.reason, 'low_prob');

  // If fallbackVoiceDetected is false even with good spectrum, rejected (spectrum cannot accept alone)
  const rejectedFallback = dec.processFrame(
    makeFrame(0.06),
    makeCtx(FRAME_MS, {
      rms: 0.06,
      fallbackVoiceDetected: false,
      fallbackNonVoiceSpectrum: false,
    })
  );
  assert.equal(rejectedFallback.isSpeech, false);

  // When fallback detects voice & margin passes & spectrum does not reject, 300+ ms turn starts
  let acceptedFallback = false;
  for (let i = 2; i < 16; i++) {
    const res = dec.processFrame(
      makeFrame(0.05),
      makeCtx(i * FRAME_MS, {
        rms: 0.05,
        fallbackVoiceDetected: true,
        fallbackNonVoiceSpectrum: false,
      })
    );
    if (res.justAcceptedTurn) acceptedFallback = true;
  }
  assert.equal(acceptedFallback, true);
});

test('__voiceDebug retains up to 200 recent decisions', () => {
  const dec = createSpeechDecision({ getSpeechProb: () => 0.1 });
  for (let i = 0; i < 230; i++) {
    dec.processFrame(makeFrame(0.004), makeCtx(i * FRAME_MS, { rms: 0.004 }));
  }
  const dbg = (globalThis as any).__voiceDebug;
  assert.ok(dbg);
  assert.equal(dbg.decisions.length, VOICE_DEBUG_HISTORY_LIMIT);
});

test('echo-blocked frames are excluded from preRollFrames and 1.3s thinking pause does not prematurely end turn', () => {
  let prob = 0.88;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });

  // Echo frames while Cattech is finishing a question must NOT enter pre-roll
  let t = 0;
  for (let i = 0; i < 10; i++) {
    dec.processFrame(
      makeFrame(0.06, 900 + i),
      makeCtx(t, { rms: 0.06, cattechSpeaking: true, echoAllowed: false })
    );
    t += FRAME_MS;
  }

  // User begins reading question -> turn starts, pre-roll contains only non-echo frames
  let flushed: Float32Array[] = [];
  for (let i = 0; i < 12; i++) {
    const res = dec.processFrame(
      makeFrame(0.05, 100 + i),
      makeCtx(t, { rms: 0.05 })
    );
    if (res.justAcceptedTurn) {
      flushed = res.preRollFrames;
    }
    t += FRAME_MS;
  }
  assert.ok(flushed.length > 0);
  assert.equal(flushed.some((f) => f[0] >= 900), false, 'echo-blocked frames must not leak into pre-roll');

  // 1.3s pause while reading/thinking stays in hangover without ending turn prematurely
  prob = 0.05;
  let endedTooEarly = false;
  const pauseFrames = Math.floor(1300 / FRAME_MS);
  for (let i = 0; i < pauseFrames; i++) {
    const res = dec.processFrame(makeFrame(0.002), makeCtx(t, { rms: 0.002 }));
    if (res.justEndedTurn) endedTooEarly = true;
    t += FRAME_MS;
  }
  assert.equal(endedTooEarly, false, '1.3s pause must not end active turn prematurely');
});

test('MUSIC_VOICE_V2 is exported true and music mode rejects steady song, caps noiseFloor at 0.012, and accepts user voice quickly', () => {
  assert.equal(MUSIC_VOICE_V2, true);

  let prob = 0.25;
  const dec = createSpeechDecision({ getSpeechProb: () => prob });
  let t = 0;

  // Steady song at RMS 0.04 with low-to-high prob must never start a turn and noiseFloor must stay <= 0.012
  for (let i = 0; i < 60; i++) {
    prob = i % 2 === 0 ? 0.2 : 0.72;
    const res = dec.processFrame(
      makeFrame(0.04),
      makeCtx(t, {
        rms: 0.04,
        musicActive: true,
        echoAllowed: true,
        duckGain: 1,
        musicBaselineRms: 0.04,
        musicWarmup: false,
      })
    );
    assert.equal(res.passed, false);
    assert.equal(res.justAcceptedTurn, false);
    assert.ok(
      res.diagnostics.noiseFloor <= MUSIC_NOISE_FLOOR_MAX,
      `noiseFloor ${res.diagnostics.noiseFloor} exceeded ${MUSIC_NOISE_FLOOR_MAX}`
    );
    t += FRAME_MS;
  }

  // Song + user voice (RMS rising to 0.07, prob 0.8) is accepted within ~400 ms
  prob = 0.8;
  const voiceStartMs = t;
  let acceptedAtOffsetMs = -1;
  for (let i = 0; i < 15; i++) {
    const res = dec.processFrame(
      makeFrame(0.07),
      makeCtx(t, {
        rms: 0.07,
        musicActive: true,
        echoAllowed: true,
        duckGain: 1,
        musicBaselineRms: 0.04,
        musicWarmup: false,
      })
    );
    if (res.justAcceptedTurn && acceptedAtOffsetMs < 0) {
      acceptedAtOffsetMs = t - voiceStartMs;
    }
    t += FRAME_MS;
  }
  assert.ok(
    acceptedAtOffsetMs >= 0 && acceptedAtOffsetMs <= 400,
    `expected voice acceptance within 400 ms, got ${acceptedAtOffsetMs} ms`
  );
});

test('with duckGain=0.2 user voice in music mode is accepted even at lower RMS/prob (0.62) and faster than unducked margin', () => {
  const dec = createSpeechDecision({ getSpeechProb: () => 0.62 });
  let t = 0;
  let acceptStep = -1;

  // Unducked (duckGain=1): onset prob is 0.70 and margin is 1.35 * 0.04 = 0.054 -> prob 0.62 / rms 0.025 rejected
  const unduckedRes = dec.processFrame(
    makeFrame(0.025),
    makeCtx(t, {
      rms: 0.025,
      musicActive: true,
      echoAllowed: true,
      duckGain: 1,
      musicBaselineRms: 0.04,
      musicWarmup: false,
    })
  );
  assert.equal(unduckedRes.isSpeech, false);
  t += FRAME_MS;

  // Ducked (duckGain=0.2): onset prob drops to 0.60 and margin drops to max(0.02, 1.35 * 0.04 * 0.2) = 0.02
  const startDuckedMs = t;
  let duckedAcceptedOffsetMs = -1;
  for (let i = 0; i < 14; i++) {
    const res = dec.processFrame(
      makeFrame(0.07),
      makeCtx(t, {
        rms: 0.07,
        musicActive: true,
        echoAllowed: true,
        duckGain: 0.2,
        musicBaselineRms: 0.04,
        musicWarmup: false,
      })
    );
    if (res.justAcceptedTurn && duckedAcceptedOffsetMs < 0) {
      acceptStep = i;
      duckedAcceptedOffsetMs = t - startDuckedMs;
    }
    t += FRAME_MS;
  }

  assert.ok(acceptStep >= 0 && acceptStep <= 10, `expected quick accept step, got ${acceptStep}`);
  assert.ok(duckedAcceptedOffsetMs >= 0 && duckedAcceptedOffsetMs <= 350);

  // Explicit speed comparison: voice ramping from 0.035/0.64 -> 0.07/0.80 accepts strictly faster when duckGain=0.2
  const rampSchedule = [
    { rms: 0.035, prob: 0.64 },
    { rms: 0.04, prob: 0.66 },
    { rms: 0.045, prob: 0.68 },
    { rms: 0.05, prob: 0.72 },
    ...Array.from({ length: 14 }, () => ({ rms: 0.07, prob: 0.8 })),
  ];
  const runRamp = (duckGain: number) => {
    let curProb = 0;
    const ctrl = createSpeechDecision({ getSpeechProb: () => curProb });
    for (let i = 0; i < rampSchedule.length; i++) {
      curProb = rampSchedule[i].prob;
      const r = ctrl.processFrame(
        makeFrame(rampSchedule[i].rms),
        makeCtx(i * FRAME_MS, {
          rms: rampSchedule[i].rms,
          musicActive: true,
          echoAllowed: true,
          duckGain,
          musicBaselineRms: 0.04,
          musicWarmup: false,
        })
      );
      if (r.justAcceptedTurn) return i;
    }
    return -1;
  };
  const unduckedStep = runRamp(1);
  const duckedStep = runRamp(0.2);
  assert.ok(duckedStep >= 0 && unduckedStep >= 0);
  assert.ok(
    duckedStep < unduckedStep,
    `expected ducked accept step (${duckedStep}) < unducked accept step (${unduckedStep})`
  );
});

test('musicWarmup returns music_strict and never starts a turn even for loud high-prob audio', () => {
  const dec = createSpeechDecision({ getSpeechProb: () => 0.95 });
  let t = 0;
  for (let i = 0; i < 25; i++) {
    const res = dec.processFrame(
      makeFrame(0.08),
      makeCtx(t, {
        rms: 0.08,
        musicActive: true,
        echoAllowed: true,
        duckGain: 1,
        musicBaselineRms: 0.04,
        musicWarmup: true,
      })
    );
    assert.equal(res.isSpeech, false);
    assert.equal(res.passed, false);
    assert.equal(res.justAcceptedTurn, false);
    assert.equal(res.reason, 'music_strict');
    assert.equal(res.diagnostics.musicWarmup, true);
    t += FRAME_MS;
  }
});

test('with musicVoiceV2=false old music behavior is unchanged (1.6x margin and upward noiseFloor adaptation)', () => {
  let prob = 0.2;
  const dec = createSpeechDecision({
    getSpeechProb: () => prob,
    musicVoiceV2: false,
  });

  // In v1, low-prob steady 0.02 music (<= 6 * 0.004 initial noiseFloor) adapts noiseFloor above 0.012
  let t = 0;
  for (let i = 0; i < 200; i++) {
    dec.processFrame(
      makeFrame(0.02),
      makeCtx(t, {
        rms: 0.02,
        musicActive: true,
        echoAllowed: true,
        duckGain: 0.2,
        musicBaselineRms: 0.04,
        musicWarmup: true, // ignored in v1
      })
    );
    t += FRAME_MS;
  }
  assert.ok(dec.getDiagnostics().noiseFloor > MUSIC_NOISE_FLOOR_MAX);

  // In v1, onset requires 0.75 prob so 0.72 fails as low_prob even with loud rms
  prob = 0.72;
  const v1ProbRes = dec.processFrame(
    makeFrame(0.1),
    makeCtx(t, { rms: 0.1, musicActive: true, echoAllowed: true, duckGain: 0.2 })
  );
  assert.equal(v1ProbRes.isSpeech, false);
  assert.equal(v1ProbRes.reason, 'low_prob');
});

