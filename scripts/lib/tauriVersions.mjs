// Versions des paquets Tauri : `tauri build` refuse de compiler quand un greffon n'a pas la même
// version majeure et mineure côté npm (`@tauri-apps/plugin-x`) et côté Rust (`tauri-plugin-x`),
// ou quand `@tauri-apps/api` ne suit pas la crate `tauri`. Vérifié par un test, pour que l'écart
// se voie avant la compilation sur le poste de l'auteur.

/** `tauri-plugin-notification` → `@tauri-apps/plugin-notification`, `tauri` → `@tauri-apps/api`. */
export const npmName = (crate) =>
  crate === 'tauri'
    ? '@tauri-apps/api'
    : crate.startsWith('tauri-plugin-')
      ? `@tauri-apps/${crate.slice('tauri-'.length)}`
      : null;

/** Versions des crates `tauri` et `tauri-plugin-*` lues dans Cargo.lock. */
export function cargoVersions(lock) {
  const versions = new Map();
  for (const [, name, version] of lock.matchAll(
    /\[\[package\]\]\nname = "([^"]+)"\nversion = "([^"]+)"/g,
  ))
    if (npmName(name)) versions.set(name, version);
  return versions;
}

const minor = (version) => version.split('.').slice(0, 2).join('.');

/**
 * Écarts entre les crates de Cargo.lock et les paquets npm ; `npmVersion(nom)` lit la version
 * dans package-lock.json (test) ou dans node_modules (avant `tauri build`).
 */
export function mismatches(cargoLock, npmVersion) {
  const found = [];
  for (const [crate, version] of cargoVersions(cargoLock)) {
    const npm = npmVersion(npmName(crate));
    if (npm && minor(npm) !== minor(version))
      found.push(`${crate} (${version}) : ${npmName(crate)} (${npm})`);
  }
  return found;
}

/** Version d'un paquet d'après package-lock.json. */
export const fromNpmLock = (npmLock) => {
  const packages = JSON.parse(npmLock).packages ?? {};
  return (name) => packages[`node_modules/${name}`]?.version;
};
