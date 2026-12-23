import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HINDI_TO_NEPALI_TOKENS,
  MATCH_KEY_PHONETIC_MAP,
  normalizeBaselineText,
  normalizeNepali,
} from './nepaliNormalizer.ts';

test('table sizes match CATTECH_Research Cell 329 exactly', () => {
  assert.equal(Object.keys(HINDI_TO_NEPALI_TOKENS).length, 14);
  assert.equal(Object.keys(MATCH_KEY_PHONETIC_MAP).length, 19);
});

test('Stage 1 matches Python Cell 20 normalize_text order (NFKC -> strip \\p{P} -> collapse whitespace)', () => {
  assert.equal(normalizeBaselineText('  आज, मौसम कस्तो छ? — ठीक!  '), 'आज मौसम कस्तो छ ठीक');
  const res = normalizeNepali('आज, मौसम कस्तो छ?  (ठीक!)');
  assert.equal(res.displayText, 'आज मौसम कस्तो छ ठीक');
});

test('strips \\uFFFD, zero-width chars, nukta marks, and embedded Arabic inside Nepali tokens', () => {
  const res = normalizeNepali('किلो \uFFFD क़\u200Bख़ ग़ज़ ड़ ढ़ फ़');
  assert.equal(res.displayText, 'किो कख गज ड ढ फ');
  assert.equal(res.stats.nuktaFolded, 7);
  // Arabic ل inside किلो + replacement char \uFFFD
  assert.equal(res.stats.strayCharsRemoved, 2);
  assert.equal(res.stats.hindiTokensReplaced, 0);
});

test('keepLatin preserves standalone Latin tokens by default and strips when false', () => {
  const input = 'मलाई jazz गीत मन पर्छ';
  assert.equal(normalizeNepali(input).displayText, 'मलाई jazz गीत मन पर्छ');
  const stripped = normalizeNepali(input, { keepLatin: false });
  assert.equal(stripped.displayText, 'मलाई गीत मन पर्छ');
  assert.equal(stripped.stats.devanagariRatio, 1);
  assert.equal(stripped.stats.strayCharsRemoved, 4);
});

test('Stage 2 applies all 14 Cell 329 Hindi-to-Nepali pairs ONLY for ne or mixed hints', () => {
  const input = 'मैं है हैं और नहीं में हूँ भायो गये लिए अगर पहले रह रते हैरान औरत मैले';
  const expected = 'म छ छन् र होइन मा छु भयो गए लागि यदि पहिले र र हैरान औरत मैले';

  for (const hint of ['ne', 'mixed'] as const) {
    const res = normalizeNepali(input, { languageHint: hint });
    assert.equal(res.displayText, expected);
    assert.equal(res.stats.hindiTokensReplaced, 14);
  }

  for (const hint of ['hi', 'en', 'mai', 'bho', 'unknown', undefined] as const) {
    const res = normalizeNepali(input, { languageHint: hint });
    assert.equal(res.displayText, input);
    assert.equal(res.stats.hindiTokensReplaced, 0);
  }
});

test('rejoins split Nepali postpositions when languageHint is ne or mixed', () => {
  const res = normalizeNepali('म लाई घर बाट किताब को नाम भन', { languageHint: 'ne' });
  assert.equal(res.displayText, 'मलाई घरबाट किताबको नाम भन');
  assert.equal(res.stats.postpositionsRejoined, 3);

  // Does not falsely rejoin when languageHint is hi or omitted
  const untouched = normalizeNepali('म लाई घर बाट', { languageHint: 'hi' });
  assert.equal(untouched.displayText, 'म लाई घर बाट');
  assert.equal(untouched.stats.postpositionsRejoined, 0);
});

test('matchKey strips spaces and applies all 19 Cell 329 phonetic rules without mutating displayText', () => {
  const res = normalizeNepali('भात र बात, खाना, छ, झ, ठ, थ, ध, घ, ढ, फ, शोषण, वन, आँखा');
  assert.equal(res.displayText, 'भात र बात खाना छ झ ठ थ ध घ ढ फ शोषण वन आँखा');
  assert.equal(res.matchKey, 'बातरबातकानाचजटतदगडपसोसणबनआका');

  // भात and बात remain distinct in displayText but match identically in matchKey
  const bhat = normalizeNepali('भात');
  const baat = normalizeNepali('बात');
  assert.notEqual(bhat.displayText, baat.displayText);
  assert.equal(bhat.matchKey, baat.matchKey);

  // Virama (्) and anusvara (ं) are dropped only in matchKey
  const virama = normalizeNepali('नमस्ते');
  assert.equal(virama.displayText, 'नमस्ते');
  assert.equal(virama.matchKey, 'नमसते');
});

test('displayText is idempotent and English text remains intact', () => {
  const samples = [
    'Play the next song please',
    'मैं घर में हूँ और आज मौसम कस्तो छ?',
    'किلो \uFFFD म लाई घर बाट भायो गये',
  ];
  for (const sample of samples) {
    const once = normalizeNepali(sample, { languageHint: 'ne' });
    const twice = normalizeNepali(once.displayText, { languageHint: 'ne' });
    assert.equal(twice.displayText, once.displayText);
    assert.equal(twice.stats.hindiTokensReplaced, 0);
    assert.equal(twice.stats.strayCharsRemoved, 0);
    assert.equal(twice.stats.postpositionsRejoined, 0);
    assert.equal(twice.stats.nuktaFolded, 0);
  }
});

test('teen code-switched Nepali preserves English tokens and distinct consonants in displayText', () => {
  const input = 'यार आजको vibe कस्तो छ bro, मलाई chill संगीत र खाना भात बात फल सहर मन पर्छ';
  const res = normalizeNepali(input, { languageHint: 'mixed' });
  assert.equal(
    res.displayText,
    'यार आजको vibe कस्तो छ bro मलाई chill संगीत र खाना भात बात फल सहर मन पर्छ'
  );
  assert.equal(res.stats.hindiTokensReplaced, 0);
});

