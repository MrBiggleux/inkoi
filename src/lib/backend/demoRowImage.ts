import { isAttachmentId } from '../attachmentId';
import { BackendError } from './errors';
import type { PageImageMove, RowImageMove } from './index';

/*
 * Moteur de démonstration : le déplacement d'une image entre le contenu d'une ligne et sa
 * couverture, comme le fait le cœur (`crates/inkoi-core/src/row_image.rs`, qui fait foi). Mêmes
 * refus : `rowImageChanged` (couverture qui n'est plus celle attendue, image à retirer absente),
 * `rowImageLost` (une image disparaîtrait), `imageNotAttachable` (image intégrée qui ne sort pas en
 * pièce jointe). Le même geste pour une page ordinaire (`page_image.rs`) : `applyPageImageMove`.
 * Sans dépendance vers l'interface (`check-bundle`).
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

export function contentRefs(node: unknown, out: string[] = []): string[] {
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

/**
 * Une image intégrée qui s'afficherait en couverture (PNG, JPEG, GIF, WebP, AVIF), comme
 * `shows_as_cover` du cœur ; toute autre valeur (pièce jointe, adresse) : vrai.
 */
export const showsAsCover = (value: string) =>
  !/^data:/i.test(value) || /^data:image\/(png|jpe?g|gif|webp|avif);/i.test(value);

/**
 * Le geste convertit-il une image intégrée de ce qui est enregistré (`stored` : ses références) ?
 * Un geste rejoué, dont la page ou la ligne a déjà la pièce jointe, ne convertit rien.
 */
export const converts = (aliases: Alias[], stored: string[]) =>
  aliases.some(([from]) => stored.includes(from));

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

/** Un changement fait au contenu par le geste (`ContentEdit` du cœur). */
export interface ContentEdit {
  parent: number[];
  index: number;
  remove: number;
  insert: unknown[];
}

/** Bloc image qui quitte le contenu, et celui qui y entre : les champs communs aux deux gestes. */
type ContentMove = Pick<RowImageMove, 'take' | 'put'>;

/**
 * Nombre de blocs image du contenu qui portent déjà tout ce que porte `node` (même image, mêmes
 * valeurs pour chacun de ses attributs non nuls et non vides), comme `covering` du cœur.
 */
function covering(root: Block, node: unknown, value: string): number {
  const wanted = isRecord(node) && isRecord(node.attrs) ? node.attrs : {};
  const carries = (block: Block) =>
    Object.entries(wanted).every(
      ([key, v]) => v === null || v === undefined || v === '' || sameJson(block.attrs?.[key], v),
    );
  const walk = (holder: Block): number =>
    (holder.content ?? []).reduce(
      (sum, child) => sum + (imageRef(child) === value && carries(child) ? 1 : 0) + walk(child),
      0,
    );
  return walk(root);
}

/**
 * Ce qu'une image garde avec sa couverture, valeurs douteuses écartées (`kept_image_attrs` du
 * cœur, règle de `keptImageAttrs` de l'interface, qui l'écrit).
 */
function keptImageAttrs(keep: unknown): Json {
  if (!isRecord(keep)) return {};
  const kept: Json = {};
  for (const key of ['alt', 'title', 'caption', 'blockId', 'decoration'])
    if (text(keep[key])) kept[key] = keep[key];
  const { width, ratio } = keep;
  if (typeof width === 'number' && Number.isFinite(width) && width > 0 && width <= 100)
    kept.width = width;
  if (typeof ratio === 'number' && Number.isFinite(ratio) && ratio > 0) kept.ratio = ratio;
  return kept;
}

/**
 * Bloc image que redevient une image de couverture, avec ce qu'elle garde (`keep`), comme
 * `image_of_cover` du cœur : la pièce jointe reste une pièce jointe, toute autre adresse va dans
 * `src`. `null` sans image en couverture.
 */
function imageOfCover(cover: string | null, keep: unknown): Block | null {
  if (!cover) return null;
  const key = isAttachmentId(cover) ? 'attachment' : 'src';
  return { type: 'image', attrs: { [key]: cover, ...keptImageAttrs(keep) } };
}

