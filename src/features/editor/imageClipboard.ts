import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { describeError, t } from '@/i18n';
import { resolveAttachmentUrl } from '@/lib/useAttachmentUrl';
import { toast } from '@/store/toasts';
import { imageAttachment } from './imageSource';
import { attachDataImage, type AttachedImage } from './imageUpload';

/*
 * Presse-papiers des images de document (ADR 0020 §2, lot M1.3).
 *
 * Coller : une image `data:` arrivée par le HTML du presse-papiers (page web, autre document,
 * bloc d'une page d'avant l'ADR) devient une pièce jointe avant d'entrer dans le document, comme
 * une image collée en fichier. L'éditeur n'écrit donc plus de `data:`.
 *
 * Copier : un nœud en pièce jointe n'a pas de `src`, et une autre application ne peut rien faire
 * de son identifiant. La copie emporte donc l'image elle-même, en `data:` dans le HTML du
 * presse-papiers, à côté de `data-attachment` qu'Inkoi relit seul (`ImageBlock`, `parseHTML`).
 * Le presse-papiers s'écrit sans attendre : l'image est lue à l'avance, dès qu'un bloc image
 * entre dans la sélection.
 *
 * Glisser : ProseMirror dépose dans le même éditeur le contenu préparé pour la copie, sans passer
 * par le HTML. L'image jointe pour les autres applications en est donc retirée au dépôt
 * (`withoutClipboardSources`) : un bloc déplacé reste une pièce jointe seule.
 */

const isDataUrl = (src: unknown): src is string => typeof src === 'string' && /^data:/i.test(src);

/** Image du presse-papiers à convertir : une `data:`, sans pièce jointe déjà citée. */
const isPastedDataImage = (node: PMNode) =>
  node.type.name === 'image' && isDataUrl(node.attrs.src) && !node.attrs.attachment;

function some(fragment: Fragment, test: (node: PMNode) => boolean): boolean {
  let found = false;
  fragment.descendants((node) => {
    if (!found && test(node)) found = true;
    return !found;
  });
  return found;
}

/** Copie d'un fragment dont chaque nœud est passé par `change` (les conteneurs sont recopiés). */
function mapNodes(fragment: Fragment, change: (node: PMNode) => PMNode): Fragment {
  const nodes: PMNode[] = [];
  fragment.forEach((child) => {
    const mapped = change(child);
    nodes.push(
      mapped === child && child.content.size ? child.copy(mapNodes(child.content, change)) : mapped,
    );
  });
  return Fragment.fromArray(nodes);
}

// --- Coller -------------------------------------------------------------------------------------

/**
 * Enregistre en pièces jointes les images `data:` d'un contenu collé et rend ce contenu, où
 * chacune est citée par `attachment`. Une image que le moteur refuse devient un bloc image vide
 * (sa zone d'import, avec sa légende) : le reste du collage n'est pas perdu, et l'échec est dit.
 */
export async function attachPastedImages(slice: Slice): Promise<Slice> {
  const pasted: PMNode[] = [];
  slice.content.descendants((node) => {
    if (isPastedDataImage(node)) pasted.push(node);
  });
  const saved = new Map<PMNode, AttachedImage | { src: null }>();
  for (const node of pasted) {
    const alt = typeof node.attrs.alt === 'string' ? node.attrs.alt : '';
    try {
      const attached = await attachDataImage(node.attrs.src as string, alt);
      // Proportions du bloc copié, quand l'image ne se décode pas ici.
      saved.set(node, {
        ...attached,
        ratio: attached.ratio ?? (node.attrs.ratio as number | null),
      });
    } catch (error) {
      toast(
        t('editor.media.insertFailed', {
          name: alt || t('exporting.image'),
          error: describeError(error),
        }),
        'error',
      );
      saved.set(node, { src: null });
    }
  }
  const content = mapNodes(slice.content, (node) => {
    const attrs = saved.get(node);
    return attrs ? node.type.create({ ...node.attrs, ...attrs }) : node;
  });
  return new Slice(content, slice.openStart, slice.openEnd);
}

// --- Copier -------------------------------------------------------------------------------------

/** Largeur d'une image copiée vers une autre application, comme celle d'une image `data:` d'avant. */
const COPY_WIDTH = 1800;
/** En dessous, un JPEG ou un PNG part tel quel dans le presse-papiers. */
const COPY_AS_IS = 1024 * 1024;
/** Images gardées prêtes à copier (les dernières sélectionnées). */
const READY_MAX = 12;
/** Blocs image d'une sélection préparés à la fois. */
const WARM_MAX = 8;

const ready = new Map<string, string>();
const warming = new Map<string, Promise<void>>();
/** Nœuds auxquels la copie a joint leur image : elle leur est retirée s'ils reviennent ici. */
const lent = new WeakSet<PMNode>();

