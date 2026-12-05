import test from "node:test";
import assert from "node:assert/strict";
import { QueueItem } from "../types";
import {
  getQueueItemDisplay,
  insertQueueItemsAtPlacement,
  moveQueueItemAtIndex,
  normalizeQueueMetaKey,
  resolveMoveDestinationIndex,
  resolveQueueIndex,
  resolveQueueRemoveIndex,
  type QueueItemMeta,
} from "./musicQueueUtils";

const sampleQueue: QueueItem[] = [
  { query: "Yellow Coldplay" },
  { query: "Rolling in the Deep Adele" },
  { query: "Resham Firiri" },
  { query: "Timi Nai Hau Sabin Rai" },
];

const sampleMeta = new Map<string, QueueItemMeta>([
  [
    normalizeQueueMetaKey("Yellow Coldplay"),
    { title: "Yellow", artist: "Coldplay", coverUrl: "https://example.com/yellow.jpg" },
  ],
  [
    normalizeQueueMetaKey("Rolling in the Deep Adele"),
    { title: "Rolling in the Deep", artist: "Adele" },
  ],
  [
    normalizeQueueMetaKey("Resham Firiri"),
    { title: "Resham Firiri", artist: "Nepathya" },
  ],
]);

test("resolveQueueIndex handles 1-based digits, English ordinals first-tenth, next, and last", () => {
  assert.equal(resolveQueueIndex(sampleQueue, "1", sampleMeta), 0);
  assert.equal(resolveQueueIndex(sampleQueue, "2", sampleMeta), 1);
  assert.equal(resolveQueueIndex(sampleQueue, 4, sampleMeta), 3);
  assert.equal(resolveQueueIndex(sampleQueue, "first", sampleMeta), 0);
  assert.equal(resolveQueueIndex(sampleQueue, "second", sampleMeta), 1);
  assert.equal(resolveQueueIndex(sampleQueue, "third", sampleMeta), 2);
  assert.equal(resolveQueueIndex(sampleQueue, "fourth", sampleMeta), 3);
  assert.equal(resolveQueueIndex(sampleQueue, "tenth", sampleMeta), null);
  assert.equal(resolveQueueRemoveIndex(sampleQueue, "0", sampleMeta), null);
  assert.equal(resolveQueueRemoveIndex(sampleQueue, "5", sampleMeta), null);
  assert.equal(resolveQueueIndex(sampleQueue, "next", sampleMeta), 0);
  assert.equal(resolveQueueIndex(sampleQueue, "LAST", sampleMeta), 3);
  assert.equal(resolveQueueIndex([], "1", sampleMeta), null);
});

test("resolveQueueIndex matches all English ordinals up to tenth on larger queues", () => {
  const tenItems: QueueItem[] = Array.from({ length: 10 }, (_, idx) => ({ query: `Song ${idx + 1}` }));
  assert.equal(resolveQueueIndex(tenItems, "fifth"), 4);
  assert.equal(resolveQueueIndex(tenItems, "sixth"), 5);
  assert.equal(resolveQueueIndex(tenItems, "seventh"), 6);
  assert.equal(resolveQueueIndex(tenItems, "eighth"), 7);
  assert.equal(resolveQueueIndex(tenItems, "ninth"), 8);
  assert.equal(resolveQueueIndex(tenItems, "tenth"), 9);
});

test("resolveQueueIndex prefers lowercase contains against title, artist, and query", () => {
  assert.equal(resolveQueueIndex(sampleQueue, "nepathya", sampleMeta), 2);
  assert.equal(resolveQueueIndex(sampleQueue, "yellow", sampleMeta), 0);
  assert.equal(resolveQueueIndex(sampleQueue, "sabin rai", sampleMeta), 3);
});

test("resolveQueueIndex falls back to word overlap and ignores non-matches", () => {
  assert.equal(resolveQueueIndex(sampleQueue, "rolling deep", sampleMeta), 1);
  assert.equal(resolveQueueIndex(sampleQueue, "bohemian rhapsody queen", sampleMeta), null);
});

