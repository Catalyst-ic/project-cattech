import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EmoEmotion } from '../types';
import {
  buildDecoupledPetPersonaPrompt,
  createPetPersonaStreamParser,
  DEFAULT_PET_PERSONA_CONFIG,
  DEFAULT_PET_PERSONA_MODEL,
  mapPetTagEmotion,
  PET_PERSONA_STORAGE_KEY,
  readStoredPetPersonaConfig,
  resolveEffectivePetPersonaConfig,
  sanitizePetPersonaConfig,
  sanitizeSpokenPetReply,
  saveStoredPetPersonaConfig,
  validateExternalPersonaEndpointUrl,
} from './petPersona';
import { resolveThinkingLevelForModel } from './petPersonaServer';

describe('petPersona config & Assistant-mode isolation', () => {
  it('defaults to safe live_direct mode with gemini-helium and concise streaming enabled', () => {
    assert.equal(PET_PERSONA_STORAGE_KEY, 'cattech_pet_persona_config');
    assert.equal(DEFAULT_PET_PERSONA_MODEL, 'gemini-helium');
    assert.deepEqual(DEFAULT_PET_PERSONA_CONFIG, {
      brainMode: 'live_direct',
      modelId: 'gemini-helium',
      endpointUrl: '',
      conciseStreaming: true,
    });
  });

  it('sanitizes invalid or partial stored configs cleanly', () => {
    assert.deepEqual(sanitizePetPersonaConfig(null), DEFAULT_PET_PERSONA_CONFIG);
    assert.deepEqual(
      sanitizePetPersonaConfig({
        brainMode: 'decoupled_persona',
        modelId: '  gemini-3.5-flash-lite  ',
        endpointUrl: ' https://example.com/v1/chat/completions ',
        conciseStreaming: false,
      }),
      {
        brainMode: 'decoupled_persona',
        modelId: 'gemini-3.5-flash-lite',
        endpointUrl: 'https://example.com/v1/chat/completions',
        conciseStreaming: false,
      }
    );
    assert.deepEqual(
      sanitizePetPersonaConfig({ brainMode: 'weird', modelId: '   ' }),
      DEFAULT_PET_PERSONA_CONFIG
    );
  });

  it('never enables decoupled_persona when personality is assistant', () => {
    const resolvedAssistant = resolveEffectivePetPersonaConfig('assistant', {
      brainMode: 'decoupled_persona',
      modelId: 'gemini-helium',
      endpointUrl: '',
      conciseStreaming: true,
    });
    assert.equal(resolvedAssistant.enabled, false);
    assert.equal(resolvedAssistant.config.brainMode, 'live_direct');

    const resolvedPet = resolveEffectivePetPersonaConfig('pet', {
      brainMode: 'decoupled_persona',
      modelId: 'gemini-helium',
      endpointUrl: '',
      conciseStreaming: true,
    });
    assert.equal(resolvedPet.enabled, true);
    assert.equal(resolvedPet.config.brainMode, 'decoupled_persona');
  });

  it('persists and restores config via localStorage without losing fields', () => {
    const backing = new Map<string, string>();
    const prevStorage = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: (k: string, v: string) => {
        backing.set(k, v);
      },
      removeItem: (k: string) => {
        backing.delete(k);
      },
      clear: () => backing.clear(),
    };
    try {
      saveStoredPetPersonaConfig({
        brainMode: 'decoupled_persona',
        modelId: 'gemini-helium',
        endpointUrl: 'https://pet.example.com/v1/chat/completions',
        conciseStreaming: true,
      });
      assert.deepEqual(readStoredPetPersonaConfig(), {
        brainMode: 'decoupled_persona',
        modelId: 'gemini-helium',
        endpointUrl: 'https://pet.example.com/v1/chat/completions',
        conciseStreaming: true,
      });
    } finally {
      (globalThis as { localStorage?: Storage }).localStorage = prevStorage;
    }
  });
});

