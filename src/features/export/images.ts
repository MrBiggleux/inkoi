import { imageAttachment, imageDisplay } from '@/features/editor/imageSource';
import { t } from '@/i18n';
import { imageTypeOfId } from '@/lib/attachmentId';
import type { Page } from '@/lib/types';
import { resolveAttachmentUrl, type AttachmentAddress } from '@/lib/useAttachmentUrl';
import type { PMNode } from './prosemirror';

/*
 * Lecteur d'image des exports (ADR 0020 §3) : le seul endroit où un export décide ce qu'il rend
 * d'un nœud `image`, que l'image soit une `data:`, une adresse `https:` ou une pièce jointe. Les
 * règles sont celles de l'éditeur (`imageSource.ts`), jamais recopiées : pièce jointe d'abord,
 * `src` en secours, identifiant invalide gardé mais jamais lu.
 *
 * En deux temps, parce que lire un fichier est asynchrone et que les formats s'écrivent d'un
 * trait :
 *
 * 1. `withAttachmentImages` (ou `withPageImages`) lit les pièces jointes citées et les met dans
 *    le contenu en `data:` : après lui, une image en pièce jointe est une image incorporée, et
 *    tout ce qui suit (préparation du PDF, Word, filtre du HTML) la traite comme telle ;
 * 2. `imageParts` dit à chaque format ce qu'il écrit. Une pièce jointe restée telle quelle n'a
 *    pas pu être lue (absente du disque, pas une image) : son texte de remplacement prend sa
 *    place, et l'export continue.
 */

/** Image d'un document telle qu'un export la rend. */
export interface ExportImage {
  /**
   * Adresse de l'image (`data:` ou `https:`) ; `null` pour une pièce jointe absente ou illisible,
   * rendue par son texte de remplacement (`imageLabel`).
   */
  src: string | null;
  alt: string;
  caption: string;
  /** Largeur en pourcentage de la colonne de texte (10 à 100). */
  width: number;
  /** Proportions (hauteur / largeur), si elles sont connues. */
  ratio: number | null;
}

/** Hors de la préparation, une pièce jointe n'a pas d'adresse : elle compte comme absente. */
const UNREAD: AttachmentAddress = { url: null, failed: true };

/** Ce qu'un export rend d'un nœud `image` ; `null` pour un bloc image vide. */
export function imageParts(node: PMNode): ExportImage | null {
  const shown = imageDisplay(node.attrs, UNREAD, false);
  if (shown.state !== 'shown' && shown.state !== 'missing') return null;
  return {
    src: shown.state === 'shown' ? shown.src : null,
    alt: String(node.attrs?.alt ?? ''),
    caption: String(node.attrs?.caption ?? ''),
    width: Math.min(100, Math.max(10, Number(node.attrs?.width) || 100)),
    ratio: Number(node.attrs?.ratio) || null,
  };
}

/** Texte mis à la place d'une image qu'un format ne peut pas montrer. */
export const imageLabel = (image: Pick<ExportImage, 'alt'>) =>
  `🖼 ${image.alt || t('exporting.image')}`;

/** Image intégrée (`data:`) dans un format lisible par Word et pdfmake. */
export const isEmbeddableImage = (src: string) => /^data:image\/(png|jpe?g);base64,/i.test(src);

// --- Lecture des pièces jointes -------------------------------------------------------------------

