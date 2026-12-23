/**
 * Local ASR evaluation CLI script (runs with tsx in Node, NOT in the browser).
 * Matches the CATTECH_Research Colab baseline (Cells 20, 328, and 329):
 *   - Accepts a CSV path via positional arg or --csv <path.csv>
 *   - Collapses identical (reference, output) pairs into a single pair_id while preserving
 *     all rows' demographic tags (age_group, ethnicity, gender, condition)
 *   - Computes raw (normalize_text) vs normalized (normalizeNepali + matchKey) metrics:
 *     WER, CER, CAR_pct, SIPS_pct, Word_Recall_pct, ACR_pct
 *   - Prints before/after Nepali pairs, language confusion matrix, subgroup tables,
 *     and Mann-Whitney U results comparing Elderly (70-90) vs Non-Elderly (<70)
 *
 * Usage:
 *   npm run eval:asr -- ./data/whisper_combined_fixed_evaluation_standardized.csv
 *   npm run eval:asr -- --csv ./data/eval.csv --out ./eval-out
 */

import fs from 'node:fs';
import path from 'node:path';
import { normalizeBaselineText, normalizeNepali, type LanguageHint } from '../utils/nepaliNormalizer.ts';
import { classifyLanguage, type DetectedLanguage } from '../utils/textLanguageId.ts';
import {
  acr,
  car,
  cer,
  computeIntelligibilityMetrics,
  mannWhitneyU,
  sips,
  wer,
  wordRecall,
} from '../utils/asrMetrics.ts';

interface CsvRow {
  rowIndex: number;
  reference: string;
  output: string;
  ageGroup: string;
  ethnicity: string;
  gender: string;
  condition: string;
  languageLabel?: string;
  inferenceTime?: number;
  pairId: number;
  cohort: 'Elderly (70–90)' | 'Older Adult (50–70)' | 'Young/Middle (10–50)';
  isElderly: boolean;
}

interface PairRecord {
  pairId: number;
  reference: string;
  output: string;
  refBase: string;
  outBase: string;
  refNormDisplay: string;
  outNormDisplay: string;
  refMatchKey: string;
  outMatchKey: string;
  strayRemoved: number;
  hindiReplaced: number;
  postpositionsRejoined: number;
  langTruth?: string;
  langPredRaw: DetectedLanguage;
  langPredNorm: DetectedLanguage;
  raw: { wer: number; cer: number; car: number; sips: number; wordRecall: number; acr: number };
  norm: { wer: number; cer: number; car: number; sips: number; wordRecall: number; acr: number };
  sipsMatchKey: number;
  ageGroups: string[];
  ethnicities: string[];
  genders: string[];
  conditions: string[];
  isElderly: boolean;
  hasNonElderly: boolean;
  cohorts: string[];
  rowCount: number;
  meanInferenceTime?: number;
}

const ALL_LANGS: DetectedLanguage[] = ['ne', 'hi', 'en', 'mai', 'bho', 'mixed', 'unknown'];
const ELDERLY_GROUPS = new Set(['70-80', '80-90', '70-90']);
const OLDER_ADULT_GROUPS = new Set(['50-60', '60-70', '50-70']);

function parseCliArgs(argv: string[]): { csvPath: string; outDir: string; hint: LanguageHint } {
  let csvPath = '';
  let outDir = './eval-out';
  let hint: LanguageHint = 'ne';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--csv' || arg === '--manifest') {
      csvPath = argv[++i] ?? '';
    } else if (arg === '--out') {
      outDir = argv[++i] ?? outDir;
    } else if (arg === '--hint') {
      hint = (argv[++i] as LanguageHint) ?? 'ne';
    } else if (!arg.startsWith('--') && !csvPath) {
      csvPath = arg;
    }
  }

  if (!csvPath) {
    throw new Error(
      'Missing CSV path.\nUsage: npm run eval:asr -- <path-to-eval.csv> [--out ./eval-out] [--hint ne]'
    );
  }
  return { csvPath, outDir, hint };
}

