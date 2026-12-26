export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/contacts.readonly',
] as const;

export type WorkspaceToolStatus =
  | 'ok'
  | 'no_results'
  | 'not_connected'
  | 'not_configured'
  | 'auth_required'
  | 'error';

export interface GmailMessageSummary {
  id: string;
  threadId?: string;
  from: string;
  subject: string;
  date: string;
  snippet: string;
}

export interface CalendarEventSummary {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  organizer?: string;
  meetLink?: string;
}

export interface TaskItemSummary {
  id: string;
  title: string;
  notes?: string;
  due?: string;
  status: 'needsAction' | 'completed';
  updated?: string;
}

export interface WorkspaceGmailSearchArgs {
  query?: string;
  maxResults?: number;
}

export interface WorkspaceGmailSearchResult {
  status: WorkspaceToolStatus;
  query?: string;
  count?: number;
  messages?: GmailMessageSummary[];
  message?: string;
  error?: string;
}

export interface WorkspaceCalendarListArgs {
  timeMin?: string;
  timeMax?: string;
  query?: string;
  maxResults?: number;
}

export interface WorkspaceCalendarListResult {
  status: WorkspaceToolStatus;
  timeMin?: string;
  timeMax?: string;
  count?: number;
  events?: CalendarEventSummary[];
  message?: string;
  error?: string;
}

export interface WorkspaceTasksListArgs {
  showCompleted?: boolean;
  maxResults?: number;
}

export interface WorkspaceTasksListResult {
  status: WorkspaceToolStatus;
  count?: number;
  tasks?: TaskItemSummary[];
  message?: string;
  error?: string;
}

export interface WorkspaceTasksCreateArgs {
  title: string;
  notes?: string;
  due?: string;
}

export interface WorkspaceTasksCreateResult {
  status: WorkspaceToolStatus;
  task?: TaskItemSummary;
  message?: string;
  error?: string;
}

export interface ContactPhoneNumber {
  value: string;
  type?: string;
  telUri: string;
}

export interface ContactSummary {
  id: string;
  displayName: string;
  phoneNumbers: ContactPhoneNumber[];
}

export type ContactMatchType = 'exact_unique' | 'needs_confirmation' | 'none';

export interface WorkspaceContactsSearchArgs {
  query: string;
  maxResults?: number;
}

export interface WorkspaceContactsSearchResult {
  status: WorkspaceToolStatus;
  query?: string;
  count?: number;
  matchType?: ContactMatchType;
  contacts?: ContactSummary[];
  message?: string;
  error?: string;
}

export interface InitiatePhoneCallArgs {
  contactName?: string;
  phoneNumber: string;
  confirmedByUser?: boolean;
}

export interface InitiatePhoneCallResult {
  status: 'ok' | 'needs_confirmation' | 'invalid_number';
  contactName?: string;
  phoneNumber?: string;
  telUri?: string;
  message: string;
}

export function extractBearerToken(headerValue: unknown): string | null {
  if (typeof headerValue !== 'string') return null;
  const trimmed = headerValue.trim();
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match) return null;
  const token = match[1].trim();
  return token.length > 0 && token.length <= 4096 ? token : null;
}

export function sanitizeGmailQuery(raw: unknown): string {
  if (typeof raw !== 'string') return 'in:inbox';
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200);
  return cleaned || 'in:inbox';
}

export function sanitizeMaxResults(raw: unknown, fallback: number, max: number): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(max, Math.floor(num)));
}

export function sanitizeSingleLineText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function decodeHtmlEntitiesMinimal(text: string): string {
  if (!text) return '';
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/gi, "'")
    .replace(/&nbsp;/g, ' ');
}

export function extractEmailHeader(headers: unknown, targetName: string): string {
  if (!Array.isArray(headers)) return '';
  const needle = targetName.trim().toLowerCase();
  for (const h of headers) {
    if (!h || typeof h !== 'object') continue;
    const rec = h as Record<string, unknown>;
    if (typeof rec.name === 'string' && rec.name.trim().toLowerCase() === needle) {
      return typeof rec.value === 'string' ? sanitizeSingleLineText(rec.value, 240) : '';
    }
  }
  return '';
}

export function formatGmailMessageSummary(raw: unknown): GmailMessageSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) return null;
  const payload = rec.payload && typeof rec.payload === 'object' ? (rec.payload as Record<string, unknown>) : null;
  const headers = payload?.headers;
  const from = extractEmailHeader(headers, 'From') || 'Unknown sender';
  const subject = extractEmailHeader(headers, 'Subject') || '(No subject)';
  const date = extractEmailHeader(headers, 'Date');
  const rawSnippet = typeof rec.snippet === 'string' ? rec.snippet : '';
  const snippet = sanitizeSingleLineText(decodeHtmlEntitiesMinimal(rawSnippet), 280);
  return {
    id,
    ...(typeof rec.threadId === 'string' && rec.threadId.trim() ? { threadId: rec.threadId.trim() } : {}),
    from,
    subject,
    date,
    snippet,
  };
}

