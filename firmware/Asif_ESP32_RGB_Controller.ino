/**
 * Asif_ESP32_RGB_Controller.ino  (v2 — bartender firmware)
 * ========================================================
 * BLE RGB LED + 8-pump peristaltic bar firmware for ESP32-S3 WROOM
 * (onboard WS2812 LED on GPIO 48, 4× L298N drivers on the pins below).
 *
 * Pairs with the ASIF Bartender app. This file is the SINGLE SOURCE OF
 * TRUTH for the BLE protocol; the app mirrors it in
 * src/services/bluetooth/BLEConstants.ts and BLECommands.ts.
 *
 * --------------------------- PROTOCOL (do not change) ----------------------
 *   BLE device name           : Asif_ESP32_RGB
 *   Service UUID              : 12345678-1234-1234-1234-123456789001
 *   Characteristic UUID       : 12345678-1234-1234-1234-123456789002
 *   Characteristic properties : READ | WRITE
 *   Payload type              : UTF-8 text
 *
 *   Commands received by the ESP32:
 *     --- LED (v1, unchanged) ---
 *     ON                     - turn the LED on
 *     OFF                    - turn the LED off
 *     RGB:255,0,0            - set colour (R,G,B each 0-255)
 *     BRIGHTNESS:100         - set brightness 0-100 (percent)
 *     --- pumps / pour (v2) ---
 *     PUMP:CFG:<n>:<NAME>:<rate>  - pump n (1-8): liquid NAME (≤8 chars) and
 *                                   flow rate in ml/s (0.1-100); saved to
 *                                   flash and restored after power loss
 *     PUMP:DIR:<n>:<F|B>     - set + persist the dispensing direction for
 *                              pump n (used by POUR)
 *     PUMP:ON:<n>:<F|B>[:<ms>] - run pump n manually, Forward or Backward
 *                              (stops any other pump first; auto-stop after
 *                              ms, default 120 s when omitted)
 *     PUMP:OFF:<n>           - stop pump n
 *     POUR:<n>:<ms>,<n>:<ms> - synchronized pour; each pump's timer runs
 *                              independently (100-600000 ms), each pump uses
 *                              its configured dispensing direction
 *     POUR:<n>:<ms>:<backMs> - drink pour with anti-drip: afterwards the pump
 *                              runs backwards for backMs (0-10000) to pull
 *                              the liquid up from the outlet. The board
 *                              remembers how far each hose was pulled back
 *                              and adds that time to the next pour that has
 *                              this third field, so no drink comes up short
 *     POUR:ABORT             - stop every pump immediately (LED flashes red)
 *     STATUS                 - state text of LED + pumps + directions
 *     (unknown commands return the text "ERR:UNKNOWN")
 *
 *   READ on the characteristic returns the current state text, e.g.
 *   "ON|RGB:255,0,0|BRIGHTNESS:50|PUMPS:1:RUM@1.5|DIR:1:F,2:F,…|PULL:3000,0,…|POUR:RUNNING"
 *   PULL lists, for pumps 1-8, how many ms each hose is currently pulled back.
 *
 *   Status LED (onboard WS2812 on GPIO 48) — always reflects machine state:
 *     blue blink   = advertising, discoverable, waiting for the app
 *     green solid  = app connected (healthy)
 *     cyan pulse   = pouring right now
 *     red blink    = fault: pour aborted, command rejected, or the phone
 *                    disconnected mid-pour
 * ---------------------------------------------------------------------------
 *
 * Required ArduinoIDE libraries:
 *   - Adafruit NeoPixel        (Library Manager)
 *   - ESP32 BLE Arduino (Bluedroid BLE, ships with the Espressif ESP32 board
 *     package under "ESP32S3 Dev Module" + "ESP32-S3 DevKitC-1" style boards)
 *
 * Board settings: Tools > USB CDC On Boot = Enabled (when programming over
 * native USB), otherwise defaults for ESP32-S3 Dev Module.
 */

#include <Arduino.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <BLE2902.h>
#include <Adafruit_NeoPixel.h>
#include <Preferences.h>
#include <esp_arduino_version.h>
#include <math.h>

// ------------------------------- BLE config ---------------------------------
static const char* DEVICE_NAME = "Asif_ESP32_RGB";
static const char* SERVICE_UUID = "12345678-1234-1234-1234-123456789001";
static const char* CHARACTERISTIC_UUID = "12345678-1234-1234-1234-123456789002";

