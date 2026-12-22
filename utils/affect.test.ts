import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeQuestionOffAt,
  countWords,
  endsWithQuestionMark,
  extractLatestPhrase,
  getTrailingQuestionIndex,
  hasLatinOrDevanagariLetters,
  isBackchannelOnlyTranscript,
  isExplicitEmotionCommand,
  isImmediateInterruptTranscript,
  quickAffect,
} from './affect';

test('endsWithQuestionMark checks final sentence after trimming spaces, closing quotes/brackets, and emoji', () => {
  assert.equal(endsWithQuestionMark('How are you?'), true);
  assert.equal(endsWithQuestionMark('How are you？'), true);
  assert.equal(endsWithQuestionMark('Really? 😊✨ '), true);
  assert.equal(endsWithQuestionMark('She asked "Why?"'), true);
  assert.equal(endsWithQuestionMark('Are you sure? ) '), true);
  assert.equal(endsWithQuestionMark('Step 1️⃣? 1️⃣ '), true);

  assert.equal(endsWithQuestionMark('Why? Because I like it.'), false);
  assert.equal(endsWithQuestionMark('Hello there!'), false);
  assert.equal(endsWithQuestionMark('Are you ok? Let me check'), false);
  assert.equal(endsWithQuestionMark(''), false);

  assert.equal(getTrailingQuestionIndex('Why? 😊'), 3);
  assert.equal(getTrailingQuestionIndex('Why? Yes'), -1);
});

test('computeQuestionOffAt enforces 1.2s min, 3.5s max, 1.5s post-speech, and more-text cutoff', () => {
  // Stops speaking at 200ms -> 200 + 1500 = 1700ms (>= 1200ms min, < 3500ms max)
  assert.equal(
    computeQuestionOffAt({ startedAt: 0, moreTextAt: null, stoppedSpeakingAt: 200 }),
    1700
  );

  // Stops speaking before question appeared (-500ms) -> 1200ms min hold wins over 1000ms
  assert.equal(
    computeQuestionOffAt({ startedAt: 0, moreTextAt: null, stoppedSpeakingAt: -500 }),
    1200
  );

  // Keeps speaking -> caps at 3500ms
  assert.equal(
    computeQuestionOffAt({ startedAt: 0, moreTextAt: null, stoppedSpeakingAt: null }),
    3500
  );

  // More text arrives early (300ms) -> waits until 1200ms min hold
  assert.equal(
    computeQuestionOffAt({ startedAt: 0, moreTextAt: 300, stoppedSpeakingAt: null }),
    1200
  );

  // More text arrives at 2100ms while speaking -> turns off at 2100ms
  assert.equal(
    computeQuestionOffAt({ startedAt: 0, moreTextAt: 2100, stoppedSpeakingAt: null }),
    2100
  );
});

