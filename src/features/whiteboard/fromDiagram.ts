import { isStroke } from '@/features/diagram/board';
import type { DiagramContent, DiagramEdge, DiagramNode } from '@/features/diagram/model';
import { withPoints } from './connectors';
import { insidePlane } from './geometry';
import {
  objectBox,
  readConnector,
  readObject,
  SIDES,
  strokeBox,
  type BoardObject,
  type RawItem,
  type Side,
} from './model';

/*
 * Conversion d'un diagramme en mode `board` en tableau blanc (ADR 0023 § 5, lot W1.6) : une
 * fonction pure, de `DiagramContent` (tel que `readDiagram` le rend) vers la forme d'échange d'un
 * tableau (`docs/formats/whiteboard.md`), plus le compte rendu de ce qui a été converti. Sans
 * React ni moteur : le tableau est créé ensuite, en une fois, par le cœur
 * (`whiteboards_create_beside`), qui range les objets et écrit leurs clés `z`.
 *
 * Rien n'est recalculé (§ 3 : même repère, mêmes coordonnées) et rien n'est perdu. Les règles,
 * une par cas (« Constats du lot W1.6 » de l'ADR) :
 *
 * - **Formes** : `note` → post-it, `container` → cadre (texte → titre), `text` → texte, toute
 *   autre forme → `shape` avec le même identifiant de bibliothèque, connu ou non.
 * - **Empilement** : `items` va du fond vers le devant, sans clé `z` (le cœur les écrit, ADR
 *   0006) : les liens d'abord, puis les formes dans l'ordre de `nodes`, cadres compris, puis les
 *   entrées de `ink` dans leur ordre. C'est l'écran d'un diagramme : React Flow dessine les
 *   liens sous les formes, les formes dans leur ordre, et l'encre au-dessus de tout.
 * - **Identifiants** : un tableau refuse un objet nommé deux fois. Formes, liens et tracés d'un
 *   diagramme n'ont pas de noms distincts entre eux : le premier à porter un nom le garde (les
 *   formes d'abord, puis les liens, puis l'encre) ; un nom vide, déjà pris, ou visé par un bout
 *   de lien sans être celui d'une forme, devient `<nom>~<n>`, un nom que rien d'autre ne porte
 *   ni ne vise. Un bout de lien suit la première forme qui portait son nom.
 * - **Sans équivalent** : ce qu'une forme, un lien ou un tracé porte et que son objet du tableau
 *   n'a pas (repli et côté d'une carte mentale, hauteur d'un texte, taille du texte d'un cadre,
 *   valeur d'un type inattendu, champ d'une version plus récente) est gardé tel quel dans un
 *   champ `diagram` de l'objet : un champ inconnu d'un objet connu, que le tableau garde à
 *   chaque écriture. Le compte rendu compte ces objets, sauf un texte qui ne garde que la hauteur
 *   de sa boîte (tout texte en a une). Une entrée de `ink` illisible, elle, n'a pas d'objet : elle devient un objet
 *   inconnu (`diagramInk`), jamais dessiné, comme dans le diagramme.
 */

/** Version du format écrite (`docs/formats/whiteboard.md`). */
const WHITEBOARD_SCHEMA = 1;
/** Taille du texte d'une forme de diagramme sans `style.fontSize` (`diagram.css`, `.dg-node`). */
const DIAGRAM_FONT_SIZE = 14;
/** Type de l'objet inconnu qui garde une entrée d'encre illisible. */
export const UNREADABLE_INK = 'diagramInk';

/** Ce que la conversion a fait, pour le dire à l'utilisateur. */
export interface ConversionReport {
  /** Objets créés, par type du tableau. */
  notes: number;
  frames: number;
  texts: number;
  shapes: number;
  connectors: number;
  strokes: number;
  /** Entrées de `ink` illisibles, devenues des objets inconnus : gardées, non dessinées. */
  unreadableInk: number;
  /** Liens dont un bout ne vise aucune forme : gardés, non tracés, comme dans le diagramme. */
  looseConnectors: number;
  /** Formes dont un côté est négatif : gardées avec leurs nombres, non dessinées. */
  unsized: number;
  /**
   * Objets qui gardent, dans leur champ `diagram`, ce qui n'a pas d'équivalent. La hauteur de la
   * boîte d'un texte n'y compte pas : tout texte en garde une, et ce n'est pas un réglage.
   */
  withExtras: number;
  /** Formes et tracés au-delà des bornes du plan : gardés où ils sont. */
  outside: number;
}

