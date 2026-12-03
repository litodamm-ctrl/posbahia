import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  optimizeDeps: { exclude: ['@electric-sql/pglite'] },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      output: {
        // El paquete de datos de PGlite (.data) se publica con extensión .wasm porque
        // algunos alojamientos no sirven archivos .data. Solo lo usa el modo demo.
        assetFileNames: (info) => {
          const n = info.names?.[0] || info.name || '';
          return n.endsWith('.data') ? 'assets/[name]-[hash].data.wasm' : 'assets/[name]-[hash][extname]';
        },
      },
    },
  },
  worker: { format: 'es' },
});
