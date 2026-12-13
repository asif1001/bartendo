# Bartendo — Stage 1: Pump Setup

Bluetooth (BLE) **pump calibration, direction configuration and testing console**
for the ESP32‑S3 bartender machine (8 peristaltic pumps on 4 × L298N drivers).

> **Scope:** Stage 1 only. The app contains exactly one screen — *Settings* —
> with three sections: **Pump calibration**, **Pump direction** and **Pump
> testing**. There are no drinks, recipes, inventory or dispensing workflows yet.
> Stage 2 starts only after all eight pumps are calibrated, configured and tested.

| Layer | Choice |
|---|---|
| UI | React 19 + TypeScript + Tailwind CSS v4 (mobile-first, dark "bar gold" theme) |
| Build | Vite 7 + `vite-plugin-pwa` (installable, offline shell) |
| BLE (web) | Web Bluetooth (`navigator.bluetooth`) |
| BLE (native shells) | Capacitor 8 + `@capacitor-community/bluetooth-le` |
| Firmware | ESP32‑S3 BLE (Bluedroid) + Preferences (NVS) + Adafruit NeoPixel |

---

## What Stage 1 does

### 1. Pump calibration (per pump, 1–8)
- Choose **Pump 1…8**.
- **Start calibration** runs that pump for **exactly 60 s**; the firmware timer
  stops it even if the app freezes.
- Live countdown + pump status while it runs.
- Enter the measured volume in **ml** → the app computes **ml/s** and **ml/min**,
  saves it for that pump and pushes it to the ESP32's flash.
- Recalibrate any pump at any time by selecting it and running again.

### 2. Direction configuration (per pump)
- Choose the pump, press **Forward test** or **Reverse test** (3 s each) and watch
  which way the liquid moves.
- Save **Forward** or **Reverse** as the dispensing direction for that pump.
- The saved direction is persisted in the ESP32's NVS and used by every future
  timed run (`POUR`).

### 3. Pump testing
- Each pump row shows: number, calibration status, flow rate (ml/min), saved
  direction, a live status dot and a **Start/Stop 5 s test** button.
- **Test all pumps** runs 1 → 8 sequentially, 5 s each with a 2 s gap.

### Safety
- Only **one pump** can run at a time (enforced in the UI *and* the firmware —
  `PUMP:ON` stops any other pump first).
- **Emergency Stop** sends `POUR:ABORT` and halts everything immediately.
- **BLE disconnect stops every pump instantly** in firmware (manual or timed).
- Manual runs are hard-capped at 120 s; timed runs at 600 s.

### Persistence
- Phone/browser: calibration + direction in `localStorage`.
- ESP32: same values in NVS (`Preferences`, namespace `barcfg`) via
  `PUMP:CFG` / `PUMP:DIR`, restored on boot.
- On every connection the app re-sends the saved configuration, so both sides
  always agree. Everything survives app restarts and power cycles.

---

## Hardware

ESP32‑S3 (WROOM DevKit) → 4 × L298N → 8 peristaltic pumps, **EN jumper caps
installed** (direction/stop via IN pins only).

| Pump | IN A (forward) | IN B (reverse) |
|---|---|---|
| 1 | GPIO 4 | GPIO 5 |
| 2 | GPIO 6 | GPIO 7 |
| 3 | GPIO 15 | GPIO 16 |
| 4 | GPIO 17 | GPIO 18 |
| 5 | GPIO 13 | GPIO 14 |
| 6 | GPIO 12 | GPIO 11 |
| 7 | GPIO 8 | GPIO 9 |
| 8 | GPIO 10 | GPIO 21 |

⚠️ **Never** use GPIO **38–42** (ESP32‑S3 JTAG pins with internal pull-ups — a
pump wired there runs by itself as soon as the EN jumper is fitted), nor 0, 3,
45, 46 (strapping), 19/20 (USB), 33–37 (PSRAM), 43/44 (UART).

Power: 12 V to the drivers, **common ground** with the ESP32, ESP32 on its own
USB supply. Full wiring/power details: [`docs/WIRING.md`](docs/WIRING.md).

---

## Firmware

```bash
# Arduino IDE
# Board: ESP32S3 Dev Module · USB CDC On Boot: Enabled
# Libraries: Adafruit NeoPixel (Library Manager)
#            esp32 by Espressif Systems (Boards Manager, v3.x — ships the BLE library)
# Open: firmware/Asif_ESP32_RGB_Controller.ino → Upload
```

Serial monitor @ **115200**:

```
=== Asif ESP32 Bartender (BLE, v2) ===
[BLE] advertising start queued: OK
[BLE] Advertising as Asif_ESP32_RGB
[STATE] ON|RGB:255,0,0|BRIGHTNESS:50|DIR:1:F,2:F,… (connected=0 adv=1)
```

Status LED (GPIO 48): **blue blink** = advertising · **green** = connected ·
**cyan pulse** = pump running · **red blink** = fault (abort / rejected command /
connection lost).

Protocol contract: [`docs/BLE_PROTOCOL.md`](docs/BLE_PROTOCOL.md).

---

## Using the app

1. **Connect** — Device panel → **Scan** → `Asif_ESP32_RGB`.
   *iPhone:* open the site in **Bluefy** (Safari has no Web Bluetooth).
2. **Calibrate** — section 1 → choose pump → *Start calibration (60 s)* →
   collect the liquid → type the ml → **Save calibration**.
3. **Direction** — section 2 → choose pump → Forward/Reverse test → save the
   direction that dispenses from the nozzle.
4. **Test** — section 3 → per-pump 5 s tests, or **Test all pumps**.
5. Any time: **Emergency Stop**.

---

## Development

```bash
npm ci
npm run dev      # http://localhost:5173/bartendo/
npm run build    # type-check + production build
```

- Web Bluetooth needs **https** (or localhost) and a Chromium browser.
- Deployed app: `https://asif1001.github.io/bartendo/`
- Deployment notes: [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)

### Layout

```
src/
├── App.tsx                     # single-screen shell + toasts + BLE manager
├── pages/SettingsPage.tsx      # the three Stage 1 sections
├── components/                 # Card, BluetoothCard (scan/connect), Toasts
├── hooks/                      # useBluetooth, usePumps, useSettings
├── services/bluetooth/         # manager, transports, command builders
└── types/                      # pumps, settings, bluetooth transport
firmware/Asif_ESP32_RGB_Controller.ino
tools/Pump_Test/Pump_Test.ino   # standalone wiring bench test (no BLE)
docs/                           # WIRING, BLE_PROTOCOL, TESTING, DEPLOYMENT
```

---

## Status / next stage

- ✅ Stage 1 — calibration, direction, testing, safety, persistence
- ⏸ Stage 2 — not started (awaiting approval)

## Licence

MIT.
