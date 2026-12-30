import type { Anchor, Link } from '@/features/diagram/edgeGeometry';
import { linkPath } from '@/features/diagram/edgeGeometry';
import { compartments, shapeDef } from '@/features/diagram/library';
import { shapeGeometry } from '@/features/diagram/shapes';
import { paintOrder } from '@/features/ink/strokes';
import { printTint, WHITEBOARD_PRINT } from '@/features/theme/contentColors';
import { FONT_STACKS, type FontStack } from '@/features/theme/tokens';
import type { InkStroke } from '@/lib/types';
import { connectorAnchors, linkPolyline, shownLabel } from './connectors';
import { union, type Rect } from './geometry';
import { pace } from './pace';
import {
  CHECK_MARK,
  CHECK_SIZE,
  lineNumbers,
  listIndent,
  richCompartments,
  type RichText,
} from './richText';
import {
  byStack,
  fontSizeOf,
  LINE_HEIGHT,
  objectBox,
  readBackground,
  readingOrder,
  readItems,
  type Background,
  type BoardConnector,
  type BoardObject,
  type BoardStroke,
  type ConnectorEnd,
} from './model';

/*
 * Un morceau de tableau blanc décrit pour être dessiné hors de l'écran (ADR 0023 § 2 et § 8, lot
 * W1.5) : tableau entier, un cadre ou la sélection. C'est la seule description d'où sortent les
 * trois exports (SVG `sceneSvg.ts`, PNG `scenePaint.ts`, PDF par le SVG) et l'impression, et
 * l'aperçu d'un cadre dans un document (lot W1.7, `export/whiteboardFrame.ts`).
 *
 * Ce qui est partagé avec l'écran : la lecture des objets (`model.ts`), l'ordre d'empilement
 * (`byStack`), l'encre (`strokeOutline` des carnets, par `inkPath`), les contours des formes
 * (`shapeGeometry` des diagrammes), le tracé et les accroches des connecteurs (`linkPath`,
 * `connectorAnchors`, `shownLabel`), les compartiments (`compartments`). Ce qui ne peut pas
 * l'être, et pourquoi : à l'écran, les objets sont des éléments HTML que le navigateur met en page
 * (CSS de `whiteboard.css`). Un `foreignObject` ne se lit pas hors d'un navigateur, et rend le
 * canevas illisible dans WebKit : ici, la mise en page du CSS est refaite (`layoutObject`), avec
 * de vrais textes coupés aux mêmes endroits que l'écran, mesurés dans la même police (`TextMeasure`,
 * un canevas dans l'application). Chaque règle du CSS reprise ici le cite.
 *
 * Couleurs : celles d'impression (`WHITEBOARD_PRINT`), sur une feuille blanche, quel que soit le
 * thème à l'écran. Formes : tout le reste du thème (arrondis, épaisseur des bords, police de
 * l'interface) est lu au moment de l'export (`SceneLook`), pour que l'image ressemble à l'écran.
 *
 * Empilement, comme à l'écran (« Constats du lot W1.3 ») : le fond, puis les objets et les
 * connecteurs par clé `z`, puis l'encre par-dessus, surligneur dessous.
 */

/* ── Description ─────────────────────────────────────────────────────── */

/** Matrice affine `[a, b, c, d, e, f]`, celle de SVG et de `CanvasRenderingContext2D.transform`. */
export type Matrix = readonly [number, number, number, number, number, number];

export interface FontSpec {
  /** Pile de polices CSS, telle qu'à l'écran. */
  family: string;
  size: number;
  weight: 400 | 600 | 700;
  italic?: boolean;
}

/** Morceau d'une ligne d'un texte riche (issue 703), dans sa police à lui. */
export interface TextSpan {
  text: string;
  font: FontSpec;
  width: number;
  /** Largeur de ses espaces de tête (le PDF les retire, et le place donc après elles). */
  lead?: number;
  strike?: boolean;
  /** Lien : souligné, de la couleur du texte (le contraste est celui du texte). */
  underline?: boolean;
}

/** Une ligne de texte : `y` est sa ligne de base ; `x` son début ou son milieu (`anchor`). */
export interface TextLine {
  text: string;
  x: number;
  y: number;
  /** Largeur mesurée (soulignement, points de suspension). */
  width: number;
  /** Morceaux de styles différents, bout à bout, à la place de `text` ; absents : un seul style. */
  spans?: TextSpan[];
}

export type SceneOp =
  | {
      type: 'path';
      d: string;
      fill?: string;
      fillOpacity?: number;
      stroke?: string;
      width?: number;
      dash?: readonly number[];
      /** Bouts et angles arrondis (pointillés fins d'un connecteur dont un bout a disparu). */
      round?: boolean;
    }
  | {
      type: 'text';
      lines: TextLine[];
      font: FontSpec;
      fill: string;
      anchor: 'start' | 'middle';
      underline?: boolean;
      /** Détourage de la couleur du fond, sous le texte (étiquette d'un connecteur). */
      halo?: string;
    }
  | {
      type: 'image';
      /** L'objet image : pour compter une image manquante une fois. Jamais écrit dans un fichier. */
      id: string;
      /** Pièce jointe (ADR 0020) ; ses données sont lues par l'export, jamais écrites ici. */
      ref: string;
      x: number;
      y: number;
      width: number;
      height: number;
      /** Posée comme une décoration : telle quelle, transparence comprise (`decorRefs`). */
      bare?: boolean;
    }
  | {
      type: 'art';
      /** Dessin d'une décoration, étiré à `width` × `height`. */
      art: SceneArt;
      x: number;
      y: number;
      width: number;
      height: number;
    }
  | {
      type: 'icon';
      /** Tracés d'un pictogramme lucide, dans un carré de 24, dessinés au trait de 1,5. */
      paths: readonly string[];
      x: number;
      y: number;
      size: number;
      color: string;
    }
  | {
      type: 'ink';
      stroke: InkStroke;
      color: string;
      opacity: number;
    }
  | {
      type: 'pattern';
      kind: Exclude<Background, 'none'>;
      rect: Rect;
      color: string;
    }
  | {
      type: 'group';
      matrix?: Matrix;
      /** Découpe, dans le repère du groupe : rectangle, coins arrondis de `radius`. */
      clip?: { x: number; y: number; width: number; height: number; radius: number };
      ops: SceneOp[];
    };

/** Dessin d'un motif intégré, aux couleurs d'impression, dans son propre repère (0, 0, …). */
export interface SceneArt {
  width: number;
  height: number;
  /** Définitions SVG (découpe et motif d'une washi tape), à n'écrire qu'une fois par fichier. */
  defs: string;
  body: string;
}

