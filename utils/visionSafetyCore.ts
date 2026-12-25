export const VISION_FRAME_WIDTH = 80;
export const VISION_FRAME_HEIGHT = 60;
export const VISION_LOWER_REGION_RATIO = 0.45;
export const VISION_SAMPLE_INTERVAL_MS = 166; // ~6 fps
export const VISION_STILL_RECALIBRATE_MS = 1000;

// Thresholds for local floor/obstacle/cliff detection
export const VISION_DARK_LUMINANCE_MAX = 22;
export const VISION_DARK_EDGE_DENSITY_MAX = 0.08;
export const VISION_GRADIENT_PIXEL_THRESHOLD = 28;
export const VISION_COLOR_DIST_OBSTACLE_MIN = 38;
export const VISION_EDGE_RATIO_OBSTACLE_MIN = 1.6;
export const VISION_EDGE_DELTA_OBSTACLE_MIN = 0.06;
export const VISION_CLIFF_DROP_DIST_MIN = 52;
export const VISION_CLIFF_DROP_FRAMES = 3;
export const VISION_CLIFF_SIMILARITY_DROP_MIN = 0.35;

// Temporal smoothing (3 of last 5 frames trigger; 5 consecutive clean frames clear)
export const VISION_TRIGGER_HITS = 3;
export const VISION_TRIGGER_WINDOW = 5;
export const VISION_CLEAR_STREAK = 5;

export type VisionZoneColumn = 'left' | 'center' | 'right';
export type VisionZoneRow = 'far' | 'near';
export type VisionHazardType = 'none' | 'obstacle' | 'cliff';

export interface FloorReference {
  meanR: number;
  meanG: number;
  meanB: number;
  meanLuma: number;
  edgeDensity: number;
  learnedAt: number;
}

export interface VisionZoneScore {
  column: VisionZoneColumn;
  row: VisionZoneRow;
  meanR: number;
  meanG: number;
  meanB: number;
  meanLuma: number;
  edgeDensity: number;
  colorDist: number;
  similarity: number;
  isObstacle: boolean;
  isCliff: boolean;
}

export interface VisionFrameEvaluation {
  zones: VisionZoneScore[];
  floorPatch: FloorReference;
  hazardDetected: boolean;
  hazardType: VisionHazardType;
  direction?: 'front' | 'left' | 'right';
  clearestSide: 'left' | 'right';
  centerNearSimilarity: number;
  reason: string;
}

export interface HazardSmootherState {
  window: boolean[];
  cleanStreak: number;
  active: boolean;
  lastHazardType: VisionHazardType;
  lastDirection?: 'front' | 'left' | 'right';
  lastReason: string;
}

export interface HazardSmootherResult {
  triggered: boolean;
  justTriggered: boolean;
  justCleared: boolean;
  hitsInWindow: number;
  cleanStreak: number;
  hazardType: VisionHazardType;
  direction?: 'front' | 'left' | 'right';
  reason: string;
}

const DEFAULT_MAX_COLOR_DIST = Math.sqrt(255 * 255 * 3 + 255 * 255); // ~510

function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function lumaAt(rgba: Uint8ClampedArray | Uint8Array, idx: number): number {
  return 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
}

export function computeZoneStats(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): { meanR: number; meanG: number; meanB: number; meanLuma: number; edgeDensity: number } {
  const startX = Math.max(0, Math.min(width - 1, Math.floor(x0)));
  const endX = Math.max(startX + 1, Math.min(width, Math.floor(x1)));
  const startY = Math.max(0, Math.min(height - 1, Math.floor(y0)));
  const endY = Math.max(startY + 1, Math.min(height, Math.floor(y1)));

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let sumLuma = 0;
  let count = 0;
  let edgePixels = 0;
  let gradSamples = 0;

  for (let y = startY; y < endY; y++) {
    for (let x = startX; x < endX; x++) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      sumR += r;
      sumG += g;
      sumB += b;
      sumLuma += l;
      count++;

      if (x + 1 < endX && y + 1 < endY) {
        const rightIdx = (y * width + (x + 1)) * 4;
        const downIdx = ((y + 1) * width + x) * 4;
        const gx = Math.abs(lumaAt(rgba, rightIdx) - l);
        const gy = Math.abs(lumaAt(rgba, downIdx) - l);
        if (gx + gy >= VISION_GRADIENT_PIXEL_THRESHOLD) {
          edgePixels++;
        }
        gradSamples++;
      }
    }
  }

  if (count === 0) {
    return { meanR: 0, meanG: 0, meanB: 0, meanLuma: 0, edgeDensity: 0 };
  }

  return {
    meanR: sumR / count,
    meanG: sumG / count,
    meanB: sumB / count,
    meanLuma: sumLuma / count,
    edgeDensity: gradSamples > 0 ? edgePixels / gradSamples : 0,
  };
}

