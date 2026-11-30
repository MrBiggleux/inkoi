import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { t } from '@/i18n';
import { resolveAttachmentUrl } from '@/lib/useAttachmentUrl';
import { useJournalLock } from '@/store/journalLock';
import { toast } from '@/store/toasts';
import { imageAttachment } from './imageSource';

/*
 * Presse-papiers des images de document (ADR 0020 §2, lot M1.3).
 *
 * Coller : voir `imagePending.ts`. Une image `data:` collée devient une pièce jointe, sans que le
 * reste du collage l'attende.
 *
 * Copier : un nœud en pièce jointe n'a pas de `src`, et une autre application ne peut rien faire
 * de son identifiant. La copie emporte donc l'image elle-même, en `data:` dans le HTML du
 * presse-papiers, à côté de `data-attachment`. Recollée ici, la pièce jointe suffit ; dans une
 * autre installation d'Inkoi, où le fichier n'existe pas, elle est recréée depuis cette image.
 * Le presse-papiers s'écrit sans attendre : l'image est lue à l'avance, quand un bloc image
 * reste dans la sélection (huit par sélection). Ce qui n'a pas pu être joint est dit à la copie.
 *
 * Glisser : ProseMirror dépose dans le même éditeur le contenu préparé pour la copie, sans passer
 * par le HTML. L'image jointe pour les autres applications en est donc retirée au dépôt
 * (`withoutClipboardSources`) : un bloc déplacé reste une pièce jointe seule.
 */

const isDataUrl = (src: unknown): src is string => typeof src === 'string' && /^data:/i.test(src);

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

// --- Copier -------------------------------------------------------------------------------------

/** Largeur d'une image copiée vers une autre application, comme celle d'une image `data:` d'avant. */
const COPY_WIDTH = 1800;
/** En dessous, un JPEG ou un PNG part tel quel dans le presse-papiers. */
const COPY_AS_IS = 1024 * 1024;
/** Au-delà, un GIF ou un SVG (jamais redessinés) ne sont pas joints à la copie. */
const COPY_RAW_MAX = 2 * 1024 * 1024;
/** Images gardées prêtes à copier (les dernières sélectionnées), et leur poids total en `data:`. */
const READY_MAX = 12;
const READY_BUDGET = 16 * 1024 * 1024;
/** Blocs image d'une sélection préparés à la fois. */
const WARM_MAX = 8;
/**
 * Temps qu'une sélection doit durer avant qu'on prépare ses images : parcourir une page au
 * clavier ou cliquer d'une image à l'autre ne lit aucun fichier.
 */
const WARM_DELAY = 250;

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
 * Image redessinée à 1 800 px de large au plus, sans bloquer l'interface : réduction et encodage
 * se font hors du fil principal quand le webview le permet (`createImageBitmap` avec ses options,
 * `OffscreenCanvas.convertToBlob`), sinon par `canvas.toBlob`. Jamais par `toDataURL`, qui encode
 * sur place : 19 ms d'interface figée pour une photo de 12 Mpx (docs/PERFORMANCE.md).
 */
async function redrawn(blob: Blob, type: 'image/jpeg' | 'image/png'): Promise<Blob | null> {
  let bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, COPY_WIDTH / bitmap.width);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  if (scale < 1) {
    const small = await createImageBitmap(bitmap, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    }).catch(() => null);
    if (small) {
      bitmap.close();
      bitmap = small;
    }
  }
  try {
    if (typeof OffscreenCanvas === 'function') {
      const canvas = new OffscreenCanvas(width, height);
      canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
      return await canvas.convertToBlob({ type, quality: 0.85 });
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
  } finally {
    bitmap.close();
  }
}

/**
 * Image d'une pièce jointe telle qu'elle part dans le presse-papiers : ce que le document portait
 * avant l'ADR 0020. GIF et SVG tels quels (sauf trop lourds : ils ne sont alors pas joints), un
 * JPEG ou un PNG léger aussi ; le reste est redessiné (JPEG pour une photo, PNG sinon : WebP et
 * AVIF ne se collent pas partout). `null` : rien à joindre.
 */
