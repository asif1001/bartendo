import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Capacitor configuration for the native Android and iOS shells.
 *
 * - `appId` must not use dashes and must contain at least two dots.
 * - `webDir` points at the Vite production build output.
 */
const config: CapacitorConfig = {
  appId: 'com.asif.smartbartender',
  appName: 'Bartendo',
  webDir: 'dist',
  backgroundColor: '#071224',
  android: {
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    // The page keeps clear of the notch itself (safe-area insets in the CSS).
    contentInset: 'never',
  },
  plugins: {
    // Light status bar text on the app's dark header.
    SystemBars: { style: 'DARK' },
  },
};

export default config;
