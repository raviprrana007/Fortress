import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

const STRICT_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none';"

const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss: http://localhost:*; object-src 'none'; base-uri 'none'; form-action 'none';"

const PREVIEW_HEADERS = {
  'Content-Security-Policy': STRICT_CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
}

const DEV_HEADERS = {
  ...PREVIEW_HEADERS,
  'Content-Security-Policy': `${DEV_CSP} frame-ancestors 'none';`,
}

/**
 * Allows Vite's inline React Fast Refresh preamble and HMR WebSocket in `vite` dev mode
 * while preserving the strict production CSP meta tag in `index.html` and `dist/index.html`.
 */
function devCspRelaxPlugin(): Plugin {
  return {
    name: 'fortress-dev-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      return html.replace(
        /<meta\s+http-equiv="Content-Security-Policy"\s+content="[^"]*"\s*\/?>/i,
        `<meta http-equiv="Content-Security-Policy" content="${DEV_CSP}" />`
      )
    },
  }
}

export default defineConfig({
  plugins: [
    react(),
    devCspRelaxPlugin(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png', 'delete-vault-confirm.svg'],
      manifest: {
        name: 'Fortress — Password Manager',
        short_name: 'Fortress',
        description: 'Enterprise-grade encrypted password manager with zero-knowledge architecture',
        theme_color: '#0b081c',
        background_color: '#0b081c',
        display: 'standalone',
        orientation: 'any',
        scope: '/',
        start_url: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-maskable-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ]
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,svg,png}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallbackDenylist: [/^\/api\//],
        // Never cache decrypted API/vault payloads or external runtime state
        runtimeCaching: [],
      },
      devOptions: { enabled: false }
    })
  ],
  server: {
    headers: DEV_HEADERS,
  },
  preview: {
    headers: PREVIEW_HEADERS,
  },
  resolve: {
    alias: { '@': path.resolve(__dirname, './src') }
  },
  build: {
    target: 'esnext',
  }
})