// ------------------------------- LED config ---------------------------------
static const uint8_t LED_PIN = 48;   // Onboard WS2812 RGB LED on ESP32-S3 DevKit
static const uint8_t LED_COUNT = 1;  // Single onboard addressable LED

// ------------------------------ Pump config ---------------------------------
static const uint8_t PUMP_COUNT = 8;
// L298N direction pins — REWIRED Dec 2026 (docs/WIRING.md §2, EN jumpers kept).
// index 0 = Pump 1 … index 7 = Pump 8 (inA = forward terminal IN1/IN3,
// inB = reverse terminal IN2/IN4).
//   Driver 1: Pump 1 IN1=18 IN2=17 · Pump 2 IN3=16 IN4=15
//   Driver 2: Pump 3 IN1=11 IN2=12 · Pump 4 IN3=13 IN4=14
//   Driver 3: Pump 5 IN1=21 IN2=10 · Pump 6 IN3=9  IN4=8
//   Driver 4: Pump 7 IN1=7  IN2=6  · Pump 8 IN3=5  IN4=4
// Pumps 1, 4, 6 and 8 ran backwards on first flash (wired polarity reversed
// on those channels), so their A/B entries are swapped here — "Forward" in the
// app now moves ALL eight pumps in the same physical direction.
// NOTE: never use GPIO 38–42 (ESP32-S3 JTAG pins with internal pull-ups).
static const uint8_t PUMP_IN_A[PUMP_COUNT] = { 17, 16, 11, 14, 21, 8, 7, 4 };
static const uint8_t PUMP_IN_B[PUMP_COUNT] = { 18, 15, 12, 13, 10, 9, 6, 5 };

// Safety limits (mirrors the app in BLECommands.ts)
static const uint16_t POUR_MIN_MS = 100;
static const uint32_t POUR_MAX_MS = 600000;   // 10 minutes
static const uint32_t MAX_MANUAL_MS = 120000; // manual PUMP:ON auto-stop 2 min
static const uint32_t PULL_BACK_MAX_MS = 10000; // longest anti-drip pull-back
static const uint32_t REVERSE_GAP_MS = 300;   // motor rests before it reverses
static const float ML_PER_SEC_MIN = 0.1f;
static const float ML_PER_SEC_MAX = 100.0f;

// A drink pour runs POUR -> GAP -> BACK; GAP and BACK are the anti-drip step.
enum PumpMode : uint8_t { PUMP_IDLE = 0, PUMP_MANUAL = 1, PUMP_POUR = 2, PUMP_GAP = 3, PUMP_BACK = 4 };

struct PumpState {
  PumpMode mode;
  bool forward;        // true = FWD (IN-A high), false = REV (IN-B high)
  bool dispenseForward; // configured dispensing direction (persisted, default true)
  uint32_t startedAt;  // millis() when the current motion began
  uint32_t endTime;    // millis() stop time (manual gets MAX_MANUAL_MS)
  uint32_t backMs;     // pull-back still to do after the current pour
  uint32_t pulledMs;   // how far the liquid is pulled back from the outlet now
  uint32_t savedPulledMs; // value of pulledMs in flash
  char name[9];        // ≤8 chars + NUL ("" = not configured)
  float mlPerSec;      // calibrated flow (default 1.0 = 60 ml/min)
};

PumpState pumps[PUMP_COUNT];

// Commands arrive on the BLE task while loop() runs the pump timers. This lock
// stops loop() from starting a pull-back just after an abort switched it off.
static SemaphoreHandle_t pumpMutex = nullptr;
struct PumpLock {
  PumpLock() { xSemaphoreTakeRecursive(pumpMutex, portMAX_DELAY); }
  ~PumpLock() { xSemaphoreGiveRecursive(pumpMutex); }
};

// ------------------------- Settings persistence (NVS) -----------------------
// PUMP:CFG values survive power loss: saved to flash on every PUMP:CFG and
// restored in setup(). Preferences is trivially fast for 8 tiny records.
static const char* CFG_NS = "barcfg";   // NVS namespace
static const char* CFG_MAGIC = "magic"; // guard key — bump when layout changes
static const uint8_t CFG_VERSION = 1;

static void savePumpConfig(uint8_t index) {
  Preferences prefs;
  prefs.begin(CFG_NS, false);
  prefs.putUChar(CFG_MAGIC, CFG_VERSION);
  char key[8];
  snprintf(key, sizeof(key), "n%u", index + 1);
  prefs.putString(key, String(pumps[index].name));
  snprintf(key, sizeof(key), "r%u", index + 1);
  prefs.putFloat(key, pumps[index].mlPerSec);
  snprintf(key, sizeof(key), "d%u", index + 1);
  prefs.putBool(key, pumps[index].dispenseForward);
  prefs.end();
}

