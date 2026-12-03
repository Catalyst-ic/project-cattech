import test from "node:test";
import assert from "node:assert/strict";
import {
  parseIso8601Duration,
  shouldDropMusicTitle,
  rankMusicCandidates,
  getCachedMusicSearch,
  setCachedMusicSearch,
  isYouTubeQuotaExceeded,
  parseSyncedLyrics,
  buildLyricsResult,
  clampStartOffset,
  normalizeMusicQuery,
  MUSIC_SEARCH_CACHE_TTL_MS,
  type MusicSearchCandidate,
  type CachedMusicSearchEntry,
} from "./musicSearchUtils";

test("parseIso8601Duration parses standard YouTube ISO durations", () => {
  assert.equal(parseIso8601Duration("PT3M45S"), 225);
  assert.equal(parseIso8601Duration("PT1H2M3S"), 3723);
  assert.equal(parseIso8601Duration("PT45S"), 45);
  assert.equal(parseIso8601Duration("PT4M"), 240);
  assert.equal(parseIso8601Duration("P1DT1M"), 86460);
  assert.equal(parseIso8601Duration("invalid"), 0);
  assert.equal(parseIso8601Duration("PT"), 0);
  assert.equal(parseIso8601Duration(undefined), 0);
});

test("shouldDropMusicTitle drops unwanted variants unless present in query", () => {
  assert.equal(shouldDropMusicTitle("Blinding Lights (Live at Wembley)", "Blinding Lights"), true);
  assert.equal(shouldDropMusicTitle("Blinding Lights (Live)", "Blinding Lights live"), false);

  assert.equal(shouldDropMusicTitle("Daft Punk - Something About Us (Remix)", "Something About Us"), true);
  assert.equal(shouldDropMusicTitle("Daft Punk - Something About Us (Remix)", "Something About Us remix"), false);

  assert.equal(shouldDropMusicTitle("Song (Sped Up)", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song (Sped Up)", "Song sped up"), false);

  assert.equal(shouldDropMusicTitle("Song Karaoke Version", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song (8D Audio)", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song [Nightcore]", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song (Slowed + Reverb)", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song Reaction", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song Instrumental", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song Cover", "Song"), true);
  assert.equal(shouldDropMusicTitle("Song 1 Hour Loop", "Song"), true);
  assert.equal(shouldDropMusicTitle("Best Hits Playlist", "Song"), true);

  // Word boundaries prevent false positives on partial matches
  assert.equal(shouldDropMusicTitle("Pearl Jam - Alive (Official Audio)", "Pearl Jam Alive"), false);
  assert.equal(shouldDropMusicTitle("Discover New Worlds", "Discover"), false);
});

test("rankMusicCandidates filters non-embeddable and dropped titles, ranks +/-10s LRCLIB matches first, limits to 5", () => {
  const candidates: MusicSearchCandidate[] = [
    { videoId: "v1", title: "Track (Lyrics)", channel: "Ch1", durationSec: 250, thumbnail: "t1", embeddable: true },
    { videoId: "v2", title: "Track (Live)", channel: "Ch2", durationSec: 205, thumbnail: "t2", embeddable: true },
    { videoId: "v3", title: "Track Official Video", channel: "Ch3", durationSec: 210, thumbnail: "t3", embeddable: false },
    { videoId: "v4", title: "Track Official Audio", channel: "Ch4", durationSec: 204, thumbnail: "t4", embeddable: true },
    { videoId: "v5", title: "Track Official Music Video", channel: "Ch5", durationSec: 212, thumbnail: "t5", embeddable: true },
    { videoId: "v6", title: "Track Audio", channel: "Ch6", durationSec: 199, thumbnail: "t6", embeddable: true },
    { videoId: "v7", title: "Track Extended", channel: "Ch7", durationSec: 300, thumbnail: "t7", embeddable: true },
    { videoId: "v8", title: "Track Radio Edit", channel: "Ch8", durationSec: 185, thumbnail: "t8", embeddable: true },
  ];

  // lrclib duration 206 -> +/- 10s means [196, 216]: v4 (204), v5 (212), v6 (199) match first (v2 dropped, v3 unembeddable)
  const ranked = rankMusicCandidates(candidates, "Track", 206, 5);
  assert.deepEqual(
    ranked.map((r) => r.videoId),
    ["v4", "v5", "v6", "v1", "v7"]
  );
  assert.equal(ranked.length, 5);
});

test("rankMusicCandidates rejects unrelated tracks and prefers Topic/Official Audio over long music videos", () => {
  const candidates: MusicSearchCandidate[] = [
    { videoId: "short1", title: "Blinding Lights Clip", channel: "Clips", durationSec: 20, thumbnail: "t0", embeddable: true },
    { videoId: "other1", title: "Save Your Tears", channel: "TheWeekndVEVO", durationSec: 200, thumbnail: "t1", embeddable: true },
    { videoId: "mv1", title: "The Weeknd - Blinding Lights (Official Video)", channel: "TheWeekndVEVO", durationSec: 263, thumbnail: "t2", embeddable: true },
    { videoId: "lyric1", title: "The Weeknd - Blinding Lights (Lyrics)", channel: "7clouds", durationSec: 200, thumbnail: "t3", embeddable: true },
    { videoId: "topic1", title: "Blinding Lights", channel: "The Weeknd - Topic", durationSec: 201, thumbnail: "t4", embeddable: true },
  ];

  const ranked = rankMusicCandidates(candidates, "Blinding Lights The Weeknd", 200, 4);
  assert.deepEqual(
    ranked.map((r) => r.videoId),
    ["topic1", "lyric1", "mv1"]
  );
});

test("normalizeMusicQuery collapses whitespace and casing", () => {
  assert.equal(normalizeMusicQuery("  Blinding   Lights  The Weeknd "), "blinding lights the weeknd");
});

test("music search cache keys by lowercase query and expires after 24 hours", () => {
  const cache = new Map<string, CachedMusicSearchEntry>();
  const t0 = 1_700_000_000_000;
  const items = [{ videoId: "abc", title: "Song", channel: "Artist", durationSec: 200, thumbnail: "img" }];

  setCachedMusicSearch(cache, "Daft Punk", items, t0);
  assert.deepEqual(getCachedMusicSearch(cache, "daft punk", t0 + 1000), items);
  assert.deepEqual(getCachedMusicSearch(cache, "DAFT PUNK", t0 + MUSIC_SEARCH_CACHE_TTL_MS - 1), items);
  assert.equal(getCachedMusicSearch(cache, "daft punk", t0 + MUSIC_SEARCH_CACHE_TTL_MS), null);
  assert.equal(cache.has("daft punk"), false);
});

test("isYouTubeQuotaExceeded detects HTTP 403 quotaExceeded responses", () => {
  const jsonPayload = JSON.stringify({
    error: {
      code: 403,
      message: "The request cannot be completed because you have exceeded your quota.",
      errors: [{ domain: "youtube.quota", reason: "quotaExceeded" }],
    },
  });
  assert.equal(isYouTubeQuotaExceeded(403, jsonPayload), true);
  assert.equal(isYouTubeQuotaExceeded(403, "quotaExceeded"), true);
  assert.equal(isYouTubeQuotaExceeded(403, JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } })), false);
  assert.equal(isYouTubeQuotaExceeded(500, jsonPayload), false);
});