export function normalizeCalendarTimeRange(
  rawMin: unknown,
  rawMax: unknown,
  now: Date = new Date()
): { timeMin: string; timeMax: string } {
  let minDate = typeof rawMin === 'string' && rawMin.trim() ? new Date(rawMin.trim()) : null;
  if (!minDate || Number.isNaN(minDate.getTime())) {
    minDate = new Date(now.getTime());
  }

  let maxDate = typeof rawMax === 'string' && rawMax.trim() ? new Date(rawMax.trim()) : null;
  if (!maxDate || Number.isNaN(maxDate.getTime())) {
    maxDate = new Date(minDate.getTime() + 7 * 24 * 60 * 60 * 1000);
  }

  if (maxDate.getTime() <= minDate.getTime()) {
    maxDate = new Date(minDate.getTime() + 24 * 60 * 60 * 1000);
  }

  return {
    timeMin: minDate.toISOString(),
    timeMax: maxDate.toISOString(),
  };
}

export function formatCalendarEventSummary(raw: unknown): CalendarEventSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) return null;
  const title = sanitizeSingleLineText(rec.summary, 180) || '(Untitled event)';
  const startObj = rec.start && typeof rec.start === 'object' ? (rec.start as Record<string, unknown>) : null;
  const endObj = rec.end && typeof rec.end === 'object' ? (rec.end as Record<string, unknown>) : null;
  const startDateTime = typeof startObj?.dateTime === 'string' ? startObj.dateTime : '';
  const startDate = typeof startObj?.date === 'string' ? startObj.date : '';
  const endDateTime = typeof endObj?.dateTime === 'string' ? endObj.dateTime : '';
  const endDate = typeof endObj?.date === 'string' ? endObj.date : '';
  const allDay = Boolean(!startDateTime && startDate);
  const location = sanitizeSingleLineText(rec.location, 180);
  const organizerObj = rec.organizer && typeof rec.organizer === 'object' ? (rec.organizer as Record<string, unknown>) : null;
  const organizer = sanitizeSingleLineText(organizerObj?.displayName || organizerObj?.email, 120);
  const meetLink =
    typeof rec.hangoutLink === 'string' && rec.hangoutLink.startsWith('https://')
      ? rec.hangoutLink.trim()
      : '';

  return {
    id,
    title,
    start: startDateTime || startDate,
    end: endDateTime || endDate,
    allDay,
    ...(location ? { location } : {}),
    ...(organizer ? { organizer } : {}),
    ...(meetLink ? { meetLink } : {}),
  };
}

export function normalizeTaskDueDate(rawDue: unknown): string | undefined {
  if (typeof rawDue !== 'string') return undefined;
  const trimmed = rawDue.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return undefined;
    return parsed.toISOString();
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return undefined;
  return parsed.toISOString();
}

export function formatTaskItemSummary(raw: unknown): TaskItemSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  const id = typeof rec.id === 'string' ? rec.id.trim() : '';
  if (!id) return null;
  const title = sanitizeSingleLineText(rec.title, 200) || '(Untitled task)';
  const notes = typeof rec.notes === 'string' ? rec.notes.trim().slice(0, 300) : '';
  const due = typeof rec.due === 'string' && rec.due.trim() ? rec.due.trim() : '';
  const status: 'needsAction' | 'completed' =
    rec.status === 'completed' ? 'completed' : 'needsAction';
  const updated = typeof rec.updated === 'string' && rec.updated.trim() ? rec.updated.trim() : '';

  return {
    id,
    title,
    status,
    ...(notes ? { notes } : {}),
    ...(due ? { due } : {}),
    ...(updated ? { updated } : {}),
  };
}

export function buildWorkspaceStatusMessage(status: WorkspaceToolStatus): string {
  switch (status) {
    case 'not_configured':
      return 'Google Workspace is not set up in this app yet. Finish connecting Google Workspace in Settings first.';
    case 'not_connected':
      return 'Google Workspace is not connected yet. Open Settings and click Sign in with Google to allow access.';
    case 'auth_required':
      return 'Your Google Workspace connection expired. Please open Settings and reconnect your Google account.';
    case 'no_results':
      return 'No matching items were found.';
    case 'error':
      return 'Could not reach Google Workspace right now.';
    default:
      return '';
  }
}

