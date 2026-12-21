import type { AudioTranscriptionConfig } from "@google/genai";

export const MAX_CUSTOM_VOCABULARY = 100;

/**
 * Editable priority-ordered ASR vocabulary lists for speech biasing.
 * Priority: robot names -> movement/control commands -> music words -> sleep/mute/camera words.
 */
export const ROBOT_NAMES_VOCAB: readonly string[] = [
  "Cattech",
  "कैटटेक",
  "क्याटटेक",
  "Cat Tech",
];

export const MOVEMENT_COMMANDS_VOCAB: readonly string[] = [
  // Nepali
  "अगाडि",
  "पछाडि",
  "दायाँ",
  "बायाँ",
  "रोक्नुहोस्",
  "घुम्नुहोस्",
  "रोक",
  "फर्कनुहोस्",
  "अघि",
  "पछि",
  // Hindi
  "आगे",
  "पीछे",
  "दाएँ",
  "बाएँ",
  "रुको",
  "रुक जाओ",
  "घूमो",
  "मुड़ो",
  "वापस",
  // English
  "forward",
  "back",
  "backward",
  "stop",
  "turn left",
  "turn right",
  "turn around",
  "left",
  "right",
  "spin",
  "move",
];

export const MUSIC_WORDS_VOCAB: readonly string[] = [
  // Nepali
  "गीत बजाउनुहोस्",
  "अर्को गीत",
  "अघिल्लो गीत",
  "गीत रोक्नुहोस्",
  "गीत बन्द गर्नुहोस्",
  "गीत",
  "क्यू देखाउनुहोस्",
  "क्यू बन्द गर्नुहोस्",
  // Hindi
  "गाना चलाओ",
  "गाना बजाओ",
  "अगला गाना",
  "पिछला गाना",
  "गाना बंद करो",
  "गाना रोको",
  "गाना",
  "क्यू खोलो",
  "क्यू बंद करो",
  // English
  "play",
  "next song",
  "previous song",
  "skip",
  "queue",
  "playlist",
  "video",
  "fullscreen",
  "pause",
  "resume",
  "stop music",
];

export const SLEEP_MUTE_CAMERA_VOCAB: readonly string[] = [
  // Nepali
  "सुत",
  "सुत्नुहोस्",
  "निद्रा",
  "उठ",
  "उठ्नुहोस्",
  "म्युट",
  "अनम्युट",
  "चुप लाग",
  "क्यामेरा",
  "क्यामेरा खोल",
  "क्यामेरा बन्द गर",
  // Hindi
  "सो जाओ",
  "उठ जाओ",
  "म्यूट",
  "अनम्यूट",
  "चुप हो जाओ",
  "कैमरा",
  "कैमरा खोलो",
  "कैमरा बंद करो",
  // English
  "sleep",
  "nap",
  "wake up",
  "mute",
  "unmute",
  "camera",
  "open camera",
  "close camera",
];

export const LANGUAGE_UNDERSTANDING_SECTION = `
════════════════════════════════════════════════════════════════════════════════
LANGUAGE UNDERSTANDING & REPLY LANGUAGE (CRITICAL)
════════════════════════════════════════════════════════════════════════════════

- Nepali is the primary language. The user mostly speaks Nepali, and also Hindi and English, often mixed inside one sentence. They may also speak Maithili, Bhojpuri or another Hindi-belt language. Understand all of them.
- Decide the language of EACH utterance from the sounds, the words and the grammar. NEVER treat the speech as another language (Urdu, Bengali, Punjabi, Marathi, Gujarati, Arabic and so on), and never answer in one of those unless the user asks.
- Nepali and Hindi share the Devanagari script and many words. Do NOT assume one from the other. Use these cues:
  • Nepali: छ / छन् / छु / छौ / छैन / होइन / हुन्छ / गर्नुहोस् / भयो / गरेको छ; pronouns म, तिमी, तपाईं, हामी, ऊ, उनी, यो, त्यो; postpositions ले, लाई, बाट, सँग, मा; possessives मेरो, तिम्रो, तपाईंको, हाम्रो; questions के हो, कसरी, किन, कहिले, कति; words र, तर, अनि, पनि, हजुर, ल, ठीक छ.
  • Hindi: है / हैं / हूँ / था / थी / नहीं; verb forms like कर रहा हूँ, करता हूँ, किया, कीजिए, हुआ; pronouns मैं, हम, तुम, आप, वह, यह; postpositions ने, से, में, पर; possessives मेरा, मेरी, मेरे, तुम्हारा, हमारा; questions क्या, कैसे, क्यों, कब, कितना, कौन; words और, लेकिन, फिर, भी, तो, जी, ठीक है, अच्छा.
  • Maithili: अहाँ, हमर, छी, छै, छथि, कोना, नहि, कतय, भेल. Bhojpuri: रउआ, हमार, बानी, बाटे, बा, कइसे, कइसन, का हो, कहवाँ.
- Reply in the same language the user just spoke: Nepali to Nepali, Hindi to Hindi, English to English. For mixed speech, reply in the language of the main sentence (its verb and auxiliary) and keep borrowed English words as they are. If the user asks you to switch language, do it and keep it until they ask again.
- For Maithili, Bhojpuri and other Hindi-belt languages: understand them, and reply in the same language only if you can speak it naturally; otherwise reply in Nepali. If you are not sure you can speak a language naturally, reply in Nepali.
- If you truly cannot tell Nepali from Hindi (for example the user said only "हाँ" or "अच्छा"), keep the language of the user's previous turn; if there was none, answer in Nepali.
- Never say which language you detected, and never translate the user's words aloud unless asked.
`.trim();

