import { create } from 'zustand';
import type { CellValue, DatabaseContent, Property, Row, RollupFn } from './model';

/*
 * Relations entre bases et cumuls (#128). Une relation garde dans la cellule les identifiants
 * des lignes liées ; un cumul se calcule sur ces lignes. Les bases liées sont chargées par la
 * vue (`useRelatedDatabases`) et rangées ici, par identifiant de page : `cellValue` et
 * `cellText`, purs et appelés partout (affichage, filtres, tris, exports), les y lisent. La base
 * ouverte s'y range aussi, ce qui sert les relations d'une base vers elle-même (dépendances).
 */

const databases = new Map<string, DatabaseContent>();
/** Lignes de chaque base par identifiant : construites une fois par version du contenu. */
const indexes = new WeakMap<DatabaseContent, Map<string, Row>>();

/**
 * Version des bases connues : les cellules de relation et de cumul s'y abonnent pour se
 * redessiner quand une base liée arrive ou change. Astuce React : un store minuscule dont on
 * ne lit qu'un nombre, avec un sélecteur étroit, plutôt qu'un contexte qui redessinerait tout.
 */
export const useRelationVersion = create<{ version: number }>(() => ({ version: 0 }));

/**
 * Range une base (ou l'oublie, `null`). `notify: false` pour la base ouverte elle-même : son
 * changement redessine déjà la vue, une seconde passe serait inutile.
 */
export function setRelatedDatabase(
  pageId: string,
  db: DatabaseContent | null,
  notify = true,
): void {
  if (db ? databases.get(pageId) === db : !databases.has(pageId)) return;
  if (db) databases.set(pageId, db);
  else databases.delete(pageId);
  if (notify) useRelationVersion.setState((s) => ({ version: s.version + 1 }));
}

/** Bases visées par les relations d'une base (elle-même exclue). */
export function relationTargets(db: DatabaseContent, pageId: string): string[] {
  const ids = new Set<string>();
  for (const p of db.properties)
    if (p.type === 'relation' && p.relation?.databaseId && !isSelfRelation(p, pageId))
      ids.add(p.relation.databaseId);
  return [...ids].sort();
}

/** La base a-t-elle des relations ou des cumuls (valeurs qui dépendent d'autres bases) ? */
export const hasRelations = (db: DatabaseContent) =>
  db.properties.some((p) => p.type === 'relation' || p.type === 'rollup');

export const relatedDatabase = (pageId: string | undefined): DatabaseContent | undefined =>
  pageId ? databases.get(pageId) : undefined;

/** Bases connues (tests). */
export function clearRelatedDatabases(): void {
  databases.clear();
  useRelationVersion.setState((s) => ({ version: s.version + 1 }));
}

function rowIndex(db: DatabaseContent): Map<string, Row> {
  let index = indexes.get(db);
  if (!index) {
    index = new Map(db.rows.map((r) => [r.id, r]));
    indexes.set(db, index);
  }
  return index;
}

/** Identifiants d'une cellule de relation (valeur absente ou abîmée : aucun). */
export const relationIds = (value: CellValue | undefined): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** Une relation vers la base elle-même (base liée absente ou vide). */
export const isSelfRelation = (property: Property, pageId?: string) =>
  !property.relation?.databaseId || property.relation.databaseId === pageId;

/** Base visée par une relation : la base elle-même, ou une base chargée (sinon `undefined`). */
export const relationTarget = (db: DatabaseContent, property: Property) =>
  property.relation?.databaseId ? relatedDatabase(property.relation.databaseId) : db;

/** Lignes liées qui existent encore dans la base liée (dans l'ordre de la cellule). */
export function linkedRows(
  db: DatabaseContent,
  property: Property,
  value: CellValue | undefined,
): Row[] {
  const target = relationTarget(db, property);
  if (!target) return [];
  const index = rowIndex(target);
  return relationIds(value).flatMap((id) => index.get(id) ?? []);
}

/** Titre d'une ligne (première propriété `title`). */
export function rowTitle(db: DatabaseContent, row: Row): string {
  const title = db.properties.find((p) => p.type === 'title') ?? db.properties[0];
  const value = title ? row.cells[title.id] : null;
  return typeof value === 'string' ? value : '';
}

/** Titres des lignes liées, pour l'affichage, la recherche et les exports. */
export function relationTitles(
  db: DatabaseContent,
  property: Property,
  value: CellValue | undefined,
): string[] {
  const target = relationTarget(db, property);
  if (!target) return [];
  return linkedRows(db, property, value).map((r) => rowTitle(target, r));
}

/**
 * Valeur d'un cumul : `count` compte les lignes liées ; les autres calculs portent sur les
 * nombres de la propriété choisie (les cases cochées comptent pour 1 avec `sum`). `null` sans
 * ligne liée à calculer, base liée pas encore chargée ou relation supprimée.
 */
export function rollupValue(
  db: DatabaseContent,
  row: Row,
  property: Property,
  valueOf: (db: DatabaseContent, row: Row, property: Property) => unknown,
): number | null {
  const config = property.rollup;
  const relation = config && db.properties.find((p) => p.id === config.relationId);
  if (!config || relation?.type !== 'relation') return null;
  const target = relationTarget(db, relation);
  if (!target) return null;
  const rows = linkedRows(db, relation, row.cells[relation.id]);
  if (config.fn === 'count' || !config.propertyId) return rows.length;
  const source = target.properties.find((p) => p.id === config.propertyId);
  // Un cumul qui suivrait un autre cumul de la même relation bouclerait : il est refusé.
  if (!source || (source.type === 'rollup' && target === db)) return null;
  const numbers = rows
    .map((r) => valueOf(target, r, source))
    .map((v) => (typeof v === 'boolean' ? Number(v) : v))
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  return reduce(config.fn, numbers);
}

function reduce(fn: RollupFn, numbers: number[]): number | null {
  if (!numbers.length) return fn === 'sum' ? 0 : null;
  switch (fn) {
    case 'count':
      return numbers.length;
    case 'sum':
      return numbers.reduce((a, b) => a + b, 0);
    case 'average':
      return numbers.reduce((a, b) => a + b, 0) / numbers.length;
    case 'min':
      return Math.min(...numbers);
    case 'max':
      return Math.max(...numbers);
  }
}

/** Ajoute ou retire une ligne d'une cellule de relation. */
export function toggleRelation(value: CellValue | undefined, rowId: string): string[] {
  const ids = relationIds(value);
  return ids.includes(rowId) ? ids.filter((id) => id !== rowId) : [...ids, rowId];
}
