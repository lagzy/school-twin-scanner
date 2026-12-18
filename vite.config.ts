import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Relative base: the build runs from any GitHub Pages sub-path without rebuilding.
  base: './',
  plugins: [
    react(),
    VitePWA({
      // A new version waits until the app has been closed completely, so a running
      // scan session never loses the code chunks it still needs.
      registerType: 'prompt',
      injectRegister: 'auto',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'School Twin Scanner',
        short_name: 'Twin Scanner',
        description:
          'Collect photos, sensor readings, measurements and corrections for a 3D reconstruction. All data stays on the device.',
        lang: 'en',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#0f1720',
        theme_color: '#0f1720',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,webmanifest}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    target: ['es2020', 'safari14'],
    sourcemap: false,
    // three.js is one chunk of about 660 kB that only loads when a 3D model is opened.
    chunkSizeWarningLimit: 700,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    setupFiles: ['tests/setup.ts'],
    // One worker: the machines this runs on are small.
    fileParallelism: false,
  },
});
