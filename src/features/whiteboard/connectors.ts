import { linkPath, type Anchor, type Link, type LinkPoint } from '@/features/diagram/edgeGeometry';
import type { DiagramHue } from '@/features/diagram/model';
import { pointInPolygon, transformPoint, type Point, type Transform } from '@/features/ink/lasso';
import {
  readConnector,
  type BoardConnector,
  type BoardObject,
  type ConnectorArrow,
  type ConnectorEnd,
  type ConnectorPath,
  type RawItem,
  type Side,
} from './model';
import { centreOf, heightOf } from './objects';

/*
 * Connecteurs du tableau blanc (ADR 0023 § 3 et § 8, lot W1.4), en fonctions pures : où un
 * connecteur s'accroche, son tracé, ce qui le touche, et l'objet JSON à écrire quand on le crée,
 * le règle, le rattache ou le copie. Comme pour les objets (`objects.ts`), chaque fonction part
 * de l'objet enregistré (`raw`) : un champ que cette version ne connaît pas repart avec lui.
 *
 * Le tracé est celui des diagrammes (`linkPath`, `diagram/edgeGeometry.ts`). Ce qui est propre au
 * tableau : un objet peut être tourné (l'accroche tourne avec lui), un bout peut ne viser aucun
 * objet connu ici, et chaque bout garde son dernier point connu (`point`).
 *
 * Règles (une par cas, écrites dans l'ADR, « Constats du lot W1.4 ») :
 * - un bout sans côté choisi s'accroche au côté qui fait face à l'autre bout ;
 * - un bout dont l'objet n'est pas connu ici va à son dernier point connu ;
 * - un connecteur ne relie jamais un objet à lui-même (rien n'est créé, rien n'est rattaché) ;
 * - un bout lâché dans le vide ne crée ni ne rattache rien : un connecteur relie deux objets.
 *
 * Ce n'est pas une règle d'intégrité (ADR 0006) : le cœur garde un connecteur tel qu'on le lui
 * donne, et dit seul quels bouts ont disparu.
 */

/** Objet connu ici par son identifiant ; `null` ou rien : pas lu, ou disparu. */
export type Resolve = (id: string) => BoardObject | null | undefined;
/** Hauteur affichée d'un texte ; `null` : pas monté. */
export type Measure = (object: BoardObject) => number | null;

export const ENDS = ['from', 'to'] as const;
export type EndName = (typeof ENDS)[number];
export const otherEnd = (end: EndName): EndName => (end === 'from' ? 'to' : 'from');

const NORMALS: Record<Side, readonly [number, number]> = {
  top: [0, -1],
  right: [1, 0],
  bottom: [0, 1],
  left: [-1, 0],
};

const isRecord = (v: unknown): v is RawItem => !!v && typeof v === 'object' && !Array.isArray(v);
const round = (n: number) => Math.round(n * 10) / 10;
const radians = (degrees: number) => (degrees * Math.PI) / 180;

/** Le connecteur relu depuis ce que l'on va écrire, avec la clé affichée de celui d'avant. */
function reread(raw: RawItem, from?: BoardConnector): BoardConnector {
  const connector = readConnector(raw);
  // i18n-ignore : erreur de programmation, jamais affichée.
  if (!connector) throw new Error('connecteur du tableau illisible');
  return from ? { ...connector, z: from.z } : connector;
}

/** Accroche au milieu d'un côté de l'objet, rotation comprise, et direction sortante. */
export function sideAnchor(object: BoardObject, side: Side, measured?: number | null): Anchor {
  const centre = centreOf(object, measured);
  const [nx, ny] = NORMALS[side];
  const lx = (nx * object.width) / 2;
  const ly = (ny * heightOf(object, measured)) / 2;
  // Sans rotation, les nombres exacts : le tracé à angles droits lit la direction telle quelle.
  if (!object.rotate) return { x: centre.x + lx, y: centre.y + ly, dx: nx, dy: ny };
  const cos = Math.cos(radians(object.rotate));
  const sin = Math.sin(radians(object.rotate));
  return {
    x: centre.x + lx * cos - ly * sin,
    y: centre.y + lx * sin + ly * cos,
    dx: nx * cos - ny * sin,
    dy: nx * sin + ny * cos,
  };
}

