import { GoogleGenAI } from "@google/genai";
import type { DynamicFaceConfig, EmoEmotion } from "../types";
import { PET_VOICE_NAME } from "./petVoice.ts";
import {
  buildDecoupledPetPersonaPrompt,
  createPetPersonaStreamParser,
  DEFAULT_PET_PERSONA_MODEL,
  PET_PERSONA_TIMEOUT_MS,
  sanitizePetPersonaConfig,
  sanitizeSpokenPetReply,
  validateExternalPersonaEndpointUrl,
  type PetPersonaConfig,
} from "./petPersona.ts";
import { extractTokenCounts, type ExtractedTokenCounts } from "./apiUsageUtils.ts";

export interface PetPersonaHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface PetPersonaTurnMetrics {
  pet_persona_ttfb_ms: number;
  pet_persona_llm_ms: number;
  pet_persona_tts_ttfb_ms: number | null;
  pet_persona_total_ms: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

export interface RunDecoupledPetTurnParams {
  userText: string;
  config?: Partial<PetPersonaConfig>;
  memory?: string;
  history?: PetPersonaHistoryTurn[];
  includeAudio?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  onFace?: (emotion: EmoEmotion, faceConfig: DynamicFaceConfig) => void;
  onTextDelta?: (chunk: string) => void;
  onAudioChunk?: (base64Pcm: string) => void;
}

export interface RunDecoupledPetTurnResult {
  ok: boolean;
  fallback: boolean;
  fallbackReason?: string;
  text: string;
  emotion?: EmoEmotion;
  faceConfig?: DynamicFaceConfig;
  usage?: ExtractedTokenCounts;
  metrics: PetPersonaTurnMetrics;
}

let cachedGeminiKey = "";
let cachedPetAi: GoogleGenAI | null = null;
let cachedAudioAi: GoogleGenAI | null = null;

function getSharedGeminiClients(apiKey: string): { petAi: GoogleGenAI; audioAi: GoogleGenAI } {
  if (!cachedPetAi || !cachedAudioAi || cachedGeminiKey !== apiKey) {
    cachedPetAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedAudioAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
    cachedGeminiKey = apiKey;
  }
  return { petAi: cachedPetAi, audioAi: cachedAudioAi };
}

export function resolveThinkingLevelForModel(modelId: string): "minimal" | "low" {
  const lower = modelId.trim().toLowerCase();
  // 'minimal' is supported on gemini-helium and gemini-3.5-flash-lite; gemini-4-* models use 'low'.
  if (lower.includes("helium") || lower.includes("3.5-flash-lite")) {
    return "minimal";
  }
  return "low";
}

function formatConversationInput(userText: string, history: readonly PetPersonaHistoryTurn[]): string {
  const recent = history
    .filter((t) => t && typeof t.text === "string" && t.text.trim())
    .slice(-8)
    .map((t) => `${t.role === "user" ? "User" : "Cattech"}: ${t.text.trim()}`);
  if (recent.length === 0) {
    return userText.trim();
  }
  return `Recent conversation:\n${recent.join("\n")}\n\nUser: ${userText.trim()}`;
}

async function streamBuiltInGeminiPersonaText(params: {
  petAi: GoogleGenAI;
  modelId: string;
  systemInstruction: string;
  userText: string;
  history: readonly PetPersonaHistoryTurn[];
  signal: AbortSignal;
  onToken: (delta: string) => void;
  onUsage?: (usage: ExtractedTokenCounts) => void;
}): Promise<void> {
  const model = params.modelId || DEFAULT_PET_PERSONA_MODEL;
  const thinkingLevel = resolveThinkingLevelForModel(model);
  const input = formatConversationInput(params.userText, params.history);

  const stream = await params.petAi.interactions.create({
    model,
    input,
    system_instruction: params.systemInstruction,
    generation_config: {
      thinking_level: thinkingLevel,
    },
    stream: true,
    store: false,
  });

  for await (const event of stream) {
    if (params.signal.aborted) break;
    if (event.event_type === "step.delta" && event.delta?.type === "text" && event.delta.text) {
      params.onToken(event.delta.text);
    } else {
      const counts = extractTokenCounts(event);
      if (counts.reported) {
        params.onUsage?.(counts);
      }
    }
  }
}

async function streamExternalPersonaText(params: {
  endpointUrl: string;
  apiKey?: string;
  modelId: string;
  systemInstruction: string;
  userText: string;
  history: readonly PetPersonaHistoryTurn[];
  conciseStreaming: boolean;
  signal: AbortSignal;
  fetchImpl: typeof fetch;
  onToken: (delta: string) => void;
}): Promise<void> {
  const messages = [
    { role: "system", content: params.systemInstruction },
    ...params.history
      .filter((t) => t && typeof t.text === "string" && t.text.trim())
      .slice(-8)
      .map((t) => ({ role: t.role, content: t.text.trim() })),
    { role: "user", content: params.userText.trim() },
  ];

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "text/event-stream, application/json",
  };
  if (params.apiKey) {
    headers.Authorization = `Bearer ${params.apiKey}`;
  }

