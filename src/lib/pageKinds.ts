import { CURRENT_SCHEMAS, EMPTY_SCHEMAS, PAGE_KINDS } from './generated/core';
import type { Page, PageKind } from './types';

export { PAGE_KINDS };

/**
 * Dernier schéma de contenu que cette version sait lire et écrire, par type : généré depuis
 * `content::current_schema` (crates/inkoi-core). Un schéma plus récent : lecture seule. L'interface
 * ne décide jamais du schéma d'un contenu ; le cœur le pose à l'enregistrement (ADR 0006,
 * ADR 0020 §7).
 */
export const currentSchema = (kind: string): number =>
  isKnownKind(kind) ? CURRENT_SCHEMAS[kind] : 1;

/** Schéma d'une page neuve, sans contenu (`content::empty_schema`). */
export const emptySchema = (kind: string): number => (isKnownKind(kind) ? EMPTY_SCHEMAS[kind] : 1);

/** Type de page connu de cette version (sinon : page écrite par une version plus récente, #94). */
export function isKnownKind(kind: string): kind is PageKind {
  return (PAGE_KINDS as readonly string[]).includes(kind);
}

/**
 * Le contenu de cette page ne peut pas être réécrit ici : type inconnu ou schéma plus récent. Le
 * cœur refuse de toute façon (`readOnlyContent`) ; l'interface n'ouvre donc aucun éditeur.
 */
export function isReadOnlyPage(page: Pick<Page, 'kind' | 'schema'>): boolean {
  return !isKnownKind(page.kind) || page.schema > currentSchema(page.kind);
}
