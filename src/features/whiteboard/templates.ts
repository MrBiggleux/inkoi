import { currentLocale, t, type Messages } from '@/i18n';
import type { DiagramHue } from '@/features/diagram/model';
import type { Point } from '@/features/ink/lasso';
import { weekdayNames } from '@/lib/weekdays';
import type { BoardTemplateId } from './activeBoard';
import { clampMove, grown, intersects, PLANE_LIMIT, union, type Rect } from './geometry';
import { type BoardObject } from './model';
import { MIN_SIDE, newObject, occupiedBox, restyleObject } from './objects';

/*
 * Modèles de tableau blanc (ADR 0023 § 8, lot W1.8) : rétrospective, SWOT, carte d'empathie,
 * semaine. Chacun est une liste de cadres titrés, de post-its et de textes, écrite ici une seule
 * fois ; le catalogue des modèles en fait une page (`templates/catalog.ts`), l'onglet Insérer la
 * pose sur le tableau ouvert (`WhiteboardView`), et le dossier de démonstration prend la
 * rétrospective telle quelle (`templates/seed.ts`).
 *
 * Rien ne distingue ensuite ces objets de ceux que l'on pose à la main : ils sortent de
 * `newObject`, avec les mêmes champs, sans type ni champ de plus, sous des identifiants neufs à
 * chaque appel. Les textes sont lus dans la langue de l'interface au moment de l'appel : posés,
 * ils sont du contenu, qui ne change plus avec la langue.
 */

interface FramePiece {
  kind: 'frame';
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
  hue: DiagramHue | null;
}
interface NotePiece {
  kind: 'note';
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
  hue: DiagramHue;
  fontSize: number;
}
interface TextPiece {
  kind: 'text';
  x: number;
  y: number;
  width: number;
  text: string;
  fontSize: number;
  bold: boolean;
}
/** Un morceau de modèle, dans le repère du modèle (unités du plan). */
export type TemplatePiece = FramePiece | NotePiece | TextPiece;

/** Post-it à la taille d'un post-it posé à la main (`objects.ts`), et sa taille de texte. */
const NOTE = 200;
const NOTE_FONT = 20;
/** Marge entre le bord d'un cadre et ses post-its, et entre deux post-its. */
const PAD = 20;
/** Entre deux rangées de cadres : la place du titre de celle du dessous, posé au-dessus du bord. */
const ROW_GAP = 60;
/** Entre deux cadres voisins. */
const COLUMN_GAP = 40;

const frame = (
  x: number,
  y: number,
  width: number,
  height: number,
  title: string,
  hue: DiagramHue | null = null,
): FramePiece => ({ kind: 'frame', x, y, width, height, title, hue });

const note = (x: number, y: number, text: string, hue: DiagramHue): NotePiece => ({
  kind: 'note',
  x,
  y,
  width: NOTE,
  height: NOTE,
  text,
  hue,
  fontSize: NOTE_FONT,
});

const heading = (x: number, y: number, width: number, text: string): TextPiece => ({
  kind: 'text',
  x,
  y,
  width,
  text,
  fontSize: 24,
  bold: true,
});

/**
 * Rétrospective : celle du dossier de démonstration (ADR 0023 § 8). Deux cadres, trois post-its
 * dans chacun, aux places et aux tailles de la note d'un diagramme (160 × 120, texte en 14) :
 * c'est ce tableau, converti d'un diagramme au lot W1.6, qui a été relu. Une seule différence,
 * voulue : les cadres sont teintés, le bord d'un cadre sans teinte s'effaçant en thème sombre.
 */
function retrospective(): TemplatePiece[] {
  const text = (key: keyof Messages['samples']['board']) => t(`samples.board.${key}`);
  const small = (x: number, y: number, value: string, hue: DiagramHue): NotePiece => ({
    ...note(x, y, value, hue),
    width: 160,
    height: 120,
    fontSize: 14,
  });
  return [
    heading(40, 0, 420, text('title')),
    frame(40, 80, 400, 320, text('good'), 'green'),
    frame(480, 80, 400, 320, text('better'), 'orange'),
    small(64, 128, text('g1'), 'green'),
    small(240, 128, text('g2'), 'green'),
    small(64, 256, text('g3'), 'green'),
    small(504, 128, text('b1'), 'orange'),
    small(680, 128, text('b2'), 'orange'),
    small(504, 256, text('b3'), 'pink'),
  ];
}

/** Cadre de deux post-its côte à côte. */
const PAIR_WIDTH = PAD * 3 + NOTE * 2;
const PAIR_HEIGHT = PAD * 2 + NOTE;

/**
 * Quatre cadres en deux rangées, chacun avec deux post-its d'amorce de sa teinte : la grille du
 * SWOT et de la carte d'empathie. `top` : où commence la première rangée.
 */
