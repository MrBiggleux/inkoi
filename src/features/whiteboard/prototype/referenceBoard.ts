import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import { DRAWING_INKS, HIGHLIGHTERS } from '@/features/theme/contentColors';
import { TONES } from '@/features/decor/model';
import { STAMPS, STICKER_IDS, WASHI } from '@/features/decor/motifs';
import type { DiagramHue } from '@/features/diagram/model';
import type { InkStroke } from '@/lib/types';
import { REGION } from '../geometry';
import { newDecoration } from '../objects';

/*
 * Tableau de référence de l'ADR 0023 § 6, fabriqué par le code (banc de mesure, #618 et #620) :
 * 2 000 objets (1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs)
 * et 20 000 tracés, sur 300 régions de 2 048 unités (20 × 15). Graine fixe : le même tableau,
 * point pour point, d'une machine et d'un navigateur à l'autre. Aucune donnée réelle.
 *
 * Simplifications du prototype (dites dans l'ADR) : chaque objet est une boîte (coin haut
 * gauche, largeur, hauteur), image comprise (pas de fichier, un aplat) ; un texte a une hauteur
 * fixe ; un connecteur relie le centre de deux boîtes.
 */

/** Régions en largeur et en hauteur : 300 en tout, l'origine au centre. */
export const REGION_COLS = 20;
export const REGION_ROWS = 15;

export const REFERENCE_COUNTS = {
  notes: 1000,
  shapes: 400,
  texts: 300,
  images: 100,
  frames: 50,
  connectors: 150,
  strokes: 20_000,
} as const;

export type BoxKind = 'note' | 'shape' | 'text' | 'image' | 'frame';

export interface RefBox {
  id: string;
  kind: BoxKind;
  /** Forme de la bibliothèque des diagrammes (formes seulement). */
  shape?: 'rectangle' | 'rounded' | 'ellipse';
  x: number;
  y: number;
  width: number;
  height: number;
  hue: DiagramHue | null;
  text: string;
  fontSize: number;
}

export interface RefConnector {
  id: string;
  from: string;
  to: string;
}

export interface ReferenceBoard {
  /** Cadres d'abord (dessous), puis les autres objets dans l'ordre d'empilement. */
  boxes: RefBox[];
  connectors: RefConnector[];
  strokes: InkStroke[];
}

/** Générateur pseudo-aléatoire à graine fixe (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HUES: DiagramHue[] = ['yellow', 'green', 'blue', 'pink', 'orange', 'purple'];
// Syllabes neutres : un texte de remplissage, dans aucune langue.
const SYLLABLES = ['ka', 'lo', 'mi', 'ne', 'ru', 'ta', 'vo', 'si', 'pe', 'da', 'go', 'li'];

const pad = (n: number) => String(n).padStart(5, '0');

/** Bord gauche (ou haut) du plan, en unités : l'origine est au centre. */
export const PLANE_LEFT = -(REGION_COLS / 2) * REGION;
export const PLANE_TOP = -Math.ceil(REGION_ROWS / 2) * REGION;

/**
 * Fabrique le tableau de référence. `scale` réduit les nombres (essais rapides) en gardant les
 * proportions ; 1 pour le tableau de l'ADR.
 */
