import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { attachmentUrl } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { MAX_PDF_PAGES, MAX_PDF_SIZE, type PageBox, type PdfBackground } from './pdfBackground';
import { readPageLinks, resolvePdfPage, type PdfInternalTarget, type PdfLink } from './pdfLinks';

/**
 * Lecture des PDF importés dans un carnet (#108), par pdf.js : chargé au premier PDF (≈ 2 Mo,
 * hors du morceau principal), l'analyse et le décodage tournent dans son worker, jamais sur le
 * fil de l'interface. Version « legacy » : elle tourne aussi dans les WebView plus anciennes
 * (WebKitGTK sous Linux). Données de pdf.js (CMaps, polices, décodeurs) : `/pdfjs/`
 * (`pdfjsData` de `vite.config.ts`).
 */

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');

let loader: Promise<PdfJs> | null = null;

function pdfjs(): Promise<PdfJs> {
  loader ??= (async () => {
    const [lib, worker] = await Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]);
    lib.GlobalWorkerOptions.workerSrc = worker.default;
    return lib;
  })();
  return loader;
}

/** Adresse absolue des données de pdf.js : le worker la résout depuis sa propre adresse. */
const dataUrl = (folder: string) => new URL(`/pdfjs/${folder}/`, window.location.href).href;

export class PdfTooLarge extends Error {}
export class PdfUnreadable extends Error {}

async function open(data: Uint8Array): Promise<PDFDocumentProxy> {
  const lib = await pdfjs();
  return lib.getDocument({
    data,
    cMapUrl: dataUrl('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: dataUrl('standard_fonts'),
    wasmUrl: dataUrl('wasm'),
  }).promise;
}

/** Documents ouverts, par pièce jointe ; les plus anciens sont fermés au-delà de trois. */
const documents = new Map<string, Promise<PDFDocumentProxy>>();
const MAX_OPEN = 3;

/** Octets d'une pièce jointe. */
export async function attachmentBytes(ref: string): Promise<Uint8Array> {
  const response = await fetch(await attachmentUrl(ref));
  if (!response.ok) throw new PdfUnreadable(ref);
  return new Uint8Array(await response.arrayBuffer());
}

/** PDF d'une pièce jointe, ouvert une fois et gardé tant qu'il sert. */
export function pdfDocument(ref: string): Promise<PDFDocumentProxy> {
  let found = documents.get(ref);
  if (found) {
    // Le plus récent en dernier : la Map garde l'ordre d'insertion.
    documents.delete(ref);
    documents.set(ref, found);
    return found;
  }
  found = attachmentBytes(ref).then(open);
  found.catch(() => documents.delete(ref));
  documents.set(ref, found);
  while (documents.size > MAX_OPEN) {
    const [oldest, doc] = documents.entries().next().value!;
    documents.delete(oldest);
    void doc.then((d) => d.loadingTask.destroy()).catch(() => undefined);
  }
  return found;
}

/**
 * Dessine une page PDF dans un canevas, à la taille demandée (pixels CSS × densité de l'écran).
 * Rend une fonction d'annulation : une page qui quitte l'écran arrête son rendu.
 */
export function renderPdfPage(
  bg: PdfBackground,
  canvas: HTMLCanvasElement,
  width: number,
  onDone?: (ok: boolean) => void,
): () => void {
  let task: RenderTask | null = null;
  let cancelled = false;
  void (async () => {
    try {
      const doc = await pdfDocument(bg.ref);
      const page = await doc.getPage(bg.page);
      if (cancelled) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale: (width * dpr) / base.width });
      // Rendu dans un canevas hors de l'écran, recopié d'un coup : pas de page à moitié peinte.
      const offscreen = document.createElement('canvas');
      offscreen.width = Math.max(1, Math.floor(viewport.width));
      offscreen.height = Math.max(1, Math.floor(viewport.height));
      task = page.render({ canvas: offscreen, viewport });
      await task.promise;
      if (cancelled) return;
      canvas.width = offscreen.width;
      canvas.height = offscreen.height;
      canvas.getContext('2d')!.drawImage(offscreen, 0, 0);
      onDone?.(true);
    } catch {
      if (!cancelled) onDone?.(false);
    }
  })();
  return () => {
    cancelled = true;
    task?.cancel();
  };
}

/** Liens déjà lus, par page de PDF : revenir sur une page ne les redemande pas. */
const pageLinks = new Map<string, Promise<PdfLink[]>>();
const MAX_LINK_PAGES = 32;

/**
 * Liens d'une page PDF (#562), lus à la demande : pdf.js analyse les annotations de cette page
 * seule, dans son worker, et le fil de l'interface n'en reçoit que la liste. Jamais de parcours
 * des liens du fichier entier (un planificateur en a jusqu'à 100 000). Les dernières pages lues
 * restent en mémoire, les plus anciennes sont oubliées. `size` : la taille de la page du carnet
 * qui porte ce fond ; les zones en dépendent, elle fait donc partie de la clé.
 */
export function pdfPageLinks(bg: PdfBackground, size: PageBox): Promise<PdfLink[]> {
  const key = `${bg.ref}#${bg.page}#${bg.width}x${bg.height}@${size.width}x${size.height}`;
  let found = pageLinks.get(key);
  if (found) {
    pageLinks.delete(key);
    pageLinks.set(key, found);
    return found;
  }
  found = pdfDocument(bg.ref).then((doc) => readPageLinks(doc, bg, size));
  // Un échec (PDF absent ou abîmé) n'est pas gardé : la page sera relue à son retour à l'écran.
  found.catch(() => pageLinks.delete(key));
  pageLinks.set(key, found);
  while (pageLinks.size > MAX_LINK_PAGES) pageLinks.delete(pageLinks.keys().next().value!);
  return found;
}

