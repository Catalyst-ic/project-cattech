import type { DynamicFaceConfig, EmoEmotion } from '../types';
import type { PetPersonaConfig } from '../utils/petPersona';
import { PET_PERSONA_TIMEOUT_MS, sanitizePetPersonaConfig } from '../utils/petPersona';

export interface PetPersonaMetrics {
  pet_persona_ttfb_ms: number;
  pet_persona_llm_ms: number;
  pet_persona_tts_ttfb_ms: number | null;
  pet_persona_total_ms: number;
  fallbackUsed: boolean;
  fallbackReason?: string;
}

export interface PetPersonaHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface RequestPetPersonaStreamParams {
  userText: string;
  config?: Partial<PetPersonaConfig>;
  memory?: string;
  history?: PetPersonaHistoryTurn[];
  includeAudio?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onFace?: (emotion: EmoEmotion, faceConfig: DynamicFaceConfig) => void;
  onTextDelta?: (chunk: string, accumulatedText: string) => void;
  onAudioChunk?: (base64Pcm: string) => void;
  onMetrics?: (metrics: PetPersonaMetrics) => void;
}

export interface PetPersonaStreamResult {
  ok: boolean;
  fallback: boolean;
  fallbackReason?: string;
  text: string;
  emotion?: EmoEmotion;
  faceConfig?: DynamicFaceConfig;
  audioChunks: string[];
  metrics: PetPersonaMetrics;
}

/**
 * Calls `/api/pet-persona/respond` with SSE streaming so face updates, text, and
 * raw 24kHz PCM audio begin immediately on the first clause, with strict timeout fallback.
 */
