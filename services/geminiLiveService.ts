import { EmoEmotion, DynamicFaceConfig } from "../types";
import { arrayBufferToBase64 } from "../utils/audioUtils";
import {
    DUPLICATE_CHECK_AUDIO_HOLD_MS,
    evaluateDuplicateAiPrefix,
    isContainedOrRepeatedAiTurn,
    isUnpromptedPostTurnWindow,
    LastCompletedAiTurn,
    normalizeDuplicateTurnText,
} from "../utils/interruptUtils";
import { hasLatinOrDevanagariLetters, isBackchannelOnlyTranscript } from "../utils/affect";
import {
    readStoredPetPersonaConfig,
    resolveEffectivePetPersonaConfig,
    type PetPersonaConfig,
} from "../utils/petPersona";
import {
    buildWebSearchToolPayload,
    type WebSearchMode,
    type WebSearchResultItem,
    type WebSearchSource,
} from "../utils/webSearchUtils";
import {
    buildCalendarToolPayload,
    buildContactsToolPayload,
    buildGmailToolPayload,
    buildTelUri,
    buildTasksCreateToolPayload,
    buildTasksListToolPayload,
    type InitiatePhoneCallArgs,
    type InitiatePhoneCallResult,
    type WorkspaceCalendarListArgs,
    type WorkspaceCalendarListResult,
    type WorkspaceContactsSearchArgs,
    type WorkspaceContactsSearchResult,
    type WorkspaceGmailSearchArgs,
    type WorkspaceGmailSearchResult,
    type WorkspaceTasksCreateArgs,
    type WorkspaceTasksCreateResult,
    type WorkspaceTasksListArgs,
    type WorkspaceTasksListResult,
} from "../utils/workspaceUtils";
import {
    appendMemoryTurn,
    loadMemorySessions,
    saveMemorySessions,
    searchPastConversations,
    seedLegacyRecentConversation,
} from "../utils/conversationMemory";
export type { WebSearchSource };

const NON_SPEECH_MARKER_REGEX =
    /<[^>]*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible|pause|music|static|background|cough|sigh|breath|thinking|thought)[^>]*>|&lt;(?:(?!&gt;).)*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible|pause|music|static|background|cough|sigh|breath|thinking|thought)(?:(?!&gt;).)*&gt;|＜[^＞]*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible|pause|music|static|background|cough|sigh|breath|thinking|thought)[^＞]*＞|\[[^\]]*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible|pause|music|static|background|cough|sigh|breath|thinking|thought)[^\]]*\]|\{[^}]*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible|pause|music|static|background|cough|sigh|breath|thinking|thought)[^}]*\}|\(\s*(?:no[\s_-]*(?:user[\s_-]*)?speech(?:[\s_-]*detected)?|no[\s_-]*audio|noise|silence(?:[\s_-]*detected)?|inaudible|unintelligible|pause|background[\s_-]+(?:noise|music)|music|static|cough|sigh|breath|thinking|thought)\s*\)|(?:<|\[|\{|\(|＜|&lt;)\s*(?:no[\s_-]*(?:user[\s_-]*)?speech|no[\s_-]*audio|noise|silence|inaudible|unintelligible)[^\n>\}\)\]＞]*$/gi;

const EXPLICIT_NO_SPEECH_TAG_REGEX =
    /(?:<|＜|&lt;|\[|\{|\()\s*no[\s_-]*(?:user[\s_-]*)?(?:speech|audio)[^\n>\}\)\]＞]*(?:>|＞|&gt;|\]|\}|\))?/i;

const THOUGHT_HEADING_REGEX = /(?:^|\n)\s*\*\*[^*\n]{2,100}\*\*\s*(?:\n|$)/g;

