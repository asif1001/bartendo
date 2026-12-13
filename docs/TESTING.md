# Testing — Stage 1 (pump setup)

Hardware: ESP32‑S3 + 4 × L298N + 8 pumps. Firmware:
`firmware/Asif_ESP32_RGB_Controller.ino`. Bench sketch: `tools/Pump_Test/Pump_Test.ino`.

## 0. Bench test before Bluetooth

| # | Test | Expected |
|---|---|---|
| P1 | EN jumpers removed, power 12 V | **no pump moves** |
| P2 | Measure all 16 IN terminals | **0 V** at idle |
| P3 | Restore one EN jumper at a time | that driver's pumps stay still |
| P4 | Flash `tools/Pump_Test`, tubes in water | pumps 1→8 forward 3 s each, 2 s gap; then reverse 2 s each; only one runs at a time |
| P5 | Press any key mid-run | pump stops instantly |

## 1. Calibration (app — Settings §1)

| # | Step | Expected |
|---|---|---|
| C1 | Connect, choose Pump 1, Start calibration | pump 1 runs; live countdown starts at 60 s |
| C2 | Wait 60 s without touching the app | pump stops by itself; "enter measured volume" panel appears |
| C3 | Enter `120` ml and save | toast `2.00 ml/s · 120.0 ml/min`; Pump 1 chip shows 120 ml/min |
| C4 | Reload the page | Pump 1 still shows 120 ml/min |
| C5 | Power-cycle the ESP32, reconnect | app re-sends config; Serial shows `PUMP:1 CFG PUMP1 @ 2.00` |
| C6 | Start a run, press **Emergency Stop** at ~10 s | pump stops immediately; no calibration prompt |
| C7 | Disconnect Bluetooth mid-run | pump stops instantly (firmware safety); app shows "Connection lost" |
| C8 | Recalibrate Pump 1 with a new volume | new value replaces the old one everywhere |

## 2. Direction (app — Settings §2)

| # | Step | Expected |
|---|---|---|
| D1 | Pump 2 → Forward test | pump 2 runs forward 3 s, then stops |
| D2 | Reverse test | pump 2 runs the other way 3 s |
| D3 | Save Reverse | button shows "Reverse (saved)"; row in §3 shows Reverse |
| D4 | Reload + power-cycle ESP32, reconnect | still Reverse (localStorage + NVS) |
| D5 | Send `POUR:2:2000` (raw BLE / app test button) | pump 2 dispenses in the saved direction |

## 3. Testing (app — Settings §3)

| # | Step | Expected |
|---|---|---|
| T1 | Start 5 s test on Pump 3 | only pump 3 runs for 5 s; status dot pulses; auto-stops |
| T2 | While running, press another pump's test | blocked ("another pump is already running") |
| T3 | Test all pumps | 1→8 sequentially, 5 s each, 2 s gap; progress shown |
| T4 | Emergency stop during Test all | current pump stops, sequence cancels |
| T5 | Unplug the ESP32 mid-test | "Connection lost" + pumps stop |

## 4. Build / static checks

| # | Check | Status |
|---|---|---|
| B1 | `npm run build` (tsc strict + vite) | ✅ |
| B2 | Firmware compiles (esp32 core 3.3.12, ESP32S3 Dev Module, USB CDC On Boot) | ✅ |
| B3 | No console errors on the Settings page | ✅ |
