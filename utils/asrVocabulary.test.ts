import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type { AudioTranscriptionConfig } from "@google/genai";
import {
  buildCustomVocabulary,
  buildInputAudioTranscriptionConfig,
  CASUAL_TEEN_NEPALI_VOCAB,
  CONVERSATIONAL_NEPALI_VOCAB,
  connectWithAsrFallback,
  DEFAULT_ASR_LANGUAGE_CODES,
  formatAsrStartupLog,
  LANGUAGE_UNDERSTANDING_SECTION,
  MAX_CUSTOM_VOCABULARY,
  MOVEMENT_COMMANDS_VOCAB,
  MUSIC_WORDS_VOCAB,
  ROBOT_NAMES_VOCAB,
  shouldRetryAsrOnClose,
  SLEEP_MUTE_CAMERA_VOCAB,
} from "./asrVocabulary";

test("system prompt embeds LANGUAGE_UNDERSTANDING_SECTION right after VOICE & AUDIO IDENTITY and keeps anchor headings unchanged", () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), "server.ts"), "utf8");

  const voiceIdx = serverSource.indexOf("VOICE & AUDIO IDENTITY (CRITICAL)");
  const langIdx = serverSource.indexOf("${LANGUAGE_UNDERSTANDING_SECTION}");
  const latencyIdx = serverSource.indexOf("RESPONSE OPTIMIZATION & LATENCY");
  const musicIdx = serverSource.indexOf("MUSIC MODE (STRICT PROTOCOL)");

  assert.ok(voiceIdx !== -1, "VOICE & AUDIO IDENTITY (CRITICAL) anchor must exist");
  assert.ok(latencyIdx !== -1, "RESPONSE OPTIMIZATION & LATENCY anchor must exist");
  assert.ok(musicIdx !== -1, "MUSIC MODE (STRICT PROTOCOL) anchor must exist");
  assert.ok(
    voiceIdx < langIdx && langIdx < latencyIdx,
    "LANGUAGE_UNDERSTANDING_SECTION must be placed right after VOICE & AUDIO IDENTITY and before RESPONSE OPTIMIZATION & LATENCY"
  );

  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("DEFAULT IS NEPALI"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("DEFAULT LANGUAGE: NEPALI"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("ONLY when spoken to in Hindi"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("ONLY when spoken to in English"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Hindi-derived"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Maithili, Bhojpuri, Punjabi"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Spanish, Korean, Chinese"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("DO NOT DRIFT INTO HINDI"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("IMMEDIATELY switch back to **Nepali**"));
  assert.ok(!LANGUAGE_UNDERSTANDING_SECTION.includes("{OTHER_REPLY_LANGUAGE}"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Nepali:"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Hindi (switch ONLY when these are clearly present):"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Maithili:"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Bhojpuri:"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Punjabi:"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("MIXED SPEECH, TEEN NEPALI & CODE-SWITCHING:"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("Nepali teen speech"));
  assert.ok(LANGUAGE_UNDERSTANDING_SECTION.includes("म / छ / छैन / र / अनि / होइन"));
});

test("buildCustomVocabulary trims, de-duplicates, drops empties, preserves priority, and caps at 100", () => {
  const noisy = buildCustomVocabulary([
    ["  Cattech  ", "", "   ", "cattech", "कैटटेक", "Cat Tech"],
    [" forward ", "Forward", "अगाडि", "stop", "  "],
    Array.from({ length: 120 }, (_, i) => `term_${i}`),
  ]);

  assert.equal(noisy.length, MAX_CUSTOM_VOCABULARY);
  assert.equal(noisy[0], "Cattech");
  assert.equal(noisy[1], "कैटटेक");
  assert.equal(noisy[2], "Cat Tech");
  assert.equal(noisy[3], "forward");
  assert.equal(noisy[4], "अगाडि");
  assert.equal(noisy[5], "stop");
  assert.equal(noisy.filter((item) => item.trim() === "").length, 0);
  assert.equal(new Set(noisy.map((item) => item.toLowerCase())).size, noisy.length);

  // Default vocabulary sanity checks
  const defaults = buildCustomVocabulary();
  assert.ok(defaults.length > 0 && defaults.length <= MAX_CUSTOM_VOCABULARY);
  assert.equal(defaults.filter((item) => item.trim() === "").length, 0);
  assert.equal(new Set(defaults.map((item) => item.toLowerCase())).size, defaults.length);
  assert.equal(defaults[0], ROBOT_NAMES_VOCAB[0]);
  assert.ok(defaults.includes("क्याटटेक"));
  assert.ok(!defaults.includes("कैटटेक"), "Default vocab should prioritize Nepali क्याटटेक without Hindi spelling bias");
  assert.ok(defaults.includes("अगाडि"));
  assert.ok(defaults.includes("गीत बजाउनुहोस्"));
  assert.ok(!defaults.includes("गाना चलाओ"), "Default vocab should avoid Hindi bias terms pulling Nepali off-target");
  assert.ok(defaults.includes("fullscreen"));
  assert.ok(defaults.includes("mute"));
  assert.ok(defaults.includes("camera"));
  assert.ok(MOVEMENT_COMMANDS_VOCAB.length > 0);
  assert.ok(MUSIC_WORDS_VOCAB.length > 0);
  assert.ok(SLEEP_MUTE_CAMERA_VOCAB.length > 0);
  assert.ok(CASUAL_TEEN_NEPALI_VOCAB.length > 0);
  assert.ok(CONVERSATIONAL_NEPALI_VOCAB.length > 0);
  assert.ok(defaults.includes("छैन"));
  assert.ok(defaults.includes("अनि"));
  assert.ok(defaults.includes("यार"));
  assert.ok(defaults.includes("vibe"));
  assert.ok(defaults.includes("नमस्ते"));
  assert.ok(defaults.includes("सन्चै छौ"));
  assert.ok(defaults.includes("कति बज्यो"));
  assert.ok(defaults.includes("कल गर"));
  assert.equal(defaults.length, MAX_CUSTOM_VOCABULARY);
});

test("buildInputAudioTranscriptionConfig handles every env combination", () => {
  // Default: customVocabulary on, languageCodes biased to ne-NP,en-IN (no default hi-IN drift)
  const defaultBuild = buildInputAudioTranscriptionConfig({ env: {} });
  assert.ok(Array.isArray(defaultBuild.config.customVocabulary));
  assert.ok(defaultBuild.vocabCount > 0 && defaultBuild.vocabCount <= 100);
  assert.deepEqual(defaultBuild.config.languageCodes, [...DEFAULT_ASR_LANGUAGE_CODES]);
  assert.deepEqual(defaultBuild.languageCodes, ["ne-NP", "en-IN"]);
  assert.deepEqual(defaultBuild.enabledOptions, ["customVocabulary", "languageCodes"]);
  assert.equal(
    formatAsrStartupLog(defaultBuild.vocabCount, defaultBuild.languageCodes),
    `[asr] vocab=${defaultBuild.vocabCount} languageCodes=ne-NP,en-IN`
  );

  // ASR_CUSTOM_VOCAB=off and ASR_LANGUAGE_CODES=off disables both
  const allOffBuild = buildInputAudioTranscriptionConfig({
    env: { ASR_CUSTOM_VOCAB: "off", ASR_LANGUAGE_CODES: "off" },
  });
  assert.deepEqual(allOffBuild.config, {});
  assert.equal(allOffBuild.vocabCount, 0);
  assert.deepEqual(allOffBuild.languageCodes, []);
  assert.deepEqual(allOffBuild.enabledOptions, []);
  assert.equal(
    formatAsrStartupLog(allOffBuild.vocabCount, allOffBuild.languageCodes),
    "[asr] vocab=0 languageCodes=none"
  );

  // Both enabled with messy spacing & duplicate language code
  const bothBuild = buildInputAudioTranscriptionConfig({
    env: { ASR_CUSTOM_VOCAB: "on", ASR_LANGUAGE_CODES: " ne-NP, hi-IN , en-IN , ne-NP , " },
  });
  assert.ok(Array.isArray(bothBuild.config.customVocabulary));
  assert.deepEqual(bothBuild.config.languageCodes, ["ne-NP", "hi-IN", "en-IN"]);
  assert.deepEqual(bothBuild.enabledOptions, ["customVocabulary", "languageCodes"]);
  assert.equal(
    formatAsrStartupLog(bothBuild.vocabCount, bothBuild.languageCodes),
    `[asr] vocab=${bothBuild.vocabCount} languageCodes=ne-NP,hi-IN,en-IN`
  );

  // Only language codes enabled
  const langOnlyBuild = buildInputAudioTranscriptionConfig({
    env: { ASR_CUSTOM_VOCAB: "OFF", ASR_LANGUAGE_CODES: "ne-NP,hi-IN" },
  });
  assert.equal(langOnlyBuild.config.customVocabulary, undefined);
  assert.deepEqual(langOnlyBuild.config.languageCodes, ["ne-NP", "hi-IN"]);
  assert.deepEqual(langOnlyBuild.enabledOptions, ["languageCodes"]);

  // Explicit disableAll (after fallback) overrides env
  const disabledBuild = buildInputAudioTranscriptionConfig({
    env: { ASR_CUSTOM_VOCAB: "on", ASR_LANGUAGE_CODES: "ne-NP,hi-IN" },
    disableAll: true,
  });
  assert.deepEqual(disabledBuild.config, {});
  assert.equal(disabledBuild.vocabCount, 0);
  assert.deepEqual(disabledBuild.languageCodes, []);
  assert.deepEqual(disabledBuild.enabledOptions, []);
});

test("connectWithAsrFallback retries once without new ASR options on failure and logs dropped options", async () => {
  const asrBuild = buildInputAudioTranscriptionConfig({
    env: { ASR_CUSTOM_VOCAB: "on", ASR_LANGUAGE_CODES: "ne-NP,hi-IN,en-IN" },
  });

  // Case 1: Succeeds on first attempt
  const firstAttemptConfigs: AudioTranscriptionConfig[] = [];
  const okRes = await connectWithAsrFallback({
    asrBuild,
    connect: async (cfg) => {
      firstAttemptConfigs.push(cfg);
      return { id: "session-ok" };
    },
  });
  assert.equal(firstAttemptConfigs.length, 1);
  assert.deepEqual(okRes.droppedOptions, []);
  assert.equal(okRes.session.id, "session-ok");

  // Case 2: First connect fails with both options -> stages fallback keeping languageCodes first
  const retryConfigs: AudioTranscriptionConfig[] = [];
  const droppedLogs: string[][] = [];
  const fallbackRes = await connectWithAsrFallback({
    asrBuild,
    connect: async (cfg) => {
      retryConfigs.push(cfg);
      if (retryConfigs.length === 1) {
        throw new Error("Invalid argument: unsupported customVocabulary option");
      }
      return { id: "session-lang-only" };
    },
    onFallback: (dropped) => {
      droppedLogs.push(dropped);
    },
  });
  assert.equal(retryConfigs.length, 2);
  assert.ok(retryConfigs[0].customVocabulary && retryConfigs[0].languageCodes);
  assert.equal(retryConfigs[1].customVocabulary, undefined);
  assert.deepEqual(retryConfigs[1].languageCodes, ["ne-NP", "hi-IN", "en-IN"]);
  assert.deepEqual(droppedLogs, [["customVocabulary"]]);
  assert.deepEqual(fallbackRes.droppedOptions, ["customVocabulary"]);
  assert.equal(fallbackRes.session.id, "session-lang-only");

  // Case 2b: Both customVocabulary and languageCodes fail -> drops all options as final fallback
  const fullRetryConfigs: AudioTranscriptionConfig[] = [];
  const fullDroppedLogs: string[][] = [];
  const fullFallbackRes = await connectWithAsrFallback({
    asrBuild,
    connect: async (cfg) => {
      fullRetryConfigs.push(cfg);
      if (fullRetryConfigs.length <= 2) {
        throw new Error("Invalid argument: unsupported inputAudioTranscription option");
      }
      return { id: "session-fallback" };
    },
    onFallback: (dropped) => {
      fullDroppedLogs.push(dropped);
    },
  });
  assert.equal(fullRetryConfigs.length, 3);
  assert.deepEqual(fullRetryConfigs[2], {});
  assert.deepEqual(fullDroppedLogs, [["customVocabulary"], ["customVocabulary", "languageCodes"]]);
  assert.deepEqual(fullFallbackRes.droppedOptions, ["customVocabulary", "languageCodes"]);
  assert.equal(fullFallbackRes.session.id, "session-fallback");

  // Case 3: No new ASR options enabled -> throws immediately without retrying
  const emptyBuild = buildInputAudioTranscriptionConfig({ disableAll: true });
  let emptyAttempts = 0;
  await assert.rejects(
    () =>
      connectWithAsrFallback({
        asrBuild: emptyBuild,
        connect: async () => {
          emptyAttempts += 1;
          throw new Error("network down");
        },
      }),
    /network down/
  );
  assert.equal(emptyAttempts, 1);

  // Case 4: Close-before-setupComplete detection helper
  assert.equal(shouldRetryAsrOnClose(1007, "Invalid JSON payload", false, ["languageCodes"]), true);
  assert.equal(shouldRetryAsrOnClose(1000, "Unknown field customVocabulary", false, ["customVocabulary"]), true);
  assert.equal(shouldRetryAsrOnClose(1007, "Invalid", true, ["languageCodes"]), false);
  assert.equal(shouldRetryAsrOnClose(1007, "Invalid", false, []), false);
  assert.equal(shouldRetryAsrOnClose(1000, "Normal closure", false, ["customVocabulary"]), false);
});
