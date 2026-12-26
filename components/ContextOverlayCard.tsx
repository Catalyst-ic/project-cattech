import React from 'react';
import {
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Clock,
  ExternalLink,
  MapPin,
  Phone,
  Search,
  Video,
  X,
} from 'lucide-react';
import type { WebSearchResultItem, WebSearchSource } from '../utils/webSearchUtils';
import {
  buildGmailThreadUrl,
  formatCalendarDateParts,
  formatShortEmailDate,
  formatTaskDueLabel,
  getSafeMeetLink,
  parseSenderParts,
  type CalendarEventSummary,
  type ContactMatchType,
  type ContactSummary,
  type GmailMessageSummary,
  type TaskItemSummary,
} from '../utils/workspaceUtils';

export type ContextOverlayState =
  | {
      kind: 'web';
      query: string;
      summary?: string;
      sources: WebSearchSource[];
      results?: WebSearchResultItem[];
    }
  | {
      kind: 'gmail';
      query: string;
      messages: GmailMessageSummary[];
    }
  | {
      kind: 'calendar';
      query?: string;
      events: CalendarEventSummary[];
    }
  | {
      kind: 'tasks';
      mode: 'list' | 'created';
      tasks: TaskItemSummary[];
    }
  | {
      kind: 'contacts';
      query: string;
      matchType: ContactMatchType;
      contacts: ContactSummary[];
      dialTarget?: {
        contactName: string;
        phoneNumber: string;
        telUri: string;
      };
    };

interface ContextOverlayCardProps {
  state: ContextOverlayState;
  onDismiss: () => void;
}

const AVATAR_PALETTE = [
  'bg-[#ea4335] text-white',
  'bg-[#1a73e8] text-white',
  'bg-[#34a853] text-white',
  'bg-[#f9ab00] text-[#202124]',
  'bg-[#9334e6] text-white',
  'bg-[#00897b] text-white',
];

function getAvatarTone(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTE[Math.abs(hash) % AVATAR_PALETTE.length];
}

function getSourceOriginLabel(origin?: WebSearchResultItem['origin']): string {
  switch (origin) {
    case 'wikipedia':
      return 'Wikipedia';
    case 'openstreetmap':
      return 'OpenStreetMap';
    case 'google_news':
      return 'News';
    default:
      return '';
  }
}

function GoogleGMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.8-.07-1.56-.21-2.27H12v4.51h6.47a5.54 5.54 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.8.14-1.57.38-2.29v-3.1H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4.01-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4.01 3.1c.95-2.84 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function GmailMark() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden="true">
      <path fill="#4285F4" d="M2 6.5V18a1.5 1.5 0 0 0 1.5 1.5H6V10.6l6 4.4 6-4.4v8.9h2.5A1.5 1.5 0 0 0 22 18V6.5a2 2 0 0 0-3.2-1.6L12 10 5.2 4.9A2 2 0 0 0 2 6.5Z" />
      <path fill="#EA4335" d="M6 10.6V6.5L12 11l6-4.5v4.1l-6 4.4-6-4.4Z" />
      <path fill="#FBBC04" d="M18 6.5l.8-.6A2 2 0 0 1 22 7.5v3l-4 3V6.5Z" />
      <path fill="#34A853" d="M18 10.6V19.5h2.5A1.5 1.5 0 0 0 22 18v-7.5l-4 .1Z" />
      <path fill="#C5221F" d="M2 7.5a2 2 0 0 1 3.2-1.6L6 6.5v4.1l-4-3.1Z" />
    </svg>
  );
}

