import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWebSearchCacheKey,
  buildWebSearchPrompt,
  extractUrlCitations,
  extractUrlsFromText,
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