test("moveQueueItemAtIndex and resolveMoveDestinationIndex support to, position, before, and after", () => {
  // "play Resham Firiri next" -> to: 'next'
  const toNext = resolveMoveDestinationIndex(sampleQueue, 2, { to: "next" }, sampleMeta);
  assert.equal(toNext, 0);
  assert.deepEqual(
    moveQueueItemAtIndex(sampleQueue, 2, toNext!).map((i) => i.query),
    ["Resham Firiri", "Yellow Coldplay", "Rolling in the Deep Adele", "Timi Nai Hau Sabin Rai"]
  );

  // "move Yellow to the end" -> to: 'last'
  const toLast = resolveMoveDestinationIndex(sampleQueue, 0, { to: "last" }, sampleMeta);
  assert.equal(toLast, 3);
  assert.deepEqual(
    moveQueueItemAtIndex(sampleQueue, 0, toLast!).map((i) => i.query),
    ["Rolling in the Deep Adele", "Resham Firiri", "Timi Nai Hau Sabin Rai", "Yellow Coldplay"]
  );

  // "put Yellow before Resham Firiri" (fromIndex < refIndex -> lands at index 1)
  const beforeIdx = resolveMoveDestinationIndex(sampleQueue, 0, { before: "resham" }, sampleMeta);
  assert.equal(beforeIdx, 1);
  assert.deepEqual(
    moveQueueItemAtIndex(sampleQueue, 0, beforeIdx!).map((i) => i.query),
    ["Rolling in the Deep Adele", "Yellow Coldplay", "Resham Firiri", "Timi Nai Hau Sabin Rai"]
  );

  // "put Sabin Rai before Rolling in the Deep" (fromIndex > refIndex -> lands at index 1)
  const beforeBack = resolveMoveDestinationIndex(sampleQueue, 3, { before: "adele" }, sampleMeta);
  assert.equal(beforeBack, 1);
  assert.deepEqual(
    moveQueueItemAtIndex(sampleQueue, 3, beforeBack!).map((i) => i.query),
    ["Yellow Coldplay", "Timi Nai Hau Sabin Rai", "Rolling in the Deep Adele", "Resham Firiri"]
  );

  // "put Yellow after Resham Firiri" (fromIndex < refIndex -> lands at index 2)
  const afterFwd = resolveMoveDestinationIndex(sampleQueue, 0, { after: "nepathya" }, sampleMeta);
  assert.equal(afterFwd, 2);
  assert.deepEqual(
    moveQueueItemAtIndex(sampleQueue, 0, afterFwd!).map((i) => i.query),
    ["Rolling in the Deep Adele", "Resham Firiri", "Yellow Coldplay", "Timi Nai Hau Sabin Rai"]
  );

  // Unresolved anchor returns null without moving anything
  assert.equal(resolveMoveDestinationIndex(sampleQueue, 0, { before: "nonexistent song" }, sampleMeta), null);
});

test("insertQueueItemsAtPlacement supports end, next, position, before, after, and rejects unresolved anchors", () => {
  const newSong: QueueItem[] = [{ query: "Fix You Coldplay" }];

  assert.deepEqual(
    insertQueueItemsAtPlacement(sampleQueue, newSong).queue.map((i) => i.query),
    ["Yellow Coldplay", "Rolling in the Deep Adele", "Resham Firiri", "Timi Nai Hau Sabin Rai", "Fix You Coldplay"]
  );

  assert.deepEqual(
    insertQueueItemsAtPlacement(sampleQueue, newSong, { next: true }).queue.map((i) => i.query),
    ["Fix You Coldplay", "Yellow Coldplay", "Rolling in the Deep Adele", "Resham Firiri", "Timi Nai Hau Sabin Rai"]
  );

  assert.deepEqual(
    insertQueueItemsAtPlacement(sampleQueue, newSong, { position: 3 }).queue.map((i) => i.query),
    ["Yellow Coldplay", "Rolling in the Deep Adele", "Fix You Coldplay", "Resham Firiri", "Timi Nai Hau Sabin Rai"]
  );

  assert.deepEqual(
    insertQueueItemsAtPlacement(sampleQueue, newSong, { before: "third" }, sampleMeta).queue.map((i) => i.query),
    ["Yellow Coldplay", "Rolling in the Deep Adele", "Fix You Coldplay", "Resham Firiri", "Timi Nai Hau Sabin Rai"]
  );

  assert.deepEqual(
    insertQueueItemsAtPlacement(sampleQueue, newSong, { after: "yellow" }, sampleMeta).queue.map((i) => i.query),
    ["Yellow Coldplay", "Fix You Coldplay", "Rolling in the Deep Adele", "Resham Firiri", "Timi Nai Hau Sabin Rai"]
  );

  const unresolved = insertQueueItemsAtPlacement(sampleQueue, newSong, { before: "unknown song" }, sampleMeta);
  assert.equal(unresolved.resolved, false);
  assert.deepEqual(unresolved.queue, sampleQueue);
});

test("getQueueItemDisplay uses cached metadata and falls back to cleaned query text", () => {
  const cached = getQueueItemDisplay(
    { query: "Yellow Coldplay" },
    sampleMeta.get(normalizeQueueMetaKey("Yellow Coldplay"))
  );
  assert.deepEqual(cached, {
    title: "Yellow",
    artist: "Coldplay",
    coverUrl: "https://example.com/yellow.jpg",
  });

  const fallback = getQueueItemDisplay({ query: "The Beatles - Hey Jude (Official Video)" });
  assert.deepEqual(fallback, {
    title: "Hey Jude",
    artist: "The Beatles",
    coverUrl: undefined,
  });
});