export const ContextOverlayCard: React.FC<ContextOverlayCardProps> = ({ state, onDismiss }) => {
  const ariaLabel =
    state.kind === 'gmail'
      ? 'Gmail messages'
      : state.kind === 'calendar'
        ? 'Google Calendar events'
        : state.kind === 'tasks'
          ? 'Google Tasks'
          : state.kind === 'contacts'
            ? 'Google Contacts'
            : 'Google search results';

  const handleClose = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    onDismiss();
  };

  if (state.kind === 'gmail') {
    return (
      <aside
        aria-label={ariaLabel}
        className="fixed bottom-4 left-4 z-40 w-[348px] sm:w-[392px] max-w-[calc(100vw-2rem)] max-h-[60vh] flex flex-col overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-[0_12px_36px_rgba(0,0,0,0.42)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#e8eaed] bg-[#f6f8fc] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <GmailMark />
            <span className="text-[13px] font-semibold text-[#202124] shrink-0">Gmail</span>
            {state.query && state.query !== 'in:inbox' ? (
              <span className="truncate rounded-full bg-white px-2 py-0.5 text-[10px] font-medium text-[#5f6368] border border-[#dadce0]">
                {state.query}
              </span>
            ) : (
              <span className="text-[11px] text-[#5f6368]">Inbox</span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-medium text-[#5f6368]">
              {state.messages.length}
            </span>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close Gmail card"
              className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#202124]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <ul className="divide-y divide-[#f1f3f4] overflow-y-auto">
          {state.messages.map((msg) => {
            const sender = parseSenderParts(msg.from);
            const initial = (sender.name || '?').trim().charAt(0).toUpperCase() || '?';
            const shortDate = formatShortEmailDate(msg.date);
            const href = buildGmailThreadUrl(msg);
            return (
              <li key={msg.id}>
                <a
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start gap-2.5 px-3.5 py-2.5 transition hover:bg-[#f2f6fc]"
                >
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${getAvatarTone(sender.email || sender.name)}`}
                    aria-hidden="true"
                  >
                    {initial}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-[12px] font-semibold text-[#202124] group-hover:text-[#1a73e8]">
                        {sender.name}
                      </span>
                      <span className="shrink-0 text-[10px] font-medium text-[#5f6368]">
                        {shortDate}
                      </span>
                    </div>
                    {sender.email && sender.email !== sender.name && (
                      <div className="truncate text-[10px] text-[#70757a]">{sender.email}</div>
                    )}
                    <div className="mt-0.5 truncate text-[12px] font-medium text-[#202124]">
                      {msg.subject}
                    </div>
                    {msg.snippet && (
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5f6368]">
                        {msg.snippet}
                      </p>
                    )}
                    <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-medium text-[#1a73e8] opacity-90 group-hover:underline">
                      <span>Open in Gmail</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </div>
                  </div>
                </a>
              </li>
            );
          })}
        </ul>
      </aside>
    );
  }

  if (state.kind === 'calendar') {
    return (
      <aside
        aria-label={ariaLabel}
        className="fixed bottom-4 left-4 z-40 w-[348px] sm:w-[392px] max-w-[calc(100vw-2rem)] max-h-[60vh] flex flex-col overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-[0_12px_36px_rgba(0,0,0,0.42)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#e8eaed] bg-[#f8fbff] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[#1a73e8] text-white">
              <Calendar className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-[13px] font-semibold text-[#202124]">
                Google Calendar
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-medium text-[#5f6368]">
              {state.events.length} {state.events.length === 1 ? 'event' : 'events'}
            </span>
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close Calendar card"
              className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#202124]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <ul className="divide-y divide-[#f1f3f4] overflow-y-auto">
          {state.events.map((event) => {
            const parts = formatCalendarDateParts(event.start, event.end, event.allDay);
            const safeMeet = getSafeMeetLink(event.meetLink);
            return (
              <li key={event.id} className="flex items-start gap-3 px-3.5 py-2.5">
                <div className="flex w-10 shrink-0 flex-col items-center rounded-lg border border-[#d2e3fc] bg-[#e8f0fe] py-1 text-center">
                  <span className="text-[9px] font-bold tracking-wider text-[#1967d2]">
                    {parts.month || 'DAY'}
                  </span>
                  <span className="text-base font-semibold leading-tight text-[#174ea6]">
                    {parts.day}
                  </span>
                </div>
                <div className="min-w-0 flex-1 border-l-2 border-[#1a73e8] pl-2.5">
                  <div className="truncate text-[12.5px] font-semibold text-[#202124]">
                    {event.title}
                  </div>
                  <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#5f6368]">
                    <Clock className="h-3 w-3 shrink-0 text-[#1a73e8]" />
                    <span className="truncate">{parts.timeRange}</span>
                  </div>
                  {event.location && (
                    <div className="mt-0.5 flex items-center gap-1 text-[11px] text-[#5f6368]">
                      <MapPin className="h-3 w-3 shrink-0 text-[#5f6368]" />
                      <span className="truncate">{event.location}</span>
                    </div>
                  )}
                  {safeMeet && (
                    <a
                      href={safeMeet}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-[#1a73e8] px-2 py-1 text-[10px] font-medium text-white transition hover:bg-[#1765cc]"
                    >
                      <Video className="h-3 w-3" />
                      <span>Join meeting</span>
                      <ExternalLink className="h-2.5 w-2.5 opacity-90" />
                    </a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
    );
  }

  if (state.kind === 'tasks') {
    const isCreated = state.mode === 'created';
    return (
      <aside
        aria-label={ariaLabel}
        className="fixed bottom-4 left-4 z-40 w-[340px] sm:w-[376px] max-w-[calc(100vw-2rem)] max-h-[60vh] flex flex-col overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-[0_12px_36px_rgba(0,0,0,0.42)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#e8eaed] bg-[#f8fbff] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1a73e8] text-white">
              <Check className="h-3.5 w-3.5 stroke-[2.5]" />
            </div>
            <span className="truncate text-[13px] font-semibold text-[#202124]">
              Google Tasks
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isCreated && (
              <span className="text-[10px] font-medium text-[#5f6368]">
                {state.tasks.length}
              </span>
            )}
            <button
              type="button"
              onClick={handleClose}
              aria-label="Close Tasks card"
              className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#202124]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {isCreated && (
          <div className="flex items-center gap-1.5 border-b border-[#ceead6] bg-[#e6f4ea] px-3.5 py-2 text-[11px] font-medium text-[#137333]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>Reminder added to your Google Tasks</span>
          </div>
        )}

        <ul className="divide-y divide-[#f1f3f4] overflow-y-auto">
          {state.tasks.map((task) => {
            const completed = task.status === 'completed';
            const dueLabel = formatTaskDueLabel(task.due);
            return (
              <li key={task.id} className="flex items-start gap-2.5 px-3.5 py-2.5">
                <span className="mt-0.5 shrink-0" aria-hidden="true">
                  {completed ? (
                    <span className="flex h-4 w-4 items-center justify-center rounded-full bg-[#1a73e8] text-white">
                      <Check className="h-2.5 w-2.5 stroke-[3]" />
                    </span>
                  ) : (
                    <Circle className="h-4 w-4 text-[#5f6368]" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[12.5px] font-medium leading-snug ${
                      completed ? 'text-[#70757a] line-through' : 'text-[#202124]'
                    }`}
                  >
                    {task.title}
                  </div>
                  {task.notes && (
                    <p className="mt-0.5 line-clamp-2 text-[11px] text-[#5f6368]">{task.notes}</p>
                  )}
                  {dueLabel && (
                    <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-[#dadce0] bg-[#f8f9fa] px-2 py-0.5 text-[10px] font-medium text-[#3c4043]">
                      <Calendar className="h-2.5 w-2.5 text-[#1a73e8]" />
                      <span>{dueLabel}</span>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
    );
  }

  if (state.kind === 'contacts') {
    const isNeedsConfirm = !state.dialTarget && state.matchType === 'needs_confirmation';
    return (
      <aside
        aria-label={ariaLabel}
        className="fixed bottom-4 left-4 z-40 w-[348px] sm:w-[392px] max-w-[calc(100vw-2rem)] max-h-[60vh] flex flex-col overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-[0_12px_36px_rgba(0,0,0,0.42)]"
      >
        <div className="flex items-center justify-between gap-2 border-b border-[#e8eaed] bg-[#f8fbff] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#1a73e8] text-white">
              <Phone className="h-3.5 w-3.5" />
            </div>
            <span className="truncate text-[13px] font-semibold text-[#202124]">
              Google Contacts
            </span>
            {state.query && (
              <span className="truncate rounded-full border border-[#dadce0] bg-white px-2 py-0.5 text-[10px] font-medium text-[#5f6368]">
                {state.query}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close Contacts card"
            className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#202124] shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {state.dialTarget && (
          <div className="flex items-center justify-between gap-2 border-b border-[#ceead6] bg-[#e6f4ea] px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="truncate text-[11.5px] font-semibold text-[#137333]">
                Dialer ready: {state.dialTarget.contactName}
              </div>
              <div className="text-[10px] text-[#137333]/90">
                Android opens your phone dialer to confirm.
              </div>
            </div>
            <a
              href={state.dialTarget.telUri}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#188038] px-3 py-1.5 text-[11px] font-semibold text-white shadow-sm transition hover:bg-[#137333]"
            >
              <Phone className="h-3 w-3" />
              <span>Call {state.dialTarget.phoneNumber}</span>
            </a>
          </div>
        )}

        {isNeedsConfirm && (
          <div className="border-b border-[#feefc3] bg-[#fef7e0] px-3.5 py-1.5 text-[11px] font-medium text-[#b06000]">
            Multiple or partial matches found — tap or say which contact/number to call.
          </div>
        )}

        <ul className="divide-y divide-[#f1f3f4] overflow-y-auto">
          {state.contacts.map((contact) => {
            const initial = (contact.displayName || '?').trim().charAt(0).toUpperCase() || '?';
            return (
              <li key={contact.id} className="px-3.5 py-2.5">
                <div className="flex items-start gap-2.5">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${getAvatarTone(contact.displayName)}`}
                    aria-hidden="true"
                  >
                    {initial}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] font-semibold text-[#202124]">
                      {contact.displayName}
                    </div>
                    <div className="mt-1 space-y-1">
                      {contact.phoneNumbers.map((phone) => (
                        <div
                          key={phone.telUri}
                          className="flex items-center justify-between gap-2 rounded-lg border border-[#e8eaed] bg-[#f8f9fa] px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="truncate text-[12px] font-medium text-[#202124]">
                              {phone.value}
                            </div>
                            {phone.type && (
                              <div className="text-[10px] text-[#5f6368] capitalize">
                                {phone.type}
                              </div>
                            )}
                          </div>
                          <a
                            href={phone.telUri}
                            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#1a73e8] px-2.5 py-1 text-[11px] font-medium text-white transition hover:bg-[#1765cc]"
                          >
                            <Phone className="h-3 w-3" />
                            <span>Call</span>
                          </a>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>
    );
  }

  // Web Search styled like a clean Google Search results card
  const resultsByUrl = new Map<string, WebSearchResultItem>();
  for (const item of state.results || []) {
    resultsByUrl.set(item.url, item);
  }
  const hasRichResults = state.sources.length > 0;

  return (
    <aside
      aria-label={ariaLabel}
      className="fixed bottom-4 left-4 z-40 w-[348px] sm:w-[392px] max-w-[calc(100vw-2rem)] max-h-[60vh] flex flex-col overflow-hidden rounded-2xl border border-[#dadce0] bg-white text-[#202124] shadow-[0_12px_36px_rgba(0,0,0,0.42)]"
    >
      <div className="flex items-center gap-2 border-b border-[#e8eaed] px-3 py-2.5">
        <GoogleGMark />
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-full border border-[#dfe1e5] bg-[#f8f9fa] px-3 py-1">
          <Search className="h-3 w-3 shrink-0 text-[#9aa0a6]" />
          <span className="truncate text-[12px] font-medium text-[#202124]">{state.query}</span>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close search results"
          className="rounded-full p-1 text-[#5f6368] transition hover:bg-[#e8eaed] hover:text-[#202124] shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="overflow-y-auto px-3.5 py-2.5 space-y-2.5">
        {state.summary && (
          <div className="rounded-xl border border-[#e8eaed] bg-[#f8f9fa] px-3 py-2">
            <div className="mb-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#5f6368]">
              Key facts
            </div>
            <p className="line-clamp-3 text-[11.5px] leading-relaxed text-[#3c4043]">
              {state.summary}
            </p>
          </div>
        )}

        {hasRichResults && (
          <ul className="space-y-2.5">
            {state.sources.map((src) => {
              const rich = resultsByUrl.get(src.url);
              const originLabel = getSourceOriginLabel(rich?.origin);
              const faviconLetter = (src.hostname || 'W').charAt(0).toUpperCase();
              return (
                <li key={src.url} className="group">
                  <a
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block rounded-lg p-1 -m-1 transition hover:bg-[#f8f9fa]"
                  >
                    <div className="flex items-center gap-1.5 text-[10.5px] text-[#4d5156]">
                      <span
                        className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#e8f0fe] text-[9px] font-bold text-[#1967d2]"
                        aria-hidden="true"
                      >
                        {faviconLetter}
                      </span>
                      <span className="truncate">{src.hostname}</span>
                      {originLabel && (
                        <span className="shrink-0 rounded bg-[#f1f3f4] px-1.5 py-0 text-[9px] font-medium text-[#5f6368]">
                          {originLabel}
                        </span>
                      )}
                      <ExternalLink className="ml-auto h-2.5 w-2.5 shrink-0 text-[#9aa0a6] group-hover:text-[#1a0dab]" />
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] font-medium text-[#1a0dab] group-hover:underline">
                      {src.title}
                    </div>
                    {rich?.snippet && (
                      <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#4d5156]">
                        {rich.snippet}
                      </p>
                    )}
                  </a>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );
};
