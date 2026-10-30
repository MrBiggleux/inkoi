import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cargoVersions, fromNpmLock, mismatches, npmName } from './tauriVersions.mjs';

const cargo = (entries) =>
  entries
    .map(([name, version]) => `[[package]]\nname = "${name}"\nversion = "${version}"\n`)
    .join('\n');
const npm = (entries) =>
  fromNpmLock(
    JSON.stringify({
      packages: Object.fromEntries(
        entries.map(([name, version]) => [`node_modules/${name}`, { version }]),
      ),
    }),
  );

describe('versions des paquets Tauri', () => {
  it('nom npm de chaque crate', () => {
    expect(npmName('tauri')).toBe('@tauri-apps/api');
    expect(npmName('tauri-plugin-notification')).toBe('@tauri-apps/plugin-notification');
    expect(npmName('tauri-build')).toBeNull();
    expect(npmName('serde')).toBeNull();
  });

  it('signale un écart de version mineure, pas de correctif', () => {
    const lock = cargo([
      ['tauri', '2.12.4'],
      ['tauri-plugin-notification', '2.8.0'],
      ['tauri-plugin-opener', '2.7.2'],
      ['tauri-plugin-fs', '2.7.1'],
    ]);
    expect([...cargoVersions(lock).keys()]).toHaveLength(4);
    expect(
      mismatches(
        lock,
        npm([
          ['@tauri-apps/api', '2.12.1'],
          ['@tauri-apps/plugin-notification', '2.7.0'],
          ['@tauri-apps/plugin-opener', '2.7.2'],
        ]),
      ),
    ).toEqual(['tauri-plugin-notification (2.8.0) : @tauri-apps/plugin-notification (2.7.0)']);
  });

  // Le contrôle de `tauri build`, avant la compilation : Cargo.lock et package-lock.json alignés.
  it('Cargo.lock et package-lock.json du dépôt sont alignés', () => {
    expect(
      mismatches(
        readFileSync('Cargo.lock', 'utf8'),
        fromNpmLock(readFileSync('package-lock.json', 'utf8')),
      ),
    ).toEqual([]);
  });
});
