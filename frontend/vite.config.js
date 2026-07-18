import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { VitePWA } from 'vite-plugin-pwa'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: 'auto',
      registerType: 'autoUpdate',
      pwaAssets: {
        image: 'public/pwa-icon-source.svg',
      },
      manifest: {
        name: 'Günlük Görevler',
        short_name: 'Görevler',
        description: 'Günlük ilaç ve görev takibi',
        start_url: '/',
        display: 'standalone',
        background_color: '#12131A',
        theme_color: '#12131A',
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico}'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
