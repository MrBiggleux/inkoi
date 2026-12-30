import { t } from '@/i18n';
import type { Content, TDocumentDefinitions } from 'pdfmake/interfaces';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { shapeDef } from '@/features/diagram/library';
import { FONT_STACKS } from '@/features/theme/tokens';
import { DECOR_PRINT, WHITEBOARD_PRINT } from '@/features/theme/contentColors';
import { attachmentUrl } from '@/lib/attachments';
import { isAttachmentId } from '@/lib/attachmentId';
import { pace, stopIfAborted } from '@/features/whiteboard/pace';
import {
  boardFrames,
  buildScene,
  DEFAULT_LOOK,
  ESTIMATE,
  layBoard,
  layBoardPaced,
  missingImages,
  outsideFrames,
  readBoard,
  roundRect,
  sceneSize,
  type Board,
  type DecorArt,
  type FontSpec,
  type LaidBoard,
  type Scene,
  type SceneLook,
  type SceneScope,
  type TextMeasure,
} from '@/features/whiteboard/scene';
import { cssFont, ScenePainter, type PaintImages } from '@/features/whiteboard/scenePaint';
import { sceneSvgParts, SvgWriter, type SceneImages } from '@/features/whiteboard/sceneSvg';
import { pdfDecorImages, readDecorImages } from './decorImages';
import { builtinArt } from './decorations';
import { exportCanvas, type PngPlan } from './canvasLimit';
import { escapeHtml } from './escape';
import { rasterDataUrl } from './images';

/*
 * Exports d'un tableau blanc (ADR 0023 § 8, lot W1.5) : PNG, SVG et PDF du tableau entier, d'un
 * cadre ou de la sélection, et son impression. Tous partent de la même scène (`scene.ts`) :
 *
 * - **SVG** : la scène écrite telle quelle (`sceneSvg.ts`), images incorporées ;
 * - **PNG** : la scène peinte sur un canevas (`scenePaint.ts`), 2 pixels par unité quand la taille
 *   le permet (`canvasLimit.ts`), sinon moins, et c'est dit ;
 * - **PDF** : une page par cadre, dans l'ordre du plan, chacune à la taille du cadre (une unité :
 *   un pixel CSS, soit 0,75 point), vectorielle (le SVG de la scène, lu par pdfmake). Sans cadre,
 *   une page pour le tableau ; s'il reste quelque chose hors des cadres, une dernière page pour le
 *   tableau entier, pour que rien ne manque ;
 * - **impression** : les pages du PDF, chacune ajustée à une feuille A4 (en paysage si elle est
 *   plus large que haute), comme un carnet.
 *
 * Le contenu vient toujours de la page entière (`fullPage`, toutes les régions), jamais de ce que
 * la vue a lu : un export ne sort pas un tableau incomplet.
 */

export type WhiteboardFormat = 'png' | 'svg' | 'pdf';

export interface WhiteboardResult {
  data: Blob;
  /** Images dont la pièce jointe est absente ou illisible : leur place reste, vide. */
  missingImages: number;
  /** Taille du PNG, et pourquoi elle est réduite s'il y a lieu. */
  png?: PngPlan;
  /**
   * Ce qui s'exporte, à ajouter au nom du fichier : le titre du cadre, ou « sélection ». Trois
   * cadres exportés de suite ne proposent pas trois fois le même nom.
   */
  name?: string;
}

/* ── Le thème et les polices de l'écran ─────────────────────────────── */

/** Ce que le CSS de l'écran lit dans le thème : arrondis, bords, police, `rem`. */
export function readLook(): SceneLook {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function')
    return DEFAULT_LOOK;
  const root = getComputedStyle(document.documentElement);
  const px = (name: string, fallback: number) => {
    const value = parseFloat(root.getPropertyValue(name));
    return Number.isFinite(value) ? value : fallback;
  };
  // Les objets n'ont pas de police à eux : celle de l'interface, héritée du corps de la page.
  const family = getComputedStyle(document.body).fontFamily || DEFAULT_LOOK.family;
  return {
    radius: px('--radius', DEFAULT_LOOK.radius),
    radiusSm: px('--radius-sm', DEFAULT_LOOK.radiusSm),
    borderWidth: px('--border-width', DEFAULT_LOOK.borderWidth),
    family,
    rem: parseFloat(root.fontSize) || DEFAULT_LOOK.rem,
  };
}

