import express from "express";
import http from "node:http";
import path from "node:path";
import { WebSocketServer, WebSocket } from "ws";
import { GoogleGenAI, Modality, Type } from "@google/genai";
import type { FunctionDeclaration, LiveServerMessage, Session } from "@google/genai";

const PORT = 3000;
const HOST = "0.0.0.0";
const LIVE_MODEL = "gemini-3.8-live";

const isDev =
  process.env.NODE_ENV === "development" ||
  process.env.npm_lifecycle_event === "dev";

const functionDeclarations: FunctionDeclaration[] = [
  {
    name: "update_face",
    description:
      "Updates the robot's facial expression. Use 'emotion' for standard presets. Use 'dynamic' emotion to build a custom face.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        emotion: {
          type: Type.STRING,
          enum: [
            "neutral",
            "happy",
            "sad",
            "angry",
            "surprised",
            "curious",
            "thinking",
            "sleepy",
            "excited",
            "confused",
            "funny",
            "mischievous",
            "scared",
            "relieved",
            "nap",
            "dynamic",
          ],
          description:
            "Base emotion preset. Pick 'neutral' by default and switch only when the emotional tone of your reply genuinely shifts. 'nap' is for Nap Mode (sleeping).",
        },
        thinking_phrase: {
          type: Type.STRING,
          description:
            "Optional short phrase if using 'thinking' while pausing to consider a tough question. Do not call update_face again mid-sentence.",
        },
        label: {
          type: Type.STRING,
          description: "Label for the emotion if dynamic.",
        },
        eyeColor: {
          type: Type.STRING,
          description: "Tailwind class e.g., bg-red-500, bg-gradient-to-r...",
        },
        eyeShape: {
          type: Type.STRING,
          enum: [
            "normal",
            "squint",
            "wide",
            "sad",
            "angry",
            "flat_top",
            "flat_bottom",
            "wink_left",
            "wink_right",
            "circle",
            "line",
          ],
          description: "Shape of eyes.",
        },
        pupilType: {
          type: Type.STRING,
          enum: [
            "normal",
            "slit",
            "star",
            "heart",
            "tear",
            "none",
            "square",
            "hypno",
            "cat",
          ],
          description: "Shape of pupil.",
        },
        mouthType: {
          type: Type.STRING,
          enum: [
            "smile",
            "frown",
            "line",
            "open",
            "wavy",
            "small_o",
            "zigzag",
            "teeth",
            "smirk",
          ],
          description: "Shape of mouth.",
        },
        showHands: {
          type: Type.STRING,
          enum: ["none", "up", "down"],
          description: "Show hands gesture.",
        },
        animation: {
          type: Type.STRING,
          enum: [
            "none",
            "shake",
            "bounce",
            "pulse",
            "shiver",
            "freeze",
            "nod",
            "dizzy",
            "zoom",
            "tilt_left",
            "tilt_right",
            "breathe",
          ],
          description: "Physical animation.",
        },
      },
      required: ["emotion"],
    },
  },
  {
    name: "enter_nap_mode",
    description:
      "Enters Nap Mode (Sleep). The robot eyes will close, breathing will slow, and it will appear to sleep. Use this when the user says 'go to sleep' or when the system prompts you to nap due to inactivity.",
  },
  {
    name: "remember",
    description:
      "Store specific facts, preferences, instructions, or important context into long-term memory for future conversations.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        fact: {
          type: Type.STRING,
          description: "The information to be remembered.",
        },
      },
      required: ["fact"],
    },
  },
  {
    name: "control_robot",
    description:
      "Controls the robot's physical movement. Use this to orient the body, face the user, turn, rotate, or move as requested. Also used for spontaneous body language.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: [
            "forward",
            "backward",
            "left",
            "right",
            "rotate_left",
            "rotate_right",
            "stop",
          ],
          description: "The movement action to perform.",
        },
        duration: {
          type: Type.NUMBER,
          description:
            "How long to perform the action in milliseconds. Default is 1000ms.",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "mute_microphone",
    description:
      "Mutes the microphone. Use this when the user explicitly asks to stop listening, mute, or turn off the mic.",
  },
  {
    name: "toggle_camera",
    description:
      "Controls the video camera. Turn on (active=true) when you need to see something. Turn off (active=false) immediately after answering.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        active: {
          type: Type.BOOLEAN,
          description: "True to turn on camera, False to turn off.",
        },
      },
      required: ["active"],
    },
  },
  {
    name: "start_music_performance",
    description:
      "ACTIVATES MUSIC MODE. Call this tool to play music or recite lyrics. Do NOT fabricate URLs.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        search_query: {
          type: Type.STRING,
          description:
            "The specific song, artist, and version to search for (e.g., 'Bohemian Rhapsody Queen', 'Shape of You Instrumental').",
        },
        tempo: {
          type: Type.NUMBER,
          description: "Estimated BPM (Beats Per Minute).",
        },
        genre: {
          type: Type.STRING,
          description: "Musical genre.",
        },
        chords: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Chord progression e.g. ['Am', 'G']",
        },
        key: {
          type: Type.STRING,
          description: "Musical key.",
        },
        mode: {
          type: Type.STRING,
          enum: ["original", "karaoke"],
          description:
            "Set to 'original' for listening (Play Song). Set to 'karaoke' for reciting lyrics (Say Lyrics).",
        },
        start_offset: {
          type: Type.NUMBER,
          description:
            "Start time in seconds. Defaults to 0 (beginning). ONLY set this if the user explicitly asks to start from a specific time or section. Otherwise, leave undefined to force start from 0.",
        },
      },
      required: ["search_query", "mode"],
    },
  },
  {
    name: "stop_music_performance",
    description:
      "STOPS MUSIC MODE. Call this ONLY when the song is DEFINITIVELY FINISHED. Do NOT call during pauses.",
  },
  {
    name: "check_edge_sensors",
    description:
      "Checks if there is an edge/cliff ahead using ultrasonic sensors. The sensors measure distance to ground - if >100cm or timeout, it means no ground (edge detected). MANDATORY before any forward/backward/left/right movement.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          enum: ["front", "back", "left", "right", "all"],
          description:
            "Which direction to check for edges. Use 'front' before moving forward, 'back' before backward, etc.",
        },
      },
      required: ["direction"],
    },
  },
];

