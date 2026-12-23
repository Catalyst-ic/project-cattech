/**
 * Pure TypeScript lexical language identifier for Nepali, Hindi, English, Maithili, and Bhojpuri.
 * No browser or Node APIs.
 *
 * Uses weighted whole-token markers (strong = 2, medium = 1), multi-word phrases,
 * verb/imperative suffix patterns, and Latin-letter ratio for English.
 * Ambiguous shared words (e.g., हो, को, ले, कहाँ, यो, र, गाना) are intentionally excluded.
 */

export type DetectedLanguage = 'ne' | 'hi' | 'en' | 'mai' | 'bho' | 'mixed' | 'unknown';

export interface LanguageScores {
  ne: number;
  hi: number;
  en: number;
  mai: number;
  bho: number;
}

export interface LanguageIdResult {
  lang: DetectedLanguage;
  scores: LanguageScores;
  confidence: number;
}

const STRONG = 2;
const MEDIUM = 1;
const MIN_MARGIN = 1.5;

const WORD_TOKEN_RE = /[\p{L}\p{M}]+/gu;
const LATIN_LETTER_RE = /[A-Za-z]/;
const LETTER_RE = /\p{L}/u;
const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;

/** Nepali markers (strong=2, medium=1). Excludes ambiguous हो, को, ले, कहाँ, यो, र. */
const NEPALI_STRONG: ReadonlySet<string> = new Set([
  'छ', 'छन्', 'छु', 'छौ', 'छैन', 'छैनन्', 'छैनौं',
  'होइन', 'हुन्छ', 'हुँदैन', 'हुन्न',
  'गर्नुहोस्', 'बजाइदिनुहोस्', 'दिनुहोस्', 'भन्नुहोस्', 'सुनाइदिनुहोस्',
  'गरेको', 'भएको', 'दिएको', 'लिएको', 'भनेको',
  'मलाई', 'तपाईं', 'तपाईंको', 'तपाईंलाई', 'तिम्रो', 'मेरो', 'हाम्रो', 'हामी',
  'एउटा', 'कस्तो', 'कस्ती', 'कस्ता', 'कसरी', 'कहिले', 'कति',
  'भनेर', 'भन्ने', 'रहेछ', 'पर्छ', 'सक्छु', 'सक्छ', 'थियो', 'थिए', 'थियौं',
]);

const NEPALI_MEDIUM: ReadonlySet<string> = new Set([
  'तिमी', 'भयो', 'किन', 'पनि', 'अनि', 'तर', 'हजुर', 'ल',
  'लाई', 'बाट', 'सँग', 'संग', 'माथि', 'तल', 'राम्रो', 'धेरै',
  'अहिले', 'भोलि', 'हिजो', 'उनको', 'उसको', 'भन्छु', 'गर्छु',
  'गर्ने', 'हुने', 'गरेर', 'लागि', 'सबै', 'नराम्रो',
]);

const NEPALI_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ['के', 'हो'],
  ['के', 'छ'],
  ['कस्तो', 'छ'],
  ['ठीक', 'छ'],
  ['ठिक', 'छ'],
];

/** Hindi markers (strong=2, medium=1). Excludes ambiguous हो, को, ले, कहाँ, यो, आज, मौसम, नाम, गाना. */
const HINDI_STRONG: ReadonlySet<string> = new Set([
  'है', 'हैं', 'हूँ', 'था', 'थी', 'थे', 'नहीं',
  'मैं', 'मुझे', 'तुम्हें', 'तुम्हारा', 'तुम्हारी', 'तुम्हारे',
  'आप', 'आपका', 'आपकी', 'आपके', 'मेरा', 'मेरी', 'मेरे',
  'हमारा', 'हमारी', 'हमारे',
  'क्या', 'कैसा', 'कैसी', 'कैसे', 'क्यों', 'कितना', 'कितनी', 'कितने',
  'और', 'लेकिन', 'किंतु', 'परंतु',
  'कीजिए', 'दीजिए', 'लीजिए', 'बताइए', 'बजाइए', 'सुनाइए',
  'चलाकर', 'बजाकर', 'बजाओ', 'सुनाओ', 'दिखाओ',
  'रहा', 'रही', 'रहे',
]);