/** Mesure par un canevas, dans la police de l'écran ; l'estimation sans canevas (essais). */
export function canvasMeasure(): TextMeasure {
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    // jsdom n'a pas de canevas et le dit à chaque appel : inutile de le lui demander.
    if (typeof navigator !== 'undefined' && !/jsdom/i.test(navigator.userAgent))
      ctx = document.createElement('canvas').getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return ESTIMATE;
  const context = ctx;
  const widths = new Map<string, number>();
  const metrics = new Map<string, { ascent: number; descent: number }>();
  const metricsOf = (font: FontSpec) => {
    const key = cssFont(font);
    let known = metrics.get(key);
    if (!known) {
      context.font = key;
      const m = context.measureText('Hg');
      known = {
        ascent: m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent ?? font.size * 0.8,
        descent: m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent ?? font.size * 0.2,
      };
      metrics.set(key, known);
    }
    return known;
  };
  return {
    width(text, font) {
      const key = `${cssFont(font)}\u0000${text}`;
      let width = widths.get(key);
      if (width === undefined) {
        context.font = cssFont(font);
        width = context.measureText(text).width;
        widths.set(key, width);
      }
      return width;
    },
    ascent: (font) => metricsOf(font).ascent,
    descent: (font) => metricsOf(font).descent,
  };
}

/** Charge les polices d'un tableau avant de mesurer : sinon le canevas mesure dans une autre. */
async function loadFonts(board: Board, look: SceneLook) {
  if (typeof document === 'undefined' || !document.fonts?.load) return;
  const families = new Set([look.family]);
  for (const object of board.objects) {
    const font = object.raw.font;
    if (typeof font === 'string' && Object.hasOwn(FONT_STACKS, font))
      families.add(FONT_STACKS[font as keyof typeof FONT_STACKS]);
  }
  // Les caractères du tableau : une police découpée par alphabet (latin, latin étendu,
  // cyrillique…) ne charge que les morceaux que ces caractères demandent.
  const marks = new Set<string>(' ');
  for (const object of board.objects) for (const mark of object.text) marks.add(mark);
  for (const connector of board.connectors) for (const mark of connector.label) marks.add(mark);
  const slanted = board.objects.some((o) => o.rich?.some((l) => l.runs.some((r) => r.italic)));
  const sample = [...marks].join('').slice(0, 4000);
  await Promise.all(
    [...families].flatMap((family) =>
      ([400, 600, 700] as const).flatMap((weight) =>
        // L'italique (texte riche) seulement s'il sert : Literata et Fraunces ont le leur.
        (slanted ? [false, true] : [false]).map((italic) =>
          document.fonts
            .load(cssFont({ family, size: 16, weight, italic }), sample)
            .catch(() => []),
        ),
      ),
    ),
  );
}

/* ── Pictogrammes ───────────────────────────────────────────────────── */

const icons = new Map<string, readonly string[] | null>();

/** Un élément de dessin d'un pictogramme en tracé SVG (cercle, rectangle, ligne…). */
function elementPath(element: Element): string | null {
  const a = (name: string) => parseFloat(element.getAttribute(name) ?? '0') || 0;
  switch (element.tagName.toLowerCase()) {
    case 'path':
      return element.getAttribute('d');
    case 'circle':
    case 'ellipse': {
      const rx = element.tagName.toLowerCase() === 'circle' ? a('r') : a('rx');
      const ry = element.tagName.toLowerCase() === 'circle' ? a('r') : a('ry');
      const cx = a('cx');
      const cy = a('cy');
      return `M${cx - rx},${cy} a${rx},${ry} 0 1 0 ${2 * rx},0 a${rx},${ry} 0 1 0 ${-2 * rx},0 Z`;
    }
    case 'rect':
      return roundRect(a('x'), a('y'), a('width'), a('height'), a('rx') || a('ry'));
    case 'line':
      return `M${a('x1')},${a('y1')} L${a('x2')},${a('y2')}`;
    case 'polyline':
    case 'polygon': {
      const points = (element.getAttribute('points') ?? '')
        .trim()
        .split(/[\s,]+/)
        .map(Number);
      if (points.length < 4) return null;
      let d = `M${points[0]},${points[1]}`;
      for (let i = 2; i + 1 < points.length; i += 2) d += ` L${points[i]},${points[i + 1]}`;
      return element.tagName.toLowerCase() === 'polygon' ? `${d} Z` : d;
    }
    default:
      return null;
  }
}

