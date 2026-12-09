// Largeur ajustée d'une page de carnet (#628) : le calcul seul, sans navigateur. Ce que le
// navigateur fait de ces nombres (mise en page, défilement) se vérifie dans un vrai moteur.
import { describe, expect, it } from 'vitest';
import {
  fitScale,
  MAX_FIT,
  MIN_FIT,
  nextZone,
  pageLeft,
  placeOf,
  pointAt,
  type Zone,
  type ZoneMeasure,
} from './pageFit';
import { buildPageTable } from './pageTable';
import { PAGE_HEIGHT, PAGE_WIDTH } from './strokes';

const GAP = 24;
/** Carnet de vingt pages sans taille propre : toutes à la hauteur d'un A4, comme avant l'ADR 0022. */
const PLAIN = buildPageTable(Array.from({ length: 20 }, () => ({})));
/** Mesure d'une zone : largeur, barre verticale, et ce qui décide si le carnet dépasse. */
const zone = (width: number, scrollbar = 0, layout = 'a'): ZoneMeasure => ({
  width,
  scrollbar,
  layout,
});

describe('largeur ajustée', () => {
  it('une zone plus étroite que la page : la page tient dans la zone', () => {
    // Fenêtre de 1 280 px, les deux panneaux ouverts.
    expect(PAGE_WIDTH * fitScale(623)).toBeCloseTo(623);
    // Fenêtre de 390 px.
    expect(PAGE_WIDTH * fitScale(329)).toBeCloseTo(329);
  });

  it('une zone plus large : la page la suit aussi, dans les bornes', () => {
    expect(fitScale(1000)).toBe(1);
    expect(fitScale(1200)).toBe(1.2);
    expect(fitScale(4000)).toBe(MAX_FIT);
    expect(fitScale(40)).toBe(MIN_FIT);
  });
});

