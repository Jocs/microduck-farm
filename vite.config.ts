import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src/web', import.meta.url)) } },
  server: {
    host: '127.0.0.1',
    strictPort: true,
    // Generated reports and native build outputs can contain thousands of
    // HTML files. They must not trigger page reloads during a live demo.
    watch: { ignored: ['**/.work/**', '**/src-tauri/target/**'] },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:' + (process.env.FARM_PORT || '8787'),
        ws: true,
        changeOrigin: true,
      },
    },
  },
  build: { target: 'es2022', sourcemap: false, assetsInlineLimit: 1024 },
  worker: { format: 'es' },
})
