export interface VideoChapter {
  timeSec: number;
  label: string;
}

export interface VideoSearchCandidate {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  description?: string;
  publishedAt?: string;
  embeddable?: boolean;
}

export interface VideoSearchResultItem {
  videoId: string;
  title: string;
  channel: string;
  durationSec: number;
  thumbnail: string;
  description: string;
  publishedAt?: string;
  chapters: VideoChapter[];
}

export interface MediaPickerCandidate {
  videoId: string;
  title: string;
  subtitle: string;
  durationSec: number;
  thumbnail: string;
  mediaType: "music" | "video";
  description?: string;
  publishedAt?: string;
  chapters?: VideoChapter[];
}

export interface VideoContextPromptInput {
  title: string;
  channel?: string;
  durationSec?: number;
  currentTimeSec?: number;
  description?: string;
  chapters?: VideoChapter[];
  transcript?: string;
  question: string;
}

export function normalizeVideoQuery(raw: string): string {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

export function formatVideoDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

function parseTimestampToken(raw: string): number | null {
  const parts = raw.split(":").map((p) => Number(p));
  if (parts.some((n) => !Number.isInteger(n) || n < 0)) return null;
  if (parts.length === 2) {
    const [m, s] = parts;
    if (s >= 60) return null;
    return m * 60 + s;
  }
  if (parts.length === 3) {
    const [h, m, s] = parts;
    if (m >= 60 || s >= 60) return null;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

const CHAPTER_LINE_RE =
  /^\s*(?:[-*•]\s*)?(?:\[|\()?(?<time>(?:\d{1,2}:)?\d{1,2}:\d{2})(?:\]|\))?\s*(?:[-–—:|•]\s*)?(?<label>.+?)\s*$/;

const TRAILING_CHAPTER_LINE_RE =
  /^\s*(?<label>[^0-9\n].+?)\s+(?:[-–—:|•]\s*)?(?:\[|\()?(?<time>(?:\d{1,2}:)?\d{1,2}:\d{2})(?:\]|\))?\s*$/;

export function parseVideoChapters(description: string, maxChapters = 24): VideoChapter[] {
  if (!description || !description.trim()) return [];

  const byTime = new Map<number, string>();
  const lines = description.split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.length > 160) continue;

    let match = trimmed.match(CHAPTER_LINE_RE);
    if (!match?.groups?.time || !match.groups.label) {
      match = trimmed.match(TRAILING_CHAPTER_LINE_RE);
    }
    if (!match?.groups?.time || !match.groups.label) continue;

    const timeSec = parseTimestampToken(match.groups.time);
    if (timeSec === null) continue;

    const cleanLabel = match.groups.label
      .replace(/^[-–—:|•\s]+|[-–—:|•\s]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();

    if (!cleanLabel || cleanLabel.length < 2) continue;
    if (/^https?:\/\//i.test(cleanLabel)) continue;

    if (!byTime.has(timeSec)) {
      byTime.set(timeSec, cleanLabel.slice(0, 80));
    }
  }

  const chapters = Array.from(byTime.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([timeSec, label]) => ({ timeSec, label }));

  if (chapters.length < 2) {
    return [];
  }

  return chapters.slice(0, Math.max(1, maxChapters));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2);
}

export function rankVideoCandidates(
  candidates: VideoSearchCandidate[],
  query: string,
  maxResults = 5
): VideoSearchResultItem[] {
  const queryTokens = Array.from(new Set(tokenize(query)));
  const normalizedQuery = normalizeVideoQuery(query);

  const scored = candidates
    .map((candidate, originalIndex) => {
      if (!candidate.videoId || candidate.embeddable === false) {
        return null;
      }

      const titleLower = (candidate.title || "").toLowerCase();
      const channelLower = (candidate.channel || "").toLowerCase();
      const titleTokens = new Set(tokenize(titleLower));
      const channelTokens = new Set(tokenize(channelLower));

      let score = 0;

      // Preserve YouTube relevance order as a meaningful baseline.
      score += Math.max(0, 12 - originalIndex * 1.5);

      if (normalizedQuery && titleLower.includes(normalizedQuery)) {
        score += 10;
      }

      for (const tok of queryTokens) {
        if (titleTokens.has(tok) || titleLower.includes(tok)) {
          score += 4;
        } else if (channelTokens.has(tok) || channelLower.includes(tok)) {
          score += 2;
        }
      }

      // Mildly prefer standard videos with known non-zero duration.
      if (candidate.durationSec > 0) {
        score += 1;
      }

      const description = (candidate.description || "").trim();
      const chapters = parseVideoChapters(description);

      return {
        score,
        originalIndex,
        item: {
          videoId: candidate.videoId,
          title: (candidate.title || "Untitled Video").trim(),
          channel: (candidate.channel || "YouTube").trim(),
          durationSec: Math.max(0, Math.round(candidate.durationSec || 0)),
          thumbnail: candidate.thumbnail || "",
          description,
          publishedAt: candidate.publishedAt,
          chapters,
        } satisfies VideoSearchResultItem,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.originalIndex - b.originalIndex;
  });

  return scored.slice(0, Math.max(1, maxResults)).map((entry) => entry.item);
}

export function buildVideoContextPrompt(input: VideoContextPromptInput): string {
  const cleanQuestion = input.question.trim();
  const title = (input.title || "Current YouTube video").trim();
  const channel = (input.channel || "").trim();
  const durationLabel =
    typeof input.durationSec === "number" && input.durationSec > 0
      ? formatVideoDuration(input.durationSec)
      : "unknown";
  const currentTimeLabel =
    typeof input.currentTimeSec === "number" && input.currentTimeSec >= 0
      ? formatVideoDuration(input.currentTimeSec)
      : "0:00";

  const lines: string[] = [
    "[VIDEO COMPANION QUESTION — Answer concisely out loud using the video context below. If a detail is not in the metadata, description, or transcript, say so clearly instead of guessing.]",
    `Video Title: ${title}`,
  ];

  if (channel) {
    lines.push(`Channel: ${channel}`);
  }
  lines.push(`Current Position: ${currentTimeLabel} / ${durationLabel}`);

  if (Array.isArray(input.chapters) && input.chapters.length > 0) {
    const chapterSummary = input.chapters
      .slice(0, 16)
      .map((ch) => `${formatVideoDuration(ch.timeSec)} ${ch.label}`)
      .join(" | ");
    lines.push(`Chapters: ${chapterSummary}`);
  }

  if (input.description && input.description.trim()) {
    const trimmedDesc = input.description.trim().replace(/\s+/g, " ").slice(0, 900);
    lines.push(`Description: ${trimmedDesc}`);
  }

  if (input.transcript && input.transcript.trim()) {
    const trimmedTranscript = input.transcript.trim().replace(/\s+/g, " ").slice(0, 4500);
    lines.push(`Video Captions/Transcript: ${trimmedTranscript}`);
  }

  lines.push(`User Question: ${cleanQuestion}`);
  return lines.join("\n");
}

const MATCH_STOP_WORDS = new Set([
  "play",
  "watch",
  "open",
  "show",
  "song",
  "songs",
  "music",
  "track",
  "video",
  "videos",
  "youtube",
  "official",
  "lyrics",
  "lyric",
  "audio",
  "hd",
  "4k",
  "full",
  "version",
  "mv",
  "the",
  "a",
  "an",
  "of",
  "in",
  "on",
  "to",
  "for",
  "by",
  "with",
  "from",
  "and",
  "or",
  "feat",
  "ft",
  "me",
  "my",
  "some",
  "any",
  "good",
  "nice",
  "please",
  "प्ले",
  "गर",
  "गीत",
  "गाना",
  "भिडियो",
  "वीडियो",
  "बजाउ",
  "बजाओ",
  "सुनाउ",
  "सुनाओ",
  "देखाइदेउ",
  "हेर्न",
  "केही",
  "कुनै",
  "एउटा",
]);

const DEVANAGARI_RE = /[\u0900-\u097F]/;

const DEVANAGARI_TO_LATIN: Record<string, string> = {
  "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u",
  "ऋ": "ri", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au",
  "क": "k", "ख": "k", "ग": "g", "घ": "g", "ङ": "n",
  "च": "ch", "छ": "ch", "ज": "j", "झ": "j", "ञ": "n",
  "ट": "t", "ठ": "t", "ड": "d", "ढ": "d", "ण": "n",
  "त": "t", "थ": "t", "द": "d", "ध": "d", "न": "n",
  "प": "p", "फ": "f", "ब": "b", "भ": "b", "म": "m",
  "य": "y", "र": "r", "ल": "l", "व": "v",
  "श": "s", "ष": "s", "स": "s", "ह": "h",
  "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u",
  "ृ": "ri", "े": "e", "ै": "ai", "ो": "o", "ौ": "au",
  "ं": "n", "ँ": "n", "ः": "", "्": "", "़": "",
};

function toConsonantSkeleton(token: string): string {
  let latin = token.toLowerCase();
  if (DEVANAGARI_RE.test(latin)) {
    let out = "";
    for (const ch of latin) {
      out += DEVANAGARI_TO_LATIN[ch] ?? ch;
    }
    latin = out;
  }
  return latin
    .replace(/ph/g, "f")
    .replace(/v/g, "w")
    .replace(/sh/g, "s")
    .replace(/ch/g, "c")
    .replace(/kh/g, "k")
    .replace(/gh/g, "g")
    .replace(/th/g, "t")
    .replace(/dh/g, "d")
    .replace(/bh/g, "b")
    .replace(/z/g, "j")
    .replace(/[aeiou]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

function normalizeForMatch(raw: string): string {
  return String(raw || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokensShareMatch(queryToken: string, candidateToken: string): boolean {
  if (!queryToken || !candidateToken) return false;
  if (queryToken === candidateToken) return true;
  const shorter = queryToken.length <= candidateToken.length ? queryToken : candidateToken;
  const longer = queryToken.length <= candidateToken.length ? candidateToken : queryToken;
  if (shorter.length >= 3 && (longer.startsWith(shorter) || (shorter.length >= 4 && longer.includes(shorter)))) {
    return true;
  }

  // Phonetic cross-script / spelling tolerance (e.g. "लाइब्रेरी" <-> "library", "मेरो" <-> "mero")
  const qSkel = toConsonantSkeleton(queryToken);
  const cSkel = toConsonantSkeleton(candidateToken);
  if (qSkel.length >= 2 && cSkel.length >= 2) {
    if (qSkel === cSkel) return true;
    const minSkel = qSkel.length <= cSkel.length ? qSkel : cSkel;
    const maxSkel = qSkel.length <= cSkel.length ? cSkel : qSkel;
    if (minSkel.length >= 3 && (maxSkel.startsWith(minSkel) || maxSkel.includes(minSkel))) {
      return true;
    }
  }
  return false;
}

/**
 * Returns true when the resolved song/video title (or artist/channel) has ANY
 * meaningful match with the user's query. Returns false ONLY when the result
 * appears completely unrelated so the assistant can ask the user to confirm first.
 */
export function doesTitleMatchQuery(
  query: string,
  title: string,
  channelOrArtist: string = ""
): boolean {
  const normQuery = normalizeForMatch(query);
  const normTitle = normalizeForMatch(title);
  const normChannel = normalizeForMatch(channelOrArtist);
  const combinedCandidate = `${normTitle} ${normChannel}`.trim();

  if (!normQuery || !combinedCandidate) {
    return true;
  }

  const meaningfulQueryTokens = normQuery
    .split(" ")
    .filter((tok) => tok.length >= 2 && !MATCH_STOP_WORDS.has(tok));

  // Vague/filler-only queries (e.g. "play some music") should auto-play without asking.
  if (meaningfulQueryTokens.length === 0) {
    return true;
  }

  const strippedQueryPhrase = meaningfulQueryTokens.join(" ");
  if (
    strippedQueryPhrase.length >= 3 &&
    (normTitle.includes(strippedQueryPhrase) || combinedCandidate.includes(strippedQueryPhrase))
  ) {
    return true;
  }

  const candidateTokens = combinedCandidate.split(" ").filter((tok) => tok.length >= 2);
  if (candidateTokens.length === 0) {
    return true;
  }

  for (const qTok of meaningfulQueryTokens) {
    if (candidateTokens.some((cTok) => tokensShareMatch(qTok, cTok))) {
      return true;
    }
  }

  // Also check concatenated query/candidate consonant skeletons for spaced compounds
  // like "मनको" <-> "man ko" or "मेरो मनको" <-> "mero manko".
  const qConcatSkel = meaningfulQueryTokens.map(toConsonantSkeleton).join("");
  const cConcatSkel = candidateTokens.map(toConsonantSkeleton).join("");
  if (qConcatSkel.length >= 4 && cConcatSkel.includes(qConcatSkel)) {
    return true;
  }

  return false;
}