static void loadPumpConfig() {
  Preferences prefs;
  prefs.begin(CFG_NS, true);
  bool valid = prefs.getUChar(CFG_MAGIC, 0) == CFG_VERSION;
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (!valid) break;
    char key[8];
    snprintf(key, sizeof(key), "n%u", i + 1);
    String name = prefs.getString(key, "");
    if (name.length() > 0) strlcpy(pumps[i].name, name.c_str(), sizeof(pumps[i].name));
    snprintf(key, sizeof(key), "r%u", i + 1);
    float rate = prefs.getFloat(key, -1.0f);
    if (rate >= ML_PER_SEC_MIN && rate <= ML_PER_SEC_MAX) pumps[i].mlPerSec = rate;
    snprintf(key, sizeof(key), "d%u", i + 1);
    pumps[i].dispenseForward = prefs.getBool(key, true);
    snprintf(key, sizeof(key), "b%u", i + 1);
    pumps[i].pulledMs = min(prefs.getUInt(key, 0), PULL_BACK_MAX_MS);
    pumps[i].savedPulledMs = pumps[i].pulledMs;
  }
  prefs.end();
}

/**
 * Remember the pull-back across a power cut. Runs only while every pump rests,
 * and skips tiny timing differences, so repeated pours do not wear the flash.
 */
static void savePulledBack() {
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (pumps[i].mode != PUMP_IDLE) return;
  }
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    const int32_t change = (int32_t)(pumps[i].pulledMs - pumps[i].savedPulledMs);
    if (change > -100 && change < 100) continue;
    Preferences prefs;
    prefs.begin(CFG_NS, false);
    prefs.putUChar(CFG_MAGIC, CFG_VERSION);
    char key[8];
    snprintf(key, sizeof(key), "b%u", i + 1);
    prefs.putUInt(key, pumps[i].pulledMs);
    prefs.end();
    pumps[i].savedPulledMs = pumps[i].pulledMs;
  }
}


// Pour-signal LED tempos
uint32_t pourFinishedAt = 0;    // when the last pour pump ended (green flash)
uint32_t pourAbortedAt = 0;     // when POUR:ABORT happened (red flash)
uint32_t faultUntil = 0;        // millis() until the red fault blink clears

/** Flag a problem: the status LED blinks red for `holdMs`. */
static void setFault(uint32_t holdMs) { faultUntil = millis() + holdMs; }

// ------------------------------- State --------------------------------------
Adafruit_NeoPixel strip(LED_COUNT, LED_PIN, NEO_GRB + NEO_KHZ800);

bool ledOn = true;
uint8_t ledBrightness = 50;          // percent 0-100
uint8_t ledRGB[3] = { 255, 0, 0 };   // stored at full value, scaled by brightness

BLEServer* pServer = nullptr;
BLECharacteristic* pCharacteristic = nullptr;
bool deviceConnected = false;

// ------------------------------ Pump helpers --------------------------------
static void setPumpMotion(uint8_t index, bool forward) {
  digitalWrite(PUMP_IN_A[index], forward ? HIGH : LOW);
  digitalWrite(PUMP_IN_B[index], forward ? LOW  : HIGH);
}

/** Switch a motor off and update how far its liquid sits from the outlet. */
static void haltMotor(uint8_t index) {
  digitalWrite(PUMP_IN_A[index], LOW);
  digitalWrite(PUMP_IN_B[index], LOW);
  PumpState& p = pumps[index];
  const uint32_t ran = millis() - p.startedAt;
  if (p.mode == PUMP_BACK) {
    p.pulledMs = min(p.pulledMs + ran, PULL_BACK_MAX_MS);
  } else if ((p.mode == PUMP_POUR || p.mode == PUMP_MANUAL) && p.forward == p.dispenseForward) {
    p.pulledMs = ran >= p.pulledMs ? 0 : p.pulledMs - ran;
  }
}

static void pumpStop(uint8_t index) {
  haltMotor(index);
  pumps[index].mode = PUMP_IDLE;
  pumps[index].endTime = 0;
  pumps[index].backMs = 0;
}

static void allMotorsOff() {
  for (uint8_t i = 0; i < PUMP_COUNT; i++) pumpStop(i);
}

