/**
 * Pure TypeScript Nepali text normalizer (no browser or Node APIs).
 *
 * Ported directly from CATTECH_Whisper_Baseline_Experiment.ipynb:
 *   - Cell 20 normalize_text():  NFKC -> remove Unicode punctuation (\p{P}) -> collapse whitespace
 *   - Cell 329 hindi_to_nepali:  complete 14-pair Hindi-to-Nepali whole-token table
 *   - Cell 329 phonetic_map:     complete 19-entry Devanagari phonetic folding table
 *
 * Two outputs are preserved because phonetic collapsing merges distinct words
 * (e.g., भात "rice" vs बात "talk"):
 *   - displayText: NFKC -> remove \p{P} -> strip \uFFFD / stray non-Devanagari chars inside Nepali tokens
 *                  -> rejoin split Nepali postpositions (when hint is 'ne'/'mixed')
 *                  -> Hindi-to-Nepali whole-token replacements (ONLY when hint is 'ne' or 'mixed')
 *                  -> collapse whitespace. NEVER applies phonetic consonant collapsing.
 *   - matchKey:    displayText -> remove all spaces -> apply Cell 329 phonetic_map.
 *                  Use ONLY for fuzzy matching, space-invariant comparison, and scoring.
 */

export type LanguageHint = 'ne' | 'hi' | 'en' | 'mai' | 'bho' | 'mixed' | 'unknown';

export interface NormalizeNepaliOptions {
  /** Keep standalone ASCII Latin tokens [A-Za-z] during cleanup. Defaults to true. */
  keepLatin?: boolean;
  /**
   * Controls Stage 2 (split postposition rejoining & Hindi -> Nepali whole-token replacement):
   *  - 'ne' | 'mixed': apply when Devanagari is present
   *  - 'hi' | 'en' | 'mai' | 'bho' | 'unknown' | undefined: do not apply
   */
  languageHint?: LanguageHint;
}

export interface ReplacedTokenStat {
  from: string;
  to: string;
  count: number;
}

export interface NormalizeNepaliStats {
  hindiTokensReplaced: number;
  strayCharsRemoved: number;
  postpositionsRejoined: number;
  nuktaFolded: number;
  replaced: ReplacedTokenStat[];
  devanagariRatio: number;
  tokenCount: number;
}

export interface NormalizeNepaliResult {
  displayText: string;
  matchKey: string;
  stats: NormalizeNepaliStats;
}

/**
 * Cell 329 exact Hindi -> Nepali whole-token replacement table (14 pairs).
 * Applied strictly on whole tokens (never inside a word).
 */
export const HINDI_TO_NEPALI_TOKENS: Readonly<Record<string, string>> = {
  'मैं': 'म',
  'है': 'छ',
  'हैं': 'छन्',
  'और': 'र',
  'नहीं': 'होइन',
  'में': 'मा',
  'हूँ': 'छु',
  'भायो': 'भयो',
  'गये': 'गए',
  'लिए': 'लागि',
  'अगर': 'यदि',
  'पहले': 'पहिले',
  'रह': 'र',
  'रते': 'र',
};

/**
 * Cell 329 exact phonetic map (19 entries) applied ONLY to matchKey (never displayText).
 * Includes aspirated/unaspirated consonant pairs, sibilants, व/ब, nukta-ड/ढ, and nasal/virama marks.
 */
export const MATCH_KEY_PHONETIC_MAP: Readonly<Record<string, string>> = {
  'भ': 'ब',
  'घ': 'ग',
  'ध': 'द',
  'ढ': 'ड',
  'झ': 'ज',
  'ख': 'क',
  'छ': 'च',
  'ठ': 'ट',
  'थ': 'त',
  'फ': 'प',
  'श': 'स',
  'ष': 'स',
  'व': 'ब',
  'ड़': 'ड',
  'ढ़': 'ड',
  'ँ': '',
  'ं': '',
  'ः': '',
  '्': '',
};

/**
 * Precomposed Devanagari nukta characters folded to base letters in displayText cleanup
 * (matches Cell 329 `.replace('\u093c', '')` after NFKC/NFD).
 */
