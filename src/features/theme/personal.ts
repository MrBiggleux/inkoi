import { parseTheme, PRESETS, type Theme } from './tokens';

/**
 * Thèmes personnels (#92, reprend #8) : plusieurs thèmes enregistrés, à renommer, dupliquer,
 * supprimer et partager en pack. Logique pure, testée (`personal.test.ts`).
 */

/** Identifiant d'un thème personnel (distinct des préréglages et de `custom`). */
export const PERSONAL_PREFIX = 'perso-';
export const MAX_PERSONAL_THEMES = 50;
const MAX_NAME = 60;

export const isPersonalId = (id: string) => id.startsWith(PERSONAL_PREFIX);
export const newPersonalId = () => `${PERSONAL_PREFIX}${crypto.randomUUID()}`;

/** Nom nettoyé : espaces rognés, longueur bornée, `fallback` s'il est vide. */
export const cleanName = (name: string, fallback: string) =>
  name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME) || fallback;

/** Nom libre parmi `taken` : « Nom », puis « Nom (2) », « Nom (3) »… (casse ignorée). */
export function uniqueName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((n) => n.toLowerCase()));
  if (!used.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base} (${i})`;
    if (!used.has(candidate.toLowerCase())) return candidate;
  }
}

/** Thèmes personnels lus (réglage `ui.themes`) : chacun relu par `parseTheme`, doublons retirés. */
export function readPersonalThemes(value: unknown): Theme[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  return value
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
    .map((raw) => {
      const theme = parseTheme(raw);
      const id = typeof raw.id === 'string' && isPersonalId(raw.id) ? raw.id : newPersonalId();
      const fallback = PRESETS.find((p) => p.palette === theme.palette)?.name ?? 'Inkoi';
      const name = cleanName(typeof raw.name === 'string' ? raw.name : '', fallback);
      return { ...theme, id, name };
    })
    .filter((t) => !seen.has(t.id) && !!seen.add(t.id))
    .slice(0, MAX_PERSONAL_THEMES);
}

/** Copie d'un thème comme nouveau thème personnel, sous un nom libre. */
export function asPersonal(theme: Theme, name: string, taken: readonly string[]): Theme {
  return { ...structuredClone(theme), id: newPersonalId(), name: uniqueName(name, taken) };
}

/** Le thème actif est-il un préréglage intact ? (rien à enregistrer comme thème personnel) */
export const isPresetTheme = (theme: Theme) => PRESETS.some((p) => p.id === theme.id);