/** A timed phase ended: go on to the anti-drip step, or stop. */
static void pumpPhaseDone(uint8_t index) {
  PumpState& p = pumps[index];
  if (p.mode == PUMP_POUR && p.backMs > 0) {
    haltMotor(index);
    p.mode = PUMP_GAP;
    p.endTime = millis() + REVERSE_GAP_MS;
  } else if (p.mode == PUMP_GAP) {
    p.mode = PUMP_BACK;
    p.forward = !p.dispenseForward;
    p.startedAt = millis();
    p.endTime = p.startedAt + p.backMs;
    setPumpMotion(index, p.forward);
  } else {
    pumpStop(index);
    Serial.printf("[PUMP] %u stopped (timer)\n", index + 1);
  }
}

static bool pourActive() {
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (pumps[i].mode >= PUMP_POUR) return true;   // includes the pull-back
  }
  return false;
}

// --------------------------- Rendering helper ------------------------------
static void renderLED() {
  uint8_t scaled = ledOn ? map(ledBrightness, 0, 100, 0, 255) : 0;
  strip.setBrightness(scaled);
  strip.setPixelColor(0, strip.Color(ledRGB[0], ledRGB[1], ledRGB[2]));
  strip.show();
}

static void flashColour(uint8_t r, uint8_t g, uint8_t b) {
  strip.setBrightness(200);
  strip.setPixelColor(0, strip.Color(r, g, b));
  strip.show();
}

/**
 * Pumps idled by their timers and draws the STATUS LED.
 * Call from loop() as often as possible (non-blocking).
 *
 *  LED language (onboard WS2812):
 *    blue blink   = advertising — the bar is visible/waiting for the app
 *    green solid  = app connected, everything healthy
 *    cyan pulse   = actively pouring a drink
 *    red blink    = fault (abort, bad command, dropped connection mid-pour)
 */
static void servicePumpsAndLED() {
  // 1. Timer expiry for manual + pour pumps.
  {
    PumpLock lock;
    for (uint8_t i = 0; i < PUMP_COUNT; i++) {
      if (pumps[i].mode != PUMP_IDLE && (int32_t)(millis() - pumps[i].endTime) >= 0) {
        pumpPhaseDone(i);
      }
    }
    savePulledBack();
  }
  const uint32_t now = millis();

  // 2. Status LED — throttle the strip refresh to ~30 Hz.
  static uint32_t lastDraw = 0;
  if (now - lastDraw < 33) return;
  lastDraw = now;

  const bool faultActive = faultUntil != 0 && (int32_t)(faultUntil - now) > 0;

  if (pourActive()) {
    // Cyan breathing pulse while the machine is pouring.
    const float phase = fabsf(sinf((float)now / 300.0f)); // 0..1
    const uint8_t level = (uint8_t)(60 + phase * 160.0f);
    strip.setBrightness(255);
    strip.setPixelColor(0, strip.Color(0, (uint8_t)(level * 0.75f), level));
    strip.show();
  } else if (faultActive) {
    // Red blink, 250 ms on / 250 ms off — something needs attention.
    const bool on = ((now / 250) & 1) == 0;
    strip.setBrightness(on ? 255 : 0);
    strip.setPixelColor(0, strip.Color(255, 0, 0));
    strip.show();
  } else if (pourAbortedAt != 0 && now - pourAbortedAt < 3000) {
    flashColour(255, 0, 0);  // red = pour aborted / emergency stop
  } else if (pourFinishedAt != 0 && now - pourFinishedAt < 3000) {
    flashColour(0, 255, 0);  // green = drink complete
  } else if (deviceConnected) {
    flashColour(0, 255, 0);  // solid green = app connected
  } else {
    // Blue blink, 500 ms on / 500 ms off = discoverable, waiting for the app.
    const bool on = ((now / 500) & 1) == 0;
    strip.setBrightness(on ? 220 : 0);
    strip.setPixelColor(0, strip.Color(0, 80, 255));
    strip.show();
  }
}

