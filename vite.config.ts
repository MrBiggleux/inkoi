import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';
import { configDefaults, defineConfig } from 'vitest/config';

// Défini par `tauri android dev` / `tauri ios dev` pour exposer le serveur au téléphone.
const host = process.env.TAURI_DEV_HOST;

// Kit du Bestiaire (sous-module `vendor/bestiaire`, docs/ARCHITECTURE.md) : paquets
// `@bestiaire/*`, lus dans leurs sources (aucune étape de build).
const kit = fileURLToPath(new URL('./vendor/bestiaire/packages', import.meta.url));

// Version de l'application (package.json, tenu par release-please) : notes de version (#74).
const { version } = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as {
  version: string;
};

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: [
      { find: /^@bestiaire\/([^/]+)$/, replacement: `${kit}/$1/src/index.ts` },
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
    ],
    // Une seule copie de React, celle de l'application.
    dedupe: ['react', 'react-dom'],
  },
  // Tauri attend un port fixe et affiche ses propres erreurs Rust.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: 'ws', host, port: 1421 } : undefined,
    watch: { ignored: ['**/src-tauri/**', '**/target/**', '**/vendor/bestiaire/target/**'] },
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
    // Le kit a ses propres tests, lancés dans son dépôt.
    exclude: [...configDefaults.exclude, 'vendor/**'],
  },
});
