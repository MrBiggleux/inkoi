import type { InkPoint, InkStroke } from '@/lib/types';

/**
 * Formes reconnues (#106, #702) : un tracé tenu immobile un instant à la fin devient un trait, une
 * flèche, un rectangle, un cercle, une ellipse, un triangle ou un losange nets ; un tracé déjà
 * posé se redresse de la même façon, à la demande (`straighten`). Logique pure, testée
 * (`shapes.test.ts`, `shapes.recognition.test.ts`). Le résultat reste un tracé ordinaire (points
 * denses), que la gomme par zone, le lasso et les exports traitent comme les autres.
 *
 * Les seuils sont en pixels : là où une unité du tracé n'est pas un pixel à l'écran (tableau
 * blanc), l'appelant donne l'échelle.
 *
 * **Tracé fermé : qui l'emporte.** Trois candidats, chacun avec son écart moyen au tracé, rapporté
 * à sa taille :
 *
 * - le **rectangle droit** et l'**ellipse** du cadre du tracé, comme avant (`TOLERANCE`) ;
 * - le **polygone** que dessinent les sommets du tracé lui-même (`outline`), s'il en a trois ou
 *   quatre et que ses côtés droits collent de près (`POLYGON_TOLERANCE`, plus serré : un sommet
 *   de plus explique toujours mieux).
 *
 * Le polygone ne l'emporte que si ses côtés collent au tracé (écart moyen sous
 * `POLYGON_TOLERANCE`, point le plus loin sous `POLYGON_WORST`) **et** s'il l'explique mieux que
 * le rectangle et que l'ellipse du cadre. Alors :
 *
 * - trois sommets : un **triangle**, tel que dessiné (`triangle` dit les deux seuls écarts
 *   redressés) ;
 * - quatre sommets dont les diagonales sont à moins de 12° de l'horizontale et de la verticale,
 *   et dont le plus petit côté fait au moins 70 % du plus grand : un **losange**, redressé sur
 *   ses axes. Un carré posé sur la pointe en est un ; un rectangle droit n'en est jamais un (ses
 *   deux diagonales penchent autant l'une que l'autre : jamais l'une à plat et l'autre debout) ;
 * - quatre sommets autrement : jamais une ellipse ; un rectangle si le rectangle droit du cadre
 *   l'explique, sinon rien. Un rectangle ou un carré penché reste donc tel quel plutôt que de
 *   devenir une forme fausse.
 *
 * Un triangle aux coins arrondis reste un triangle tant que ses trois côtés droits l'expliquent
 * mieux que l'ellipse ; un tracé qui n'est aucune de ces formes rend `null`.
 */

export type ShapeKind =
  'line' | 'arrow' | 'rectangle' | 'circle' | 'ellipse' | 'triangle' | 'diamond';

export interface RecognizedShape {
  kind: ShapeKind;
  points: InkPoint[];
}

interface Pt {
  x: number;
  y: number;
}

/** Taille minimale d'une forme : en deçà, c'est de l'écriture. */
const MIN_SIZE = 24;
/** Espacement des points d'une forme dessinée. */
const STEP = 4;
/** Écart moyen toléré entre le tracé et la forme, rapporté à sa taille. */
const TOLERANCE = 0.11;
/** Un trait presque horizontal ou vertical (moins de 4°) est redressé. */
const SNAP_ANGLE = (4 * Math.PI) / 180;
/** Écart moyen toléré entre le tracé et un polygone tiré de ses sommets, rapporté à sa taille. */
const POLYGON_TOLERANCE = 0.04;
/** Écart toléré du point le plus loin du polygone : au-delà, le tracé a une queue ou une boucle. */
const POLYGON_WORST = 0.25;
/** Part de chaque bout d'un côté laissée de côté pour trouver sa droite : les coins arrondis. */
const CORNER_TRIM = 0.18;
/** Part du tracé, à sa fin, où chercher un dépassement de la fermeture. */
const OVERSHOOT = 0.2;
/** Sommet où le tracé tourne de moins de 25° : un pli, pas un coin. */
const FLAT_TURN = (25 * Math.PI) / 180;
/** Côté plus court que cette part du plus long : le reste d'un coin arrondi, pas un côté. */
const SHORT_SIDE = 0.25;
/** Losange : ses diagonales sont à moins de 12° de l'horizontale et de la verticale. */
const DIAMOND_ANGLE = (12 * Math.PI) / 180;
/** Losange : son côté le plus court fait au moins cette part du plus long. */
const DIAMOND_SIDES = 0.7;
/** Triangle : le sommet opposé à un côté droit se centre s'il est à moins de 5 % de ce côté de son milieu. */
const ISOSCELES = 0.05;
/**
 * Écart sous lequel un tracé est déjà la forme qu'on en tirerait : un demi-pixel à l'écran, et
 * jamais plus d'une demi-unité du tracé (vu de loin, le tremblement d'une main tient dans un pixel).
 */
