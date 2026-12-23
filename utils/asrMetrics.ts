/**
 * Pure TypeScript ASR quality metrics and statistical testing helpers.
 * No browser or Node APIs.
 *
 * Matches CATTECH_Whisper_Baseline_Experiment.ipynb exactly:
 *   - Cell 20:  normalize_text() (NFKC -> strip \p{P} -> collapse whitespace), jiwer wer/cer
 *   - Cell 328: CAR_pct, SIPS_pct (difflib.SequenceMatcher ratio * 100),
 *               Word_Recall_pct (set-based reference word recall * 100),
 *               ACR_pct (100 if CAR_pct >= 50 and Word_Recall_pct > 0 else 0)
 *   - scipy.stats.mannwhitneyu (two-sided asymptotic normal approximation with
 *     tie correction and continuity correction)
 */

import { normalizeBaselineText, normalizeNepali, type LanguageHint } from './nepaliNormalizer.ts';

export interface IntelligibilityMetrics {
  CAR_pct: number;
  SIPS_pct: number;
  Word_Recall_pct: number;
  ACR_pct: number;
}

export interface AsrScore {
  refText: string;
  hypText: string;
  wer: number;
  cer: number;
  car: number;
  sips: number;
  wordRecall: number;
  acr: number;
}

export interface ScoreAllOptions {
  /** When true, score matchKey (space-stripped + Cell 329 phonetic_map). Default false (displayText). */
  useMatchKey?: boolean;
  /** Passed to normalizeNepali() to gate Stage 2 fixes ('ne' or 'mixed'). */
  languageHint?: LanguageHint;
}

export interface MannWhitneyResult {
  u: number;
  u1: number;
  u2: number;
  z: number;
  pValue: number;
  n1: number;
  n2: number;
}

function splitWords(text: string): string[] {
  const trimmed = String(text ?? '').trim();
  if (!trimmed) return [];
  return trimmed.split(/\s+/);
}

/** O(min(m, n)) space Levenshtein distance over any array-like sequence (matches jiwer). */
function levenshtein<T>(a: ArrayLike<T>, b: ArrayLike<T>): number {
  let n = a.length;
  let m = b.length;
  let shortSeq = a;
  let longSeq = b;
  if (n > m) {
    shortSeq = b;
    longSeq = a;
    const tmp = n;
    n = m;
    m = tmp;
  }

  if (n === 0) return m;

  let prev = new Uint32Array(n + 1);
  let curr = new Uint32Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const longItem = longSeq[i - 1];
    for (let j = 1; j <= n; j++) {
      const cost = shortSeq[j - 1] === longItem ? 0 : 1;
      const del = prev[j] + 1;
      const ins = curr[j - 1] + 1;
      const sub = prev[j - 1] + cost;
      curr[j] = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
    }
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[n];
}

/**
 * Exact TypeScript port of Python's `difflib.SequenceMatcher(None, a, b).ratio()`.
 * Uses iterative Ratcliff-Obershelp (Gestalt pattern matching) over Unicode code points.
 */
export function sequenceMatcherRatio(aStr: string, bStr: string): number {
  const a = Array.from(String(aStr ?? ''));
  const b = Array.from(String(bStr ?? ''));
  const totalLen = a.length + b.length;
  if (totalLen === 0) return 1.0;

  // Build index map for sequence `b` (matches CPython SequenceMatcher.__chain_b).
  const b2j = new Map<string, number[]>();
  for (let i = 0; i < b.length; i++) {
    const ch = b[i];
    const indices = b2j.get(ch);
    if (indices) {
      indices.push(i);
    } else {
      b2j.set(ch, [i]);
    }
  }

  const findLongestMatch = (alo: number, ahi: number, blo: number, bhi: number) => {
    let bestI = alo;
    let bestJ = blo;
    let bestSize = 0;
    let j2len = new Map<number, number>();

    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      const matches = b2j.get(a[i]);
      if (matches) {
        for (const j of matches) {
          if (j < blo) continue;
          if (j >= bhi) break;
          const k = (j2len.get(j - 1) ?? 0) + 1;
          newj2len.set(j, k);
          if (k > bestSize) {
            bestI = i - k + 1;
            bestJ = j - k + 1;
            bestSize = k;
          }
        }
      }
      j2len = newj2len;
    }
    return { i: bestI, j: bestJ, size: bestSize };
  };

  let totalMatched = 0;
  const queue: Array<[number, number, number, number]> = [[0, a.length, 0, b.length]];
  while (queue.length > 0) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const match = findLongestMatch(alo, ahi, blo, bhi);
    if (match.size > 0) {
      totalMatched += match.size;
      if (alo < match.i && blo < match.j) {
        queue.push([alo, match.i, blo, match.j]);
      }
      if (match.i + match.size < ahi && match.j + match.size < bhi) {
        queue.push([match.i + match.size, ahi, match.j + match.size, bhi]);
      }
    }
  }

  return (2.0 * totalMatched) / totalLen;
}

