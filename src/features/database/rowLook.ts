import { isImageIcon } from '@/lib/pageIcon';
import type { CoverHeight, PageCover } from '@/lib/types';
import type { Row } from './model';

/**
 * Icône et couverture d'une ligne (ADR 0021) : la ligne prend l'allure d'une page sans changer de
 * stockage. Ce sont des champs optionnels du JSON de la ligne ; une ligne qui n'en a pas ne porte
 * aucune clé de plus.
 *
 * Forme enregistrée de la couverture, choisie pour les appareils restés sur une version d'avant :
 * - `cover` reste une chaîne, l'image (pièce jointe ou adresse). L'ancien code la lit telle
 *   quelle ; un objet à cet endroit lui ferait perdre l'image des cartes et refuser le livre de
 *   recettes (le cœur y attend une chaîne) ;
 * - `coverLook` porte le reste : position de l'image et hauteur du bandeau, ou, sans image, le
 *   dégradé ou la couleur.
 *
 * Logique pure, testée (`rowLook.test.ts`).
 */

const HEIGHTS: readonly CoverHeight[] = ['small', 'medium', 'large'];

/** Même règle que `is_attachment_id` du cœur, en plus strict : un emoji n'y passe jamais. */
const ATTACHMENT_ID = /^[A-Za-z0-9][A-Za-z0-9.-]{7,63}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isData = (value: string) => /^data:/i.test(value);

/** Hauteur et position lues d'un objet, valeurs douteuses écartées. */
function layoutOf(source: Record<string, unknown> | null, withPosition: boolean) {
  const layout: Pick<PageCover, 'y' | 'height'> = {};
  if (!source) return layout;
  if (withPosition && typeof source.y === 'number' && Number.isFinite(source.y))
    layout.y = Math.min(100, Math.max(0, source.y));
  if (HEIGHTS.includes(source.height as CoverHeight)) layout.height = source.height as CoverHeight;
  return layout;
}

/**
 * Couverture d'une ligne, sous la forme d'une couverture de page ; `null` sans couverture. C'est
 * la seule lecture de `cover` : cartes, fiche, photo d'une recette et livre de recettes y passent.
 *
 * Formes lues :
 * - une chaîne dans `cover` (lignes d'avant l'ADR 0021, import Notion, recettes) : une image ;
 * - la même chaîne avec `coverLook` : l'image, sa position et la hauteur du bandeau ;
 * - `coverLook` seul : un dégradé ou une couleur ;
 * - une couverture de page rangée dans `cover` (Inkoi ne l'écrit pas ; un import ou une version
 *   à venir le pourrait) : lue telle quelle, sans l'option « titre sur la couverture ».
 */
export function rowCover(row: Pick<Row, 'cover' | 'coverLook'>): PageCover | null {
  const raw: unknown = row.cover;
  const look = isRecord(row.coverLook) ? row.coverLook : null;
  if (typeof raw === 'string' && raw) return { type: 'image', value: raw, ...layoutOf(look, true) };
  const fill = isRecord(raw) ? raw : look;
  if (!fill || typeof fill.value !== 'string' || !fill.value) return null;
  if (fill.type === 'image') return { type: 'image', value: fill.value, ...layoutOf(fill, true) };
  if (fill.type === 'gradient' || fill.type === 'color')
    return { type: fill.type, value: fill.value, ...layoutOf(fill, false) };
  return null;
}

/** Image de couverture d'une ligne (pièce jointe ou adresse) ; `null` sans image. */
export function rowCoverImage(row: Pick<Row, 'cover' | 'coverLook'>): string | null {
  const cover = rowCover(row);
  return cover?.type === 'image' ? cover.value : null;
}

/**
 * Ligne avec cette couverture ; `null` la retire, et la ligne ne garde alors aucune clé. Une image
 * `data:` n'est jamais écrite (ADR 0020), sauf celle que la ligne porte déjà (recettes d'exemple,
 * anciens imports) : changer sa hauteur ne doit pas la perdre.
 */
export function withRowCover<R extends Row>(row: R, cover: PageCover | null): R {
  if (cover?.type === 'image' && isData(cover.value) && cover.value !== row.cover) return row;
  // Ce que l'image avait dans le contenu (légende, largeur…) suit la couverture tant que l'image
  // ne change pas : la repositionner ou changer sa hauteur ne le perd pas.
  const kept =
    cover?.type === 'image' && cover.value === row.cover && isRecord(row.coverLook?.image)
      ? { image: row.coverLook.image }
      : {};
  const next = { ...row };
  delete next.cover;
  delete next.coverLook;
  if (!cover) return next;
  const height = HEIGHTS.includes(cover.height as CoverHeight) ? { height: cover.height } : {};
  if (cover.type === 'image') {
    const look = {
      ...(typeof cover.y === 'number' && Number.isFinite(cover.y) ? { y: cover.y } : {}),
      ...height,
      ...kept,
    };
    next.cover = cover.value;
    if (Object.keys(look).length) next.coverLook = look;
    return next;
  }
  next.coverLook = { type: cover.type, value: cover.value, ...height };
  return next;
}

/** Icône d'une ligne telle qu'enregistrée ; `null` sans icône (ou valeur qui n'est pas un texte). */
export const rowIcon = (row: Pick<Row, 'icon'>): string | null =>
  typeof row.icon === 'string' && row.icon ? row.icon : null;

/**
 * Image d'une icône de ligne, à résoudre (pièce jointe) ou à afficher (adresse) ; `null` pour un
 * emoji. Une `data:` est lue si elle s'y trouve, jamais écrite.
 */
export function rowIconImage(icon: string | null | undefined): string | null {
  if (!icon) return null;
  if (ATTACHMENT_ID.test(icon) && !icon.includes('..')) return icon;
  return isImageIcon(icon) ? icon : null;
}

/** Ligne avec cette icône ; `null` la retire. Une image `data:` n'est jamais écrite (ADR 0020). */
export function withRowIcon<R extends Row>(row: R, icon: string | null): R {
  if (icon && isData(icon)) return row;
  const next = { ...row };
  delete next.icon;
  if (icon) next.icon = icon;
  return next;
}

/** Icône et couverture d'une ligne, pour sa copie : seules les clés présentes. */
export function rowLookOf(row: Row): Pick<Row, 'icon' | 'cover' | 'coverLook'> {
  return {
    ...(row.icon ? { icon: row.icon } : {}),
    ...(row.cover ? { cover: row.cover } : {}),
    ...(row.coverLook ? { coverLook: structuredClone(row.coverLook) } : {}),
  };
}
