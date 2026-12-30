import { ASPECT, TONES, type BuiltinType, type Tone } from '@/features/decor/model';
import type { InkPoint, InkStroke, InkTool } from '@/lib/types';
import { union, type Rect } from './geometry';
import { readRich, type RichText } from './richText';

export { BACKGROUNDS, readBackground, type Background } from './background';

/*
 * Lecture des objets d'un tableau blanc (ADR 0023 § 3, `docs/formats/whiteboard.md`), en
 * fonctions pures. Les lecteurs du tableau sont les siens : ceux des carnets (`readImages`,
 * `readTexts`) bornent positions et largeurs à une page.
 *
 * Rien n'est perdu ni réécrit par surprise :
 * - chaque objet lu garde l'objet enregistré tel quel (`raw`) ; un tracé que l'on modifie repart
 *   avec tous ses champs, connus ou non (`strokeItem`) ; un objet aussi (`objects.ts` part
 *   toujours de `raw`) ;
 * - un objet d'un type inconnu qui a une boîte se dessine en pointillés ; sans boîte, il n'est pas
 *   dessiné ; dans les deux cas aucun outil ne l'écrit, et seule sa boîte se supprime ;
 * - un tracé dont un point est illisible se dessine avec les autres, et aucun outil ne le prend
 *   (`intact` faux) : le réécrire perdrait ce point.
 */

export type RawItem = Record<string, unknown>;

