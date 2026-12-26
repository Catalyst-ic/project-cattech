import assert from 'node:assert/strict';
import test from 'node:test';
import {
  WORKSPACE_SCOPES,
  buildCalendarToolPayload,
  buildContactsToolPayload,
  buildGmailThreadUrl,
  buildGmailToolPayload,
  buildTasksCreateToolPayload,
  buildTasksListToolPayload,
  buildTelUri,
  decodeHtmlEntitiesMinimal,
  evaluateContactMatch,
  extractBearerToken,
  formatCalendarDateParts,
  formatCalendarEventSummary,
  formatContactSummary,
  formatGmailMessageSummary,
  formatShortEmailDate,
  formatTaskDueLabel,
  formatTaskItemSummary,
  formatWorkspaceAuthError,
  getSafeMeetLink,
  normalizeCalendarTimeRange,
  normalizeTaskDueDate,
  parseSenderParts,
  sanitizeGmailQuery,
  sanitizeMaxResults,
  sanitizePhoneForTel,
} from './workspaceUtils.ts';

test('WORKSPACE_SCOPES requests least-privilege Gmail/Calendar/Contacts read-only and Tasks', () => {
  assert.deepEqual([...WORKSPACE_SCOPES], [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/calendar.events.readonly',
    'https://www.googleapis.com/auth/tasks',
    'https://www.googleapis.com/auth/contacts.readonly',
  ]);
});

test('extractBearerToken extracts valid Bearer token and rejects malformed headers', () => {
  assert.equal(extractBearerToken('Bearer ya29.abc_123'), 'ya29.abc_123');
  assert.equal(extractBearerToken('bearer token-xyz'), 'token-xyz');
  assert.equal(extractBearerToken('Basic abc'), null);
  assert.equal(extractBearerToken('Bearer '), null);
  assert.equal(extractBearerToken(undefined), null);
});

test('sanitizeGmailQuery defaults to in:inbox and collapses whitespace', () => {
  assert.equal(sanitizeGmailQuery(''), 'in:inbox');
  assert.equal(sanitizeGmailQuery(null), 'in:inbox');
  assert.equal(sanitizeGmailQuery('  from:boss\nnewer_than:7d  '), 'from:boss newer_than:7d');
});

test('sanitizeMaxResults clamps into range', () => {
  assert.equal(sanitizeMaxResults(undefined, 5, 10), 5);
  assert.equal(sanitizeMaxResults(0, 5, 10), 1);
  assert.equal(sanitizeMaxResults(99, 5, 10), 10);
  assert.equal(sanitizeMaxResults(4.8, 5, 10), 4);
});

test('formatGmailMessageSummary extracts headers and decodes snippet entities', () => {
  assert.equal(decodeHtmlEntitiesMinimal('It&#39;s &amp; &quot;good&quot;'), 'It\'s & "good"');
  const summary = formatGmailMessageSummary({
    id: 'm1',
    threadId: 't1',
    snippet: 'Don&#39;t forget our sync &amp; demo',
    payload: {
      headers: [
        { name: 'From', value: 'Alice <alice@example.com>' },
        { name: 'Subject', value: 'Project update' },
        { name: 'Date', value: 'Tue, 24 Dec 2026 10:00:00 +0000' },
      ],
    },
  });
  assert.deepEqual(summary, {
    id: 'm1',
    threadId: 't1',
    from: 'Alice <alice@example.com>',
    subject: 'Project update',
    date: 'Tue, 24 Dec 2026 10:00:00 +0000',
    snippet: "Don't forget our sync & demo",
  });
});

test('normalizeCalendarTimeRange provides safe 7-day default window', () => {
  const now = new Date('2026-12-25T08:00:00.000Z');
  const range = normalizeCalendarTimeRange(undefined, undefined, now);
  assert.equal(range.timeMin, '2026-12-25T08:00:00.000Z');
  assert.equal(range.timeMax, '2027-01-01T08:00:00.000Z');

  const inverted = normalizeCalendarTimeRange(
    '2026-12-26T00:00:00.000Z',
    '2026-12-25T00:00:00.000Z',
    now
  );
  assert.equal(inverted.timeMax, '2026-12-27T00:00:00.000Z');
});

test('formatCalendarEventSummary handles timed and all-day events', () => {
  const timed = formatCalendarEventSummary({
    id: 'e1',
    summary: 'Design Review',
    start: { dateTime: '2026-12-26T10:00:00Z' },
    end: { dateTime: '2026-12-26T11:00:00Z' },
    location: 'Room 2',
  });
  assert.deepEqual(timed, {
    id: 'e1',
    title: 'Design Review',
    start: '2026-12-26T10:00:00Z',
    end: '2026-12-26T11:00:00Z',
    allDay: false,
    location: 'Room 2',
  });

  const allDay = formatCalendarEventSummary({
    id: 'e2',
    summary: 'Holiday',
    start: { date: '2026-12-27' },
    end: { date: '2026-12-28' },
  });
  assert.equal(allDay?.allDay, true);
  assert.equal(allDay?.start, '2026-12-27');
});

test('normalizeTaskDueDate converts YYYY-MM-DD to RFC 3339 and rejects garbage', () => {
  assert.equal(normalizeTaskDueDate('2026-12-31'), '2026-12-31T00:00:00.000Z');
  assert.equal(normalizeTaskDueDate('2026-12-31T15:30:00Z'), '2026-12-31T15:30:00.000Z');
  assert.equal(normalizeTaskDueDate('not-a-date'), undefined);
  assert.equal(normalizeTaskDueDate(''), undefined);
});

