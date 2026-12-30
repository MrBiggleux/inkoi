import { describe, expect, it } from 'vitest';
import type { WhiteboardRegionSummary } from '@/lib/types';
import {
  boardBounds,
  centredOn,
  clampMove,
  clampToPlane,
  clampView,
  clampZoom,
  fitRect,
  insidePlane,
  levelFor,
  MAX_ZOOM,
  MIN_ZOOM,
  PLANE_LIMIT,
  REGION,
  regionsToRead,
  tilesFor,
  tileWorld,
  viewRect,
  zoomAt,
  placeBar,
  barFits,
  controlsLayout,
} from './geometry';

// Géométrie du tableau blanc (ADR 0023 § 3 et § 6) : zoom sous le pointeur, bornes du zoom et du
// plan, « tout afficher », régions à lire, tuiles.

const summary = (
  rx: number,
  ry: number,
  count: number,
  bounds: [number, number, number, number] | null,
): WhiteboardRegionSummary => ({
  rx,
  ry,
  count,
  bounds: bounds && { minX: bounds[0], minY: bounds[1], maxX: bounds[2], maxY: bounds[3] },
});

describe('zoom', () => {
  it('zoome sous le pointeur sans déplacer le point visé', () => {
    const view = { tx: 100, ty: -40, zoom: 0.7 };
    const next = zoomAt(view, 300, 200, 2.1);
    const world = { x: (300 - view.tx) / view.zoom, y: (200 - view.ty) / view.zoom };
    expect(next.zoom).toBe(2.1);
    expect(world.x * next.zoom + next.tx).toBeCloseTo(300);
    expect(world.y * next.zoom + next.ty).toBeCloseTo(200);
  });

  it('reste entre 2 % et 800 %, le point visé toujours en place', () => {
    expect([MIN_ZOOM, MAX_ZOOM]).toEqual([0.02, 8]);
    expect(clampZoom(0.001)).toBe(0.02);
    expect(clampZoom(50)).toBe(8);
    expect(clampZoom(Number.NaN)).toBe(1);
    const view = { tx: 0, ty: 0, zoom: 1 };
    const far = zoomAt(view, 640, 400, 0.0001);
    expect(far.zoom).toBe(0.02);
    expect(640 * far.zoom + far.tx).toBeCloseTo(640);
    const near = zoomAt(view, 640, 400, 1000);
    expect(near.zoom).toBe(8);
    expect(400 * near.zoom + near.ty).toBeCloseTo(400);
  });
});

describe('bornes du plan', () => {
  it('garde le milieu de l’écran dans le plan', () => {
    const inside = centredOn(500, -300, 1, 1280, 800);
    expect(clampView(inside, 1280, 800)).toBe(inside);
    const beyond = clampView(
      centredOn(PLANE_LIMIT + 5000, -PLANE_LIMIT - 1, 0.5, 1280, 800),
      1280,
      800,
    );
    const seen = viewRect(beyond, 1280, 800);
    expect((seen.x0 + seen.x1) / 2).toBeCloseTo(PLANE_LIMIT);
    expect((seen.y0 + seen.y1) / 2).toBeCloseTo(-PLANE_LIMIT);
    expect(beyond.zoom).toBe(0.5);
  });

  it('arrête un déplacement au bord, sur chaque axe', () => {
    const box = { x0: PLANE_LIMIT - 300, y0: 0, x1: PLANE_LIMIT - 100, y1: 50 };
    expect(clampMove(box, 40, 12)).toEqual({ dx: 40, dy: 12 });
    expect(clampMove(box, 500, -PLANE_LIMIT * 3)).toEqual({ dx: 100, dy: -PLANE_LIMIT });
    const left = { x0: -PLANE_LIMIT + 10, y0: 0, x1: -PLANE_LIMIT + 60, y1: 50 };
    expect(clampMove(left, -200, 0)).toEqual({ dx: -10, dy: 0 });
  });

  it('dit si une boîte tient dans le plan, et y garde un point de tracé', () => {
    expect(insidePlane({ x0: -PLANE_LIMIT, y0: -1, x1: PLANE_LIMIT, y1: 1 })).toBe(true);
    expect(insidePlane({ x0: 0, y0: 0, x1: PLANE_LIMIT + 0.5, y1: 1 })).toBe(false);
    expect(insidePlane({ x0: 0, y0: 0, x1: Number.POSITIVE_INFINITY, y1: 1 })).toBe(false);
    expect(clampToPlane(PLANE_LIMIT + 40, 6)).toBe(PLANE_LIMIT - 6);
    expect(clampToPlane(-PLANE_LIMIT - 40, 6)).toBe(-PLANE_LIMIT + 6);
    expect(clampToPlane(12, 6)).toBe(12);
  });
});

