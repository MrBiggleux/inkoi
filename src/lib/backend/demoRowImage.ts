import { isAttachmentId } from '../attachmentId';
import { BackendError } from './errors';
import type { RowImageMove } from './index';

/*
 * Moteur de démonstration : le déplacement d'une image entre le contenu d'une ligne et sa
 * couverture, comme le fait le cœur (`crates/inkoi-core/src/row_image.rs`, qui fait foi). Mêmes
 * refus : `rowImageChanged` (couverture qui n'est plus celle attendue, image à retirer absente),
 * `rowImageLost` (une image disparaîtrait). Sans dépendance vers l'interface (`check-bundle`).
 */

type Json = Record<string, unknown>;
type Block = { type?: string; attrs?: Json; content?: Block[] } & Json;

const isRecord = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown) => (typeof v === 'string' && v ? v : null);

/** Référence d'un bloc image : sa pièce jointe si elle en a la forme, sinon son adresse. */
export function imageRef(node: unknown): string | null {
  if (!isRecord(node) || node.type !== 'image' || !isRecord(node.attrs)) return null;
  const attachment = text(node.attrs.attachment);
  if (attachment && isAttachmentId(attachment)) return attachment;
  return text(node.attrs.src);
}

/** Image de couverture d'une ligne (chaîne, ou couverture de page rangée là). */
export function coverRef(row: Json): string | null {
  const cover = row.cover;
  if (typeof cover === 'string') return cover || null;
  if (isRecord(cover) && cover.type === 'image') return text(cover.value);
  return null;
}

function contentRefs(node: unknown, out: string[] = []): string[] {
  const value = imageRef(node);
  if (value) out.push(value);
  if (isRecord(node) && Array.isArray(node.content))
    for (const c of node.content) contentRefs(c, out);
  return out;
}

const at = (root: Block, path: number[]): Block | undefined =>
  path.reduce<Block | undefined>((node, i) => node?.content?.[i], root);

function find(root: Block, value: string, hint: number[]): number[] | null {
  if (hint.length && imageRef(at(root, hint)) === value) return hint;
  const found: number[][] = [];
  const walk = (node: Block, path: number[]) =>
    node.content?.forEach((child, i) => {
      const here = [...path, i];
      if (imageRef(child) === value) found.push(here);
      else walk(child, here);
    });
  walk(root, []);
  const score = (path: number[]) => {
    let common = 0;
    while (common < path.length && path[common] === hint[common]) common++;
    const gap =
      path[common] !== undefined && hint[common] !== undefined
        ? Math.abs(path[common] - hint[common])
        : 0;
    return [-common, gap];
  };
  found.sort((a, b) => {
    const [ca, ga] = score(a);
    const [cb, gb] = score(b);
    return ca - cb || ga - gb;
  });
  return found[0] ?? null;
}

/**
 * Blocs où une image peut entrer, et sa première place possible (un élément de liste commence par
 * un paragraphe) : la liste du cœur (`IMAGE_PARENTS`), tenue d'accord avec le schéma de l'éditeur
 * par la suite partagée (`demoRowImage.test.ts`).
 */
export const IMAGE_PARENTS: Record<string, number> = {
  doc: 0,
  blockquote: 0,
  listItem: 1,
  taskItem: 1,
  bulletEntry: 1,
  detailsContent: 0,
  callout: 0,
  column: 0,
  tableCell: 0,
  tableHeader: 0,
};
const acceptsImage = (holder: Block, index: number) => {
  const first = IMAGE_PARENTS[holder.type ?? ''];
  return first !== undefined && index >= first && index <= (holder.content?.length ?? 0);
};

/** Égalité de deux valeurs JSON, ordre des clés compris comme sans importance. */
function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b))
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((v, i) => sameJson(v, b[i]))
    );
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && sameJson(a[k], b[k]));
}

/** Couverture enregistrée d'une ligne, ses deux champs (`null` : absent). */
const coverState = (row: Json) => ({ cover: row.cover ?? null, coverLook: row.coverLook ?? null });

/**
 * Forme d'un document, comme `content::validate` du cœur ; la raison d'un refus, ou `null`. Les
 * raisons sont celles du cœur, mot pour mot : un détail technique de l'erreur `invalidContent`, dont
 * le message, lui, est traduit (`describeError`).
 */
