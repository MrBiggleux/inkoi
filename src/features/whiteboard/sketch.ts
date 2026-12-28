import { union, type Rect } from './geometry';
import {
  fontSizeOf,
  readConnector,
  readObject,
  readStroke,
  type BoardObject,
  type RawItem,
} from './model';
import { HUES, occupiedBox } from './objects';

/*
 * Esquisse d'un tableau blanc pour un aperçu de quelques dizaines de pixels (catalogue des
 * modèles, lot W1.8) : des boîtes et des traits, tirés du contenu lui-même, sans mesurer de texte
 * ni charger de police. Ce n'est pas la chaîne des exports (`scene.ts`) : elle met les textes en
 * page à la lettre près, attend les polices, et dessine aux couleurs d'impression sur une feuille
 * blanche ; un aperçu, lui, suit le thème, et aucun texte ne s'y lit à cette taille.
 *
 * Borné : au-delà de `MAX_OBJECTS` objets et de `MAX_STROKES` tracés, le reste n'est pas dessiné
 * (un modèle personnel peut être un tableau de vingt mille tracés), mais compte dans les bornes.
 */

const MAX_OBJECTS = 400;
const MAX_STROKES = 200;
/** Points gardés d'un tracé : assez pour sa silhouette. */
const STROKE_POINTS = 16;
/** Largeur d'une lettre, en part de la taille du texte : une barre à la place des mots. */
const LETTER = 0.55;
/** Marge intérieure d'un post-it (`whiteboard.css`). */
const NOTE_PAD = 12;

export interface SketchBox {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BoardSketch {
  /** Ce que l'esquisse couvre : le `viewBox` de son SVG. */
  box: SketchBox;
  frames: SketchBox[];
  /** Post-its, formes et images : leur boîte, leur teinte du thème, et de quoi tourner. */
  blocks: (SketchBox & { kind: 'note' | 'shape' | 'image'; hue: string | null; rotate: number })[];
  /** Barres à la place des textes : titres de cadres, textes libres, texte des post-its. */
  bars: SketchBox[];
  /** Tracés et connecteurs, en points d'une ligne brisée (`points` d'un `polyline`). */
  lines: { points: string; width: number; soft: boolean }[];
}

const round = (n: number) => Math.round(n * 10) / 10;

/** Barre d'un texte : sa première ligne, à la longueur de ses lettres, bornée à sa boîte. */
function bar(text: string, x: number, y: number, max: number, size: number): SketchBox | null {
  const first = text.split('\n', 1)[0].trim();
  if (!first || max <= 0) return null;
  return {
    x: round(x),
    y: round(y + size * 0.3),
    width: round(Math.min(max, first.length * size * LETTER)),
    height: round(size * 0.7),
  };
}

const known = (hue: string | null) =>
  hue && (HUES as readonly string[]).includes(hue) ? hue : null;

/** L'esquisse d'un contenu de tableau (forme d'échange) ; `null` s'il n'y a rien à dessiner. */
export function boardSketch(content: unknown): BoardSketch | null {
  const items = (content as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return null;
  const sketch: Omit<BoardSketch, 'box'> = { frames: [], blocks: [], bars: [], lines: [] };
  let bounds: Rect | null = null;
  let objects = 0;
  let strokes = 0;
  const push = (text: SketchBox | null) => text && sketch.bars.push(text);
  const draw = (object: BoardObject) => {
    const size = fontSizeOf(object);
    const height = object.height ?? size;
    const box = { x: object.x, y: object.y, width: object.width, height };
    if (object.kind === 'frame') {
      sketch.frames.push(box);
      // Le titre, au-dessus du bord.
      push(bar(object.text, object.x, object.y - size * 1.6, object.width, size));
    } else if (object.kind === 'text')
      push(bar(object.text, object.x, object.y, object.width, size));
    else if (object.kind === 'note' || object.kind === 'shape' || object.kind === 'image') {
      sketch.blocks.push({
        ...box,
        kind: object.kind,
        hue: known(object.hue),
        rotate: object.rotate,
      });
      if (object.kind === 'note' && !object.rotate)
        push(
          bar(
            object.text,
            object.x + NOTE_PAD,
            object.y + NOTE_PAD,
            object.width - NOTE_PAD * 2,
            size,
          ),
        );
    }
  };
  for (const item of items) {
    const stroke = readStroke(item);
    if (stroke) {
      bounds = union(bounds, stroke.box);
      if (strokes++ >= MAX_STROKES) continue;
      const step = Math.max(1, Math.ceil(stroke.points.length / STROKE_POINTS));
      const kept = stroke.points.filter(
        (_, index) => index % step === 0 || index === stroke.points.length - 1,
      );
      sketch.lines.push({
        points: kept.map((p) => `${round(p.x)},${round(p.y)}`).join(' '),
        width: stroke.size,
        soft: stroke.tool === 'highlighter',
      });
      continue;
    }
    const connector = readConnector(item);
    if (connector) {
      const { point: from } = connector.from;
      const { point: to } = connector.to;
      if (from && to && objects++ < MAX_OBJECTS)
        sketch.lines.push({
          points: `${round(from.x)},${round(from.y)} ${round(to.x)},${round(to.y)}`,
          width: 2,
          soft: false,
        });
      continue;
    }
    const object = readObject(item as RawItem);
    if (!object || object.kind === 'unknown') continue;
    bounds = union(bounds, occupiedBox(object));
    if (objects++ < MAX_OBJECTS) draw(object);
  }
  if (!bounds) return null;
  // Une marge autour : un trait posé au bord n'est pas rogné.
  const margin = Math.max(bounds.x1 - bounds.x0, bounds.y1 - bounds.y0) * 0.04 + 4;
  return {
    ...sketch,
    box: {
      x: round(bounds.x0 - margin),
      y: round(bounds.y0 - margin),
      width: round(bounds.x1 - bounds.x0 + margin * 2),
      height: round(bounds.y1 - bounds.y0 + margin * 2),
    },
  };
}