/**
 * Bloc qu'« Annuler » remettrait après un geste qui a écrit cette ligne : celui dont le geste
 * compte les doubles (`twins`). L'interface doit remettre le même (`imageOfCover` de
 * `features/database/rowImageMove.ts`), ce que tient la suite partagée (`demoRowImage.test.ts`).
 */
export const rowUndoBlock = (row: Json): Block | null =>
  imageOfCover(coverRef(row), isRecord(row.coverLook) ? row.coverLook.image : null);

/** Le même bloc pour la couverture écrite d'une page (`imageOfPageCover` de l'interface). */
export const pageUndoBlock = (cover: Json | null): Block | null =>
  imageOfCover(cover ? coverRef({ cover }) : null, cover?.image);

/**
 * Compte rendu avec le geste pour son « Annuler » (`undo_twins` du cœur) : les blocs du contenu
 * écrit qui portent déjà tout ce que porterait le bloc que l'annulation remettrait (`back`).
 * Zéro sans image en couverture.
 */
function undoTwins(content: unknown, back: Block | null): number {
  const value = imageRef(back);
  if (!value || !isRecord(content)) return 0;
  return covering(content as Block, back, value);
}

/** Ce que le geste a fait dans le contenu (`ContentMoved` du cœur). */
interface ContentMoved {
  edits: ContentEdit[];
  /**
   * Référence du bloc image **réellement entré** ; `null` si aucun ne l'est (rien à mettre, ou
   * bloc de la même image qui porte déjà tout). « Annuler » ne retire que ce que le geste a mis.
   */
  put: string | null;
}

/**
 * Le geste dans le contenu seul (`move_in_content` du cœur) : `doc` est modifié en place ; les
 * changements faits, dans l'ordre, et le bloc entré sont rendus.
 */
