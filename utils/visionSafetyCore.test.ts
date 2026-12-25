import assert from 'node:assert/strict';
import test from 'node:test';
import {
  VISION_CLEAR_STREAK,
  VISION_FRAME_HEIGHT,
  VISION_FRAME_WIDTH,
  createHazardSmoother,
  evaluateVisionFrame,
  learnFloorReference,
  stepHazardSmoother,
} from './visionSafetyCore.ts';
import { RobotSafetyController, type SafetyCheckOutcome } from './robotSafetyController.ts';

function fillSolidFrame(r: number, g: number, b: number): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(VISION_FRAME_WIDTH * VISION_FRAME_HEIGHT * 4);
  for (let i = 0; i < VISION_FRAME_WIDTH * VISION_FRAME_HEIGHT; i++) {
    const idx = i * 4;
    rgba[idx] = r;
    rgba[idx + 1] = g;
    rgba[idx + 2] = b;
    rgba[idx + 3] = 255;
  }
  return rgba;
}

function paintTexturedBox(
  rgba: Uint8ClampedArray,
  x0: number,
  y0: number,
  x1: number,
  y1: number
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * VISION_FRAME_WIDTH + x) * 4;
      const stripe = (x + y) % 2 === 0;
      rgba[idx] = stripe ? 235 : 40;
      rgba[idx + 1] = stripe ? 80 : 20;
      rgba[idx + 2] = stripe ? 30 : 15;
      rgba[idx + 3] = 255;
    }
  }
}

function paintSolidRect(
  rgba: Uint8ClampedArray,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  r: number,
  g: number,
  b: number
) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const idx = (y * VISION_FRAME_WIDTH + x) * 4;
      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }
}

test('uniform floor matches floor reference with no hazard', () => {
  const floor = fillSolidFrame(150, 145, 138);
  const ref = learnFloorReference(floor, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, 1000);
  const result = evaluateVisionFrame(floor, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, ref, [1, 1, 1]);
  assert.equal(result.hazardDetected, false);
  assert.equal(result.hazardType, 'none');
});

test('floor plus textured box in center lane triggers obstacle hazard', () => {
  const floor = fillSolidFrame(150, 145, 138);
  const ref = learnFloorReference(floor, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, 1000);

  const withBox = new Uint8ClampedArray(floor);
  paintTexturedBox(withBox, 28, 34, 52, 58);

  const result = evaluateVisionFrame(withBox, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, ref, [1, 1, 1]);
  assert.equal(result.hazardDetected, true);
  assert.equal(result.hazardType, 'obstacle');
  assert.equal(result.direction, 'front');
});

test('floor plus textured box in left lane detects left obstacle and prefers right side', () => {
  const floor = fillSolidFrame(150, 145, 138);
  const ref = learnFloorReference(floor, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, 1000);

  const withLeftBox = new Uint8ClampedArray(floor);
  paintTexturedBox(withLeftBox, 2, 36, 24, 58);

  const result = evaluateVisionFrame(withLeftBox, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, ref, [1, 1, 1]);
  assert.equal(result.hazardDetected, true);
  assert.equal(result.hazardType, 'obstacle');
  assert.equal(result.direction, 'left');
  assert.equal(result.clearestSide, 'right');
});

test('floor ending in black bottom-center patch triggers cliff hazard', () => {
  const floor = fillSolidFrame(150, 145, 138);
  const ref = learnFloorReference(floor, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, 1000);

  const cliffFrame = new Uint8ClampedArray(floor);
  paintSolidRect(cliffFrame, 24, 44, 56, 60, 4, 4, 5);

  const result = evaluateVisionFrame(cliffFrame, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT, ref, [0.98, 0.99, 1]);
  assert.equal(result.hazardDetected, true);
  assert.equal(result.hazardType, 'cliff');
  assert.equal(result.direction, 'front');
});

