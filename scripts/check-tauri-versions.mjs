// Avant `tauri build` (npm run app:build) : les greffons Tauri installés dans node_modules ont-ils
// la même version majeure et mineure que les crates de Cargo.lock ? Sinon, `tauri build` s'arrête
// sur « Found version mismatched Tauri packages » ; on dit ici quoi faire.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fromNpmLock, mismatches } from './lib/tauriVersions.mjs';

const cargoLock = readFileSync('Cargo.lock', 'utf8');
const installed = (name) => {
  const file = join('node_modules', name, 'package.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : undefined;
};

const inLock = mismatches(cargoLock, fromNpmLock(readFileSync('package-lock.json', 'utf8')));
const inModules = mismatches(cargoLock, installed);
if (inLock.length) {
  console.error('Paquets Tauri désalignés dans le dépôt (Cargo.lock et package-lock.json) :');
  for (const line of inLock) console.error(`  ${line}`);
  process.exit(1);
}
if (inModules.length) {
  console.error('node_modules est en retard sur package-lock.json :');
  for (const line of inModules) console.error(`  ${line}`);
  console.error('Lancez `npm ci` (ou `npm install`), puis relancez `npm run app:build`.');
  process.exit(1);
}
