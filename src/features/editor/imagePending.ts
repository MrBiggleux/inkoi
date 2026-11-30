import type { Node as PMNode, Slice } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey, yUndoPluginKey } from '@tiptap/y-tiptap';
import { describeError, t } from '@/i18n';
import { toast } from '@/store/toasts';
import { newBlockId } from './blockRefs';
import { imageAttachment } from './imageSource';
import {
  attachDataImage,
  attachmentImageLoads,
  inlineCitedImage,
  isKnownAttachment,
  type AttachedImage,
  type InlinedImage,
} from './imageUpload';

/*
 * Ce qui attend la fin d'un enregistrement dans un document (ADR 0020 §2, relecture du lot M1.3).
 *
 * Enregistrer une pièce jointe prend du temps, et pendant ce temps le document vit : on y tape,
 * on y sélectionne autre chose, on quitte la page. Rien de ce qui est collé ne doit attendre la
 * fin d'un enregistrement pour entrer, ni arriver ailleurs que là où on l'a mis.
 *
 * - **Images `data:` d'un contenu collé ou déposé** (HTML d'une page web, Markdown, bloc d'une
 *   page d'avant l'ADR) : le contenu entre tout de suite, texte compris. Dans la même transaction,
 *   chaque image `data:` devient un bloc image en attente : sans `src`, reconnu par un repère
 *   posé sur lui (`Waiting`), son image gardée en mémoire. L'enregistrement fini, le bloc reçoit
 *   sa pièce jointe. S'il échoue, le bloc reprend sa `data:`, comme avant l'ADR : l'image n'est
 *   jamais perdue. Le document ne porte donc de `data:` qu'en dernier recours.
 * - **Image copiée d'une autre installation d'Inkoi** : elle arrive avec un identifiant de pièce
 *   jointe et son image en `data:`. L'identifiant ne vaut que si le fichier existe ici ; sinon la
 *   pièce jointe est créée depuis la `data:`.
 * - **Fichiers collés ou déposés** : leur emplacement est gardé (`holdAnchor`) et suivi de la
 *   même façon ; ils y entrent une fois enregistrés, sans remplacer ce qu'on a sélectionné
 *   entre-temps.
 *
 * - **Entrée du journal** (`inline`) : rien n'y devient une pièce jointe. Une image `data:` collée
 *   reste comme elle arrive, comme avant l'ADR ; un bloc image collé d'une page ordinaire, qui
 *   cite une pièce jointe, attend de la même façon que son image soit redessinée dans le contenu
 *   de l'entrée, et ne cite plus rien.
 *
 * - **Bloc en attente retiré** (supprimé, collage annulé) : l'image voisine ne reçoit rien. Une
 *   tâche qui attendait son tour n'est pas lancée ; le résultat d'une tâche en cours est gardé.
 *   Si le bloc revient (Annuler, Rétablir), il reçoit son image ou sa tâche repart.
 *
 * - **Page qui se ferme** : l'éditeur rend d'abord leur image aux blocs encore en attente
 *   (`returnPendingImages`, avant la dernière écriture de la page) : leur `data:`, comme avant
 *   l'ADR. Rien n'est perdu. Si la page s'est fermée sans cela, chaque image qui n'a pas pu entrer
 *   est dite, enregistrée ou non.
 */

/** Transaction qui insère un contenu venu de l'utilisateur sans passer par le collage natif. */
export const USER_INSERT = 'imagePending$insert';

/**
 * Bloc image en attente. Il se reconnaît à son repère, un identifiant de bloc (`blockId`) posé sur
 * lui au collage et que personne d'autre ne porte : ni une position ni « une image sans adresse »
 * ne suffisent, le bloc voisin étant souvent une image en pièce jointe, sans adresse elle aussi.
 * Le repère suit le bloc où qu'il aille : déplacé, retiré puis revenu par Annuler ou Rétablir.
 */
interface Waiting {
  /** Position du bloc ; `-1` tant qu'il n'est plus dans le document. */
  pos: number;
  key: string;
}

