import type { Node as PMNode } from '@tiptap/pm/model';
import type { CoverImageKeep } from '@/lib/types';
import { imageAttachment } from './imageSource';

/*
 * Une image passe du contenu à la couverture de ce qui le porte, et inversement : la fiche d'une
 * ligne de base (`features/database/rowImageMove.ts`) ou une page ordinaire
 * (`features/cover/pageImageMove.ts`). Le cœur fait le déplacement, en une transaction, et tient
 * la règle « aucune image ne disparaît » (`row_image.rs`, `page_image.rs`) ; ce module ne porte
 * que ce qui décrit le geste voulu, commun aux deux hôtes. Fonctions pures.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

const isHttps = (value: string) => /^https:\/\/\S+$/i.test(value);
const isData = (value: string) => /^data:/i.test(value);

/**
 * Ce qu'une couverture peut recevoir d'une image : sa pièce jointe, son adresse `https:`, ou son
 * image intégrée (`data:`, d'avant l'ADR 0020), que le cœur sort d'abord en pièce jointe dans la
 * même opération. `null` pour une adresse `http:`, qui ne s'afficherait pas en couverture.
 */
export function coverValueOfImage(
  attrs: Record<string, unknown> | null | undefined,
): string | null {
  const attachment = imageAttachment(attrs);
  if (attachment) return attachment;
  const src = attrs?.src;
  return typeof src === 'string' && (isHttps(src) || isData(src)) ? src : null;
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

/**
 * Attributs d'image sans place sur une couverture, valeurs douteuses écartées : ce que l'image
 * avait dans le contenu et qu'elle doit y retrouver. `blockId` en fait partie : une image est
 * citable (`blockRefs.ts`), et la citation faite depuis une autre page ne la retrouve que par lui.
 */
export function keptImageAttrs(attrs: unknown): CoverImageKeep {
  if (!isRecord(attrs)) return {};
  const keep: CoverImageKeep = {};
  for (const key of ['alt', 'title', 'caption', 'blockId', 'decoration'] as const) {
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
 * Attributs du bloc image que redevient une image de couverture, avec ce qui avait été gardé
 * (`keep`). Une pièce jointe reste une pièce jointe ; toute autre adresse (`https:`, `http:`,
 * `data:`) va dans `src`, telle quelle.
 */
export function imageAttrsOfCover(value: string, keep: unknown): Record<string, unknown> {
  const kept = keptImageAttrs(keep);
  return imageAttachment({ attachment: value })
    ? { attachment: value, ...kept }
    : { src: value, ...kept };
}

/** Chemin d'indices du bloc en `pos`, depuis la racine du document (la place que lit le cœur). */
export function pathAt(doc: PMNode, pos: number): number[] {
  const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
  return Array.from({ length: $pos.depth + 1 }, (_, depth) => $pos.index(depth));
}

/**
 * Bloc image de cette référence dans un contenu enregistré, et son chemin ; `null` s'il n'y est
 * plus. `hint` : la place où le geste l'a mis. Le bloc qui s'y trouve est pris d'abord : la même
 * image peut être citée ailleurs dans le document, et c'est celui du geste qu'il faut retrouver.
 */
export function imageInContent(
  content: unknown,
  value: string,
  hint?: number[],
): { attrs: Record<string, unknown>; path: number[] } | null {
  if (hint?.length) {
    const at = hint.reduce<unknown>(
      (node, i) => (isRecord(node) && Array.isArray(node.content) ? node.content[i] : null),
      content,
    );
    const attrs = isRecord(at) && at.type === 'image' && isRecord(at.attrs) ? at.attrs : null;
    if (attrs && imageRefOf(attrs) === value) return { attrs, path: hint };
  }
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
 * Nombre de blocs image d'un contenu enregistré qui portent déjà tout ce que porte `node` (même
 * image, même valeur pour chacun de ses attributs non nuls et non vides) : la règle du cœur pour
 * écarter un bloc qui n'apporterait rien (`covering`, `crates/inkoi-core/src/row_image.rs`).
 */
export function twinsOf(content: unknown, node: { attrs: Record<string, unknown> }): number {
  const value = imageRefOf(node.attrs);
  if (!value) return 0;
  const wanted = Object.entries(node.attrs).filter(
    ([, v]) => v !== null && v !== undefined && v !== '',
  );
  const carries = (attrs: Record<string, unknown>) =>
    wanted.every(([key, v]) => JSON.stringify(attrs[key]) === JSON.stringify(v));
  const walk = (holder: unknown): number =>
    isRecord(holder) && Array.isArray(holder.content)
      ? holder.content.reduce<number>((sum, child: unknown) => {
          const attrs = isRecord(child) && isRecord(child.attrs) ? child.attrs : null;
          const twin =
            isRecord(child) &&
            child.type === 'image' &&
            imageRefOf(attrs) === value &&
            carries(attrs!);
          return sum + (twin ? 1 : 0) + walk(child);
        }, 0)
      : 0;
  return walk(content);
}

/** Bloc image (JSON) tel que le contenu le range. */
export const imageNode = (attrs: Record<string, unknown>) => ({ type: 'image', attrs });
