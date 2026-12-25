import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MAX_STORED_SESSIONS,
  MAX_TURNS_PER_SESSION,
  PAST_CONVERSATIONS_STORAGE_KEY,
  appendMemoryTurn,
  loadMemorySessions,
  saveMemorySessions,
  searchPastConversations,
  seedLegacyRecentConversation,
  type MemorySession,
} from './conversationMemory.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
}

test('appendMemoryTurn caps turns per session, caps sessions, and dedupes consecutive repeats', () => {
  let sessions: MemorySession[] = [];
  for (let i = 0; i < MAX_TURNS_PER_SESSION + 5; i++) {
    sessions = appendMemoryTurn(sessions, 's1', 'user', `Turn ${i}`, 1000 + i);
  }
  assert.equal(sessions[0].turns.length, MAX_TURNS_PER_SESSION);
  assert.equal(sessions[0].turns[0].text, 'Turn 5');

  const beforeDup = sessions[0].turns.length;
  sessions = appendMemoryTurn(sessions, 's1', 'user', `Turn ${MAX_TURNS_PER_SESSION + 4}`, 2000);
  assert.equal(sessions[0].turns.length, beforeDup);

  for (let s = 2; s <= MAX_STORED_SESSIONS + 4; s++) {
    sessions = appendMemoryTurn(sessions, `s${s}`, 'user', `Session ${s}`, 3000 + s);
  }
  assert.equal(sessions.length, MAX_STORED_SESSIONS);
  assert.equal(sessions[0].id, 's5');
});

test('searchPastConversations matches English and Nepali topics and excludes current session', () => {
  let sessions: MemorySession[] = [];
  sessions = appendMemoryTurn(sessions, 'prev1', 'user', 'म बुटवलतिर सोरौलीमा बस्छु', 1000);
  sessions = appendMemoryTurn(sessions, 'prev1', 'ai', 'ए, सोरौली बुटवल नजिकै रैछ!', 1001);
  sessions = appendMemoryTurn(sessions, 'prev2', 'user', 'I love drinking black coffee in the morning', 2000);
  sessions = appendMemoryTurn(sessions, 'prev2', 'ai', 'Nice, strong morning energy!', 2001);
  sessions = appendMemoryTurn(sessions, 'curr', 'user', 'Current turn coffee chat', 3000);

  const nepali = searchPastConversations(sessions, { query: 'सोरौली', currentSessionId: 'curr' });
  assert.equal(nepali.status, 'ok');
  assert.ok(nepali.matches.some((m) => m.text.includes('बुटवल')));

  const english = searchPastConversations(sessions, { query: 'coffee', currentSessionId: 'curr' });
  assert.equal(english.status, 'ok');
  assert.ok(english.matches.every((m) => !m.text.includes('Current turn')));

  const recent = searchPastConversations(sessions, { query: 'what did we talk about before', currentSessionId: 'curr' });
  assert.equal(recent.status, 'ok');
  assert.ok(recent.count > 0);

  const miss = searchPastConversations(sessions, { query: 'astronaut submarine', currentSessionId: 'curr' });
  assert.equal(miss.status, 'no_results');
});

test('seedLegacyRecentConversation imports cattech_recent_conversation once', () => {
  const store = createMemoryStorage();
  store.setItem('cattech_recent_conversation', '[4:33:48 PM] USER: आज योमरी पूर्णिमा हो\n[4:34:03 PM] AI: मिठो योमरी खाने दिन!');
  seedLegacyRecentConversation(store, 5000);
  const loaded = loadMemorySessions(store);
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].turns.length, 2);
  assert.ok(store.getItem(PAST_CONVERSATIONS_STORAGE_KEY));

  // Round-trip save/load
  saveMemorySessions(appendMemoryTurn(loaded, 's2', 'user', 'hello', 6000), store);
  assert.equal(loadMemorySessions(store).length, 2);
});
