import { pointInPolygon, transformPoint, type Point, type Transform } from '@/features/ink/lasso';
import { ASPECT, DEFAULT_SIZE, TILT, type BuiltinType, type Tone } from '@/features/decor/model';
import type { DiagramHue } from '@/features/diagram/model';
import type { Rect } from './geometry';
import {
  estimatedTextHeight,
  fontSizeOf,
  LINE_HEIGHT,
  objectBox,
  reachBox,
  readObject,
  type BoardObject,
  type ObjectKind,
  type RawItem,
} from './model';
import { alignRich, isReadable, sameRich, withoutBold, writeRich, type RichText } from './richText';

/*
 * Objets du tableau blanc (ADR 0023 § 3, lot W1.3) : post-its, formes, textes, cadres et images,
 * en fonctions pures. Chaque fonction part de l'objet enregistré (`raw`) et rend l'objet JSON à
 * écrire, entier : un champ que cette version ne connaît pas repart avec lui.
 *
 * Ce n'est pas le rangement du cœur (ADR 0006) : la région d'un objet, sa clé `z` et le refus
 * d'une position hors du plan sont à lui. Ici, seulement la géométrie des gestes de l'écran.
 */

export const HUES: readonly DiagramHue[] = [
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'blue',
  'green',
  'brown',
  'gray',
];

/** Types que les outils de ce lot posent. */
export type Placeable = 'note' | 'shape' | 'text' | 'frame';

/** Polices d'un texte : les clés de `FONT_STACKS` proposées aux carnets. */
export const TEXT_FONTS = ['inter', 'serif', 'caveat', 'kalam', 'patrickHand'] as const;
export type TextFont = (typeof TEXT_FONTS)[number];

/** Tailles de texte proposées par la barre de la sélection, en unités du plan. */
export const FONT_STEPS = [12, 14, 16, 20, 24, 32, 48, 64, 96];

/** Taille d'un objet posé d'un simple clic, par type (largeur, hauteur). */
const SIZES: Record<Placeable, [number, number]> = {
  note: [200, 200],
  shape: [160, 90],
  text: [320, 0],
  frame: [800, 500],
};
/** Écart entre le bord d'un cadre et son titre, posé au-dessus (unités du plan, comme le CSS). */
export const FRAME_TITLE_GAP = 4;
/** Plus petit côté qu'un geste peut donner. */
export const MIN_SIDE = 16;
const MAX_FONT = 512;
const MIN_FONT = 4;

const round = (n: number) => Math.round(n * 10) / 10;
const degrees = (radians: number) => (radians * 180) / Math.PI;
const normalize = (deg: number) => {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Object.is(a, -0) ? 0 : Math.round(a * 10) / 10;
};

/** L'objet relu depuis ce que l'on va écrire : ce que l'écran montre est ce qui part au cœur. */
function reread(raw: RawItem, from?: BoardObject): BoardObject {
  const object = readObject(raw);
  // i18n-ignore : erreur de programmation, jamais affichée.
  if (!object) throw new Error('objet du tableau illisible');
  // La clé affichée (provisoire ou reçue) suit l'objet tant que le cœur n'en a pas dit une autre.
  return from ? { ...object, z: from.z } : object;
}

/**
 * Objet neuf, sans clé `z` (le cœur le pose devant). `box` : le rectangle tiré à l'outil, ou un
 * point (le centre de l'objet, à sa taille par défaut ; le coin haut gauche pour un texte).
 */