export interface BoardConversion {
  /** Le tableau entier ; `items` du fond vers le devant, sans clé `z`. */
  content: { schema: number; background: string; items: RawItem[] };
  report: ConversionReport;
}

const isRecord = (v: unknown): v is RawItem => !!v && typeof v === 'object' && !Array.isArray(v);
const isHue = (v: unknown): v is string => typeof v === 'string' && /^[a-z]+$/.test(v);
const isSide = (v: unknown): v is Side => SIDES.includes(v as Side);
const absent = (v: unknown) => v === undefined || v === null;

/** L'objet, avec ce qui n'a pas d'équivalent dans son champ `diagram` (absent s'il n'y a rien). */
function withExtras(item: RawItem, extras: RawItem): RawItem {
  return Object.keys(extras).length ? { ...item, diagram: extras } : item;
}

/** Champs d'un objet que la conversion ne lit pas : ceux d'une version plus récente, ou d'un autre mode. */
function unread(source: object, read: readonly string[]): RawItem {
  const rest: RawItem = {};
  for (const [key, value] of Object.entries(source)) if (!read.includes(key)) rest[key] = value;
  return rest;
}

type Target = 'note' | 'frame' | 'text' | 'shape';
const targetOf = (shape: string): Target =>
  shape === 'note' ? 'note' : shape === 'container' ? 'frame' : shape === 'text' ? 'text' : 'shape';

/** Une forme du diagramme → son objet du tableau, aux mêmes coordonnées. */
function nodeItem(node: DiagramNode, id: string): RawItem {
  const target = targetOf(node.shape);
  const extras = unread(node, ['id', 'shape', 'x', 'y', 'width', 'height', 'text', 'style']);
  const style: RawItem = isRecord(node.style) ? node.style : {};
  const styleExtras = unread(style, ['hue', 'fontSize', 'bold']);
  // Un style qui n'est pas un objet : gardé tel quel.
  if (!absent(node.style) && !isRecord(node.style)) extras.style = node.style;

  const { x, y, width, height } = node;
  // Teinte : un nom de teinte, connu ou non (`--hue-*`) ; `null` ou rien : celle du type.
  const hue = isHue(style.hue) ? style.hue : null;
  if (!absent(style.hue) && !isHue(style.hue)) styleExtras.hue = style.hue;
  // Taille du texte : celle que le diagramme montre. Une valeur qu'il ne sait pas lire (nulle,
  // négative, pas un nombre) y vaut sa taille par défaut.
  const sized =
    typeof style.fontSize === 'number' && Number.isFinite(style.fontSize) && style.fontSize > 0;
  if (!absent(style.fontSize) && !sized) styleExtras.fontSize = style.fontSize;
  // Gras : le diagramme le lit comme vrai ou faux, quelle que soit la valeur.
  const bold = !!style.bold;
  if (!absent(style.bold) && typeof style.bold !== 'boolean') styleExtras.bold = style.bold;

  let item: RawItem;
  if (target === 'frame') {
    // Un cadre n'a ni taille de texte ni gras (§ 3) : gardés à part s'ils étaient réglés.
    if (sized) styleExtras.fontSize = style.fontSize;
    if (style.bold === true) styleExtras.bold = true;
    item = { id, type: 'frame', x, y, width, height, title: node.text, hue };
  } else if (target === 'note') {
    item = {
      id,
      type: 'note',
      x,
      y,
      width,
      height,
      rotate: 0,
      // Une note sans teinte est jaune dans un diagramme ; un post-it sans teinte aussi.
      hue: hue ?? 'yellow',
      text: node.text,
      // Écrite même par défaut : un post-it sans taille écrit en 20, une note de diagramme en 14.
      fontSize: sized ? style.fontSize : DIAGRAM_FONT_SIZE,
      bold,
    };
  } else if (target === 'text') {
    // Un texte du tableau grandit vers le bas : pas de hauteur. Celle du diagramme est gardée.
    extras.height = height;
    item = {
      id,
      type: 'text',
      x,
      y,
      width,
      text: node.text,
      fontSize: sized ? style.fontSize : DIAGRAM_FONT_SIZE,
      hue,
      rotate: 0,
      bold,
    };
  } else {
    item = {
      id,
      type: 'shape',
      shape: node.shape,
      x,
      y,
      width,
      height,
      rotate: 0,
      hue,
      fill: true,
      text: node.text,
      bold,
      // Sans réglage, une forme écrit en 14 des deux côtés : rien à écrire.
      ...(sized && { fontSize: style.fontSize }),
    };
  }
  if (Object.keys(styleExtras).length) extras.style = styleExtras;
  return withExtras(item, extras);
}