test("parseSyncedLyrics parses LRC lines, rounds timestamps to 1 decimal, skips empty lines, and caps at 120", () => {
  const sample = [
    "[ti:Bohemian Rhapsody]",
    "[00:00.56] Is this the real life?",
    "[00:04.12]   ",
    "[01:23.48] I'm just a poor boy",
  ].join("\n");

  assert.deepEqual(parseSyncedLyrics(sample), [
    { t: 0.6, text: "Is this the real life?" },
    { t: 83.5, text: "I'm just a poor boy" },
  ]);

  const manyLines = Array.from({ length: 150 }, (_, i) => `[00:${String(i % 60).padStart(2, "0")}.00] Line ${i}`).join("\n");
  assert.equal(parseSyncedLyrics(manyLines).length, 120);
});

test("buildLyricsResult picks first entry with syncedLyrics or returns found: false", () => {
  assert.deepEqual(buildLyricsResult([{ trackName: "No Sync", artistName: "A", duration: 180, syncedLyrics: null }]), {
    found: false,
  });

  const found = buildLyricsResult([
    { trackName: "Skip", artistName: "A", duration: 180, syncedLyrics: "" },
    {
      trackName: "Bohemian Rhapsody",
      artistName: "Queen",
      duration: 354.6,
      syncedLyrics: "[00:49.14] Mama, just killed a man",
    },
  ]);

  assert.deepEqual(found, {
    found: true,
    title: "Bohemian Rhapsody",
    artist: "Queen",
    durationSec: 355,
    lines: [{ t: 49.1, text: "Mama, just killed a man" }],
  });
});

test("clampStartOffset resets offsets greater than durationSec - 5 to 0", () => {
  assert.equal(clampStartOffset(120, 200), 120);
  assert.equal(clampStartOffset(195, 200), 195);
  assert.equal(clampStartOffset(196, 200), 0);
  assert.equal(clampStartOffset(250, 200), 0);
  assert.equal(clampStartOffset(-10, 200), 0);
  assert.equal(clampStartOffset(45, undefined), 45);
});
