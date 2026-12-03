import test from "node:test";
import assert from "node:assert/strict";
import {
  GeminiLiveService,
  isStandaloneNoSpeechOutput,
  sanitizeTranscriptChunk,
} from "./geminiLiveService";

test("sanitizeTranscriptChunk strips non-speech ASR markers while preserving speech", () => {
  assert.equal(sanitizeTranscriptChunk("<no speech detected>"), "");
  assert.equal(sanitizeTranscriptChunk("[no speech]"), "");
  assert.equal(sanitizeTranscriptChunk("(no speech detected)"), "");
  assert.equal(sanitizeTranscriptChunk("<silence> hello cattech {pause}"), " hello cattech ");
  assert.equal(sanitizeTranscriptChunk("[inaudible] Hey there [noise]"), " Hey there ");
});

test("isStandaloneNoSpeechOutput flags empty or standalone non-speech outputs", () => {
  assert.equal(isStandaloneNoSpeechOutput(""), true);
  assert.equal(isStandaloneNoSpeechOutput("   "), true);
  assert.equal(isStandaloneNoSpeechOutput("No speech detected."), true);
  assert.equal(isStandaloneNoSpeechOutput("no speech"), true);
  assert.equal(isStandaloneNoSpeechOutput("Silence detected!"), true);
  assert.equal(isStandaloneNoSpeechOutput("Hey! How can I help?"), false);
});

test("silent WebSocket reconnect produces empty instruction without pending user speech", () => {
  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
  });

  const buildReconnect = (service as unknown as {
    buildReconnectInstruction: (isReconnection: boolean) => string;
  }).buildReconnectInstruction.bind(service);

  assert.equal(buildReconnect(false), "");
  assert.equal(buildReconnect(true), "");
});