function quadrants(
  top: number,
  cells: readonly { title: string; hue: DiagramHue; notes: readonly [string, string] }[],
): TemplatePiece[] {
  const frames: TemplatePiece[] = [];
  const notes: TemplatePiece[] = [];
  cells.forEach((cell, index) => {
    const x = (index % 2) * (PAIR_WIDTH + COLUMN_GAP);
    const y = top + Math.floor(index / 2) * (PAIR_HEIGHT + ROW_GAP);
    frames.push(frame(x, y, PAIR_WIDTH, PAIR_HEIGHT, cell.title, cell.hue));
    notes.push(
      note(x + PAD, y + PAD, cell.notes[0], cell.hue),
      note(x + PAD * 2 + NOTE, y + PAD, cell.notes[1], cell.hue),
    );
  });
  // Les cadres d'abord : les post-its se posent au-dessus d'eux dans l'empilement.
  return [...frames, ...notes];
}

function swot(): TemplatePiece[] {
  const text = (key: keyof Messages['whiteboard']['templates']['swot']) =>
    t(`whiteboard.templates.swot.${key}`);
  return [
    heading(0, 0, PAIR_WIDTH, text('title')),
    ...quadrants(80, [
      { title: text('strengths'), hue: 'green', notes: [text('s1'), text('s2')] },
      { title: text('weaknesses'), hue: 'orange', notes: [text('w1'), text('w2')] },
      { title: text('opportunities'), hue: 'blue', notes: [text('o1'), text('o2')] },
      { title: text('threats'), hue: 'red', notes: [text('t1'), text('t2')] },
    ]),
  ];
}

function empathy(): TemplatePiece[] {
  const text = (key: keyof Messages['whiteboard']['templates']['empathy']) =>
    t(`whiteboard.templates.empathy.${key}`);
  return [
    heading(0, 0, PAIR_WIDTH, text('title')),
    // De qui parle la carte : une ligne à remplacer, sous le titre.
    {
      kind: 'text',
      x: 0,
      y: 44,
      width: PAIR_WIDTH * 2 + COLUMN_GAP,
      text: text('who'),
      fontSize: 16,
      bold: false,
    },
    ...quadrants(120, [
      { title: text('says'), hue: 'blue', notes: [text('says1'), text('says2')] },
      { title: text('thinks'), hue: 'purple', notes: [text('thinks1'), text('thinks2')] },
      { title: text('does'), hue: 'green', notes: [text('does1'), text('does2')] },
      { title: text('feels'), hue: 'pink', notes: [text('feels1'), text('feels2')] },
    ]),
  ];
}

/** Cadre d'un jour : un post-it de large, deux de haut. */
const DAY_WIDTH = PAD * 2 + NOTE;
const DAY_HEIGHT = PAD * 3 + NOTE * 2;

/**
 * Semaine : un cadre par jour, dans l'ordre de la semaine de la langue (`weekdayNames`), puis un
 * huitième pour ce qui n'a pas encore son jour, avec deux post-its d'amorce. Quatre cadres par
 * rangée. Les jours ont une teinte : presque vides, ils ne se voient que par leur bord, et celui
 * d'un cadre sans teinte s'efface en thème sombre.
 *
 * Sans date : un tableau de semaine se garde ou se recopie d'une semaine à l'autre, et une date
 * écrite à la pose serait fausse dès la suivante (il faudrait aussi choisir entre la semaine en
 * cours et la prochaine). Qui veut la date l'écrit dans le titre du cadre.
 */
function week(): TemplatePiece[] {
  const text = (key: keyof Messages['whiteboard']['templates']['week']) =>
    t(`whiteboard.templates.week.${key}`);
  const cell = (index: number) => ({
    x: (index % 4) * (DAY_WIDTH + COLUMN_GAP),
    y: 80 + Math.floor(index / 4) * (DAY_HEIGHT + ROW_GAP),
  });
  const days = weekdayNames(currentLocale()).map((day, index) => {
    const { x, y } = cell(index);
    return frame(x, y, DAY_WIDTH, DAY_HEIGHT, day, 'blue');
  });
  const spare = cell(7);
  return [
    heading(0, 0, DAY_WIDTH * 2 + COLUMN_GAP, text('title')),
    ...days,
    frame(spare.x, spare.y, DAY_WIDTH, DAY_HEIGHT, text('unplanned'), 'yellow'),
    note(spare.x + PAD, spare.y + PAD, text('appointment'), 'blue'),
    note(spare.x + PAD, spare.y + PAD * 2 + NOTE, text('todo'), 'yellow'),
  ];
}

const DESCRIPTIONS: Record<BoardTemplateId, () => TemplatePiece[]> = {
  retrospective,
  swot,
  empathie: empathy,
  semaineTableau: week,
};

/** Les morceaux d'un modèle, dans la langue de l'interface, du fond vers le devant. */
export const boardTemplatePieces = (id: BoardTemplateId): TemplatePiece[] => DESCRIPTIONS[id]();

/**
 * Les objets d'un modèle, prêts à écrire : des objets ordinaires (`newObject`), sans clé `z` (le
 * cœur les empile dans l'ordre de la liste, ADR 0006), sous des identifiants neufs à chaque appel.
 * Poser deux fois le même modèle, ou le poser dans un tableau né de lui, ne nomme donc jamais un
 * objet déjà là : une écriture sous un identifiant porté le remplacerait. `origin` : où poser
 * l'origine du modèle dans le plan.
 */
