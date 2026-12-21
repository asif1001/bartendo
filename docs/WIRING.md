# Wiring Document — ESP32-S3 × 4 × L298N × 8 Pumps

Validated pin map for the bartender machine. Every pin in this document was
verified against the actual expansion-board rails (left rail: 3V3/RST/4/5/6/7/
15/16/17/18/8/3/46/9/10/11/12/13/14/5VIN/GND, right rail: GND/GND/19/20/21/17/
18/45/0/35/36/37/38/39/40/41/42/1/2/RX/TX/GND/GND).

**Current policy: EN jumper CAPS stay installed on all four L298N boards.**
Only the 16 IN wires are connected. Direction + stop are fully controlled by
the IN pins; speed control (PWM via EN) is a documented, optional later upgrade.

---

## 1. Parts in this build

| Part | Qty | Role |
|---|---|---|
| ESP32-S3 WROOM (N16R8 DevKit) | 1 | Controller / BLE server |
| L298N dual H-bridge | 4 | 2 pump channels each |
| DC pump (peristaltic) | 8 | 1 per liquid |
| 12 V PSU (≥ pump count × stall current, headroom ×2) | 1 | Motor power |
| 18–22 AWG wire, common ground bus | — | Signal + power |
| Jumper caps (pre-installed on ENA/ENB) | 8 | Keep for v1 |

Default ingredient assignment (persisted in firmware config, changeable in app):

| Pump | L298N / Channel | Liquid |
|---|---|---|
| 1 | Driver 1 / Motor A | Rum |
| 2 | Driver 1 / Motor B | Whisky |
| 3 | Driver 2 / Motor A | Vodka |
| 4 | Driver 2 / Motor B | Water |
| 5 | Driver 3 / Motor A | Sprite |
| 6 | Driver 3 / Motor B | Coke |
| 7 | Driver 4 / Motor A | Lemon |
| 8 | Driver 4 / Motor B | Syrup |

---

## 2. Signal wiring — 16 wires (rewired Dec 2026, jumpers on)

IN pins from ESP32 GPIOs to L298N terminals. The ESP32's 3.3 V logic drives
both IN and (when later wired) EN reliably — the L298N's HIGH threshold is
Vih ≈ 2.3 V, well below 3.3 V.

### Driver 1 — Pump 1 (Motor A) & Pump 2 (Motor B)

| Pump | Signal | Wire colour | ESP32 GPIO | L298N terminal |
|---|---|---|---|---|
| 1 | Fwd / Rev A | Orange | **GPIO 18 → IN1** | 1 (IN1) |
| 1 | | Yellow | **GPIO 17 → IN2** | 2 (IN2) |
| 2 | Fwd / Rev B | Green | **GPIO 16 → IN3** | 3 (IN3) |
| 2 | | Blue | **GPIO 15 → IN4** | 4 (IN4) |

Outputs: Out1 = Pump 1 black, Out2 = Pump 1 red · Out3 = Pump 2 black, Out4 = Pump 2 red.

### Driver 2 — Pump 3 (Motor A) & Pump 4 (Motor B)

| Pump | Signal | Wire colour | ESP32 GPIO | L298N terminal |
|---|---|---|---|---|
| 3 | Fwd / Rev A | Orange | **GPIO 11 → IN1** | 1 (IN1) |
| 3 | | Yellow | **GPIO 12 → IN2** | 2 (IN2) |
| 4 | Fwd / Rev B | Green | **GPIO 13 → IN3** | 3 (IN3) |
| 4 | | Blue | **GPIO 14 → IN4** | 4 (IN4) |

Outputs: Out1 = Pump 3 black, Out2 = Pump 3 red · **Out3 = Pump 4 red, Out4 = Pump 4 black** (reversed polarity — see note below).

### Driver 3 — Pump 5 (Motor A) & Pump 6 (Motor B)

| Pump | Signal | Wire colour | ESP32 GPIO | L298N terminal |
|---|---|---|---|---|
| 5 | Fwd / Rev A | Orange | **GPIO 21 → IN1** | 1 (IN1) |
| 5 | | Yellow | **GPIO 10 → IN2** | 2 (IN2) |
| 6 | Fwd / Rev B | Green | **GPIO 9 → IN3** | 3 (IN3) |
| 6 | | Blue | **GPIO 8 → IN4** | 4 (IN4) |

