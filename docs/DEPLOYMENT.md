# Deployment Guide

## 1. Web (GitHub Pages)

Hosted at https://asif1001.github.io/bartendo/ (a GitHub Pages
*project site*). Override it with `BASE_PATH=/` for custom domains or user
root pages. Full deployment recipes live in this file and
`.github/workflows/deploy.yml`.

```bash
# one-time local build with the correct base path
npm ci
BASE_PATH=/bartendo/ npm run build
```

### Recommended GitHub Actions workflow

Create `.github/workflows/deploy.yml`:

```yaml
name: Deploy to GitHub Pages

on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read
  pages: write
  id-token: write

concurrency:
  group: pages
  cancel-in-progress: true

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - name: Generate icons
        if: hashFiles('public/icons/icon-512.png') == ''
        run: npm run icons
      - run: npm run build
        env:
          BASE_PATH: /bartendo/
      - uses: actions/upload-pages-artifact@v3
        with:
          path: dist
  deploy:
    needs: build
    runs-on: ubuntu-latest
    environment:
      name: github-pages
      url: ${{ steps.deployment.outputs.page_url }}    steps:
      - id: deployment
        uses: actions/deploy-pages@v4
```

**Repository settings:** Settings → Pages → Build and deployment → Source =
*GitHub Actions*.

### HTTPS requirement

Web Bluetooth requires `navigator.bluetooth` to run on pages served over
**HTTPS** (or `localhost`). GitHub Pages, Firebase Hosting, and Netlify all
satisfy this automatically — never host the web build over plain HTTP.

### What Web Bluetooth can and cannot do

| Capability | Chrome/Edge desktop | Android Chrome | iPhone Safari |
|---|---|---|---|
| Scan via chooser | ✅ | ✅ | ❌ no support |
| Connect + write | ✅ | ✅ | ❌ |
| Background reconnect | ❌ | ❌ | ❌ |

iPhone control requires the **Capacitor native app** (Section 3), because
iOS Safari does not implement Web Bluetooth.

## 2. Android (Capacitor Native, preferred transport on phones)

`.github/workflows/mobile.yml` builds the app on GitHub and publishes the APK as a release:

- from `main`: <https://github.com/asif1001/bartendo/releases/download/android/Bartendo.apk>
- from a `claude/**` branch: the same file under the `android-preview` pre-release

The build number is the workflow run number and the signing key is fixed
(`android/app/sideload.keystore`), so a new APK installs over the old one and keeps the data.
That key is public: use it for direct installs only. Google Play needs a private key.

To build on your own computer (JDK 21 and Android Studio with SDK 36):

```bash
npm ci
npm run cap:sync           # native web build (base path /, no service worker) + copy
cd android && ./gradlew assembleRelease
```

Runtime permissions (Android 12+): the app calls
`BleClient.requestPermissions()` on first scan, triggering the native
`BLUETOOTH_SCAN` / `BLUETOOTH_CONNECT` dialogs. Pre-12 devices request
`ACCESS_FINE_LOCATION`. The `AndroidManifest.xml` template lives in
`android/app/src/main/AndroidManifest.xml`; permissions required are listed in
README §9.

## 3. iPhone (Capacitor Native / CoreBluetooth)

Without a paid Apple membership: install `Bartendo.ipa` with [AltServer](https://altstore.io) and a free
Apple ID. The workflow publishes the unsigned file from `main` at
<https://github.com/asif1001/bartendo/releases/download/iphone/Bartendo.ipa> and from a `claude/**`
branch under `iphone-preview`. Apps installed this way stop opening after 7 days unless AltStore refreshes them.

Native iOS compilation **requires macOS with Xcode 26+**. The same workflow compiles the iPhone app and opens it in
a simulator on every change, but an installable file needs an Apple Developer membership for signing.

```bash
npm ci
npm run cap:sync
npx cap open ios           # opens Xcode
```

Required in `ios/App/App/Info.plist` (the `npm run build` of the plugin ships
this in its pod, but double-check the app target):

```xml
<key>NSBluetoothAlwaysUsageDescription</key>
<string>Bartendo uses Bluetooth to connect to your drink machine.</string>
<key>NSBluetoothPeripheralUsageDescription</key>
<string>Bartendo uses Bluetooth to connect to your drink machine.</string>
```

Signing: select your Apple ID team in Xcode (free account works for personal
device installs; paid account required for TestFlight/App Store). Connect an
iPhone, trust the developer certificate on the phone
(*Settings → General → VPN & Device Management*), then *Run*.

## 4. Local HTTPS testing for Web Bluetooth

```bash
npx vite --host
# Serve over https where supported:
npx localtunnel --port 5173
```

Open the tunnel URL on an Android phone to test Web Bluetooth on a real
handset without installing anything.