const isRecord = (v: unknown): v is RawItem => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (item: RawItem, key: string): number | null => {
  const value = item[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const text = (item: RawItem, key: string): string =>
  typeof item[key] === 'string' ? (item[key] as string) : '';

/** Un tracé du tableau : un `InkStroke`, sa clé d'empilement, sa boîte et l'objet enregistré. */
export interface BoardStroke extends InkStroke {
  z: string;
  /** Boîte de ses points, épaisseur comprise. */
  box: Rect;
  /** L'objet tel qu'il est enregistré : ses champs inconnus repartent avec lui. */
  raw: RawItem;
  /** Faux : un point n'a pas pu être lu ; le tracé se dessine, aucun outil ne le prend. */
  intact: boolean;
}

export type ObjectKind = 'note' | 'shape' | 'text' | 'image' | 'frame' | 'decoration' | 'unknown';

/** Un objet affiché : sa boîte (coin haut gauche), et ce que sa vue lit. */
export interface BoardObject {
  id: string;
  kind: ObjectKind;
  z: string;
  x: number;
  y: number;
  width: number;
  /** Hauteur ; `null` pour un texte, qui grandit vers le bas (mesurée à l'affichage). */
  height: number | null;
  rotate: number;
  hue: string | null;
  text: string;
  fontSize: number | null;
  bold: boolean;
  /** Forme de la bibliothèque des diagrammes (`shape`). */
  shape: string;
  fill: boolean;
  /** Pièce jointe d'une image (`ref`). */
  ref: string;
  /** Image posée comme une décoration (« Mes images ») : sans la plaque ni les arrondis d'une photo. */
  bare: boolean;
  /** Motif intégré d'une décoration : son genre, son identifiant et sa teinte du thème. */
  decor: BuiltinType;
  motif: string;
  tone: Tone;
  /** Mise en forme du texte (issue 703), recalée sur `text` ; `null` : aucune. */
  rich: RichText | null;
  raw: RawItem;
}

export type Side = 'top' | 'right' | 'bottom' | 'left';
export const SIDES: readonly Side[] = ['top', 'right', 'bottom', 'left'];

export interface ConnectorEnd {
  /** Objet relié ; `null` : le bout n'en vise aucun. */
  item: string | null;
  /** Côté choisi de l'objet ; `null` : celui qui fait face à l'autre bout. */
  side: Side | null;
  /** Dernière position connue du bout (§ 3), réécrite à chaque écriture du connecteur. */
  point: { x: number; y: number } | null;
}

export type ConnectorPath = 'straight' | 'step' | 'curve';
export type ConnectorArrow = 'none' | 'end' | 'start' | 'both';

export interface BoardConnector {
  id: string;
  z: string;
  from: ConnectorEnd;
  to: ConnectorEnd;
  path: ConnectorPath;
  arrow: ConnectorArrow;
  dashed: boolean;
  hue: string | null;
  label: string;
  /** L'objet tel qu'il est enregistré : ses champs inconnus repartent avec lui. */
  raw: RawItem;
}

export const strokeBox = (points: readonly InkPoint[], size: number): Rect => {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const p of points) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  const half = size / 2;
  return { x0: x0 - half, y0: y0 - half, x1: x1 + half, y1: y1 + half };
};

/** Un tracé enregistré ; `null` s'il n'en est pas un ou n'a aucun point lisible. */
export function readStroke(item: unknown): BoardStroke | null {
  if (!isRecord(item) || item.type !== 'stroke' || typeof item.id !== 'string' || !item.id)
    return null;
  if (!Array.isArray(item.points)) return null;
  const points: InkPoint[] = [];
  let intact = true;
  for (const point of item.points) {
    const x = isRecord(point) ? num(point, 'x') : null;
    const y = isRecord(point) ? num(point, 'y') : null;
    if (x === null || y === null) {
      intact = false;
      continue;
    }
    const p = num(point as RawItem, 'p');
    if (p === null) intact = false;
    // Le point tel quel quand il est entier : un champ de plus (inclinaison…) repart avec lui.
    points.push(p === null ? { x, y, p: 0.5 } : (point as InkPoint));
  }
  if (!points.length) return null;
  const size = num(item, 'size');
  const known = item.tool === 'pen' || item.tool === 'highlighter';
  const stroke = {
    id: item.id,
    tool: (known ? item.tool : 'pen') as InkTool,
    color: typeof item.color === 'string' && item.color ? item.color : 'currentColor',
    size: size !== null && size > 0 ? size : 3,
    points,
  };
  return {
    ...stroke,
    z: text(item, 'z'),
    box: strokeBox(points, stroke.size),
    raw: item,
    // Outil, couleur ou épaisseur illisibles : dessiné au mieux, jamais réécrit.
    intact: intact && known && typeof item.color === 'string' && size !== null && size > 0,
  };
}

/**
 * L'objet à écrire pour un tracé (`whiteboards_write`, objet entier) : les champs enregistrés,
 * connus ou non, puis ce que l'outil a changé. Sans `z` pour un tracé neuf : le cœur le place.
 */
export function strokeItem(stroke: InkStroke & { raw?: RawItem }): RawItem {
  return {
    ...stroke.raw,
    id: stroke.id,
    type: 'stroke',
    tool: stroke.tool,
    color: stroke.color,
    size: stroke.size,
    points: stroke.points,
  };
}

/** Un tracé neuf ou changé, tel que la vue le garde en attendant la réponse du cœur. */
export function boardStroke(stroke: InkStroke, from?: BoardStroke): BoardStroke {
  const raw = strokeItem({ ...stroke, raw: from?.raw });
  return {
    id: stroke.id,
    tool: stroke.tool,
    color: stroke.color,
    size: stroke.size,
    points: stroke.points,
    z: from?.z ?? '',
    box: strokeBox(stroke.points, stroke.size),
    raw,
    intact: true,
  };
}

const KNOWN = new Set(['note', 'shape', 'text', 'image', 'frame', 'decoration']);
/** Types dont le texte se met en forme (`rich`) ; le titre d'un cadre reste une ligne simple. */
const RICH = new Set(['note', 'shape', 'text']);
const isBuiltin = (value: unknown): value is BuiltinType =>
  typeof value === 'string' && Object.hasOwn(ASPECT, value);

/**
 * Un objet à dessiner ; `null` pour un tracé, un connecteur, ou un objet sans boîte. Un type connu
 * auquel il manque un champ de sa boîte se lit comme un objet inconnu, s'il en a une.
 */
export function readObject(item: unknown): BoardObject | null {
  if (!isRecord(item) || typeof item.id !== 'string' || !item.id) return null;
  const type = text(item, 'type');
  if (type === 'stroke' || type === 'connector') return null;
  const x = num(item, 'x');
  const y = num(item, 'y');
  const width = num(item, 'width');
  const height = num(item, 'height');
  const ratio = num(item, 'ratio');
  const common = {
    id: item.id,
    z: text(item, 'z'),
    rotate: num(item, 'rotate') ?? 0,
    hue: typeof item.hue === 'string' && /^[a-z]+$/.test(item.hue) ? item.hue : null,
    text: type === 'frame' ? text(item, 'title') : text(item, 'text'),
    fontSize: num(item, 'fontSize'),
    bold: item.bold === true,
    shape: text(item, 'shape'),
    fill: item.fill !== false,
    ref: text(item, 'ref'),
    bare: type === 'image' && item.decor === true,
    decor: isBuiltin(item.decor) ? item.decor : ('sticker' as const),
    motif: text(item, 'motif'),
    tone: TONES.includes(item.tone as Tone) ? (item.tone as Tone) : ('accent' as const),
    rich: RICH.has(type) ? readRich(item.rich, text(item, 'text')) : null,
    raw: item,
  };
  if (x === null || y === null || width === null || width < 0) return null;
  if (type === 'text') return { ...common, kind: 'text', x, y, width, height: null };
  // Image : placée par son centre, hauteur `width × ratio`.
  if (type === 'image' && ratio !== null && ratio >= 0) {
    const h = width * ratio;
    return { ...common, kind: 'image', x: x - width / 2, y: y - h / 2, width, height: h };
  }
  if (height === null || height < 0) return null;
  // Une décoration d'un genre que cette version ne sait pas dessiner est un objet inconnu.
  const readable = type === 'decoration' ? isBuiltin(item.decor) && !!common.motif : true;
  const kind = KNOWN.has(type) && type !== 'image' && readable ? (type as ObjectKind) : 'unknown';
  return { ...common, kind, x, y, width, height };
}

function readEnd(value: unknown): ConnectorEnd {
  const end = isRecord(value) ? value : {};
  const point = isRecord(end.point) ? end.point : null;
  const x = point && num(point, 'x');
  const y = point && num(point, 'y');
  return {
    item: typeof end.item === 'string' && end.item ? end.item : null,
    side: SIDES.includes(end.side as Side) ? (end.side as Side) : null,
    point: typeof x === 'number' && typeof y === 'number' ? { x, y } : null,
  };
}

/**
 * Un connecteur de l'enveloppe ; `null` si ce n'en est pas un. Un tracé ou une flèche que cette
 * version ne connaît pas se dessine au plus proche (courbe, flèche à l'arrivée) ; le champ
 * enregistré n'est réécrit que si on le règle.
 */
export function readConnector(item: unknown): BoardConnector | null {
  if (!isRecord(item) || item.type !== 'connector' || typeof item.id !== 'string' || !item.id)
    return null;
  const path = item.path === 'straight' || item.path === 'step' ? item.path : 'curve';
  const arrow =
    item.arrow === 'none' || item.arrow === 'start' || item.arrow === 'both' ? item.arrow : 'end';
  return {
    id: item.id,
    z: text(item, 'z'),
    from: readEnd(item.from),
    to: readEnd(item.to),
    path,
    arrow,
    dashed: item.dashed === true,
    hue: typeof item.hue === 'string' && /^[a-z]+$/.test(item.hue) ? item.hue : null,
    label: text(item, 'label'),
    raw: item,
  };
}

/**
 * Tout ce qui se pose sur le tableau et s'écrit par `whiteboards_write` : un tracé, un objet ou
 * un connecteur.
 */
export type BoardItem = BoardStroke | BoardObject | BoardConnector;

export const isStroke = (item: BoardItem): item is BoardStroke => 'points' in item;
export const isConnector = (item: BoardItem): item is BoardConnector => 'from' in item;
export const isObject = (item: BoardItem): item is BoardObject => 'kind' in item;

/** L'objet JSON à écrire (entier, champs inconnus compris). */
export const itemRaw = (item: BoardItem): RawItem => (isStroke(item) ? strokeItem(item) : item.raw);

/** Ordre d'empilement : par clé `z`, comparée comme un texte, puis par identifiant. */
export const byStack = (a: { z: string; id: string }, b: { z: string; id: string }) =>
  a.z < b.z ? -1 : a.z > b.z ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Hauteur d'une ligne de texte, comme le cœur l'approche pour ranger un texte (§ 3). */
export const LINE_HEIGHT = 1.3;
export const DEFAULT_FONT_SIZE = 16;

/** Boîte d'un objet dans le plan, rotation comprise ; un texte : une ligne de haut au moins. */
export function objectBox(object: BoardObject): Rect {
  const height = object.height ?? (object.fontSize ?? DEFAULT_FONT_SIZE) * LINE_HEIGHT;
  const box = {
    x0: object.x,
    y0: object.y,
    x1: object.x + object.width,
    y1: object.y + height,
  };
  const angle = (object.rotate * Math.PI) / 180;
  if (!angle) return box;
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const sin = Math.abs(Math.sin(angle));
  const cos = Math.abs(Math.cos(angle));
  const halfWidth = (object.width / 2) * cos + (height / 2) * sin;
  const halfHeight = (object.width / 2) * sin + (height / 2) * cos;
  return { x0: cx - halfWidth, y0: cy - halfHeight, x1: cx + halfWidth, y1: cy + halfHeight };
}

/**
 * Hauteur crédible d'un texte, sans le mesurer : assez de lignes pour ses paragraphes, à sa
 * largeur et à sa taille. Volontairement large (une lettre comptée à 0,6 de sa hauteur) : elle
 * sert à savoir si le texte touche l'écran, pas à le dessiner.
 */
export function estimatedTextHeight(text: string, width: number, fontSize: number): number {
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.6)));
  let lines = 0;
  for (const paragraph of text.split('\n'))
    lines += Math.max(1, Math.ceil(paragraph.length / perLine));
  return lines * fontSize * LINE_HEIGHT;
}