export function computeFloorColorDistance(
  patch: { meanR: number; meanG: number; meanB: number; meanLuma: number },
  ref: FloorReference
): number {
  const dr = patch.meanR - ref.meanR;
  const dg = patch.meanG - ref.meanG;
  const db = patch.meanB - ref.meanB;
  const dl = patch.meanLuma - ref.meanLuma;
  return Math.sqrt(dr * dr + dg * dg + db * db + dl * dl);
}

export function computeFloorSimilarity(colorDist: number): number {
  return clamp01(1 - colorDist / (DEFAULT_MAX_COLOR_DIST * 0.5));
}

export function getLowerRegionBounds(
  width: number,
  height: number
): Array<{ column: VisionZoneColumn; row: VisionZoneRow; x0: number; y0: number; x1: number; y1: number }> {
  const lowerStartY = Math.floor(height * (1 - VISION_LOWER_REGION_RATIO));
  const midY = lowerStartY + Math.floor((height - lowerStartY) / 2);
  const col1 = Math.floor(width / 3);
  const col2 = Math.floor((width * 2) / 3);

  const cols: Array<{ column: VisionZoneColumn; x0: number; x1: number }> = [
    { column: 'left', x0: 0, x1: col1 },
    { column: 'center', x0: col1, x1: col2 },
    { column: 'right', x0: col2, x1: width },
  ];
  const rows: Array<{ row: VisionZoneRow; y0: number; y1: number }> = [
    { row: 'far', y0: lowerStartY, y1: midY },
    { row: 'near', y0: midY, y1: height },
  ];

  const out: Array<{
    column: VisionZoneColumn;
    row: VisionZoneRow;
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  }> = [];
  for (const r of rows) {
    for (const c of cols) {
      out.push({ column: c.column, row: r.row, x0: c.x0, y0: r.y0, x1: c.x1, y1: r.y1 });
    }
  }
  return out;
}

export function learnFloorReference(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  now: number = Date.now()
): FloorReference {
  const bounds = getLowerRegionBounds(width, height).find(
    (b) => b.column === 'center' && b.row === 'near'
  )!;
  const stats = computeZoneStats(rgba, width, height, bounds.x0, bounds.y0, bounds.x1, bounds.y1);
  return {
    ...stats,
    learnedAt: now,
  };
}

export function pickClearerSide(zones: VisionZoneScore[]): 'left' | 'right' {
  const leftZones = zones.filter((z) => z.column === 'left');
  const rightZones = zones.filter((z) => z.column === 'right');

  const scoreSide = (list: VisionZoneScore[]) =>
    list.reduce(
      (acc, z) => acc + z.colorDist + (z.isObstacle ? 120 : 0) + (z.isCliff ? 240 : 0),
      0
    );

  return scoreSide(leftZones) <= scoreSide(rightZones) ? 'left' : 'right';
}

