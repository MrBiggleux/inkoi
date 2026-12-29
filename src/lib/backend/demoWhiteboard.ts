import type {
  Bounds,
  RegionKey,
  WhiteboardEnd,
  WhiteboardItemWritten,
  WhiteboardPlace,
  WhiteboardRegion,
  WhiteboardRegionSummary,
  WhiteboardWrite,
  WhiteboardWritten,
} from '../generated/core';
import { BackendError } from './errors';

/**
 * Tableau blanc (ADR 0023) dans le moteur de démonstration : imitation de
 * `crates/inkoi-core/src/whiteboard.rs`, pour que `npm run dev` réponde comme le cœur.
 *
 * - Le cœur reste la source de vérité (ADR 0006) : ce module n'est chargé que par `demo.ts`.
 * - Les deux règles imitées, rangement d'un objet et clé d'empilement, sont tenues par un fichier
 *   de cas que le cœur écrit (`crates/inkoi-core/tests/fixtures/whiteboard_rules.json`) et que
 *   `demoWhiteboard.test.ts` relit : une règle qui change dans le cœur fait échouer cet essai.
 * - Le moteur de démonstration garde le tableau entier dans la page ; les régions y sont
 *   calculées à la lecture. Il n'a ni fusion ni autre appareil : pas de doublon à départager.
 */

/** Côté d'une région, en unités du plan. */
export const REGION_SIZE = 2048;
/** Bornes du plan, sur chaque axe. */
export const PLANE_LIMIT = 1_000_000;
/** Clé qui marque une page légère : le résumé des régions. */
const LIGHT_KEY = 'regions';
/** Second champ de la page légère : les objets visés par un bout de connecteur et absents. */
const LOST_ENDS_KEY = 'lostEnds';
const LINE_HEIGHT = 1.3;
const DEFAULT_FONT_SIZE = 16;

type Item = Record<string, unknown>;

const isRecord = (v: unknown): v is Item => !!v && typeof v === 'object' && !Array.isArray(v);
const number = (item: Item, key: string): number | null => {
  const value = item[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
};
const itemType = (item: Item) => (typeof item.type === 'string' ? item.type : '');
const itemId = (item: unknown): string | null =>
  isRecord(item) && typeof item.id === 'string' && item.id ? item.id : null;
const itemZ = (item: unknown): string | null =>
  isRecord(item) && typeof item.z === 'string' && isValidKey(item.z) ? item.z : null;

/** Cadres et connecteurs restent dans l'enveloppe ; ce qui n'est pas un objet JSON aussi. */
const inEnvelope = (item: unknown) =>
  !isRecord(item) || itemType(item) === 'frame' || itemType(item) === 'connector';

export function regionOf(x: number, y: number): RegionKey {
  const axis = (v: number) =>
    Math.floor(Math.min(Math.max(v, -PLANE_LIMIT), PLANE_LIMIT) / REGION_SIZE);
  return { rx: axis(x), ry: axis(y) };
}

const around = (cx: number, cy: number, halfWidth: number, halfHeight: number): Bounds => ({
  minX: cx - halfWidth,
  minY: cy - halfHeight,
  maxX: cx + halfWidth,
  maxY: cy + halfHeight,
});
const union = (a: Bounds, b: Bounds): Bounds => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
});
const center = (b: Bounds): [number, number] => [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];

function cornerBox(item: Item): Bounds | null {
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((key) => number(item, key));
  if (x === null || y === null || width === null || height === null) return null;
  return { minX: x, minY: y, maxX: x + width, maxY: y + height };
}

function rotated(bounds: Bounds, item: Item): Bounds {
  const angle = ((number(item, 'rotate') ?? 0) * Math.PI) / 180;
  if (angle === 0) return bounds;
  const [cx, cy] = center(bounds);
  const halfWidth = (bounds.maxX - bounds.minX) / 2;
  const halfHeight = (bounds.maxY - bounds.minY) / 2;
  const sin = Math.abs(Math.sin(angle));
  const cos = Math.abs(Math.cos(angle));
  return around(cx, cy, halfWidth * cos + halfHeight * sin, halfWidth * sin + halfHeight * cos);
}