/**
 * Page du PDF visée par un lien interne de la page `bg` (#562), cherchée à l'appui seulement ;
 * `null` si la destination est introuvable ou le PDF illisible.
 */
export async function pdfLinkPage(
  bg: PdfBackground,
  target: PdfInternalTarget,
): Promise<number | null> {
  try {
    return await resolvePdfPage(await pdfDocument(bg.ref), target, bg.page);
  } catch {
    return null;
  }
}

/**
 * Importe un PDF (#108) : enregistré en pièce jointe, puis lu page par page dans le worker de
 * pdf.js pour connaître la taille de chacune. Rend un fond par page, dans l'ordre. `onProgress`
 * reçoit le nombre de pages lues et le total.
 */
export async function importPdf(
  file: Blob & { name?: string },
  onProgress?: (done: number, total: number) => void,
): Promise<PdfBackground[]> {
  if (file.size > MAX_PDF_SIZE) throw new PdfTooLarge();
  const bytes = new Uint8Array(await file.arrayBuffer());
  let doc: PDFDocumentProxy;
  try {
    // pdf.js prend possession de son tampon : on lui en donne une copie.
    doc = await open(bytes.slice());
  } catch {
    throw new PdfUnreadable();
  }
  try {
    if (doc.numPages > MAX_PDF_PAGES) throw new PdfTooLarge();
    const ref = await backend.saveAttachment(
      new Blob([bytes], { type: 'application/pdf' }),
      file.name || 'document.pdf',
    );
    const pages: PdfBackground[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const { width, height } = page.getViewport({ scale: 1 });
      pages.push({
        ref,
        page: n,
        width: Math.round(width * 100) / 100,
        height: Math.round(height * 100) / 100,
      });
      page.cleanup();
      onProgress?.(n, doc.numPages);
    }
    return pages;
  } finally {
    void doc.loadingTask.destroy();
  }
}

async function pageImage(doc: PDFDocumentProxy, number: number, width: number): Promise<string> {
  const page = await doc.getPage(number);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  await page.render({ canvas, viewport }).promise;
  page.cleanup();
  const data = canvas.toDataURL('image/jpeg', 0.85);
  canvas.width = 0;
  return data;
}

/**
 * Image d'une page PDF (JPEG en données), pour l'export SVG d'un carnet (#108) : `width` pixels
 * de large (1240 : environ 150 points par pouce sur une feuille A4).
 */
export const pdfPageImage = async (bg: PdfBackground, width = 1240): Promise<string> =>
  pageImage(await pdfDocument(bg.ref), bg.page, width);

/**
 * Pixels d'une page rendue pour l'impression, au plus (#669) : 16 777 216 est la plus grande
 * surface de canevas que WebKit accepte sur iPad et iPhone ; un A4 en paysage à 300 ppp en fait
 * 8,7 millions.
 */
export const MAX_PRINT_PIXELS = 16_777_216;

/** Qualité des pages rendues pour l'impression (#669), mesurée dans docs/PERFORMANCE.md. */
export const PRINT_JPEG_QUALITY = 0.9;

/**
 * Page PDF rendue pour l'impression d'un carnet (#669) : `width` pixels de large, en JPEG, dans
 * un `Blob` (jamais en base64 : 200 pages nettes pèseraient des centaines de Mo de texte). Le
 * canevas est vidé dès l'image encodée, et pdf.js libère ce que la page a chargé : une seule page
 * est en mémoire à la fois. Rejetée si la page est absente ou illisible.
 */
export async function pdfPagePrintBlob(
  bg: PdfBackground,
  width: number,
  quality = PRINT_JPEG_QUALITY,
): Promise<Blob> {
  const doc = await pdfDocument(bg.ref);
  const page = await doc.getPage(bg.page);
  const canvas = document.createElement('canvas');
  try {
    const base = page.getViewport({ scale: 1 });
    // Surface bornée : la largeur est réduite d'autant, la page garde ses proportions.
    const fit = Math.min(
      1,
      Math.sqrt(MAX_PRINT_PIXELS / (width * width * (base.height / base.width))),
    );
    const viewport = page.getViewport({ scale: (width * fit) / base.width });
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    // Rendu « pour l'impression » : les annotations y suivent leurs drapeaux d'impression (un
    // tampon « écran seulement » ne sort pas, un « papier seulement » sort), comme sur une
    // imprimante. Et pdf.js n'y cadence pas le rendu par `requestAnimationFrame`, suspendu dans
    // une fenêtre cachée : changer de fenêtre pendant la préparation ne devrait pas l'arrêter.
    await page.render({ canvas, viewport, intent: 'print' }).promise;
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new PdfUnreadable(bg.ref))),
        'image/jpeg',
        quality,
      ),
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    page.cleanup();
  }
}

/**
 * Première page d'un PDF joint, pour sa vignette. Ouvert à part et refermé aussitôt : il ne prend la
 * place d'aucun PDF gardé ouvert par un carnet (`documents`).
 */
export async function pdfCoverImage(ref: string, width: number): Promise<string> {
  const doc = await open(await attachmentBytes(ref));
  try {
    return await pageImage(doc, 1, width);
  } finally {
    void doc.loadingTask.destroy();
  }
}