function moveInContent(doc: Block, move: ContentMove, changed: () => Error): ContentMoved {
  const edits: ContentEdit[] = [];
  doc.content ??= [];
  const putValue = move.put ? imageRef(move.put.node) : null;
  // Déjà dans le contenu : seuls comptent les blocs de la même image qui portent déjà tout ce
  // qu'il porte (`covering` du cœur). Le bloc entre s'il n'y en a pas plus que `twins`.
  const put =
    move.put && putValue && covering(doc, move.put.node, putValue) <= (move.put.twins ?? 0)
      ? move.put
      : null;
  let placed = false;
  if (move.take) {
    const path = find(doc, move.take.value, move.take.path);
    if (path) {
      const parent = path.slice(0, -1);
      const index = path[path.length - 1];
      const siblings = at(doc, parent)!.content!;
      let insert: Block[] = [];
      if (put) {
        insert = [structuredClone(put.node) as Block];
        placed = true;
      } else if (siblings.length === 1 && parent.length) insert = [{ type: 'paragraph' }];
      siblings.splice(index, 1, ...insert);
      edits.push({ parent, index, remove: 1, insert: structuredClone(insert) });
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
    const remove = target.content.length === 1 && isEmptyParagraph(target.content[where]) ? 1 : 0;
    target.content.splice(where, remove, structuredClone(put.node) as Block);
    edits.push({
      parent: ok ? parentPath : [],
      index: where,
      remove,
      insert: [structuredClone(put.node)],
    });
  }
  if (!doc.content.length) {
    doc.content = [{ type: 'paragraph' }];
    edits.push({ parent: [], index: 0, remove: 0, insert: [{ type: 'paragraph' }] });
  }
  return { edits, put: put ? putValue : null };
}

/** Image intégrée sortie en pièce jointe pour ce geste : son ancienne référence et la nouvelle. */
export type Alias = [from: string, to: string];

/** Toute image d'avant est encore là, sous son nom ou sous celui de sa pièce jointe (`ensure_kept`). */
function ensureKept(before: string[], after: string[], aliases: Alias[], subject: string) {
  const kept = (ref: string) =>
    after.includes(ref) || aliases.some(([from, to]) => from === ref && after.includes(to));
  if (!before.every(kept)) throw new BackendError('rowImageLost', subject);
}

const isData = (value: unknown): value is string =>
  typeof value === 'string' && /^data:/i.test(value);

/**
 * Images intégrées (`data:`) que le geste écrirait, sorties d'abord en pièces jointes
 * (`lighten_gesture` du cœur) : celle qui devient la couverture (refus `imageNotAttachable` si
 * elle ne se convertit pas), celle qui entre dans le contenu (laissée telle quelle sinon).
 * `attach` range l'image et rend son identifiant, ou `null`.
 */
export function lightenGesture<M extends ContentMove>(
  cover: string | null,
  move: M,
  attach: (src: string) => string | null,
  subject: string,
): { cover: string | null; move: M; aliases: Alias[] } {
  const aliases: Alias[] = [];
  let image = cover;
  if (isData(cover)) {
    const id = attach(cover);
    if (!id) throw new BackendError('imageNotAttachable', subject);
    aliases.push([cover, id]);
    image = id;
  }
  let put = move.put;
  const node = put?.node;
  if (put && isRecord(node) && node.type === 'image' && isRecord(node.attrs)) {
    const { src, attachment, ...attrs } = node.attrs;
    // Un nœud qui cite déjà une pièce jointe la garde ; seule la `data:` part.
    const cited = typeof attachment === 'string' && isAttachmentId(attachment) ? attachment : null;
    const id = isData(src) ? (cited ?? attach(src)) : null;
    if (id) {
      const old = imageRef(node);
      put = { ...put, node: { ...node, attrs: { ...attrs, attachment: id } } };
      if (old && old !== id) aliases.push([old, id]);
    }
  }
  return { cover: image, move: { ...move, put }, aliases };
}

/** Applique le geste à une ligne et à son contenu (copies rendues), ou refuse. */
export function applyRowImageMove(
  row: Json,
  content: unknown,
  move: RowImageMove,
  subject: string,
  aliases: Alias[] = [],
): { row: Json; content: unknown; put: string | null; twins: number } {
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
  const moved = moveInContent(doc, move, changed);
  const shape = docError(doc);
  if (shape) throw new BackendError('invalidContent', subject, shape);
  const nextContent = isEmptyDoc(doc) ? null : doc;
  const next: Json = { ...row };
  delete next.cover;
  delete next.coverLook;
  if (move.cover) next.cover = move.cover;
  if (isRecord(move.coverLook)) next.coverLook = structuredClone(move.coverLook);
  const after = [...(coverRef(next) ? [coverRef(next)!] : []), ...contentRefs(nextContent)];
  ensureKept(before, after, aliases, subject);
  const twins = undoTwins(nextContent, rowUndoBlock(next));
  return { row: next, content: nextContent, put: moved.put, twins };
}

/**
 * Applique le geste à une page ordinaire (`page_image.rs` du cœur) : sa couverture et le contenu
 * de son document (copies rendues), avec les changements de blocs à reporter dans son état Yjs.
 */
export function applyPageImageMove(
  cover: unknown,
  content: unknown,
  move: PageImageMove,
  subject: string,
  aliases: Alias[] = [],
): {
  cover: Json | null;
  content: unknown;
  edits: ContentEdit[];
  put: string | null;
  twins: number;
} {
  const changed = () => new BackendError('rowImageChanged', subject);
  const current = isRecord(cover) ? cover : null;
  if (!move.expect.some((e) => sameJson(e ?? null, current))) throw changed();
  const coverImage = (value: Json | null) => (value ? coverRef({ cover: value }) : null);
  const refs = (value: Json | null, doc: unknown) => [
    ...(coverImage(value) ? [coverImage(value)!] : []),
    ...contentRefs(doc),
  ];
  const before = refs(current, content);
  const doc: Block = isRecord(content) ? (structuredClone(content) as Block) : { type: 'doc' };
  const { edits, put } = moveInContent(doc, move, changed);
  const shape = docError(doc);
  if (shape) throw new BackendError('invalidContent', subject, shape);
  const next = isRecord(move.cover) ? (structuredClone(move.cover) as Json) : null;
  ensureKept(before, refs(next, doc), aliases, subject);
  const twins = undoTwins(doc, pageUndoBlock(next));
  return { cover: next, content: doc, edits, put, twins };
}
