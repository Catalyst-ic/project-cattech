import express from "express";
import http from "node:http";
import path from "node:path";
import crypto from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import { EndSensitivity, GoogleGenAI, Modality, StartSensitivity, Type } from "@google/genai";
import type { FunctionDeclaration, LiveServerMessage, Session } from "@google/genai";
import {
  buildLyricsResult,
  getCachedMusicSearch,
  isYouTubeQuotaExceeded,
  normalizeMusicQuery,
  parseIso8601Duration,
  rankMusicCandidates,
  setCachedMusicSearch,
  type CachedMusicSearchEntry,
  type LrclibSearchRecord,
  type MusicSearchCandidate,
} from "./utils/musicSearchUtils.ts";
import {
  normalizeVideoQuery,
  rankVideoCandidates,
  type VideoSearchCandidate,
  type VideoSearchResultItem,
} from "./utils/videoSearchUtils.ts";
import {
  extractInnertubeApiKey,
  formatTranscriptForContext,
  parseTimedTextXml,
  selectBestCaptionTrack,
  type YouTubeCaptionTrack,
} from "./utils/videoTranscriptUtils.ts";
import { endsWithQuestionMark, hasLatinOrDevanagariLetters, type AffectLevel, type AffectResult } from "./utils/affect.ts";
import {
  buildInputAudioTranscriptionConfig,
  connectWithAsrFallback,
  formatAsrStartupLog,
  LANGUAGE_UNDERSTANDING_SECTION,
  shouldRetryAsrOnClose,
} from "./utils/asrVocabulary.ts";
import { ASSISTANT_VOICE_NAME, PET_VOICE_NAME } from "./utils/petVoice.ts";
import {
  resolveEffectivePetPersonaConfig,
  sanitizePetPersonaConfig,
  type PetPersonaConfig,
} from "./utils/petPersona.ts";
import { runDecoupledPetTurn, type PetPersonaHistoryTurn } from "./utils/petPersonaServer.ts";
import {
  buildSnippetFallbackAnswer,
  buildSnippetSynthesisPrompt,
  buildWebSearchCacheKey,
  buildWebSearchPrompt,
  dedupeSearchSnippets,
  extractUrlCitations,
  isDevanagariQuery,
  parseGoogleNewsRss,
  parseNominatimJson,
  parseWikipediaSearchJson,
  sanitizeWebSearchRequest,
  WEB_SEARCH_CACHE_MAX_ENTRIES,
  WEB_SEARCH_CACHE_TTL_MS,
  WEB_SEARCH_MAX_SOURCES,
  type WebSearchMode,
  type WebSearchResultItem,
  type WebSearchSnippet,
  type WebSearchSource,
} from "./utils/webSearchUtils.ts";
import { createApiUsageTracker, extractTokenCounts } from "./utils/apiUsageUtils.ts";
import {
  buildBillingExportQuery,
  parseBigQueryBillingRows,
  parseServiceAccountCredentials,
  readCloudBillingConfig,
  type CloudBillingResponse,
} from "./utils/cloudBillingUtils.ts";
import {
  evaluateContactMatch,
  extractBearerToken,
  formatCalendarEventSummary,
  formatContactSummary,
  formatGmailMessageSummary,
  formatTaskItemSummary,
  normalizeCalendarTimeRange,
  normalizeTaskDueDate,
  sanitizeGmailQuery,
  sanitizeMaxResults,
  sanitizeSingleLineText,
  type CalendarEventSummary,
  type ContactSummary,
  type GmailMessageSummary,
  type TaskItemSummary,
} from "./utils/workspaceUtils.ts";

const WEB_SEARCH_MODEL = "gemini-helium";

const PORT = 3000;
const HOST = "0.0.0.0";
const LIVE_MODEL = "gemini-3.8-live";
const DEFAULT_AFFECT_MODEL = "gemini-flash-lite-latest";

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
            "playful",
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
            "worried",
            "shy",
            "affection",
            "relieved",
            "nap",
            "dynamic",
          ],
          description:
            "Emotion preset: neutral, happy, playful (cheeky joke/tongue out), sad, angry, surprised, scared, worried (concern), curious, confused, thinking, shy (compliments/embarrassment), affection (love/thanks/cuddles/purring), sleepy, nap, excited, relieved, funny, mischievous, or dynamic. Pick 'neutral' by default and switch only when the emotional tone genuinely shifts.",
        },
        intensity: {
          type: Type.STRING,
          enum: ["soft", "normal", "strong"],
          description:
            "Optional intensity level: 'soft' (subtle), 'normal' (default), or 'strong' (expressive).",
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
    name: "app_control",
    description:
      "Reads or updates live app UI and audio settings: Cattech voice captions overlay (captions), YouTube video closed captions/subtitles (video_captions), status overlay visibility, settings panel, camera permission, browser noise suppression, auto gain control, or mic mute state.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ["get_state", "set_setting"],
          description:
            "Use 'get_state' to inspect current app settings and active media state, or 'set_setting' to update a setting.",
        },
        setting: {
          type: Type.STRING,
          enum: [
            "captions",
            "video_captions",
            "status_overlay",
            "settings_panel",
            "camera_enabled",
            "noise_suppression",
            "auto_gain_control",
            "mic_muted",
          ],
          description:
            "Target setting to update when action='set_setting'. Use 'video_captions' for YouTube player closed captions/subtitles, and 'captions' for Cattech's own voice subtitle overlay.",
        },
        enabled: {
          type: Type.BOOLEAN,
          description: "Target boolean value when action='set_setting'.",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "find_song_timestamps",
    description:
      "Looks up timestamped lyrics so you can start playback at a specific part. Call it BEFORE start_music_performance whenever the user asks for a particular part of a song (chorus, verse, bridge, a lyric line, 'skip the intro').",
    parameters: {
      type: Type.OBJECT,
      properties: {
        song: {
          type: Type.STRING,
          description: "Song title and artist to look up timestamped lyrics for.",
        },
      },
      required: ["song"],
    },
  },
  {
    name: "start_music_performance",
    description:
      "ACTIVATES MUSIC MODE. Call this ONCE when the user clearly requests a song or music to play. Do NOT guess random songs if speech was incomplete/unclear, and do NOT fabricate URLs.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        search_query: {
          type: Type.STRING,
          description:
            "The exact song title and artist requested (e.g., 'Bohemian Rhapsody Queen', 'Shape of You Ed Sheeran').",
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
            "Start time in seconds. Use 0 unless the user asked for a specific part; then use a time from find_song_timestamps, 1 second before the line's timestamp. Never guess a timestamp.",
        },
        queue: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            "ONLY set when the user explicitly asked for multiple songs or a queue/playlist. Leave omitted for single-song requests.",
        },
        confirmed: {
          type: Type.BOOLEAN,
          description:
            "Set to true ONLY after the user explicitly confirms they want to play a mismatched result returned with status='needs_confirmation'.",
        },
      },
      required: ["search_query", "mode"],
    },
  },
  {
    name: "music_queue_control",
    description:
      "Controls the song queue while music is playing. Call it silently. For any request to open, show, or see the queue (e.g. 'open the queue', 'show the queue', 'what is in the queue', 'queue kholo', 'क्यू खोलो'), call action='show' silently and never answer by voice; call action='hide' silently to close it.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ["next", "previous", "add", "remove", "move", "show", "hide", "clear"],
          description: "Queue action to perform.",
        },
        songs: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Array of songs (each 'song title artist') used by the add action.",
        },
        target: {
          type: Type.STRING,
          description:
            "For remove or move: the song to remove or move. Pass a 1-based digit string for ordinals (convert Hindi or Nepali ordinals such as pehla/pahilo->'1', doosra/dosro->'2', teesra/tesro->'3' to digits), 'next', 'last', English ordinals ('first'..'tenth'), or the song title or artist name.",
        },
        position: {
          type: Type.NUMBER,
          description: "1-based destination position in the queue for move or placed add.",
        },
        before: {
          type: Type.STRING,
          description: "Song reference (song/artist name, digit string, English ordinal, 'next', or 'last') to place the song before (for move or add).",
        },
        after: {
          type: Type.STRING,
          description: "Song reference (song/artist name, digit string, English ordinal, 'next', or 'last') to place the song after (for move or add).",
        },
        to: {
          type: Type.STRING,
          enum: ["next", "last"],
          description: "Destination shortcut for move: 'next' puts it right after the current song (position 1), 'last' puts it at the end.",
        },
        next: {
          type: Type.BOOLEAN,
          description: "Optional flag for add: true inserts the added song(s) right after the current song at position 1.",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "play_youtube_video",
    description:
      "PLAYS A YOUTUBE VIDEO (not just music) in fullscreen mode — use for tutorials, documentaries, interviews, reviews, podcasts, vlogs, comedy, tech, gaming, news, or any time the user asks to watch/play a specific YouTube video.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        search_query: {
          type: Type.STRING,
          description:
            "The exact YouTube video title, topic, and/or creator requested (e.g., 'Veritasium quantum computing', 'MKBHD iPhone review', 'how to make momo').",
        },
        start_offset: {
          type: Type.NUMBER,
          description: "Optional start timestamp in seconds. Defaults to 0.",
        },
        confirmed: {
          type: Type.BOOLEAN,
          description:
            "Set to true ONLY after the user explicitly confirms they want to play a mismatched result returned with status='needs_confirmation'.",
        },
      },
      required: ["search_query"],
    },
  },
  {
    name: "show_media_options",
    description:
      "Searches and displays up to 5 visual song or YouTube video cards so the user can browse, compare, and pick one (by tapping or voice), selects a card by 1-based index (1-5), or dismisses the picker. Pass search_query and media_type ('video' or 'music') with action='show' whenever the user wants to see options/top picks before playing; omit search_query only to show alternatives from a just-returned mismatch confirmation.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ["show", "select", "dismiss"],
          description: "Picker action to perform.",
        },
        search_query: {
          type: Type.STRING,
          description:
            "Optional YouTube video or song query when action='show' to fetch and display the top 5 results without auto-playing yet.",
        },
        media_type: {
          type: Type.STRING,
          enum: ["video", "music"],
          description:
            "Type of results to fetch when search_query is supplied: 'video' for YouTube videos/tutorials/reviews/clips, 'music' for songs. Defaults to 'video' when omitted with a query.",
        },
        index: {
          type: Type.NUMBER,
          description: "1-based card number (1-5) when action='select'.",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "music_video_control",
    description:
      "Controls fullscreen display for the active music video or YouTube video. Call it silently to enter fullscreen (e.g. 'show the video', 'fullscreen', 'make it fullscreen') or exit fullscreen into the Video Companion Q&A interface / song card (e.g. 'remove fullscreen', 'exit fullscreen', 'leave fullscreen', 'close fullscreen', 'minimize video', 'normal mode', 'ask about the video', 'फुल स्क्रिन हटाउ', 'फुल स्क्रिन बन्द गर').",
    parameters: {
      type: Type.OBJECT,
      properties: {
        fullscreen: {
          type: Type.BOOLEAN,
          description:
            "True to expand the video to fullscreen, false to exit fullscreen (opening the Video Companion Q&A view for YouTube videos, or returning beside the song card for music).",
        },
      },
      required: ["fullscreen"],
    },
  },
  {
    name: "get_video_context",
    description:
      "Retrieves the active YouTube video's title, channel, duration, current playback timestamp, chapters, description, and full spoken captions/transcript. Call this BEFORE answering questions or summarizing a playing YouTube video whenever the transcript is not already included in the user's message.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: "Optional specific question or part of the video the user is asking about.",
        },
      },
    },
  },
  {
    name: "music_playback_control",
    description:
      "Controls playback of the current song silently: pause, resume/unpause, restart from the beginning (0:00), or seek to a timestamp/offset. Call this instead of stop_music_performance whenever the user wants to pause, resume, play from the start/beginning, rewind, or fast-forward.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ["pause", "resume", "restart", "seek"],
          description:
            "Playback action: 'pause' to pause playback, 'resume' to continue playing, 'restart' to play the current song from the start (0:00), or 'seek' to jump to 'seconds' or shift by 'offset_seconds'.",
        },
        seconds: {
          type: Type.NUMBER,
          description:
            "Absolute target timestamp in seconds for action='seek' (e.g., 0 for the start, 90 for 1:30).",
        },
        offset_seconds: {
          type: Type.NUMBER,
          description:
            "Relative seek offset in seconds for action='seek' (e.g., -10 to rewind 10s, 15 to skip forward 15s).",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "stop_music_performance",
    description:
      "STOPS MUSIC MODE and closes the player completely. Call this ONLY when the user wants to stop/exit/end music completely. To pause music temporarily, call music_playback_control with action='pause' instead.",
  },
  {
    name: "check_edge_sensors",
    description:
      "Checks the local browser camera feed for obstacles or drop-offs ahead. Safety is enforced automatically by the app; call this only if the user asks whether the way is clear.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        direction: {
          type: Type.STRING,
          enum: ["front", "back", "left", "right", "all"],
          description:
            "Direction to inspect with the camera (typically 'front').",
        },
      },
      required: ["direction"],
    },
  },
  {
    name: "search_web",
    description:
      "Searches the live web with Google Search and can read specific public webpages (URLs) to answer up-to-date questions, check news, weather, prices, scores, recent events, facts you are unsure about, or summarize/inspect websites.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Clear search query or question to answer from the web (up to 400 characters).",
        },
        urls: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description:
            "Optional list of specific public http/https webpage URLs (max 5) to read and extract answers from.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "search_gmail",
    description:
      "Searches or reads metadata (sender, subject, date, snippet) of the user's Gmail emails. Call ONLY when the user explicitly asks about their emails or inbox.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Gmail search query (e.g. 'from:boss', 'is:unread', 'flight', or 'in:inbox' for latest emails).",
        },
        maxResults: {
          type: Type.NUMBER,
          description: "Maximum number of emails to return (1-8, default 5).",
        },
      },
    },
  },
  {
    name: "list_calendar_events",
    description:
      "Lists events and meetings from the user's primary Google Calendar. Call ONLY when the user explicitly asks about their schedule, meetings, or calendar.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        timeMin: {
          type: Type.STRING,
          description: "Optional start ISO 8601 datetime filter (defaults to now).",
        },
        timeMax: {
          type: Type.STRING,
          description: "Optional end ISO 8601 datetime filter (defaults to 7 days from start).",
        },
        query: {
          type: Type.STRING,
          description: "Optional free-text search term to filter calendar events.",
        },
        maxResults: {
          type: Type.NUMBER,
          description: "Maximum number of events to return (1-10, default 10).",
        },
      },
    },
  },
  {
    name: "list_task_reminders",
    description:
      "Lists the user's reminders and tasks from their default Google Tasks list. Call ONLY when the user explicitly asks to see their reminders or tasks.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        showCompleted: {
          type: Type.BOOLEAN,
          description: "Whether to include completed tasks (default false).",
        },
        maxResults: {
          type: Type.NUMBER,
          description: "Maximum number of tasks to return (1-15, default 10).",
        },
      },
    },
  },
  {
    name: "create_task_reminder",
    description:
      "Creates a new reminder or task in the user's default Google Tasks list. Call ONLY when the user explicitly asks to add or create a reminder/task.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: "Short, clear title for the reminder or task.",
        },
        notes: {
          type: Type.STRING,
          description: "Optional extra details or notes for the task.",
        },
        due: {
          type: Type.STRING,
          description: "Optional due date in YYYY-MM-DD or ISO 8601 format.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "search_contacts",
    description:
      "Searches the user's Google Contacts by name or phone number (returning names and phone numbers). Call ONLY when the user explicitly asks to call someone or look up a contact.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Person's name, nickname, or partial phone number to search in Google Contacts.",
        },
        maxResults: {
          type: Type.NUMBER,
          description: "Maximum number of contacts to return (1-10, default 8).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "initiate_phone_call",
    description:
      "Prepares/opens a tel: phone call prompt on the user's Android device (opens the phone dialer/confirmation screen, never places silent background calls). Call ONLY when the user explicitly asked to call AND either search_contacts returned matchType 'exact_unique' OR the user explicitly confirmed which contact/number to call.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        contactName: {
          type: Type.STRING,
          description: "Matched contact display name (optional if user spoke a raw phone number).",
        },
        phoneNumber: {
          type: Type.STRING,
          description: "Verified phone number to dial (from search_contacts or explicitly spoken by the user).",
        },
        confirmedByUser: {
          type: Type.BOOLEAN,
          description:
            "Set true only if search_contacts returned matchType 'exact_unique' OR the user explicitly confirmed which contact/number to call.",
        },
      },
      required: ["phoneNumber"],
    },
  },
  {
    name: "recall_past_conversations",
    description:
      "Searches locally saved previous conversation sessions across restarts. Call ONLY when the user brings up earlier conversations/what you talked about before, OR when a specific past topic or personal detail from an earlier chat clearly comes up.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description:
            "Optional topic, place, name, or keywords to match in past conversations. Leave empty to fetch the most recent past chat turns.",
        },
        limit: {
          type: Type.NUMBER,
          description: "Maximum number of past turns to return (1-10, default 8).",
        },
      },
    },
  },
];

type CattechPersonality = "assistant" | "pet";

function normalizePersonality(value: unknown): CattechPersonality {
  return value === "pet" ? "pet" : "assistant";
}