function strokeBox(item: Item): Bounds | null {
  if (!Array.isArray(item.points)) return null;
  const half = Math.abs(number(item, 'size') ?? 0) / 2;
  let bounds: Bounds | null = null;
  for (const point of item.points) {
    if (!isRecord(point)) continue;
    const x = number(point, 'x');
    const y = number(point, 'y');
    if (x === null || y === null) continue;
    const box = around(x, y, half, half);
    bounds = bounds ? union(bounds, box) : box;
  }
  return bounds;
}

function ownBox(item: Item): Bounds | null {
  const x = number(item, 'x');
  const y = number(item, 'y');
  switch (itemType(item)) {
    case 'connector':
      return null;
    case 'stroke':
      return strokeBox(item);
    case 'note':
    case 'shape':
    case 'decoration': {
      const box = cornerBox(item);
      return box && rotated(box, item);
    }
    case 'image': {
      const width = number(item, 'width');
      const ratio = number(item, 'ratio');
      if (x === null || y === null || width === null || ratio === null) return null;
      return rotated(around(x, y, width / 2, (width * ratio) / 2), item);
    }
    case 'text': {
      if (x === null || y === null) return null;
      const line = (number(item, 'fontSize') ?? DEFAULT_FONT_SIZE) * LINE_HEIGHT;
      return { minX: x, minY: y, maxX: x + (number(item, 'width') ?? 0), maxY: y + line };
    }
    default:
      return cornerBox(item);
  }
}

/** Boîte d'un objet d'après ses champs enregistrés, telle quelle. */
function itemBox(item: Item): Bounds | null {
  const kind = itemType(item);
  // Un type connu à la boîte incomplète : sa boîte d'objet inconnu, s'il en a une.
  return ownBox(item) ?? (kind === 'connector' || kind === 'frame' ? null : cornerBox(item));
}

const isFinite = (b: Bounds) => [b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite);

type Placement = { region: RegionKey | null; bounds: Bounds | null };
/**
 * Rangement déjà calculé d'un objet. Un objet enregistré n'est jamais modifié sur place : le même
 * objet a toujours le même rangement. Sans cela, chaque lecture d'un grand tableau recalculerait
 * la boîte de tous ses tracés, sur le fil de l'interface (le cœur, lui, lit des régions rangées).
 */
const placements = new WeakMap<object, Placement>();

/** Où se range un objet (`region` nulle : dans l'enveloppe) et ce qu'il ajoute aux bornes. */
export function placeItem(item: unknown): Placement {
  if (!isRecord(item)) return { region: null, bounds: null };
  const known = placements.get(item);
  if (known) return known;
  const placed = computePlacement(item);
  placements.set(item, placed);
  return placed;
}

function computePlacement(item: Item): Placement {
  const kind = itemType(item);
  // Une boîte dont un côté n'est pas un nombre fini ne compte pas.
  const box = itemBox(item);
  const bounds = box && isFinite(box) ? box : null;
  if (inEnvelope(item)) return { region: null, bounds };
  const [x, y] = !bounds ? [0, 0] : kind === 'text' ? [bounds.minX, bounds.minY] : center(bounds);
  return { region: regionOf(x, y), bounds };
}

/** L'objet dépasse-t-il les bornes du plan ? Un connecteur : par le dernier point de ses bouts. */
export function outsidePlane(item: unknown): boolean {
  if (isRecord(item) && itemType(item) === 'connector')
    return ['from', 'to'].some((end) => {
      const side = item[end];
      const point = isRecord(side) && isRecord(side.point) ? side.point : null;
      return ['x', 'y'].some((axis) => {
        const value = point && number(point, axis);
        return typeof value === 'number' && Math.abs(value) > PLANE_LIMIT;
      });
    });
  const bounds = isRecord(item) ? itemBox(item) : null;
  return (
    !!bounds &&
    (!isFinite(bounds) ||
      bounds.minX < -PLANE_LIMIT ||
      bounds.minY < -PLANE_LIMIT ||
      bounds.maxX > PLANE_LIMIT ||
      bounds.maxY > PLANE_LIMIT)
  );
}