/** Un morceau de tableau prêt à dessiner, en unités du plan (une unité : un pixel CSS à 100 %). */
export interface Scene {
  /** Ce qui sort : rectangle du plan, marges comprises. */
  rect: Rect;
  /** Couleur de la feuille. */
  paper: string;
  ops: SceneOp[];
  /** Pièces jointes des images à lire. */
  refs: Set<string>;
  /** Celles des images posées comme des décorations : lues sans rien aplatir. */
  decorRefs: Set<string>;
  /** Rien à dessiner (tableau vide, sélection vide) : une feuille blanche à sa place. */
  empty: boolean;
}

/** Mesure d'un texte dans une police ; un canevas dans l'application, une estimation sinon. */
export interface TextMeasure {
  width(text: string, font: FontSpec): number;
  /** Hauteur au-dessus et au-dessous de la ligne de base, de la première police de la pile. */
  ascent(font: FontSpec): number;
  descent(font: FontSpec): number;
}

/**
 * Le thème au moment de l'export, pour les formes et la police (pas les couleurs) : ce que le CSS
 * de l'écran lit dans ses jetons (`--radius`, `--radius-sm`, `--border-width`, `--font-ui`,
 * `rem`). Valeurs du thème par défaut tant qu'on ne les lit pas (essais).
 */
export interface SceneLook {
  radius: number;
  radiusSm: number;
  borderWidth: number;
  /** Police des objets sans police à eux (post-its, formes, cadres, étiquettes). */
  family: string;
  /** Taille d'un `rem`, en pixels (étiquette d'un connecteur : 0,75 rem). */
  rem: number;
}

export const DEFAULT_LOOK: SceneLook = {
  radius: 8,
  radiusSm: 5,
  borderWidth: 1,
  family: FONT_STACKS.inter,
  rem: 16,
};

/** Estimation sans canevas (essais) : une lettre à la moitié de sa taille, ligne d'Inter. */
export const ESTIMATE: TextMeasure = {
  width: (text, font) => [...text].length * font.size * 0.5 * (font.weight >= 600 ? 1.05 : 1),
  ascent: (font) => font.size * 0.97,
  descent: (font) => font.size * 0.24,
};

/* ── Lecture du tableau ──────────────────────────────────────────────── */

/** Le tableau entier, lu de son contenu complet (`fullPage`) : toutes ses régions. */
export interface Board {
  background: Background;
  strokes: BoardStroke[];
  objects: BoardObject[];
  connectors: BoardConnector[];
  byId: Map<string, BoardObject>;
  /**
   * Objets qu'un bout de connecteur vise, que le tableau a toujours, et qui ne sont pas dans ce
   * contenu : l'aperçu d'un cadre ne lit que ses régions (lot W1.7, `export/whiteboardFrame.ts`).
   * Leur bout va au dernier point connu sans passer pour disparu, comme dans la vue devant un
   * objet qu'elle n'a pas lu. Absent : le contenu est entier, un objet absent a disparu.
   */
  away?: ReadonlySet<string>;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Le tableau d'un contenu complet. Un contenu illisible donne un tableau vide : l'export sort une
 * feuille blanche, jamais une erreur. La page légère (`regions` sans les objets des régions) ne
 * doit jamais arriver ici : l'export lit la page entière (`fullPage`).
 */
export function readBoard(content: unknown): Board {
  const record = isRecord(content) ? content : {};
  const items = Array.isArray(record.items) ? record.items : [];
  const { strokes, objects, connectors } = readItems(items);
  return {
    background: readBackground(record.background),
    strokes,
    objects,
    connectors,
    byId: new Map(objects.map((object) => [object.id, object])),
  };
}

/** Cadres d'un tableau dans l'ordre du plan (onglet Infos) : l'ordre des pages d'un PDF. */
export const boardFrames = (board: Board): BoardObject[] =>
  readingOrder(board.objects.filter((object) => object.kind === 'frame'));

/* ── Ce qui s'exporte ────────────────────────────────────────────────── */

export type SceneScope =
  { kind: 'board' } | { kind: 'frame'; id: string } | { kind: 'selection'; ids: readonly string[] };

/** Marge autour du tableau entier et d'une sélection, comme un diagramme exporté. */
export const PADDING = 24;
/** Taille d'une feuille vide (tableau vide, cadre disparu) : celle d'un diagramme vide, doublée. */
const EMPTY = { width: 400, height: 200 };

/* ── Mise en page des textes (le CSS de l'écran) ──────────────────────── */

/** Graphèmes d'un texte : une coupure ne sépare jamais un émoji de ses compléments. */
const graphemes = (() => {
  const segmenter =
    typeof Intl !== 'undefined' && 'Segmenter' in Intl
      ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
      : null;
  return (text: string): string[] =>
    segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
})();

/** Émojis et idéogrammes : le navigateur peut couper avant et après chacun (classe ID d'Unicode). */
const IDEOGRAPHIC =
  /\p{Extended_Pictographic}|\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}/u;

/**
 * Morceaux d'un paragraphe entre deux occasions de coupure : après une espace ou un trait
 * d'union, et avant comme après un émoji ou un idéogramme (« 🎉🎉🎉 » se coupe entre deux).
 */
function pieces(paragraph: string): string[] {
  const out: string[] = [];
  for (const chunk of paragraph.split(/(?<=\s)|(?<=[-‐](?=\S))/u)) {
    if (!chunk) continue;
    if (!IDEOGRAPHIC.test(chunk)) {
      out.push(chunk);
      continue;
    }
    let piece = '';
    for (const mark of graphemes(chunk)) {
      if (!IDEOGRAPHIC.test(mark)) {
        piece += mark;
        continue;
      }
      if (piece) out.push(piece);
      out.push(mark);
      piece = '';
    }
    if (piece) out.push(piece);
  }
  return out;
}

/**
 * Coupe un paragraphe en lignes d'une largeur, comme `white-space: pre-wrap` et
 * `overflow-wrap: anywhere` (`whiteboard.css`, `.wb-object`) : coupure après une espace ou un trait
 * d'union, espaces de fin qui dépassent sans compter, mot trop long coupé entre deux graphèmes.
 * `measure` donne la largeur d'un morceau du paragraphe, quels que soient ses styles. Rend le
 * début et la fin de chaque ligne, sans ses espaces de fin.
 */
