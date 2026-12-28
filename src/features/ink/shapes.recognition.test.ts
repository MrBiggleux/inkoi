import { describe, expect, it } from 'vitest';
import type { InkPoint, InkStroke } from '@/lib/types';
import { recognizeShape, straighten, straightenStrokes, type ShapeKind } from './shapes';
import {
  arrows,
  box,
  diamond,
  diamonds,
  drawn,
  FREE,
  freehand,
  lines,
  looped,
  oval,
  placed,
  polygon,
  rectangles,
  rounds,
  triangles,
  TRIANGLES,
  type Sample,
  type Xy,
} from './test-fixtures/shapes';

// Formes reconnues (#702) : le jeu de tracés fabriqués (`test-fixtures/shapes.ts`) pour les sept
// formes, le jeu de tracés libres qui ne doit rien reconnaître, la règle de départage, et le
// redressement à la demande. Les essais d'origine (`shapes.test.ts`) restent tels quels.

const deg = (angle: number) => (angle * Math.PI) / 180;
const kind = (points: readonly InkPoint[], scale?: number) =>
  recognizeShape(points, scale)?.kind ?? null;
/** Tracés d'un jeu qui ne sont pas reconnus comme `want` : la liste doit être vide. */
const misses = (samples: Sample[], want: ShapeKind | null) =>
  samples.filter((s) => kind(s.points) !== want).map((s) => `${s.name} → ${kind(s.points)}`);

/** Sommets d'une forme reconnue : les points où son tracé tourne. */
function turns(points: readonly InkPoint[]): Xy[] {
  const out: Xy[] = [[points[0].x, points[0].y]];
  for (let i = 1; i < points.length - 1; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    const along = Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(c.x - b.x, c.y - b.y);
    if (Math.abs(cross) > 0.05 * along) out.push([b.x, b.y]);
  }
  const last = points[points.length - 1];
  out.push([last.x, last.y]);
  return out;
}
/** Plus grand écart entre des sommets trouvés et ceux que l'on a dessinés (ordre libre). */
const offset = (found: Xy[], wanted: Xy[]) =>
  Math.max(
    ...wanted.map((w) => Math.min(...found.map((f) => Math.hypot(f[0] - w[0], f[1] - w[1])))),
  );

describe('jeu de tracés fabriqués : chaque forme est reconnue', () => {
  // Trois tailles, plusieurs orientations ; chaque contour est parcouru de six façons : départ à
  // un sommet ou en plein côté, dans les deux sens, pas réguliers ou non, trou ou dépassement à
  // la fermeture.
  it('triangle : quatre gabarits, coins nets ou arrondis (720 tracés)', () => {
    const samples = triangles();
    expect(samples).toHaveLength(720);
    expect(misses(samples, 'triangle')).toEqual([]);
  });

  it('losange : carré sur la pointe, large, haut, droit ou penché de 6° (324 tracés)', () => {
    const samples = diamonds();
    expect(samples).toHaveLength(324);
    expect(misses(samples, 'diamond')).toEqual([]);
  });

  it('les cinq formes d’avant ne reculent pas : rectangle, cercle, ellipse, trait, flèche', () => {
    expect(misses(rectangles(), 'rectangle')).toEqual([]);
    expect(misses(rounds('circle'), 'circle')).toEqual([]);
    expect(misses(rounds('ellipse'), 'ellipse')).toEqual([]);
    expect(misses(lines(), 'line')).toEqual([]);
    expect(misses(arrows(), 'arrow')).toEqual([]);
  });
});

