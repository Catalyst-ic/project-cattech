export const PAST_CONVERSATIONS_STORAGE_KEY = 'cattech_past_conversations';
export const MAX_STORED_SESSIONS = 15;
export const MAX_TURNS_PER_SESSION = 20;
export const MAX_TURN_TEXT_LENGTH = 260;
export const MAX_RECALL_RESULTS = 10;

export interface MemoryTurn {
  speaker: 'user' | 'ai';
  text: string;
  ts: number;
}

export interface MemorySession {
  id: string;
  startedAt: number;
  updatedAt: number;
  turns: MemoryTurn[];
}

export interface RecalledTurn {
  sessionDate: string;
  speaker: 'user' | 'ai';
  text: string;
  score: number;
}

export interface MemorySearchResult {
  status: 'ok' | 'no_results';
  query: string;
  count: number;
  matches: Array<{
    when: string;
    speaker: 'user' | 'ai';
    text: string;
  }>;
  message?: string;
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'what', 'where', 'when', 'who', 'how', 'why',
  'from', 'that', 'this', 'have', 'has', 'had', 'were', 'was', 'are', 'you', 'your',
  'did', 'does', 'talk', 'talked', 'said', 'told', 'before', 'earlier', 'last', 'past',
  'time', 'chat', 'conversation', 'conversations', 'history', 'remember', 'recall',
  'previous', 'yesterday', 'today', 'again', 'into', 'just', 'like', 'some', 'more',
  'we', 'us', 'our', 'me', 'my', 'it', 'its', 'is', 'in', 'on', 'at', 'to', 'of',
  'or', 'an', 'as', 'be', 'by', 'do', 'so', 'up', 'if', 'he', 'she',
  'अनि', 'तर', 'पनि', 'भने', 'भनेको', 'कुरा', 'अघिको', 'हिजो', 'आज', 'के', 'को',
  'कहिले', 'कहाँ', 'मलाई', 'तिमीले', 'हामीले', 'हामी', 'तिमी', 'यो', 'त्यो',
  'याद', 'थाहा', 'छ', 'हो', 'थियो', 'गरेको',
]);

export function sanitizeMemoryText(raw: string): string {
  const cleaned = raw
    .replace(/\[(?:Searched Web|Opened|Played|Stopped)[^\]]*\]/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= MAX_TURN_TEXT_LENGTH) return cleaned;
  return `${cleaned.slice(0, MAX_TURN_TEXT_LENGTH - 1).trimEnd()}…`;
}

export function extractMemoryTokens(text: string): string[] {
  const parts = text
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
  return Array.from(new Set(parts));
}

export function loadMemorySessions(storage?: Pick<Storage, 'getItem'>): MemorySession[] {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return [];
  try {
    const raw = store.getItem(PAST_CONVERSATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s): s is MemorySession => {
        return Boolean(
          s &&
            typeof s === 'object' &&
            typeof (s as MemorySession).id === 'string' &&
            Array.isArray((s as MemorySession).turns)
        );
      })
      .map((s) => ({
        id: s.id,
        startedAt: typeof s.startedAt === 'number' ? s.startedAt : 0,
        updatedAt: typeof s.updatedAt === 'number' ? s.updatedAt : 0,
        turns: s.turns
          .filter(
            (t): t is MemoryTurn =>
              Boolean(
                t &&
                  (t.speaker === 'user' || t.speaker === 'ai') &&
                  typeof t.text === 'string' &&
                  t.text.trim().length > 0
              )
          )
          .slice(-MAX_TURNS_PER_SESSION),
      }))
      .slice(-MAX_STORED_SESSIONS);
  } catch {
    return [];
  }
}

export function saveMemorySessions(
  sessions: MemorySession[],
  storage?: Pick<Storage, 'setItem'>
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    const trimmed = sessions.slice(-MAX_STORED_SESSIONS).map((s) => ({
      ...s,
      turns: s.turns.slice(-MAX_TURNS_PER_SESSION),
    }));
    store.setItem(PAST_CONVERSATIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function appendMemoryTurn(
  sessions: MemorySession[],
  sessionId: string,
  speaker: 'user' | 'ai',
  rawText: string,
  now: number = Date.now()
): MemorySession[] {
  const text = sanitizeMemoryText(rawText);
  if (!text) return sessions;

  const next = sessions.map((s) => ({ ...s, turns: s.turns.slice() }));
  const existingIdx = next.findIndex((s) => s.id === sessionId);

  if (existingIdx === -1) {
    next.push({
      id: sessionId,
      startedAt: now,
      updatedAt: now,
      turns: [{ speaker, text, ts: now }],
    });
  } else {
    const session = next[existingIdx];
    const lastTurn = session.turns[session.turns.length - 1];
    if (lastTurn && lastTurn.speaker === speaker && lastTurn.text === text) {
      return sessions;
    }
    session.turns.push({ speaker, text, ts: now });
    if (session.turns.length > MAX_TURNS_PER_SESSION) {
      session.turns = session.turns.slice(-MAX_TURNS_PER_SESSION);
    }
    session.updatedAt = now;
  }

  return next.slice(-MAX_STORED_SESSIONS);
}

export function seedLegacyRecentConversation(
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
  now: number = Date.now()
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!store) return;
  try {
    if (store.getItem(PAST_CONVERSATIONS_STORAGE_KEY)) return;
    const legacyRaw = (store.getItem('cattech_recent_conversation') || '').trim();
    if (!legacyRaw) return;
    const lines = legacyRaw.split('\n');
    let sessions: MemorySession[] = [];
    for (const line of lines) {
      const match = /^\[[^\]]*\]\s*(USER|AI):\s*(.+)$/i.exec(line.trim());
      if (!match) continue;
      const speaker: 'user' | 'ai' = match[1].toUpperCase() === 'USER' ? 'user' : 'ai';
      sessions = appendMemoryTurn(sessions, 'legacy-prev', speaker, match[2], now);
    }
    if (sessions.length > 0) {
      saveMemorySessions(sessions, store);
    }
  } catch {
    // Ignore storage errors
  }
}