Outputs: Out1 = Pump 5 black, Out2 = Pump 5 red · Out3 = Pump 6 black, Out4 = Pump 6 red.

### Driver 4 — Pump 7 (Motor A) & Pump 8 (Motor B)

| Pump | Signal | Wire colour | ESP32 GPIO | L298N terminal |
|---|---|---|---|---|
| 7 | Fwd / Rev A | Orange | **GPIO 7 → IN1** | 1 (IN1) |
| 7 | | Yellow | **GPIO 6 → IN2** | 2 (IN2) |
| 8 | Fwd / Rev B | Green | **GPIO 5 → IN3** | 3 (IN3) |
| 8 | | Blue | **GPIO 4 → IN4** | 4 (IN4) |

Outputs: Out1 = Pump 7 black, Out2 = Pump 7 red · **Out3 = Pump 8 red, Out4 = Pump 8 black** (reversed polarity — see note below).

> ⚠️ **Channels wired with reversed polarity (pumps 1, 4, 6 and 8):**
> on first test these four ran backwards compared to pumps 2, 3, 5, 7 (Pump 4
> and Pump 8 have red/black swapped at Out3/Out4; Pump 1 and 6 behave the same
> in the driver wiring). This is compensated **in firmware** — their A/B pin
> entries are swapped:
> `PUMP_IN_A = { 17, 16, 11, 14, 21, 8, 7, 4 }`
> `PUMP_IN_B = { 18, 15, 12, 13, 10, 9, 6, 5 }`
> so "Forward" in the app now turns all 8 pumps in the same physical direction.
> No wires need changing. After flashing this build, set every pump's direction
> to **Forward** in Settings → Calibration (any previously saved "Reverse" is no
> longer needed).

> ⚠️ **Never use GPIO 38–42 for motors.** They are the ESP32-S3 JTAG pins
> (MTCK/MTDO/MTDI/MTMS) with internal pull-ups; with the L298N EN jumpers
> installed, a pump on those pins runs by itself at power-on. Also avoid 19/20
> (native USB), 33–37 (octal PSRAM), 0/45/46 (strapping).

> GPIO 17/18 appear on **both** expansion-board rails — they are the same pin
> internally. Use whichever side is physically convenient (one wire only).

### Direction truth table (per channel)

| IN_a | IN_b | Motor |
|---|---|---|
| HIGH | LOW | Forward (dispense) |
| LOW | HIGH | Reverse (purge/prime) |
| LOW | LOW | Stop (coast) — **firmware default** |
| HIGH | HIGH | Stop (brake) — unused |

Reversed pump? Flip it with the per-pump `INVERT` flag in firmware config.
Never swap wires for this.

---

## 3. Power wiring

| From | To | Notes |
|---|---|---|
| 12 V PSU `+V` | All 4 × L298N `+12V` terminals | All four drivers share one supply |
| 12 V PSU `GND` | All 4 × L298N `GND` **and** ESP32 `GND` | **Common ground bus — different grounds is the #1 bring-up failure** |
| L298N `5V-EN` jumper caps | Keep installed | Drivers' logic regulator feeds their own 5 V; ESP32 not involved |
| ESP32 5 V input | Own USB / its rail | Never feed L298N 5 V into the ESP32 (noise + brownouts) |
| Pumps | `OUT1/OUT2` (Motor A) or `OUT3/OUT4` (Motor B) | Match the table's channel per pump |

Cable gauge: PSU → drivers ≥ 20 AWG; signal wires 22–26 AWG fine.
Add 100–470 µF electrolytic across the PSU input at the first driver if the
pump start-up sags the rail visibly.

---

## 4. Pins deliberately NOT used (do not repurpose them)