const SAME = 0.5;

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

function pathLength(points: readonly Pt[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) length += dist(points[i - 1], points[i]);
  return length;
}

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  const t =
    lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Simplification de Ramer-Douglas-Peucker : les rangs des sommets qui comptent, bouts compris. Sans
 * récursion ni copie : elle tourne sur le fil de l'interface, sur des tracés de milliers de points.
 */
function corners(points: readonly Pt[], epsilon: number): number[] {
  const last = points.length - 1;
  if (last < 2) return points.map((_, i) => i);
  const kept = new Uint8Array(points.length);
  kept[0] = kept[last] = 1;
  const spans: [number, number][] = [[0, last]];
  while (spans.length) {
    const [from, to] = spans.pop()!;
    let index = 0;
    let max = 0;
    for (let i = from + 1; i < to; i++) {
      const d = distanceToSegment(points[i], points[from], points[to]);
      if (d > max) {
        max = d;
        index = i;
      }
    }
    if (max <= epsilon) continue;
    kept[index] = 1;
    spans.push([from, index], [index, to]);
  }
  const out: number[] = [];
  for (let i = 0; i <= last; i++) if (kept[i]) out.push(i);
  return out;
}

/** Simplification de Ramer-Douglas-Peucker : les sommets qui comptent. */
export function simplify(points: readonly Pt[], epsilon: number): Pt[] {
  return corners(points, epsilon).map((i) => points[i]);
}