/** Word Error Rate (matches jiwer.wer on whitespace tokens; can exceed 1.0). */
export function wer(reference: string, hypothesis: string): number {
  const refWords = splitWords(reference);
  const hypWords = splitWords(hypothesis);
  if (refWords.length === 0) {
    return hypWords.length === 0 ? 0 : 1;
  }
  return levenshtein(refWords, hypWords) / refWords.length;
}

/** Character Error Rate (matches jiwer.cer over Unicode code points). */
export function cer(reference: string, hypothesis: string): number {
  const refChars = Array.from(String(reference ?? '').trim());
  const hypChars = Array.from(String(hypothesis ?? '').trim());
  if (refChars.length === 0) {
    return hypChars.length === 0 ? 0 : 1;
  }
  return levenshtein(refChars, hypChars) / refChars.length;
}

/** Character Accuracy Rate (%): `max(0, 1 - cer) * 100`. */
export function car(cerValue: number): number {
  return Math.max(0.0, 1.0 - Number(cerValue)) * 100.0;
}

/**
 * Space-Invariant Phonetic Similarity (SIPS %):
 * Matches Cell 328 `SequenceMatcher(None, ref.replace(" ", ""), pred.replace(" ", "")).ratio() * 100.0`.
 */
export function sips(reference: string, hypothesis: string): number {
  const refNoSpace = String(reference ?? '').replace(/\s+/g, '');
  const hypNoSpace = String(hypothesis ?? '').replace(/\s+/g, '');
  return sequenceMatcherRatio(refNoSpace, hypNoSpace) * 100.0;
}

/**
 * Exact Lexical Word Recall (%):
 * Matches Cell 328/329:
 *   ref_words = ref.split()
 *   pred_words = set(pred.split())
 *   matched = sum(1 for w in ref_words if w in pred_words)
 *   word_recall = (matched / len(ref_words) * 100.0) if ref_words else 0.0
 */
export function wordRecall(reference: string, hypothesis: string): number {
  const refWords = splitWords(reference);
  if (refWords.length === 0) return 0.0;
  const predWordSet = new Set(splitWords(hypothesis));
  let matched = 0;
  for (const w of refWords) {
    if (predWordSet.has(w)) matched += 1;
  }
  return (matched / refWords.length) * 100.0;
}

/**
 * Actionable Comprehension Rate (ACR %):
 * Matches Cell 328/329: `100.0 if (car >= 50.0 and word_recall > 0.0) else 0.0`.
 */
export function acr(carPct: number, wordRecallPct: number): number {
  return carPct >= 50.0 && wordRecallPct > 0.0 ? 100.0 : 0.0;
}