function docError(doc: unknown): string | null {
  if (doc === null) return null;
  // i18n-ignore : détail technique, celui du cœur.
  if (!isRecord(doc)) return 'objet attendu';
  if (typeof doc.type === 'string' && doc.type !== 'doc')
    // i18n-ignore : détail technique, celui du cœur.
    return `nœud racine « ${doc.type} » au lieu de « doc »`;
  // i18n-ignore : détail technique, celui du cœur.
  if (doc.type !== 'doc') return 'nœud racine « doc » attendu';
  if (doc.content !== undefined && !Array.isArray(doc.content))
    // i18n-ignore : détail technique, celui du cœur.
    return '« content » doit être une liste';
  return null;
}
const isEmptyParagraph = (b: Block | undefined) =>
  b?.type === 'paragraph' && !(b.content?.length ?? 0);
const isEmptyDoc = (doc: Block) =>
  !doc.content?.length || (doc.content.length === 1 && isEmptyParagraph(doc.content[0]));

/** Applique le geste à une ligne et à son contenu (copies rendues), ou refuse. */
export function applyRowImageMove(
  row: Json,
  content: unknown,
  move: RowImageMove,
  subject: string,
): { row: Json; content: unknown } {
  const changed = () => new BackendError('rowImageChanged', subject);
  const current = coverState(row);
  const expected = (e: { cover?: unknown; coverLook?: unknown }) =>
    sameJson(e.cover ?? null, current.cover) && sameJson(e.coverLook ?? null, current.coverLook);
  if (!move.expect.some(expected)) throw changed();
  // Le contenu d'une fiche retenu pendant le geste, s'il est donné, à la place de l'enregistré.
  if (move.over) content = move.over.content;
  const before = [...(coverRef(row) ? [coverRef(row)!] : []), ...contentRefs(content)];
  const doc: Block = isRecord(content)
    ? (structuredClone(content) as Block)
    : { type: 'doc', content: [{ type: 'paragraph' }] };
  doc.content ??= [];
  const putValue = move.put ? imageRef(move.put.node) : null;
  const put = move.put && putValue && !contentRefs(doc).includes(putValue) ? move.put : null;
  let placed = false;
  if (move.take) {
    const path = find(doc, move.take.value, move.take.path);
    if (path) {
      const parent = path.slice(0, -1);
      const index = path[path.length - 1];
      const siblings = at(doc, parent)!.content!;
      if (put) {
        siblings[index] = structuredClone(put.node) as Block;
        placed = true;
      } else if (siblings.length === 1 && parent.length) siblings[index] = { type: 'paragraph' };
      else siblings.splice(index, 1);
    } else if (!move.take.optional) throw changed();
  }
  if (put && !placed) {
    const parentPath = put.path.slice(0, -1);
    const index = put.path[put.path.length - 1];
    const holder = put.path.length ? at(doc, parentPath) : undefined;
    // La place demandée si le bloc y accepte une image, sinon la tête du document.
    const ok = !!holder && acceptsImage(holder, index);
    const target = ok ? holder : doc;
    const where = ok ? index : 0;
    target.content ??= [];
    if (target.content.length === 1 && isEmptyParagraph(target.content[where]))
      target.content[where] = structuredClone(put.node) as Block;
    else target.content.splice(where, 0, structuredClone(put.node) as Block);
  }
  if (!doc.content.length) doc.content = [{ type: 'paragraph' }];
  const shape = docError(doc);
  if (shape) throw new BackendError('invalidContent', subject, shape);
  const nextContent = isEmptyDoc(doc) ? null : doc;
  const next: Json = { ...row };
  delete next.cover;
  delete next.coverLook;
  if (move.cover) next.cover = move.cover;
  if (isRecord(move.coverLook)) next.coverLook = structuredClone(move.coverLook);
  const after = [...(coverRef(next) ? [coverRef(next)!] : []), ...contentRefs(nextContent)];
  if (before.some((r) => !after.includes(r))) throw new BackendError('rowImageLost', subject);
  return { row: next, content: nextContent };
}