/**
 * Un lien du diagramme → un connecteur, sans ses derniers points (`withPoints` les pose ensuite).
 * Chaque réglage vaut ce que le diagramme montre : un tracé qui n'est ni droit ni courbe est à
 * angles droits, une flèche qui n'est ni « aucune » ni « les deux » est à l'arrivée. Une valeur
 * que le tableau lirait autrement est gardée à part.
 */
function edgeItem(edge: DiagramEdge, id: string, from: string | null, to: string | null): RawItem {
  const raw = edge as unknown as RawItem;
  const extras = unread(edge, [
    'id',
    'source',
    'target',
    'sourceSide',
    'targetSide',
    'label',
    'path',
    'arrow',
    'dashed',
    'hue',
  ]);
  const end = (item: string | null, side: unknown, key: string): RawItem => {
    if (!absent(side) && !isSide(side)) extras[key] = side;
    return { ...(item !== null && { item }), ...(isSide(side) && { side }) };
  };
  const path =
    raw.path === 'straight' || raw.path === 'curve' || raw.path === 'step' ? raw.path : 'step';
  if (!absent(raw.path) && raw.path !== path) extras.path = raw.path;
  const arrow = raw.arrow === 'none' || raw.arrow === 'both' ? raw.arrow : 'end';
  if (!absent(raw.arrow) && raw.arrow !== arrow) extras.arrow = raw.arrow;
  if (!absent(raw.dashed) && typeof raw.dashed !== 'boolean') extras.dashed = raw.dashed;
  if (!absent(raw.hue) && !isHue(raw.hue)) extras.hue = raw.hue;
  if (!absent(raw.label) && typeof raw.label !== 'string') extras.label = raw.label;
  return withExtras(
    {
      id,
      type: 'connector',
      from: end(from, raw.sourceSide, 'sourceSide'),
      to: end(to, raw.targetSide, 'targetSide'),
      path,
      arrow,
      dashed: !!raw.dashed,
      hue: isHue(raw.hue) ? raw.hue : null,
      label: typeof raw.label === 'string' ? raw.label : '',
    },
    extras,
  );
}

/**
 * Une entrée de `ink` → un tracé du tableau (un `InkStroke` des deux côtés : ses champs, connus
 * ou non, passent tels quels, ses points ne sont pas recopiés), ou un objet inconnu si le
 * diagramme ne sait pas la lire (`isStroke`), où elle est gardée entière.
 */
function inkItem(entry: unknown, id: string): RawItem {
  if (!isStroke(entry)) return { id, type: UNREADABLE_INK, entry };
  // `type`, `z` et `diagram` ont un sens dans un tableau : ceux de l'entrée sont gardés à part.
  const { type, z, diagram, ...stroke } = entry as unknown as RawItem;
  const extras: RawItem = {};
  if (type !== undefined) extras.type = type;
  if (z !== undefined) extras.z = z;
  if (diagram !== undefined) extras.diagram = diagram;
  return withExtras({ ...stroke, id, type: 'stroke' }, extras);
}

/**
 * Le tableau blanc d'un diagramme en mode `board`, et ce qui a été converti. Ne lit que ce que
 * `readDiagram` a rendu : chaque forme a un identifiant (un texte), une position et une taille en
 * nombres finis ; chaque lien, un identifiant et deux bouts (des textes).
 */
