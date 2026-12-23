import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, isImmediateInterruptTranscript } from './affect';
import {
  buildDroppedUserTurnRetryInstruction,
  buildFalseInterruptContinueInstruction,
  buildInterruptedRetryInstruction,
  DUPLICATE_TURN_WINDOW_MS,
  evaluateDuplicateAiPrefix,
  getLastPlayedWords,
  INTERRUPT_RETRY_WINDOW_MS,
  isContainedOrRepeatedAiTurn,
  isSuppressFailsafeExpired,
  isUnpromptedPostTurnWindow,
  shouldCancelSoftInterruptOnTurnComplete,
  shouldClearSuppressOnTranscript,
  shouldRetryConfirmedInterrupt,
  shouldRetryDroppedUserTurn,
  SUPPRESS_FAILSAFE_MS,
} from './interruptUtils';

test('getLastPlayedWords returns empty string when nothing has played', () => {
  assert.equal(
    getLastPlayedWords({
      cumulativeText: 'Hello there, how can I help you today?',
      typedCount: 0,
      timeline: { hasAudio: false, startCtxTimeSec: null, endCtxTimeSec: 0, currentCtxTimeSec: 0 },
    }),
    ''
  );
  assert.equal(
    getLastPlayedWords({
      cumulativeText: '   ',
      typedCount: 10,
    }),
    ''
  );
  assert.equal(
    getLastPlayedWords({
      cumulativeText: 'First sentence has not started playing yet.',
      typedCount: 15,
      timeline: { hasAudio: true, startCtxTimeSec: 12, endCtxTimeSec: 16, currentCtxTimeSec: 11.5 },
    }),
    ''
  );
});

test('getLastPlayedWords uses caption position cleanly when audio timeline is absent and avoids mid-word cutoffs', () => {
  const text = 'Alpha beta gamma delta epsilon';
  // Cut mid-"gamma" ("Alpha beta gam") -> snaps to "Alpha beta"
  assert.equal(
    getLastPlayedWords({
      cumulativeText: text,
      typedCount: 14,
      timeline: null,
    }),
    'Alpha beta'
  );
  // Cut cleanly after "gamma"
  assert.equal(
    getLastPlayedWords({
      cumulativeText: text,
      typedCount: 16,
      timeline: null,
    }),
    'Alpha beta gamma'
  );
});

test('getLastPlayedWords uses audio timeline when mid-playback or finished after pause resume', () => {
  const text =
    'One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen';
  // Mid-playback: ~50% through 10s turn while caption raced ahead
  const midWords = getLastPlayedWords({
    cumulativeText: text,
    typedCount: text.length,
    timeline: {
      hasAudio: true,
      startCtxTimeSec: 10,
      endCtxTimeSec: 20,
      currentCtxTimeSec: 15,
    },
  });
  assert.ok(midWords.length > 0);
  assert.ok(!midWords.includes('fifteen'), `Should not include unplayed tail: ${midWords}`);

  // Completed playback: outCtx reached scheduled end while typedCount lagged behind -> returns last 12 words
  const endWords = getLastPlayedWords({
    cumulativeText: text,
    typedCount: 20,
    timeline: {
      hasAudio: true,
      startCtxTimeSec: 10,
      endCtxTimeSec: 20,
      currentCtxTimeSec: 20.1,
    },
  });
  assert.equal(
    endWords,
    'four five six seven eight nine ten eleven twelve thirteen fourteen fifteen'
  );
  assert.equal(endWords.split(' ').length, 12);
});

test('getLastPlayedWords caps to maxWords=12 and normalizes double quotes', () => {
  const text =
    'w1 w2 w3 w4 w5 w6 "quoted" w8 w9 w10 w11 w12 w13 w14 w15';
  const result = getLastPlayedWords({
    cumulativeText: text,
    typedCount: text.length,
    maxWords: 12,
  });
  assert.equal(
    result,
    "w4 w5 w6 'quoted' w8 w9 w10 w11 w12 w13 w14 w15"
  );
});

