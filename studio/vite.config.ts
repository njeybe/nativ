import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      injectRegister: 'script-defer',
      registerType: 'prompt',
      includeAssets: ['apple-touch-icon.png', 'mark.svg'],
      manifest: {
        id: './',
        name: 'nativ Studio',
        short_name: 'nativ',
        description: 'Follow your agents and choose models for future runs.',
        display: 'standalone',
        start_url: './',
        scope: './',
        theme_color: '#080a0f',
        background_color: '#080a0f',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        importScripts: ['/notifications.js'],
        globPatterns: ['**/*.{html,js,css,woff2,svg,png,webmanifest}'],
        navigateFallbackDenylist: [/^\/api\//],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
})