| GPIO | Reason |
|---|---|
| 0 | SPI CLK / boot mode strapping (BOOT button) — touching it can brick booting |
| 3, 45, 46 | JTAG source / boot strapping pins |
| **38, 39, 40, 41, 42** | **ESP32-S3 JTAG (MTCK/MTDO/MTDI/MTMS) with internal pull-ups — a pump on these runs by itself as soon as the L298N EN jumper is fitted** |
| 35, 36, 37 | Internal octal PSRAM of the N16R8 — exposed on the right rail but **unusable** |
| 19, 20 | Native USB D−/D+ (second USB-C port) |
| RX (43) / TX (44) | UART that the other USB-C interface uses for flashing/monitoring |
| 48 | Onboard WS2812 RGB LED (the status LED of the app) |
| 5VIN rail | Power input only, not an I/O |

### Safe-pin budget (all 8 pumps wired, jumpers on)

| Purpose | GPIOs |
|---|---|
| 16 × IN signals (8 pumps) | 4, 5, 6, 7, 11, 12, 13, 14, 15, 16, 17, 18, 8, 9, 10, 21 |
| Still free | 1, 2 |

---

## 5. Optional upgrade — PWM speed control

**Not possible with the current 8-pump wiring.** All 16 IN signals now occupy every
safe GPIO except 1 and 2, and each PWM channel needs its own EN pin (8 more).
Options if you ever want speed control:

| Option | Description |
|---|---|
| I²C GPIO expander (e.g. PCF8574 / MCP23017) | Add 8 EN lines without touching the IN map |
| 74HC595 shift register | 8 EN lines from 3 GPIOs (no PWM, on/off only) |
| Rewire | Only if you reduce the pump count |

Rules that remain true:
- **Never** route EN to GPIO 38–42 either (same JTAG pull-up problem).
- Pump 8's ENB jumper always stays installed (full speed) regardless of any future plan.
- If EN is ever wired, boot it HIGH (100 %) before touching any IN pin so a reset
  can never leave a pump half-speed mid-pour.

---

## 6. Bring-up checklist (do this in order)

0. ☐ **Remove all 8 EN jumper caps** before the first power-up (nothing can run),
   flash the firmware, and confirm Serial prints the boot banner once (no reboot loop).
1. ☐ Power only: 12 V → drivers; measure ~5 V on each driver's 5 V terminal
   (regulator OK), measure 12 V on each driver's `+12V`.
2. ☐ Common ground: one wire ESP32 `GND` → nearest driver `GND`, and confirm
   0 Ω between *all* driver GNDs and the PSU `GND`.
3. ☐ With EN still removed, measure all 16 IN wires at the drivers: **0 V** at idle.
   Re-add **one** EN jumper, watch that driver's two pumps — they must stay still.
4. ☐ Wire **Driver 1 only** (GPIO 4/5 → IN1/IN2). Flash a test firmware.
5. ☐ In the app (or nRF Connect): `PUMP:ON:1:F` → Pump 1 forward 3 s, stop.
6. ☐ Reversed direction? correction = firmware `INVERT` config, not rewiring.
7. ☐ Repeat steps 3–6 for Drivers 2–4 (per driver, never all at once).
8. ☐ Water test: prime each pump (forward until full tubes), then check
   reverse purge goes back toward the reservoir, not out the nozzle.
8. ☐ Fill in actual measured **ml/s** per pump (one 50 ml cup with a stopwatch)
   → these go into the app's per-ingredient flow calibration.

---

## 7. Troubleshooting quick table

| Symptom | Likely cause |
|---|---|
| Driver LED on, pump never moves | Missing common ground; or IN signal not reaching driver (wrong rail pin) |
| Pump moves with app, moves reversed | Per-pump `INVERT` flag needed — config, not wiring |
| All pumps stop after a few seconds | PSU sagging (add capacitor / higher-current PSU) |
| One channel dead, others fine | Swapped IN wire pair; check the specific rows in §2 |
| A pump runs by itself with the app disconnected | IN wire on GPIO 38–42 (JTAG pull-ups) or a missing common ground — see §4 |
| ESP32 reboots when pumps start | PSU sag / missing common ground — ESP32 must be on its own supply |
| Boot failures after wiring changes | A signal landed on GPIO 0/3/45/46 — re-check against §4 |
