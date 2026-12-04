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

test("handleServerMessage suppresses chunk-split no-speech markers and internal thinking captions", async () => {
  const emittedCaptions: string[] = [];
  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onModelText: (t) => emittedCaptions.push(t),
  });

  const handle = (service as unknown as {
    handleServerMessage: (data: unknown) => Promise<void>;
  }).handleServerMessage.bind(service);

  // Split "<no speech detected>" across chunks must never emit captions
  await handle({ type: "outputTranscript", text: "<no " });
  await handle({ type: "outputTranscript", text: "speech " });
  await handle({ type: "outputTranscript", text: "detected>" });
  await handle({ type: "turnComplete" });
  assert.deepEqual(emittedCaptions, []);

  // Split "No speech detected." across chunks must never flash "No"
  await handle({ type: "outputTranscript", text: "No" });
  await handle({ type: "outputTranscript", text: " speech" });
  await handle({ type: "outputTranscript", text: " detected." });
  await handle({ type: "turnComplete" });
  assert.deepEqual(emittedCaptions, []);

  // Bold thought heading text must never appear in captions
  await handle({ type: "text", text: "**Assessing the Situation**\nI should stay quiet." });
  assert.deepEqual(emittedCaptions, []);

  // Valid response starting with "No" still emits cleanly once followed by speech
  await handle({ type: "outputTranscript", text: "No" });
  await handle({ type: "outputTranscript", text: ", I don't think so." });
  await handle({ type: "turnComplete" });
  assert.equal(emittedCaptions[emittedCaptions.length - 1], "No, I don't think so.");
});

test("handleServerMessage batches multi-tool calls into one toolResponse packet", async () => {
  const sentPayloads: any[] = [];
  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onMusicControl: async () => {
      await new Promise((r) => setTimeout(r, 15));
      return { status: "playing", title: "Yellow", artist: "Coldplay", queueLength: 0 };
    },
  });

  (service as unknown as { hasSentSetup: boolean }).hasSentSetup = true;
  (service as unknown as { websocket: unknown }).websocket = {
    readyState: 1, // WebSocket.OPEN
    bufferedAmount: 0,
    send: (raw: string) => sentPayloads.push(JSON.parse(raw)),
  };

  const handle = (service as unknown as {
    handleServerMessage: (data: unknown) => Promise<void>;
  }).handleServerMessage.bind(service);

  await handle({
    type: "toolCall",
    functionCalls: [
      { id: "fc-1", name: "update_face", args: { emotion: "happy" } },
      { id: "fc-2", name: "start_music_performance", args: { search_query: "Yellow Coldplay", mode: "original" } },
    ],
  });

  assert.equal(sentPayloads.length, 1, "must send all tool responses from a batch in a single toolResponse message");
  assert.equal(sentPayloads[0].type, "toolResponse");
  assert.equal(sentPayloads[0].functionResponses.length, 2);
  assert.equal(sentPayloads[0].functionResponses[0].id, "fc-1");
  assert.equal(sentPayloads[0].functionResponses[1].id, "fc-2");
});

test("handleServerMessage suppresses unprompted verbatim AI repeat after turnComplete while allowing user-prompted repeats", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  try {
    const emittedCaptions: string[] = [];
    let interruptedCount = 0;
    let audioChunkCount = 0;
    const service = new GeminiLiveService(
      {
        state: "running",
        createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
      } as unknown as AudioContext,
      {
        onAudioData: () => {
          audioChunkCount += 1;
        },
        onFaceUpdate: () => {},
        onInterrupted: () => {
          interruptedCount += 1;
        },
        onTurnComplete: () => {},
        onModelText: (t) => emittedCaptions.push(t),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    // Turn 1: user spoke, AI apologized
    await handle({ type: "inputTranscript", text: "This is the lesson, not the song." });
    await handle({ type: "outputTranscript", text: "I'm really sorry about that. It seems like I can't find it." });
    await handle({ type: "turnComplete" });
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "I'm really sorry about that. It seems like I can't find it.");

    // Turn 2: AI starts repeating exact same phrase right away with NO new user input
    await handle({ type: "outputTranscript", text: "I'm really sorry about that. It seems like " });
    assert.equal(interruptedCount, 1, "unprompted repeat should interrupt duplicate playback");
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "", "unprompted repeat should clear duplicate caption");

    // Subsequent audio in the suppressed turn is dropped silently
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    assert.equal(audioChunkCount, 0);
    await handle({ type: "turnComplete" });

    // Turn 3: user actually asks again -> repeating is allowed
    await handle({ type: "inputTranscript", text: "What did you say?" });
    await handle({ type: "outputTranscript", text: "I'm really sorry about that. It seems like I can't find it." });
    await handle({ type: "turnComplete" });
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "I'm really sorry about that. It seems like I can't find it.");
  } finally {
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