export function newObject(
  kind: Placeable,
  at: Point | Rect,
  options: {
    shape?: string;
    hue?: DiagramHue | null;
    text?: string;
    id?: string;
    /** Taille d'un simple clic, à la place de celle du type (une forme de la bibliothèque). */
    size?: readonly [number, number];
  } = {},
): BoardObject {
  const id = options.id ?? crypto.randomUUID();
  const [w, h] = options.size ?? SIZES[kind];
  const drawn = 'x0' in at && at.x1 - at.x0 >= MIN_SIDE && at.y1 - at.y0 >= MIN_SIDE;
  const point = 'x0' in at ? { x: (at.x0 + at.x1) / 2, y: (at.y0 + at.y1) / 2 } : at;
  const width = round(drawn ? (at as Rect).x1 - (at as Rect).x0 : w);
  const height = round(drawn ? (at as Rect).y1 - (at as Rect).y0 : h);
  const x = round(drawn ? (at as Rect).x0 : kind === 'text' ? point.x : point.x - w / 2);
  const y = round(drawn ? (at as Rect).y0 : kind === 'text' ? point.y : point.y - h / 2);
  const text = options.text ?? '';
  if (kind === 'note')
    return reread({
      id,
      type: 'note',
      x,
      y,
      width,
      height,
      rotate: 0,
      hue: options.hue === undefined ? 'yellow' : options.hue,
      text,
      fontSize: 20,
      bold: false,
    });
  if (kind === 'shape')
    return reread({
      id,
      type: 'shape',
      shape: options.shape ?? 'rounded',
      x,
      y,
      width,
      height,
      rotate: 0,
      hue: options.hue === undefined ? 'blue' : options.hue,
      fill: true,
      text,
      bold: false,
    });
  if (kind === 'frame')
    return reread({
      id,
      type: 'frame',
      x,
      y,
      width,
      height,
      title: text,
      hue: options.hue ?? null,
    });
  return reread({
    id,
    type: 'text',
    x,
    y,
    width,
    text,
    fontSize: 24,
    font: 'inter',
    hue: options.hue ?? null,
    rotate: 0,
    bold: false,
  });
}

const safeRatio = (ratio: number) =>
  Number.isFinite(ratio) && ratio > 0 ? Math.min(20, Math.max(0.05, ratio)) : 1;

/** Image neuve : une pièce jointe (ADR 0020), placée par son centre. */
export function newImage(ref: string, ratio: number, centre: Point, id?: string): BoardObject {
  const safe = safeRatio(ratio);
  return reread({
    id: id ?? crypto.randomUUID(),
    type: 'image',
    ref,
    x: round(centre.x),
    y: round(centre.y),
    width: safe > 1.2 ? 340 : 480,
    ratio: safe,
    rotate: 0,
  });
}

/**
 * Décoration neuve (#701) : un motif intégré, centré sur un point, à la taille et au biais qu'il
 * prend dans un carnet. Sans clé `z` : le cœur la pose devant.
 */
export function newDecoration(
  decor: BuiltinType,
  motif: string,
  tone: Tone,
  centre: Point,
  id?: string,
): BoardObject {
  const width = DEFAULT_SIZE[decor];
  const height = round(width * ASPECT[decor]);
  return reread({
    id: id ?? crypto.randomUUID(),
    type: 'decoration',
    decor,
    motif,
    tone,
    x: round(centre.x - width / 2),
    y: round(centre.y - height / 2),
    width,
    height,
    rotate: TILT[decor],
  });
}

/**
 * Image de « Mes images » posée comme une décoration : un objet image ordinaire (sa pièce jointe
 * suit donc le tableau), plus petit et marqué `decor`, qui se dessine sans plaque derrière elle.
 */
export function newDecorImage(ref: string, ratio: number, centre: Point, id?: string): BoardObject {
  const safe = safeRatio(ratio);
  return reread({
    ...newImage(ref, safe, centre, id).raw,
    // Son plus grand côté à la taille d'une décoration : une image étroite ne tient pas l'écran.
    width: round(DEFAULT_SIZE.image / Math.max(1, safe)),
    decor: true,
  });
}

/** Hauteur d'un objet : celle qu'il porte, sinon celle que l'écran a mesurée (un texte). */
export const heightOf = (object: BoardObject, measured?: number | null) =>
  object.height ??
  measured ??
  // Pas monté : une hauteur crédible d'après son texte, plutôt qu'une seule ligne.
  estimatedTextHeight(object.text, object.width, fontSizeOf(object));