/**
 * Tracés du pictogramme d'une forme `icon` : le composant lucide de l'écran, rendu une fois hors
 * de la page, lu élément par élément. Ainsi le PNG, le SVG et le PDF dessinent le même
 * pictogramme que l'écran, sans emporter un second jeu d'icônes.
 *
 * Astuce React : `flushSync` rend tout de suite au lieu de planifier ; le `<svg>` est dans le `div`
 * détaché dès la ligne suivante (voir docs/REACT_NOTES.md).
 */
export function iconPaths(shape: string): readonly string[] | null {
  if (icons.has(shape)) return icons.get(shape)!;
  const Icon = shapeDef(shape).icon;
  let paths: string[] | null = null;
  if (Icon && typeof document !== 'undefined') {
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
      flushSync(() => root.render(createElement(Icon, { size: 24 })));
      const svg = host.querySelector('svg');
      paths = svg
        ? [...svg.children]
            .map(elementPath)
            .filter((d): d is string => !!d && /^[\d\s.,MmLlHhVvCcSsQqTtAaZz-]+$/.test(d))
        : null;
    } finally {
      root.unmount();
    }
  }
  icons.set(shape, paths);
  return paths;
}

/**
 * Dessin d'une décoration (#701), aux couleurs du papier blanc : celui des carnets exportés.
 * `pdf` : le texte d'un tampon dans une police standard du PDF, comme dans un carnet.
 */
const decorArt =
  (pdf: boolean): DecorArt =>
  ({ decor, motif, tone }) =>
    builtinArt({ type: decor, ref: motif, tone }, DECOR_PRINT.light, pdf);

/* ── Images ─────────────────────────────────────────────────────────── */

/**
 * Données des images d'une scène (`data:`, PNG ou JPEG), lues une fois chacune. Une pièce jointe
 * absente, illisible, ou qui n'en est pas une (identifiant d'un autre appareil abîmé) est omise :
 * sa place reste vide, et l'export le dit.
 */
async function readImages(
  refs: Iterable<string>,
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const data = new Map<string, string>();
  for (const ref of refs) {
    stopIfAborted(signal);
    if (!isAttachmentId(ref)) continue;
    try {
      const blob = await (await fetch(await attachmentUrl(ref))).blob();
      if (!blob.size) continue;
      data.set(ref, await rasterDataUrl(blob));
    } catch {
      // Pièce jointe absente ou illisible : la place de l'image reste vide, c'est compté.
    }
  }
  return data;
}

/** Images décodées pour le canevas ; une image qui ne se décode pas est omise. */
async function decodeImages(images: SceneImages, signal?: AbortSignal) {
  const decoded = new Map<string, HTMLImageElement>();
  for (const [ref, src] of images) {
    stopIfAborted(signal);
    const img = new Image();
    img.src = src;
    try {
      await img.decode();
      decoded.set(ref, img);
    } catch {
      // Illisible : compté comme manquant par l'appelant.
    }
  }
  return decoded;
}

/* ── Préparation commune ─────────────────────────────────────────────── */

export interface Prepared {
  laid: LaidBoard;
  look: SceneLook;
}

/** Le tableau mis en page dans les polices de l'écran, prêt à donner des scènes. */
export async function prepareBoard(
  content: unknown,
  signal?: AbortSignal,
  {
    pdf = false,
    measure: screen,
    away,
  }: {
    /** Mis en page pour un PDF : mesuré en Roboto, la police qu'il écrit (`pdfFonts.ts`). */
    pdf?: boolean;
    /** Mesure dans n'importe quelle police : le canevas de la page par défaut (essais). */
    measure?: TextMeasure;
    /** Objets du tableau absents de ce contenu partiel (`Board.away`, aperçu d'un cadre). */
    away?: ReadonlySet<string>;
  } = {},
): Promise<Prepared> {
  const look = readLook();
  // Une tranche avant la lecture : la fenêtre d'export vient de s'ouvrir.
  await pace(signal, 0).pause();
  const board = readBoard(content);
  if (away) board.away = away;
  await loadFonts(board, look);
  let measure = screen ?? canvasMeasure();
  if (pdf) {
    const { loadPdfFonts, pdfMeasure } = await import('./pdfFonts');
    await loadPdfFonts();
    measure = pdfMeasure(measure, pdfText);
  }
  stopIfAborted(signal);
  const laid = await layBoardPaced(
    board,
    { look, measure, icon: iconPaths, decor: decorArt(pdf) },
    signal,
  );
  return { laid, look };
}

