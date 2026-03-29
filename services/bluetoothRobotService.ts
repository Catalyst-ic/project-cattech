declare global {
  interface Navigator {
    bluetooth: {
      requestDevice(options?: RequestDeviceOptions): Promise<BluetoothDevice>;
    };
  }

  interface BluetoothDevice {
    id: string;
    name?: string;
    gatt?: BluetoothRemoteGATTServer;
  }

  interface BluetoothRemoteGATTServer {
    connected: boolean;
    connect(): Promise<BluetoothRemoteGATTServer>;
    disconnect(): void;
    getPrimaryService(service: string | number): Promise<BluetoothRemoteGATTService>;
  }

  interface BluetoothRemoteGATTService {
    getCharacteristic(characteristic: string | number): Promise<BluetoothRemoteGATTCharacteristic>;
  }

  interface BluetoothRemoteGATTCharacteristic extends EventTarget {
    value?: DataView;
    startNotifications(): Promise<BluetoothRemoteGATTCharacteristic>;
    writeValue(value: BufferSource): Promise<void>;
  }

  interface RequestDeviceOptions {
    filters?: Array<{ name?: string; namePrefix?: string }>;
    optionalServices?: string[];
    acceptAllDevices?: boolean;
  }
}

export class BluetoothRobotService {
  private device: BluetoothDevice | null = null;
  private characteristic: BluetoothRemoteGATTCharacteristic | null = null;
  private isConnected: boolean = false;
  private onMovementChange?: (direction: string, isMoving: boolean) => void;
  private onObstacleDetected?: (direction: string, distance: number) => void;
  private onObstacleAvoided?: (newDirection: string) => void;

  constructor(
    onMovementChange?: (direction: string, isMoving: boolean) => void,
    onObstacleDetected?: (direction: string, distance: number) => void,
    onObstacleAvoided?: (newDirection: string) => void
  ) {
    this.onMovementChange = onMovementChange;
    this.onObstacleDetected = onObstacleDetected;
    this.onObstacleAvoided = onObstacleAvoided;
  }

  async connect(): Promise<boolean> {
    try {
      console.log('[BluetoothRobot] Requesting device...');
      
      this.device = await navigator.bluetooth.requestDevice({
        filters: [
          { name: 'HC-05' },
          { namePrefix: 'HC-' }
        ],
        optionalServices: ['0000ffe0-0000-1000-8000-00805f9b34fb']
      });

      console.log('[BluetoothRobot] Connecting to GATT...');
      const server = await this.device.gatt!.connect();
      
      const service = await server.getPrimaryService('0000ffe0-0000-1000-8000-00805f9b34fb');
      this.characteristic = await service.getCharacteristic('0000ffe1-0000-1000-8000-00805f9b34fb');
      
      await this.characteristic.startNotifications();
      this.characteristic.addEventListener('characteristicvaluechanged', (event: any) => {
        const value = new TextDecoder().decode(event.target.value);
        console.log('[BluetoothRobot] Response:', value);
        this.handleRobotResponse(value);
      });

      this.isConnected = true;
      console.log('[BluetoothRobot] ✓ Connected!');
      return true;

    } catch (error) {
      console.error('[BluetoothRobot] Connection failed:', error);
      this.isConnected = false;
      return false;
    }
  }

  private handleRobotResponse(response: string) {
    // Handle normal movement confirmations
    if (response.startsWith('OK:')) {
      const direction = response.split(':')[1].trim();
      if (this.onMovementChange) {
        this.onMovementChange(direction, direction !== 'stop');
      }
    }
    // Handle obstacle detection
    else if (response.startsWith('OBSTACLE:')) {
      const parts = response.split(':');
      const direction = parts[1];
      const distance = parseInt(parts[2]);
      console.log(`[BluetoothRobot] Obstacle detected: ${direction} at ${distance}cm`);
      if (this.onObstacleDetected) {
        this.onObstacleDetected(direction, distance);
      }
    }
    // Handle avoidance maneuver
    else if (response.startsWith('AVOIDING:')) {
      const newDirection = response.split(':')[1].trim();
      console.log(`[BluetoothRobot] Avoiding obstacle, new direction: ${newDirection}`);
      if (this.onObstacleAvoided) {
        this.onObstacleAvoided(newDirection);
      }
    }
    // Handle critical/stuck situations
    else if (response.startsWith('CRITICAL:') || response.startsWith('STUCK:')) {
      console.warn(`[BluetoothRobot] ${response}`);
      if (this.onMovementChange) {
        this.onMovementChange('stop', false);
      }
    }
  }

  async sendCommand(direction: string): Promise<boolean> {
    if (!this.isConnected || !this.characteristic) {
      console.error('[BluetoothRobot] Not connected');
      return false;
    }

    try {
      console.log('[BluetoothRobot] Sending:', direction);
      
      const encoder = new TextEncoder();
      const data = encoder.encode(direction + '\n');
      await this.characteristic.writeValue(data);
      
      if (this.onMovementChange && direction !== 'stop') {
        this.onMovementChange(direction, true);
      }
      
      return true;

    } catch (error) {
      console.error('[BluetoothRobot] Send failed:', error);
      return false;
    }
  }

  async toggleAvoidance(enabled: boolean): Promise<boolean> {
    const command = enabled ? 'avoidance_on' : 'avoidance_off';
    return this.sendCommand(command);
  }

  disconnect() {
    if (this.device?.gatt?.connected) {
      this.device.gatt.disconnect();
    }
    this.isConnected = false;
    this.device = null;
    this.characteristic = null;
    console.log('[BluetoothRobot] Disconnected');
  }

  getConnectionStatus(): boolean {
    return this.isConnected;
  }
}