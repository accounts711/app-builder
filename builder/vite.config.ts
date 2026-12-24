import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// In development Vite serves the React app and forwards /api, /nocodb, /n8n and the portal pages (/portal, /portal-draft,
// /portal-api, /portal-api-draft: a prefix match covers all four) to the app server
// (server/index.mjs, port 8787), which holds the secrets. In production the app server serves everything.
const api = { target: 'http://localhost:8787', changeOrigin: false }
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': api, '/nocodb': api, '/n8n': api, '/portal': api, '/auth': api } },
})