const META_INSTRUCTION_NARRATION_REGEX =
    /(?:^|[\s\n])(?:(?:to\s+maintain\s+(?:natural\s+)?conversational\s+flow[\s,:-]*)?(?:no\s+(?:further\s+)?(?:response|reply|output|action)\s+(?:is\s+)?(?:needed|required)(?:\s+(?:right\s+now|at\s+this\s+time|until\s+the\s+user\s+speaks(?:\s+again)?))?|(?:i\s+(?:will|should|shall|am|'m)\s+|i'll\s+)?(?:silently\s+)?(?:stay|remain)(?:ing)?\s+(?:completely\s+silent(?:\s+(?:right\s+now|until\s+(?:the\s+user\s+speaks(?:\s+again)?|your\s+(?:next\s+)?(?:reply|message|response|question|input|command))))?|silent(?:\s+right\s+now)?(?:\s+until\s+(?:the\s+user\s+speaks(?:\s+again)?|your\s+(?:next\s+)?(?:reply|message|response|question|input|command)))?)|(?:i\s+(?:will|am|'m)\s+|i'll\s+)?(?:silently\s+wait(?:ing)?|wait(?:ing)?\s+silently)(?:\s+(?:attentively\s+)?(?:for|until)\s+(?:the\s+user(?:\s+to\s+speak|\s+speaks(?:\s+again)?)?|your\s+(?:next\s+)?(?:reply|message|response|question|input|command)))?|standing\s+by(?:\s+silently)?(?:\s+for\s+your\s+(?:next\s+)?(?:reply|message|response|question|input|command))?|wait(?:ing)?\s+(?:for|until)\s+the\s+user(?:\s+to\s+speak|\s+speaks(?:\s+again)?)?|emit\s+zero\s+(?:audio|text|tool\s+calls)|the\s+user\s+(?:only\s+made\s+a\s+non[- ]speech|did\s+not\s+speak|has\s+not\s+spoken)\b[^.!?]*)|to\s+maintain\s+(?:natural\s+)?conversational\s+flow(?:\s+until\s+the\s+user\s+speaks(?:\s+again)?)?)(?:[.!?…]+|$)/gi;

export function isMetaInstructionNarration(text: string): boolean {
    if (!text || !text.trim()) return false;
    META_INSTRUCTION_NARRATION_REGEX.lastIndex = 0;
    return META_INSTRUCTION_NARRATION_REGEX.test(text);
}

export function sanitizeTranscriptChunk(text: string): string {
    META_INSTRUCTION_NARRATION_REGEX.lastIndex = 0;
    return text
        .replace(NON_SPEECH_MARKER_REGEX, "")
        .replace(META_INSTRUCTION_NARRATION_REGEX, " ")
        .replace(THOUGHT_HEADING_REGEX, " ");
}

function stripIncompleteStreamingMarker(text: string): string {
    return sanitizeTranscriptChunk(text).replace(/(?:<|\[|\{|\(|＜|&lt;)[^>\}\)\]＞\n]{0,60}$/g, "");
}

function normalizeNonSpeechText(text: string): string {
    return text
        .replace(/[`"'“”‘’<>＜＞\[\]{}()]/g, " ")
        .replace(/[_-]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function isPendingNonSpeechPrefix(text: string): boolean {
    const t = normalizeNonSpeechText(text);
    if (!t) return true;
    const candidates = [
        "no",
        "no speech",
        "no speech detected",
        "no speech heard",
        "no audio",
        "no user speech",
        "no voice",
        "silence",
        "silence detected",
        "inaudible",
        "unintelligible",
        "background",
        "background noise",
        "background music",
        "ambient noise",
        "nothing",
        "nothing said",
        "nothing heard",
    ];
    if (candidates.some((c) => c === t || (t.length >= 2 && c.startsWith(t)))) {
        return true;
    }
    const metaCandidates: Array<{ phrase: string; minLen: number }> = [
        { phrase: "to maintain natural conversational flow", minLen: 10 },
        { phrase: "to maintain conversational flow", minLen: 10 },
        { phrase: "no further response is needed", minLen: 10 },
        { phrase: "no response is needed", minLen: 11 },
        { phrase: "no response needed", minLen: 11 },
        { phrase: "i will remain silent until", minLen: 13 },
        { phrase: "i should stay silent until", minLen: 13 },
        { phrase: "silently waiting for your reply", minLen: 8 },
        { phrase: "silently waiting for your message", minLen: 8 },
        { phrase: "silently waiting for your response", minLen: 8 },
        { phrase: "waiting silently for your reply", minLen: 8 },
        { phrase: "i will silently wait", minLen: 11 },
        { phrase: "standing by silently", minLen: 11 },
    ];
    return metaCandidates.some(({ phrase, minLen }) => t.length >= minLen && phrase.startsWith(t));
}

export function isStandaloneNoSpeechOutput(text: string): boolean {
    const cleaned = sanitizeTranscriptChunk(text).trim();
    if (!cleaned) return true;
    // Pure punctuation / symbols left after stripping tags (e.g. `""`, `.`, `-`)
    if (!/[\p{L}\p{N}]/u.test(cleaned)) return true;
    const normalized = normalizeNonSpeechText(cleaned).replace(/[.!?,:;~]+$/g, "").trim();
    if (!normalized) return true;
    return /^(?:no\s+(?:speech|audio|user\s+speech|voice)(?:\s+(?:detected|heard|found))?|nospeech|silence(?:\s+detected)?|background\s+(?:noise|music|sound)|ambient\s+noise|inaudible|unintelligible|nothing\s+(?:said|heard|spoken))$/i.test(normalized);
}

function isConfirmedNoSpeechTurnText(rawText: string): boolean {
    if (EXPLICIT_NO_SPEECH_TAG_REGEX.test(rawText) && isStandaloneNoSpeechOutput(rawText)) {
        return true;
    }
    if (isMetaInstructionNarration(rawText) && isStandaloneNoSpeechOutput(rawText)) {
        return true;
    }
    const stripped = sanitizeTranscriptChunk(rawText).trim();
    if (!stripped) return EXPLICIT_NO_SPEECH_TAG_REGEX.test(rawText) || isMetaInstructionNarration(rawText);
    const normalized = normalizeNonSpeechText(stripped).replace(/[.!?,:;~]+$/g, "").trim();
    return /^(?:no\s+(?:speech|audio|user\s+speech|voice)(?:\s+(?:detected|heard|found))?|nospeech|silence(?:\s+detected)?|inaudible|unintelligible|nothing\s+(?:said|heard|spoken))$/i.test(normalized);
}

export interface MusicControlResult {
    status: 'playing' | 'stopped' | 'not_found' | 'needs_confirmation' | 'superseded' | 'error';
    title?: string;
    artist?: string;
    queueLength?: number;
    reason?: 'no_title_match';
    hasAlternatives?: boolean;
    candidateCount?: number;
}

export type QueueControlAction =
    | 'next'
    | 'previous'
    | 'add'
    | 'remove'
    | 'move'
    | 'show'
    | 'hide'
    | 'clear';

export interface QueueControlArgs {
    songs?: string[];
    target?: string;
    position?: number;
    before?: string;
    after?: string;
    to?: string;
    next?: boolean;
    [key: string]: unknown;
}

export interface QueueControlResult {
    status: string;
    nowPlaying?: string | null;
    queue?: string[];
    removed?: string | null;
}

export type PlaybackControlAction = 'pause' | 'resume' | 'restart' | 'seek';

export interface PlaybackControlArgs {
    seconds?: number;
    offset_seconds?: number;
}

export interface PlaybackControlResult {
    status: 'paused' | 'playing' | 'restarted' | 'seeked' | 'no_active_song' | 'error';
    nowPlaying?: string | null;
}

export interface VideoControlResult {
    status: 'playing' | 'not_found' | 'needs_confirmation' | 'superseded' | 'error';
    title?: string;
    channel?: string;
    durationSec?: number;
    description?: string;
    chapters?: Array<{ timeSec: number; label: string }>;
    reason?: 'no_title_match';
    hasAlternatives?: boolean;
    candidateCount?: number;
}

export type MediaOptionsAction = 'show' | 'select' | 'dismiss';

export interface MediaOptionsArgs {
    search_query?: string;
    media_type?: 'music' | 'video';
}

export interface MediaOptionsResult {
    status: 'shown' | 'playing' | 'dismissed' | 'empty' | 'not_found' | 'invalid_index' | 'error';
    count?: number;
    mediaType?: 'music' | 'video';
    options?: Array<{ index: number; title: string; subtitle: string; durationSec?: number }>;
    title?: string;
}

export type AppControlSetting =
    | 'captions'
    | 'video_captions'
    | 'status_overlay'
    | 'settings_panel'
    | 'camera_enabled'
    | 'noise_suppression'
    | 'auto_gain_control'
    | 'mic_muted';

export interface VideoContextResult {
    status: 'ok' | 'no_active_video';
    title?: string;
    channel?: string;
    durationSec?: number;
    currentTimeSec?: number;
    description?: string;
    chapters?: Array<{ timeSec: number; label: string }>;
    transcript?: string;
    transcriptAvailable?: boolean;
    videoCaptions?: boolean;
}

export interface AppControlArgs {
    action: 'get_state' | 'set_setting';
    setting?: AppControlSetting;
    enabled?: boolean;
}

export interface AppControlResult {
    status: 'ok' | 'invalid_setting' | 'error';
    state?: Record<string, unknown>;
    error?: string;
}

export interface WebSearchArgs {
    query: string;
    urls?: string[];
}

export interface WebSearchResult {
    status: 'ok' | 'no_results' | 'error';
    found?: boolean;
    query?: string;
    mode?: WebSearchMode;
    answer?: string;
    summary?: string;
    sources?: WebSearchSource[];
    results?: WebSearchResultItem[];
    cached?: boolean;
    error?: string;
    message?: string;
    quotaExceeded?: boolean;
}

interface ServiceConfig {
    onAudioData: (buffer: AudioBuffer) => void;
    onInputTranscript?: (text: string) => void;
    onModelText?: (text: string) => void;
    onFaceUpdate: (emotion: EmoEmotion, config: DynamicFaceConfig) => void;
    onInterrupted: (source?: 'server' | 'suppressed') => void;
    onTurnComplete: (info?: { isToolOnlySubTurn?: boolean }) => void;
    onConnected?: () => void;
    onDisconnected?: (reason?: string) => void;
    onError?: (message: string) => void;
    onRobotControl?: (action: string, duration?: number) => Promise<void>;
    onToggleMute?: (muted: boolean) => void;
    onToggleCamera?: (active: boolean) => void;
    onAppControl?: (
        args: AppControlArgs
    ) => Promise<AppControlResult | void> | AppControlResult | void;
    onMusicControl?: (action: 'start' | 'stop', metadata?: {
        search_query?: string;
        tempo?: number;
        genre?: string;
        chords?: string[];
        key?: string;
        mode?: 'original' | 'karaoke';
        start_offset?: number;
        queue?: string[];
        confirmed?: boolean;
    }) => Promise<MusicControlResult | void> | MusicControlResult | void;
    onQueueControl?: (
        action: QueueControlAction,
        args?: QueueControlArgs
    ) => Promise<QueueControlResult | void> | QueueControlResult | void;
    onPlaybackControl?: (
        action: PlaybackControlAction,
        args?: PlaybackControlArgs
    ) => Promise<PlaybackControlResult | void> | PlaybackControlResult | void;
    onVideoPlay?: (metadata: {
        search_query: string;
        start_offset?: number;
        confirmed?: boolean;
    }) => Promise<VideoControlResult | void> | VideoControlResult | void;
    onMediaOptions?: (
        action: MediaOptionsAction,
        index?: number,
        args?: MediaOptionsArgs
    ) => Promise<MediaOptionsResult | void> | MediaOptionsResult | void;
    onVideoControl?: (fullscreen: boolean) => Promise<Record<string, unknown> | void> | Record<string, unknown> | void;
    onGetVideoContext?: (topic?: string) => Promise<VideoContextResult | void> | VideoContextResult | void;
    onEdgeCheck?: (direction: string) => Promise<{ detected: boolean; direction?: string; distance?: number }>;
    onWebSearch?: (
        args: WebSearchArgs
    ) => Promise<WebSearchResult | void> | WebSearchResult | void;
    onWorkspaceGmailSearch?: (
        args: WorkspaceGmailSearchArgs
    ) => Promise<WorkspaceGmailSearchResult | void> | WorkspaceGmailSearchResult | void;
    onWorkspaceCalendarList?: (
        args: WorkspaceCalendarListArgs
    ) => Promise<WorkspaceCalendarListResult | void> | WorkspaceCalendarListResult | void;
    onWorkspaceTasksList?: (
        args: WorkspaceTasksListArgs
    ) => Promise<WorkspaceTasksListResult | void> | WorkspaceTasksListResult | void;
    onWorkspaceTasksCreate?: (
        args: WorkspaceTasksCreateArgs
    ) => Promise<WorkspaceTasksCreateResult | void> | WorkspaceTasksCreateResult | void;
    onWorkspaceContactsSearch?: (
        args: WorkspaceContactsSearchArgs
    ) => Promise<WorkspaceContactsSearchResult | void> | WorkspaceContactsSearchResult | void;
    onInitiatePhoneCall?: (
        args: InitiatePhoneCallArgs
    ) => Promise<InitiatePhoneCallResult | void> | InitiatePhoneCallResult | void;
    onCommandToolCall?: (toolName: string) => void;
    onEmptyOrNoSpeechModelTurn?: (
        reason: 'suppressed_non_speech' | 'empty_turn',
        info?: { userTranscript?: string }
    ) => void;
    manualVad?: boolean;
    personality?: CattechPersonality;
}

export type CattechPersonality = 'assistant' | 'pet';
export const PERSONALITY_STORAGE_KEY = 'cattech_personality';

export function readStoredPersonality(): CattechPersonality {
    try {
        const stored = localStorage.getItem(PERSONALITY_STORAGE_KEY);
        return stored === 'pet' ? 'pet' : 'assistant';
    } catch {
        return 'assistant';
    }
}

export class GeminiLiveService {
    private config: ServiceConfig;
    private audioContext: AudioContext;
    private isConnected: boolean = false;
    private websocket: WebSocket | null = null;
    private hasSentSetup: boolean = false;
    private hasSentSetupMessage: boolean = false;
    private setupAckTimeoutId: any = null;
    private pendingOutboundMessages: string[] = [];
    private readonly maxPendingOutboundMessages: number = 64;
    private readonly maxSocketBufferedBytes: number = 512 * 1024;

    private lastUserInput: string = "";
    private lastAIResponse: string = "";
    private currentInputTranscript: string = "";
    private currentTurnTranscript: string = "";
    private conversationSummary: string[] = [];

    // Reconnection State
    private isIntentionalDisconnect: boolean = false;
    private isFatalError: boolean = false;
    private hasEstablishedInitialSession: boolean = false;
    private reconnectAttempts: number = 0;
    private maxReconnectAttempts: number = 5;
    private reconnectTimeoutId: ReturnType<typeof setTimeout> | null = null;
    private stableConnectionTimerId: ReturnType<typeof setTimeout> | null = null;
    private readonly baseDelay: number = 1000;
    private readonly maxDelay: number = 15000;

    // Input & Message Processing State
    private thinkingTimeoutId: any = null;
    private lastInputTime: number = 0;
    private isProcessingInput: boolean = false;
    private messageQueue: any[] = [];
    private isProcessingQueue: boolean = false;

    private isInThinkingState: boolean = false;
    private lastFaceEmotion: EmoEmotion | null = null;
    private lastFaceUpdateAt: number = 0;
    private hasAudioStartedInTurn: boolean = false;
    private hasSpeechOrTextInTurn: boolean = false;
    private hasToolCallInTurn: boolean = false;
    private suppressDuplicateTurn: boolean = false;
    private suppressNonSpeechTurn: boolean = false;
    private emittedCaptionInTurn: boolean = false;
    private lastEmittedCaptionText: string = "";
    private reportedEmptyOrNoSpeechInTurn: boolean = false;
    private lastLoggedUserTranscript: string = "";
    private lastCompletedAiTurn: LastCompletedAiTurn | null = null;
    private pendingDuplicateCheckAudio: AudioBuffer[] = [];
    private pendingDuplicateAudioFlushTimerId: ReturnType<typeof setTimeout> | null = null;
    private duplicateTurnDecisionMade: boolean = false;
    private readonly maxPendingDuplicateCheckAudio: number = 48;
    private cancelledToolCallIds: Set<string> = new Set();
    private pendingFaceUpdate: {
        emotion: EmoEmotion;
        config: DynamicFaceConfig;
        timerId: ReturnType<typeof setTimeout>;
    } | null = null;
    private lastMusicToolStart: {
        queryKey: string;
        mode: string;
        startOffset: number;
        at: number;
    } | null = null;

    private memorySessionId: string = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    private lastContactSearchResult: WorkspaceContactsSearchResult | null = null;

    constructor(audioContext: AudioContext, config: ServiceConfig) {
        this.audioContext = audioContext;
        this.config = config;
    }

    async connect() {
        this.isIntentionalDisconnect = false;
        this.isFatalError = false;
        this.hasEstablishedInitialSession = false;
        this.reconnectAttempts = 0;
        this.hasSentSetup = false;
        this.hasSentSetupMessage = false;
        this.pendingOutboundMessages = [];
        this.messageQueue = [];
        this.cancelledToolCallIds.clear();
        this.currentInputTranscript = "";
        this.currentTurnTranscript = "";
        this.hasSpeechOrTextInTurn = false;
        this.hasToolCallInTurn = false;
        this.suppressDuplicateTurn = false;
        this.suppressNonSpeechTurn = false;
        this.emittedCaptionInTurn = false;
        this.lastEmittedCaptionText = "";
        this.reportedEmptyOrNoSpeechInTurn = false;
        this.lastLoggedUserTranscript = "";
        this.lastCompletedAiTurn = null;
        this.clearPendingDuplicateAudio();
        this.duplicateTurnDecisionMade = false;
        this.lastContactSearchResult = null;

        if (this.reconnectTimeoutId) {
            clearTimeout(this.reconnectTimeoutId);
            this.reconnectTimeoutId = null;
        }
        if (this.stableConnectionTimerId) {
            clearTimeout(this.stableConnectionTimerId);
            this.stableConnectionTimerId = null;
        }

        // Fresh session must not replay reconnect events or stale turns from a previous run.
        this.conversationSummary = [];
        this.memorySessionId = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
        try {
            seedLegacyRecentConversation();
            localStorage.removeItem("cattech_reconnect_trigger");
            localStorage.removeItem("cattech_reconnect_pending_input");
            localStorage.removeItem("cattech_recent_conversation");
        } catch {
            // Ignore storage errors
        }

        await this.ensureBridgeReady();

        let lastErr: unknown = null;
        for (let attempt = 0; attempt < 3; attempt++) {
            if (this.isIntentionalDisconnect || this.isFatalError) {
                return;
            }
            if (attempt > 0) {
                await this.waitMs(attempt * 500);
                if (this.isIntentionalDisconnect || this.isFatalError) {
                    return;
                }
            }
            try {
                await this.connectToServer(false);
                if (!this.isIntentionalDisconnect && !this.isFatalError) {
                    this.hasEstablishedInitialSession = true;
                }
                return;
            } catch (err) {
                lastErr = err;
                if (this.isIntentionalDisconnect || this.isFatalError) {
                    throw err;
                }
                console.warn(
                    `[GeminiService] Initial connection attempt ${attempt + 1} failed:`,
                    err instanceof Error ? err.message : err
                );
            }
        }

        throw (lastErr instanceof Error ? lastErr : new Error("WebSocket connection failed before session started."));
    }

    private waitMs(ms: number) {
        return new Promise<void>(resolve => setTimeout(resolve, ms));
    }

    private async ensureBridgeReady() {
        if (typeof fetch !== "function") {
            return;
        }
        for (let attempt = 0; attempt < 4; attempt++) {
            if (this.isIntentionalDisconnect || this.isFatalError) {
                return;
            }
            try {
                const res = await fetch("/api/health", {
                    cache: "no-store",
                    credentials: "same-origin",
                    redirect: "manual",
                });
                if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
                    this.isFatalError = true;
                    throw new Error("Session authorization expired. Please reload the page and tap again.");
                }
                const ct = res.headers.get("content-type") || "";
                if (res.ok && ct.includes("application/json")) {
                    const data = await res.json().catch(() => null);
                    if (data && data.ok) {
                        return;
                    }
                }
            } catch (err) {
                if (this.isFatalError) {
                    throw err;
                }
            }
            if (attempt < 3) {
                await this.waitMs(700);
            }
        }
    }

    sendAudioChunk(float32Data: Float32Array, hasActiveSpeech = true) {
        const int16Data = this.float32ToInt16(float32Data);
        const base64Audio = arrayBufferToBase64(int16Data.buffer as ArrayBuffer);

        const msg = {
            type: "audio",
            data: base64Audio,
        };

        try {
            const sent = this.sendMessageWhenReady(msg, true);
            if (!sent) {
                return;
            }

            if (hasActiveSpeech && this.lastCompletedAiTurn) {
                this.lastCompletedAiTurn.hadNewAudioAfter = true;
            }

            const now = Date.now();

            // Track timing without fabricating fake user speech on silent/ambient audio chunks
            if (!this.isProcessingInput) {
                this.lastInputTime = now;
                this.isProcessingInput = true;

                if (this.thinkingTimeoutId) {
                    clearTimeout(this.thinkingTimeoutId);
                }
            }
        } catch (e) {
            console.error("Failed to send audio chunk", e);
        }
    }

    sendImageChunk(base64Image: string) {
        const msg = {
            type: "video",
            data: base64Image,
        };

        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to send image chunk", e);
        }
    }

    sendText(text: string) {
        if (this.lastCompletedAiTurn) {
            this.lastCompletedAiTurn.hadNewInputAfter = true;
        }
        const msg = {
            type: "text",
            text,
        };

        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to send text", e);
        }
    }

    sendPetPersonaUpdate(config: PetPersonaConfig) {
        if (readStoredPersonality() !== "pet") {
            return;
        }
        const resolved = resolveEffectivePetPersonaConfig("pet", config).config;
        if (this.websocket?.readyState === WebSocket.OPEN) {
            try {
                this.websocket.send(JSON.stringify({
                    type: "petPersonaUpdate",
                    petPersona: resolved,
                }));
            } catch {
                // Ignore socket write errors
            }
        }
    }

    sendUserTranscript(text: string) {
        const transcript = text.trim();
        if (!transcript) {
            return;
        }

        if (this.lastCompletedAiTurn) {
            this.lastCompletedAiTurn.hadNewInputAfter = true;
        }
        this.lastUserInput = transcript;
        this.lastInputTime = Date.now();
        this.isProcessingInput = true;

        if (this.websocket?.readyState === WebSocket.OPEN) {
            try {
                this.websocket.send(JSON.stringify({
                    type: "contextUpdate",
                    lastUserInput: transcript,
                }));
            } catch {
                // Ignore socket write errors
            }
        }

        if (this.thinkingTimeoutId) {
            clearTimeout(this.thinkingTimeoutId);
            this.thinkingTimeoutId = null;
        }

        const msg = {
            type: "text",
            text: transcript,
        };

        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to send user transcript", e);
        }
    }

    completeAudioTurn() {
        this.flushUserChatLog();
        const msg = {
            type: "audioStreamEnd",
        };

        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to complete audio turn", e);
        }
    }

    sendActivityStart() {
        const msg = {
            type: "activityStart",
        };
        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to send activityStart", e);
        }
    }

    sendActivityEnd() {
        this.flushUserChatLog();
        const msg = {
            type: "activityEnd",
        };
        try {
            this.sendMessageWhenReady(msg);
        } catch (e) {
            console.error("Failed to send activityEnd", e);
        }
    }

    disconnect() {
        this.isIntentionalDisconnect = true;
        this.isConnected = false;
        this.hasSentSetup = false;
        this.hasSentSetupMessage = false;
        this.hasEstablishedInitialSession = false;
        this.pendingOutboundMessages = [];
        this.messageQueue = [];
        this.cancelledToolCallIds.clear();
        this.currentInputTranscript = "";
        this.currentTurnTranscript = "";

        if (this.reconnectTimeoutId) {
            clearTimeout(this.reconnectTimeoutId);
            this.reconnectTimeoutId = null;
        }

        if (this.stableConnectionTimerId) {
            clearTimeout(this.stableConnectionTimerId);
            this.stableConnectionTimerId = null;
        }

        if (this.setupAckTimeoutId) {
            clearTimeout(this.setupAckTimeoutId);
            this.setupAckTimeoutId = null;
        }

        if (this.thinkingTimeoutId) {
            clearTimeout(this.thinkingTimeoutId);
            this.thinkingTimeoutId = null;
        }

        this.clearPendingFaceUpdate();
        this.clearPendingDuplicateAudio();
        this.duplicateTurnDecisionMade = false;
        this.lastMusicToolStart = null;
        this.hasAudioStartedInTurn = false;
        this.hasSpeechOrTextInTurn = false;
        this.hasToolCallInTurn = false;
        this.isInThinkingState = false;
        this.suppressDuplicateTurn = false;
        this.suppressNonSpeechTurn = false;
        this.emittedCaptionInTurn = false;
        this.lastEmittedCaptionText = "";
        this.reportedEmptyOrNoSpeechInTurn = false;
        this.lastLoggedUserTranscript = "";
        this.lastCompletedAiTurn = null;

        if (this.websocket) {
            this.websocket.onopen = null;
            this.websocket.onmessage = null;
            this.websocket.onclose = null;
            this.websocket.onerror = null;
            try {
                this.websocket.close();
            } catch {
                // Ignore
            }
            this.websocket = null;
        }
        console.log("[GeminiService] Disconnected");
    }

    private sendMessageWhenReady(msg: Record<string, unknown>, isAudioChunk = false): boolean {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN) {
            return false;
        }

        if (isAudioChunk) {
            if (this.websocket.bufferedAmount > this.maxSocketBufferedBytes) {
                return false;
            }
        }

        const payload = JSON.stringify(msg);

        if (!this.hasSentSetup) {
            if (!this.hasSentSetupMessage) {
                return false;
            }

            if (this.pendingOutboundMessages.length >= this.maxPendingOutboundMessages) {
                this.pendingOutboundMessages.shift();
            }
            this.pendingOutboundMessages.push(payload);
            return false;
        }

        this.websocket.send(payload);
        return true;
    }

    private clearPendingFaceUpdate() {
        if (this.pendingFaceUpdate) {
            clearTimeout(this.pendingFaceUpdate.timerId);
            this.pendingFaceUpdate = null;
        }
    }

    private commitFaceUpdate(emotion: EmoEmotion, config: DynamicFaceConfig) {
        this.lastFaceEmotion = emotion;
        this.lastFaceUpdateAt = Date.now();
        this.config.onFaceUpdate(emotion, config);
    }

    private flushPendingFaceUpdate() {
        if (!this.pendingFaceUpdate) return;
        const { emotion, config, timerId } = this.pendingFaceUpdate;
        clearTimeout(timerId);
        this.pendingFaceUpdate = null;
        this.commitFaceUpdate(emotion, config);
    }

    private clearPendingDuplicateAudio() {
        if (this.pendingDuplicateAudioFlushTimerId) {
            clearTimeout(this.pendingDuplicateAudioFlushTimerId);
            this.pendingDuplicateAudioFlushTimerId = null;
        }
        this.pendingDuplicateCheckAudio = [];
    }

    private emitDecodedAudioBuffer(audioBuffer: AudioBuffer) {
        this.hasAudioStartedInTurn = true;
        this.hasSpeechOrTextInTurn = true;
        if (this.pendingFaceUpdate) {
            this.flushPendingFaceUpdate();
        }

        this.config.onAudioData(audioBuffer);

        if (!this.lastAIResponse) {
            this.lastAIResponse = "[AI responded - audio output generated]";
            if (this.thinkingTimeoutId) {
                clearTimeout(this.thinkingTimeoutId);
                this.thinkingTimeoutId = null;
            }
        }
    }

    private flushPendingDuplicateAudio() {
        if (this.pendingDuplicateAudioFlushTimerId) {
            clearTimeout(this.pendingDuplicateAudioFlushTimerId);
            this.pendingDuplicateAudioFlushTimerId = null;
        }
        if (this.pendingDuplicateCheckAudio.length === 0) return;
        const buffered = this.pendingDuplicateCheckAudio;
        this.pendingDuplicateCheckAudio = [];
        for (const audioBuffer of buffered) {
            if (this.suppressDuplicateTurn || this.suppressNonSpeechTurn) {
                break;
            }
            this.emitDecodedAudioBuffer(audioBuffer);
        }
    }

    private shouldApplyFaceUpdate(targetEmotion: EmoEmotion, isMidSpeech: boolean): boolean {
        const now = Date.now();
        const elapsed = now - this.lastFaceUpdateAt;
        const isDuplicateStandard =
            targetEmotion !== EmoEmotion.DYNAMIC &&
            this.lastFaceEmotion === targetEmotion &&
            elapsed < 400;

        if (isDuplicateStandard) {
            return false;
        }

        // Prevent rapid jitter within 500ms while still allowing genuine emotion shifts during speech
        if (
            isMidSpeech &&
            targetEmotion !== EmoEmotion.NAP &&
            targetEmotion !== EmoEmotion.SCARED &&
            elapsed < 500
        ) {
            return false;
        }

        return true;
    }

    private flushPendingOutboundMessages() {
        if (!this.websocket || this.websocket.readyState !== WebSocket.OPEN || !this.hasSentSetup) {
            return;
        }

        while (this.pendingOutboundMessages.length > 0) {
            const payload = this.pendingOutboundMessages.shift();
            if (!payload) continue;
            this.websocket.send(payload);
        }
    }

    private markSetupReady(source: string) {
        if (this.hasSentSetup) return;

        this.hasSentSetup = true;
        this.isConnected = true;

        if (this.setupAckTimeoutId) {
            clearTimeout(this.setupAckTimeoutId);
            this.setupAckTimeoutId = null;
        }

        if (this.stableConnectionTimerId) {
            clearTimeout(this.stableConnectionTimerId);
        }
        // Only reset backoff counter once connection stays healthy for 5 seconds
        this.stableConnectionTimerId = setTimeout(() => {
            this.stableConnectionTimerId = null;
            if (this.isConnected && !this.isIntentionalDisconnect) {
                this.reconnectAttempts = 0;
            }
        }, 5000);

        console.log(`[GeminiWebSocket] Session ready (${source})`);
        this.flushPendingOutboundMessages();
        this.config.onConnected?.();
    }

    private logChatLine(speaker: "user" | "cattech", text: string, interrupted = false) {
        const clean = text.replace(/\s+/g, " ").trim();
        if (!clean) return;
        const timestamp = new Date().toLocaleTimeString();
        const suffix = interrupted ? " (interrupted)" : "";
        console.log(`[${timestamp}] [chat] ${speaker}: "${clean}"${suffix}`);
    }

    private flushUserChatLog() {
        const candidate = (this.currentInputTranscript || this.lastUserInput || "").trim();
        if (!candidate || isStandaloneNoSpeechOutput(candidate) || isPendingNonSpeechPrefix(candidate)) {
            return;
        }
        const clean = candidate.replace(/\s+/g, " ").trim();
        if (!clean || clean === this.lastLoggedUserTranscript) {
            return;
        }
        this.lastLoggedUserTranscript = clean;
        this.logChatLine("user", clean);
    }

    private resolveModelChatText(): string {
        const sanitizedTurn = sanitizeTranscriptChunk(this.currentTurnTranscript).trim();
        if (sanitizedTurn) return sanitizedTurn;
        const rawTurn = this.currentTurnTranscript.trim();
        if (rawTurn) {
            if (isMetaInstructionNarration(rawTurn) || isConfirmedNoSpeechTurnText(rawTurn) || isStandaloneNoSpeechOutput(rawTurn)) {
                return "";
            }
            return rawTurn;
        }
        const lastAi = this.lastAIResponse.trim();
        if (lastAi && lastAi !== "[AI responded - audio output generated]") {
            if (isMetaInstructionNarration(lastAi) || isConfirmedNoSpeechTurnText(lastAi) || isStandaloneNoSpeechOutput(lastAi)) {
                return "";
            }
            return sanitizeTranscriptChunk(lastAi).trim() || lastAi;
        }
        return "";
    }

    private updateConversationContext(speaker: "user" | "ai", content: string) {
        const timestamp = new Date().toLocaleTimeString();
        const entry = `[${timestamp}] ${speaker.toUpperCase()}: ${content}`;

        this.conversationSummary.push(entry);

        if (this.conversationSummary.length > 20) {
            this.conversationSummary = this.conversationSummary.slice(-20);
        }

        const summary = this.conversationSummary.join("\n");
        try {
            localStorage.setItem("cattech_recent_conversation", summary);
            const updatedMemory = appendMemoryTurn(
                loadMemorySessions(),
                this.memorySessionId,
                speaker,
                content
            );
            saveMemorySessions(updatedMemory);
        } catch {
            // Ignore storage errors
        }

        if (this.websocket?.readyState === WebSocket.OPEN) {
            try {
                this.websocket.send(JSON.stringify({
                    type: "contextUpdate",
                    conversation: summary,
                    lastUserInput: this.lastUserInput,
                }));
            } catch {
                // Ignore socket write errors
            }
        }

        console.log(`[GeminiService] Context updated: ${speaker} - ${content.substring(0, 50)}...`);
    }

    pushSafetyContextNote(note: string) {
        const clean = note.trim();
        if (!clean) return;
        const timestamp = new Date().toLocaleTimeString();
        this.conversationSummary.push(`[${timestamp}] SAFETY: ${clean}`);
        if (this.conversationSummary.length > 20) {
            this.conversationSummary = this.conversationSummary.slice(-20);
        }
        if (this.websocket?.readyState === WebSocket.OPEN) {
            try {
                this.websocket.send(JSON.stringify({
                    type: "contextUpdate",
                    conversation: this.conversationSummary.join("\n"),
                }));
            } catch {
                // Ignore socket write errors
            }
        }
    }

    private buildReconnectInstruction(isReconnection: boolean): string {
        let hadPendingInput = false;
        let pendingUserInput = "";
        try {
            localStorage.removeItem("cattech_reconnect_trigger");
            hadPendingInput =
                isReconnection && (localStorage.getItem("cattech_reconnect_pending_input") === "true");
            pendingUserInput = (localStorage.getItem("cattech_reconnect_last_user_input") || "").trim();
            localStorage.removeItem("cattech_reconnect_pending_input");
            localStorage.removeItem("cattech_reconnect_last_user_input");
        } catch {
            // Ignore storage errors
        }

        if (pendingUserInput) {
            return `\n\n**CONTEXT UPDATE:** The connection was seamlessly refreshed. The user was speaking to you and said: "${pendingUserInput}". Respond directly to what they said in the context of the recent conversation above. Do not greet, apologize, or ask them to repeat.`;
        }

        if (hadPendingInput) {
            return `\n\n**CONTEXT UPDATE:** The connection was seamlessly refreshed. Continue listening attentively to the user or continue naturally based on the recent conversation above. Do not greet, apologize, or mention any reconnection.`;
        }

        // Silent background reconnects must stay quiet and wait passively for the user.
        return "";
    }

    private async connectToServer(isReconnection: boolean) {
        return new Promise<void>((resolve, reject) => {
            if (this.isIntentionalDisconnect || this.isFatalError) {
                resolve();
                return;
            }

            const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
            const url = `${protocol}//${window.location.host}/api/live`;
            let settled = false;
            let hasRejected = false;
            let hadSocketError = false;
            let hadOpen = false;
            let fatalErrorMessage = "";
            let openTimeoutId: ReturnType<typeof setTimeout> | null = null;

            const clearOpenTimeout = () => {
                if (openTimeoutId) {
                    clearTimeout(openTimeoutId);
                    openTimeoutId = null;
                }
            };

            const settleReject = (err: Error) => {
                clearOpenTimeout();
                if (!settled) {
                    settled = true;
                    hasRejected = true;
                    reject(err);
                }
            };

            const settleResolve = () => {
                clearOpenTimeout();
                if (!settled) {
                    settled = true;
                    resolve();
                }
            };

            try {
                const ws = new WebSocket(url);
                this.websocket = ws;

                openTimeoutId = setTimeout(() => {
                    if (!hadOpen && !settled) {
                        hadSocketError = true;
                        try {
                            ws.close();
                        } catch {
                            // Ignore close errors
                        }
                        settleReject(new Error("WebSocket connection timed out before session started."));
                    }
                }, 12000);

                ws.onopen = () => {
                    hadOpen = true;
                    clearOpenTimeout();
                    console.log("[GeminiWebSocket] Connected to server bridge");

                    let storedMemory = "";
                    let recentConversation = "";
                    try {
                        storedMemory = localStorage.getItem("cattech_memory") || "";
                        const rawRecent = isReconnection
                            ? (localStorage.getItem("cattech_recent_conversation") || "")
                            : "";
                        if (rawRecent) {
                            recentConversation = rawRecent
                                .split("\n")
                                .filter(line => !/\[(Searching Music:|Changed face to:|Entered Nap Mode|Stopped Music)/.test(line))
                                .join("\n");
                        }
                    } catch {
                        // Ignore storage errors
                    }

                    const reconnectInstruction = this.buildReconnectInstruction(isReconnection);

                    const personality = readStoredPersonality();
                    const petPersona =
                        personality === "pet"
                            ? resolveEffectivePetPersonaConfig("pet", readStoredPetPersonaConfig()).config
                            : undefined;

                    this.websocket?.send(JSON.stringify({
                        type: "setup",
                        memory: storedMemory,
                        recentConversation,
                        reconnectInstruction,
                        personality,
                        ...(petPersona ? { petPersona } : {}),
                        ...(this.config.manualVad ? { manualVad: true } : {}),
                    }));
                    this.hasSentSetupMessage = true;

                    if (this.setupAckTimeoutId) {
                        clearTimeout(this.setupAckTimeoutId);
                    }
                    this.setupAckTimeoutId = setTimeout(() => {
                        if (this.websocket?.readyState === WebSocket.OPEN && !this.hasSentSetup) {
                            console.warn("[GeminiWebSocket] setupComplete timeout, enabling fallback readiness.");
                            this.markSetupReady("fallback-timeout");
                            settleResolve();
                        }
                    }, 10000);
                };

                this.websocket.onmessage = (event) => {
                    try {
                        const parsed = JSON.parse(event.data);
                        if (parsed?.type === "heartbeat") {
                            if (this.websocket?.readyState === WebSocket.OPEN) {
                                try {
                                    this.websocket.send(JSON.stringify({ type: "heartbeatAck" }));
                                } catch {
                                    // Ignore heartbeat ack errors while closing
                                }
                            }
                            return;
                        }
                        if (parsed?.type === "setupComplete") {
                            this.markSetupReady("setupComplete");
                            settleResolve();
                            return;
                        }
                        if (parsed?.type === "toolCallCancellation" && Array.isArray(parsed.ids)) {
                            for (const id of parsed.ids) {
                                if (typeof id === "string") {
                                    this.cancelledToolCallIds.add(id);
                                }
                            }
                        }
                        if (parsed?.type === "closed") {
                            return;
                        }
                        if (parsed?.type === "error") {
                            const msg = parsed.message || "Gemini Live error.";
                            const isFatal = Boolean(parsed.fatal) || /api key|unauthorized|forbidden|permission denied|not configured/i.test(msg);
                            if (isFatal) {
                                this.isFatalError = true;
                                this.isIntentionalDisconnect = true;
                                fatalErrorMessage = msg;
                            }
                            if (!settled) {
                                if (isFatal && isReconnection) {
                                    this.config.onError?.(msg);
                                    this.config.onDisconnected?.(msg);
                                }
                                settleReject(new Error(msg));
                            } else if (isFatal) {
                                this.config.onError?.(msg);
                                this.config.onDisconnected?.(msg);
                                this.disconnect();
                            } else {
                                console.warn("[GeminiWebSocket] Transient upstream error:", msg);
                            }
                            return;
                        }
                    } catch {
                        // Fall through to queue
                    }

                    this.messageQueue.push(event);
                    this.processQueue();
                };

                this.websocket.onerror = () => {
                    hadSocketError = true;
                };

                ws.onclose = (ev) => {
                    clearOpenTimeout();
                    console.log(`[GeminiWebSocket] Closed: Code=${ev.code}, Reason=${ev.reason}`);
                    const wasSettled = settled;
                    this.isConnected = false;
                    this.hasSentSetup = false;
                    this.hasSentSetupMessage = false;
                    this.pendingOutboundMessages = [];
                    this.messageQueue = [];

                    if (this.setupAckTimeoutId) {
                        clearTimeout(this.setupAckTimeoutId);
                        this.setupAckTimeoutId = null;
                    }
                    if (this.stableConnectionTimerId) {
                        clearTimeout(this.stableConnectionTimerId);
                        this.stableConnectionTimerId = null;
                    }

                    const hadUserInput = !!this.lastUserInput;
                    const hadAIResponse = !!this.lastAIResponse;

                    this.flushUserChatLog();
                    const closingAiText = this.resolveModelChatText();
                    if (closingAiText) {
                        this.logChatLine("cattech", closingAiText, true);
                    }
                    this.lastLoggedUserTranscript = "";

                    if (hadUserInput) {
                        this.updateConversationContext("user", this.lastUserInput);
                    }
                    if (hadAIResponse) {
                        this.updateConversationContext("ai", this.lastAIResponse + " [interrupted - connection lost]");
                    }

                    try {
                        if (hadUserInput && !hadAIResponse) {
                            localStorage.setItem("cattech_reconnect_pending_input", "true");
                            localStorage.setItem("cattech_reconnect_last_user_input", this.lastUserInput);
                        } else {
                            localStorage.removeItem("cattech_reconnect_pending_input");
                            localStorage.removeItem("cattech_reconnect_last_user_input");
                        }
                    } catch {
                        // Ignore storage errors
                    }

                    this.lastUserInput = "";
                    this.lastAIResponse = "";
                    this.currentInputTranscript = "";
                    this.currentTurnTranscript = "";
                    this.isProcessingInput = false;
                    this.clearPendingFaceUpdate();
                    this.clearPendingDuplicateAudio();
                    this.duplicateTurnDecisionMade = false;
                    this.hasAudioStartedInTurn = false;
                    this.hasSpeechOrTextInTurn = false;
                    this.hasToolCallInTurn = false;
                    this.isInThinkingState = false;
                    this.suppressDuplicateTurn = false;
                    this.suppressNonSpeechTurn = false;
                    this.reportedEmptyOrNoSpeechInTurn = false;
                    this.lastCompletedAiTurn = null;
                    this.websocket = null;

                    if (!wasSettled) {
                        if (this.isIntentionalDisconnect && !this.isFatalError) {
                            settleResolve();
                            return;
                        }
                        const reason =
                            fatalErrorMessage ||
                            ev.reason ||
                            (hadSocketError || !hadOpen
                                ? "WebSocket connection failed before session started."
                                : "Connection closed before session started.");
                        settleReject(new Error(reason));
                        return;
                    }

                    if (hasRejected) {
                        return;
                    }

                    if (!this.isIntentionalDisconnect && !this.isFatalError && this.hasEstablishedInitialSession) {
                        const isNormalClosure = ev.code === 1000 || ev.code === 1005;
                        this.attemptReconnect(isNormalClosure);
                    }
                };
            } catch (e: any) {
                settleReject(e instanceof Error ? e : new Error("Failed to open WebSocket."));
            }
        });
    }

    private attemptReconnect(isNormalClosure = false) {
        if (this.isIntentionalDisconnect || this.isFatalError || !this.hasEstablishedInitialSession) {
            return;
        }

        if (this.reconnectTimeoutId) {
            clearTimeout(this.reconnectTimeoutId);
            this.reconnectTimeoutId = null;
        }

        if (!isNormalClosure && this.reconnectAttempts >= this.maxReconnectAttempts) {
            console.warn("[GeminiService] Max reconnection attempts reached. Giving up.");
            const message = "Lost connection to Gemini Live session. Tap to reconnect.";
            this.isIntentionalDisconnect = true;
            this.hasEstablishedInitialSession = false;
            this.config.onError?.(message);
            this.config.onDisconnected?.(message);
            return;
        }

        const delay = isNormalClosure
            ? 250
            : Math.min(
                this.baseDelay * Math.pow(2, this.reconnectAttempts),
                this.maxDelay
            ) + (Math.random() * 500);

        if (!isNormalClosure) {
            this.reconnectAttempts++;
        } else {
            this.reconnectAttempts = 0;
        }

        console.log(`[GeminiService] Reconnecting in ${Math.round(delay)}ms...${isNormalClosure ? " (session refresh)" : ` (Attempt ${this.reconnectAttempts}/${this.maxReconnectAttempts})`}`);

        this.reconnectTimeoutId = setTimeout(() => {
            this.reconnectTimeoutId = null;
            if (this.isIntentionalDisconnect || this.isFatalError) return;

            this.connectToServer(true).catch(e => {
                if (this.isIntentionalDisconnect || this.isFatalError) {
                    return;
                }
                console.warn(
                    `[GeminiService] Reconnection attempt failed:`,
                    e instanceof Error ? e.message : e
                );
                this.attemptReconnect(false);
            });
        }, delay);
    }

    private async processQueue() {
        if (this.isProcessingQueue || this.messageQueue.length === 0) return;

        this.isProcessingQueue = true;

        while (this.messageQueue.length > 0) {
            if (this.isIntentionalDisconnect || !this.websocket) {
                this.messageQueue = [];
                break;
            }
            const event = this.messageQueue.shift();
            try {
                let data;
                if (event.data instanceof Blob) {
                    data = JSON.parse(await event.data.text());
                } else {
                    data = JSON.parse(event.data);
                }
                if (this.isIntentionalDisconnect || !this.websocket) {
                    this.messageQueue = [];
                    break;
                }
                await this.handleServerMessage(data);
            } catch (err) {
                console.error("[GeminiWebSocket] Queue Process Error", err);
            }
        }

        this.isProcessingQueue = false;
    }

    private sendToolResponse(responses: Array<{ id?: string; name?: string; response: Record<string, unknown> }>) {
        if (this.websocket?.readyState === WebSocket.OPEN) {
            const filtered = responses.filter(r => !r.id || !this.cancelledToolCallIds.has(r.id));
            for (const r of filtered) {
                if (r.id) this.cancelledToolCallIds.delete(r.id);
            }
            if (filtered.length === 0) return;
            try {
                this.websocket.send(JSON.stringify({
                    type: "toolResponse",
                    functionResponses: filtered,
                }));
            } catch (err) {
                console.error("[GeminiWebSocket] Failed to send tool response:", err);
            }
        }
    }

    private async handleServerMessage(data: any) {
        if (!data || typeof data !== "object") return;

        if (data.type === "toolCall" && Array.isArray(data.functionCalls)) {
            this.hasToolCallInTurn = true;
            const toolResponses: Array<{ id?: string; name?: string; response: Record<string, unknown> }> = [];
            let lastStartMusicIdx = -1;
            for (let i = 0; i < data.functionCalls.length; i++) {
                if (data.functionCalls[i]?.name === 'start_music_performance') {
                    lastStartMusicIdx = i;
                }
            }
            for (let fcIdx = 0; fcIdx < data.functionCalls.length; fcIdx++) {
                const fc = data.functionCalls[fcIdx];
                if (typeof fc?.id === "string" && this.cancelledToolCallIds.has(fc.id)) {
                    continue;
                }
                if (
                    typeof fc?.name === "string" &&
                    fc.name !== "update_face" &&
                    [
                        "enter_nap_mode",
                        "remember",
                        "control_robot",
                        "mute_microphone",
                        "toggle_camera",
                        "app_control",
                        "find_song_timestamps",
                        "start_music_performance",
                        "play_youtube_video",
                        "show_media_options",
                        "music_queue_control",
                        "music_video_control",
                        "get_video_context",
                        "music_playback_control",
                        "stop_music_performance",
                        "check_edge_sensors",
                        "search_web",
                    ].includes(fc.name)
                ) {
                    if (this.lastCompletedAiTurn) {
                        this.lastCompletedAiTurn.hadNewInputAfter = true;
                    }
                    this.duplicateTurnDecisionMade = true;
                    this.flushPendingDuplicateAudio();
                    this.config.onCommandToolCall?.(fc.name);
                }
                try {
                    if (fc.name === 'update_face') {
                        const args = (fc.args || {}) as any;
                        let targetEmotion = EmoEmotion.NEUTRAL;
                        if (args.emotion) {
                            const lower = String(args.emotion).toLowerCase();

                            if (lower === 'thinking') {
                                targetEmotion = EmoEmotion.THINKING;
                                this.isInThinkingState = true;
                            } else if ((Object.values(EmoEmotion) as string[]).includes(lower) && lower !== 'dynamic') {
                                targetEmotion = lower as EmoEmotion;

                                if (this.isInThinkingState && lower !== 'thinking') {
                                    this.isInThinkingState = false;
                                }
                            } else {
                                targetEmotion = EmoEmotion.DYNAMIC;
                                if (this.isInThinkingState) {
                                    this.isInThinkingState = false;
                                }
                            }
                        }

                        const rawIntensity = typeof args.intensity === 'string' ? args.intensity.toLowerCase() : undefined;
                        const intensity: DynamicFaceConfig['intensity'] =
                            rawIntensity === 'soft' || rawIntensity === 'normal' || rawIntensity === 'strong'
                                ? rawIntensity
                                : undefined;

                        const isStandard = targetEmotion !== EmoEmotion.DYNAMIC;
                        const dynamicConfig: DynamicFaceConfig = {
                            label: args.label || (isStandard ? targetEmotion.toUpperCase() : "DYNAMIC"),
                            intensity,
                            eyeColor: isStandard ? undefined : args.eyeColor,
                            eyeShape: isStandard ? undefined : args.eyeShape,
                            pupilType: isStandard ? undefined : args.pupilType,
                            mouthType: isStandard ? undefined : args.mouthType,
                            showHands: isStandard ? undefined : args.showHands,
                            animation: isStandard ? undefined : args.animation
                        };

                        if (this.shouldApplyFaceUpdate(targetEmotion, this.hasAudioStartedInTurn)) {
                            if (!this.hasAudioStartedInTurn && targetEmotion !== EmoEmotion.NAP) {
                                // Stage pre-speech expression briefly so it reveals right when audio starts
                                this.clearPendingFaceUpdate();
                                const timerId = setTimeout(() => {
                                    if (this.pendingFaceUpdate?.timerId === timerId) {
                                        this.flushPendingFaceUpdate();
                                    }
                                }, 150);
                                this.pendingFaceUpdate = { emotion: targetEmotion, config: dynamicConfig, timerId };
                            } else {
                                this.clearPendingFaceUpdate();
                                this.commitFaceUpdate(targetEmotion, dynamicConfig);
                            }
                        }

                        toolResponses.push({
                            response: { result: { status: "ok" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'enter_nap_mode') {
                        this.config.onFaceUpdate(EmoEmotion.NAP, { label: "NAPPING", animation: 'breathe' });

                        toolResponses.push({
                            response: {
                                result: {
                                    status: "entered_nap_mode",
                                    instruction: "You are now asleep. Do not speak or respond until the user speaks to you."
                                }
                            },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'remember') {
                        const args = (fc.args || {}) as any;
                        if (args.fact) {
                            const timestamp = new Date().toLocaleString();
                            const newMemory = `[${timestamp}] ${args.fact}`;
                            try {
                                const current = localStorage.getItem("cattech_memory") || "";
                                const combined = current ? current + "\n" + newMemory : newMemory;
                                const bounded = combined.length > 6000 ? combined.slice(-6000) : combined;
                                localStorage.setItem("cattech_memory", bounded);
                            } catch {
                                // Ignore storage errors
                            }
                            console.log("[GeminiService] Memory Stored:", newMemory);
                        }

                        this.lastAIResponse += ` [Remembered: ${args.fact}]`;

                        toolResponses.push({
                            response: { result: { status: "stored" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'control_robot') {
                        const args = (fc.args || {}) as any;
                        console.log("[GeminiService] Robot Control:", args);

                        if (this.config.onRobotControl) {
                            await this.config.onRobotControl(args.action, args.duration);
                        }

                        this.lastAIResponse += ` [Robot moved: ${args.action}]`;

                        toolResponses.push({
                            response: { result: { status: "executed" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'mute_microphone') {
                        if (this.config.onToggleMute) {
                            this.config.onToggleMute(true);
                        }

                        this.lastAIResponse += ` [Muted microphone]`;

                        toolResponses.push({
                            response: { result: { status: "muted" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'toggle_camera') {
                        const args = (fc.args || {}) as any;
                        if (this.config.onToggleCamera) {
                            this.config.onToggleCamera(args.active);
                        }

                        this.lastAIResponse += ` [Camera ${args.active ? 'ON' : 'OFF'}]`;

                        toolResponses.push({
                            response: { result: { status: "ok" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'app_control') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const action = rawArgs.action === 'set_setting' ? 'set_setting' : 'get_state';
                        const validSettings: AppControlSetting[] = [
                            'captions',
                            'video_captions',
                            'status_overlay',
                            'settings_panel',
                            'camera_enabled',
                            'noise_suppression',
                            'auto_gain_control',
                            'mic_muted',
                        ];
                        const rawSetting = typeof rawArgs.setting === 'string' ? rawArgs.setting.trim() : undefined;
                        const setting = validSettings.includes(rawSetting as AppControlSetting)
                            ? (rawSetting as AppControlSetting)
                            : undefined;
                        const enabled = typeof rawArgs.enabled === 'boolean' ? rawArgs.enabled : undefined;

                        let appResult: AppControlResult = { status: 'error' };
                        if (this.config.onAppControl) {
                            try {
                                const resolved = await this.config.onAppControl({ action, setting, enabled });
                                if (resolved && typeof resolved === 'object') {
                                    appResult = resolved;
                                } else {
                                    appResult = { status: 'ok' };
                                }
                            } catch (err) {
                                console.error('[GeminiService] app_control handler error:', err);
                                appResult = { status: 'error' };
                            }
                        }
                        if (action === 'set_setting' && appResult.status === 'ok' && setting) {
                            this.lastAIResponse += ` [Setting ${setting}: ${enabled ? 'ON' : 'OFF'}]`;
                        }
                        toolResponses.push({
                            response: { result: appResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'find_song_timestamps') {
                        const args = (fc.args || {}) as any;
                        const songQuery = typeof args.song === 'string' ? args.song.trim() : '';
                        let lyricsResult: Record<string, unknown> = { found: false };

                        if (songQuery) {
                            try {
                                const res = await fetch(`/api/music/lyrics?q=${encodeURIComponent(songQuery)}`);
                                if (res.ok) {
                                    const data = await res.json();
                                    if (data && typeof data === 'object') {
                                        lyricsResult = data;
                                    }
                                }
                            } catch {
                                lyricsResult = { found: false };
                            }
                        }

                        toolResponses.push({
                            response: { result: lyricsResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'start_music_performance') {
                        const args = (fc.args || {}) as any;
                        if (fcIdx !== lastStartMusicIdx) {
                            toolResponses.push({
                                response: { result: { status: "superseded" } },
                                id: fc.id,
                                name: fc.name
                            });
                            continue;
                        }

                        const rawQuery = typeof args.search_query === 'string' ? args.search_query.trim() : '';
                        const queryKey = rawQuery.toLowerCase().replace(/\s+/g, ' ');
                        const mode = args.mode === 'karaoke' ? 'karaoke' : 'original';
                        const startOffset = typeof args.start_offset === 'number' ? args.start_offset : 0;
                        const confirmed = args.confirmed === true;
                        const now = Date.now();

                        if (
                            !confirmed &&
                            this.lastMusicToolStart &&
                            queryKey &&
                            this.lastMusicToolStart.queryKey === queryKey &&
                            this.lastMusicToolStart.mode === mode &&
                            this.lastMusicToolStart.startOffset === startOffset &&
                            now - this.lastMusicToolStart.at < 2500
                        ) {
                            toolResponses.push({
                                response: { result: { status: "playing" } },
                                id: fc.id,
                                name: fc.name
                            });
                            continue;
                        }

                        this.lastMusicToolStart = { queryKey, mode, startOffset, at: now };

                        let musicResult: MusicControlResult = { status: "playing" };
                        if (this.config.onMusicControl) {
                            const resolved = await this.config.onMusicControl('start', {
                                search_query: rawQuery,
                                tempo: args.tempo || 100,
                                genre: args.genre || "Pop",
                                chords: args.chords || ["C", "G", "Am", "F"],
                                key: args.key || "C Major",
                                mode,
                                start_offset: startOffset,
                                queue: Array.isArray(args.queue) ? args.queue : undefined,
                                confirmed,
                            });
                            if (resolved) {
                                musicResult = resolved;
                            }
                        }
                        if (musicResult.status === 'needs_confirmation') {
                            this.lastMusicToolStart = null;
                        } else {
                            this.lastAIResponse += ` [Searching Music: ${rawQuery}]`;
                        }

                        toolResponses.push({
                            response: { result: musicResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'play_youtube_video') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const rawQuery = typeof rawArgs.search_query === 'string' ? rawArgs.search_query.trim() : '';
                        const startOffset =
                            typeof rawArgs.start_offset === 'number' && Number.isFinite(rawArgs.start_offset)
                                ? Math.max(0, rawArgs.start_offset)
                                : 0;
                        const confirmed = rawArgs.confirmed === true;

                        let videoResult: VideoControlResult = { status: 'not_found' };
                        if (rawQuery && this.config.onVideoPlay) {
                            try {
                                const resolved = await this.config.onVideoPlay({
                                    search_query: rawQuery,
                                    start_offset: startOffset,
                                    ...(confirmed ? { confirmed: true } : {}),
                                });
                                if (resolved && typeof resolved === 'object') {
                                    videoResult = resolved;
                                } else {
                                    videoResult = { status: 'playing', title: rawQuery };
                                }
                            } catch (err) {
                                console.error('[GeminiService] play_youtube_video handler error:', err);
                                videoResult = { status: 'error' };
                            }
                        }

                        if (videoResult.status === 'playing') {
                            this.lastAIResponse += ` [Playing Video: ${videoResult.title || rawQuery}]`;
                        }

                        toolResponses.push({
                            response: { result: videoResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'show_media_options') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const rawAction = String(rawArgs.action || '').toLowerCase();
                        const action: MediaOptionsAction =
                            rawAction === 'select' ? 'select' : rawAction === 'dismiss' ? 'dismiss' : 'show';
                        const rawIndex = rawArgs.index;
                        const index =
                            typeof rawIndex === 'number' && Number.isFinite(rawIndex)
                                ? Math.round(rawIndex)
                                : typeof rawIndex === 'string' && rawIndex.trim() !== '' && Number.isFinite(Number(rawIndex))
                                    ? Math.round(Number(rawIndex))
                                    : undefined;

                        const searchQuery =
                            typeof rawArgs.search_query === 'string' && rawArgs.search_query.trim()
                                ? rawArgs.search_query.trim()
                                : undefined;
                        const rawMediaType = String(rawArgs.media_type || '').toLowerCase();
                        const mediaType: 'music' | 'video' | undefined =
                            rawMediaType === 'music' ? 'music' : rawMediaType === 'video' ? 'video' : undefined;
                        const forwardedArgs: MediaOptionsArgs | undefined =
                            searchQuery || mediaType
                                ? {
                                      ...(searchQuery ? { search_query: searchQuery } : {}),
                                      ...(mediaType ? { media_type: mediaType } : {}),
                                  }
                                : undefined;

                        let optionsResult: MediaOptionsResult = { status: 'empty' };
                        if (this.config.onMediaOptions) {
                            try {
                                const res = forwardedArgs
                                    ? await this.config.onMediaOptions(action, index, forwardedArgs)
                                    : await this.config.onMediaOptions(action, index);
                                if (res && typeof res === 'object') {
                                    optionsResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] show_media_options handler error:', err);
                                optionsResult = { status: 'error' };
                            }
                        }

                        toolResponses.push({
                            response: { result: optionsResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'search_web') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
                        const urls = Array.isArray(rawArgs.urls)
                            ? rawArgs.urls.filter((u): u is string => typeof u === 'string' && u.trim().length > 0).slice(0, 5)
                            : undefined;

                        let webResult: WebSearchResult = {
                            status: 'error',
                            error: 'Web search is not available right now.',
                        };
                        if (!query) {
                            webResult = { status: 'error', error: 'A search query is required.' };
                        } else if (this.config.onWebSearch) {
                            try {
                                const res = await this.config.onWebSearch({
                                    query,
                                    ...(urls && urls.length > 0 ? { urls } : {}),
                                });
                                if (res && typeof res === 'object') {
                                    webResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] search_web handler error:', err);
                                webResult = {
                                    status: 'error',
                                    error: 'Web search failed unexpectedly.',
                                };
                            }
                        }

                        const formattedWebResult = buildWebSearchToolPayload(webResult, query);
                        if (formattedWebResult.status === 'ok') {
                            this.lastAIResponse += ` [Searched Web: ${query.slice(0, 60)}]`;
                        }

                        toolResponses.push({
                            response: { result: formattedWebResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'search_gmail') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const query = typeof rawArgs.query === 'string' && rawArgs.query.trim() ? rawArgs.query.trim() : 'in:inbox';
                        const maxResults = typeof rawArgs.maxResults === 'number' ? rawArgs.maxResults : undefined;
                        let gmailResult: WorkspaceGmailSearchResult = {
                            status: 'not_connected',
                            message: 'Google Workspace is not connected yet. Open Settings to connect your Google account.',
                        };
                        if (this.config.onWorkspaceGmailSearch) {
                            try {
                                const res = await this.config.onWorkspaceGmailSearch({ query, maxResults });
                                if (res && typeof res === 'object') {
                                    gmailResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] search_gmail handler error:', err);
                                gmailResult = { status: 'error', error: 'Could not search Gmail right now.' };
                            }
                        }
                        toolResponses.push({
                            response: { result: buildGmailToolPayload(gmailResult, query) },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'list_calendar_events') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const args: WorkspaceCalendarListArgs = {
                            timeMin: typeof rawArgs.timeMin === 'string' ? rawArgs.timeMin : undefined,
                            timeMax: typeof rawArgs.timeMax === 'string' ? rawArgs.timeMax : undefined,
                            query: typeof rawArgs.query === 'string' ? rawArgs.query : undefined,
                            maxResults: typeof rawArgs.maxResults === 'number' ? rawArgs.maxResults : undefined,
                        };
                        let calendarResult: WorkspaceCalendarListResult = {
                            status: 'not_connected',
                            message: 'Google Workspace is not connected yet. Open Settings to connect your Google account.',
                        };
                        if (this.config.onWorkspaceCalendarList) {
                            try {
                                const res = await this.config.onWorkspaceCalendarList(args);
                                if (res && typeof res === 'object') {
                                    calendarResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] list_calendar_events handler error:', err);
                                calendarResult = { status: 'error', error: 'Could not check Google Calendar right now.' };
                            }
                        }
                        toolResponses.push({
                            response: { result: buildCalendarToolPayload(calendarResult) },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'list_task_reminders') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const args: WorkspaceTasksListArgs = {
                            showCompleted: typeof rawArgs.showCompleted === 'boolean' ? rawArgs.showCompleted : false,
                            maxResults: typeof rawArgs.maxResults === 'number' ? rawArgs.maxResults : undefined,
                        };
                        let tasksResult: WorkspaceTasksListResult = {
                            status: 'not_connected',
                            message: 'Google Workspace is not connected yet. Open Settings to connect your Google account.',
                        };
                        if (this.config.onWorkspaceTasksList) {
                            try {
                                const res = await this.config.onWorkspaceTasksList(args);
                                if (res && typeof res === 'object') {
                                    tasksResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] list_task_reminders handler error:', err);
                                tasksResult = { status: 'error', error: 'Could not list Google Tasks right now.' };
                            }
                        }
                        toolResponses.push({
                            response: { result: buildTasksListToolPayload(tasksResult) },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'create_task_reminder') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const title = typeof rawArgs.title === 'string' ? rawArgs.title.trim() : '';
                        let createResult: WorkspaceTasksCreateResult = {
                            status: 'not_connected',
                            message: 'Google Workspace is not connected yet. Open Settings to connect your Google account.',
                        };
                        if (!title) {
                            createResult = { status: 'error', error: 'A reminder title is required.' };
                        } else if (this.config.onWorkspaceTasksCreate) {
                            try {
                                const res = await this.config.onWorkspaceTasksCreate({
                                    title,
                                    notes: typeof rawArgs.notes === 'string' ? rawArgs.notes : undefined,
                                    due: typeof rawArgs.due === 'string' ? rawArgs.due : undefined,
                                });
                                if (res && typeof res === 'object') {
                                    createResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] create_task_reminder handler error:', err);
                                createResult = { status: 'error', error: 'Could not create the reminder right now.' };
                            }
                        }
                        toolResponses.push({
                            response: { result: buildTasksCreateToolPayload(createResult) },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'search_contacts') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
                        const maxResults = typeof rawArgs.maxResults === 'number' ? rawArgs.maxResults : undefined;
                        let contactsResult: WorkspaceContactsSearchResult = {
                            status: 'not_connected',
                            message: 'Google Workspace is not connected yet. Open Settings to connect your Google account.',
                        };
                        if (!query) {
                            contactsResult = { status: 'error', error: 'A contact name or phone query is required.' };
                        } else if (this.config.onWorkspaceContactsSearch) {
                            try {
                                const res = await this.config.onWorkspaceContactsSearch({ query, maxResults });
                                if (res && typeof res === 'object') {
                                    contactsResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] search_contacts handler error:', err);
                                contactsResult = { status: 'error', error: 'Could not search Google Contacts right now.' };
                            }
                        }
                        this.lastContactSearchResult = contactsResult.status === 'ok' ? contactsResult : null;
                        toolResponses.push({
                            response: { result: buildContactsToolPayload(contactsResult, query) },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'initiate_phone_call') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const contactName = typeof rawArgs.contactName === 'string' ? rawArgs.contactName.trim() : undefined;
                        const phoneNumber = typeof rawArgs.phoneNumber === 'string' ? rawArgs.phoneNumber.trim() : '';
                        const confirmedByUser = rawArgs.confirmedByUser === true;
                        const telUri = buildTelUri(phoneNumber);
                        let callResult: InitiatePhoneCallResult;
                        if (!telUri) {
                            callResult = {
                                status: 'invalid_number',
                                message: 'That does not look like a valid phone number.',
                            };
                        } else if (
                            this.lastContactSearchResult?.matchType === 'needs_confirmation' &&
                            !confirmedByUser
                        ) {
                            callResult = {
                                status: 'needs_confirmation',
                                contactName,
                                phoneNumber,
                                message:
                                    'Multiple or partial contact matches were found. Ask the user to confirm which contact/number to call before triggering the dialer.',
                            };
                        } else if (this.config.onInitiatePhoneCall) {
                            try {
                                const res = await this.config.onInitiatePhoneCall({
                                    contactName,
                                    phoneNumber,
                                    confirmedByUser,
                                });
                                callResult = res ?? {
                                    status: 'ok',
                                    contactName,
                                    phoneNumber,
                                    telUri,
                                    message:
                                        'Dialer link prepared. Android opens the phone dialer confirmation prompt rather than placing calls silently in the background.',
                                };
                            } catch (err) {
                                console.error('[GeminiService] initiate_phone_call handler error:', err);
                                callResult = {
                                    status: 'invalid_number',
                                    message: 'Could not open the phone dialer right now.',
                                };
                            }
                            if (callResult.status === 'ok') {
                                this.lastContactSearchResult = null;
                            }
                        } else {
                            callResult = {
                                status: 'ok',
                                contactName,
                                phoneNumber,
                                telUri,
                                message: 'Dialer link prepared.',
                            };
                        }
                        toolResponses.push({
                            response: { result: callResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'recall_past_conversations') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
                        const limit = typeof rawArgs.limit === 'number' ? rawArgs.limit : undefined;
                        const memoryResult = searchPastConversations(loadMemorySessions(), {
                            query,
                            currentSessionId: this.memorySessionId,
                            limit,
                        });
                        toolResponses.push({
                            response: { result: memoryResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'music_queue_control') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        console.log('[GeminiService] music_queue_control received:', rawArgs);
                        const action = rawArgs.action as QueueControlAction;
                        const forwardedArgs: QueueControlArgs = {
                            ...rawArgs,
                            songs: Array.isArray(rawArgs.songs) ? (rawArgs.songs as string[]) : undefined,
                            target: rawArgs.target != null ? String(rawArgs.target) : undefined,
                            position:
                                typeof rawArgs.position === 'number'
                                    ? rawArgs.position
                                    : typeof rawArgs.position === 'string' &&
                                      rawArgs.position.trim() !== '' &&
                                      Number.isFinite(Number(rawArgs.position))
                                        ? Number(rawArgs.position)
                                        : undefined,
                            before: rawArgs.before != null ? String(rawArgs.before) : undefined,
                            after: rawArgs.after != null ? String(rawArgs.after) : undefined,
                            to: rawArgs.to != null ? String(rawArgs.to) : undefined,
                            next: typeof rawArgs.next === 'boolean' ? rawArgs.next : undefined,
                        };

                        let queueResult: QueueControlResult = { status: 'ok' };
                        if (this.config.onQueueControl) {
                            try {
                                const res = await this.config.onQueueControl(action, forwardedArgs);
                                if (res && typeof res === 'object') {
                                    queueResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] music_queue_control handler error:', err);
                                queueResult = { status: 'error' };
                            }
                        }
                        console.log('[GeminiService] music_queue_control responding:', queueResult);
                        toolResponses.push({
                            response: { result: queueResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'music_video_control') {
                        const args = (fc.args || {}) as any;
                        const fullscreen = Boolean(args.fullscreen);
                        let controlResult: Record<string, unknown> = { status: 'ok', fullscreen };
                        if (this.config.onVideoControl) {
                            try {
                                const resolved = await this.config.onVideoControl(fullscreen);
                                if (resolved && typeof resolved === 'object') {
                                    controlResult = { status: 'ok', fullscreen, ...resolved };
                                }
                            } catch (err) {
                                console.error('[GeminiService] music_video_control handler error:', err);
                            }
                        }
                        toolResponses.push({
                            response: { result: controlResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'get_video_context') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const topic = typeof rawArgs.topic === 'string' && rawArgs.topic.trim()
                            ? rawArgs.topic.trim()
                            : undefined;
                        let videoContext: VideoContextResult = { status: 'no_active_video' };
                        if (this.config.onGetVideoContext) {
                            try {
                                const resolved = await this.config.onGetVideoContext(topic);
                                if (resolved && typeof resolved === 'object') {
                                    videoContext = resolved;
                                }
                            } catch (err) {
                                console.error('[GeminiService] get_video_context handler error:', err);
                                videoContext = { status: 'no_active_video' };
                            }
                        }
                        toolResponses.push({
                            response: { result: videoContext },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'music_playback_control') {
                        const rawArgs = (fc.args && typeof fc.args === 'object' ? fc.args : {}) as Record<string, unknown>;
                        const rawAction = typeof rawArgs.action === 'string' ? rawArgs.action.toLowerCase().trim() : '';
                        const action: PlaybackControlAction =
                            rawAction === 'pause' ||
                            rawAction === 'resume' ||
                            rawAction === 'restart' ||
                            rawAction === 'seek'
                                ? rawAction
                                : 'restart';
                        const toFiniteNum = (v: unknown): number | undefined => {
                            if (typeof v === 'number' && Number.isFinite(v)) return v;
                            if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) {
                                return Number(v);
                            }
                            return undefined;
                        };
                        const forwardedArgs: PlaybackControlArgs = {
                            seconds: toFiniteNum(rawArgs.seconds),
                            offset_seconds: toFiniteNum(rawArgs.offset_seconds),
                        };

                        let playbackResult: PlaybackControlResult = { status: action === 'pause' ? 'paused' : action === 'restart' ? 'restarted' : action === 'seek' ? 'seeked' : 'playing' };
                        if (this.config.onPlaybackControl) {
                            try {
                                const res = await this.config.onPlaybackControl(action, forwardedArgs);
                                if (res && typeof res === 'object') {
                                    playbackResult = res;
                                }
                            } catch (err) {
                                console.error('[GeminiService] music_playback_control handler error:', err);
                                playbackResult = { status: 'error' };
                            }
                        }
                        toolResponses.push({
                            response: { result: playbackResult },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'stop_music_performance') {
                        this.lastMusicToolStart = null;
                        if (this.config.onMusicControl) {
                            await this.config.onMusicControl('stop');
                        }
                        this.lastAIResponse += ` [Stopped Music]`;

                        toolResponses.push({
                            response: { result: { status: "stopped" } },
                            id: fc.id,
                            name: fc.name
                        });
                    } else if (fc.name === 'check_edge_sensors') {
                        const args = (fc.args || {}) as any;
                        console.log("[GeminiService] Edge Check:", args.direction);

                        let edgeResult: { detected: boolean; direction?: string; distance?: number } = {
                            detected: false,
                            direction: undefined,
                            distance: undefined
                        };

                        if (this.config.onEdgeCheck) {
                            edgeResult = await this.config.onEdgeCheck(args.direction);
                        }

                        if (edgeResult.detected) {
                            console.log("[GeminiService] EDGE DETECTED! Auto-triggering SCARED emotion");
                            this.config.onFaceUpdate(EmoEmotion.SCARED, { label: "EDGE DETECTED!" });
                        }

                        this.lastAIResponse += ` [Edge check: ${args.direction}, detected: ${edgeResult.detected}]`;

                        toolResponses.push({
                            response: {
                                result: {
                                    status: "checked",
                                    edgeDetected: edgeResult.detected,
                                    edgeDirection: edgeResult.direction,
                                    edgeDistance: edgeResult.distance,
                                    safeToMove: !edgeResult.detected,
                                    warningMessage: edgeResult.detected
                                        ? `Hazard detected by camera in ${edgeResult.direction || 'front'} direction. Movement stopped.`
                                        : "Camera view appears clear ahead."
                                }
                            },
                            id: fc.id,
                            name: fc.name
                        });
                    } else {
                        toolResponses.push({
                            response: { result: { status: "ignored" } },
                            id: fc.id,
                            name: fc.name
                        });
                    }
                } catch (toolErr: any) {
                    console.error(`[GeminiService] Tool error (${fc?.name}):`, toolErr);
                    toolResponses.push({
                        response: { result: { status: "error", message: toolErr?.message || "Tool execution failed" } },
                        id: fc.id,
                        name: fc.name
                    });
                }
            }
            if (toolResponses.length > 0) {
                this.sendToolResponse(toolResponses);
            }
            return;
        }

        if (data.type === "toolCallCancellation" && Array.isArray(data.ids)) {
            for (const id of data.ids) {
                if (typeof id === "string") {
                    this.cancelledToolCallIds.add(id);
                }
            }
            this.clearPendingFaceUpdate();
            return;
        }

        if (data.type === "audio" && typeof data.data === "string" && data.data.length > 0) {
            if (this.suppressDuplicateTurn || this.suppressNonSpeechTurn) {
                return;
            }
            try {
                const normalizedBase64 = data.data.replace(/-/g, '+').replace(/_/g, '/');
                const binaryString = atob(normalizedBase64);
                const len = binaryString.length;
                if (len < 2) return;
                const bytes = new Uint8Array(len);
                for (let i = 0; i < len; i++) {
                    bytes[i] = binaryString.charCodeAt(i);
                }

                const audioBuffer = await this.decodeAudioData(bytes);
                if (!audioBuffer || this.suppressDuplicateTurn || this.suppressNonSpeechTurn) return;

                if (
                    !this.duplicateTurnDecisionMade &&
                    isUnpromptedPostTurnWindow(this.lastCompletedAiTurn)
                ) {
                    if (this.pendingDuplicateCheckAudio.length < this.maxPendingDuplicateCheckAudio) {
                        this.pendingDuplicateCheckAudio.push(audioBuffer);
                        if (!this.pendingDuplicateAudioFlushTimerId) {
                            this.pendingDuplicateAudioFlushTimerId = setTimeout(() => {
                                this.pendingDuplicateAudioFlushTimerId = null;
                                const bufferedText = (this.currentTurnTranscript || this.lastAIResponse || "").trim();
                                if (
                                    bufferedText &&
                                    isContainedOrRepeatedAiTurn(this.lastCompletedAiTurn, bufferedText, false)
                                ) {
                                    this.suppressDuplicateTurn = true;
                                    this.duplicateTurnDecisionMade = true;
                                    if (this.lastCompletedAiTurn && !this.lastCompletedAiTurn.hadNewInputAfter) {
                                        this.lastCompletedAiTurn.at = Date.now();
                                    }
                                    this.clearPendingDuplicateAudio();
                                    this.clearPendingFaceUpdate();
                                    this.emittedCaptionInTurn = false;
                                    this.lastEmittedCaptionText = "";
                                    this.config.onModelText?.("");
                                    this.config.onInterrupted('suppressed');
                                    console.warn("[GeminiService] Suppressed unprompted duplicate AI speech turn.");
                                    return;
                                }
                                if (!this.suppressDuplicateTurn && !this.suppressNonSpeechTurn) {
                                    this.duplicateTurnDecisionMade = true;
                                    this.flushPendingDuplicateAudio();
                                } else {
                                    this.clearPendingDuplicateAudio();
                                }
                            }, DUPLICATE_CHECK_AUDIO_HOLD_MS);
                        }
                        return;
                    }
                    this.duplicateTurnDecisionMade = true;
                    this.flushPendingDuplicateAudio();
                }

                this.emitDecodedAudioBuffer(audioBuffer);
            } catch (audioErr) {
                console.warn("[GeminiService] Skipping malformed audio chunk:", audioErr);
            }
            return;
        }

        if (data.type === "text" && typeof data.text === "string") {
            if (isConfirmedNoSpeechTurnText(data.text)) {
                const hadAudioOrText = this.hasAudioStartedInTurn || this.hasSpeechOrTextInTurn;
                if (!this.currentTurnTranscript.trim()) {
                    this.currentTurnTranscript = data.text;
                }
                this.suppressNonSpeechTurn = true;
                this.duplicateTurnDecisionMade = true;
                this.clearPendingDuplicateAudio();
                this.clearPendingFaceUpdate();
                if (this.emittedCaptionInTurn) {
                    this.emittedCaptionInTurn = false;
                    this.lastEmittedCaptionText = "";
                    this.config.onModelText?.("");
                }
                if (hadAudioOrText) {
                    this.config.onInterrupted('suppressed');
                }
                if (!this.reportedEmptyOrNoSpeechInTurn) {
                    this.reportedEmptyOrNoSpeechInTurn = true;
                    this.config.onEmptyOrNoSpeechModelTurn?.('suppressed_non_speech');
                }
                return;
            }
            const cleanText = stripIncompleteStreamingMarker(data.text).trim();
            if (!cleanText || isStandaloneNoSpeechOutput(cleanText) || /^\*\*[^*\n]+\*\*/.test(data.text.trim())) {
                return;
            }
            if (this.suppressDuplicateTurn || this.suppressNonSpeechTurn) {
                return;
            }
            const dupDecision = evaluateDuplicateAiPrefix(this.lastCompletedAiTurn, cleanText);
            if (
                dupDecision === 'duplicate' ||
                isContainedOrRepeatedAiTurn(this.lastCompletedAiTurn, cleanText, false)
            ) {
                this.suppressDuplicateTurn = true;
                this.duplicateTurnDecisionMade = true;
                if (this.lastCompletedAiTurn && !this.lastCompletedAiTurn.hadNewInputAfter) {
                    this.lastCompletedAiTurn.at = Date.now();
                }
                this.clearPendingDuplicateAudio();
                this.clearPendingFaceUpdate();
                this.emittedCaptionInTurn = false;
                this.lastEmittedCaptionText = "";
                this.config.onModelText?.("");
                this.config.onInterrupted('suppressed');
                console.warn("[GeminiService] Suppressed unprompted duplicate AI speech turn.");
                return;
            }
            const normTextForHold = normalizeDuplicateTurnText(cleanText);
            const wordCountForHold = normTextForHold ? normTextForHold.split(' ').length : 0;
            const shouldWaitForMoreText =
                isUnpromptedPostTurnWindow(this.lastCompletedAiTurn) &&
                !this.hasToolCallInTurn &&
                wordCountForHold < 3 &&
                normTextForHold.length < 18;
            if (dupDecision === 'distinct' && !this.duplicateTurnDecisionMade && !shouldWaitForMoreText) {
                this.duplicateTurnDecisionMade = true;
                this.flushPendingDuplicateAudio();
            }
            this.hasSpeechOrTextInTurn = true;
            this.lastAIResponse = cleanText;
            if (dupDecision === 'distinct' && !shouldWaitForMoreText) {
                this.emittedCaptionInTurn = true;
                this.lastEmittedCaptionText = this.lastAIResponse;
                this.config.onModelText?.(this.lastAIResponse);
            }
            return;
        }

        if (data.type === "inputTranscript" && typeof data.text === "string") {
            this.currentInputTranscript += data.text;
            const cleaned = stripIncompleteStreamingMarker(this.currentInputTranscript).trim();
            if (cleaned && !isStandaloneNoSpeechOutput(cleaned) && !isPendingNonSpeechPrefix(cleaned)) {
                if (
                    this.lastCompletedAiTurn &&
                    hasLatinOrDevanagariLetters(cleaned) &&
                    !isBackchannelOnlyTranscript(cleaned)
                ) {
                    this.lastCompletedAiTurn.hadNewInputAfter = true;
                }
                this.lastUserInput = cleaned;
                this.config.onInputTranscript?.(cleaned);
            }
            return;
        }

        if (data.type === "outputTranscript" && typeof data.text === "string") {
            this.currentTurnTranscript += data.text;
            if (this.suppressDuplicateTurn || this.suppressNonSpeechTurn) {
                return;
            }
            if (isConfirmedNoSpeechTurnText(this.currentTurnTranscript)) {
                const hadAudioOrText = this.hasAudioStartedInTurn || this.hasSpeechOrTextInTurn;
                this.suppressNonSpeechTurn = true;
                this.duplicateTurnDecisionMade = true;
                this.clearPendingDuplicateAudio();
                this.clearPendingFaceUpdate();
                if (this.emittedCaptionInTurn) {
                    this.emittedCaptionInTurn = false;
                    this.lastEmittedCaptionText = "";
                    this.config.onModelText?.("");
                }
                if (hadAudioOrText) {
                    this.config.onInterrupted('suppressed');
                }
                console.warn("[GeminiService] Suppressed non-speech output turn:", this.currentTurnTranscript.trim());
                if (!this.reportedEmptyOrNoSpeechInTurn) {
                    this.reportedEmptyOrNoSpeechInTurn = true;
                    this.config.onEmptyOrNoSpeechModelTurn?.('suppressed_non_speech');
                }
                return;
            }
            const cleanedForDisplay = stripIncompleteStreamingMarker(this.currentTurnTranscript).trim();
            if (!cleanedForDisplay || isStandaloneNoSpeechOutput(cleanedForDisplay)) {
                if (this.emittedCaptionInTurn) {
                    this.emittedCaptionInTurn = false;
                    this.lastEmittedCaptionText = "";
                    this.config.onModelText?.("");
                }
                return;
            }
            if (isPendingNonSpeechPrefix(cleanedForDisplay)) {
                return;
            }

            const dupDecision = evaluateDuplicateAiPrefix(this.lastCompletedAiTurn, cleanedForDisplay);
            if (
                dupDecision === 'duplicate' ||
                isContainedOrRepeatedAiTurn(this.lastCompletedAiTurn, cleanedForDisplay, false)
            ) {
                this.suppressDuplicateTurn = true;
                this.duplicateTurnDecisionMade = true;
                if (this.lastCompletedAiTurn && !this.lastCompletedAiTurn.hadNewInputAfter) {
                    this.lastCompletedAiTurn.at = Date.now();
                }
                this.clearPendingDuplicateAudio();
                this.clearPendingFaceUpdate();
                this.emittedCaptionInTurn = false;
                this.lastEmittedCaptionText = "";
                this.config.onModelText?.("");
                this.config.onInterrupted('suppressed');
                console.warn("[GeminiService] Suppressed unprompted duplicate AI speech turn.");
                return;
            }
            const normDispForHold = normalizeDuplicateTurnText(cleanedForDisplay);
            const dispWordCountForHold = normDispForHold ? normDispForHold.split(' ').length : 0;
            const shouldHoldForParaphrase =
                isUnpromptedPostTurnWindow(this.lastCompletedAiTurn) &&
                !this.hasToolCallInTurn &&
                dispWordCountForHold < 3 &&
                normDispForHold.length < 18;
            if (dupDecision === 'distinct' && !this.duplicateTurnDecisionMade && !shouldHoldForParaphrase) {
                this.duplicateTurnDecisionMade = true;
                this.flushPendingDuplicateAudio();
            }

            this.hasSpeechOrTextInTurn = true;
            if (dupDecision === 'distinct' && !shouldHoldForParaphrase) {
                this.emittedCaptionInTurn = true;
                this.lastEmittedCaptionText = cleanedForDisplay;
                this.config.onModelText?.(cleanedForDisplay);
            }
            return;
        }

        if (data.type === "interrupted") {
            this.flushUserChatLog();
            const interruptedAiText = this.suppressNonSpeechTurn ? "" : this.resolveModelChatText();
            if (interruptedAiText) {
                this.logChatLine("cattech", interruptedAiText, true);
            }
            this.lastLoggedUserTranscript = "";
            this.reportedEmptyOrNoSpeechInTurn = false;
            this.currentInputTranscript = "";
            this.currentTurnTranscript = "";
            this.lastUserInput = "";
            this.lastAIResponse = "";
            this.hasAudioStartedInTurn = false;
            this.hasSpeechOrTextInTurn = false;
            this.hasToolCallInTurn = false;
            this.isInThinkingState = false;
            this.suppressDuplicateTurn = false;
            this.suppressNonSpeechTurn = false;
            this.emittedCaptionInTurn = false;
            this.lastEmittedCaptionText = "";
            this.clearPendingDuplicateAudio();
            this.duplicateTurnDecisionMade = false;
            this.clearPendingFaceUpdate();
            this.config.onInterrupted('server');
            return;
        }

        if (data.type === "turnComplete") {
            if (this.suppressDuplicateTurn || this.suppressNonSpeechTurn) {
                const wasSuppressedDuplicate = this.suppressDuplicateTurn;
                const wasSuppressedNonSpeech = this.suppressNonSpeechTurn;
                const hadAudioOrText = this.hasAudioStartedInTurn || this.hasSpeechOrTextInTurn;
                const suppressedAiText = wasSuppressedNonSpeech ? "" : this.resolveModelChatText();
                this.flushUserChatLog();
                if (!wasSuppressedNonSpeech && suppressedAiText && !(wasSuppressedDuplicate && !hadAudioOrText)) {
                    this.logChatLine("cattech", suppressedAiText, hadAudioOrText);
                }
                this.lastLoggedUserTranscript = "";
                const droppedUserTranscript = this.lastUserInput.trim();
                const hasRealDroppedTranscript = Boolean(
                    wasSuppressedNonSpeech &&
                    droppedUserTranscript &&
                    !isStandaloneNoSpeechOutput(droppedUserTranscript)
                );
                const shouldReport = wasSuppressedNonSpeech && !this.reportedEmptyOrNoSpeechInTurn;
                this.reportedEmptyOrNoSpeechInTurn = false;
                this.suppressDuplicateTurn = false;
                this.suppressNonSpeechTurn = false;
                this.clearPendingDuplicateAudio();
                this.duplicateTurnDecisionMade = false;
                this.hasAudioStartedInTurn = false;
                this.hasSpeechOrTextInTurn = false;
                this.hasToolCallInTurn = false;
                this.currentInputTranscript = "";
                this.currentTurnTranscript = "";
                this.lastUserInput = "";
                this.lastAIResponse = "";
                this.isProcessingInput = false;
                if (this.emittedCaptionInTurn) {
                    this.emittedCaptionInTurn = false;
                    this.lastEmittedCaptionText = "";
                    this.config.onModelText?.("");
                }
                this.config.onTurnComplete();
                if (shouldReport || hasRealDroppedTranscript) {
                    this.config.onEmptyOrNoSpeechModelTurn?.(
                        'suppressed_non_speech',
                        hasRealDroppedTranscript ? { userTranscript: droppedUserTranscript } : undefined
                    );
                }
                return;
            }
            const rawTranscript = this.currentTurnTranscript;
            const sanitizedFinal = sanitizeTranscriptChunk(rawTranscript).trim();
            const spokenTranscript = isStandaloneNoSpeechOutput(sanitizedFinal) ? "" : sanitizedFinal;

            if (
                this.lastCompletedAiTurn &&
                spokenTranscript &&
                isContainedOrRepeatedAiTurn(this.lastCompletedAiTurn, spokenTranscript, true)
            ) {
                if (!this.lastCompletedAiTurn.hadNewInputAfter) {
                    this.lastCompletedAiTurn.at = Date.now();
                }
                this.clearPendingDuplicateAudio();
                this.clearPendingFaceUpdate();
                this.duplicateTurnDecisionMade = false;
                this.hasAudioStartedInTurn = false;
                this.hasSpeechOrTextInTurn = false;
                this.hasToolCallInTurn = false;
                this.currentInputTranscript = "";
                this.currentTurnTranscript = "";
                this.lastUserInput = "";
                this.lastAIResponse = "";
                this.isProcessingInput = false;
                this.reportedEmptyOrNoSpeechInTurn = false;
                this.lastLoggedUserTranscript = "";
                if (this.emittedCaptionInTurn) {
                    this.emittedCaptionInTurn = false;
                    this.lastEmittedCaptionText = "";
                    this.config.onModelText?.("");
                }
                this.config.onInterrupted('suppressed');
                console.warn("[GeminiService] Suppressed unprompted duplicate AI speech turn at turnComplete.");
                this.config.onTurnComplete();
                return;
            }

            if (this.pendingDuplicateCheckAudio.length > 0) {
                this.duplicateTurnDecisionMade = true;
                this.flushPendingDuplicateAudio();
            } else {
                this.clearPendingDuplicateAudio();
                this.duplicateTurnDecisionMade = false;
            }

            this.flushPendingFaceUpdate();
            const hadSpokenAudio = this.hasAudioStartedInTurn;
            const hadToolCall = this.hasToolCallInTurn;
            this.hasAudioStartedInTurn = false;
            const isToolOnlySubTurn = this.hasToolCallInTurn && !this.hasSpeechOrTextInTurn && !spokenTranscript;
            this.hasToolCallInTurn = false;
            this.hasSpeechOrTextInTurn = false;
            this.currentTurnTranscript = "";

            if (isToolOnlySubTurn) {
                // Keep user transcript intact until the spoken follow-up turn finishes
                this.lastAIResponse = "";
                this.reportedEmptyOrNoSpeechInTurn = false;
                if (this.isInThinkingState) {
                    this.isInThinkingState = false;
                }
                this.config.onTurnComplete({ isToolOnlySubTurn: true });
                return;
            }

            if (spokenTranscript) {
                const wasCaptionEmitted = this.emittedCaptionInTurn;
                const lastEmittedCaption = this.lastEmittedCaptionText;
                this.emittedCaptionInTurn = false;
                this.lastEmittedCaptionText = "";
                if (!this.lastAIResponse || this.lastAIResponse.startsWith("[AI responded") || /^\[Changed face to:[^\]]+\]$/.test(this.lastAIResponse.trim())) {
                    this.lastAIResponse = spokenTranscript;
                } else {
                    const prevNorm = normalizeDuplicateTurnText(this.lastAIResponse);
                    const nextNorm = normalizeDuplicateTurnText(spokenTranscript);
                    if (nextNorm && prevNorm !== nextNorm && !prevNorm.includes(nextNorm)) {
                        this.lastAIResponse = nextNorm.includes(prevNorm)
                            ? spokenTranscript
                            : `${this.lastAIResponse.trim()} ${spokenTranscript}`;
                    }
                }
                if (!wasCaptionEmitted || lastEmittedCaption !== spokenTranscript) {
                    this.config.onModelText?.(spokenTranscript);
                }
                this.lastCompletedAiTurn = {
                    normalized: normalizeDuplicateTurnText(spokenTranscript),
                    at: Date.now(),
                    hadNewInputAfter: false,
                    hadNewAudioAfter: false,
                };
            } else {
                if (this.emittedCaptionInTurn) {
                    this.config.onModelText?.("");
                }
                this.emittedCaptionInTurn = false;
                this.lastEmittedCaptionText = "";
            }

            this.flushUserChatLog();
            const completedAiText =
                spokenTranscript ||
                (this.lastAIResponse && this.lastAIResponse !== "[AI responded - audio output generated]"
                    ? this.lastAIResponse.trim()
                    : rawTranscript.trim());
            if (completedAiText) {
                this.logChatLine("cattech", completedAiText, false);
            }
            this.lastLoggedUserTranscript = "";
            this.currentInputTranscript = "";

            if (this.isInThinkingState) {
                this.isInThinkingState = false;
            }

            const completedUserInput = this.lastUserInput;
            const completedAiResponse = this.lastAIResponse;
            this.lastUserInput = "";
            this.lastAIResponse = "";

            if (completedUserInput && !isStandaloneNoSpeechOutput(completedUserInput)) {
                this.updateConversationContext("user", completedUserInput);
            }
            if (completedAiResponse && !isStandaloneNoSpeechOutput(completedAiResponse)) {
                this.updateConversationContext("ai", completedAiResponse);
            }

            const wasEmptyTurn = !hadSpokenAudio && !spokenTranscript && !hadToolCall;
            const hasRealCompletedUserInput = Boolean(
                completedUserInput && !isStandaloneNoSpeechOutput(completedUserInput)
            );
            const shouldReportEmpty =
                wasEmptyTurn && (!this.reportedEmptyOrNoSpeechInTurn || hasRealCompletedUserInput);
            this.reportedEmptyOrNoSpeechInTurn = false;

            this.isProcessingInput = false;

            this.config.onTurnComplete();
            if (shouldReportEmpty) {
                this.config.onEmptyOrNoSpeechModelTurn?.(
                    'empty_turn',
                    hasRealCompletedUserInput ? { userTranscript: completedUserInput } : undefined
                );
            }
        }
    }

    private float32ToInt16(float32: Float32Array): Int16Array {
        const int16 = new Int16Array(float32.length);
        for (let i = 0; i < float32.length; i++) {
            const s = Math.max(-1, Math.min(1, float32[i]));
            int16[i] = s < 0 ? s * 0x8000 : s * 0x7FFF;
        }
        return int16;
    }

    private async decodeAudioData(data: Uint8Array): Promise<AudioBuffer | null> {
        const frameCount = Math.floor(data.byteLength / 2);
        if (frameCount <= 0 || this.audioContext.state === "closed") {
            return null;
        }
        const dataInt16 = new Int16Array(data.buffer, data.byteOffset, frameCount);
        const sampleRate = 24000;
        const buffer = this.audioContext.createBuffer(1, dataInt16.length, sampleRate);
        const channelData = buffer.getChannelData(0);
        for (let i = 0; i < dataInt16.length; i++) {
            channelData[i] = dataInt16[i] / 32768.0;
        }
        return buffer;
    }
}