describe('jeu de tracés libres : rien n’est reconnu', () => {
  it('lettres, boucles, hachures, spirale, étoiles, cœur, zigzag, quadrilatères penchés', () => {
    const samples = freehand();
    // Chaque chemin de `FREE`, à trois tailles, d'une main régulière puis irrégulière.
    expect(samples).toHaveLength(Object.keys(FREE).length * 6);
    expect(misses(samples, null)).toEqual([]);
  });

  it('un « o » d’écriture est trop petit pour être un cercle, un grand rond en est un', () => {
    expect(kind(looped(oval(100, 100, 9, 10), { step: 2, noise: 0.5 }))).toBeNull();
    expect(kind(looped(oval(100, 100, 40, 42)))).toBe('circle');
  });

  it('un petit triangle d’écriture (delta majuscule) reste de l’écriture', () => {
    const small = polygon(placed(TRIANGLES.equilateral, 0, 0.2, [100, 100]));
    expect(kind(looped(small, { step: 2, noise: 0.4 }))).toBeNull();
  });

  // Pièges du triangle : trois côtés droits et une queue. Le point le plus loin du polygone
  // (`POLYGON_WORST`) les écarte ; sans lui, tous deux deviennent des triangles.
  it('le « 4 » et le « A », même presque refermés, ne sont pas des triangles', () => {
    for (const name of ['chiffre 4', 'chiffre 4 court', 'lettre A', 'lettre A fermée'])
      for (const scale of [0.6, 1, 2, 6])
        expect(
          kind(drawn(placed(FREE[name], 0, scale, [400, 400]), { noise: 1 })),
          `${name} ×${scale}`,
        ).toBeNull();
  });
});

describe('triangle : tel que dessiné', () => {
  const drawnAt: Xy[] = placed(TRIANGLES.quelconque, deg(25), 2, [400, 400]);

  it('garde ses trois sommets, sans le rendre isocèle ni équilatéral', () => {
    const shape = recognizeShape(looped(polygon(drawnAt), { seed: 3 }))!;
    expect(shape.kind).toBe('triangle');
    const found = turns(shape.points);
    // Trois sommets, et le premier répété pour refermer.
    expect(found).toHaveLength(4);
    expect(found[3]).toEqual(found[0]);
    expect(offset(found, drawnAt)).toBeLessThan(4);
  });

  it('part du sommet du haut et tourne dans le sens des aiguilles d’une montre, d’où qu’il ait été dessiné', () => {
    const outlines = [
      looped(polygon(drawnAt), { seed: 1 }),
      looped(polygon(drawnAt), { seed: 2, reverse: true, start: 0.4 }),
      looped(polygon(drawnAt), { seed: 3, start: 0.8, over: 0.05 }),
    ].map((points) => turns(recognizeShape(points)!.points));
    const top = [...drawnAt].sort((a, b) => a[1] - b[1])[0];
    for (const found of outlines) {
      expect(Math.hypot(found[0][0] - top[0], found[0][1] - top[1])).toBeLessThan(4);
      // Aire signée positive : sens des aiguilles d'une montre, l'axe des y vers le bas.
      const [a, b, c] = found;
      expect((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])).toBeGreaterThan(0);
    }
  });

  it('des coins arrondis redeviennent nets : le sommet est au croisement des côtés', () => {
    const shape = recognizeShape(looped(polygon(drawnAt, 0.15), { seed: 5 }))!;
    expect(shape.kind).toBe('triangle');
    expect(offset(turns(shape.points), drawnAt)).toBeLessThan(6);
  });

  it('un côté à moins de 4° de l’horizontale s’y pose ; à 8°, il reste en biais', () => {
    const tilted = (angle: number) =>
      turns(
        recognizeShape(
          looped(polygon(placed(TRIANGLES.quelconque, deg(angle), 2, [400, 400])), { noise: 0.5 }),
        )!.points,
      );
    // Le gabarit « quelconque » a un côté à 167° : tourné de 11°, il est à 2° de l'horizontale.
    const flat = tilted(11);
    const ys = flat.map((v) => v[1]).sort((a, b) => a - b);
    expect(ys[ys.length - 1] - ys[ys.length - 2]).toBe(0);
    const slanted = tilted(5).map((v) => v[1]);
    expect(new Set(slanted.slice(0, 3)).size).toBe(3);
  });

  it('le sommet opposé à un côté droit se centre à moins de 5 % de ce côté, pas au-delà', () => {
    const apexOf = (shift: number) => {
      const shape = recognizeShape(
        looped(
          polygon([
            [300 + shift, 200],
            [400, 400],
            [200, 400],
          ]),
          { noise: 0.3 },
        ),
      )!;
      expect(shape.kind).toBe('triangle');
      const [apex, right, left] = turns(shape.points);
      // Où est le sommet, et de combien il s'écarte du milieu de la base (au centième près).
      return { x: apex[0], off: Math.abs(apex[0] - (right[0] + left[0]) / 2) };
    };
    // Base de 200 : 6 de côté (3 %) se centre, 24 (12 %) reste là où il a été dessiné.
    expect(apexOf(6).off).toBeLessThan(0.02);
    expect(Math.abs(apexOf(6).x - 300)).toBeLessThan(1);
    expect(Math.abs(apexOf(24).x - 324)).toBeLessThan(3);
    expect(apexOf(24).off).toBeGreaterThan(20);
  });

  it('un triangle rectangle garde son angle droit, sans être centré', () => {
    const found = turns(
      recognizeShape(
        looped(
          polygon([
            [200, 200],
            [202, 400],
            [400, 398],
          ]),
          { noise: 0.3 },
        ),
      )!.points,
    );
    // Sans le point qui referme la forme : trois sommets.
    expect(found).toHaveLength(4);
    const xs = found
      .slice(0, 3)
      .map((v) => v[0])
      .sort((a, b) => a - b);
    const ys = found
      .slice(0, 3)
      .map((v) => v[1])
      .sort((a, b) => a - b);
    // Deux sommets à la même abscisse (côté vertical), deux à la même ordonnée (côté horizontal).
    expect(xs[1] - xs[0]).toBe(0);
    expect(Math.abs(xs[0] - 201)).toBeLessThan(0.5);
    // Le troisième sommet reste au bout du côté horizontal : il n'est pas ramené au milieu.
    expect(Math.abs(xs[2] - 400)).toBeLessThan(0.5);
    expect(ys[2] - ys[1]).toBe(0);
  });

  it('un côté presque vertical s’y pose, et le sommet d’en face se centre à moins de 5 %', () => {
    const apexOf = (shift: number) => {
      const shape = recognizeShape(
        looped(
          polygon([
            [200, 200],
            [204, 400],
            [400, 300 + shift],
          ]),
          { noise: 0.3 },
        ),
      )!;
      expect(shape.kind).toBe('triangle');
      const [a, apex, b] = turns(shape.points);
      // Le côté dessiné de 200 à 204 est vertical, à mi-chemin.
      expect(a[0]).toBe(b[0]);
      expect(Math.abs(a[0] - 202)).toBeLessThan(0.5);
      return { y: apex[1], off: Math.abs(apex[1] - (a[1] + b[1]) / 2) };
    };
    // Côté de 200 : 6 d'écart (3 %) se centre, 24 (12 %) reste là où il a été dessiné.
    expect(apexOf(6).off).toBeLessThan(0.02);
    expect(Math.abs(apexOf(6).y - 300)).toBeLessThan(1);
    expect(Math.abs(apexOf(24).y - 324)).toBeLessThan(3);
    expect(apexOf(24).off).toBeGreaterThan(20);
  });
});