export function formatWorkspaceAuthError(err: unknown): string {
  const rec = err && typeof err === 'object' ? (err as Record<string, unknown>) : null;
  const code = typeof rec?.code === 'string' ? rec.code.trim().toLowerCase() : '';
  const rawMessage =
    err instanceof Error
      ? err.message
      : typeof rec?.message === 'string'
        ? rec.message
        : '';

  if (
    code === 'auth/oauth-denied' ||
    code === 'auth/unauthorized-domain' ||
    /access_denied|error\s*403|403:|test\s*user|verification\s*process|org_internal|not\s*completed/i.test(
      rawMessage
    )
  ) {
    return "Google blocked sign-in for this account. Add this email as a Test user in Google Cloud Console → APIs & Services → OAuth consent screen (Testing mode), then try again.";
  }

  if (code === 'auth/popup-blocked') {
    return 'Pop-up was blocked by your browser. Please allow pop-ups for this site and try again.';
  }

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return "Sign-in was closed before completing. If Google showed 'Access blocked (403)' for this email, add it under OAuth consent screen → Test users in Google Cloud Console.";
  }

  return (
    rawMessage.trim() ||
    'Sign-in was cancelled or blocked. Allow pop-ups and try again.'
  );
}

export function buildGmailToolPayload(
  result: WorkspaceGmailSearchResult,
  query: string
): Record<string, unknown> {
  if (result.status !== 'ok') {
    return {
      status: result.status,
      query,
      message: result.message || result.error || buildWorkspaceStatusMessage(result.status),
    };
  }
  const messages = Array.isArray(result.messages) ? result.messages.slice(0, 8) : [];
  if (messages.length === 0) {
    return {
      status: 'no_results',
      query,
      count: 0,
      message: `No emails matched "${query}".`,
    };
  }
  return {
    status: 'ok',
    query,
    count: messages.length,
    emails: messages.map((m) => ({
      from: m.from,
      subject: m.subject,
      date: m.date,
      snippet: m.snippet,
    })),
  };
}

export function buildCalendarToolPayload(
  result: WorkspaceCalendarListResult
): Record<string, unknown> {
  if (result.status !== 'ok') {
    return {
      status: result.status,
      message: result.message || result.error || buildWorkspaceStatusMessage(result.status),
    };
  }
  const events = Array.isArray(result.events) ? result.events.slice(0, 10) : [];
  if (events.length === 0) {
    return {
      status: 'no_results',
      count: 0,
      ...(result.timeMin ? { timeMin: result.timeMin } : {}),
      ...(result.timeMax ? { timeMax: result.timeMax } : {}),
      message: 'No calendar events were found in that time range.',
    };
  }
  return {
    status: 'ok',
    count: events.length,
    ...(result.timeMin ? { timeMin: result.timeMin } : {}),
    ...(result.timeMax ? { timeMax: result.timeMax } : {}),
    events: events.map((e) => ({
      title: e.title,
      start: e.start,
      end: e.end,
      allDay: e.allDay,
      ...(e.location ? { location: e.location } : {}),
      ...(e.organizer ? { organizer: e.organizer } : {}),
    })),
  };
}

export function buildTasksListToolPayload(
  result: WorkspaceTasksListResult
): Record<string, unknown> {
  if (result.status !== 'ok') {
    return {
      status: result.status,
      message: result.message || result.error || buildWorkspaceStatusMessage(result.status),
    };
  }
  const tasks = Array.isArray(result.tasks) ? result.tasks.slice(0, 15) : [];
  if (tasks.length === 0) {
    return {
      status: 'no_results',
      count: 0,
      message: 'No tasks or reminders were found.',
    };
  }
  return {
    status: 'ok',
    count: tasks.length,
    tasks: tasks.map((t) => ({
      title: t.title,
      status: t.status,
      ...(t.due ? { due: t.due } : {}),
      ...(t.notes ? { notes: t.notes } : {}),
    })),
  };
}

export function buildTasksCreateToolPayload(
  result: WorkspaceTasksCreateResult
): Record<string, unknown> {
  if (result.status !== 'ok' || !result.task) {
    return {
      status: result.status === 'ok' ? 'error' : result.status,
      message: result.message || result.error || buildWorkspaceStatusMessage(result.status),
    };
  }
  return {
    status: 'ok',
    message: `Created reminder "${result.task.title}".`,
    task: {
      title: result.task.title,
      status: result.task.status,
      ...(result.task.due ? { due: result.task.due } : {}),
      ...(result.task.notes ? { notes: result.task.notes } : {}),
    },
  };
}