/** Centre de l'objet dans le plan (sa rotation tourne autour de lui). */
export const centreOf = (object: BoardObject, measured?: number | null): Point => ({
  x: object.x + object.width / 2,
  y: object.y + heightOf(object, measured) / 2,
});

/** Boîte de l'objet, rotation comprise, à sa hauteur mesurée. */
export function shownBox(object: BoardObject, measured?: number | null): Rect {
  return objectBox(
    object.height === null ? { ...object, height: heightOf(object, measured) } : object,
  );
}

/**
 * Ce qu'un objet occupe sur le plan : sa boîte (un texte à sa hauteur mesurée ou estimée), plus
 * le titre d'un cadre, posé au-dessus de son bord. Sert à savoir si une place est libre.
 */
export function occupiedBox(object: BoardObject, measured?: number | null): Rect {
  const box = reachBox(object, measured);
  if (object.kind !== 'frame' || !object.text) return box;
  return { ...box, y0: box.y0 - (fontSizeOf(object) * LINE_HEIGHT + FRAME_TITLE_GAP) };
}

/** Champs de position à écrire pour une boîte donnée par son centre. */
function placed(object: BoardObject, centre: Point, width: number, height: number): RawItem {
  // Une image est placée par son centre, le reste par son coin haut gauche (§ 3).
  if (object.kind === 'image')
    return { x: round(centre.x), y: round(centre.y), width: round(width) };
  const fields: RawItem = {
    x: round(centre.x - width / 2),
    y: round(centre.y - height / 2),
    width: round(width),
  };
  if (object.kind !== 'text') fields.height = round(height);
  return fields;
}

const canRotate = (kind: ObjectKind) => kind !== 'frame' && kind !== 'unknown';
/** Objets dont les proportions sont celles de leur dessin : leurs coins seuls se tirent. */
export const keepsRatio = (kind: ObjectKind) => kind === 'image' || kind === 'decoration';
const hasFont = (kind: ObjectKind) => kind === 'note' || kind === 'shape' || kind === 'text';

/**
 * Transformation d'une sélection (celle du lasso : déplacement, échelle unique, rotation autour
 * d'un centre) appliquée à un objet. La taille du texte suit l'échelle ; un cadre ne tourne pas
 * (le format ne lui donne pas de rotation), il suit seulement le déplacement de son centre.
 */
export function transformObject(
  object: BoardObject,
  t: Transform,
  measured?: number | null,
): BoardObject {
  const height = heightOf(object, measured);
  const centre = transformPoint(centreOf(object, measured), t);
  const raw: RawItem = {
    ...object.raw,
    ...placed(object, centre, object.width * t.scale, height * t.scale),
  };
  if (t.angle && canRotate(object.kind)) raw.rotate = normalize(object.rotate + degrees(t.angle));
  if (t.scale !== 1 && hasFont(object.kind))
    raw.fontSize = Math.min(MAX_FONT, Math.max(MIN_FONT, round(fontSizeOf(object) * t.scale)));
  return reread(raw, object);
}

/** Poignée d'un objet seul : le côté ou le coin tiré (-1, 0 ou 1 sur chaque axe de l'objet). */
export interface Handle {
  x: -1 | 0 | 1;
  y: -1 | 0 | 1;
}

/**
 * Redimensionne un objet seul par une poignée : le côté opposé ne bouge pas, dans le repère de
 * l'objet (sa rotation comprise). `dx`, `dy` : le déplacement du pointeur, dans le plan.
 * - post-it, forme, cadre : libre ; `keepRatio` garde les proportions ;
 * - image, décoration : proportions toujours gardées ;
 * - texte : les côtés changent la largeur (il grandit vers le bas), les coins l'échelle.
 */
