import type { Node as PMNode } from '@tiptap/pm/model';
import { imageAttachment } from '@/features/editor/imageSource';
import type { RowImageMove } from '@/lib/backend';
import type { CoverImageKeep, Row, RowCoverLook } from './model';
import { rowCover, rowCoverImage } from './rowLook';

/*
 * Une image passe du contenu d'une ligne à sa couverture, et inversement (demande du
 * 30 novembre 2026). Le cœur fait le déplacement, en une transaction, et refuse ce qui ferait
 * disparaître une image (`crates/inkoi-core/src/row_image.rs`). Ce module décrit le geste voulu
 * (`RowImageMove`) : quelle image quitte le contenu, laquelle y entre, quelle couverture reste.
 * Fonctions pures (`rowImageMove.test.ts`) ; l'enchaînement est dans `useRowImageMove.ts`.
 *
 * Ce qui passe d'un côté à l'autre :
 * - **vers la couverture** : une pièce jointe ou une adresse `https:` (une ligne n'écrit pas de
 *   `data:` en couverture, ADR 0021 §2 ; une adresse `http:` ne s'y afficherait pas). Légende,
 *   texte de remplacement, titre, largeur et proportions sont gardés avec la couverture
 *   (`coverLook.image`), sans s'afficher. La hauteur d'une couverture déjà en place reste ;
 *   l'image est centrée ;
 * - **vers le contenu** : toute image de couverture, `data:` et `http:` comprises (le bloc image
 *   sait les porter, et rien n'est converti : aucun fichier n'est créé). Un bloc image en tête, qui
 *   reprend ce qui avait été gardé. Position et hauteur du bandeau n'existent pas sur une image ;
 * - **une couverture image déjà en place** prend la place de l'image déplacée dans le contenu (les
 *   deux s'échangent) ; un dégradé ou une couleur, qui ne sont pas des images, sont remplacés, et
 *   « Annuler » les rend.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isHttps = (value: string) => /^https:\/\/\S+$/i.test(value);

/** Ce qu'une couverture peut garder d'une image : sa pièce jointe, sinon son adresse `https:`. */
export function coverValueOfImage(
  attrs: Record<string, unknown> | null | undefined,
): string | null {
  const attachment = imageAttachment(attrs);
  if (attachment) return attachment;
  const src = attrs?.src;
  return typeof src === 'string' && isHttps(src) ? src : null;
}

/**
 * Référence d'un bloc image telle que le cœur la lit (`image_ref`) : sa pièce jointe, sinon son
 * adresse, quelle qu'elle soit.
 */
export function imageRefOf(attrs: Record<string, unknown> | null | undefined): string | null {
  const attachment = imageAttachment(attrs);
  if (attachment) return attachment;
  const src = attrs?.src;
  return typeof src === 'string' && src ? src : null;
}

/** Attributs d'image sans place sur une couverture, valeurs douteuses écartées. */
export function keptImageAttrs(attrs: unknown): CoverImageKeep {
  if (!isRecord(attrs)) return {};
  const keep: CoverImageKeep = {};
  for (const key of ['alt', 'title', 'caption'] as const) {
    const value = attrs[key];
    if (typeof value === 'string' && value) keep[key] = value;
  }
  const { width, ratio } = attrs;
  if (typeof width === 'number' && Number.isFinite(width) && width > 0 && width <= 100)
    keep.width = width;
  if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0) keep.ratio = ratio;
  return keep;
}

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
  const keep = keptImageAttrs(isRecord(row.coverLook) ? row.coverLook.image : null);
  return imageAttachment({ attachment: value })
    ? { attachment: value, ...keep }
    : { src: value, ...keep };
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

/** Chemin d'indices du bloc en `pos`, depuis la racine du document (la place que lit le cœur). */
export function pathAt(doc: PMNode, pos: number): number[] {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  return Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.index(depth));
}

/** Bloc image de cette référence dans un contenu enregistré, et son chemin ; `null` s'il n'y est plus. */
export function imageInContent(
  content: unknown,
  value: string,
): { attrs: Record<string, unknown>; path: number[] } | null {
  let found: { attrs: Record<string, unknown>; path: number[] } | null = null;
  const walk = (node: unknown, path: number[]) => {
    if (found || !isRecord(node) || !Array.isArray(node.content)) return;
    node.content.forEach((child: unknown, i) => {
      if (found || !isRecord(child)) return;
      const attrs = isRecord(child.attrs) ? child.attrs : null;
      if (child.type === 'image' && imageRefOf(attrs) === value)
        found = { attrs: attrs!, path: [...path, i] };
      else walk(child, [...path, i]);
    });
  };
  walk(content, []);
  return found;
}

/**
 * Couverture enregistrée d'une ligne, image et allure (`null` : absent) : ce que le cœur compare
 * avant le geste. Une autre, posée entre-temps (autre vue, autre appareil), refuse le geste.
 */
export const coverStateOf = (row: Pick<Row, 'cover' | 'coverLook'>) => ({
  cover: row.cover ?? null,
  coverLook: row.coverLook ?? null,
});

/** Bloc image (JSON) tel que le contenu le range. */
const imageNode = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });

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
 * la couverture d'après est acceptée aussi, et l'image à retirer peut déjà manquer.
 */
export function replayOf(move: RowImageMove): RowImageMove {
  return {
    ...move,
    expect: [...move.expect, { cover: move.cover ?? null, coverLook: move.coverLook ?? null }],
    take: move.take ? { ...move.take, optional: true } : move.take,
  };
}
