// Table des positions des pages d'un carnet (ADR 0022 §5) : les pages n'ont plus toutes la même
// hauteur, la place d'une page ne se trouve donc plus par une multiplication, ni la page d'un
// endroit de l'écran par une division. Des fonctions pures, essayées à part (`pageTable.test.ts`) ;
// `NotebookEditor` leur donne son défilement et son échelle.
//
// La table ne garde que des unités de page : elle ne dépend ni du zoom ni de la largeur de la
// zone, et ne se reconstruit donc ni à un défilement ni à un changement d'échelle. L'intervalle
// entre deux pages, lui, est en pixels et ne suit pas l'échelle : le haut de la page `i` vaut
// `before[i] × échelle + i × intervalle`.
import { pageSize, type PageSize } from './pageSize';

export interface PageTable {
  /** Taille de chaque page, dans l'ordre du carnet. */
  readonly sizes: readonly PageSize[];
  /**
   * Somme des hauteurs des pages qui précèdent chaque page, en unités de page. Une valeur de plus
   * que de pages : la dernière est la hauteur de toutes les pages.
   */
  readonly before: Float64Array;
}

/**
 * Table construite en un passage sur les pages, depuis leur `size` déjà en mémoire (les `meta`
 * lus à l'ouverture du carnet) : aucune page n'est lue, aucun PDF n'est ouvert.
 */
export function buildPageTable(pages: readonly ({ size?: unknown } | null)[]): PageTable {
  const sizes = pages.map(pageSize);
  const before = new Float64Array(sizes.length + 1);
  for (let i = 0; i < sizes.length; i++) before[i + 1] = before[i] + sizes[i].height;
  return { sizes, before };
}

/**
 * Table d'un carnet qui vient de changer : `previous` (le même objet) tant que les pages ont les
 * mêmes tailles dans le même ordre. Un tracé posé, une image déplacée ou des tracés lus changent
 * le carnet sans changer une seule hauteur : la table n'est alors ni reconstruite ni remplacée,
 * et ce qui en dépend (pages à l'écran, écoute du défilement) n'est pas refait. La comparaison
 * est un passage sur des identités (`pageSize` rend le même objet pour le même `size`).
 */
export function nextPageTable(
  previous: PageTable,
  pages: readonly ({ size?: unknown } | null)[],
): PageTable {
  const { sizes } = previous;
  if (sizes.length === pages.length && pages.every((page, i) => pageSize(page) === sizes[i]))
    return previous;
  return buildPageTable(pages);
}

const count = (table: PageTable) => table.sizes.length;
const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));

/** Hauteur d'une page, en unités (celle de la dernière page pour un rang au-delà). */
export function pageHeight(table: PageTable, index: number): number {
  const n = count(table);
  return n ? table.sizes[clamp(index, n - 1)].height : 0;
}

/**
 * Haut d'une page dans la colonne des pages, en pixels : les pages et les intervalles qui la
 * précèdent. Lu dans la table, sans parcours. Un rang égal au nombre de pages donne la place
 * d'une page qui viendrait à la suite.
 */
export function pageTop(table: PageTable, index: number, scale: number, gap: number): number {
  const i = clamp(index, count(table));
  return table.before[i] * scale + i * gap;
}

/** Hauteur de toutes les pages et de leurs intervalles, en pixels. */
export function pagesHeight(table: PageTable, scale: number, gap: number): number {
  const n = count(table);
  return table.before[n] * scale + Math.max(0, n - 1) * gap;
}

/**
 * Page qui se trouve à `offset` pixels du haut de la colonne, par recherche dichotomique : la
 * dernière dont le haut est au-dessus de ce point. L'intervalle qui suit une page lui appartient ;
 * au-dessus de la première page, c'est la première ; au-dessous de la dernière, la dernière.
 */
export function pageAt(table: PageTable, offset: number, scale: number, gap: number): number {
  let low = 0;
  let high = count(table) - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (pageTop(table, middle, scale, gap) <= offset) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Pages à monter pour la partie de la colonne comprise entre `top` et `bottom` (pixels), avec
 * `overscan` pages de plus de chaque côté : la première et la dernière, bornes comprises.
 */
export function pagesBetween(
  table: PageTable,
  top: number,
  bottom: number,
  scale: number,
  gap: number,
  overscan = 0,
): [number, number] {
  const last = Math.max(0, count(table) - 1);
  return [
    Math.max(0, pageAt(table, top, scale, gap) - overscan),
    Math.min(last, pageAt(table, bottom, scale, gap) + overscan),
  ];
}