const HINDI_MEDIUM: ReadonlySet<string> = new Set([
  'तुम', 'कब', 'कौन', 'फिर', 'भी', 'जी',
  'एक', 'दो', 'करो', 'बताओ', 'अच्छा', 'बहुत',
  'अभी', 'कल', 'वहाँ', 'करना', 'होना', 'जाना',
  'सकता', 'सकती', 'सकते', 'वाला', 'वाली', 'वाले',
  'कुछ', 'सब', 'मगर',
  'भायो', 'गये', 'लिए', 'अगर', 'पहले', 'रह', 'रते',
]);

const HINDI_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ['ता', 'है'],
  ['ती', 'है'],
  ['ते', 'हैं'],
  ['रहा', 'हूँ'],
  ['रही', 'हूँ'],
  ['रहा', 'है'],
  ['रही', 'है'],
  ['रहे', 'हैं'],
  ['कर', 'दो'],
];

/** Maithili markers. */
const MAITHILI_STRONG: ReadonlySet<string> = new Set([
  'अहाँ', 'अहाँक', 'हमर', 'हमरा', 'छी', 'छै', 'छथि', 'छथिन',
  'कोना', 'नहि', 'कतय', 'भेल', 'कथी', 'कतेक', 'केहन', 'कहिया',
  'अइछ', 'छल', 'छलहुँ',
]);

const MAITHILI_MEDIUM: ReadonlySet<string> = new Set([
  'हम', 'तखन', 'आब', 'ओहि', 'एहि', 'अपन', 'बड़', 'निक',
]);

/** Bhojpuri markers. */
const BHOJPURI_STRONG: ReadonlySet<string> = new Set([
  'रउआ', 'राउर', 'हमार', 'बानी', 'बाटे', 'बा', 'बाड़', 'बाड़े', 'बाड़ी', 'बाडू',
  'कइसे', 'कइसन', 'कहवाँ', 'काहे', 'नाहीं', 'नइखे', 'होखी',
]);

const BHOJPURI_MEDIUM: ReadonlySet<string> = new Set([
  'तोहार', 'तोहरा', 'ओकर', 'एकर', 'कवन', 'केतना', 'तहरा', 'रउरा',
]);

const BHOJPURI_PHRASES: ReadonlyArray<readonly [string, string]> = [
  ['का', 'हो'],
];

function scorePhraseList(
  tokens: string[],
  phrases: ReadonlyArray<readonly [string, string]>,
  weight: number
): number {
  let total = 0;
  for (let i = 0; i < tokens.length - 1; i++) {
    const a = tokens[i];
    const b = tokens[i + 1];
    for (const [p1, p2] of phrases) {
      if (a === p1 && b === p2) {
        total += weight;
        break;
      }
    }
  }
  return total;
}

function scoreSuffixes(tokens: string[], alreadyNe: ReadonlySet<number>, alreadyHi: ReadonlySet<number>) {
  let ne = 0;
  let hi = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    // Nepali verb & imperative suffixes (only when not already scored as exact marker).
    if (!alreadyNe.has(i)) {
      if (tok.length > 4 && tok.endsWith('नुहोस्')) {
        ne += STRONG;
      } else if (
        tok.length > 3 &&
        (tok.endsWith('छु') || tok.endsWith('छन्') || tok.endsWith('छौ') || tok.endsWith('छैन'))
      ) {
        ne += MEDIUM;
      }
    }

    // Hindi polite imperative suffixes.
    if (!alreadyHi.has(i)) {
      if (
        tok.length > 4 &&
        (tok.endsWith('कीजिए') || tok.endsWith('दीजिए') || tok.endsWith('लीजिए') || tok.endsWith('आइए'))
      ) {
        hi += STRONG;
      }
    }

    // Hindi progressive/habitual bigram endings (e.g., चलता है, बोलता हूँ, पढ़ती है).
    if (i < tokens.length - 1) {
      const next = tokens[i + 1];
      if (
        tok.length >= 3 &&
        ((tok.endsWith('ता') && (next === 'है' || next === 'हूँ' || next === 'था')) ||
          (tok.endsWith('ती') && (next === 'है' || next === 'हूँ' || next === 'थी')) ||
          (tok.endsWith('ते') && (next === 'हैं' || next === 'थे')))
      ) {
        hi += MEDIUM;
      }
    }
  }

  return { ne, hi };
}

