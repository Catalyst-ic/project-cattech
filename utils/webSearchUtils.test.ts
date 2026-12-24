import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSnippetFallbackAnswer,
  buildSnippetSynthesisPrompt,
  buildWebSearchCacheKey,
  buildWebSearchPrompt,
  buildWebSearchToolPayload,
  dedupeSearchSnippets,
  extractUrlCitations,
  extractUrlsFromText,
  isDevanagariQuery,
  parseGoogleNewsRss,
  parseNominatimJson,
  parseWikipediaSearchJson,
  sanitizeWebSearchRequest,
  validatePublicWebUrl,
} from "./webSearchUtils.ts";

test("validatePublicWebUrl accepts standard public http/https URLs", () => {
  assert.equal(validatePublicWebUrl("https://example.com/news?id=1"), "https://example.com/news?id=1");
  assert.equal(validatePublicWebUrl("http://en.wikipedia.org/wiki/Nepal."), "http://en.wikipedia.org/wiki/Nepal");
});

test("validatePublicWebUrl rejects unsafe schemes, credentials, and private/local addresses", () => {
  const blocked = [
    "javascript:alert(1)",
    "file:///etc/passwd",
    "ftp://example.com/file",
    "https://user:pass@example.com/",
    "http://localhost:3000/api/health",
    "http://127.0.0.1:8080/secret",
    "http://0.0.0.0/",
    "http://[::1]/",
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.5/internal",
    "http://172.16.0.1/admin",
    "http://192.168.1.1/",
    "http://router.local/",
    "http://service.internal/",
    "http://intranet/dashboard",
    "http://2130706433/",
    "http://0x7f000001/",
    "http://[::ffff:127.0.0.1]/",
    "http://[fe80::1]/",
  ];
  for (const url of blocked) {
    assert.equal(validatePublicWebUrl(url), null, `expected blocked URL: ${url}`);
  }
});

test("sanitizeWebSearchRequest validates query, deduplicates URLs, and extracts embedded public URLs", () => {
  assert.equal(sanitizeWebSearchRequest({}).ok, false);
  assert.equal(sanitizeWebSearchRequest({ query: "   " }).ok, false);
  assert.equal(sanitizeWebSearchRequest({ query: "a".repeat(401) }).ok, false);

  const result = sanitizeWebSearchRequest({
    query: "Summarize https://example.com/article please",
    urls: [
      "https://example.com/article",
      "https://news.ycombinator.com/",
      "http://127.0.0.1/secret",
      "https://bad.local/test",
    ],
  });

  assert.equal(result.ok, true);
  if (result.ok) {
    assert.deepEqual(result.value.urls, [
      "https://example.com/article",
      "https://news.ycombinator.com/",
    ]);
    assert.deepEqual(result.value.rejectedUrls, [
      "http://127.0.0.1/secret",
      "https://bad.local/test",
    ]);
  }
});

test("extractUrlsFromText caps and filters embedded URLs", () => {
  const urls = extractUrlsFromText(
    "Check http://localhost:3000 and https://a.example.com/1, https://b.example.com/2."
  );
  assert.deepEqual(urls, ["https://a.example.com/1", "https://b.example.com/2"]);
});

test("extractUrlCitations keeps unique safe url_citation entries with hostname fallback", () => {
  const sources = extractUrlCitations([
    {
      type: "model_output",
      content: [
        {
          type: "text",
          text: "Answer",
          annotations: [
            { type: "url_citation", url: "https://www.bbc.com/news/world", title: "BBC World" },
            { type: "url_citation", url: "https://www.bbc.com/news/world", title: "Duplicate" },
            { type: "url_citation", url: "https://example.org/page" },
            { type: "url_citation", url: "http://127.0.0.1/private", title: "Local" },
            { type: "url_citation", url: "javascript:alert(1)", title: "XSS" },
          ],
        },
      ],
    },
  ]);

  assert.deepEqual(sources, [
    { url: "https://www.bbc.com/news/world", title: "BBC World", hostname: "bbc.com" },
    { url: "https://example.org/page", title: "example.org", hostname: "example.org" },
  ]);
});

test("buildWebSearchCacheKey normalizes case, spacing, and URL order", () => {
  const k1 = buildWebSearchCacheKey({
    query: "Latest  Nepal   News",
    urls: ["https://b.example.com/", "https://a.example.com/"],
  });
  const k2 = buildWebSearchCacheKey({
    query: "latest nepal news",
    urls: ["https://a.example.com/", "https://b.example.com/"],
  });
  assert.equal(k1, k2);
});

test("buildWebSearchPrompt includes URL list only when URLs are supplied", () => {
  const searchOnly = buildWebSearchPrompt("weather in Kathmandu", []);
  assert.match(searchOnly, /weather in Kathmandu/);
  assert.doesNotMatch(searchOnly, /Webpage URLs to read:/);

  const withUrls = buildWebSearchPrompt("summarize this page", ["https://example.com/post"]);
  assert.match(withUrls, /Webpage URLs to read:/);
  assert.match(withUrls, /1\. https:\/\/example\.com\/post/);
});

