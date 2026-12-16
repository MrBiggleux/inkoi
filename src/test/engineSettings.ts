import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { LibraryChange } from '@/features/decor/collections';
import { applyLibraryChange } from '@/lib/backend/demoDecorLibrary';

/**
 * Réglages que le moteur accepte de lire et d'écrire pour l'interface, lus dans leur source :
 * `src-tauri/src/settings_access.rs` (`UI_KEYS`, plus la configuration de l'IA). Le moteur de
 * démonstration et les moteurs simulés des tests acceptent n'importe quelle clé ; le vrai refuse
 * une clé absente de cette liste (`settingNotAllowed`), à la lecture comme à l'écriture.
 *
 * Aide de test : un test qui simule le moteur avec `refusingEngine` voit ce que voit
 * l'application réelle, sans compiler le Rust.
 */
const SOURCE = path.resolve(import.meta.dirname, '../../src-tauri/src/settings_access.rs');
/** Constantes Rust citées dans la liste à la place d'une chaîne. */
const CONSTANTS: Record<string, string> = {
  // `inkoi_core::citations::QUICK_NOTE_DRAFT_KEY` (crates/inkoi-core/src/citations.rs).
  'inkoi_core::citations::QUICK_NOTE_DRAFT_KEY': 'quickNote.draftFiles',
};

export function engineSettingKeys(): Set<string> {
  const rust = readFileSync(SOURCE, 'utf8');
  const start = rust.indexOf('const UI_KEYS');
  const list = rust.slice(start, rust.indexOf('];', start));
  // i18n-ignore : message d'un test, jamais affiché.
  if (start < 0 || !list) throw new Error('UI_KEYS introuvable dans settings_access.rs');
  const keys = new Set<string>(['ai.provider']);
  for (const line of list.split('\n').slice(1)) {
    const entry = line
      .replace(/\/\/.*$/, '')
      .trim()
      .replace(/,$/, '');
    if (!entry) continue;
    const text = /^"([^"]+)"$/.exec(entry)?.[1] ?? CONSTANTS[entry];
    // i18n-ignore : message d'un test, jamais affiché.
    if (!text) throw new Error(`Entrée de UI_KEYS non reconnue : ${entry}`);
    keys.add(text);
  }
  return keys;
}

/**
 * Moteur simulé qui refuse, comme le vrai, tout réglage absent de la liste : la lecture et
 * l'écriture échouent avec l'erreur structurée `settingNotAllowed`.
 */
export function refusingEngine(settings: Map<string, unknown>) {
  const allowed = engineSettingKeys();
  const check = (key: string) => {
    if (!allowed.has(key)) throw { code: 'settingNotAllowed', subject: key };
  };
  return {
    getSetting: async (key: string) => {
      check(key);
      return settings.get(key) ?? null;
    },
    setSetting: async (key: string, value: unknown) => {
      check(key);
      // Comme le moteur : la valeur est enregistrée en JSON, relue sans lien avec l'objet écrit.
      settings.set(key, JSON.parse(JSON.stringify(value)));
    },
    decorLibraryChange: async (change: LibraryChange) => {
      const changed = applyLibraryChange(settings.get('decor.library'), change);
      settings.set('decor.library', JSON.parse(JSON.stringify(changed.images)));
      return JSON.parse(JSON.stringify(changed)) as typeof changed;
    },
  };
}