test('buildFalseInterruptContinueInstruction embeds exact prompt wording', () => {
  const prompt = buildFalseInterruptContinueInstruction('around the solar system');
  assert.equal(
    prompt,
    '(System: The user only made a non-speech or filler sound. Continue exactly where you stopped, starting right after: "around the solar system". Do not greet, apologize, repeat anything or mention the interruption.)'
  );
});

test('shouldClearSuppressOnTranscript clears on longer or new transcript and keeps on identical prefix', () => {
  const state = {
    suppressed: true,
    suppressedAtMs: 1000,
    confirmingTranscript: 'stop talking',
  };

  assert.equal(shouldClearSuppressOnTranscript(state, 'stop talking'), false);
  assert.equal(shouldClearSuppressOnTranscript(state, 'stop'), false);
  assert.equal(shouldClearSuppressOnTranscript(state, 'stop talking please'), true);
  assert.equal(shouldClearSuppressOnTranscript(state, 'tell me a joke'), true);
  assert.equal(shouldClearSuppressOnTranscript(state, '   '), false);

  assert.equal(
    shouldClearSuppressOnTranscript(
      { suppressed: false, suppressedAtMs: null, confirmingTranscript: '' },
      'hello world'
    ),
    false
  );
  assert.equal(
    shouldClearSuppressOnTranscript(
      { suppressed: true, suppressedAtMs: 1000, confirmingTranscript: '' },
      'hello'
    ),
    true
  );
});

test('isSuppressFailsafeExpired expires after 2.5 seconds', () => {
  const state = {
    suppressed: true,
    suppressedAtMs: 10_000,
    confirmingTranscript: 'wait',
  };
  assert.equal(isSuppressFailsafeExpired(state, 10_000 + SUPPRESS_FAILSAFE_MS - 1), false);
  assert.equal(isSuppressFailsafeExpired(state, 10_000 + SUPPRESS_FAILSAFE_MS), true);
  assert.equal(
    isSuppressFailsafeExpired(
      { suppressed: false, suppressedAtMs: 10_000, confirmingTranscript: '' },
      20_000
    ),
    false
  );
});

test('shouldRetryConfirmedInterrupt enforces 8s window, once-only guard, >=2 words, and immediate interrupt check', () => {
  const baseAt = 50_000;
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'tell me about mars', retried: false },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    true
  );

  // Stop keyword with 2+ words is immediate interrupt
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'stop talking', retried: false },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    true
  );

  // Single word even if keyword -> fails >= 2 words check
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'stop', retried: false },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    false
  );

  // Filler / empty -> false
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'mm-hmm yeah', retried: false },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    false
  );
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: '', retried: false },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    false
  );

  // Already retried -> false
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'tell me a joke', retried: true },
      baseAt + 2000,
      isImmediateInterruptTranscript,
      countWords
    ),
    false
  );

  // After 8 seconds -> false
  assert.equal(
    shouldRetryConfirmedInterrupt(
      { at: baseAt, transcript: 'tell me a joke', retried: false },
      baseAt + INTERRUPT_RETRY_WINDOW_MS + 1,
      isImmediateInterruptTranscript,
      countWords
    ),
    false
  );
});

test('buildInterruptedRetryInstruction formats the exact retry system prompt', () => {
  assert.equal(
    buildInterruptedRetryInstruction('play "starboy" please'),
    '(System: The user interrupted you and said: "play \'starboy\' please". Reply to that now, briefly and naturally. Never output <no speech>.)'
  );
});