export function evaluateVisionFrame(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  floorRef: FloorReference | null,
  recentCenterSimilarities: number[] = []
): VisionFrameEvaluation {
  const boundsList = getLowerRegionBounds(width, height);
  const centerNearBounds = boundsList.find((b) => b.column === 'center' && b.row === 'near')!;
  const centerNearStats = computeZoneStats(
    rgba,
    width,
    height,
    centerNearBounds.x0,
    centerNearBounds.y0,
    centerNearBounds.x1,
    centerNearBounds.y1
  );
  const effectiveRef: FloorReference = floorRef ?? { ...centerNearStats, learnedAt: 0 };

  const zones: VisionZoneScore[] = boundsList.map((b) => {
    const stats =
      b.column === 'center' && b.row === 'near'
        ? centerNearStats
        : computeZoneStats(rgba, width, height, b.x0, b.y0, b.x1, b.y1);
    const colorDist = computeFloorColorDistance(stats, effectiveRef);
    const similarity = computeFloorSimilarity(colorDist);

    const isUniformDark =
      stats.meanLuma <= VISION_DARK_LUMINANCE_MAX &&
      stats.edgeDensity <= VISION_DARK_EDGE_DENSITY_MAX;

    const edgeHigh =
      stats.edgeDensity >= effectiveRef.edgeDensity * VISION_EDGE_RATIO_OBSTACLE_MIN &&
      stats.edgeDensity - effectiveRef.edgeDensity >= VISION_EDGE_DELTA_OBSTACLE_MIN;

    let isCliff = false;
    if (b.column === 'center' && b.row === 'near') {
      const priorWindow = recentCenterSimilarities.slice(-VISION_CLIFF_DROP_FRAMES);
      const maxRecentSim =
        priorWindow.length > 0 ? Math.max(...priorWindow) : 1;
      const simDrop = maxRecentSim - similarity;
      const suddenDrop =
        floorRef !== null &&
        colorDist >= VISION_CLIFF_DROP_DIST_MIN &&
        simDrop >= VISION_CLIFF_SIMILARITY_DROP_MIN;
      isCliff = isUniformDark || (suddenDrop && !edgeHigh);
    }

    const isObstacle =
      !isCliff &&
      floorRef !== null &&
      colorDist >= VISION_COLOR_DIST_OBSTACLE_MIN &&
      edgeHigh;

    return {
      column: b.column,
      row: b.row,
      ...stats,
      colorDist,
      similarity,
      isObstacle,
      isCliff,
    };
  });

  const centerNearZone = zones.find((z) => z.column === 'center' && z.row === 'near')!;
  const centerObstacle = zones.some((z) => z.column === 'center' && z.isObstacle);
  const leftObstacle = zones.some((z) => z.column === 'left' && z.isObstacle);
  const rightObstacle = zones.some((z) => z.column === 'right' && z.isObstacle);
  const clearestSide = pickClearerSide(zones);

  let hazardDetected = false;
  let hazardType: VisionHazardType = 'none';
  let direction: 'front' | 'left' | 'right' | undefined;
  let reason = 'Clear floor ahead';

  if (centerNearZone.isCliff) {
    hazardDetected = true;
    hazardType = 'cliff';
    direction = 'front';
    reason =
      centerNearZone.meanLuma <= VISION_DARK_LUMINANCE_MAX
        ? 'Center-near zone turned uniformly dark (possible drop-off)'
        : 'Center-near zone suddenly stopped matching floor reference (possible drop-off)';
  } else if (centerObstacle) {
    hazardDetected = true;
    hazardType = 'obstacle';
    direction = 'front';
    reason = 'Obstacle detected ahead in center lane';
  } else if (leftObstacle && rightObstacle) {
    hazardDetected = true;
    hazardType = 'obstacle';
    direction = 'front';
    reason = 'Obstacles detected on both left and right sides';
  } else if (leftObstacle) {
    hazardDetected = true;
    hazardType = 'obstacle';
    direction = 'left';
    reason = 'Obstacle detected in left lane';
  } else if (rightObstacle) {
    hazardDetected = true;
    hazardType = 'obstacle';
    direction = 'right';
    reason = 'Obstacle detected in right lane';
  }

  return {
    zones,
    floorPatch: { ...centerNearStats, learnedAt: effectiveRef.learnedAt },
    hazardDetected,
    hazardType,
    direction,
    clearestSide,
    centerNearSimilarity: centerNearZone.similarity,
    reason,
  };
}

export function createHazardSmoother(): HazardSmootherState {
  return {
    window: [],
    cleanStreak: 0,
    active: false,
    lastHazardType: 'none',
    lastDirection: undefined,
    lastReason: 'Clear floor ahead',
  };
}

export function stepHazardSmoother(
  state: HazardSmootherState,
  evaluation: Pick<VisionFrameEvaluation, 'hazardDetected' | 'hazardType' | 'direction' | 'reason'>
): HazardSmootherResult {
  state.window.push(evaluation.hazardDetected);
  if (state.window.length > VISION_TRIGGER_WINDOW) {
    state.window.shift();
  }

  if (evaluation.hazardDetected) {
    state.cleanStreak = 0;
    state.lastHazardType = evaluation.hazardType;
    state.lastDirection = evaluation.direction;
    state.lastReason = evaluation.reason;
  } else {
    state.cleanStreak++;
  }

  const hitsInWindow = state.window.filter(Boolean).length;
  let justTriggered = false;
  let justCleared = false;

  if (!state.active && hitsInWindow >= VISION_TRIGGER_HITS) {
    state.active = true;
    justTriggered = true;
  } else if (state.active && state.cleanStreak >= VISION_CLEAR_STREAK) {
    state.active = false;
    state.lastHazardType = 'none';
    state.lastDirection = undefined;
    state.lastReason = 'Clear floor ahead';
    justCleared = true;
  }

  return {
    triggered: state.active,
    justTriggered,
    justCleared,
    hitsInWindow,
    cleanStreak: state.cleanStreak,
    hazardType: state.active ? state.lastHazardType : evaluation.hazardType,
    direction: state.active ? state.lastDirection : evaluation.direction,
    reason: state.active ? state.lastReason : evaluation.reason,
  };
}

export function resetHazardSmoother(state: HazardSmootherState): void {
  state.window = [];
  state.cleanStreak = 0;
  state.active = false;
  state.lastHazardType = 'none';
  state.lastDirection = undefined;
  state.lastReason = 'Clear floor ahead';
}