export function sanitizePhoneForTel(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 3 || digits.length > 20) return null;
  return `${hasPlus ? '+' : ''}${digits}`;
}

export function buildTelUri(rawPhone: unknown): string | null {
  const sanitized = sanitizePhoneForTel(rawPhone);
  return sanitized ? `tel:${sanitized}` : null;
}

export function normalizeContactNameForMatch(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().toLowerCase();
}

export function formatContactSummary(raw: unknown): ContactSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const rawRec = raw as Record<string, unknown>;
  const person =
    rawRec.person && typeof rawRec.person === 'object'
      ? (rawRec.person as Record<string, unknown>)
      : rawRec;

  const id = typeof person.resourceName === 'string' && person.resourceName.trim()
    ? person.resourceName.trim()
    : '';
  const names = Array.isArray(person.names) ? person.names : [];
  let displayName = '';
  for (const n of names) {
    if (!n || typeof n !== 'object') continue;
    const nRec = n as Record<string, unknown>;
    const candidate =
      sanitizeSingleLineText(nRec.displayName, 140) ||
      sanitizeSingleLineText(
        `${typeof nRec.givenName === 'string' ? nRec.givenName : ''} ${typeof nRec.familyName === 'string' ? nRec.familyName : ''}`,
        140
      );
    if (candidate) {
      displayName = candidate;
      break;
    }
  }

  const rawPhones = Array.isArray(person.phoneNumbers) ? person.phoneNumbers : [];
  const phoneNumbers: ContactPhoneNumber[] = [];
  const seenTel = new Set<string>();
  for (const p of rawPhones) {
    if (!p || typeof p !== 'object') continue;
    const pRec = p as Record<string, unknown>;
    const value = sanitizeSingleLineText(pRec.value, 60);
    const telUri = buildTelUri(value);
    if (!value || !telUri || seenTel.has(telUri)) continue;
    seenTel.add(telUri);
    const rawType = sanitizeSingleLineText(pRec.formattedType || pRec.type, 40);
    phoneNumbers.push({
      value,
      telUri,
      ...(rawType ? { type: rawType } : {}),
    });
  }

  if (!displayName && phoneNumbers.length === 0) return null;
  return {
    id: id || `contact-${displayName || phoneNumbers[0]?.telUri || 'unknown'}`,
    displayName: displayName || phoneNumbers[0]?.value || 'Unknown contact',
    phoneNumbers,
  };
}

export function evaluateContactMatch(
  query: string,
  contacts: ContactSummary[]
): {
  matchType: ContactMatchType;
  exactContact?: ContactSummary;
  callableContacts: ContactSummary[];
  reason: string;
} {
  const callableContacts = contacts.filter((c) => c.phoneNumbers.length > 0);
  if (callableContacts.length === 0) {
    return {
      matchType: 'none',
      callableContacts: [],
      reason:
        contacts.length > 0
          ? `Found contact(s) matching "${query}", but none have a saved phone number.`
          : `No Google Contacts matched "${query}".`,
    };
  }

  const normQuery = normalizeContactNameForMatch(query);
  const exactMatches = normQuery
    ? callableContacts.filter((c) => normalizeContactNameForMatch(c.displayName) === normQuery)
    : [];

  if (
    callableContacts.length === 1 &&
    exactMatches.length === 1 &&
    exactMatches[0].phoneNumbers.length === 1
  ) {
    const exact = exactMatches[0];
    return {
      matchType: 'exact_unique',
      exactContact: exact,
      callableContacts,
      reason: `Exact match found: ${exact.displayName} (${exact.phoneNumbers[0].value}).`,
    };
  }

  return {
    matchType: 'needs_confirmation',
    callableContacts,
    reason:
      callableContacts.length === 1 && callableContacts[0].phoneNumbers.length > 1
        ? `${callableContacts[0].displayName} has multiple phone numbers. Ask the user which number to call.`
        : callableContacts.length > 1
          ? `Found ${callableContacts.length} possible contacts matching "${query}". Ask the user to confirm which one to call.`
          : `Found partial contact match "${callableContacts[0].displayName}" for "${query}". Ask the user to confirm before dialing.`,
  };
}

