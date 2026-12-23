export const SUPPRESS_FAILSAFE_MS = 2500;
export const CONTINUE_DEDUPE_WINDOW_MS = 5000;
export const INTERRUPT_RETRY_WINDOW_MS = 8000;

export interface SuppressState {
  suppressed: boolean;
  suppressedAtMs: number | null;
  confirmingTranscript: string;
}

export interface ConfirmedInterruptState {
  at: number;
  transcript: string;
  retried: boolean;
}

export interface AudioTimelineSnapshot {
  startCtxTimeSec: number | null;
  endCtxTimeSec: number;
  currentCtxTimeSec: number;
  hasAudio: boolean;
}

export interface PlayedWordsInput {
  cumulativeText: string;
  typedCount: number;
  timeline?: AudioTimelineSnapshot | null;
  maxWords?: number;
}

function normalizeTranscriptText(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Determines whether an incoming user ASR transcript should immediately clear
 * `suppressInterruptedTurnRef`. Clears when suppressed and the incoming transcript
 * is longer than the confirming transcript or represents a new/reset utterance.
 */
export function shouldClearSuppressOnTranscript(
  state: SuppressState,
  incomingTranscript: string
): boolean {
  if (!state.suppressed) return false;
  const incoming = normalizeTranscriptText(incomingTranscript);
  if (!incoming) return false;

  const confirming = normalizeTranscriptText(state.confirmingTranscript);
  if (!confirming) return true;
  if (incoming === confirming) return false;
  if (incoming.length > confirming.length) return true;
  if (!confirming.startsWith(incoming)) return true;

  return false;
}

export function isSuppressFailsafeExpired(
  state: SuppressState,
  nowMs: number = Date.now(),
  failsafeMs: number = SUPPRESS_FAILSAFE_MS
): boolean {
  if (!state.suppressed || state.suppressedAtMs === null) return false;
  return nowMs - state.suppressedAtMs >= failsafeMs;
}

/**
 * Works out up to the last `maxWords` whole words actually played out of
 * `cumulativeText`, combining caption position (`typedCount`) and the audio
 * playback timeline (`startCtxTimeSec`, `endCtxTimeSec`, `currentCtxTimeSec`).
 */
export function getLastPlayedWords({
  cumulativeText,
  typedCount,
  timeline,
  maxWords = 12,
}: PlayedWordsInput): string {
  const clean = cumulativeText.replace(/\s+/g, ' ').trim();
  if (!clean || maxWords <= 0) return '';

  const captionChars = Math.max(0, Math.min(clean.length, Math.floor(Number(typedCount) || 0)));

  const hasValidTimeline = Boolean(
    timeline &&
      timeline.hasAudio &&
      timeline.startCtxTimeSec !== null &&
      Number.isFinite(timeline.startCtxTimeSec) &&
      Number.isFinite(timeline.endCtxTimeSec) &&
      Number.isFinite(timeline.currentCtxTimeSec) &&
      timeline.endCtxTimeSec > timeline.startCtxTimeSec
  );

  let playedChars = captionChars;

  if (hasValidTimeline && timeline && timeline.startCtxTimeSec !== null) {
    const totalDur = timeline.endCtxTimeSec - timeline.startCtxTimeSec;
    const elapsed = Math.max(0, Math.min(totalDur, timeline.currentCtxTimeSec - timeline.startCtxTimeSec));
    const progress = elapsed / totalDur;
    const timelineChars = Math.round(clean.length * progress);

    if (progress <= 0) {
      playedChars = 0;
    } else if (progress >= 0.98) {
      playedChars = Math.max(captionChars, timelineChars);
    } else {
      playedChars = timelineChars;
    }
  }

  if (playedChars <= 0) return '';

  const playedWords: string[] = [];
  const wordRegex = /\S+/g;
  let match: RegExpExecArray | null;
  while ((match = wordRegex.exec(clean)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    if (start >= playedChars) break;
    if (end <= playedChars || /^[^\w\u0900-\u097F]+$/.test(clean.slice(playedChars, end))) {
      playedWords.push(match[0]);
    } else {
      break;
    }
  }

  if (playedWords.length === 0) return '';

  return playedWords
    .slice(-maxWords)
    .join(' ')
    .replace(/"/g, "'")
    .trim();
}

export function buildFalseInterruptContinueInstruction(lastWords: string): string {
  const sanitized = lastWords.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return `(System: The user only made a non-speech or filler sound. Continue exactly where you stopped, starting right after: "${sanitized}". Do not greet, apologize, repeat anything or mention the interruption.)`;
}

export function shouldRetryConfirmedInterrupt(
  state: ConfirmedInterruptState | null,
  nowMs: number,
  isImmediateTranscriptFn: (text: string) => boolean,
  countWordsFn: (text: string) => number
): boolean {
  if (!state || state.retried) return false;
  if (nowMs - state.at > INTERRUPT_RETRY_WINDOW_MS) return false;
  const clean = state.transcript.trim();
  if (!clean) return false;
  return countWordsFn(clean) >= 2 && isImmediateTranscriptFn(clean);
}

export function buildInterruptedRetryInstruction(transcript: string): string {
  const sanitized = transcript.replace(/\s+/g, ' ').replace(/"/g, "'").trim();
  return `(System: The user interrupted you and said: "${sanitized}". Reply to that now, briefly and naturally. Never output <no speech>.)`;
}

export const DUPLICATE_TURN_WINDOW_MS = 8000;
export const DUPLICATE_CHECK_AUDIO_HOLD_MS = 1200;

export interface LastCompletedAiTurn {
  normalized: string;
  at: number;
  hadNewInputAfter: boolean;
  hadNewAudioAfter: boolean;
}

export type DuplicateCheckResult = 'duplicate' | 'distinct' | 'pending';

export function normalizeDuplicateTurnText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function isUnpromptedPostTurnWindow(
  lastTurn: LastCompletedAiTurn | null,
  nowMs: number = Date.now()
): boolean {
  if (!lastTurn) return false;
  if (lastTurn.hadNewInputAfter || lastTurn.hadNewAudioAfter) return false;
  return nowMs - lastTurn.at < DUPLICATE_TURN_WINDOW_MS;
}

export function evaluateDuplicateAiPrefix(
  lastTurn: LastCompletedAiTurn | null,
  prefixText: string,
  nowMs: number = Date.now()
): DuplicateCheckResult {
  if (!lastTurn || lastTurn.hadNewInputAfter) return 'distinct';
  if (nowMs - lastTurn.at >= DUPLICATE_TURN_WINDOW_MS) return 'distinct';

  const normalizedPrefix = normalizeDuplicateTurnText(prefixText);
  if (!normalizedPrefix) return 'pending';

  const lastNorm = normalizeDuplicateTurnText(lastTurn.normalized);
  if (!lastNorm) return 'distinct';

  if (lastTurn.hadNewAudioAfter && lastNorm.length < 28) {
    return 'distinct';
  }

  const minMatchLen = !lastTurn.hadNewAudioAfter
    ? Math.min(10, Math.max(4, Math.floor(lastNorm.length * 0.6)))
    : Math.min(48, Math.max(28, Math.floor(lastNorm.length * 0.75)));

  const matchesPrefix =
    lastNorm.startsWith(normalizedPrefix) || normalizedPrefix.startsWith(lastNorm);

  if (normalizedPrefix.length >= minMatchLen) {
    return matchesPrefix ? 'duplicate' : 'distinct';
  }

  if (normalizedPrefix.length >= 4 && !matchesPrefix) {
    return 'distinct';
  }

  return 'pending';
}

function hasContiguousWordOverlap(sourceWords: string[], candidateWords: string[], span: number): boolean {
  if (sourceWords.length < span || candidateWords.length < span) return false;
  for (let i = 0; i <= candidateWords.length - span; i++) {
    const phrase = candidateWords.slice(i, i + span).join(' ');
    for (let j = 0; j <= sourceWords.length - span; j++) {
      if (sourceWords.slice(j, j + span).join(' ') === phrase) {
        return true;
      }
    }
  }
  return false;
}

function shareWordStem(a: string, b: string): boolean {
  if (a === b) return true;
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  // Handle short inflectional suffixes (e.g. Nepali "कुन"/"कुनै", "गीत"/"गीतको").
  return shorter.length >= 3 && longer.startsWith(shorter) && longer.length - shorter.length <= 3;
}

function countFuzzyUniqueMatches(sourceWords: string[], candidateWords: string[]): number {
  const used = new Set<number>();
  let shared = 0;
  for (const cw of candidateWords) {
    for (let i = 0; i < sourceWords.length; i++) {
      if (!used.has(i) && shareWordStem(sourceWords[i], cw)) {
        used.add(i);
        shared += 1;
        break;
      }
    }
  }
  return shared;
}

function isUnpromptedParaphrase(lastWords: string[], candWords: string[]): boolean {
  const minWords = Math.min(lastWords.length, candWords.length);
  const maxWords = Math.max(lastWords.length, candWords.length);
  if (minWords < 3 || maxWords > minWords + 4) return false;
  const shared = countFuzzyUniqueMatches(lastWords, candWords);
  if (shared / maxWords >= 0.6) return true;
  return hasContiguousWordOverlap(lastWords, candWords, 2) && shared / minWords >= 0.6;
}

/**
 * Catches repeated AI turns even when punctuation differs, a short filler opener
 * was prepended (e.g. "Oh, ..."), a later sentence was repeated, hangover/noise
 * audio flipped `hadNewAudioAfter` before a verbatim repeat, or the model
 * paraphrased the exact same question/prompt with no new user speech.
 */
export function isContainedOrRepeatedAiTurn(
  lastTurn: LastCompletedAiTurn | null,
  candidateText: string,
  isTurnComplete: boolean,
  nowMs: number = Date.now()
): boolean {
  if (!lastTurn || lastTurn.hadNewInputAfter) return false;
  if (nowMs - lastTurn.at >= DUPLICATE_TURN_WINDOW_MS) return false;

  const lastNorm = normalizeDuplicateTurnText(lastTurn.normalized);
  const candNorm = normalizeDuplicateTurnText(candidateText);
  if (!lastNorm || !candNorm) return false;

  const lastWords = lastNorm.split(' ').filter(Boolean);
  const candWords = candNorm.split(' ').filter(Boolean);
  const strictlyUnprompted = !lastTurn.hadNewAudioAfter;

  if (isTurnComplete) {
    if (candNorm === lastNorm) return true;
    const minLen = Math.min(candNorm.length, lastNorm.length);
    const maxLen = Math.max(candNorm.length, lastNorm.length);
    if (
      lastNorm.length >= 6 &&
      candNorm.length <= lastNorm.length + 12 &&
      (lastNorm.includes(candNorm) || candNorm.includes(lastNorm)) &&
      minLen >= Math.floor(maxLen * 0.7)
    ) {
      return true;
    }

    if (
      lastWords.length >= 4 &&
      candWords.length >= 4 &&
      candWords.length <= lastWords.length + 3 &&
      lastWords.length <= candWords.length + 4
    ) {
      const lastWordSet = new Set(lastWords);
      let shared = 0;
      for (const w of candWords) {
        if (lastWordSet.has(w)) shared++;
      }
      if (shared / Math.max(lastWords.length, candWords.length) >= 0.8) {
        return true;
      }
    }

    if (strictlyUnprompted && isUnpromptedParaphrase(lastWords, candWords)) {
      return true;
    }
    return false;
  }

  // Streaming check for unprompted paraphrases that diverge on the first word
  if (strictlyUnprompted && candWords.length >= 4 && isUnpromptedParaphrase(lastWords, candWords)) {
    return true;
  }

  // Streaming check for repeats that diverge in the first few characters (filler prefix / suffix repeat)
  if (candNorm.length < 24) return false;
  if (lastNorm.includes(candNorm)) return true;
  if (lastNorm.length >= 24 && candNorm.includes(lastNorm) && candNorm.length <= lastNorm.length + 16) {
    return true;
  }
  if (
    lastWords.length >= 5 &&
    candWords.length >= 5 &&
    candNorm.length <= lastNorm.length + 20 &&
    hasContiguousWordOverlap(lastWords, candWords, 5)
  ) {
    return true;
  }
  return false;
}

export interface SoftInterruptTurnCompleteParams {
  stillSpeaking: boolean;
  pauseElapsedMs: number;
  backchannelTranscriptDuringPause: boolean;
  serverSentInterruptedDuringPause: boolean;
  prevTurnAlreadyCompleted: boolean;
  serverSentReplyOrToolDuringPause: boolean;
  hasNonBackchannelTranscriptInPause: boolean;
  sawRealUserTranscriptInPause: boolean;
}

export function shouldCancelSoftInterruptOnTurnComplete(
  params: SoftInterruptTurnCompleteParams
): boolean {
  if (params.stillSpeaking) return false;
  if (params.serverSentReplyOrToolDuringPause) return false;
  if (params.hasNonBackchannelTranscriptInPause || params.sawRealUserTranscriptInPause) return false;
  if (!params.backchannelTranscriptDuringPause && params.pauseElapsedMs < 1200) return false;
  return params.serverSentInterruptedDuringPause || params.prevTurnAlreadyCompleted;
}

export interface DroppedUserTurnParams {
  transcript: string;
  musicActive: boolean;
  isVideoFullscreen: boolean;
  isNapMode: boolean;
  isBackchannelOnly: boolean;
  hasLetters: boolean;
  lastRetriedTranscript: string;
  lastRetriedAt: number;
  now: number;
  cooldownMs?: number;
}

export function shouldRetryDroppedUserTurn(params: DroppedUserTurnParams): boolean {
  if (params.musicActive || params.isVideoFullscreen || params.isNapMode) return false;
  const trimmed = params.transcript.trim();
  if (!trimmed || !params.hasLetters || params.isBackchannelOnly) return false;
  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length < 2 && trimmed.replace(/\s+/g, "").length < 4) return false;
  const cooldown = params.cooldownMs ?? 15_000;
  const normalized = trimmed.toLowerCase().replace(/\s+/g, " ");
  if (
    params.lastRetriedTranscript &&
    params.lastRetriedTranscript === normalized &&
    params.now - params.lastRetriedAt < cooldown
  ) {
    return false;
  }
  return true;
}

export function buildDroppedUserTurnRetryInstruction(transcript: string): string {
  const safe = transcript.trim().slice(0, 300);
  return `[SYSTEM NOTE: Your previous turn produced no audible reply to real user speech.] The user just said: "${safe}". Respond briefly and naturally in their language right now (even if they canceled or changed their mind, acknowledge it briefly).`;
}