test("public web search parsers decode RSS/Wikipedia/Nominatim cleanly and skip unsafe URLs", () => {
  assert.equal(isDevanagariQuery("बुटवल नेपाल"), true);
  assert.equal(isDevanagariQuery("Butwal Nepal"), false);

  const news = parseGoogleNewsRss(
    `<rss><channel>
      <item>
        <title><![CDATA[Yomari Punhi &amp; Jyapu Day celebrated]]></title>
        <link>https://news.google.com/rss/articles/abc123</link>
        <source>Khabarhub</source>
        <pubDate>Thu, 24 Dec 2026 08:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Blocked Local</title>
        <link>http://127.0.0.1/secret</link>
      </item>
    </channel></rss>`,
    3
  );
  assert.equal(news.length, 1);
  assert.equal(news[0].title, "Yomari Punhi & Jyapu Day celebrated");
  assert.equal(news[0].hostname, "news.google.com");
  assert.match(news[0].snippet, /Khabarhub/);

  const wiki = parseWikipediaSearchJson(
    {
      query: {
        search: [
          { title: "Yomari Punhi", snippet: "<span class=\"searchmatch\">Yomari</span> festival in Nepal." },
        ],
      },
    },
    "en",
    2
  );
  assert.equal(wiki.length, 1);
  assert.equal(wiki[0].url, "https://en.wikipedia.org/wiki/Yomari_Punhi");
  assert.equal(wiki[0].snippet, "Yomari Punhi: Yomari festival in Nepal.");

  const places = parseNominatimJson(
    [
      {
        display_name: "Manigram, Tilottama, Rupandehi, Nepal",
        lat: "27.6291",
        lon: "83.4731",
        type: "town",
      },
    ],
    2
  );
  assert.equal(places.length, 1);
  assert.equal(places[0].title, "Manigram, Tilottama");
  assert.equal(places[0].hostname, "openstreetmap.org");

  const merged = dedupeSearchSnippets([...news, ...wiki, ...news, ...places], 5);
  assert.equal(merged.length, 3);
  assert.match(buildSnippetSynthesisPrompt("Yomari Punhi", merged), /\[1\]/);
  assert.match(buildSnippetFallbackAnswer(merged), /Yomari Punhi/);
});

test("buildWebSearchToolPayload preserves public fallback facts, strips RSS redirect URLs, and distinguishes no_results from errors", () => {
  const fallbackPayload = buildWebSearchToolPayload(
    {
      status: "ok",
      mode: "public_fallback",
      query: "Yomari Punhi Nepal",
      answer: "Yomari Punhi is a Newar harvest festival celebrated in Nepal.",
      results: [
        {
          title: "Yomari Punhi - Wikipedia",
          snippet: "Yomari Punhi: festival marking the end of the rice harvest.",
          origin: "wikipedia",
          url: "https://en.wikipedia.org/wiki/Yomari_Punhi",
          hostname: "en.wikipedia.org",
        },
        {
          title: "Yomari Punhi celebrated - THT",
          snippet: "Yomari Punhi celebrated across Nepal. Source: The Himalayan Times.",
          origin: "google_news",
          url: "https://news.google.com/rss/articles/CBMiVeryLongOpaqueRedirectToken?oc=5",
          hostname: "news.google.com",
        },
      ],
      sources: [
        {
          url: "https://en.wikipedia.org/wiki/Yomari_Punhi",
          title: "Yomari Punhi",
          hostname: "en.wikipedia.org",
        },
        {
          url: "https://news.google.com/rss/articles/CBMiVeryLongOpaqueRedirectToken?oc=5",
          title: "Yomari Punhi celebrated - THT",
          hostname: "news.google.com",
        },
      ],
    },
    "Yomari Punhi Nepal"
  );

  assert.equal(fallbackPayload.status, "ok");
  assert.equal(fallbackPayload.found, true);
  assert.equal(fallbackPayload.sourceType, "public_web_fallback");
  assert.equal(fallbackPayload.summary, "Yomari Punhi is a Newar harvest festival celebrated in Nepal.");
  assert.equal(fallbackPayload.answer, fallbackPayload.summary);
  assert.deepEqual(fallbackPayload.keyFacts, [
    "[wikipedia] Yomari Punhi: festival marking the end of the rice harvest.",
    "[google_news] Yomari Punhi celebrated across Nepal. Source: The Himalayan Times.",
  ]);
  assert.deepEqual(fallbackPayload.sources, [
    { title: "Yomari Punhi", site: "en.wikipedia.org" },
    { title: "Yomari Punhi celebrated - THT", site: "news.google.com" },
  ]);
  assert.doesNotMatch(JSON.stringify(fallbackPayload), /CBMiVeryLongOpaqueRedirectToken/);

  // Empty answer on HTTP 200 fallback still derives summary from results
  const derivedPayload = buildWebSearchToolPayload(
    {
      status: "ok",
      mode: "public_fallback",
      answer: "",
      results: [
        {
          title: "Sorauli Durga Mandir",
          snippet: "Sorauli Durga Mandir, Sainamaina-02, Rupandehi, Nepal",
          origin: "openstreetmap",
          url: "https://www.openstreetmap.org/?mlat=27.69&mlon=83.35",
          hostname: "openstreetmap.org",
        },
      ],
    },
    "Sorauli Nepal"
  );
  assert.equal(derivedPayload.status, "ok");
  assert.equal(derivedPayload.found, true);
  assert.match(String(derivedPayload.summary), /Sorauli Durga Mandir/);

  // Distinct no_results vs error
  const noResults = buildWebSearchToolPayload(
    { status: "no_results", message: "Nothing found." },
    "xyz123"
  );
  assert.equal(noResults.status, "no_results");
  assert.equal(noResults.found, false);
  assert.equal(noResults.message, "Nothing found.");

  const errPayload = buildWebSearchToolPayload(
    { status: "error", error: "Upstream 502", quotaExceeded: false },
    "xyz123"
  );
  assert.equal(errPayload.status, "error");
  assert.equal(errPayload.found, false);
  assert.equal(errPayload.error, "Upstream 502");
});


