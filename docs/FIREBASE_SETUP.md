# Firebase setup — Smart Bartender

The app runs **without Firebase** in local mode (all data stays on the device).
Supplying the `VITE_FIREBASE_*` values switches on accounts, cloud sync, private
Storage and the default catalogue download. Nothing else in the app changes.

> Status: the Firebase code paths are implemented and type-checked, but **no
> live Firebase project has been connected or tested from this workspace**
> (no credentials were provided). Follow the steps below to activate them.

## 1. Create the project

1. <https://console.firebase.google.com> → **Add project**.
2. **Build → Authentication → Get started**:
   - Enable **Email/Password**.
   - Enable **Apple** (requires an Apple Developer account: create a Service ID,
     key, Team ID + Key ID and paste them into the provider settings).
3. **Build → Firestore Database → Create database** (production mode).
4. **Build → Storage → Get started**.
5. Project settings → **Your apps → Web** → register a web app and copy the
   config values.

## 2. Configure the app

Create `.env.local` (never commit it — it is git-ignored) from `.env.example`:

```
VITE_FIREBASE_API_KEY=...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project
VITE_FIREBASE_STORAGE_BUCKET=your-project.appspot.com
VITE_FIREBASE_MESSAGING_SENDER_ID=...
VITE_FIREBASE_APP_ID=...
```

Rebuild/redeploy. The sign-in screen appears automatically; when the values are
missing the app starts in **Local mode** (no sign-in, nothing leaves the device).

## 3. Deploy rules + indexes

```bash
npm i -g firebase-tools
firebase login
firebase use --add          # pick your project
firebase deploy --only firestore:rules,firestore:indexes,storage:rules
```

Rules live in the repository:

- `firestore.rules` — default catalogue readable by signed-in users, writable
  only by admins (`admin` custom claim); every `users/{uid}/**` document is
  private to its owner; preferences may never contain `apiKey`; base64 images
  are rejected in Firestore.
- `storage.rules` — `public/**` readable by signed-in users / writable by admin;
  `users/{uid}/**` owner-only, images only, max 5 MB.
- `firestore.indexes.json` — indexes for history and recipe queries.

## 4. Admin claim (default catalogue maintenance)

Default recipes/ingredients are managed with the Admin SDK, never from the app:

```js
// set-admin.js (run once with a service account)
const { initializeApp, applicationDefault } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
initializeApp({ credential: applicationDefault() });
getAuth().setCustomUserClaims('<ADMIN_UID>', { admin: true });
```

## 5. Firestore structure

```
defaultRecipes/{recipeId}                 # public catalogue (admin managed)
defaultIngredients/{ingredientId}
appConfig/{configId}

users/{uid}                               # profile {email, displayName, schemaVersion, updatedAt}
users/{uid}/recipes/{recipeId}            # personal recipes (source: personal)
users/{uid}/ingredients/{ingredientId}    # personal ingredients
users/{uid}/favourites/{recipeId}
users/{uid}/preferences/main              # appearance, ai (API key removed), autoReconnect
users/{uid}/history/{historyId}           # completed / stopped preparations
users/{uid}/shelfProfiles/{profileId}     # reserved for shelf presets
users/{uid}/devices/esp32/pumps/{pumpNo}  # timing + priming/cleaning flags + a backup copy of the machine's calibration
```

Storage:

```
public/recipes/cocktails/{recipeId}/cover.webp
public/recipes/mocktails/{recipeId}/cover.webp
public/ingredients/{ingredientId}/cover.webp
users/{uid}/recipes/{recipeId}/cover.jpg
users/{uid}/ingredients/{ingredientId}/cover.jpg
users/{uid}/profile/...
```

Images uploaded from the app are resized/compressed client-side (800 px recipe
cover, 400 px ingredient), uploaded to the owner's Storage folder, and only the
URL/path is stored in Firestore. Offline, the compressed image is kept locally
until a connection allows upload.

## 6. Seed / refresh the default catalogue

The app ships with the project's restored seed catalogue
(`src/data/seed.ts` — derived from the previous Bartendo/TheCocktailDB data and
photos in `public/drinks/`, credited in the README) so it works offline with no
Firestore. To replace/expand it with an approved dataset:

```bash
npm i -D firebase-admin
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\service-account.json"
node scripts/import-recipes.mjs path\to\approved-catalogue.json --dry-run
node scripts/import-recipes.mjs path\to\approved-catalogue.json
```

The importer validates 2–8 unique ingredients, positive amounts,
a total of at most 250 mL, ingredient references and forbids base64
images. It never touches personal recipes. Only import approved/licensed content.
When `defaultRecipes`/`defaultIngredients` contain documents, signed-in clients
download and cache them (older cache is used offline); otherwise the bundled
seed is used.

## 6b. Ingredient photos + live default catalogue

The app ships bundled ingredient photos (`public/ingredients/`, sourced from
Wikimedia Commons with attribution in `public/ingredients/credits.json` and
`docs/ingredient-image-credits.md`). To publish the photos and default recipe
documents into your Firebase project (requires a service account, since
`defaultIngredients` / `defaultRecipes` / `public/**` are admin-write only):

```bash
npm i --no-save firebase-admin
# Firebase console → Project settings → Service accounts → Generate new private key
$env:GOOGLE_APPLICATION_CREDENTIALS = "C:\path\to\service-account.json"
node scripts/upload-catalogue.mjs --dry-run
node scripts/upload-catalogue.mjs
```

That uploads each image to Storage `public/ingredients/{id}/cover.*` (long
cache headers, public read) and upserts `defaultIngredients/{id}` with
`imagePath` + `image` URL, plus the 39 `defaultRecipes` documents.

## 6c. Community recipes + photo overrides

- **Photo overrides:** changing a drink or ingredient photo saves a copy with the same id in the user's private data (`users/{uid}/recipes` / `users/{uid}/ingredients`); the app prefers the personal record, so the default catalogue stays untouched.
- **Community sharing:** a personal recipe can be shared from the save prompt or My Recipes. It is uploaded to `communityRecipes/{id}` (`source: 'community'`, `ownerUid`, 2–8 ingredients, no base64 image) with its cover at Storage `community/{uid}/{id}/cover.jpg`. Any signed-in user can create; only the owner can update/delete; every signed-in user can read community recipes, which are merged into their Make Drink catalogue. **Deploy the updated `firestore.rules` and `storage.rules` for sharing to work.**

## 7. App Check (recommended)

Enable **App Check** for Web with reCAPTCHA v3 in the Firebase console, then
register the provider in `src/services/firebase.ts` (initializeAppCheck with
`ReCaptchaV3Provider`) once you have the site key. Enforce it for Firestore and
Storage after rollout. Not enabled by default because it requires the site key.

## 8. Account deletion

`Settings → Account → Delete account & private data` deletes the user's
Firestore subcollections, device pump docs, profile document and Storage
objects (best effort from the client), then calls `deleteUser`. If Firebase
requires a recent login, the user is asked to sign in again. For guaranteed
Storage cleanup, add a Cloud Function triggered on user deletion if needed.

## 9. Remaining external configuration

| Item | Who |
|---|---|
| Firebase project + web config values | You (console) |
| Apple Sign-In provider (Service ID, key) | You (Apple Developer account) |
| App Check reCAPTCHA site key | You (console) |
| Cloud Functions (optional, not required for the app) | Not implemented — client-side sync is sufficient for V1.0 |
| Physical ESP32 + pump testing | You (hardware) |
