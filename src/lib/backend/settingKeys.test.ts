import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { engineSettingKeys } from '@/test/engineSettings';

/*
 * Chaque réglage que l'interface lit ou écrit (`backend.getSetting` / `setSetting`) doit être
 * dans la liste du moteur (`src-tauri/src/settings_access.rs`) : il refuse les autres. Le moteur
 * de démonstration, lui, accepte tout : un réglage oublié ne se voit ni dans `npm run dev` ni dans
 * les tests, seulement dans l'application installée. Oublier `ui.followPage` et `ui.formatBar` a
 * ainsi fait échouer toute la lecture du thème à chaque lancement (le thème « remis à zéro »).
 *
 * Le test lit les sources : une clé est une chaîne, ou une constante déclarée dans le même fichier
 * ou exportée ailleurs. Une clé calculée se déclare dans `COMPUTED`, avec ce qui la vérifie.
 */
const SRC = path.resolve(import.meta.dirname, '../..');

/** Clés calculées : `fichier` → ce qui les couvre. */
const COMPUTED: Record<string, string> = {
  // `KNOWN_PROFILE_KEYS.map(...)` : clés vérifiées par `store/theme.restart.test.ts`, dont le
  // moteur simulé refuse ce que le vrai refuse.
  'store/theme.ts': 'key',
};

/**
 * Réglages refusés par le moteur depuis leur création, hors du thème, laissés à leur auteur : les
 * autoriser les fait aussi entrer dans l'archive « toutes mes données ». À retirer d'ici dès
 * qu'ils sont dans la liste du moteur (le test l'exige).
 */
const KNOWN_GAPS = ['mentions.people'];

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return sources(file);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [file] : [];
  });
}

const CONSTANT = /(export\s+)?const\s+(\w+)(?:\s*:\s*[^=]+)?\s*=\s*'([^']+)'/g;
const CALL = /\b[gs]etSetting(?:<[^(]*>)?\(\s*('[^']*'|[\w.]+)/g;

function settingKeysOfTheInterface() {
  const files = sources(SRC)
    // Le contrat et les moteurs déclarent `getSetting`, ils ne lisent aucun réglage précis.
    .filter((file) => !/[\\/]lib[\\/]backend[\\/]/.test(file) && !/[\\/]test[\\/]/.test(file))
    .map((file) => ({ file: path.relative(SRC, file), text: readFileSync(file, 'utf8') }));
  const exported = new Map<string, string>();
  for (const { text } of files)
    for (const [, isExported, name, value] of text.matchAll(CONSTANT))
      if (isExported) exported.set(name, value);

  const keys = new Map<string, string>();
  const unresolved: string[] = [];
  for (const { file, text } of files) {
    const local = new Map([...text.matchAll(CONSTANT)].map(([, , name, value]) => [name, value]));
    for (const [, argument] of text.matchAll(CALL)) {
      const key = argument.startsWith("'")
        ? argument.slice(1, -1)
        : (local.get(argument) ?? exported.get(argument));
      if (key) keys.set(key, file);
      else if (COMPUTED[file.replaceAll('\\', '/')] !== argument)
        unresolved.push(`${file} : ${argument}`);
    }
  }
  return { keys, unresolved };
}

describe('réglages lus et écrits par l’interface', () => {
  const allowed = engineSettingKeys();
  const { keys, unresolved } = settingKeysOfTheInterface();

  it('la liste du moteur se lit, et l’interface a des réglages', () => {
    expect(allowed).toContain('ui.theme');
    expect(allowed).toContain('quickNote.draftFiles');
    expect(keys.size).toBeGreaterThan(20);
    expect([...keys.keys()]).toContain('ui.theme');
  });

  it('chaque clé se lit dans les sources (chaîne ou constante), ou est déclarée calculée', () => {
    expect(unresolved).toEqual([]);
  });

  it('chaque réglage est accepté par le moteur', () => {
    const refused = [...keys]
      .filter(([key]) => !allowed.has(key) && !KNOWN_GAPS.includes(key))
      .map(([key, file]) => `${key} (${file})`);
    expect(refused).toEqual([]);
  });

  it('un réglage connu comme refusé l’est encore : sinon, le retirer de KNOWN_GAPS', () => {
    for (const key of KNOWN_GAPS) {
      expect(keys.has(key), key).toBe(true);
      expect(allowed.has(key), key).toBe(false);
    }
  });
});