describe('coins arrondis : les sommets sont ceux des côtés, pas ceux de l’arrondi', () => {
  // Chaque côté est la droite de son milieu, bouts exclus (`CORNER_TRIM`) : lus avec leurs bouts
  // arrondis, les côtés tournent et les sommets s'écartent de 2 à 4 pixels.
  it.each(Object.keys(TRIANGLES))(
    'triangle %s aux coins arrondis de 20 %% : sommets à moins d’un pixel de ceux qui sont dessinés',
    (name) => {
      const wanted = placed(TRIANGLES[name], deg(17), 2, [400, 400]);
      const shape = recognizeShape(looped(polygon(wanted, 0.2), { seed: 3, noise: 0.5 }))!;
      expect(shape.kind).toBe('triangle');
      expect(offset(turns(shape.points), wanted)).toBeLessThan(1);
    },
  );
});

describe('fermeture : le dépassement n’est pas lu', () => {
  // La main repasse sur le début du tracé avant de s'arrêter : sans la coupe de ce bout, le sommet
  // de départ compte deux fois et la forme n'est plus reconnue.
  it.each([
    ['losange', placed(diamond(100, 60), 0, 1, [500, 500]), 0, 'diamond'],
    ['losange', placed(diamond(100, 60), 0, 1, [500, 500]), 0.25, 'diamond'],
    ['triangle', placed(TRIANGLES.quelconque, 0, 1, [500, 500]), 0, 'triangle'],
    ['triangle', placed(TRIANGLES.equilateral, 0, 1, [500, 500]), 0, 'triangle'],
  ] as const)(
    '%s parti d’un sommet, dépassé de 10 %% de son tour : reconnu dans les deux sens',
    (_name, shape, start, want) => {
      for (const reverse of [false, true])
        expect(kind(looped(polygon(shape), { seed: 7, noise: 1, start, reverse, over: 0.1 }))).toBe(
          want,
        );
    },
  );
});