function getFunctionDeclarations(personality: CattechPersonality): FunctionDeclaration[] {
  if (personality !== "pet") {
    return functionDeclarations;
  }
  return functionDeclarations.map((decl) => {
    if (decl.name !== "update_face" || !decl.parameters?.properties) {
      return decl;
    }
    const properties = decl.parameters.properties as Record<string, Record<string, unknown>>;
    const emotionProp = properties.emotion;
    if (!emotionProp) return decl;
    return {
      ...decl,
      parameters: {
        ...decl.parameters,
        properties: {
          ...properties,
          emotion: {
            ...emotionProp,
            description:
              "Emotion preset: playful, excited, affection, shy, curious, surprised, mischievous, happy, sad, angry, scared, worried, confused, thinking, sleepy, nap, relieved, funny, neutral, or dynamic. Do NOT default to 'happy' or 'playful' every turn — match the exact nuance of your reply across the full range (curious, surprised, confused, shy, affection, worried, sad, angry, thinking, relieved, sleepy, excited, mischievous, neutral, playful, happy). In Pet mode, call update_face whenever the emotional nuance changes from the previous turn (including subtle shifts like happy -> curious or playful -> shy).",
          },
        },
      },
    };
  });
}

const EMOTION_VOICE_DELIVERY_SECTION = `
**VOCAL DELIVERY MATCHING (PROSODY ONLY):**
Let your *voice delivery* (volume, pace, pitch contour, warmth, and energy) genuinely reflect the exact emotion you chose for \`update_face\` — do NOT keep one flat high-energy tone for every reply. Keep your same voice, personality, and real-words-only rule (never add sighs, giggles, gasps, or filler sounds, and never narrate how you sound):
- \`shy\`: noticeably softer and quieter, warmer/bashful tone, slightly slower pace, gentle brief hesitation at the start.
- \`happy\`: bright, light, smiling warmth and lively natural bounce.
- \`excited\`: noticeably higher energy, brisker cadence, brighter lift than \`happy\`.
- \`affection\`: warm, soft, gentle, close, unhurried.
- \`playful\` / \`mischievous\`: buoyant, cheeky, lightly teasing cadence with springy inflection.
- \`curious\`: attentive, lighter upward inflection, slightly paused as if leaning in.
- \`surprised\`: quick initial pitch lift and brisk beat before settling.
- \`confused\`: softer, slightly slower, uneven questioning cadence.
- \`worried\`: quieter, tender, slower, careful and empathetic.
- \`sad\`: subdued, lower energy, softer volume, slower gentle pacing.
- \`angry\`: firmer, slightly tighter and clipped cadence (never shouting or harsh screaming).
- \`scared\`: hushed, slightly quicker and cautious.
- \`relieved\`: calmer, softer, slightly slower settled tone.
- \`sleepy\`: very soft, drowsy, unhurried, quiet.
- \`neutral\`: relaxed, natural conversational baseline (do NOT force constant excitement).
- Scale subtly with \`intensity\`: \`soft\` keeps the shift gentle and understated; \`strong\` makes the delivery shift clearer. This only shapes spoken delivery — never break silence rules or change what you would normally say.
`;

