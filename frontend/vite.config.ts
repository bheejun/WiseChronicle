import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    rollupOptions: {
      output: {
        // Libraries change far less often than app code, so separate chunks stay cached across releases.
        manualChunks(id) {
          if (!id.includes('node_modules')) return
          if (/[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/.test(id)) return 'react'
          if (/[\\/]node_modules[\\/](@radix-ui|radix-ui|@floating-ui|react-remove-scroll|react-remove-scroll-bar|react-style-singleton|use-callback-ref|use-sidecar|aria-hidden|get-nonce|detect-node-es|tslib)[\\/]/.test(id)) return 'radix'
          return 'vendor'
        },
      },
    },
  },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '^/api/v1/projects/[^/]+/(mappings|mapping-events|mapping-resolutions|entities|labels|annotations|annotation-events|studio)': { target: 'http://127.0.0.1:8084' },
      '^/api/v1/projects/[^/]+/(timeline|history-stats|records|quarantine|identifiers)': { target: 'http://127.0.0.1:8083' },
      '^/api/v1/projects/[^/]+/(jobs|collection-events|sources/[^/]+/(uploads|collections|push))': { target: 'http://127.0.0.1:8082' },
      '/api': { target: 'http://127.0.0.1:8081' },
    },
  },
})