function foldParagraph(
  paragraph: string,
  width: number,
  measure: (from: number, to: number) => number,
): [number, number][] {
  const trimmed = (from: number, to: number) => from + paragraph.slice(from, to).trimEnd().length;
  // Les moteurs mettent en page au 1/64 de pixel : une ligne qui dépasse d'autant tient encore.
  // Essayé sur 175 textes tirés au hasard : Chromium les coupe tous comme ici ; WebKit en coupe un
  // autrement (il laisse dépasser une ligne de 1/8 de pixel dans une forme). Une tolérance plus
  // large en fait diverger d'autres, dans les deux moteurs.
  const fits = (from: number, to: number) => measure(from, trimmed(from, to)) <= width + 1 / 64;
  const lines: [number, number][] = [];
  const push = (from: number, to: number) => lines.push([from, trimmed(from, to)]);
  let start = 0;
  let end = 0;
  for (const piece of pieces(paragraph)) {
    const next = end + piece.length;
    if (start !== end && !fits(start, next)) {
      push(start, end);
      start = end;
    }
    end = next;
    if (fits(start, end)) continue;
    // Trop long seul : coupé entre deux graphèmes, au plus loin qui tienne.
    const marks = graphemes(paragraph.slice(start, end));
    while (marks.length > 1 && !fits(start, end)) {
      let cut = marks.length - 1;
      let to = end - marks[cut].length;
      while (cut > 1 && !fits(start, to)) to -= marks[--cut].length;
      push(start, to);
      marks.splice(0, cut);
      start = to;
    }
  }
  push(start, end);
  return lines;
}

/**
 * Lignes d'un texte d'un seul style dans une largeur : paragraphes gardés (un paragraphe vide est
 * une ligne vide), chacun coupé comme à l'écran (`foldParagraph`). C'est `wrapLines` des carnets,
 * qui coupe ainsi un émoji en deux au milieu d'un mot trop long et ignore les traits d'union.
 */
export function wrapText(
  text: string,
  width: number,
  font: FontSpec,
  measure: TextMeasure,
): string[] {
  return text
    .split('\n')
    .flatMap((paragraph) =>
      foldParagraph(paragraph, width, (from, to) =>
        measure.width(paragraph.slice(from, to), font),
      ).map(([from, to]) => paragraph.slice(from, to)),
    );
}

/** Une ligne mise en page, avant d'être posée. */
interface WrappedLine {
  text: string;
  width: number;
  spans?: TextSpan[];
  /** Ligne d'une liste : son retrait, et ce qui la marque sur sa première ligne. */
  indent?: number;
  marker?: string | { checked: boolean };
}

interface WrappedText {
  lines: WrappedLine[];
  /** Largeur du plus long paragraphe sans coupure (`max-content`) ; mesurée si on la demande. */
  natural: () => number;
}

/**
 * Le texte d'un objet, ou d'un de ses compartiments, coupé dans une largeur. Un texte riche garde
 * les mêmes coupures : elles suivent le paragraphe entier, chaque morceau mesuré dans sa police.
 * Les listes ont le retrait du CSS (`.wb-line`, `listIndent`).
 */
function wrapContent(
  text: string,
  rich: RichText | null,
  width: number,
  font: FontSpec,
  measure: TextMeasure,
): WrappedText {
  if (!rich)
    return {
      lines: wrapText(text, width, font, measure).map((line) => ({
        text: line,
        width: measure.width(line, font),
      })),
      natural: () => Math.max(...text.split('\n').map((line) => measure.width(line, font))),
    };
  const numbers = lineNumbers(rich);
  const lines: WrappedLine[] = [];
  let natural = 0;
  rich.forEach((line, n) => {
    const paragraph = line.runs.map((run) => run.text).join('');
    let at = 0;
    const runs = line.runs.map((run) => {
      const weight = run.bold === undefined ? font.weight : run.bold ? 700 : 400;
      const from = at;
      at += run.text.length;
      return {
        from,
        to: at,
        font: { ...font, weight, ...(run.italic && { italic: true }) } as FontSpec,
        strike: run.strike,
        underline: !!run.link,
      };
    });
    const cut = (from: number, to: number): TextSpan[] =>
      runs
        .filter((run) => run.from < to && run.to > from)
        .map((run) => {
          const part = paragraph.slice(Math.max(from, run.from), Math.min(to, run.to));
          return {
            text: part,
            font: run.font,
            width: measure.width(part, run.font),
            ...(/^\s/.test(part) && {
              lead: measure.width(/^\s+/.exec(part)![0], run.font),
            }),
            ...(run.strike && { strike: true }),
            ...(run.underline && { underline: true }),
          };
        });
    const total = (spans: readonly TextSpan[]) => spans.reduce((sum, s) => sum + s.width, 0);
    const indent = line.list ? listIndent(numbers[n]) * font.size : 0;
    natural = Math.max(natural, indent + total(cut(0, paragraph.length)));
    foldParagraph(paragraph, Math.max(0, width - indent), (from, to) =>
      total(cut(from, to)),
    ).forEach(([from, to], row) => {
      const spans = cut(from, to);
      lines.push({
        text: paragraph.slice(from, to),
        width: total(spans),
        spans,
        ...(line.list && { indent }),
        ...(line.list &&
          !row && {
            marker:
              line.list === 'check'
                ? { checked: !!line.checked }
                : line.list === 'number'
                  ? `${numbers[n]}.`
                  : '•',
          }),
      });
    });
  });
  return { lines, natural: () => natural };
}

/** Ligne de base d'une ligne dont la boîte commence à `top` (demi-interlignage du CSS). */
const baseline = (top: number, font: FontSpec, measure: TextMeasure) => {
  const ascent = measure.ascent(font);
  const glyphs = ascent + measure.descent(font);
  return top + (font.size * LINE_HEIGHT - glyphs) / 2 + ascent;
};

/** Traits d'un morceau de texte riche (lien souligné, texte barré), pour le SVG et le canevas. */
export function spanRules(span: TextSpan, x: number, y: number) {
  const { size } = span.font;
  const height = Math.max(1, size / 16);
  return [
    ...(span.underline ? [{ x, y: y + size * 0.1, height }] : []),
    ...(span.strike ? [{ x, y: y - size * 0.27 - height / 2, height }] : []),
  ];
}

/** Bloc de lignes : de haut en bas depuis `top`, chacune alignée sur `x` (début ou milieu). */
function block(
  lines: string[],
  x: number,
  top: number,
  font: FontSpec,
  measure: TextMeasure,
): TextLine[] {
  const step = font.size * LINE_HEIGHT;
  return lines.map((text, n) => ({
    text,
    x,
    y: baseline(top + n * step, font, measure),
    width: measure.width(text, font),
  }));
}

/** Où et comment poser un texte mis en page. */
interface TextPlace {
  /** Bloc où il est coupé : son bord gauche, sa largeur, le haut de sa première ligne. */
  x: number;
  width: number;
  top: number;
  font: FontSpec;
  fill: string;
  anchor: 'start' | 'middle';
  underline?: boolean;
}

/**
 * Dessin d'un texte mis en page. Les lignes d'une liste partent toujours du bord gauche du bloc,
 * même dans une forme dont le texte est centré : leurs marques restent alignées (`.wb-line.list`).
 */
