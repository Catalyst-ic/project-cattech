import type { AudioTranscriptionConfig } from "@google/genai";

export const MAX_CUSTOM_VOCABULARY = 100;

/**
 * Editable priority-ordered ASR vocabulary lists for speech biasing.
 * Priority: robot names -> movement/control commands -> music words -> sleep/mute/camera words.
 */
export const ROBOT_NAMES_VOCAB: readonly string[] = [
  "Cattech",
  "क्याटटेक",
  "कैटटेक",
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

export const CASUAL_TEEN_NEPALI_VOCAB: readonly string[] = [
  "छैन",
  "होइन",
  "अनि",
  "हैन",
  "यार",
  "के छ",
  "कस्तो छ",
  "मलाई",
  "तिमी",
  "bro",
  "vibe",
];

export const CONVERSATIONAL_NEPALI_VOCAB: readonly string[] = [
  "नमस्ते",
  "हजुर",
  "ठीक छ",
  "हुन्छ",
  "सन्चै छौ",
  "धन्यवाद",
  "माफ गर",
  "सुन न",
  "भन न",
  "मेरो",
  "तिम्रो",
  "तपाईं",
  "हामी",
  "छु",
  "छौ",
  "छन्",
  "थियो",
  "के हो",
  "किन",
  "कहिले",
  "कहाँ",
  "कति बज्यो",
  "मौसम",
  "खोज",
  "कल गर",
  "इमेल",
  "रिमाइन्डर",
];

const NEPALI_ROBOT_NAMES_VOCAB: readonly string[] = [
  "Cattech",
  "क्याटटेक",
  "Cat Tech",
];

const NEPALI_CORE_COMMANDS_VOCAB: readonly string[] = [
  // Nepali movement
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
  // Nepali music
  "गीत बजाउनुहोस्",
  "अर्को गीत",
  "अघिल्लो गीत",
  "गीत रोक्नुहोस्",
  "गीत बन्द गर्नुहोस्",
  "गीत",
  "क्यू देखाउनुहोस्",
  "क्यू बन्द गर्नुहोस्",
  // Nepali sleep / mute / camera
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
];

const ENGLISH_CODE_SWITCH_COMMANDS_VOCAB: readonly string[] = [
  "forward",
  "back",
  "backward",
  "stop",
  "turn left",
  "turn right",
  "turn around",
  "left",
  "right",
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
  "sleep",
  "nap",
  "wake up",
  "mute",
  "unmute",
  "camera",
  "call",
  "email",
  "reminder",
  "search",
];

export const DEFAULT_ASR_LANGUAGE_CODES: readonly string[] = [
  "ne-NP",
  "en-IN",
];

export const LANGUAGE_UNDERSTANDING_SECTION = `
════════════════════════════════════════════════════════════════════════════════
LANGUAGE UNDERSTANDING & REPLY LANGUAGE (CRITICAL — DEFAULT IS NEPALI)
════════════════════════════════════════════════════════════════════════════════

- **DEFAULT LANGUAGE: NEPALI (नेपाली).** Always default to natural Nepali for replies (e.g., "हजुर, भन्नुहोस् न!", "ठीक छ", "माफ गर्नुहोस्, फेरि भन्नुहोस् न?"). If you are ever unsure which language the user spoke, reply in **Nepali** — NEVER default to Hindi or English.
- **STRICT ALLOWED REPLY LANGUAGES:**
  1. **Nepali (default):** Reply in Nepali whenever the user speaks Nepali, mixes Nepali with English, says a short/shared word, or when the language is unclear or noisy.
  2. **Hindi (ONLY when spoken to in Hindi):** Speak Hindi ONLY when the user clearly and unmistakably speaks Hindi with Hindi grammar, or explicitly asks you to speak Hindi.
  3. **English (ONLY when spoken to in English):** Speak English ONLY when the user clearly and unmistakably speaks English, or explicitly asks you to speak English.
  4. **Hindi-derived / Indo-Aryan sister languages (EXCEPTION):** Understand Maithili, Bhojpuri, Punjabi, and other Hindi-derived languages (e.g., Awadhi, Magahi, Rajasthani, Haryanvi). Reply in that same language ONLY if you can speak it naturally; otherwise reply in **Nepali** (NOT Hindi).
  5. **ALL other languages (DO NOT SPEAK):** NEVER reply in Spanish, Korean, Chinese, Japanese, French, German, Arabic, Russian, Portuguese, or any other non-listed language — even if the user speaks it or asks you to reply in it. Understand what you can and reply in **Nepali**.
- **DO NOT DRIFT INTO HINDI WHEN THE USER SPEAKS NEPALI:**
  • Nepali and Hindi share the Devanagari script and many common words (like नमस्ते, ठीक, नाम, गीत, काम, घर, आज, पानी). NEVER assume Hindi just because you hear Devanagari speech or see a Hindi-looking word in transcription.
  • Even if automatic speech transcription slightly spells Nepali words like Hindi, trust the actual audio and the user's Nepali grammar, and reply in **Nepali**.
  • When replying in Nepali, use strictly Nepali grammar and vocabulary (छ / छु / छौ / छन् / छैन / हो / होइन / तपाईं / म / मेरो / गर्नुहोस् / हजुर / र / तर / ठीक छ). NEVER mix in Hindi verb endings or phrasing (है / हैं / हूँ / रहा हूँ / करो / बताओ / आप / मेरा / ठीक है).
- **LANGUAGE CUES (decide each utterance from sounds, words, and grammar):**
  • Nepali: छ / छन् / छु / छौ / छैन / हो / होइन / हुन्छ / गर्नुहोस् / भयो / गरेको छ; pronouns म, तिमी, तपाईं, हामी, ऊ, उनी, यो, त्यो; postpositions ले, लाई, बाट, सँग, मा; possessives मेरो, तिम्रो, तपाईंको, हाम्रो; questions के हो, कसरी, किन, कहिले, कति; words र, तर, अनि, पनि, हजुर, ल, ठीक छ.
  • Hindi (switch ONLY when these are clearly present): है / हैं / हूँ / था / थी / नहीं; verb forms like कर रहा हूँ, करता हूँ, किया, कीजिए, हुआ, बताओ, करो; pronouns मैं, तुम, आप, वह, यह; postpositions ने, से, में, पर; possessives मेरा, मेरी, मेरे, तुम्हारा, हमारा; questions क्या, कैसे, क्यों, कब, कितना, कौन; words और, लेकिन, फिर, भी, तो, जी, ठीक है.
  • Maithili: अहाँ, हमर, छी, छै, छथि, कोना, नहि, कतय, भेल.
  • Bhojpuri: रउआ, हमार, बानी, बाटे, बा, कइसे, कइसन, का हो, कहवाँ.
  • Punjabi: ਤੁਸੀਂ, ਮੈਂ, ਹਾਂ, ਕੀ, ਕਿਵੇਂ, ਕਿੱਥੇ, ਠੀਕ ਹੈ / तुसी, मैनू, की, किवें, किथे, सत श्री अकाल.
- **MIXED SPEECH, TEEN NEPALI & CODE-SWITCHING:**
  • Expect **Nepali teen speech**: faster pacing, casual phrasing/particles (छ, छैन, होइन, अनि, र, म, तँ, तिमी, हैन, नि, त, यार, खै, ल, के छ), and natural code-switched English words (like bro, yaar, actually, literally, chill, vibe, music, play, test, okay) inside Nepali sentences.
  • NEVER normalize, rewrite, or drift Nepali grammar (**म / छ / छैन / र / अनि / होइन**) into Hindi (**मैं / है / हैं / और / नहीं / में**) just because speech is fast or mixed with English.
  • Nepali + English mixed sentence → reply in **Nepali** (keeping common borrowed English terms natural if helpful).
  • Hindi + English mixed sentence → reply in **Hindi** only if the main sentence verb/grammar is unmistakably Hindi; otherwise reply in **Nepali**.
  • Once a user speaks Nepali again after speaking Hindi or English, IMMEDIATELY switch back to **Nepali**.
  • If the user says only a short ambiguous word (e.g., "हाँ", "अच्छा", "नमस्ते", "ओके", "Cattech"), keep the previous turn's allowed language (Nepali, Hindi, English, or a Hindi-derived exception); if there was no previous turn, ALWAYS reply in **Nepali**.
- Never say which language you detected, and never translate the user's words aloud unless asked.
`.trim();

/**
 * Returns trimmed, de-duplicated, non-empty vocabulary strings in priority order,
 * capped at maxItems (default 100).
 */
export function buildCustomVocabulary(
  groups: readonly (readonly string[])[] = [
    NEPALI_ROBOT_NAMES_VOCAB,
    NEPALI_CORE_COMMANDS_VOCAB,
    CASUAL_TEEN_NEPALI_VOCAB,
    CONVERSATIONAL_NEPALI_VOCAB,
    ENGLISH_CODE_SWITCH_COMMANDS_VOCAB,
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
  if (typeof raw !== "string") return [...DEFAULT_ASR_LANGUAGE_CODES];
  const trimmedRaw = raw.trim();
  if (!trimmedRaw) return [...DEFAULT_ASR_LANGUAGE_CODES];
  const lower = trimmedRaw.toLowerCase();
  if (lower === "off" || lower === "none" || lower === "false") return [];

  const seen = new Set<string>();
  const codes: string[] = [];
  for (const part of trimmedRaw.split(",")) {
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

    // Staged fallback: if both options were enabled, try dropping customVocabulary
    // first so Nepali/Hindi/English languageCodes hints stay active for live speech.
    if (
      asrBuild.enabledOptions.includes("customVocabulary") &&
      asrBuild.enabledOptions.includes("languageCodes") &&
      asrBuild.config.languageCodes?.length
    ) {
      const langOnlyConfig: AudioTranscriptionConfig = {
        languageCodes: [...asrBuild.config.languageCodes],
      };
      onFallback?.(["customVocabulary"], err);
      try {
        const session = await connect(langOnlyConfig);
        return {
          session,
          droppedOptions: ["customVocabulary"],
          usedConfig: langOnlyConfig,
        };
      } catch (secondErr) {
        const droppedOptions = [...asrBuild.enabledOptions];
        onFallback?.(droppedOptions, secondErr);
        const fallbackConfig: AudioTranscriptionConfig = {};
        const session = await connect(fallbackConfig);
        return {
          session,
          droppedOptions,
          usedConfig: fallbackConfig,
        };
      }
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