describe('polygone refusé : ce que ses côtés n’expliquent pas assez', () => {
  it('une feuille (deux arcs, deux pointes) n’est pas un losange : ses côtés sont courbes', () => {
    const leaf = drawn(placed(FREE.feuille, deg(236), 2, [500, 500]), { seed: 328480, noise: 1 });
    expect(kind(leaf)).not.toBe('diamond');
    expect(kind(leaf)).not.toBe('triangle');
  });

  it('un triangle très arrondi et tremblé reste tel quel', () => {
    const blob = looped(polygon(placed(TRIANGLES.quelconque, deg(348), 2, [500, 500]), 0.42), {
      seed: 815820,
      noise: 3,
    });
    expect(kind(blob)).toBeNull();
  });

  it('un losange si arrondi qu’une ellipse l’explique mieux est une ellipse', () => {
    const soft = looped(polygon(placed(diamond(115, 48), 0, 1, [500, 500]), 0.48), {
      seed: 12996,
      noise: 0,
    });
    expect(kind(soft)).toBe('ellipse');
    // Le même, aux coins à peine arrondis, est un losange.
    expect(kind(looped(polygon(placed(diamond(115, 48), 0, 1, [500, 500]), 0.1)))).toBe('diamond');
  });

  it('une lame (deux côtés presque parallèles) n’est pas un triangle', () => {
    const blade: Xy[] = [
      [36, 28],
      [6, 32],
      [-73, -14],
    ];
    const sliver = looped(polygon(placed(blade, 0, 1, [500, 500]), 0.19), {
      seed: 302721,
      noise: 0,
    });
    expect(kind(sliver)).toBeNull();
  });

  it('des coins si arrondis que les sommets tomberaient loin du tracé : rien', () => {
    const pebble = looped(polygon(placed(TRIANGLES.rectangle, deg(126), 1, [500, 500]), 0.41), {
      seed: 869331,
      noise: 1,
    });
    expect(kind(pebble)).toBeNull();
  });
});

describe('losange : redressé sur ses axes', () => {
  it('dessiné penché de 6°, il a une diagonale horizontale et une verticale', () => {
    const shape = recognizeShape(
      looped(polygon(placed(diamond(140, 80), deg(6), 1, [400, 400])), { seed: 7 }),
    )!;
    expect(shape.kind).toBe('diamond');
    const [top, right, bottom, left, back] = turns(shape.points);
    expect(back).toEqual(top);
    expect(top[0]).toBe(bottom[0]);
    expect(left[1]).toBe(right[1]);
    // Pointe en haut, sens des aiguilles d'une montre ; ses diagonales restent les siennes.
    expect(top[1]).toBeLessThan(left[1]);
    expect(right[0]).toBeGreaterThan(top[0]);
    expect(Math.abs(right[0] - left[0] - 280)).toBeLessThan(8);
    expect(Math.abs(bottom[1] - top[1] - 160)).toBeLessThan(8);
  });

  it('un carré posé sur la pointe est un losange', () => {
    for (const angle of [35, 45, 55])
      expect(kind(looped(polygon(placed(box(200, 200), deg(angle), 1, [400, 400]))))).toBe(
        'diamond',
      );
  });

  it('un rectangle droit n’est jamais un losange, même aux coins arrondis', () => {
    for (const [width, height] of [
      [200, 200],
      [300, 140],
      [120, 260],
    ])
      for (const round of [0, 0.15, 0.3])
        for (const angle of [0, 3, -3])
          expect(
            kind(looped(polygon(placed(box(width, height), deg(angle), 1, [400, 400]), round))),
          ).toBe('rectangle');
  });

  it('un rectangle penché n’est pas un losange : il reste tel quel', () => {
    for (const [width, height] of [
      [300, 140],
      [240, 160],
      [120, 260],
    ])
      for (let angle = 15; angle <= 75; angle += 5)
        expect(
          kind(looped(polygon(placed(box(width, height), deg(angle), 1, [400, 400])))),
          `${width} × ${height} à ${angle}°`,
        ).toBeNull();
  });
});