test('isUnpromptedPostTurnWindow only holds audio during recent silent post-turn gap', () => {
  const now = 100_000;
  assert.equal(isUnpromptedPostTurnWindow(null, now), false);
  assert.equal(
    isUnpromptedPostTurnWindow(
      { normalized: 'hello world', at: now - 300, hadNewInputAfter: false, hadNewAudioAfter: false },
      now
    ),
    true
  );
  assert.equal(
    isUnpromptedPostTurnWindow(
      { normalized: 'hello world', at: now - 300, hadNewInputAfter: true, hadNewAudioAfter: false },
      now
    ),
    false
  );
  assert.equal(
    isUnpromptedPostTurnWindow(
      { normalized: 'hello world', at: now - 300, hadNewInputAfter: false, hadNewAudioAfter: true },
      now
    ),
    false
  );
  assert.equal(
    isUnpromptedPostTurnWindow(
      {
        normalized: 'hello world',
        at: now - DUPLICATE_TURN_WINDOW_MS,
        hadNewInputAfter: false,
        hadNewAudioAfter: false,
      },
      now
    ),
    false
  );
});

test('evaluateDuplicateAiPrefix detects duplicates early and flushes distinct prefixes immediately', () => {
  const now = 50_000;
  const lastTurn = {
    normalized: 'absolutely! everyone needs a little time just to relax and enjoy the moment.',
    at: now - 300,
    hadNewInputAfter: false,
    hadNewAudioAfter: false,
  };

  assert.equal(evaluateDuplicateAiPrefix(lastTurn, 'Ab', now), 'pending');
  assert.equal(evaluateDuplicateAiPrefix(lastTurn, 'Absolutely', now), 'duplicate');
  assert.equal(evaluateDuplicateAiPrefix(lastTurn, 'Oh, want', now), 'distinct');

  // Short previous turn scales threshold down so short duplicates are caught too
  const shortTurn = {
    normalized: 'sure thing!',
    at: now - 200,
    hadNewInputAfter: false,
    hadNewAudioAfter: false,
  };
  assert.equal(evaluateDuplicateAiPrefix(shortTurn, 'Sure th', now), 'duplicate');
  assert.equal(evaluateDuplicateAiPrefix(shortTurn, 'Wait actually', now), 'distinct');

  // Prompted turn is always distinct
  assert.equal(
    evaluateDuplicateAiPrefix({ ...lastTurn, hadNewInputAfter: true }, 'Absolutely', now),
    'distinct'
  );

  // When user audio was already sent after a short Turn 1 (<28 chars), do not falsely
  // suppress a prompted Turn 2 reply that begins with the same acknowledgment phrase.
  const shortAckTurn = {
    normalized: "okay, let's check that.",
    at: now - 400,
    hadNewInputAfter: false,
    hadNewAudioAfter: true,
  };
  assert.equal(
    evaluateDuplicateAiPrefix(shortAckTurn, "Okay, let's check that. Here is step one", now),
    'distinct'
  );
  assert.equal(
    evaluateDuplicateAiPrefix(
      { normalized: 'sure!', at: now - 400, hadNewInputAfter: false, hadNewAudioAfter: true },
      'Sure! What would you like to ask?',
      now
    ),
    'distinct'
  );
  // Long verbatim repeat (>28 chars) even with audio-only is still caught once >= 28..48 chars match
  assert.equal(
    evaluateDuplicateAiPrefix(
      { ...lastTurn, hadNewAudioAfter: true },
      'Absolutely! Everyone needs a little time just to relax and',
      now
    ),
    'duplicate'
  );
});

