export const RETURN_TO_FACE_AFTER_BACK = false;
export const SIDE_DODGE_MAX_MS = 400;
export const DEFAULT_BACKWARD_MOVE_MS = 1000;
export const HALF_TURN_TARGET_DEG = 170;
export const HALF_TURN_TIMEOUT_MS = 3000;
export const DEFAULT_HALF_TURN_MS = 900;
export const MOTION_FALLBACK_WAIT_MS = 350;
export const HALF_TURN_MS_STORAGE_KEY = 'cattech_half_turn_ms';

export interface SafetyCheckOutcome {
  detected: boolean;
  hazardType?: 'none' | 'obstacle' | 'cliff';
  direction?: 'front' | 'left' | 'right';
  clearestSide?: 'left' | 'right';
  reason?: string;
}

export interface RobotSafetyDeps {
  sendCommand: (cmd: string) => Promise<boolean>;
  checkFront: () => Promise<SafetyCheckOutcome>;
  startMonitoring: (onHazard: (outcome: SafetyCheckOutcome) => void) => void;
  stopMonitoring: () => void;
  onHazardStop: (outcome: SafetyCheckOutcome) => void;
  turnHalf: (opts: { isCancelled: () => boolean }) => Promise<void>;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export function readStoredHalfTurnMs(): number {
  try {
    const raw = localStorage.getItem(HALF_TURN_MS_STORAGE_KEY);
    if (!raw) return DEFAULT_HALF_TURN_MS;
    const val = Number(raw);
    if (!Number.isFinite(val)) return DEFAULT_HALF_TURN_MS;
    return Math.max(250, Math.min(HALF_TURN_TIMEOUT_MS, Math.round(val)));
  } catch {
    return DEFAULT_HALF_TURN_MS;
  }
}

export function saveStoredHalfTurnMs(ms: number): number {
  const clamped = Math.max(250, Math.min(HALF_TURN_TIMEOUT_MS, Math.round(ms)));
  try {
    localStorage.setItem(HALF_TURN_MS_STORAGE_KEY, String(clamped));
  } catch {
    // Ignore storage errors
  }
  return clamped;
}

export async function performClosedLoopHalfTurn(opts: {
  sendCommand: (cmd: string) => Promise<boolean>;
  fallbackMs: number;
  isCancelled: () => boolean;
  turnCommand?: 'rotate_right' | 'rotate_left';
}): Promise<'gyro' | 'timed' | 'cancelled' | 'timeout'> {
  const turnCmd = opts.turnCommand ?? 'rotate_right';
  const fallbackMs = Math.max(250, Math.min(HALF_TURN_TIMEOUT_MS, Math.round(opts.fallbackMs)));

  if (opts.isCancelled()) {
    await opts.sendCommand('stop');
    return 'cancelled';
  }

  let hasMotionApi = false;
  if (typeof window !== 'undefined' && typeof DeviceMotionEvent !== 'undefined') {
    const reqPerm = (DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> })
      .requestPermission;
    if (typeof reqPerm === 'function') {
      try {
        const perm = await reqPerm.call(DeviceMotionEvent);
        hasMotionApi = perm === 'granted';
      } catch {
        hasMotionApi = false;
      }
    } else {
      hasMotionApi = true;
    }
  }

  if (opts.isCancelled()) {
    await opts.sendCommand('stop');
    return 'cancelled';
  }

  await opts.sendCommand(turnCmd);

  return new Promise<'gyro' | 'timed' | 'cancelled' | 'timeout'>((resolve) => {
    let settled = false;
    let receivedGyro = false;
    let accumulatedDeg = 0;
    let lastTimestampMs: number | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;
    let cancelPoll: ReturnType<typeof setInterval> | null = null;

    const cleanup = () => {
      if (fallbackTimer) clearTimeout(fallbackTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      if (cancelPoll) clearInterval(cancelPoll);
      if (typeof window !== 'undefined') {
        window.removeEventListener('devicemotion', onMotion);
      }
    };

    const finish = (reason: 'gyro' | 'timed' | 'cancelled' | 'timeout') => {
      if (settled) return;
      settled = true;
      cleanup();
      void opts.sendCommand('stop').finally(() => resolve(reason));
    };

    const onMotion = (event: DeviceMotionEvent) => {
      if (opts.isCancelled()) {
        finish('cancelled');
        return;
      }
      const alphaRate = event.rotationRate?.alpha;
      if (typeof alphaRate !== 'number' || !Number.isFinite(alphaRate)) return;
      receivedGyro = true;
      if (fallbackTimer) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (lastTimestampMs !== null) {
        const dtSec = Math.min(0.25, Math.max(0, (now - lastTimestampMs) / 1000));
        accumulatedDeg += Math.abs(alphaRate) * dtSec;
        if (accumulatedDeg >= HALF_TURN_TARGET_DEG) {
          finish('gyro');
        }
      }
      lastTimestampMs = now;
    };

    cancelPoll = setInterval(() => {
      if (opts.isCancelled()) {
        finish('cancelled');
      }
    }, 50);

    timeoutTimer = setTimeout(() => {
      finish('timeout');
    }, HALF_TURN_TIMEOUT_MS);

    if (hasMotionApi && typeof window !== 'undefined') {
      window.addEventListener('devicemotion', onMotion);
      fallbackTimer = setTimeout(() => {
        if (!receivedGyro) {
          const remaining = Math.max(50, fallbackMs - MOTION_FALLBACK_WAIT_MS);
          fallbackTimer = setTimeout(() => finish('timed'), remaining);
        }
      }, MOTION_FALLBACK_WAIT_MS);
    } else {
      fallbackTimer = setTimeout(() => finish('timed'), fallbackMs);
    }
  });
}

export class RobotSafetyController {
  private deps: RobotSafetyDeps;
  private sleep: (ms: number) => Promise<void>;
  private backwardRunning = false;
  private activeToken = 0;
  private timedMoveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: RobotSafetyDeps) {
    this.deps = deps;
    this.sleep = deps.sleep ?? defaultSleep;
  }

