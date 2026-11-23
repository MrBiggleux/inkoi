import type { HeadingRole, ManuscriptHeading } from '@/lib/types';

/**
 * Découpage d'un manuscrit (L1.11), côté interface : rôles choisis par l'auteur, à partir des
 * rôles proposés par le cœur. Logique pure, testée.
 */

export type Roles = ReadonlyMap<number, HeadingRole>;

export const ROLES: readonly HeadingRole[] = ['part', 'chapter', 'section', 'text'];

export const initialRoles = (headings: readonly ManuscriptHeading[]): Map<number, HeadingRole> =>
  new Map(headings.map((h) => [h.index, h.role]));

/** Niveaux présents, du plus haut au plus bas, avec leur nombre de titres. */
export function levels(headings: readonly ManuscriptHeading[]): { level: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const h of headings) counts.set(h.level, (counts.get(h.level) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([level, count]) => ({ level, count }));
}

/** Rôle commun des titres d'un niveau, ou `null` s'ils n'ont pas tous le même. */
export function levelRole(
  headings: readonly ManuscriptHeading[],
  roles: Roles,
  level: number,
): HeadingRole | null {
  const set = new Set(headings.filter((h) => h.level === level).map((h) => roles.get(h.index)));
  return set.size === 1 ? ([...set][0] ?? null) : null;
}

/** Donne `role` à tous les titres d'un niveau. */
export function setLevelRole(
  headings: readonly ManuscriptHeading[],
  roles: Roles,
  level: number,
  role: HeadingRole,
): Map<number, HeadingRole> {
  const next = new Map(roles);
  for (const h of headings) if (h.level === level) next.set(h.index, role);
  return next;
}

/** Nombre de pages qui seront créées, par rôle. */
export function summary(headings: readonly ManuscriptHeading[], roles: Roles) {
  const out = { part: 0, chapter: 0, section: 0, text: 0 };
  for (const h of headings) out[roles.get(h.index) ?? 'text']++;
  return out;
}

/**
 * Profondeur d'affichage de chaque titre dans l'aperçu : les chapitres sous la dernière partie,
 * les intertitres sous le dernier chapitre.
 */
export function depths(headings: readonly ManuscriptHeading[], roles: Roles): Map<number, number> {
  const out = new Map<number, number>();
  let inPart = false;
  for (const h of headings) {
    const role = roles.get(h.index) ?? 'text';
    if (role === 'part') inPart = true;
    const base = role === 'part' ? 0 : role === 'chapter' ? 1 : 2;
    out.set(h.index, inPart || role === 'part' ? base : Math.max(0, base - 1));
  }
  return out;
}

/** Plan envoyé au cœur : tous les titres et leur rôle. */
export const planRoles = (roles: Roles): Record<number, HeadingRole> =>
  Object.fromEntries(roles.entries()) as Record<number, HeadingRole>;