static String currentStateText() {
  String s = ledOn ? "ON" : "OFF";
  s += "|RGB:";
  s += String(ledRGB[0]) + "," + String(ledRGB[1]) + "," + String(ledRGB[2]);
  s += "|BRIGHTNESS:";
  s += String(ledBrightness);

  // Pump summary — only configured pumps, compact: n:NAME@rate(:F/B when running)
  String p;
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (pumps[i].name[0] == '\0' && pumps[i].mode == PUMP_IDLE) continue;
    if (p.length() > 0) p += ",";
    p += String(i + 1);
    if (pumps[i].name[0] != '\0') {
      p += ":";
      p += pumps[i].name;
      p += "@";
      p += String(pumps[i].mlPerSec, 1);
    }
    if (pumps[i].mode >= PUMP_POUR) p += ":POUR";
    else if (pumps[i].mode == PUMP_MANUAL) p += pumps[i].forward ? ":F" : ":B";
  }
  if (p.length() > 0) s += "|PUMPS:" + p;

  // Configured dispensing direction per pump: DIR:1:F,2:F,… (always 8 entries)
  s += "|DIR:";
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (i > 0) s += ",";
    s += String(i + 1);
    s += pumps[i].dispenseForward ? ":F" : ":B";
  }

  // Current pull-back per pump in ms (always 8 entries). Its presence also
  // tells the app that this firmware supports the anti-drip step.
  s += "|PULL:";
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    if (i > 0) s += ",";
    s += String((unsigned long)pumps[i].pulledMs);
  }

  if (pourActive()) s += "|POUR:RUNNING";
  else if (pourFinishedAt != 0 && millis() - pourFinishedAt < 3000) s += "|POUR:DONE";
  else if (pourAbortedAt != 0 && millis() - pourAbortedAt < 3000) s += "|POUR:ABORTED";
  return s;
}

