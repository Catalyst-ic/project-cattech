import test from "node:test";
import assert from "node:assert/strict";
import {
  buildVideoContextPrompt,
  doesTitleMatchQuery,
  formatVideoDuration,
  normalizeVideoQuery,
  parseVideoChapters,
  rankVideoCandidates,
} from "./videoSearchUtils.ts";

test("normalizeVideoQuery trims, lowercases, and collapses whitespace", () => {
  assert.equal(normalizeVideoQuery("  Veritasium   Quantum  Computers "), "veritasium quantum computers");
});

test("formatVideoDuration formats mm:ss and h:mm:ss", () => {
  assert.equal(formatVideoDuration(0), "0:00");
  assert.equal(formatVideoDuration(75), "1:15");
  assert.equal(formatVideoDuration(3723), "1:02:03");
});

test("parseVideoChapters extracts sorted timestamped chapters from description", () => {
  const description = `
Welcome to this tutorial!
0:00 Intro
1:45 - Setting up the project
12:10 Running tests
1:02:05 Final wrap up
https://example.com
`;
  const chapters = parseVideoChapters(description);
  assert.deepEqual(chapters, [
    { timeSec: 0, label: "Intro" },
    { timeSec: 105, label: "Setting up the project" },
    { timeSec: 730, label: "Running tests" },
    { timeSec: 3725, label: "Final wrap up" },
  ]);
});

test("parseVideoChapters returns empty array when fewer than two timestamps exist", () => {
  assert.deepEqual(parseVideoChapters("Highlight at 2:10 in this clip."), []);
});

test("rankVideoCandidates keeps tutorials, interviews, long videos, and drops unembeddable items", () => {
  const ranked = rankVideoCandidates(
    [
      {
        videoId: "blocked1",
        title: "React Tutorial Full Course",
        channel: "Blocked Channel",
        durationSec: 4200,
        thumbnail: "https://img/blocked.jpg",
        embeddable: false,
      },
      {
        videoId: "tut1",
        title: "TypeScript Tutorial for Beginners (Full Interview & Deep Dive)",
        channel: "Dev Academy",
        durationSec: 5400,
        thumbnail: "https://img/tut.jpg",
        description: "0:00 Welcome\n5:30 Types\n20:00 Generics",
        embeddable: true,
      },
      {
        videoId: "other1",
        title: "Cooking Pasta Fast",
        channel: "Chef",
        durationSec: 180,
        thumbnail: "https://img/pasta.jpg",
        embeddable: true,
      },
    ],
    "TypeScript tutorial"
  );

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].videoId, "tut1");
  assert.equal(ranked[0].durationSec, 5400);
  assert.equal(ranked[0].chapters.length, 3);
  assert.equal(ranked.some((r) => r.videoId === "blocked1"), false);
});

test("buildVideoContextPrompt includes title, timestamp, chapters, description, and question", () => {
  const prompt = buildVideoContextPrompt({
    title: "How Black Holes Work",
    channel: "Kurzgesagt",
    durationSec: 600,
    currentTimeSec: 125,
    description: "An exploration of event horizons and Hawking radiation.",
    chapters: [
      { timeSec: 0, label: "Intro" },
      { timeSec: 120, label: "Event Horizon" },
    ],
    question: "Explain what is happening right now",
  });

  assert.match(prompt, /Video Title: How Black Holes Work/);
  assert.match(prompt, /Channel: Kurzgesagt/);
  assert.match(prompt, /Current Position: 2:05 \/ 10:00/);
  assert.match(prompt, /2:00 Event Horizon/);
  assert.match(prompt, /Hawking radiation/);
  assert.match(prompt, /User Question: Explain what is happening right now/);
});

test("doesTitleMatchQuery auto-allows any match including cross-script Nepali and rejects total mismatches", () => {
  // Exact & partial title/channel matches
  assert.equal(doesTitleMatchQuery("Blinding Lights", "The Weeknd - Blinding Lights (Official Video)", "The Weeknd"), true);
  assert.equal(doesTitleMatchQuery("quantum computing", "How Quantum Computers Break the Internet", "Veritasium"), true);
  assert.equal(doesTitleMatchQuery("Veritasium", "The Biggest Misconception in Physics", "Veritasium"), true);

  // Vague/filler-only queries auto-play
  assert.equal(doesTitleMatchQuery("play some song", "Chill Lo-fi Beats", "Radio"), true);

  // Cross-script Devanagari query matching Romanized title
  assert.equal(doesTitleMatchQuery("मेरो मनको लाइब्रेरी", "Mero Man Ko Library - Episode 1", "Nepali Podcast"), true);
  assert.equal(doesTitleMatchQuery("रेशम फिरिरी", "Resham Firiri Official Music Video", "Nepali Folk"), true);

  // Complete mismatches return false so the assistant asks first
  assert.equal(doesTitleMatchQuery("Blinding Lights", "Easy Pasta Recipe in 10 Minutes", "Chef Mario"), false);
  assert.equal(doesTitleMatchQuery("मेरो मनको लाइब्रेरी", "Top 10 Morning Coffee Recipes", "Daily Brew"), false);
  assert.equal(doesTitleMatchQuery("xyzqwerty unknown track", "Never Gonna Give You Up", "Rick Astley"), false);
});