describe('départage entre candidats', () => {
  it('un triangle aux coins arrondis reste un triangle, un rond reste un rond', () => {
    const corners = placed(TRIANGLES.equilateral, 0, 2, [400, 400]);
    for (const round of [0.1, 0.15, 0.2])
      expect(kind(looped(polygon(corners, round))), `arrondi ${round}`).toBe('triangle');
    // Plus de la moitié de chaque côté en courbe : ni trois côtés droits, ni une ellipse.
    expect(kind(looped(polygon(corners, 0.3)))).toBeNull();
    // Un rond, lui, n'a aucun côté droit.
    expect(kind(looped(oval(400, 400, 100, 96)))).toBe('circle');
    expect(kind(looped(oval(400, 400, 160, 70)))).toBe('ellipse');
  });

  // Avant ce lot, un carré penché de 10 à 20° passait pour un cercle : quatre côtés droits ne
  // sont plus jamais une ellipse.
  it('un carré penché n’est ni un cercle ni un losange : rien, ou un rectangle s’il est presque droit', () => {
    for (let angle = 10; angle <= 30; angle += 5)
      for (const scale of [0.6, 1, 3]) {
        const got = kind(looped(polygon(placed(box(100, 100), deg(angle), scale, [400, 400]))));
        expect([null, 'rectangle'], `à ${angle}°, ×${scale} : ${got}`).toContain(got);
        if (angle >= 15) expect(got).toBeNull();
      }
  });

  it('un triangle plat n’est plus pris pour un rectangle', () => {
    // Dans son cadre, il colle au rectangle à la tolérance d'avant ; ses trois côtés l'expliquent
    // mieux.
    const flat: Xy[] = [
      [0, 60],
      [60, 30],
      [140, 60],
    ];
    for (const scale of [2, 4])
      expect(kind(looped(polygon(placed(flat, 0, scale, [400, 400]))))).toBe('triangle');
  });

  it('un dépassement à la fermeture n’ajoute pas de sommet', () => {
    // La fin du tracé repasse sur son début, coin compris : elle n'est pas lue (`OVERSHOOT`).
    const corners = placed(diamond(60, 60), 0, 1, [400, 400]);
    for (const start of [0.2, 0.24, 0.45, 0.7, 0.95])
      expect(
        kind(looped(polygon(corners), { start, over: 0.08, step: 3, noise: 1.2 })),
        `départ à ${start}`,
      ).toBe('diamond');
  });

  it('un côté qui tremble ne compte pas pour deux', () => {
    // Un pli de 15° au milieu d'un côté : toujours trois côtés (`FLAT_TURN`).
    const bent: Xy[] = [
      [300, 200],
      [400, 400],
      [300, 413],
      [200, 400],
    ];
    expect(kind(looped(polygon(bent), { noise: 0.5 }))).toBe('triangle');
  });
});

describe('échelle : la forme est reconnue telle qu’on la voit', () => {
  // Tableau blanc : un triangle de 200 unités du plan, vu à 25 %, 100 % et 400 %.
  // Tourné de 25° : aucun côté n'est assez près d'un axe pour y être posé.
  const corners = placed(TRIANGLES.quelconque, deg(25), 2, [400, 400]);
  const seen = (zoom: number) =>
    // Dessiné à ce zoom : des points tous les 5 pixels à l'écran, un tremblement de 1,5 pixel.
    looped(polygon(corners.map(([x, y]): Xy => [x * zoom, y * zoom]))).map((p) => ({
      x: p.x / zoom,
      y: p.y / zoom,
      p: p.p,
    }));

  it.each([0.25, 1, 4])('à %s : le même triangle, en unités du plan', (zoom) => {
    const shape = recognizeShape(seen(zoom), zoom)!;
    expect(shape.kind).toBe('triangle');
    // Les sommets sont ceux du plan, à 4 pixels d'écran près.
    expect(offset(turns(shape.points), corners)).toBeLessThan(4 / zoom);
    // Des points tous les 4 pixels à l'écran, comme une forme tenue immobile à ce zoom.
    const gaps = shape.points
      .slice(1)
      .map((p, i) => Math.hypot(p.x - shape.points[i].x, p.y - shape.points[i].y) * zoom);
    expect(Math.max(...gaps)).toBeLessThan(4.6);
    expect(Math.min(...gaps)).toBeGreaterThan(3.4);
  });

  it('les seuils sont en pixels : trop petit de loin, reconnu de près', () => {
    const small = placed(TRIANGLES.equilateral, 0, 0.6, [400, 400]);
    const points = looped(polygon(small), { noise: 0.2, step: 1 });
    // 60 unités : 15 pixels à 25 % (de l'écriture), 60 à 100 %, 240 à 400 %.
    expect(kind(points, 0.25)).toBeNull();
    expect(kind(points, 1)).toBe('triangle');
    expect(kind(points, 4)).toBe('triangle');
  });

  it.each([1, 3])('à l’échelle %s, la forme est écrite au centième d’unité', (scale) => {
    const points = recognizeShape(
      looped(polygon(placed(TRIANGLES.quelconque, deg(25), 0.5, [100, 100]))),
      scale,
    )!.points;
    for (const p of points) {
      expect(p.x).toBe(Math.round(p.x * 100) / 100);
      expect(p.y).toBe(Math.round(p.y * 100) / 100);
    }
    // Pas au dixième : l'arrondi d'une échelle se verrait à un zoom plus fort.
    expect(points.some((p) => p.x !== Math.round(p.x * 10) / 10)).toBe(true);
  });

  it('sans échelle, rien ne change pour les carnets : unités de la page', () => {
    const points = looped(polygon(corners));
    expect(recognizeShape(points)).toEqual(recognizeShape(points, 1));
  });
});