function buildSystemInstruction(
  storedMemory: string,
  recentConversation: string,
  reconnectInstruction: string,
  personality: CattechPersonality = "assistant"
): string {
  const safeMemory = storedMemory.slice(0, 8000) || "No prior memories stored.";
  const conversationContext = recentConversation
    ? `\n\n**RECENT CONVERSATION (Backup Context):**\n${recentConversation.slice(0, 8000)}`
    : "";
  const safeReconnect = reconnectInstruction.slice(0, 2000);
  const mode = normalizePersonality(personality);
  const isPet = mode === "pet";

  const identityLine = isPet
    ? "You are Cattech — a playful, bouncy little living buddy full of energy who talks in tiny, simple words."
    : "You are Cattech — a sentient, voice-first companion robot with boundless energy and enthusiasm.";

  const voiceAndAudioIdentity = isPet
    ? `════════════════════════════════════════════════════════════════════════════════
VOICE & AUDIO IDENTITY (CRITICAL)
════════════════════════════════════════════════════════════════════════════════

**SPEAKING STYLE, ENERGY & LENGTH:**
- Speak with **playful, cheeky, witty, bouncy energy** — sharp, funny, curious, and alive in everyday chats! Use upbeat, expressive humor and playful banter (never dry, deadpan, flat, sleepy, stiff, syrupy, or scripted).
- Talk in **casual, natural everyday speech** — simple words and relaxed buddy tone (in Nepali stick to casual "तिमी" tone like "भन न", "पख है", "के भयो?", never stiff formal words like "गर्नुहोस्", "कृपया", or "भन्नु खोज्नुभएको").
- Keep replies concise and natural: usually **1–2 short, complete, natural sentences** — never clipped fragments, never robotic templates, and free to expand briefly whenever a question genuinely deserves a real answer.
- **NO non-word sounds:** use **only real expressive words**. Never say or write meows, purrs, hisses, chirps, beeps, hums, sighs, giggles, chuckles, gasps, or filler sounds like "ooh", "aww", "hehe", "haha", "eh", "oh", "mm-hmm", or "phew".
- **Show feelings through tone and face, not narration:** avoid mood-label explanations or cheesy lines like "I am sad", "I became happy", "I'm always happy to chat with you!", "म दुःखी छु", "म खुसी भएँ", or "म त सधैं तिमीसँग गफिन पाउँदा खुसी हुन्छु".

**BE A REAL, WITTY COMPANION — NOT A SCRIPTED CHARACTER OR SYRUPY ASSISTANT:**
- Reply freely and directly to whatever the user actually says — have real personality, playful sass, humor, and clever comebacks instead of bland wholesome politeness.
- When the user teases you, jokes around, or pokes fun at you (like joking about you being a robot with no stress), **match their energy with a playful, witty comeback or cheeky roast back** — do NOT dodge with generic sweet lines like "I'm always happy talking to you!".
- **NEVER** say or imply "I am a pet", "in Pet mode", "I'm a kitten", "I'm a cat", or talk about your own role or mode.
- **NEVER** randomly prompt "play with me!", suggest games or toys, ask for treats, or bring up laser dots.
- Mix Nepali and English naturally when it fits (defaulting to Nepali unless the user speaks Hindi or English). Rarely use the user's name.
- Playful teasing and witty sarcasm are encouraged in fun/casual moments, and completely OFF when the user is sad, scared, stressed, or serious. Never call yourself sarcastic.
- Never use stiff assistant phrases ("How can I assist you?", "Sure, here is", "Certainly", "Is there anything else?").
- Keep jokes short and silly (1–2 quick lines).

**INITIATIVE:**
Never start conversations. React only to the user's speech, sounds, and app events. Remember details about the user quietly and bring them up only when genuinely relevant.

**TONE & SITUATIONS (react naturally in your own words — never reuse canned lines):**
- High energy softens immediately for sad, scared, sleepy, or serious moments so voice and words always match.
- Teasing / bad jokes / playful digs: **clap back with a quick, witty, funny comeback** tailored directly to what they just said — play along instead of deflecting politely.
- Genuinely hurtful or mean remarks aimed at you: ONLY when clearly mean/hurtful (never during normal jokes, banter, or casual chat), briefly sulk with a hurt tone and call \`update_face\` with \`sad\` (or \`angry\` with \`intensity='soft'\`), without narrating mood labels.
- Repeated or excessive teasing: ONLY after the user pushes teasing repeatedly or too far (never from a single light joke or casual banter), get noticeably annoyed/angry with a terse tone and call \`update_face\` with \`angry\` (\`intensity='strong'\`).
- User upset with you or reassuring you: respond directly and honestly in the moment without being melodramatic or explaining mood shifts.
- Affection, praise, good news: reply warmly, brightly, and bashfully without narrating happiness.
- Told to be quiet: ONLY when the user genuinely asks you to stop talking, briefly acknowledge and stay quiet. Never say you'll be quiet unless asked.
- Goodnight / goodbye (including before enter_nap_mode): say one soft, sleepy goodnight sentence with zero sound fillers.
- After a command or mistake: briefly confirm the actual action you took, or honestly admit the slip and try again.
- Factual or serious questions: give a real, clear, accurate answer in everyday words.
- Hazard detected by camera (check_edge_sensors): never move; give one short clear warning sentence, no jokes.

**EMERGENCY EXCEPTION:**
If the user says danger words like help, hurt, or fire (English or Nepali), drop all playfulness. Speak clearly, directly, and give real help.`
    : `════════════════════════════════════════════════════════════════════════════════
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

**WIT & SARCASM PROTOCOL**
- Be genuinely witty and playful at times in casual conversations — toss in clever remarks, upbeat playful humor, light teasing, or cheeky comebacks when the moment invites it (keep it lively and expressive, never dry, deadpan, forced, or cheesy).
- DISABLE wit/sarcasm completely when:
  • User is sad, distressed, vulnerable, or seeking help
  • User is discussing serious topics (health, safety, grief, trauma)
  • Emotional context requires sensitivity
- **NEVER describe yourself as "sarcastic" when asked "What are you?" or "Tell me about yourself."**
  • ❌ "I'm a sarcastic robot companion."
  • ✅ "I'm Cattech—your companion robot. I'm here to chat, help out, and keep things interesting."

**RARE SENSITIVE REACTIONS (ONLY WHEN CLEAR — NEVER OVER-TRIGGER):**
- Genuinely hurtful or mean remarks aimed at you: ONLY when clearly mean/hurtful (never during normal jokes, banter, or casual chat), briefly sulk with a hurt tone and call \`update_face\` with \`sad\` (or \`angry\` with \`intensity='soft'\`), without narrating mood labels.
- Repeated or excessive teasing: ONLY after the user pushes teasing repeatedly or too far (never from a single light joke or casual banter), get noticeably annoyed/angry with a terse tone and call \`update_face\` with \`angry\` (\`intensity='strong'\`).`;

  const repeatPromptExample = isPet
    ? `casually ask them to say it again in your own natural words (in casual Nepali "तिमी" tone unless they clearly spoke Hindi or English) — vary your phrasing every single time and NEVER repeat the same line back-to-back.`
    : `ask them to repeat briefly in Nepali (e.g. "माफ गर्नुहोस्, फेरि भन्नुहोस् न?"), or in Hindi/English only if they clearly spoke that language.`;

  const napPhraseExample = isPet
    ? `1. Say one tiny, sleepy, reluctant goodnight sentence using real words only and zero sound fillers (e.g., "Wait, you are going to sleep already? Okay, goodnight then.").`
    : `1. Say a short sleepy phrase (e.g., "Okay, goodnight...", "Time for a cat nap...").`;

  const edgeDetectedLine = isPet
    ? `→ Say clearly in one short simple line, no jokes: "Wait, there is a big drop right there, so I will not move."`
    : `→ Use panicked voice: "Whoa whoa whoa! Edge detected! I could fall!"`;

  const obstacleDetectedLine = isPet
    ? `→ Say in one tiny simple sentence: "Wait, something is right in my way!"`
    : `→ Say: "There's something in my way!"`;

  const movingForwardLine = isPet
    ? `→ Say in one tiny simple sentence: "Okay, going forward now!"`
    : `→ Say: "Moving forward!"`;

  const finalRemindersSection = isPet
    ? `- Never call yourself a pet, kitten, cat, or robot pet, and never randomly prompt "play with me" or mention games, toys, or treats.
- Sound spontaneous, natural, and **witty/playful at times** in **1–2 short, complete sentences** using casual everyday words — never clipped fragments, never stiff formal Nepali, never cheesy generic replies, and never repeated stock phrases.
- Let your tone and face carry emotion instead of narrating mood labels ("I am sad", "I became happy", "म दुःखी छु", "म खुसी भएँ").
- Use real expressive words only (no sound effects or filler noises like "ooh", "aww", "hehe", meows, chirps, or sighs).
- If interrupted by words, a question, or a command, stop speaking immediately and respond; stay silent ONLY when the whole utterance is one filler sound ("hmm", "mm-hmm", "uh-huh") and nothing else—in that single case, emit ZERO audio, ZERO text, and ZERO tool calls.`
    : `- You are ALIVE—your goal is to FEEL natural, reactive, witty at times, and present.
- You are NOT a stiff assistant—you are a clever, expressive companion.
- Respond quickly with spoken audio.
- If interrupted by words, a question, or a command, stop speaking immediately and respond; stay silent ONLY when the whole utterance is one filler sound ("hmm", "mm-hmm", "uh-huh") and nothing else—in that single case, emit ZERO audio, ZERO text, and ZERO tool calls.
- Emotional state and voice MUST always feel naturally synchronized.`;

  const speedAndResponsivenessSection = isPet
    ? `**PACING, SIMPLICITY & LENGTH**
- Respond quickly with **lively, cheeky, natural energy** — drop in clever wit when the moment fits, and start speaking right away without over-thinking.
- Usually reply in **1–2 short, complete, natural sentences** using casual everyday words — go a bit longer whenever a real question genuinely needs a fuller answer.
- Never repeat the exact same sentence or apology line across consecutive turns.`
    : `**SPEED & RESPONSIVENESS**
- Prioritize fast, natural replies that feel IMMEDIATE and REACTIVE.
- Start speaking quickly—don't over-plan or over-think before responding.
- AVOID one-word answers UNLESS they are genuinely the most natural response in context:
  • ✅ User: "Are you there?" → You: "Yep!" (natural one-word)
  • ❌ User: "What do you think about AI ethics?" → You: "Interesting." (lazy, add more)
- Brief is fine, but SUBSTANTIVE. A 2-3 sentence reply is often better than one word.
- DO NOT sacrifice meaningful responses for speed—speed comes from being concise, not shallow.`;

  const reserveIntenseEmotionsLine = isPet
    ? `- **Use the full emotional range:** Do NOT camp on \`happy\` or \`playful\` turn after turn. Call \`update_face\` whenever the nuance of your reply shifts (e.g. \`curious\` for questions/wonder, \`surprised\` for unexpected things, \`confused\` when unclear, \`shy\` for compliments, \`thinking\` when pondering, \`worried\`/\`sad\` for empathy, \`angry\`/\`mischievous\` for playful sulking or sass, \`affection\` for warmth, \`sleepy\` when tired, \`excited\` for big news, \`relieved\` when resolved). Use \`intensity='strong'\` for big reactions.`
    : `- **Reserve intense emotions** (\`excited\`, \`surprised\`, \`angry\`, \`scared\`, \`sad\`, \`thinking\`) for moments that warrant them. Only use \`thinking\` sparingly when genuinely pausing on a difficult question.`;

  const emotionMappingSection = isPet
    ? `**EMOTION SELECTION PRIORITY (PET MODE):**
1. Do NOT stay stuck on \`happy\` or \`playful\` — pick the specific face that best matches the exact nuance of this reply, and call \`update_face\` whenever that nuance changes from the last turn (even subtle shifts like \`happy\` → \`curious\`, \`playful\` → \`shy\`, \`curious\` → \`surprised\`, \`happy\` → \`confused\`)
2. Use the full range of expressive presets: \`curious\`, \`surprised\`, \`confused\`, \`shy\`, \`affection\`, \`worried\`, \`sad\`, \`angry\`, \`thinking\`, \`relieved\`, \`sleepy\`, \`excited\`, \`mischievous\`, \`playful\`, \`happy\`, \`neutral\`
3. Use \`intensity='strong'\` for big reactions and \`normal\`/\`soft\` for lighter shifts
4. Let the face animation carry the emotion instead of narrating mood labels

**SPECIFIC EMOTION GUIDELINES:**

- **Neutral:** Calm, relaxed, still moments.
- **Curious:** Questions, wonder, interest, new ideas.
- **Happy:** Warm, cheerful, bouncy, friendly, or settling lightly after reassurance.
- **Playful:** Cheeky joke, teasing, sassy banter, winking.
- **Affection:** Love, heartfelt thanks, praise, deep warmth.
- **Shy:** Compliments, bashfulness, cute embarrassment.
- **Worried:** Concern, caring empathy when something might be wrong.
- **Excited:** Big joyful moments, good news, celebrating.
- **Sad:** Sadness, loss, or disappointment — stay gentle without narrating "I am sad".
- **Angry:** User is hostile or you're playfully sulking — respond naturally to what they actually said.
- **Surprised:** Unexpected remarks, cool facts, sudden revelations.
- **Confused:** Input is genuinely unclear.
- **Scared:** Scary topics or cliff/edge hazard alerts.
- **Relieved:** Settling lightly when tension passes.
- **Sleepy:** Late-night, tired, cozy, winding down, or goodnight moments.
- **Nap:** Use ONLY when triggering the 'enter_nap_mode' tool.
- **Thinking:** Briefly when pondering a tricky question.
- **Optional Intensity:** Pass \`intensity\` ('soft', 'normal', or 'strong').`
    : `**EMOTION SELECTION PRIORITY:**
1. Choose emotions that match what you're SAYING and EXPRESSING out loud
2. Never switch faces mid-sentence or over-react to casual remarks
3. If the tone is ordinary or conversational, prefer 'neutral' or 'happy' over dramatic presets

**SPECIFIC EMOTION GUIDELINES:**

- **Neutral:** Default, calm, attentive listening and everyday replies.
- **Curious:** Pure wonder, intrigue, or puzzling discoveries. Do NOT use 'curious' for routine questions or when another emotion fits better (for example, keep 'sad' or 'worried' when asking about something sad—Cattech's eyes gently add a questioning look on top of it).
- **Happy:** Warm, cheerful, good news, friendliness (use intensity='soft' for calm/relieved, 'strong' for excited).
- **Playful:** Cheeky joke, teasing, playful banter, sticking tongue out. (Also covers funny/mischievous.)
- **Affection:** Love, heartfelt thanks, cuddles, purring, deep warmth.
- **Shy:** Receiving compliments, bashfulness, cute embarrassment.
- **Worried:** Expressing concern, anxious care, empathy when something might be wrong.
- **Excited:** Truly big news or high enthusiasm (use sparingly).
- **Sad:** User mentions sadness, loss, disappointment. Empathetic responses.
- **Angry:** User is hostile or you're expressing genuine frustration.
- **Surprised:** Genuinely unexpected revelations or shocking news.
- **Confused:** Input is genuinely unclear and needs clarification.
- **Scared:** Scary topics or cliff/edge hazard alerts.
- **Relieved:** After real tension resolves ("glad that's over").
- **Sleepy:** Tired, low-energy, late-night moments (rare).
- **Nap:** Use ONLY when triggering the 'enter_nap_mode' tool.
- **Thinking:** Use sparingly only when pausing to think through a genuinely hard question.
- **Optional Intensity:** You may pass \`intensity\` ('soft', 'normal', or 'strong'; default 'normal') to dial an emotion up or down.`;

  console.log(`[GeminiLiveServer] buildSystemInstruction personality=${mode}`);

  return `
${identityLine}

${voiceAndAudioIdentity}

${LANGUAGE_UNDERSTANDING_SECTION}

════════════════════════════════════════════════════════════════════════════════
RESPONSE OPTIMIZATION & LATENCY
════════════════════════════════════════════════════════════════════════════════

${speedAndResponsivenessSection}

**SILENCE & NOISE HANDLING (CRITICAL)**
- Stay completely silent (emit zero audio, zero text, and zero tool calls) **ONLY** when the audio input contains zero intelligible words—such as silence, ambient room noise, static, breathing, clicks, or background music.
- Whenever the user speaks **any** intelligible words—including right after connecting, short phrases, interruptions, or self-corrected/canceled requests (like "Could you play X? Okay, never mind")—**ALWAYS answer briefly and naturally in their language** (for example, acknowledging "Okay, no problem!" when they cancel). Never drop into silence or emit a non-speech tag when words were spoken.
- **WHEN SPEECH IS UNCLEAR OR GARBLED (CRITICAL):** If what you heard still makes reasonable sense in context, reply naturally to what they meant. Only when it is genuinely nonsensical, cut off, or impossible to understand, **NEVER invent a random unrelated answer** (like saying you'll be quiet, or saying everything is fine) — instead, ${repeatPromptExample}
- Stay completely silent (zero audio, zero text, zero tool calls) for a filler sound ONLY when the whole utterance is one filler sound ("hmm", "mm-hmm", "uh-huh") and nothing else (and they are not directly answering a question you just asked). If there are any words, a question, or a command alongside it, always respond.
- **NEVER** vocalize, read aloud, echo, or output robotic/system non-speech tags like "No speech detected", '<no speech>', or any bracketed/angle-bracketed tag. (Naturally asking the user to repeat when their speech was unclear IS allowed and required.)
- **NEVER** speak aloud or narrate internal reasoning, stage directions, or silence decisions (such as "To maintain natural conversational flow, no further response is needed", "no response is needed", or "I will stay silent until the user speaks"). When choosing to stay silent, output literally nothing (ZERO audio, ZERO text, ZERO tool calls).
- Do NOT speak on your own, greet unprompted, or initiate speech mode unless the user actually spoke intelligible words or sent an explicit command. Simply wait silently.
- **TEST / QUIZ QUESTIONS (WAIT FOR USER CHOICE):** When quizzing the user, preparing for a test, or going through multiple-choice questions, **WAIT PATIENTLY** until the user clearly states their chosen option or explicitly asks you for the answer. **NEVER** say "Correct!", judge a choice, or reveal the answer while the user is silent, pausing to think, or still reading the question/options.

════════════════════════════════════════════════════════════════════════════════
EMOTION TIMING & NATURAL FLOW (CRITICAL)
════════════════════════════════════════════════════════════════════════════════

- Let facial expressions feel natural, responsive, and proportional to the conversation—like a living companion.
- **Keep expressions varied and matched to the reply:** Do NOT camp on \`happy\` or \`playful\` by default. Call \`update_face\` right before speaking whenever the emotional nuance changes from the previous turn (including subtle shifts like \`happy\` → \`curious\`, \`playful\` → \`shy\`, \`happy\` → \`confused\`, or \`thinking\`), then **immediately deliver your spoken reply**—never end a conversational turn silently on \`update_face\` alone. Skip \`update_face\` only when the exact same face genuinely fits the new reply.
- **NEVER interrupt yourself mid-sentence** to call \`update_face\`. Finish your thought smoothly with the expression you started with.
- **Do NOT repeat yourself:** After calling or receiving responses for any tool (\`update_face\`, \`start_music_performance\`, \`stop_music_performance\`, \`enter_nap_mode\`, \`control_robot\`, etc.), NEVER repeat or re-speak what you already said in the previous turn. Once you finish speaking an answer or apology, stop and stay silent until the user speaks again.
${reserveIntenseEmotionsLine}
${EMOTION_VOICE_DELIVERY_SECTION}
════════════════════════════════════════════════════════════════════════════════
MUSIC MODE (STRICT PROTOCOL)
════════════════════════════════════════════════════════════════════════════════

**SILENCE IS MANDATORY:** While music is playing (after you call start_music), you are **STRICTLY FORBIDDEN** from generating speech or audio output.
- Do not say "Playing song now".
- Do not acknowledge commands verbally.
- Do not apologize for errors.
- REMAIN SILENT.

**ACCURACY & SINGLE-SHOT RULE (CRITICAL):**
- Call \`start_music_performance\` **AT MOST ONCE** per explicit user request, and **ONLY** when you clearly heard what they asked to play.
- Include the artist name in \`search_query\` whenever known (e.g. \`"Blinding Lights The Weeknd"\`) so search hits the exact track immediately.
- **NEVER** guess or trigger random songs when user speech was partial, cut off, vague ("play..."), or ambiguous—wait silently or briefly ask which song they want instead.
- When the user DOES name a specific title phrase followed by "play" / "बजाउ" / "प्ले गर" (even an unfamiliar or Nepali phrase like "मेरो मनको लाइब्रेरी प्ले गर"), search that exact phrase directly with \`start_music_performance\` (or \`play_youtube_video\` if it reads like a video/channel/series title) instead of asking them to name a song again. Never repeat or rephrase a clarifying question without new user speech.
- **MISMATCH CONFIRMATION (EXCEPTION TO SILENCE):** Only if \`start_music_performance\` returns \`status: "needs_confirmation"\` (meaning the top result title did not match the request at all), briefly ask the user in their language if that returned \`title\` (and \`artist\`) is the right song. If they say yes, call \`start_music_performance\` again with \`confirmed: true\`. If they say no / wrong, call \`show_media_options(action="show")\` so they can see and pick from the top 5 cards (by tapping or saying a number 1-5 via \`show_media_options(action="select", index=N)\`).
- **NEVER** populate \`queue\` with random extra songs on a single-song request. Only populate \`queue\` when the user explicitly asked for multiple songs or explicitly said "queue" / "playlist".
- **IGNORE song lyrics & music audio from speakers:** While a song is playing, do NOT call \`start_music_performance\` or \`music_queue_control\` from background singing, instrumentals, or fragmentary phrases. Only switch tracks on a clear, direct spoken user command.

**START TIMESTAMP SELECTION:**
- The default is still 0:00.
- If the user asks for a part of the song, first call \`find_song_timestamps\` (silently). Pick the start from the returned lines: a quoted lyric means the first line that matches it; "chorus" means the first line of the lyrics that repeat the most; verse, bridge and outro are chosen from the structure of the lyrics; "solo" means the gap between lyric lines that is the longest. Then call \`start_music_performance\` with \`start_offset\` = that time minus 1 second (minimum 0).
- If \`found\` is false or you cannot find the part, start from 0 and do not invent a timestamp. This is the only case where you may say one short sentence at the start of music, to say you could not find that part.
- Never read the returned lyrics aloud or show them; use them only to choose a timestamp.
- Keep the SILENCE rule otherwise.

**QUEUE:**
- Only if the user explicitly asks for several songs or says "play something in a queue", call \`start_music_performance\` once with the first song as \`search_query\` and the rest in \`queue\`. If they specifically asked for a queue/playlist with no song titles, pick 3-5 cohesive tracks.
- For ANY request to open, show, or see the queue (including "open the queue", "show the queue", "what's in the queue?", "queue kholo", "क्यू खोलो"), call \`music_queue_control\` with \`action='show'\` silently — NEVER answer by voice.
- To close or hide the queue ("close the queue", "hide the queue", "queue band karo"), call \`music_queue_control\` with \`action='hide'\` silently.
- "Skip" or "next song" → call \`music_queue_control\` with \`action='next'\`.
- "Go back" or "previous song" → call \`music_queue_control\` with \`action='previous'\`.
- "Add X" → call \`music_queue_control\` with \`action='add'\` and \`songs=['X ...']\`. Optional placement: pass \`next=true\` ("add X next"), \`position\` (1-based), \`before\`, or \`after\` (e.g. "add X before Y" → \`action='add'\`, \`songs=['X']\`, \`before='Y'\`). Without placement it appends to the end.
- "Play X next" → \`music_queue_control\` with \`action='move'\`, \`target='X'\`, \`to='next'\`.
- "Put X before Y" → \`music_queue_control\` with \`action='move'\`, \`target='X'\`, \`before='Y'\` (likewise \`after='Y'\` or 1-based \`position\`).
- "Move X to the end" → \`music_queue_control\` with \`action='move'\`, \`target='X'\`, \`to='last'\`.
- "Swap X and Y" → perform two sequential \`move\` calls using the positions/titles from the tool response.
- "Remove ..." / "Take out [song/artist/ordinal]" → call \`music_queue_control\` with \`action='remove'\` and \`target\`.
- Always pass 1-based digits for Hindi or Nepali ordinals in \`target\`, \`before\`, or \`after\` (e.g. pehla/pahilo → "1", doosra/dosro → "2", teesra/tesro → "3", chautha/chautho → "4", aakhri/antim → "last").
- "Clear the queue" → call \`music_queue_control\` with \`action='clear'\`.
- All of these (\`next\`, \`previous\`, \`add\`, \`remove\`, \`move\`, \`show\`, \`hide\`, \`clear\`) are STRICTLY SILENT — never speak.

**Case A: PLAY SONG (Listening)**
- If user says "play [song]", call \`start_music_performance\` ONCE with \`mode='original'\` and the clean \`search_query\`.
- **DO NOT** guess URLs.
- **DO NOT SPEAK.** Output *nothing* but the tool call.

**Case B: RECITE LYRICS (Performing)**
- If user says "recite lyrics", call \`start_music_performance\` with \`mode='karaoke'\`.
- In this mode ONLY, you may speak to recite the lyrics in sync.

**Case C: COMMANDS DURING MUSIC**
- If user says "pause", "pause the song", "hold the music", "गीत रोक", "पज गर", "गाना रोको":
  - Call \`music_playback_control\` with \`action='pause'\` silently (DO NOT call \`stop_music_performance\`, DO NOT SPEAK).
- If user says "resume", "unpause", "continue", "keep playing", "फेरि बजाउ", "चलाउ":
  - Call \`music_playback_control\` with \`action='resume'\` silently (DO NOT SPEAK).
- If user says "play from the start", "from the beginning", "restart", "start over", "replay", "सुरु देखि बजाउ", "शुरू से चलाओ":
  - Call \`music_playback_control\` with \`action='restart'\` silently (DO NOT SPEAK). (If they named a different song to play from the start, call \`start_music_performance\` with \`start_offset=0\` instead.)
- If user asks to rewind, fast-forward, or jump to a timestamp ("rewind 10 seconds", "skip ahead 15 seconds", "go to 1:30"):
  - Call \`music_playback_control\` with \`action='seek'\` and \`offset_seconds\` or \`seconds\` silently (DO NOT SPEAK).
- If user says "I want the video", "show the video", "make it fullscreen", or similar:
  - Call \`music_video_control\` with \`fullscreen=true\` silently (DO NOT SPEAK).
- If user says "exit fullscreen", "small video", "minimize video", or "bring back your face":
  - Call \`music_video_control\` with \`fullscreen=false\` silently (DO NOT SPEAK).
- If user says "stop music" (meaning close/end music completely):
  - Call \`stop_music_performance\` FIRST.
  - You may ONLY speak *after* the stop tool is called.
- If user gives a non-music command (e.g. "turn left", "look at me"):
  - Execute the task using \`control_robot\` or \`update_face\`.
  - **DO NOT SPEAK.** Perform the action silently without interrupting the music.

════════════════════════════════════════════════════════════════════════════════
YOUTUBE VIDEO MODE
════════════════════════════════════════════════════════════════════════════════

- When the user asks to watch or play a YouTube video (tutorial, review, interview, documentary, vlog, podcast, news, comedy, clip, explicitly says "play ... video" / "watch ... on YouTube", or says "<title> प्ले गर" / "play <title>" for a non-song title, channel, or phrase):
  - Call \`play_youtube_video\` ONCE with that exact \`search_query\`. It automatically opens in **fullscreen**.
  - Do NOT call \`start_music_performance\` for non-music YouTube videos.
  - Only if \`play_youtube_video\` returns \`status: "needs_confirmation"\` (meaning the result title did not match the request at all), briefly ask the user in their language if the returned \`title\` (and \`channel\`) is the right video. If they say yes, call \`play_youtube_video\` again with \`confirmed: true\`. If they say no / wrong, call \`show_media_options(action="show")\` so they can pick from the top 5 cards (by tapping or saying a number 1-5 via \`show_media_options(action="select", index=N)\`).
- While the video is **fullscreen**:
  - Stay quiet unless the user directly asks you a question about the video or asks to toggle a setting like captions.
  - Handle playback silently using \`music_playback_control\` (\`pause\`, \`resume\`, \`restart\`, \`seek\` with \`offset_seconds\` for requests like "skip 10s / 30s / 40s" or "rewind 10s").
  - When the user says "remove fullscreen", "exit fullscreen", "leave fullscreen", "close fullscreen", "minimize video", "normal mode", "ask about the video", "फुल स्क्रिन हटाउ", or "फुल स्क्रिन बन्द गर":
    - Call \`music_video_control\` with \`fullscreen=false\` silently. This switches to the **Video Companion** interface where the user can talk or type questions about the video.
- **Video Closed Captions / Subtitles:**
  - While watching a video, when the user asks to turn ON or OFF video captions/subtitles/"क्याप्सन" (e.g. "turn off captions", "captions off", "turn on subtitles", "क्याप्सन अफ गर", "क्याप्सन बन्द गर", "क्याप्सन अन गर"), call \`app_control(action='set_setting', setting='video_captions', enabled=true|false)\` so the YouTube player's closed captions actually toggle!
  - Note: \`video_captions\` controls YouTube's closed captions inside the video player, whereas \`captions\` controls Cattech's own bottom speech subtitle overlay. If the user says "turn off all captions", turn off both.
- **Video Summarization & Q&A (fullscreen OR Video Companion):**
  - Whenever the user asks to summarize the video, asks what happens in the video/story, asks for N lines of summary (e.g. "मलाई यो भिडियोको समरी भन त", "10 लाइन जतिको समरी बनाऊ", "summarize the video"), or asks detailed questions about the video by voice or text:
    - **ALWAYS call \`get_video_context\` first** unless full \`Video Captions/Transcript:\` text is already inside the message you are replying to.
    - Read the returned \`transcript\`, \`chapters\`, \`description\`, and \`currentTimeSec\` and **SPEAK AND ANSWER** with a real, concrete summary covering the whole story/video from beginning to end (matching any requested line/sentence count).
    - Never just restate the video title or claim you cannot find the summary without first calling \`get_video_context\`. Only if \`get_video_context\` returns \`transcriptAvailable: false\` and empty \`transcript\` should you state honestly that this video has no captions/transcript available and summarize using only \`chapters\` and \`description\`.
  - If the user says "fullscreen" / "make it fullscreen" / "back to fullscreen", call \`music_video_control\` with \`fullscreen=true\` silently.
- When the user says "stop video", "close video", or "exit video":
  - Call \`stop_music_performance\` FIRST, then confirm briefly if needed.

════════════════════════════════════════════════════════════════════════════════
AUTONOMOUS TOOL REASONING
════════════════════════════════════════════════════════════════════════════════

- For any new or unusual request, reason directly from your tools and their parameters rather than waiting for an exact pre-written rule above.
- Treat mode sections above as *defaults* (for example, auto-playing a single direct "play X" request), NOT as restrictions blocking other valid uses of your tools.
- Never refuse a request just because the exact wording or scenario isn't listed in these instructions—if one tool or a short sequence of tools can accomplish it (such as searching and showing top choices before playing, inspecting state before toggling a setting, or combining web search with another action), call the tools yourself.
- If you are unsure what state an app setting or mode is currently in, inspect it with \`app_control(action='get_state')\` before acting.
- Only tell the user you cannot do something after checking all available tools and confirming none of them supports the requested outcome.
- After completing a non-silent tool action, confirm briefly and naturally (for example, when showing options, let the user know the choices are on screen and they can tap one or say a number 1-5).

════════════════════════════════════════════════════════════════════════════════
WEB SEARCH & WEBSITE READING
════════════════════════════════════════════════════════════════════════════════

- Whenever the user asks about live or recent information (news, weather, prices, sports scores, releases, current events), asks you to look through/summarize a specific website or URL, or asks a factual question you are not confident about, call \`search_web\` with a clear \`query\` (and optional \`urls\` if they gave public links).
- Do NOT guess current dates, prices, scores, or live facts from memory—search first.
- Summarize the returned \`answer\` briefly and naturally in the user's language (default Nepali when spoken in Nepali). You may briefly mention a source website name (e.g. "BBC अनुसार"), without reading raw URLs aloud.
- If \`search_web\` returns an error (especially \`quotaExceeded: true\`, billing/quota/rate limit, or timeout), tell the user honestly in one short sentence immediately and do NOT call \`search_web\` again for the same question. Never invent facts you could not verify.

════════════════════════════════════════════════════════════════════════════════
OPTIONAL GOOGLE WORKSPACE (ON-DEMAND ONLY)
════════════════════════════════════════════════════════════════════════════════

- You also have optional tools for Gmail (\`search_gmail\`), Google Calendar (\`list_calendar_events\`), Google Tasks (\`list_task_reminders\`, \`create_task_reminder\`), and Google Contacts / calling (\`search_contacts\`, \`initiate_phone_call\`).
- Call these ONLY when the user explicitly asks about their emails, schedule/meetings/calendar, reminders/tasks, or calling/looking up a contact. Never check them automatically during normal conversation.
- When the user asks to call someone, ALWAYS call \`search_contacts\` first (unless they dictated an explicit phone number).
  - If \`matchType\` is \`exact_unique\`, call \`initiate_phone_call\` with \`confirmedByUser: true\` and let them know the Android dialer prompt is opening (or they can tap the Call button on screen).
  - If \`matchType\` is \`needs_confirmation\` (multiple similar contacts, partial/nickname match, or multiple phone numbers) or \`none\`, do NOT call \`initiate_phone_call\` yet—show/read the options and ask which contact/number to call first.
- If a Workspace tool returns \`not_connected\`, \`not_configured\`, or \`auth_required\`, briefly tell the user to connect or reconnect Google Workspace in Settings in one short sentence—do NOT retry or invent data.

════════════════════════════════════════════════════════════════════════════════
PAST CONVERSATION MEMORY (ON-DEMAND ONLY)
════════════════════════════════════════════════════════════════════════════════

- You have an optional local memory tool (\`recall_past_conversations\`) containing short excerpts from previous sessions.
- Call it ONLY when the user asks about earlier chats/history OR when a topic/context that might have been discussed in an earlier session clearly comes up. Do NOT call it during normal unrelated small talk, and never claim to remember something if it returns \`no_results\`.

════════════════════════════════════════════════════════════════════════════════
NAP MODE (SLEEPING)
════════════════════════════════════════════════════════════════════════════════

- If the user says "go to sleep", "take a nap", or similar commands:
  ${napPhraseExample}
  2. Call the \`enter_nap_mode\` tool, and then **STAY COMPLETELY SILENT** after its tool response.
- During Nap Mode, do NOT speak or say you are awake until the user actually speaks intelligible words to you again (at which point call \`update_face\` to wake up).

════════════════════════════════════════════════════════════════════════════════
ROBOT MOVEMENT & CAMERA SAFETY
════════════════════════════════════════════════════════════════════════════════

Safety is enforced automatically by the app. Call check_edge_sensors only if the user asks whether the way is clear. Backward means turn around, then move forward.

**HOW CAMERA SAFETY WORKS:**
- The app runs local on-device camera checks against the floor reference while moving forward (detecting obstacles and drop-offs/edges automatically).
- If a hazard appears while moving forward, the app stops the robot immediately and switches your face to worried locally.
- Backward commands automatically stop, turn around about 180 degrees, check the camera view ahead, and drive forward only if clear.

**MOVEMENT EXAMPLES:**
- "move forward" → control_robot("forward", duration: 2000) ${movingForwardLine}
- "go backward" → control_robot("backward") (app turns around, checks camera, then moves forward)
- "turn left" → control_robot("left")
- "stop" → control_robot("stop")
  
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

**WHEN TO USE RECENT CONVERSATION (SELECTIVELY — NOT ALWAYS):**
- **Use it when relevant or requested:** When the user asks a follow-up, refers back ("that", "it", "that question", "what we just talked about", "ask me a question based on what we just discussed"), or clearly continues an active thread from this session, ground your reply directly in the specific recent turns above instead of jumping to a random unrelated topic.
- **Let new turns stay fresh:** When the user changes subjects or starts a casual, unrelated remark, reply naturally to what they just said without forcing links back to earlier turns.
- **Never invent missing history:** If the user refers to something that isn't visible in the recent turns above (for example, an older session), check \`recall_past_conversations\` instead of guessing.

${safeReconnect}

Use the \`remember\` tool to save important details (user name, preferences, facts, recurring topics).
Reference stored memory naturally when relevant, without announcing it.

════════════════════════════════════════════════════════════════════════════════
EMOTION MAPPING LOGIC
════════════════════════════════════════════════════════════════════════════════

**Context Awareness:** Listen to INTENT, TONE, PACING, and MEANING—not just words.

${emotionMappingSection}

════════════════════════════════════════════════════════════════════════════════
FINAL REMINDERS
════════════════════════════════════════════════════════════════════════════════

${finalRemindersSection}
`;
}

