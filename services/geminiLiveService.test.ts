import test from "node:test";
import assert from "node:assert/strict";
import {
  GeminiLiveService,
  isMetaInstructionNarration,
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

test("handleServerMessage suppresses spoken audio and captions for all <no speech> variants", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  try {
    assert.equal(sanitizeTranscriptChunk("<no_speech>"), "");
    assert.equal(sanitizeTranscriptChunk('"<no-speech>"'), '""');
    assert.equal(isStandaloneNoSpeechOutput('"<no_speech>"'), true);
    assert.equal(isStandaloneNoSpeechOutput("<no speech"), true);

    const emittedCaptions: string[] = [];
    const emittedInputs: string[] = [];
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
        onInputTranscript: (t) => emittedInputs.push(t),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    // Partial/unclosed input <no speech never emits user transcript
    await handle({ type: "inputTranscript", text: "<no" });
    await handle({ type: "inputTranscript", text: "_speech" });
    assert.deepEqual(emittedInputs, []);

    // Turn where audio arrives before/with <no speech> outputTranscript interrupts speech & hides caption
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    assert.equal(audioChunkCount, 1);
    await handle({ type: "outputTranscript", text: "<no " });
    await handle({ type: "outputTranscript", text: "speech>" });
    assert.equal(interruptedCount, 1, "must interrupt audio playback when model emits <no speech>");

    // Trailing audio chunks in the suppressed non-speech turn must be dropped silently
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    assert.equal(audioChunkCount, 1);
    await handle({ type: "turnComplete" });
    assert.deepEqual(emittedCaptions, []);

    // Plain "No speech." or unclosed "<no speech" also produces zero captions and interrupts started audio
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "outputTranscript", text: "No speech." });
    await handle({ type: "turnComplete" });
    assert.equal(interruptedCount, 2);
    assert.deepEqual(emittedCaptions, []);

    // Next genuine speech turn works normally
    await handle({ type: "outputTranscript", text: "Hey! What's up?" });
    await handle({ type: "turnComplete" });
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "Hey! What's up?");
  } finally {
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage forwards all music_queue_control arguments and returns toolResponse", async () => {
  const sentPayloads: any[] = [];
  const calls: Array<{ action: string; args?: Record<string, unknown> }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onQueueControl: (action, args) => {
      calls.push({ action, args: args ? { ...args } : undefined });
      if (action === "move") {
        return { status: "moved", nowPlaying: "Song A", queue: ["Yellow", "Fix You"] };
      }
      if (action === "show") {
        return { status: "shown", nowPlaying: "Song A", queue: ["Yellow", "Fix You"] };
      }
      if (action === "hide") {
        return { status: "hidden", nowPlaying: "Song A", queue: ["Yellow", "Fix You"] };
      }
      return { status: "ok", nowPlaying: "Song A", queue: ["Yellow", "Fix You"] };
    },
  });

  (service as unknown as { hasSentSetup: boolean }).hasSentSetup = true;
  (service as unknown as { websocket: unknown }).websocket = {
    readyState: 1,
    bufferedAmount: 0,
    send: (raw: string) => sentPayloads.push(JSON.parse(raw)),
  };

  const handle = (service as unknown as {
    handleServerMessage: (data: unknown) => Promise<void>;
  }).handleServerMessage.bind(service);

  await handle({
    type: "toolCall",
    functionCalls: [
      { id: "q-1", name: "music_queue_control", args: { action: "move", target: "yellow", before: "2" } },
      { id: "q-2", name: "music_queue_control", args: { action: "show" } },
      { id: "q-3", name: "music_queue_control", args: { action: "hide" } },
    ],
  });

  assert.equal(calls.length, 3);
  assert.equal(calls[0].action, "move");
  assert.equal(calls[0].args?.target, "yellow");
  assert.equal(calls[0].args?.before, "2");
  assert.equal(calls[1].action, "show");
  assert.equal(calls[2].action, "hide");

  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(sentPayloads[0].functionResponses[0].response.result, {
    status: "moved",
    nowPlaying: "Song A",
    queue: ["Yellow", "Fix You"],
  });
  assert.deepEqual(sentPayloads[0].functionResponses[1].response.result, {
    status: "shown",
    nowPlaying: "Song A",
    queue: ["Yellow", "Fix You"],
  });
  assert.deepEqual(sentPayloads[0].functionResponses[2].response.result, {
    status: "hidden",
    nowPlaying: "Song A",
    queue: ["Yellow", "Fix You"],
  });
});