test('quickAffect handles explicit commands in English, Hindi, and Nepali with level 2, conf 1', () => {
  assert.deepEqual(quickAffect('be sad', 'user'), { emotion: 'sad', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('look angry right now', 'user'), { emotion: 'angry', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('show me happy', 'user'), { emotion: 'happy', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('act loving please', 'user'), { emotion: 'affection', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('उदास हो जाओ', 'user'), { emotion: 'sad', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('गुस्सा करो', 'user'), { emotion: 'angry', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('खुश हो जाओ', 'user'), { emotion: 'happy', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('रिसाउ', 'user'), { emotion: 'angry', level: 2, conf: 1 });
  assert.deepEqual(quickAffect('खुसी हुनुहोस्', 'user'), { emotion: 'happy', level: 2, conf: 1 });

  assert.equal(isExplicitEmotionCommand('be playful'), true);
  assert.equal(isExplicitEmotionCommand('I am sad'), false);
});

test('quickAffect handles user feelings across English, Hindi, and Nepali, and ignores questions', () => {
  assert.deepEqual(quickAffect('I feel so sad and lonely today', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('my dog died yesterday', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('मलाई धेरै दुख लाग्यो', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('आज मन उदास छ', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('I am so frustrated, I hate this', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('मुझे बहुत गुस्सा आ रहा है', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('मलाई रिस उठ्यो', 'user'), {
    emotion: 'worried',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('I am really scared and anxious', 'user'), {
    emotion: 'worried',
    level: 2,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('मलाई धेरै डर लाग्यो', 'user'), {
    emotion: 'worried',
    level: 2,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('haha that was lol', 'user'), {
    emotion: 'playful',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('हाहा क्या बात है', 'user'), {
    emotion: 'playful',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('tell me a joke', 'user'), {
    emotion: 'playful',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('चुट्किला भन', 'user'), {
    emotion: 'playful',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('that was so funny', 'model'), {
    emotion: 'playful',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('I have great news, this is amazing!', 'user'), {
    emotion: 'happy',
    level: 2,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('धन्यवाद तिमीलाई धेरै माया गर्छु', 'user'), {
    emotion: 'affection',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('wow no way!', 'user'), {
    emotion: 'surprised',
    level: 1,
    conf: 0.85,
  });
  assert.deepEqual(quickAffect('अरे ओहो अचम्म', 'user'), {
    emotion: 'surprised',
    level: 1,
    conf: 0.85,
  });

  // Never classify text ending with '?'
  assert.equal(quickAffect('Why are you sad?', 'user'), null);
  assert.equal(quickAffect('Can you look angry？😊', 'user'), null);
  assert.equal(quickAffect("I'm not sad anymore", 'user'), null);
});

test('extractLatestPhrase and countWords return the trailing sentence/phrase cleanly', () => {
  assert.equal(extractLatestPhrase('Hello there. My dog died'), 'My dog died');
  assert.equal(extractLatestPhrase('Are you okay? I am sorry'), 'I am sorry');
  assert.equal(extractLatestPhrase('Are you okay?'), 'Are you okay?');
  assert.equal(countWords('one two three four'), 4);
  assert.equal(countWords('मलाई धेरै दुख छ'), 4);
});

test('isBackchannelOnlyTranscript distinguishes fillers/backchannels from real commands', () => {
  assert.equal(isBackchannelOnlyTranscript('hmm'), true);
  assert.equal(isBackchannelOnlyTranscript('Hmm...'), true);
  assert.equal(isBackchannelOnlyTranscript('hmmmmmm'), true);
  assert.equal(isBackchannelOnlyTranscript('hum'), true);
  assert.equal(isBackchannelOnlyTranscript('uh-huh'), true);
  assert.equal(isBackchannelOnlyTranscript('mm-hmm yeah'), true);
  assert.equal(isBackchannelOnlyTranscript('okay'), true);
  assert.equal(isBackchannelOnlyTranscript('i see'), true);
  assert.equal(isBackchannelOnlyTranscript('हम्'), true);
  assert.equal(isBackchannelOnlyTranscript('हाँ अच्छा'), true);

  assert.equal(isBackchannelOnlyTranscript('stop'), false);
  assert.equal(isBackchannelOnlyTranscript('no wait'), false);
  assert.equal(isBackchannelOnlyTranscript('hmm what is that?'), false);
  assert.equal(isBackchannelOnlyTranscript('okay play jazz'), false);
  assert.equal(isBackchannelOnlyTranscript('yes'), false);
});

test('isImmediateInterruptTranscript immediately confirms explicit commands and multi-word speech while deferring fillers or ambiguous 1-2 word mutters', () => {
  assert.equal(isImmediateInterruptTranscript('hmm'), false);
  assert.equal(isImmediateInterruptTranscript('hum'), false);
  assert.equal(isImmediateInterruptTranscript('yeah okay'), false);
  assert.equal(isImmediateInterruptTranscript('yes'), false);

  assert.equal(isImmediateInterruptTranscript('stop'), true);
  assert.equal(isImmediateInterruptTranscript('wait'), true);
  assert.equal(isImmediateInterruptTranscript('hey cattech'), true);
  assert.equal(isImmediateInterruptTranscript('hmm what is that?'), true);
  assert.equal(isImmediateInterruptTranscript('tell me a joke'), true);
  assert.equal(isImmediateInterruptTranscript('play jazz music'), true);
  assert.equal(isImmediateInterruptTranscript('मलाई गीत सुनाउ'), true);

  // Non-Latin/non-Devanagari scripts and noise tags must be rejected as noise
  assert.equal(hasLatinOrDevanagariLetters('안녕하세요'), false);
  assert.equal(hasLatinOrDevanagariLetters('สวัสดีครับ'), false);
  assert.equal(hasLatinOrDevanagariLetters('你好世界'), false);
  assert.equal(hasLatinOrDevanagariLetters('<noise> 123 ...'), false);
  assert.equal(hasLatinOrDevanagariLetters('hello'), true);
  assert.equal(hasLatinOrDevanagariLetters('नमस्ते'), true);

  assert.equal(isImmediateInterruptTranscript('안녕하세요 반갑습니다 정말'), false);
  assert.equal(isImmediateInterruptTranscript('สวัสดีครับ วันนี้'), false);
  assert.equal(isImmediateInterruptTranscript('你好 我 想 听歌'), false);
  assert.equal(isImmediateInterruptTranscript('<noise> 123 456 789'), false);
});
