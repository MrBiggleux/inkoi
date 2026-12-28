import type { InkPoint } from '@/lib/types';

/**
 * Tracés fabriqués pour les essais des formes reconnues (#702) : des contours et des chemins
 * parcourus « à la main » (tremblement, points irréguliers, départ n'importe où, les deux sens,
 * dépassement ou trou à la fermeture, coins arrondis), et un jeu de tracés libres qui ne sont
 * aucune forme. Tout est déterministe : une graine donne toujours le même tracé.
 */

export type Xy = [number, number];

/** Générateur déterministe (mulberry32) : des nombres de 0 à 1. */
export function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Hand {
  /** Graine du tremblement et du pas des points. */
  seed?: number;
  /** Ampleur du tremblement, en pixels. */
  noise?: number;
  /** Pas moyen entre deux points, en pixels. */
  step?: number;
  /** Pas irrégulier : la main ralentit et accélère. */
  uneven?: boolean;
}

export interface Loop extends Hand {
  /** Départ, en part du tour (0 : le premier sommet ; 0,5 : à mi-chemin). */
  start?: number;
  /** Tour dans l'autre sens. */
  reverse?: boolean;
  /** Dépassement à la fermeture, en part du tour ; négatif : un trou. */
  over?: number;
}

const length = (path: readonly Xy[]) => {
  let total = 0;
  for (let i = 1; i < path.length; i++)
    total += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
  return total;
};

/**
 * Lecteur d'un chemin : le point à une distance donnée de son début (bornée à ses bouts). Les
 * distances se demandent dans l'ordre croissant : le lecteur ne revient pas en arrière.
 */
function reader(path: readonly Xy[]): (at: number) => Xy {
  let index = 1;
  let before = 0;
  return (at) => {
    for (; index < path.length; index++) {
      const [ax, ay] = path[index - 1];
      const [bx, by] = path[index];
      const d = Math.hypot(bx - ax, by - ay);
      if (at - before <= d && d > 0) {
        const t = Math.max(0, at - before) / d;
        return [ax + (bx - ax) * t, ay + (by - ay) * t];
      }
      before += d;
    }
    return path[path.length - 1];
  };
}

/**
 * Un chemin parcouru à la main : des points tous les `step` pixels environ, déplacés par un
 * tremblement lent (la main dérive) et un tremblement fin (le capteur).
 */
export function drawn(path: readonly Xy[], hand: Hand = {}): InkPoint[] {
  const { seed = 1, noise = 1.5, step = 5, uneven = false } = hand;
  const random = rng(seed);
  const phases = [random(), random(), random(), random()].map((v) => v * 2 * Math.PI);
  const total = length(path);
  const at = reader(path);
  const out: InkPoint[] = [];
  for (let done = 0; done < total; done += uneven ? step * (0.4 + 1.4 * random()) : step) {
    const [x, y] = at(done);
    const slow = (phase: number, wave: number) => Math.sin(phase + (2 * Math.PI * done) / wave);
    out.push({
      x:
        x +
        noise * (0.6 * slow(phases[0], 90) + 0.3 * slow(phases[1], 37) + 0.2 * (random() - 0.5)),
      y:
        y +
        noise * (0.6 * slow(phases[2], 110) + 0.3 * slow(phases[3], 29) + 0.2 * (random() - 0.5)),
      p: 0.5,
    });
  }
  const [x, y] = path[path.length - 1];
  out.push({ x, y, p: 0.5 });
  return out;
}

/** Un contour fermé parcouru à la main : départ, sens, dépassement ou trou au choix. */
export function looped(outline: readonly Xy[], loop: Loop = {}): InkPoint[] {
  const { start = 0, reverse = false, over = 0 } = loop;
  const ring = reverse ? [...outline].reverse() : [...outline];
  const total = length(ring);
  // Deux tours bout à bout : le parcours part de n'importe où et peut dépasser son départ.
  const twice = [...ring, ...ring.slice(1)];
  const from = (((start % 1) + 1) % 1) * total;
  const to = from + total * (1 + over);
  // Le morceau des deux tours entre le départ et l'arrivée, sommets compris.
  const path: Xy[] = [reader(twice)(from)];
  let walked = 0;
  for (let i = 1; i < twice.length; i++) {
    walked += Math.hypot(twice[i][0] - twice[i - 1][0], twice[i][1] - twice[i - 1][1]);
    if (walked > from && walked < to) path.push(twice[i]);
  }
  path.push(reader(twice)(to));
  return drawn(path, loop);
}

