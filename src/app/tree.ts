// Logique de l'arbre des pages (issue 4), sans DOM : lignes visibles, cible d'un dépôt et
// déplacements au clavier. Le cœur Rust reste juge des cycles et calcule les positions
// (ADR 0006) : ces fonctions disent seulement « sous tel parent, avant telle sœur ».
import type { PageSummary } from '@/lib/types';
import { childrenOf, isSelfOrDescendant } from '@/store/workspace';
import { foldText } from '@/lib/fold';

/** Ligne affichée : la page, sa profondeur et son rang parmi ses sœurs (pour l'ARIA). */
export interface TreeRow {
  page: PageSummary;
  depth: number;
  /** Rang parmi les sœurs, à partir de 1 (`aria-posinset`). */
  index: number;
  /** Nombre de sœurs (`aria-setsize`). */
  count: number;
  hasChildren: boolean;
  /** Nombre de sous-pages directes. */
  childCount: number;
  expanded: boolean;
}

/** Destination d'un déplacement : parent (`null` : racine) et sœur suivante (`null` : à la fin). */
export interface TreePlace {
  parentId: string | null;
  beforeId: string | null;
}

/** Zone d'une ligne survolée : au-dessus, dedans ou au-dessous. */
export type DropZone = 'before' | 'inside' | 'after';

/** Une page est dépliée par défaut à la racine et pour un dossier. */
export const expandedByDefault = (page: PageSummary, depth: number) =>
  depth === 0 || page.kind === 'folder';

/** Enfants de chaque parent (`null` : racine), triés par position : un seul parcours des pages. */
export function childrenMap(pages: PageSummary[]): Map<string | null, PageSummary[]> {
  const map = new Map<string | null, PageSummary[]>();
  for (const page of pages) {
    const siblings = map.get(page.parentId);
    if (siblings) siblings.push(page);
    else map.set(page.parentId, [page]);
  }
  for (const siblings of map.values()) siblings.sort((a, b) => a.position - b.position);
  return map;
}

/**
 * Lignes visibles, dans l'ordre de l'écran (parcours en profondeur des pages dépliées). Linéaire
 * en nombre de pages (ADR 0007 : 5 000 pages).
 */
export function visibleRows(
  pages: PageSummary[],
  isExpanded: (page: PageSummary, depth: number) => boolean,
): TreeRow[] {
  const children = childrenMap(pages);
  const rows: TreeRow[] = [];
  const visit = (parentId: string | null, depth: number) => {
    const siblings = children.get(parentId) ?? [];
    siblings.forEach((page, i) => {
      const childCount = children.get(page.id)?.length ?? 0;
      const hasChildren = childCount > 0;
      const expanded = hasChildren && isExpanded(page, depth);
      rows.push({
        page,
        depth,
        index: i + 1,
        count: siblings.length,
        hasChildren,
        childCount,
        expanded,
      });
      if (expanded) visit(page.id, depth + 1);
    });
  };
  visit(null, 0);
  return rows;
}

/**
 * Zone d'une ligne sous le pointeur : le quart du haut place avant, le quart du bas après, le
 * milieu range dedans.
 */
export function dropZone(offsetY: number, height: number): DropZone {
  if (offsetY < height / 4) return 'before';
  if (offsetY > (height * 3) / 4) return 'after';
  return 'inside';
}

/** Sœur qui suit `id` sous son parent, ou `null` si c'est la dernière. */
function nextSibling(pages: PageSummary[], page: PageSummary): string | null {
  const siblings = childrenOf(pages, page.parentId);
  return siblings[siblings.indexOf(page) + 1]?.id ?? null;
}

/**
 * Destination d'un dépôt de `draggedId` sur la ligne `target`, ou `null` s'il est impossible
 * (sur elle-même ou dans sa propre descendance). Déposer « après » une page dépliée qui a des
 * sous-pages la place en tête de celles-ci, juste sous la ligne, là où l'indicateur s'affiche.
 */
