import test from "node:test";
import assert from "node:assert/strict";
import { cleanTrackTitle, fetchTrackMeta, getCachedClientTrack, searchTrack } from "./musicSearchService";

test("cleanTrackTitle strips bracketed junk and splits Artist - Song", () => {
  assert.deepEqual(
    cleanTrackTitle("Queen - Bohemian Rhapsody (Official Video) [4K Remastered]", "QueenOfficialVEVO"),
    { title: "Bohemian Rhapsody", artist: "Queen" }
  );

  assert.deepEqual(
    cleanTrackTitle("Midnight City [Official Audio] (Lyrics)", "M83 - Topic"),
    { title: "Midnight City", artist: "M83" }
  );

  assert.deepEqual(
    cleanTrackTitle("Get Lucky (feat. Pharrell Williams) [Visualizer]", "DaftPunkVEVO"),
    { title: "Get Lucky (feat. Pharrell Williams)", artist: "DaftPunk" }
  );
});

test("fetchTrackMeta returns normalized metadata when artist matches and null otherwise", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () =>
      ({
        ok: true,
        json: async () => ({
          results: [
            {
              trackName: "Bohemian Rhapsody",
              artistName: "Tribute Band",
              collectionName: "Fake Covers",
              releaseDate: "2020-01-01T00:00:00Z",
              primaryGenreName: "Pop",
              artworkUrl100: "https://example.com/100x100bb.jpg",
            },
            {
              trackName: "Bohemian Rhapsody",
              artistName: "Queen",
              collectionName: "A Night at the Opera",
              releaseDate: "1975-10-31T08:00:00Z",
              primaryGenreName: "Rock",
              artworkUrl100: "https://example.com/art/100x100bb.jpg",
            },
          ],
        }),
      }) as Response) as typeof fetch;

    const meta = await fetchTrackMeta("Bohemian Rhapsody", "Queen");
    assert.deepEqual(meta, {
      title: "Bohemian Rhapsody",
      artist: "Queen",
      album: "A Night at the Opera",
      year: "1975",
      genre: "Rock",
      coverUrl: "https://example.com/art/600x600bb.jpg",
    });

    const mismatch = await fetchTrackMeta("Bohemian Rhapsody", "Nonexistent Artist");
    assert.equal(mismatch, null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("searchTrack deduplicates in-flight fetches and caches resolved track for instant replay", async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  try {
    globalThis.fetch = (async () => {
      fetchCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          results: [
            {
              videoId: "vid_123",
              title: "Daft Punk - Instant Crush",
              channel: "Daft Punk - Topic",
              durationSec: 337,
              thumbnail: "https://example.com/thumb.jpg",
            },
          ],
        }),
      } as Response;
    }) as typeof fetch;

    const [a, b] = await Promise.all([
      searchTrack("Instant Crush Daft Punk", "original"),
      searchTrack("  instant   crush  daft punk ", "original"),
    ]);

    assert.equal(fetchCalls, 1);
    assert.equal(a?.videoId, "vid_123");
    assert.equal(b?.videoId, "vid_123");

    const cached = getCachedClientTrack("Instant Crush Daft Punk", "original");
    assert.equal(cached?.videoId, "vid_123");

    const c = await searchTrack("Instant Crush Daft Punk", "original");
    assert.equal(c?.videoId, "vid_123");
    assert.equal(fetchCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
