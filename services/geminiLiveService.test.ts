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

test("handleServerMessage forwards music_playback_control pause, resume, restart, and seek actions", async () => {
  const sentPayloads: any[] = [];
  const calls: Array<{ action: string; args?: Record<string, unknown> }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onPlaybackControl: (action, args) => {
      calls.push({ action, args: args ? { ...args } : undefined });
      const statusMap = {
        pause: "paused",
        resume: "playing",
        restart: "restarted",
        seek: "seeked",
      } as const;
      return { status: statusMap[action], nowPlaying: "Yellow" };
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
      { id: "pb-1", name: "music_playback_control", args: { action: "pause" } },
      { id: "pb-2", name: "music_playback_control", args: { action: "resume" } },
      { id: "pb-3", name: "music_playback_control", args: { action: "restart" } },
      { id: "pb-4", name: "music_playback_control", args: { action: "seek", offset_seconds: -10 } },
    ],
  });

  assert.equal(calls.length, 4);
  assert.equal(calls[0].action, "pause");
  assert.equal(calls[1].action, "resume");
  assert.equal(calls[2].action, "restart");
  assert.equal(calls[3].action, "seek");
  assert.equal(calls[3].args?.offset_seconds, -10);

  assert.equal(sentPayloads.length, 1);
  assert.deepEqual(sentPayloads[0].functionResponses[0].response.result, { status: "paused", nowPlaying: "Yellow" });
  assert.deepEqual(sentPayloads[0].functionResponses[2].response.result, { status: "restarted", nowPlaying: "Yellow" });
  assert.deepEqual(sentPayloads[0].functionResponses[3].response.result, { status: "seeked", nowPlaying: "Yellow" });
});

test("handleServerMessage forwards play_youtube_video and returns video metadata", async () => {
  const sentPayloads: any[] = [];
  const calls: Array<{ search_query: string; start_offset?: number }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onVideoPlay: async (metadata) => {
      calls.push(metadata);
      return {
        status: "playing",
        title: "Quantum Computers Explained",
        channel: "Kurzgesagt",
        durationSec: 432,
        description: "0:00 Intro\n1:30 Qubits",
        chapters: [
          { timeSec: 0, label: "Intro" },
          { timeSec: 90, label: "Qubits" },
        ],
      };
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
      { id: "vid-1", name: "play_youtube_video", args: { search_query: "Kurzgesagt quantum computers", start_offset: 15 } },
    ],
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], { search_query: "Kurzgesagt quantum computers", start_offset: 15 });
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].functionResponses[0].name, "play_youtube_video");
  assert.equal(sentPayloads[0].functionResponses[0].response.result.status, "playing");
  assert.equal(sentPayloads[0].functionResponses[0].response.result.title, "Quantum Computers Explained");
  assert.equal(sentPayloads[0].functionResponses[0].response.result.chapters.length, 2);
});

test("handleServerMessage forwards app_control get_state and set_setting actions", async () => {
  const sentPayloads: any[] = [];
  const state: Record<string, unknown> = {
    captions: true,
    status_overlay: true,
    settings_panel: false,
  };

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onAppControl: ({ action, setting, enabled }) => {
      if (action === "get_state") {
        return { status: "ok", state: { ...state } };
      }
      if (!setting || typeof enabled !== "boolean") {
        return { status: "invalid_setting", state: { ...state } };
      }
      state[setting] = enabled;
      return { status: "ok", state: { ...state } };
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
      { id: "ac-1", name: "app_control", args: { action: "get_state" } },
      { id: "ac-2", name: "app_control", args: { action: "set_setting", setting: "captions", enabled: false } },
    ],
  });

  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].functionResponses[0].response.result.state.captions, true);
  assert.equal(sentPayloads[0].functionResponses[1].response.result.state.captions, false);
  assert.equal(state.captions, false);
});