/** Aggregate mean ACR (%) across a list of ACR values (0/100) or { car, wordRecall } objects. */
export function acrRate(items: ReadonlyArray<number | { car: number; wordRecall: number }>): number {
  if (items.length === 0) return 0;
  let sum = 0;
  for (const item of items) {
    if (typeof item === 'number') {
      sum += item;
    } else {
      sum += acr(item.car, item.wordRecall);
    }
  }
  return sum / items.length;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Exact Cell 328 `compute_intelligibility_metrics(ref_norm, pred_norm, cer_val)` equivalent. */
export function computeIntelligibilityMetrics(
  refNorm: string,
  predNorm: string,
  cerVal: number
): IntelligibilityMetrics {
  const ref = String(refNorm ?? '').trim();
  const pred = String(predNorm ?? '').trim();
  const carPct = car(cerVal);
  const sipsPct = sips(ref, pred);
  const wordRecallPct = wordRecall(ref, pred);
  const acrPct = acr(carPct, wordRecallPct);

  return {
    CAR_pct: round2(carPct),
    SIPS_pct: round2(sipsPct),
    Word_Recall_pct: round2(wordRecallPct),
    ACR_pct: acrPct,
  };
}

/** Exact Cell 20 `calculate_scores(reference, output)` equivalent. */
export function calculateScores(reference: string, output: string): { wer: number; cer: number } {
  const normRef = normalizeBaselineText(reference);
  const normOut = normalizeBaselineText(output);
  return {
    wer: wer(normRef, normOut),
    cer: cer(normRef, normOut),
  };
}

/**
 * Computes all ASR metrics on either matchKey (useMatchKey: true) or displayText (default).
 */
export function scoreAll(
  reference: string,
  hypothesis: string,
  options: ScoreAllOptions = {}
): AsrScore {
  const useMatchKey = Boolean(options.useMatchKey);
  const normRef = normalizeNepali(reference, { languageHint: options.languageHint });
  const normHyp = normalizeNepali(hypothesis, { languageHint: options.languageHint });
  const refText = useMatchKey ? normRef.matchKey : normRef.displayText;
  const hypText = useMatchKey ? normHyp.matchKey : normHyp.displayText;

  const werVal = wer(refText, hypText);
  const cerVal = cer(refText, hypText);
  const carPct = car(cerVal);
  const sipsPct = sips(refText, hypText);
  const wordRecallPct = wordRecall(refText, hypText);
  const acrPct = acr(carPct, wordRecallPct);

  return {
    refText,
    hypText,
    wer: werVal,
    cer: cerVal,
    car: carPct,
    sips: sipsPct,
    wordRecall: wordRecallPct,
    acr: acrPct,
  };
}

/**
 * Standard normal CDF using Abramowitz & Stegun 7.1.26 erf approximation (max error < 1.5e-7).
 */
function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t +
      0.254829592) *
      t) *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

/**
 * Two-sided Mann-Whitney U test matching `scipy.stats.mannwhitneyu(groupA, groupB,
 * alternative='two-sided', method='asymptotic', use_continuity=True)` with tie correction.
 * Returns `u` = U1 (first-sample statistic matching SciPy) plus `u1`, `u2`, `z`, `pValue`, `n1`, `n2`.
 */
export function mannWhitneyU(
  groupA: ReadonlyArray<number>,
  groupB: ReadonlyArray<number>
): MannWhitneyResult {
  const n1 = groupA.length;
  const n2 = groupB.length;
  if (n1 === 0 || n2 === 0) {
    return { u: 0, u1: 0, u2: 0, z: 0, pValue: 1, n1, n2 };
  }

  const combined: Array<{ value: number; isA: boolean }> = [];
  for (const v of groupA) combined.push({ value: v, isA: true });
  for (const v of groupB) combined.push({ value: v, isA: false });
  combined.sort((x, y) => x.value - y.value);

  const totalN = n1 + n2;
  let r1 = 0;
  let tieCorrectionSum = 0;

  let i = 0;
  while (i < totalN) {
    let j = i + 1;
    while (j < totalN && combined[j].value === combined[i].value) {
      j += 1;
    }
    const tieCount = j - i;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) {
      if (combined[k].isA) r1 += avgRank;
    }
    if (tieCount > 1) {
      tieCorrectionSum += tieCount * tieCount * tieCount - tieCount;
    }
    i = j;
  }

  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const mu = (n1 * n2) / 2;
  const tieTerm = totalN > 1 ? tieCorrectionSum / (totalN * (totalN - 1)) : 0;
  const variance = ((n1 * n2) / 12) * (totalN + 1 - tieTerm);

  if (variance <= 0) {
    return { u: u1, u1, u2, z: 0, pValue: 1, n1, n2 };
  }

  // SciPy default continuity correction: reduce |U1 - mu| by 0.5 (clamped at 0).
  const diff = u1 - mu;
  const correctedMag = Math.max(0, Math.abs(diff) - 0.5);
  const signedDiff = diff < 0 ? -correctedMag : correctedMag;
  const z = signedDiff / Math.sqrt(variance);
  const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(z)))));

  return { u: u1, u1, u2, z, pValue, n1, n2 };
}