function textOps({ lines }: WrappedText, place: TextPlace, measure: TextMeasure): SceneOp[] {
  const { x, width, top, font, fill, anchor, underline } = place;
  const step = font.size * LINE_HEIGHT;
  const middle = anchor === 'middle' ? x + width / 2 : x;
  const free: TextLine[] = [];
  const listed: TextLine[] = [];
  const marks: TextLine[] = [];
  const checks: SceneOp[] = [];
  lines.forEach(({ text, width, spans, indent, marker }, n) => {
    const y = baseline(top + n * step, font, measure);
    const line = { text, y, width, ...(spans && { spans }) };
    if (indent === undefined) free.push({ ...line, x: middle });
    else listed.push({ ...line, x: x + indent });
    if (typeof marker === 'string')
      marks.push({ text: marker, x, y, width: measure.width(marker, font) });
    else if (marker) checks.push(...checkOps(marker.checked, x, top + n * step, font.size, fill));
  });
  const op = (rows: TextLine[], from: 'start' | 'middle'): SceneOp[] =>
    rows.length
      ? [{ type: 'text', lines: rows, font, fill, anchor: from, ...(underline && { underline }) }]
      : [];
  return [
    ...op(free, anchor),
    ...op(listed, 'start'),
    ...(marks.length
      ? [{ type: 'text', lines: marks, font, fill, anchor: 'start' } satisfies SceneOp]
      : []),
    ...checks,
  ];
}

/** Case d'une liste à cocher, au milieu de sa ligne (`.wb-check`). */
function checkOps(
  checked: boolean,
  x: number,
  top: number,
  size: number,
  color: string,
): SceneOp[] {
  const side = size * CHECK_SIZE;
  const y = top + (size * LINE_HEIGHT - side) / 2;
  const width = side / 12;
  const ops: SceneOp[] = [
    {
      type: 'path',
      d: roundRect(x + width / 2, y + width / 2, side - width, side - width, side / 6),
      stroke: color,
      width,
    },
  ];
  if (checked)
    ops.push({
      type: 'path',
      d: CHECK_MARK.map(
        ([cx, cy], n) =>
          `${n ? 'L' : 'M'}${Math.round((x + cx * side) * 100) / 100},${Math.round((y + cy * side) * 100) / 100}`,
      ).join(' '),
      stroke: color,
      width: width * 1.5,
      round: true,
    });
  return ops;
}

/** Une ligne coupée par des points de suspension si elle dépasse (`text-overflow: ellipsis`). */
function ellipsis(text: string, width: number, font: FontSpec, measure: TextMeasure): string {
  const single = text.replace(/\s*\n\s*/g, ' ');
  if (measure.width(single, font) <= width) return single;
  const marks = graphemes(single);
  while (marks.length && measure.width(`${marks.join('')}…`, font) > width) marks.pop();
  return `${marks.join('').trimEnd()}…`;
}

/* ── Couleurs d'impression ───────────────────────────────────────────── */

const P = WHITEBOARD_PRINT;
const hueColor = (hue: string | null): string | null =>
  hue && Object.hasOwn(P.hues, hue) ? P.hues[hue as keyof typeof P.hues] : null;

/**
 * Couleur d'une encre telle que l'export l'écrit : `currentColor` est l'encre d'impression ; une
 * couleur enregistrée passe si elle est une couleur CSS simple (hexadécimale, `rgb()`, `hsl()`,
 * un nom), sinon l'encre d'impression. Rien d'autre n'entre dans un attribut du fichier.
 */
export function inkColor(color: string): string {
  if (color === 'currentColor') return P.ink;
  return /^#[0-9a-f]{3,8}$/i.test(color) ||
    /^(rgb|hsl)a?\([\d\s.,%/+-]+\)$/i.test(color) ||
    /^[a-z]{3,20}$/i.test(color)
    ? color
    : P.ink;
}

/* ── Objets ──────────────────────────────────────────────────────────── */

const fontFor = (object: BoardObject, look: SceneLook, weight: 400 | 600 | 700 = 400): FontSpec => {
  const own =
    object.kind === 'text' &&
    typeof object.raw.font === 'string' &&
    Object.hasOwn(FONT_STACKS, object.raw.font)
      ? FONT_STACKS[object.raw.font as FontStack]
      : look.family;
  return { family: own, size: fontSizeOf(object), weight: object.bold ? 700 : weight };
};

/** Rectangle aux coins arrondis, en tracé SVG (le rayon borné à la moitié du plus petit côté). */
export function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  const n = (v: number) => Math.round(v * 100) / 100;
  if (!k) return `M${n(x)},${n(y)} H${n(x + w)} V${n(y + h)} H${n(x)} Z`;
  return (
    `M${n(x + k)},${n(y)} H${n(x + w - k)} A${n(k)},${n(k)} 0 0 1 ${n(x + w)},${n(y + k)} ` +
    `V${n(y + h - k)} A${n(k)},${n(k)} 0 0 1 ${n(x + w - k)},${n(y + h)} H${n(x + k)} ` +
    `A${n(k)},${n(k)} 0 0 1 ${n(x)},${n(y + h - k)} V${n(y + k)} A${n(k)},${n(k)} 0 0 1 ${n(x + k)},${n(y)} Z`
  );
}

/** Ce qu'un objet dessine, dans son repère (coin haut gauche à l'origine), et sa hauteur. */
interface Laid {
  ops: SceneOp[];
  height: number;
  /** Ce qu'il occupe au-delà de sa boîte, dans son repère (texte sous une forme, titre d'un cadre). */
  extra: Rect | null;
  /** Titre d'un cadre, au-dessus de sa boîte : hors de la découpe quand on exporte ce cadre. */
  title?: SceneOp;
}

/** Tracés du pictogramme d'une forme `icon` (lus par l'appelant, `iconPaths`) ; `null` sans. */
export type IconPaths = (shape: string) => readonly string[] | null;

/**
 * Dessin d'une décoration (lu par l'appelant : `builtinArt` des exports, le même que pour un
 * carnet) ; `null` sans lui, quand seule la taille compte.
 */
export type DecorArt = (object: BoardObject) => SceneArt | null;

interface Context {
  look: SceneLook;
  measure: TextMeasure;
  icon: IconPaths;
  decor: DecorArt;
}

function layoutNote(object: BoardObject, ctx: Context): Laid {
  const height = object.height ?? 0;
  const font = fontFor(object, ctx.look);
  const pad = 12; // `.wb-object.note { padding: 12px }`
  const fill = printTint(hueColor(object.hue) ?? P.hues[P.noteHue], P.noteTint);
  const ops: SceneOp[] = [
    { type: 'path', d: roundRect(0, 0, object.width, height, ctx.look.radiusSm), fill },
  ];
  if (object.text || object.rich) {
    const width = Math.max(0, object.width - 2 * pad);
    const wrapped = wrapContent(object.text, object.rich, width, font, ctx.measure);
    // Trop haut : coupé au bord du post-it (`overflow: hidden`), comme à l'écran.
    ops.push({
      type: 'group',
      clip: { x: 0, y: 0, width: object.width, height, radius: ctx.look.radiusSm },
      ops: textOps(
        wrapped,
        { x: pad, width, top: pad, font, fill: P.text, anchor: 'start' },
        ctx.measure,
      ),
    });
  }
  return { ops, height, extra: null };
}

