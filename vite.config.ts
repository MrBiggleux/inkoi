import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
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

/**
 * Données de pdf.js (#108) servies sous `/pdfjs/` : décodeurs d'images (wasm, et leur repli en
 * JavaScript), CMaps des PDF asiatiques et polices standard. En développement, lues dans
 * `node_modules` ; au build, copiées dans `dist/pdfjs/`. Aucune ressource n'est chargée d'Internet.
 */
const ROOT = 'node_modules/pdfjs-dist';
const FOLDERS: Record<string, (name: string) => boolean> = {
  // Pas de `quickjs` : les scripts des formulaires PDF ne sont jamais exécutés.
  wasm: (name) => !name.startsWith('quickjs'),
  cmaps: () => true,
  standard_fonts: () => true,
};
const TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
  '.bcmap': 'application/octet-stream',
};

function files(): { path: string; source: string }[] {
  return Object.entries(FOLDERS).flatMap(([folder, keep]) =>
    readdirSync(join(ROOT, folder))
      .filter((name) => keep(name) && statSync(join(ROOT, folder, name)).isFile())
      .map((name) => ({ path: `${folder}/${name}`, source: join(ROOT, folder, name) })),
  );
}

function pdfjsData(): Plugin {
  return {
    name: 'inkoi-pdfjs-data',
    configureServer(server) {
      server.middlewares.use('/pdfjs/', (req, res, next) => {
        const path = decodeURIComponent((req.url ?? '').split('?')[0]).replace(/^\/+/, '');
        const found = files().find((f) => f.path === path);
        if (!found) return next();
        const ext = path.slice(path.lastIndexOf('.'));
        res.setHeader('Content-Type', TYPES[ext] ?? 'application/octet-stream');
        res.end(readFileSync(found.source));
      });
    },
    generateBundle() {
      for (const { path, source } of files())
        this.emitFile({ type: 'asset', fileName: `pdfjs/${path}`, source: readFileSync(source) });
    },
  };
}

export default defineConfig({
  plugins: [react(), pdfjsData()],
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
    // La machine de GitHub est trois à huit fois plus lente que le poste (variable `CI`, posée
    // par GitHub Actions) : un essai d'une seconde ici y a pris de 3 à 9 s selon les jours, et le
    // délai de 5 s a fait échouer la publication de la 0.2.0-beta.12 sur un essai juste. Le délai
    // n'est pas une mesure : un essai bloqué échoue toujours, quatre fois plus tard. Sur le poste
    // il reste à 5 s ; un essai lourd garde son propre délai en dernier argument.
    testTimeout: process.env.CI ? 20_000 : 5_000,
    // Le kit a ses propres tests, lancés dans son dépôt. Les dossiers de travail des sessions
    // Claude Code sont des copies du dépôt : leurs tests se lancent depuis chacun d'eux.
    exclude: [...configDefaults.exclude, 'vendor/**', '.claude/worktrees/**'],
  },
});