// --------------------------- Command executor ------------------------------
static void handleCommand(const String& raw) {
  String cmd = raw;
  cmd.trim();
  cmd.toUpperCase();

  /* ------------------------- v1 LED commands ------------------------- */
  if (cmd == "ON") {
    ledOn = true;
    renderLED();
    Serial.println("[CMD] ON");
    return;
  }
  if (cmd == "OFF") {
    ledOn = false;
    renderLED();
    Serial.println("[CMD] OFF");
    return;
  }
  if (cmd.startsWith("RGB:")) {
    String args = cmd.substring(4);
    int c1 = args.indexOf(',');
    int c2 = args.indexOf(',', c1 + 1);
    if (c1 < 0 || c2 < 0) {
      pCharacteristic->setValue("ERR:BAD_RGB");
      return;
    }
    long r = args.substring(0, c1).toInt();
    long g = args.substring(c1 + 1, c2).toInt();
    long b = args.substring(c2 + 1).toInt();
    if (r < 0 || r > 255 || g < 0 || g > 255 || b < 0 || b > 255) {
      pCharacteristic->setValue("ERR:RANGE");
      return;
    }
    ledRGB[0] = (uint8_t)r;
    ledRGB[1] = (uint8_t)g;
    ledRGB[2] = (uint8_t)b;
    ledOn = true;
    renderLED();
    Serial.printf("[CMD] RGB:%d,%d,%d\n", ledRGB[0], ledRGB[1], ledRGB[2]);
    return;
  }
  if (cmd.startsWith("BRIGHTNESS:")) {
    long value = cmd.substring(11).toInt();
    if (value < 0 || value > 100) {
      pCharacteristic->setValue("ERR:RANGE");
      return;
    }
    ledBrightness = (uint8_t)value;
    ledOn = true;
    renderLED();
    Serial.printf("[CMD] BRIGHTNESS:%d\n", ledBrightness);
    return;
  }

  /* ------------------------- v2 pump commands ------------------------ */
  if (cmd.startsWith("PUMP:CFG:")) {
    // PUMP:CFG:<n>:<NAME>:<rate>
    String rest = cmd.substring(9);
    int sep1 = rest.indexOf(':');
    if (sep1 < 0) { pCharacteristic->setValue("ERR:BAD_PUMP"); return; }
    long n = rest.substring(0, sep1).toInt();
    String rem = rest.substring(sep1 + 1);
    int sep2 = rem.lastIndexOf(':');
    if (n < 1 || n > PUMP_COUNT || sep2 < 1) {
      pCharacteristic->setValue("ERR:BAD_PUMP");
      return;
    }
    String name = rem.substring(0, sep2);
    name = name.substring(0, 8);
    float rate = rem.substring(sep2 + 1).toFloat();
    if (name.length() == 0 || rate < ML_PER_SEC_MIN || rate > ML_PER_SEC_MAX) {
      pCharacteristic->setValue("ERR:RANGE");
      return;
    }
    uint8_t i = n - 1;
    strlcpy(pumps[i].name, name.c_str(), sizeof(pumps[i].name));
    pumps[i].mlPerSec = rate;
    savePumpConfig(i);   // survive power cycles — the bar remembers its setup
    Serial.printf("[CMD] PUMP:%u CFG %s @ %.1f ml/s (saved)\n", n, pumps[i].name, rate);
    return;
  }

  if (cmd.startsWith("PUMP:DIR:")) {
    // PUMP:DIR:<n>:<F|B> — set and persist the dispensing direction.
    String rest = cmd.substring(9);
    int sep = rest.indexOf(':');
    if (sep < 0) { pCharacteristic->setValue("ERR:BAD_PUMP"); return; }
    long n = rest.substring(0, sep).toInt();
    String dir = rest.substring(sep + 1);
    if (n < 1 || n > PUMP_COUNT || (dir != "F" && dir != "B")) {
      pCharacteristic->setValue("ERR:BAD_PUMP");
      return;
    }
    uint8_t i = n - 1;
    if (pumps[i].dispenseForward != (dir == "F")) {
      // Calibration (hose just filled) or Clean Up (hose needs priming after):
      // either way the old pull-back no longer describes this hose.
      if (pumps[i].mode != PUMP_IDLE) pumpStop(i);
      pumps[i].pulledMs = 0;
    }
    pumps[i].dispenseForward = (dir == "F");
    savePumpConfig(i);
    Serial.printf("[CMD] PUMP:%u DIR %s (saved)\n", n, dir.c_str());
    return;
  }

  if (cmd.startsWith("PUMP:ON:")) {
    // PUMP:ON:<n>:<F|B>[:<ms>] — only ONE pump may run at a time.
    // Optional ms makes the run firmware-timed (100..120000) so it still stops
    // if the phone disappears or backgrounds the app.
    String rest = cmd.substring(8);
    int sep = rest.indexOf(':');
    if (sep < 0) { pCharacteristic->setValue("ERR:BAD_PUMP"); return; }
    long n = rest.substring(0, sep).toInt();
    String tail = rest.substring(sep + 1);
    int sep2 = tail.indexOf(':');
    String dir = (sep2 < 0) ? tail : tail.substring(0, sep2);
    if (n < 1 || n > PUMP_COUNT || (dir != "F" && dir != "B")) {
      pCharacteristic->setValue("ERR:BAD_PUMP");
      return;
    }
    uint32_t duration = MAX_MANUAL_MS;
    if (sep2 >= 0) {
      long m = tail.substring(sep2 + 1).toInt();
      if (m < POUR_MIN_MS || m > (long)MAX_MANUAL_MS) {
        pCharacteristic->setValue("ERR:RANGE");
        return;
      }
      duration = (uint32_t)m;
    }
    // Safety: stop every other pump before starting a manual run.
    for (uint8_t k = 0; k < PUMP_COUNT; k++) {
      if (pumps[k].mode != PUMP_IDLE) pumpStop(k);
    }
    uint8_t i = n - 1;
    pumps[i].mode = PUMP_MANUAL;
    pumps[i].forward = (dir == "F");
    pumps[i].startedAt = millis();
    pumps[i].endTime = pumps[i].startedAt + duration;   // firmware-timed auto-stop
    setPumpMotion(i, pumps[i].forward);
    Serial.printf("[CMD] PUMP:%u ON %s (auto-stop %lums)\n", n, dir.c_str(),
                  (unsigned long)duration);
    return;
  }

  if (cmd.startsWith("PUMP:OFF:")) {
    long n = cmd.substring(9).toInt();
    if (n < 1 || n > PUMP_COUNT) {
      pCharacteristic->setValue("ERR:BAD_PUMP");
      return;
    }
    pumpStop(n - 1);
    Serial.printf("[CMD] PUMP:%u OFF\n", n);
    return;
  }

  if (cmd.startsWith("POUR:")) {
    String rest = cmd.substring(5);
    if (rest == "ABORT") {
      allMotorsOff();
      pourAbortedAt = millis();
      pourFinishedAt = 0;
      setFault(5000);   // red blink: the pour did not finish
      Serial.println("[CMD] POUR:ABORT");
      return;
    }

    // POUR:<n>:<ms>[:<backMs>],… — parse fully BEFORE applying anything so a
    // bad token cannot leave some pumps running.
    uint8_t idx[PUMP_COUNT];
    uint32_t ms[PUMP_COUNT];
    int32_t back[PUMP_COUNT];   // -1 = plain run (priming, cleaning, tests)
    uint8_t count = 0;
    int start = 0;
    while (start < (int)rest.length()) {
      int comma = rest.indexOf(',', start);
      String token = (comma < 0) ? rest.substring(start) : rest.substring(start, comma);
      token.trim();
      int colon = token.indexOf(':');
      if (colon < 1) { pCharacteristic->setValue("ERR:BAD_POUR"); return; }
      long n = token.substring(0, colon).toInt();
      String times = token.substring(colon + 1);
      int colon2 = times.indexOf(':');
      long m = (colon2 < 0 ? times : times.substring(0, colon2)).toInt();
      long k = colon2 < 0 ? -1 : times.substring(colon2 + 1).toInt();
      if (k > (long)PULL_BACK_MAX_MS || (colon2 >= 0 && k < 0)) {
        pCharacteristic->setValue("ERR:BAD_POUR");
        return;
      }
      if (n < 1 || n > PUMP_COUNT) { pCharacteristic->setValue("ERR:BAD_POUR"); return; }
      for (uint8_t c = 0; c < count; c++) {
        if (idx[c] == (uint8_t)(n - 1)) { pCharacteristic->setValue("ERR:BAD_POUR"); return; }
      }
      if (m < POUR_MIN_MS || m > POUR_MAX_MS) { pCharacteristic->setValue("ERR:BAD_POUR"); return; }
      idx[count] = n - 1;
      ms[count] = (uint32_t)m;
      back[count] = (int32_t)k;
      count++;
      if (comma < 0) break;
      start = comma + 1;
    }
    if (count == 0) { pCharacteristic->setValue("ERR:BAD_POUR"); return; }

    // Apply simultaneously: one start time, independent end times.
    const uint32_t now = millis();
    for (uint8_t c = 0; c < count; c++) {
      uint8_t i = idx[c];
      if (pumps[i].mode != PUMP_IDLE) pumpStop(i);
      // A drink pour first refills the part of the hose that was pulled back.
      const uint32_t refill = back[c] >= 0 ? pumps[i].pulledMs : 0;
      pumps[i].mode = PUMP_POUR;
      pumps[i].forward = pumps[i].dispenseForward;  // use the configured direction
      pumps[i].startedAt = now;
      pumps[i].endTime = now + refill + ms[c];
      pumps[i].backMs = back[c] > 0 ? (uint32_t)back[c] : 0;
      setPumpMotion(i, pumps[i].forward);
    }
    pourFinishedAt = 0;          // re-arm the green/done signal
    Serial.printf("[CMD] POUR %u pump(s):\n", count);
    for (uint8_t c = 0; c < count; c++) {
      Serial.printf("  pump %u -> %lu ms\n", idx[c] + 1, (unsigned long)ms[c]);
    }
    return;
  }

  if (cmd == "STATUS") {
    pCharacteristic->setValue(currentStateText());
    Serial.println("[CMD] STATUS");
    return;
  }

  Serial.printf("[CMD] UNKNOWN: %s\n", cmd.c_str());
  if (pCharacteristic) {
    pCharacteristic->setValue("ERR:UNKNOWN");
  }
}