export function buildContactsToolPayload(
  result: WorkspaceContactsSearchResult,
  query: string
): Record<string, unknown> {
  if (result.status !== 'ok') {
    return {
      status: result.status,
      query,
      message: result.message || result.error || buildWorkspaceStatusMessage(result.status),
    };
  }
  const contacts = Array.isArray(result.contacts) ? result.contacts.slice(0, 10) : [];
  const evaluation = evaluateContactMatch(query, contacts);
  if (evaluation.matchType === 'none') {
    return {
      status: 'no_results',
      query,
      matchType: 'none',
      count: 0,
      message: evaluation.reason,
    };
  }
  return {
    status: 'ok',
    query,
    matchType: evaluation.matchType,
    count: evaluation.callableContacts.length,
    ...(evaluation.exactContact
      ? {
          exactContact: {
            displayName: evaluation.exactContact.displayName,
            phoneNumber: evaluation.exactContact.phoneNumbers[0].value,
            telUri: evaluation.exactContact.phoneNumbers[0].telUri,
          },
        }
      : {}),
    contacts: evaluation.callableContacts.map((c) => ({
      displayName: c.displayName,
      phoneNumbers: c.phoneNumbers.map((p) => ({
        value: p.value,
        ...(p.type ? { type: p.type } : {}),
        telUri: p.telUri,
      })),
    })),
    message: evaluation.reason,
  };
}

export function parseSenderParts(rawFrom: string): { name: string; email: string } {
  const cleaned = rawFrom.replace(/\s+/g, ' ').trim();
  if (!cleaned) return { name: 'Unknown sender', email: '' };
  const angleMatch = /^(.*?)<([^>]+)>$/.exec(cleaned);
  if (angleMatch) {
    const rawName = angleMatch[1].trim().replace(/^["']|["']$/g, '');
    const email = angleMatch[2].trim();
    return {
      name: rawName || email.split('@')[0] || email,
      email,
    };
  }
  if (cleaned.includes('@') && !cleaned.includes(' ')) {
    return { name: cleaned.split('@')[0] || cleaned, email: cleaned };
  }
  return { name: cleaned, email: '' };
}

export function buildGmailThreadUrl(msg: Pick<GmailMessageSummary, 'id' | 'threadId'>): string {
  const refId = (msg.threadId && msg.threadId.trim()) || msg.id.trim();
  return `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(refId)}`;
}

export function formatShortEmailDate(rawDate: string, now: Date = new Date()): string {
  const trimmed = rawDate.trim();
  if (!trimmed) return '';
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return trimmed.slice(0, 20);
  const sameDay =
    parsed.getFullYear() === now.getFullYear() &&
    parsed.getMonth() === now.getMonth() &&
    parsed.getDate() === now.getDate();
  if (sameDay) {
    return parsed.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const sameYear = parsed.getFullYear() === now.getFullYear();
  return parsed.toLocaleDateString([], {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function formatCalendarDateParts(
  start: string,
  end: string,
  allDay: boolean
): { month: string; day: string; timeRange: string } {
  const trimmedStart = start.trim();
  if (allDay || /^\d{4}-\d{2}-\d{2}$/.test(trimmedStart)) {
    const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmedStart);
    if (dateMatch) {
      const localDate = new Date(
        Number(dateMatch[1]),
        Number(dateMatch[2]) - 1,
        Number(dateMatch[3])
      );
      return {
        month: localDate.toLocaleDateString([], { month: 'short' }).toUpperCase(),
        day: String(localDate.getDate()),
        timeRange: `${localDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · All day`,
      };
    }
    return { month: '', day: '•', timeRange: 'All day' };
  }
  const startDate = new Date(trimmedStart);
  if (Number.isNaN(startDate.getTime())) {
    return { month: '', day: '•', timeRange: trimmedStart };
  }
  const endDate = end ? new Date(end) : null;
  const month = startDate.toLocaleDateString([], { month: 'short' }).toUpperCase();
  const day = String(startDate.getDate());
  const dateLabel = startDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  const startTime = startDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (endDate && !Number.isNaN(endDate.getTime())) {
    const endTime = endDate.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const sameDay =
      startDate.getFullYear() === endDate.getFullYear() &&
      startDate.getMonth() === endDate.getMonth() &&
      startDate.getDate() === endDate.getDate();
    return {
      month,
      day,
      timeRange: sameDay
        ? `${dateLabel} · ${startTime} – ${endTime}`
        : `${dateLabel}, ${startTime} – ${endDate.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${endTime}`,
    };
  }
  return { month, day, timeRange: `${dateLabel} · ${startTime}` };
}

export function formatTaskDueLabel(due?: string): string {
  if (!due) return '';
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(due.trim());
  if (dateMatch) {
    const localDate = new Date(
      Number(dateMatch[1]),
      Number(dateMatch[2]) - 1,
      Number(dateMatch[3])
    );
    if (!Number.isNaN(localDate.getTime())) {
      return localDate.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    }
  }
  const parsed = new Date(due);
  if (Number.isNaN(parsed.getTime())) return '';
  return parsed.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

export function getSafeMeetLink(url?: string): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

