export interface WebSearchSource {
  url: string;
  title: string;
  hostname: string;
}

export interface SanitizedWebSearchRequest {
  query: string;
  urls: string[];
  rejectedUrls: string[];
  language?: string;
}

export const WEB_SEARCH_MAX_QUERY_CHARS = 400;
export const WEB_SEARCH_MAX_URLS = 5;
export const WEB_SEARCH_MAX_SOURCES = 6;
export const WEB_SEARCH_CACHE_TTL_MS = 5 * 60 * 1000;
export const WEB_SEARCH_CACHE_MAX_ENTRIES = 100;

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s"'<>)\]]+/gi;

function isPrivateOrReservedIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  if (!parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => n < 0 || n > 255)) return true;

  const [a, b] = nums;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC 1918
  if (a === 192 && b === 168) return true; // RFC 1918
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host.includes(":")) return false;
  if (host === "::" || host === "::1") return true;
  // IPv4-mapped IPv6 e.g. ::ffff:127.0.0.1 or ::ffff:7f00:1
  const mappedIpv4Match = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mappedIpv4Match) {
    return isPrivateOrReservedIpv4(mappedIpv4Match[1]);
  }
  if (/^::ffff:[0-9a-f]{1,4}:[0-9a-f]{1,4}$/i.test(host)) {
    return true;
  }
  // Link-local fe80::/10, unique local fc00::/7, multicast ff00::/8
  if (
    host.startsWith("fe8") ||
    host.startsWith("fe9") ||
    host.startsWith("fea") ||
    host.startsWith("feb") ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("ff")
  ) {
    return true;
  }
  return false;
}

function isNumericOrEncodedIpHost(host: string): boolean {
  // Block single decimal/octal/hex IP representations such as 2130706433 or 0x7f000001
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(host)) return true;
  // Block shorthand IPv4 like 127.1 or 0177.0.0.1
  if (/^[0-9x.]+$/i.test(host) && host.includes(".") && host.split(".").length < 4) {
    return true;
  }
  return false;
}

export function validatePublicWebUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim().replace(/[.,;:!?]+$/, "");
  if (!trimmed || trimmed.length > 2048) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host) return null;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa")
  ) {
    return null;
  }

  if (isPrivateOrReservedIpv4(host) || isPrivateOrReservedIpv6(host) || isNumericOrEncodedIpHost(host)) {
    return null;
  }

  // Require at least one dot for domain names (reject bare intranet hostnames like "metadata" or "intranet")
  if (!host.includes(".")) {
    return null;
  }

  return parsed.toString();
}

export function extractUrlsFromText(text: string): string[] {
  const matches = text.match(URL_IN_TEXT_REGEX) ?? [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of matches) {
    const valid = validatePublicWebUrl(raw);
    if (valid && !seen.has(valid)) {
      seen.add(valid);
      out.push(valid);
      if (out.length >= WEB_SEARCH_MAX_URLS) break;
    }
  }
  return out;
}

