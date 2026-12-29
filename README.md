# Smart Bartender — Mobile Application V1.0

Cross-platform BLE bartender app for the **ESP32-S3** 8-peristaltic-pump machine
(4 × L298N) — React 19 + TypeScript + Tailwind v4 PWA (Capacitor shells for iOS /
Android), with optional Firebase Auth + Firestore + Storage sync and offline-first
operation.

> **Firmware is unchanged.** The ESP32 sketch in `firmware/` still speaks the
> existing protocol (`PUMP:CFG`, `PUMP:DIR`, `PUMP:ON/OFF` incl. optional ms,
> `POUR`, `POUR:ABORT`, `STATUS`). All new workflows are implemented on top of it
> in the app (details below).

## Application workflow

**Assign ingredients → Get Ready → automatically discover available drinks →
select drink → set the drink size → Start Pour → Clean Up.**

### Modules

| Tab | Screens | Highlights |
|---|---|---|
| **Make Drink** (default) | Gallery → Drink details → Live pouring | Only **fully matchable** recipes are ever shown (every ingredient assigned to an enabled pump, 1–8 unique ingredients, ingredient-id based). Favourites come first, then the best rated drinks; search, **All / Cocktails / Mocktails**, star rating and, inside Cocktails, an **alcohol filter** (one alcohol, or a mix such as Vodka + Whiskey) work inside the matched set. The alcohol list follows the shelves. A **50–250 mL slider** starts at the recipe's own serve and scales every ingredient by the same percentage. Pre-pour validation (connection, assignment, calibration, capacity) only — **Get Ready priming and Clean Up are never required or prompted on the drink screen; they are optional tools in Shelves used only when you choose**. Finishing a drink does not flag pumps for cleaning. **Camera button on the drink hero** changes the drink photo (stored as a private per-user override — shared defaults stay untouched). Live estimated pour with animated glass, % progress, per-ingredient bars, **Pause/Resume**, red **Stop Pour** (with STATUS confirmation), “Your drink is ready!” with **Done** and **Pour another** (same drink and size). A drink that needs more than a tracked bottle holds shows a warning and the button changes to **Pour anyway**. |
| **Shelves** | 4-level wooden shelf + Assign + Edit + **Get Ready** + **Clean Up** popups | Two pumps per level (1–2, 3–4, 5–6, 7–8). Assignment search from the personal + default ingredient library; selecting an ingredient opens a centered **confirmation modal** (connect the tube → tick the confirmation → the ingredient is assigned, priming reset and the screen returns straight to the shelves). Duplicate prevention, cleaning requirement preserved. **Get Ready** primes **all selected pumps together at the same time** (one multi-pump `POUR` command, each pump for its own priming duration; pause/resume/stop supported) in dispensing direction; pumps are only marked ready after the user confirms liquid reached the outlet. **Clean Up** is a 6-stage guided cycle (preparation → reverse drain → reverse wash → reverse rinse → sanitize/drain → completion) where **all selected pumps run together in reverse (opposite to the dispensing direction)** — the device direction is temporarily flipped and always restored afterwards, with pause/stop; completion resets priming and cleaning flags. **Bottle level** (optional, on each pump's page): enter the bottle size and the app subtracts every drink, stopped pour and Get Ready run, shows the amount left on the shelf and marks it low under 100 mL. It is an estimate from the calibrated flow; calibration and pump tests are not counted, and assigning another ingredient clears it. |
| **Make Recipe** | Recipe editor + Ingredient search + Add/Edit ingredient + Edit a drink | Works without ESP32. Recipe name, Cocktail/Mocktail, description, cover photo, optional star rating, 1–8 ingredients with one mL amount each (the total is the default serve, max 250 mL), duplicate/negative validation. Ingredient search with normalised names (case/whitespace insensitive), **pencil button on every ingredient row** to change its photo / default amounts (default ingredients are saved as a private per-user override), “Create new ingredient” (asks **Is this alcohol?** when the recipe is a cocktail), camera/gallery photo, personal ingredients immediately available in Shelves. **Edit a drink** lists every drink with search; editing a default or community drink saves a private copy for that user only, and **Reset to original** removes it. The same editor opens from the pencil on a drink's page. Personal recipes are editable/deletable under My recipes, one at a time or all at once. After saving a drink with two or more ingredients, the app asks **“Share to community?”** — accepted recipes are uploaded (with cover photo) to Firestore `communityRecipes` + Storage `community/{uid}/…` and appear in every signed-in user's Make Drink when their shelves match; a ✓ badge marks shared recipes and each row has a share button. Optional **AI recipe draft** (review + explicit save only). |
| **Settings** | Dashboard, Calibration, AI API, Bluetooth Scan, Pump Sequence, Account | ESP32 status, Light/Dark/Auto appearance, Emergency Stop, per-pump **60-second calibration** (measured mL → mL/s + mL/min). The calibration & dispensing **direction** (Forward, or **Reverse when the hose is connected swapped output ↔ input**) is only a test choice at first: Try, Prime and the 60-second test run in it, but **only “Save calibration & direction” stores it**. Switching pump or leaving the page drops an unsaved choice. The saved direction is persisted in app + ESP32 NVS + Firestore device profile, and used by every future pour/Test rotation. **pump sequence testing** (adjustable seconds per pump, sequential, pause/resume/stop, live countdown), **AI API** settings (provider/model/key with show-hide, test connection, model list loading, suggest/create toggles; key kept on device only, never in Firestore), Bluetooth scan/connect, account management (sign out, delete account + private cloud data). **Guest mode** closes Shelves, Make Recipe, Settings, favourites and drink editing behind a 4 digit PIN; guests can only choose, connect and pour. The lock survives a reload, is kept on that device only (salted hash, never in Firestore), and signing out ends it. It is a guard against accidental changes, not strong security. |

### App ↔ firmware mapping (firmware untouched)

| App operation | Existing BLE commands used |
|---|---|
| Calibrate / rotation / prime / single test / pour | `POUR:<n>:<ms>` (firmware timer stops the pump; uses the pump's saved dispensing direction) |
| Dispense direction config | `PUMP:DIR:<n>:F|B` (persisted in NVS) |
| Calibration save | `PUMP:CFG:<n>:PUMP<n>:<ml/s>` (persisted in NVS) |
| Pump stop / Pause / Emergency Stop | `POUR:ABORT` (stops every pump immediately) |
| Status confirmation after stop | `STATUS` written, then characteristic READ parsed |
| Clean Up reverse drain (opposite direction) | `PUMP:ON:<n>:B|F:<ms>` (firmware-timed) |

- **Max 4 pumps simultaneously** — enforced by `PourEngine` (`MAX_CONCURRENT_PUMPS = 4`); recipes with 5–8 ingredients queue their pumps.
- **Max 5 minutes continuous per pump** — `PourEngine` chunks any longer run into ≤ 300 000 ms firmware-timed runs.
- **Pause** = `POUR:ABORT` + remember each pump's remaining ms; **Resume** re-issues `POUR` with remaining ms. **Stop** aborts and never auto-restarts.
- Firmware safety that still applies: one manual pump at a time (`PUMP:ON` stops others), disconnect stops all pumps, 120 s manual cap, 600 s POUR cap, status LED (blue blink advertising / green connected / cyan running / red fault).
- **Not available without firmware changes** (by explicit requirement): ESP32-sourced operation IDs, BLE status notifications (the app uses timers + explicit `STATUS` reads), hardware-enforced 4-pump limit (app-enforced), firmware-side priming/cleaning state (tracked in the app + synced to the device profile; priming is reset on reconnect/assignment/direction change because the unchanged firmware cannot vouch for physical hose state).

## Firebase (optional, see `docs/FIREBASE_SETUP.md`)

- **Auth**: email/password sign-up/sign-in, Sign in with Apple, forgot password, persistent login, sign out, delete account.
- **Firestore**: `defaultRecipes`, `defaultIngredients`, `appConfig` (admin-managed); private `users/{uid}` + `recipes`, `ingredients`, `favourites`, `preferences`, `history`, `devices/{deviceId}/pumps`, `shelfProfiles`.
- **Storage**: `public/...` catalogue images, `users/{uid}/...` private photos (owner-only, images only, ≤ 5 MB).
- **App Check**: supported via console + `src/services/firebase.ts` (see setup doc).
- **Offline-first**: every feature works locally; writes that fail are queued (`smartbartender-v1:sync-queue`) and flushed on the next login/connection. Data is cached per UID; default catalogue falls back to bundled seed data. No live pump progress is uploaded to Firestore — only final operation summaries (history).

Without `VITE_FIREBASE_*` env vars the app runs in **Local mode** (no sign-in, all data on device).

## Default catalogue / images

- **Source of truth:** two workbooks, **816 drinks** (406 with alcohol, 410 without) from **73 ingredients**, each with a 1–5 star fame score: `data/Drinks.xlsx`, sheet *App Import*, and `data/Ingredients.xlsx`, sheet *Bar Stock*. Ingredients marked *Manual only* (coconut cream, egg white) cannot go through a pump and are left out. 16 drinks are single pours with one ingredient.
- **Adding drinks later:** add rows to *App Import* (up to 8 ingredient / quantity pairs, names exactly as in *Bar Stock*; add a new ingredient there first), then run `npm i --no-save xlsx && npm run catalogue:build`. It validates the sheets and regenerates `src/data/defaultCatalogue.json` (app seed) and `docs/default-catalogue-import.json` (admin import file). The catalogue version goes up automatically, so the app ignores older cached or Firestore copies.
- Drinks and ingredients removed from the workbook move to `retired` in the seed. A retired ingredient is listed only while a pump or a recipe still uses it. Personal copies of retired drinks no longer show in Make Drink.
- **Drink photos:** the workbook links to Google image searches and holds no pictures, so most drinks use a photo of a similar-looking drink from `public/drinks/`. To give a drink its own photo, add `public/drinks/<recipe id>.jpg` (e.g. `dr207.jpg`) and rebuild.
- **Ingredient photos:** `scripts/fetch-ingredient-images.mjs` sources freely licensed photos from **Wikimedia Commons** (CC0 / Public Domain / CC BY / CC BY-SA only), stores 500px thumbnails in `public/ingredients/`, and records attribution in `public/ingredients/credits.json`, `docs/ingredient-image-credits.md` and `src/data/ingredientImages.json` (merged into the seed). Re-run with `npm run catalogue:images` (idempotent; `--force --only=id` to refresh one). Shelf / ingredient lists / pour screen all show the photos; missing photos fall back to coloured-initial bubbles.
- **Publishing to Firebase:** `scripts/upload-catalogue.mjs` (admin SDK + service account) uploads the ingredient photos to Storage `public/ingredients/{id}/cover.*` deletes retired default documents, and upserts `defaultIngredients` (with `imagePath` + public `image` URL) and `defaultRecipes` to Firestore. `npm run catalogue:upload -- --dry-run` previews. **Not yet run against the live project** — no admin credentials exist in this workspace; until it is run the app uses the bundled local images (which override Firestore image=null via seed fallback).
- Once Firestore `defaultRecipes` / `defaultIngredients` contain documents they override the bundled seed when their `catalogueVersion` is at least the bundled one; import with `scripts/import-recipes.mjs docs/default-catalogue-import.json`. Personal recipes are never overwritten.

## Project layout

```
src/
├── App.tsx                      # auth gate, 4-tab shell, BLE manager, appearance, context
├── AppContext.tsx               # shared app data / BLE / navigation
├── pages/                       # MakeDrinkPage, PourView, ShelvesPage, MakeRecipePage,
│                                # SettingsPage, AuthScreen
├── components/                  # Card, TabBar, Toasts, BluetoothCard, BluetoothIndicator, Photo
├── hooks/                       # useAuth, useAppData (offline+cloud sync), usePumps, useBluetooth
├── services/
│   ├── matching.ts              # getAvailableRecipes (independently testable)
│   ├── pourEngine.ts            # concurrency scheduler, pause/resume/stop, 300 s chunks
│   ├── firebase.ts / cloud.ts   # Auth/Firestore/Storage integration + queue
│   ├── ai.ts                    # optional OpenAI-compatible AI draft + test
│   ├── localStore.ts            # persisted cache + pending sync queue
│   └── bluetooth/               # BLE constants, commands, manager, web + native transports
├── data/seed.ts, data/legacy/   # bundled default catalogue
└── types/                       # models, pumps, bluetooth, settings
firmware/Asif_ESP32_RGB_Controller.ino   # UNCHANGED hardware layer
firestore.rules, storage.rules, firestore.indexes.json, firebase.json
scripts/import-recipes.mjs       # validated bulk import utility
docs/                            # FIREBASE_SETUP, BLE_PROTOCOL, WIRING, TESTING, DEPLOYMENT
```

## Development

```bash
npm ci
npm run dev       # http://localhost:5173/bartendo/
npm test          # vitest — shelf-matching + catalogue integrity tests
npm run build     # tsc --noEmit + vite build
```

Hardware: ESP32-S3 + 4×L298N + 8 pumps — pin map and flashing instructions in
[`docs/WIRING.md`](docs/WIRING.md) and [`README` firmware section](#firmware).
Protocol contract: [`docs/BLE_PROTOCOL.md`](docs/BLE_PROTOCOL.md). Firebase:
[`docs/FIREBASE_SETUP.md`](docs/FIREBASE_SETUP.md). Tests:
[`docs/TESTING.md`](docs/TESTING.md).

### Firmware (unchanged)

Arduino IDE → board **ESP32S3 Dev Module**, **USB CDC On Boot: Enabled**, libraries
Adafruit NeoPixel + esp32 core 3.x → open `firmware/Asif_ESP32_RGB_Controller.ino`
→ Upload. Status LED: blue blink = advertising, green = connected, cyan = pump
running, red blink = fault.

## Implementation status

| Phase | Scope | Status |
|---|---|---|
| 0 | Audit + migration plan | ✅ |
| 1 | Design system, 4-tab navigation, appearance, auth, Firestore/Storage integration, local persistence, models | ✅ code complete; auth/cloud need your Firebase project values to go live |
| 2 | BLE, discovery, calibration, direction, rotation, pump testing, sequence | ✅ (Stage 1 + extended) — physical retest pending |
| 3 | Ingredient DB, recipe builder, search, photos, validation, default seed, personal save, offline sync | ✅; Firebase sync pending live project |
| 4 | 4-level shelf, assign/edit, Get Ready, Clean Up | ✅ UI + logic; priming/cleaning physical test pending |
| 5 | Matching, gallery, details, serve slider, timing, live pour, pause/resume/stop, completion | ✅ logic; physical pour test pending |
| 6 | AI API settings, secure local key, test connection, AI recipe draft | ✅ code; needs your provider key |
| 7 | Testing & optimisation | ⏳ see `docs/TESTING.md` (simulated/UI verified; Firebase + physical hardware tests outstanding) |

## Honest verifications

- ✅ Verified in browser (local mode): build passes, all four tabs render, matching engine shows only fully-matchable drinks (assigning Rum + Water surfaced only “Rum Water”), assignment flow, recipe editor, settings screens — zero console errors.
- ✅ Compile-verified: firmware unchanged; app `tsc` + Vite build pass.
- ❌ **Not verified**: live Firebase project (no credentials), Apple Sign-In (needs Apple Developer account), physical ESP32 workflows for the new pours/priming/cleaning (no hardware attached to this environment), iOS native build via Xcode.

## Licence / credits

MIT. Default recipes and ingredients: the approved
`data/Drinks.xlsx` and `data/Ingredients.xlsx` workbooks (see
`scripts/build-default-catalogue.mjs`). Drink photos in `public/drinks/` were
restored from this project's earlier catalogue (TheCocktailDB-derived, ©
TheCocktailDB contributors). Only use appropriately licensed content for new
datasets.