export function dropPlace(
  pages: PageSummary[],
  draggedId: string,
  target: TreeRow,
  zone: DropZone,
): TreePlace | null {
  const page = target.page;
  let place: TreePlace;
  if (zone === 'inside') place = { parentId: page.id, beforeId: null };
  else if (zone === 'before') place = { parentId: page.parentId, beforeId: page.id };
  else if (target.expanded)
    place = { parentId: page.id, beforeId: childrenOf(pages, page.id)[0]?.id ?? null };
  else place = { parentId: page.parentId, beforeId: nextSibling(pages, page) };
  if (page.id === draggedId && zone === 'inside') return null;
  if (place.parentId && isSelfOrDescendant(pages, draggedId, place.parentId)) return null;
  // Avant ou juste après elle-même : rien ne bouge.
  if (place.beforeId === draggedId) return null;
  const dragged = pages.find((p) => p.id === draggedId);
  if (dragged?.parentId === place.parentId && nextSibling(pages, dragged) === place.beforeId)
    return null;
  return place;
}

/** Déplacements au clavier (Alt + flèches) : monter, descendre, rentrer, ressortir. */
export type KeyMove = 'up' | 'down' | 'indent' | 'outdent';

/** Destination d'un déplacement au clavier, ou `null` s'il n'y a nulle part où aller. */
export function keyMovePlace(pages: PageSummary[], id: string, move: KeyMove): TreePlace | null {
  const page = pages.find((p) => p.id === id);
  if (!page) return null;
  const siblings = childrenOf(pages, page.parentId);
  const index = siblings.indexOf(page);
  switch (move) {
    case 'up':
      return index > 0 ? { parentId: page.parentId, beforeId: siblings[index - 1].id } : null;
    case 'down':
      if (index >= siblings.length - 1) return null;
      return { parentId: page.parentId, beforeId: siblings[index + 2]?.id ?? null };
    case 'indent':
      // Dans la sœur précédente, à la fin de ses sous-pages.
      return index > 0 ? { parentId: siblings[index - 1].id, beforeId: null } : null;
    case 'outdent': {
      if (!page.parentId) return null;
      const parent = pages.find((p) => p.id === page.parentId);
      // Juste après son ancien parent.
      return parent ? { parentId: parent.parentId, beforeId: nextSibling(pages, parent) } : null;
    }
  }
}

/**
 * Ligne suivante dont le titre commence par `prefix` (recherche à la frappe, par la règle commune
 * du repli : sans casse, accents ni caractères spéciaux).
 */
export function typeAhead(
  rows: TreeRow[],
  fromIndex: number,
  prefix: string,
  title: (page: PageSummary) => string,
): number {
  const wanted = foldText(prefix);
  for (let step = 1; step <= rows.length; step++) {
    const i = (fromIndex + step) % rows.length;
    if (foldText(title(rows[i].page)).startsWith(wanted)) return i;
  }
  return -1;
}

/**
 * Pages sélectionnées à traiter (menu de plusieurs pages, E1.1) : dans l'ordre de l'arbre, sans
 * celles dont un ancêtre est aussi sélectionné (elles suivent leur parent). Linéaire.
 */
export function topLevelSelection(pages: PageSummary[], ids: ReadonlySet<string>): PageSummary[] {
  const result: PageSummary[] = [];
  const children = childrenMap(pages);
  const walk = (parentId: string | null) => {
    for (const page of children.get(parentId) ?? []) {
      if (ids.has(page.id)) result.push(page);
      else walk(page.id);
    }
  };
  walk(null);
  return result;
}

/** Identifiants des lignes visibles de `fromId` à `toId` compris (Maj + clic), dans l'ordre. */
export function rowRange(rows: readonly TreeRow[], fromId: string, toId: string): string[] {
  const a = rows.findIndex((r) => r.page.id === fromId);
  const b = rows.findIndex((r) => r.page.id === toId);
  if (b < 0) return [];
  if (a < 0) return [toId];
  const [start, end] = a <= b ? [a, b] : [b, a];
  return rows.slice(start, end + 1).map((r) => r.page.id);
}

/**
 * État « déplié » de toutes les pages qui ont des enfants sous `rootId` (toute l'arborescence
 * si `null`), pour « Tout déplier » et « Tout replier ». `rootId` lui-même est compris.
 */
export function expandAll(
  pages: PageSummary[],
  rootId: string | null,
  open: boolean,
): Map<string, boolean> {
  const children = childrenMap(pages);
  const result = new Map<string, boolean>();
  const walk = (id: string | null) => {
    const kids = children.get(id);
    if (!kids?.length) return;
    if (id) result.set(id, open);
    for (const kid of kids) walk(kid.id);
  };
  walk(rootId);
  return result;
}