/**
 * Ce qu'un objet occupe à l'écran, pour savoir s'il touche un rectangle (montage, toucher,
 * sélection). `objectBox` suit la règle de rangement du cœur, qui ne donne qu'une ligne à un
 * texte (§ 3) : un texte de quatre-vingt-dix lignes y tient en une, et serait démonté dès que sa
 * première ligne sort de l'écran. Ici, sa hauteur est celle que l'écran a mesurée si elle est
 * connue, et jamais moins que l'estimation.
 */
/** Hauteur estimée d'un texte, calculée une fois par objet lu (le même tant qu'il n'est pas relu). */
const estimates = new WeakMap<BoardObject, number>();

export function reachBox(object: BoardObject, measured?: number | null): Rect {
  if (object.height !== null) return objectBox(object);
  const size = fontSizeOf(object);
  let estimated = estimates.get(object);
  if (estimated === undefined) {
    estimated = Math.max(estimatedTextHeight(object.text, object.width, size), size * LINE_HEIGHT);
    estimates.set(object, estimated);
  }
  return objectBox({ ...object, height: Math.max(estimated, measured ?? 0) });
}

/**
 * Boîte des derniers points connus d'un connecteur ; `null` sans aucun point. Il n'entre dans
 * aucune borne du tableau (§ 3) : elle ne sert qu'à savoir ce qu'il faut redessiner.
 */
