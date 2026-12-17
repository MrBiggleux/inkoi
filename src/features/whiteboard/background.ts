/*
 * Fond d'un tableau blanc (ADR 0023 § 3 et § 7) : aucun, points, quadrillage ou lignes. À part du
 * modèle pour que les panneaux de la coque (onglet Style) le lisent sans charger le moteur du
 * tableau.
 */
export const BACKGROUNDS = ['none', 'dots', 'grid', 'lines'] as const;
export type Background = (typeof BACKGROUNDS)[number];

/** Fond d'un tableau ; une valeur inconnue (version plus récente) s'affiche sans motif. */
export const readBackground = (value: unknown): Background =>
  BACKGROUNDS.includes(value as Background) ? (value as Background) : 'none';