test("handleServerMessage suppresses chained unprompted Nepali paraphrase retries and refreshes the window", async () => {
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
    let audioChunkCount = 0;
    const emittedCaptions: string[] = [];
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

    const svcInternal = service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
      lastCompletedAiTurn: { normalized: string; at: number; hadNewInputAfter: boolean; hadNewAudioAfter: boolean } | null;
    };
    const handle = svcInternal.handleServerMessage.bind(service);

    // Turn 1: user speaks, Cattech asks which song
    await handle({ type: "inputTranscript", text: "मैले तिमीलाई भने त, मेरो मनको लाइब्रेरी प्ले गर।" });
    await handle({ type: "outputTranscript", text: "कुन गीत बजाउने, नाम भन न!" });
    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1);

    // Turn 2: unprompted paraphrase arrives word-by-word with audio BEFORE text
    await handle({ type: "audio", data: btoa("\x03\x00\x04\x00") });
    await handle({ type: "outputTranscript", text: "मलाई " });
    assert.equal(audioChunkCount, 1, "short 1-word prefix must not flush unprompted audio before paraphrase check");
    await handle({ type: "outputTranscript", text: "कुनै खास गीत भन न!" });
    await handle({ type: "audio", data: btoa("\x05\x00\x06\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1, "unprompted paraphrase must leak zero audio chunks");

    // Simulate that the suppressed retry happened and pushed lastCompletedAiTurn.at forward
    assert.ok(svcInternal.lastCompletedAiTurn);
    const refreshedAt = svcInternal.lastCompletedAiTurn.at;
    svcInternal.lastCompletedAiTurn.at = refreshedAt - 2500;

    // Turn 3: another unprompted suffix repeat arrives -> still suppressed!
    await handle({ type: "audio", data: btoa("\x07\x00\x08\x00") });
    await handle({ type: "outputTranscript", text: "कुनै खास गीत भन न!" });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 1, "chained unprompted retry must remain suppressed");
    assert.ok(svcInternal.lastCompletedAiTurn.at > refreshedAt - 2500, "suppression must refresh window timestamp");

    // Turn 4: real user input unblocks reply
    await handle({ type: "inputTranscript", text: "नाई" });
    await handle({ type: "outputTranscript", text: "एउटा गीत छान न!" });
    await handle({ type: "audio", data: btoa("\x09\x00\x0a\x00") });
    await handle({ type: "turnComplete" });
    assert.equal(audioChunkCount, 2, "prompted reply after real user speech must play");
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage forwards confirmed flag and bypasses music dedupe after needs_confirmation", async () => {
  const sentPayloads: any[] = [];
  const musicCalls: Array<{ query?: string; confirmed?: boolean }> = [];
  const videoCalls: Array<{ query: string; confirmed?: boolean }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onMusicControl: (action, meta) => {
      if (action === "start") {
        musicCalls.push({ query: meta?.search_query, confirmed: meta?.confirmed });
        if (!meta?.confirmed) {
          return {
            status: "needs_confirmation",
            title: "Random Unrelated Song",
            artist: "Someone Else",
            reason: "no_title_match",
          };
        }
        return {
          status: "playing",
          title: "Random Unrelated Song",
          artist: "Someone Else",
        };
      }
      return { status: "stopped" };
    },
    onVideoPlay: (meta) => {
      videoCalls.push({ query: meta.search_query, confirmed: meta.confirmed });
      if (!meta.confirmed) {
        return {
          status: "needs_confirmation",
          title: "Pasta Cooking Guide",
          channel: "Chef",
          reason: "no_title_match",
        };
      }
      return {
        status: "playing",
        title: "Pasta Cooking Guide",
        channel: "Chef",
      };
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
    functionCalls: [{ id: "m-1", name: "start_music_performance", args: { search_query: "xyz", mode: "original" } }],
  });
  await handle({
    type: "toolCall",
    functionCalls: [{ id: "m-2", name: "start_music_performance", args: { search_query: "xyz", mode: "original", confirmed: true } }],
  });
  await handle({
    type: "toolCall",
    functionCalls: [{ id: "v-1", name: "play_youtube_video", args: { search_query: "xyz" } }],
  });
  await handle({
    type: "toolCall",
    functionCalls: [{ id: "v-2", name: "play_youtube_video", args: { search_query: "xyz", confirmed: true } }],
  });

  assert.deepEqual(musicCalls, [
    { query: "xyz", confirmed: false },
    { query: "xyz", confirmed: true },
  ]);
  assert.deepEqual(videoCalls, [
    { query: "xyz", confirmed: undefined },
    { query: "xyz", confirmed: true },
  ]);
  assert.equal(sentPayloads[0].functionResponses[0].response.result.status, "needs_confirmation");
  assert.equal(sentPayloads[1].functionResponses[0].response.result.status, "playing");
  assert.equal(sentPayloads[2].functionResponses[0].response.result.status, "needs_confirmation");
  assert.equal(sentPayloads[3].functionResponses[0].response.result.status, "playing");
});