/** Points réguliers le long d'une polyligne (sommets gardés, pour des angles nets). */
function along(vertices: readonly Pt[], pressure: number): InkPoint[] {
  const out: InkPoint[] = [];
  const push = (p: Pt) => out.push({ x: p.x, y: p.y, p: pressure });
  push(vertices[0]);
  for (let i = 1; i < vertices.length; i++) {
    const a = vertices[i - 1];
    const b = vertices[i];
    const n = Math.max(1, Math.round(dist(a, b) / STEP));
    for (let k = 1; k <= n; k++)
      push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  return out;
}

function line(points: readonly InkPoint[], length: number): Pt[] | null {
  const a = points[0];
  let b: Pt = points[points.length - 1];
  const span = dist(a, b);
  if (span < MIN_SIZE || span < 0.85 * length) return null;
  let total = 0;
  let worst = 0;
  for (const p of points) {
    const d = distanceToSegment(p, a, b);
    total += d;
    worst = Math.max(worst, d);
  }
  if (total / points.length > 0.04 * span || worst > 0.1 * span) return null;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const flat = Math.abs(Math.sin(angle)) < Math.sin(SNAP_ANGLE);
  const upright = Math.abs(Math.cos(angle)) < Math.sin(SNAP_ANGLE);
  if (flat) b = { x: b.x, y: a.y };
  else if (upright) b = { x: a.x, y: b.y };
  return [a, b];
}

/**
 * Flèche d'un seul geste : un long trait droit, puis une pointe griffonnée autour de son bout. La
 * pointe est redessinée : deux barbes à 28° de part et d'autre du trait.
 */
function arrow(points: readonly InkPoint[], diagonal: number): Pt[] | null {
  const vertices = simplify(points, Math.max(3, 0.06 * diagonal));
  if (vertices.length < 3) return null;
  const [tail, tip] = vertices;
  const shaft = dist(tail, tip);
  if (shaft < MIN_SIZE * 2) return null;
  const rest = vertices.slice(2);
  const near = rest.every((p) => dist(p, tip) <= 0.45 * shaft);
  const head = rest.some((p) => dist(p, tip) >= 0.08 * shaft);
  if (!near || !head || pathLength(vertices) - shaft > 1.6 * shaft) return null;
  return arrowPath(tail, tip, Math.min(60, Math.max(12, 0.22 * shaft)));
}

/** Le dessin d'une flèche : son trait, puis deux barbes de longueur `barb` à 28° du trait. */
function arrowPath(tail: Pt, tip: Pt, barb: number): Pt[] {
  const back = Math.atan2(tail.y - tip.y, tail.x - tip.x);
  const wing = (side: number) => ({
    x: tip.x + barb * Math.cos(back + side * 0.49),
    y: tip.y + barb * Math.sin(back + side * 0.49),
  });
  return [tail, tip, wing(1), tip, wing(-1)];
}

/** Droite qui passe au mieux par les points `from` à `to` : un point, une direction. */
function fitLine(
  points: readonly Pt[],
  from: number,
  to: number,
): { at: Pt; dx: number; dy: number } {
  let mx = 0;
  let my = 0;
  const n = to - from + 1;
  for (let i = from; i <= to; i++) {
    mx += points[i].x;
    my += points[i].y;
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (let i = from; i <= to; i++) {
    const x = points[i].x - mx;
    const y = points[i].y - my;
    sxx += x * x;
    sxy += x * y;
    syy += y * y;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { at: { x: mx, y: my }, dx: Math.cos(angle), dy: Math.sin(angle) };
}

interface Outline {
  /** Sommets, dans l'ordre du tracé. */
  vertices: Pt[];
  /** Écart moyen du tracé à ses côtés, et écart de son point le plus loin (pixels). */
  error: number;
  worst: number;
}

/**
 * Le polygone que dessine un tracé fermé, par ses propres sommets et non par son cadre : trois ou
 * quatre côtés droits, ou `null`.
 *
 * - Le tracé est lu en boucle depuis son point le plus loin de son milieu : un sommet à coup sûr,
 *   où que le geste ait commencé, dans un sens ou dans l'autre, avec un trou ou un dépassement à
 *   la fermeture.
 * - Chaque côté est la droite qui passe au mieux par ses points, bouts exclus ; un sommet est le
 *   croisement de deux côtés voisins. Un coin arrondi redevient net, et le bruit d'un seul point
 *   ne déplace pas un sommet.
 */
function outline(points: readonly Pt[], diagonal: number): Outline | null {
  // Dépassement à la fermeture : la fin du tracé, qui repasse sur son début, n'est pas lue.
  let end = points.length - 1;
  let nearest = dist(points[end], points[0]);
  const tail = OVERSHOOT * pathLength(points);
  for (let i = end - 1, walked = 0; i > 0 && walked <= tail; i--) {
    walked += dist(points[i], points[i + 1]);
    const d = dist(points[i], points[0]);
    if (d < nearest) {
      nearest = d;
      end = i;
    }
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i <= end; i++) {
    cx += points[i].x;
    cy += points[i].y;
  }
  cx /= end + 1;
  cy /= end + 1;
  let far = 0;
  let reach = 0;
  for (let i = 0; i <= end; i++) {
    const d = Math.hypot(points[i].x - cx, points[i].y - cy);
    if (d > reach) {
      reach = d;
      far = i;
    }
  }
  const loop = [...points.slice(far, end + 1), ...points.slice(0, far + 1)];
  const at = corners(loop, Math.max(3, 0.06 * diagonal));
  // Un sommet où le tracé tourne à peine n'en est pas un : le pli d'un côté tremblé.
  for (;;) {
    let flattest = 0;
    let least = FLAT_TURN;
    for (let i = 1; i < at.length - 1; i++) {
      const a = loop[at[i - 1]];
      const b = loop[at[i]];
      const c = loop[at[i + 1]];
      const turn = Math.abs(
        Math.atan2(
          (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x),
          (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y),
        ),
      );
      if (turn < least) {
        least = turn;
        flattest = i;
      }
    }
    if (!flattest) break;
    at.splice(flattest, 1);
  }
  // Un coin arrondi laisse deux sommets voisins : le petit côté entre eux n'en est pas un.
  let longest = 0;
  for (let s = 1; s < at.length; s++)
    longest = Math.max(longest, dist(loop[at[s - 1]], loop[at[s]]));
  const spans: [number, number][] = [];
  for (let s = 1; s < at.length; s++)
    if (dist(loop[at[s - 1]], loop[at[s]]) >= SHORT_SIDE * longest) spans.push([at[s - 1], at[s]]);
  const count = spans.length;
  if (count !== 3 && count !== 4) return null;
  const sides = spans.map(([from, to]) => {
    // Côté de deux ou trois points : la droite de ses deux bouts.
    const trim = to - from >= 4 ? Math.floor((to - from) * CORNER_TRIM) : 0;
    return fitLine(loop, from + trim, to - trim);
  });
  const vertices: Pt[] = [];
  for (let s = 0; s < count; s++) {
    const a = sides[(s + count - 1) % count];
    const b = sides[s];
    const cross = a.dx * b.dy - a.dy * b.dx;
    // Deux côtés presque parallèles ne se croisent nulle part d'utile.
    if (Math.abs(cross) < 0.2) return null;
    const t = ((b.at.x - a.at.x) * b.dy - (b.at.y - a.at.y) * b.dx) / cross;
    const vertex = { x: a.at.x + t * a.dx, y: a.at.y + t * a.dy };
    // Un sommet reste près du coin dessiné : sinon les côtés ne sont pas ceux d'un polygone.
    if (dist(vertex, loop[spans[s][0]]) > 0.25 * diagonal) return null;
    vertices.push(vertex);
  }
  let total = 0;
  let worst = 0;
  for (const p of points) {
    let d = Infinity;
    for (let s = 0; s < count; s++)
      d = Math.min(d, distanceToSegment(p, vertices[s], vertices[(s + 1) % count]));
    total += d;
    worst = Math.max(worst, d);
  }
  return { vertices, error: total / points.length, worst };
}

/** Sommets d'un polygone à partir du plus haut, dans le sens des aiguilles d'une montre. */
function fromTop(vertices: readonly Pt[]): Pt[] {
  let area = 0;
  let top = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    area += a.x * b.y - b.x * a.y;
    if (a.y < vertices[top].y || (a.y === vertices[top].y && a.x < vertices[top].x)) top = i;
  }
  // L'axe des y descend : une aire positive est un tour dans le sens des aiguilles d'une montre.
  const step = area >= 0 ? 1 : vertices.length - 1;
  return vertices.map((_, i) => vertices[(top + i * step) % vertices.length]);
}

/**
 * Triangle tel que dessiné : ses trois sommets ne sont pas déplacés pour le rendre isocèle ou
 * équilatéral. Deux écarts minimes sont redressés, comme pour un trait : un côté à moins de 4° de
 * l'horizontale ou de la verticale s'y pose ; le sommet opposé à un tel côté se centre s'il est à
 * moins de 5 % de ce côté de son milieu.
 */
function triangle(drawn: readonly Pt[]): Pt[] {
  const v = fromTop(drawn).map((p) => ({ ...p }));
  const flat = [false, false, false];
  const upright = [false, false, false];
  for (let s = 0; s < 3; s++) {
    const a = v[s];
    const b = v[(s + 1) % 3];
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    flat[s] = Math.abs(Math.sin(angle)) < Math.sin(SNAP_ANGLE);
    upright[s] = Math.abs(Math.cos(angle)) < Math.sin(SNAP_ANGLE);
  }
  for (let s = 0; s < 3; s++) {
    const a = v[s];
    const b = v[(s + 1) % 3];
    if (flat[s]) a.y = b.y = (a.y + b.y) / 2;
    else if (upright[s]) a.x = b.x = (a.x + b.x) / 2;
  }
  for (let s = 0; s < 3; s++) {
    const a = v[s];
    const b = v[(s + 1) % 3];
    const apex = v[(s + 2) % 3];
    // Un triangle rectangle n'est jamais centré : son sommet est à l'aplomb d'un bout du côté.
    if (flat[s] && Math.abs(apex.x - (a.x + b.x) / 2) <= ISOSCELES * Math.abs(b.x - a.x))
      apex.x = (a.x + b.x) / 2;
    if (upright[s] && Math.abs(apex.y - (a.y + b.y) / 2) <= ISOSCELES * Math.abs(b.y - a.y))
      apex.y = (a.y + b.y) / 2;
  }
  return [...v, v[0]];
}

/**
 * Losange redressé sur ses axes (pointe en haut, sens des aiguilles d'une montre), ou `null` si
 * les quatre sommets ne sont pas ceux d'un losange : une diagonale presque horizontale, l'autre
 * presque verticale, et quatre côtés de longueurs voisines. Un rectangle penché n'a pas les deux :
 * ses diagonales ne sont à angle droit que s'il est carré.
 */
function diamond(drawn: readonly Pt[]): Pt[] | null {
  const [top, right, bottom, left] = fromTop(drawn);
  const width = right.x - left.x;
  const height = bottom.y - top.y;
  if (width <= 0 || height <= 0) return null;
  const lean = Math.tan(DIAMOND_ANGLE);
  if (Math.abs(right.y - left.y) > lean * width || Math.abs(bottom.x - top.x) > lean * height)
    return null;
  const sides = [dist(top, right), dist(right, bottom), dist(bottom, left), dist(left, top)];
  if (Math.min(...sides) < DIAMOND_SIDES * Math.max(...sides)) return null;
  const cx = (left.x + right.x) / 2;
  const cy = (top.y + bottom.y) / 2;
  const tip = { x: cx, y: top.y };
  return [tip, { x: right.x, y: cy }, { x: cx, y: bottom.y }, { x: left.x, y: cy }, tip];
}

/** Une forme lue dans un tracé, en pixels. */
interface Found {
  kind: ShapeKind;
  /** Les sommets de son dessin net. */
  vertices: Pt[];
  /** Trait et triangle : les mêmes sommets avant d'être posés sur un axe ou centrés. */
  drawn?: Pt[];
}

/** La forme d'un tracé fermé : le candidat qui l'explique le mieux (règle en tête de fichier). */
function closed(points: readonly InkPoint[], diagonal: number): Found | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const a = (maxX - minX) / 2;
  const b = (maxY - minY) / 2;
  if (Math.min(a, b) * 2 < MIN_SIZE || Math.min(a, b) < 0.15 * Math.max(a, b)) return null;
  const cx = minX + a;
  const cy = minY + b;
  const mean = (a + b) / 2;
  // Rectangle et ellipse du cadre : le tracé doit en faire le tour, chacun des huit secteurs
  // autour du centre est visité.
  const sectors = new Set(
    points.map(
      (p) => Math.floor(((Math.atan2(p.y - cy, p.x - cx) + Math.PI) / (2 * Math.PI)) * 8) % 8,
    ),
  );
  let rectError = Infinity;
  let ellipseError = Infinity;
  if (sectors.size === 8) {
    rectError = 0;
    ellipseError = 0;
    for (const p of points) {
      const dx = Math.abs(p.x - cx) - a;
      const dy = Math.abs(p.y - cy) - b;
      rectError +=
        dx < 0 && dy < 0 ? Math.min(-dx, -dy) : Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
      ellipseError += Math.abs(Math.hypot((p.x - cx) / a, (p.y - cy) / b) - 1) * mean;
    }
    rectError /= points.length * mean;
    ellipseError /= points.length * mean;
  }
  // Le polygone des sommets du tracé, s'il l'explique mieux que les deux formes du cadre.
  const polygon = outline(points, diagonal);
  if (
    polygon &&
    polygon.error <= POLYGON_TOLERANCE * mean &&
    polygon.worst <= POLYGON_WORST * mean &&
    polygon.error < Math.min(rectError, ellipseError) * mean
  ) {
    if (polygon.vertices.length === 3)
      return {
        kind: 'triangle',
        vertices: triangle(polygon.vertices),
        drawn: [...polygon.vertices, polygon.vertices[0]],
      };
    const pointed = diamond(polygon.vertices);
    if (pointed) return { kind: 'diamond', vertices: pointed };
    // Quatre côtés droits ne sont jamais une ellipse : un rectangle droit, ou rien.
    ellipseError = Infinity;
  }
  if (Math.min(rectError, ellipseError) > TOLERANCE) return null;
  if (rectError < ellipseError)
    return {
      kind: 'rectangle',
      vertices: [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
        { x: minX, y: minY },
      ],
    };
  const circular = Math.abs(a - b) <= 0.2 * Math.max(a, b);
  const rx = circular ? mean : a;
  const ry = circular ? mean : b;
  // Un multiple de quatre : le haut, la droite, le bas et la gauche sont des points du dessin,
  // et le cadre de la forme posée est exactement celui de l'ellipse, à tout zoom.
  const n = 4 * Math.max(6, Math.round((Math.PI * Math.max(rx, ry)) / (2 * STEP)));
  // Départ en haut, sens horaire, et retour au point de départ.
  const vertices = Array.from({ length: n + 1 }, (_, i) => {
    const t = -Math.PI / 2 + (2 * Math.PI * i) / n;
    return { x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) };
  });
  return { kind: circular ? 'circle' : 'ellipse', vertices };
}