/**
 * Les scènes d'un PDF ou d'une impression : une par cadre, plus le tableau si quelque chose
 * dépasse. Une tranche (`pace.ts`) entre deux : 51 pages du tableau de référence passent chacune
 * ses 22 000 objets en revue.
 */
export async function pdfScenes(
  laid: LaidBoard,
  scope: SceneScope,
  signal?: AbortSignal,
): Promise<Scene[]> {
  if (scope.kind !== 'board') return [buildScene(laid, scope)];
  const frames = boardFrames(laid.board);
  if (!frames.length) return [buildScene(laid, scope)];
  const timer = pace(signal);
  const pages: Scene[] = [];
  for (const frame of frames) {
    pages.push(buildScene(laid, { kind: 'frame', id: frame.id }));
    if (timer.due()) await timer.pause();
  }
  if (outsideFrames(laid)) pages.push(buildScene(laid, scope));
  return pages;
}

/** Plus grand côté d'une page PDF (200 pouces) : au-delà, la plupart des lecteurs la refusent. */
const PDF_MAX_POINTS = 14_400;
/** Points par unité du plan : une unité est un pixel CSS, 1/96 de pouce ; un point, 1/72. */
const POINTS_PER_UNIT = 0.75;

/** Taille d'une page PDF pour une scène : celle de la scène, réduite si elle dépasse 200 pouces. */
export function pdfPageSize(scene: Scene) {
  const { width, height } = sceneSize(scene);
  const k = Math.min(POINTS_PER_UNIT, PDF_MAX_POINTS / Math.max(width, height));
  return { width: width * k, height: height * k };
}

/* ── Les trois formats ──────────────────────────────────────────────── */

/** Les émojis n'ont pas de dessin dans la police du PDF : retirés plutôt que des carrés vides. */
const pdfText = (text: string) =>
  text.replace(
    /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}]|[\u{1F3FB}-\u{1F3FF}]|\u{FE0F}|\u{200D}|\u{20E3}/gu,
    '',
  );

/** Hauteur d'une bande envoyée au worker : une copie de quelques millisecondes. */
const STRIP_PIXELS = 4_000_000;

type WorkerReply = { type: 'ready' | 'refused' | 'done' | 'error'; blob?: Blob };

/**
 * Attend `promise`, ou l'annulation. La promesse d'annulation n'existe que le temps de l'attente
 * et elle est toujours écoutée : aucun rejet perdu (`unhandledrejection`) si l'on annule ailleurs.
 */
function orAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  stopIfAborted(signal);
  let stop: () => void = () => undefined;
  const aborted = new Promise<never>((_, reject) => {
    stop = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', stop, { once: true });
  });
  return Promise.race([promise, aborted]).finally(() => signal.removeEventListener('abort', stop));
}

/**
 * Plus petite image (en pixels) que le worker a refusée cette session : au-delà, la page encode
 * elle-même, sans redemander. `0` : pas de worker du tout (CSP, moteur sans `OffscreenCanvas`).
 */
let workerRefused = Infinity;

/** Pour les essais : oublie ce que le worker a refusé. */
export function forgetWorkerRefusals() {
  workerRefused = Infinity;
}

/**
 * Encode un canevas dans le worker (`pngWorker.ts`). Le worker dit d'abord s'il tient l'image ;
 * tant qu'il n'a pas dit oui, le canevas de la page est gardé, et `refused` est rendu : la page
 * l'encode alors elle-même. Une fois l'accord donné, les pixels partent par bandes entre deux
 * tranches (`pace.ts`), et le canevas est vidé dès la dernière : sa mémoire est rendue avant la fin
 * de l'encodage.
 */