const PRECOMPOSED_NUKTA_MAP: Readonly<Record<string, string>> = {
  '\u0958': 'क', // क़
  '\u0959': 'ख', // ख़
  '\u095A': 'ग', // ग़
  '\u095B': 'ज', // ज़
  '\u095C': 'ड', // ड़
  '\u095D': 'ढ', // ढ़
  '\u095E': 'फ', // फ़
};

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g;
const UNICODE_PUNCT_RE = /\p{P}/gu;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const DEVANAGARI_ONLY_CHAR_RE = /[\u0900-\u097F]/;
const ASCII_DIGIT_RE = /[0-9]/;
const LATIN_ONLY_TOKEN_RE = /^[A-Za-z0-9]+$/;
const LETTER_RE = /\p{L}/u;
const WORD_TOKEN_RE = /[\p{L}\p{M}\p{N}]+/gu;

/**
 * Common Nepali bound postpositions that raw ASR frequently splits off as separate tokens
 * (e.g., "म लाई" -> "मलाई", "घर बाट" -> "घरबाट", "घर मा" -> "घरमा").
 */
export const SPLIT_NEPALI_POSTPOSITIONS: ReadonlySet<string> = new Set([
  'लाई',
  'बाट',
  'देखि',
  'सँग',
  'संग',
  'मा',
  'को',
  'ले',
  'का',
  'की',
]);

/** Words that should NOT have a following postposition attached onto them. */
const NO_ATTACH_PREV_TOKENS: ReadonlySet<string> = new Set([
  'र',
  'तर',
  'अनि',
  'पनि',
  'वा',
  'कि',
  'छ',
  'छन्',
  'छु',
  'छौ',
  'छैन',
  'हो',
  'होइन',
  'भयो',
  'के',
  'न',
  'मैं',
  'है',
  'हैं',
  'और',
  'नहीं',
  'में',
  'हूँ',
]);

