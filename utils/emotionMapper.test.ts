import test from "node:test";
import assert from "node:assert/strict";
import { EmoEmotion } from "../types";
import {
  mapDynamicFaceOverrides,
  mapDynamicLabelToEngineEmotion,
  mapEmoStateToEngineEmotion,
  resolveEyeColorHex,
} from "./emotionMapper";

test("maps direct engine emotions to themselves at normal level (1)", () => {
  const direct: EmoEmotion[] = [
    EmoEmotion.NEUTRAL,
    EmoEmotion.HAPPY,
    EmoEmotion.PLAYFUL,
    EmoEmotion.SAD,
    EmoEmotion.ANGRY,
    EmoEmotion.SURPRISED,
    EmoEmotion.SCARED,
    EmoEmotion.WORRIED,
    EmoEmotion.CURIOUS,
    EmoEmotion.CONFUSED,
    EmoEmotion.THINKING,
    EmoEmotion.SHY,
    EmoEmotion.AFFECTION,
    EmoEmotion.SLEEPY,
    EmoEmotion.NAP,
  ];

  for (const emotion of direct) {
    assert.deepEqual(mapEmoStateToEngineEmotion(emotion), {
      name: String(emotion),
      level: 1,
    });
  }
});

test("maps excited, relieved, funny, and mischievous to engine presets", () => {
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.EXCITED), {
    name: "happy",
    level: 2,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.RELIEVED), {
    name: "happy",
    level: 0,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.FUNNY), {
    name: "playful",
    level: 1,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.MISCHIEVOUS), {
    name: "playful",
    level: 1,
  });
});

test("honors optional soft/normal/strong intensity levels", () => {
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.AFFECTION, { label: "CUDDLE", intensity: "soft" }), {
    name: "affection",
    level: 0,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.WORRIED, { label: "CONCERNED", intensity: "strong" }), {
    name: "worried",
    level: 2,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.HAPPY, { label: "GLAD", intensity: "normal" }), {
    name: "happy",
    level: 1,
  });
});

test("maps dynamic labels to closest engine emotion and falls back to neutral", () => {
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.DYNAMIC, { label: "blushing shy" }), {
    name: "shy",
    level: 1,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.DYNAMIC, { label: "purring love" }), {
    name: "affection",
    level: 1,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.DYNAMIC, { label: "cheeky teasing" }), {
    name: "playful",
    level: 1,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.DYNAMIC, { label: "deeply concerned", intensity: "strong" }), {
    name: "worried",
    level: 2,
  });
  assert.deepEqual(mapEmoStateToEngineEmotion(EmoEmotion.DYNAMIC, { label: "completely unknown vibe" }), {
    name: "neutral",
    level: 1,
  });
  assert.deepEqual(mapDynamicLabelToEngineEmotion(undefined), {
    name: "neutral",
    level: 1,
  });
});

test("resolves dynamic eye colors and full DynamicFaceConfig overrides", () => {
  assert.equal(resolveEyeColorHex("bg-purple-500"), "#a855f7");
  assert.equal(resolveEyeColorHex("bg-gradient-to-r from-amber-400 to-orange-500"), "#fbbf24");
  assert.equal(resolveEyeColorHex("#39f"), "#3399ff");

  assert.equal(mapDynamicFaceOverrides(EmoEmotion.HAPPY, { label: "HAPPY" }), null);
  assert.equal(mapDynamicFaceOverrides(EmoEmotion.DYNAMIC, { label: "UNKNOWN" }), null);

  const dyn = mapDynamicFaceOverrides(EmoEmotion.DYNAMIC, {
    label: "STARSTRUCK",
    eyeColor: "bg-pink-400",
    eyeShape: "wink_left",
    pupilType: "star",
    mouthType: "smirk",
    showHands: "up",
    animation: "bounce",
  });
  assert.ok(dyn);
  assert.equal(dyn.c, "#f472b6");
  assert.equal(dyn.m, "smirk");
  assert.equal(dyn.f, "bounce");
  assert.equal(dyn.x, "hands_up");
  assert.equal(dyn.pupil, "star");
  assert.equal(dyn.p?.tcL, 0.82);
  assert.equal(dyn.p?.bcL, 0);
});