describe('zone retenue après une mesure', () => {
  it('la première mesure est prise, une zone sans largeur ne l’est pas', () => {
    expect(nextZone(null, zone(623))).toEqual(zone(623));
    expect(nextZone(null, zone(0))).toBeNull();
    expect(nextZone(null, zone(Number.NaN))).toBeNull();
    const last: Zone = zone(623);
    // Page cachée (onglet en arrière-plan) : la largeur connue reste.
    expect(nextZone(last, zone(0))).toBe(last);
  });

  it('la zone rétrécit ou s’élargit : la mesure suit, dans les deux sens', () => {
    const wide: Zone = zone(1000, 11);
    const narrow = nextZone(wide, zone(623, 11))!;
    expect(narrow.width).toBe(623);
    expect(nextZone(narrow, zone(1000, 11))!.width).toBe(1000);
    // Même largeur : le même objet, rien à redessiner.
    expect(nextZone(narrow, zone(623, 11))).toBe(narrow);
  });

  it('la barre verticale apparaît : la zone perd sa place, la page aussi', () => {
    expect(nextZone(zone(634), zone(623, 11))).toEqual(zone(623, 11));
  });

  it('la barre disparaît : la largeur regagnée est prise à l’essai, et gardée si la page tient', () => {
    const tried = nextZone(zone(623, 11), zone(634))!;
    expect(tried).toEqual({ ...zone(634), trial: 634 });
    // Aucune autre mesure ne suit : la page a toute la zone.
    expect(nextZone(tried, zone(634))).toBe(tried);
  });

  it('la largeur regagnée ramène la barre : elle est refusée, et rien n’oscille', () => {
    let last: Zone = zone(623, 11);
    const seen: number[] = [];
    // Le navigateur, tant que la largeur change : 634 px fait dépasser le carnet (barre, zone de
    // 623 px), 623 px ne le fait plus dépasser (plus de barre, zone de 634 px).
    for (let i = 0; i < 10; i++) {
      const next = nextZone(last, last.width === 623 ? zone(634) : zone(623, 11))!;
      if (next === last) break;
      last = next;
      seen.push(last.width);
    }
    // Un essai, un retour, puis plus rien : la page laisse la place de la barre.
    expect(seen).toEqual([634, 623]);
    expect(last).toEqual({ ...zone(623, 11), refused: 634 });
  });

  it('la barre ne change pas : toute largeur est une vraie mesure, même d’une fraction de pixel', () => {
    const refused = nextZone(nextZone(zone(623, 11), zone(634))!, zone(623, 11))!;
    expect(nextZone(refused, zone(623.5, 11))).toEqual(zone(623.5, 11));
    expect(nextZone(zone(623), zone(623.5))).toEqual(zone(623.5));
  });

  it('la largeur et la barre changent ensemble sans que la barre l’explique : vraie mesure', () => {
    // Panneau replié pendant que la barre disparaît : 17 px de plus, dont 11 pour la barre.
    const taken = nextZone(zone(623, 11), zone(640))!;
    expect(taken).toEqual(zone(640));
    // Ce n'était pas un essai : la barre qui revient ensuite ne fait rien refuser.
    const back = nextZone(taken, zone(629, 11))!;
    expect(back).toEqual(zone(629, 11));
    expect(nextZone(back, zone(640))).toEqual({ ...zone(640), trial: 640 });
    // Même chose quand la barre apparaît : un panneau ouvert en même temps, 34 px de moins.
    const tried = nextZone(zone(623, 11), zone(634))!;
    expect(nextZone(tried, zone(600, 11))).toEqual(zone(600, 11));
  });

  it('un refus tombe quand le carnet change de hauteur, de pages ou de zoom', () => {
    const refused = nextZone(nextZone(zone(623, 11), zone(634))!, zone(623, 11))!;
    expect(nextZone(refused, zone(634))).toBe(refused);
    // Fenêtre plus haute : la largeur refusée est essayée de nouveau.
    expect(nextZone(refused, zone(634, 0, 'b'))).toEqual({ ...zone(634, 0, 'b'), trial: 634 });
  });

  it('une barre revenue pour une autre raison ne fait pas refuser la largeur essayée', () => {
    const tried = nextZone(zone(623, 11), zone(634))!;
    // Une page ajoutée fait dépasser le carnet : la barre revient, ce n'est pas l'essai.
    const longer = nextZone(tried, zone(623, 11, 'b'))!;
    expect(longer).toEqual(zone(623, 11, 'b'));
    // Rien d'autre ne change ensuite : la largeur, qui n'a pas été refusée, est réessayée.
    expect(nextZone(longer, zone(634, 0, 'b'))).toEqual({ ...zone(634, 0, 'b'), trial: 634 });
  });

  it('un vrai changement de largeur après un refus est pris tel quel', () => {
    const refused = nextZone(nextZone(zone(623, 11), zone(634))!, zone(623, 11))!;
    // Panneau replié : 264 px de plus, la barre n'explique pas l'écart.
    expect(nextZone(refused, zone(898))).toEqual(zone(898));
  });
});