/** La forme d'un tracé en pixels : sa nature et les sommets de son dessin. */
function recognize(points: readonly InkPoint[]): Found | null {
  if (points.length < 5) return null;
  const length = pathLength(points);
  if (length < MIN_SIZE) return null;
  const straight = line(points, length);
  if (straight)
    return { kind: 'line', vertices: straight, drawn: [points[0], points[points.length - 1]] };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const diagonal = Math.hypot(maxX - minX, maxY - minY);
  const gap = dist(points[0], points[points.length - 1]);
  if (gap <= 0.25 * diagonal) return closed(points, diagonal);
  const pointed = arrow(points, diagonal);
  return pointed ? { kind: 'arrow', vertices: pointed } : null;
}

const scaled = (points: readonly InkPoint[], scale: number): readonly InkPoint[] =>
  scale === 1 ? points : points.map((p) => ({ x: p.x * scale, y: p.y * scale, p: p.p }));

/**
 * Les points d'une forme, de retour dans les unités du tracé, arrondis une seule fois, au centième
 * d'unité : un arrondi en pixels à l'échelle du geste se verrait à un zoom plus fort, et la forme
 * n'y serait plus reconnue comme déjà nette.
 */
function shapePoints(vertices: readonly Pt[], pressure: number, scale: number): InkPoint[] {
  const out = along(vertices, pressure);
  for (const p of out) {
    p.x = Math.round((p.x / scale) * 100) / 100;
    p.y = Math.round((p.y / scale) * 100) / 100;
  }
  return out;
}