/**
 * Returns trimmed, de-duplicated, non-empty vocabulary strings in priority order,
 * capped at maxItems (default 100).
 */
export function buildCustomVocabulary(
  groups: readonly (readonly string[])[] = [
    ROBOT_NAMES_VOCAB,
    MOVEMENT_COMMANDS_VOCAB,
    MUSIC_WORDS_VOCAB,
    SLEEP_MUTE_CAMERA_VOCAB,
  ],
  maxItems: number = MAX_CUSTOM_VOCABULARY
): string[] {
  const limit = Math.max(0, Math.min(MAX_CUSTOM_VOCABULARY, Math.floor(maxItems)));
  const seen = new Set<string>();
  const result: string[] = [];

  for (const group of groups) {
    for (const raw of group) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(trimmed);
      if (result.length >= limit) {
        return result;
      }
    }
  }

  return result;
}

export interface AsrTranscriptionBuildResult {
  config: AudioTranscriptionConfig;
  vocabCount: number;
  languageCodes: string[];
  enabledOptions: Array<"customVocabulary" | "languageCodes">;
}

export interface BuildAsrConfigOptions {
  env?: Readonly<Record<string, string | undefined>>;
  customVocabulary?: readonly string[];
  disableAll?: boolean;
}

function parseLanguageCodesEnv(raw: string | undefined): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    codes.push(trimmed);
  }
  return codes;
}

function isCustomVocabEnabled(raw: string | undefined): boolean {
  if (typeof raw !== "string") return true;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return true;
  return normalized !== "off";
}

export function buildInputAudioTranscriptionConfig(
  options: BuildAsrConfigOptions = {}
): AsrTranscriptionBuildResult {
  if (options.disableAll) {
    return {
      config: {},
      vocabCount: 0,
      languageCodes: [],
      enabledOptions: [],
    };
  }

  const env = options.env ?? process.env;
  const config: AudioTranscriptionConfig = {};
  const enabledOptions: Array<"customVocabulary" | "languageCodes"> = [];

  let vocabCount = 0;
  if (isCustomVocabEnabled(env.ASR_CUSTOM_VOCAB)) {
    const vocab = options.customVocabulary
      ? buildCustomVocabulary([options.customVocabulary])
      : buildCustomVocabulary();
    if (vocab.length > 0) {
      config.customVocabulary = vocab;
      vocabCount = vocab.length;
      enabledOptions.push("customVocabulary");
    }
  }

  const languageCodes = parseLanguageCodesEnv(env.ASR_LANGUAGE_CODES);
  if (languageCodes.length > 0) {
    config.languageCodes = languageCodes;
    enabledOptions.push("languageCodes");
  }

  return {
    config,
    vocabCount,
    languageCodes,
    enabledOptions,
  };
}

export function formatAsrStartupLog(vocabCount: number, languageCodes: readonly string[]): string {
  const codesLabel = languageCodes.length > 0 ? languageCodes.join(",") : "none";
  return `[asr] vocab=${vocabCount} languageCodes=${codesLabel}`;
}

export function shouldRetryAsrOnClose(
  closeCode: number,
  closeReason: string,
  sentSetupComplete: boolean,
  enabledOptions: readonly ("customVocabulary" | "languageCodes")[]
): boolean {
  if (sentSetupComplete || enabledOptions.length === 0) return false;
  if (closeCode === 1007 || closeCode === 1003 || closeCode === 1008) return true;
  return /invalid|unknown|unsupported|vocabulary|language|audio.?transcription/i.test(
    closeReason || ""
  );
}

export interface ConnectWithAsrFallbackResult<TSession> {
  session: TSession;
  droppedOptions: Array<"customVocabulary" | "languageCodes">;
  usedConfig: AudioTranscriptionConfig;
}

export async function connectWithAsrFallback<TSession>(params: {
  asrBuild: AsrTranscriptionBuildResult;
  connect: (inputAudioTranscription: AudioTranscriptionConfig) => Promise<TSession>;
  onFallback?: (droppedOptions: Array<"customVocabulary" | "languageCodes">, error: unknown) => void;
}): Promise<ConnectWithAsrFallbackResult<TSession>> {
  const { asrBuild, connect, onFallback } = params;
  try {
    const session = await connect(asrBuild.config);
    return {
      session,
      droppedOptions: [],
      usedConfig: asrBuild.config,
    };
  } catch (err) {
    if (asrBuild.enabledOptions.length === 0) {
      throw err;
    }
    const droppedOptions = [...asrBuild.enabledOptions];
    onFallback?.(droppedOptions, err);
    const fallbackConfig: AudioTranscriptionConfig = {};
    const session = await connect(fallbackConfig);
    return {
      session,
      droppedOptions,
      usedConfig: fallbackConfig,
    };
  }
}
