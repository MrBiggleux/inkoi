import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { isEngineError } from '@/lib/backend/errors';
import { isReadOnlyPage } from '@/lib/pageKinds';
import type { Page, RegionKey, WhiteboardRegionSummary } from '@/lib/types';
import { boardBounds, intersects, regionsToRead, type Rect } from '@/features/whiteboard/geometry';
import {
  connectorBox,
  fontSizeOf,
  LINE_HEIGHT,
  objectBox,
  readingOrder,
  readItems,
  type BoardObject,
} from '@/features/whiteboard/model';
import { stopIfAborted } from '@/features/whiteboard/pace';
import { buildScene, PADDING, sceneSize, type Scene } from '@/features/whiteboard/scene';
import { ScenePainter, type PaintImages } from '@/features/whiteboard/scenePaint';
import { exportCanvas, WANTED_SCALE } from './canvasLimit';
import { prepareBoard, sceneImages } from './whiteboard';

/*
 * Aperçu d'un cadre de tableau blanc cité dans un document (ADR 0023 § 8, lot W1.7). Le bloc ne
 * porte que la page du tableau et l'identifiant du cadre ; l'image vient de la chaîne des exports
 * (lot W1.5) : même mise en page, même scène (`scene.ts`), même peinture (`scenePaint.ts`), donc
 * les couleurs d'impression sur une feuille blanche, dans tous les thèmes.
 *
 * Seule différence avec un export : le contenu lu. Un export lit la page entière (`fullPage`),
 * 22 000 objets pour le tableau de référence ; l'aperçu d'un cadre ne lit que la page légère
 * (enveloppe : cadres, connecteurs, résumé des régions) et les régions du cadre, choisies par la
 * règle de la vue (`regionsToRead`, couronne d'une région). La scène d'un cadre ne garde de toute
 * façon que ce qui touche sa boîte (`buildScene`) : avec ces régions, elle est celle de l'export.
 * Un connecteur qui sort du cadre vers un objet d'une région non lue va à son dernier point
 * connu, comme dans la vue devant un objet qu'elle n'a pas lu (`Board.away`).
 *
 * Tout ici se charge à la demande, au premier bloc arrivé à l'écran : rien dans le morceau de
 * l'éditeur.
 */

/** Pourquoi un aperçu ne peut pas être montré ; le bloc le dit en une phrase et reste. */
export type FrameIssue =
  /** Page absente : supprimée pour de bon, ou pas encore arrivée d'un autre appareil. */
  | 'missing'
  /** Le tableau est dans la corbeille : il revient à sa restauration. */
  | 'trashed'
  /** La page citée n'est pas un tableau blanc (bloc écrit à la main, identifiant abîmé). */
  | 'notBoard'
  /** Tableau d'une version plus récente d'Inkoi : pas de rendu ici. */
  | 'newer'
  /** Contenu illisible, ou lecture refusée. */
  | 'unreadable'
  /** Cadre (ou contenu) absent d'un tableau reçu avant son journal : il peut encore arriver. */
  | 'awaiting'
  /** Cadre absent du tableau : supprimé. */
  | 'frameGone'
  /** Trop d'objets à lire pour un aperçu : un cadre plus petit, ou ouvrir le tableau. */
  | 'tooLarge'
  /** Tableau sans rien à montrer. */
  | 'empty';

/**
 * Objets qu'un aperçu à l'écran accepte de lire et de mettre en page (tracés compris). Mesuré
 * dans docs/PERFORMANCE.md : jusque-là, un aperçu est prêt en une demi-seconde environ, sans tâche
 * longue ; le tableau de référence entier (22 000 objets) en prend près de trois. Un cadre
 * ordinaire de ce tableau en lit un millier. L'export d'un document n'a pas cette limite.
 */
export const PREVIEW_BUDGET = 6000;

/** Régions lues par appel, comme `fullPage`. */
const REGION_BATCH = 48;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Ce que la page légère dit d'un tableau, sans lire un seul objet de ses régions. */
export interface BoardOutline {
  pageId: string;
  /** Titre de la page du tableau. */
  title: string;
  /** Date de modification de la page : la clé de fraîcheur d'un aperçu. */
  stamp: string;
  /** Cadres dans l'ordre du plan (onglet Infos), celui des pages d'un PDF. */
  frames: BoardObject[];
  /** Objets de l'enveloppe, bruts : cadres, connecteurs, objets sans boîte. */
  envelope: readonly unknown[];
  background: unknown;
  /** Bouts de connecteur disparus, d'après le cœur. `null` : la page ne le dit pas. */
  lost: ReadonlySet<string> | null;
  summaries: WhiteboardRegionSummary[];
}

export type OutlineRead = { outline: BoardOutline } | { issue: FrameIssue };

