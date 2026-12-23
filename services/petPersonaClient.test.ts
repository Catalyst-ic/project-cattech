import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EmoEmotion } from '../types';
import { requestPetPersonaStream } from './petPersonaClient';

function createSseStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

describe('requestPetPersonaStream', () => {
  it('parses face, text_delta, audio_chunk, and metrics from SSE stream cleanly', async () => {
    const faces: EmoEmotion[] = [];
    const texts: string[] = [];
    const audios: string[] = [];

    const mockFetch: typeof fetch = async () =>
      new Response(
        createSseStream([
          'event: face\ndata: {"emotion":"excited","faceConfig":{"label":"EXCITED","intensity":"strong"}}\n\n',
          'event: text_delta\ndata: {"text":"अरे "}\n\n',
          'event: text_delta\ndata: {"text":"यार!"}\n\n',
          'event: audio_chunk\ndata: {"data":"AQIDBA=="}\n\n',
          'event: metrics\ndata: {"pet_persona_ttfb_ms":120,"pet_persona_llm_ms":180,"pet_persona_tts_ttfb_ms":140,"pet_persona_total_ms":320,"fallbackUsed":false}\n\n',
        ]),
        {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream; charset=utf-8' },
        }
      );

    const res = await requestPetPersonaStream({
      userText: 'कस्तो छ?',
      fetchImpl: mockFetch,
      onFace: (emotion) => faces.push(emotion),
      onTextDelta: (delta) => texts.push(delta),
      onAudioChunk: (pcm) => audios.push(pcm),
    });

    assert.equal(res.ok, true);
    assert.equal(res.fallback, false);
    assert.equal(res.text, 'अरे यार!');
    assert.deepEqual(faces, [EmoEmotion.EXCITED]);
    assert.deepEqual(texts, ['अरे ', 'यार!']);
    assert.deepEqual(audios, ['AQIDBA==']);
    assert.equal(res.metrics.pet_persona_ttfb_ms, 120);
    assert.equal(res.metrics.pet_persona_tts_ttfb_ms, 140);
  });

  it('returns clean fallback result when SSE emits fallback event', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(
        createSseStream([
          'event: fallback\ndata: {"reason":"endpoint_unreachable"}\n\n',
          'event: metrics\ndata: {"pet_persona_ttfb_ms":210,"pet_persona_llm_ms":210,"pet_persona_tts_ttfb_ms":null,"pet_persona_total_ms":210,"fallbackUsed":true,"fallbackReason":"endpoint_unreachable"}\n\n',
        ]),
        {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        }
      );

    const res = await requestPetPersonaStream({
      userText: 'हेल्लो',
      fetchImpl: mockFetch,
    });

    assert.equal(res.ok, false);
    assert.equal(res.fallback, true);
    assert.equal(res.fallbackReason, 'endpoint_unreachable');
    assert.equal(res.metrics.fallbackUsed, true);
  });

  it('enforces timeout and converts HTTP errors into safe fallback without throwing', async () => {
    const slowFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      });

    const timeoutRes = await requestPetPersonaStream({
      userText: 'के छ?',
      timeoutMs: 800,
      fetchImpl: slowFetch,
    });

    assert.equal(timeoutRes.ok, false);
    assert.equal(timeoutRes.fallback, true);
    assert.equal(timeoutRes.fallbackReason, 'timeout_800ms');

    const errorFetch: typeof fetch = async () => new Response('upstream boom', { status: 502 });
    const errRes = await requestPetPersonaStream({
      userText: 'के छ?',
      fetchImpl: errorFetch,
    });

    assert.equal(errRes.ok, false);
    assert.equal(errRes.fallback, true);
    assert.match(errRes.fallbackReason || '', /upstream boom/);
  });
});