export function resizeObject(
  object: BoardObject,
  handle: Handle,
  dx: number,
  dy: number,
  measured?: number | null,
  keepRatio = false,
): BoardObject {
  const angle = (object.rotate * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  // Déplacement du pointeur dans le repère de l'objet.
  const lx = dx * cos + dy * sin;
  const ly = -dx * sin + dy * cos;
  const height = heightOf(object, measured);
  let width = Math.max(MIN_SIDE, object.width + handle.x * lx);
  let tall = Math.max(MIN_SIDE, height + handle.y * ly);
  const text = object.kind === 'text';
  const scaled = keepsRatio(object.kind) || keepRatio || (text && handle.x !== 0 && handle.y !== 0);
  let scale = 1;
  if (text && !scaled) tall = height;
  else if (scaled) {
    // Le côté tiré le plus loin décide de l'échelle.
    const byWidth = handle.x !== 0 ? width / object.width : 0;
    const byHeight = handle.y !== 0 && height > 0 ? tall / height : 0;
    scale = Math.max(byWidth, byHeight) || 1;
    scale = Math.max(scale, MIN_SIDE / Math.max(1, Math.min(object.width, height)));
    width = object.width * scale;
    tall = height * scale;
  }
  // Le côté opposé reste en place : le centre glisse de la moitié de ce qui a été gagné.
  const sx = (handle.x * (width - object.width)) / 2;
  const sy = (handle.y * (tall - height)) / 2;
  const old = centreOf(object, measured);
  const centre = { x: old.x + sx * cos - sy * sin, y: old.y + sx * sin + sy * cos };
  const raw: RawItem = { ...object.raw, ...placed(object, centre, width, tall) };
  if (text && scaled && scale !== 1)
    raw.fontSize = Math.min(MAX_FONT, Math.max(MIN_FONT, round(fontSizeOf(object) * scale)));
  return reread(raw, object);
}

/** Ce que la barre de la sélection change d'un objet. */
export interface ObjectStyle {
  hue?: DiagramHue | null;
  fill?: boolean;
  bold?: boolean;
  fontSize?: number;
  font?: TextFont;
  /** Teinte d'une décoration : un jeton du thème, pas une teinte de diagramme. */
  tone?: Tone;
}

/** Ce qu'un type d'objet accepte de la barre : rien n'est écrit dans un champ qu'il n'a pas. */
export const STYLABLE: Record<ObjectKind, readonly (keyof ObjectStyle)[]> = {
  note: ['hue', 'bold', 'fontSize'],
  shape: ['hue', 'fill', 'bold', 'fontSize'],
  text: ['hue', 'bold', 'fontSize', 'font'],
  frame: ['hue'],
  image: [],
  decoration: ['tone'],
  unknown: [],
};

/** Applique un style à un objet ; les champs que son type n'a pas sont ignorés. */
export function restyleObject(object: BoardObject, style: ObjectStyle): BoardObject {
  const raw: RawItem = { ...object.raw };
  let changed = false;
  for (const key of STYLABLE[object.kind]) {
    const value = style[key];
    if (value === undefined || object.raw[key] === value) continue;
    raw[key] = value;
    changed = true;
  }
  // Le gras de l'objet entier remplace celui de ses mots : sinon il laisserait des trous.
  if (style.bold !== undefined && object.rich) {
    const rich = withoutBold(object.rich);
    if (!sameRich(rich, object.rich)) {
      setRich(raw, rich);
      changed = true;
    }
  }
  return changed ? reread(raw, object) : object;
}

/** Écrit la mise en forme d'un texte ; sans elle, le champ part. */
function setRich(raw: RawItem, rich: RichText | null) {
  const stored = writeRich(rich);
  if (stored) raw.rich = stored;
  else delete raw.rich;
}

/**
 * Le texte d'un objet (le titre d'un cadre), changé. `rich` : sa mise en forme (issue 703) ; sans
 * elle, celle d'avant est recalée. Une mise en forme que cette version ne lit pas reste
 * enregistrée tant qu'on n'en donne pas une autre ; une mise en forme périmée, dont une version
 * d'avant a remplacé tout le texte, part avec cette écriture (et ses liens, des rétroliens).
 */
export function retextObject(
  object: BoardObject,
  text: string,
  rich: RichText | null = object.rich && alignRich(object.rich, text),
): BoardObject {
  const restyled = object.kind !== 'frame' && !sameRich(rich, object.rich);
  if (object.text === text && !restyled) return object;
  const raw = { ...object.raw, [object.kind === 'frame' ? 'title' : 'text']: text };
  if (restyled || (!rich && isReadable(raw.rich))) setRich(raw, rich);
  return reread(raw, object);
}

/** L'objet porte-t-il un texte que l'on tape ? */
export const hasText = (kind: ObjectKind) =>
  kind === 'note' || kind === 'shape' || kind === 'text' || kind === 'frame';

/** Copie d'un objet, décalée, sous un nouvel identifiant et sans clé `z` (le cœur la pose devant). */
export function copyObject(object: BoardObject, offset: Point, id?: string): BoardObject {
  const { z: _z, ...raw } = object.raw;
  return reread({
    ...raw,
    id: id ?? crypto.randomUUID(),
    x: round((object.raw.x as number) + offset.x),
    y: round((object.raw.y as number) + offset.y),
  });
}

/** L'objet sans sa clé `z` : le cœur lui en donne une à la place demandée (`places`). */
export function unstacked(object: BoardObject, z: string): BoardObject {
  const { z: _z, ...raw } = object.raw;
  return { ...reread(raw), z };
}

export type Alignment = 'left' | 'centre' | 'right' | 'top' | 'middle' | 'bottom';

/** Déplacement qui aligne une boîte sur celle de la sélection entière. */
export function alignShift(box: Rect, all: Rect, how: Alignment): Point {
  switch (how) {
    case 'left':
      return { x: all.x0 - box.x0, y: 0 };
    case 'right':
      return { x: all.x1 - box.x1, y: 0 };
    case 'centre':
      return { x: (all.x0 + all.x1) / 2 - (box.x0 + box.x1) / 2, y: 0 };
    case 'top':
      return { x: 0, y: all.y0 - box.y0 };
    case 'bottom':
      return { x: 0, y: all.y1 - box.y1 };
    default:
      return { x: 0, y: (all.y0 + all.y1) / 2 - (box.y0 + box.y1) / 2 };
  }
}

/** Le point est-il dans l'objet, rotation comprise ? `reach` : marge autour, en unités. */
function contains(object: BoardObject, point: Point, measured: number | null, reach: number) {
  const centre = centreOf(object, measured);
  const angle = (-object.rotate * Math.PI) / 180;
  const dx = point.x - centre.x;
  const dy = point.y - centre.y;
  const x = Math.abs(dx * Math.cos(angle) - dy * Math.sin(angle));
  const y = Math.abs(dx * Math.sin(angle) + dy * Math.cos(angle));
  const halfWidth = object.width / 2;
  const halfHeight = heightOf(object, measured) / 2;
  if (x > halfWidth + reach || y > halfHeight + reach) return false;
  if (object.kind !== 'frame') return true;
  // Un cadre se prend par son bord (ou son titre, juste au-dessus) : son intérieur reste libre
  // pour encadrer ce qu'il contient.
  return x >= halfWidth - reach || y >= halfHeight - reach;
}

/**
 * Objet sous un point : celui du dessus d'abord (`objects` est dans l'ordre d'empilement).
 * `measure` rend la hauteur affichée d'un texte ; `reach`, la marge du toucher.
 */
export function objectAt(
  objects: readonly BoardObject[],
  point: Point,
  measure: (object: BoardObject) => number | null,
  reach: number,
): BoardObject | null {
  for (let n = objects.length - 1; n >= 0; n--) {
    const object = objects[n];
    const margin = object.kind === 'frame' ? Math.max(reach, 6) : reach;
    if (contains(object, point, measure(object), margin)) return object;
    // Titre d'un cadre, posé au-dessus de son bord.
    if (object.kind === 'frame' && object.text) {
      const title = fontSizeOf(object) * LINE_HEIGHT + FRAME_TITLE_GAP;
      if (
        point.x >= object.x &&
        point.x <= object.x + object.width &&
        point.y >= object.y - title &&
        point.y <= object.y
      )
        return object;
    }
  }
  return null;
}

/**
 * Objets pris par une boucle (lasso ou rectangle) : ceux dont le centre est dedans, comme dans
 * un carnet ; un cadre, seulement s'il y est en entier (sinon il viendrait avec tout ce que l'on
 * entoure en lui). Un objet inconnu n'est jamais pris : aucun outil ne le modifie (§ 3).
 */
export function objectsInLoop(
  objects: readonly BoardObject[],
  loop: readonly Point[],
  measure: (object: BoardObject) => number | null,
): string[] {
  if (loop.length < 3) return [];
  return objects
    .filter((object) => {
      if (object.kind === 'unknown') return false;
      const measured = measure(object);
      if (object.kind !== 'frame') return pointInPolygon(centreOf(object, measured), loop);
      const box = shownBox(object, measured);
      return [
        { x: box.x0, y: box.y0 },
        { x: box.x1, y: box.y0 },
        { x: box.x1, y: box.y1 },
        { x: box.x0, y: box.y1 },
      ].every((corner) => pointInPolygon(corner, loop));
    })
    .map((object) => object.id);
}

/**
 * Fusion à trois d'un texte en cours de frappe avec celui qu'un autre appareil vient d'envoyer
 * (§ 4 : le cœur fusionne les deux frappes dans un `Y.Text` ; l'écran ne doit ni perdre ce qui
 * est tapé, ni déplacer le curseur). `base` : le dernier texte connu du cœur ; `local` : ce qui
 * est tapé ; `remote` : ce que le cœur dit maintenant. Chaque côté est lu comme un seul
 * remplacement (préfixe et suffixe communs, comme le fait le cœur) :
 * - à deux endroits différents, les deux sont gardés ;
 * - au même endroit, ce qui est retiré d'un côté ou de l'autre l'est, et les deux ajouts sont
 *   gardés, celui d'ici d'abord : rien de ce qui a été tapé ne disparaît.
 */
export function mergeText(
  base: string,
  local: string,
  remote: string,
  cursor = local.length,
): { text: string; cursor: number } {
  if (remote === base || remote === local) return { text: local, cursor };
  if (local === base) return { text: remote, cursor: shifted(base, remote, cursor) };
  const mine = edit(base, local);
  const theirs = edit(base, remote);
  // Chacun son endroit : les deux remplacements s'appliquent, du plus loin au plus près.
  if (mine.end <= theirs.start || theirs.end <= mine.start) {
    const [first, second] = mine.start <= theirs.start ? [mine, theirs] : [theirs, mine];
    const text =
      base.slice(0, first.start) +
      first.insert +
      base.slice(first.end, second.start) +
      second.insert +
      base.slice(second.end);
    return { text, cursor: shifted(local, text, cursor) };
  }
  const start = Math.min(mine.start, theirs.start);
  const end = Math.max(mine.end, theirs.end);
  const text = base.slice(0, start) + mine.insert + theirs.insert + base.slice(end);
  return { text, cursor: shifted(local, text, cursor) };
}

/** Un texte changé, lu comme un seul remplacement : `[start, end[` de `from` devient `insert`. */
function edit(from: string, to: string) {
  let start = 0;
  const max = Math.min(from.length, to.length);
  while (start < max && from[start] === to[start]) start++;
  let tail = 0;
  while (tail < max - start && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  return { start, end: from.length - tail, insert: to.slice(start, to.length - tail) };
}

/** Place du curseur après un changement fait ailleurs : il reste devant le même caractère. */
function shifted(from: string, to: string, cursor: number): number {
  const change = edit(from, to);
  if (cursor <= change.start) return cursor;
  if (cursor >= change.end) return cursor + change.insert.length - (change.end - change.start);
  // Le curseur était dans ce qui a été remplacé : il se pose à la fin de ce qui le remplace.
  return change.start + change.insert.length;
}
