// Avant `tauri build` sous Windows (npm run app:build, et le workflow de publication) : l'installateur
// MSI (WiX) refuse une préversion comme `0.2.0-beta.3` (« optional pre-release identifier in app
// version must be numeric-only »). On lui donne une version en nombres (`0.2.0.3`) par
// `src-tauri/tauri.windows.conf.json`, que Tauri lit de lui-même sous Windows. Ce fichier n'est
// pas suivi par git : il est réécrit à chaque compilation, et retiré quand la version n'est plus
// une préversion. Ailleurs que sous Windows, rien n'est fait (`--toujours` pour l'essayer).
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { versionMsi } from '../lib/publication.mjs';

const FICHIER = 'src-tauri/tauri.windows.conf.json';

if (process.platform === 'win32' || process.argv.includes('--toujours')) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const msi = versionMsi(version);
  if (msi) {
    const config = { bundle: { windows: { wix: { version: msi } } } };
    writeFileSync(FICHIER, `${JSON.stringify(config, null, 2)}\n`);
    console.log(
      `Préversion ${version} : l'installateur MSI portera la version ${msi} (${FICHIER}).`,
    );
  } else {
    rmSync(FICHIER, { force: true });
  }
}