  private clearTimedMove() {
    if (this.timedMoveTimer) {
      clearTimeout(this.timedMoveTimer);
      this.timedMoveTimer = null;
    }
  }

  isBackwardRoutineRunning(): boolean {
    return this.backwardRunning;
  }

  async stop(): Promise<void> {
    this.activeToken++;
    this.clearTimedMove();
    this.deps.stopMonitoring();
    await this.deps.sendCommand('stop');
  }

  private async triggerHazardStop(outcome: SafetyCheckOutcome): Promise<void> {
    this.activeToken++;
    this.clearTimedMove();
    this.deps.stopMonitoring();
    await this.deps.sendCommand('stop');
    this.deps.onHazardStop(outcome);
  }

  private async checkAndMaybeDodge(): Promise<boolean> {
    const initial = await this.deps.checkFront();
    if (!initial.detected) {
      return true;
    }

    // Center obstacle or any cliff: never move forward
    if (initial.hazardType === 'cliff' || initial.direction === 'front') {
      await this.triggerHazardStop(initial);
      return false;
    }

    // Side obstacle (left or right): brief dodge turn toward clearer side (max 400ms), then re-check
    const turnDir = initial.clearestSide === 'left' ? 'left' : 'right';
    await this.deps.sendCommand(turnDir);
    await this.sleep(SIDE_DODGE_MAX_MS);
    await this.deps.sendCommand('stop');

    const recheck = await this.deps.checkFront();
    if (recheck.detected) {
      await this.triggerHazardStop(recheck);
      return false;
    }
    return true;
  }

  async dispatch(
    rawAction: string,
    opts?: { durationMs?: number; holdUntilRelease?: boolean }
  ): Promise<void> {
    const action = rawAction.trim().toLowerCase();

    // Never allow legacy ultrasonic commands over Bluetooth
    if (action === 'avoidance_on' || action === 'avoidance_off') {
      return;
    }

    if (action === 'stop') {
      await this.stop();
      return;
    }

    if (action === 'backward') {
      await this.executeBackward(opts);
      return;
    }

    if (action === 'forward') {
      this.activeToken++;
      this.clearTimedMove();
      const token = this.activeToken;
      const clear = await this.checkAndMaybeDodge();
      if (!clear || token !== this.activeToken) return;

      this.deps.startMonitoring((outcome) => {
        if (token !== this.activeToken) return;
        void this.triggerHazardStop(outcome);
      });
      await this.deps.sendCommand('forward');

      if (!opts?.holdUntilRelease && typeof opts?.durationMs === 'number' && opts.durationMs > 0) {
        this.timedMoveTimer = setTimeout(() => {
          if (token !== this.activeToken) return;
          void this.stop();
        }, opts.durationMs);
      }
      return;
    }

    // Rotations / lateral turns cancel any active forward timer / monitoring
    this.activeToken++;
    this.clearTimedMove();
    this.deps.stopMonitoring();
    await this.deps.sendCommand(action);

    if (!opts?.holdUntilRelease && typeof opts?.durationMs === 'number' && opts.durationMs > 0) {
      const token = this.activeToken;
      this.timedMoveTimer = setTimeout(() => {
        if (token !== this.activeToken) return;
        void this.stop();
      }, opts.durationMs);
    }
  }

  private async executeBackward(opts?: {
    durationMs?: number;
    holdUntilRelease?: boolean;
  }): Promise<void> {
    if (this.backwardRunning) {
      return;
    }
    this.backwardRunning = true;
    this.activeToken++;
    this.clearTimedMove();
    const token = this.activeToken;
    const isCancelled = () => token !== this.activeToken;

    try {
      // (a) Stop
      this.deps.stopMonitoring();
      await this.deps.sendCommand('stop');
      if (isCancelled()) return;

      // (b) Turn in place ~180°
      await this.deps.turnHalf({ isCancelled });
      if (isCancelled()) return;

      // (c) Forward safety check before moving
      const frontCheck = await this.deps.checkFront();
      if (isCancelled()) return;
      if (frontCheck.detected) {
        await this.deps.sendCommand('stop');
        this.deps.onHazardStop(frontCheck);
        return;
      }

      // (d) Drive forward with continuous safety monitoring
      this.deps.startMonitoring((outcome) => {
        if (isCancelled()) return;
        void this.triggerHazardStop(outcome);
      });
      await this.deps.sendCommand('forward');

      if (opts?.holdUntilRelease) {
        // Stay moving until stop() cancels this token (joystick release)
        return;
      }

      const moveMs =
        typeof opts?.durationMs === 'number' && opts.durationMs > 0
          ? opts.durationMs
          : DEFAULT_BACKWARD_MOVE_MS;
      await this.sleep(moveMs);
      if (isCancelled()) return;

      // (e) Stop
      this.deps.stopMonitoring();
      await this.deps.sendCommand('stop');

      if (RETURN_TO_FACE_AFTER_BACK && !isCancelled()) {
        await this.deps.turnHalf({ isCancelled });
      }
    } finally {
      this.backwardRunning = false;
    }
  }
}