const meanPressure = (points: readonly InkPoint[]) =>
  Math.round((points.reduce((s, p) => s + p.p, 0) / points.length) * 100) / 100;

/**
 * Reconnaît une forme dans un tracé, ou rend `null` (écriture, gribouillis, forme trop petite).
 * La pression de la forme est la moyenne de celle du tracé.
 *
 * `scale` : pixels à l'écran par unité du tracé (1 dans une page de carnet ; le zoom dans le
 * tableau blanc). La forme est reconnue telle qu'on la voit, et rendue dans les unités du tracé.
 */
export function recognizeShape(points: readonly InkPoint[], scale = 1): RecognizedShape | null {
  const shape = recognize(scaled(points, scale));
  if (!shape) return null;
  return { kind: shape.kind, points: shapePoints(shape.vertices, meanPressure(points), scale) };
}

/**
 * Les points de `points` sont-ils tous à moins de `reach` de la polyligne `path` ? Chaque point est
 * cherché à partir du segment du précédent : deux tracés qui se suivent se comparent en un passage.
 */
function follows(points: readonly Pt[], path: readonly Pt[], reach: number): boolean {
  const segments = path.length - 1;
  let at = 0;
  for (const p of points) {
    let found = -1;
    for (let k = 0; k < segments && found < 0; k++) {
      const s = (at + k) % segments;
      if (distanceToSegment(p, path[s], path[s + 1]) <= reach) found = s;
    }
    if (found < 0) return false;
    at = found;
  }
  return true;
}

