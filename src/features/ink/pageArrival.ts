// Arriver sur une page d'un carnet (« aller à une page » : miniature, page ajoutée, PDF importé).
// Deux questions, en fonctions pures essayées à part (`pageArrival.test.ts`) : où défiler pour
// que le haut de la page ne finisse pas sous la barre collée du carnet, et quelle page la barre
// annonce une fois que l'on y est. `NotebookEditor` leur donne ses mesures.
//
// Le saut d'un lien (`jumpTo`) fait autrement, et ne passe pas par ici : il saute d'abord, puis
// mesure la barre une fois collée et corrige. Un défilement animé ne peut pas se corriger après
// coup sans un second mouvement : sa cible doit être juste dès le départ.

/** Barre collante du carnet (`position: sticky`), telle qu'on la mesure sans attendre qu'elle colle. */
export interface StickyBar {
  /** Décalage `top` calculé de la barre, en pixels ; `NaN` si elle n'est pas collante. */
  inset: number;
  /** Hauteur de la barre : plusieurs lignes sur un écran étroit. */
  height: number;
}

/**
 * Bas de la barre une fois collée, compté depuis le haut de la zone de défilement, en pixels.
 * `edge` : le haut de la boîte intérieure de la zone (sa bordure et sa marge intérieure), d'où
 * `position: sticky` compte ses décalages. La barre peut ne pas être collée au moment de la
 * mesure (haut du carnet) : sa place une fois collée se calcule, elle ne se lit pas à l'écran.
 * Une barre qui n'est pas collante défile avec les pages et ne couvre rien.
 */
export function stuckBarBottom(bar: StickyBar, edge: number): number {
  if (!Number.isFinite(bar.inset) || !Number.isFinite(bar.height)) return 0;
  return Math.max(0, edge + bar.inset + bar.height);
}

/**
 * Défilement qui pose le haut d'une page juste sous la barre collée, à `margin` pixels d'elle.
 * `pageTop` : le haut de la page dans le défilement. Le navigateur borne la valeur lui-même : en
 * bas du carnet, où l'on ne peut pas défiler assez, la page reste simplement plus bas.
 */
export const scrollTopUnderBar = (pageTop: number, barBottom: number, margin: number): number =>
  pageTop - margin - barBottom;

/**
 * Arrivée en cours ou faite : la page où l'on va, et le défilement visé (borné à ce que la zone
 * permet). Tant qu'elle tient, c'est cette page que la barre annonce, et non celle du milieu de
 * l'écran : sur une fenêtre haute, ou en bas du carnet, la page que l'on vient de choisir est en
 * haut de l'écran et une autre en occupe le milieu.
 */
export interface Arrival {
  readonly id: string;
  readonly target: number;
  /** Distance à la cible à la dernière mesure ; `null` avant la première. */
  readonly distance: number | null;
  /** La cible a été atteinte. */
  readonly reached: boolean;
}

/** Écart toléré à la cible, en pixels : le navigateur arrondit le défilement. */
const REACHED = 2;

export const arrivalAt = (id: string, target: number): Arrival => ({
  id,
  target,
  distance: null,
  reached: false,
});

/**
 * L'arrivée après une mesure du défilement ; `null` quand elle ne tient plus. Elle tient tant
 * que l'on s'approche de la cible (défilement animé) ou que l'on y est. Dès que l'on s'en
 * éloigne, en route ou une fois arrivé, c'est que l'on défile soi-même : la barre annonce de
 * nouveau la page que l'on regarde.
 */
export function nextArrival(arrival: Arrival, scrollTop: number): Arrival | null {
  const distance = Math.abs(scrollTop - arrival.target);
  if (distance <= REACHED) return { ...arrival, distance, reached: true };
  if (arrival.reached) return null;
  if (arrival.distance !== null && distance > arrival.distance) return null;
  return { ...arrival, distance };
}