/** Exact Cell 20 baseline normalizer: NFKC -> remove Unicode punctuation (\p{P}) -> collapse whitespace. */
export function normalizeBaselineText(text: string): string {
  return String(text ?? '')
    .normalize('NFKC')
    .replace(UNICODE_PUNCT_RE, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeNepali(
  text: string,
  options: NormalizeNepaliOptions = {}
): NormalizeNepaliResult {
  const keepLatin = options.keepLatin !== false;
  const languageHint = options.languageHint;

  // Stage 1: Exact Python Cell 20 order: NFKC -> remove Unicode punctuation (\p{P}) -> collapse whitespace.
  let stage1 = String(text ?? '')
    .normalize('NFKC')
    .replace(UNICODE_PUNCT_RE, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip zero-width / invisible characters.
  stage1 = stage1.replace(ZERO_WIDTH_RE, '');

  // Strip broken Unicode replacement characters (\uFFFD) and fold nukta forms.
  let strayCharsRemoved = 0;
  let nuktaFolded = 0;

  let cleaned = '';
  for (const ch of Array.from(stage1)) {
    if (ch === '\uFFFD') {
      strayCharsRemoved += 1;
      continue;
    }
    if (ch === '\u093C') {
      nuktaFolded += 1;
      continue;
    }
    const mapped = PRECOMPOSED_NUKTA_MAP[ch];
    if (mapped) {
      nuktaFolded += 1;
      cleaned += mapped;
      continue;
    }
    cleaned += ch;
  }

  // Per-token cleanup: strip stray non-Devanagari script chars inside Nepali tokens
  // (e.g., Arabic ل inside किلो -> किलो), and remove stray non-Devanagari symbols.
  const rawTokens = cleaned.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const cleanedTokens: string[] = [];

  for (const tok of rawTokens) {
    const hasDev = DEVANAGARI_RE.test(tok);
    if (hasDev) {
      let fixed = '';
      for (const ch of Array.from(tok)) {
        if (DEVANAGARI_ONLY_CHAR_RE.test(ch) || ASCII_DIGIT_RE.test(ch)) {
          fixed += ch;
        } else {
          // Join directly so embedded stray script chars like किلो become किलो (not कि लो).
          strayCharsRemoved += 1;
        }
      }
      if (fixed) cleanedTokens.push(fixed);
    } else if (keepLatin && LATIN_ONLY_TOKEN_RE.test(tok)) {
      cleanedTokens.push(tok);
    } else {
      // Pure non-Devanagari token: drop symbols/non-Latin scripts; keep digits if present.
      let kept = '';
      for (const ch of Array.from(tok)) {
        if (ASCII_DIGIT_RE.test(ch) || (keepLatin && /[A-Za-z]/.test(ch))) {
          kept += ch;
        } else {
          strayCharsRemoved += 1;
        }
      }
      if (kept) cleanedTokens.push(kept);
    }
  }

  let workingTokens = cleanedTokens;
  const hasDevanagari = workingTokens.some((tok) => DEVANAGARI_RE.test(tok));
  const shouldApplyNepaliFixes =
    hasDevanagari && (languageHint === 'ne' || languageHint === 'mixed');

  // Stage 2a: Whole-token Hindi -> Nepali replacement (ONLY when hint is 'ne' or 'mixed').
  const replacedCounts = new Map<string, number>();
  if (shouldApplyNepaliFixes) {
    workingTokens = workingTokens.map((tok) => {
      const replacement = HINDI_TO_NEPALI_TOKENS[tok];
      if (!replacement) return tok;
      replacedCounts.set(tok, (replacedCounts.get(tok) ?? 0) + 1);
      return replacement;
    });
  }

  // Stage 2b: Rejoin split Nepali postpositions (after Hindi->Nepali replacement so
  // output is strictly idempotent and natural Nepali, e.g., घर में -> घर मा -> घरमा).
  let postpositionsRejoined = 0;
  if (shouldApplyNepaliFixes) {
    const rejoined: string[] = [];
    for (let i = 0; i < workingTokens.length; i++) {
      const tok = workingTokens[i];
      if (
        rejoined.length > 0 &&
        SPLIT_NEPALI_POSTPOSITIONS.has(tok) &&
        !SPLIT_NEPALI_POSTPOSITIONS.has(rejoined[rejoined.length - 1]) &&
        !NO_ATTACH_PREV_TOKENS.has(rejoined[rejoined.length - 1]) &&
        DEVANAGARI_RE.test(rejoined[rejoined.length - 1])
      ) {
        rejoined[rejoined.length - 1] = rejoined[rejoined.length - 1] + tok;
        postpositionsRejoined += 1;
      } else {
        rejoined.push(tok);
      }
    }
    workingTokens = rejoined;
  }

  const displayText = workingTokens.join(' ').replace(/\s+/g, ' ').trim();

  // matchKey: start from displayText, strip spaces, and apply Cell 329 phonetic_map strictly here.
  let matchKey = displayText.replace(/\s+/g, '').toLowerCase();
  let folded = '';
  for (const ch of Array.from(matchKey)) {
    folded += ch in MATCH_KEY_PHONETIC_MAP ? MATCH_KEY_PHONETIC_MAP[ch] : ch;
  }
  matchKey = folded;

  // Compute stats from displayText.
  let totalLetters = 0;
  let devanagariLetters = 0;
  for (const ch of Array.from(displayText)) {
    if (LETTER_RE.test(ch)) {
      totalLetters += 1;
      if (DEVANAGARI_RE.test(ch)) {
        devanagariLetters += 1;
      }
    }
  }

  const replaced: ReplacedTokenStat[] = [];
  let hindiTokensReplaced = 0;
  for (const [from, count] of replacedCounts.entries()) {
    replaced.push({ from, to: HINDI_TO_NEPALI_TOKENS[from], count });
    hindiTokensReplaced += count;
  }

  const finalTokens = displayText.match(WORD_TOKEN_RE) ?? [];

  return {
    displayText,
    matchKey,
    stats: {
      hindiTokensReplaced,
      strayCharsRemoved,
      postpositionsRejoined,
      nuktaFolded,
      replaced,
      devanagariRatio: totalLetters > 0 ? devanagariLetters / totalLetters : 0,
      tokenCount: finalTokens.length,
    },
  };
}