export async function requestPetPersonaStream(
  params: RequestPetPersonaStreamParams
): Promise<PetPersonaStreamResult> {
  const startedAt = Date.now();
  const fetchFn = params.fetchImpl ?? fetch;
  const cleanConfig = sanitizePetPersonaConfig(params.config);
  const timeoutMs = Math.max(800, Math.min(8000, params.timeoutMs ?? PET_PERSONA_TIMEOUT_MS));

  const controller = new AbortController();
  let timedOut = false;
  let abortedByCaller = false;

  const onExternalAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };
  if (params.signal) {
    if (params.signal.aborted) {
      abortedByCaller = true;
      controller.abort();
    } else {
      params.signal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let accumulatedText = '';
  let lastEmotion: EmoEmotion | undefined;
  let lastFaceConfig: DynamicFaceConfig | undefined;
  const audioChunks: string[] = [];
  let metrics: PetPersonaMetrics = {
    pet_persona_ttfb_ms: 0,
    pet_persona_llm_ms: 0,
    pet_persona_tts_ttfb_ms: null,
    pet_persona_total_ms: 0,
    fallbackUsed: false,
  };

  try {
    const res = await fetchFn('/api/pet-persona/respond', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({
        userText: params.userText,
        config: cleanConfig,
        memory: params.memory || '',
        history: Array.isArray(params.history) ? params.history.slice(-10) : [],
        includeAudio: params.includeAudio !== false,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(errText || `HTTP ${res.status}`);
    }

    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('text/event-stream') || !res.body) {
      const json = (await res.json()) as {
        fallback?: boolean;
        reason?: string;
        text?: string;
        emotion?: EmoEmotion;
        faceConfig?: DynamicFaceConfig;
        audioBase64?: string;
        metrics?: Partial<PetPersonaMetrics>;
      };
      if (json.fallback) {
        const fbMetrics: PetPersonaMetrics = {
          pet_persona_ttfb_ms: json.metrics?.pet_persona_ttfb_ms ?? Date.now() - startedAt,
          pet_persona_llm_ms: json.metrics?.pet_persona_llm_ms ?? Date.now() - startedAt,
          pet_persona_tts_ttfb_ms: json.metrics?.pet_persona_tts_ttfb_ms ?? null,
          pet_persona_total_ms: json.metrics?.pet_persona_total_ms ?? Date.now() - startedAt,
          fallbackUsed: true,
          fallbackReason: json.reason || 'decoupled_fallback',
        };
        params.onMetrics?.(fbMetrics);
        return {
          ok: false,
          fallback: true,
          fallbackReason: fbMetrics.fallbackReason,
          text: '',
          audioChunks: [],
          metrics: fbMetrics,
        };
      }
      if (json.emotion && json.faceConfig) {
        lastEmotion = json.emotion;
        lastFaceConfig = json.faceConfig;
        params.onFace?.(json.emotion, json.faceConfig);
      }
      if (json.text) {
        accumulatedText = json.text;
        params.onTextDelta?.(json.text, accumulatedText);
      }
      if (json.audioBase64) {
        audioChunks.push(json.audioBase64);
        params.onAudioChunk?.(json.audioBase64);
      }
      metrics = {
        pet_persona_ttfb_ms: json.metrics?.pet_persona_ttfb_ms ?? Date.now() - startedAt,
        pet_persona_llm_ms: json.metrics?.pet_persona_llm_ms ?? Date.now() - startedAt,
        pet_persona_tts_ttfb_ms: json.metrics?.pet_persona_tts_ttfb_ms ?? null,
        pet_persona_total_ms: json.metrics?.pet_persona_total_ms ?? Date.now() - startedAt,
        fallbackUsed: false,
      };
      params.onMetrics?.(metrics);
      return {
        ok: true,
        fallback: false,
        text: accumulatedText,
        emotion: lastEmotion,
        faceConfig: lastFaceConfig,
        audioChunks,
        metrics,
      };
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    let fallbackTriggered = false;
    let fallbackReason: string | undefined;

    const handleSseBlock = (block: string) => {
      const lines = block.split('\n');
      let eventType = 'message';
      const dataLines: string[] = [];
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventType = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;
      let payload: any;
      try {
        payload = JSON.parse(dataLines.join('\n'));
      } catch {
        return;
      }

      if (eventType === 'face' && payload?.emotion) {
        lastEmotion = payload.emotion as EmoEmotion;
        lastFaceConfig = (payload.faceConfig || { label: String(payload.emotion).toUpperCase(), intensity: 'strong' }) as DynamicFaceConfig;
        params.onFace?.(lastEmotion, lastFaceConfig);
      } else if (eventType === 'text_delta' && typeof payload?.text === 'string') {
        accumulatedText += payload.text;
        params.onTextDelta?.(payload.text, accumulatedText);
      } else if (eventType === 'audio_chunk' && typeof payload?.data === 'string' && payload.data) {
        audioChunks.push(payload.data);
        params.onAudioChunk?.(payload.data);
      } else if (eventType === 'metrics' && payload && typeof payload === 'object') {
        metrics = {
          pet_persona_ttfb_ms: Number(payload.pet_persona_ttfb_ms) || 0,
          pet_persona_llm_ms: Number(payload.pet_persona_llm_ms) || 0,
          pet_persona_tts_ttfb_ms:
            typeof payload.pet_persona_tts_ttfb_ms === 'number' ? payload.pet_persona_tts_ttfb_ms : null,
          pet_persona_total_ms: Number(payload.pet_persona_total_ms) || Date.now() - startedAt,
          fallbackUsed: Boolean(payload.fallbackUsed),
          fallbackReason: typeof payload.fallbackReason === 'string' ? payload.fallbackReason : undefined,
        };
        params.onMetrics?.(metrics);
      } else if (eventType === 'fallback') {
        fallbackTriggered = true;
        fallbackReason = typeof payload?.reason === 'string' ? payload.reason : 'decoupled_fallback';
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let sepIdx = sseBuffer.indexOf('\n\n');
      while (sepIdx !== -1) {
        const block = sseBuffer.slice(0, sepIdx);
        sseBuffer = sseBuffer.slice(sepIdx + 2);
        if (block.trim()) {
          handleSseBlock(block);
        }
        sepIdx = sseBuffer.indexOf('\n\n');
      }
    }

    if (sseBuffer.trim()) {
      handleSseBlock(sseBuffer);
    }

    if (fallbackTriggered && !accumulatedText.trim()) {
      const total = Date.now() - startedAt;
      metrics = {
        ...metrics,
        pet_persona_total_ms: metrics.pet_persona_total_ms || total,
        fallbackUsed: true,
        fallbackReason: fallbackReason || 'decoupled_fallback',
      };
      return {
        ok: false,
        fallback: true,
        fallbackReason: metrics.fallbackReason,
        text: '',
        audioChunks,
        metrics,
      };
    }

    return {
      ok: true,
      fallback: false,
      text: accumulatedText.trim(),
      emotion: lastEmotion,
      faceConfig: lastFaceConfig,
      audioChunks,
      metrics: {
        ...metrics,
        pet_persona_total_ms: metrics.pet_persona_total_ms || Date.now() - startedAt,
      },
    };
  } catch (err) {
    const reason = timedOut
      ? `timeout_${timeoutMs}ms`
      : abortedByCaller
        ? 'aborted'
        : err instanceof Error
          ? err.message
          : String(err);
    const total = Date.now() - startedAt;
    const fbMetrics: PetPersonaMetrics = {
      pet_persona_ttfb_ms: total,
      pet_persona_llm_ms: total,
      pet_persona_tts_ttfb_ms: null,
      pet_persona_total_ms: total,
      fallbackUsed: true,
      fallbackReason: reason,
    };
    params.onMetrics?.(fbMetrics);
    return {
      ok: false,
      fallback: true,
      fallbackReason: reason,
      text: accumulatedText.trim(),
      emotion: lastEmotion,
      faceConfig: lastFaceConfig,
      audioChunks,
      metrics: fbMetrics,
    };
  } finally {
    clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function decodePcm24kToAudioBuffer(
  audioContext: AudioContext,
  base64Pcm: string
): AudioBuffer | null {
  if (!base64Pcm || audioContext.state === 'closed') return null;
  const normalizedBase64 = base64Pcm.replace(/-/g, '+').replace(/_/g, '/');
  const binaryString = atob(normalizedBase64);
  const len = binaryString.length;
  if (len < 2) return null;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  const frameCount = Math.floor(bytes.byteLength / 2);
  if (frameCount <= 0) return null;
  const int16 = new Int16Array(bytes.buffer, bytes.byteOffset, frameCount);
  const buffer = audioContext.createBuffer(1, int16.length, 24000);
  const ch = buffer.getChannelData(0);
  for (let i = 0; i < int16.length; i++) {
    ch[i] = int16[i] / 32768.0;
  }
  return buffer;
}
