import test from 'node:test';
import assert from 'node:assert/strict';
import {
  acr,
  acrRate,
  calculateScores,
  car,
  cer,
  computeIntelligibilityMetrics,
  mannWhitneyU,
  scoreAll,
  sequenceMatcherRatio,
  sips,
  wer,
  wordRecall,
} from './asrMetrics.ts';

test('sequenceMatcherRatio matches Python difflib.SequenceMatcher(None, a, b).ratio()', () => {
  // Known exact difflib ratios:
  // 'abcd' vs 'bcde': matched 'bcd' (3) -> 2*3 / 8 = 0.75
  assert.equal(sequenceMatcherRatio('abcd', 'bcde'), 0.75);
  // 'kitten' vs 'sitting': matched 'itt' (3) + 'n' (1) = 4 -> 2*4 / 13 = 8/13
  assert.ok(Math.abs(sequenceMatcherRatio('kitten', 'sitting') - 8 / 13) < 1e-12);
  // Identical empty strings -> 1.0
  assert.equal(sequenceMatcherRatio('', ''), 1.0);
  // Space-insensitive SIPS (%)
  assert.equal(sips('आज मौसम', 'आजमौसम'), 100.0);
});

test('wer, cer, car, wordRecall, and acr match exact Python Colab formulas', () => {
  // calculateScores uses Cell 20 normalize_text (NFKC -> strip \p{P} -> collapse whitespace)
  const sc = calculateScores('the cat, sat!', 'the dog sat');
  assert.ok(Math.abs(sc.wer - 1 / 3) < 1e-9);
  assert.ok(Math.abs(sc.cer - 3 / 11) < 1e-9);

  // CAR (%) clamped to [0, 100]
  assert.equal(car(0.25), 75.0);
  assert.equal(car(1.4), 0.0);

  // Cell 328/329 uses set(pred.split()) so duplicate ref words both match if present once in pred
  assert.equal(wordRecall('a a b', 'a'), (2 / 3) * 100);
  assert.equal(wordRecall('', 'a'), 0.0);

  // ACR (%) threshold edges
  assert.equal(acr(50.0, 0.01), 100.0);
  assert.equal(acr(49.99, 100.0), 0.0);
  assert.equal(acr(90.0, 0.0), 0.0);

  assert.equal(acrRate([]), 0);
  assert.equal(acrRate([100, 0, 100, 100]), 75);

  const intel = computeIntelligibilityMetrics('आज मौसम कस्तो छ', 'आजमौसम कस्तो छ', 1 / 15);
  assert.equal(intel.SIPS_pct, 100);
  assert.equal(intel.CAR_pct, 93.33);
  assert.equal(intel.Word_Recall_pct, 50);
  assert.equal(intel.ACR_pct, 100);
});

test('split postpositions saturation: WER exceeds 1.0 while SIPS stays 100%', () => {
  const ref = 'मलाई घरबाट';
  const hyp = 'म ला ई घर बा ट';
  assert.ok(wer(ref, hyp) > 1.0);
  assert.equal(sips(ref, hyp), 100.0);
});

test('scoreAll respects useMatchKey toggle (भात vs बात)', () => {
  const displayScore = scoreAll('भात', 'बात', { useMatchKey: false });
  assert.equal(displayScore.wer, 1);
  assert.equal(displayScore.wordRecall, 0);

  const matchScore = scoreAll('भात', 'बात', { useMatchKey: true });
  assert.equal(matchScore.wer, 0);
  assert.equal(matchScore.cer, 0);
  assert.equal(matchScore.car, 100);
  assert.equal(matchScore.sips, 100);
  assert.equal(matchScore.wordRecall, 100);
  assert.equal(matchScore.acr, 100);
});

test('mannWhitneyU matches scipy.stats.mannwhitneyu asymptotic with continuity & tie correction', () => {
  // a = [1, 2, 3], b = [4, 5, 6]
  // U1 = 0, mu = 4.5, var = 5.25, continuity-corrected z = -4.0 / sqrt(5.25) = -1.7457431
  // two-sided p = 0.0808556 (exact SciPy asymptotic result)
  const sep = mannWhitneyU([1, 2, 3], [4, 5, 6]);
  assert.equal(sep.u, 0);
  assert.equal(sep.u1, 0);
  assert.equal(sep.u2, 9);
  assert.ok(Math.abs(sep.z - -1.7457431) < 1e-4);
  assert.ok(Math.abs(sep.pValue - 0.0808556) < 1e-4);

  // Tied values: a = [1, 2, 2], b = [2, 3, 4]
  // U1 = 1, mu = 4.5, var = 4.65, continuity-corrected z = -3.0 / sqrt(4.65) = -1.3912167
  // two-sided p = 0.1641595
  const tied = mannWhitneyU([1, 2, 2], [2, 3, 4]);
  assert.equal(tied.u, 1);
  assert.ok(Math.abs(tied.z - -1.3912167) < 1e-4);
  assert.ok(Math.abs(tied.pValue - 0.1641595) < 1e-4);

  // Empty group edge case
  assert.equal(mannWhitneyU([], [1, 2]).pValue, 1);
});