/**
 * Côté de l'objet qui fait face à un point, dans le repère de l'objet (sa rotation comprise).
 * Pour deux objets droits, c'est `facingSides` des diagrammes : le plus grand écart décide, et à
 * égalité le côté du haut ou du bas.
 */
export function facingSide(object: BoardObject, toward: Point, measured?: number | null): Side {
  const centre = centreOf(object, measured);
  const dx = toward.x - centre.x;
  const dy = toward.y - centre.y;
  const cos = Math.cos(radians(-object.rotate));
  const sin = Math.sin(radians(-object.rotate));
  const lx = object.rotate ? dx * cos - dy * sin : dx;
  const ly = object.rotate ? dx * sin + dy * cos : dy;
  if (Math.abs(lx) > Math.abs(ly)) return lx > 0 ? 'right' : 'left';
  return ly > 0 ? 'bottom' : 'top';
}

/**
 * Côté dont l'accroche est à moins de `reach` (unités du plan) du point ; `null` : aucun, le
 * côté restera celui qui fait face à l'autre bout. C'est ainsi qu'un bout lâché sur une accroche
 * choisit son côté.
 */
export function sideNear(
  object: BoardObject,
  point: Point,
  reach: number,
  measured?: number | null,
): Side | null {
  let best: Side | null = null;
  let nearest = reach;
  for (const side of Object.keys(NORMALS) as Side[]) {
    const anchor = sideAnchor(object, side, measured);
    const distance = Math.hypot(anchor.x - point.x, anchor.y - point.y);
    if (distance <= nearest) {
      nearest = distance;
      best = side;
    }
  }
  return best;
}

/** Bout sans objet connu ici : son dernier point, tourné vers son ancien côté ou vers l'autre bout. */
function looseAnchor(end: ConnectorEnd, point: Point, toward: Point): Anchor {
  if (end.side) {
    const [dx, dy] = NORMALS[end.side];
    return { x: point.x, y: point.y, dx, dy };
  }
  const length = Math.hypot(toward.x - point.x, toward.y - point.y);
  if (!length) return { x: point.x, y: point.y, dx: 1, dy: 0 };
  return {
    x: point.x,
    y: point.y,
    dx: (toward.x - point.x) / length,
    dy: (toward.y - point.y) / length,
  };
}

/** Direction ramenée à l'axe le plus proche : le tracé à angles droits ne connaît que ceux-là. */
function squared(anchor: Anchor): Anchor {
  if (Math.abs(anchor.dx) >= Math.abs(anchor.dy))
    return { ...anchor, dx: anchor.dx < 0 ? -1 : 1, dy: 0 };
  return { ...anchor, dx: 0, dy: anchor.dy < 0 ? -1 : 1 };
}

/**
 * Accroches des deux bouts d'un connecteur ; `null` si un bout n'a ni objet connu ici ni dernier
 * point (rien à tracer). `find` rend l'objet tel qu'il est montré : pendant un geste, l'objet
 * déplacé, pour que le connecteur le suive.
 */