async function workerEncode(
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): Promise<Blob | 'refused'> {
  const { width, height } = canvas;
  let worker: Worker;
  try {
    worker = new Worker(new URL('./pngWorker.ts', import.meta.url), { type: 'module' });
  } catch {
    workerRefused = 0;
    return 'refused';
  }
  const replies: WorkerReply[] = [];
  const waiting: ((reply: WorkerReply) => void)[] = [];
  const deliver = (reply: WorkerReply) => {
    const next = waiting.shift();
    if (next) next(reply);
    else replies.push(reply);
  };
  worker.onmessage = (event: MessageEvent<WorkerReply>) => deliver(event.data);
  // Le worker ne se charge pas (CSP, module refusé) : comme un refus.
  worker.onerror = () => deliver({ type: 'refused' });
  const reply = () =>
    orAbort(
      new Promise<WorkerReply>((resolve) => {
        const ready = replies.shift();
        if (ready) resolve(ready);
        else waiting.push(resolve);
      }),
      signal,
    );
  try {
    worker.postMessage({ type: 'start', width, height });
    const answer = await reply();
    if (answer.type !== 'ready') {
      workerRefused = Math.min(workerRefused, width * height);
      return 'refused';
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('exporting.pngUnavailable'));
    const rows = Math.max(1, Math.floor(STRIP_PIXELS / width));
    const timer = pace(signal);
    for (let y = 0; y < height; y += rows) {
      // Les pixels de la bande seule : `createImageBitmap` copie le canevas entier dans WebKit,
      // même pour une bande (une pause de 100 ms pour 64 Mpx).
      const strip = ctx.getImageData(0, y, width, Math.min(rows, height - y));
      worker.postMessage({ type: 'strip', y, pixels: strip }, [strip.data.buffer]);
      await timer.pause();
    }
    canvas.width = 0;
    canvas.height = 0;
    worker.postMessage({ type: 'end' });
    const done = await reply();
    // L'image a déjà quitté la page : un échec à ce stade ne peut plus revenir à `toBlob`.
    if (done.type !== 'done' || !done.blob) throw new Error(t('exporting.pngUnavailable'));
    return done.blob;
  } finally {
    worker.terminate();
  }
}

/**
 * Le canevas en PNG : dans un worker (`pngWorker.ts`) quand la WebView sait y peindre un
 * `OffscreenCanvas` de cette taille, sinon par `toBlob` sur la page (qui gèle WebKit 400 ms pour
 * 64 Mpx, mais encode l'image). Exporté pour les essais.
 */
export async function encodePng(
  canvas: HTMLCanvasElement,
  signal?: AbortSignal,
): Promise<Blob | null> {
  const area = canvas.width * canvas.height;
  if (
    typeof Worker !== 'undefined' &&
    typeof OffscreenCanvas !== 'undefined' &&
    area < workerRefused
  ) {
    const encoded = await workerEncode(canvas, signal);
    if (encoded !== 'refused') return encoded;
  }
  stopIfAborted(signal);
  return orAbort(
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png')),
    signal,
  );
}

/**
 * Images d'une scène prêtes pour un canevas (PNG, aperçu d'un cadre dans un document) : lues, puis
 * décodées. `missing` : celles dont la pièce jointe est absente ou illisible, chacune une fois.
 * Les images posées comme des décorations y sont aussi, lues telles quelles : un SVG reste net.
 */
export async function sceneImages(
  scene: Scene,
  signal?: AbortSignal,
): Promise<{ decoded: Map<string, HTMLImageElement>; missing: number }> {
  const images = await readImages(scene.refs, signal);
  for (const [ref, { href }] of await readDecorImages(scene.decorRefs, signal))
    images.set(ref, href);
  const decoded = await decodeImages(images, signal);
  images.clear();
  return { decoded, missing: missingImages([scene], (ref) => decoded.has(ref)) };
}

async function png(scene: Scene, signal?: AbortSignal): Promise<WhiteboardResult> {
  const { width, height } = sceneSize(scene);
  const { decoded, missing } = await sceneImages(scene, signal);
  const made = exportCanvas(width, height);
  if (!made) throw new Error(t('exporting.pngUnavailable'));
  const { canvas, plan } = made;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('exporting.pngUnavailable'));
    await new ScenePainter(ctx, {
      scale: plan.scale,
      images: decoded as PaintImages,
      signal,
    }).paint(scene);
    stopIfAborted(signal);
    const data = await encodePng(canvas, signal);
    if (!data) throw new Error(t('exporting.pngUnavailable'));
    return { data, missingImages: missing, png: plan };
  } finally {
    // La mémoire du canevas est rendue tout de suite, même après une annulation.
    canvas.width = 0;
    canvas.height = 0;
    decoded.clear();
  }
}

