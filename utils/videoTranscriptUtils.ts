export interface YouTubeCaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
  name?: string;
}

export interface TranscriptSegment {
  startSec: number;
  text: string;
}

export function decodeTranscriptEntities(raw: string): string {
  return String(raw || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : "";
    });
}

function cleanCueText(rawHtml: string): string {
  const withoutTags = rawHtml.replace(/<[^>]+>/g, " ");
  return decodeTranscriptEntities(withoutTags)
    .replace(/\u200b/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseTimedTextXml(xml: string): TranscriptSegment[] {
  if (!xml || !xml.trim()) return [];
  const segments: TranscriptSegment[] = [];

  // Format 3: <p t="18640" d="3240">...</p> (t is milliseconds)
  const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  let match: RegExpExecArray | null;
  while ((match = pTagRe.exec(xml)) !== null) {
    const attrs = match[1] || "";
    const tMatch = /\bt="(\d+(?:\.\d+)?)"/i.exec(attrs);
    const startSec = tMatch ? Math.max(0, Math.floor(Number(tMatch[1]) / 1000)) : 0;
    const text = cleanCueText(match[2] || "");
    if (!text) continue;
    // Skip pure music/applause note cues if there's nothing else
    if (/^[\[\(♪♫\s]+\S*[\]\)♪♫\s]*$/u.test(text) && !/\p{L}/u.test(text.replace(/[\[\]()♪♫]/g, ""))) {
      continue;
    }
    if (segments.length > 0 && segments[segments.length - 1].text === text) {
      continue;
    }
    segments.push({ startSec, text });
  }

  if (segments.length > 0) {
    return segments;
  }

  // Legacy XML format: <text start="1.23" dur="2.34">...</text> (start is seconds)
  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  while ((match = textTagRe.exec(xml)) !== null) {
    const attrs = match[1] || "";
    const sMatch = /\bstart="(\d+(?:\.\d+)?)"/i.exec(attrs);
    const startSec = sMatch ? Math.max(0, Math.floor(Number(sMatch[1]))) : 0;
    const text = cleanCueText(match[2] || "");
    if (!text) continue;
    if (segments.length > 0 && segments[segments.length - 1].text === text) {
      continue;
    }
    segments.push({ startSec, text });
  }

  return segments;
}

export function extractInnertubeApiKey(watchHtml: string): string | null {
  if (!watchHtml) return null;
  const match = /"INNERTUBE_API_KEY":"([A-Za-z0-9_-]{20,})"/.exec(watchHtml);
  return match ? match[1] : null;
}

export function selectBestCaptionTrack(
  tracks: YouTubeCaptionTrack[],
  preferredLangs: readonly string[] = ["ne", "en", "hi"]
): YouTubeCaptionTrack | null {
  const valid = tracks.filter((t) => Boolean(t?.baseUrl && t?.languageCode));
  if (valid.length === 0) return null;

  const scoreTrack = (track: YouTubeCaptionTrack): number => {
    const lang = track.languageCode.toLowerCase();
    const baseLang = lang.split(/[-_]/)[0];
    let score = track.kind === "asr" ? 0 : 100;
    const prefIdx = preferredLangs.findIndex((p) => {
      const lower = p.toLowerCase();
      return lang === lower || baseLang === lower;
    });
    if (prefIdx !== -1) {
      score += (preferredLangs.length - prefIdx) * 20;
    }
    return score;
  };

  return [...valid].sort((a, b) => scoreTrack(b) - scoreTrack(a))[0];
}

function formatCueTime(sec: number): string {
  const total = Math.max(0, Math.floor(sec));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatTranscriptForContext(
  segments: TranscriptSegment[],
  maxChars = 5500
): string {
  if (!Array.isArray(segments) || segments.length === 0) return "";
  const formattedLines = segments.map(
    (seg) => `[${formatCueTime(seg.startSec)}] ${seg.text}`
  );
  const joined = formattedLines.join(" ");
  if (joined.length <= maxChars) {
    return joined;
  }

  // Sample evenly from start through end so summaries cover the whole story/video
  const targetLines = Math.max(12, Math.floor(maxChars / 65));
  const step = formattedLines.length / targetLines;
  const sampled: string[] = [];
  let charBudget = maxChars - 32;
  for (let i = 0; i < targetLines; i += 1) {
    const idx = Math.min(formattedLines.length - 1, Math.floor(i * step));
    const line = formattedLines[idx];
    if (charBudget - line.length - 1 < 0) break;
    sampled.push(line);
    charBudget -= line.length + 1;
  }
  if (sampled.length === 0) {
    return joined.slice(0, maxChars - 3) + "...";
  }
  return sampled.join(" ");
}
