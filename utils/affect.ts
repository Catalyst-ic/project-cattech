export type AffectLevel = 0 | 1 | 2;
export type AffectSpeaker = 'user' | 'model';

export interface AffectResult {
  emotion: string;
  level: AffectLevel;
  conf: number;
}

export interface QuestionWindowState {
  startedAt: number;
  moreTextAt: number | null;
  stoppedSpeakingAt: number | null;
}

export const QUESTION_MIN_HOLD_MS = 1200;
export const QUESTION_MAX_HOLD_MS = 3500;
export const QUESTION_AFTER_SPEECH_MS = 1500;

const TRAILING_DECOR_RE =
  /(?:[\s"'”’»›」』》〉】\)\]\}）］｝\uFE0E\uFE0F\u200D]|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}\p{Emoji_Modifier}?)+$/u;

export function trimQuestionTrailingDecor(text: string): string {
  if (!text) return '';
  return text.replace(TRAILING_DECOR_RE, '');
}

/**
 * Returns the 0-based index of the trailing '?' / '？' after trimming spaces,
 * closing quotes/brackets, and emoji, or -1 if the text does not end with a question.
 */
export function getTrailingQuestionIndex(text: string): number {
  const core = trimQuestionTrailingDecor(text);
  if (!core) return -1;
  const last = core[core.length - 1];
  if (last === '?' || last === '？') {
    return core.length - 1;
  }
  return -1;
}

export function endsWithQuestionMark(text: string): boolean {
  return getTrailingQuestionIndex(text) >= 0;
}

/**
 * Computes when `isQuestioning` should turn off:
 * whichever comes first of (more text after '?', 3.5 s after turning on, 1.5 s after speech stops),
 * while keeping it on for at least 1.2 s.
 */
export function computeQuestionOffAt(state: QuestionWindowState): number {
  const minOff = state.startedAt + QUESTION_MIN_HOLD_MS;
  const maxOff = state.startedAt + QUESTION_MAX_HOLD_MS;
  const candidates = [maxOff];

  if (state.moreTextAt !== null) {
    candidates.push(Math.max(minOff, state.moreTextAt));
  }
  if (state.stoppedSpeakingAt !== null) {
    candidates.push(Math.max(minOff, state.stoppedSpeakingAt + QUESTION_AFTER_SPEECH_MS));
  }

  return Math.min(...candidates);
}

export function extractLatestPhrase(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  const segments = trimmed.match(/[^.!?।…\n]+[.!?।…]*(?:["'”’»›\)\]\}\s\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0E\uFE0F\u200D]*)/gu);
  if (!segments || segments.length === 0) return trimmed;
  for (let i = segments.length - 1; i >= 0; i--) {
    const candidate = segments[i].trim();
    if (candidate) return candidate;
  }
  return trimmed;
}

export function countWords(text: string): number {
  const matches = text.trim().match(/[\p{L}\p{M}\p{N}'’]+/gu);
  return matches ? matches.length : 0;
}

const BACKCHANNEL_TOKEN_RE =
  /^(?:hm+|hum+|m+-?h+m*|mm+|uh+-?huh+|uh+-?uh+|uh+|um+|er+m*|ah+|oh+|oo+h+|hu+h+|hun+h+|haa+n*|ha+n+|yeah+|ye+p+|yu+p+|ok(?:ay)?|alright|right|sure|cool|nice|gotcha|achh?a+|acch?a+|ह(?:ं|ँ|म्+|म(?:्?म)+्?|ूँ+)|अं|उ(?:ं|म(?:्?म)*्?)|आह+|ओह+|हाँ+|अच्छा)$/iu;

const BACKCHANNEL_PHRASE_RE = /^(?:i\s+see|got\s+it|all\s+good)$/i;

const IMMEDIATE_INTERRUPT_KEYWORD_RE =
  /\b(?:stop|wait|hold|pause|quiet|silence|shut|enough|cancel|no|nevermind|never\s+mind|hey|cattech|excuse|sorry|what|who|why|how|when|where|which|play|skip|next|previous|back|queue|mute|unmute|sleep|nap|move|turn|forward|backward|left|right|come|go|look|tell|explain|repeat|again)\b|(?:रुको|रोक|पर्ख|चुप|बन्द|गीत|बजाउ|अर्को|अगाडि|पछाडि|के|किन|कसरी|कहाँ)/iu;

export function isBackchannelOnlyTranscript(text: string): boolean {
  const stripped = text
    .replace(/(?:<|\[|\{|\(|＜)[^>\}\)\]＞\n]{0,60}(?:>|\]|\}|\)|＞)/g, ' ')
    .trim();
  if (!stripped) return true;

  const normalizedPhrase = stripped
    .replace(/[.!?।,…~"'”’»›\)\]\}\s]+$/gu, '')
    .replace(/^["'“‘«‹\(\[\{\s]+/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalizedPhrase) return true;
  if (BACKCHANNEL_PHRASE_RE.test(normalizedPhrase)) return true;

  const tokens = normalizedPhrase.match(/[\p{L}\p{M}\p{N}'’-]+/gu);
  if (!tokens || tokens.length === 0) return true;
  if (tokens.length > 3) return false;

  return tokens.every(token => BACKCHANNEL_TOKEN_RE.test(token));
}

export function hasLatinOrDevanagariLetters(text: string): boolean {
  const stripped = text
    .replace(/(?:<|\[|\{|\(|＜)[^>\}\)\]＞\n]{0,60}(?:>|\]|\}|\)|＞)/g, ' ')
    .trim();
  if (!stripped) return false;
  return /[\p{Script=Latin}\p{Script=Devanagari}]/u.test(stripped);
}

export function isImmediateInterruptTranscript(text: string): boolean {
  if (!hasLatinOrDevanagariLetters(text)) return false;
  if (isBackchannelOnlyTranscript(text)) return false;
  if (IMMEDIATE_INTERRUPT_KEYWORD_RE.test(text)) return true;

  const tokens = text
    .replace(/(?:<|\[|\{|\(|＜)[^>\}\)\]＞\n]{0,60}(?:>|\]|\}|\)|＞)/g, ' ')
    .trim()
    .match(/[\p{L}\p{M}\p{N}'’-]+/gu);
  if (!tokens) return false;

  const nonBackchannelCount = tokens.filter(token => !BACKCHANNEL_TOKEN_RE.test(token)).length;
  return nonBackchannelCount >= 3;
}

function normalizeExplicitEmotion(raw: string): string {
  const lower = raw.trim().toLowerCase();
  switch (lower) {
    case 'mad':
      return 'angry';
    case 'afraid':
      return 'scared';
    case 'shocked':
      return 'surprised';
    case 'loving':
    case 'affectionate':
      return 'affection';
    default:
      return lower;
  }
}

const ENGLISH_EXPLICIT_COMMAND_RE =
  /\b(?:be|act|look|seem|pretend\s+to\s+be|show\s+me(?:\s+an?)?|give\s+me(?:\s+an?)?|make(?:\s+a|\s+your\s+face)?)\s+(?:really\s+|very\s+|super\s+|more\s+)?(sad|angry|mad|happy|scared|afraid|surprised|shocked|shy|sleepy|confused|worried|playful|loving|affectionate|affection)\b/i;

const INDIC_EXPLICIT_PATTERNS: Array<[RegExp, string]> = [
  [/(?:उदास\s+(?:हो\s*जाओ|बनो|लगो|होऊ|हुनुहोस्)|दुखी\s+(?:हो\s*जाओ|होऊ|हुनुहोस्)|(?:udaas|udas|dukhi)\s+(?:ho\s*jao|hou|hunuhos))/iu, 'sad'],
  [/(?:गुस्सा\s+(?:करो|हो\s*जाओ|दिखाओ)|नाराज\s+हो\s*जाओ|रिसाउ|रिसाऊ|रिसाउनुहोस्|रिस\s+(?:गर|देखाऊ)|(?:gussa)\s+(?:karo|ho\s*jao)|(?:risaau|risau))/iu, 'angry'],
  [/(?:खुश\s+(?:हो\s*जाओ|लगो)|खुसी\s+(?:होऊ|हुनुहोस्)|खुशी\s+(?:होऊ|हुनुहोस्)|मुस्कुरा(?:ओ|ऊ)|(?:khush\s+ho\s*jao)|(?:khusi|khushi)\s+(?:hou|hunuhos))/iu, 'happy'],
  [/(?:डर\s*जाओ|डराउ|डराऊ|डराउनुहोस्|(?:dar\s+jao|daraau|darau))/iu, 'scared'],
  [/(?:हैरान\s+हो\s*जाओ|चौंको|छक्क\s+(?:पर|पर्नुहोस्)|अचम्म\s+मान)/iu, 'surprised'],
  [/(?:शर्माओ|शर्मीले\s+बनो|लजाऊ|लजाउनुहोस्|लाज\s+मान|sharmao)/iu, 'shy'],
  [/(?:सुस्त\s+हो\s*जाओ|नींद\s+में\s+आ\s*जाओ|अल्छी\s+होऊ|निन्द्रा\s+लागेको\s+जस्तो\s+गर)/iu, 'sleepy'],
  [/(?:कन्फ्यूज\s+हो\s*जाओ|उलझ\s+जाओ|अलमल\s+होऊ|अलमल्ल\s+पर)/iu, 'confused'],
  [/(?:चिंतित\s+हो\s*जाओ|फिक्र\s+करो|चिन्तित\s+होऊ|चिन्ता\s+गर)/iu, 'worried'],
  [/(?:शरारती\s+बनो|चंचल\s+बनो|चञ्चल\s+होऊ|मस्ती\s+करो)/iu, 'playful'],
  [/(?:प्यार\s+दिखाओ|प्यारा\s+बनो|माया\s+देखाऊ|मायालु\s+(?:होऊ|हुनुहोस्))/iu, 'affection'],
];

export function matchExplicitAffectCommand(text: string): AffectResult | null {
  const trimmed = text.trim();
  if (!trimmed || endsWithQuestionMark(trimmed)) {
    return null;
  }

  const enMatch = trimmed.match(ENGLISH_EXPLICIT_COMMAND_RE);
  if (enMatch && enMatch[1]) {
    return {
      emotion: normalizeExplicitEmotion(enMatch[1]),
      level: 2,
      conf: 1,
    };
  }

  for (const [pattern, emotion] of INDIC_EXPLICIT_PATTERNS) {
    if (pattern.test(trimmed)) {
      return { emotion, level: 2, conf: 1 };
    }
  }

  return null;
}

export function isExplicitEmotionCommand(text: string): boolean {
  return matchExplicitAffectCommand(text) !== null;
}

const NEGATED_FEELING_RE =
  /\b(?:not|never|don't\s+feel|didn't\s+feel|isn't|aren't|ain't)\s+(?:feeling\s+|really\s+|very\s+)?(sad|lonely|tired|upset|sorry|angry|frustrated|scared|anxious|worried|afraid|excited|amazing)\b/i;

const SCARED_RE =
  /(?:\b(?:scared|afraid|terrified|anxious|panic|panicking|panicked|frightened)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:डर|डरा|डरलाग्दो|आत्तिए|घबरा|dar\s*lag)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const SAD_LOSS_RE =
  /(?:\b(?:sad|lonely|tired|exhausted|upset|sorry|depressed|heartbroken|grieving)\b|\bmy\b.{1,40}\b(?:died|passed\s+away)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:दुख|दुखी|दुःख|उदास|थक|थाक|एक्लो|अकेला|udaas|dukha|dukhi)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const ANGRY_RE =
  /(?:\b(?:angry|furious|frustrated|annoyed|irritated|hate)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:गुस्सा|नाराज|रिस|रिसा|gussa|risa)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const LAUGH_RE =
  /(?:\b(?:haha(?:ha)*|hehe(?:he)*|lol|lmao|rofl|jokes?|funny|hilarious|kidding|teasing|make\s+me\s+laugh)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:हाहा(?:हा)*|हीही|चुट्किला|चुटकुला|जोक|मजाक|रमाइलो|हँसाउ|हंसाओ|हंसो|हाँसो)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const GREAT_NEWS_RE =
  /(?:\b(?:great\s+news|good\s+news|excited|amazing|awesome|wonderful|fantastic|thrilled|woohoo|yay)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:खुसीको\s+खबर|अच्छी\s+खबर|बहुत\s+खुश|एकदम\s+खुसी|कमाल|बधाई)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const AFFECTION_RE =
  /(?:\b(?:thanks|thank\s+you|thx|love\s+you|love\s+u|adore\s+you)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:धन्यवाद|माया|प्यार|dhanyabad|dhanyavaad|pyaar)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

const SURPRISE_RE =
  /(?:\b(?:wow|no\s+way|oh\s+my\s+god|omg|whoa|woah|unbelievable)\b|(?:^|[^\p{L}\p{M}\p{N}])(?:वाह|अरे|ओहो|अचम्म|wah)(?=$|[^\p{L}\p{M}\p{N}]))/iu;

export function quickAffect(text: string, speaker: AffectSpeaker = 'user'): AffectResult | null {
  const trimmed = text.trim();
  if (!trimmed || endsWithQuestionMark(trimmed)) {
    return null;
  }

  const explicit = matchExplicitAffectCommand(trimmed);
  if (explicit) {
    return explicit;
  }

  if (NEGATED_FEELING_RE.test(trimmed)) {
    return null;
  }

  if (SCARED_RE.test(trimmed)) {
    return {
      emotion: speaker === 'user' ? 'worried' : 'scared',
      level: 2,
      conf: 0.85,
    };
  }

  if (SAD_LOSS_RE.test(trimmed)) {
    return {
      emotion: speaker === 'user' ? 'worried' : 'sad',
      level: 1,
      conf: 0.85,
    };
  }

  if (ANGRY_RE.test(trimmed)) {
    return {
      emotion: speaker === 'user' ? 'worried' : 'angry',
      level: 1,
      conf: 0.85,
    };
  }

  if (LAUGH_RE.test(trimmed)) {
    return {
      emotion: 'playful',
      level: 1,
      conf: 0.85,
    };
  }

  if (GREAT_NEWS_RE.test(trimmed)) {
    return {
      emotion: 'happy',
      level: 2,
      conf: 0.85,
    };
  }

  if (AFFECTION_RE.test(trimmed)) {
    return {
      emotion: 'affection',
      level: 1,
      conf: 0.85,
    };
  }

  if (SURPRISE_RE.test(trimmed)) {
    return {
      emotion: 'surprised',
      level: 1,
      conf: 0.85,
    };
  }

  return null;
}
