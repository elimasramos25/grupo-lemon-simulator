import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// base './' permite abrir o build no Electron (file://), no Capacitor e no GitHub Pages
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { outDir: 'dist', chunkSizeWarningLimit: 1200 },
  test: { environment: 'node', include: ['src/**/*.test.ts'] }
});
