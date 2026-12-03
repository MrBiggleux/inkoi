// Avant `tauri build` (npm run app:build, et le workflow de publication) : deux formats d'installateur
// refusent une préversion comme `0.2.0-beta.3`.
// - Windows : le MSI (WiX) s'arrête sur « optional pre-release identifier in app version must be
//   numeric-only » ; il reçoit une version en nombres (`0.2.0.3`).
// - Linux : le paquet RPM s'arrête sur « invalid version … contains invalid character » ; il n'est
//   pas produit, restent le paquet deb et l'AppImage.
// Le réglage passe par `src-tauri/tauri.windows.conf.json` ou `tauri.linux.conf.json`, que Tauri lit
// de lui-même sur ce système. Ces fichiers ne sont pas suivis par git : réécrits à chaque
// compilation, et retirés quand la version n'est plus une préversion. Sous macOS, rien n'est fait.
// `--systeme win32|linux` : pour l'essayer depuis un autre système.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { configDePreversion } from './lib/publication.mjs';

const FICHIERS = {
  win32: 'src-tauri/tauri.windows.conf.json',
  linux: 'src-tauri/tauri.linux.conf.json',
};

const demande = process.argv.indexOf('--systeme');
const systeme = demande === -1 ? process.platform : process.argv[demande + 1];
const fichier = FICHIERS[systeme];

if (fichier) {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
  const config = configDePreversion(version, systeme);
  if (config) {
    writeFileSync(fichier, `${JSON.stringify(config, null, 2)}\n`);
    console.log(`Préversion ${version} : ${fichier} écrit.`);
    console.log(JSON.stringify(config));
  } else {
    rmSync(fichier, { force: true });
  }
}