test('formatTaskItemSummary normalizes completed and needsAction statuses', () => {
  const task = formatTaskItemSummary({
    id: 'task1',
    title: 'Buy milk',
    notes: '2 liters',
    due: '2026-12-28T00:00:00.000Z',
    status: 'needsAction',
  });
  assert.deepEqual(task, {
    id: 'task1',
    title: 'Buy milk',
    status: 'needsAction',
    notes: '2 liters',
    due: '2026-12-28T00:00:00.000Z',
  });
});

test('tool payload builders handle not_connected and empty results cleanly', () => {
  const disconnected = buildGmailToolPayload({ status: 'not_connected' }, 'in:inbox');
  assert.equal(disconnected.status, 'not_connected');
  assert.match(String(disconnected.message), /Settings/);

  const emptyCal = buildCalendarToolPayload({ status: 'ok', events: [] });
  assert.equal(emptyCal.status, 'no_results');
  assert.equal(emptyCal.count, 0);

  const emptyTasks = buildTasksListToolPayload({ status: 'ok', tasks: [] });
  assert.equal(emptyTasks.status, 'no_results');

  const created = buildTasksCreateToolPayload({
    status: 'ok',
    task: { id: 't1', title: 'Call mom', status: 'needsAction' },
  });
  assert.equal(created.status, 'ok');
  assert.match(String(created.message), /Call mom/);
});

test('overlay formatting helpers parse senders, build safe links, and format dates', () => {
  assert.deepEqual(parseSenderParts('"Alice Smith" <alice@example.com>'), {
    name: 'Alice Smith',
    email: 'alice@example.com',
  });
  assert.deepEqual(parseSenderParts('bob@example.com'), {
    name: 'bob',
    email: 'bob@example.com',
  });
  assert.equal(
    buildGmailThreadUrl({ id: 'm1', threadId: 't/1' }),
    'https://mail.google.com/mail/u/0/#inbox/t%2F1'
  );
  assert.equal(
    buildGmailThreadUrl({ id: 'm9' }),
    'https://mail.google.com/mail/u/0/#inbox/m9'
  );
  assert.equal(getSafeMeetLink('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij');
  assert.equal(getSafeMeetLink('javascript:alert(1)'), null);
  assert.equal(formatShortEmailDate(''), '');
  assert.ok(formatShortEmailDate('2026-12-20T10:00:00Z', new Date('2026-12-25T10:00:00Z')).length > 0);
  const allDayParts = formatCalendarDateParts('2026-12-27', '2026-12-28', true);
  assert.equal(allDayParts.day, '27');
  assert.match(allDayParts.timeRange, /All day/);
  assert.match(formatTaskDueLabel('2026-12-28T00:00:00.000Z'), /28/);
});

test('sanitizePhoneForTel and formatContactSummary normalize Google People API results', () => {
  assert.equal(sanitizePhoneForTel('+977 981-234-5678'), '+9779812345678');
  assert.equal(buildTelUri('(555) 123-4567'), 'tel:5551234567');
  assert.equal(sanitizePhoneForTel('javascript:alert(1)'), null);

  const contact = formatContactSummary({
    person: {
      resourceName: 'people/c1',
      names: [{ displayName: 'Mom' }],
      phoneNumbers: [
        { value: '+977 980-000-0001', type: 'mobile' },
        { value: '+9779800000001', type: 'mobile' },
      ],
    },
  });
  assert.deepEqual(contact, {
    id: 'people/c1',
    displayName: 'Mom',
    phoneNumbers: [{ value: '+977 980-000-0001', type: 'mobile', telUri: 'tel:+9779800000001' }],
  });
});

test('evaluateContactMatch requires exact unique match before auto-dialing', () => {
  const exact = evaluateContactMatch('mom', [
    { id: 'c1', displayName: 'Mom', phoneNumbers: [{ value: '9800000001', telUri: 'tel:9800000001' }] },
  ]);
  assert.equal(exact.matchType, 'exact_unique');

  const partial = evaluateContactMatch('Jo', [
    { id: 'c2', displayName: 'John Smith', phoneNumbers: [{ value: '5551234', telUri: 'tel:5551234' }] },
  ]);
  assert.equal(partial.matchType, 'needs_confirmation');

  const multi = evaluateContactMatch('Raj', [
    { id: 'c3', displayName: 'Raj', phoneNumbers: [{ value: '5551111', telUri: 'tel:5551111' }] },
    { id: 'c4', displayName: 'Raj Sharma', phoneNumbers: [{ value: '5552222', telUri: 'tel:5552222' }] },
  ]);
  assert.equal(multi.matchType, 'needs_confirmation');

  const multiNums = evaluateContactMatch('Alice', [
    {
      id: 'c5',
      displayName: 'Alice',
      phoneNumbers: [
        { value: '5553333', type: 'mobile', telUri: 'tel:5553333' },
        { value: '5554444', type: 'work', telUri: 'tel:5554444' },
      ],
    },
  ]);
  assert.equal(multiNums.matchType, 'needs_confirmation');

  const payload = buildContactsToolPayload({ status: 'ok', contacts: [] }, 'Unknown');
  assert.equal(payload.status, 'no_results');
});

test('formatWorkspaceAuthError explains test-user blocks and popup errors clearly', () => {
  const denied = formatWorkspaceAuthError({
    code: 'auth/oauth-denied',
    message: 'Error 403: access_denied',
  });
  assert.match(denied, /Test user/i);

  const closed = formatWorkspaceAuthError({ code: 'auth/popup-closed-by-user' });
  assert.match(closed, /Test users/i);

  const blocked = formatWorkspaceAuthError({ code: 'auth/popup-blocked' });
  assert.match(blocked, /Pop-up was blocked/i);
});