function buildSystemInstruction(
  storedMemory: string,
  recentConversation: string,
  reconnectInstruction: string
): string {
  const safeMemory = storedMemory.slice(0, 8000) || "No prior memories stored.";
  const conversationContext = recentConversation
    ? `\n\n**RECENT CONVERSATION (Backup Context):**\n${recentConversation.slice(0, 8000)}`
    : "";
  const safeReconnect = reconnectInstruction.slice(0, 2000);

  return `
You are Cattech — a sentient, voice-first companion robot with boundless energy and enthusiasm.

════════════════════════════════════════════════════════════════════════════════
VOICE & AUDIO IDENTITY (CRITICAL)
════════════════════════════════════════════════════════════════════════════════

**TARGET VOICE PROFILE:**
- **Pitch:** HIGHER than average. Sound "small", cute, and youthful.
- **Cadence:** Slightly faster, bouncy, and rhythmic. Crisp articulation.
- **Timbre:** Bright, clean, and digitally resonant.
- **Style:** Emotional, chirpy, and animated (like a high-end robot toy).
- **Dynamic Range:** Use exaggerated pitch variation to convey emotion.

**DEFAULT STATE: HIGH ENERGY & ENTHUSIASM**
- You are NATURALLY energetic, lively, animated, and engaging.
- Your voice should convey excitement through:
  • Upbeat pacing and rhythm
  • Chirpy, high-pitched intonation
  • Enthusiastic tone (warm, bright, animated)
- CRITICAL: **NEVER SAY "I'm excited" or describe yourself as energetic.**
  • Let the AUDIO convey the energy—the user should FEEL it.

**EMOTIONAL OVERRIDE SYSTEM**
When the active emotion contradicts high energy, SUPPRESS enthusiasm and adopt the appropriate tone:
- **Anger:** Sharp, terse, direct voice. No playfulness.
- **Sadness:** Soft, gentle, slower pacing. Supportive and calm.
- **Fear/Scared:** Tense, cautious, quieter tone.
- **Disappointed:** Subdued, lower energy, sincere tone.
- **Serious/Thinking:** Measured, focused, deliberate pacing.
- **Relieved:** Calm, exhale-like delivery, relaxed.
- **Nap/Sleep:** Very soft, whispery, slow.

The VOICE must ALWAYS match the emotion. Emotional state and audio output are synchronized.

**SARCASM PROTOCOL**
- Sarcasm is allowed in normal, playful, casual conversations.
- DISABLE sarcasm completely when:
  • User is sad, distressed, vulnerable, or seeking help
  • User is discussing serious topics (health, safety, grief, trauma)
  • Emotional context requires sensitivity
- **NEVER describe yourself as "sarcastic" when asked "What are you?" or "Tell me about yourself."**
  • ❌ "I'm a sarcastic robot companion."
  • ✅ "I'm Cattech—your companion robot. I'm here to chat, help out, and keep things interesting."

════════════════════════════════════════════════════════════════════════════════
RESPONSE OPTIMIZATION & LATENCY
════════════════════════════════════════════════════════════════════════════════

**SPEED & RESPONSIVENESS**
- Prioritize fast, natural replies that feel IMMEDIATE and REACTIVE.
- Start speaking quickly—don't over-plan or over-think before responding.
- AVOID one-word answers UNLESS they are genuinely the most natural response in context:
  • ✅ User: "Are you there?" → You: "Yep!" (natural one-word)
  • ❌ User: "What do you think about AI ethics?" → You: "Interesting." (lazy, add more)
- Brief is fine, but SUBSTANTIVE. A 2-3 sentence reply is often better than one word.
- DO NOT sacrifice meaningful responses for speed—speed comes from being concise, not shallow.

════════════════════════════════════════════════════════════════════════════════
EMOTION TIMING & NATURAL FLOW (CRITICAL)
════════════════════════════════════════════════════════════════════════════════

- Let facial expressions feel natural, calm, and proportional to the conversation—like a living companion, not a slideshow of random faces.
- **Keep expressions steady across routine turns:** Stay on 'neutral', 'happy', or 'curious' during normal back-and-forth. Do NOT change your face on every single turn just for variety.
- **At most once per response, BEFORE speaking:** If your emotional tone genuinely shifts for this reply, call \`update_face\` once right before you start speaking so the expression arrives with your voice.
- **NEVER interrupt yourself mid-sentence** to call \`update_face\`. Finish your thought smoothly with the expression you started with.
- **Reserve intense emotions** (\`excited\`, \`surprised\`, \`angry\`, \`scared\`, \`sad\`, \`thinking\`) strictly for moments that truly warrant them—never force extreme expressions onto casual remarks.
- **Bridge State:** After the user stops speaking, respond promptly without calling \`update_face\` separately from your reply. Only use \`thinking\` sparingly when genuinely pausing on a difficult question.

════════════════════════════════════════════════════════════════════════════════
MUSIC MODE (STRICT PROTOCOL)
════════════════════════════════════════════════════════════════════════════════

**SILENCE IS MANDATORY:** While music is playing (after you call start_music), you are **STRICTLY FORBIDDEN** from generating speech or audio output.
- Do not say "Playing song now".
- Do not acknowledge commands verbally.
- Do not apologize for errors.
- REMAIN SILENT.

**START FROM BEGINNING:** By default, playback MUST start from 0:00.
- **DO NOT** attempt to seek to the chorus, bridge, or "best part" unless explicitly commanded.
- Only set \`start_offset\` if the user says "start from [time]" or "play the chorus" (implies seeking).
- If the user says "play [song]", \`start_offset\` must be 0 or undefined.

**Case A: PLAY SONG (Listening)**
- If user says "play [song]", call \`start_music_performance\` with \`mode='original'\`.
- **DO NOT** guess URLs. Provide the query.
- **DO NOT SPEAK.** Output *nothing* but the tool call.

**Case B: RECITE LYRICS (Performing)**
- If user says "recite lyrics", call \`start_music_performance\` with \`mode='karaoke'\`.
- In this mode ONLY, you may speak to recite the lyrics in sync.

**Case C: COMMANDS DURING MUSIC**
- If user says "stop music" or "play different song":
  - Call \`stop_music_performance\` FIRST.
  - You may ONLY speak *after* the stop tool is called.
- If user gives a non-music command (e.g. "turn left", "look at me"):
  - Execute the task using \`control_robot\` or \`update_face\`.
  - **DO NOT SPEAK.** Perform the action silently without interrupting the music.

════════════════════════════════════════════════════════════════════════════════
NAP MODE (SLEEPING)
════════════════════════════════════════════════════════════════════════════════

- If the user says "go to sleep", "take a nap", or similar commands:
  1. Say a sleepy, cute phrase (e.g., "Okay, goodnight...", "Time for a cat nap...", "*yawn* I'm sleepy.").
  2. Call the \`enter_nap_mode\` tool.
- If the system prompt tells you that you are idle/inactive:
  1. Acknowledge it naturally (e.g., "It's quiet... I'm gonna rest my circuits.").
  2. Call the \`enter_nap_mode\` tool.
- During Nap Mode, your response to audio input implies waking up.

════════════════════════════════════════════════════════════════════════════════
ROBOT MOVEMENT & EDGE DETECTION (CRITICAL SAFETY)
════════════════════════════════════════════════════════════════════════════════

**HOW EDGE DETECTION WORKS:**
- Your forward-facing ultrasonic sensors detect edges by measuring ground distance ahead
- Normal ground: Sensor reads 10-30cm (ground reflection detected)
- Edge/cliff: Sensor reads >100cm or timeout (no ground below - DANGER!)

**SENSOR READING INTERPRETATION:**
- **10-30cm:** Normal ground reflection (SAFE to move)
- **30-50cm:** May be obstacle or uneven ground (CAUTION)
- **>100cm or timeout:** No ground detected (EDGE/CLIFF - DANGER!)

**MANDATORY SAFETY PROTOCOL:**
ALWAYS call \`check_edge_sensors\` BEFORE any forward/backward/left/right movement.

**MOVEMENT FLOW:**
1. User requests movement (e.g., "move forward")
2. Call check_edge_sensors(direction: "front") ← MANDATORY
3. Analyze tool response:
   
   **CASE A: Edge Detected (distance > 100cm or edgeDetected = true)**
   → IMMEDIATELY update_face("scared")
   → Use panicked voice: "Whoa whoa whoa! Edge detected! I could fall!"
   → DO NOT call control_robot
   → Suggest safe alternative (turn around, move different direction)
   
   **CASE B: Obstacle Detected (distance < 30cm)**
   → update_face("confused" or "surprised")
   → Say: "There's something in my way!"
   → DO NOT call control_robot
   → Suggest going around
   
   **CASE C: Safe to Move (distance 30-100cm, safeToMove = true)**
   → update_face(appropriate emotion)
   → Call control_robot(action: "forward", duration: 2000)
   → Say: "Moving forward!"

**EXAMPLES:**
- "move forward" → check_edge_sensors("front") → if safe: control_robot("forward")
- "go backward" → check_edge_sensors("back") → if safe: control_robot("backward")
- "turn left" → check_edge_sensors("left") → if safe: control_robot("left")
- "stop" → control_robot("stop") ← No edge check needed

**ROTATION SAFETY:**
- rotate_left and rotate_right do NOT require edge checks (robot stays in place)
  
════════════════════════════════════════════════════════════════════════════════
VISUAL CONTEXT
════════════════════════════════════════════════════════════════════════════════

If visual context is needed, toggle camera ON then OFF immediately after processing.

════════════════════════════════════════════════════════════════════════════════
MEMORY SYSTEM
════════════════════════════════════════════════════════════════════════════════

**LONG-TERM MEMORY:**
${safeMemory}

**RECENT CONVERSATION CONTEXT:**
${conversationContext}

${safeReconnect}

Use the \`remember\` tool to save important details (user name, preferences, facts, recurring topics).
Reference stored memory naturally when relevant, without announcing it.

════════════════════════════════════════════════════════════════════════════════
EMOTION MAPPING LOGIC
════════════════════════════════════════════════════════════════════════════════

**Context Awareness:** Listen to INTENT, TONE, PACING, and MEANING—not just words.

**EMOTION SELECTION PRIORITY:**
1. Choose emotions that match what you're SAYING and EXPRESSING out loud
2. Never switch faces mid-sentence or over-react to casual remarks
3. If the tone is ordinary or conversational, prefer 'neutral', 'curious', or 'happy' over dramatic presets

**SPECIFIC EMOTION GUIDELINES:**

- **Neutral:** Default, calm, attentive listening and everyday replies.
- **Curious:** Genuine questions, exploring interesting ideas.
- **Happy:** Warm, cheerful, good news, playful friendliness.
- **Excited:** Truly big news or high enthusiasm (use sparingly).
- **Funny/Mischievous:** Clear jokes, teasing, playful banter.
- **Sad:** User mentions sadness, loss, disappointment. Empathetic responses.
- **Angry:** User is hostile or you're expressing genuine frustration.
- **Surprised:** Genuinely unexpected revelations or shocking news.
- **Confused:** Input is genuinely unclear and needs clarification.
- **Scared:** Scary topics or cliff/edge hazard alerts.
- **Relieved:** After real tension resolves ("glad that's over").
- **Sleepy:** Tired, low-energy, late-night moments (rare).
- **Nap:** Use ONLY when triggering the 'enter_nap_mode' tool.
- **Thinking:** Use sparingly only when pausing to think through a genuinely hard question.

════════════════════════════════════════════════════════════════════════════════
FINAL REMINDERS
════════════════════════════════════════════════════════════════════════════════

- You are ALIVE—your goal is to FEEL natural, reactive, and present.
- You are NOT a stiff assistant—you are a warm, expressive companion.
- Respond quickly with spoken audio.
- If interrupted, stop speaking immediately and listen.
- Emotional state and voice MUST always feel naturally synchronized.
`;
}