function roundScore(n: number): number {
  return Math.round(n * 100) / 100;
}

export function classifyLanguage(text: string): LanguageIdResult {
  const cleaned = (text ?? '').normalize('NFC').replace(ZERO_WIDTH_RE, '').trim();
  const scores: LanguageScores = { ne: 0, hi: 0, en: 0, mai: 0, bho: 0 };

  if (!cleaned) {
    return { lang: 'unknown', scores, confidence: 0 };
  }

  const tokens = cleaned.match(WORD_TOKEN_RE) ?? [];
  if (tokens.length === 0) {
    return { lang: 'unknown', scores, confidence: 0 };
  }

  // Whole-token marker scoring.
  const matchedNe = new Set<number>();
  const matchedHi = new Set<number>();

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (NEPALI_STRONG.has(tok)) {
      scores.ne += STRONG;
      matchedNe.add(i);
    } else if (NEPALI_MEDIUM.has(tok)) {
      scores.ne += MEDIUM;
      matchedNe.add(i);
    }

    if (HINDI_STRONG.has(tok)) {
      scores.hi += STRONG;
      matchedHi.add(i);
    } else if (HINDI_MEDIUM.has(tok)) {
      scores.hi += MEDIUM;
      matchedHi.add(i);
    }

    if (MAITHILI_STRONG.has(tok)) {
      scores.mai += STRONG;
    } else if (MAITHILI_MEDIUM.has(tok)) {
      scores.mai += MEDIUM;
    }

    if (BHOJPURI_STRONG.has(tok)) {
      scores.bho += STRONG;
    } else if (BHOJPURI_MEDIUM.has(tok)) {
      scores.bho += MEDIUM;
    }
  }

  // Multi-word phrase scoring.
  scores.ne += scorePhraseList(tokens, NEPALI_PHRASES, STRONG);
  scores.hi += scorePhraseList(tokens, HINDI_PHRASES, STRONG);
  scores.bho += scorePhraseList(tokens, BHOJPURI_PHRASES, STRONG);

  // Suffix pattern scoring.
  const suffixBoost = scoreSuffixes(tokens, matchedNe, matchedHi);
  scores.ne += suffixBoost.ne;
  scores.hi += suffixBoost.hi;

  // Latin-letter ratio scoring for English.
  let totalLetters = 0;
  let latinLetters = 0;
  for (const ch of Array.from(cleaned)) {
    if (LETTER_RE.test(ch)) {
      totalLetters += 1;
      if (LATIN_LETTER_RE.test(ch)) {
        latinLetters += 1;
      }
    }
  }
  const latinWords = tokens.filter((tok) => /^[A-Za-z]+$/.test(tok));
  if (totalLetters > 0 && latinWords.length > 0) {
    const latinRatio = latinLetters / totalLetters;
    if (latinRatio >= 0.75) {
      // Predominantly English text.
      scores.en = Math.max(STRONG, Math.min(6, latinWords.length));
    } else if (latinRatio >= 0.25) {
      // Significant English presence alongside another script (code-mixed).
      scores.en = roundScore(latinRatio * 6);
    }
  }

  scores.ne = roundScore(scores.ne);
  scores.hi = roundScore(scores.hi);
  scores.en = roundScore(scores.en);
  scores.mai = roundScore(scores.mai);
  scores.bho = roundScore(scores.bho);

  const candidates: Array<{ lang: keyof LanguageScores; score: number }> = [
    { lang: 'ne', score: scores.ne },
    { lang: 'hi', score: scores.hi },
    { lang: 'en', score: scores.en },
    { lang: 'mai', score: scores.mai },
    { lang: 'bho', score: scores.bho },
  ];
  const ranked = candidates.sort((a, b) => b.score - a.score);

  const top = ranked[0];
  const second = ranked[1];

  if (top.score <= 0) {
    return { lang: 'unknown', scores, confidence: 0 };
  }

  const margin = top.score - second.score;
  if (margin < MIN_MARGIN) {
    const confidence = roundScore(Math.max(0, Math.min(0.49, margin / (top.score + 1))));
    return { lang: 'mixed', scores, confidence };
  }

  const confidence = roundScore(Math.min(1, margin / (top.score + 1)));
  return { lang: top.lang, scores, confidence };
}