test("handleServerMessage forwards show_media_options show, select, dismiss, and direct search args", async () => {
  const sentPayloads: any[] = [];
  const calls: Array<{ action: string; index?: number; args?: { search_query?: string; media_type?: string } }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onMediaOptions: (action, index, args) => {
      calls.push({ action, index, ...(args ? { args } : {}) });
      if (action === "show") {
        return {
          status: "shown",
          count: 5,
          mediaType: args?.media_type || "video",
          options: [{ index: 1, title: "First", subtitle: "Creator" }],
        };
      }
      if (action === "select") {
        return { status: "playing", title: `Option ${index}` };
      }
      return { status: "dismissed" };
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
      { id: "mo-1", name: "show_media_options", args: { action: "show" } },
      { id: "mo-2", name: "show_media_options", args: { action: "select", index: "2" } },
      { id: "mo-3", name: "show_media_options", args: { action: "dismiss" } },
      {
        id: "mo-4",
        name: "show_media_options",
        args: { action: "show", search_query: " Nepali vlog ", media_type: "video" },
      },
    ],
  });

  assert.deepEqual(calls, [
    { action: "show", index: undefined },
    { action: "select", index: 2 },
    { action: "dismiss", index: undefined },
    { action: "show", index: undefined, args: { search_query: "Nepali vlog", media_type: "video" } },
  ]);
  assert.equal(sentPayloads[0].functionResponses[0].response.result.status, "shown");
  assert.equal(sentPayloads[0].functionResponses[1].response.result.status, "playing");
  assert.equal(sentPayloads[0].functionResponses[2].response.result.status, "dismissed");
  assert.equal(sentPayloads[0].functionResponses[3].response.result.status, "shown");
});

test("handleServerMessage forwards search_web query and validated string urls", async () => {
  const sentPayloads: any[] = [];
  const calls: Array<{ query: string; urls?: string[] }> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onWebSearch: async (args) => {
      calls.push(args);
      return {
        status: "ok",
        answer: "Kathmandu is sunny and 24°C today.",
        sources: [{ url: "https://example.com/weather", title: "Example Weather", hostname: "example.com" }],
      };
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
      {
        id: "ws-1",
        name: "search_web",
        args: {
          query: "  weather in Kathmandu  ",
          urls: ["https://example.com/weather", 123, "", "https://example.org/a", "https://example.org/b", "https://example.org/c", "https://example.org/d", "https://example.org/e"],
        },
      },
      {
        id: "ws-2",
        name: "search_web",
        args: { query: "   " },
      },
    ],
  });

  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0], {
    query: "weather in Kathmandu",
    urls: [
      "https://example.com/weather",
      "https://example.org/a",
      "https://example.org/b",
      "https://example.org/c",
      "https://example.org/d",
    ],
  });
  assert.equal(sentPayloads[0].functionResponses[0].response.result.status, "ok");
  assert.equal(sentPayloads[0].functionResponses[1].response.result.status, "error");
});

