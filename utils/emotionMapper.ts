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
  const normalized = (label || "")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
    if (/\b(heart racing|racing heart|pounding heart|heart pounding)\b/.test(normalized)) {
      return { name: "worried", level: explicitLevel ?? 2 };
    }
    if (/\b(affection|love|loving|adore|cuddle|purr|heart eyes|heartfelt|hearts|sweet|grateful)\b/.test(normalized)) {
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

    // Expanded dynamic label mappings
    if (/\b(overwhelmed|stressed)\b/.test(normalized)) {
      return { name: "worried", level: explicitLevel ?? 2 };
    }
    if (/\b(nervous|jittery|apprehensive|tense)\b/.test(normalized)) {
      return { name: "worried", level: explicitLevel ?? 1 };
    }
    if (/\b(jealous|envious|sulking|sulky|grumpy|irritated|disgusted|determined|stubborn)\b/.test(normalized)) {
      return { name: "angry", level: explicitLevel ?? 0 };
    }
    if (/\b(exhausted|worn out|drained)\b/.test(normalized)) {
      return { name: "sleepy", level: explicitLevel ?? 2 };
    }
    if (/\b(bored|unamused|indifferent|meh|lazy)\b/.test(normalized)) {
      return { name: "sleepy", level: explicitLevel ?? 0 };
    }
    if (/\b(proud|hopeful|delighted|grinning|pleased|satisfied)\b/.test(normalized)) {
      return { name: "happy", level: explicitLevel ?? 1 };
    }
    if (/\b(relaxed|peaceful|serene|mellow|at ease)\b/.test(normalized)) {
      return { name: "happy", level: explicitLevel ?? 0 };
    }
    if (/\b(smug|sly|smirking|sarcastic|flirty|witty)\b/.test(normalized)) {
      return { name: "playful", level: explicitLevel ?? 1 };
    }
    if (/\b(adoring|lovestruck|tender|caring|devoted|fond)\b/.test(normalized)) {
      return { name: "affection", level: explicitLevel ?? 1 };
    }
    if (/\b(lonely|disappointed|heartbroken|gloomy|melancholy|grieving|homesick|regret)\b/.test(normalized)) {
      return { name: "sad", level: explicitLevel ?? 1 };
    }
    if (/\b(stunned|astonished|gasp|speechless)\b/.test(normalized)) {
      return { name: "surprised", level: explicitLevel ?? 1 };
    }
    if (/\bhorrified\b/.test(normalized)) {
      return { name: "scared", level: explicitLevel ?? 2 };
    }
    if (/\b(alarmed|spooked|frightened)\b/.test(normalized)) {
      return { name: "scared", level: explicitLevel ?? 1 };
    }
    if (/\b(intrigued|fascinated|inquisitive|attentive)\b/.test(normalized)) {
      return { name: "curious", level: explicitLevel ?? 1 };
    }
    if (/\b(baffled|perplexed|lost|bewildered)\b/.test(normalized)) {
      return { name: "confused", level: explicitLevel ?? 1 };
    }
    if (/\b(contemplating|reflecting|deciding|calculating|analyzing)\b/.test(normalized)) {
      return { name: "thinking", level: explicitLevel ?? 1 };
    }
  }

  return { name: "neutral", level: explicitLevel ?? 1 };
}

export interface CatDynamicFaceOverrides {
  key: string;
  c?: string;
  m?: string;
  f?: string;
  x?: string;
  pupil?: NonNullable<DynamicFaceConfig["pupilType"]>;
  p?: Record<string, number>;
}

const TAILWIND_COLOR_HEX: Record<string, string> = {
  red: "#ef4444",
  orange: "#f97316",
  amber: "#fbbf24",
  yellow: "#facc15",
  lime: "#a3e635",
  green: "#22c55e",
  emerald: "#34d399",
  teal: "#2dd4bf",
  cyan: "#22d3ee",
  sky: "#38bdf8",
  blue: "#3b82f6",
  indigo: "#818cf8",
  violet: "#a78bfa",
  purple: "#a855f7",
  fuchsia: "#e879f9",
  pink: "#f472b6",
  rose: "#fb7185",
  white: "#e6fbff",
  slate: "#94a3b8",
  gray: "#9ca3af",
  zinc: "#a1a1aa",
};

