export interface EdgeSensorData {
  detected: boolean;
  direction?: 'front' | 'back' | 'left' | 'right';
  distance?: number;
}

export class EdgeDetectionService {
  private isSimulated: boolean = true;
  
  // Distance thresholds
  private readonly OBSTACLE_NEAR = 30; // <30cm = obstacle
  private readonly GROUND_DISTANCE_MIN = 10; // Normal ground = 10-30cm
  private readonly GROUND_DISTANCE_MAX = 30;
  private readonly EDGE_THRESHOLD = 100; // >100cm = edge/cliff
  
  constructor(isSimulated: boolean = true) {
    this.isSimulated = isSimulated;
  }
  
  async checkEdge(direction: string): Promise<EdgeSensorData> {
    if (this.isSimulated) {
      return this.simulateEdgeCheck(direction);
    } else {
      return this.checkRealSensors(direction);
    }
  }
  
  private simulateEdgeCheck(direction: string): EdgeSensorData {
    // 15% chance of edge for testing
    const edgeDetected = Math.random() < 0.15;
    
    if (edgeDetected) {
      console.log(`[EdgeDetection] SIMULATED EDGE DETECTED in ${direction}!`);
      return {
        detected: true,
        direction: direction as any,
        distance: 200 // Large distance = no ground
      };
    }
    
    return {
      detected: false,
      distance: 20 // Normal ground distance
    };
  }
  
  private async checkRealSensors(direction: string): Promise<EdgeSensorData> {
    // Get distance reading from your existing obstacle detection sensors
    // Replace this with your actual sensor reading code
    const distance = await this.getSensorReading(direction);
    
    console.log(`[EdgeDetection] ${direction}: Distance = ${distance}cm`);
    
    // Edge detection logic: if distance > EDGE_THRESHOLD or timeout, it's an edge
    if (distance === -1 || distance > this.EDGE_THRESHOLD) {
      console.log(`[EdgeDetection] 🚨 EDGE DETECTED in ${direction}!`);
      return {
        detected: true,
        direction: direction as any,
        distance: distance
      };
    }
    
    // Ground detected (safe)
    return {
      detected: false,
      distance: distance
    };
  }
  
  private async getSensorReading(direction: string): Promise<number> {
    // TODO: Replace with your actual ultrasonic sensor reading code
    // Examples:
    // - If using obstacle detection service: return await obstacleService.getDistance(direction)
    // - If using GPIO: return await this.readUltrasonic(triggerPin, echoPin)
    // - If using serial: return await this.queryArduino(direction)
    
    return 20; // Placeholder - safe ground distance
  }
}