/** Hauteur d'un texte libre : ses lignes, à sa largeur (le CSS : `height: auto`). */
function textLines(object: BoardObject, ctx: Context) {
  const font = fontFor(object, ctx.look);
  const wrapped = wrapContent(object.text, object.rich, object.width, font, ctx.measure);
  return { font, wrapped, height: wrapped.lines.length * font.size * LINE_HEIGHT };
}

function layoutText(object: BoardObject, ctx: Context): Laid {
  const { font, wrapped, height } = textLines(object, ctx);
  const fill = hueColor(object.hue) ?? P.text;
  return {
    ops: textOps(
      wrapped,
      { x: 0, width: object.width, top: 0, font, fill, anchor: 'start' },
      ctx.measure,
    ),
    height,
    extra: null,
  };
}

/** Motif intégré, à la taille de sa boîte : une washi tape s'y étire, le reste y tient entier. */
function layoutDecoration(object: BoardObject, ctx: Context): Laid {
  const height = object.height ?? 0;
  const art = ctx.decor(object);
  if (!art) return { ops: [], height, extra: null };
  const k = Math.min(object.width / art.width, height / art.height);
  const [w, h] =
    object.decor === 'washi' ? [object.width, height] : [art.width * k, art.height * k];
  return {
    ops: [
      { type: 'art', art, x: (object.width - w) / 2, y: (height - h) / 2, width: w, height: h },
    ],
    height,
    extra: null,
  };
}

function layoutImage(object: BoardObject, ctx: Context): Laid {
  const height = object.height ?? 0;
  if (object.bare) {
    const { id, ref, width } = object;
    return {
      ops: [{ type: 'image', id, ref, x: 0, y: 0, width, height, bare: true }],
      height,
      extra: null,
    };
  }
  const r = ctx.look.radiusSm;
  return {
    ops: [
      // La place de l'image (`--bg-elev-2`), visible si elle manque.
      { type: 'path', d: roundRect(0, 0, object.width, height, r), fill: P.image },
      {
        type: 'group',
        clip: { x: 0, y: 0, width: object.width, height, radius: r },
        ops: [
          {
            type: 'image',
            id: object.id,
            ref: object.ref,
            x: 0,
            y: 0,
            width: object.width,
            height,
          },
        ],
      },
    ],
    height,
    extra: null,
  };
}

function layoutFrame(object: BoardObject, ctx: Context): Laid {
  const height = object.height ?? 0;
  const stroke = hueColor(object.hue) ?? P.frame;
  const width = ctx.look.borderWidth;
  const ops: SceneOp[] = [
    {
      type: 'path',
      // Le bord CSS est dans la boîte : le trait est tiré d'une demi-épaisseur vers l'intérieur.
      d: roundRect(
        width / 2,
        width / 2,
        object.width - width,
        height - width,
        Math.max(0, ctx.look.radius - width / 2),
      ),
      stroke,
      width,
      dash: [width * 4, width * 3],
    },
  ];
  if (!object.text) return { ops, height, extra: null };
  // `.wb-frame-title` : au-dessus du bord (4 px), en 600, sur une ligne, points de suspension.
  const font = fontFor(object, ctx.look, 600);
  const top = -4 - font.size * LINE_HEIGHT;
  const title: SceneOp = {
    type: 'text',
    lines: block(
      [ellipsis(object.text, object.width, font, ctx.measure)],
      0,
      top,
      font,
      ctx.measure,
    ),
    font,
    fill: P.muted,
    anchor: 'start',
  };
  return { ops, height, extra: { x0: 0, y0: top, x1: object.width, y1: 0 }, title };
}

function layoutUnknown(object: BoardObject, ctx: Context): Laid {
  const height = object.height ?? 0;
  const width = ctx.look.borderWidth;
  return {
    ops: [
      {
        type: 'path',
        d: roundRect(
          width / 2,
          width / 2,
          object.width - width,
          height - width,
          Math.max(0, ctx.look.radiusSm - width / 2),
        ),
        stroke: P.muted,
        width,
        dash: [width * 4, width * 3],
      },
    ],
    height,
    extra: null,
  };
}

