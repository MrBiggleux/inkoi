// Garde-fou de la publication : une crate qui prend la version commune de l'espace de travail
// (`version.workspace = true`) doit être citée dans `release-please-config.json`. Sinon son
// entrée de `Cargo.lock` garde l'ancienne version après une publication, et chaque compilation
// réécrit ce fichier (vu avec `inkoi-book` à la 0.2.0-beta.1).
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '..', '..');
const read = (...parts: string[]) => readFileSync(path.join(ROOT, ...parts), 'utf8');

/** Crates de l'espace de travail (`crates/*` et `src-tauri`) qui suivent la version commune. */
function sharedVersionCrates(): string[] {
  const dirs = [
    ...readdirSync(path.join(ROOT, 'crates')).map((name) => path.join('crates', name)),
    'src-tauri',
  ];
  return dirs
    .filter((dir) => existsSync(path.join(ROOT, dir, 'Cargo.toml')))
    .map((dir) => read(dir, 'Cargo.toml'))
    .filter((manifest) => /^version\.workspace\s*=\s*true/m.test(manifest))
    .map((manifest) => /^name\s*=\s*"([^"]+)"/m.exec(manifest)![1])
    .sort();
}

describe('configuration de release-please', () => {
  const crates = sharedVersionCrates();

  it('cite dans Cargo.lock chaque crate qui suit la version commune', () => {
    const config = JSON.parse(read('release-please-config.json')) as {
      packages: Record<string, { 'extra-files': { path?: string; jsonpath?: string }[] }>;
    };
    const cited = config.packages['.']['extra-files']
      .filter((file) => file.path === 'Cargo.lock')
      .map((file) => /@\.name\.value == '([^']+)'/.exec(file.jsonpath ?? '')?.[1])
      .sort();
    expect(crates.length).toBeGreaterThan(0);
    expect(cited).toEqual(crates);
  });

  it('garde dans Cargo.lock la version commune pour ces crates', () => {
    const version = /^version\s*=\s*"([^"]+)"\s*# x-release-please-version/m.exec(
      read('Cargo.toml'),
    )![1];
    const lock = read('Cargo.lock');
    const locked = Object.fromEntries(
      crates.map((name) => [
        name,
        new RegExp(`\\[\\[package\\]\\]\\nname = "${name}"\\nversion = "([^"]+)"`).exec(lock)?.[1],
      ]),
    );
    expect(locked).toEqual(Object.fromEntries(crates.map((name) => [name, version])));
  });
});
