import test from "node:test";
import assert from "node:assert/strict";
import { cleanTrackTitle, fetchTrackMeta } from "./musicSearchService";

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