describe('« tout afficher »', () => {
  it('se calcule sur les bornes des régions et des cadres, sans objet', () => {
    const bounds = boardBounds(
      [summary(0, 0, 3, [10, 20, 400, 300]), summary(4, -2, 1, [9000, -3000, 9100, -2950])],
      [{ x0: -500, y0: -80, x1: 600, y1: 700 }],
    );
    expect(bounds).toEqual({ x0: -500, y0: -3000, x1: 9100, y1: 700 });
    // Une région sans boîte, ou une boîte infinie, ne compte pas.
    expect(boardBounds([summary(0, 0, 2, null)], [])).toBeNull();
    expect(
      boardBounds(
        [summary(0, 0, 1, [0, 0, Number.POSITIVE_INFINITY, 5])],
        [{ x0: 1, y0: 2, x1: 3, y1: 4 }],
      ),
    ).toEqual({ x0: 1, y0: 2, x1: 3, y1: 4 });
  });

  it('montre tout le rectangle, zoom borné', () => {
    const rect = { x0: -20_000, y0: -15_000, x1: 21_000, y1: 15_700 };
    const view = fitRect(rect, 1280, 800);
    const seen = viewRect(view, 1280, 800);
    expect(seen.x0).toBeLessThanOrEqual(rect.x0);
    expect(seen.x1).toBeGreaterThanOrEqual(rect.x1);
    expect(seen.y0).toBeLessThanOrEqual(rect.y0);
    expect(seen.y1).toBeGreaterThanOrEqual(rect.y1);
    // Un point seul : pas de division par zéro, le zoom s'arrête à 800 %.
    expect(fitRect({ x0: 5, y0: 5, x1: 5, y1: 5 }, 1280, 800).zoom).toBe(8);
    // Un plan entier : il s'arrête à 2 %.
    expect(fitRect({ x0: -1e6, y0: -1e6, x1: 1e6, y1: 1e6 }, 1280, 800).zoom).toBe(0.02);
  });
});

// L'en-tête de la page est posé sur le haut du canevas (ADR 0023 § 7, amendement du 29 décembre
// 2026) : `top` est sa hauteur, et rien ne se cadre dessous.
describe('cadrer sous l’en-tête posé sur le canevas', () => {
  const HEAD = 120;
  it('fitRect : tout le rectangle tient dans ce que l’en-tête laisse libre', () => {
    const rect = { x0: 0, y0: 0, x1: 1000, y1: 1000 };
    const view = fitRect(rect, 1280, 800, 0.1, HEAD);
    // Le haut du rectangle est sous l'en-tête, son bas dans le canevas.
    expect(rect.y0 * view.zoom + view.ty).toBeGreaterThanOrEqual(HEAD);
    expect(rect.y1 * view.zoom + view.ty).toBeLessThanOrEqual(800);
    // Centré dans la zone libre, et plus petit que sans en-tête : la marge est prise sur elle.
    expect(500 * view.zoom + view.ty).toBeCloseTo(HEAD + (800 - HEAD) / 2);
    expect(view.zoom).toBeCloseTo((800 - HEAD) / (1000 * 1.1));
    expect(view.zoom).toBeLessThan(fitRect(rect, 1280, 800, 0.1).zoom);
    // La largeur, elle, reste entière.
    expect(500 * view.zoom + view.tx).toBeCloseTo(640);
  });

  it('centredOn et viewRect : le milieu et le haut visibles sont ceux de la zone libre', () => {
    const view = centredOn(300, 200, 2, 1280, 800, HEAD);
    expect(300 * view.zoom + view.tx).toBe(640);
    expect(200 * view.zoom + view.ty).toBe(HEAD + (800 - HEAD) / 2);
    // Ce que l'on voit commence sous l'en-tête : un point caché par lui n'est pas « à l'écran ».
    const seen = viewRect(view, 1280, 800, HEAD);
    expect(seen.y0 * view.zoom + view.ty).toBeCloseTo(HEAD);
    expect(seen.y1 * view.zoom + view.ty).toBeCloseTo(800);
    expect(seen.y0).toBeGreaterThan(viewRect(view, 1280, 800).y0);
  });

  it('sans en-tête, rien ne change', () => {
    const rect = { x0: -50, y0: 10, x1: 400, y1: 900 };
    expect(fitRect(rect, 1280, 800, 0.1, 0)).toEqual(fitRect(rect, 1280, 800));
    expect(centredOn(5, 6, 1, 1280, 800, 0)).toEqual(centredOn(5, 6, 1, 1280, 800));
  });

  it('en-tête plus haut que le canevas : pas de division par zéro, le zoom reste borné', () => {
    const view = fitRect({ x0: 0, y0: 0, x1: 100, y1: 100 }, 1280, 60, 0.1, 200);
    expect(view.zoom).toBeGreaterThanOrEqual(0.02);
    expect(Number.isFinite(view.ty)).toBe(true);
  });
});