function layoutShape(object: BoardObject, ctx: Context): Laid {
  const w = object.width;
  const h = object.height ?? 0;
  const def = shapeDef(object.shape);
  const geometry = shapeGeometry(object.shape, w, h);
  const hue = hueColor(object.hue);
  const line = hue ?? P.stroke;
  const hollow = geometry.ghost || !object.fill;
  // `.wb-outline` : aplat de la teinte (ou du gris des traits) à 16 %, trait de 1,5 (3,5 épais).
  const ops: SceneOp[] = [
    {
      type: 'path',
      d: geometry.outline,
      fill: hollow ? undefined : printTint(line, P.shapeTint),
      stroke: geometry.ghost ? undefined : line,
      width: geometry.thick ? 3.5 : 1.5,
      dash: geometry.dashed ? [6, 4] : undefined,
    },
  ];
  if (geometry.solid) ops.push({ type: 'path', d: geometry.solid, fill: line });
  if (geometry.detail) ops.push({ type: 'path', d: geometry.detail, stroke: line, width: 1.5 });

  const pad = geometry.pad ?? {
    top: geometry.inset.y,
    right: geometry.inset.x,
    bottom: geometry.inset.y,
    left: geometry.inset.x,
  };
  const inner = {
    x: pad.left,
    y: pad.top,
    w: w - pad.left - pad.right,
    h: h - pad.top - pad.bottom,
  };
  const font = fontFor(object, ctx.look);
  const measure = ctx.measure;
  const step = font.size * LINE_HEIGHT;
  const start = def.layout === 'start';
  const anchor = start ? 'start' : 'middle';
  const wrap = (width: number) => wrapContent(object.text, object.rich, width, font, measure);
  /**
   * Bloc centré dans une place, pas plus large que son texte (un élément de `flex`) : c'est de
   * son bord gauche que partent les lignes d'une liste.
   */
  const centred = (wrapped: WrappedText, x: number, width: number) => {
    const own = Math.min(width, wrapped.natural());
    return { x: start ? x : x + (width - own) / 2, width: own };
  };

  if (def.layout === 'icon') {
    // `.wb-pictogram` : centré dans la boîte de contenu, `min(largeur, hauteur) × 0,86`.
    const paths = ctx.icon(object.shape);
    const size = Math.max(16, Math.min(w, h) * 0.86);
    if (paths?.length)
      ops.push({
        type: 'icon',
        paths,
        x: inner.x + (inner.w - size) / 2,
        y: inner.y + (inner.h - size) / 2,
        size,
        color: hue ?? P.muted,
      });
  }

  let extra: Rect | null = null;
  if (!object.text && !object.rich) return { ops, height: h, extra };

  if (def.layout === 'below' || def.layout === 'icon') {
    // `.wb-below` : sous la forme (4 px), centré, `max-content` entre `100 %` et 220 px.
    const width = Math.max(w, Math.min(wrap(Infinity).natural(), 220));
    const wrapped = wrap(width);
    ops.push(
      ...textOps(
        wrapped,
        { x: (w - width) / 2, width, top: h + 4, font, fill: P.text, anchor: 'middle' },
        measure,
      ),
    );
    extra = {
      x0: w / 2 - width / 2,
      y0: h,
      x1: w / 2 + width / 2,
      y1: h + 4 + wrapped.lines.length * step,
    };
    return { ops, height: h, extra };
  }

  const box = geometry.textBox;
  if (box) {
    // `.wb-slot` : bandeau de la forme, marges 4 et 8 px, centré, coupé à ses bords.
    const vertical = def.layout === 'band';
    const across = vertical ? box.height : box.width;
    const deep = vertical ? box.width : box.height;
    const width = Math.max(0, across - 16);
    const wrapped = wrap(width);
    const top = (deep - wrapped.lines.length * step) / 2;
    const place = { ...centred(wrapped, 8, width), top, font, fill: P.text, anchor } as const;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    // Bandeau vertical (`writing-mode: vertical-rl` tourné d'un demi-tour) : le texte monte.
    const matrix: Matrix = vertical
      ? [0, -1, 1, 0, cx - deep / 2, cy + across / 2]
      : [1, 0, 0, 1, box.x, box.y];
    ops.push({
      type: 'group',
      matrix,
      clip: { x: 0, y: 0, width: across, height: deep, radius: 0 },
      ops: textOps(wrapped, place, measure),
    });
    return { ops, height: h, extra };
  }

  if (def.layout === 'compartments') {
    // `.wb-compartments` : sections empilées, titre centré en 600, les autres à gauche, un trait
    // de 1,5 entre deux, la dernière prend le reste ; tout coupé à la boîte de contenu.
    const sections = object.rich
      ? richCompartments(object.rich).map((rich) => ({ text: '', rich }))
      : compartments(object.text).map((text) => ({ text, rich: null }));
    const inside: SceneOp[] = [];
    let y = 0;
    sections.forEach(({ text, rich }, n) => {
      const sectionFont: FontSpec = n ? font : { ...font, weight: 600 };
      if (n) {
        inside.push({
          type: 'path',
          d: `M0,${y + 0.75} H${inner.w}`,
          stroke: line,
          width: 1.5,
        });
        y += 1.5;
      }
      const width = Math.max(0, inner.w - 16);
      const wrapped = wrapContent(text, rich, width, sectionFont, measure);
      inside.push(
        ...textOps(
          wrapped,
          {
            x: 8,
            width,
            top: y + 4,
            font: sectionFont,
            fill: P.text,
            anchor: n ? 'start' : 'middle',
          },
          measure,
        ),
      );
      y += 8 + wrapped.lines.length * sectionFont.size * LINE_HEIGHT;
    });
    ops.push({
      type: 'group',
      matrix: [1, 0, 0, 1, inner.x, inner.y],
      clip: { x: 0, y: 0, width: inner.w, height: inner.h, radius: 0 },
      ops: inside,
    });
    return { ops, height: h, extra };
  }

  // `.wb-text` : bloc centré dans la boîte de contenu (à gauche pour `start`), qui dépasse en
  // haut et en bas s'il est trop haut (`overflow: visible`).
  const wrapped = wrap(Math.max(0, inner.w));
  const tall = wrapped.lines.length * step;
  const top = inner.y + (inner.h - tall) / 2;
  const place = { ...centred(wrapped, inner.x, Math.max(0, inner.w)), top, font, fill: P.text };
  ops.push(...textOps(wrapped, { ...place, anchor, underline: !!def.underline }, measure));
  if (top < 0 || top + tall > h)
    extra = { x0: 0, y0: Math.min(0, top), x1: w, y1: Math.max(h, top + tall) };
  return { ops, height: h, extra };
}

function layoutObject(object: BoardObject, ctx: Context): Laid {
  switch (object.kind) {
    case 'note':
      return layoutNote(object, ctx);
    case 'text':
      return layoutText(object, ctx);
    case 'image':
      return layoutImage(object, ctx);
    case 'decoration':
      return layoutDecoration(object, ctx);
    case 'frame':
      return layoutFrame(object, ctx);
    case 'shape':
      return layoutShape(object, ctx);
    default:
      return layoutUnknown(object, ctx);
  }
}

/** Matrice d'un objet : à sa place, tourné autour de son centre (`transform-origin` du CSS). */
function objectMatrix(object: BoardObject, height: number): Matrix {
  const a = (object.rotate * Math.PI) / 180;
  if (!a) return [1, 0, 0, 1, object.x, object.y];
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const cx = object.width / 2;
  const cy = height / 2;
  return [
    cos,
    sin,
    -sin,
    cos,
    object.x + cx - cos * cx + sin * cy,
    object.y + cy - sin * cx - cos * cy,
  ];
}

/** Boîte d'un rectangle local passé par une matrice. */
function transformed(m: Matrix, r: Rect): Rect {
  let box: Rect | null = null;
  for (const [x, y] of [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x0, r.y1],
    [r.x1, r.y1],
  ]) {
    const px = m[0] * x + m[2] * y + m[4];
    const py = m[1] * x + m[3] * y + m[5];
    box = union(box, { x0: px, y0: py, x1: px, y1: py });
  }
  return box!;
}

/* ── Connecteurs ─────────────────────────────────────────────────────── */

/**
 * Pointe de flèche, comme le marqueur de l'écran (`ObjectsLayer.tsx`, `wb-arrow-…`) : une flèche
 * de 10 × 10 à l'échelle du trait (1,5 × 8 / 10), pointe un peu au-delà du bout (`refX="9"`).
 */
function arrowHead(x: number, y: number, angle: number): string {
  const k = 1.2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const tip = { x: x + cos * k, y: y + sin * k };
  const base = { x: x - cos * 9 * k, y: y - sin * 9 * k };
  const n = (v: number) => Math.round(v * 100) / 100;
  return (
    `M${n(tip.x)},${n(tip.y)} L${n(base.x - sin * 5 * k)},${n(base.y + cos * 5 * k)} ` +
    `L${n(base.x + sin * 5 * k)},${n(base.y - cos * 5 * k)} Z`
  );
}

interface LaidConnector {
  ops: SceneOp[];
  box: Rect;
}