/** Contour d'un polygone, refermé ; `round` : rayon de ses coins, en part de son plus petit côté. */
export function polygon(vertices: readonly Xy[], round = 0): Xy[] {
  const n = vertices.length;
  if (!round) return [...vertices, vertices[0]];
  const side = (i: number) =>
    Math.hypot(
      vertices[(i + 1) % n][0] - vertices[i][0],
      vertices[(i + 1) % n][1] - vertices[i][1],
    );
  const radius = round * Math.min(...vertices.map((_, i) => side(i)));
  const out: Xy[] = [];
  for (let i = 0; i < n; i++) {
    const [px, py] = vertices[(i + n - 1) % n];
    const [vx, vy] = vertices[i];
    const [nx, ny] = vertices[(i + 1) % n];
    const before = Math.hypot(px - vx, py - vy);
    const after = Math.hypot(nx - vx, ny - vy);
    const a: Xy = [vx + ((px - vx) * radius) / before, vy + ((py - vy) * radius) / before];
    const b: Xy = [vx + ((nx - vx) * radius) / after, vy + ((ny - vy) * radius) / after];
    // Coin arrondi : une courbe de a à b, tirée vers le sommet.
    for (let k = 0; k <= 8; k++) {
      const t = k / 8;
      out.push([
        (1 - t) * (1 - t) * a[0] + 2 * t * (1 - t) * vx + t * t * b[0],
        (1 - t) * (1 - t) * a[1] + 2 * t * (1 - t) * vy + t * t * b[1],
      ]);
    }
  }
  return [...out, out[0]];
}

/** Contour d'une ellipse, refermé. */
export function oval(cx: number, cy: number, rx: number, ry: number, tilt = 0): Xy[] {
  const out: Xy[] = [];
  for (let i = 0; i <= 120; i++) {
    const t = (2 * Math.PI * i) / 120;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    out.push([
      cx + x * Math.cos(tilt) - y * Math.sin(tilt),
      cy + x * Math.sin(tilt) + y * Math.cos(tilt),
    ]);
  }
  return out;
}

/** Sommets tournés de `angle` (radians) autour de leur milieu, agrandis de `scale`, posés en `at`. */
export function placed(vertices: readonly Xy[], angle = 0, scale = 1, at: Xy = [0, 0]): Xy[] {
  const cx = vertices.reduce((s, v) => s + v[0], 0) / vertices.length;
  const cy = vertices.reduce((s, v) => s + v[1], 0) / vertices.length;
  return vertices.map(([x, y]) => [
    at[0] + scale * ((x - cx) * Math.cos(angle) - (y - cy) * Math.sin(angle)),
    at[1] + scale * ((x - cx) * Math.sin(angle) + (y - cy) * Math.cos(angle)),
  ]);
}

const deg = (angle: number) => (angle * Math.PI) / 180;

/* ------------------------------------------------------------------ Formes */

/** Triangles de référence, dans une boîte d'environ 100 de côté. */
export const TRIANGLES: Record<string, Xy[]> = {
  equilateral: [
    [50, 0],
    [100, 87],
    [0, 87],
  ],
  rectangle: [
    [0, 0],
    [100, 70],
    [0, 70],
  ],
  quelconque: [
    [20, 0],
    [110, 55],
    [0, 80],
  ],
  obtus: [
    [0, 70],
    [60, 25],
    [150, 70],
  ],
};

/** Losange aux diagonales `2 × rx` et `2 × ry`, pointe en haut. */
export const diamond = (rx: number, ry: number): Xy[] => [
  [0, -ry],
  [rx, 0],
  [0, ry],
  [-rx, 0],
];

export const box = (width: number, height: number): Xy[] => [
  [0, 0],
  [width, 0],
  [width, height],
  [0, height],
];

/** Les trois tailles des essais : petite, moyenne, grande (facteur sur une forme de 100). */
export const SIZES = [0.6, 2, 6] as const;