/* Clés d'empilement : imitation de `whiteboard/zkey.rs` (index fractionnaire en base 62). */

const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ZERO = DIGITS[0];
const LAST = DIGITS[61];

function integerLength(head: string | undefined): number | null {
  if (head === undefined) return null;
  if (head >= 'a' && head <= 'z') return head.charCodeAt(0) - 97 + 2;
  if (head >= 'A' && head <= 'Z') return 90 - head.charCodeAt(0) + 2;
  return null;
}

export function isValidKey(key: string): boolean {
  const length = integerLength(key[0]);
  if (length === null || key.length < length) return false;
  if ([...key].some((digit) => !DIGITS.includes(digit))) return false;
  if (key.length === length && key[0] === 'A' && [...key.slice(1)].every((d) => d === ZERO))
    return false;
  return key.length === length || !key.endsWith(ZERO);
}

function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while (n < b.length && (a[n] ?? ZERO) === b[n]) n += 1;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const digitA = a ? DIGITS.indexOf(a[0]) : 0;
  const digitB = b === null ? DIGITS.length : b ? DIGITS.indexOf(b[0]) : 0;
  if (digitB - digitA > 1) return DIGITS[Math.ceil((digitA + digitB) / 2)];
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[digitA] + midpoint(a.slice(1), null);
}

function increment(integer: string): string | null {
  const head = integer[0];
  const digits = [...integer.slice(1)];
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const next = DIGITS.indexOf(digits[i]) + 1;
    if (next < DIGITS.length) {
      digits[i] = DIGITS[next];
      return head + digits.join('');
    }
    digits[i] = ZERO;
  }
  if (head === 'Z') return `a${ZERO}`;
  if (head === 'z') return null;
  const next = String.fromCharCode(head.charCodeAt(0) + 1);
  if (next > 'a') digits.push(ZERO);
  else digits.pop();
  return next + digits.join('');
}

function decrement(integer: string): string | null {
  const head = integer[0];
  const digits = [...integer.slice(1)];
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    const current = DIGITS.indexOf(digits[i]);
    if (current > 0) {
      digits[i] = DIGITS[current - 1];
      return head + digits.join('');
    }
    digits[i] = LAST;
  }
  if (head === 'a') return `Z${LAST}`;
  if (head === 'A') return null;
  const previous = String.fromCharCode(head.charCodeAt(0) - 1);
  if (previous < 'Z') digits.push(LAST);
  else digits.pop();
  return previous + digits.join('');
}

function splitKey(key: string): [string, string] {
  const length = Math.min(integerLength(key[0]) ?? key.length, key.length);
  return [key.slice(0, length), key.slice(length)];
}

/** Clé rangée strictement entre deux clés ; une borne absente ou invalide est ignorée. */
export function keyBetween(below: string | null, above: string | null): string {
  const a = below !== null && isValidKey(below) ? below : null;
  let b = above !== null && isValidKey(above) ? above : null;
  if (a !== null && b !== null && a >= b) b = null;
  if (a === null && b === null) return `a${ZERO}`;
  if (a === null && b !== null) {
    const [integer, fraction] = splitKey(b);
    if (integer[0] === 'A' && [...integer.slice(1)].every((d) => d === ZERO))
      return integer + midpoint('', fraction);
    if (fraction) return integer;
    return decrement(integer) ?? integer;
  }
  const [integerA, fractionA] = splitKey(a as string);
  if (b === null) return increment(integerA) ?? integerA + midpoint(fractionA, null);
  const [integerB, fractionB] = splitKey(b);
  if (integerA === integerB) return integerA + midpoint(fractionA, fractionB);
  const next = increment(integerA);
  return next !== null && next < b ? next : integerA + midpoint(fractionA, null);
}

/* Le tableau dans une page du moteur de démonstration. */

