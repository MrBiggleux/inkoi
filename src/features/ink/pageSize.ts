// Taille d'une page de carnet (ADR 0022 §1) : la seule lecture de `size` dans l'interface, et le
// seul endroit où la hauteur d'un A4 en portrait est écrite. Un essai (`pageSize.guard.test.ts`)
// refuse cette hauteur partout ailleurs, comme un essai refuse les couleurs en dur.
//
// Les deux seules écritures de `size` y sont aussi (lot 4) : `sizeForPdf` (page créée depuis un
// PDF) et `sizeToCopy` (page vierge qui suit une autre page). Toutes deux rendent une taille que
// le cœur accepte, ou aucune : la règle du cœur (`check_page_size`) est tenue des deux côtés par
// la même suite de cas (`crates/inkoi-core/tests/fixtures/pdf_page_size_cases.json`).
//
// Module pur, sans dépendance : il se charge avec le carnet, les miniatures, la comparaison de
// versions et les exports.

/** Largeur d'une page de carnet, en unités de page : la même pour toutes. */
export const PAGE_WIDTH = 1000;
/**
 * Hauteur d'une page **sans taille propre**, en unités : un A4 en portrait. Ne dit rien d'une
 * page en particulier : sa hauteur se demande à `pageSize`.
 */
export const PAGE_HEIGHT = 1414;
/** Bornes de la hauteur d'une page, en unités : le quart et le double d'un A4 en portrait. */
export const MIN_PAGE_HEIGHT = 354;
export const MAX_PAGE_HEIGHT = 2828;

/** Taille d'une page : en unités de page pour l'écran, en points (1/72 de pouce) pour les exports. */
export interface PageSize {
  /** Largeur en unités : toujours `PAGE_WIDTH`. */
  readonly width: number;
  /** Hauteur en unités : `1000 × hauteur / largeur`, arrondie au dixième. */
  readonly height: number;
  /** Format réel de la page, en points. */
  readonly points: { readonly width: number; readonly height: number };
}

/** A4 en portrait : la page sans `size`, 595,28 × 841,89 points à l'export. */
const A4: PageSize = Object.freeze({
  width: PAGE_WIDTH,
  height: PAGE_HEIGHT,
  points: Object.freeze({ width: 595.28, height: 841.89 }),
});

const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const round = (n: number) => Math.round(n * 10) / 10;
/**
 * Hauteur d'une page de ces dimensions, en unités : `1000 × hauteur / largeur`, arrondie au
 * dixième. La même que le cœur compare à ses bornes (`notebook_pages::check_page_size`), calculée
 * dans le même ordre : les deux côtés rendent le même nombre pour les mêmes points.
 */
const unitsOf = (width: number, height: number) => round((PAGE_WIDTH * height) / width);
const inBounds = (units: number) => units >= MIN_PAGE_HEIGHT && units <= MAX_PAGE_HEIGHT;

/** Taille lue dans un champ `size` ; `null` s'il n'en décrit aucune. */
function readSize(value: object): PageSize | null {
  const { width, height } = value as { width?: unknown; height?: unknown };
  if (!positive(width) || !positive(height)) return null;
  const units = unitsOf(width, height);
  if (inBounds(units)) return { width: PAGE_WIDTH, height: units, points: { width, height } };
  // Taille hors bornes, que le cœur tolère sur un contenu reçu ou déjà porté par la page : la
  // page est dessinée à la borne, où son fond PDF reste « contenu » (`pdfFrame`). Sans cela, une
  // page de hauteur quelconque demanderait un canevas que la WebView ne sait pas allouer.
  const bounded = Math.min(MAX_PAGE_HEIGHT, Math.max(MIN_PAGE_HEIGHT, units));
  return {
    width: PAGE_WIDTH,
    height: bounded,
    points: { width, height: (width * bounded) / PAGE_WIDTH },
  };
}

// Une taille par champ `size` lu : la même page rend le même objet d'un rendu à l'autre, que
// React compare par identité (`memo`, dépendances d'un effet), sans `useMemo` chez l'appelant.
// Le champ est un objet du contenu de la page, jamais modifié sur place (état immuable).
const sizes = new WeakMap<object, PageSize>();

/**
 * Taille d'une page de carnet. **Sans `size`, la page est un A4 en portrait** : 1000 × 1414
 * unités, comme toutes les pages d'avant l'ADR 0022. Avec `size = { width, height }` (en points),
 * la largeur vaut toujours 1000 unités et la hauteur `1000 × height / width`, arrondie au dixième :
 * un A4 en paysage donne 1000 × 707,1.
 *
 * Un `size` mal formé (ni objet, ni deux nombres finis strictement positifs) ne décrit aucune
 * taille : la page est lue comme un A4. Le cœur valide la forme et les bornes de ce que l'on
 * écrit (ADR 0006) ; cette fonction ne fait que lire, et ne corrige rien dans le contenu.
 */
export function pageSize(page: { size?: unknown } | null | undefined): PageSize {
  const value = page?.size;
  if (!value || typeof value !== 'object') return A4;
  let size = sizes.get(value);
  if (!size) {
    size = Object.freeze(readSize(value) ?? A4);
    sizes.set(value, size);
  }
  return size;
}

