import { t } from '@/i18n';
import type { Page } from '@/lib/types';
import { pageToHtml } from './html';
import { withPageImages } from './images';
import { decorImageData, notebookDecorations } from './decorImages';
import { notebookImageData } from './notebookImages';
import { notebookPdfPrintImages, stopIfAborted } from './printPdfPages';
import { withPageTrees } from './pageTrees';
import { withBlockRefs } from './blockRefs';
import { withDatabaseCharts } from './databaseCharts';
import { withSheetCharts } from './sheetCharts';
import { withPageBoardViews } from './whiteboardViews';
import { pageHeading } from './filename';
import type { SceneScope } from '@/features/whiteboard/scene';

/** Ce qu'une impression n'a pas pu reprendre, pour que l'appelant le dise. */
export interface PrintReport {
  /** Décorations d'un carnet dont l'image n'a pas pu être lue (#664) : elles manquent. */
  missingDecorations: number;
  /** Pages d'un carnet imprimées sans leur fond PDF (#669) : PDF absent ou page illisible. */
  missingPdfPages: number;
  /** Images d'un tableau blanc introuvables ou illisibles (lot W1.5) : leur place reste vide. */
  missingImages?: number;
  /** Blocs « Tableau blanc » d'un document imprimés sans image (lot W1.7) : une phrase à leur place. */
  missingBoardViews?: number;
}

/** Ce qui part à l'imprimante, et ce qui n'a pas pu y être mis. */
export interface Printable extends PrintReport {
  html: string;
  /**
   * Rend la mémoire des pages PDF rendues pour l'impression (#669), lues par le HTML à leur
   * adresse `blob:` : à appeler une fois l'impression faite, jamais avant.
   */
  release(): void;
}

export interface PrintOptions {
  size?: 'A4' | 'A5';
  /**
   * Pages PDF d'un carnet rendues pour l'impression, et leur total (#669) : l'attente se voit
   * sur un gros carnet, l'appelant la montre.
   */
  onProgress?: (done: number, total: number) => void;
  /**
   * Annule l'impression (#669) : la fenêtre d'export fermée pendant la préparation. Le rendu
   * s'arrête après la page en cours, les images rendues sont libérées, rien n'est imprimé, et
   * l'appel est rejeté avec la raison de l'annulation.
   */
  signal?: AbortSignal;
  /** Tableau blanc (lot W1.5) : ce qui s'imprime, comme dans la fenêtre d'export ; tout par défaut. */
  scope?: SceneScope;
}

/**
 * HTML imprimé d'une page (styles d'impression A4, ou A5 pour une fiche de recette, D7.4). Un
 * carnet y porte ses images (#107), ses décorations (#664) et ses fonds PDF (#669), rendus pour
 * la feuille (`notebookPdfPrintImages`). Sans fond PDF, le HTML est celui d'avant #669.
 */
export async function printableHtml(
  page: Page,
  { size = 'A4', onProgress, signal, scope }: PrintOptions = {},
): Promise<Printable> {
  // Tableau blanc (lot W1.5) : les pages de son PDF (une par cadre), chacune sur sa feuille.
  if (page.kind === 'whiteboard') {
    const { whiteboardPrintHtml } = await import('./whiteboard');
    const printed = await whiteboardPrintHtml(
      page.content,
      pageHeading(page),
      t('exporting.htmlLang'),
      signal,
      scope,
    );
    return {
      html: printed.html,
      missingDecorations: 0,
      missingPdfPages: 0,
      missingImages: printed.missingImages,
      release: () => undefined,
    };
  }
  const notebook = page.kind === 'notebook';
  const images = notebook ? await notebookImageData(page.content) : undefined;
  const decor = notebook ? await decorImageData(notebookDecorations(page.content)) : undefined;
  const pdf = notebook ? await notebookPdfPrintImages(page.content, onProgress, signal) : undefined;
  try {
    // Blocs « Tableau blanc » (ADR 0023, lot W1.7) : l'image de chaque cadre cité, après les
    // blocs cités d'autres pages (un bloc cité peut en porter un).
    const views = await withPageBoardViews(
      await withBlockRefs(await withDatabaseCharts(await withSheetCharts(withPageTrees(page)))),
      signal,
    );
    // Images en pièces jointes (ADR 0020) : incorporées en dernier.
    const exported = pageToHtml(
      await withPageImages(views.content),
      pdf?.images.size ? new Map([...images!, ...pdf.images]) : images,
      decor?.images,
    );
    return {
      html: size === 'A4' ? exported : exported.replaceAll('size: A4', `size: ${size}`),
      missingDecorations: decor?.missing ?? 0,
      missingPdfPages: pdf?.missing ?? 0,
      ...(views.missingImages > 0 && { missingImages: views.missingImages }),
      ...(views.missingViews > 0 && { missingBoardViews: views.missingViews }),
      release: () => pdf?.release(),
    };
  } catch (error) {
    pdf?.release();
    throw error;
  }
}