/** Ordre canonique d'un conteneur : par clé d'empilement, puis par identifiant. */
function sortItems(items: unknown[]): unknown[] {
  const key = (item: unknown): [string, string] => [
    isRecord(item) && typeof item.z === 'string' ? item.z : '',
    itemId(item) ?? '',
  ];
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  return [...items].sort((a, b) => {
    const [za, ia] = key(a);
    const [zb, ib] = key(b);
    return compare(za, zb) || compare(ia, ib);
  });
}

const itemsOf = (content: unknown): unknown[] =>
  isRecord(content) && Array.isArray(content.items) ? content.items : [];

const label = (key: RegionKey) => `${key.rx},${key.ry}`;

type Regions = Map<string, { key: RegionKey; items: unknown[] }>;
/** Régions déjà calculées d'un contenu : le même objet tant que le tableau n'est pas réécrit. */
const regionsOf = new WeakMap<object, Regions>();
/**
 * Identifiants de tous les objets d'un contenu, relevés par le même parcours que ses régions :
 * dire les bouts disparus ne coûte pas un second passage sur un grand tableau.
 */
const idsOf = new WeakMap<object, Set<string>>();

/** Objets des régions, par région (`<rx>,<ry>`), dans l'ordre canonique. */
function byRegion(content: unknown): Regions {
  const known = isRecord(content) ? regionsOf.get(content) : undefined;
  if (known) return known;
  const regions: Regions = new Map();
  const ids = new Set<string>();
  for (const item of itemsOf(content)) {
    const id = itemId(item);
    if (id !== null) ids.add(id);
    const { region } = placeItem(item);
    if (!region) continue;
    const found = regions.get(label(region)) ?? { key: region, items: [] };
    found.items.push(item);
    regions.set(label(region), found);
  }
  for (const region of regions.values()) region.items = sortItems(region.items);
  if (isRecord(content)) {
    regionsOf.set(content, regions);
    idsOf.set(content, ids);
  }
  return regions;
}

function summary(key: RegionKey, items: unknown[]): WhiteboardRegionSummary {
  let bounds: Bounds | null = null;
  for (const item of items) {
    const box = placeItem(item).bounds;
    if (box) bounds = bounds ? union(bounds, box) : box;
  }
  return { ...key, count: items.length, bounds };
}

const sortedSummaries = (summaries: WhiteboardRegionSummary[]) =>
  [...summaries].sort((a, b) => a.rx - b.rx || a.ry - b.ry);

/** Objets que vise un connecteur : `from.item` et `to.item`, quand ce sont des textes non vides. */
function connectorEnds(item: unknown): string[] {
  if (!isRecord(item) || itemType(item) !== 'connector') return [];
  return [item.from, item.to].flatMap((end) =>
    isRecord(end) && typeof end.item === 'string' && end.item ? [end.item] : [],
  );
}

/** Identifiants de tous les objets d'un contenu : le même ensemble tant qu'il n'est pas réécrit. */
function allIds(content: unknown): Set<string> {
  byRegion(content);
  return (
    (isRecord(content) && idsOf.get(content)) ||
    new Set(itemsOf(content).flatMap((item) => itemId(item) ?? []))
  );
}

/**
 * Objets visés par un bout de connecteur et absents du tableau, triés (`lost_ends` du cœur) : le
 * bout a disparu. Calculé à la lecture, jamais enregistré. `envelope` : les objets de l'enveloppe,
 * où sont tous les connecteurs (par défaut, relevés dans le contenu).
 */
export function lostEnds(
  content: unknown,
  envelope: readonly unknown[] = itemsOf(content).filter(inEnvelope),
): string[] {
  const lost = new Set<string>();
  const ends = envelope.flatMap(connectorEnds);
  if (!ends.length) return [];
  const ids = allIds(content);
  for (const end of ends) if (!ids.has(end)) lost.add(end);
  return [...lost].sort();
}

/**
 * Tableau tel que l'interface l'ouvre : son enveloppe, le résumé de chaque région, et les bouts
 * de connecteur disparus.
 */