test("handleServerMessage forwards late userTranscript when <no speech> preceded inputTranscript in the same turn", async () => {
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
    const emptyEvents: Array<{ reason: string; userTranscript?: string }> = [];
    const userTranscript = "Could you play me class 12 English? Okay, just never mind.";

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
        onEmptyOrNoSpeechModelTurn: (reason, info) => {
          emptyEvents.push({ reason, ...(info?.userTranscript ? { userTranscript: info.userTranscript } : {}) });
        },
      }
    );

    const handle = (service as unknown as {
      handleServerMessage: (data: unknown) => Promise<void>;
    }).handleServerMessage.bind(service);

    await handle({ type: "audio", data: btoa("\x01\x00\x02\x00") });
    await handle({ type: "outputTranscript", text: "<no speech>" });
    await handle({ type: "inputTranscript", text: userTranscript });
    await handle({ type: "turnComplete" });

    assert.ok(
      emptyEvents.some(
        (evt) => evt.reason === "suppressed_non_speech" && evt.userTranscript === userTranscript
      ),
      `Expected suppressed_non_speech with userTranscript, got: ${JSON.stringify(emptyEvents)}`
    );
  } finally {
    service?.disconnect();
    (globalThis as unknown as Record<string, unknown>).WebSocket = origWebSocket;
    (globalThis as unknown as Record<string, unknown>).localStorage = origLocalStorage;
  }
});

test("handleServerMessage forwards video_captions app_control, get_video_context, and music_video_control payload", async () => {
  const sentPayloads: any[] = [];
  const appCalls: Array<{ action: string; setting?: string; enabled?: boolean }> = [];
  const contextTopics: Array<string | undefined> = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onAppControl: (args) => {
      appCalls.push(args);
      return {
        status: "ok",
        state: { video_captions: Boolean(args.enabled) },
      };
    },
    onGetVideoContext: async (topic) => {
      contextTopics.push(topic);
      return {
        status: "ok",
        title: "बुद्धिमानी भ्यागुता र मुर्ख माछा",
        channel: "Yala Kids Channel",
        durationSec: 1178,
        currentTimeSec: 37,
        transcript: "[0:00] एकादेशमा एउटा बुद्धिमानी भ्यागुता थियो...",
        transcriptAvailable: true,
        videoCaptions: false,
      };
    },
    onVideoControl: async () => ({
      title: "बुद्धिमानी भ्यागुता र मुर्ख माछा",
      transcript: "[0:00] एकादेशमा एउटा बुद्धिमानी भ्यागुता थियो...",
      transcriptAvailable: true,
    }),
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
      { id: "ac-1", name: "app_control", args: { action: "set_setting", setting: "video_captions", enabled: false } },
      { id: "vc-1", name: "get_video_context", args: { topic: "10 line summary" } },
      { id: "mvc-1", name: "music_video_control", args: { fullscreen: false } },
    ],
  });

  assert.deepEqual(appCalls, [{ action: "set_setting", setting: "video_captions", enabled: false }]);
  assert.deepEqual(contextTopics, ["10 line summary"]);
  assert.equal(sentPayloads[0].functionResponses[0].response.result.status, "ok");
  assert.equal(sentPayloads[0].functionResponses[0].response.result.state.video_captions, false);
  assert.equal(sentPayloads[0].functionResponses[1].response.result.transcriptAvailable, true);
  assert.match(sentPayloads[0].functionResponses[1].response.result.transcript, /भ्यागुता/);
  assert.equal(sentPayloads[0].functionResponses[2].response.result.fullscreen, false);
  assert.equal(sentPayloads[0].functionResponses[2].response.result.transcriptAvailable, true);
});

