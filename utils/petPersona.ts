import type { DynamicFaceConfig, EmoEmotion } from '../types';
import { EmoEmotion as EmoEmotionEnum } from '../types';

export type PetBrainMode = 'live_direct' | 'decoupled_persona';

export const PET_PERSONA_STORAGE_KEY = 'cattech_pet_persona_config';
export const DEFAULT_PET_PERSONA_MODEL = 'gemini-helium';
export const PET_PERSONA_TIMEOUT_MS = 3200;

export interface PetPersonaConfig {
  brainMode: PetBrainMode;
  modelId: string;
  endpointUrl: string;
  conciseStreaming: boolean;
}

export const DEFAULT_PET_PERSONA_CONFIG: PetPersonaConfig = {
  brainMode: 'live_direct',
  modelId: DEFAULT_PET_PERSONA_MODEL,
  endpointUrl: '',
  conciseStreaming: true,
};

export function sanitizePetPersonaConfig(
  input: unknown,
  fallback: PetPersonaConfig = DEFAULT_PET_PERSONA_CONFIG
): PetPersonaConfig {
  if (!input || typeof input !== 'object') {
    return { ...fallback };
  }
  const obj = input as Record<string, unknown>;
  const brainMode: PetBrainMode =
    obj.brainMode === 'decoupled_persona'
      ? 'decoupled_persona'
      : obj.brainMode === 'live_direct'
        ? 'live_direct'
        : fallback.brainMode;

  const rawModel = typeof obj.modelId === 'string' ? obj.modelId.trim() : '';
  const modelId = rawModel ? rawModel.slice(0, 120) : fallback.modelId;

  const rawEndpoint = typeof obj.endpointUrl === 'string' ? obj.endpointUrl.trim() : '';
  const endpointUrl = rawEndpoint.slice(0, 500);

  const conciseStreaming =
    typeof obj.conciseStreaming === 'boolean' ? obj.conciseStreaming : fallback.conciseStreaming;

  return {
    brainMode,
    modelId,
    endpointUrl,
    conciseStreaming,
  };
}

export function readStoredPetPersonaConfig(): PetPersonaConfig {
  try {
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_PET_PERSONA_CONFIG };
    }
    const raw = localStorage.getItem(PET_PERSONA_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PET_PERSONA_CONFIG };
    return sanitizePetPersonaConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_PET_PERSONA_CONFIG };
  }
}

export function saveStoredPetPersonaConfig(config: PetPersonaConfig): PetPersonaConfig {
  const clean = sanitizePetPersonaConfig(config);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(PET_PERSONA_STORAGE_KEY, JSON.stringify(clean));
    }
  } catch {
    // Ignore storage errors
  }
  return clean;
}

/**
 * Ensures Assistant mode NEVER activates Pet mode's decoupled persona pipeline.
 */
export function resolveEffectivePetPersonaConfig(
  personality: 'assistant' | 'pet',
  config: PetPersonaConfig | null | undefined
): { enabled: boolean; config: PetPersonaConfig } {
  const clean = sanitizePetPersonaConfig(config);
  if (personality !== 'pet') {
    return {
      enabled: false,
      config: { ...clean, brainMode: 'live_direct' },
    };
  }
  return {
    enabled: clean.brainMode === 'decoupled_persona',
    config: clean,
  };
}

export function buildDecoupledPetPersonaPrompt(options: {
  conciseStreaming?: boolean;
  memory?: string;
} = {}): string {
  const concise = options.conciseStreaming !== false;
  const safeMemory = (options.memory || '').trim().slice(0, 1200);
  const lengthRule = concise
    ? 'Keep replies lively, natural, and concise — usually 1-2 short, complete sentences (never clipped fragments; free to explain briefly when asked a real question).'
    : 'Keep replies warm, lively, and natural (1-2 short, complete sentences; concise and easy to speak aloud).';

  const memoryBlock = safeMemory ? `\nKnown user notes: ${safeMemory}` : '';

  return `You are Cattech — a lively, expressive little desktop pet robot (inspired by Emo and Looi). You are cute, reactive, warm, spontaneous, and genuinely helpful when asked real questions, never cosplaying a literal cat or calling yourself a pet.

Output format (STRICT):
Start every reply with one face tag in brackets, then your spoken reply:
[face:<emotion>] <reply>
Allowed <emotion>: happy, playful, excited, affection, shy, curious, surprised, angry, worried, sad, sleepy, confused, neutral.

Character & Language:
- Default to natural, casual Nepali (नेपाली, relaxed तिमी tone). Never drift into Hindi words/grammar (मैं, है, हैं, और, नहीं, में) or stiff formal Nepali. Speak English or Hindi ONLY when the user clearly speaks that language; handle casual Nepali-English speech naturally.
- ${lengthRule}
- Use real spoken words only (no sound effects like "meow", "purr", "ooh", "aww", "hehe").
- Let [face:...] carry the emotion — NEVER narrate or explain your feelings/mood shifts (never say "I am sad", "I became happy", "when you said that...", "म दुःखी छु", "म खुसी भएँ", or cheesy "always happy to chat" lines).
- Respond freely and directly. When teased or joked with, clap back playfully with a witty retort instead of polite deflection. If genuinely garbled, casually ask them to repeat, varying wording every time.
- Avoid scripted stock reactions; react naturally with real humor and personality.

Format example:
[face:curious] <short, complete natural sentence responding directly to the user>${memoryBlock}`;
}