async function svg(scene: Scene, title: string, signal?: AbortSignal): Promise<WhiteboardResult> {
  const images = await readImages(scene.refs, signal);
  const decorImages = await readDecorImages(scene.decorRefs, signal);
  const parts = await sceneSvgParts(scene, { title, images, decorImages, signal });
  return {
    data: new Blob(parts, { type: 'image/svg+xml' }),
    missingImages: missingImages([scene], (ref, bare) => (bare ? decorImages : images).has(ref)),
  };
}

/**
 * Le PDF écrit par pdfmake, puis ses feuilles ramenées à la taille de leur page : dans un worker
 * (`pdfWorker.ts`), car pdfmake écrit d'un seul tenant (10 s pour le tableau de référence) ; sur
 * la page si le worker n'y arrive pas.
 */

async function renderPdf(
  definition: TDocumentDefinitions,
  sizes: readonly { width: number; height: number }[],
  signal?: AbortSignal,
): Promise<Uint8Array> {
  if (typeof Worker !== 'undefined') {
    // Un worker par export : sa mémoire (pdfmake, ses polices, le PDF) est rendue à la fin.
    const worker = new Worker(new URL('./pdfWorker.ts', import.meta.url), { type: 'module' });
    try {
      const bytes = await orAbort(
        new Promise<Uint8Array | null>((resolve) => {
          worker.onmessage = (event: MessageEvent<{ bytes?: Uint8Array }>) =>
            resolve(event.data.bytes ?? null);
          worker.onerror = () => resolve(null);
          worker.postMessage({ definition, sizes });
        }),
        signal,
      );
      if (bytes) return bytes;
    } finally {
      worker.terminate();
    }
  }
  stopIfAborted(signal);
  const [{ pdfBlob }, { fitSheetSizes }] = await Promise.all([
    import('./pdf'),
    import('./pdfSheetSizes'),
  ]);
  const blob = await pdfBlob(definition);
  return fitSheetSizes(new Uint8Array(await blob.arrayBuffer()), sizes);
}

/** Largeur la plus grande, en points, à laquelle chaque image de décoration est posée. */
export function decorWidths(scenes: readonly Scene[]): Map<string, number> {
  const widths = new Map<string, number>();
  for (const scene of scenes) {
    const unit = pdfPageSize(scene).width / sceneSize(scene).width;
    const visit = (ops: Scene['ops']) => {
      for (const op of ops)
        if (op.type === 'group') visit(op.ops);
        else if (op.type === 'image' && op.bare)
          widths.set(op.ref, Math.max(widths.get(op.ref) ?? 0, op.width * unit));
    };
    visit(scene.ops);
  }
  return widths;
}

async function pdf(
  scenes: Scene[],
  title: string,
  signal?: AbortSignal,
): Promise<WhiteboardResult> {
  const refs = new Set(scenes.flatMap((scene) => [...scene.refs]));
  const read = await readImages(refs, signal);
  const [{ preparePdfImageMap, printPixels }, { SVG_ROBOTO, svgFontLoaders }] = await Promise.all([
    import('./pdfImages'),
    import('./pdfMake'),
  ]);
  const sizes = scenes.map(pdfPageSize);
  const images = await preparePdfImageMap(
    read,
    printPixels(Math.max(...sizes.map((size) => size.width))),
    WHITEBOARD_PRINT.paper,
  );
  read.clear();
  // Une décoration garde sa transparence (couleurs et masque d'opacité), à la résolution de sa
  // plus grande pose : aplatie sur le papier, elle cacherait ce qu'elle recouvre.
  const decorImages = await pdfDecorImages(
    await readDecorImages(new Set(scenes.flatMap((scene) => [...scene.decorRefs])), signal),
    decorWidths(scenes),
  );
  const missing = missingImages(scenes, (ref, bare) => (bare ? decorImages : images).has(ref));
  const pages: Content[] = [];
  const timer = pace(signal);
  for (const [n, scene] of scenes.entries()) {
    stopIfAborted(signal);
    const { rect } = scene;
    const body = await new SvgWriter({
      images,
      decorImages,
      pdf: { text: pdfText },
      signal,
      timer,
    }).body(scene);
    pages.push({
      svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${rect.x0} ${rect.y0} ${rect.x1 - rect.x0} ${rect.y1 - rect.y0}">${body}</svg>`,
      width: sizes[n].width,
      height: sizes[n].height,
      // Roboto (embarquée dans pdfmake) : elle a les lettres du serbe latin, que Helvetica n'a pas.
      font: SVG_ROBOTO,
      ...(n < scenes.length - 1 && { pageBreak: 'after' as const }),
    });
  }
  // pdfmake ne donne qu'une taille de feuille au document : la plus grande, chaque page en haut à
  // gauche de la sienne, puis chaque feuille ramenée à la taille de sa page (`fitSheetSizes`).
  const bytes = await renderPdf(
    {
      pageSize: {
        width: Math.max(...sizes.map((size) => size.width)),
        height: Math.max(...sizes.map((size) => size.height)),
      },
      pageMargins: [0, 0, 0, 0],
      info: { title, creator: 'Inkoi', producer: 'Inkoi' },
      content: [...pages, ...svgFontLoaders()],
    },
    sizes,
    signal,
  );
  return {
    data: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }),
    missingImages: missing,
  };
}