/** Emplacement gardé : sa position, et le bloc de premier niveau qui la porte. */
interface Held {
  pos: number;
  block: PMNode | null;
  offset: number;
}

/**
 * Emplacement gardé pour des fichiers : là où ils entreront (`start`), et la fin de ce qu'ils
 * remplaceront (`end`, la sélection au moment du collage ; `null` s'ils ne remplacent rien).
 */
interface Anchor {
  start: Held;
  end: Held | null;
}

interface PendingState {
  /** Blocs image en attente de leur pièce jointe, par tâche. */
  images: ReadonlyMap<string, Waiting>;
  /** Emplacements gardés pour des fichiers en cours d'enregistrement. */
  anchors: ReadonlyMap<string, Anchor>;
}

interface Action {
  wait?: [id: string, pos: number, key: string][];
  done?: string[];
  hold?: [id: string, from: number, to: number];
  release?: string;
}

interface Job {
  /** Image du nœud collé ; `null` pour un bloc qui ne cite qu'une pièce jointe (entrée du journal). */
  dataUrl: string | null;
  alt: string;
  /** Pièce jointe citée par le nœud collé : gardée si elle existe ici. */
  probe: string | null;
  /** Entrée du journal : l'image entre dans le contenu, la pièce jointe n'est plus citée. */
  inline?: boolean;
  /** Le repère du bloc était déjà son identifiant de bloc (bloc cité ailleurs) : il le garde. */
  ownKey: boolean;
}

/** Ce qu'une tâche a rendu : la pièce jointe (ou l'image d'une entrée du journal), ou son échec. */
interface Outcome {
  job: Job;
  attached: AttachedImage | InlinedImage | null;
  failure: unknown;
}

export const imagePendingKey = new PluginKey<PendingState>('imagePending');

const isDataUrl = (src: unknown): src is string => typeof src === 'string' && /^data:/i.test(src);

/** Collage ou dépôt natif, ou insertion marquée [`USER_INSERT`] (Markdown collé). */
const isUserInsert = (tr: Transaction) =>
  tr.docChanged &&
  (tr.getMeta('uiEvent') === 'paste' ||
    tr.getMeta('uiEvent') === 'drop' ||
    tr.getMeta('paste') === true ||
    tr.getMeta(USER_INSERT) === true);

/** Plages du document final touchées par les transactions `wanted`, parmi `transactions`. */
function insertedRanges(
  transactions: readonly Transaction[],
  wanted: (tr: Transaction) => boolean,
): [from: number, to: number][] {
  const ranges: [number, number][] = [];
  transactions.forEach((tr, index) => {
    if (!wanted(tr)) return;
    tr.mapping.maps.forEach((map, step) => {
      map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
        let from = tr.mapping.slice(step + 1).map(newStart, -1);
        let to = tr.mapping.slice(step + 1).map(newEnd, 1);
        for (const later of transactions.slice(index + 1)) {
          from = later.mapping.map(from, -1);
          to = later.mapping.map(to, 1);
        }
        if (to > from) ranges.push([from, to]);
      });
    });
  });
  return ranges;
}

/** Ce nœud est-il le bloc en attente de repère `key` (une image, sans image à elle) ? */
const isWaiting = (node: PMNode | null | undefined, key: string): node is PMNode =>
  !!node && node.type.name === 'image' && !node.attrs.src && node.attrs.blockId === key;

/** Le bloc en attente de repère `key`, s'il est en `pos`. */
function waiting(state: EditorState, pos: number, key: string): PMNode | null {
  const node = pos >= 0 && pos < state.doc.content.size ? state.doc.nodeAt(pos) : null;
  return isWaiting(node, key) ? node : null;
}

/** Position du bloc en attente de repère `key`, cherché dans tout le document ; `-1` s'il n'y est pas. */
function find(doc: PMNode, key: string): number {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && isWaiting(node, key)) found = pos;
    return found < 0;
  });
  return found;
}