describe('point gardé à l’écran quand l’échelle change', () => {
  const column = { left: 300, top: -4000, width: 623 };

  it('une page plus étroite que sa colonne y est centrée, une page plus large part du bord', () => {
    expect(pageLeft(1000, 0.6)).toBe(200);
    expect(pageLeft(623, 0.623)).toBeCloseTo(0);
    expect(pageLeft(1246, 1.246)).toBeCloseTo(0);
    // Jamais négatif : la colonne prend la largeur de la page, le défilement atteint le bord gauche.
    expect(pageLeft(623, 1.246)).toBe(0);
  });

  it('un point de l’écran se retrouve au même endroit à la même échelle', () => {
    for (const scale of [0.33, 0.623, 1, 1.9]) {
      const point = pointAt(column, PLAIN, scale, GAP, 512, 380);
      const back = placeOf(column, PLAIN, scale, GAP, point);
      expect(back.x).toBeCloseTo(512);
      expect(back.y).toBeCloseTo(380);
    }
  });

  it('le point sous le pointeur reste le même point de la même page après un zoom', () => {
    const scale = 0.623;
    const step = PAGE_HEIGHT * scale + GAP;
    // Dans la septième page, à 200 unités du bord gauche et 700 du haut.
    const x = column.left + 200 * scale;
    const y = column.top + 6 * step + 700 * scale;
    const point = pointAt(column, PLAIN, scale, GAP, x, y);
    expect(point.index).toBe(6);
    expect(point.x).toBeCloseTo(200);
    expect(point.y).toBeCloseTo(700);
    expect(point.rest).toBeCloseTo(0);
    // À 200 %, la colonne a pris la largeur de la page.
    const zoomed = placeOf({ ...column, width: 1246 }, PLAIN, scale * 2, GAP, point);
    expect(zoomed.x).toBeCloseTo(column.left + 200 * scale * 2);
    // Les intervalles entre les pages ne grandissent pas avec le zoom : six pages et six
    // intervalles au-dessus, pas « la hauteur d'avant × 2 ».
    expect(zoomed.y).toBeCloseTo(
      column.top + 6 * (PAGE_HEIGHT * scale * 2 + GAP) + 700 * scale * 2,
    );
  });

  it('une page centrée (zoom sous 100 %) puis plus large que sa zone : même point', () => {
    // À 80 %, la page de 498 px est centrée dans la colonne de 623 px.
    const before = pointAt(column, PLAIN, 0.623 * 0.8, GAP, column.left + 62.3 + 100, -3000);
    expect(before.x).toBeCloseTo(100 / (0.623 * 0.8));
    const after = placeOf({ ...column, width: 934.5 }, PLAIN, 0.623 * 1.5, GAP, before);
    expect(after.x).toBeCloseTo(column.left + before.x * 0.623 * 1.5);
  });

  it('entre deux pages ou au-dessus de la première, l’écart reste en pixels', () => {
    const scale = 0.5;
    const step = PAGE_HEIGHT * scale + GAP;
    // Dix pixels sous la deuxième page, dans l'intervalle.
    const between = pointAt(
      column,
      PLAIN,
      scale,
      GAP,
      400,
      column.top + step + PAGE_HEIGHT * scale + 10,
    );
    expect(between).toMatchObject({ index: 1, y: PAGE_HEIGHT, rest: 10 });
    const moved = placeOf(column, PLAIN, 1, GAP, between);
    expect(moved.y).toBeCloseTo(column.top + PAGE_HEIGHT + GAP + PAGE_HEIGHT + 10);
    // Le milieu de l'écran est au-dessus des pages (en-tête, barre du carnet) : 150 px plus haut.
    const above = pointAt({ ...column, top: 500 }, PLAIN, scale, GAP, 400, 350);
    expect(above).toMatchObject({ index: 0, y: 0, rest: -150 });
    expect(placeOf({ ...column, top: 500 }, PLAIN, 1, GAP, above).y).toBe(350);
  });

  // ADR 0022 : les pages n'ont plus toutes la même hauteur. La page d'un point de l'écran se
  // cherche dans la table, et sa place s'y relit.
  it('des pages de hauteurs différentes : la page et la position viennent de la table', () => {
    const landscape = { size: { width: 841.89, height: 595.28 } };
    // A4, paysage, paysage, A4.
    const table = buildPageTable([{}, landscape, landscape, {}]);
    const scale = 0.5;
    // 100 unités sous le haut de la troisième page : un A4, un paysage et deux intervalles avant.
    const y = column.top + (PAGE_HEIGHT + 707.1) * scale + 2 * GAP + 100 * scale;
    const point = pointAt(column, table, scale, GAP, 400, y);
    expect(point.index).toBe(2);
    expect(point.y).toBeCloseTo(100);
    expect(point.rest).toBeCloseTo(0);
    // Avec des pages toutes en A4, le même endroit serait dans la deuxième page.
    expect(pointAt(column, buildPageTable([{}, {}, {}, {}]), scale, GAP, 400, y).index).toBe(1);
    // Le point revient au même endroit, et suit un zoom.
    expect(placeOf(column, table, scale, GAP, point).y).toBeCloseTo(y);
    expect(placeOf(column, table, 1, GAP, point).y).toBeCloseTo(
      column.top + PAGE_HEIGHT + 707.1 + 2 * GAP + 100,
    );
    // Sous le bas d'une page en paysage, dans l'intervalle : le bas est celui de cette page.
    const under = pointAt(
      column,
      table,
      scale,
      GAP,
      400,
      column.top + PAGE_HEIGHT * scale + GAP + 707.1 * scale + 10,
    );
    expect(under.index).toBe(1);
    expect(under.y).toBeCloseTo(707.1);
    expect(under.rest).toBeCloseTo(10);
  });
});
