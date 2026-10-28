// Aligne la version de l'app sur un tag Git : `node scripts/set-version.mjs v1.2.3`.
// Met à jour package.json (lu par Tauri) et Cargo.toml (crates Rust).
import { readFileSync, writeFileSync } from 'node:fs';

const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME ?? '';
const match = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag);
if (!match) {
  console.error(`Tag de version invalide : « ${tag} » (attendu : vX.Y.Z)`);
  process.exit(1);
}
const version = match[1];

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
pkg.version = version;
writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);

const cargo = readFileSync('Cargo.toml', 'utf8');
const updated = cargo.replace(
  /(\[workspace\.package\][^[]*?\nversion = )"[^"]*"/,
  `$1"${version}"`,
);
if (updated === cargo && !cargo.includes(`version = "${version}"`)) {
  console.error('Impossible de trouver la version dans [workspace.package] de Cargo.toml');
  process.exit(1);
}
writeFileSync('Cargo.toml', updated);

console.log(`Version fixée à ${version}`);