export function boardToWhiteboard(diagram: DiagramContent): BoardConversion {
  const { nodes, edges, ink } = diagram;

  // Noms portés ou visés dans le diagramme : un nom dérivé n'en reprend aucun.
  const known = new Set<string>();
  for (const node of nodes) known.add(node.id);
  for (const edge of edges) known.add(edge.id).add(edge.source).add(edge.target);
  for (const entry of ink) if (isRecord(entry) && typeof entry.id === 'string') known.add(entry.id);
  // Noms que visent les bouts des liens : réservés aux formes.
  const aimed = new Set<string>();
  for (const edge of edges) aimed.add(edge.source).add(edge.target);
  const taken = new Set<string>();
  const name = (wanted: string, fallback: string, isNode: boolean): string => {
    let id = wanted;
    if (!wanted || taken.has(wanted) || (!isNode && aimed.has(wanted))) {
      const base = wanted || fallback;
      let n = wanted ? 2 : 1;
      do id = `${base}~${n++}`;
      while (taken.has(id) || known.has(id));
    }
    taken.add(id);
    return id;
  };

  const report: ConversionReport = {
    notes: 0,
    frames: 0,
    texts: 0,
    shapes: 0,
    connectors: 0,
    strokes: 0,
    unreadableInk: 0,
    looseConnectors: 0,
    unsized: 0,
    withExtras: 0,
    outside: 0,
  };
  const counters = { note: 'notes', frame: 'frames', text: 'texts', shape: 'shapes' } as const;

  // Formes, dans leur ordre. Un bout de lien suit la première forme qui portait son nom.
  const firstNamed = new Map<string, string>();
  const objects = new Map<string, BoardObject>();
  const heights = new Map<string, number>();
  const shapes: RawItem[] = [];
  for (const node of nodes) {
    const id = name(node.id, 'node', true);
    if (!firstNamed.has(node.id)) firstNamed.set(node.id, id);
    const item = nodeItem(node, id);
    shapes.push(item);
    const target = targetOf(node.shape);
    report[counters[target]]++;
    const object = readObject(item);
    if (!object) {
      // Un côté négatif : le tableau garde l'objet et ne le dessine pas.
      report.unsized++;
      continue;
    }
    objects.set(id, object);
    // L'accroche d'un texte : à la hauteur de sa boîte dans le diagramme, la seule connue ici.
    if (target === 'text') heights.set(id, Math.max(0, node.height));
    if (!insidePlane(objectBox({ ...object, height: object.height ?? Math.max(0, node.height) })))
      report.outside++;
  }

  // Liens. Leurs derniers points connus sont les accroches de leurs formes (§ 3).
  const find = (id: string) => objects.get(id) ?? null;
  const measure = (object: BoardObject) => heights.get(object.id) ?? null;
  const connectors: RawItem[] = [];
  for (const edge of edges) {
    const id = name(edge.id, 'edge', false);
    const end = (aim: string) => firstNamed.get(aim) ?? (aim ? aim : null);
    const item = edgeItem(edge, id, end(edge.source), end(edge.target));
    const connector = readConnector(item);
    const loose = !firstNamed.has(edge.source) || !firstNamed.has(edge.target);
    report.connectors++;
    if (loose) report.looseConnectors++;
    connectors.push(connector ? withPoints(connector, find, measure).raw : item);
  }

  // Encre, dans son ordre : le tableau peint les surligneurs sous les stylos, comme le diagramme.
  const traces: RawItem[] = [];
  for (const entry of ink) {
    const wanted = isRecord(entry) && typeof entry.id === 'string' ? entry.id : '';
    const id = name(wanted, 'ink', false);
    const item = inkItem(entry, id);
    traces.push(item);
    if (item.type !== 'stroke') {
      report.unreadableInk++;
      continue;
    }
    report.strokes++;
    const stroke = entry as { points: { x: number; y: number; p: number }[]; size: number };
    if (!insidePlane(strokeBox(stroke.points, stroke.size))) report.outside++;
  }

  const items = [...connectors, ...shapes, ...traces];
  report.withExtras = items.filter((item) => {
    if (!isRecord(item.diagram)) return 'diagram' in item;
    const kept = Object.keys(item.diagram);
    return !(item.type === 'text' && kept.length === 1 && kept[0] === 'height');
  }).length;
  return {
    // Fond à points : celui du canevas d'un diagramme.
    content: { schema: WHITEBOARD_SCHEMA, background: 'dots', items },
    report,
  };
}

/** Rien de particulier à dire : tout a un équivalent, dessiné, dans le plan. */
export const isPlainReport = (report: ConversionReport) =>
  !report.unreadableInk &&
  !report.looseConnectors &&
  !report.unsized &&
  !report.withExtras &&
  !report.outside;