export function connectorBox(connector: BoardConnector): Rect | null {
  let box: Rect | null = null;
  for (const point of [connector.from.point, connector.to.point])
    if (point) box = union(box, { x0: point.x, y0: point.y, x1: point.x, y1: point.y });
  return box;
}

/** Boîte d'un tracé, d'un objet ou d'un connecteur dans le plan ; `null` : rien à en dire. */
export const itemBox = (item: BoardItem): Rect | null =>
  isStroke(item) ? item.box : isConnector(item) ? connectorBox(item) : objectBox(item);

/** Taille du texte d'un objet qui n'en porte pas, en unités du plan (14 : celle d'un diagramme). */
const FONT_SIZES: Record<ObjectKind, number> = {
  note: 20,
  shape: 14,
  text: DEFAULT_FONT_SIZE,
  image: 14,
  frame: 16,
  decoration: 14,
  unknown: 14,
};
export const fontSizeOf = (object: Pick<BoardObject, 'kind' | 'fontSize'>) =>
  object.fontSize ?? FONT_SIZES[object.kind];

/** Objets d'une région ou de l'enveloppe, triés par empilement. */
export function readItems(items: readonly unknown[]): {
  strokes: BoardStroke[];
  objects: BoardObject[];
  connectors: BoardConnector[];
} {
  const strokes: BoardStroke[] = [];
  const objects: BoardObject[] = [];
  const connectors: BoardConnector[] = [];
  for (const item of items) {
    const stroke = readStroke(item);
    if (stroke) {
      strokes.push(stroke);
      continue;
    }
    const connector = readConnector(item);
    if (connector) {
      connectors.push(connector);
      continue;
    }
    const object = readObject(item);
    if (object) objects.push(object);
  }
  return {
    strokes: strokes.sort(byStack),
    objects: objects.sort(byStack),
    connectors: connectors.sort(byStack),
  };
}

/** Boîte commune de tracés ; `null` sans tracé. */
export function strokesBox(strokes: Iterable<BoardStroke>): Rect | null {
  let box: Rect | null = null;
  for (const stroke of strokes) box = union(box, stroke.box);
  return box;
}

/**
 * Ordre de lecture pour Tab (§ 6) : les cadres d'abord, puis les autres objets, chaque groupe de
 * haut en bas puis de gauche à droite.
 */
export function readingOrder(objects: readonly BoardObject[]): BoardObject[] {
  const rank = (o: BoardObject) => (o.kind === 'frame' ? 0 : 1);
  return [...objects].sort(
    (a, b) => rank(a) - rank(b) || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1),
  );
}
