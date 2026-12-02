import {
  coverValueOfImage,
  imageAttrsOfCover,
  imageNode,
  isRecord,
  keptImageAttrs,
} from '@/features/editor/imageMove';
import type { RowImageMove, RowImageMoved } from '@/lib/backend';
import type { Row, RowCoverLook } from './model';
import { rowCover, rowCoverImage } from './rowLook';

/*
 * Une image passe du contenu d'une ligne à sa couverture, et inversement (demande du
 * 30 novembre 2026). Le cœur fait le déplacement, en une transaction, et refuse ce qui ferait
 * disparaître une image (`crates/inkoi-core/src/row_image.rs`). Ce module décrit le geste voulu
 * (`RowImageMove`) : quelle image quitte le contenu, laquelle y entre, quelle couverture reste.
 * Fonctions pures (`rowImageMove.test.ts`) ; l'enchaînement est dans `useRowImageMove.ts`.
 *
 * Les aides communes avec le geste d'une page ordinaire sont dans `editor/imageMove.ts`.
 *
 * Ce qui passe d'un côté à l'autre :
 * - **vers la couverture** : une pièce jointe, une adresse `https:`, ou une image intégrée
 *   (`data:`), que le cœur sort d'abord en pièce jointe dans la même opération (une ligne n'écrit
 *   pas de `data:` en couverture, ADR 0021 §2). Une adresse `http:` ne s'y afficherait pas. Légende,
 *   texte de remplacement, titre, largeur et proportions sont gardés avec la couverture
 *   (`coverLook.image`), sans s'afficher. La hauteur d'une couverture déjà en place reste ;
 *   l'image est centrée ;
 * - **vers le contenu** : toute image de couverture, `http:` comprise (le bloc image sait la
 *   porter) ; une `data:` sort d'abord en pièce jointe, comme vers la couverture. Un bloc image en tête, qui
 *   reprend ce qui avait été gardé. Position et hauteur du bandeau n'existent pas sur une image ;
 * - **une couverture image déjà en place** prend la place de l'image déplacée dans le contenu (les
 *   deux s'échangent) ; un dégradé ou une couleur, qui ne sont pas des images, sont remplacés, et
 *   « Annuler » les rend.
 */

/**
 * Bloc image que redevient la couverture d'une ligne, avec ce qui avait été gardé ; `null` sans
 * image en couverture (rien, dégradé, couleur). Une pièce jointe reste une pièce jointe ; toute
 * autre adresse (`https:`, `http:`, `data:`) va dans `src`, telle quelle.
 */
export function imageOfCover(
  row: Pick<Row, 'cover' | 'coverLook'>,
): Record<string, unknown> | null {
  const value = rowCoverImage(row);
  if (!value) return null;
  return imageAttrsOfCover(value, isRecord(row.coverLook) ? row.coverLook.image : null);
}

/**
 * Allure de la couverture quand l'image de ces attributs la devient : la hauteur d'une couverture
 * déjà en place (et sa position, si c'est déjà cette image), ce que l'image avait en plus.
 */
export function lookForImage(row: Row, attrs: Record<string, unknown>): RowCoverLook | null {
  const current = rowCover(row);
  const same = current?.type === 'image' && current.value === coverValueOfImage(attrs);
  const keep = keptImageAttrs(attrs);
  const look: RowCoverLook = {
    ...(same && typeof current.y === 'number' ? { y: current.y } : {}),
    ...(current?.height ? { height: current.height } : {}),
    ...(Object.keys(keep).length ? { image: keep } : {}),
  };
  return Object.keys(look).length ? look : null;
}

/**
 * Couverture enregistrée d'une ligne, image et allure (`null` : absent) : ce que le cœur compare
 * avant le geste. Une autre, posée entre-temps (autre vue, autre appareil), refuse le geste.
 */
export const coverStateOf = (row: Pick<Row, 'cover' | 'coverLook'>) => ({
  cover: row.cover ?? null,
  coverLook: row.coverLook ?? null,
});

/**
 * Vers la couverture : l'image de `attrs` (à `path`) quitte le contenu et devient la couverture ;
 * une image de couverture déjà là prend sa place ; sinon la couverture d'avant est remplacée.
 * `null` si l'image ne peut pas être une couverture (`data:`, `http:`).
 */
export function moveToCover(
  row: Row,
  attrs: Record<string, unknown>,
  path: number[],
): RowImageMove | null {
  const value = coverValueOfImage(attrs);
  if (!value) return null;
  const current = rowCoverImage(row);
  // Déjà la couverture : l'image quitte seulement le contenu, rien ne s'échange.
  const swapped = current && current !== value ? imageOfCover(row) : null;
  return {
    expect: [coverStateOf(row)],
    take: { value, path },
    put: swapped ? { node: imageNode(swapped), path } : null,
    cover: value,
    coverLook: lookForImage(row, attrs),
  };
}

/** Vers le contenu : l'image de couverture en tête du contenu, la ligne sans couverture. */
export function moveToContent(row: Row): RowImageMove | null {
  const current = rowCoverImage(row);
  const attrs = imageOfCover(row);
  if (!current || !attrs) return null;
  return {
    expect: [coverStateOf(row)],
    take: null,
    put: { node: imageNode(attrs), path: [0] },
    cover: null,
  };
}

/**
 * Le même geste, rejoué après qu'une fiche ouverte a remis l'ancien contenu (`useRowImageMove`) :
 * la couverture d'après est acceptée aussi, et l'image à retirer peut déjà manquer. `moved` : ce
 * que le cœur a écrit la première fois ; sa couverture n'est pas toujours celle demandée (une
 * image intégrée y porte l'identifiant de sa pièce jointe).
 */
export function replayOf(move: RowImageMove, moved?: RowImageMoved | null): RowImageMove {
  const written = moved ? [coverStateOf(moved.row as Pick<Row, 'cover' | 'coverLook'>)] : [];
  return {
    ...move,
    expect: [
      ...move.expect,
      { cover: move.cover ?? null, coverLook: move.coverLook ?? null },
      ...written,
    ],
    // Le bloc à mettre garde son compte de doubles (`twins`) : une reprise qui le trouve déjà
    // remis ne le remet pas, une reprise sur le contenu d'avant le remet.
    take: move.take ? { ...move.take, optional: true } : move.take,
  };
}

export {
  coverValueOfImage,
  imageInContent,
  imageRefOf,
  keptImageAttrs,
  pathAt,
  twinsOf,
} from '@/features/editor/imageMove';