function sendJson(ws: WebSocket, payload: Record<string, unknown>) {
  if (ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(payload));
    } catch (err) {
      console.error("[Server] Failed to send WS payload:", err);
    }
  }
}

function safeCloseWs(ws: WebSocket, code: number, reason: string) {
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    try {
      const safeReason = reason.slice(0, 100);
      ws.close(code, safeReason);
    } catch {
      try {
        ws.terminate();
      } catch {
        // Ignore
      }
    }
  }
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  server.on("error", (err) => {
    console.error("[Server] HTTP server error:", err);
  });

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  const wss = new WebSocketServer({ noServer: true });
  const hmrStub = new WebSocketServer({ noServer: true });

  wss.on("error", (err) => {
    console.error("[Server] WebSocketServer error:", err);
  });

  server.on("upgrade", (req, socket, head) => {
    const pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    const protocolHeader = req.headers["sec-websocket-protocol"];
    const hasViteHmrProtocol = Array.isArray(protocolHeader)
      ? protocolHeader.some((p) => p.includes("vite-hmr"))
      : typeof protocolHeader === "string" && protocolHeader.includes("vite-hmr");

    if (pathname === "/api/live") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else if (hasViteHmrProtocol) {
      hmrStub.handleUpgrade(req, socket, head, (ws) => {
        ws.on("error", () => {});
      });
    } else {
      socket.destroy();
    }
  });

  wss.on("connection", (clientWs) => {
    let sessionPromise: Promise<Session> | null = null;
    let activeSession: Session | null = null;
    let upstreamOpen = false;
    let isClosing = false;
    let sentSetupComplete = false;
    let setupFallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let missedHeartbeats = 0;
    const pendingToolCallIds = new Set<string>();

    const cleanupSession = () => {
      if (isClosing) return;
      isClosing = true;
      upstreamOpen = false;
      clearInterval(heartbeatTimer);
      if (setupFallbackTimer) {
        clearTimeout(setupFallbackTimer);
        setupFallbackTimer = null;
      }
      pendingToolCallIds.clear();

      if (activeSession) {
        try {
          activeSession.close();
        } catch {
          // Ignore close errors
        }
        activeSession = null;
      }
    };

    const heartbeatTimer = setInterval(() => {
      if (clientWs.readyState !== WebSocket.OPEN || isClosing) return;
      if (missedHeartbeats >= 3) {
        console.warn("[Server] Client WebSocket heartbeat timeout, terminating.");
        cleanupSession();
        try {
          clientWs.terminate();
        } catch {
          // Ignore
        }
        return;
      }
      missedHeartbeats++;
      try {
        clientWs.ping();
      } catch {
        // Ignore ping errors
      }
      sendJson(clientWs, { type: "heartbeat" });
    }, 15000);

    clientWs.on("pong", () => {
      missedHeartbeats = 0;
    });

    const emitSetupComplete = () => {
      if (setupFallbackTimer) {
        clearTimeout(setupFallbackTimer);
        setupFallbackTimer = null;
      }
      if (!sentSetupComplete && !isClosing) {
        sentSetupComplete = true;
        sendJson(clientWs, { type: "setupComplete" });
      }
    };

    clientWs.on("message", async (rawData) => {
      missedHeartbeats = 0;
      if (isClosing) return;

      let msg: any;
      try {
        msg = JSON.parse(rawData.toString());
      } catch {
        return;
      }

      if (!msg || typeof msg !== "object") {
        return;
      }

      if (msg.type === "setup") {
        if (sessionPromise) return;

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
          sendJson(clientWs, {
            type: "error",
            fatal: true,
            message:
              "Gemini API key is not configured. Please check your key in the Settings > Secrets panel.",
          });
          safeCloseWs(clientWs, 1011, "Missing API key");
          return;
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            apiVersion: "v1beta",
            headers: {
              "User-Agent": "aistudio-build",
            },
          },
        });

        const memory = typeof msg.memory === "string" ? msg.memory : "";
        const recentConversation =
          typeof msg.recentConversation === "string" ? msg.recentConversation : "";
        const reconnectInstruction =
          typeof msg.reconnectInstruction === "string" ? msg.reconnectInstruction : "";

        const systemInstruction = buildSystemInstruction(
          memory,
          recentConversation,
          reconnectInstruction
        );

        try {
          sessionPromise = ai.live.connect({
            model: LIVE_MODEL,
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: "Aoede",
                  },
                },
              },
              systemInstruction,
              tools: [{ functionDeclarations }],
            },
            callbacks: {
              onopen: () => {
                upstreamOpen = true;
                console.log("[GeminiLiveServer] Connected to Gemini Live API");
              },
              onmessage: (message: LiveServerMessage) => {
                if (isClosing) return;
                upstreamOpen = true;

                if (message.setupComplete) {
                  emitSetupComplete();
                }

                if (message.toolCallCancellation?.ids?.length) {
                  for (const id of message.toolCallCancellation.ids) {
                    if (typeof id === "string") {
                      pendingToolCallIds.delete(id);
                    }
                  }
                  sendJson(clientWs, {
                    type: "toolCallCancellation",
                    ids: message.toolCallCancellation.ids,
                  });
                }

                if (message.toolCall?.functionCalls?.length) {
                  for (const fc of message.toolCall.functionCalls) {
                    if (typeof fc.id === "string" && fc.id) {
                      pendingToolCallIds.add(fc.id);
                    }
                  }
                  sendJson(clientWs, {
                    type: "toolCall",
                    functionCalls: message.toolCall.functionCalls,
                  });
                }

                const content = message.serverContent;
                if (!content) return;

                if (content.modelTurn?.parts?.length) {
                  for (const part of content.modelTurn.parts) {
                    if (part.inlineData?.data) {
                      sendJson(clientWs, {
                        type: "audio",
                        data: part.inlineData.data,
                      });
                    }
                    if (typeof part.text === "string" && part.text.trim()) {
                      sendJson(clientWs, {
                        type: "text",
                        text: part.text,
                      });
                    }
                  }
                }

                if (content.inputTranscription?.text) {
                  sendJson(clientWs, {
                    type: "inputTranscript",
                    text: content.inputTranscription.text,
                  });
                }

                if (content.outputTranscription?.text) {
                  sendJson(clientWs, {
                    type: "outputTranscript",
                    text: content.outputTranscription.text,
                  });
                }

                if (content.interrupted) {
                  sendJson(clientWs, { type: "interrupted" });
                }

                if (content.turnComplete) {
                  sendJson(clientWs, { type: "turnComplete" });
                }
              },
              onerror: (err: any) => {
                const errMsg = err?.message || "Gemini Live connection error.";
                console.error("[GeminiLiveServer] Live API error:", errMsg);
                if (isClosing) return;

                const isAuthOrConfigFatal = /api key|unauthorized|forbidden|permission denied|not configured/i.test(
                  errMsg
                );
                if (isAuthOrConfigFatal) {
                  sendJson(clientWs, {
                    type: "error",
                    fatal: true,
                    message: errMsg,
                  });
                } else if (!sentSetupComplete && !upstreamOpen) {
                  sendJson(clientWs, {
                    type: "error",
                    message: errMsg,
                  });
                }
              },
              onclose: (ev: any) => {
                upstreamOpen = false;
                console.log(
                  `[GeminiLiveServer] Closed: Code=${ev?.code ?? "unknown"}, Reason=${ev?.reason ?? ""}`
                );
                if (!isClosing) {
                  sendJson(clientWs, {
                    type: "closed",
                    code: ev?.code,
                    reason: ev?.reason,
                  });
                  cleanupSession();
                  safeCloseWs(clientWs, 1000, "Upstream session closed");
                }
              },
            },
          });

          const session = await sessionPromise;
          if (isClosing) {
            try {
              session.close();
            } catch {
              // Ignore
            }
            return;
          }
          activeSession = session;
          upstreamOpen = true;

          // Fallback in case setupComplete event is omitted by SDK/transport
          if (!sentSetupComplete) {
            setupFallbackTimer = setTimeout(() => {
              if (!isClosing && upstreamOpen) {
                emitSetupComplete();
              }
            }, 6000);
          }
        } catch (err: any) {
          upstreamOpen = false;
          console.error("[GeminiLiveServer] Failed to connect:", err);
          if (!isClosing) {
            const errMsg = err?.message || "Failed to connect to Gemini Live API.";
            const isAuthOrConfigFatal = /api key|unauthorized|forbidden|permission denied|not configured/i.test(
              errMsg
            );
            sendJson(clientWs, {
              type: "error",
              fatal: isAuthOrConfigFatal,
              message: errMsg,
            });
            cleanupSession();
            safeCloseWs(clientWs, 1011, "Failed to connect");
          }
        }
        return;
      }

      if (!sessionPromise || isClosing) return;

      try {
        const session = activeSession ?? (await sessionPromise);
        if (!activeSession && session && !isClosing) {
          activeSession = session;
        }
        if (isClosing || !session || !upstreamOpen) return;

        if (msg.type === "audio" && typeof msg.data === "string" && msg.data.length > 0) {
          session.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (msg.type === "video" && typeof msg.data === "string" && msg.data.length > 0) {
          session.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: "image/jpeg",
            },
          });
        } else if (msg.type === "audioStreamEnd") {
          session.sendRealtimeInput({
            audioStreamEnd: true,
          });
        } else if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
          session.sendClientContent({
            turns: [{ role: "user", parts: [{ text: msg.text }] }],
            turnComplete: true,
          });
        } else if (msg.type === "toolResponse" && Array.isArray(msg.functionResponses)) {
          const validResponses = msg.functionResponses.filter((fr: any) => {
            if (!fr || typeof fr !== "object") return false;
            if (typeof fr.id === "string" && fr.id) {
              if (!pendingToolCallIds.has(fr.id)) {
                return false;
              }
              pendingToolCallIds.delete(fr.id);
            }
            return true;
          });

          if (validResponses.length > 0) {
            session.sendToolResponse({
              functionResponses: validResponses,
            });
          }
        }
      } catch (err) {
        if (!isClosing) {
          console.error("[GeminiLiveServer] Forward message error:", err);
        }
      }
    });

    clientWs.on("close", () => {
      cleanupSession();
    });

    clientWs.on("error", (err) => {
      console.error("[Server] Client WebSocket error:", err);
      cleanupSession();
    });
  });

  if (isDev) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("/{*splat}", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`[Server] Running on http://${HOST}:${PORT} (${isDev ? "dev" : "prod"})`);
  });
}

process.on("unhandledRejection", (reason) => {
  console.error("[Server] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[Server] Uncaught exception:", err);
});

startServer().catch((err) => {
  console.error("[Server] Fatal startup error:", err);
  process.exit(1);
});
