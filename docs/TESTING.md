# Testing — Smart Bartender V1.0

Status legend: ✅ verified in this workspace · 🟡 implemented, not physically/cloud verified · ❌ blocked (needs external)

## Automated / local verification

| # | Test | Result |
|---|---|---|
| A1 | `npm run build` (tsc strict + Vite) | ✅ passes |
| A2 | Firmware compile (unchanged, esp32 core 3.3.12) | ✅ passes (previous session) |
| A3 | App loads in local mode, no console errors | ✅ |
| A4 | Matching: no assignment → empty state “No drinks available yet.” | ✅ |
| A5 | Matching: assign vodka, orange juice, cranberry juice → Madras, Screwdriver, Vodka Cranberry and the single pours | ✅ logic (catalogue validated: 816 recipes / 73 ingredients) |
| A6 | Matching engine unit rule (1–8 unique ids, active, every id assigned) | ✅ `npm test` — vitest cases pass (incl. 300 random shelf combinations) |
| A7 | Assign flow: search → select → confirm tube → assign → priming invalidated | ✅ |
| A8 | Duplicate ingredient prevented in Shelves + Recipes | ✅ code |
| A9 | Recipe validation (name, 1–8, positive, 250 mL maximum red highlight) | ✅ code |
| A10 | Pour engine: max 4 concurrent, 300 s chunks, pause=abort+remaining, resume=re-issue | ✅ code (`services/pourEngine.ts`) |
| A11 | Firestore + Storage security rules files present and consistent with schema | ✅ files (deploy needs your project) |
| A12 | Bottle levels: complete, paused and stopped pours subtract the amount that ran; low and shortage limits | ✅ `npm test`; 🟡 accuracy on the real machine |
| A13 | Guest mode: PIN lock, wrong PIN, 30 s wait after five wrong tries | ✅ `npm test` |

## Acceptance checklist (master prompt §20)

| Test | Expected | Status |
|---|---|---|
| No ingredients assigned | No drinks displayed | ✅ local verified |
| One ingredient assigned | Only its single pour, if there is one | ✅ logic |
| Five ingredients assigned | Only fully matching recipes | ✅ logic |
| Eight ingredients assigned | All fully matching recipes | 🟡 needs hardware/pumps |
| Remove an ingredient | Affected drinks disappear | ✅ logic + effect returns to gallery |
| Reassign an ingredient | Matching drinks reappear | ✅ logic |
| Search unavailable drink | No matching result | ✅ filter only runs on matched list |
| Favourite unavailable drink | Hidden from available gallery | ✅ |
| Create personal recipe | Saved under correct UID | 🟡 local verified path; Firestore path pending project |
| Login with another account | Private data inaccessible | 🟡 rules enforce owner-only; pending project |
| Create ninth ingredient | Addition prevented | ✅ (Add button disabled at 8; max constant) |
| Recipe exceeds 250 mL | Saving prevented | ✅ |
| Bluetooth disconnected | Dispensing prevented | ✅ pre-pour validation; 🟡 physical |
| Uncalibrated pump | Dispensing prevented | ✅ pre-pour validation |
| Empty hose | Priming required | ✅ validation; 🟡 physical hose test |
| Get Ready | Selected hoses primed | 🟡 code; physical test needed |
| Clean Up | Guided cleaning + readiness reset | 🟡 code; physical test needed |
| Eight-pump recipe | Max 4 pumps at once | 🟡 `PourEngine` logic; needs 8-pump recipe + hardware |
| Pause dispensing | Pumps stop, remaining retained | 🟡 logic (ABORT + remaining); physical |
| Stop dispensing | All pumps stop | 🟡 ABORT + STATUS read; physical |
| Duplicate BLE command | No duplicate execution | 🟡 app guards; firmware has no op IDs (unchanged requirement) |
| Internet disconnected | Cached recipes + BLE continue | ✅ local mode proves offline flow |
| Application restarted | Saved config restored | ✅ localStorage + pump cache |
| ESP32 restarted | No unintended pump activation | ✅ firmware boot pin LOW (Stage 1 bench test) |
| Firebase sync fails | Local changes retained for retry | ✅ pending queue (`localStore.ts`) |
| Cleaning interrupted | Dispensing blocked for affected hoses | ✅ `requiresCleaning` persists until full cycle |

## Physical hardware checklist (run on the real machine)

| # | Step | Expected |
|---|---|---|
| H1 | Flash unchanged firmware; connect via Bluefy (iPhone) or Chrome | LED blue blink → green |
| H2 | Settings → Calibration: 60 s test per pump → enter mL → save | value + rate shown; survives reconnect |
| H3 | Direction: Forward/Reverse test → save; `POUR` uses saved direction | liquid dispenses correct way |
| H4 | Shelves: assign ingredients; Save Assignments | Serial shows `PUMP:CFG`/`PUMP:DIR` |
| H5 | Get Ready on empty hoses | one pump at a time, stops by firmware timer; confirm → “Ready” |
| H6 | Make Drink: only drinks with all ingredients assigned | counts match expectation |
| H7 | Select drink → set the size slider → Start Pour | pumps run ≤4 together, stop at computed times, progress tracks estimate |
| H7a | Anti-drip: pour a drink, connect another phone, pour it again and measure | each pump runs backwards 3 s after its pour, nothing drips, the second drink is full size |
| H7b | Stop Pour while a pump runs backwards | pump stops and stays off; next drink dispenses the correct way |
| H8 | Pause mid-pour | pumps stop instantly; Resume continues remaining time |
| H9 | Stop Pour | all stop; STATUS read shows no `POUR:RUNNING` |
| H10 | Disconnect phone mid-pour | all pumps stop; reconnect does not auto-resume |
| H11 | Clean Up flow on used pumps | reverse drain, wash, rinse, sanitise steps; completion resets Ready + cleaning flags |
| H12 | Restart app + ESP32 | everything restored; nothing runs at boot |
| H13 | Set the phone's screen timeout to 15 s, pour a drink longer than that without touching the phone | display stays on while pumps run, then turns off as usual |

## Firebase checklist (after `docs/FIREBASE_SETUP.md`)

| # | Step | Expected |
|---|---|---|
| F1 | Email signup/login/logout/password reset | works; persistent session |
| F2 | Sign in with Apple | requires Apple provider config |
| F3 | Create recipe with photo online | Firestore doc + Storage object under `users/{uid}/...`, image field is URL not base64 |
| F4 | Second account | cannot read first account's docs/storage |
| F5 | Offline edit then reconnect | queued write flushed |
| F6 | Delete account | private docs removed, auth user deleted |
| F7 | AI key | never present in Firestore `preferences/main` |