/** Variantes de parcours d'un contour : départ, sens, fermeture, régularité. */
export function variants(seed: number, scale: number): Loop[] {
  // Le tremblement de la main ne grandit pas avec la forme, sa dérive un peu.
  const noise = 1 + 0.5 * Math.sqrt(scale);
  const hand = { noise, step: scale < 1 ? 3 : 5 };
  return [
    { ...hand, seed },
    { ...hand, seed: seed + 1, reverse: true },
    { ...hand, seed: seed + 2, start: 0.37, uneven: true },
    { ...hand, seed: seed + 3, start: 0.71, reverse: true, over: 0.04 },
    { ...hand, seed: seed + 4, start: 0.5, over: -0.04 },
    { ...hand, seed: seed + 5, start: 0.18, over: 0.06, uneven: true },
  ];
}

export interface Sample {
  name: string;
  points: InkPoint[];
}

/** Tous les parcours d'un contour, nommés. */
function sketches(name: string, outline: readonly Xy[], seed: number, scale: number): Sample[] {
  return variants(seed, scale).map((loop, i) => ({
    name: `${name} · parcours ${i + 1}`,
    points: looped(outline, loop),
  }));
}

/** Triangles : quatre gabarits, trois tailles, cinq orientations, coins nets ou arrondis. */
export function triangles(): Sample[] {
  const out: Sample[] = [];
  let seed = 100;
  for (const [name, shape] of Object.entries(TRIANGLES))
    for (const scale of SIZES)
      for (const angle of [0, 25, 90, 160, 215])
        for (const round of [0, 0.12]) {
          const outline = polygon(placed(shape, deg(angle), scale, [400, 400]), round);
          out.push(
            ...sketches(
              `triangle ${name} ×${scale} à ${angle}°${round ? ' arrondi' : ''}`,
              outline,
              (seed += 10),
              scale,
            ),
          );
        }
  return out;
}

/** Losanges : carré sur la pointe, large, haut ; trois tailles ; droit ou penché de quelques degrés. */
export function diamonds(): Sample[] {
  const out: Sample[] = [];
  let seed = 5000;
  const shapes: [string, Xy[]][] = [
    ['carré sur la pointe', diamond(50, 50)],
    ['large', diamond(70, 40)],
    ['haut', diamond(35, 60)],
  ];
  for (const [name, shape] of shapes)
    for (const scale of SIZES)
      for (const angle of [0, 5, -6])
        for (const round of [0, 0.1]) {
          const outline = polygon(placed(shape, deg(angle), scale, [400, 400]), round);
          out.push(
            ...sketches(
              `losange ${name} ×${scale} à ${angle}°${round ? ' arrondi' : ''}`,
              outline,
              (seed += 10),
              scale,
            ),
          );
        }
  return out;
}

/** Rectangles droits (à quelques degrés près) : carré, large, haut. */
export function rectangles(): Sample[] {
  const out: Sample[] = [];
  let seed = 9000;
  const shapes: [string, Xy[]][] = [
    ['carré', box(100, 100)],
    ['large', box(160, 70)],
    ['haut', box(60, 130)],
  ];
  for (const [name, shape] of shapes)
    for (const scale of SIZES)
      for (const angle of [0, 2, -3])
        for (const round of [0, 0.1]) {
          const outline = polygon(placed(shape, deg(angle), scale, [400, 400]), round);
          out.push(
            ...sketches(
              `rectangle ${name} ×${scale} à ${angle}°${round ? ' arrondi' : ''}`,
              outline,
              (seed += 10),
              scale,
            ),
          );
        }
  return out;
}

/** Cercles (rayons à 8 % près) et ellipses droites. */
export function rounds(kind: 'circle' | 'ellipse'): Sample[] {
  const out: Sample[] = [];
  let seed = kind === 'circle' ? 13000 : 16000;
  const shapes: [string, number, number][] =
    kind === 'circle'
      ? [
          ['rond', 50, 50],
          ['presque rond', 50, 46],
        ]
      : [
          ['large', 80, 40],
          ['haute', 35, 70],
          ['plate', 90, 30],
        ];
  for (const [name, rx, ry] of shapes)
    for (const scale of SIZES)
      out.push(
        ...sketches(
          `${kind === 'circle' ? 'cercle' : 'ellipse'} ${name} ×${scale}`,
          oval(400, 400, rx * scale, ry * scale),
          (seed += 10),
          scale,
        ),
      );
  return out;
}