test('shouldCancelSoftInterruptOnTurnComplete never cancels while user is speaking or right after interrupted turnComplete', () => {
  // User just started speaking (elapsed=229ms), server sent interrupted + turnComplete to close Turn 1:
  // MUST NOT cancel soft interrupt and cut off user mid-sentence.
  assert.equal(
    shouldCancelSoftInterruptOnTurnComplete({
      stillSpeaking: true,
      pauseElapsedMs: 229,
      backchannelTranscriptDuringPause: false,
      serverSentInterruptedDuringPause: true,
      prevTurnAlreadyCompleted: false,
      serverSentReplyOrToolDuringPause: false,
      hasNonBackchannelTranscriptInPause: false,
      sawRealUserTranscriptInPause: false,
    }),
    false
  );

  // Even if speech just paused for a breath at 229ms before transcript arrives, wait for timeout
  assert.equal(
    shouldCancelSoftInterruptOnTurnComplete({
      stillSpeaking: false,
      pauseElapsedMs: 229,
      backchannelTranscriptDuringPause: false,
      serverSentInterruptedDuringPause: true,
      prevTurnAlreadyCompleted: false,
      serverSentReplyOrToolDuringPause: false,
      hasNonBackchannelTranscriptInPause: false,
      sawRealUserTranscriptInPause: false,
    }),
    false
  );

  // Confirmed backchannel after user stopped speaking -> allow clean resume
  assert.equal(
    shouldCancelSoftInterruptOnTurnComplete({
      stillSpeaking: false,
      pauseElapsedMs: 500,
      backchannelTranscriptDuringPause: true,
      serverSentInterruptedDuringPause: true,
      prevTurnAlreadyCompleted: false,
      serverSentReplyOrToolDuringPause: false,
      hasNonBackchannelTranscriptInPause: false,
      sawRealUserTranscriptInPause: false,
    }),
    true
  );

  // Real user transcript or server reply/tool during pause -> never cancel
  assert.equal(
    shouldCancelSoftInterruptOnTurnComplete({
      stillSpeaking: false,
      pauseElapsedMs: 1400,
      backchannelTranscriptDuringPause: false,
      serverSentInterruptedDuringPause: true,
      prevTurnAlreadyCompleted: false,
      serverSentReplyOrToolDuringPause: false,
      hasNonBackchannelTranscriptInPause: true,
      sawRealUserTranscriptInPause: true,
    }),
    false
  );
});

test('isContainedOrRepeatedAiTurn catches punctuation-variant, filler-prefixed, and repeated tail turns without blocking distinct follow-ups', () => {
  const now = 70_000;
  const lastTurn = {
    normalized: 'hey, that sounds great! let me check the queue for you right now.',
    at: now - 500,
    hadNewInputAfter: false,
    hadNewAudioAfter: false,
  };

  // Exact match with different punctuation at turnComplete
  assert.equal(
    isContainedOrRepeatedAiTurn(
      lastTurn,
      'Hey! That sounds great, let me check the queue for you right now?',
      true,
      now
    ),
    true
  );

  // Filler-prefixed repeat caught mid-stream once >= 24 normalized chars
  assert.equal(
    isContainedOrRepeatedAiTurn(
      lastTurn,
      'Oh, hey, that sounds great! Let me check the queue',
      false,
      now
    ),
    true
  );

  // Second-sentence repeat caught mid-stream
  assert.equal(
    isContainedOrRepeatedAiTurn(
      lastTurn,
      'Let me check the queue for you right now.',
      false,
      now
    ),
    true
  );

  // Short turn repeat after hangover/audio flag at turnComplete still caught
  assert.equal(
    isContainedOrRepeatedAiTurn(
      {
        normalized: 'sure thing!',
        at: now - 400,
        hadNewInputAfter: false,
        hadNewAudioAfter: true,
      },
      'Sure thing.',
      true,
      now
    ),
    true
  );

  // Longer genuine reply sharing a short opener must NOT be flagged
  assert.equal(
    isContainedOrRepeatedAiTurn(
      {
        normalized: 'sure!',
        at: now - 400,
        hadNewInputAfter: false,
        hadNewAudioAfter: true,
      },
      'Sure! Here is how you solve that problem in detail.',
      true,
      now
    ),
    false
  );

  // Prompted repeat after genuine user input is allowed
  assert.equal(
    isContainedOrRepeatedAiTurn(
      { ...lastTurn, hadNewInputAfter: true },
      'Hey, that sounds great! Let me check the queue for you right now.',
      true,
      now
    ),
    false
  );
});