test("handleServerMessage reliably emits Cattech spoken reply via onModelText at turnComplete even after tool tags or held streaming openers", async () => {
  const sentPayloads: any[] = [];
  const emittedCaptions: string[] = [];

  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onModelText: (text) => emittedCaptions.push(text),
    onWebSearch: async () => ({
      status: "ok",
      answer: "Kathmandu is 24°C and clear.",
    }),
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

  // Case 1: Short reply (< 4 normalized chars) after a tool call appends "[Searched Web: ...]" to lastAIResponse
  await handle({
    type: "toolCall",
    functionCalls: [{ id: "ws-cap-1", name: "search_web", args: { query: "weather Kathmandu" } }],
  });
  await handle({ type: "outputTranscript", text: "24°" });
  await handle({ type: "turnComplete" });

  assert.equal(
    emittedCaptions[emittedCaptions.length - 1],
    "24°",
    "turnComplete must emit spokenTranscript even when search_web populated lastAIResponse"
  );

  // Case 2: Pending non-speech opener followed by final spoken reply after a tool call
  emittedCaptions.length = 0;
  await handle({ type: "inputTranscript", text: "Tell me more" });
  await handle({
    type: "toolCall",
    functionCalls: [{ id: "ws-cap-2", name: "search_web", args: { query: "Kathmandu tonight" } }],
  });
  await handle({ type: "outputTranscript", text: "No" });
  await handle({ type: "turnComplete" });

  assert.equal(
    emittedCaptions[emittedCaptions.length - 1],
    "No",
    "turnComplete must flush pending short outputTranscript after tool call"
  );
});

test("handleServerMessage forwards structured public-search fallback facts and distinguishes no_results", async () => {
  const sentPayloads: any[] = [];
  const service = new GeminiLiveService({} as AudioContext, {
    onAudioData: () => {},
    onFaceUpdate: () => {},
    onInterrupted: () => {},
    onTurnComplete: () => {},
    onWebSearch: async ({ query }) => {
      if (query === "nonexistent query") {
        return {
          status: "no_results",
          found: false,
          query,
          message: "No matching public web results were found for that query.",
        };
      }
      return {
        status: "ok",
        found: true,
        query,
        mode: "public_fallback",
        answer: "Sorauli is in Sainamaina, Rupandehi, Nepal.",
        results: [
          {
            title: "Sorauli Durga Mandir",
            snippet: "Sorauli Durga Mandir, Sainamaina-02, Rupandehi, Nepal (place of worship; coordinates 27.6917, 83.3592)",
            origin: "openstreetmap",
            url: "https://www.openstreetmap.org/?mlat=27.6917&mlon=83.3592",
            hostname: "openstreetmap.org",
          },
        ],
        sources: [
          {
            title: "Sorauli Durga Mandir",
            url: "https://www.openstreetmap.org/?mlat=27.6917&mlon=83.3592",
            hostname: "openstreetmap.org",
          },
        ],
      };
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
      { id: "fb-1", name: "search_web", args: { query: "Sorauli Nepal" } },
      { id: "fb-2", name: "search_web", args: { query: "nonexistent query" } },
    ],
  });

  const okRes = sentPayloads[0].functionResponses[0].response.result;
  assert.equal(okRes.status, "ok");
  assert.equal(okRes.found, true);
  assert.equal(okRes.sourceType, "public_web_fallback");
  assert.equal(okRes.summary, "Sorauli is in Sainamaina, Rupandehi, Nepal.");
  assert.equal(okRes.keyFacts.length, 1);
  assert.match(okRes.keyFacts[0], /\[openstreetmap\] Sorauli Durga Mandir/);
  assert.deepEqual(okRes.sources, [{ title: "Sorauli Durga Mandir", site: "openstreetmap.org" }]);

  const emptyRes = sentPayloads[0].functionResponses[1].response.result;
  assert.equal(emptyRes.status, "no_results");
  assert.equal(emptyRes.found, false);
});