/** Un contenu inséré porte-t-il un des blocs en attente absents du document (`lost`) ? */
function carries(slice: Slice | undefined, lost: ReadonlyMap<string, string>): boolean {
  let found = false;
  slice?.content.descendants((node) => {
    if (node.type.name === 'image' && lost.has(node.attrs.blockId as string)) found = true;
    return !found;
  });
  return found;
}

/**
 * Annuler et rétablir, dans un document tenu en Yjs, remplacent d'un seul tenant tout ce qui va du
 * premier au dernier bloc changé : une position prise entre les deux ne se suit plus à travers une
 * telle transaction. Les blocs que le changement ne touche pas restent pourtant les mêmes objets :
 * c'est par eux qu'on s'y retrouve.
 */
const isRebuild = (tr: Transaction) =>
  (tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin === true;

/** Bloc de premier niveau qui porte `pos` (ou qui la suit), et la distance à son début. */
function blockAt(doc: PMNode, pos: number): Held {
  const at = Math.max(0, Math.min(pos, doc.content.size));
  const $pos = doc.resolve(at);
  const index = $pos.index(0);
  const block = index < doc.childCount ? doc.child(index) : null;
  return { pos: at, block, offset: block ? at - $pos.posAtIndex(index, 0) : 0 };
}

/** Emplacement gardé, retrouvé par son bloc dans un document reconstruit. */
function relocated(doc: PMNode, held: Held): number {
  let start = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const child = doc.child(index);
    if (child === held.block) return start + Math.min(held.offset, child.nodeSize);
    start += child.nodeSize;
  }
  // Bloc lui-même modifié : au plus près de l'ancienne position.
  return Math.min(held.pos, doc.content.size);
}

let serial = 0;
const nextId = () => `p${++serial}`;

/**
 * Garde un emplacement le temps d'un enregistrement et rend son repère, à rendre par
 * [`takeAnchor`]. Le repère suit le document ; un texte tapé à cet endroit se place après lui.
 *
 * `at` : position d'un dépôt. Sans elle, c'est un collage : il remplacera la sélection **quand les
 * fichiers entreront**, pas avant. Tant qu'ils s'enregistrent, rien n'a bougé : si aucun ne peut
 * être enregistré, ou si la page se ferme entre-temps, il n'y a rien à rendre. Seule une plage de
 * texte ou un bloc sélectionné se remplacent ainsi ; une autre sélection (cellules d'un tableau)
 * n'est pas touchée, les fichiers entrent à son début.
 */
export function holdAnchor(view: EditorView, at?: number): string {
  const id = nextId();
  const { selection } = view.state;
  const simple = selection instanceof TextSelection || selection instanceof NodeSelection;
  const from = at ?? selection.from;
  const to = at === undefined && simple ? selection.to : from;
  view.dispatch(
    view.state.tr
      .setMeta('addToHistory', false)
      .setMeta(imagePendingKey, { hold: [id, from, to] } satisfies Action),
  );
  return id;
}

/**
 * Plage actuelle d'un repère, qui est rendu : où entrer, et jusqu'où remplacer (`to` égale `from`
 * s'il n'y a rien à remplacer) ; `null` si la vue n'existe plus.
 */
export function takeAnchor(view: EditorView, id: string): { from: number; to: number } | null {
  if (view.isDestroyed) return null;
  const anchor = imagePendingKey.getState(view.state)?.anchors.get(id);
  view.dispatch(
    view.state.tr
      .setMeta('addToHistory', false)
      .setMeta(imagePendingKey, { release: id } satisfies Action),
  );
  if (!anchor) return null;
  const from = anchor.start.pos;
  // Une plage que l'on a vidée entre-temps (texte tapé à sa place) ne remplace plus rien.
  return { from, to: Math.max(from, anchor.end?.pos ?? from) };
}

/** Message commun : enregistré, mais plus de place où le mettre. */
export const lostMessage = (name: string) =>
  t('editor.media.insertFailed', { name, error: t('editor.media.pageChanged') });

/** Par vue d'éditeur : de quoi rendre leur image aux blocs encore en attente (page qui se ferme). */
const returners = new WeakMap<EditorView, () => void>();

