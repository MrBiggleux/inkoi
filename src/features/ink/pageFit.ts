// Largeur ajustée d'une page de carnet et point gardé à l'écran quand l'échelle change (#628).
// Des fonctions pures : la mise en page du navigateur n'existe pas dans jsdom, le calcul s'essaie
// donc à part (`pageFit.test.ts`), et `NotebookEditor` ne fait que lui donner ses mesures.
import { PAGE_WIDTH } from './pageSize';
import { pageAt, pageHeight, pageTop, type PageTable } from './pageTable';

/** Bornes de la largeur ajustée : une page ne devient ni illisible ni plus grande qu'un écran. */
export const MIN_FIT = 0.2;
export const MAX_FIT = 1.4;

/**
 * Mesure de la zone des pages (`.paper-viewport`) : sa largeur utile, la place que prend la barre
 * verticale du défilement de la page (0 quand elle est absente ou flottante), et ce qui décide, à
 * largeur égale, si le carnet dépasse de la fenêtre (`layout` : hauteur du défilement, nombre et
 * hauteur des pages, zoom ; une clé que l'on ne fait que comparer).
 */
export interface ZoneMeasure {
  width: number;
  scrollbar: number;
  layout: string;
}

/**
 * Zone retenue : la mesure, et ce que l'on sait de la barre verticale à cette largeur. Au plus un
 * des deux champs : un essai en cours, ou un refus.
 */
export interface Zone extends ZoneMeasure {
  /** Largeur prise à l'essai parce que la barre venait de disparaître. */
  trial?: number;
  /** Largeur qui a fait revenir la barre : refusée tant que rien d'autre ne change. */
  refused?: number;
}

/**
 * Zone à retenir après une mesure : `previous` (le même objet) quand rien ne doit changer.
 *
 * Une zone sans largeur (page cachée, pas encore mise en page) n'est pas une mesure.
 *
 * La barre verticale du défilement prend sa place dans la zone, et la hauteur des pages dépend de
 * la largeur de la zone. Un carnet dont le bas arrive juste au bord de la fenêtre pourrait donc
 * osciller sans fin : la page ajustée dépasse, la barre apparaît, la zone rétrécit, la page
 * rétrécit et ne dépasse plus, la barre disparaît, la zone s'élargit, et ainsi de suite. Une
 * largeur regagnée parce que la barre a disparu est donc prise à l'essai ; si elle fait revenir
 * la barre, elle est refusée ensuite : la page laisse la place de la barre, rien ne bouge plus.
 * Le refus tombe dès qu'autre chose change (largeur de la zone, hauteur de la fenêtre, nombre de
 * pages, zoom) : la barre peut alors être venue ou partie pour une autre raison.
 */
export function nextZone(previous: Zone | null, measured: ZoneMeasure): Zone | null {
  const { width, scrollbar, layout } = measured;
  if (!(width > 0)) return previous;
  if (!previous) return { width, scrollbar, layout };
  if (width === previous.width) return previous;
  const gain = width - previous.width;
  const bar = scrollbar - previous.scrollbar;
  // La barre n'explique pas l'écart : la zone a changé, tout repart de cette mesure.
  if (bar === 0 || Math.abs(gain + bar) >= 1) return { width, scrollbar, layout };
  const same = layout === previous.layout;
  // La barre vient d'apparaître : juste après un essai, rien d'autre n'ayant changé, c'est la
  // largeur essayée qui l'a ramenée.
  if (bar > 0) return { width, scrollbar, layout, refused: same ? previous.trial : undefined };
  // La barre vient de disparaître : la largeur regagnée est essayée, sauf si elle vient d'être
  // refusée et que rien d'autre n'a changé.
  if (same && previous.refused === width) return previous;
  return { width, scrollbar, layout, trial: width };
}

/** Échelle à laquelle une page occupe toute la largeur de sa zone (le « 100 % » du zoom). */
export function fitScale(zoneWidth: number): number {
  return Math.min(MAX_FIT, Math.max(MIN_FIT, zoneWidth / PAGE_WIDTH));
}

/** La colonne des pages à l'écran (`getBoundingClientRect`). */
export interface ColumnBox {
  left: number;
  top: number;
  width: number;
}

/**
 * Un point d'un carnet, indépendant de l'échelle : la page, la position dans cette page (unités
 * de page), et ce qui ne suit pas l'échelle (`rest`, en pixels : l'intervalle entre deux pages,
 * ou la partie de l'écran au-dessus de la première page).
 */
export interface PagePoint {
  index: number;
  x: number;
  y: number;
  rest: number;
}

/**
 * Bord gauche des pages dans leur colonne. Plus étroites que la colonne, elles y sont centrées ;
 * plus larges, la colonne prend leur largeur et commence au bord gauche de la zone, pour que le
 * défilement atteigne les deux bords.
 */
export function pageLeft(columnWidth: number, scale: number): number {
  return Math.max(0, (columnWidth - PAGE_WIDTH * scale) / 2);
}

/**
 * Point du carnet qui se trouve à cet endroit de l'écran. La page se cherche dans la table des
 * positions (`pageAt`) : les pages n'ont pas toutes la même hauteur (ADR 0022).
 */
export function pointAt(
  column: ColumnBox,
  table: PageTable,
  scale: number,
  gap: number,
  clientX: number,
  clientY: number,
): PagePoint {
  const fromTop = clientY - column.top;
  const index = pageAt(table, fromTop, scale, gap);
  const height = pageHeight(table, index) * scale;
  const inPage = fromTop - pageTop(table, index, scale, gap);
  const y = Math.min(height, Math.max(0, inPage));
  return {
    index,
    x: (clientX - column.left - pageLeft(column.width, scale)) / scale,
    y: y / scale,
    rest: inPage - y,
  };
}

/** Endroit de l'écran où se trouve ce point du carnet, à cette échelle. */
export function placeOf(
  column: ColumnBox,
  table: PageTable,
  scale: number,
  gap: number,
  point: PagePoint,
): { x: number; y: number } {
  return {
    x: column.left + pageLeft(column.width, scale) + point.x * scale,
    y: column.top + pageTop(table, point.index, scale, gap) + point.y * scale + point.rest,
  };
}
