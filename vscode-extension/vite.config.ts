// Sandbox: `npm run dev` apre la webview nel browser e la alimenta con i file veri di ~/.claude.
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

import { readAgentDetail, readSnapshot } from './src/core/reader'

function claudeApi(): Plugin {
  return {
    name: 'brigata-api',
    configureServer(server) {
      server.middlewares.use('/api/snapshot', (_req, res) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(readSnapshot()))
      })
      server.middlewares.use('/api/agent', (req, res) => {
        const u = new URL(req.url ?? '', 'http://x')
        const detail = readAgentDetail(u.searchParams.get('run') ?? '', u.searchParams.get('agent') ?? '')
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(detail))
      })
    },
  }
}

export default defineConfig({
  root: 'webview',
  plugins: [react(), claudeApi()],
  server: { port: 5199, open: true },
  build: {
    outDir: '../dist/webview',
    emptyOutDir: true,
    rollupOptions: {
      output: { entryFileNames: 'assets/index.js', assetFileNames: 'assets/[name][extname]' },
    },
  },
})