/** Traits : trois longueurs, huit directions. */
export function lines(): Sample[] {
  const out: Sample[] = [];
  let seed = 20000;
  for (const scale of SIZES)
    for (const angle of [0, 3, 30, 60, 90, 135, 200, 290]) {
      const [a, b] = placed(
        [
          [0, 0],
          [150, 0],
        ],
        deg(angle),
        scale,
        [400, 400],
      );
      for (const uneven of [false, true])
        out.push({
          name: `trait ×${scale} à ${angle}°${uneven ? ' irrégulier' : ''}`,
          points: drawn([a, b], { seed: (seed += 1), noise: 1 + 0.5 * Math.sqrt(scale), uneven }),
        });
    }
  return out;
}

/** Flèches d'un seul geste : le trait, puis la pointe griffonnée autour de son bout. */
export function arrows(): Sample[] {
  const out: Sample[] = [];
  let seed = 23000;
  const shape: Xy[] = [
    [0, 0],
    [150, 0],
    [128, -14],
    [150, 0],
    [130, 15],
  ];
  for (const scale of SIZES)
    for (const angle of [0, 40, 90, 150, 225, 300])
      for (const uneven of [false, true])
        out.push({
          name: `flèche ×${scale} à ${angle}°${uneven ? ' irrégulière' : ''}`,
          points: drawn(placed(shape, deg(angle), scale, [400, 400]), {
            seed: (seed += 1),
            noise: scale < 1 ? 0.8 : 1.5,
            step: scale < 1 ? 3 : 5,
            uneven,
          }),
        });
  return out;
}

/* ----------------------------------------------------------- Tracés libres */