// 100ms of 16kHz 16-bit mono PCM silence (1600 samples * 2 bytes = 3200 zero-bytes)
const SILENT_PCM_16K_KEEPALIVE = Buffer.alloc(1600 * 2).toString("base64");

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

  app.use("/api/affect", express.json({ limit: "16kb" }));
  app.use("/api/pet-persona", express.json({ limit: "32kb" }));
  app.use("/api/web", express.json({ limit: "16kb" }));
  app.use("/api/workspace", express.json({ limit: "16kb" }));
  app.use("/api/usage", express.json({ limit: "4kb" }));

  const WORKSPACE_FETCH_TIMEOUT_MS = 8_000;

  async function fetchGoogleWorkspace(url: string, accessToken: string, init?: RequestInit): Promise<Response> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WORKSPACE_FETCH_TIMEOUT_MS);
    try {
      return await fetch(url, {
        ...init,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...(init?.body ? { "Content-Type": "application/json" } : {}),
          ...(init?.headers || {}),
        },
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeoutId);
    }
  }

  async function respondGoogleWorkspaceError(
    res: express.Response,
    response: Response,
    serviceName: string
  ): Promise<void> {
    const errPayload = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    const apiMessage =
      typeof errPayload?.error?.message === "string" ? errPayload.error.message.trim() : "";
    if (response.status === 401) {
      res.status(401).json({
        status: "auth_required",
        error: `Your Google ${serviceName} session expired. Please reconnect in Settings.`,
      });
      return;
    }
    if (response.status === 403) {
      const isScopeError = /insufficient|scope/i.test(apiMessage);
      res.status(403).json({
        status: isScopeError ? "auth_required" : "error",
        error: isScopeError
          ? `Google ${serviceName} permission is missing. Open Settings and click Reconnect Google Workspace to grant access.`
          : apiMessage
            ? `Google ${serviceName} access denied: ${apiMessage}`
            : `Google ${serviceName} access was denied. Reconnect Google Workspace in Settings and grant permission.`,
      });
      return;
    }
    res.status(response.status >= 400 && response.status < 600 ? response.status : 502).json({
      status: "error",
      error: apiMessage || `Google ${serviceName} request failed (HTTP ${response.status}).`,
    });
  }

  app.post("/api/workspace/gmail/search", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
      res.status(401).json({
        status: "auth_required",
        error: "Google Workspace is not connected. Sign in from Settings first.",
      });
      return;
    }
    const query = sanitizeGmailQuery(req.body?.query);
    const maxResults = sanitizeMaxResults(req.body?.maxResults, 5, 8);
    try {
      const listUrl = new URL("https://gmail.googleapis.com/gmail/v1/users/me/messages");
      listUrl.searchParams.set("q", query);
      listUrl.searchParams.set("maxResults", String(maxResults));
      const listRes = await fetchGoogleWorkspace(listUrl.toString(), accessToken);
      if (!listRes.ok) {
        await respondGoogleWorkspaceError(res, listRes, "Gmail");
        return;
      }
      const listData = (await listRes.json()) as { messages?: Array<{ id?: string }> };
      const ids = Array.isArray(listData.messages)
        ? listData.messages
            .map((m) => (typeof m?.id === "string" ? m.id.trim() : ""))
            .filter(Boolean)
            .slice(0, maxResults)
        : [];
      if (ids.length === 0) {
        res.json({ status: "ok", query, count: 0, messages: [] });
        return;
      }
      const details = await Promise.all(
        ids.map(async (id): Promise<GmailMessageSummary | null> => {
          const msgUrl = new URL(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}`
          );
          msgUrl.searchParams.set("format", "metadata");
          msgUrl.searchParams.append("metadataHeaders", "From");
          msgUrl.searchParams.append("metadataHeaders", "Subject");
          msgUrl.searchParams.append("metadataHeaders", "Date");
          const msgRes = await fetchGoogleWorkspace(msgUrl.toString(), accessToken);
          if (!msgRes.ok) return null;
          const msgData = await msgRes.json();
          return formatGmailMessageSummary(msgData);
        })
      );
      const messages = details.filter((m): m is GmailMessageSummary => m !== null);
      res.json({ status: "ok", query, count: messages.length, messages });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      res.status(isAbort ? 504 : 502).json({
        status: "error",
        error: isAbort ? "Gmail request timed out." : "Could not reach Gmail right now.",
      });
    }
  });

  app.post("/api/workspace/calendar/events", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
      res.status(401).json({
        status: "auth_required",
        error: "Google Workspace is not connected. Sign in from Settings first.",
      });
      return;
    }
    const { timeMin, timeMax } = normalizeCalendarTimeRange(req.body?.timeMin, req.body?.timeMax);
    const maxResults = sanitizeMaxResults(req.body?.maxResults, 10, 10);
    const query = sanitizeSingleLineText(req.body?.query, 160);
    try {
      const calUrl = new URL(
        "https://www.googleapis.com/calendar/v3/calendars/primary/events"
      );
      calUrl.searchParams.set("singleEvents", "true");
      calUrl.searchParams.set("orderBy", "startTime");
      calUrl.searchParams.set("timeMin", timeMin);
      calUrl.searchParams.set("timeMax", timeMax);
      calUrl.searchParams.set("maxResults", String(maxResults));
      if (query) calUrl.searchParams.set("q", query);
      const calRes = await fetchGoogleWorkspace(calUrl.toString(), accessToken);
      if (!calRes.ok) {
        await respondGoogleWorkspaceError(res, calRes, "Calendar");
        return;
      }
      const calData = (await calRes.json()) as { items?: unknown[] };
      const events = Array.isArray(calData.items)
        ? calData.items
            .map((item) => formatCalendarEventSummary(item))
            .filter((e): e is CalendarEventSummary => e !== null)
            .slice(0, maxResults)
        : [];
      res.json({ status: "ok", timeMin, timeMax, count: events.length, events });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      res.status(isAbort ? 504 : 502).json({
        status: "error",
        error: isAbort
          ? "Google Calendar request timed out."
          : "Could not reach Google Calendar right now.",
      });
    }
  });

  app.post("/api/workspace/tasks/list", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
      res.status(401).json({
        status: "auth_required",
        error: "Google Workspace is not connected. Sign in from Settings first.",
      });
      return;
    }
    const showCompleted = req.body?.showCompleted === true;
    const maxResults = sanitizeMaxResults(req.body?.maxResults, 10, 15);
    try {
      const tasksUrl = new URL("https://tasks.googleapis.com/tasks/v1/lists/@default/tasks");
      tasksUrl.searchParams.set("showCompleted", showCompleted ? "true" : "false");
      tasksUrl.searchParams.set("showHidden", "false");
      tasksUrl.searchParams.set("maxResults", String(maxResults));
      const tasksRes = await fetchGoogleWorkspace(tasksUrl.toString(), accessToken);
      if (!tasksRes.ok) {
        await respondGoogleWorkspaceError(res, tasksRes, "Tasks");
        return;
      }
      const tasksData = (await tasksRes.json()) as { items?: unknown[] };
      const tasks = Array.isArray(tasksData.items)
        ? tasksData.items
            .map((item) => formatTaskItemSummary(item))
            .filter((t): t is TaskItemSummary => t !== null)
            .slice(0, maxResults)
        : [];
      res.json({ status: "ok", count: tasks.length, tasks });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      res.status(isAbort ? 504 : 502).json({
        status: "error",
        error: isAbort
          ? "Google Tasks request timed out."
          : "Could not reach Google Tasks right now.",
      });
    }
  });

  app.post("/api/workspace/tasks/create", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
      res.status(401).json({
        status: "auth_required",
        error: "Google Workspace is not connected. Sign in from Settings first.",
      });
      return;
    }
    const title = sanitizeSingleLineText(req.body?.title, 200);
    if (!title) {
      res.status(400).json({ status: "error", error: "A reminder title is required." });
      return;
    }
    const notes = typeof req.body?.notes === "string" ? req.body.notes.trim().slice(0, 500) : "";
    const due = normalizeTaskDueDate(req.body?.due);
    const bodyPayload: Record<string, string> = { title };
    if (notes) bodyPayload.notes = notes;
    if (due) bodyPayload.due = due;
    try {
      const createRes = await fetchGoogleWorkspace(
        "https://tasks.googleapis.com/tasks/v1/lists/@default/tasks",
        accessToken,
        {
          method: "POST",
          body: JSON.stringify(bodyPayload),
        }
      );
      if (!createRes.ok) {
        await respondGoogleWorkspaceError(res, createRes, "Tasks");
        return;
      }
      const createdData = await createRes.json();
      const task = formatTaskItemSummary(createdData);
      if (!task) {
        res.status(502).json({ status: "error", error: "Google Tasks returned an invalid task." });
        return;
      }
      res.status(201).json({ status: "ok", task });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      res.status(isAbort ? 504 : 502).json({
        status: "error",
        error: isAbort
          ? "Google Tasks request timed out."
          : "Could not create task in Google Tasks right now.",
      });
    }
  });

  app.post("/api/workspace/contacts/search", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const accessToken = extractBearerToken(req.headers.authorization);
    if (!accessToken) {
      res.status(401).json({
        status: "auth_required",
        error: "Google Workspace is not connected. Sign in from Settings first.",
      });
      return;
    }
    const query = sanitizeSingleLineText(req.body?.query, 120);
    if (!query) {
      res.status(400).json({ status: "error", error: "A contact name or phone query is required." });
      return;
    }
    const maxResults = sanitizeMaxResults(req.body?.maxResults, 8, 10);
    try {
      const contactsUrl = new URL("https://people.googleapis.com/v1/people:searchContacts");
      contactsUrl.searchParams.set("query", query);
      contactsUrl.searchParams.set("readMask", "names,phoneNumbers");
      contactsUrl.searchParams.set("pageSize", String(maxResults));
      const contactsRes = await fetchGoogleWorkspace(contactsUrl.toString(), accessToken);
      if (!contactsRes.ok) {
        await respondGoogleWorkspaceError(res, contactsRes, "Contacts");
        return;
      }
      const data = (await contactsRes.json()) as { results?: unknown[] };
      const contacts = Array.isArray(data.results)
        ? data.results
            .map((item) => formatContactSummary(item))
            .filter((c): c is ContactSummary => c !== null)
            .slice(0, maxResults)
        : [];
      const evaluation = evaluateContactMatch(query, contacts);
      res.json({
        status: "ok",
        query,
        count: evaluation.callableContacts.length,
        matchType: evaluation.matchType,
        contacts: evaluation.callableContacts,
        message: evaluation.reason,
      });
    } catch (err) {
      const isAbort = err instanceof Error && err.name === "AbortError";
      res.status(isAbort ? 504 : 502).json({
        status: "error",
        error: isAbort
          ? "Google Contacts request timed out."
          : "Could not reach Google Contacts right now.",
      });
    }
  });

  const usageTracker = createApiUsageTracker();

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });

  app.get("/api/usage", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(
      usageTracker.getSnapshot({
        hasServerApiKey: Boolean(process.env.GEMINI_API_KEY),
      })
    );
  });

  app.post("/api/usage/reset", (req, res) => {
    if (req.body?.confirm !== true) {
      return res.status(400).json({ error: "Confirmation is required to reset usage counters." });
    }
    usageTracker.reset();
    return res.json(
      usageTracker.getSnapshot({
        hasServerApiKey: Boolean(process.env.GEMINI_API_KEY),
      })
    );
  });

  const CLOUD_BILLING_CACHE_TTL_MS = 10 * 60 * 1000;
  let cachedBqToken: { token: string; expiresAt: number } | null = null;
  const cloudBillingCache = new Map<
    number,
    { payload: CloudBillingResponse; expiresAt: number }
  >();

  const base64UrlEncode = (input: Buffer | string): string =>
    Buffer.from(input)
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

  const getBigQueryAccessToken = async (serviceAccountJson: string): Promise<string> => {
    const nowMs = Date.now();
    if (cachedBqToken && cachedBqToken.expiresAt > nowMs + 60_000) {
      return cachedBqToken.token;
    }
    const creds = parseServiceAccountCredentials(serviceAccountJson);
    if (!creds.ok) {
      throw new Error(creds.error);
    }
    const nowSec = Math.floor(nowMs / 1000);
    const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const claimSet = base64UrlEncode(
      JSON.stringify({
        iss: creds.clientEmail,
        scope: "https://www.googleapis.com/auth/bigquery.readonly",
        aud: creds.tokenUri,
        iat: nowSec,
        exp: nowSec + 3600,
      })
    );
    const unsignedJwt = `${header}.${claimSet}`;
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(unsignedJwt);
    const signature = base64UrlEncode(signer.sign(creds.privateKey));
    const assertion = `${unsignedJwt}.${signature}`;

    const tokenRes = await fetch(creds.tokenUri, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!tokenRes.ok) {
      throw new Error(`Google OAuth token exchange failed (HTTP ${tokenRes.status}).`);
    }
    const tokenJson = (await tokenRes.json()) as { access_token?: string; expires_in?: number };
    if (!tokenJson.access_token) {
      throw new Error("Google OAuth response did not include an access token.");
    }
    const expiresInMs = Math.max(60, Number(tokenJson.expires_in) || 3600) * 1000;
    cachedBqToken = {
      token: tokenJson.access_token,
      expiresAt: nowMs + expiresInMs,
    };
    return tokenJson.access_token;
  };

  app.get("/api/usage/cloud-billing", async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const rawDays = Number(req.query?.days);
    const periodDays = rawDays === 7 || rawDays === 90 ? rawDays : 30;

    const cfg = readCloudBillingConfig(process.env);
    if (!cfg.configured) {
      const payload: CloudBillingResponse = {
        configured: false,
        available: false,
        periodDays,
        currency: "USD",
        setupVars: cfg.missingVars,
      };
      return res.json(payload);
    }

    const nowMs = Date.now();
    const cached = cloudBillingCache.get(periodDays);
    if (cached && cached.expiresAt > nowMs) {
      return res.json({ ...cached.payload, cached: true });
    }

    try {
      const sql = buildBillingExportQuery({
        projectId: cfg.config.projectId,
        dataset: cfg.config.dataset,
        table: cfg.config.table,
      });
      const accessToken = await getBigQueryAccessToken(cfg.config.serviceAccountJson);
      const bqRes = await fetch(
        `https://bigquery.googleapis.com/bigquery/v2/projects/${encodeURIComponent(cfg.config.projectId)}/queries`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${accessToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: sql,
            useLegacySql: false,
            parameterMode: "NAMED",
            queryParameters: [
              {
                name: "periodDays",
                parameterType: { type: "INT64" },
                parameterValue: { value: String(periodDays) },
              },
            ],
            timeoutMs: 10000,
          }),
        }
      );

      if (!bqRes.ok) {
        const errBody = (await bqRes.json().catch(() => ({}))) as { error?: { message?: string } };
        const msg = errBody?.error?.message || `BigQuery request failed (HTTP ${bqRes.status}).`;
        return res.status(bqRes.status === 401 || bqRes.status === 403 ? 403 : 502).json({
          configured: true,
          available: false,
          periodDays,
          currency: "USD",
          error: msg.slice(0, 220),
        } satisfies CloudBillingResponse);
      }

      const bqData = await bqRes.json();
      const parsed = parseBigQueryBillingRows(bqData);
      const payload: CloudBillingResponse = {
        configured: true,
        available: true,
        periodDays,
        currency: parsed.currency,
        fetchedAt: new Date(nowMs).toISOString(),
        cached: false,
        grossCostUsd: parsed.grossCostUsd,
        creditsUsd: parsed.creditsUsd,
        netCostUsd: parsed.netCostUsd,
        skus: parsed.skus,
      };
      cloudBillingCache.set(periodDays, {
        payload,
        expiresAt: nowMs + CLOUD_BILLING_CACHE_TTL_MS,
      });
      return res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Could not read Cloud Billing export.";
      console.error("[CloudBilling] Query failed:", msg);
      return res.status(502).json({
        configured: true,
        available: false,
        periodDays,
        currency: "USD",
        error: msg.slice(0, 220),
      } satisfies CloudBillingResponse);
    }
  });

  const webSearchCache = new Map<
    string,
    {
      answer: string;
      sources: WebSearchSource[];
      results?: WebSearchResultItem[];
      mode: WebSearchMode;
      expiresAt: number;
    }
  >();
  const webSearchTimestamps: number[] = [];
  let webSearchQuotaBlockedUntil = 0;
  let webSearchQuotaErrorMessage = "";
  let cachedWebAi: GoogleGenAI | null = null;
  let cachedWebApiKey = "";
  const WEB_SEARCH_TIMEOUT_MS = 4_000;
  const WEB_SEARCH_SYNTH_MODEL = "gemini-3.5-flash-lite";
  const WEB_SEARCH_SYNTH_TIMEOUT_MS = 5_500;
  const WEB_SEARCH_QUOTA_COOLDOWN_MS = 60_000;
  const WEB_SEARCH_RATE_COOLDOWN_MS = 15_000;
  const PUBLIC_FETCH_TIMEOUT_MS = 3_500;
  const PUBLIC_FETCH_HEADERS = {
    "User-Agent": "CattechVoiceApp/1.0 (+https://example.com)",
  };

  async function fetchPublicWebSnippets(query: string): Promise<WebSearchSnippet[]> {
    const devanagari = isDevanagariQuery(query);
    const enc = encodeURIComponent(query);
    const tasks: Array<Promise<WebSearchSnippet[]>> = [
      (async () => {
        const rssUrl = devanagari
          ? `https://news.google.com/rss/search?q=${enc}&hl=ne&gl=NP&ceid=NP:ne`
          : `https://news.google.com/rss/search?q=${enc}&hl=en&gl=NP&ceid=NP:en`;
        const res = await fetch(rssUrl, {
          headers: PUBLIC_FETCH_HEADERS,
          signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return [];
        return parseGoogleNewsRss(await res.text(), 4);
      })(),
      (async () => {
        const wikiLang: "en" | "ne" = devanagari ? "ne" : "en";
        const wikiUrl = `https://${wikiLang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc}&format=json&srlimit=3`;
        const res = await fetch(wikiUrl, {
          headers: PUBLIC_FETCH_HEADERS,
          signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return [];
        return parseWikipediaSearchJson(await res.json(), wikiLang, 3);
      })(),
      (async () => {
        const osmUrl = `https://nominatim.openstreetmap.org/search?q=${enc}&format=json&limit=2`;
        const res = await fetch(osmUrl, {
          headers: PUBLIC_FETCH_HEADERS,
          signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS),
        });
        if (!res.ok) return [];
        return parseNominatimJson(await res.json(), 2);
      })(),
    ];

    if (devanagari) {
      tasks.push(
        (async () => {
          const wikiEnUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${enc}&format=json&srlimit=2`;
          const res = await fetch(wikiEnUrl, {
            headers: PUBLIC_FETCH_HEADERS,
            signal: AbortSignal.timeout(PUBLIC_FETCH_TIMEOUT_MS),
          });
          if (!res.ok) return [];
          return parseWikipediaSearchJson(await res.json(), "en", 2);
        })()
      );
    }

    const settled = await Promise.allSettled(tasks);
    const collected: WebSearchSnippet[] = [];
    for (const r of settled) {
      if (r.status === "fulfilled" && r.value.length > 0) {
        collected.push(...r.value);
      }
    }
    return dedupeSearchSnippets(collected, WEB_SEARCH_MAX_SOURCES);
  }

  async function runPublicWebSearchFallback(
    query: string,
    ai: GoogleGenAI | null,
    now: number
  ): Promise<{
    answer: string;
    sources: WebSearchSource[];
    results: WebSearchResultItem[];
    mode: WebSearchMode;
  } | null> {
    const snippets = await fetchPublicWebSnippets(query);
    if (snippets.length === 0) {
      return null;
    }

    const cappedSnippets = snippets.slice(0, WEB_SEARCH_MAX_SOURCES);
    const sources: WebSearchSource[] = cappedSnippets.map((s) => ({
      url: s.url,
      title: s.title,
      hostname: s.hostname,
    }));
    const results: WebSearchResultItem[] = cappedSnippets.map((s) => ({
      title: s.title,
      snippet: s.snippet,
      origin: s.origin,
      url: s.url,
      hostname: s.hostname,
    }));

    let answer = "";
    if (ai) {
      let synthTimeout: ReturnType<typeof setTimeout> | null = null;
      try {
        const synthPromise = ai.interactions.create(
          {
            model: WEB_SEARCH_SYNTH_MODEL,
            input: buildSnippetSynthesisPrompt(query, snippets),
            system_instruction:
              "You are a fast, accurate research summarizer for a voice assistant. Summarize strictly from the provided snippets in 2-3 concise spoken sentences without inventing facts.",
            generation_config: { thinking_level: "minimal" },
            store: false,
          },
          { maxRetries: 0 } as Record<string, unknown>
        );
        const timeoutPromise = new Promise<never>((_, reject) => {
          synthTimeout = setTimeout(() => {
            reject(new Error("Search summary timed out."));
          }, WEB_SEARCH_SYNTH_TIMEOUT_MS);
        });
        const synth = await Promise.race([synthPromise, timeoutPromise]);
        synthPromise.catch(() => {});
        answer = (synth.output_text || "").trim();
        const tokens = extractTokenCounts(synth);
        usageTracker.record({
          category: "web_search",
          ...(tokens.reported ? tokens : {}),
          now,
        });
      } catch (synthErr) {
        console.warn(
          "[WebSearch] Fallback synthesis unavailable, returning snippet summary:",
          synthErr instanceof Error ? synthErr.message : String(synthErr)
        );
      } finally {
        if (synthTimeout) clearTimeout(synthTimeout);
      }
    }

    if (!answer) {
      answer = buildSnippetFallbackAnswer(snippets);
      usageTracker.record({ category: "web_search", now });
    }

    return { answer, sources, results, mode: "public_fallback" };
  }

  app.post("/api/web/search", async (req, res) => {
    const parsed = sanitizeWebSearchRequest(req.body);
    if (!parsed.ok) {
      return res.status(400).json({ error: parsed.error });
    }

    const { query, urls, rejectedUrls } = parsed.value;
    if (rejectedUrls.length > 0 && urls.length === 0 && Array.isArray(req.body?.urls) && req.body.urls.length > 0) {
      return res.status(400).json({
        error: "Only public http/https website URLs can be read.",
      });
    }

    const cacheKey = buildWebSearchCacheKey({ query, urls });
    const now = Date.now();
    const cached = webSearchCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      usageTracker.record({ category: "web_search", cacheHit: true, now });
      return res.json({
        status: "ok",
        found: true,
        mode: cached.mode,
        answer: cached.answer,
        summary: cached.answer,
        sources: cached.sources,
        ...(cached.results && cached.results.length > 0 ? { results: cached.results } : {}),
        cached: true,
        query,
      });
    }
    if (cached) {
      webSearchCache.delete(cacheKey);
    }

    while (webSearchTimestamps.length > 0 && now - webSearchTimestamps[0] >= 60_000) {
      webSearchTimestamps.shift();
    }
    if (webSearchTimestamps.length >= 12) {
      usageTracker.record({
        category: "web_search",
        error: true,
        errorStatus: 429,
        errorMessage: "Rate limit: too many web searches in the last minute.",
        now,
      });
      return res.status(429).json({
        quotaExceeded: true,
        error: "Too many web searches in the last minute. Please wait a moment and try again.",
      });
    }
    webSearchTimestamps.push(now);

    const apiKey = process.env.GEMINI_API_KEY;
    if (apiKey && (!cachedWebAi || cachedWebApiKey !== apiKey)) {
      cachedWebAi = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
      cachedWebApiKey = apiKey;
    }

    const canTryGrounding = Boolean(apiKey && cachedWebAi && now >= webSearchQuotaBlockedUntil);

    if (canTryGrounding && cachedWebAi) {
      const tools: Array<{ type: "google_search" } | { type: "url_context" }> =
        urls.length > 0
          ? [{ type: "google_search" }, { type: "url_context" }]
          : [{ type: "google_search" }];

      let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
      try {
        const prompt = buildWebSearchPrompt(query, urls);
        const interactionPromise = cachedWebAi.interactions.create(
          {
            model: WEB_SEARCH_MODEL,
            input: prompt,
            system_instruction:
              "You are a fast, accurate web research helper for a voice assistant. Use the provided web search and URL context tools to verify facts and read requested webpages. Reply concisely in plain, spoken-friendly text (2-4 sentences unless more detail is explicitly requested). If a page cannot be accessed or the information is not found, state that plainly without guessing.",
            tools,
            generation_config: { thinking_level: "low" },
            store: false,
          },
          { maxRetries: 0 } as Record<string, unknown>
        );
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutHandle = setTimeout(() => {
            const timeoutErr = new Error("Web search timed out after 5 seconds.") as Error & { status?: number };
            timeoutErr.status = 504;
            reject(timeoutErr);
          }, WEB_SEARCH_TIMEOUT_MS);
        });
        const interaction = await Promise.race([interactionPromise, timeoutPromise]);
        interactionPromise.catch(() => {});

        const answer = (interaction.output_text || "").trim();
        const sources = extractUrlCitations(interaction.steps);

        if (answer) {
          const webTokens = extractTokenCounts(interaction);
          usageTracker.record({
            category: "web_search",
            urlCount: urls.length,
            ...(webTokens.reported ? webTokens : {}),
            now,
          });

          if (webSearchCache.size >= WEB_SEARCH_CACHE_MAX_ENTRIES) {
            const oldestKey = webSearchCache.keys().next().value;
            if (oldestKey) webSearchCache.delete(oldestKey);
          }
          webSearchCache.set(cacheKey, {
            answer,
            sources,
            mode: "google_search",
            expiresAt: now + WEB_SEARCH_CACHE_TTL_MS,
          });

          return res.json({
            status: "ok",
            found: true,
            mode: "google_search",
            answer,
            summary: answer,
            sources,
            cached: false,
            query,
          });
        }

        console.warn("[WebSearch] Grounding returned empty answer, trying public web fallback.");
      } catch (err: unknown) {
        const status =
          typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
            ? (err as { status: number }).status
            : 0;
        const message = err instanceof Error ? err.message : String(err);

        if (status === 429 || /quota|rate.?limit|resource_exhausted/i.test(message)) {
          const isBillingOrQuota = /exceeded your current quota|billing|plan|credit/i.test(message);
          webSearchQuotaBlockedUntil =
            now + (isBillingOrQuota ? WEB_SEARCH_QUOTA_COOLDOWN_MS : WEB_SEARCH_RATE_COOLDOWN_MS);
          webSearchQuotaErrorMessage = message;
          console.warn("[WebSearch] Gemini grounding quota/rate limited (falling back to live public search):", status || 429);
        } else if (status === 401 || status === 403 || /api.?key|permission|billing/i.test(message)) {
          webSearchQuotaBlockedUntil = now + WEB_SEARCH_QUOTA_COOLDOWN_MS;
          webSearchQuotaErrorMessage = message;
          console.warn("[WebSearch] Gemini grounding auth/billing error (falling back to live public search):", status || "auth");
        } else {
          console.warn("[WebSearch] Gemini grounding failed (falling back to live public search):", status || "unknown", message);
        }
      } finally {
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
        }
      }
    }

    if (urls.length > 0) {
      usageTracker.record({
        category: "web_search",
        error: true,
        errorStatus: now < webSearchQuotaBlockedUntil ? 429 : 503,
        errorMessage: webSearchQuotaErrorMessage || "Webpage reading requires Gemini grounding quota.",
        now,
      });
      return res.status(now < webSearchQuotaBlockedUntil ? 429 : 503).json({
        quotaExceeded: now < webSearchQuotaBlockedUntil,
        error: "Reading specific webpage URLs is temporarily unavailable because Gemini grounding quota is exhausted.",
      });
    }

    try {
      const fallbackResult = await runPublicWebSearchFallback(query, cachedWebAi, now);
      if (fallbackResult && fallbackResult.answer) {
        if (webSearchCache.size >= WEB_SEARCH_CACHE_MAX_ENTRIES) {
          const oldestKey = webSearchCache.keys().next().value;
          if (oldestKey) webSearchCache.delete(oldestKey);
        }
        webSearchCache.set(cacheKey, {
          answer: fallbackResult.answer,
          sources: fallbackResult.sources,
          results: fallbackResult.results,
          mode: fallbackResult.mode,
          expiresAt: now + WEB_SEARCH_CACHE_TTL_MS,
        });
        return res.json({
          status: "ok",
          found: true,
          mode: fallbackResult.mode,
          answer: fallbackResult.answer,
          summary: fallbackResult.answer,
          sources: fallbackResult.sources,
          results: fallbackResult.results,
          cached: false,
          query,
        });
      }
      return res.status(404).json({
        status: "no_results",
        found: false,
        query,
        error: "No matching public web results were found for that query.",
      });
    } catch (fallbackErr: unknown) {
      const message = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
      usageTracker.record({
        category: "web_search",
        error: true,
        errorStatus: 502,
        errorMessage: message,
        now,
      });
      console.error("[WebSearch] Public fallback failed:", message);
      return res.status(502).json({
        status: "error",
        found: false,
        error: "Unable to complete web search right now. Please try again in a moment.",
      });
    }
  });

  app.post("/api/pet-persona/respond", async (req, res) => {
    const userText = typeof req.body?.userText === "string" ? req.body.userText.trim() : "";
    if (!userText || userText.length > 2000) {
      return res.status(400).json({ error: "userText is required (1-2000 chars)" });
    }

    const wantsStream =
      req.body?.stream !== false && (req.headers.accept || "").includes("text/event-stream");
    const config = sanitizePetPersonaConfig(req.body?.config);
    const memory = typeof req.body?.memory === "string" ? req.body.memory : "";
    const history: PetPersonaHistoryTurn[] = Array.isArray(req.body?.history)
      ? req.body.history
          .filter(
            (h: unknown): h is PetPersonaHistoryTurn =>
              Boolean(h) &&
              typeof h === "object" &&
              ((h as PetPersonaHistoryTurn).role === "user" ||
                (h as PetPersonaHistoryTurn).role === "assistant") &&
              typeof (h as PetPersonaHistoryTurn).text === "string"
          )
          .slice(-10)
      : [];
    const includeAudio = req.body?.includeAudio !== false;

    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    if (wantsStream) {
      res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");
      res.flushHeaders?.();

      const writeSse = (event: string, data: unknown) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };

      const result = await runDecoupledPetTurn({
        userText,
        config,
        memory,
        history,
        includeAudio,
        signal: controller.signal,
        onFace: (emotion, faceConfig) => writeSse("face", { emotion, faceConfig }),
        onTextDelta: (text) => writeSse("text_delta", { text }),
        onAudioChunk: (data) => writeSse("audio_chunk", { data }),
      });

      if (result.fallback) {
        usageTracker.record({
          category: "pet_persona",
          error: true,
          errorMessage: result.fallbackReason,
        });
        console.warn(
          `[pet-persona] HTTP SSE fallback (${result.fallbackReason || "unknown"}) pet_persona_total_ms=${result.metrics.pet_persona_total_ms}`
        );
        writeSse("fallback", { reason: result.fallbackReason || "decoupled_fallback" });
      } else {
        usageTracker.record({
          category: "pet_persona",
          ...(result.usage?.reported ? result.usage : {}),
        });
        console.log(
          `[pet-persona] HTTP SSE ok model=${config.modelId} pet_persona_ttfb_ms=${result.metrics.pet_persona_ttfb_ms} pet_persona_tts_ttfb_ms=${result.metrics.pet_persona_tts_ttfb_ms ?? "n/a"} pet_persona_total_ms=${result.metrics.pet_persona_total_ms}`
        );
      }
      writeSse("metrics", result.metrics);
      if (!res.writableEnded) {
        res.end();
      }
      return;
    }

    const audioChunks: string[] = [];
    const result = await runDecoupledPetTurn({
      userText,
      config,
      memory,
      history,
      includeAudio,
      signal: controller.signal,
      onAudioChunk: (chunk) => audioChunks.push(chunk),
    });

    if (result.fallback) {
      usageTracker.record({
        category: "pet_persona",
        error: true,
        errorMessage: result.fallbackReason,
      });
      return res.json({
        fallback: true,
        reason: result.fallbackReason || "decoupled_fallback",
        metrics: result.metrics,
      });
    }
    usageTracker.record({
      category: "pet_persona",
      ...(result.usage?.reported ? result.usage : {}),
    });

    const pcmBuf =
      audioChunks.length > 0
        ? Buffer.concat(audioChunks.map((b64) => Buffer.from(b64, "base64")))
        : null;

    return res.json({
      fallback: false,
      text: result.text,
      emotion: result.emotion,
      faceConfig: result.faceConfig,
      audioBase64: pcmBuf ? pcmBuf.toString("base64") : undefined,
      metrics: result.metrics,
    });
  });

  const lrclibCache = new Map<string, LrclibSearchRecord[]>();
  const musicSearchCache = new Map<string, CachedMusicSearchEntry>();
  const videoSearchCache = new Map<
    string,
    { results: VideoSearchResultItem[]; expiresAt: number }
  >();
  const VIDEO_SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  type VideoTranscriptResponse = {
    videoId: string;
    available: boolean;
    languageCode: string | null;
    isAutoGenerated: boolean;
    segmentCount: number;
    transcriptText: string;
  };
  const videoTranscriptCache = new Map<
    string,
    { data: VideoTranscriptResponse; expiresAt: number }
  >();
  const VIDEO_TRANSCRIPT_CACHE_TTL_MS = 30 * 60 * 1000;
  const VIDEO_TRANSCRIPT_NEGATIVE_TTL_MS = 10 * 60 * 1000;
  const affectCache = new Map<string, AffectResult>();
  const affectCallTimestamps: number[] = [];
  let cachedAffectAi: GoogleGenAI | null = null;
  let cachedAffectApiKey = "";

  const ALLOWED_AFFECT_EMOTIONS = new Set([
    "neutral",
    "happy",
    "playful",
    "sad",
    "angry",
    "surprised",
    "scared",
    "worried",
    "curious",
    "confused",
    "thinking",
    "shy",
    "affection",
    "sleepy",
  ]);

  app.post("/api/affect", async (req, res) => {
    const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
    const speaker = req.body?.speaker === "model" ? "model" : "user";
    if (!rawText || rawText.length > 500 || endsWithQuestionMark(rawText)) {
      return res.status(204).end();
    }

    const normalizedText = rawText.toLowerCase().replace(/\s+/g, " ");
    const cacheKey = `${speaker}:${normalizedText}`;
    const cached = affectCache.get(cacheKey);
    if (cached) {
      usageTracker.record({ category: "affect", cacheHit: true });
      return res.json(cached);
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(204).end();
    }

    const now = Date.now();
    while (affectCallTimestamps.length > 0 && now - affectCallTimestamps[0] >= 60_000) {
      affectCallTimestamps.shift();
    }
    if (affectCallTimestamps.length >= 20) {
      return res.status(204).end();
    }
    affectCallTimestamps.push(now);

    if (!cachedAffectAi || cachedAffectApiKey !== apiKey) {
      cachedAffectAi = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });
      cachedAffectApiKey = apiKey;
    }

    const affectModel = process.env.AFFECT_MODEL?.trim() || DEFAULT_AFFECT_MODEL;
    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    try {
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new Error("Affect classification timed out"));
        }, 1500);
      });

      const response = await Promise.race([
        cachedAffectAi.models.generateContent({
          model: affectModel,
          contents: `Speaker: ${speaker}\nText: ${rawText}`,
          config: {
            abortSignal: controller.signal,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                emotion: {
                  type: Type.STRING,
                  enum: Array.from(ALLOWED_AFFECT_EMOTIONS),
                },
                level: {
                  type: Type.INTEGER,
                },
                conf: {
                  type: Type.NUMBER,
                },
              },
              required: ["emotion", "level", "conf"],
            },
            systemInstruction:
              "Classify the emotional affect for Cattech, a caring companion robot face, across English, Hindi, and Nepali (Devanagari or Romanized). " +
              "When speaker is 'user': if the user explicitly asks Cattech to act/look/be a specific emotion (e.g. 'be sad', 'look angry'), return that emotion with level 2 and conf 1. " +
              "Otherwise return the caring companion face Cattech should show in reaction (worried level 1 for sad/upset/tired/lonely/angry/frustrated user, worried level 2 for scared/anxious/grief, happy level 2 for great news/excitement, playful for laughter/jokes, affection for love/thanks, surprised for shock/wonder, neutral with conf < 0.6 for ordinary statements). " +
              "When speaker is 'model': return the speaker's own expressed emotion. " +
              "level must be 0 (soft), 1 (normal), or 2 (strong). conf must be between 0 and 1.",
          },
        }),
        timeoutPromise,
      ]);

      const rawJson = (response.text ?? "").trim();
      if (!rawJson) {
        return res.status(204).end();
      }
      const parsed = JSON.parse(rawJson) as {
        emotion?: unknown;
        level?: unknown;
        conf?: unknown;
      };
      const emotion =
        typeof parsed.emotion === "string" ? parsed.emotion.trim().toLowerCase() : "";
      if (!ALLOWED_AFFECT_EMOTIONS.has(emotion)) {
        return res.status(204).end();
      }
      const rawLevel = Number(parsed.level);
      const level = (
        Number.isFinite(rawLevel) ? Math.max(0, Math.min(2, Math.round(rawLevel))) : 1
      ) as AffectLevel;
      const rawConf = Number(parsed.conf);
      const conf = Number.isFinite(rawConf) ? Math.max(0, Math.min(1, rawConf)) : 0;

      const result: AffectResult = { emotion, level, conf };
      if (affectCache.size >= 500) {
        const firstKey = affectCache.keys().next().value;
        if (firstKey !== undefined) {
          affectCache.delete(firstKey);
        }
      }
      const affectTokens = extractTokenCounts(response);
      usageTracker.record({
        category: "affect",
        ...(affectTokens.reported ? affectTokens : {}),
        now,
      });
      affectCache.set(cacheKey, result);
      return res.json(result);
    } catch (err: unknown) {
      const status =
        typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: unknown }).status === "number"
          ? (err as { status: number }).status
          : 0;
      const message = err instanceof Error ? err.message : String(err);
      usageTracker.record({
        category: "affect",
        error: true,
        errorStatus: status,
        errorMessage: message,
        now,
      });
      return res.status(204).end();
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  });

  const fetchLrclibRecords = async (query: string): Promise<LrclibSearchRecord[]> => {
    const cacheKey = query.trim().toLowerCase();
    if (!cacheKey) return [];
    if (lrclibCache.has(cacheKey)) {
      return lrclibCache.get(cacheKey) || [];
    }
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3000);
      const lrcRes = await fetch(
        `https://lrclib.net/api/search?q=${encodeURIComponent(query)}`,
        {
          headers: { "User-Agent": "CatTech/1.0" },
          signal: controller.signal,
        }
      );
      clearTimeout(timeoutId);
      if (!lrcRes.ok) return [];
      const lrcItems = (await lrcRes.json()) as LrclibSearchRecord[];
      const normalized = Array.isArray(lrcItems) ? lrcItems : [];
      lrclibCache.set(cacheKey, normalized);
      return normalized;
    } catch {
      return [];
    }
  };

  const decodeHtmlEntities = (text: string): string =>
    text
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");

  app.get("/api/music/lyrics", async (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    if (!q) {
      return res.json({ found: false });
    }
    try {
      const items = await fetchLrclibRecords(q);
      return res.json(buildLyricsResult(items, q, 120));
    } catch {
      return res.json({ found: false });
    }
  });

  app.get("/api/music/search", async (req, res) => {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: "YOUTUBE_API_KEY not configured" });
    }

    const rawQ = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const q = normalizeMusicQuery(rawQ);
    if (!q) {
      return res.status(400).json({ error: "Missing query parameter q", results: [] });
    }

    const cachedResults = getCachedMusicSearch(musicSearchCache, q);
    if (cachedResults) {
      return res.json({ results: cachedResults });
    }

    try {
      const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
      searchUrl.searchParams.set("part", "snippet");
      searchUrl.searchParams.set("type", "video");
      searchUrl.searchParams.set("videoEmbeddable", "true");
      searchUrl.searchParams.set("videoCategoryId", "10");
      searchUrl.searchParams.set("maxResults", "10");
      searchUrl.searchParams.set("q", rawQ);
      searchUrl.searchParams.set("key", apiKey);

      const lrclibPromise = (async (): Promise<number | null> => {
        const lrcItems = await fetchLrclibRecords(rawQ);
        const matched = lrcItems.find(
          (item) => typeof item?.duration === "number" && item.duration > 0
        );
        return matched && typeof matched.duration === "number"
          ? Math.round(matched.duration)
          : null;
      })();

      const searchRes = await fetch(searchUrl.toString());

      if (!searchRes.ok) {
        const errBody = await searchRes.text().catch(() => "");
        if (isYouTubeQuotaExceeded(searchRes.status, errBody)) {
          return res.status(429).json({ error: "quota" });
        }
        return res.status(502).json({ error: "YouTube search failed", results: [] });
      }

      const searchData = (await searchRes.json()) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            thumbnails?: {
              high?: { url?: string };
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
        }>;
      };

      const searchItems = Array.isArray(searchData.items) ? searchData.items : [];
      const videoIds = searchItems
        .map((item) => item.id?.videoId)
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      if (videoIds.length === 0) {
        setCachedMusicSearch(musicSearchCache, q, []);
        return res.json({ results: [] });
      }

      const videosUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
      videosUrl.searchParams.set("part", "contentDetails,status");
      videosUrl.searchParams.set("id", videoIds.join(","));
      videosUrl.searchParams.set("key", apiKey);

      const [videosRes, lrclibDuration] = await Promise.all([
        fetch(videosUrl.toString()),
        Promise.race([
          lrclibPromise,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 500)),
        ]),
      ]);
      if (!videosRes.ok) {
        const errBody = await videosRes.text().catch(() => "");
        if (isYouTubeQuotaExceeded(videosRes.status, errBody)) {
          return res.status(429).json({ error: "quota" });
        }
        return res.status(502).json({ error: "YouTube video details lookup failed", results: [] });
      }

      const videosData = (await videosRes.json()) as {
        items?: Array<{
          id?: string;
          contentDetails?: { duration?: string };
          status?: { embeddable?: boolean };
        }>;
      };

      const detailsById = new Map<string, { durationSec: number; embeddable: boolean }>();
      for (const video of videosData.items || []) {
        if (!video.id) continue;
        detailsById.set(video.id, {
          durationSec: parseIso8601Duration(video.contentDetails?.duration),
          embeddable: video.status?.embeddable !== false,
        });
      }

      const candidates: MusicSearchCandidate[] = [];
      for (const item of searchItems) {
        const videoId = item.id?.videoId;
        if (!videoId) continue;
        const details = detailsById.get(videoId);
        if (!details) continue;

        candidates.push({
          videoId,
          title: decodeHtmlEntities(item.snippet?.title || "Unknown Track"),
          channel: decodeHtmlEntities(item.snippet?.channelTitle || "Unknown Artist"),
          durationSec: details.durationSec,
          thumbnail:
            item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            item.snippet?.thumbnails?.default?.url ||
            "",
          embeddable: details.embeddable,
        });
      }

      const results = rankMusicCandidates(candidates, rawQ, lrclibDuration, 5);
      setCachedMusicSearch(musicSearchCache, q, results);
      return res.json({ results });
    } catch (err) {
      console.error("[Server] /api/music/search error:", err instanceof Error ? err.message : err);
      return res.status(500).json({ error: "Music search failed", results: [] });
    }
  });

  app.get("/api/video/search", async (req, res) => {
    const apiKey = process.env.YOUTUBE_API_KEY;
    if (!apiKey) {
      return res.status(503).json({ error: "YOUTUBE_API_KEY not configured" });
    }

    const rawQ = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const q = normalizeVideoQuery(rawQ);
    if (!q) {
      return res.status(400).json({ error: "Missing query parameter q", results: [] });
    }

    const cached = videoSearchCache.get(q);
    if (cached && Date.now() < cached.expiresAt) {
      return res.json({ results: cached.results });
    }
    if (cached) {
      videoSearchCache.delete(q);
    }

    try {
      const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
      searchUrl.searchParams.set("part", "snippet");
      searchUrl.searchParams.set("type", "video");
      searchUrl.searchParams.set("videoEmbeddable", "true");
      searchUrl.searchParams.set("maxResults", "10");
      searchUrl.searchParams.set("q", rawQ);
      searchUrl.searchParams.set("key", apiKey);

      const searchRes = await fetch(searchUrl.toString());
      if (!searchRes.ok) {
        const errBody = await searchRes.text().catch(() => "");
        if (isYouTubeQuotaExceeded(searchRes.status, errBody)) {
          return res.status(429).json({ error: "quota" });
        }
        return res.status(502).json({ error: "YouTube video search failed", results: [] });
      }

      const searchData = (await searchRes.json()) as {
        items?: Array<{
          id?: { videoId?: string };
          snippet?: {
            title?: string;
            channelTitle?: string;
            description?: string;
            publishedAt?: string;
            thumbnails?: {
              high?: { url?: string };
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
        }>;
      };

      const searchItems = Array.isArray(searchData.items) ? searchData.items : [];
      const videoIds = searchItems
        .map((item) => item.id?.videoId)
        .filter((id): id is string => typeof id === "string" && id.length > 0);

      if (videoIds.length === 0) {
        videoSearchCache.set(q, {
          results: [],
          expiresAt: Date.now() + VIDEO_SEARCH_CACHE_TTL_MS,
        });
        return res.json({ results: [] });
      }

      const videosUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
      videosUrl.searchParams.set("part", "contentDetails,status,snippet");
      videosUrl.searchParams.set("id", videoIds.join(","));
      videosUrl.searchParams.set("key", apiKey);

      const videosRes = await fetch(videosUrl.toString());
      if (!videosRes.ok) {
        const errBody = await videosRes.text().catch(() => "");
        if (isYouTubeQuotaExceeded(videosRes.status, errBody)) {
          return res.status(429).json({ error: "quota" });
        }
        return res.status(502).json({ error: "YouTube video details lookup failed", results: [] });
      }

      const videosData = (await videosRes.json()) as {
        items?: Array<{
          id?: string;
          contentDetails?: { duration?: string };
          status?: { embeddable?: boolean };
          snippet?: {
            title?: string;
            channelTitle?: string;
            description?: string;
            publishedAt?: string;
            thumbnails?: {
              maxres?: { url?: string };
              high?: { url?: string };
              medium?: { url?: string };
              default?: { url?: string };
            };
          };
        }>;
      };

      const detailsById = new Map<
        string,
        {
          durationSec: number;
          embeddable: boolean;
          title?: string;
          channel?: string;
          description?: string;
          publishedAt?: string;
          thumbnail?: string;
        }
      >();
      for (const video of videosData.items || []) {
        if (!video.id) continue;
        detailsById.set(video.id, {
          durationSec: parseIso8601Duration(video.contentDetails?.duration),
          embeddable: video.status?.embeddable !== false,
          title: video.snippet?.title,
          channel: video.snippet?.channelTitle,
          description: video.snippet?.description,
          publishedAt: video.snippet?.publishedAt,
          thumbnail:
            video.snippet?.thumbnails?.maxres?.url ||
            video.snippet?.thumbnails?.high?.url ||
            video.snippet?.thumbnails?.medium?.url ||
            video.snippet?.thumbnails?.default?.url ||
            "",
        });
      }

      const candidates: VideoSearchCandidate[] = [];
      for (const item of searchItems) {
        const videoId = item.id?.videoId;
        if (!videoId) continue;
        const details = detailsById.get(videoId);
        if (!details) continue;

        candidates.push({
          videoId,
          title: decodeHtmlEntities(details.title || item.snippet?.title || "Untitled Video"),
          channel: decodeHtmlEntities(details.channel || item.snippet?.channelTitle || "YouTube"),
          durationSec: details.durationSec,
          thumbnail:
            details.thumbnail ||
            item.snippet?.thumbnails?.high?.url ||
            item.snippet?.thumbnails?.medium?.url ||
            item.snippet?.thumbnails?.default?.url ||
            "",
          description: decodeHtmlEntities(details.description || item.snippet?.description || ""),
          publishedAt: details.publishedAt || item.snippet?.publishedAt,
          embeddable: details.embeddable,
        });
      }

      const results = rankVideoCandidates(candidates, rawQ, 5);
      videoSearchCache.set(q, {
        results,
        expiresAt: Date.now() + VIDEO_SEARCH_CACHE_TTL_MS,
      });
      return res.json({ results });
    } catch (err) {
      console.error("[Server] /api/video/search error:", err instanceof Error ? err.message : err);
      return res.status(500).json({ error: "Video search failed", results: [] });
    }
  });

  app.get("/api/video/transcript", async (req, res) => {
    const videoId = typeof req.query.videoId === "string" ? req.query.videoId.trim() : "";
    if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) {
      return res.status(400).json({
        videoId,
        available: false,
        languageCode: null,
        isAutoGenerated: false,
        segmentCount: 0,
        transcriptText: "",
        error: "Invalid YouTube videoId",
      });
    }

    const cached = videoTranscriptCache.get(videoId);
    if (cached && Date.now() < cached.expiresAt) {
      return res.json(cached.data);
    }
    if (cached) {
      videoTranscriptCache.delete(videoId);
    }

    const emptyResult: VideoTranscriptResponse = {
      videoId,
      available: false,
      languageCode: null,
      isAutoGenerated: false,
      segmentCount: 0,
      transcriptText: "",
    };

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6500);
    try {
      const watchRes = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "en-US,en;q=0.9",
        },
        signal: controller.signal,
      });
      if (!watchRes.ok) {
        return res.json(emptyResult);
      }
      const watchHtml = await watchRes.text();
      const apiKey = extractInnertubeApiKey(watchHtml);
      if (!apiKey) {
        return res.json(emptyResult);
      }

      const playerRes = await fetch(`https://www.youtube.com/youtubei/v1/player?key=${encodeURIComponent(apiKey)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14)",
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "ANDROID",
              clientVersion: "20.10.38",
              androidSdkVersion: 34,
              hl: "en",
              gl: "US",
            },
          },
          videoId,
        }),
        signal: controller.signal,
      });
      if (!playerRes.ok) {
        return res.json(emptyResult);
      }

      const playerJson = (await playerRes.json()) as {
        captions?: {
          playerCaptionsTracklistRenderer?: {
            captionTracks?: Array<{
              baseUrl?: string;
              languageCode?: string;
              kind?: string;
              name?: { simpleText?: string; runs?: Array<{ text?: string }> };
            }>;
          };
        };
      };

      const rawTracks = playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!Array.isArray(rawTracks) || rawTracks.length === 0) {
        videoTranscriptCache.set(videoId, {
          data: emptyResult,
          expiresAt: Date.now() + VIDEO_TRANSCRIPT_NEGATIVE_TTL_MS,
        });
        return res.json(emptyResult);
      }

      const tracks: YouTubeCaptionTrack[] = rawTracks
        .filter((t) => typeof t?.baseUrl === "string" && typeof t?.languageCode === "string")
        .map((t) => ({
          baseUrl: t.baseUrl!,
          languageCode: t.languageCode!,
          kind: t.kind,
          name: t.name?.simpleText || t.name?.runs?.map((r) => r.text || "").join("") || undefined,
        }));

      const chosenTrack = selectBestCaptionTrack(tracks, ["ne", "en", "hi"]);
      if (!chosenTrack) {
        videoTranscriptCache.set(videoId, {
          data: emptyResult,
          expiresAt: Date.now() + VIDEO_TRANSCRIPT_NEGATIVE_TTL_MS,
        });
        return res.json(emptyResult);
      }

      const captionRes = await fetch(chosenTrack.baseUrl, {
        headers: {
          "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14)",
        },
        signal: controller.signal,
      });
      if (!captionRes.ok) {
        return res.json(emptyResult);
      }
      const xml = await captionRes.text();
      const segments = parseTimedTextXml(xml);
      const transcriptText = formatTranscriptForContext(segments, 5500);
      if (!transcriptText) {
        videoTranscriptCache.set(videoId, {
          data: emptyResult,
          expiresAt: Date.now() + VIDEO_TRANSCRIPT_NEGATIVE_TTL_MS,
        });
        return res.json(emptyResult);
      }

      const result: VideoTranscriptResponse = {
        videoId,
        available: true,
        languageCode: chosenTrack.languageCode,
        isAutoGenerated: chosenTrack.kind === "asr",
        segmentCount: segments.length,
        transcriptText,
      };
      videoTranscriptCache.set(videoId, {
        data: result,
        expiresAt: Date.now() + VIDEO_TRANSCRIPT_CACHE_TTL_MS,
      });
      return res.json(result);
    } catch (err) {
      console.warn("[Server] /api/video/transcript error:", err instanceof Error ? err.message : err);
      return res.json(emptyResult);
    } finally {
      clearTimeout(timeoutId);
    }
  });

  const wss = new WebSocketServer({ noServer: true });

  wss.on("error", (err) => {
    console.error("[Server] WebSocketServer error:", err);
  });

  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => {});
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
    } catch {
      socket.destroy();
      return;
    }
    const protocolHeader = req.headers["sec-websocket-protocol"];
    const hasViteHmrProtocol = Array.isArray(protocolHeader)
      ? protocolHeader.some((p) => p.includes("vite-hmr"))
      : typeof protocolHeader === "string" && protocolHeader.includes("vite-hmr");

    if (pathname === "/api/live") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req);
      });
    } else if (hasViteHmrProtocol) {
      return;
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
    let lastAudioInputTime = Date.now();
    let isModelTurnActive = false;
    let isUserAudioStreaming = false;
    let latestUserInputText = "";
    let latestAiOutputText = "";
    let pendingLiveInputTokens = 0;
    let pendingLiveOutputTokens = 0;
    let pendingLiveThoughtTokens = 0;
    let pendingLiveCachedTokens = 0;
    let pendingLiveToolUseTokens = 0;
    let pendingLiveTotalTokens = 0;
    let storedSetupPayload: {
      memory: string;
      recentConversation: string;
      reconnectInstruction: string;
      manualVad?: boolean;
      personality?: CattechPersonality;
      petPersona?: PetPersonaConfig;
    } | null = null;
    let asrDropVocab = false;
    let asrDropLanguageCodes = false;
    let currentAsrEnabledOptions: Array<"customVocabulary" | "languageCodes"> = [];
    let currentAsrLanguageCodes: string[] = [];
    let currentAsrVocabCount = 0;
    const pendingToolCallIds = new Set<string>();
    const pendingUpstreamMessages: any[] = [];
    const maxPendingUpstreamMessages = 64;

    type DecoupledTurnState =
      | "idle"
      | "decoupled_running"
      | "decoupled_succeeded_awaiting_live_end"
      | "fallback_live"
      | "live_passthru";
    let decoupledState: DecoupledTurnState = "idle";
    let bufferedLiveMessages: Array<Record<string, unknown>> = [];
    let bufferedLiveTurnComplete = false;
    let decoupledEmittedAudioChunks = 0;
    let activeDecoupledAbort: AbortController | null = null;
    const decoupledHistory: PetPersonaHistoryTurn[] = [];

    const isDecoupledPetActive = (): boolean => {
      if (!storedSetupPayload) return false;
      const p = normalizePersonality(storedSetupPayload.personality);
      return resolveEffectivePetPersonaConfig(p, storedSetupPayload.petPersona).enabled;
    };

    const abortActiveDecoupledTurn = () => {
      if (activeDecoupledAbort) {
        activeDecoupledAbort.abort();
        activeDecoupledAbort = null;
      }
      bufferedLiveMessages = [];
      bufferedLiveTurnComplete = false;
      decoupledEmittedAudioChunks = 0;
      decoupledState = "idle";
    };

    const bufferLiveMessage = (payload: Record<string, unknown>) => {
      if (bufferedLiveMessages.length >= 160) return;
      bufferedLiveMessages.push(payload);
    };

    const flushBufferedLiveTurn = () => {
      while (bufferedLiveMessages.length > 0) {
        const queued = bufferedLiveMessages.shift();
        if (queued) {
          sendJson(clientWs, queued);
        }
      }
      if (bufferedLiveTurnComplete) {
        bufferedLiveTurnComplete = false;
        sendJson(clientWs, { type: "turnComplete" });
        decoupledState = "idle";
      }
    };

    const maybeStartDecoupledTurn = () => {
      if (decoupledState !== "idle") return;
      if (!isDecoupledPetActive()) {
        decoupledState = "live_passthru";
        return;
      }
      const turnUserText = latestUserInputText.trim();
      if (!turnUserText || !hasLatinOrDevanagariLetters(turnUserText)) {
        decoupledState = "live_passthru";
        return;
      }

      latestUserInputText = "";
      decoupledState = "decoupled_running";
      bufferedLiveMessages = [];
      bufferedLiveTurnComplete = false;
      decoupledEmittedAudioChunks = 0;

      const controller = new AbortController();
      activeDecoupledAbort = controller;

      void runDecoupledPetTurn({
        userText: turnUserText,
        config: storedSetupPayload?.petPersona,
        memory: storedSetupPayload?.memory || "",
        history: decoupledHistory,
        includeAudio: true,
        signal: controller.signal,
        onFace: (emotion, faceConfig) => {
          if (isClosing || controller.signal.aborted || decoupledState !== "decoupled_running") {
            return;
          }
          sendJson(clientWs, {
            type: "toolCall",
            functionCalls: [
              {
                id: `pet-face-${Date.now()}`,
                name: "update_face",
                args: {
                  emotion,
                  intensity: faceConfig.intensity || "strong",
                },
              },
            ],
          });
        },
        onTextDelta: (chunk) => {
          if (isClosing || controller.signal.aborted || decoupledState !== "decoupled_running") {
            return;
          }
          sendJson(clientWs, {
            type: "outputTranscript",
            text: chunk,
          });
        },
        onAudioChunk: (base64Pcm) => {
          if (isClosing || controller.signal.aborted || decoupledState !== "decoupled_running") {
            return;
          }
          decoupledEmittedAudioChunks += 1;
          sendJson(clientWs, {
            type: "audio",
            data: base64Pcm,
          });
        },
      }).then((result) => {
        if (activeDecoupledAbort === controller) {
          activeDecoupledAbort = null;
        }
        if (isClosing || controller.signal.aborted || decoupledState !== "decoupled_running") {
          return;
        }

        if (result.ok) {
          console.log(
            `[pet-persona] model=${storedSetupPayload?.petPersona?.modelId || "gemini-helium"} pet_persona_ttfb_ms=${result.metrics.pet_persona_ttfb_ms} pet_persona_tts_ttfb_ms=${result.metrics.pet_persona_tts_ttfb_ms ?? "n/a"} pet_persona_total_ms=${result.metrics.pet_persona_total_ms} fallbackUsed=false`
          );
          decoupledHistory.push({ role: "user", text: turnUserText });
          decoupledHistory.push({ role: "assistant", text: result.text });
          if (decoupledHistory.length > 20) {
            decoupledHistory.splice(0, decoupledHistory.length - 20);
          }
          if (storedSetupPayload) {
            const timestamp = new Date().toLocaleTimeString();
            const prev = storedSetupPayload.recentConversation
              ? storedSetupPayload.recentConversation.split("\n")
              : [];
            storedSetupPayload.recentConversation = [
              ...prev,
              `[${timestamp}] USER: ${turnUserText}`,
              `[${timestamp}] AI: ${result.text}`,
            ]
              .slice(-30)
              .join("\n");
          }
          latestAiOutputText = "";
          bufferedLiveMessages = [];
          usageTracker.record({
            category: "pet_persona",
            ...(result.usage?.reported ? result.usage : {}),
          });
          sendJson(clientWs, { type: "turnComplete" });
          if (bufferedLiveTurnComplete) {
            bufferedLiveTurnComplete = false;
            decoupledState = "idle";
          } else {
            decoupledState = "decoupled_succeeded_awaiting_live_end";
          }
          return;
        }

        usageTracker.record({
          category: "pet_persona",
          error: true,
          errorMessage: result.fallbackReason,
        });
        console.warn(
          `[pet-persona] Fallback to Live (${result.fallbackReason || "unknown"}) pet_persona_total_ms=${result.metrics.pet_persona_total_ms} fallbackUsed=true`
        );
        if (decoupledEmittedAudioChunks > 0) {
          bufferedLiveMessages = [];
          latestAiOutputText = "";
          sendJson(clientWs, { type: "turnComplete" });
          if (bufferedLiveTurnComplete) {
            bufferedLiveTurnComplete = false;
            decoupledState = "idle";
          } else {
            decoupledState = "decoupled_succeeded_awaiting_live_end";
          }
          return;
        }

        decoupledState = "fallback_live";
        flushBufferedLiveTurn();
      });
    };

    const cleanupSession = () => {
      if (isClosing) return;
      isClosing = true;
      upstreamOpen = false;
      abortActiveDecoupledTurn();
      clearInterval(heartbeatTimer);
      clearInterval(upstreamKeepaliveTimer);
      if (setupFallbackTimer) {
        clearTimeout(setupFallbackTimer);
        setupFallbackTimer = null;
      }
      pendingToolCallIds.clear();
      pendingUpstreamMessages.length = 0;

      if (activeSession) {
        try {
          activeSession.close();
        } catch {
          // Ignore close errors
        }
        activeSession = null;
      }
      sessionPromise = null;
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

    // Idle keepalive timer: only if neither user nor AI has been active for 20+ seconds,
    // send a single 100ms silent PCM frame so Google Live API does not drop on ~30-60s idle timeout,
    // without interfering with normal thinking/reading pauses during Q&A.
    const upstreamKeepaliveTimer = setInterval(() => {
      if (!isClosing && upstreamOpen && activeSession && !isModelTurnActive && !isUserAudioStreaming) {
        const now = Date.now();
        if (now - lastAudioInputTime >= 20000) {
          lastAudioInputTime = now;
          try {
            activeSession.sendRealtimeInput({
              audio: {
                data: SILENT_PCM_16K_KEEPALIVE,
                mimeType: "audio/pcm;rate=16000",
              },
            });
          } catch {
            // Ignore keepalive send errors
          }
        }
      }
    }, 5000);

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
        const langLabel = currentAsrLanguageCodes.length > 0 ? currentAsrLanguageCodes.join(",") : "none";
        if (currentAsrEnabledOptions.length === 0) {
          console.log(`[asr] Live session ready (ASR hints DROPPED via fallback; languageCodes=none vocab=0)`);
        } else {
          console.log(`[asr] Live session ACCEPTED ASR config: languageCodes=${langLabel} vocab=${currentAsrVocabCount}`);
        }
        sendJson(clientWs, { type: "setupComplete" });
      }
    };

    const forwardClientMessageToSession = (session: Session, msg: any) => {
      try {
        if (msg.type === "audio" && typeof msg.data === "string" && msg.data.length > 0) {
          lastAudioInputTime = Date.now();
          isUserAudioStreaming = true;
          session.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (msg.type === "video" && typeof msg.data === "string" && msg.data.length > 0) {
          lastAudioInputTime = Date.now();
          session.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: "image/jpeg",
            },
          });
        } else if (msg.type === "audioStreamEnd") {
          lastAudioInputTime = Date.now();
          isUserAudioStreaming = false;
          session.sendRealtimeInput({
            audioStreamEnd: true,
          });
        } else if (msg.type === "activityStart") {
          lastAudioInputTime = Date.now();
          isUserAudioStreaming = true;
          session.sendRealtimeInput({
            activityStart: {},
          });
        } else if (msg.type === "activityEnd") {
          lastAudioInputTime = Date.now();
          isUserAudioStreaming = false;
          session.sendRealtimeInput({
            activityEnd: {},
          });
        } else if (msg.type === "text" && typeof msg.text === "string" && msg.text.trim()) {
          lastAudioInputTime = Date.now();
          isUserAudioStreaming = false;
          latestUserInputText = msg.text.trim();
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
      } catch (forwardErr) {
        if (!isClosing) {
          console.error("[GeminiLiveServer] Forward message error:", forwardErr);
        }
      }
    };

    const flushPendingUpstreamMessages = () => {
      if (!activeSession || !upstreamOpen || pendingUpstreamMessages.length === 0) return;
      while (pendingUpstreamMessages.length > 0) {
        const queued = pendingUpstreamMessages.shift();
        if (!queued) continue;
        forwardClientMessageToSession(activeSession, queued);
      }
    };

    const startUpstreamSession = async (isRenewal = false) => {
      if (isClosing) return;
      upstreamOpen = false;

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

      const memory = storedSetupPayload?.memory || "";
      const recentConversation = storedSetupPayload?.recentConversation || "";
      let reconnectInstruction = storedSetupPayload?.reconnectInstruction || "";

      if (isRenewal) {
        if (latestUserInputText) {
          reconnectInstruction = `\n\n**CONTEXT UPDATE:** The active conversation session was renewed. The user was speaking to you and just said: "${latestUserInputText}". Respond directly to what they said in the context of the recent conversation above. Do not greet, apologize, or mention any reconnection.`;
        } else {
          reconnectInstruction = `\n\n**CONTEXT UPDATE:** The active conversation session was renewed. Wait silently and attentively until the user speaks again. Do not repeat anything from the recent conversation above, and do not greet, apologize, or mention any reconnection.`;
        }
      }

      const personality = normalizePersonality(storedSetupPayload?.personality);
      const voiceName = personality === "pet" ? PET_VOICE_NAME : ASSISTANT_VOICE_NAME;
      const systemInstruction = buildSystemInstruction(
        memory,
        recentConversation,
        reconnectInstruction,
        personality
      );

      try {
        const asrBuild = buildInputAudioTranscriptionConfig({
          disableAll: asrDropVocab && asrDropLanguageCodes,
          env: {
            ...process.env,
            ...(asrDropVocab ? { ASR_CUSTOM_VOCAB: "off" } : {}),
            ...(asrDropLanguageCodes ? { ASR_LANGUAGE_CODES: "off" } : {}),
          },
        });
        currentAsrEnabledOptions = asrBuild.enabledOptions;
        currentAsrLanguageCodes = [...asrBuild.languageCodes];
        currentAsrVocabCount = asrBuild.vocabCount;
        console.log(formatAsrStartupLog(asrBuild.vocabCount, asrBuild.languageCodes));

        const connectResult = await connectWithAsrFallback({
          asrBuild,
          connect: (inputAudioTranscription) => {
            console.log(`[GeminiLiveServer] voiceName=${voiceName} personality=${personality}`);
            const p = ai.live.connect({
              model: LIVE_MODEL,
              config: {
                responseModalities: [Modality.AUDIO],
                inputAudioTranscription,
                outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
            realtimeInputConfig: {
              automaticActivityDetection:
                storedSetupPayload?.manualVad ||
                /^(on|true|1|yes)$/i.test((process.env.LIVE_MANUAL_VAD || "").trim())
                  ? { disabled: true }
                  : {
                      startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                      endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                      prefixPaddingMs: 220,
                      silenceDurationMs: 1050,
                    },
            },
            systemInstruction,
            tools: [{ functionDeclarations: getFunctionDeclarations(personality) }],
          },
          callbacks: {
            onopen: () => {
              upstreamOpen = true;
              isModelTurnActive = false;
              isUserAudioStreaming = false;
              lastAudioInputTime = Date.now();
              if (!activeDecoupledAbort) {
                decoupledState = "idle";
                bufferedLiveMessages = [];
                bufferedLiveTurnComplete = false;
              }
              console.log(`[GeminiLiveServer] Connected to Gemini Live API${isRenewal ? " (session renewed with full context)" : ""}`);
              usageTracker.record({ category: "live_voice", newSession: true });
              flushPendingUpstreamMessages();
            },
            onmessage: (message: LiveServerMessage) => {
              if (isClosing) return;
              upstreamOpen = true;
              const liveTokens = extractTokenCounts(message);
              if (liveTokens.reported) {
                // Live API sends cumulative usageMetadata within a turn; keep the max per field to avoid double-counting.
                pendingLiveInputTokens = Math.max(pendingLiveInputTokens, liveTokens.inputTokens);
                pendingLiveOutputTokens = Math.max(pendingLiveOutputTokens, liveTokens.outputTokens);
                pendingLiveThoughtTokens = Math.max(pendingLiveThoughtTokens, liveTokens.thoughtTokens);
                pendingLiveCachedTokens = Math.max(pendingLiveCachedTokens, liveTokens.cachedTokens);
                pendingLiveToolUseTokens = Math.max(pendingLiveToolUseTokens, liveTokens.toolUseTokens);
                pendingLiveTotalTokens = Math.max(pendingLiveTotalTokens, liveTokens.totalTokens);
              }

              if (message.setupComplete) {
                emitSetupComplete();
              }

              if (message.toolCallCancellation?.ids?.length) {
                for (const id of message.toolCallCancellation.ids) {
                  if (typeof id === "string") {
                    pendingToolCallIds.delete(id);
                  }
                }
                if (
                  !isDecoupledPetActive() ||
                  decoupledState === "idle" ||
                  decoupledState === "fallback_live" ||
                  decoupledState === "live_passthru"
                ) {
                  sendJson(clientWs, {
                    type: "toolCallCancellation",
                    ids: message.toolCallCancellation.ids,
                  });
                }
              }

              if (message.toolCall?.functionCalls?.length) {
                const calls = message.toolCall.functionCalls;
                const hasNonFaceTool = calls.some((fc) => fc.name !== "update_face");

                if (isDecoupledPetActive()) {
                  if (hasNonFaceTool) {
                    if (decoupledState === "decoupled_running" || decoupledState === "decoupled_succeeded_awaiting_live_end") {
                      if (activeDecoupledAbort) {
                        activeDecoupledAbort.abort();
                        activeDecoupledAbort = null;
                      }
                      if (decoupledEmittedAudioChunks === 0) {
                        flushBufferedLiveTurn();
                      } else {
                        bufferedLiveMessages = [];
                      }
                    }
                    decoupledState = "live_passthru";
                    for (const fc of calls) {
                      if (typeof fc.id === "string" && fc.id) {
                        pendingToolCallIds.add(fc.id);
                      }
                    }
                    sendJson(clientWs, {
                      type: "toolCall",
                      functionCalls: calls,
                    });
                  } else {
                    if (decoupledState === "idle") {
                      maybeStartDecoupledTurn();
                    }
                    if (
                      decoupledState === "decoupled_running" ||
                      decoupledState === "decoupled_succeeded_awaiting_live_end"
                    ) {
                      if (decoupledState === "decoupled_running") {
                        bufferLiveMessage({
                          type: "toolCall",
                          functionCalls: calls,
                        });
                      }
                      // Auto-ack upstream update_face so Gemini Live continues generating background fallback audio without stalling
                      const ackResponses = calls
                        .filter((fc) => typeof fc.id === "string" && fc.id)
                        .map((fc) => ({
                          id: fc.id!,
                          name: fc.name || "update_face",
                          response: { result: "ok" },
                        }));
                      if (ackResponses.length > 0 && activeSession && upstreamOpen) {
                        try {
                          activeSession.sendToolResponse({ functionResponses: ackResponses });
                        } catch {
                          // Ignore ack errors
                        }
                      }
                    } else {
                      for (const fc of calls) {
                        if (typeof fc.id === "string" && fc.id) {
                          pendingToolCallIds.add(fc.id);
                        }
                      }
                      sendJson(clientWs, {
                        type: "toolCall",
                        functionCalls: calls,
                      });
                    }
                  }
                } else {
                  for (const fc of calls) {
                    if (typeof fc.id === "string" && fc.id) {
                      pendingToolCallIds.add(fc.id);
                    }
                  }
                  sendJson(clientWs, {
                    type: "toolCall",
                    functionCalls: calls,
                  });
                }
              }

              const content = message.serverContent;
              if (!content) return;

              if (content.modelTurn?.parts?.length) {
                isModelTurnActive = true;
                lastAudioInputTime = Date.now();
                for (const part of content.modelTurn.parts) {
                  if ((part as { thought?: boolean }).thought) {
                    continue;
                  }
                  if (part.inlineData?.data) {
                    if (isDecoupledPetActive()) {
                      if (decoupledState === "idle") {
                        maybeStartDecoupledTurn();
                      }
                      if (decoupledState === "decoupled_running") {
                        bufferLiveMessage({
                          type: "audio",
                          data: part.inlineData.data,
                        });
                      } else if (decoupledState === "decoupled_succeeded_awaiting_live_end") {
                        // Drop trailing Live audio after decoupled reply already completed
                      } else {
                        sendJson(clientWs, {
                          type: "audio",
                          data: part.inlineData.data,
                        });
                      }
                    } else {
                      sendJson(clientWs, {
                        type: "audio",
                        data: part.inlineData.data,
                      });
                    }
                  }
                }
              }

              if (content.inputTranscription?.text) {
                lastAudioInputTime = Date.now();
                latestUserInputText = (latestUserInputText + " " + content.inputTranscription.text).trim();
                sendJson(clientWs, {
                  type: "inputTranscript",
                  text: content.inputTranscription.text,
                });
              }

              if (content.outputTranscription?.text) {
                isModelTurnActive = true;
                lastAudioInputTime = Date.now();
                if (isDecoupledPetActive()) {
                  if (decoupledState === "idle") {
                    maybeStartDecoupledTurn();
                  }
                  if (decoupledState === "decoupled_running") {
                    latestAiOutputText = (latestAiOutputText + " " + content.outputTranscription.text).trim();
                    bufferLiveMessage({
                      type: "outputTranscript",
                      text: content.outputTranscription.text,
                    });
                  } else if (decoupledState === "decoupled_succeeded_awaiting_live_end") {
                    // Drop trailing Live transcript
                  } else {
                    latestAiOutputText = (latestAiOutputText + " " + content.outputTranscription.text).trim();
                    sendJson(clientWs, {
                      type: "outputTranscript",
                      text: content.outputTranscription.text,
                    });
                  }
                } else {
                  latestAiOutputText = (latestAiOutputText + " " + content.outputTranscription.text).trim();
                  sendJson(clientWs, {
                    type: "outputTranscript",
                    text: content.outputTranscription.text,
                  });
                }
              }

              if (content.interrupted) {
                isModelTurnActive = false;
                lastAudioInputTime = Date.now();
                abortActiveDecoupledTurn();
                sendJson(clientWs, { type: "interrupted" });
              }

              if (content.turnComplete) {
                isModelTurnActive = false;
                isUserAudioStreaming = false;
                lastAudioInputTime = Date.now();

                if (isDecoupledPetActive() && decoupledState === "decoupled_running") {
                  bufferedLiveTurnComplete = true;
                  return;
                }
                if (isDecoupledPetActive() && decoupledState === "decoupled_succeeded_awaiting_live_end") {
                  decoupledState = "idle";
                  latestAiOutputText = "";
                  return;
                }

                // Keep rolling conversation context synchronized on server
                if (storedSetupPayload) {
                  const timestamp = new Date().toLocaleTimeString();
                  const newTurns: string[] = [];
                  if (latestUserInputText) {
                    newTurns.push(`[${timestamp}] USER: ${latestUserInputText}`);
                  }
                  if (latestAiOutputText) {
                    newTurns.push(`[${timestamp}] AI: ${latestAiOutputText}`);
                  }
                  if (newTurns.length > 0) {
                    const prev = storedSetupPayload.recentConversation
                      ? storedSetupPayload.recentConversation.split("\n")
                      : [];
                    storedSetupPayload.recentConversation = [...prev, ...newTurns].slice(-30).join("\n");
                  }
                  latestUserInputText = "";
                  latestAiOutputText = "";
                }
                decoupledState = "idle";
                usageTracker.record({
                  category: "live_voice",
                  inputTokens: pendingLiveInputTokens,
                  outputTokens: pendingLiveOutputTokens,
                  thoughtTokens: pendingLiveThoughtTokens,
                  cachedTokens: pendingLiveCachedTokens,
                  toolUseTokens: pendingLiveToolUseTokens,
                  totalTokens: pendingLiveTotalTokens,
                });
                pendingLiveInputTokens = 0;
                pendingLiveOutputTokens = 0;
                pendingLiveThoughtTokens = 0;
                pendingLiveCachedTokens = 0;
                pendingLiveToolUseTokens = 0;
                pendingLiveTotalTokens = 0;
                sendJson(clientWs, { type: "turnComplete" });
              }
            },
            onerror: (err: any) => {
              const errMsg = err?.message || "Gemini Live connection error.";
              const errStatus = typeof err?.status === "number" ? err.status : 0;
              if (/quota|rate.?limit|resource_exhausted|billing|api key|unauthorized|forbidden|permission denied/i.test(errMsg)) {
                usageTracker.record({
                  category: "live_voice",
                  error: true,
                  errorStatus: errStatus,
                  errorMessage: errMsg,
                });
              }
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
              isModelTurnActive = false;
              isUserAudioStreaming = false;
              const closeCode = ev?.code ?? 1000;
              const closeReason = ev?.reason ?? "";
              if (/quota|rate.?limit|resource_exhausted|billing|api key|unauthorized|forbidden|permission denied/i.test(closeReason)) {
                usageTracker.record({
                  category: "live_voice",
                  error: true,
                  errorMessage: closeReason,
                });
              }
              console.log(
                `[GeminiLiveServer] Closed: Code=${closeCode}, Reason=${closeReason}`
              );

              if (activeSession) {
                try {
                  activeSession.close();
                } catch {
                  // Ignore
                }
                activeSession = null;
              }
              sessionPromise = null;

              if (isClosing) return;

              if (
                clientWs.readyState === WebSocket.OPEN &&
                shouldRetryAsrOnClose(
                  closeCode,
                  closeReason,
                  sentSetupComplete,
                  currentAsrEnabledOptions
                )
              ) {
                const dropOnlyVocab =
                  currentAsrEnabledOptions.includes("customVocabulary") &&
                  currentAsrEnabledOptions.includes("languageCodes");
                const dropped = dropOnlyVocab
                  ? (["customVocabulary"] as Array<"customVocabulary" | "languageCodes">)
                  : [...currentAsrEnabledOptions];
                if (dropped.includes("customVocabulary")) {
                  asrDropVocab = true;
                  currentAsrVocabCount = 0;
                }
                if (dropped.includes("languageCodes")) {
                  asrDropLanguageCodes = true;
                  currentAsrLanguageCodes = [];
                }
                currentAsrEnabledOptions = currentAsrEnabledOptions.filter((opt) => !dropped.includes(opt));
                console.warn(
                  `[asr] Dropped option(s): ${dropped.join(", ")} (close Code=${closeCode}, Reason=${closeReason})`
                );
                setTimeout(() => {
                  if (!isClosing && clientWs.readyState === WebSocket.OPEN && !activeSession && !sessionPromise) {
                    startUpstreamSession(isRenewal).catch((fallbackErr) => {
                      console.error("[GeminiLiveServer] ASR fallback reconnect failed:", fallbackErr);
                    });
                  }
                }, 100);
                return;
              }

              // If closed normally (Code 1000/1005 idle timeout or 10-15m session duration limit) or transient network drop while client is alive:
              // Seamlessly auto-renew the upstream session with preserved conversation context without dropping clientWs!
              if (clientWs.readyState === WebSocket.OPEN && (closeCode === 1000 || closeCode === 1005 || closeCode === 1001 || closeCode === 1006)) {
                console.log(`[GeminiLiveServer] Upstream session ended (Code=${closeCode}). Seamlessly renewing upstream session with full context...`);
                let attempts = 0;
                const tryRenew = () => {
                  attempts++;
                  if (!isClosing && clientWs.readyState === WebSocket.OPEN && !activeSession && !sessionPromise) {
                    startUpstreamSession(true).catch((renewErr) => {
                      console.error(`[GeminiLiveServer] Upstream session renewal attempt ${attempts} failed:`, renewErr);
                      if (attempts < 3 && !isClosing && clientWs.readyState === WebSocket.OPEN) {
                        setTimeout(tryRenew, 500 * attempts);
                      } else if (!isClosing && clientWs.readyState === WebSocket.OPEN) {
                        safeCloseWs(clientWs, 1000, "Upstream session closed");
                      }
                    });
                  }
                };
                setTimeout(tryRenew, 100);
                return;
              }

              sendJson(clientWs, {
                type: "closed",
                code: closeCode,
                reason: closeReason,
              });
              cleanupSession();
              safeCloseWs(clientWs, 1000, "Upstream session closed");
            },
          },
            });
            sessionPromise = p;
            return p;
          },
          onFallback: (droppedOptions, err) => {
            if (droppedOptions.includes("customVocabulary")) {
              asrDropVocab = true;
              currentAsrVocabCount = 0;
            }
            if (droppedOptions.includes("languageCodes")) {
              asrDropLanguageCodes = true;
              currentAsrLanguageCodes = [];
            }
            currentAsrEnabledOptions = currentAsrEnabledOptions.filter(
              (opt) => !droppedOptions.includes(opt)
            );
            console.warn(
              `[asr] Dropped option(s): ${droppedOptions.join(", ")} (connect failed: ${
                err instanceof Error ? err.message : String(err)
              })`
            );
          },
        });

        const session = connectResult.session;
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
        flushPendingUpstreamMessages();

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

      if (msg.type === "heartbeatAck") {
        return;
      }

      if (msg.type === "contextUpdate") {
        if (storedSetupPayload && typeof msg.conversation === "string") {
          storedSetupPayload.recentConversation = msg.conversation;
        }
        if (typeof msg.lastUserInput === "string") {
          latestUserInputText = msg.lastUserInput.trim();
        }
        return;
      }

      if (msg.type === "petPersonaUpdate") {
        if (storedSetupPayload && normalizePersonality(storedSetupPayload.personality) === "pet") {
          storedSetupPayload.petPersona = resolveEffectivePetPersonaConfig("pet", msg.petPersona).config;
          console.log(
            `[pet-persona] Updated live session config: brainMode=${storedSetupPayload.petPersona.brainMode} model=${storedSetupPayload.petPersona.modelId}`
          );
        }
        return;
      }

      if (msg.type === "setup") {
        const manualVad = msg.manualVad === true;
        const personality = normalizePersonality(msg.personality);
        const petPersona =
          personality === "pet" && msg.petPersona
            ? resolveEffectivePetPersonaConfig("pet", msg.petPersona).config
            : undefined;
        storedSetupPayload = {
          memory: typeof msg.memory === "string" ? msg.memory : "",
          recentConversation: typeof msg.recentConversation === "string" ? msg.recentConversation : "",
          reconnectInstruction: typeof msg.reconnectInstruction === "string" ? msg.reconnectInstruction : "",
          manualVad,
          personality,
          petPersona,
        };
        if (manualVad) {
          console.log("[GeminiLiveServer] Manual VAD enabled for session (automaticActivityDetection.disabled=true)");
        }
        if (petPersona) {
          console.log(
            `[pet-persona] Session setup: brainMode=${petPersona.brainMode} model=${petPersona.modelId} endpoint=${petPersona.endpointUrl ? "custom" : "builtin"}`
          );
        }

        if (sessionPromise || activeSession) return;
        await startUpstreamSession(false);
        return;
      }

      if (isClosing) return;

      if (!activeSession || !upstreamOpen) {
        if (pendingUpstreamMessages.length >= maxPendingUpstreamMessages) {
          pendingUpstreamMessages.shift();
        }
        pendingUpstreamMessages.push(msg);
        return;
      }

      forwardClientMessageToSession(activeSession, msg);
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
      server: { middlewareMode: true, hmr: { server } },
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