describe('régions à lire', () => {
  const screen = { x0: 100, y0: 100, x1: 1380, y1: 900 };
  const keys = (list: { rx: number; ry: number }[]) => list.map((k) => `${k.rx},${k.ry}`).sort();

  it('prend l’écran et sa couronne, pas plus', () => {
    const summaries = [
      summary(0, 0, 5, [0, 0, 2000, 2000]),
      summary(1, 0, 2, [2100, 10, 2300, 90]),
      summary(-1, -1, 1, [-900, -900, -800, -800]),
      // Deux régions plus loin : hors de la couronne.
      summary(2, 0, 4, [REGION * 2 + 10, 0, REGION * 2 + 400, 90]),
      summary(0, 3, 4, [0, REGION * 3 + 10, 90, REGION * 3 + 400]),
    ];
    expect(keys(regionsToRead(screen, summaries))).toEqual(['-1,-1', '0,0', '1,0']);
    expect(keys(regionsToRead(screen, summaries, 0))).toEqual(['0,0']);
  });

  it('prend aussi une région lointaine dont un long trait traverse l’écran', () => {
    const far = summary(5, 0, 1, [-4000, 400, REGION * 6, 420]);
    expect(keys(regionsToRead(screen, [far]))).toEqual(['5,0']);
    // Ses bornes ne touchent pas l'écran : elle n'est pas lue.
    expect(
      regionsToRead(screen, [summary(5, 0, 1, [REGION * 5 + 1, 400, REGION * 6, 420])]),
    ).toEqual([]);
  });

  it('ne demande rien pour une région vide', () => {
    expect(regionsToRead(screen, [summary(0, 0, 0, null)])).toEqual([]);
  });
});

describe('tuiles', () => {
  it('choisit le palier au-dessus du zoom, borné', () => {
    expect(levelFor(1)).toBe(0);
    expect(levelFor(0.6)).toBe(0);
    expect(levelFor(0.5)).toBe(-1);
    expect(levelFor(3)).toBe(2);
    expect(levelFor(0.001)).toBe(-6);
    expect(levelFor(100)).toBe(3);
    expect(tileWorld(-2)).toBe(1024);
  });

  it('couvre la vue de tuiles', () => {
    const view = { tx: 640, ty: 400, zoom: 1 };
    expect(tilesFor(viewRect(view, 1280, 800), 0)).toHaveLength(6 * 4);
  });
});

describe('place de la barre de la sélection', () => {
  const canvas = { width: 634, height: 510 };
  const bar = { width: 300, height: 40 };
  // Haut de la palette et du coin : rien ne se pose dessous.
  const floor = 450;
  const at = (top: number, bottom: number, centre = 300) =>
    placeBar({ top, bottom, centre }, canvas, bar, floor, 12, 50);

  it('au-dessus de la sélection, en laissant la place de la poignée de rotation', () => {
    expect(at(200, 300)).toEqual({ left: 150, top: 200 - 50 - 12 - 40 });
  });

  it('dessous quand il n’y a pas la place au-dessus', () => {
    expect(at(60, 200)).toEqual({ left: 150, top: 212 });
  });

  it('ni au-dessus ni dessous : en haut du canevas, jamais sur la palette', () => {
    // Un cadre qui remplit l'écran.
    expect(at(20, 480)).toEqual({ left: 150, top: 8 });
    // Dessous, elle tiendrait dans le canevas mais couvrirait les outils.
    const low = at(60, 400);
    expect(low.top).toBe(8);
    expect(low.top + bar.height).toBeLessThanOrEqual(floor - 12);
    // Sélection sous la palette : la place « au-dessus » serait sur elle.
    expect(at(505, 600).top).toBe(8);
  });

  it('sa hauteur réelle compte : deux rangées ne tiennent pas où une tenait', () => {
    expect(at(110, 300).top).toBe(8);
    expect(placeBar({ top: 110, bottom: 300, centre: 300 }, canvas, bar, floor, 12, 0).top).toBe(
      58,
    );
    const tall = { width: 300, height: 90 };
    expect(placeBar({ top: 100, bottom: 300, centre: 300 }, canvas, tall, floor, 12, 0).top).toBe(
      312,
    );
    expect(placeBar({ top: 100, bottom: 340, centre: 300 }, canvas, tall, floor, 12, 0).top).toBe(
      8,
    );
  });

  it('ne sort ni à gauche ni à droite', () => {
    expect(at(200, 300, 20).left).toBe(8);
    expect(at(200, 300, 630).left).toBe(634 - 8 - 300);
  });

  it('sans commandes connues en bas, la limite est le bas du canevas', () => {
    expect(placeBar({ top: 60, bottom: 440, centre: 300 }, canvas, bar, Infinity, 12, 50).top).toBe(
      452,
    );
  });
});