test('hazard smoother triggers on 3 of 5 frames and clears after 5 clean frames', () => {
  const state = createHazardSmoother();
  const hit = { hazardDetected: true, hazardType: 'obstacle' as const, direction: 'front' as const, reason: 'box' };
  const clear = { hazardDetected: false, hazardType: 'none' as const, direction: undefined, reason: 'ok' };

  assert.equal(stepHazardSmoother(state, hit).triggered, false);
  assert.equal(stepHazardSmoother(state, clear).triggered, false);
  assert.equal(stepHazardSmoother(state, hit).triggered, false);
  const thirdHit = stepHazardSmoother(state, hit);
  assert.equal(thirdHit.triggered, true);
  assert.equal(thirdHit.justTriggered, true);

  for (let i = 0; i < VISION_CLEAR_STREAK - 1; i++) {
    assert.equal(stepHazardSmoother(state, clear).triggered, true);
  }
  const cleared = stepHazardSmoother(state, clear);
  assert.equal(cleared.triggered, false);
  assert.equal(cleared.justCleared, true);
});

test('backward routine executes stop -> turn -> check -> forward -> stop and never sends raw backward', async () => {
  const log: string[] = [];
  const controller = new RobotSafetyController({
    sendCommand: async (cmd) => {
      log.push(`cmd:${cmd}`);
      return true;
    },
    checkFront: async (): Promise<SafetyCheckOutcome> => {
      log.push('checkFront');
      return { detected: false };
    },
    startMonitoring: () => {
      log.push('startMonitoring');
    },
    stopMonitoring: () => {
      log.push('stopMonitoring');
    },
    onHazardStop: () => {
      log.push('onHazardStop');
    },
    turnHalf: async () => {
      log.push('turnHalf');
    },
    sleep: async (ms) => {
      log.push(`sleep:${ms}`);
    },
  });

  await controller.dispatch('backward', { durationMs: 1000 });
  assert.equal(log.includes('cmd:backward'), false);
  assert.deepEqual(log, [
    'stopMonitoring',
    'cmd:stop',
    'turnHalf',
    'checkFront',
    'startMonitoring',
    'cmd:forward',
    'sleep:1000',
    'stopMonitoring',
    'cmd:stop',
  ]);
});

test('backward routine stays stopped if forward check after turn finds a hazard', async () => {
  const log: string[] = [];
  const controller = new RobotSafetyController({
    sendCommand: async (cmd) => {
      log.push(`cmd:${cmd}`);
      return true;
    },
    checkFront: async (): Promise<SafetyCheckOutcome> => {
      log.push('checkFront');
      return { detected: true, hazardType: 'cliff', direction: 'front', reason: 'drop' };
    },
    startMonitoring: () => {
      log.push('startMonitoring');
    },
    stopMonitoring: () => {
      log.push('stopMonitoring');
    },
    onHazardStop: () => {
      log.push('onHazardStop');
    },
    turnHalf: async () => {
      log.push('turnHalf');
    },
    sleep: async () => {},
  });

  await controller.dispatch('backward');
  assert.equal(log.includes('cmd:forward'), false);
  assert.equal(log.includes('cmd:backward'), false);
  assert.deepEqual(log, [
    'stopMonitoring',
    'cmd:stop',
    'turnHalf',
    'checkFront',
    'cmd:stop',
    'onHazardStop',
  ]);
});

test('backward routine ignores duplicate backward commands while running and blocks avoidance commands', async () => {
  let turnCalls = 0;
  let resolveTurn!: () => void;
  const commands: string[] = [];

  const controller = new RobotSafetyController({
    sendCommand: async (cmd) => {
      commands.push(cmd);
      return true;
    },
    checkFront: async () => ({ detected: false }),
    startMonitoring: () => {},
    stopMonitoring: () => {},
    onHazardStop: () => {},
    turnHalf: async () => {
      turnCalls++;
      await new Promise<void>((res) => {
        resolveTurn = res;
      });
    },
    sleep: async () => {},
  });

  await controller.dispatch('avoidance_on');
  await controller.dispatch('avoidance_off');
  assert.deepEqual(commands, []);

  const first = controller.dispatch('backward');
  const second = controller.dispatch('backward');
  await Promise.resolve();
  await Promise.resolve();
  resolveTurn();
  await Promise.all([first, second]);
  assert.equal(turnCalls, 1);
});
