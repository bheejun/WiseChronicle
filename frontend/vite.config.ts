import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '^/api/v1/projects/[^/]+/(mappings|mapping-events|mapping-resolutions|entities|labels|annotations|annotation-events)': { target: 'http://127.0.0.1:8084' },
      '^/api/v1/projects/[^/]+/(timeline|history-stats|records|quarantine|identifiers)': { target: 'http://127.0.0.1:8083' },
      '^/api/v1/projects/[^/]+/(jobs|collection-events|sources/[^/]+/(uploads|collections))': { target: 'http://127.0.0.1:8082' },
      '/api': { target: 'http://127.0.0.1:8081' },
    },
  },
})
