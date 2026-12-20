import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      workbox: {
        cleanupOutdatedCaches: true
      },
      manifest: {
        name: 'Boundary Tag',
        short_name: 'Boundary',
        description: 'Private digital tagging game',
        theme_color: '#092a25',
        background_color: '#092a25',
        display: 'standalone',
        icons: []
      }
    })
  ]
})