export function sanitizeWebSearchRequest(
  body: unknown
): { ok: true; value: SanitizedWebSearchRequest } | { ok: false; error: string } {
  if (!body || typeof body !== "object") {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;
  const rawQuery = typeof record.query === "string" ? record.query.trim().replace(/\s+/g, " ") : "";
  if (!rawQuery) {
    return { ok: false, error: "A search query is required." };
  }
  if (rawQuery.length > WEB_SEARCH_MAX_QUERY_CHARS) {
    return {
      ok: false,
      error: `Search query must be ${WEB_SEARCH_MAX_QUERY_CHARS} characters or fewer.`,
    };
  }

  const rawUrls = Array.isArray(record.urls) ? record.urls : [];
  const validUrls: string[] = [];
  const rejectedUrls: string[] = [];
  const seenUrls = new Set<string>();

  for (const candidate of rawUrls) {
    if (validUrls.length >= WEB_SEARCH_MAX_URLS) break;
    const valid = validatePublicWebUrl(candidate);
    if (valid) {
      if (!seenUrls.has(valid)) {
        seenUrls.add(valid);
        validUrls.push(valid);
      }
    } else if (typeof candidate === "string" && candidate.trim()) {
      rejectedUrls.push(candidate.trim().slice(0, 120));
    }
  }

  // Also capture any public URLs pasted directly into the query string
  for (const embedded of extractUrlsFromText(rawQuery)) {
    if (validUrls.length >= WEB_SEARCH_MAX_URLS) break;
    if (!seenUrls.has(embedded)) {
      seenUrls.add(embedded);
      validUrls.push(embedded);
    }
  }

  const language =
    typeof record.language === "string" && record.language.trim()
      ? record.language.trim().slice(0, 32)
      : undefined;

  return {
    ok: true,
    value: {
      query: rawQuery,
      urls: validUrls,
      rejectedUrls,
      ...(language ? { language } : {}),
    },
  };
}

export function buildWebSearchCacheKey(req: Pick<SanitizedWebSearchRequest, "query" | "urls">): string {
  const normalizedQuery = req.query.toLowerCase().replace(/\s+/g, " ").trim();
  const normalizedUrls = [...req.urls].sort().join("|");
  return `${normalizedQuery}::${normalizedUrls}`;
}

export function extractHostnameLabel(validUrl: string): string {
  try {
    return new URL(validUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

export function extractUrlCitations(
  steps: unknown,
  maxSources: number = WEB_SEARCH_MAX_SOURCES
): WebSearchSource[] {
  if (!Array.isArray(steps)) return [];

  const seen = new Set<string>();
  const sources: WebSearchSource[] = [];

  for (const step of steps) {
    if (!step || typeof step !== "object") continue;
    const stepRec = step as Record<string, unknown>;
    if (stepRec.type !== "model_output" || !Array.isArray(stepRec.content)) continue;

    for (const block of stepRec.content) {
      if (!block || typeof block !== "object") continue;
      const blockRec = block as Record<string, unknown>;
      if (blockRec.type !== "text" || !Array.isArray(blockRec.annotations)) continue;

      for (const ann of blockRec.annotations) {
        if (!ann || typeof ann !== "object") continue;
        const annRec = ann as Record<string, unknown>;
        if (annRec.type !== "url_citation") continue;

        const validUrl = validatePublicWebUrl(annRec.url);
        if (!validUrl || seen.has(validUrl)) continue;
        seen.add(validUrl);

        const hostname = extractHostnameLabel(validUrl);
        const rawTitle = typeof annRec.title === "string" ? annRec.title.trim() : "";
        const title = (rawTitle || hostname || validUrl).slice(0, 120);
        sources.push({ url: validUrl, title, hostname });

        if (sources.length >= maxSources) {
          return sources;
        }
      }
    }
  }

  return sources;
}

export function buildWebSearchPrompt(query: string, urls: string[]): string {
  if (urls.length === 0) {
    return `Search the web and answer this concisely and accurately based on current sources:\n\n${query}`;
  }

  const urlList = urls.map((u, idx) => `${idx + 1}. ${u}`).join("\n");
  return [
    `Answer the following request using the webpage(s) below (and web search if extra verification or context is needed):`,
    ``,
    query,
    ``,
    `Webpage URLs to read:`,
    urlList,
  ].join("\n");
}

export interface WebSearchSnippet {
  title: string;
  url: string;
  hostname: string;
  snippet: string;
  origin: "google_news" | "wikipedia" | "openstreetmap";
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => {
      const code = Number(num);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    });
}

function stripTagsAndNormalize(input: string): string {
  return decodeHtmlEntities(input)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isDevanagariQuery(query: string): boolean {
  return /[\u0900-\u097F]/.test(query);
}

export function parseGoogleNewsRss(xml: string, maxItems: number = 4): WebSearchSnippet[] {
  if (!xml || maxItems <= 0) return [];
  const items: WebSearchSnippet[] = [];
  const itemMatches = xml.matchAll(/<item>([\s\S]*?)<\/item>/gi);
  for (const match of itemMatches) {
    const block = match[1];
    const rawTitle = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const rawLink = block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] ?? "";
    const rawSource = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] ?? "";
    const rawPubDate = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] ?? "";

    const validUrl = validatePublicWebUrl(decodeHtmlEntities(rawLink).trim());
    if (!validUrl) continue;

    const title = stripTagsAndNormalize(rawTitle).slice(0, 120);
    if (!title) continue;

    const sourceName = stripTagsAndNormalize(rawSource);
    const pubDate = stripTagsAndNormalize(rawPubDate);
    const snippetParts = [title];
    if (sourceName && !title.toLowerCase().includes(sourceName.toLowerCase())) {
      snippetParts.push(`Source: ${sourceName}`);
    }
    if (pubDate) {
      snippetParts.push(`Published: ${pubDate}`);
    }

    items.push({
      title,
      url: validUrl,
      hostname: extractHostnameLabel(validUrl),
      snippet: snippetParts.join(". "),
      origin: "google_news",
    });

    if (items.length >= maxItems) break;
  }
  return items;
}

export function parseWikipediaSearchJson(
  data: unknown,
  lang: "en" | "ne",
  maxItems: number = 3
): WebSearchSnippet[] {
  if (!data || typeof data !== "object" || maxItems <= 0) return [];
  const searchList = (data as { query?: { search?: unknown } }).query?.search;
  if (!Array.isArray(searchList)) return [];

  const items: WebSearchSnippet[] = [];
  for (const entry of searchList) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    if (!title) continue;
    const snippet = typeof rec.snippet === "string" ? stripTagsAndNormalize(rec.snippet) : "";
    const rawUrl = `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, "_"))}`;
    const validUrl = validatePublicWebUrl(rawUrl);
    if (!validUrl) continue;

    items.push({
      title: title.slice(0, 120),
      url: validUrl,
      hostname: `${lang}.wikipedia.org`,
      snippet: snippet ? `${title}: ${snippet}` : title,
      origin: "wikipedia",
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

export function parseNominatimJson(data: unknown, maxItems: number = 2): WebSearchSnippet[] {
  if (!Array.isArray(data) || maxItems <= 0) return [];
  const items: WebSearchSnippet[] = [];
  for (const entry of data) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const displayName = typeof rec.display_name === "string" ? rec.display_name.trim() : "";
    const lat = typeof rec.lat === "string" ? rec.lat.trim() : "";
    const lon = typeof rec.lon === "string" ? rec.lon.trim() : "";
    if (!displayName || !lat || !lon) continue;

    const placeType = typeof rec.type === "string" ? rec.type.replace(/_/g, " ").trim() : "";
    const shortTitle = displayName.split(",").slice(0, 2).join(",").trim().slice(0, 120) || displayName.slice(0, 120);
    const rawUrl = `https://www.openstreetmap.org/?mlat=${encodeURIComponent(lat)}&mlon=${encodeURIComponent(lon)}#map=14/${encodeURIComponent(lat)}/${encodeURIComponent(lon)}`;
    const validUrl = validatePublicWebUrl(rawUrl);
    if (!validUrl) continue;

    const snippet = placeType
      ? `${displayName} (${placeType}; coordinates ${lat}, ${lon})`
      : `${displayName} (coordinates ${lat}, ${lon})`;

    items.push({
      title: shortTitle,
      url: validUrl,
      hostname: "openstreetmap.org",
      snippet,
      origin: "openstreetmap",
    });
    if (items.length >= maxItems) break;
  }
  return items;
}

export function dedupeSearchSnippets(
  snippets: WebSearchSnippet[],
  maxItems: number = WEB_SEARCH_MAX_SOURCES
): WebSearchSnippet[] {
  const seenUrls = new Set<string>();
  const out: WebSearchSnippet[] = [];
  for (const item of snippets) {
    if (!item.url || seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function buildSnippetSynthesisPrompt(query: string, snippets: WebSearchSnippet[]): string {
  const numbered = snippets
    .map((s, idx) => `[${idx + 1}] (${s.origin}) ${s.title}\n${s.snippet}`)
    .join("\n\n");
  return [
    `Question: ${query}`,
    ``,
    `Retrieved live web results:`,
    numbered,
    ``,
    `Answer the question concisely in 2-3 short, plain, spoken-friendly sentences using ONLY the retrieved facts above. Reply in the same language as the question. If the results do not actually answer the question, state that plainly without guessing.`,
  ].join("\n");
}

export function buildSnippetFallbackAnswer(snippets: WebSearchSnippet[]): string {
  if (snippets.length === 0) return "";
  return snippets
    .slice(0, 3)
    .map((s) => s.snippet)
    .join(" ");
}