test('isContainedOrRepeatedAiTurn suppresses unprompted Nepali paraphrases while allowing distinct or prompted turns', () => {
  const now = 90_000;
  const firstPrompt = {
    normalized: 'कुन गीत बजाउने, नाम भन न!',
    at: now - 2000,
    hadNewInputAfter: false,
    hadNewAudioAfter: false,
  };

  // Unprompted paraphrase diverging on the first word (streaming + turnComplete)
  assert.equal(isContainedOrRepeatedAiTurn(firstPrompt, 'मलाई कुनै खास गीत भन न!', false, now), true);
  assert.equal(isContainedOrRepeatedAiTurn(firstPrompt, 'मलाई कुनै खास गीत भन न!', true, now), true);

  // Suffix repeat
  assert.equal(isContainedOrRepeatedAiTurn(firstPrompt, 'कुनै खास गीत भन न!', true, now), true);

  // Second loop pair from live logs
  const secondPrompt = {
    normalized: 'एउटा गीत छान न!',
    at: now - 2000,
    hadNewInputAfter: false,
    hadNewAudioAfter: false,
  };
  assert.equal(isContainedOrRepeatedAiTurn(secondPrompt, 'कुनै एउटा गीत त रोज न!', false, now), true);
  assert.equal(isContainedOrRepeatedAiTurn(secondPrompt, 'कुनै एउटा गीत त रोज न!', true, now), true);

  // Unrelated follow-up remains allowed
  assert.equal(
    isContainedOrRepeatedAiTurn(firstPrompt, 'Oh, want to play a game?', true, now),
    false
  );

  // Same paraphrase IS allowed after genuine user input
  assert.equal(
    isContainedOrRepeatedAiTurn(
      { ...firstPrompt, hadNewInputAfter: true },
      'मलाई कुनै खास गीत भन न!',
      true,
      now
    ),
    false
  );
});

test('shouldRetryDroppedUserTurn retries intelligible dropped turns once and blocks quiet modes, noise, and repeats', () => {
  const base = {
    transcript: 'Could you play me class 12 English? Okay, just never mind.',
    musicActive: false,
    isVideoFullscreen: false,
    isNapMode: false,
    isBackchannelOnly: false,
    hasLetters: true,
    lastRetriedTranscript: '',
    lastRetriedAt: 0,
    now: 100_000,
  };

  assert.equal(shouldRetryDroppedUserTurn(base), true);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, musicActive: true }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, isVideoFullscreen: true }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, isNapMode: true }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, isBackchannelOnly: true }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, hasLetters: false }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, transcript: '   ' }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, transcript: 'a' }), false);
  assert.equal(shouldRetryDroppedUserTurn({ ...base, transcript: 'um' }), false);

  // Cooldown suppresses immediate duplicate retry of the same normalized transcript
  const normalized = base.transcript.toLowerCase().replace(/\s+/g, ' ');
  assert.equal(
    shouldRetryDroppedUserTurn({
      ...base,
      lastRetriedTranscript: normalized,
      lastRetriedAt: 90_000,
    }),
    false
  );
  // Allowed again once cooldown expires
  assert.equal(
    shouldRetryDroppedUserTurn({
      ...base,
      lastRetriedTranscript: normalized,
      lastRetriedAt: 84_000,
    }),
    true
  );

  // Single meaningful 4+ char word still qualifies
  assert.equal(shouldRetryDroppedUserTurn({ ...base, transcript: 'Hello' }), true);
});

test('buildDroppedUserTurnRetryInstruction includes trimmed user speech and cancellation guidance', () => {
  const prompt = buildDroppedUserTurnRetryInstruction(
    '  Could you play me class 12 English? Okay, just never mind.  '
  );
  assert.ok(prompt.includes('"Could you play me class 12 English? Okay, just never mind."'));
  assert.ok(prompt.includes('even if they canceled or changed their mind'));
});

