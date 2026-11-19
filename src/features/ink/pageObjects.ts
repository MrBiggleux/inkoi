import type { InkStroke } from '@/lib/types';
import { pointInPolygon, transformPoint, type Bounds, type Point, type Transform } from './lasso';

/**
 * Images et zones de texte des pages de carnet (#107) : posées sous l'encre (on écrit sur une
 * photo ou autour d'un texte), sélectionnées au lasso avec les tracés. Logique pure, testée
 * (`pageObjects.test.ts`), en unités de page comme les points.
 *
 * Une image est placée par son centre (comme les décorations), une zone de texte par son coin
 * haut gauche : elle grandit vers le bas quand on écrit. La hauteur d'un texte dépend de ses
 * retours à la ligne, mesurés par une fonction fournie (`Measure`) : le canevas à l'écran et à
 * l'export, une estimation dans les tests.
 */

/** Polices proposées pour les zones de texte d'un carnet (clés de `FONT_STACKS`). */
export const NOTEBOOK_FONTS = ['caveat', 'kalam', 'patrickHand', 'inter', 'serif'] as const;
export type NotebookFont = (typeof NOTEBOOK_FONTS)[number];
export const DEFAULT_FONT: NotebookFont = 'caveat';
export const notebookFont = (value: unknown): NotebookFont =>
  NOTEBOOK_FONTS.includes(value as NotebookFont) ? (value as NotebookFont) : DEFAULT_FONT;

export interface PageImage {
  id: string;
  /** Pièce jointe (photo réduite, ou SVG assaini). */
  ref: string;
  /** Centre, en unités de page. */
  x: number;
  y: number;
  width: number;
  /** Hauteur / largeur. */
  ratio: number;
  /** Rotation, en degrés. */
  rotate: number;
}

export interface TextBox {
  id: string;
  text: string;
  /** Coin haut gauche, en unités de page. */
  x: number;
  y: number;
  width: number;
  /** Taille des lettres, en unités de page. */
  size: number;
  color: string;
  rotate: number;
}

/** Largeur d'un texte dans une taille donnée (la police est celle du carnet). */
export type Measure = (text: string, size: number) => number;
/** Estimation sans canevas : une lettre manuscrite fait environ la moitié de sa hauteur. */
export const estimateWidth: Measure = (text, size) => text.length * size * 0.5;

export const LINE_HEIGHT = 1.3;
/** Tailles de texte des trois épaisseurs de la barre (fine, moyenne, épaisse). */
export const TEXT_SIZES = [28, 38, 54];
export const TEXT_WIDTH = 420;
/** Objets par page, au plus (le contenu reste léger). */
export const MAX_OBJECTS = 200;
const MAX_TEXT = 5000;

const finite = (n: unknown, fallback: number) =>
  typeof n === 'number' && Number.isFinite(n) ? n : fallback;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round = (n: number) => Math.round(n * 10) / 10;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const isId = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length < 200;
const normalize = (deg: number) => {
  const a = ((((deg + 180) % 360) + 360) % 360) - 180;
  return Object.is(a, -0) ? 0 : Math.round(a * 10) / 10;
};

/** Images lues (contenu d'une page) : entrées invalides retirées, valeurs bornées. */
export function readImages(value: unknown): PageImage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((v): v is Record<string, unknown> => record(v) && isId(v.id) && isId(v.ref))
    .slice(0, MAX_OBJECTS)
    .map((v) => ({
      id: v.id as string,
      ref: v.ref as string,
      x: clamp(finite(v.x, 500), -1000, 3000),
      y: clamp(finite(v.y, 500), -1000, 3000),
      width: clamp(finite(v.width, 400), 20, 2000),
      ratio: clamp(finite(v.ratio, 1), 0.05, 20),
      rotate: normalize(finite(v.rotate, 0)),
    }));
}