/** Lectures de page légère en cours, par tableau : dix blocs du même tableau n'en font qu'une. */
const reading = new Map<string, Promise<OutlineRead>>();

async function outlineOf(pageId: string): Promise<OutlineRead> {
  let page: Page;
  try {
    page = await backend.getPage(pageId);
  } catch (error) {
    if (!isEngineError(error) || error.code !== 'pageNotFound') return { issue: 'unreadable' };
    // Absente : à la corbeille (elle en est la racine), ou ailleurs. Une page partie avec son
    // parent n'a pas d'entrée à elle : elle se lit « introuvable », et revient avec lui.
    const trash = await backend.listTrash().catch(() => []);
    return { issue: trash.some((entry) => entry.pageId === pageId) ? 'trashed' : 'missing' };
  }
  if (page.kind !== 'whiteboard') return { issue: 'notBoard' };
  if (isReadOnlyPage(page)) return { issue: 'newer' };
  if (!isRecord(page.content)) return { issue: 'unreadable' };
  const { content } = page;
  const envelope = Array.isArray(content.items) ? content.items : [];
  const summaries = (Array.isArray(content.regions) ? content.regions : []).filter(
    (summary): summary is WhiteboardRegionSummary =>
      isRecord(summary) && Number.isInteger(summary.rx) && Number.isInteger(summary.ry),
  );
  const lost = Array.isArray(content.lostEnds)
    ? new Set(content.lostEnds.filter((id): id is string => typeof id === 'string'))
    : null;
  return {
    outline: {
      pageId,
      title: page.title,
      stamp: page.updatedAt,
      frames: readingOrder(readItems(envelope).objects.filter((o) => o.kind === 'frame')),
      envelope,
      background: content.background,
      lost,
      summaries,
    },
  };
}

/**
 * La page légère d'un tableau, relue à chaque appel (c'est elle qui dit si l'aperçu est à jour) ;
 * des appels simultanés pour le même tableau partagent la même lecture.
 */
export function readOutline(pageId: string): Promise<OutlineRead> {
  let pending = reading.get(pageId);
  if (!pending) {
    pending = outlineOf(pageId).finally(() => reading.delete(pageId));
    reading.set(pageId, pending);
  }
  return pending;
}

/** Nom d'un cadre dans une liste : son titre, ou son rang dans le plan. */
export const frameName = (outline: BoardOutline, frame: BoardObject) =>
  frame.text.trim() ||
  t('exporting.whiteboard.untitledFrame', { n: outline.frames.indexOf(frame) + 1 });

const sizeOf = (rect: Rect) => ({ width: rect.x1 - rect.x0, height: rect.y1 - rect.y0 });

/**
 * Taille de l'image d'un cadre (ou du tableau entier, `frameId` nul), en unités du plan, sans
 * lire d'objet : de quoi réserver la place du bloc avant le rendu. À une ligne de titre près,
 * c'est celle de la scène (`sceneSize`), qui la remplace une fois rendue. `null` : rien à montrer
 * (cadre absent, tableau vide).
 */
export function previewSize(
  outline: BoardOutline,
  frameId: string | null,
): { width: number; height: number } | null {
  if (frameId === null) {
    const bounds = boardBounds(outline.summaries, outline.frames.map(objectBox));
    if (!bounds) return null;
    const { width, height } = sizeOf(bounds);
    return { width: width + 2 * PADDING, height: height + 2 * PADDING };
  }
  const frame = outline.frames.find((f) => f.id === frameId);
  if (!frame) return null;
  const { width, height } = sizeOf(objectBox(frame));
  // Le titre, au-dessus du bord (`layoutFrame`).
  const title = frame.text ? 4 + fontSizeOf(frame) * LINE_HEIGHT : 0;
  return { width, height: height + title };
}

/** Régions à lire pour un cadre (règle de la vue), ou toutes pour le tableau entier. */
export function previewRegions(outline: BoardOutline, frameId: string | null): RegionKey[] | null {
  if (frameId === null)
    return outline.summaries.filter((s) => s.count > 0).map(({ rx, ry }) => ({ rx, ry }));
  const frame = outline.frames.find((f) => f.id === frameId);
  return frame ? regionsToRead(objectBox(frame), outline.summaries, 1) : null;
}

/** Une image prête à peindre : la scène, ses images décodées, ce qui manque. */
export interface FramePicture {
  scene: Scene;
  images: PaintImages;
  /** Images dont la pièce jointe est absente ou illisible : leur place reste vide. */
  missingImages: number;
  /** Taille de la scène, en unités du plan. */
  width: number;
  height: number;
}

export type PictureRead = { picture: FramePicture } | { issue: FrameIssue };

/**
 * Le contenu partiel d'un tableau pour un cadre : l'enveloppe, les objets des régions du cadre,
 * et les seuls connecteurs qui peuvent le toucher. `away` : les objets que ces connecteurs
 * visent, qui existent toujours et ne sont pas lus.
 */