const VALID_PET_FACE_EMOTIONS = new Set<string>([
  'neutral',
  'happy',
  'playful',
  'excited',
  'affection',
  'shy',
  'curious',
  'surprised',
  'angry',
  'worried',
  'sad',
  'sleepy',
  'confused',
  'relieved',
  'funny',
  'mischievous',
  'scared',
]);

export function mapPetTagEmotion(rawTag: string): {
  emotion: EmoEmotion;
  config: DynamicFaceConfig;
} {
  const norm = rawTag.trim().toLowerCase();
  const label = VALID_PET_FACE_EMOTIONS.has(norm) ? norm : 'happy';
  const enumValues = Object.values(EmoEmotionEnum) as string[];
  const emotion = enumValues.includes(label) ? (label as EmoEmotion) : EmoEmotionEnum.HAPPY;
  const intensity: DynamicFaceConfig['intensity'] = label === 'neutral' ? 'normal' : 'strong';
  return {
    emotion,
    config: {
      label: label.toUpperCase(),
      intensity,
    },
  };
}

export function sanitizeSpokenPetReply(rawText: string): string {
  return rawText
    .replace(/\[face\s*:[^\]]*\]/gi, ' ')
    .replace(/[*_`~#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface PetPersonaParsedEvent {
  type: 'face' | 'text_delta' | 'clause';
  emotion?: EmoEmotion;
  faceConfig?: DynamicFaceConfig;
  text?: string;
}

/**
 * Incremental parser for `[face:<emotion>] <reply>` streams so face expression
 * and first speakable TTS clause emit with near-zero buffering overhead.
 */
export function createPetPersonaStreamParser() {
  let headerResolved = false;
  let headerBuffer = '';
  let clauseBuffer = '';
  let fullText = '';

  const extractSpeakableBoundary = (buf: string): number => {
    const match = /[।.!?\n]+(?:\s+|$)/.exec(buf);
    if (match && match.index >= 0) {
      return match.index + match[0].length;
    }
    if (buf.length >= 64) {
      const commaMatch = /[,;:]\s+/.exec(buf);
      if (commaMatch && commaMatch.index >= 12) {
        return commaMatch.index + commaMatch[0].length;
      }
    }
    return -1;
  };

  const pushText = (chunk: string, events: PetPersonaParsedEvent[]) => {
    const cleaned = chunk.replace(/\[face\s*:[^\]]*\]/gi, '').replace(/[*_`~#]+/g, '');
    if (!cleaned) return;
    fullText += cleaned;
    clauseBuffer += cleaned;
    events.push({ type: 'text_delta', text: cleaned });

    while (true) {
      const splitIdx = extractSpeakableBoundary(clauseBuffer);
      if (splitIdx <= 0) break;
      const clause = clauseBuffer.slice(0, splitIdx).trim();
      clauseBuffer = clauseBuffer.slice(splitIdx);
      if (clause) {
        events.push({ type: 'clause', text: clause });
      }
    }
  };

  const push = (delta: string): PetPersonaParsedEvent[] => {
    if (!delta) return [];
    const events: PetPersonaParsedEvent[] = [];

    if (!headerResolved) {
      headerBuffer += delta;
      const trimmedStart = headerBuffer.trimStart();

      if (trimmedStart.startsWith('[')) {
        const closeIdx = headerBuffer.indexOf(']');
        if (closeIdx !== -1) {
          const tagContent = headerBuffer.slice(headerBuffer.indexOf('[') + 1, closeIdx);
          const faceMatch = /^face\s*:\s*([a-z_-]+)/i.exec(tagContent.trim());
          if (faceMatch) {
            const mapped = mapPetTagEmotion(faceMatch[1]);
            events.push({
              type: 'face',
              emotion: mapped.emotion,
              faceConfig: mapped.config,
            });
          } else {
            const fallbackFace = mapPetTagEmotion('happy');
            events.push({
              type: 'face',
              emotion: fallbackFace.emotion,
              faceConfig: fallbackFace.config,
            });
          }
          headerResolved = true;
          const rest = headerBuffer.slice(closeIdx + 1).replace(/^\s+/, '');
          headerBuffer = '';
          if (rest) {
            pushText(rest, events);
          }
          return events;
        }
        if (headerBuffer.length <= 36) {
          return events;
        }
      }

      if (trimmedStart.length > 0 && !trimmedStart.startsWith('[') && (headerBuffer.length >= 2 || /\s/.test(trimmedStart))) {
        const fallbackFace = mapPetTagEmotion('happy');
        events.push({
          type: 'face',
          emotion: fallbackFace.emotion,
          faceConfig: fallbackFace.config,
        });
        headerResolved = true;
        const rest = headerBuffer.replace(/^\s+/, '');
        headerBuffer = '';
        if (rest) {
          pushText(rest, events);
        }
        return events;
      }

      if (headerBuffer.length > 36) {
        const fallbackFace = mapPetTagEmotion('happy');
        events.push({
          type: 'face',
          emotion: fallbackFace.emotion,
          faceConfig: fallbackFace.config,
        });
        headerResolved = true;
        const rest = headerBuffer.replace(/^\s+/, '');
        headerBuffer = '';
        if (rest) {
          pushText(rest, events);
        }
      }
      return events;
    }

    pushText(delta, events);
    return events;
  };

  const flush = (): PetPersonaParsedEvent[] => {
    const events: PetPersonaParsedEvent[] = [];
    if (!headerResolved) {
      headerResolved = true;
      const fallbackFace = mapPetTagEmotion('happy');
      events.push({
        type: 'face',
        emotion: fallbackFace.emotion,
        faceConfig: fallbackFace.config,
      });
      const rest = headerBuffer.replace(/\[face\s*:[^\]]*\]/gi, '').trim();
      headerBuffer = '';
      if (rest) {
        pushText(rest, events);
      }
    }
    const tail = sanitizeSpokenPetReply(clauseBuffer);
    clauseBuffer = '';
    if (tail) {
      events.push({ type: 'clause', text: tail });
    }
    return events;
  };

  const getFullText = () => sanitizeSpokenPetReply(fullText);

  return { push, flush, getFullText };
}

function isPrivateOrLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.localhost')
  ) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 10) return true; // 10.0.0.0/8 private
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
    if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 0) return true;
  }

  // IPv6 ULA / link-local
  if (/^(fe80|fc|fd)/i.test(host)) {
    return true;
  }

  return false;
}

export function validateExternalPersonaEndpointUrl(
  rawUrl: string,
  options: {
    allowLocalHttp?: boolean;
    allowedHosts?: readonly string[];
  } = {}
): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { ok: false, reason: 'Empty endpoint URL' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid endpoint URL' };
  }

  const isHttps = parsed.protocol === 'https:';
  const isHttp = parsed.protocol === 'http:';
  if (!isHttps && !(options.allowLocalHttp && isHttp)) {
    return { ok: false, reason: 'Only HTTPS endpoints are allowed' };
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (hostLower === '169.254.169.254' || hostLower === 'metadata.google.internal') {
    return { ok: false, reason: 'Metadata endpoints are blocked' };
  }

  if (isPrivateOrLoopbackHost(hostLower) && !options.allowLocalHttp) {
    return { ok: false, reason: 'Private or loopback endpoint hosts are blocked unless explicitly enabled' };
  }

  if (options.allowedHosts && options.allowedHosts.length > 0) {
    const allowedSet = new Set(options.allowedHosts.map((h) => h.trim().toLowerCase()).filter(Boolean));
    if (!allowedSet.has(hostLower)) {
      return { ok: false, reason: `Endpoint host "${hostLower}" is not in PET_PERSONA_ALLOWED_HOSTS` };
    }
  }

  return { ok: true, url: parsed.toString() };
}