export function lightWhiteboard(content: unknown): unknown {
  if (!isRecord(content)) return content;
  const envelope = sortItems(itemsOf(content).filter(inEnvelope));
  return {
    ...content,
    items: envelope,
    [LIGHT_KEY]: sortedSummaries(
      [...byRegion(content).values()].map(({ key, items }) => summary(key, items)),
    ),
    [LOST_ENDS_KEY]: lostEnds(content, envelope),
  };
}

/** Texte JSON d'une région déjà lue : le même tant que le tableau n'est pas réécrit. */
const regionJson = new WeakMap<unknown[], string>();

/**
 * Objets des régions demandées ; une région sans objet est omise. Les objets rendus sont une
 * copie, passée par du JSON comme ceux que le cœur envoie à l'interface : l'appelant paie la
 * lecture du texte, pas une copie structurée de chaque point (trois fois plus lente sur le
 * tableau de référence, et sans équivalent dans l'application).
 */
export function whiteboardRegions(content: unknown, keys: RegionKey[]): WhiteboardRegion[] {
  const regions = byRegion(content);
  const asked = new Set<string>();
  const found: WhiteboardRegion[] = [];
  for (const key of keys) {
    if (asked.has(label(key))) continue;
    asked.add(label(key));
    const region = regions.get(label(key));
    if (!region) continue;
    let json = regionJson.get(region.items);
    if (json === undefined) regionJson.set(region.items, (json = JSON.stringify(region.items)));
    found.push({ ...key, items: JSON.parse(json) as unknown[] });
  }
  return found;
}

/** Raison du refus d'un contenu de tableau (`invalidContent`), comme le cœur ; `null` : accepté. */
// i18n-ignore : détail technique, celui du cœur.
export function whiteboardContentError(content: unknown): string | null {
  if (content === null) return null;
  if (!isRecord(content)) return 'le contenu d’un tableau blanc doit être un objet';
  if (content.items !== undefined && !Array.isArray(content.items))
    return 'les objets d’un tableau blanc doivent être une liste';
  if (itemsOf(content).some((item) => itemId(item) === null))
    return 'objet du tableau sans identifiant';
  if (LIGHT_KEY in content && itemsOf(content).some((item) => !inEnvelope(item)))
    return 'page légère d’un tableau : seuls les cadres et les connecteurs s’écrivent avec l’enveloppe';
  return null;
}

/** L'objet est-il resté où il était ? Sa boîte et, pour un connecteur, ses bouts. */
function unmoved(old: unknown, item: unknown): boolean {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const sides = (b: Bounds | null) => (b ? [b.minX, b.minY, b.maxX, b.maxY] : []);
  const sameBox = (a: Bounds | null, b: Bounds | null) =>
    !a === !b && sides(a).every((side, i) => Object.is(side, sides(b)[i]));
  return (
    isRecord(old) &&
    isRecord(item) &&
    sameBox(itemBox(old), itemBox(item)) &&
    same(old.from, item.from) &&
    same(old.to, item.to)
  );
}

/**
 * Page légère écrite par `updatePage` : identifiant du premier cadre ou connecteur posé ou déplacé
 * au-delà des bornes du plan, que le cœur refuse (`whiteboardOutOfBounds`) ; `null` sinon. Un
 * contenu entier (version restaurée, import) n'est pas contrôlé.
 */
export function lightOutsidePlane(previous: unknown, next: unknown): string | null {
  if (!isRecord(next) || next[LIGHT_KEY] === undefined) return null;
  const before = itemsOf(previous);
  for (const item of itemsOf(next)) {
    if (!outsidePlane(item)) continue;
    const id = itemId(item) ?? '';
    if (!before.some((old) => itemId(old) === id && unmoved(old, item))) return id;
  }
  return null;
}

/**
 * Écriture d'un tableau par `updatePage` : une page légère (`regions` présent) ne remplace que
 * l'enveloppe et garde les objets des régions ; un contenu entier remplace tout.
 */