export function connectorAnchors(
  connector: BoardConnector,
  find: Resolve,
  measure: Measure,
): { from: Anchor; to: Anchor } | null {
  const objects = ENDS.map((end) => {
    const id = connector[end].item;
    return id ? (find(id) ?? null) : null;
  });
  const heights = objects.map((object) => (object ? measure(object) : null));
  // Point de repère de chaque bout : le centre de son objet, sinon son dernier point connu.
  const marks = ENDS.map((end, n) => {
    const object = objects[n];
    return object ? centreOf(object, heights[n]) : connector[end].point;
  });
  const [markFrom, markTo] = marks;
  if (!markFrom || !markTo) return null;
  const anchors = ENDS.map((end, n) => {
    const object = objects[n];
    const toward = n ? markFrom : markTo;
    const anchor = object
      ? sideAnchor(
          object,
          connector[end].side ?? facingSide(object, toward, heights[n]),
          heights[n],
        )
      : looseAnchor(connector[end], n ? markTo : markFrom, toward);
    return connector.path === 'step' ? squared(anchor) : anchor;
  });
  return { from: anchors[0], to: anchors[1] };
}

/** Tracé d'un connecteur, tel qu'il se dessine ; `null` : rien à tracer. */
export function connectorLink(
  connector: BoardConnector,
  find: Resolve,
  measure: Measure,
): Link | null {
  const anchors = connectorAnchors(connector, find, measure);
  return anchors && linkPath(anchors.from, anchors.to, connector.path);
}

/** Segments d'une courbe, pour la toucher : assez pour ne pas s'en écarter d'un pixel. */
const CURVE_STEPS = 24;

/** Le tracé en ligne brisée : ses sommets, ou la courbe découpée en segments. */
export function linkPolyline(link: Link, path: ConnectorPath): LinkPoint[] {
  if (path !== 'curve' || link.via.length !== 4) return link.via;
  const [a, c1, c2, b] = link.via;
  return Array.from({ length: CURVE_STEPS + 1 }, (_, n) => {
    const t = n / CURVE_STEPS;
    const u = 1 - t;
    const k0 = u * u * u;
    const k1 = 3 * u * u * t;
    const k2 = 3 * u * t * t;
    const k3 = t * t * t;
    return {
      x: k0 * a.x + k1 * c1.x + k2 * c2.x + k3 * b.x,
      y: k0 * a.y + k1 * c1.y + k2 * c2.y + k3 * b.y,
    };
  });
}

/** Distance d'un point à une ligne brisée. */
export function distanceToLine(points: readonly LinkPoint[], point: Point): number {
  let nearest = Infinity;
  for (let n = 1; n < points.length; n++) {
    const a = points[n - 1];
    const b = points[n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const length = dx * dx + dy * dy;
    const t = length
      ? Math.min(1, Math.max(0, ((point.x - a.x) * dx + (point.y - a.y) * dy) / length))
      : 0;
    nearest = Math.min(nearest, Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy)));
  }
  return points.length === 1 ? Math.hypot(point.x - points[0].x, point.y - points[0].y) : nearest;
}

/**
 * Connecteur à moins de `reach` d'un point : celui du dessus d'abord (`connectors` est dans
 * l'ordre d'empilement) ; `null` : aucun.
 */
export function connectorAt(
  connectors: readonly BoardConnector[],
  point: Point,
  reach: number,
  find: Resolve,
  measure: Measure,
): BoardConnector | null {
  for (let n = connectors.length - 1; n >= 0; n--) {
    const link = connectorLink(connectors[n], find, measure);
    if (link && distanceToLine(linkPolyline(link, connectors[n].path), point) <= reach)
      return connectors[n];
  }
  return null;
}

/**
 * Connecteurs pris par une boucle (lasso ou rectangle) : ceux dont le milieu du tracé est dedans,
 * comme un objet l'est par son centre.
 */
export function connectorsInLoop(
  connectors: readonly BoardConnector[],
  loop: readonly Point[],
  find: Resolve,
  measure: Measure,
): string[] {
  if (loop.length < 3) return [];
  return connectors
    .filter((connector) => {
      const link = connectorLink(connector, find, measure);
      return !!link && pointInPolygon(link.mid, loop as Point[]);
    })
    .map((connector) => connector.id);
}

