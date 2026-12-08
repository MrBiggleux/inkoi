/**
 * « Alléger les pages » dans le moteur de démonstration (ADR 0020 §4 et §5) : la même forme que
 * le cœur (`crates/inkoi-core/src/lighten.rs`), en plus simple. Les images `data:` d'un contenu
 * deviennent des pièces jointes gardées en mémoire ; rien n'est réduit ni nettoyé ici, la règle
 * d'image reste celle du cœur.
 */

import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap';
import * as Y from 'yjs';

/** Seuil du cœur (`HEAVY_PAGE_BYTES`) : au-delà, la page avertit. */
export const HEAVY_PAGE_BYTES = 2 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

type Node = Record<string, unknown>;
const isNode = (value: unknown): value is Node =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Image incorporée lue : son extension et ses octets ; `null` si elle ne se décode pas. */
function decode(src: string): { extension: string; data: Blob } | null {
  const comma = src.indexOf(',');
  if (!/^data:/i.test(src) || comma < 0) return null;
  const head = src.slice(5, comma).toLowerCase();
  const type = head.split(';')[0].trim();
  const extension = EXTENSIONS[type];
  if (!extension) return null;
  const body = src.slice(comma + 1);
  try {
    let bytes: Uint8Array<ArrayBuffer>;
    if (head.includes(';base64')) {
      const binary = atob(body);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(body));
    }
    return bytes.length ? { extension, data: new Blob([bytes], { type }) } : null;
  } catch {
    return null;
  }
}

export interface DemoLightened {
  /** Images sorties du contenu. */
  images: number;
  /** Images gardées dans le contenu, faute de savoir lire leur `data:`. */
  kept: string[];
}

export type Save = (data: Blob, extension: string) => string;

/**
 * Pièce jointe d'une adresse `data:` : `save` range l'image et rend son identifiant ; la même
 * image, déjà rangée, reprend le sien (`known`, par adresse). `null` si elle ne se lit pas.
 */
export function attach(src: string, known: Map<string, string>, save: Save): string | null {
  const found = known.get(src);
  if (found) return found;
  const image = decode(src);
  if (!image) return null;
  const id = save(image.data, image.extension);
  known.set(src, id);
  return id;
}

/**
 * Sort d'un contenu JSON (modifié en place) ses images `data:` : document jamais ouvert, contenu
 * d'une ligne de base.
 */
export function lightenDemoContent(
  content: unknown,
  known: Map<string, string>,
  save: Save,
): DemoLightened {
  const done: DemoLightened = { images: 0, kept: [] };
  const visit = (node: unknown) => {
    if (!isNode(node)) return;
    const attrs = node.attrs;
    if (node.type === 'image' && isNode(attrs) && typeof attrs.src === 'string') {
      const src = attrs.src;
      if (/^data:/i.test(src)) {
        const id = attach(src, known, save);
        if (id) {
          // Comme le cœur : le nœud cite sa pièce jointe et ne garde pas de `src`.
          delete attrs.src;
          attrs.attachment = id;
          done.images += 1;
        } else {
          done.kept.push(typeof attrs.alt === 'string' ? attrs.alt : '');
        }
      }
    }
    if (Array.isArray(node.content)) node.content.forEach(visit);
  };
  visit(content);
  return done;
}

/* Documents tenus en Yjs (même forme que le cœur et que `features/editor/collab.ts`). */
const FRAGMENT = 'default';
const DOC_ATTRS = 'docAttrs';

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Document Yjs de la démonstration, depuis les mises à jour gardées pour sa page. */
export function openDemoDoc(updates: string[]): Y.Doc {
  const ydoc = new Y.Doc();
  Y.transact(ydoc, () => updates.forEach((update) => Y.applyUpdate(ydoc, fromBase64(update))));
  return ydoc;
}

/**
 * Vrai si `update` ne s'intègre pas à l'état fait de `updates` : il lui manque une structure ou
 * une suppression qu'il suppose (#635). Comme le cœur (`ydoc::lacks_dependency`), en plus
 * simple : est refusée la mise à jour qui laisse quelque chose en attente là où rien ne l'était.
 */
export function lacksDependency(updates: string[], update: string): boolean {
  // Le moteur de démonstration garde tel quel ce qu'il ne sait pas lire (essais qui ne passent
  // pas de vraie mise à jour) : ce contrôle-ci n'en juge pas.
  if (!update) return false;
  const ydoc = openDemoDoc(updates.filter(Boolean));
  const { pendingStructs, pendingDs } = ydoc.store;
  Y.applyUpdate(ydoc, fromBase64(update));
  return (
    (pendingStructs === null && ydoc.store.pendingStructs !== null) ||
    (pendingDs === null && ydoc.store.pendingDs !== null)
  );
}

/** JSON ProseMirror d'un document Yjs : ce que le cœur écrit dans la page (`ydoc::to_json`). */
export function demoDocJson(ydoc: Y.Doc): unknown {
  const json = yXmlFragmentToProsemirrorJSON(ydoc.getXmlFragment(FRAGMENT)) as Node;
  const attrs = Object.fromEntries(
    Object.entries(ydoc.getMap(DOC_ATTRS).toJSON()).filter(([, value]) => value != null),
  );
  return Object.keys(attrs).length ? { ...json, attrs } : json;
}

