export interface MusicSearchCandidate {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  embeddable?: boolean;
}

export interface MusicSearchResultItem {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
}

const DROPPED_TITLE_TERMS = [
  "live",
  "cover",
  "remix",
  "karaoke",
  "reaction",
  "instrumental",
  "8d",
  "slowed",
  "sped up",
  "nightcore",
] as const;

export function parseIso8601Duration(iso: string | undefined | null): number {
  if (!iso || typeof iso !== "string") return 0;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i.exec(iso.trim());
  if (!match) return 0;

  const [, d, h, m, s] = match;
  if (!d && !h && !m && !s) return 0;

  const days = d ? parseInt(d, 10) : 0;
  const hours = h ? parseInt(h, 10) : 0;
  const minutes = m ? parseInt(m, 10) : 0;
  const seconds = s ? parseInt(s, 10) : 0;

  return days * 86400 + hours * 3600 + minutes * 60 + seconds;
}

export function shouldDropMusicTitle(title: string, query: string): boolean {
  for (const term of DROPPED_TITLE_TERMS) {
    const pattern = new RegExp(`\\b${term.replace(/\s+/g, "\\s+")}\\b`, "i");
    if (pattern.test(title) && !pattern.test(query)) {
      return true;
    }
  }
  return false;
}

export function rankMusicCandidates(
  candidates: MusicSearchCandidate[],
  query: string,
  lrclibDurationSec: number | null | undefined,
  maxResults = 5
): MusicSearchResultItem[] {
  const filtered = candidates.filter(
    (item) => item.embeddable !== false && !shouldDropMusicTitle(item.title, query)
  );

  const hasValidLrclibDuration =
    typeof lrclibDurationSec === "number" && Number.isFinite(lrclibDurationSec) && lrclibDurationSec > 0;

  const ordered = hasValidLrclibDuration
    ? [
        ...filtered.filter((item) => Math.abs(item.durationSec - lrclibDurationSec) <= 10),
        ...filtered.filter((item) => Math.abs(item.durationSec - lrclibDurationSec) > 10),
      ]
    : filtered;

  return ordered.slice(0, maxResults).map(({ videoId, title, channel, durationSec, thumbnail }) => ({
    videoId,
    title,
    channel,
    durationSec,
    thumbnail,
  }));
}

export const MUSIC_SEARCH_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface CachedMusicSearchEntry {
  results: MusicSearchResultItem[];
  expiresAt: number;
}

export function getCachedMusicSearch(
  cache: Map<string, CachedMusicSearchEntry>,
  query: string,
  now = Date.now()
): MusicSearchResultItem[] | null {
  const key = query.trim().toLowerCase();
  if (!key) return null;
  const entry = cache.get(key);
  if (!entry) return null;
  if (now >= entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.results;
}

export function setCachedMusicSearch(
  cache: Map<string, CachedMusicSearchEntry>,
  query: string,
  results: MusicSearchResultItem[],
  now = Date.now(),
  ttlMs = MUSIC_SEARCH_CACHE_TTL_MS
): void {
  const key = query.trim().toLowerCase();
  if (!key) return;
  cache.set(key, {
    results,
    expiresAt: now + ttlMs,
  });
}

export function isYouTubeQuotaExceeded(status: number, body: unknown): boolean {
  if (status !== 403) return false;

  let parsed: unknown = body;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
    } catch {
      return /quotaExceeded/i.test(body);
    }
  }

  if (parsed && typeof parsed === "object") {
    const errObj = (parsed as { error?: { message?: unknown; errors?: Array<{ reason?: unknown }> } }).error;
    if (errObj) {
      if (
        Array.isArray(errObj.errors) &&
        errObj.errors.some((e) => typeof e?.reason === "string" && e.reason.toLowerCase() === "quotaexceeded")
      ) {
        return true;
      }
      if (typeof errObj.message === "string" && /quotaExceeded/i.test(errObj.message)) {
        return true;
      }
    }
  }

  return typeof body === "string" && /quotaExceeded/i.test(body);
}

export interface LrcLyricLine {
  t: number;
  text: string;
}

export interface LrclibSearchRecord {
  trackName?: string;
  name?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
}

export type LyricsSearchResult =
  | {
      found: true;
      title: string;
      artist: string;
      durationSec: number;
      lines: LrcLyricLine[];
    }
  | { found: false };

export function parseSyncedLyrics(syncedLyrics: string, maxLines = 120): LrcLyricLine[] {
  if (!syncedLyrics || typeof syncedLyrics !== "string") return [];

  const rawLines = syncedLyrics.split(/\r?\n/);
  const parsed: LrcLyricLine[] = [];
  const timeTagRegex = /\[(\d{1,3}):(\d{2}(?:\.\d{1,3})?)\]/g;

  for (const rawLine of rawLines) {
    const matches = [...rawLine.matchAll(timeTagRegex)];
    if (matches.length === 0) continue;

    const text = rawLine.replace(timeTagRegex, "").trim();
    if (!text) continue;

    for (const match of matches) {
      const minutes = parseInt(match[1], 10);
      const seconds = parseFloat(match[2]);
      if (!Number.isFinite(minutes) || !Number.isFinite(seconds)) continue;
      const totalSeconds = Math.round((minutes * 60 + seconds) * 10) / 10;
      parsed.push({ t: totalSeconds, text });
    }
  }

  parsed.sort((a, b) => a.t - b.t);
  return parsed.slice(0, maxLines);
}

export function buildLyricsResult(
  items: LrclibSearchRecord[],
  fallbackQuery = "",
  maxLines = 120
): LyricsSearchResult {
  const matched = Array.isArray(items)
    ? items.find((item) => typeof item?.syncedLyrics === "string" && item.syncedLyrics.trim().length > 0)
    : undefined;

  if (!matched || !matched.syncedLyrics) {
    return { found: false };
  }

  const lines = parseSyncedLyrics(matched.syncedLyrics, maxLines);
  if (lines.length === 0) {
    return { found: false };
  }

  return {
    found: true,
    title: matched.trackName || matched.name || fallbackQuery,
    artist: matched.artistName || "",
    durationSec:
      typeof matched.duration === "number" && Number.isFinite(matched.duration) && matched.duration > 0
        ? Math.round(matched.duration)
        : 0,
    lines,
  };
}

export function clampStartOffset(startOffset: number | undefined, durationSec: number | undefined): number {
  const safeOffset = typeof startOffset === "number" && Number.isFinite(startOffset) && startOffset > 0 ? startOffset : 0;
  if (typeof durationSec === "number" && Number.isFinite(durationSec) && durationSec > 0) {
    if (safeOffset > durationSec - 5) {
      return 0;
    }
  }
  return safeOffset;
}