// ---------------------------- GATT callbacks -------------------------------
class WriteCallback : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    PumpLock lock;
    String value = String(characteristic->getValue().c_str());
    handleCommand(value);
    // Any rejected command is a problem worth flagging on the status LED.
    String answer = String(characteristic->getValue().c_str());
    if (answer.startsWith("ERR:")) setFault(3000);
    // Reflect the new state so READ always answers with live status.
    characteristic->setValue(currentStateText());
  }
};

class ServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    deviceConnected = true;
    Serial.println("[BLE] Device connected");
  }
  void onDisconnect(BLEServer* server) override {
    PumpLock lock;
    deviceConnected = false;
    // SAFETY: the phone vanished — stop EVERY pump (manual or timed) at once.
    bool wasActive = false;
    for (uint8_t i = 0; i < PUMP_COUNT; i++) {
      if (pumps[i].mode != PUMP_IDLE) wasActive = true;
    }
    if (wasActive) {
      allMotorsOff();
      pourAbortedAt = millis();
      setFault(8000);   // red blink until someone looks at the machine
      Serial.println("[SAFETY] Disconnected while pumps running — all stopped");
    }
    Serial.println("[BLE] Device disconnected - restarting advertising");
    server->getAdvertising()->start();  // allow silent reconnect
  }
};