export function referenceBoard(seed = 618, scale = 1): ReferenceBoard {
  const rand = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  const count = (n: number) => Math.max(1, Math.round(n * scale));
  const words = (n: number) =>
    Array.from({ length: n }, () =>
      Array.from({ length: 2 + Math.floor(rand() * 2) }, () => pick(SYLLABLES)).join(''),
    ).join(' ');
  /** Coin d'une région tirée au sort, et un point dans cette région. */
  const region = () => ({
    rx: Math.floor(rand() * REGION_COLS),
    ry: Math.floor(rand() * REGION_ROWS),
  });
  const inRegion = (r: { rx: number; ry: number }, margin: number) => ({
    x: PLANE_LEFT + r.rx * REGION + margin + rand() * (REGION - 2 * margin),
    y: PLANE_TOP + r.ry * REGION + margin + rand() * (REGION - 2 * margin),
  });

  const boxes: RefBox[] = [];
  let serial = 0;
  const box = (kind: BoxKind, fields: Omit<RefBox, 'id' | 'kind'>) =>
    boxes.push({ id: `${kind[0]}${pad(serial++)}`, kind, ...fields });

  for (let i = 0; i < count(REFERENCE_COUNTS.frames); i++) {
    const p = inRegion(region(), 200);
    box('frame', {
      x: Math.round(p.x),
      y: Math.round(p.y),
      width: 1600 + Math.round(rand() * 1400),
      height: 900 + Math.round(rand() * 1100),
      hue: null,
      text: words(2),
      fontSize: 24,
    });
  }
  // Les objets ordinaires sont mêlés dans l'empilement, comme sur un vrai tableau.
  const kinds: BoxKind[] = [
    ...Array<BoxKind>(count(REFERENCE_COUNTS.notes)).fill('note'),
    ...Array<BoxKind>(count(REFERENCE_COUNTS.shapes)).fill('shape'),
    ...Array<BoxKind>(count(REFERENCE_COUNTS.texts)).fill('text'),
    ...Array<BoxKind>(count(REFERENCE_COUNTS.images)).fill('image'),
  ];
  for (let i = kinds.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [kinds[i], kinds[j]] = [kinds[j], kinds[i]];
  }
  for (const kind of kinds) {
    const p = inRegion(region(), 160);
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    if (kind === 'note')
      box('note', {
        x,
        y,
        width: 200,
        height: 200,
        hue: pick(HUES),
        text: words(3 + Math.floor(rand() * 6)),
        fontSize: 20,
      });
    else if (kind === 'shape')
      box('shape', {
        shape: pick(['rectangle', 'rounded', 'ellipse'] as const),
        x,
        y,
        width: 160 + Math.round(rand() * 120),
        height: 80 + Math.round(rand() * 60),
        hue: pick(HUES),
        text: words(1 + Math.floor(rand() * 2)),
        fontSize: 16,
      });
    else if (kind === 'text')
      box('text', {
        x,
        y,
        width: 420,
        height: 64,
        hue: null,
        text: words(6 + Math.floor(rand() * 8)),
        fontSize: 24,
      });
    else
      box('image', {
        x,
        y,
        width: 400,
        height: 300,
        hue: 'gray',
        text: '',
        fontSize: 16,
      });
  }

  // Connecteurs : entre deux objets proches (même région ou voisine), comme un schéma.
  const linkable = boxes.filter((b) => b.kind === 'note' || b.kind === 'shape');
  const connectors: RefConnector[] = [];
  for (let i = 0; connectors.length < count(REFERENCE_COUNTS.connectors) && i < 100_000; i++) {
    const a = pick(linkable);
    const b = pick(linkable);
    if (a === b || Math.abs(a.x - b.x) > 2 * REGION || Math.abs(a.y - b.y) > 2 * REGION) continue;
    connectors.push({ id: `k${pad(connectors.length)}`, from: a.id, to: b.id });
  }

  // Tracés : des mots manuscrits de 3 à 6 lettres, en lignes, dans une région ; un sur dix au
  // surligneur. Points tous les 2 à 4 unités, comme un stylet ; 16 à 32 points par tracé.
  const strokes: InkStroke[] = [];
  const total = count(REFERENCE_COUNTS.strokes);
  while (strokes.length < total) {
    const r = region();
    const start = inRegion(r, 120);
    const highlighter = rand() < 0.1;
    const color = highlighter ? pick(HIGHLIGHTERS) : rand() < 0.7 ? AUTO_COLOR : pick(DRAWING_INKS);
    const letters = highlighter ? 1 : 3 + Math.floor(rand() * 4);
    let x = start.x;
    for (let l = 0; l < letters && strokes.length < total; l++) {
      const n = 16 + Math.floor(rand() * 17);
      const points = [];
      let px = x;
      const amplitude = highlighter ? 2 : 10 + rand() * 12;
      for (let k = 0; k < n; k++) {
        px += highlighter ? 8 + rand() * 4 : 1 + rand() * 2.5;
        const py = start.y + Math.sin((k / n) * Math.PI * (2 + rand())) * amplitude;
        points.push({
          x: Math.round(px * 10) / 10,
          y: Math.round(py * 10) / 10,
          p: 0.5,
        });
      }
      strokes.push({
        id: `s${pad(strokes.length)}`,
        tool: highlighter ? 'highlighter' : 'pen',
        color,
        size: highlighter ? 18 : 3,
        points,
      });
      x = px + 6 + rand() * 6;
    }
  }
  return { boxes, connectors, strokes };
}