async function partialContent(
  outline: BoardOutline,
  frameId: string | null,
  keys: RegionKey[],
  signal?: AbortSignal,
) {
  const items: unknown[] = [];
  for (let i = 0; i < keys.length; i += REGION_BATCH) {
    stopIfAborted(signal);
    for (const region of await backend.getWhiteboardRegions(
      outline.pageId,
      keys.slice(i, i + REGION_BATCH),
    ))
      items.push(...region.items);
  }
  stopIfAborted(signal);
  const envelope = readItems(outline.envelope);
  const frame = frameId === null ? null : outline.frames.find((f) => f.id === frameId);
  const clip = frame ? objectBox(frame) : null;
  const read = new Set<string>();
  for (const object of [...envelope.objects, ...readItems(items).objects]) read.add(object.id);
  const away = new Set<string>();
  const kept = new Set<string>();
  for (const connector of envelope.connectors) {
    const ends = [connector.from.item, connector.to.item].filter((id): id is string => !!id);
    if (clip) {
      // Un connecteur touche le cadre par un objet lu, ou par ses derniers points connus.
      const box = connectorBox(connector);
      if (!ends.some((id) => read.has(id)) && !(box && intersects(box, clip))) continue;
    }
    kept.add(connector.id);
    // Sans la liste du cœur (tableau resté entier dans son JSON), tout est déjà lu.
    if (outline.lost)
      for (const id of ends) if (!read.has(id) && !outline.lost.has(id)) away.add(id);
  }
  const connectors = new Set(envelope.connectors.map((c) => c.id));
  for (const item of outline.envelope) {
    const id = isRecord(item) && typeof item.id === 'string' ? item.id : null;
    if (id && connectors.has(id) && !kept.has(id)) continue;
    items.push(item);
  }
  return { content: { background: outline.background, items }, away };
}

/**
 * Prépare l'image d'un cadre (`frameId` nul : le tableau entier) : lit ses régions, met en page,
 * bâtit la scène, décode ses images. Annulable ; rien n'est gardé ici.
 */
export async function readPicture(
  outline: BoardOutline,
  frameId: string | null,
  signal?: AbortSignal,
  budget = PREVIEW_BUDGET,
): Promise<PictureRead> {
  // Tableau reçu avant son journal : ce qui manque peut encore arriver.
  const absent = async (issue: 'frameGone' | 'empty') =>
    (await backend.awaitsJournal(outline.pageId).catch(() => false)) ? 'awaiting' : issue;
  const keys = previewRegions(outline, frameId);
  if (!keys) return { issue: await absent('frameGone') };
  const wanted = new Set(keys.map(({ rx, ry }) => `${rx},${ry}`));
  let count = 0;
  for (const summary of outline.summaries)
    if (wanted.has(`${summary.rx},${summary.ry}`)) count += summary.count;
  if (count > budget) return { issue: 'tooLarge' };
  const { content, away } = await partialContent(outline, frameId, keys, signal);
  const { laid } = await prepareBoard(content, signal, { away });
  const scene = buildScene(
    laid,
    frameId === null ? { kind: 'board' } : { kind: 'frame', id: frameId },
  );
  if (frameId === null && scene.empty) return { issue: await absent('empty') };
  const { decoded, missing } = await sceneImages(scene, signal);
  return {
    picture: {
      scene,
      images: decoded as PaintImages,
      missingImages: missing,
      ...sceneSize(scene),
    },
  };
}

/* ── Images partagées ───────────────────────────────────────────────── */

interface Held {
  read: Promise<PictureRead>;
  users: number;
  stop: AbortController;
}

/**
 * Images en cours d'usage, par tableau, cadre et date de modification : deux blocs qui citent le
 * même cadre ne le préparent qu'une fois. Une image n'est gardée que tant qu'un bloc à l'écran
 * la tient ; le dernier qui la lâche annule sa préparation et rend sa mémoire.
 */
const held = new Map<string, Held>();

const pictureKey = (outline: BoardOutline, frameId: string | null) =>
  `${outline.pageId}\u0000${frameId ?? ''}\u0000${outline.stamp}`;

/** Images tenues en ce moment (essais : rien ne reste hors de l'écran). */
export const heldPictures = () => held.size;

export interface PictureHold {
  read: Promise<PictureRead>;
  /** À appeler une fois, quand le bloc n'en a plus besoin (hors écran, démonté, tableau changé). */
  release: () => void;
}