export function mergeWhiteboard(previous: unknown, next: unknown): unknown {
  if (!isRecord(next)) return next;
  const { [LIGHT_KEY]: light, ...whole } = next;
  if (light === undefined) return whole;
  // Calculé à la lecture de la page légère : ce n'est pas un champ du tableau.
  const { [LOST_ENDS_KEY]: _lost, ...rest } = whole;
  return {
    ...rest,
    items: [...itemsOf(rest), ...itemsOf(previous).filter((item) => !inEnvelope(item))],
  };
}

/**
 * `whiteboards_write` : objets ajoutés ou changés, retirés, replacés dans l'empilement. Rend le
 * contenu écrit et ce que le cœur renverrait. `subject` : l'identifiant du tableau.
 */
export function writeWhiteboard(
  content: unknown,
  write: WhiteboardWrite,
  subject: string,
  schema: number,
  updatedAt: string,
): { content: unknown; written: WhiteboardWritten } {
  const invalid = (reason: string) => new BackendError('invalidContent', subject, reason);
  const ids = new Set<string>();
  for (const item of write.items ?? []) {
    const id = itemId(item);
    // i18n-ignore : détail technique, celui du cœur.
    if (id === null) throw invalid('objet du tableau sans identifiant');
    // i18n-ignore : détail technique, celui du cœur.
    if (ids.has(id)) throw invalid(`objet « ${id} » écrit deux fois`);
    ids.add(id);
  }
  // Tableau neuf (contenu `null`) : la première écriture pose son enveloppe.
  const fields: Item = isRecord(content) ? { ...content } : { schema };
  // Les objets non touchés sont repris tels quels (jamais modifiés sur place) : copier tout un
  // grand tableau à chaque tracé prendrait le fil de l'interface.
  let items = [...itemsOf(content)];
  const touched = new Map<string, RegionKey>();
  const touch = (item: unknown) => {
    const { region } = placeItem(item);
    if (region) touched.set(label(region), region);
  };
  const take = (id: string): unknown => {
    const index = items.findIndex((item) => itemId(item) === id);
    if (index < 0) return undefined;
    const [old] = items.splice(index, 1);
    touch(old);
    return old;
  };

  for (const id of write.removed ?? []) take(id);

  const keys = () => items.map(itemZ).filter((z): z is string => z !== null);
  let back = keys().reduce<string | null>((min, z) => (min === null || z < min ? z : min), null);
  let front = keys().reduce<string | null>((max, z) => (max === null || z > max ? z : max), null);
  const toFront = () => (front = keyBetween(front, null));
  const assign = (place: WhiteboardPlace): string => {
    if (place.at === 'front') return toFront();
    if (place.at === 'back') return (back = keyBetween(null, back));
    const below = itemZ(items.find((item) => itemId(item) === place.item));
    // Objet de référence disparu, ou sans clé : tout devant.
    if (below === null) return toFront();
    const above = keys()
      .filter((z) => z > below)
      .reduce<string | null>((min, z) => (min === null || z < min ? z : min), null);
    const key = keyBetween(below, above);
    if (front === null || key > front) front = key;
    return key;
  };
  const places = new Map((write.places ?? []).map((place) => [place.id, place]));
  const written: WhiteboardItemWritten[] = [];

  for (const asked of write.items ?? []) {
    const id = itemId(asked) as string;
    const old = take(id);
    const item = structuredClone(asked) as Item;
    const placed = placeItem(item);
    if (outsidePlane(item)) {
      // Un objet déjà au-delà des bornes, qui n'a pas bougé, garde sa place (teinte changée…).
      const kept = unmoved(old, item);
      if (!kept) throw new BackendError('whiteboardOutOfBounds', `${subject}/${id}`);
    }
    const place = places.get(id);
    const z = place
      ? assign(place)
      : (itemZ(item) ?? itemZ(old) ?? assign({ id, at: 'front', item: null }));
    item.z = z;
    items.push(item);
    touch(item);
    written.push({ id, z, region: placed.region });
  }

  for (const place of write.places ?? []) {
    if (ids.has(place.id)) continue;
    const index = items.findIndex((found) => itemId(found) === place.id);
    const found = items[index];
    if (!isRecord(found)) continue;
    touch(found);
    const z = assign(place);
    // Une copie : l'objet enregistré n'est pas modifié sur place.
    const item = { ...found, z };
    items[index] = item;
    touch(item);
    written.push({ id: place.id, z, region: placeItem(item).region });
  }

  if (typeof write.background === 'string') fields.background = write.background;
  items = sortItems(items);
  const next = { ...fields, items };
  const regions = byRegion(next);
  // Comme le cœur : une région réécrite à l'identique n'est pas rendue, et une écriture sans
  // effet (objet renvoyé tel quel, retrait d'un objet absent, écriture vide) garde la date.
  const before = byRegion(content);
  const rewritten = [...touched.values()].filter(
    (key) => !sameJson(before.get(label(key))?.items ?? [], regions.get(label(key))?.items ?? []),
  );
  const envelope = (of: unknown) => ({
    ...(isRecord(of) ? of : {}),
    items: sortItems(itemsOf(of).filter(inEnvelope)),
  });
  const changed =
    !isRecord(content) || rewritten.length > 0 || !sameJson(envelope(content), envelope(next));
  // Bouts dont l'état a pu changer, comme le cœur : les objets nommés par l'écriture qu'un
  // connecteur vise, et ceux que visent les connecteurs écrits.
  const named = new Set([...ids, ...(write.removed ?? [])]);
  const asked = new Set<string>();
  for (const item of items) {
    const writtenHere = ids.has(itemId(item) ?? '');
    for (const end of connectorEnds(item)) if (writtenHere || named.has(end)) asked.add(end);
  }
  const present = asked.size ? allIds(next) : new Set<string>();
  const ends: WhiteboardEnd[] = [...asked]
    .sort()
    .map((item) => ({ item, present: present.has(item) }));
  return {
    content: next,
    written: {
      items: written,
      regions: sortedSummaries(
        rewritten.map((key) => summary(key, regions.get(label(key))?.items ?? [])),
      ),
      renamed: [],
      ends,
      updatedAt: changed ? new Date().toISOString() : updatedAt,
    },
  };
}