function layoutConnector(
  connector: BoardConnector,
  board: Board,
  heights: ReadonlyMap<string, number>,
  ctx: Context,
): LaidConnector | null {
  // Le contenu est entier : un objet absent a disparu (§ 3). Un bout sans objet visé, ou dont
  // l'objet a disparu, va à son dernier point connu, et le connecteur est en pointillés fins.
  // Seule exception, l'aperçu d'un cadre : un objet resté hors des régions lues (`away`) n'a pas
  // disparu ; son bout va au dernier point connu, en trait plein.
  const loose = (end: ConnectorEnd) =>
    !end.item || (!board.byId.has(end.item) && !board.away?.has(end.item));
  const anchors = connectorAnchors(
    connector,
    (id) => board.byId.get(id) ?? null,
    (object) => heights.get(object.id) ?? null,
  );
  if (!anchors) return null;
  const link: Link = linkPath(anchors.from as Anchor, anchors.to as Anchor, connector.path);
  const color = hueColor(connector.hue) ?? P.stroke;
  const lost = loose(connector.from) || loose(connector.to);
  const ops: SceneOp[] = [
    {
      type: 'path',
      d: link.d,
      stroke: color,
      width: 1.5,
      // `.wb-connector.lost` passe après `.dashed` : un bout disparu l'emporte.
      dash: lost ? [2, 5] : connector.dashed ? [6, 4] : undefined,
      round: lost,
    },
  ];
  const start = connector.arrow === 'start' || connector.arrow === 'both';
  const end = connector.arrow === 'end' || connector.arrow === 'both';
  if (end)
    ops.push({ type: 'path', d: arrowHead(link.end.x, link.end.y, link.end.angle), fill: color });
  if (start)
    ops.push({
      type: 'path',
      d: arrowHead(link.start.x, link.start.y, link.start.angle),
      fill: color,
    });
  let box: Rect | null = null;
  for (const p of linkPolyline(link, connector.path))
    box = union(box, { x0: p.x - 8, y0: p.y - 8, x1: p.x + 8, y1: p.y + 8 });
  if (connector.label) {
    // `.wb-connector text` : 0,75 rem, centré sur le milieu du tracé, détouré par le fond.
    const font: FontSpec = { family: ctx.look.family, size: ctx.look.rem * 0.75, weight: 400 };
    const label = shownLabel(connector.label).replace(/\s*\n\s*/g, ' ');
    const width = ctx.measure.width(label, font);
    const ascent = ctx.measure.ascent(font);
    const descent = ctx.measure.descent(font);
    // `dominant-baseline: central` : le milieu de la hauteur des lettres sur le milieu du tracé.
    const y = link.mid.y + (ascent - descent) / 2;
    ops.push({
      type: 'text',
      lines: [{ text: label, x: link.mid.x, y, width }],
      font,
      fill: P.text,
      anchor: 'middle',
      halo: P.paper,
    });
    box = union(box!, {
      x0: link.mid.x - width / 2 - 2,
      y0: y - ascent - 2,
      x1: link.mid.x + width / 2 + 2,
      y1: y + descent + 2,
    });
  }
  return { ops, box: box! };
}

/* ── Encre ───────────────────────────────────────────────────────────── */

const inkOp = (stroke: BoardStroke): SceneOp => ({
  type: 'ink',
  stroke,
  color: inkColor(stroke.color),
  opacity: stroke.tool === 'highlighter' ? 0.35 : 1,
});

/* ── Assemblage ──────────────────────────────────────────────────────── */

export interface SceneOptions {
  look?: SceneLook;
  measure?: TextMeasure;
  icon?: IconPaths;
  decor?: DecorArt;
}

/** Un objet mis en page : sa matrice, ce qu'il dessine, et ce qu'il occupe dans le plan. */
interface Placed {
  object: BoardObject;
  matrix: Matrix;
  laid: Laid;
  box: Rect;
}

const inside = (inner: Rect, outer: Rect) =>
  inner.x0 >= outer.x0 && inner.y0 >= outer.y0 && inner.x1 <= outer.x1 && inner.y1 <= outer.y1;
const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;

/**
 * Le tableau mis en page une fois pour toutes (textes mesurés, connecteurs accrochés) : un export
 * PDF en tire une scène par cadre sans tout refaire.
 */
export interface LaidBoard {
  board: Board;
  placed: Map<string, Placed>;
  connectors: Map<string, LaidConnector>;
  ctx: Context;
}

/** La mise en page, objet par objet : un pas à chaque objet, pour la découper en tranches. */
function* layingOut(board: Board, options: SceneOptions, done: (laid: LaidBoard) => void) {
  const ctx: Context = {
    look: options.look ?? DEFAULT_LOOK,
    measure: options.measure ?? ESTIMATE,
    icon: options.icon ?? (() => null),
    decor: options.decor ?? (() => null),
  };
  const placed = new Map<string, Placed>();
  const heights = new Map<string, number>();
  for (const object of board.objects) {
    const laid = layoutObject(object, ctx);
    const matrix = objectMatrix(object, laid.height);
    let box = transformed(matrix, { x0: 0, y0: 0, x1: object.width, y1: laid.height });
    if (laid.extra) box = union(box, transformed(matrix, laid.extra));
    placed.set(object.id, { object, matrix, laid, box });
    heights.set(object.id, laid.height);
    yield;
  }
  const connectors = new Map<string, LaidConnector>();
  for (const connector of board.connectors) {
    const laid = layoutConnector(connector, board, heights, ctx);
    if (laid) connectors.set(connector.id, laid);
    yield;
  }
  done({ board, placed, connectors, ctx });
}

/** Le tableau mis en page, d'un seul tenant (fenêtre d'export, essais). */
export function layBoard(board: Board, options: SceneOptions = {}): LaidBoard {
  let result: LaidBoard | null = null;
  for (const _ of layingOut(board, options, (laid) => (result = laid)));
  return result!;
}

/**
 * Le tableau mis en page par tranches (`pace.ts`) : 2 000 objets mesurés au canevas prennent
 * plus qu'une tâche longue.
 */
export async function layBoardPaced(
  board: Board,
  options: SceneOptions = {},
  signal?: AbortSignal,
): Promise<LaidBoard> {
  let result: LaidBoard | null = null;
  const timer = pace(signal);
  for (const _ of layingOut(board, options, (laid) => (result = laid)))
    if (timer.due()) await timer.pause();
  return result!;
}

/** Boîte d'un cadre mise en page, et la bande de son titre au-dessus. */
export function frameArea(laid: LaidBoard, id: string): { box: Rect; title: Rect } | null {
  const frame = laid.placed.get(id);
  if (!frame || frame.object.kind !== 'frame') return null;
  const box = objectBox(frame.object);
  return { box, title: frame.box };
}

/**
 * Ce qu'un PDF du tableau entier ne mettrait sur aucune page de cadre : un objet, un tracé ou un
 * connecteur qui ne tient entier dans aucun cadre. Une page de plus, le tableau entier, les porte.
 */