/** Fichier en adresse `data:` ; l'encodage est fait par le navigateur, sans occuper l'interface. */
export function blobDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('image'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Image en `data:` pour un format qui ne lit que le PNG et le JPEG (Word, pdfmake) : ces deux-là
 * tels quels, les autres (SVG, WebP, GIF…) redessinés en PNG sur un canevas. Un SVG y est
 * dessiné comme une image, jamais exécuté. Échoue sans canevas ou si l'image ne se décode pas.
 */
export async function rasterDataUrl(blob: Blob): Promise<string> {
  if (blob.type === 'image/png' || blob.type === 'image/jpeg') return blobDataUrl(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, img.naturalWidth || 800);
    canvas.height = Math.max(1, img.naturalHeight || 800);
    canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

export interface ImageReadOptions {
  /**
   * Pour un format qui n'intègre que le PNG et le JPEG (Word) : les autres images sont
   * redessinées en PNG. Sans cela, le fichier est repris tel quel.
   */
  redraw?: boolean;
  /** Lecture d'une pièce jointe par son identifiant (remplaçable dans les tests). */
  read?: (id: string) => Promise<Blob>;
}

/** Octets d'une pièce jointe, par son adresse (`asset:` dans l'application, `blob:` en démo). */
async function attachmentBlob(id: string): Promise<Blob> {
  const response = await fetch(await resolveAttachmentUrl(id));
  if (!response.ok) throw new Error(id);
  return response.blob();
}

/** Lectures menées de front : assez pour ne pas attendre, pas au point de tout charger d'un coup. */
const PARALLEL = 4;

/**
 * Fichier d'une image en pièce jointe, à son type d'image ; `null` s'il est vide ou n'est pas une
 * image. Échoue si la pièce jointe est absente. Sert aussi aux décorations (`decorImages.ts`).
 */
export async function imageBlob(
  id: string,
  read: (id: string) => Promise<Blob> = attachmentBlob,
): Promise<Blob | null> {
  const blob = await read(id);
  // Type du fichier servi (sans ses paramètres), sinon celui de l'extension de l'identifiant.
  const served = blob.type.split(';')[0].trim().toLowerCase();
  const type = served.startsWith('image/') ? served : imageTypeOfId(id);
  if (!type || !blob.size) return null;
  return blob.type === type ? blob : new Blob([blob], { type });
}

/** Une pièce jointe en `data:` ; `null` si elle est absente, vide ou n'est pas une image. */
async function readImage(id: string, options: ImageReadOptions): Promise<string | null> {
  try {
    const image = await imageBlob(id, options.read);
    if (!image) return null;
    // Sans canevas, l'image garde son format : le format la rendra comme une `data:` du même type.
    if (options.redraw) return await rasterDataUrl(image).catch(() => blobDataUrl(image));
    return await blobDataUrl(image);
  } catch {
    return null;
  }
}

/** Pièces jointes lues, par identifiant ; celles qui manquent n'y sont pas. */
async function readImages(
  ids: ReadonlySet<string>,
  options: ImageReadOptions,
): Promise<Map<string, string>> {
  const queue = [...ids];
  const data = new Map<string, string>();
  const worker = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const url = await readImage(id, options);
      if (url) data.set(id, url);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, queue.length) }, worker));
  return data;
}

type Node = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown };

/** Pièces jointes citées par les images d'un contenu (identifiants valides seulement). */
function collect(node: unknown, ids: Set<string>): void {
  if (!node || typeof node !== 'object') return;
  const n = node as Node;
  if (n.type === 'image') {
    const id = imageAttachment(n.attrs);
    if (id) ids.add(id);
  } else if (Array.isArray(n.content)) {
    for (const child of n.content) collect(child, ids);
  }
}

/** Contenu dont les images lues sont incorporées ; un nœud inchangé est rendu tel quel. */
function embed(node: unknown, data: ReadonlyMap<string, string>): unknown {
  if (!node || typeof node !== 'object') return node;
  const n = node as Node;
  if (n.type === 'image') {
    const id = imageAttachment(n.attrs);
    if (!id) return node;
    const url = data.get(id) ?? null;
    const shown = imageDisplay(n.attrs, { url, failed: !url }, false);
    // Pièce jointe lue : le nœud devient une image incorporée. Sinon il reste tel quel, et
    // `imageParts` prendra son adresse de secours ou son texte de remplacement.
    return shown.state === 'shown' && shown.from === 'attachment'
      ? { ...n, attrs: { ...n.attrs, src: shown.src, attachment: null } }
      : node;
  }
  if (!Array.isArray(n.content)) return node;
  let changed = false;
  const content = n.content.map((child: unknown) => {
    const next = embed(child, data);
    if (next !== child) changed = true;
    return next;
  });
  return changed ? { ...n, content } : node;
}

/**
 * Contenu d'un document dont les images en pièces jointes sont lues et incorporées (`data:`),
 * pour l'export. Chaque pièce jointe n'est lue qu'une fois ; une image absente ou illisible reste
 * citée, jamais une erreur. Rendu tel quel sans image en pièce jointe.
 */
export async function withAttachmentImages(
  content: unknown,
  options: ImageReadOptions = {},
): Promise<unknown> {
  const ids = new Set<string>();
  collect(content, ids);
  if (!ids.size) return content;
  return embed(content, await readImages(ids, options));
}

/**
 * Page prête pour `pageToHtml` (impression, aperçu d'une version) : les images en pièces jointes
 * d'un document, ou du contenu des fiches d'une base (#163), sont incorporées.
 */
export async function withPageImages(page: Page, options: ImageReadOptions = {}): Promise<Page> {
  if (page.kind === 'document') {
    const content = await withAttachmentImages(page.content, options);
    return content === page.content ? page : { ...page, content };
  }
  if (page.kind !== 'database') return page;
  const database = page.content as { rows?: { content?: unknown }[] } | null;
  const rows = database?.rows;
  if (!Array.isArray(rows)) return page;
  const ids = new Set<string>();
  for (const row of rows) collect(row?.content, ids);
  if (!ids.size) return page;
  const data = await readImages(ids, options);
  return {
    ...page,
    content: {
      ...database,
      rows: rows.map((row) => {
        const content = embed(row?.content, data);
        return content === row?.content ? row : { ...row, content };
      }),
    },
  };
}