export function holdPicture(outline: BoardOutline, frameId: string | null): PictureHold {
  const key = pictureKey(outline, frameId);
  let entry = held.get(key);
  if (!entry) {
    const stop = new AbortController();
    entry = { read: readPicture(outline, frameId, stop.signal), users: 0, stop };
    held.set(key, entry);
    // Une préparation qui échoue n'est pas gardée : le prochain passage à l'écran réessaie.
    const mine = entry;
    entry.read.catch(() => held.get(key) === mine && held.delete(key));
  }
  entry.users++;
  const mine = entry;
  let released = false;
  return {
    read: mine.read,
    release() {
      if (released) return;
      released = true;
      if (--mine.users > 0) return;
      if (held.get(key) === mine) held.delete(key);
      mine.stop.abort();
      // La scène et ses images décodées partent avec la promesse ; rien d'autre ne les tient.
      void mine.read.then(
        (result) =>
          'picture' in result && (result.picture.images as Map<string, unknown>).clear?.(),
        () => undefined,
      );
    },
  };
}

/* ── Peinture ───────────────────────────────────────────────────────── */

/**
 * Largeur peinte, en pixels, pour une largeur affichée de `pixels` (à la densité de l'écran) :
 * jamais plus que l'export (2 pixels par unité). Au-delà, l'image n'a plus rien à montrer, quelle
 * que soit la densité : le bloc borne ce qu'il demande ici, et ne redemande pas l'impossible.
 */
export const previewWidth = (picture: Pick<FramePicture, 'width'>, pixels: number) =>
  Math.max(1, Math.min(Math.ceil(pixels), Math.round(picture.width * WANTED_SCALE)));

/**
 * Peint l'image sur `canvas`, large de `previewWidth(picture, pixels)`. Peinte hors de la page,
 * par tranches (`pace.ts`), puis copiée d'un coup : l'ancien aperçu reste affiché jusque-là.
 */
export async function paintPicture(
  picture: FramePicture,
  canvas: HTMLCanvasElement,
  pixels: number,
  signal?: AbortSignal,
): Promise<void> {
  const width = previewWidth(picture, pixels);
  const scale = width / Math.max(picture.width, 1);
  const height = Math.max(1, Math.round(picture.height * scale));
  const draft = document.createElement('canvas');
  draft.width = width;
  draft.height = height;
  try {
    const ctx = draft.getContext('2d');
    if (!ctx) throw new Error(t('exporting.pngUnavailable'));
    await new ScenePainter(ctx, { scale, images: picture.images, signal }).paint(picture.scene);
    stopIfAborted(signal);
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d')?.drawImage(draft, 0, 0);
  } finally {
    draft.width = 0;
    draft.height = 0;
  }
}

/* ── Export d'un document ───────────────────────────────────────────── */

/** L'image d'un bloc pour l'export de son document : un PNG en `data:`, à l'échelle d'un export. */
export interface FrameImage {
  src: string;
  /** Taille de l'image, en unités du plan (pixels CSS à 100 %). */
  width: number;
  height: number;
  missingImages: number;
  /** Titre du tableau, et celui du cadre (vide pour le tableau entier). */
  board: string;
  frame: string;
}

/**
 * Plus grand côté de l'image d'un bloc dans l'export de son document, en pixels : la colonne
 * d'une page A4 (17 cm) à 300 points par pouce en fait 2 000. Au-delà, le fichier grossit sans
 * que l'image y gagne.
 */
const DOCUMENT_SIDE = 2400;

export type FrameImageRead = { image: FrameImage } | { issue: FrameIssue };

/**
 * Lit, rend et encode l'aperçu d'un bloc pour l'export de son document : la même image qu'à
 * l'écran, 2 pixels par unité quand la taille le permet (`canvasLimit.ts`, `DOCUMENT_SIDE`).
 */
export async function frameImage(
  pageId: string,
  frameId: string | null,
  signal?: AbortSignal,
): Promise<FrameImageRead> {
  const read = await readOutline(pageId);
  if ('issue' in read) return read;
  const { outline } = read;
  // Sans budget : un fichier attend quelques secondes de plus, il ne perd pas son image.
  const result = await readPicture(outline, frameId, signal, Infinity);
  if ('issue' in result) return result;
  const { picture } = result;
  const made = exportCanvas(
    picture.width,
    picture.height,
    Math.min(WANTED_SCALE, DOCUMENT_SIDE / Math.max(picture.width, picture.height, 1)),
  );
  if (!made) return { issue: 'unreadable' };
  const { canvas, plan } = made;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) return { issue: 'unreadable' };
    await new ScenePainter(ctx, { scale: plan.scale, images: picture.images, signal }).paint(
      picture.scene,
    );
    stopIfAborted(signal);
    const frame = frameId === null ? null : outline.frames.find((f) => f.id === frameId);
    return {
      image: {
        src: canvas.toDataURL('image/png'),
        width: picture.width,
        height: picture.height,
        missingImages: picture.missingImages,
        board: outline.title,
        frame: frame ? frameName(outline, frame) : '',
      },
    };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    (picture.images as Map<string, unknown>).clear?.();
  }
}
