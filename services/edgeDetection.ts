import {
  VISION_FRAME_HEIGHT,
  VISION_FRAME_WIDTH,
  VISION_SAMPLE_INTERVAL_MS,
  VISION_STILL_RECALIBRATE_MS,
  createHazardSmoother,
  evaluateVisionFrame,
  learnFloorReference,
  resetHazardSmoother,
  stepHazardSmoother,
  type FloorReference,
  type HazardSmootherResult,
  type VisionFrameEvaluation,
  type VisionHazardType,
} from '../utils/visionSafetyCore';

export interface EdgeSensorData {
  detected: boolean;
  direction?: 'front' | 'back' | 'left' | 'right';
  distance?: number;
}

export interface VisionSafetyReading extends EdgeSensorData {
  hazardType: VisionHazardType;
  clearestSide: 'left' | 'right';
  reason: string;
  cameraReady: boolean;
  evaluation?: VisionFrameEvaluation;
  smoother?: HazardSmootherResult;
  floorRef: FloorReference | null;
}

export interface VisionSafetyOptions {
  getVideoElement: () => HTMLVideoElement | null;
  getVideoStream: () => MediaStream | null;
  onDebugUpdate?: (reading: VisionSafetyReading) => void;
}

export class VisionSafetyService {
  private getVideoElement: () => HTMLVideoElement | null;
  private getVideoStream: () => MediaStream | null;
  private onDebugUpdate?: (reading: VisionSafetyReading) => void;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private floorRef: FloorReference | null = null;
  private recentCenterSimilarities: number[] = [];
  private smoother = createHazardSmoother();
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  private stillTimer: ReturnType<typeof setTimeout> | null = null;
  private isMoving = false;
  private activeHazardCallback: ((reading: VisionSafetyReading) => void) | null = null;

  constructor(options: VisionSafetyOptions) {
    this.getVideoElement = options.getVideoElement;
    this.getVideoStream = options.getVideoStream;
    this.onDebugUpdate = options.onDebugUpdate;
  }

  private ensureCanvas(): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = VISION_FRAME_WIDTH;
      this.canvas.height = VISION_FRAME_HEIGHT;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    return this.ctx;
  }

  private grabFrameRgba(): Uint8ClampedArray | null {
    const stream = this.getVideoStream();
    const video = this.getVideoElement();
    if (!stream || !video || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return null;
    }
    const ctx = this.ensureCanvas();
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT);
    const img = ctx.getImageData(0, 0, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT);
    return img.data;
  }

  calibrateFloor(): boolean {
    const rgba = this.grabFrameRgba();
    if (!rgba) return false;
    this.floorRef = learnFloorReference(rgba, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT);
    this.recentCenterSimilarities = [1];
    resetHazardSmoother(this.smoother);
    const evaluation = evaluateVisionFrame(
      rgba,
      VISION_FRAME_WIDTH,
      VISION_FRAME_HEIGHT,
      this.floorRef,
      this.recentCenterSimilarities
    );
    this.onDebugUpdate?.({
      detected: false,
      hazardType: 'none',
      clearestSide: evaluation.clearestSide,
      reason: 'Floor reference calibrated',
      cameraReady: true,
      evaluation,
      floorRef: this.floorRef,
    });
    return true;
  }

  notifyMotionState(moving: boolean): void {
    this.isMoving = moving;
    if (this.stillTimer) {
      clearTimeout(this.stillTimer);
      this.stillTimer = null;
    }
    if (!moving) {
      this.stillTimer = setTimeout(() => {
        this.stillTimer = null;
        if (!this.isMoving) {
          this.calibrateFloor();
        }
      }, VISION_STILL_RECALIBRATE_MS);
    }
  }

  private analyzeSingleFrame(requestedDirection?: string, applySmoother = true): VisionSafetyReading {
    const rgba = this.grabFrameRgba();
    if (!rgba) {
      const fallback: VisionSafetyReading = {
        detected: false,
        hazardType: 'none',
        clearestSide: 'right',
        reason: 'Camera stream is not active',
        cameraReady: false,
        floorRef: this.floorRef,
      };
      this.onDebugUpdate?.(fallback);
      return fallback;
    }

    if (!this.floorRef && !this.isMoving) {
      this.floorRef = learnFloorReference(rgba, VISION_FRAME_WIDTH, VISION_FRAME_HEIGHT);
    }

    const evaluation = evaluateVisionFrame(
      rgba,
      VISION_FRAME_WIDTH,
      VISION_FRAME_HEIGHT,
      this.floorRef,
      this.recentCenterSimilarities
    );

    this.recentCenterSimilarities.push(evaluation.centerNearSimilarity);
    if (this.recentCenterSimilarities.length > 5) {
      this.recentCenterSimilarities.shift();
    }

    const smoother = applySmoother ? stepHazardSmoother(this.smoother, evaluation) : undefined;
    const detected = applySmoother ? Boolean(smoother?.triggered) : evaluation.hazardDetected;
    const hazardType = applySmoother ? smoother?.hazardType ?? evaluation.hazardType : evaluation.hazardType;
    const dir = (applySmoother ? smoother?.direction : evaluation.direction) ??
      (detected
        ? requestedDirection === 'left' || requestedDirection === 'right'
          ? requestedDirection
          : 'front'
        : undefined);

    const reading: VisionSafetyReading = {
      detected,
      ...(dir ? { direction: dir } : {}),
      ...(detected ? { distance: hazardType === 'cliff' ? 200 : 20 } : {}),
      hazardType,
      clearestSide: evaluation.clearestSide,
      reason: applySmoother ? smoother?.reason ?? evaluation.reason : evaluation.reason,
      cameraReady: true,
      evaluation,
      smoother,
      floorRef: this.floorRef,
    };
    this.onDebugUpdate?.(reading);
    return reading;
  }

  async checkEdge(direction: string): Promise<VisionSafetyReading> {
    // Immediate single-frame safety check (no random simulation)
    return this.analyzeSingleFrame(direction, false);
  }

  startMonitoring(onHazard: (reading: VisionSafetyReading) => void): void {
    this.activeHazardCallback = onHazard;
    resetHazardSmoother(this.smoother);
    if (this.loopTimer) {
      return;
    }
    this.loopTimer = setInterval(() => {
      const reading = this.analyzeSingleFrame('front', true);
      if (reading.smoother?.justTriggered && this.activeHazardCallback) {
        this.activeHazardCallback(reading);
      }
    }, VISION_SAMPLE_INTERVAL_MS);
  }

  stopMonitoring(): void {
    this.activeHazardCallback = null;
    if (this.loopTimer) {
      clearInterval(this.loopTimer);
      this.loopTimer = null;
    }
    resetHazardSmoother(this.smoother);
  }

  dispose(): void {
    this.stopMonitoring();
    if (this.stillTimer) {
      clearTimeout(this.stillTimer);
      this.stillTimer = null;
    }
  }
}