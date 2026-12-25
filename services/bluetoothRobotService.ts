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

  constructor(
    onMovementChange?: (direction: string, isMoving: boolean) => void
  ) {
    this.onMovementChange = onMovementChange;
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
    // Handle critical/stuck situations
    else if (response.startsWith('CRITICAL:') || response.startsWith('STUCK:')) {
      console.warn(`[BluetoothRobot] ${response}`);
      if (this.onMovementChange) {
        this.onMovementChange('stop', false);
      }
    }
  }

  async sendCommand(direction: string): Promise<boolean> {
    const normalized = direction.trim().toLowerCase();
    // Never send raw backward or removed ultrasonic avoidance commands over Bluetooth.
    if (
      normalized === 'backward' ||
      normalized === 'avoidance_on' ||
      normalized === 'avoidance_off'
    ) {
      console.warn(`[BluetoothRobot] Blocked disallowed command: ${direction}`);
      return false;
    }

    if (!this.isConnected || !this.characteristic) {
      console.error('[BluetoothRobot] Not connected');
      return false;
    }

    try {
      console.log('[BluetoothRobot] Sending:', normalized);
      
      const encoder = new TextEncoder();
      const data = encoder.encode(normalized + '\n');
      await this.characteristic.writeValue(data);
      
      if (this.onMovementChange && normalized !== 'stop') {
        this.onMovementChange(normalized, true);
      }
      
      return true;

    } catch (error) {
      console.error('[BluetoothRobot] Send failed:', error);
      return false;
    }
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