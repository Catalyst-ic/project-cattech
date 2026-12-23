import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyLanguage } from './textLanguageId.ts';

test('classifies all required Nepali example sentences as ne', () => {
  for (const text of [
    'आज मौसम कस्तो छ?',
    'मलाई एउटा गीत बजाइदिनुहोस्',
    'तपाईंको नाम के हो?',
  ]) {
    const res = classifyLanguage(text);
    assert.equal(res.lang, 'ne', `Expected ne for "${text}", got ${res.lang} (${JSON.stringify(res.scores)})`);
    assert.ok(res.confidence > 0.4);
  }
});

test('classifies all required Hindi example sentences as hi', () => {
  for (const text of [
    'आज मौसम कैसा है?',
    'मुझे एक गाना चलाकर दो',
    'आपका नाम क्या है?',
  ]) {
    const res = classifyLanguage(text);
    assert.equal(res.lang, 'hi', `Expected hi for "${text}", got ${res.lang} (${JSON.stringify(res.scores)})`);
    assert.ok(res.confidence > 0.4);
  }
});

test('classifies Maithili, Bhojpuri, and English example sentences accurately', () => {
  assert.equal(classifyLanguage('अहाँ कोना छी?').lang, 'mai');
  assert.equal(classifyLanguage('रउआ कइसन बानी?').lang, 'bho');
  assert.equal(classifyLanguage('play the next song').lang, 'en');
});

test('handles ambiguous single words without confidently picking Nepali or Hindi', () => {
  for (const word of ['गाना', 'हो', 'को', 'ले', 'कहाँ', 'यो', '']) {
    const res = classifyLanguage(word);
    assert.ok(
      res.lang === 'unknown' || res.lang === 'mixed',
      `Expected unknown/mixed for "${word}", got ${res.lang}`
    );
  }
});

test('detects mixed Hindi-English and Nepali-Hindi utterances as mixed', () => {
  const hiEn = classifyLanguage('मैं happy हूँ');
  assert.equal(hiEn.lang, 'mixed', `Expected mixed for Hindi-English, got ${hiEn.lang} (${JSON.stringify(hiEn.scores)})`);

  const neHi = classifyLanguage('मलाई यह गाना पसंद है');
  assert.equal(neHi.lang, 'mixed', `Expected mixed for Nepali-Hindi, got ${neHi.lang} (${JSON.stringify(neHi.scores)})`);
});

test('recognizes Hindi and Nepali suffix/phrase patterns', () => {
  assert.equal(classifyLanguage('गाना चला कीजिए').lang, 'hi');
  assert.equal(classifyLanguage('गीत सुनाइदिनुहोस्').lang, 'ne');
  assert.equal(classifyLanguage('मैं जा रहा हूँ').lang, 'hi');
});