/**
 * Sort d'un document Yjs ses images `data:`, **en place**, comme le cœur
 * (`ydoc::edit_attrs_update`) : chaque élément image perd `src` et cite sa pièce jointe, aucun
 * bloc n'est retiré ni réinséré. Une mise à jour faite sur l'état d'avant se fusionne donc avec
 * le résultat. Rend la mise à jour produite (`null` si rien n'a changé).
 */
export function lightenDemoDoc(
  ydoc: Y.Doc,
  known: Map<string, string>,
  save: Save,
): DemoLightened & { update: string | null } {
  const done: DemoLightened = { images: 0, kept: [] };
  const before = Y.encodeStateVector(ydoc);
  const visit = (parent: Y.XmlFragment | Y.XmlElement) => {
    for (const child of parent.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue;
      const attrs = child.getAttributes() as Record<string, unknown>;
      const src = attrs.src;
      if (child.nodeName === 'image' && typeof src === 'string' && /^data:/i.test(src)) {
        const id = attach(src, known, save);
        if (id) {
          child.removeAttribute('src');
          child.setAttribute('attachment', id);
          done.images += 1;
        } else {
          done.kept.push(typeof attrs.alt === 'string' ? attrs.alt : '');
        }
      }
      visit(child);
    }
  };
  Y.transact(ydoc, () => visit(ydoc.getXmlFragment(FRAGMENT)));
  return {
    ...done,
    update: done.images ? toBase64(Y.encodeStateAsUpdate(ydoc, before)) : null,
  };
}

/** Élément Yjs d'un bloc sans texte (image, paragraphe vide), comme l'écrit `y-tiptap`. */
function blockElement(node: Node): Y.XmlElement {
  const element = new Y.XmlElement(typeof node.type === 'string' ? node.type : 'paragraph');
  if (isNode(node.attrs))
    for (const [key, value] of Object.entries(node.attrs))
      if (value !== null && value !== undefined) element.setAttribute(key, value as string);
  if (Array.isArray(node.content))
    element.insert(0, (node.content as unknown[]).filter(isNode).map(blockElement));
  return element;
}

/**
 * Applique à un document Yjs des changements de blocs, comme le cœur (`ydoc::edit_blocks_update`,
 * pour une image déplacée vers la couverture de sa page) : dans le conteneur désigné, des blocs
 * retirés, d'autres posés à leur place. Rend la mise à jour produite.
 */
export function editDemoDoc(
  ydoc: Y.Doc,
  edits: { parent: number[]; index: number; remove: number; insert: unknown[] }[],
): string {
  const before = Y.encodeStateVector(ydoc);
  Y.transact(ydoc, () => {
    for (const edit of edits) {
      let holder: Y.XmlFragment | Y.XmlElement = ydoc.getXmlFragment(FRAGMENT);
      for (const index of edit.parent) {
        const child: unknown = holder.get(index);
        if (!(child instanceof Y.XmlElement)) throw new Error('conteneur introuvable');
        holder = child;
      }
      if (edit.remove) holder.delete(edit.index, edit.remove);
      holder.insert(edit.index, edit.insert.filter(isNode).map(blockElement));
    }
  });
  return toBase64(Y.encodeStateAsUpdate(ydoc, before));
}

/** Image BMP de 24 bits, en `data:` : un dégradé, assez lourd pour une page de démonstration. */
function gradientBmp(width: number, height: number, hue: number): string {
  const row = Math.ceil((width * 3) / 4) * 4;
  const size = 54 + row * height;
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0x42;
  bytes[1] = 0x4d;
  view.setUint32(2, size, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 24, true);
  view.setUint32(34, row * height, true);
  for (let y = 0; y < height; y++) {
    // Les lignes d'un BMP vont de bas en haut : `sky` vaut 1 en haut de l'image.
    const sky = y / height;
    for (let x = 0; x < width; x++) {
      const at = 54 + y * row + x * 3;
      const wave = Math.sin((x + hue * 40) / 55 + y / 90) * 10;
      bytes[at] = Math.round(120 + 100 * sky + wave);
      bytes[at + 1] = Math.round(90 + (60 + hue * 20) * sky + wave);
      bytes[at + 2] = Math.round(60 + hue * 50 + 110 * (1 - sky));
    }
  }
  let binary = '';
  for (let i = 0; i < size; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/bmp;base64,${btoa(binary)}`;
}

/**
 * `?heavy` : contenu d'un document resté avec ses images dans son contenu, au-delà de 2 Mo, pour
 * voir l'avertissement de poids et l'action d'allègement.
 */
export function heavyDemoDocument(): unknown {
  const text = (value: string) => ({ type: 'paragraph', content: [{ type: 'text', text: value }] });
  const image = (hue: number, alt: string, caption: string) => ({
    type: 'image',
    attrs: { src: gradientBmp(800, 520, hue), alt, caption },
  });
  return {
    type: 'doc',
    content: [
      text('Trois jours sur la côte, importés d’une ancienne application avec leurs photos.'),
      image(0, 'Le port au lever du jour', 'Le port, au lever du jour'),
      text('Le deuxième soir, la lumière a tourné au rose juste avant la pluie.'),
      image(1, 'La plage au couchant', 'La plage, au couchant'),
      text('À refaire au printemps, avec le carnet de croquis.'),
    ],
  };
}