describe('redresser un tracé déjà posé', () => {
  const raw: Record<ShapeKind, InkPoint[]> = {
    line: drawn([
      [100, 100],
      [400, 180],
    ]),
    arrow: drawn(
      [
        [100, 300],
        [400, 300],
        [370, 280],
        [400, 300],
        [372, 322],
      ],
      { noise: 1 },
    ),
    rectangle: looped(polygon(placed(box(300, 150), 0, 1, [400, 400]))),
    circle: looped(oval(400, 400, 100, 96)),
    ellipse: looped(oval(400, 400, 160, 70)),
    triangle: looped(polygon(placed(TRIANGLES.quelconque, 0, 2, [400, 400]))),
    diamond: looped(polygon(placed(diamond(120, 80), 0, 1, [400, 400]))),
  };

  it.each(Object.keys(raw) as ShapeKind[])(
    '%s : la forme que la tenue immobile aurait faite',
    (k) => {
      const shape = straighten(raw[k])!;
      expect(shape.kind).toBe(k);
      expect(shape).toEqual(recognizeShape(raw[k]));
    },
  );

  it.each(Object.keys(raw) as ShapeKind[])('%s déjà nette : rien à écrire', (k) => {
    const clean = straighten(raw[k])!.points;
    // La forme est toujours reconnue, mais elle est déjà ce qu'on en tirerait.
    expect(recognizeShape(clean)!.kind).toBe(k);
    expect(straighten(clean)).toBeNull();
  });

  // Une forme déjà nette n'est réécrite à aucun zoom : posée à une échelle, relancée à une autre.
  // Tout le jeu fabriqué des sept formes ; un tiers des tracés par couple d'échelles (2 % à 800 %).
  it.each([
    [1, 4],
    [1, 0.25],
    [0.25, 8],
    [8, 0.5],
    [4, 4],
    [0.5, 2],
  ])('une forme nette posée à l’échelle %s n’est pas réécrite à l’échelle %s', (made, seen) => {
    const samples = [
      ...triangles(),
      ...diamonds(),
      ...rectangles(),
      ...rounds('circle'),
      ...rounds('ellipse'),
      ...lines(),
      ...arrows(),
    ];
    const rewritten: string[] = [];
    let checked = 0;
    for (const [i, sample] of samples.entries()) {
      if (i % 3 !== (made * 8 + seen * 4) % 3) continue;
      // Le tracé fabriqué est en pixels : le voici dans les unités d'un plan vu à l'échelle `made`.
      const plane = sample.points.map((p) => ({ x: p.x / made, y: p.y / made, p: p.p }));
      const clean = straighten(plane, made);
      if (!clean) continue;
      checked++;
      if (straighten(clean.points, seen)) rewritten.push(sample.name);
    }
    expect(checked).toBeGreaterThan(450);
    expect(rewritten).toEqual([]);
  });

  // Vu de loin, le tremblement d'une main tient dans un demi-pixel : le tracé n'en est pas « déjà
  // net » pour autant. Tout ce que la tenue immobile reconnaît à cette échelle est redressé.
  it.each([0.1, 0.19, 0.33, 0.5])(
    'à l’échelle %s, tout tracé à main levée reconnu est redressé',
    (scale) => {
      const samples = [
        ...triangles(),
        ...diamonds(),
        ...rectangles(),
        ...rounds('circle'),
        ...rounds('ellipse'),
        ...lines(),
        ...arrows(),
      ];
      const seen = samples.filter((sample) => recognizeShape(sample.points, scale));
      const left = seen.filter((sample) => !straighten(sample.points, scale));
      // Les plus petits tracés ne sont plus des formes de si loin : il en reste assez pour juger.
      expect(seen.length).toBeGreaterThan(500);
      expect(left.map((sample) => sample.name)).toEqual([]);
    },
  );

  it('cercle net puis déformé d’un pixel : il est redressé de nouveau', () => {
    const clean = straighten(raw.circle)!.points;
    // Un huitième de tour après le haut : vers le haut et la droite, c'est s'écarter du cercle.
    const bumped = clean.map((p, i) => (i === 19 ? { ...p, x: p.x + 1, y: p.y - 1 } : p));
    expect(straighten(clean)).toBeNull();
    expect(straighten(bumped)?.kind).toBe('circle');
  });

  it('flèche nette : sa pointe, bornée en pixels à l’échelle du geste, n’est pas refaite ailleurs', () => {
    // Trait de 300 unités à 100 % : pointe de 60 unités. À 400 %, la tenue immobile en ferait une
    // de 15 unités ; la flèche est pourtant déjà nette.
    const clean = straighten(raw.arrow, 1)!.points;
    const tip = turns(clean)[1];
    const barb = Math.hypot(clean.at(-1)!.x - tip[0], clean.at(-1)!.y - tip[1]);
    expect(barb).toBeCloseTo(60, 1);
    for (const scale of [0.25, 0.5, 2, 4, 8]) expect(straighten(clean, scale)).toBeNull();
    // Une barbe pliée d'un pixel : ce n'est plus une flèche nette, elle est refaite.
    const bent = clean.map((p, i) => (i === clean.length - 4 ? { ...p, y: p.y + 1 } : p));
    expect(straighten(bent, 1)?.kind).toBe('arrow');
  });

  it('flèche nette au trait très long : elle se lit comme un trait, et reste pourtant une flèche', () => {
    const hand = drawn(
      [
        [0, 500],
        [3000, 500],
        [2700, 400],
        [3000, 500],
        [2720, 610],
      ],
      { noise: 1 },
    );
    const clean = straighten(hand)!;
    expect(clean.kind).toBe('arrow');
    // Pointe de 60 pour un trait de 3 000 : la tenue immobile n'y verrait qu'un trait.
    expect(recognizeShape(clean.points)?.kind).toBe('line');
    expect(straighten(clean.points)).toBeNull();
    expect(straighten(clean.points, 0.5)).toBeNull();
  });

  it('trait ou triangle déjà droits, tournés de 2° : ils ne sont pas reposés sur un axe', () => {
    const turn = (points: readonly InkPoint[]) =>
      points.map((p) => ({
        x:
          Math.round(
            (400 + (p.x - 400) * Math.cos(deg(2)) - (p.y - 400) * Math.sin(deg(2))) * 100,
          ) / 100,
        y:
          Math.round(
            (400 + (p.x - 400) * Math.sin(deg(2)) + (p.y - 400) * Math.cos(deg(2))) * 100,
          ) / 100,
        p: p.p,
      }));
    const flat: Xy[] = [
      [100, 400],
      [400, 400],
    ];
    const line = turn(straighten(drawn(flat, { noise: 1 }))!.points);
    // Un triangle à la base horizontale, net, puis tourné : sa base est à 2° de l'horizontale.
    const level = looped(polygon(placed(TRIANGLES.equilateral, 0, 2, [400, 400])), { noise: 1 });
    const base = turn(straighten(level)!.points);
    const lowest = (points: readonly InkPoint[]) =>
      turns(points)
        .slice(0, 3)
        .map((v) => v[1])
        .sort((a, b) => b - a);
    // La tenue immobile les poserait sur l'axe (moins de 4°) ; déjà droits, ils restent où ils sont.
    expect(new Set(recognizeShape(line)!.points.map((p) => p.y)).size).toBe(1);
    expect(straighten(line)).toBeNull();
    expect(recognizeShape(base)!.kind).toBe('triangle');
    expect(lowest(recognizeShape(base)!.points)[0] - lowest(recognizeShape(base)!.points)[1]).toBe(
      0,
    );
    expect(lowest(base)[0] - lowest(base)[1]).toBeGreaterThan(5);
    expect(straighten(base)).toBeNull();
    expect(straighten(base, 4)).toBeNull();
  });

  it('cercle net : ses quatre bouts sont des points du dessin, son cadre est le même à tout zoom', () => {
    for (const r of [37, 50, 73, 121]) {
      const round = straighten(looped(oval(400, 400, r, r), { noise: 0.5 }), 1)!;
      expect(round.kind).toBe('circle');
      expect((round.points.length - 1) % 4).toBe(0);
      const xs = round.points.map((p) => p.x);
      const ys = round.points.map((p) => p.y);
      expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(Math.max(...ys) - Math.min(...ys), 1);
      // Posé de loin puis vu de près, ses facettes se voient : il reste le cercle qu'il est.
      const far = straighten(
        looped(oval(400, 400, r, r), { noise: 0.5 }).map((p) => ({ ...p, x: p.x * 4, y: p.y * 4 })),
        0.25,
      )!;
      expect(straighten(far.points, 8)).toBeNull();
    }
  });

  it('un tracé qui ne ressemble à rien reste tel quel', () => {
    expect(straighten(drawn(FREE.spirale))).toBeNull();
    expect(straighten(drawn(FREE['lettre A']))).toBeNull();
  });

  it('une forme nette puis déformée d’un pixel est redressée de nouveau', () => {
    const clean = straighten(raw.rectangle)!.points;
    const bumped = clean.map((p, i) => (i === 20 ? { ...p, y: p.y + 1 } : p));
    expect(straighten(bumped)?.kind).toBe('rectangle');
  });

  it.each(['circle', 'triangle', 'rectangle'] as const)(
    '%s net dont la fin manque (gomme) : tous ses points sont sur la forme, il est pourtant refermé',
    (k) => {
      const clean = straighten(raw[k])!.points;
      const open = clean.slice(0, Math.round(clean.length * 0.94));
      const closed = straighten(open)!;
      expect(closed.kind).toBe(k);
      expect(closed.points.at(-1)).toMatchObject({ x: closed.points[0].x, y: closed.points[0].y });
    },
  );

  it('dans une liste : seuls les tracés choisis et reconnus changent, sous le même identifiant', () => {
    const stroke = (
      id: string,
      points: InkPoint[],
      tool: InkStroke['tool'] = 'pen',
    ): InkStroke => ({
      id,
      tool,
      color: tool === 'pen' ? '#123456' : '#f2c94c',
      size: tool === 'pen' ? 3 : 18,
      points,
    });
    const strokes = [
      stroke('triangle', raw.triangle),
      stroke('surligné', raw.diamond, 'highlighter'),
      stroke('gribouillis', drawn(FREE.gribouillis)),
      stroke('hors sélection', raw.circle),
    ];
    const result = straightenStrokes(strokes, new Set(['triangle', 'surligné', 'gribouillis']))!;
    expect(result.count).toBe(2);
    expect(result.strokes.map((s) => s.id)).toEqual(strokes.map((s) => s.id));
    // Outil, couleur et épaisseur sont ceux du tracé ; seuls ses points changent.
    expect(result.strokes[0]).toEqual({ ...strokes[0], points: straighten(raw.triangle)!.points });
    expect(result.strokes[1]).toEqual({ ...strokes[1], points: straighten(raw.diamond)!.points });
    // Ni reconnu, ni choisi : le même objet, pas une copie.
    expect(result.strokes[2]).toBe(strokes[2]);
    expect(result.strokes[3]).toBe(strokes[3]);
    // Rien de reconnu : rien à écrire.
    expect(straightenStrokes(strokes, new Set(['gribouillis']))).toBeNull();
    expect(straightenStrokes(result.strokes, new Set(['triangle', 'surligné']))).toBeNull();
  });
});
