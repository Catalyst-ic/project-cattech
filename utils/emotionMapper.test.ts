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