/**
 * Le tracé est-il déjà le dessin net de la forme qu'on y reconnaît ? Oui s'il la suit à `reach`
 * près **et** s'il la parcourt en entier. La réponse ne dépend pas du zoom : une forme posée à une
 * échelle reste nette à toutes les autres, et un tracé à main levée ne l'est à aucune (`reach`
 * ne dépasse jamais une demi-unité du tracé : vu de loin, il tiendrait sinon dans un demi-pixel).
 *
 * - Flèche : la longueur de ses barbes est bornée en pixels, donc propre à l'échelle où elle a été
 *   dessinée. Le tracé est comparé à la flèche qui a **ses** barbes (leur longueur se lit dans la
 *   sienne : un trait et trois fois une barbe), pas à celle de l'échelle du moment.
 * - Cercle et ellipse : leurs points sont espacés en pixels à l'échelle du geste, et dessinent de
 *   plus près des facettes. Le tracé est déjà net si ses points sont sur l'ellipse elle-même (et
 *   non sur le polygone qui la dessine à cette échelle) et s'il revient à son point de départ.
 * - Autres formes : le dessin entier est couvert par le tracé (un tracé net dont la gomme a ôté
 *   un bout est refermé).
 *
 * Un trait ou un triangle déjà droits ne sont pas non plus reposés sur un axe ni centrés
 * (`straighten` les compare aussi à leur dessin d'avant ces deux écarts) : ils ont pu être tournés
 * exprès, et une forme dessinée pile sur un seuil ne bascule pas d'un zoom à l'autre.
 */