/**
 * Le tableau de référence dans la forme enregistrée d'un tableau blanc (`WhiteboardContent`,
 * `docs/formats/whiteboard.md`), pour l'ouvrir dans la vraie vue : une image est placée par son
 * centre, un connecteur garde le dernier point connu de ses bouts. Sans clé `z` : le moteur de
 * démonstration range alors par identifiant, cadres d'abord.
 */
export function referenceContent(board: ReferenceBoard): {
  schema: 1;
  background: 'dots';
  items: Record<string, unknown>[];
} {
  const centre = new Map(
    board.boxes.map((b) => [b.id, { x: b.x + b.width / 2, y: b.y + b.height / 2 }]),
  );
  const items: Record<string, unknown>[] = board.boxes.map((b) => {
    const common = { id: b.id, x: b.x, y: b.y, width: b.width, rotate: 0 };
    switch (b.kind) {
      case 'frame':
        return { ...common, type: 'frame', height: b.height, title: b.text, hue: null };
      case 'note':
        return {
          ...common,
          type: 'note',
          height: b.height,
          hue: b.hue,
          text: b.text,
          fontSize: b.fontSize,
        };
      case 'shape':
        return {
          ...common,
          type: 'shape',
          shape: b.shape ?? 'rounded',
          height: b.height,
          hue: b.hue,
          fill: true,
          text: b.text,
        };
      case 'text':
        return { ...common, type: 'text', text: b.text, fontSize: b.fontSize, font: 'inter' };
      default:
        return {
          id: b.id,
          type: 'image',
          ref: `${b.id}.png`,
          x: b.x + b.width / 2,
          y: b.y + b.height / 2,
          width: b.width,
          ratio: b.height / b.width,
          rotate: 0,
        };
    }
  });
  for (const c of board.connectors)
    items.push({
      id: c.id,
      type: 'connector',
      from: { item: c.from, point: centre.get(c.from) },
      to: { item: c.to, point: centre.get(c.to) },
      path: 'straight',
      arrow: 'none',
    });
  for (const stroke of board.strokes) items.push({ ...stroke, type: 'stroke' });
  return { schema: 1, background: 'dots', items };
}

/**
 * Le même tableau, tout son texte mis en forme (issue 703) : un mot sur trois en gras, en italique
 * ou barré, et une ligne sur deux dans une liste. Le pire cas : personne n'écrit ainsi partout.
 */
export const referenceRich = (items: readonly Record<string, unknown>[]) =>
  items.map((item) => {
    if (typeof item.text !== 'string' || !item.text) return item;
    const rich = item.text.split('\n').map((line, n) => ({
      ...(n % 2 === 0 && { list: ['check', 'bullet', 'number'][(n / 2) % 3] }),
      runs: (line.match(/\S+\s*/g) ?? []).map((text, i) => ({
        text,
        ...(i % 3 === 0 && { [['bold', 'italic', 'strike'][(i / 3) % 3]]: true }),
      })),
    }));
    return { ...item, rich };
  });

/**
 * Décorations en plus du tableau de référence (#701) : autocollants, washi tapes et tampons. Une
 * moitié est répartie sur tout le plan, comme le reste ; l'autre est serrée autour de la vue de
 * départ, là où passent le déplacement et le zoom du banc : le pire cas à l'écran.
 */
export function referenceDecorations(count: number, seed = 701): Record<string, unknown>[] {
  const rand = random(seed);
  const pick = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)];
  return Array.from({ length: count }, (_, i) => {
    const near = i % 2 === 0;
    const centre = near
      ? { x: -700 + rand() * 3300, y: -500 + rand() * 2000 }
      : {
          x: PLANE_LEFT + rand() * REGION_COLS * REGION,
          y: PLANE_TOP + rand() * REGION_ROWS * REGION,
        };
    const decor = pick(['sticker', 'washi', 'stamp'] as const);
    const motif =
      decor === 'sticker'
        ? pick(STICKER_IDS)
        : decor === 'washi'
          ? pick(WASHI)
          : pick(STAMPS.filter((stamp) => stamp !== 'date'));
    return newDecoration(decor, motif, pick(TONES), centre, `z${pad(i)}`).raw;
  });
}
