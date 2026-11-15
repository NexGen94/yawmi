import fs from 'node:fs'
import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

// MOCK_OUT lets parallel agents build to their own folder: MOCK_OUT=../dist-habits npm run build
const OUT = path.resolve(import.meta.dirname, process.env.MOCK_OUT ?? '../dist')

/** The single file is published as design/mock/dist/mock.html. */
function renameToMock(): Plugin {
  return {
    name: 'yawmi-rename-mock',
    apply: 'build',
    closeBundle() {
      const from = path.join(OUT, 'index.html')
      if (fs.existsSync(from)) fs.renameSync(from, path.join(OUT, 'mock.html'))
    },
  }
}

// One self-contained HTML file: everything inlined, routing by #hash only (no paths, no query).
// The only external requests are Google Fonts (Readex Pro, Nunito digits).
export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [react(), tailwindcss(), viteSingleFile({ removeViteModuleLoader: true }), renameToMock()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, './src') } },
  build: { outDir: OUT, emptyOutDir: false, assetsInlineLimit: 100_000_000, cssCodeSplit: false, chunkSizeWarningLimit: 4000 },
})