/** Zones de texte lues : texte borné, couleur d'encre (`#rrggbb`) ou celle par défaut. */
export function readTexts(value: unknown, defaultColor = 'currentColor'): TextBox[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (v): v is Record<string, unknown> => record(v) && isId(v.id) && typeof v.text === 'string',
    )
    .slice(0, MAX_OBJECTS)
    .map((v) => ({
      id: v.id as string,
      text: (v.text as string).slice(0, MAX_TEXT),
      x: clamp(finite(v.x, 100), -1000, 3000),
      y: clamp(finite(v.y, 100), -1000, 3000),
      width: clamp(finite(v.width, TEXT_WIDTH), 40, 2000),
      size: clamp(finite(v.size, TEXT_SIZES[0]), 8, 200),
      color:
        typeof v.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(v.color) ? v.color : defaultColor,
      rotate: normalize(finite(v.rotate, 0)),
    }));
}

/**
 * Lignes d'un texte dans une largeur : paragraphes gardés, mots portés à la ligne suivante, mot
 * trop long coupé. Un paragraphe vide reste une ligne vide.
 */
export function wrapLines(text: string, width: number, size: number, measure: Measure): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/(?<=\s)/)) {
      const candidate = line + word;
      if (!line || measure(candidate.trimEnd(), size) <= width) {
        line = candidate;
        continue;
      }
      lines.push(line.trimEnd());
      line = word;
    }
    // Mot plus large que la zone : coupé à la lettre.
    while (line.length > 1 && measure(line.trimEnd(), size) > width) {
      let cut = line.length - 1;
      while (cut > 1 && measure(line.slice(0, cut), size) > width) cut--;
      lines.push(line.slice(0, cut));
      line = line.slice(cut);
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

export const textHeight = (box: TextBox, measure: Measure) =>
  wrapLines(box.text, box.width, box.size, measure).length * box.size * LINE_HEIGHT;

/** Cadre d'un objet : centre, taille et rotation (en degrés). */
interface Frame {
  cx: number;
  cy: number;
  width: number;
  height: number;
  rotate: number;
}

const imageFrame = (image: PageImage): Frame => ({
  cx: image.x,
  cy: image.y,
  width: image.width,
  height: image.width * image.ratio,
  rotate: image.rotate,
});

function textFrame(box: TextBox, measure: Measure): Frame {
  const height = textHeight(box, measure);
  return {
    cx: box.x + box.width / 2,
    cy: box.y + height / 2,
    width: box.width,
    height,
    rotate: box.rotate,
  };
}

/** Rectangle droit qui englobe un cadre tourné. */
function frameBounds(f: Frame): Bounds {
  const a = (f.rotate * Math.PI) / 180;
  const w = Math.abs(f.width * Math.cos(a)) + Math.abs(f.height * Math.sin(a));
  const h = Math.abs(f.width * Math.sin(a)) + Math.abs(f.height * Math.cos(a));
  return { x: f.cx - w / 2, y: f.cy - h / 2, width: w, height: h };
}

/** Point dans un cadre tourné. */
function frameContains(f: Frame, p: Point): boolean {
  const a = (-f.rotate * Math.PI) / 180;
  const dx = p.x - f.cx;
  const dy = p.y - f.cy;
  const x = dx * Math.cos(a) - dy * Math.sin(a);
  const y = dx * Math.sin(a) + dy * Math.cos(a);
  return Math.abs(x) <= f.width / 2 && Math.abs(y) <= f.height / 2;
}

/** Réunion de deux rectangles (`null` : aucun). */
export function unionBounds(a: Bounds | null, b: Bounds | null): Bounds | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

export interface PageObjects {
  images: readonly PageImage[];
  texts: readonly TextBox[];
}

/** Rectangle qui englobe les objets choisis ; `null` sans objet choisi. */
export function objectsBounds(
  { images, texts }: PageObjects,
  ids: ReadonlySet<string>,
  measure: Measure,
): Bounds | null {
  let bounds: Bounds | null = null;
  for (const image of images)
    if (ids.has(image.id)) bounds = unionBounds(bounds, frameBounds(imageFrame(image)));
  for (const box of texts)
    if (ids.has(box.id)) bounds = unionBounds(bounds, frameBounds(textFrame(box, measure)));
  return bounds;
}

/** Objets pris au lasso : ceux dont le centre est dans la boucle. */
export function objectsInLasso(
  { images, texts }: PageObjects,
  lasso: readonly Point[],
  measure: Measure,
): string[] {
  if (lasso.length < 3) return [];
  const inside = (f: Frame) => pointInPolygon({ x: f.cx, y: f.cy }, lasso);
  return [
    ...images.filter((i) => inside(imageFrame(i))).map((i) => i.id),
    ...texts.filter((t) => inside(textFrame(t, measure))).map((t) => t.id),
  ];
}

/** Objet sous un point (un toucher au lasso) : le texte avant l'image, le dernier posé d'abord. */
export function objectAt(
  { images, texts }: PageObjects,
  point: Point,
  measure: Measure,
): string | null {
  const text = [...texts].reverse().find((t) => frameContains(textFrame(t, measure), point));
  if (text) return text.id;
  return [...images].reverse().find((i) => frameContains(imageFrame(i), point))?.id ?? null;
}

const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Applique une transformation du lasso aux images choisies (centre, largeur, rotation). */
export function transformImages(
  images: readonly PageImage[],
  ids: ReadonlySet<string>,
  t: Transform,
): PageImage[] {
  return images.map((image) => {
    if (!ids.has(image.id)) return image;
    const c = transformPoint({ x: image.x, y: image.y }, t);
    return {
      ...image,
      x: round(c.x),
      y: round(c.y),
      width: clamp(round(image.width * t.scale), 20, 2000),
      rotate: normalize(image.rotate + degrees(t.angle)),
    };
  });
}

/** Applique une transformation du lasso aux zones de texte : les lettres suivent l'échelle. */
export function transformTexts(
  texts: readonly TextBox[],
  ids: ReadonlySet<string>,
  t: Transform,
  measure: Measure,
): TextBox[] {
  return texts.map((box) => {
    if (!ids.has(box.id)) return box;
    const f = textFrame(box, measure);
    const c = transformPoint({ x: f.cx, y: f.cy }, t);
    const width = clamp(round(box.width * t.scale), 40, 2000);
    const height = f.height * t.scale;
    return {
      ...box,
      x: round(c.x - width / 2),
      y: round(c.y - height / 2),
      width,
      size: clamp(round(box.size * t.scale), 8, 200),
      rotate: normalize(box.rotate + degrees(t.angle)),
    };
  });
}

/** Encre ou taille des zones de texte choisies (`size` : épaisseur de la barre, 0 à 2). */
export function restyleTexts(
  texts: readonly TextBox[],
  ids: ReadonlySet<string>,
  style: { color?: string; size?: number },
): TextBox[] {
  return texts.map((box) =>
    ids.has(box.id)
      ? {
          ...box,
          color: style.color ?? box.color,
          size: style.size === undefined ? box.size : TEXT_SIZES[style.size],
        }
      : box,
  );
}

/** Copies d'objets choisis (images ou textes), avec de nouveaux identifiants, décalées. */
export function copyObjects<T extends { id: string; x: number; y: number }>(
  list: readonly T[],
  ids: ReadonlySet<string>,
  offset: Point = { x: 0, y: 0 },
  newId: () => string = () => crypto.randomUUID(),
): T[] {
  return list
    .filter((o) => ids.has(o.id))
    .map((o) => ({ ...o, id: newId(), x: round(o.x + offset.x), y: round(o.y + offset.y) }));
}

export const removeObjects = <T extends { id: string }>(
  list: readonly T[],
  ids: ReadonlySet<string>,
) => list.filter((o) => !ids.has(o.id));

/** Contenu d'une page que le lasso sélectionne : tracés, images, textes. */
export interface Selectable {
  strokes: InkStroke[];
  images: PageImage[];
  texts: TextBox[];
}

/** Nouvelle image au centre `at`, d'une largeur raisonnable selon son format. */
export function createImage(
  ref: string,
  ratio: number,
  at: Point,
  id: string = crypto.randomUUID(),
): PageImage {
  const width = ratio > 1.2 ? 340 : 480;
  return {
    id,
    ref,
    x: round(at.x),
    y: round(at.y),
    width,
    ratio: clamp(ratio, 0.05, 20),
    rotate: 0,
  };
}

/** Nouvelle zone de texte, vide, au coin `at`. */
export function createText(
  at: Point,
  color: string,
  size: number,
  id: string = crypto.randomUUID(),
): TextBox {
  return {
    id,
    text: '',
    x: round(at.x),
    y: round(at.y),
    width: TEXT_WIDTH,
    size,
    color,
    rotate: 0,
  };
}