const TAILWIND_SHADE_HEX: Record<string, Record<string, string>> = {
  red: { "300": "#fca5a5", "400": "#f87171", "500": "#ff2e2e", "600": "#dc2626" },
  orange: { "300": "#fdba74", "400": "#fb923c", "500": "#f97316", "600": "#ea580c" },
  amber: { "300": "#fcd34d", "400": "#fbbf24", "500": "#f59e0b", "600": "#d97706" },
  yellow: { "300": "#fde047", "400": "#facc15", "500": "#eab308", "600": "#ca8a04" },
  lime: { "300": "#bef264", "400": "#a3e635", "500": "#84cc16", "600": "#65a30d" },
  green: { "300": "#86efac", "400": "#4ade80", "500": "#22c55e", "600": "#16a34a" },
  emerald: { "300": "#6ee7b7", "400": "#34d399", "500": "#10b981", "600": "#059669" },
  teal: { "300": "#5eead4", "400": "#2dd4bf", "500": "#14b8a6", "600": "#0d9488" },
  cyan: { "300": "#67e8f9", "400": "#22d3ee", "500": "#06b6d4", "600": "#0891b2" },
  sky: { "300": "#7dd3fc", "400": "#38bdf8", "500": "#0ea5e9", "600": "#0284c7" },
  blue: { "300": "#93c5fd", "400": "#60a5fa", "500": "#3b82f6", "600": "#2563eb" },
  indigo: { "300": "#a5b4fc", "400": "#818cf8", "500": "#6366f1", "600": "#4f46e5" },
  violet: { "300": "#c4b5fd", "400": "#a78bfa", "500": "#8b5cf6", "600": "#7c3aed" },
  purple: { "300": "#d8b4fe", "400": "#c084fc", "500": "#a855f7", "600": "#9333ea" },
  fuchsia: { "300": "#f0abfc", "400": "#e879f9", "500": "#d946ef", "600": "#c026d3" },
  pink: { "300": "#f9a8d4", "400": "#f472b6", "500": "#ec4899", "600": "#db2777" },
  rose: { "300": "#fda4af", "400": "#fb7185", "500": "#f43f5e", "600": "#e11d48" },
};