/**
 * La page porte-t-elle une taille propre ? Sans `size`, ou avec un `size` mal formé, elle est un
 * A4 en portrait, comme toutes les pages d'avant l'ADR 0022 : les exports d'un carnet dont aucune
 * page n'a de taille propre restent ceux d'avant le lot 3, au caractère près.
 */
export const hasOwnSize = (page: { size?: unknown } | null | undefined): boolean =>
  pageSize(page) !== A4;

/**
 * Le cœur accepterait-il la taille de cette page sur une page neuve ? Même règle que
 * `notebook_pages::check_page_size` : pas de `size`, ou deux nombres finis strictement positifs
 * qui tiennent la hauteur dans les bornes. Une taille qu'il refuse est tolérée sur la page qui la
 * porte déjà (contenu reçu, ADR 0022 §1), pas ailleurs : la recopier sur une autre page ferait
 * refuser tout l'enregistrement du carnet. Sert à ne pas la recopier (#666) ; le cœur reste seul
 * juge de ce qui s'écrit (ADR 0006).
 */
export function sizeCanBeCopied(page: { size?: unknown }): boolean {
  const value = page.size;
  if (value === undefined || value === null) return true;
  if (typeof value !== 'object') return false;
  const { width, height } = value as { width?: unknown; height?: unknown };
  if (!positive(width) || !positive(height)) return false;
  return inBounds(unitsOf(width, height));
}

/** Champ `size` d'une page, tel qu'il s'écrit : deux nombres, en points. */
export interface SizeField {
  width: number;
  height: number;
}

/**
 * Écart à la hauteur d'un A4 en portrait, en unités, sous lequel une page de PDF reste sans
 * taille propre (ADR 0022 §1 : « à 2 unités près »). Compté depuis la hauteur de la page sans
 * `size`, bornes comprises : de 1 412 à 1 416 unités.
 */
export const A4_TOLERANCE = 2;

/** Arrondi au centième de point, vers le haut : la précision de `pdf.width` et `pdf.height`. */
const ceilPoints = (n: number) => Math.ceil(n * 100 - 1e-6) / 100;

/**
 * Taille à poser sur la page créée depuis une page de PDF (ADR 0022 §1, lot 4), d'après la
 * taille affichée de celle-ci en points (`pdf.width` × `pdf.height`, rotation comprise). C'est le
 * seul endroit où l'interface invente une taille.
 *
 * - Proportions d'un A4 en portrait, à `A4_TOLERANCE` unités près : **pas de taille**
 *   (`undefined`). La page reste celle d'avant l'ADR, son carnet garde son schéma, et les
 *   versions d'avant continuent de le modifier.
 * - Sinon, dans les bornes du cœur : la taille du PDF, telle quelle. Le PDF remplit sa page.
 * - Plus étiré que les bornes : jamais refusé. La page est **la plus petite page à la borne qui
 *   contient le PDF à sa taille réelle** : un PDF trop haut garde sa hauteur et reçoit une page
 *   plus large que lui (il y est centré) ; un PDF trop large garde sa largeur et reçoit une page
 *   plus haute (il y est posé en haut). Le côté calculé est arrondi au centième de point, vers
 *   le haut : la page reste du bon côté de la borne.
 *
 * La taille rendue est toujours acceptée par le cœur (`check_page_size`) : une taille qu'il
 * refuserait ferait refuser tout l'enregistrement du carnet. La dernière ligne le garantit quoi
 * qu'il arrive au calcul (dimensions démesurées) : mieux vaut alors une page A4 qu'un carnet qui
 * ne s'enregistre plus.
 */
export function sizeForPdf(pdf: { width?: unknown; height?: unknown }): SizeField | undefined {
  const { width, height } = pdf;
  if (!positive(width) || !positive(height)) return undefined;
  const units = unitsOf(width, height);
  if (Math.abs(units - PAGE_HEIGHT) <= A4_TOLERANCE) return undefined;
  const size: SizeField = inBounds(units)
    ? { width, height }
    : units > MAX_PAGE_HEIGHT
      ? { width: ceilPoints((height * PAGE_WIDTH) / MAX_PAGE_HEIGHT), height }
      : { width, height: ceilPoints((width * MIN_PAGE_HEIGHT) / PAGE_WIDTH) };
  return sizeCanBeCopied({ size }) ? size : undefined;
}

/**
 * Taille à poser sur une page neuve pour qu'elle ait celle de `page` (ADR 0022 §6 : une page
 * vierge prend la taille de la page qu'elle suit). `undefined` : pas de taille propre, la page
 * neuve est un A4 en portrait.
 *
 * C'est la taille **telle que la page est dessinée** (`pageSize`) : celle qu'elle porte quand le
 * cœur l'accepterait ; la taille à la borne pour une taille hors bornes, tolérée sur la page qui
 * la porte déjà mais refusée sur une page neuve, et avec elle tout l'enregistrement du carnet ;
 * aucune pour une page sans taille ou à la taille illisible, lue comme un A4. Dans les trois
 * cas, la page neuve a la hauteur de sa voisine à l'écran, et s'enregistre.
 */
export function sizeToCopy(page: { size?: unknown } | null | undefined): SizeField | undefined {
  if (!hasOwnSize(page)) return undefined;
  const { width, height } = pageSize(page).points;
  const size: SizeField = { width, height };
  return sizeCanBeCopied({ size }) ? size : undefined;
}