/** Images décodées en même temps, au plus : une page A4 décodée à 300 ppp occupe 35 Mo. */
const DECODING = 4;

/**
 * Attend que chaque image du document imprimé soit chargée et décodée (#669) : une page PDF
 * encore en chargement sortirait blanche. Quatre à la fois au plus : le décodage se fait hors du
 * fil de l'interface, et la mémoire ne grossit pas avec le nombre de pages (le décodage d'une
 * image n'est gardé que le temps de la suivante).
 */
async function imagesDecoded(win: Window, signal?: AbortSignal): Promise<void> {
  const hrefs = new Set<string>();
  for (const image of win.document.querySelectorAll('image')) {
    const href = image.getAttribute('href') ?? image.getAttribute('xlink:href');
    if (href?.startsWith('blob:')) hrefs.add(href);
  }
  const queue = [...hrefs];
  const decodeNext = async (): Promise<void> => {
    // Annulée : les décodages en cours finissent, aucun autre ne commence.
    for (let href = queue.shift(); href && !signal?.aborted; href = queue.shift()) {
      const img = new (win as Window & typeof globalThis).Image();
      img.src = href;
      // Une image qui ne se décode pas laisse sa page blanche, comme une page illisible.
      await img.decode().catch(() => undefined);
    }
  };
  await Promise.all(Array.from({ length: Math.min(DECODING, queue.length) }, decodeNext));
}

/**
 * Imprime la page via un iframe caché contenant le HTML exporté (`printableHtml`). Rend ce qui
 * n'a pas pu être imprimé, pour que l'appelant le dise. Annulée (`signal`) avant l'appel de
 * `print()`, elle n'imprime rien, retire l'iframe et libère tout de suite les pages rendues.
 */
export async function printPage(page: Page, options: PrintOptions = {}): Promise<PrintReport> {
  const { signal } = options;
  const { html, release, ...missing } = await printableHtml(page, options);
  let frame: HTMLIFrameElement | undefined;
  let printing = false;
  try {
    stopIfAborted(signal);
    frame = document.createElement('iframe');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    Object.assign(frame.style, {
      position: 'fixed',
      right: '0',
      bottom: '0',
      width: '0',
      height: '0',
      border: '0',
    });
    document.body.appendChild(frame);
    const loading = frame;
    await new Promise<void>((resolve) => {
      loading.addEventListener('load', () => resolve(), { once: true });
      loading.srcdoc = html;
    });
    const win = frame.contentWindow;
    if (!win) throw new Error(t('exporting.printUnavailable'));
    // Laisse le temps aux polices système de se charger avant la mise en page. Les polices jointes
    // à la feuille (tableau blanc : celles de l'écran, `fontFaceCss`) se chargent à leur premier
    // usage : chacune est demandée, et attendue, avant l'impression.
    const faces = win.document.fonts
      ? [...(win.document.fonts as unknown as Iterable<FontFace>)]
      : [];
    await Promise.all(
      faces.map((face) =>
        (face.status === 'unloaded' ? face.load() : face.loaded).catch(() => undefined),
      ),
    );
    await win.document.fonts?.ready;
    await imagesDecoded(win, signal);
    // Dernier moment pour annuler : après `print()`, la fenêtre d'impression est au système.
    stopIfAborted(signal);
    printing = true;
    await new Promise<void>((resolve) => {
      // `afterprint` n'est pas émis partout (WebKit) : on libère aussi après un délai de sécurité.
      const done = () => resolve();
      win.addEventListener('afterprint', done, { once: true });
      win.focus();
      win.print();
      setTimeout(done, 1000);
    });
  } finally {
    const removed = frame;
    const cleanup = () => {
      removed?.remove();
      release();
    };
    // Retrait différé : certains moteurs impriment de façon asynchrone après `print()`. Les
    // pages PDF rendues partent avec l'iframe, pas avant. Rien d'imprimé (annulée, échec) :
    // tout part aussitôt.
    if (printing) setTimeout(cleanup, 60_000);
    else cleanup();
  }
  return missing;
}