/** Le bout enregistré, avec un autre point : ses champs inconnus, et ceux de son point, restent. */
function endWithPoint(rawEnd: RawItem, point: Point): RawItem {
  const old = isRecord(rawEnd.point) ? rawEnd.point : {};
  return { ...rawEnd, point: { ...old, x: round(point.x), y: round(point.y) } };
}

/**
 * Le connecteur avec le dernier point connu de ses bouts remis à jour (§ 3 : « réécrit à chaque
 * écriture du connecteur »). Seul un bout dont l'objet est connu ici est réécrit : sans lui, le
 * point enregistré est ce que l'on sait de mieux. Le même connecteur si rien ne change.
 */
export function withPoints(
  connector: BoardConnector,
  find: Resolve,
  measure: Measure,
): BoardConnector {
  const anchors = connectorAnchors(connector, find, measure);
  if (!anchors) return connector;
  let raw = connector.raw;
  for (const end of ENDS) {
    const { item, point } = connector[end];
    const rawEnd = connector.raw[end];
    if (!item || !find(item) || !isRecord(rawEnd)) continue;
    const next = { x: round(anchors[end].x), y: round(anchors[end].y) };
    if (point && point.x === next.x && point.y === next.y) continue;
    raw = { ...raw, [end]: endWithPoint(rawEnd, next) };
  }
  return raw === connector.raw ? connector : reread(raw, connector);
}

/** Bout d'un connecteur neuf : l'objet visé, et son côté s'il est choisi. */
export interface NewEnd {
  item: string;
  side?: Side | null;
}

/**
 * Connecteur neuf entre deux objets, sans clé `z` (le cœur le pose devant) : courbe, flèche à
 * l'arrivée. `null` pour un objet relié à lui-même. Ses points sont posés par `withPoints`.
 */
export function newConnector(from: NewEnd, to: NewEnd, id?: string): BoardConnector | null {
  if (from.item === to.item) return null;
  const end = ({ item, side }: NewEnd): RawItem => (side ? { item, side } : { item });
  return reread({
    id: id ?? crypto.randomUUID(),
    type: 'connector',
    from: end(from),
    to: end(to),
    path: 'curve',
    arrow: 'end',
    dashed: false,
    hue: null,
    label: '',
  });
}

/** Ce que la barre de la sélection règle d'un connecteur. */
export interface ConnectorStyle {
  path?: ConnectorPath;
  arrow?: ConnectorArrow;
  dashed?: boolean;
  hue?: DiagramHue | null;
}

/**
 * Applique un style à un connecteur. Un champ déjà à la valeur montrée n'est pas réécrit : un
 * tracé que cette version dessine en courbe faute de le connaître reste ce qu'il est.
 */
export function restyleConnector(connector: BoardConnector, style: ConnectorStyle): BoardConnector {
  const raw: RawItem = { ...connector.raw };
  let changed = false;
  for (const key of ['path', 'arrow', 'dashed', 'hue'] as const) {
    const value = style[key];
    if (value === undefined || connector[key] === value) continue;
    raw[key] = value;
    changed = true;
  }
  return changed ? reread(raw, connector) : connector;
}

/** L'étiquette d'un connecteur, changée. */
export function relabelConnector(connector: BoardConnector, label: string): BoardConnector {
  if (connector.label === label) return connector;
  return reread({ ...connector.raw, label }, connector);
}

/**
 * Rattache un bout à un autre objet, sur un côté choisi ou sur celui qui fait face (`null`). Le
 * même connecteur si rien ne change, ou si les deux bouts viseraient le même objet.
 */
export function reattachConnector(
  connector: BoardConnector,
  end: EndName,
  item: string,
  side: Side | null,
): BoardConnector {
  if (connector[otherEnd(end)].item === item) return connector;
  if (connector[end].item === item && connector[end].side === side) return connector;
  const old = connector.raw[end];
  const { side: _side, ...rest } = isRecord(old) ? old : {};
  return reread(
    { ...connector.raw, [end]: { ...rest, item, ...(side ? { side } : {}) } },
    connector,
  );
}