  const res = await params.fetchImpl(params.endpointUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: params.modelId || DEFAULT_PET_PERSONA_MODEL,
      messages,
      stream: true,
      max_tokens: params.conciseStreaming ? 96 : 220,
      temperature: 0.7,
    }),
    signal: params.signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`External persona HTTP ${res.status}${errText ? `: ${errText.slice(0, 120)}` : ""}`);
  }

  const contentType = res.headers.get("content-type") || "";
  if (!contentType.includes("text/event-stream") || !res.body) {
    const json = (await res.json()) as {
      text?: string;
      reply?: string;
      choices?: Array<{ message?: { content?: string }; text?: string }>;
    };
    const content =
      json?.choices?.[0]?.message?.content ??
      json?.choices?.[0]?.text ??
      json?.text ??
      json?.reply ??
      "";
    if (typeof content === "string" && content.trim()) {
      params.onToken(content);
    }
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  while (!params.signal.aborted) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, "\n");
    let nlIdx = buf.indexOf("\n");
    while (nlIdx !== -1) {
      const line = buf.slice(0, nlIdx).trim();
      buf = buf.slice(nlIdx + 1);
      if (line.startsWith("data:")) {
        const dataStr = line.slice(5).trim();
        if (dataStr === "[DONE]") {
          return;
        }
        try {
          const parsed = JSON.parse(dataStr) as {
            choices?: Array<{ delta?: { content?: string }; text?: string }>;
            delta?: { text?: string; content?: string };
            text?: string;
          };
          const token =
            parsed?.choices?.[0]?.delta?.content ??
            parsed?.choices?.[0]?.text ??
            parsed?.delta?.text ??
            parsed?.delta?.content ??
            parsed?.text ??
            "";
          if (typeof token === "string" && token) {
            params.onToken(token);
          }
        } catch {
          // Ignore non-JSON SSE keepalives
        }
      }
      nlIdx = buf.indexOf("\n");
    }
  }
}