export function outsideFrames(laid: LaidBoard): boolean {
  const frames = boardFrames(laid.board).map((frame) => objectBox(frame));
  if (!frames.length) return true;
  const held = (box: Rect) => frames.some((frame) => inside(box, frame));
  for (const { object, box } of laid.placed.values())
    if (object.kind !== 'frame' && !held(box)) return true;
  for (const stroke of laid.board.strokes) if (!held(stroke.box)) return true;
  for (const { box } of laid.connectors.values()) if (!held(box)) return true;
  return false;
}

/**
 * La scène d'un morceau du tableau :
 * - **tableau entier** : tout, marge de 24 unités autour ;
 * - **un cadre** : ce qui touche sa boîte, coupé à ses bords, et son titre au-dessus. Un objet,
 *   un tracé ou un connecteur qui traverse le bord sort pour la part qui est dedans ; un autre
 *   cadre aussi ;
 * - **la sélection** : ce qui est choisi, plus les connecteurs dont les deux objets sont choisis
 *   (ils vont avec eux, comme à la copie). Un connecteur choisi sans ses objets va jusqu'à leurs
 *   accroches, sans les dessiner.
 * Rien à dessiner : une feuille blanche (`empty`), jamais une erreur.
 */
export function buildScene(laid: LaidBoard, scope: SceneScope): Scene {
  const { board } = laid;
  let wanted: (id: string) => boolean = () => true;
  let rect: Rect | null = null;
  let clip: Rect | null = null;
  let titleOf: Placed | null = null;
  /** Ce qu'un objet dessine ; le cadre exporté, sans son titre (dessiné hors de la découpe). */
  const drawn = (item: Placed): SceneOp[] =>
    item === titleOf || !item.laid.title ? item.laid.ops : [...item.laid.ops, item.laid.title];

  if (scope.kind === 'frame') {
    const area = frameArea(laid, scope.id);
    if (!area) return emptyScene();
    clip = area.box;
    rect = area.title;
    titleOf = laid.placed.get(scope.id)!;
  } else if (scope.kind === 'selection') {
    const chosen = new Set(scope.ids);
    for (const connector of board.connectors) {
      const { from, to } = connector;
      if (from.item && to.item && chosen.has(from.item) && chosen.has(to.item))
        chosen.add(connector.id);
    }
    wanted = (id) => chosen.has(id);
  }

  const touches = (box: Rect) => !clip || overlaps(box, clip);
  const objects: SceneOp[] = [];
  const layers: { z: string; id: string; ops: SceneOp[] }[] = [];
  let extent: Rect | null = null;
  for (const item of laid.placed.values()) {
    if (!wanted(item.object.id) || !touches(item.box)) continue;
    layers.push({
      z: item.object.z,
      id: item.object.id,
      ops: [{ type: 'group', matrix: item.matrix, ops: drawn(item) }],
    });
    extent = union(extent, item.box);
  }
  for (const connector of board.connectors) {
    const drawn = laid.connectors.get(connector.id);
    if (!drawn || !wanted(connector.id) || !touches(drawn.box)) continue;
    layers.push({ z: connector.z, id: connector.id, ops: drawn.ops });
    extent = union(extent, drawn.box);
  }
  for (const layer of layers.sort(byStack)) objects.push(...layer.ops);

  const strokes = board.strokes.filter((stroke) => wanted(stroke.id) && touches(stroke.box));
  for (const stroke of strokes) extent = union(extent, stroke.box);
  const ink = paintOrder(strokes).map(inkOp);

  if (!rect) {
    if (!extent) return emptyScene();
    rect = {
      x0: extent.x0 - PADDING,
      y0: extent.y0 - PADDING,
      x1: extent.x1 + PADDING,
      y1: extent.y1 + PADDING,
    };
  }

  const ops: SceneOp[] = [];
  if (board.background !== 'none')
    ops.push({ type: 'pattern', kind: board.background, rect: clip ?? rect, color: P.pattern });
  const content = [...objects, ...ink];
  if (clip)
    ops.push({
      type: 'group',
      clip: {
        x: clip.x0,
        y: clip.y0,
        width: clip.x1 - clip.x0,
        height: clip.y1 - clip.y0,
        radius: laid.ctx.look.radius,
      },
      ops: content,
    });
  else ops.push(...content);
  // Le titre du cadre exporté, au-dessus de son bord : hors de la découpe.
  if (titleOf?.laid.title)
    ops.push({ type: 'group', matrix: titleOf.matrix, ops: [titleOf.laid.title] });

  const refs = new Set<string>();
  const decorRefs = new Set<string>();
  collectRefs(ops, refs, decorRefs);
  return {
    rect,
    paper: P.paper,
    ops,
    refs,
    decorRefs,
    empty: !content.length,
  };
}

function emptyScene(): Scene {
  return {
    rect: { x0: 0, y0: 0, x1: EMPTY.width, y1: EMPTY.height },
    paper: P.paper,
    ops: [],
    refs: new Set(),
    decorRefs: new Set(),
    empty: true,
  };
}

function collectRefs(ops: readonly SceneOp[], refs: Set<string>, decorRefs: Set<string>) {
  for (const op of ops) {
    if (op.type === 'image' && op.ref) (op.bare ? decorRefs : refs).add(op.ref);
    else if (op.type === 'group') collectRefs(op.ops, refs, decorRefs);
  }
}

/**
 * Images de scènes qui ne trouvent pas leurs données (à dire, comme les décorations), chacune
 * comptée une fois même si plusieurs pages la portent.
 */
export function missingImages(
  scenes: readonly Scene[],
  found: (ref: string, bare: boolean) => boolean,
): number {
  const missing = new Set<string>();
  const visit = (ops: readonly SceneOp[]) => {
    for (const op of ops) {
      if (op.type === 'image' && !found(op.ref, !!op.bare)) missing.add(op.id);
      else if (op.type === 'group') visit(op.ops);
    }
  };
  for (const scene of scenes) visit(scene.ops);
  return missing.size;
}

/** Polices d'une scène, à charger avant de mesurer ou de peindre. */
export function sceneFonts(laid: LaidBoard): FontSpec[] {
  const seen = new Map<string, FontSpec>();
  const visit = (ops: readonly SceneOp[]) => {
    for (const op of ops) {
      if (op.type === 'text') seen.set(`${op.font.weight} ${op.font.family}`, op.font);
      else if (op.type === 'group') visit(op.ops);
    }
  };
  for (const { laid: object } of laid.placed.values())
    visit(object.title ? [...object.ops, object.title] : object.ops);
  for (const connector of laid.connectors.values()) visit(connector.ops);
  return [...seen.values()];
}

/** Largeur et hauteur d'une scène en unités du plan. */
export const sceneSize = (scene: Scene) => ({
  width: scene.rect.x1 - scene.rect.x0,
  height: scene.rect.y1 - scene.rect.y0,
});
