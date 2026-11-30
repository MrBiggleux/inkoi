import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { insertPoint } from '@tiptap/pm/transform';
import { imageAttachment } from '@/features/editor/imageSource';
import { isAttachmentId } from '@/lib/attachmentId';
import type { CoverImageKeep, Row } from './model';
import { rowCover, rowCoverImage, withRowCover } from './rowLook';

/*
 * Une image passe du contenu d'une ligne à sa couverture, et inversement (demande du
 * 30 novembre 2026). Seule la référence bouge : la pièce jointe (ADR 0020) ou l'adresse `https:`
 * n'est ni copiée ni supprimée. Règles du geste, en fonctions pures (`rowImageMove.test.ts`) ;
 * l'écriture et l'éditeur sont dans `useRowImageMove.ts`.
 *
 * Ce qui passe d'un côté à l'autre :
 * - **vers la couverture** : la pièce jointe ou l'adresse. Légende, texte de remplacement, titre,
 *   largeur et proportions n'ont pas de place sur une couverture : ils sont gardés avec elle
 *   (`coverLook.image`), sans s'afficher. La hauteur d'une couverture déjà en place reste ;
 *   l'image est centrée ;
 * - **vers le contenu** : un bloc image en tête, qui reprend ce qui avait été gardé. La position
 *   et la hauteur du bandeau n'existent pas sur une image : elles ne reviennent pas ;
 * - **une couverture déjà en place** n'est jamais perdue : une image prend la place de l'image
 *   déplacée dans le contenu (les deux s'échangent) ; un dégradé ou une couleur, qui ne sont pas
 *   des images, sont remplacés, et « Annuler » les rend.
 *
 * Écartées : une image intégrée (`data:`, d'avant l'ADR 0020) ou en `http:`. Une ligne n'écrit
 * jamais de `data:` (ADR 0021 §2), et la convertir créerait un fichier.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isHttps = (value: string) => /^https:\/\/\S+$/i.test(value);

/** Ce qu'une couverture garde d'une image : sa pièce jointe, sinon son adresse `https:`. */
export function coverValueOfImage(
  attrs: Record<string, unknown> | null | undefined,
): string | null {
  const attachment = imageAttachment(attrs);
  if (attachment) return attachment;
  const src = attrs?.src;
  return typeof src === 'string' && isHttps(src) ? src : null;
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
 * Attributs du bloc image que redevient la couverture d'une ligne ; `null` sans couverture, pour
 * un dégradé, une couleur ou une image qui ne peut pas aller dans le contenu (`data:`, `http:`).
 */
export function imageOfCover(
  row: Pick<Row, 'cover' | 'coverLook'>,
): Record<string, unknown> | null {
  const value = rowCoverImage(row);
  if (!value) return null;
  const keep = keptImageAttrs(isRecord(row.coverLook) ? row.coverLook.image : null);
  if (isHttps(value)) return { src: value, ...keep };
  return isAttachmentId(value) ? { attachment: value, ...keep } : null;
}

/**
 * Ligne dont la couverture devient l'image de ces attributs. La hauteur d'une couverture déjà en
 * place reste ; l'image est centrée ; ce que l'image avait en plus est gardé (`coverLook.image`).
 * La ligne est rendue telle quelle si l'image ne peut pas être une couverture.
 */
export function rowWithImageCover<R extends Row>(row: R, attrs: Record<string, unknown>): R {
  const value = coverValueOfImage(attrs);
  if (!value) return row;
  const height = rowCover(row)?.height;
  const next = withRowCover(row, { type: 'image', value, ...(height ? { height } : {}) });
  const keep = keptImageAttrs(attrs);
  if (!Object.keys(keep).length) return next;
  return { ...next, coverLook: { ...(next.coverLook ?? {}), image: keep } };
}

/** Couverture d'une ligne telle qu'enregistrée (deux champs), pour la remettre à l'identique. */
export type RowLook = Pick<Row, 'cover' | 'coverLook'>;

export function lookOf(row: Row): RowLook {
  return {
    ...(row.cover !== undefined ? { cover: row.cover } : {}),
    ...(row.coverLook !== undefined ? { coverLook: structuredClone(row.coverLook) } : {}),
  };
}

/** Ligne avec cette couverture, champs remis à l'identique (absents s'ils l'étaient). */
export function withLook<R extends Row>(row: R, look: RowLook): R {
  const next = { ...row };
  delete next.cover;
  delete next.coverLook;
  return { ...next, ...structuredClone(look) };
}

/** Même couverture enregistrée (comparaison des deux champs). */
export const sameLook = (a: Row, b: RowLook) =>
  JSON.stringify(lookOf(a)) === JSON.stringify(lookOf(b as Row));

/** Le bloc est-il une image de cette valeur (pièce jointe ou adresse) ? */
const isImage = (node: PMNode | null | undefined, value: string) =>
  node?.type.name === 'image' && coverValueOfImage(node.attrs) === value;

/**
 * Position du bloc image de cette valeur : à `pos` s'il y est encore, sinon le plus proche de
 * `pos` dans le document (le texte a pu bouger depuis le choix) ; `null` s'il n'y est plus.
 */
export function findImage(doc: PMNode, pos: number, value: string): number | null {
  if (pos >= 0 && pos < doc.content.size && isImage(doc.nodeAt(pos), value)) return pos;
  let best: number | null = null;
  doc.descendants((node, at) => {
    if (!isImage(node, value)) return true;
    if (best === null || Math.abs(at - pos) < Math.abs(best - pos)) best = at;
    return false;
  });
  return best;
}

/**
 * Retire le bloc en `pos`, ou le remplace par `replacement`. Un conteneur (colonne, cellule,
 * bloc repliable, encadré) qui n'aurait plus rien garde un paragraphe vide, comme le document.
 * Rend la position où le bloc était.
 */
export function takeBlock(tr: Transaction, pos: number, replacement: PMNode | null): number {
  const node = tr.doc.nodeAt(pos);
  if (!node) return pos;
  const end = pos + node.nodeSize;
  if (replacement) {
    tr.replaceWith(pos, end, replacement);
    return pos;
  }
  const $pos = tr.doc.resolve(pos);
  const paragraph = tr.doc.type.schema.nodes.paragraph;
  const index = $pos.index();
  if ($pos.parent.childCount === 1 && $pos.parent.canReplaceWith(index, index + 1, paragraph))
    tr.replaceWith(pos, end, paragraph.create());
  else tr.delete(pos, end);
  return pos;
}

/**
 * Remet un bloc à `pos` (position suivie depuis son retrait) : à la place d'un paragraphe vide
 * laissé par le retrait, sinon au point d'insertion valide le plus proche, sinon en tête.
 */
export function putBlockBack(tr: Transaction, pos: number, block: PMNode): void {
  const at = Math.max(0, Math.min(pos, tr.doc.content.size));
  const here = tr.doc.nodeAt(at);
  if (here?.type.name === 'paragraph' && here.content.size === 0) {
    tr.replaceWith(at, at + here.nodeSize, block);
    return;
  }
  tr.insert(insertPoint(tr.doc, at, block.type) ?? 0, block);
}

/** Contenu tel que la ligne l'enregistre : `null` pour un document vide (un paragraphe sans texte). */
export function rowContentOf(doc: PMNode): JSONContent | null {
  const json = doc.toJSON() as JSONContent;
  const blocks = json.content ?? [];
  const empty =
    blocks.length === 0 ||
    (blocks.length === 1 && blocks[0].type === 'paragraph' && !blocks[0].content?.length);
  return empty ? null : json;
}
