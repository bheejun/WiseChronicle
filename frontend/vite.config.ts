import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const headers = { 'X-Api-Key': process.env.WC_API_KEY || 'local-development-key' }
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    strictPort: true,
    proxy: {
      '^/api/v1/projects/[^/]+/(mappings|mapping-events|mapping-resolutions|entities|labels|annotations|annotation-events)': { target: 'http://127.0.0.1:8084', headers },
      '^/api/v1/projects/[^/]+/(timeline|history-stats|records|quarantine|identifiers)': { target: 'http://127.0.0.1:8083', headers },
      '^/api/v1/projects/[^/]+/(jobs|collection-events|sources/[^/]+/(uploads|collections))': { target: 'http://127.0.0.1:8082', headers },
      '/api': { target: 'http://127.0.0.1:8081', headers },
    },
  },
})