// -------------------------------- Setup ------------------------------------
void setup() {
  Serial.begin(115200);
  delay(200);
  Serial.println("\n=== Asif ESP32 Bartender (BLE, v2) ===");

  pumpMutex = xSemaphoreCreateRecursiveMutex();

  // Pumps first: pins low so no motor twitches during boot.
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    pinMode(PUMP_IN_A[i], OUTPUT);
    pinMode(PUMP_IN_B[i], OUTPUT);
  }
  allMotorsOff();
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    pumps[i].name[0] = '\0';
    pumps[i].mlPerSec = 1.0f;   // 60 ml/min until calibrated
  }
  loadPumpConfig();             // restore saved pump names + flow rates

  strip.begin();
  strip.clear();
  // Boot flash: blue = "starting up, will advertise in a moment".
  strip.setBrightness(180);
  strip.setPixelColor(0, strip.Color(0, 80, 255));
  strip.show();

#if ESP_ARDUINO_VERSION_MAJOR >= 3
  const bool bleOk = BLEDevice::init(DEVICE_NAME);
#else
  BLEDevice::init(DEVICE_NAME);
  const bool bleOk = true;
#endif
  if (!bleOk) {
    Serial.println("[BLE] FATAL: BLEDevice::init() failed — no radio");
    while (true) {           // red blink forever: the radio never came up
      strip.setBrightness((millis() / 200) & 1 ? 255 : 0);
      strip.setPixelColor(0, strip.Color(255, 0, 0));
      strip.show();
      delay(20);
    }
  }

#ifdef ESP_PWR_LVL_P9
  // Max TX power — helps boards with a weak/absent onboard antenna.
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_ADV, ESP_PWR_LVL_P9);
  esp_ble_tx_power_set(ESP_BLE_PWR_TYPE_DEFAULT, ESP_PWR_LVL_P9);
#endif

  BLEDevice::setMTU(256);

  pServer = BLEDevice::createServer();
  pServer->setCallbacks(new ServerCallbacks());

  BLEService* pService = pServer->createService(SERVICE_UUID);

  pCharacteristic = pService->createCharacteristic(
      CHARACTERISTIC_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_WRITE);
  pCharacteristic->setCallbacks(new WriteCallback());
  pCharacteristic->addDescriptor(new BLE2902());
  pCharacteristic->setValue(currentStateText());

  pService->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setName(DEVICE_NAME);        // explicit: name in adv / scan response
  advertising->setMinInterval(0x20);        // 20 ms — fast discovery
  advertising->setMaxInterval(0x40);        // 40 ms
  advertising->setMinPreferred(0x06);       // helps iPhone pairing resolve the name
  advertising->setMinPreferred(0x12);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
  const bool advStarted = advertising->start();
  Serial.printf("[BLE] advertising start queued: %s\n", advStarted ? "OK" : "FAILED");
#else
  BLEDevice::startAdvertising();
  Serial.println("[BLE] advertising start queued: OK");
#endif

  Serial.println("[BLE] Advertising as Asif_ESP32_RGB");
  Serial.println("[PUMP] 8 pumps idle — waiting for PUMP:CFG / POUR commands");
}

// --------------------------------- Loop ------------------------------------
void loop() {
  // Pump timers + status LED rendering (non-blocking).
  servicePumpsAndLED();

  // Advertising watchdog: if we are not connected but the radio has stopped
  // advertising (GAP failure, stack hiccup), restart it. This is the fix for
  // "device suddenly invisible" symptoms.
  static uint32_t lastAdvCheck = 0;
  if (!deviceConnected && millis() - lastAdvCheck >= 3000) {
    lastAdvCheck = millis();
#if ESP_ARDUINO_VERSION_MAJOR >= 3
    BLEAdvertising* adv = BLEDevice::getAdvertising();
    if (adv != nullptr && !adv->isAdvertising()) {
      Serial.println("[BLE] advertising lost — restarting");
      adv->start();
      setFault(2000);
    }
#endif
  }

  // Heartbeat: serial log, and the BLE stack health for diagnostics.
  static uint32_t last = 0;
  if (millis() - last >= 10000) {
    last = millis();
#if ESP_ARDUINO_VERSION_MAJOR >= 3
    const bool advNow = BLEDevice::getAdvertising()->isAdvertising();
#else
    const bool advNow = true;
#endif
    Serial.printf("[STATE] %s (connected=%d adv=%d)\n", currentStateText().c_str(),
                  deviceConnected, advNow);
  }
  delay(10);
}
