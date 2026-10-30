import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Défini par `tauri android dev` / `tauri ios dev` pour exposer le serveur au téléphone.
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  // Tauri attend un port fixe et affiche ses propres erreurs Rust.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**', '**/target/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: 'es2022',
    sourcemap: !!process.env.TAURI_ENV_DEBUG,
    // pdfmake et ses polices (~1,6 Mo) ne sont chargés qu'au premier export PDF.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    environment: 'jsdom',
    // Palettes lues par features/theme/themes.test.ts (contrastes) ; les autres styles restent ignorés.
    css: { include: /themes\.css/ },
    // Interface en français pendant les tests, quelle que soit la langue de la machine.
    setupFiles: ['./src/test/setup.ts'],
  },
});