describe('controlsLayout : la palette ne recouvre jamais le zoom', () => {
  // Largeurs mesurées dans Chromium : la palette de onze commandes et le zoom, à la souris
  // (32 px) et au doigt (44 px) ; et une palette plus large, pour un outil de plus.
  const cases = [
    { palette: 396, corner: 211 },
    { palette: 528, corner: 253 },
    { palette: 470, corner: 211 },
  ];
  it.each(cases)(
    'palette $palette px, zoom $corner px : de 280 à 2 000 px de large',
    ({ palette, corner }) => {
      for (let width = 280; width <= 2000; width += 2) {
        const layout = controlsLayout(width, palette, corner);
        // Bord gauche et droit de la palette, bord gauche du zoom, comme le CSS les pose.
        const left = layout === 'centre' ? width / 2 - palette / 2 : 16;
        const right = Math.min(left + palette, width - 16);
        const zoom = width - 16 - corner;
        if (layout !== 'stacked') expect(right, `${width} px`).toBeLessThanOrEqual(zoom - 8);
        expect(left, `${width} px`).toBeGreaterThanOrEqual(16);
      }
    },
  );

  it('centre tant que ça tient, puis à gauche, puis le zoom au-dessus', () => {
    expect(controlsLayout(1400, 404, 214)).toBe('centre');
    expect(controlsLayout(860, 404, 214)).toBe('left');
    expect(controlsLayout(600, 404, 214)).toBe('stacked');
    // Pas encore mesuré : rien ne bouge.
    expect(controlsLayout(0, 0, 0)).toBe('centre');
  });
});

describe('barre de la sélection et en-tête posé sur le canevas', () => {
  const canvas = { width: 700, height: 745 };
  const bar = { width: 300, height: 40 };
  const HEAD = 84;
  const at = (top: number, bottom: number) =>
    placeBar({ top, bottom, centre: 350 }, canvas, bar, 680, 12, 50, 8, HEAD);

  it('ne se pose jamais sur l’en-tête : dessous quand le dessus est pris par lui', () => {
    // Sans en-tête elle tiendrait au-dessus (à 38) ; avec lui, elle passe sous la sélection.
    expect(placeBar({ top: 140, bottom: 300, centre: 350 }, canvas, bar, 680, 12, 50).top).toBe(38);
    expect(at(140, 300).top).toBe(312);
    // Assez bas : au-dessus, comme d'habitude.
    expect(at(300, 400).top).toBe(300 - 50 - 12 - 40);
    // Ni dessus ni dessous : juste sous l'en-tête, jamais au bord haut du canevas.
    expect(at(100, 660).top).toBe(HEAD + 8);
    for (const [top, bottom] of [
      [0, 50],
      [90, 200],
      [140, 300],
      [100, 660],
    ])
      expect(at(top, bottom).top).toBeGreaterThanOrEqual(HEAD + 8);
  });

  it('barFits compte l’en-tête comme placeBar', () => {
    // Le dessus est sous l'en-tête et le dessous sous la palette : elle ne tient nulle part.
    expect(barFits({ top: 140, bottom: 640 }, canvas, bar, 680, 12, 50, 8, HEAD)).toBe(false);
    expect(barFits({ top: 140, bottom: 640 }, canvas, bar, 680, 12, 50)).toBe(true);
    expect(barFits({ top: 300, bottom: 400 }, canvas, bar, 680, 12, 50, 8, HEAD)).toBe(true);
  });
});

describe('barFits', () => {
  const canvas = { height: 800 };
  const bar = { height: 40 };
  it('au-dessus ou au-dessous, sans toucher les commandes du bas', () => {
    expect(barFits({ top: 300, bottom: 400 }, canvas, bar, 700)).toBe(true);
    // Collée en haut : dessous.
    expect(barFits({ top: 10, bottom: 300 }, canvas, bar, 700)).toBe(true);
    // Toute la hauteur prise : ni au-dessus, ni au-dessous.
    expect(barFits({ top: 20, bottom: 680 }, canvas, bar, 700)).toBe(false);
  });
});