export function resolveEyeColorHex(eyeColor?: string): string | undefined {
  if (!eyeColor) return undefined;
  const trimmed = eyeColor.trim();
  if (!trimmed) return undefined;

  const hexMatch = trimmed.match(/#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/);
  if (hexMatch) {
    const raw = hexMatch[1];
    if (raw.length === 3) {
      return `#${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}`.toLowerCase();
    }
    return `#${raw.toLowerCase()}`;
  }

  const lower = trimmed.toLowerCase();
  for (const twMatch of lower.matchAll(/(?:bg|from|via|to|text)-([a-z]+)(?:-(\d{3}))?/g)) {
    const family = twMatch[1];
    const shade = twMatch[2];
    if (shade && TAILWIND_SHADE_HEX[family]?.[shade]) {
      return TAILWIND_SHADE_HEX[family][shade];
    }
    if (TAILWIND_COLOR_HEX[family]) {
      return TAILWIND_COLOR_HEX[family];
    }
  }

  for (const [name, hex] of Object.entries(TAILWIND_COLOR_HEX)) {
    if (new RegExp(`\\b${name}\\b`).test(lower)) {
      return hex;
    }
  }

  return undefined;
}

export function mapDynamicFaceOverrides(
  emotion: EmoEmotion,
  dynamicConfig?: DynamicFaceConfig
): CatDynamicFaceOverrides | null {
  if (emotion !== EmoEmotion.DYNAMIC || !dynamicConfig) {
    return null;
  }

  const p: Record<string, number> = {};
  let c: string | undefined;
  let m: string | undefined;
  let f: string | undefined;
  let x: string | undefined;
  let pupil: DynamicFaceConfig["pupilType"] | undefined;
  let hasAnyOverride = false;

  const colorHex = resolveEyeColorHex(dynamicConfig.eyeColor);
  if (colorHex) {
    c = colorHex;
    hasAnyOverride = true;
  }

  switch (dynamicConfig.eyeShape) {
    case "squint":
      Object.assign(p, { tc: 0.3, bc: 0.3, sz: -0.04 });
      hasAnyOverride = true;
      break;
    case "wide":
      Object.assign(p, { sz: 0.1, wd: 1.32, tc: 0, bc: 0 });
      hasAnyOverride = true;
      break;
    case "circle":
      Object.assign(p, { wd: 1.38, rr: 1, sz: 0.04, tc: 0, bc: 0 });
      hasAnyOverride = true;
      break;
    case "sad":
      Object.assign(p, { ta: -15, tc: 0.3, sz: -0.04, gy: 8 });
      hasAnyOverride = true;
      break;
    case "angry":
      Object.assign(p, { ta: 22, tc: 0.4, sz: -0.02 });
      hasAnyOverride = true;
      break;
    case "flat_top":
      Object.assign(p, { tc: 0.34, ta: 0 });
      hasAnyOverride = true;
      break;
    case "flat_bottom":
      Object.assign(p, { bc: 0.48, bf: 0.16 });
      hasAnyOverride = true;
      break;
    case "wink_left":
      Object.assign(p, { tc: 0, bc: 0, la: 0, tcL: 0.82, bcL: 0, aL: -0.05, tilt: -5 });
      hasAnyOverride = true;
      break;
    case "wink_right":
      Object.assign(p, { tc: 0, bc: 0, la: 0, tcR: 0.82, bcR: 0, aR: -0.05, tilt: 5 });
      hasAnyOverride = true;
      break;
    case "line":
      Object.assign(p, { tc: 0.45, bc: 0.45, ta: 0 });
      hasAnyOverride = true;
      break;
    case "normal":
      Object.assign(p, { sz: 0, wd: 1, rr: 1, tc: 0, bc: 0, ta: 0 });
      hasAnyOverride = true;
      break;
    default:
      break;
  }

  if (dynamicConfig.pupilType) {
    pupil = dynamicConfig.pupilType;
    hasAnyOverride = true;
    if (pupil === "heart") {
      Object.assign(p, { hs: 15, pa: 0, ps: 0, po: 0 });
    } else if (pupil === "none") {
      Object.assign(p, { pa: 0, ps: 0, po: 0, hs: 0 });
    } else if (pupil === "normal") {
      Object.assign(p, { pa: 0, ps: 1, po: 1, hs: 0 });
    } else {
      Object.assign(p, { pa: 0, ps: 0, po: 0, hs: 0 });
    }
  }

  switch (dynamicConfig.mouthType) {
    case "smile":
      m = "smile";
      hasAnyOverride = true;
      break;
    case "frown":
      m = "frown";
      hasAnyOverride = true;
      break;
    case "line":
      m = "line";
      hasAnyOverride = true;
      break;
    case "open":
      m = "open";
      hasAnyOverride = true;
      break;
    case "wavy":
      m = "wavy";
      hasAnyOverride = true;
      break;
    case "small_o":
      m = "o";
      hasAnyOverride = true;
      break;
    case "zigzag":
      m = "zigzag";
      hasAnyOverride = true;
      break;
    case "teeth":
      m = "teeth";
      hasAnyOverride = true;
      break;
    case "smirk":
      m = "smirk";
      hasAnyOverride = true;
      break;
    default:
      break;
  }

  switch (dynamicConfig.animation) {
    case "shake":
    case "bounce":
    case "pulse":
    case "shiver":
    case "freeze":
    case "nod":
    case "dizzy":
    case "breathe":
      f = dynamicConfig.animation;
      hasAnyOverride = true;
      break;
    case "zoom":
      p.fs = 1.15;
      hasAnyOverride = true;
      break;
    case "tilt_left":
      p.tilt = -10;
      hasAnyOverride = true;
      break;
    case "tilt_right":
      p.tilt = 10;
      hasAnyOverride = true;
      break;
    case "none":
      f = "none";
      hasAnyOverride = true;
      break;
    default:
      break;
  }

  if (dynamicConfig.showHands === "up") {
    x = "hands_up";
    hasAnyOverride = true;
  } else if (dynamicConfig.showHands === "down") {
    x = "hands_down";
    hasAnyOverride = true;
  }

  if (!hasAnyOverride) {
    return null;
  }

  const key = JSON.stringify({
    c: c ?? null,
    m: m ?? null,
    f: f ?? null,
    x: x ?? null,
    pupil: pupil ?? null,
    p,
  });

  return { key, c, m, f, x, pupil, p };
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