async function clipboardDataUrl(blob: Blob): Promise<string | null> {
  if (blob.type === 'image/gif' || blob.type === 'image/svg+xml')
    return blob.size <= COPY_RAW_MAX ? blobDataUrl(blob) : null;
  const common = blob.type === 'image/jpeg' || blob.type === 'image/png';
  if (common && blob.size <= COPY_AS_IS) return blobDataUrl(blob);
  const drawn = await redrawn(blob, blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png');
  return drawn ? blobDataUrl(drawn) : null;
}

/** Garde une image prête, dans les limites de nombre et de poids : les plus anciennes sortent. */
function keepReady(id: string, dataUrl: string) {
  if (dataUrl.length > READY_BUDGET) return;
  ready.delete(id);
  ready.set(id, dataUrl);
  let weight = 0;
  for (const kept of ready.values()) weight += kept.length;
  // Une `Map` garde l'ordre d'insertion : la première clé est la plus ancienne.
  for (const [old, kept] of ready) {
    if (ready.size <= READY_MAX && weight <= READY_BUDGET) break;
    ready.delete(old);
    weight -= kept.length;
  }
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
        const dataUrl = await clipboardDataUrl(blob);
        // Oubliées entre-temps (journal verrouillé) : rien n'est gardé de cette lecture.
        if (dataUrl && warming.get(id) === wait) keepReady(id, dataUrl);
      } catch {
        // Copie sans l'image : rien à dire, le document n'est pas en cause.
      } finally {
        if (warming.get(id) === wait) warming.delete(id);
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

/** Images de la sélection qui partiraient sans leur image vers une autre application. */
export function unreadyImages(state: EditorState): number {
  const { from, to, empty } = state.selection;
  if (empty) return 0;
  let count = 0;
  state.doc.nodesBetween(from, to, (node) => {
    const id = node.type.name === 'image' && !node.attrs.src ? imageAttachment(node.attrs) : null;
    if (id && !ready.has(id)) count++;
  });
  return count;
}

/**
 * Oublie les images préparées. Elles sont en clair dans la mémoire de la séance : le verrouillage
 * du journal les efface, comme tout ce que l'application garde d'une page ouverte (ADR 0012).
 */
export const forgetClipboardImages = () => {
  ready.clear();
  warming.clear();
};

useJournalLock.subscribe((state, previous) => {
  if (state.generation !== previous.generation) forgetClipboardImages();
});

// --- Greffon ------------------------------------------------------------------------------------

export const imageClipboardKey = new PluginKey('imageClipboard');

export function imageClipboardPlugin(): Plugin {
  /** Copier ou couper : ce qui manquera à une autre application est dit, une fois. */
  const tell = (view: EditorView) => {
    const count = unreadyImages(view.state);
    if (count) toast(t('editor.media.copyWithoutImages', { count }), 'info');
    return false;
  };
  return new Plugin({
    key: imageClipboardKey,
    props: {
      transformCopied: (slice) => withClipboardSources(slice),
      transformPasted: (slice) => withoutClipboardSources(slice),
      handleDOMEvents: { copy: tell, cut: tell },
    },
    view: () => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      return {
        update(view, previous) {
          if (view.state.selection.eq(previous.selection) && view.state.doc.eq(previous.doc))
            return;
          if (timer) clearTimeout(timer);
          timer = null;
          if (!selectedImages(view.state).some((id) => !ready.has(id))) return;
          // La sélection doit durer : une image après l'autre, les premières seulement.
          timer = setTimeout(() => {
            timer = null;
            if (view.isDestroyed) return;
            void (async () => {
              for (const id of selectedImages(view.state)) await warmClipboardImage(id);
            })();
          }, WARM_DELAY);
        },
        destroy() {
          if (timer) clearTimeout(timer);
        },
      };
    },
  });
}