/**
 * Copie d'un connecteur, sous un nouvel identifiant et sans clé `z`. `ids` : identifiants des
 * objets copiés avec lui. Un bout dont l'objet est copié vise la copie ; un autre reste sur
 * l'objet d'origine tant que `stays` dit qu'il est dans ce tableau, et suit sinon la copie comme
 * un bout sans objet (collage dans un autre tableau, bout disparu).
 */
export function copyConnector(
  connector: BoardConnector,
  ids: ReadonlyMap<string, string>,
  offset: Point,
  stays: (item: string) => boolean,
  id?: string,
): BoardConnector {
  const { z: _z, ...raw } = connector.raw;
  const copy: RawItem = { ...raw, id: id ?? crypto.randomUUID() };
  for (const end of ENDS) {
    const rawEnd = raw[end];
    if (!isRecord(rawEnd)) continue;
    const { item, point } = connector[end];
    const copied = item ? ids.get(item) : undefined;
    const moves = copied !== undefined || !item || !stays(item);
    const moved =
      moves && point
        ? endWithPoint(rawEnd, { x: point.x + offset.x, y: point.y + offset.y })
        : rawEnd;
    copy[end] = copied !== undefined ? { ...moved, item: copied } : moved;
  }
  return reread(copy);
}

/**
 * Transformation d'une sélection appliquée à un connecteur : il n'a pas de place à lui, il suit
 * ses objets. Seul le dernier point d'un bout sans objet (`loose`) se déplace avec la sélection.
 * Le même connecteur si rien ne bouge.
 */
export function transformConnector(
  connector: BoardConnector,
  t: Transform,
  loose: (end: ConnectorEnd) => boolean,
): BoardConnector {
  let raw = connector.raw;
  for (const end of ENDS) {
    const now = connector[end];
    const rawEnd = connector.raw[end];
    if (!now.point || !isRecord(rawEnd) || !loose(now)) continue;
    const moved = transformPoint(now.point, t);
    if (round(moved.x) === now.point.x && round(moved.y) === now.point.y) continue;
    raw = { ...raw, [end]: endWithPoint(rawEnd, moved) };
  }
  return raw === connector.raw ? connector : reread(raw, connector);
}

/** Le connecteur sans sa clé `z` : le cœur lui en donne une à la place demandée (`places`). */
export function unstackedConnector(connector: BoardConnector): BoardConnector {
  const { z: _z, ...raw } = connector.raw;
  return { ...reread(raw), z: '' };
}

/**
 * Caractères d'une étiquette montrés sur le tracé : au-delà, elle finit par des points de
 * suspension (docs/UI.md § 4), pour ne pas déborder sur les objets qu'elle relie. Le texte
 * entier reste dans son champ et dans le nom lu. Environ 200 unités à la taille de l'étiquette
 * (12 unités, une lettre comptée à 0,55 de sa hauteur, comme les exports des diagrammes).
 */
export const LABEL_CHARACTERS = 30;

/** L'étiquette telle qu'elle se montre sur le tracé, coupée entre deux caractères si besoin. */
export function shownLabel(label: string): string {
  const characters = [...label];
  if (characters.length <= LABEL_CHARACTERS) return label;
  return `${characters
    .slice(0, LABEL_CHARACTERS - 1)
    .join('')
    .trimEnd()}…`;
}

/** Côté d'une poignée de bout, et sa plus grande zone de toucher autour (pixels). */
export const END_HANDLE = 14;
const END_REACH = 15;

/**
 * Marge de toucher autour d'une poignée de bout, pour deux bouts distants de `distance` pixels à
 * l'écran : 44 px de zone en tout, moins quand les deux zones se recouvriraient (connecteur court).
 */
export const endReach = (distance: number) =>
  Math.max(0, Math.min(END_REACH, Math.floor((distance - END_HANDLE) / 2)));