export function boardTemplate(id: BoardTemplateId, origin: Point = { x: 0, y: 0 }): BoardObject[] {
  return boardTemplatePieces(id).map((piece) => {
    const x0 = origin.x + piece.x;
    const y0 = origin.y + piece.y;
    // Un texte n'a pas de hauteur : celle du rectangle ne sert qu'à dire qu'il est tracé.
    const height = piece.kind === 'text' ? MIN_SIDE : piece.height;
    const box = { x0, y0, x1: x0 + piece.width, y1: y0 + height };
    if (piece.kind === 'frame')
      return newObject('frame', box, { text: piece.title, hue: piece.hue });
    if (piece.kind === 'note')
      return restyleObject(newObject('note', box, { text: piece.text, hue: piece.hue }), {
        fontSize: piece.fontSize,
      });
    return restyleObject(newObject('text', box, { text: piece.text }), {
      fontSize: piece.fontSize,
      bold: piece.bold,
    });
  });
}

/**
 * Le contenu d'un tableau né d'un modèle, dans sa forme d'échange (`docs/formats/whiteboard.md`) :
 * les objets sans clé `z`, que `templates/instantiate.ts` écrit par `whiteboards_write`.
 */
export function boardTemplateContent(id: BoardTemplateId) {
  return {
    schema: 1,
    background: 'dots',
    items: boardTemplate(id).map((object) => object.raw),
  };
}

/** Ce qu'un groupe d'objets occupe : leurs boîtes, titres des cadres et hauteur des textes compris. */
export function groupBox(objects: readonly BoardObject[]): Rect | null {
  let box: Rect | null = null;
  for (const object of objects) box = union(box, occupiedBox(object));
  return box;
}

/** Espace laissé entre un modèle posé et ce qui était déjà là. */
export const TEMPLATE_GAP = 40;

/**
 * Glisse une boîte le long d'un axe, vers les coordonnées croissantes, jusqu'à la première place
 * où elle ne touche plus rien, marge comprise ; `null` si cette place sort du plan.
 * Un seul passage sur les obstacles de sa bande, triés : la boîte n'avance que vers la droite (ou
 * le bas), donc un obstacle dépassé ne la gêne plus.
 */
function slide(box: Rect, obstacles: readonly Rect[], axis: 'x' | 'y'): Rect | null {
  const [lo, hi, sideLo, sideHi] =
    axis === 'x' ? (['x0', 'x1', 'y0', 'y1'] as const) : (['y0', 'y1', 'x0', 'x1'] as const);
  const length = box[hi] - box[lo];
  const band = obstacles
    .filter((o) => o[sideLo] < box[sideHi] + TEMPLATE_GAP && o[sideHi] > box[sideLo] - TEMPLATE_GAP)
    .sort((a, b) => a[lo] - b[lo]);
  let start = box[lo];
  for (const obstacle of band) {
    if (obstacle[lo] >= start + length + TEMPLATE_GAP) break;
    if (obstacle[hi] > start - TEMPLATE_GAP) start = Math.ceil(obstacle[hi] + TEMPLATE_GAP);
  }
  if (start + length > PLANE_LIMIT) return null;
  return { ...box, [lo]: start, [hi]: start + length };
}

/**
 * Où poser un groupe d'objets (un modèle) dont la boîte est `box`, centrée sur le milieu de la
 * vue. La règle, dans l'ordre :
 *
 * 1. il tient toujours en entier dans le plan : près d'un bord, il est ramené dedans (le cœur
 *    refuserait un objet au-delà, et un modèle ne se pose pas à moitié) ;
 * 2. la place est libre (rien à moins de `TEMPLATE_GAP`) : il s'y pose ;
 * 3. elle est prise : il glisse vers la droite, juste après ce qui le gêne, jusqu'à la première
 *    place libre ;
 * 4. cette place sort du plan : même chose vers le bas, depuis sa place de départ ;
 * 5. elle sort aussi du plan : il se pose à sa place de départ, par-dessus ce qui s'y trouve (il
 *    est au-dessus de l'empilement et choisi : on le déplace d'un geste).
 *
 * `obstacles` : ce que le tableau occupe, tout le tableau et pas seulement ce qui est monté à
 * l'écran (`BoardSession.occupied`). Rend le déplacement à donner à la boîte.
 */
export function freePlace(box: Rect, obstacles: readonly Rect[]): Point {
  const inside = clampMove(box, 0, 0);
  const start: Rect = {
    x0: box.x0 + inside.dx,
    y0: box.y0 + inside.dy,
    x1: box.x1 + inside.dx,
    y1: box.y1 + inside.dy,
  };
  const around = grown(start, TEMPLATE_GAP);
  const taken = obstacles.some((obstacle) => intersects(around, obstacle));
  const place = taken
    ? (slide(start, obstacles, 'x') ?? slide(start, obstacles, 'y') ?? start)
    : start;
  return { x: place.x0 - box.x0, y: place.y0 - box.y0 };
}
