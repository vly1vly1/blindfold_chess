import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// GitHub Pages serves a project site from /<repo>/, so the deploy workflow sets
// BASE_PATH=/blindfold_chess/. Local dev, preview and root-hosted deploys
// (Cloudflare, Vercel) leave it unset and get '/'.
const base = process.env.BASE_PATH ?? '/';

// Shown at the foot of the home screen, so anyone can check which deploy they
// are running. CI sets GITHUB_SHA; local builds say "dev".
const version = `${process.env.GITHUB_SHA?.slice(0, 7) ?? 'dev'} · ${new Date()
  .toISOString()
  .slice(0, 10)}`;

export default defineConfig({
  base,
  define: { __APP_VERSION__: JSON.stringify(version) },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      // src/pwa.ts registers the worker itself, so updates reach a page that
      // stays open instead of waiting for the next cold start.
      injectRegister: false,
      strategies: 'generateSW',
      includeAssets: ['favicon.svg'],
      workbox: {
        // A new version takes over at once instead of waiting for every tab
        // and home-screen instance to close (on a phone, that can be never).
        // Stated outright: with injectRegister off the plugin drops them.
        skipWaiting: true,
        clientsClaim: true,
        // Deep links must resolve offline in an SPA.
        navigateFallback: `${base}index.html`,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      },
      manifest: {
        name: 'Blindfold — chess board trainer',
        short_name: 'Blindfold',
        description:
          'Learn the chess board by heart, from square names to blindfold play.',
        theme_color: '#16181d',
        background_color: '#16181d',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-512-maskable.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
});