/**
 * Exporte un tableau blanc. `content` : le contenu entier (`fullPage`). Annulable (`signal`) :
 * rien n'est rendu, la mémoire est libérée, l'appel est rejeté.
 */
export async function exportWhiteboard(
  content: unknown,
  format: WhiteboardFormat,
  scope: SceneScope,
  title: string,
  signal?: AbortSignal,
): Promise<WhiteboardResult> {
  const { laid } = await prepareBoard(content, signal, { pdf: format === 'pdf' });
  const result =
    format === 'pdf'
      ? await pdf(await pdfScenes(laid, scope, signal), title, signal)
      : format === 'png'
        ? await png(buildScene(laid, scope), signal)
        : await svg(buildScene(laid, scope), title, signal);
  return { ...result, name: scopeName(laid, scope) };
}

/** Ce qu'un nom de fichier dit de ce qui s'exporte ; rien pour le tableau entier. */
function scopeName(laid: LaidBoard, scope: SceneScope): string | undefined {
  if (scope.kind === 'selection') return t('exporting.whiteboard.selectionFile');
  if (scope.kind !== 'frame') return undefined;
  const frames = boardFrames(laid.board);
  const n = frames.findIndex((frame) => frame.id === scope.id);
  if (n < 0) return undefined;
  return frames[n].text.trim() || t('exporting.whiteboard.untitledFrame', { n: n + 1 });
}

/* ── Impression ─────────────────────────────────────────────────────── */

/**
 * Chaque page ajustée à une feuille A4, centrée (`preserveAspectRatio` par défaut). Les pages
 * plus larges que hautes passent en paysage par une page nommée, comme un carnet (`html.ts`).
 */
const PRINT_STYLES = `
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
svg { display: block; width: 100%; height: auto; }
svg + svg { margin-top: 8px; }
@page { size: A4; margin: 10mm; }
@page landscape { size: A4 landscape; margin: 10mm; }
@media print {
  svg { width: 190mm; height: 276.5mm; break-after: page; }
  svg.landscape { page: landscape; width: 277mm; height: 189.5mm; max-width: 100%; }
  svg + svg { margin-top: 0; }
}
`;