function clean(
  seen: readonly Pt[],
  kind: ShapeKind,
  vertices: readonly Pt[],
  reach: number,
): boolean {
  if (kind === 'circle' || kind === 'ellipse') {
    // Le dessin part du haut et compte un multiple de quatre côtés : son quart est à droite.
    const right = vertices[(vertices.length - 1) / 4];
    const cx = vertices[0].x;
    const cy = right.y;
    const rx = right.x - cx;
    const ry = cy - vertices[0].y;
    for (const p of seen) {
      const x = (p.x - cx) / rx;
      const y = (p.y - cy) / ry;
      // Distance à l'ellipse, au premier ordre : l'écart à son équation sur sa pente.
      const off = Math.abs(x * x + y * y - 1) / (2 * Math.hypot(x / rx, y / ry));
      if (!(off <= reach)) return false;
    }
    return dist(seen[0], seen[seen.length - 1]) <= reach;
  }
  let path = vertices;
  if (kind === 'arrow') {
    const [tail, tip] = vertices;
    path = arrowPath(tail, tip, (pathLength(seen) - dist(tail, tip)) / 3);
  }
  return follows(seen, path, reach) && follows(along(path, 0), seen, reach);
}

/**
 * Redresse un tracé déjà posé (#702) : la forme que la tenue immobile en aurait faite à cette
 * échelle, ou `null` s'il ne ressemble à rien **ou s'il est déjà une forme nette** (`clean`) : il
 * n'y a alors rien à écrire.
 */
export function straighten(points: readonly InkPoint[], scale = 1): RecognizedShape | null {
  const seen = scaled(points, scale);
  const shape = recognize(seen);
  if (!shape) return null;
  // La forme est reconnue à l'échelle de l'écran ; « déjà nette » se juge au demi-pixel, ramené
  // à une demi-unité du tracé quand on le voit de loin.
  const reach = SAME * Math.min(scale, 1);
  if (clean(seen, shape.kind, shape.vertices, reach)) return null;
  if (shape.drawn && clean(seen, shape.kind, shape.drawn, reach)) return null;
  // Une flèche nette au trait très long se lit comme un trait, tant sa pointe pèse peu : elle
  // reste la flèche qu'elle est.
  if (shape.kind === 'line') {
    const turns = simplify(seen, reach);
    if (turns.length === 5 && clean(seen, 'arrow', turns, reach)) return null;
  }
  return {
    kind: shape.kind,
    points: shapePoints(shape.vertices, meanPressure(points), scale),
  };
}

/**
 * Redresse, parmi les tracés d'une page, ceux de `ids` (#702) : la liste où chaque tracé reconnu
 * est remplacé par sa forme, **sous le même identifiant**, avec son outil, sa couleur et son
 * épaisseur, et le nombre de tracés changés. `null` : aucun ne change, il n'y a rien à écrire.
 */
export function straightenStrokes<T extends InkStroke>(
  strokes: readonly T[],
  ids: ReadonlySet<string>,
  scale = 1,
): { strokes: T[]; count: number } | null {
  let count = 0;
  const next = strokes.map((stroke) => {
    const shape = ids.has(stroke.id) ? straighten(stroke.points, scale) : null;
    if (!shape) return stroke;
    count++;
    return { ...stroke, points: shape.points };
  });
  return count ? { strokes: next, count } : null;
}