test("normalizes dynamic labels with underscores, hyphens, casing, and repeated spaces", () => {
  assert.deepEqual(mapDynamicLabelToEngineEmotion("heart_racing"), { name: "worried", level: 2 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("  HEART-RACING "), { name: "worried", level: 2 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("on-edge"), { name: "scared", level: 1 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("worn__out"), { name: "sleepy", level: 2 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("at--ease"), { name: "happy", level: 0 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("heart-eyes"), { name: "affection", level: 1 });
});

test("maps heart racing/pounding to worried level 2 while keeping affection phrases on affection", () => {
  for (const label of ["heart racing", "racing heart", "pounding heart", "heart pounding"]) {
    assert.deepEqual(mapDynamicLabelToEngineEmotion(label), { name: "worried", level: 2 });
  }
  for (const label of ["love", "hearts", "heart eyes", "heartfelt"]) {
    assert.deepEqual(mapDynamicLabelToEngineEmotion(label), { name: "affection", level: 1 });
  }
});

test("maps every new dynamic label to its exact target emotion and level, honoring intensity override", () => {
  const expected: Array<[string, string, 0 | 1 | 2]> = [
    ["nervous", "worried", 1],
    ["jittery", "worried", 1],
    ["apprehensive", "worried", 1],
    ["tense", "worried", 1],
    ["stressed", "worried", 2],
    ["overwhelmed", "worried", 2],
    ["jealous", "angry", 0],
    ["envious", "angry", 0],
    ["sulking", "angry", 0],
    ["sulky", "angry", 0],
    ["grumpy", "angry", 0],
    ["irritated", "angry", 0],
    ["disgusted", "angry", 0],
    ["determined", "angry", 0],
    ["stubborn", "angry", 0],
    ["bored", "sleepy", 0],
    ["unamused", "sleepy", 0],
    ["indifferent", "sleepy", 0],
    ["meh", "sleepy", 0],
    ["lazy", "sleepy", 0],
    ["exhausted", "sleepy", 2],
    ["worn out", "sleepy", 2],
    ["drained", "sleepy", 2],
    ["proud", "happy", 1],
    ["hopeful", "happy", 1],
    ["delighted", "happy", 1],
    ["grinning", "happy", 1],
    ["pleased", "happy", 1],
    ["satisfied", "happy", 1],
    ["relaxed", "happy", 0],
    ["peaceful", "happy", 0],
    ["serene", "happy", 0],
    ["mellow", "happy", 0],
    ["at ease", "happy", 0],
    ["smug", "playful", 1],
    ["sly", "playful", 1],
    ["smirking", "playful", 1],
    ["sarcastic", "playful", 1],
    ["flirty", "playful", 1],
    ["witty", "playful", 1],
    ["adoring", "affection", 1],
    ["lovestruck", "affection", 1],
    ["tender", "affection", 1],
    ["caring", "affection", 1],
    ["devoted", "affection", 1],
    ["fond", "affection", 1],
    ["lonely", "sad", 1],
    ["disappointed", "sad", 1],
    ["heartbroken", "sad", 1],
    ["gloomy", "sad", 1],
    ["melancholy", "sad", 1],
    ["grieving", "sad", 1],
    ["homesick", "sad", 1],
    ["regret", "sad", 1],
    ["stunned", "surprised", 1],
    ["astonished", "surprised", 1],
    ["gasp", "surprised", 1],
    ["speechless", "surprised", 1],
    ["alarmed", "scared", 1],
    ["spooked", "scared", 1],
    ["frightened", "scared", 1],
    ["horrified", "scared", 2],
    ["intrigued", "curious", 1],
    ["fascinated", "curious", 1],
    ["inquisitive", "curious", 1],
    ["attentive", "curious", 1],
    ["baffled", "confused", 1],
    ["perplexed", "confused", 1],
    ["lost", "confused", 1],
    ["bewildered", "confused", 1],
    ["contemplating", "thinking", 1],
    ["reflecting", "thinking", 1],
    ["deciding", "thinking", 1],
    ["calculating", "thinking", 1],
    ["analyzing", "thinking", 1],
  ];

  for (const [label, name, level] of expected) {
    assert.deepEqual(mapDynamicLabelToEngineEmotion(label), { name, level }, `failed for "${label}"`);
  }

  assert.deepEqual(mapDynamicLabelToEngineEmotion("stressed", "soft"), { name: "worried", level: 0 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("nervous", "strong"), { name: "worried", level: 2 });
  assert.deepEqual(mapDynamicLabelToEngineEmotion("xyzzy"), { name: "neutral", level: 1 });
});

test("keeps all existing labels mapping as before", () => {
  const existing: Array<[string, string, 0 | 1 | 2]> = [
    ["excited", "happy", 2],
    ["relieved", "happy", 0],
    ["playful", "playful", 1],
    ["worried", "worried", 1],
    ["shy", "shy", 1],
    ["affection", "affection", 1],
    ["happy", "happy", 1],
    ["sad", "sad", 1],
    ["angry", "angry", 1],
    ["surprised", "surprised", 1],
    ["scared", "scared", 1],
    ["curious", "curious", 1],
    ["confused", "confused", 1],
    ["thinking", "thinking", 1],
    ["sleepy", "sleepy", 1],
    ["nap", "nap", 1],
  ];

  for (const [label, name, level] of existing) {
    assert.deepEqual(mapDynamicLabelToEngineEmotion(label), { name, level }, `failed for "${label}"`);
  }
});

test("dynamic pupilType normal enables capsule pupil (pa 0, ps 1, po 1, hs 0) and updates key", () => {
  const normalPupil = mapDynamicFaceOverrides(EmoEmotion.DYNAMIC, {
    label: "NORMAL_PUPIL",
    pupilType: "normal",
  });
  assert.ok(normalPupil);
  assert.equal(normalPupil.pupil, "normal");
  assert.equal(normalPupil.p?.pa, 0);
  assert.equal(normalPupil.p?.ps, 1);
  assert.equal(normalPupil.p?.po, 1);
  assert.equal(normalPupil.p?.hs, 0);

  const nonePupil = mapDynamicFaceOverrides(EmoEmotion.DYNAMIC, {
    label: "NORMAL_PUPIL",
    pupilType: "none",
  });
  const heartPupil = mapDynamicFaceOverrides(EmoEmotion.DYNAMIC, {
    label: "NORMAL_PUPIL",
    pupilType: "heart",
  });
  assert.ok(nonePupil && heartPupil);
  assert.notEqual(normalPupil.key, nonePupil.key);
  assert.notEqual(normalPupil.key, heartPupil.key);
});