describe('buildDecoupledPetPersonaPrompt & thinking level compatibility', () => {
  it('builds compact Emo/Looi-style persona prompt without mood narration or cat cosplay', () => {
    const prompt = buildDecoupledPetPersonaPrompt({ conciseStreaming: true, memory: 'Likes tea' });
    assert.match(prompt, /Emo and Looi/i);
    assert.match(prompt, /never cosplaying a literal cat/i);
    assert.match(prompt, /\[face:<emotion>\]/);
    assert.match(prompt, /NEVER narrate or explain your feelings\/mood shifts/i);
    assert.match(prompt, /Known user notes: Likes tea/);
    assert.ok(prompt.length < 1800, `Prompt should stay compact, got ${prompt.length} chars`);
  });

  it('uses minimal thinking on helium/3.5-flash-lite and low on gemini-4-* models', () => {
    assert.equal(resolveThinkingLevelForModel('gemini-helium'), 'minimal');
    assert.equal(resolveThinkingLevelForModel('gemini-3.5-flash-lite'), 'minimal');
    assert.equal(resolveThinkingLevelForModel('gemini-4-hydrogen'), 'low');
    assert.equal(resolveThinkingLevelForModel('gemini-4-neon'), 'low');
  });
});

describe('createPetPersonaStreamParser', () => {
  it('emits face tag immediately before text and splits speakable Devanagari/English clauses', () => {
    const parser = createPetPersonaStreamParser();
    const ev1 = parser.push('[fac');
    assert.deepEqual(ev1, []);

    const ev2 = parser.push('e:playful] हेहे, ');
    assert.equal(ev2[0]?.type, 'face');
    assert.equal(ev2[0]?.emotion, EmoEmotion.PLAYFUL);
    assert.equal(ev2[0]?.faceConfig?.intensity, 'strong');
    assert.equal(ev2[1]?.type, 'text_delta');
    assert.equal(ev2[1]?.text, 'हेहे, ');

    const ev3 = parser.push('म त झक्कास छु! अब खेलौँ?');
    const clauses = ev3.filter((e) => e.type === 'clause').map((e) => e.text);
    assert.deepEqual(clauses, ['हेहे, म त झक्कास छु!', 'अब खेलौँ?']);

    const ev4 = parser.flush();
    assert.deepEqual(ev4, []);
    assert.equal(parser.getFullText(), 'हेहे, म त झक्कास छु! अब खेलौँ?');
  });

  it('falls back to happy face when model omits [face:...] prefix and strips markdown/tags', () => {
    const parser = createPetPersonaStreamParser();
    const ev1 = parser.push('ल ल, *ठीक* छ');
    assert.equal(ev1[0]?.type, 'face');
    assert.equal(ev1[0]?.emotion, EmoEmotion.HAPPY);

    const flushed = parser.flush();
    assert.equal(flushed.length, 1);
    assert.equal(flushed[0]?.type, 'clause');
    assert.equal(flushed[0]?.text, 'ल ल, ठीक छ');
    assert.equal(sanitizeSpokenPetReply('[face:excited] **Hey!**'), 'Hey!');
    assert.equal(mapPetTagEmotion('curious').emotion, EmoEmotion.CURIOUS);
  });
});

describe('validateExternalPersonaEndpointUrl SSRF protection', () => {
  it('blocks insecure http, localhost, metadata IPs, and private ranges by default', () => {
    assert.equal(validateExternalPersonaEndpointUrl('http://api.example.com/v1').ok, false);
    assert.equal(validateExternalPersonaEndpointUrl('https://localhost:8080/v1').ok, false);
    assert.equal(validateExternalPersonaEndpointUrl('https://127.0.0.1/v1').ok, false);
    assert.equal(validateExternalPersonaEndpointUrl('https://169.254.169.254/latest').ok, false);
    assert.equal(validateExternalPersonaEndpointUrl('https://10.0.0.5/v1').ok, false);
    assert.equal(validateExternalPersonaEndpointUrl('https://192.168.1.20/v1').ok, false);
  });

  it('allows valid HTTPS endpoints and enforces optional host allowlist', () => {
    const okRes = validateExternalPersonaEndpointUrl('https://openrouter.ai/api/v1/chat/completions');
    assert.equal(okRes.ok, true);

    const blockedByHost = validateExternalPersonaEndpointUrl(
      'https://evil.example.com/v1',
      { allowedHosts: ['openrouter.ai'] }
    );
    assert.equal(blockedByHost.ok, false);

    const localAllowed = validateExternalPersonaEndpointUrl(
      'http://127.0.0.1:11434/v1/chat/completions',
      { allowLocalHttp: true }
    );
    assert.equal(localAllowed.ok, true);
  });
});
