/*
 * Project Cattech — ESP32 + L298N + 4 BO Motors (BLE GATT UART Firmware)
 *
 * Matches the EXACT Web Bluetooth protocol in services/bluetoothRobotService.ts:
 *   - Advertised BLE Name : "HC-05"   (matches { name: 'HC-05' } / { namePrefix: 'HC-' })
 *   - Service UUID        : 0000ffe0-0000-1000-8000-00805f9b34fb
 *   - Characteristic UUID : 0000ffe1-0000-1000-8000-00805f9b34fb (Write, WriteNR, Notify, Read)
 *
 * Commands accepted (newline-terminated UTF-8, lowercase):
 *   forward       -> Both sides forward at MOTOR_SPEED_PWM (~76%)
 *   left          -> Pivot/curve left (left slow/stop, right forward)
 *   right         -> Pivot/curve right (left forward, right slow/stop)
 *   rotate_left   -> Spin in place counter-clockwise at TURN_SPEED_PWM (~75%)
 *   rotate_right  -> Spin in place clockwise at TURN_SPEED_PWM (~75%)
 *   stop          -> Stop all motors immediately
 *
 * Explicitly disallowed / ignored (handled on the phone side):
 *   backward      -> Blocked (app turns ~180 deg, checks camera, drives forward)
 *   avoidance_on  -> Ignored (ultrasonic avoidance removed)
 *   avoidance_off -> Ignored (ultrasonic avoidance removed)
 *
 * Responses sent back via BLE Notify (and USB Serial):
 *   OK:<direction>\n      -> Confirmed command ("forward", "left", "right", "rotate_left", "rotate_right", "stop")
 *   CRITICAL:<reason>\n   -> Reserved fault/watchdog alert (app stops UI motion state)
 *   STUCK:<reason>\n      -> Reserved stall alert (app stops UI motion state)
 *
 * Extra USB Serial Monitor helpers (115200 baud, line ending: Newline):
 *   bench on      -> Force ENA/ENB PWM output = 0 while still logging pin states & replying OK:
 *   bench off     -> Enable real PWM output on ENA/ENB (for multimeter or battery driving)
 *   status        -> Print current mode, BLE connection state, command, pin states, and PWM
 *   test_critical -> Emit CRITICAL:manual_test over BLE to verify app fault handling
 *   test_stuck    -> Emit STUCK:manual_test over BLE to verify app stall handling
 *   help          -> Print command list
 *
 * Wiring (L298N + 4 BO Motors + ESP32):
 *   ENA -> GPIO25 (D25)  [jumper REMOVED]
 *   IN1 -> GPIO26 (D26)
 *   IN2 -> GPIO27 (D27)
 *   IN3 -> GPIO32 (D32)
 *   IN4 -> GPIO33 (D33)
 *   ENB -> GPIO23 (D23)  [jumper REMOVED]
 *   OUT1/OUT2 -> Left side 2 BO motors (parallel)
 *   OUT3/OUT4 -> Right side 2 BO motors (parallel)
 *   12V -> Battery +     [DISCONNECT during USB-only bench testing]
 *   5V  -> ESP32 VIN     [DISCONNECT during USB-only bench testing to avoid back-powering USB]
 *   GND -> Common GND (ESP32 GND + L298N GND + Battery -)
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <esp_arduino_version.h>

// ── Pin Definitions ──────────────────────────────────────────────────────────
static constexpr uint8_t PIN_ENA = 25; // Left PWM  (D25)
static constexpr uint8_t PIN_IN1 = 26; // Left dir A (D26)
static constexpr uint8_t PIN_IN2 = 27; // Left dir B (D27)
static constexpr uint8_t PIN_IN3 = 32; // Right dir A (D32)
static constexpr uint8_t PIN_IN4 = 33; // Right dir B (D33)
static constexpr uint8_t PIN_ENB = 23; // Right PWM (D23)

// Set true if a wheel pair spins backward when commanded "forward"
static constexpr bool INVERT_LEFT_MOTORS  = false;
static constexpr bool INVERT_RIGHT_MOTORS = false;

// ── PWM Configuration (70-85% duty for safe, responsive BO motors) ───────────
static constexpr uint32_t PWM_FREQ_HZ    = 1000;
static constexpr uint8_t  PWM_RES_BITS   = 8;     // 0..255
static constexpr uint8_t  PWM_CH_LEFT    = 0;     // Used on ESP32 Core 2.x
static constexpr uint8_t  PWM_CH_RIGHT   = 1;     // Used on ESP32 Core 2.x
static constexpr uint8_t  MOTOR_SPEED_PWM = 195;  // ~76% of 255
static constexpr uint8_t  TURN_SPEED_PWM  = 190;  // ~75% of 255
static constexpr uint8_t  PIVOT_INNER_PWM = 65;   // Gentle curve on left/right

// Failsafe: if a BLE client stops updating or disconnects while moving, auto-stop
static constexpr unsigned long MOVE_WATCHDOG_MS = 5000;

// Start in normal output mode (false) so battery-powered drives work immediately on boot.
// During USB-only bench testing, disconnect Battery + (and 5V->VIN) and optionally type "bench on".
static bool gBenchMode = false;

// ── BLE GATT UUIDs (must match services/bluetoothRobotService.ts) ────────────
static constexpr const char* BLE_DEVICE_NAME = "HC-05";
static constexpr const char* SERVICE_UUID    = "0000ffe0-0000-1000-8000-00805f9b34fb";
static constexpr const char* CHAR_UUID       = "0000ffe1-0000-1000-8000-00805f9b34fb";

static BLEServer*         gServer = nullptr;
static BLECharacteristic* gChar   = nullptr;
static volatile bool      gBleConnected = false;
static bool               gPrevBleConnected = false;

// Tracked motor state for USB Serial diagnostics
static String gCurrentAction = "stop";
static int gIn1 = LOW, gIn2 = LOW, gIn3 = LOW, gIn4 = LOW;
static uint8_t gPwmLeft = 0, gPwmRight = 0;
static unsigned long gLastMoveCmdAt = 0;

// Line buffers (thread-safe queue via simple flag for BLE callback -> loop())
static portMUX_TYPE gBleMux = portMUX_INITIALIZER_UNLOCKED;
static String gBleRxBuffer = "";
static String gPendingBleCmd = "";
static bool   gHasPendingBleCmd = false;
static String gSerialRxBuffer = "";

// ── PWM Helpers (supports both ESP32 Arduino Core 2.x and 3.x) ───────────────
static void initPwmPins() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  ledcAttach(PIN_ENA, PWM_FREQ_HZ, PWM_RES_BITS);
  ledcAttach(PIN_ENB, PWM_FREQ_HZ, PWM_RES_BITS);
#else
  ledcSetup(PWM_CH_LEFT, PWM_FREQ_HZ, PWM_RES_BITS);
  ledcAttachPin(PIN_ENA, PWM_CH_LEFT);
  ledcSetup(PWM_CH_RIGHT, PWM_FREQ_HZ, PWM_RES_BITS);
  ledcAttachPin(PIN_ENB, PWM_CH_RIGHT);
#endif
}

static void writeLeftPwm(uint8_t duty) {
  const uint8_t applied = gBenchMode ? 0 : duty;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  ledcWrite(PIN_ENA, applied);
#else
  ledcWrite(PWM_CH_LEFT, applied);
#endif
}

static void writeRightPwm(uint8_t duty) {
  const uint8_t applied = gBenchMode ? 0 : duty;
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  ledcWrite(PIN_ENB, applied);
#else
  ledcWrite(PWM_CH_RIGHT, applied);
#endif
}

// ── BLE Response Helper ──────────────────────────────────────────────────────
static void sendReply(const String& line) {
  Serial.println("[TX] " + line);
  if (gBleConnected && gChar != nullptr) {
    String payload = line + "\n";
    gChar->setValue(reinterpret_cast<const uint8_t*>(payload.c_str()), payload.length());
    gChar->notify();
  }
}

// ── L298N Motor Control ──────────────────────────────────────────────────────
// dir: +1 forward, -1 reverse, 0 stop/coast
static void setLeftMotor(int dir, uint8_t pwm) {
  int effectiveDir = INVERT_LEFT_MOTORS ? -dir : dir;
  if (effectiveDir > 0) {
    gIn1 = HIGH; gIn2 = LOW;  gPwmLeft = pwm;
  } else if (effectiveDir < 0) {
    gIn1 = LOW;  gIn2 = HIGH; gPwmLeft = pwm;
  } else {
    gIn1 = LOW;  gIn2 = LOW;  gPwmLeft = 0;
  }
  digitalWrite(PIN_IN1, gIn1);
  digitalWrite(PIN_IN2, gIn2);
  writeLeftPwm(gPwmLeft);
}

static void setRightMotor(int dir, uint8_t pwm) {
  int effectiveDir = INVERT_RIGHT_MOTORS ? -dir : dir;
  if (effectiveDir > 0) {
    gIn3 = HIGH; gIn4 = LOW;  gPwmRight = pwm;
  } else if (effectiveDir < 0) {
    gIn3 = LOW;  gIn4 = HIGH; gPwmRight = pwm;
  } else {
    gIn3 = LOW;  gIn4 = LOW;  gPwmRight = 0;
  }
  digitalWrite(PIN_IN3, gIn3);
  digitalWrite(PIN_IN4, gIn4);
  writeRightPwm(gPwmRight);
}

static void printStatus() {
  Serial.printf(
    "[STATUS] ble=%s mode=%s action=%s | IN1=%d IN2=%d ENA_pwm=%u (applied:%u) | IN3=%d IN4=%d ENB_pwm=%u (applied:%u)\n",
    gBleConnected ? "CONNECTED" : "ADVERTISING",
    gBenchMode ? "BENCH_LOGIC_ONLY" : "DRIVE",
    gCurrentAction.c_str(),
    gIn1, gIn2, gPwmLeft, gBenchMode ? 0 : gPwmLeft,
    gIn3, gIn4, gPwmRight, gBenchMode ? 0 : gPwmRight
  );
}

static void stopMotors() {
  gCurrentAction = "stop";
  setLeftMotor(0, 0);
  setRightMotor(0, 0);
}

static void handleCommand(String raw, bool fromSerial) {
  raw.trim();
  raw.toLowerCase();
  if (raw.isEmpty()) return;

  Serial.printf("[RX:%s] %s\n", fromSerial ? "USB" : "BLE", raw.c_str());

  // ── USB Serial diagnostic commands ──
  if (fromSerial) {
    if (raw == "bench on") {
      gBenchMode = true;
      writeLeftPwm(gPwmLeft);
      writeRightPwm(gPwmRight);
      Serial.println("[MODE] BENCH mode ON (ENA/ENB forced to 0; logic/pin logs active)");
      printStatus();
      return;
    }
    if (raw == "bench off") {
      gBenchMode = false;
      writeLeftPwm(gPwmLeft);
      writeRightPwm(gPwmRight);
      Serial.println("[MODE] BENCH mode OFF (real PWM enabled on GPIO25/GPIO23)");
      printStatus();
      return;
    }
    if (raw == "status") {
      printStatus();
      return;
    }
    if (raw == "test_critical") {
      stopMotors();
      sendReply("CRITICAL:manual_test");
      return;
    }
    if (raw == "test_stuck") {
      stopMotors();
      sendReply("STUCK:manual_test");
      return;
    }
    if (raw == "help") {
      Serial.println("Commands: forward | left | right | rotate_left | rotate_right | stop");
      Serial.println("Bench helpers: bench on | bench off | status | test_critical | test_stuck | help");
      return;
    }
  }

  // ── Blocked legacy / unsafe commands ──
  if (raw == "backward") {
    Serial.println("[SAFETY] Raw 'backward' ignored (app must turn around and drive forward).");
    stopMotors();
    sendReply("OK:stop");
    return;
  }
  if (raw == "avoidance_on" || raw == "avoidance_off") {
    Serial.println("[INFO] Ultrasonic avoidance command ignored (camera safety runs in app).");
    return;
  }

  // ── Active protocol commands ──
  if (raw == "forward") {
    gCurrentAction = "forward";
    gLastMoveCmdAt = millis();
    setLeftMotor(1, MOTOR_SPEED_PWM);
    setRightMotor(1, MOTOR_SPEED_PWM);
    sendReply("OK:forward");
    printStatus();
  } else if (raw == "left") {
    gCurrentAction = "left";
    gLastMoveCmdAt = millis();
    setLeftMotor(1, PIVOT_INNER_PWM);
    setRightMotor(1, MOTOR_SPEED_PWM);
    sendReply("OK:left");
    printStatus();
  } else if (raw == "right") {
    gCurrentAction = "right";
    gLastMoveCmdAt = millis();
    setLeftMotor(1, MOTOR_SPEED_PWM);
    setRightMotor(1, PIVOT_INNER_PWM);
    sendReply("OK:right");
    printStatus();
  } else if (raw == "rotate_left") {
    gCurrentAction = "rotate_left";
    gLastMoveCmdAt = millis();
    setLeftMotor(-1, TURN_SPEED_PWM);
    setRightMotor(1, TURN_SPEED_PWM);
    sendReply("OK:rotate_left");
    printStatus();
  } else if (raw == "rotate_right") {
    gCurrentAction = "rotate_right";
    gLastMoveCmdAt = millis();
    setLeftMotor(1, TURN_SPEED_PWM);
    setRightMotor(-1, TURN_SPEED_PWM);
    sendReply("OK:rotate_right");
    printStatus();
  } else if (raw == "stop") {
    stopMotors();
    sendReply("OK:stop");
    printStatus();
  } else {
    Serial.println("[WARN] Unknown command ignored: " + raw);
  }
}

// ── BLE Callbacks ────────────────────────────────────────────────────────────
class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer*) override {
    gBleConnected = true;
  }
  void onDisconnect(BLEServer*) override {
    gBleConnected = false;
  }
};

class CommandCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* pChar) override {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
    String chunk = pChar->getValue();
#else
    std::string rawVal = pChar->getValue();
    String chunk(rawVal.c_str());
#endif
    if (chunk.isEmpty()) return;

    portENTER_CRITICAL(&gBleMux);
    for (size_t i = 0; i < chunk.length(); i++) {
      char c = chunk[i];
      if (c == '\r') continue;
      if (c == '\n') {
        if (!gBleRxBuffer.isEmpty()) {
          gPendingBleCmd = gBleRxBuffer;
          gHasPendingBleCmd = true;
          gBleRxBuffer = "";
        }
      } else if (gBleRxBuffer.length() < 64) {
        gBleRxBuffer += c;
      }
    }
    portEXIT_CRITICAL(&gBleMux);
  }
};

// ── Arduino Lifecycle ────────────────────────────────────────────────────────
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println();
  Serial.println("=== Cattech ESP32 L298N BLE Controller ===");
  Serial.println("BLE name: HC-05 | Service: 0xFFE0 | Char: 0xFFE1");

  pinMode(PIN_IN1, OUTPUT);
  pinMode(PIN_IN2, OUTPUT);
  pinMode(PIN_IN3, OUTPUT);
  pinMode(PIN_IN4, OUTPUT);
  initPwmPins();
  stopMotors();

  BLEDevice::init(BLE_DEVICE_NAME);
  gServer = BLEDevice::createServer();
  gServer->setCallbacks(new ServerCallbacks());

  BLEService* service = gServer->createService(SERVICE_UUID);
  gChar = service->createCharacteristic(
    CHAR_UUID,
    BLECharacteristic::PROPERTY_READ |
    BLECharacteristic::PROPERTY_WRITE |
    BLECharacteristic::PROPERTY_WRITE_NR |
    BLECharacteristic::PROPERTY_NOTIFY
  );
  gChar->addDescriptor(new BLE2902());
  gChar->setCallbacks(new CommandCallbacks());
  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();

  Serial.println("Ready! Type 'help' in Serial Monitor for bench commands.");
  printStatus();
}

void loop() {
  // Handle BLE connect / disconnect transitions cleanly
  if (gBleConnected && !gPrevBleConnected) {
    gPrevBleConnected = true;
    Serial.println("[BLE] Client connected");
    sendReply("OK:stop");
  } else if (!gBleConnected && gPrevBleConnected) {
    gPrevBleConnected = false;
    stopMotors();
    Serial.println("[BLE] Client disconnected — motors stopped, restarting advertising");
    delay(200);
    BLEDevice::startAdvertising();
  }

  // Drain pending BLE command outside the callback context
  String cmdToRun;
  bool shouldRun = false;
  portENTER_CRITICAL(&gBleMux);
  if (gHasPendingBleCmd) {
    cmdToRun = gPendingBleCmd;
    gHasPendingBleCmd = false;
    shouldRun = true;
  }
  portEXIT_CRITICAL(&gBleMux);

  if (shouldRun) {
    handleCommand(cmdToRun, false);
  }

  // Drain USB Serial commands for bench testing
  while (Serial.available() > 0) {
    char c = static_cast<char>(Serial.read());
    if (c == '\r') continue;
    if (c == '\n') {
      if (!gSerialRxBuffer.isEmpty()) {
        handleCommand(gSerialRxBuffer, true);
        gSerialRxBuffer = "";
      }
    } else if (gSerialRxBuffer.length() < 64) {
      gSerialRxBuffer += c;
    }
  }

  // Safety watchdog: stop motors if moving longer than MOVE_WATCHDOG_MS without refresh
  if (gCurrentAction != "stop" && (millis() - gLastMoveCmdAt > MOVE_WATCHDOG_MS)) {
    Serial.println("[WATCHDOG] No new command — stopping motors.");
    stopMotors();
    sendReply("CRITICAL:watchdog_timeout");
  }

  delay(10);
}
