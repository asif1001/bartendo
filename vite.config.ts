import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

/**
 * Base path for GitHub Pages deployment.
 * Hosted at https://asif1001.github.io/bartendo/
 * Override with the BASE_PATH environment variable when hosting at a custom root.
 */
const NATIVE = process.env.NATIVE_APP === 'true';
const BASE_PATH = NATIVE ? '/' : (process.env.BASE_PATH ?? '/bartendo/');

export default defineConfig({
  base: BASE_PATH,
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The phone apps carry their own files; a service worker could serve old ones after an update.
      disable: NATIVE,
      registerType: 'autoUpdate',
      includeAssets: ['icons/**'],
      manifest: {
        id: '/',
        name: 'Smart Bartender',
        short_name: 'Smart Bartender',
        description: 'Smart Bartender — recipes, shelves and BLE control for your ESP32-S3 bartender machine',
        theme_color: '#070c12',
        background_color: '#070c12',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        icons: [
          {
            src: 'icons/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: 'icons/maskable-icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'maskable',
          },
          {
            src: 'icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
          },
          {
            src: 'icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        globIgnores: ['ingredients/**', 'drinks/**', 'qa.html'],
        navigateFallbackDenylist: [],
        runtimeCaching: [
          {
            urlPattern: /\/ingredients\/[^/]+\.(?:jpg|jpeg|png|webp)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'ingredient-images',
              expiration: { maxEntries: 220, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
          {
            urlPattern: /\/drinks\/[^/]+\.(?:jpg|jpeg|png|webp)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'drink-images',
              expiration: { maxEntries: 120, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
  },
});