/**
 * La page va se fermer : chaque bloc encore en attente reprend l'image qu'il portait (sa `data:`,
 * comme avant l'ADR ; ou la pièce jointe qu'il citait), tant que l'éditeur vit et que son contenu
 * peut encore être enregistré. Rien n'est perdu ; les enregistrements qui n'avaient pas commencé
 * n'ont plus lieu. À appeler avant la dernière écriture de la page.
 */
export function returnPendingImages(view: EditorView): void {
  if (!view.isDestroyed) returners.get(view)?.();
}

/** La page garde-t-elle ses images dans son contenu (entrée du journal) ? */
export interface InlineAnswer {
  /** Réponse immédiate, prudente : elle aiguille ce qui se décide dans une transaction. */
  now: () => boolean;
  /** Réponse du cœur : elle précède toute écriture de pièce jointe. */
  sure: () => Promise<boolean>;
}

const ORDINARY: InlineAnswer = { now: () => false, sure: async () => false };

export function imagePendingPlugin(inline: InlineAnswer = ORDINARY): Plugin<PendingState> {
  /** Images gardées en mémoire le temps de leur enregistrement. */
  const jobs = new Map<string, Job>();
  let warmed = false;
  // Tâches lancées, et leur file : au greffon et non à sa vue, que ProseMirror recrée dès qu'un
  // autre greffon s'ajoute ou se retire (une tâche serait alors lancée deux fois).
  const started = new Set<string>();
  // Une image après l'autre, dans l'ordre du collage.
  let queue = Promise.resolve();

  /**
   * Résultats des tâches finies dont le bloc n'était plus dans le document (retiré, annulé) : ils
   * l'attendent, sans rien dire. S'il revient (Annuler, Rétablir), il reçoit son image.
   */
  const parked = new Map<string, Outcome>();

  const entryOf = (view: EditorView, id: string) =>
    view.isDestroyed ? undefined : imagePendingKey.getState(view.state)?.images.get(id);

  /**
   * Le bloc d'une tâche, là où il est vraiment. La justesse ne dépend pas du suivi des
   * positions : une position inconnue ou périmée est cherchée par le repère, une fois, avant
   * que le bloc soit tenu pour absent (résultat garé, bloc sauté).
   */
  function blockOf(view: EditorView, entry: Waiting): { pos: number; node: PMNode } | null {
    const pos = waiting(view.state, entry.pos, entry.key)
      ? entry.pos
      : find(view.state.doc, entry.key);
    const node = waiting(view.state, pos, entry.key);
    return node ? { pos, node } : null;
  }

  /** Donne à son bloc ce que la tâche a rendu ; `false` si le bloc n'est pas dans le document. */
  function deliver(view: EditorView, id: string, { job, attached, failure }: Outcome): boolean {
    const entry = entryOf(view, id);
    const block = entry ? blockOf(view, entry) : null;
    if (!entry || !block) return false;
    const { pos, node } = block;
    const name = job.alt || t('exporting.image');
    // Le repère n'a plus à suivre le bloc : il lui est retiré, sauf s'il était déjà le sien.
    const blockId = job.ownKey ? entry.key : null;
    const tr = view.state.tr.setMeta(imagePendingKey, { done: [id] } satisfies Action);
    if (failure) {
      // Aucune perte : le bloc reprend l'image qu'il portait, comme avant l'ADR, et le dit. Dans
      // une entrée du journal, faute d'image à garder, il cite de nouveau sa pièce jointe.
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        blockId,
        src: job.dataUrl,
        ...(job.inline && !job.dataUrl ? { attachment: job.probe } : {}),
      });
      toast(t('editor.media.insertFailed', { name, error: describeError(failure) }), 'error');
    } else {
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        blockId,
        ...attached,
        // Proportions du bloc collé, quand l'image ne se décode pas ici.
        ratio: attached?.ratio ?? (node.attrs.ratio as number | null),
      });
    }
    // Document tenu en Yjs : la pièce jointe rejoint le collage dans l'historique (annuler retire
    // le collage, rétablir le rend avec son image). Sinon elle s'annule à part, sans rien perdre.
    if (yUndoPluginKey.getState(view.state)) tr.setMeta('addToHistory', false);
    view.dispatch(tr);
    return true;
  }

  /** Tâches dont le bloc a repris son image avant la fermeture de la page : plus rien à dire. */
  const returned = new Set<string>();

  /** Rend leur image aux blocs encore en attente (`returnPendingImages`). */
  function giveBack(view: EditorView) {
    const pending = imagePendingKey.getState(view.state);
    if (!pending?.images.size) return;
    const tr = view.state.tr;
    const done: string[] = [];
    for (const [id, entry] of pending.images) {
      const job = jobs.get(id) ?? parked.get(id)?.job;
      const block = job ? blockOf(view, entry) : null;
      if (!job || !block) continue;
      const { pos, node } = block;
      const outcome = parked.get(id);
      tr.setNodeMarkup(pos, undefined, {
        ...node.attrs,
        blockId: job.ownKey ? entry.key : null,
        // Résultat déjà là (bloc revenu sans avoir encore été servi) : il est posé.
        ...(outcome?.attached ?? {
          src: job.dataUrl,
          ...(job.inline && !job.dataUrl ? { attachment: job.probe } : {}),
        }),
      });
      done.push(id);
      returned.add(id);
      parked.delete(id);
      // Une tâche qui attendait son tour n'a plus lieu ; celle qui est en cours finira seule.
      if (!started.has(id)) jobs.delete(id);
    }
    if (!done.length) return;
    view.dispatch(
      tr.setMeta('addToHistory', false).setMeta(imagePendingKey, { done } satisfies Action),
    );
  }

  /** Enregistre l'image d'une tâche, puis la donne à son bloc s'il est toujours là. */
  async function run(view: EditorView, id: string, job: Job) {
    if (returned.has(id)) return;
    // Page fermée avant son tour, sans que son bloc ait repris son image : rien n'est enregistré
    // (aucune page ne citerait le fichier), et c'est dit.
    if (view.isDestroyed) {
      jobs.delete(id);
      started.delete(id);
      toast(lostMessage(job.alt || t('exporting.image')), 'error');
      return;
    }
    // Bloc retiré avant son tour (collage annulé) : rien n'est enregistré. La tâche garde son
    // image et repart si le bloc revient.
    const waitingFor = entryOf(view, id);
    if (!waitingFor || !blockOf(view, waitingFor)) {
      started.delete(id);
      return;
    }
    let attached: AttachedImage | InlinedImage | null = null;
    let present = false;
    let failure: unknown = null;
    try {
      // Avant toute écriture de pièce jointe, la réponse vient du cœur : l'aiguillage fait au
      // collage a pu se tromper (réponse d'avant que la page devienne une entrée du journal).
      const entry = job.inline || (await inline.sure());
      if (entry && job.probe !== null) {
        attached = await inlineCitedImage(job.probe, job.dataUrl, job.alt);
      } else if (entry) {
        // Image `data:` collée dans une entrée : elle reste comme elle est arrivée.
        attached = { attachment: null, src: job.dataUrl!, ratio: null, alt: job.alt };
      } else {
        present = job.probe !== null && (await attachmentImageLoads(job.probe));
        if (!present) attached = await attachDataImage(job.dataUrl!, job.alt);
      }
    } catch (error) {
      failure = error;
    }
    jobs.delete(id);
    started.delete(id);
    const outcome: Outcome = { job, attached, failure };
    // Le bloc a repris son image avant la fermeture de la page : rien n'est perdu, rien à dire.
    if (returned.has(id)) return;
    if (view.isDestroyed) {
      // Page fermée pendant l'enregistrement : ce qui n'a pas pu entrer est dit. Une pièce jointe
      // déjà présente ici n'avait besoin de rien.
      const name = job.alt || t('exporting.image');
      if (failure)
        toast(t('editor.media.insertFailed', { name, error: describeError(failure) }), 'error');
      else if (!present) toast(lostMessage(name), 'error');
      return;
    }
    try {
      if (!deliver(view, id, outcome)) parked.set(id, outcome);
    } catch (error) {
      // La pose elle-même a échoué : le bloc ne reste pas « en préparation » sans fin, et c'est dit.
      const name = job.alt || t('exporting.image');
      toast(t('editor.media.insertFailed', { name, error: describeError(error) }), 'error');
      const done = view.state.tr.setMeta(imagePendingKey, { done: [id] } satisfies Action);
      view.dispatch(done.setMeta('addToHistory', false));
    }
  }

  return new Plugin<PendingState>({
    key: imagePendingKey,
    state: {
      init: () => ({ images: new Map(), anchors: new Map() }),
      apply(tr, value, _old, state) {
        const action = tr.getMeta(imagePendingKey) as Action | undefined;
        if (!action && (!tr.docChanged || (!value.images.size && !value.anchors.size)))
          return value;
        const rebuilt = isRebuild(tr);
        const images = new Map<string, Waiting>();
        /** Blocs qui ne sont pas (ou plus) à la place attendue : repère → tâche. */
        const lost = new Map<string, string>();
        const place = (id: string, key: string, guess: number) => {
          const here = waiting(state, guess, key) !== null;
          images.set(id, { pos: here ? guess : -1, key });
          if (!here) lost.set(key, id);
        };
        for (const [id, entry] of value.images) {
          if (action?.done?.includes(id)) continue;
          if (!tr.docChanged) images.set(id, entry);
          // Un bloc dont on change un attribut est remplacé sur place : même position. Retiré, il
          // reste connu (position -1) : Annuler ou Rétablir peut le ramener.
          else place(id, entry.key, entry.pos < 0 ? -1 : tr.mapping.map(entry.pos, 1));
        }
        for (const [id, pos, key] of action?.wait ?? []) place(id, key, pos);
        // Un bloc absent ne revient (ou ne change de place) que par un contenu inséré qui le
        // porte : le document n'est parcouru qu'alors, une seule fois pour tous. Sans cela chaque
        // frappe le parcourrait autant de fois qu'il y a de blocs retirés. Une transaction venue
        // de Yjs (Annuler, Rétablir, changement distant) remplace d'un tenant tout ce qui va du
        // premier au dernier bloc changé : un bloc en attente resté là n'est plus à sa position
        // sans qu'aucun contenu « inséré » le porte comme tel. Elles sont rares : le document est
        // alors reparcouru, une fois pour tous les repères.
        const inserted = (step: unknown) => carries((step as { slice?: Slice }).slice, lost);
        if (lost.size && (rebuilt || tr.steps.some(inserted))) {
          state.doc.descendants((node, pos) => {
            const key = node.attrs.blockId as string;
            const id = isWaiting(node, key) ? lost.get(key) : undefined;
            if (id !== undefined) {
              images.set(id, { pos, key });
              lost.delete(key);
            }
            return lost.size > 0;
          });
        }
        const anchors = new Map<string, Anchor>();
        for (const [id, { start, end }] of value.anchors) {
          if (action?.release === id) continue;
          // Un texte tapé à l'emplacement se place après lui ; une plage à remplacer ne s'étend
          // pas à ce qui est tapé à ses bords.
          const follow = (held: Held, side: -1 | 1) =>
            blockAt(
              state.doc,
              rebuilt ? relocated(state.doc, held) : tr.mapping.map(held.pos, side),
            );
          anchors.set(id, { start: follow(start, end ? 1 : -1), end: end && follow(end, -1) });
        }
        if (action?.hold) {
          const [id, from, to] = action.hold;
          anchors.set(id, {
            start: blockAt(state.doc, from),
            end: to > from ? blockAt(state.doc, to) : null,
          });
        }
        return { images, anchors };
      },
    },
    props: {
      decorations(state) {
        const pending = imagePendingKey.getState(state);
        if (!pending?.images.size) return null;
        const marks: Decoration[] = [];
        for (const { pos, key } of pending.images.values()) {
          const node = waiting(state, pos, key);
          if (node)
            marks.push(Decoration.node(pos, pos + node.nodeSize, {}, { imagePending: true }));
        }
        return DecorationSet.create(state.doc, marks);
      },
    },
    appendTransaction(transactions, _old, state) {
      const ranges = insertedRanges(transactions, isUserInsert);
      if (!ranges.length) return null;
      const kept = inline.now();
      const found = new Map<number, PMNode>();
      for (const [from, to] of ranges) {
        state.doc.nodesBetween(from, Math.min(to, state.doc.content.size), (node, pos) => {
          if (node.type.name !== 'image') return;
          // Entrée du journal : seul un bloc qui cite une pièce jointe est à reprendre.
          if (kept ? imageAttachment(node.attrs) !== null : isDataUrl(node.attrs.src))
            found.set(pos, node);
        });
      }
      if (!found.size) return null;
      const tr = state.tr;
      const wait: [string, number, string][] = [];
      // Identifiants de bloc du document, et combien de blocs portent chacun.
      const taken = new Map<string, number>();
      state.doc.descendants((node) => {
        const id: unknown = node.attrs.blockId;
        if (typeof id === 'string') taken.set(id, (taken.get(id) ?? 0) + 1);
      });
      /** Repère du bloc en attente : son identifiant s'il est seul à le porter, sinon un neuf. */
      const keyOf = (node: PMNode) => {
        const own: unknown = node.attrs.blockId;
        if (typeof own === 'string' && taken.get(own) === 1) return { key: own, ownKey: true };
        const key = newBlockId(new Set(taken.keys()));
        taken.set(key, 1);
        return { key, ownKey: false };
      };
      for (const [pos, node] of found) {
        const cited = imageAttachment(node.attrs);
        const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
        if (kept) {
          const { key, ownKey } = keyOf(node);
          tr.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            src: null,
            attachment: null,
            blockId: key,
          });
          const id = nextId();
          const dataUrl = isDataUrl(node.attrs.src) ? node.attrs.src : null;
          jobs.set(id, { dataUrl, alt, probe: cited, inline: true, ownKey });
          wait.push([id, pos, key]);
          continue;
        }
        // Un bloc image remplacé sur place garde sa taille : les positions ne bougent pas.
        if (cited && isKnownAttachment(cited)) {
          tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: null });
          continue;
        }
        const { key, ownKey } = keyOf(node);
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, src: null, blockId: key });
        const id = nextId();
        jobs.set(id, { dataUrl: node.attrs.src as string, alt, probe: cited, ownKey });
        wait.push([id, pos, key]);
      }
      return tr.setMeta(imagePendingKey, { wait } satisfies Action);
    },
    view(view) {
      // Une fois par page : ProseMirror recrée cette vue à chaque greffon ajouté ou retiré.
      if (!warmed) void inline.sure().catch(() => undefined);
      warmed = true;
      returners.set(view, () => giveBack(view));
      return {
        update(view) {
          const pending = imagePendingKey.getState(view.state);
          for (const [id, entry] of pending?.images ?? []) {
            // Bloc absent du document : sa tâche, ou son résultat, attend qu'il revienne.
            if (entry.pos < 0) continue;
            const outcome = parked.get(id);
            if (outcome) {
              // Revenu après la fin de sa tâche : il reçoit son image, hors de cette mise à jour.
              parked.delete(id);
              queueMicrotask(() => {
                if (view.isDestroyed || !deliver(view, id, outcome)) parked.set(id, outcome);
              });
              continue;
            }
            const job = jobs.get(id);
            if (!job || started.has(id)) continue;
            started.add(id);
            // Une tâche qui échoue hors de ses propres gardes ne bloque pas les suivantes.
            queue = queue.then(() => run(view, id, job)).catch(() => undefined);
          }
          // Tâche d'un état jamais affiché (transaction essayée puis abandonnée) : oubliée.
          for (const id of jobs.keys())
            if (!started.has(id) && !pending?.images.has(id)) jobs.delete(id);
        },
      };
    },
  });
}
