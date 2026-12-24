import test from "node:test";
import assert from "node:assert/strict";
import {
  extractInnertubeApiKey,
  formatTranscriptForContext,
  parseTimedTextXml,
  selectBestCaptionTrack,
} from "./videoTranscriptUtils.ts";

test("parseTimedTextXml parses format-3 <p> cues, legacy <text> cues, and decodes entities", () => {
  const xml3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
    <p t="1200" d="1500">[♪♪♪]</p>
    <p t="4500" d="2500"><s>Once upon a time</s> <s>a clever frog &amp; two fish lived in a pond.</s></p>
    <p t="9200" d="2000">That&apos;s why he didn&#39;t jump.</p>
  </body></timedtext>`;

  assert.deepEqual(parseTimedTextXml(xml3), [
    { startSec: 4, text: "Once upon a time a clever frog & two fish lived in a pond." },
    { startSec: 9, text: "That's why he didn't jump." },
  ]);

  const legacyXml = `<transcript><text start="65.8" dur="3.1">Hello &quot;world&quot;</text></transcript>`;
  assert.deepEqual(parseTimedTextXml(legacyXml), [
    { startSec: 65, text: 'Hello "world"' },
  ]);
});

test("selectBestCaptionTrack prefers manual tracks and preferred languages (ne > en > hi)", () => {
  const chosen = selectBestCaptionTrack([
    { baseUrl: "https://yt/hi-asr", languageCode: "hi", kind: "asr" },
    { baseUrl: "https://yt/en-asr", languageCode: "en", kind: "asr" },
    { baseUrl: "https://yt/ne-manual", languageCode: "ne" },
  ]);
  assert.equal(chosen?.baseUrl, "https://yt/ne-manual");

  const fallbackAsr = selectBestCaptionTrack([
    { baseUrl: "https://yt/es", languageCode: "es", kind: "asr" },
    { baseUrl: "https://yt/hi", languageCode: "hi", kind: "asr" },
  ]);
  assert.equal(fallbackAsr?.baseUrl, "https://yt/hi");
});

test("formatTranscriptForContext preserves start-to-end coverage when truncating long transcripts", () => {
  const segments = Array.from({ length: 120 }, (_, i) => ({
    startSec: i * 10,
    text: `Story event number ${i} in the pond with the frog and fish`,
  }));
  const compact = formatTranscriptForContext(segments, 900);
  assert.ok(compact.length <= 900);
  assert.ok(compact.includes("Story event number 0"));
  assert.ok(compact.includes("Story event number 11"));
});

test("extractInnertubeApiKey extracts key safely from watch page html", () => {
  assert.equal(
    extractInnertubeApiKey('..."INNERTUBE_API_KEY":"AIzaSyTestKey1234567890abcd"...'),
    "AIzaSyTestKey1234567890abcd"
  );
  assert.equal(extractInnertubeApiKey("no key here"), null);
});
