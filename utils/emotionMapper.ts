import { DynamicFaceConfig, EmoEmotion } from "../types";

export interface MappedCatEmotion {
  name: string;
  level: 0 | 1 | 2;
}

const ENGINE_EMOTION_SET = new Set([
  "neutral",
  "happy",
  "playful",
  "sad",
  "angry",
  "surprised",
  "scared",
  "worried",
  "curious",
  "confused",
  "thinking",
  "shy",
  "affection",
  "sleepy",
  "nap",
]);

function resolveLevel(intensity?: DynamicFaceConfig["intensity"], fallback: 0 | 1 | 2 = 1): 0 | 1 | 2 {
  if (intensity === "soft") return 0;
  if (intensity === "strong") return 2;
  if (intensity === "normal") return 1;
  return fallback;
}

export function mapDynamicLabelToEngineEmotion(
  label?: string,
  intensity?: DynamicFaceConfig["intensity"]
): MappedCatEmotion {
  const normalized = (label || "").trim().toLowerCase();
  const explicitLevel = intensity ? resolveLevel(intensity, 1) : undefined;

  if (normalized) {
    if (ENGINE_EMOTION_SET.has(normalized)) {
      return { name: normalized, level: explicitLevel ?? 1 };
    }
    if (/\b(excited|thrilled|hyped|ecstatic|overjoyed)\b/.test(normalized)) {
      return { name: "happy", level: explicitLevel ?? 2 };
    }
    if (/\b(relieved|avoided|phew|calm|content)\b/.test(normalized)) {
      return { name: "happy", level: explicitLevel ?? 0 };
    }
    if (/\b(playful|funny|mischievous|cheeky|teasing|joking|silly|wink)\b/.test(normalized)) {
      return { name: "playful", level: explicitLevel ?? 1 };
    }
    if (/\b(worried|concern|concerned|anxious|uneasy)\b/.test(normalized)) {
      return { name: "worried", level: explicitLevel ?? 1 };
    }
    if (/\b(shy|embarrassed|bashful|blush|flustered)\b/.test(normalized)) {
      return { name: "shy", level: explicitLevel ?? 1 };
    }
    if (/\b(affection|love|loving|adore|cuddle|purr|heart|sweet|grateful)\b/.test(normalized)) {
      return { name: "affection", level: explicitLevel ?? 1 };
    }
    if (/\b(happy|joy|cheerful|glad|smile)\b/.test(normalized)) {
      return { name: "happy", level: explicitLevel ?? 1 };
    }
    if (/\b(sad|unhappy|down|cry|hurt|sorry)\b/.test(normalized)) {
      return { name: "sad", level: explicitLevel ?? 1 };
    }
    if (/\b(angry|mad|furious|annoyed|obstacle|frustrated)\b/.test(normalized)) {
      return { name: "angry", level: explicitLevel ?? 1 };
    }
    if (/\b(surprised|shocked|amazed|wow|startled)\b/.test(normalized)) {
      return { name: "surprised", level: explicitLevel ?? 1 };
    }
    if (/\b(scared|afraid|fear|terrified|panic|edge)\b/.test(normalized)) {
      return { name: "scared", level: explicitLevel ?? 1 };
    }
    if (/\b(curious|interested|wonder)\b/.test(normalized)) {
      return { name: "curious", level: explicitLevel ?? 1 };
    }
    if (/\b(confused|puzzled|dizzy|unsure)\b/.test(normalized)) {
      return { name: "confused", level: explicitLevel ?? 1 };
    }
    if (/\b(thinking|pondering|ponder)\b/.test(normalized)) {
      return { name: "thinking", level: explicitLevel ?? 1 };
    }
    if (/\b(sleepy|tired|drowsy|yawn)\b/.test(normalized)) {
      return { name: "sleepy", level: explicitLevel ?? 1 };
    }
    if (/\b(nap|napping|sleeping|sleep|asleep)\b/.test(normalized)) {
      return { name: "nap", level: explicitLevel ?? 1 };
    }
  }

  return { name: "neutral", level: explicitLevel ?? 1 };
}

export function mapEmoStateToEngineEmotion(
  emotion: EmoEmotion,
  dynamicConfig?: DynamicFaceConfig
): MappedCatEmotion {
  const intensity = dynamicConfig?.intensity;

  switch (emotion) {
    case EmoEmotion.EXCITED:
      return { name: "happy", level: resolveLevel(intensity, 2) };
    case EmoEmotion.RELIEVED:
      return { name: "happy", level: resolveLevel(intensity, 0) };
    case EmoEmotion.FUNNY:
    case EmoEmotion.MISCHIEVOUS:
      return { name: "playful", level: resolveLevel(intensity, 1) };
    case EmoEmotion.DYNAMIC:
      return mapDynamicLabelToEngineEmotion(dynamicConfig?.label, intensity);
    default: {
      const key = String(emotion).toLowerCase();
      if (ENGINE_EMOTION_SET.has(key)) {
        return { name: key, level: resolveLevel(intensity, 1) };
      }
      return { name: "neutral", level: resolveLevel(intensity, 1) };
    }
  }
}