/**
 * `whiteboards_create_beside` : le contenu d'un tableau créé avec ses objets, tel que le cœur le
 * range. L'ordre de `items` est l'ordre d'empilement : chaque objet reçoit la clé suivante, et
 * une clé qu'il porterait déjà est remplacée. Refusé (`invalidContent`), comme dans le cœur : un
 * contenu qui n'est pas un tableau entier, un objet sans identifiant ou nommé deux fois. Un objet
 * au-delà des bornes du plan est gardé où il est : il y était déjà dans la page d'origine.
 */
export function filledWhiteboard(content: unknown, subject: string): unknown {
  const invalid = (reason: string) => new BackendError('invalidContent', subject, reason);
  // i18n-ignore : détail technique, celui du cœur.
  if (!isRecord(content)) throw invalid('objet attendu');
  const reason = whiteboardContentError(content);
  if (reason) throw invalid(reason);
  // i18n-ignore : détail technique, celui du cœur.
  if (LIGHT_KEY in content) throw invalid('un tableau entier est attendu, pas une page légère');
  const { items: _items, ...fields } = content;
  const ids = new Set<string>();
  let front: string | null = null;
  const items = itemsOf(content).map((item) => {
    const id = itemId(item);
    // i18n-ignore : détail technique, celui du cœur.
    if (id === null || !isRecord(item)) throw invalid('objet du tableau sans identifiant');
    // i18n-ignore : détail technique, celui du cœur.
    if (ids.has(id)) throw invalid(`objet « ${id} » écrit deux fois`);
    ids.add(id);
    front = keyBetween(front, null);
    return { ...item, z: front };
  });
  return { ...fields, items: sortItems(items) };
}

/** Deux valeurs JSON égales, quel que soit l'ordre des champs (celui du cœur est trié). */
function sameJson(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((value, index) => sameJson(value, b[index]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a);
    return (
      keys.length === Object.keys(b).length &&
      keys.every((key) => key in b && sameJson(a[key], b[key]))
    );
  }
  return a === b;
}