/** RFC 4180 CSV parser (handles quoted fields, escaped quotes, embedded newlines, and UTF-8 BOM). */
function parseCsv(content: string): Array<Record<string, string>> {
  const clean = content.charCodeAt(0) === 0xfeff ? content.slice(1) : content;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else if (ch === '\n') {
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((c) => c.length > 0)) rows.push(row);

  if (rows.length === 0) return [];
  const header = rows[0].map((h) => h.trim());
  const records: Array<Record<string, string>> = [];
  for (let i = 1; i < rows.length; i++) {
    const rec: Record<string, string> = {};
    for (let j = 0; j < header.length; j++) {
      rec[header[j]] = rows[i][j] ?? '';
    }
    records.push(rec);
  }
  return records;
}

function cohortLabel(ageGroup: string): 'Elderly (70–90)' | 'Older Adult (50–70)' | 'Young/Middle (10–50)' {
  if (ELDERLY_GROUPS.has(ageGroup)) return 'Elderly (70–90)';
  if (OLDER_ADULT_GROUPS.has(ageGroup)) return 'Older Adult (50–70)';
  return 'Young/Middle (10–50)';
}

function normalizeGender(raw: string): string {
  const g = raw.trim();
  if (g === 'M') return 'Male';
  if (g === 'F') return 'Female';
  return g || 'Unspecified';
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

function fmt(n: number, digits = 2): string {
  return Number.isFinite(n) ? n.toFixed(digits) : 'n/a';
}

function fmtP(p: number): string {
  if (!Number.isFinite(p)) return 'n/a';
  return p < 0.0001 ? '<0.0001' : p.toFixed(4);
}

function csvEscape(v: string | number | boolean | undefined): string {
  const s = v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

interface MetricSummary {
  nPairs: number;
  nRows: number;
  rawWer: number;
  rawCer: number;
  rawCar: number;
  rawSips: number;
  rawWRec: number;
  rawAcr: number;
  normWer: number;
  normCer: number;
  normCar: number;
  normSips: number;
  normWRec: number;
  normAcr: number;
  matchSips: number;
}

function summarize(pairs: PairRecord[], rawRowCount: number): MetricSummary {
  return {
    nPairs: pairs.length,
    nRows: rawRowCount,
    rawWer: mean(pairs.map((p) => p.raw.wer)),
    rawCer: mean(pairs.map((p) => p.raw.cer)),
    rawCar: mean(pairs.map((p) => p.raw.car)),
    rawSips: mean(pairs.map((p) => p.raw.sips)),
    rawWRec: mean(pairs.map((p) => p.raw.wordRecall)),
    rawAcr: mean(pairs.map((p) => p.raw.acr)),
    normWer: mean(pairs.map((p) => p.norm.wer)),
    normCer: mean(pairs.map((p) => p.norm.cer)),
    normCar: mean(pairs.map((p) => p.norm.car)),
    normSips: mean(pairs.map((p) => p.norm.sips)),
    normWRec: mean(pairs.map((p) => p.norm.wordRecall)),
    normAcr: mean(pairs.map((p) => p.norm.acr)),
    matchSips: mean(pairs.map((p) => p.sipsMatchKey)),
  };
}

function printAndCollectSubgroup(
  title: string,
  allRows: CsvRow[],
  pairs: PairRecord[],
  pairValues: (p: PairRecord) => string[],
  rowValue: (r: CsvRow) => string,
  mdLines: string[]
) {
  const uniqueVals = Array.from(new Set(allRows.map(rowValue))).sort();
  mdLines.push('');
  mdLines.push(`## Subgroup Breakdown: ${title}`);
  mdLines.push('');
  mdLines.push('| Group | Pairs | Rows | WER (raw→norm) | CER (raw→norm) | CAR% (raw→norm) | SIPS% (raw→norm→matchKey) | WRec% (raw→norm) | ACR% (raw→norm) |');
  mdLines.push('|---|---:|---:|---|---|---|---|---|---|');
  console.log(`\n=== Subgroup Breakdown: ${title} ===`);

  for (const val of uniqueVals) {
    const matchedPairs = pairs.filter((p) => pairValues(p).includes(val));
    const matchedRows = allRows.filter((r) => rowValue(r) === val).length;
    if (matchedPairs.length === 0) continue;
    const s = summarize(matchedPairs, matchedRows);
    mdLines.push(
      `| ${val} | ${s.nPairs} | ${s.nRows} | ${fmt(s.rawWer, 3)}→${fmt(s.normWer, 3)} | ${fmt(s.rawCer, 3)}→${fmt(s.normCer, 3)} | ${fmt(s.rawCar, 1)}→${fmt(s.normCar, 1)} | ${fmt(s.rawSips, 1)}→${fmt(s.normSips, 1)}→${fmt(s.matchSips, 1)} | ${fmt(s.rawWRec, 1)}→${fmt(s.normWRec, 1)} | ${fmt(s.rawAcr, 1)}→${fmt(s.normAcr, 1)} |`
    );
    console.log(
      `  ${val.padEnd(22)} pairs=${String(s.nPairs).padStart(3)} rows=${String(s.nRows).padStart(3)}  ` +
        `SIPS=${fmt(s.rawSips, 1)}→${fmt(s.normSips, 1)}(mk:${fmt(s.matchSips, 1)})%  ` +
        `WRec=${fmt(s.rawWRec, 1)}→${fmt(s.normWRec, 1)}%  ACR=${fmt(s.rawAcr, 1)}→${fmt(s.normAcr, 1)}%`
    );
  }
}

function buildConfusionMatrix(pairs: PairRecord[], field: 'langPredRaw' | 'langPredNorm') {
  const matrix = new Map<string, Record<DetectedLanguage, number>>();
  for (const p of pairs) {
    const truth = p.langTruth || 'ne';
    let counts = matrix.get(truth);
    if (!counts) {
      counts = { ne: 0, hi: 0, en: 0, mai: 0, bho: 0, mixed: 0, unknown: 0 };
      matrix.set(truth, counts);
    }
    counts[p[field]] += 1;
  }
  return {
    matrix,
    neAsHi: matrix.get('ne')?.hi ?? 0,
    hiAsNe: matrix.get('hi')?.ne ?? 0,
  };
}

function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const rawCsv = fs.readFileSync(path.resolve(args.csvPath), 'utf8');
  const rawRecords = parseCsv(rawCsv);

  if (rawRecords.length === 0) {
    console.log('[evalAsr] CSV is empty; nothing to evaluate.');
    return;
  }

  // Build pair_id map collapsing identical (reference, output) pairs.
  const pairIdMap = new Map<string, number>();
  const rows: CsvRow[] = [];

  for (let i = 0; i < rawRecords.length; i++) {
    const r = rawRecords[i];
    const reference = r.reference ?? r.reference_normalized ?? '';
    const output = r.output ?? r.prediction ?? r.prediction_normalized ?? '';
    const key = `${reference}\u0000${output}`;
    let pairId = pairIdMap.get(key);
    if (pairId === undefined) {
      pairId = pairIdMap.size;
      pairIdMap.set(key, pairId);
    }

    const ageGroup = String(r.age_group ?? r.ageBand ?? 'Unspecified').trim().replace(/_/g, '-');
    const ethnicity = String(r.ethnicity ?? 'Unspecified').trim() || 'Unspecified';
    const gender = normalizeGender(String(r.gender ?? ''));
    const condition = String(r.condition ?? r.noise ?? 'Unspecified').trim() || 'Unspecified';
    const languageLabel = (r.language_label ?? r.languageLabel ?? '').trim() || undefined;
    const infParsed = r.inference_time !== undefined && r.inference_time !== '' ? Number(r.inference_time) : undefined;
    const cohort = cohortLabel(ageGroup);

    rows.push({
      rowIndex: i + 1,
      reference,
      output,
      ageGroup,
      ethnicity,
      gender,
      condition,
      languageLabel,
      inferenceTime: Number.isFinite(infParsed) ? infParsed : undefined,
      pairId,
      cohort,
      isElderly: cohort === 'Elderly (70–90)',
    });
  }

  // Aggregate unique pairs preserving every demographic tag from all matching rows.
  const pairRowsMap = new Map<number, CsvRow[]>();
  for (const r of rows) {
    const list = pairRowsMap.get(r.pairId);
    if (list) list.push(r);
    else pairRowsMap.set(r.pairId, [r]);
  }

  const pairs: PairRecord[] = [];
  for (const [pairId, matchedRows] of pairRowsMap.entries()) {
    const sample = matchedRows[0];
    const refBase = normalizeBaselineText(sample.reference);
    const outBase = normalizeBaselineText(sample.output);
    const hint: LanguageHint = (sample.languageLabel as LanguageHint) || args.hint;
    const normRef = normalizeNepali(sample.reference, { languageHint: hint });
    const normOut = normalizeNepali(sample.output, { languageHint: hint });

    const rawWer = wer(refBase, outBase);
    const rawCer = cer(refBase, outBase);
    const rawIntel = computeIntelligibilityMetrics(refBase, outBase, rawCer);

    const normWer = wer(normRef.displayText, normOut.displayText);
    const normCer = cer(normRef.displayText, normOut.displayText);
    const normIntel = computeIntelligibilityMetrics(normRef.displayText, normOut.displayText, normCer);

    const sipsMatchKey = sips(normRef.matchKey, normOut.matchKey);

    const infTimes = matchedRows
      .map((mr) => mr.inferenceTime)
      .filter((t): t is number => typeof t === 'number' && Number.isFinite(t));

    pairs.push({
      pairId,
      reference: sample.reference,
      output: sample.output,
      refBase,
      outBase,
      refNormDisplay: normRef.displayText,
      outNormDisplay: normOut.displayText,
      refMatchKey: normRef.matchKey,
      outMatchKey: normOut.matchKey,
      strayRemoved: normOut.stats.strayCharsRemoved,
      hindiReplaced: normOut.stats.hindiTokensReplaced,
      postpositionsRejoined: normOut.stats.postpositionsRejoined,
      langTruth: sample.languageLabel,
      langPredRaw: classifyLanguage(outBase).lang,
      langPredNorm: classifyLanguage(normOut.displayText).lang,
      raw: {
        wer: rawWer,
        cer: rawCer,
        car: car(rawCer),
        sips: sips(refBase, outBase),
        wordRecall: wordRecall(refBase, outBase),
        acr: acr(rawIntel.CAR_pct, rawIntel.Word_Recall_pct),
      },
      norm: {
        wer: normWer,
        cer: normCer,
        car: car(normCer),
        sips: sips(normRef.displayText, normOut.displayText),
        wordRecall: wordRecall(normRef.displayText, normOut.displayText),
        acr: acr(normIntel.CAR_pct, normIntel.Word_Recall_pct),
      },
      sipsMatchKey,
      ageGroups: Array.from(new Set(matchedRows.map((mr) => mr.ageGroup))).sort(),
      ethnicities: Array.from(new Set(matchedRows.map((mr) => mr.ethnicity))).sort(),
      genders: Array.from(new Set(matchedRows.map((mr) => mr.gender))).sort(),
      conditions: Array.from(new Set(matchedRows.map((mr) => mr.condition))).sort(),
      isElderly: matchedRows.some((mr) => mr.isElderly),
      hasNonElderly: matchedRows.some((mr) => !mr.isElderly),
      cohorts: Array.from(new Set(matchedRows.map((mr) => mr.cohort))).sort(),
      rowCount: matchedRows.length,
      meanInferenceTime: infTimes.length > 0 ? mean(infTimes) : undefined,
    });
  }

  const mdLines: string[] = [
    '# CATTECH ASR Evaluation Summary',
    '',
    `- Source CSV: \`${args.csvPath}\``,
    `- Total rows: **${rows.length}** | Unique \`(reference, output)\` pairs: **${pairs.length}**`,
    `- Normalization language hint: \`${args.hint}\``,
  ];

  // Overall table
  const overall = summarize(pairs, rows.length);
  mdLines.push('');
  mdLines.push('## Overall Summary (Unique Pairs)');
  mdLines.push('');
  mdLines.push('| Stage | WER | CER | CAR% | SIPS% | WRec% | ACR% |');
  mdLines.push('|---|---:|---:|---:|---:|---:|---:|');
  mdLines.push(`| Raw (Cell 20 baseline) | ${fmt(overall.rawWer, 3)} | ${fmt(overall.rawCer, 3)} | ${fmt(overall.rawCar, 2)} | ${fmt(overall.rawSips, 2)} | ${fmt(overall.rawWRec, 2)} | ${fmt(overall.rawAcr, 2)} |`);
  mdLines.push(`| Normalized displayText | ${fmt(overall.normWer, 3)} | ${fmt(overall.normCer, 3)} | ${fmt(overall.normCar, 2)} | ${fmt(overall.normSips, 2)} | ${fmt(overall.normWRec, 2)} | ${fmt(overall.normAcr, 2)} |`);
  mdLines.push(`| Phonetic matchKey | - | - | - | ${fmt(overall.matchSips, 2)} | - | - |`);

  console.log(`\n=== Overall Summary (${rows.length} rows -> ${pairs.length} unique pairs) ===`);
  console.log(`  Raw (baseline)   WER=${fmt(overall.rawWer, 3)} CER=${fmt(overall.rawCer, 3)} CAR=${fmt(overall.rawCar, 1)}% SIPS=${fmt(overall.rawSips, 1)}% WRec=${fmt(overall.rawWRec, 1)}% ACR=${fmt(overall.rawAcr, 1)}%`);
  console.log(`  Norm displayText WER=${fmt(overall.normWer, 3)} CER=${fmt(overall.normCer, 3)} CAR=${fmt(overall.normCar, 1)}% SIPS=${fmt(overall.normSips, 1)}% WRec=${fmt(overall.normWRec, 1)}% ACR=${fmt(overall.normAcr, 1)}%`);
  console.log(`  MatchKey SIPS    ${fmt(overall.matchSips, 1)}%`);

  // Before / After Nepali pairs
  const changedPairs = pairs.filter((p) => p.outBase !== p.outNormDisplay);
  mdLines.push('');
  mdLines.push(`## Before / After Nepali Pairs (${changedPairs.length} changed)`);
  mdLines.push('');
  mdLines.push('| pair_id | Raw Output | Normalized Output | Hindi | Stray | Postpos | SIPS (raw→norm→mk) |');
  mdLines.push('|---:|---|---|---:|---:|---:|---|');
  console.log(`\n=== Before / After Nepali Pairs (${changedPairs.length} changed, showing up to 20) ===`);
  for (const p of changedPairs.slice(0, 20)) {
    mdLines.push(
      `| ${p.pairId} | ${p.outBase} | ${p.outNormDisplay} | ${p.hindiReplaced} | ${p.strayRemoved} | ${p.postpositionsRejoined} | ${fmt(p.raw.sips, 1)}→${fmt(p.norm.sips, 1)}→${fmt(p.sipsMatchKey, 1)}% |`
    );
    console.log(
      `  [pair ${p.pairId}] "${p.outBase}"  ==>  "${p.outNormDisplay}"  (hi=${p.hindiReplaced} stray=${p.strayRemoved} postpos=${p.postpositionsRejoined})`
    );
  }

  // Subgroup tables
  printAndCollectSubgroup('Cohort', rows, pairs, (p) => p.cohorts, (r) => r.cohort, mdLines);
  printAndCollectSubgroup('age_group', rows, pairs, (p) => p.ageGroups, (r) => r.ageGroup, mdLines);
  printAndCollectSubgroup('ethnicity', rows, pairs, (p) => p.ethnicities, (r) => r.ethnicity, mdLines);
  printAndCollectSubgroup('gender', rows, pairs, (p) => p.genders, (r) => r.gender, mdLines);
  printAndCollectSubgroup('condition', rows, pairs, (p) => p.conditions, (r) => r.condition, mdLines);

  // Mann-Whitney U: Elderly (70-90) vs Non-Elderly (<70) on unique pairs
  const elderlyPairs = pairs.filter((p) => p.isElderly);
  const nonElderlyPairs = pairs.filter((p) => p.hasNonElderly && !p.isElderly);

  mdLines.push('');
  mdLines.push(`## Mann-Whitney U: Elderly (70–90, n=${elderlyPairs.length}) vs Non-Elderly (<70, n=${nonElderlyPairs.length})`);
  mdLines.push('');
  mdLines.push('| Stage | Metric | U | z | p-value | Elderly Mean | Non-Elderly Mean |');
  mdLines.push('|---|---|---:|---:|---:|---:|---:|');
  console.log(`\n=== Mann-Whitney U: Elderly (70–90, n=${elderlyPairs.length}) vs Non-Elderly (<70, n=${nonElderlyPairs.length}) ===`);

  for (const stage of ['raw', 'norm'] as const) {
    for (const metric of ['wer', 'cer', 'car', 'sips', 'wordRecall', 'acr'] as const) {
      const aVals = elderlyPairs.map((p) => p[stage][metric]);
      const bVals = nonElderlyPairs.map((p) => p[stage][metric]);
      const res = mannWhitneyU(aVals, bVals);
      const label = `${stage}.${metric}`;
      mdLines.push(
        `| ${stage} | ${metric} | ${fmt(res.u, 1)} | ${fmt(res.z, 3)} | ${fmtP(res.pValue)} | ${fmt(mean(aVals), 2)} | ${fmt(mean(bVals), 2)} |`
      );
      console.log(
        `  ${label.padEnd(16)} U=${fmt(res.u, 1)} z=${fmt(res.z, 3)} p=${fmtP(res.pValue)}  (E=${fmt(mean(aVals), 2)} vs NE=${fmt(mean(bVals), 2)})`
      );
    }
  }

  // Language confusion matrix
  mdLines.push('');
  mdLines.push('## Language Confusion Matrix');
  mdLines.push('');
  console.log('\n=== Language Confusion Matrix ===');

  for (const [label, field] of [
    ['Raw Output', 'langPredRaw'],
    ['Normalized displayText', 'langPredNorm'],
  ] as const) {
    const cm = buildConfusionMatrix(pairs, field);
    mdLines.push(`### ${label}`);
    mdLines.push('');
    mdLines.push(`| True \\\\ Pred | ${ALL_LANGS.join(' | ')} |`);
    mdLines.push(`|---|${ALL_LANGS.map(() => '---:').join('|')}|`);
    console.log(`\n[${label}]`);
    for (const [truth, counts] of cm.matrix.entries()) {
      mdLines.push(`| ${truth} | ${ALL_LANGS.map((l) => counts[l]).join(' | ')} |`);
      console.log(`  true=${truth.padEnd(4)} -> ${ALL_LANGS.map((l) => `${l}:${counts[l]}`).join('  ')}`);
    }
    mdLines.push('');
    mdLines.push(`> **Cross-language highlight:** ne→hi = **${cm.neAsHi}**, hi→ne = **${cm.hiAsNe}**`);
    mdLines.push('');
    console.log(`  ** HIGHLIGHT ** ne->hi: ${cm.neAsHi}, hi->ne: ${cm.hiAsNe}`);
  }

  // Write outputs
  const outDirAbs = path.resolve(args.outDir);
  fs.mkdirSync(outDirAbs, { recursive: true });

  const pairsHeader = [
    'pair_id', 'row_count', 'age_groups', 'ethnicities', 'genders', 'conditions',
    'raw_wer', 'raw_cer', 'raw_car_pct', 'raw_sips_pct', 'raw_word_recall_pct', 'raw_acr_pct',
    'norm_wer', 'norm_cer', 'norm_car_pct', 'norm_sips_pct', 'norm_word_recall_pct', 'norm_acr_pct',
    'matchkey_sips_pct', 'hindi_replaced', 'stray_removed', 'postpositions_rejoined',
    'lang_pred_raw', 'lang_pred_norm', 'reference', 'output', 'output_normalized',
  ].join(',');

  const pairsCsv = pairs.map((p) =>
    [
      p.pairId, p.rowCount, p.ageGroups.join('|'), p.ethnicities.join('|'), p.genders.join('|'), p.conditions.join('|'),
      p.raw.wer.toFixed(4), p.raw.cer.toFixed(4), p.raw.car.toFixed(2), p.raw.sips.toFixed(2), p.raw.wordRecall.toFixed(2), p.raw.acr.toFixed(0),
      p.norm.wer.toFixed(4), p.norm.cer.toFixed(4), p.norm.car.toFixed(2), p.norm.sips.toFixed(2), p.norm.wordRecall.toFixed(2), p.norm.acr.toFixed(0),
      p.sipsMatchKey.toFixed(2), p.hindiReplaced, p.strayRemoved, p.postpositionsRejoined,
      p.langPredRaw, p.langPredNorm, p.reference, p.output, p.outNormDisplay,
    ].map(csvEscape).join(',')
  );

  const pairLookup = new Map(pairs.map((p) => [p.pairId, p]));
  const rowsHeader = [
    'row_index', 'pair_id', 'cohort', 'age_group', 'ethnicity', 'gender', 'condition',
    'raw_wer', 'raw_cer', 'raw_sips_pct', 'norm_wer', 'norm_cer', 'norm_sips_pct', 'reference', 'output',
  ].join(',');

  const rowsCsv = rows.map((r) => {
    const p = pairLookup.get(r.pairId)!;
    return [
      r.rowIndex, r.pairId, r.cohort, r.ageGroup, r.ethnicity, r.gender, r.condition,
      p.raw.wer.toFixed(4), p.raw.cer.toFixed(4), p.raw.sips.toFixed(2),
      p.norm.wer.toFixed(4), p.norm.cer.toFixed(4), p.norm.sips.toFixed(2),
      r.reference, r.output,
    ].map(csvEscape).join(',');
  });

  const pairsPath = path.join(outDirAbs, 'eval-pairs.csv');
  const rowsPath = path.join(outDirAbs, 'eval-rows.csv');
  const mdPath = path.join(outDirAbs, 'eval-summary.md');

  fs.writeFileSync(pairsPath, [pairsHeader, ...pairsCsv].join('\n') + '\n', 'utf8');
  fs.writeFileSync(rowsPath, [rowsHeader, ...rowsCsv].join('\n') + '\n', 'utf8');
  fs.writeFileSync(mdPath, mdLines.join('\n') + '\n', 'utf8');

  console.log(`\n[evalAsr] Wrote pairs CSV: ${pairsPath}`);
  console.log(`[evalAsr] Wrote rows CSV:  ${rowsPath}`);
  console.log(`[evalAsr] Wrote Markdown:  ${mdPath}`);
}

main();