/** Familles d'une pile de polices CSS, sans guillemets (« "Inter Variable", Inter » → deux). */
const familiesOf = (stack: string) =>
  stack
    .split(',')
    .map((name) => name.trim().replace(/^["']|["']$/g, ''))
    .filter(Boolean);

/** Les adresses `url(…)` d'une règle CSS rendues absolues ; `data:` et `blob:` gardées telles quelles. */
export function absoluteUrls(css: string, base: string): string {
  return css.replace(/url\((["']?)([^"')]+)\1\)/g, (whole, _quote: string, url: string) => {
    if (/^(data|blob):/i.test(url)) return whole;
    try {
      return `url("${new URL(url, base).href}")`;
    } catch {
      return whole;
    }
  });
}

/**
 * Les `@font-face` de la page pour ces familles, adresses rendues absolues. La feuille imprimée
 * est un document à part (une iframe) : elle n'hérite pas des polices que l'application embarque
 * (Inter, Caveat, Literata…), et dessinerait sinon dans une police du système des lignes coupées
 * pour une autre (mesuré : Caveat remplacée par une cursive 25 % plus large). Une feuille de
 * style qu'on ne peut pas lire (autre origine) est passée.
 */
export function fontFaceCss(families: Iterable<string>): string {
  if (typeof document === 'undefined') return '';
  const wanted = new Set([...families].map((family) => family.toLowerCase()));
  const rules: string[] = [];
  for (const sheet of [...document.styleSheets]) {
    let list: CSSRuleList;
    try {
      list = sheet.cssRules;
    } catch {
      continue;
    }
    const base = sheet.href ?? document.baseURI;
    for (const rule of [...list]) {
      if (!(rule instanceof CSSFontFaceRule)) continue;
      const family = familiesOf(rule.style.getPropertyValue('font-family'))[0]?.toLowerCase();
      if (!family || !wanted.has(family)) continue;
      rules.push(absoluteUrls(rule.cssText, base));
    }
  }
  return rules.join('\n');
}

/** Familles des textes d'une scène (polices de l'écran), pour la feuille imprimée. */
function sceneFamilies(scenes: readonly Scene[]): Set<string> {
  const families = new Set<string>();
  const visit = (ops: readonly Scene['ops'][number][]) => {
    for (const op of ops) {
      if (op.type === 'text') for (const family of familiesOf(op.font.family)) families.add(family);
      else if (op.type === 'group') visit(op.ops);
    }
  };
  for (const scene of scenes) visit(scene.ops);
  return families;
}

/**
 * HTML imprimé d'un tableau : les pages de son PDF, chacune sur sa feuille, dans les polices de
 * l'écran (jointes à la feuille). `scope` : ce que la fenêtre d'export a choisi (tout le tableau
 * par défaut, comme le menu de la page).
 */
export async function whiteboardPrintHtml(
  content: unknown,
  title: string,
  lang: string,
  signal?: AbortSignal,
  scope: SceneScope = { kind: 'board' },
): Promise<{ html: string; missingImages: number }> {
  const { laid } = await prepareBoard(content, signal);
  const scenes = await pdfScenes(laid, scope, signal);
  const refs = new Set(scenes.flatMap((scene) => [...scene.refs]));
  const images = await readImages(refs, signal);
  const decorImages = await readDecorImages(
    new Set(scenes.flatMap((scene) => [...scene.decorRefs])),
    signal,
  );
  const missing = missingImages(scenes, (ref, bare) => (bare ? decorImages : images).has(ref));
  const sheets: string[] = [];
  const timer = pace(signal);
  for (const [n, scene] of scenes.entries()) {
    const { rect } = scene;
    const { width, height } = sceneSize(scene);
    const label = scenes.length > 1 ? `${title} (${n + 1}/${scenes.length})` : title;
    const body = await new SvgWriter({
      images,
      decorImages,
      signal,
      timer,
      ids: `f${n + 1}-`,
    }).body(scene);
    sheets.push(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${rect.x0} ${rect.y0} ${width} ${height}"` +
        `${width > height ? ' class="landscape"' : ''} role="img" aria-label="${escapeHtml(label)}">${body}</svg>`,
    );
  }
  const faces = fontFaceCss(sceneFamilies(scenes));
  const html =
    `<!DOCTYPE html>\n<html lang="${escapeHtml(lang)}">\n<head>\n<meta charset="utf-8">\n` +
    `<meta name="generator" content="Inkoi">\n<title>${escapeHtml(title)}</title>\n` +
    (faces ? `<style>${faces}</style>\n` : '') +
    `<style>${PRINT_STYLES}</style>\n</head>\n<body>\n${sheets.join('\n')}\n</body>\n</html>\n`;
  return { html, missingImages: missing };
}

/* ── Fenêtre d'export ───────────────────────────────────────────────── */

/**
 * Taille du PNG d'un morceau, sans mesurer les textes (l'estimation suffit à savoir s'il sera
 * réduit) : la fenêtre d'export le dit avant l'export.
 */
export function pngPreview(content: unknown, scope: SceneScope): Scene {
  return buildScene(layBoard(readBoard(content), { look: readLook() }), scope);
}

export { sceneSize };

/** Ce que la fenêtre d'export propose : les cadres dans l'ordre du plan, et ce qui existe. */
export function readBoardChoices(content: unknown): {
  frames: { id: string; title: string }[];
  ids: Set<string>;
} {
  const board = readBoard(content);
  return {
    frames: boardFrames(board).map((frame) => ({ id: frame.id, title: frame.text })),
    ids: new Set([
      ...board.strokes.map((s) => s.id),
      ...board.objects.map((o) => o.id),
      ...board.connectors.map((c) => c.id),
    ]),
  };
}