test("handleServerMessage holds unprompted post-turn audio before transcript so zero duplicate words leak aloud", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  let service: GeminiLiveService | null = null;
  try {
    const emittedCaptions: string[] = [];
    let audioChunkCount = 0;
    service = new GeminiLiveService(
      {
        state: "running",
        createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
      } as unknown as AudioContext,
      {
        onAudioData: () => {
          audioChunkCount += 1;
        },
        onFaceUpdate: () => {},
        onInterrupted: () => {},
        onTurnComplete: () => {},
        onModelText: (t) => emittedCaptions.push(t),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    // Turn 1 completes
    await handle({ type: "inputTranscript", text: "Let's chill." });
    await handle({
      type: "outputTranscript",
      text: "Absolutely! Everyone needs a little time just to relax and enjoy the moment.",
    });
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1);

    // Turn 2: unprompted duplicate starts with audio chunks arriving BEFORE outputTranscript
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    await handle({ type: "audio", data: btoa("\x05\x00\x06\x00") });
    assert.equal(audioChunkCount, 1, "unprompted opening audio must be held pending transcript check");

    await handle({ type: "outputTranscript", text: "Absolutely! Everyone" });
    await handle({ type: "audio", data: btoa("\x07\x00\x08\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1, "zero audio chunks from duplicate turn should play aloud");

    // Turn 3: unprompted DISTINCT follow-up starts with audio chunks BEFORE outputTranscript
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    assert.equal(audioChunkCount, 1, "distinct unprompted audio is held briefly until transcript arrives");

    await handle({ type: "outputTranscript", text: "Oh, want to play a game?" });
    assert.equal(audioChunkCount, 3, "buffered distinct chunks must flush immediately in order once distinct");
    await handle({ type: "turnComplete" });
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "Oh, want to play a game?");
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage suppresses meta-narration silence commentary from captions and [chat] logs", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  const origConsoleLog = console.log;
  const chatLogs: string[] = [];
  console.log = (...args: unknown[]) => {
    const line = args.map((a) => String(a)).join(" ");
    if (line.includes("[chat]")) chatLogs.push(line);
  };

  let service: GeminiLiveService | null = null;
  try {
    assert.equal(
      isMetaInstructionNarration(
        "To maintain natural conversational flow, no further response is needed until the user speaks again."
      ),
      true
    );
    assert.equal(isMetaInstructionNarration("To maintain a healthy habit, take breaks."), false);

    const emittedCaptions: string[] = [];
    const emptyReasons: string[] = [];
    let interruptedCount = 0;

    service = new GeminiLiveService(
      {
        state: "running",
        createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
      } as unknown as AudioContext,
      {
        onAudioData: () => {},
        onFaceUpdate: () => {},
        onInterrupted: () => {
          interruptedCount += 1;
        },
        onTurnComplete: () => {},
        onModelText: (t) => emittedCaptions.push(t),
        onEmptyOrNoSpeechModelTurn: (r) => emptyReasons.push(r),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    // Case 1: Leaked meta-narration followed by interrupted
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "outputTranscript", text: "To maintain " });
    await handle({
      type: "outputTranscript",
      text: "natural conversational flow, no further response is needed until the user speaks again.",
    });
    await handle({ type: "interrupted" });

    assert.deepEqual(emittedCaptions, []);
    assert.deepEqual(chatLogs, []);
    assert.deepEqual(emptyReasons, ["suppressed_non_speech"]);
    assert.ok(interruptedCount >= 1);

    // Case 2: Leaked meta-narration completed via turnComplete
    await handle({
      type: "outputTranscript",
      text: "No further response is needed right now.",
    });
    await handle({ type: "turnComplete" });
    assert.deepEqual(emittedCaptions, []);
    assert.deepEqual(chatLogs, []);

    // Case 3: Normal reply starting with "To maintain " still displays and logs cleanly
    await handle({ type: "outputTranscript", text: "To maintain " });
    await handle({ type: "outputTranscript", text: "a happy mood, stretch a bit!" });
    await handle({ type: "turnComplete" });
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "To maintain a happy mood, stretch a bit!");
    assert.ok((chatLogs as string[]).some((l) => l.includes("To maintain a happy mood, stretch a bit!")));
  } finally {
    service?.disconnect();
    console.log = origConsoleLog;
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage marks intermediate tool-only sub-turns in onTurnComplete before spoken follow-up", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  let service: GeminiLiveService | null = null;
  try {
    const turnCompleteEvents: Array<{ isToolOnlySubTurn?: boolean } | undefined> = [];
    const emittedCaptions: string[] = [];
    let audioChunkCount = 0;

    service = new GeminiLiveService(
      {
        state: "running",
        createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
      } as unknown as AudioContext,
      {
        onAudioData: () => {
          audioChunkCount += 1;
        },
        onFaceUpdate: () => {},
        onInterrupted: () => {},
        onTurnComplete: (info) => {
          turnCompleteEvents.push(info);
        },
        onModelText: (t) => emittedCaptions.push(t),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    // Sub-turn 1: model updates face first and closes tool sub-turn before speaking
    await handle({
      type: "toolCall",
      functionCalls: [{ id: "fc-face-1", name: "update_face", args: { emotion: "happy" } }],
    });
    await handle({ type: "turnComplete" });

    assert.equal(turnCompleteEvents.length, 1);
    assert.deepEqual(turnCompleteEvents[0], { isToolOnlySubTurn: true });

    // Sub-turn 2: spoken follow-up turn arrives and completes normally
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "outputTranscript", text: "Hey there! How can I help?" });
    await handle({ type: "turnComplete" });

    assert.equal(audioChunkCount, 1);
    assert.equal(emittedCaptions[emittedCaptions.length - 1], "Hey there! How can I help?");
    assert.equal(turnCompleteEvents.length, 2);
    assert.equal(turnCompleteEvents[1]?.isToolOnlySubTurn, undefined);
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage does not suppress prompted Turn 2 starting with short Turn 1 phrase after user audio", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  let service: GeminiLiveService | null = null;
  try {
    const emittedCaptions: string[] = [];
    let interruptedCount = 0;
    let audioChunkCount = 0;

    service = new GeminiLiveService(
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

    const svcInternal = service as unknown as {
      websocket: { readyState: number; bufferedAmount: number; send: (s: string) => void };
      isConnected: boolean;
      hasSentSetup: boolean;
      handleServerMessage: (data: unknown) => Promise<void>;
    };
    svcInternal.websocket = { readyState: 1, bufferedAmount: 0, send: () => {} };
    svcInternal.isConnected = true;
    svcInternal.hasSentSetup = true;

    const handle = svcInternal.handleServerMessage.bind(service);

    // Turn 1: short acknowledgment reply
    await handle({ type: "inputTranscript", text: "Can you help me?" });
    await handle({ type: "outputTranscript", text: "Sure!" });
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1);

    // User sends Turn 2 audio before inputTranscript arrives
    service.sendAudioChunk(new Float32Array(512));

    // Turn 2 opens with the same word "Sure!" followed by a full answer
    await handle({ type: "outputTranscript", text: "Sure! Here is how you solve that problem." });
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    await handle({ type: "turnComplete" });

    assert.equal(interruptedCount, 0, "must not false-suppress a prompted reply after short Turn 1");
    assert.equal(audioChunkCount, 2);
    assert.equal(
      emittedCaptions[emittedCaptions.length - 1],
      "Sure! Here is how you solve that problem."
    );
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage never logs suppressed <no speech> turns to [chat]", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  const origConsoleLog = console.log;
  const chatLogs: string[] = [];
  console.log = (...args: unknown[]) => {
    const line = args.map((a) => String(a)).join(" ");
    if (line.includes("[chat]")) chatLogs.push(line);
  };

  let service: GeminiLiveService | null = null;
  try {
    const emittedCaptions: string[] = [];
    service = new GeminiLiveService(
      {
        state: "running",
        createBuffer: () => ({ getChannelData: () => new Float32Array(2) }),
      } as unknown as AudioContext,
      {
        onAudioData: () => {},
        onFaceUpdate: () => {},
        onInterrupted: () => {},
        onTurnComplete: () => {},
        onModelText: (t) => emittedCaptions.push(t),
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "outputTranscript", text: "<no speech>" });
    await handle({ type: "turnComplete" });

    assert.deepEqual(chatLogs, [], "<no speech> must never appear in [chat] logs");
    assert.ok(!emittedCaptions.some((c) => c.includes("no speech")));
  } finally {
    service?.disconnect();
    console.log = origConsoleLog;
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage catches punctuation-variant & filler-prefixed repeats across hangover silence and backchannels, and clears lastUserInput on contextUpdate", async () => {
  const origWebSocket = (globalThis as unknown as Record<string, unknown>).WebSocket;
  (globalThis as unknown as Record<string, unknown>).WebSocket = { OPEN: 1 };
  const origLocalStorage = (globalThis as unknown as Record<string, unknown>).localStorage;
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  let service: GeminiLiveService | null = null;
  try {
    const sentMessages: any[] = [];
    const emittedCaptions: string[] = [];
    let interruptedCount = 0;
    let audioChunkCount = 0;

    service = new GeminiLiveService(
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

    const svcInternal = service as unknown as {
      websocket: { readyState: number; bufferedAmount: number; send: (s: string) => void };
      isConnected: boolean;
      hasSentSetup: boolean;
      handleServerMessage: (data: unknown) => Promise<void>;
    };
    svcInternal.websocket = {
      readyState: 1,
      bufferedAmount: 0,
      send: (raw: string) => {
        try {
          sentMessages.push(JSON.parse(raw));
        } catch {
          // ignore non-json
        }
      },
    };
    svcInternal.isConnected = true;
    svcInternal.hasSentSetup = true;

    const handle = svcInternal.handleServerMessage.bind(service);

    // Turn 1: User asks, AI gives a short answer, turnComplete syncs context with cleared lastUserInput
    await handle({ type: "inputTranscript", text: "Who is on the team?" });
    await handle({ type: "outputTranscript", text: "Sure, it's Alex and Sam!" });
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "turnComplete" });

    const contextUpdates = sentMessages.filter((m) => m.type === "contextUpdate");
    assert.ok(contextUpdates.length >= 1, "must send contextUpdate on turnComplete");
    assert.equal(
      contextUpdates[contextUpdates.length - 1].lastUserInput,
      "",
      "contextUpdate after turnComplete must clear lastUserInput so renewal does not re-answer it"
    );

    // Post-turn hangover silence frames (hasActiveSpeech=false) + backchannel noise must NOT disable duplicate suppression
    service.sendAudioChunk(new Float32Array(512), false);
    await handle({ type: "inputTranscript", text: "mm-hmm" });

    // Unprompted Turn 2 repeats Turn 1 with slightly different punctuation and filler prefix
    await handle({ type: "outputTranscript", text: "Oh, sure, it's Alex and Sam." });
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    await handle({ type: "turnComplete" });

    assert.ok(interruptedCount >= 1, "unprompted repeat after silence/backchannel must be suppressed");
    assert.equal(audioChunkCount, 1, "repeated turn audio must not play after Turn 1");
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});