function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('image'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Image d'une pièce jointe telle qu'elle part dans le presse-papiers : ce que le document portait
 * avant l'ADR 0020. GIF et SVG tels quels, un JPEG ou un PNG léger aussi ; le reste est redessiné
 * (1 800 px au plus, JPEG pour une photo, PNG sinon : WebP et AVIF ne se collent pas partout).
 */
async function clipboardDataUrl(blob: Blob): Promise<string> {
  const asIs = blob.type === 'image/gif' || blob.type === 'image/svg+xml';
  const common = blob.type === 'image/jpeg' || blob.type === 'image/png';
  if (asIs || (common && blob.size <= COPY_AS_IS)) return blobDataUrl(blob);
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, COPY_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return blob.type === 'image/jpeg'
    ? canvas.toDataURL('image/jpeg', 0.85)
    : canvas.toDataURL('image/png');
}

/**
 * Prépare la copie d'une image en pièce jointe : lue par son adresse (`asset:` dans
 * l'application, `blob:` en démo) et gardée en `data:` le temps de la séance. Une image absente
 * ou illisible n'est pas gardée : sa copie partira sans elle.
 */
export function warmClipboardImage(id: string): Promise<void> {
  if (ready.has(id)) return Promise.resolve();
  let wait = warming.get(id);
  if (!wait) {
    wait = (async () => {
      try {
        const response = await fetch(await resolveAttachmentUrl(id));
        if (!response.ok) return;
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) return;
        ready.set(id, await clipboardDataUrl(blob));
        // Les plus anciennes d'abord : une `Map` garde l'ordre d'insertion.
        for (const old of ready.keys()) {
          if (ready.size <= READY_MAX) break;
          ready.delete(old);
        }
      } catch {
        // Copie sans l'image : rien à dire, le document n'est pas en cause.
      } finally {
        warming.delete(id);
      }
    })();
    warming.set(id, wait);
  }
  return wait;
}

/** Pièces jointes des blocs image de la sélection, les premières seulement. */
function selectedImages(state: EditorState): string[] {
  const { from, to, empty } = state.selection;
  if (empty) return [];
  const ids: string[] = [];
  state.doc.nodesBetween(from, to, (node) => {
    if (ids.length >= WARM_MAX) return false;
    const id = node.type.name === 'image' && !node.attrs.src ? imageAttachment(node.attrs) : null;
    if (id && !ids.includes(id)) ids.push(id);
    return true;
  });
  return ids;
}

/**
 * Contenu copié, où chaque image en pièce jointe déjà préparée porte aussi son image en `src` :
 * une autre application la reçoit, Inkoi ne relit que `data-attachment`.
 */
export function withClipboardSources(slice: Slice): Slice {
  const wanted = (node: PMNode) => {
    const id = node.type.name === 'image' && !node.attrs.src ? imageAttachment(node.attrs) : null;
    return id !== null && ready.has(id);
  };
  if (!some(slice.content, wanted)) return slice;
  const content = mapNodes(slice.content, (node) => {
    if (!wanted(node)) return node;
    const copy = node.type.create({ ...node.attrs, src: ready.get(imageAttachment(node.attrs)!) });
    lent.add(copy);
    return copy;
  });
  return new Slice(content, slice.openStart, slice.openEnd);
}

/**
 * Contenu déposé ou collé, où une image jointe par la copie (`withClipboardSources`) redevient sa
 * pièce jointe seule. Un bloc glissé dans le même éditeur arrive ici tel qu'il a été préparé, sans
 * être relu depuis le HTML : sans cela, le document recevrait l'image en `data:`.
 */
export function withoutClipboardSources(slice: Slice): Slice {
  const borrowed = (node: PMNode) => {
    if (node.type.name !== 'image' || !isDataUrl(node.attrs.src)) return false;
    const id = imageAttachment(node.attrs);
    return id !== null && (lent.has(node) || ready.get(id) === node.attrs.src);
  };
  if (!some(slice.content, borrowed)) return slice;
  const content = mapNodes(slice.content, (node) =>
    borrowed(node) ? node.type.create({ ...node.attrs, src: null }) : node,
  );
  return new Slice(content, slice.openStart, slice.openEnd);
}

/** Vide les images préparées (tests). */
export const forgetClipboardImages = () => {
  ready.clear();
  warming.clear();
};

// --- Greffon ------------------------------------------------------------------------------------

export const imageClipboardKey = new PluginKey('imageClipboard');

export function imageClipboardPlugin(): Plugin {
  return new Plugin({
    key: imageClipboardKey,
    props: {
      handlePaste(view: EditorView, _event, slice) {
        if (!some(slice.content, isPastedDataImage)) return false;
        // Les images sont enregistrées avant que le contenu n'entre dans le document : rien n'y
        // passe en `data:`, même un instant, et le tout s'annule d'un seul pas.
        void attachPastedImages(slice).then((attached) => {
          if (view.isDestroyed) return;
          view.dispatch(
            view.state.tr
              .replaceSelection(attached)
              .scrollIntoView()
              .setMeta('paste', true)
              .setMeta('uiEvent', 'paste'),
          );
        });
        return true;
      },
      transformCopied: (slice) => withClipboardSources(slice),
      transformPasted: (slice) => withoutClipboardSources(slice),
    },
    view: () => ({
      update(view, previous) {
        if (view.state.selection.eq(previous.selection) && view.state.doc.eq(previous.doc)) return;
        for (const id of selectedImages(view.state)) void warmClipboardImage(id);
      },
    }),
  });
}