const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number): Xy[] => {
  const out: Xy[] = [];
  const n = Math.max(8, Math.round(Math.abs(to - from) / 6));
  for (let i = 0; i <= n; i++) {
    const t = deg(from + ((to - from) * i) / n);
    out.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  return out;
};

/**
 * Chemins qui ne sont aucune forme, dans une boîte d'environ 100 à 200 de côté. N'y figurent pas
 * les tracés que la tolérance d'avant ce lot prend déjà pour une forme, et qu'il ne change pas :
 * un trapèze ou une demi-lune (rectangle), un pentagone ou un hexagone (cercle).
 */
export const FREE: Record<string, Xy[]> = {
  // Lettres, d'un seul geste.
  'lettre a': [...arc(50, 60, 40, 40, -40, -400), [82, 20], [84, 105]],
  'lettre e': [[15, 60], [85, 60], ...arc(50, 60, 38, 40, 0, -300)],
  'chiffre 8': [...arc(50, 30, 28, 30, 90, -270), ...arc(50, 95, 34, 35, -90, 270)],
  // Le « 4 » : la hampe, la pente, puis la barre qui la recoupe.
  'chiffre 4': [
    [100, 200],
    [100, 0],
    [20, 130],
    [140, 130],
  ],
  // Le même, hampe et barre courtes : ses deux bouts sont proches, il se referme presque.
  'chiffre 4 court': [
    [100, 160],
    [100, 0],
    [20, 130],
    [130, 130],
  ],
  // Le « A » : les deux jambages, puis la barre, d'un seul geste.
  'lettre A': [
    [0, 200],
    [60, 0],
    [120, 200],
    [90, 100],
    [30, 100],
  ],
  // Le même, dont la barre revient au pied du premier jambage : un tracé fermé.
  'lettre A fermée': [
    [0, 200],
    [60, 0],
    [120, 200],
    [96, 120],
    [24, 120],
    [0, 200],
  ],
  // Delta minuscule : une boucle, puis la crosse au-dessus.
  'lettre delta': [...arc(50, 110, 40, 45, -60, -400), ...arc(70, 40, 35, 40, 160, 290)],
  // Boucles d'écriture cursive.
  boucles: Array.from({ length: 121 }, (_, i): Xy => {
    const t = (i / 120) * 6 * Math.PI;
    return [20 * t - 45 * Math.sin(t), 60 - 55 * (1 - Math.cos(t)) * 0.5];
  }),
  // Une boucle seule, qui se recroise.
  boucle: Array.from({ length: 61 }, (_, i): Xy => {
    const t = (i / 60) * 2 * Math.PI;
    return [60 * t - 110 * Math.sin(t), 100 - 80 * (1 - Math.cos(t)) * 0.5];
  }),
  // Hachures : des allers et retours serrés.
  hachures: Array.from({ length: 12 }, (_, i): Xy => [20 * i, i % 2 ? 0 : 120]),
  // Hachures qui remplissent une zone et reviennent à leur départ.
  'hachures fermées': [
    ...Array.from({ length: 11 }, (_, i): Xy => [20 * i, i % 2 ? 120 : 0]),
    [200, 130],
    [0, 130],
    [0, 0],
  ],
  zigzag: Array.from({ length: 9 }, (_, i): Xy => [40 * i, i % 2 ? 0 : 70]),
  spirale: Array.from({ length: 181 }, (_, i): Xy => {
    const t = (i / 180) * 6 * Math.PI;
    return [100 + 5 * t * Math.cos(t), 100 + 5 * t * Math.sin(t)];
  }),
  // Étoile à cinq branches d'un seul geste (les traits se croisent).
  'étoile croisée': Array.from({ length: 6 }, (_, i): Xy => {
    const t = deg(-90 + 144 * i);
    return [100 + 100 * Math.cos(t), 100 + 100 * Math.sin(t)];
  }),
  // Étoile à cinq branches, par son contour.
  'étoile pleine': Array.from({ length: 11 }, (_, i): Xy => {
    const t = deg(-90 + 36 * i);
    const r = i % 2 ? 40 : 100;
    return [100 + r * Math.cos(t), 100 + r * Math.sin(t)];
  }),
  cœur: Array.from({ length: 91 }, (_, i): Xy => {
    const t = (i / 90) * 2 * Math.PI;
    return [
      100 + 6 * 16 * Math.sin(t) ** 3,
      100 - 6 * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)),
    ];
  }),
  // Un « U », un « L », une vague : ouverts.
  'lettre U': [[0, 0], [0, 110], ...arc(60, 110, 60, 50, 180, 0), [120, 0]],
  'lettre L': [
    [0, 0],
    [0, 160],
    [100, 160],
  ],
  vague: Array.from({ length: 81 }, (_, i): Xy => [
    4 * i,
    50 + 40 * Math.sin((i / 80) * 4 * Math.PI),
  ]),
  // Goutte : une pointe, un ventre rond.
  goutte: [[100, 0], ...arc(100, 150, 60, 60, -40, 220), [100, 0]],
  // Feuille : deux arcs entre deux pointes, en biais.
  feuille: placed(
    [...arc(100, 160, 120, 100, 213, 327), ...arc(100, 40, 120, 100, 33, 147)],
    deg(35),
  ),
  // Gribouillis : plusieurs tours emmêlés.
  gribouillis: Array.from({ length: 201 }, (_, i): Xy => {
    const t = (i / 200) * 8 * Math.PI;
    return [100 + 80 * Math.cos(t) * Math.cos(0.37 * t), 100 + 60 * Math.sin(1.3 * t)];
  }),
  // Quadrilatères qui ne sont ni un rectangle droit ni un losange.
  'carré penché de 20°': [...placed(box(100, 100), deg(20)), placed(box(100, 100), deg(20))[0]],
  'carré penché de 30°': [...placed(box(100, 100), deg(30)), placed(box(100, 100), deg(30))[0]],
  'rectangle penché de 30°': [...placed(box(160, 70), deg(30)), placed(box(160, 70), deg(30))[0]],
  'rectangle penché de 45°': [...placed(box(160, 70), deg(45)), placed(box(160, 70), deg(45))[0]],
  'rectangle penché de 60°': [...placed(box(160, 70), deg(60)), placed(box(160, 70), deg(60))[0]],
  'cerf-volant': [
    [60, 0],
    [120, 50],
    [60, 180],
    [0, 50],
    [60, 0],
  ],
};

/** Le jeu de tracés libres, à trois tailles, trois mains chacun. */
export function freehand(): Sample[] {
  const out: Sample[] = [];
  let seed = 30000;
  for (const [name, path] of Object.entries(FREE))
    for (const scale of SIZES)
      for (const uneven of [false, true]) {
        const noise = 1 + 0.5 * Math.sqrt(scale);
        out.push({
          name: `${name} ×${scale}${uneven ? ' irrégulier' : ''}`,
          points: drawn(placed(path, 0, scale, [400, 400]), {
            seed: (seed += 1),
            noise,
            step: scale < 1 ? 3 : 5,
            uneven,
          }),
        });
      }
  return out;
}