function formatSessionWhen(ts: number): string {
  if (!ts) return 'Previous chat';
  try {
    return new Date(ts).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return 'Previous chat';
  }
}

export function searchPastConversations(
  sessions: MemorySession[],
  options: { query?: string; currentSessionId?: string; limit?: number } = {}
): MemorySearchResult {
  const query = typeof options.query === 'string' ? options.query.trim() : '';
  const limit = Math.max(1, Math.min(MAX_RECALL_RESULTS, Math.floor(options.limit ?? 8)));
  const pastSessions = sessions.filter(
    (s) => s.id !== options.currentSessionId && s.turns.length > 0
  );

  if (pastSessions.length === 0) {
    return {
      status: 'no_results',
      query,
      count: 0,
      matches: [],
      message: 'No past conversations are saved yet.',
    };
  }

  const tokens = extractMemoryTokens(query);
  const lowerQuery = query.toLowerCase();

  // If no topic keywords were given (e.g. "what did we talk about before?"), return most recent past turns.
  if (tokens.length === 0) {
    const recent: MemorySearchResult['matches'] = [];
    for (let i = pastSessions.length - 1; i >= 0 && recent.length < limit; i--) {
      const s = pastSessions[i];
      for (let j = s.turns.length - 1; j >= 0 && recent.length < limit; j--) {
        const t = s.turns[j];
        recent.push({ when: formatSessionWhen(t.ts || s.updatedAt), speaker: t.speaker, text: t.text });
      }
    }
    recent.reverse();
    return {
      status: 'ok',
      query,
      count: recent.length,
      matches: recent,
    };
  }

  const scored: Array<{ sessionIdx: number; turnIdx: number; score: number; ts: number }> = [];
  for (let sIdx = 0; sIdx < pastSessions.length; sIdx++) {
    const session = pastSessions[sIdx];
    for (let tIdx = 0; tIdx < session.turns.length; tIdx++) {
      const lowerText = session.turns[tIdx].text.toLowerCase();
      let score = 0;
      if (lowerQuery.length >= 3 && lowerText.includes(lowerQuery)) {
        score += 4;
      }
      for (const tok of tokens) {
        if (lowerText.includes(tok)) {
          score += 2;
        }
      }
      if (score > 0) {
        scored.push({
          sessionIdx: sIdx,
          turnIdx: tIdx,
          score,
          ts: session.turns[tIdx].ts || session.updatedAt,
        });
      }
    }
  }

  if (scored.length === 0) {
    return {
      status: 'no_results',
      query,
      count: 0,
      matches: [],
      message: `No earlier conversation matched "${query}".`,
    };
  }

  scored.sort((a, b) => b.score - a.score || b.ts - a.ts);

  // Keep matched turns plus immediate paired reply/prompt for natural context.
  const picked = new Map<string, { sIdx: number; tIdx: number; ts: number }>();
  for (const item of scored) {
    if (picked.size >= limit) break;
    const key = `${item.sessionIdx}:${item.turnIdx}`;
    picked.set(key, { sIdx: item.sessionIdx, tIdx: item.turnIdx, ts: item.ts });
    const session = pastSessions[item.sessionIdx];
    const pairIdx =
      session.turns[item.turnIdx].speaker === 'user' ? item.turnIdx + 1 : item.turnIdx - 1;
    if (picked.size < limit && pairIdx >= 0 && pairIdx < session.turns.length) {
      const pairKey = `${item.sessionIdx}:${pairIdx}`;
      if (!picked.has(pairKey)) {
        picked.set(pairKey, {
          sIdx: item.sessionIdx,
          tIdx: pairIdx,
          ts: session.turns[pairIdx].ts || session.updatedAt,
        });
      }
    }
  }

  const ordered = Array.from(picked.values()).sort(
    (a, b) => a.sIdx - b.sIdx || a.tIdx - b.tIdx
  );

  return {
    status: 'ok',
    query,
    count: ordered.length,
    matches: ordered.map(({ sIdx, tIdx }) => {
      const s = pastSessions[sIdx];
      const t = s.turns[tIdx];
      return {
        when: formatSessionWhen(t.ts || s.updatedAt),
        speaker: t.speaker,
        text: t.text,
      };
    }),
  };
}