async function streamPetTtsClause(params: {
  audioAi: GoogleGenAI;
  text: string;
  signal: AbortSignal;
  onChunk: (base64Pcm: string) => void;
  onUsage?: (usage: ExtractedTokenCounts) => void;
}): Promise<void> {
  const speakable = sanitizeSpokenPetReply(params.text);
  if (!speakable || params.signal.aborted) return;

  const tryVoice = async (voiceName: string) => {
    const stream = await params.audioAi.interactions.create({
      model: "gemini-3.8-flash-lite-tts",
      input: speakable,
      response_format: { type: "audio" },
      generation_config: {
        speech_config: [{ voice: voiceName }],
      },
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (params.signal.aborted) break;
      if (event.event_type === "step.delta" && event.delta?.type === "audio" && event.delta.data) {
        params.onChunk(event.delta.data);
      } else {
        const counts = extractTokenCounts(event);
        if (counts.reported) {
          params.onUsage?.(counts);
        }
      }
    }
  };

  try {
    await tryVoice(PET_VOICE_NAME);
  } catch (err) {
    if (params.signal.aborted) return;
    const msg = err instanceof Error ? err.message : String(err);
    if (/voice|invalid_argument|400/i.test(msg)) {
      await tryVoice("Zephyr");
      return;
    }
    throw err;
  }
}

export async function runDecoupledPetTurn(
  params: RunDecoupledPetTurnParams
): Promise<RunDecoupledPetTurnResult> {
  const startedAt = Date.now();
  const env = params.env ?? process.env;
  const fetchFn = params.fetchImpl ?? fetch;
  const cleanConfig = sanitizePetPersonaConfig(params.config);
  const effectiveModelId = cleanConfig.modelId || env.PET_PERSONA_MODEL?.trim() || DEFAULT_PET_PERSONA_MODEL;
  const effectiveEndpointUrl = cleanConfig.endpointUrl || env.PET_PERSONA_ENDPOINT_URL?.trim() || "";
  const timeoutMs = Math.max(800, Math.min(8000, params.timeoutMs ?? PET_PERSONA_TIMEOUT_MS));
  const includeAudio = params.includeAudio !== false;

  const geminiApiKey = (env.GEMINI_API_KEY || "").trim();
  const externalApiKey = (env.PET_PERSONA_API_KEY || "").trim();

  if (!effectiveEndpointUrl && !geminiApiKey) {
    const elapsed = Date.now() - startedAt;
    return {
      ok: false,
      fallback: true,
      fallbackReason: "GEMINI_API_KEY not configured",
      text: "",
      metrics: {
        pet_persona_ttfb_ms: elapsed,
        pet_persona_llm_ms: elapsed,
        pet_persona_tts_ttfb_ms: null,
        pet_persona_total_ms: elapsed,
        fallbackUsed: true,
        fallbackReason: "GEMINI_API_KEY not configured",
      },
    };
  }

  if (effectiveEndpointUrl) {
    const allowLocalHttp = /^(true|1|yes|on)$/i.test((env.PET_PERSONA_ALLOW_LOCAL_ENDPOINT || "").trim());
    const allowedHosts = (env.PET_PERSONA_ALLOWED_HOSTS || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const check = validateExternalPersonaEndpointUrl(effectiveEndpointUrl, {
      allowLocalHttp,
      allowedHosts: allowedHosts.length > 0 ? allowedHosts : undefined,
    });
    if (check.ok === false) {
      const elapsed = Date.now() - startedAt;
      return {
        ok: false,
        fallback: true,
        fallbackReason: check.reason,
        text: "",
        metrics: {
          pet_persona_ttfb_ms: elapsed,
          pet_persona_llm_ms: elapsed,
          pet_persona_tts_ttfb_ms: null,
          pet_persona_total_ms: elapsed,
          fallbackUsed: true,
          fallbackReason: check.reason,
        },
      };
    }
  }

  const controller = new AbortController();
  let timedOut = false;
  let callerAborted = false;

  const onExternalAbort = () => {
    callerAborted = true;
    controller.abort();
  };
  if (params.signal) {
    if (params.signal.aborted) {
      callerAborted = true;
      controller.abort();
    } else {
      params.signal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const parser = createPetPersonaStreamParser();
  const systemInstruction = buildDecoupledPetPersonaPrompt({
    conciseStreaming: cleanConfig.conciseStreaming,
    memory: params.memory,
  });

  let llmTtfbMs: number | null = null;
  let ttsFirstAudioAtMs: number | null = null;
  let lastEmotion: EmoEmotion | undefined;
  let lastFaceConfig: DynamicFaceConfig | undefined;
  let emittedFace = false;
  let audioChunkCount = 0;

  let ttsQueue: Promise<void> = Promise.resolve();
  let ttsError: unknown = null;
  const accumulatedUsage: ExtractedTokenCounts = {
    inputTokens: 0,
    outputTokens: 0,
    thoughtTokens: 0,
    cachedTokens: 0,
    toolUseTokens: 0,
    totalTokens: 0,
    reported: false,
  };
  const mergeReportedUsage = (next: ExtractedTokenCounts) => {
    if (!next.reported) return;
    accumulatedUsage.reported = true;
    accumulatedUsage.inputTokens += next.inputTokens;
    accumulatedUsage.outputTokens += next.outputTokens;
    accumulatedUsage.thoughtTokens += next.thoughtTokens;
    accumulatedUsage.cachedTokens += next.cachedTokens;
    accumulatedUsage.toolUseTokens += next.toolUseTokens;
    accumulatedUsage.totalTokens += next.totalTokens;
  };
  const sharedClients = geminiApiKey ? getSharedGeminiClients(geminiApiKey) : null;

  const enqueueTtsClause = (clauseText: string) => {
    if (!includeAudio || !sharedClients || controller.signal.aborted || ttsError) return;
    const clauseRequestedAt = Date.now();
    ttsQueue = ttsQueue
      .then(async () => {
        if (controller.signal.aborted || ttsError) return;
        await streamPetTtsClause({
          audioAi: sharedClients.audioAi,
          text: clauseText,
          signal: controller.signal,
          onUsage: mergeReportedUsage,
          onChunk: (base64Pcm) => {
            if (ttsFirstAudioAtMs === null) {
              ttsFirstAudioAtMs = Math.max(0, Date.now() - clauseRequestedAt);
            }
            audioChunkCount += 1;
            params.onAudioChunk?.(base64Pcm);
          },
        });
      })
      .catch((err) => {
        if (!ttsError) {
          ttsError = err;
        }
      });
  };

  const handleParsedEvents = (events: ReturnType<typeof parser.push>) => {
    for (const ev of events) {
      if (ev.type === "face" && ev.emotion && ev.faceConfig && !emittedFace) {
        emittedFace = true;
        lastEmotion = ev.emotion;
        lastFaceConfig = ev.faceConfig;
        params.onFace?.(ev.emotion, ev.faceConfig);
      } else if (ev.type === "text_delta" && ev.text) {
        if (llmTtfbMs === null) {
          llmTtfbMs = Date.now() - startedAt;
        }
        params.onTextDelta?.(ev.text);
      } else if (ev.type === "clause" && ev.text) {
        enqueueTtsClause(ev.text);
      }
    }
  };

  try {
    if (effectiveEndpointUrl) {
      await streamExternalPersonaText({
        endpointUrl: effectiveEndpointUrl,
        apiKey: externalApiKey || undefined,
        modelId: effectiveModelId,
        systemInstruction,
        userText: params.userText,
        history: params.history || [],
        conciseStreaming: cleanConfig.conciseStreaming,
        signal: controller.signal,
        fetchImpl: fetchFn,
        onToken: (delta) => handleParsedEvents(parser.push(delta)),
      });
    } else if (sharedClients) {
      await streamBuiltInGeminiPersonaText({
        petAi: sharedClients.petAi,
        modelId: effectiveModelId,
        systemInstruction,
        userText: params.userText,
        history: params.history || [],
        signal: controller.signal,
        onToken: (delta) => handleParsedEvents(parser.push(delta)),
        onUsage: mergeReportedUsage,
      });
    }

    handleParsedEvents(parser.flush());
    const llmDoneMs = Date.now() - startedAt;
    const finalText = parser.getFullText();

    if (!finalText) {
      throw new Error("Empty decoupled persona response");
    }

    await ttsQueue;
    if (ttsError) {
      throw ttsError;
    }

    if (includeAudio && sharedClients && audioChunkCount === 0) {
      throw new Error("TTS produced no audio chunks");
    }

    const totalMs = Date.now() - startedAt;
    const metrics: PetPersonaTurnMetrics = {
      pet_persona_ttfb_ms: llmTtfbMs ?? llmDoneMs,
      pet_persona_llm_ms: llmDoneMs,
      pet_persona_tts_ttfb_ms: ttsFirstAudioAtMs,
      pet_persona_total_ms: totalMs,
      fallbackUsed: false,
    };

    return {
      ok: true,
      fallback: false,
      text: finalText,
      emotion: lastEmotion,
      faceConfig: lastFaceConfig,
      ...(accumulatedUsage.reported ? { usage: accumulatedUsage } : {}),
      metrics,
    };
  } catch (err) {
    const totalMs = Date.now() - startedAt;
    const fallbackReason = timedOut
      ? `timeout_${timeoutMs}ms`
      : callerAborted
        ? "aborted"
        : err instanceof Error
          ? err.message
          : String(err);

    return {
      ok: false,
      fallback: true,
      fallbackReason,
      text: parser.getFullText(),
      emotion: lastEmotion,
      faceConfig: lastFaceConfig,
      metrics: {
        pet_persona_ttfb_ms: llmTtfbMs ?? totalMs,
        pet_persona_llm_ms: totalMs,
        pet_persona_tts_ttfb_ms: ttsFirstAudioAtMs,
        pet_persona_total_ms: totalMs,
        fallbackUsed: true,
        fallbackReason,
      },
    };
  } finally {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener("abort", onExternalAbort);
  }
}
