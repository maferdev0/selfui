import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/**
 * Consola: raíz `src/web`, salida `dist/web` (la sirve el servidor en el host de admin).
 * En `npm run dev` el servidor reenvía a este en :5173 y el websocket de HMR va directo acá.
 */
export default defineConfig({
  root: 'src/web',
  base: '/',
  plugins: [react(), tailwindcss()],
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
    assetsDir: 'assets',
    // Sin `data:` en línea para fuentes: la CSP sí lo permite en imágenes, pero así todo queda con hash.
    assetsInlineLimit: 0,
  },
  server: {
    port: 5173,
    strictPort: true,
    host: '127.0.0.1',
    hmr: { host: 'localhost', clientPort: 5173 },
  },
})
