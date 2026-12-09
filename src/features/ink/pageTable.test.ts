// Table des positions des pages d'un carnet (ADR 0022 §5) : le calcul seul. L'éditeur qui s'en
// sert pour ses pages à l'écran, sa page en cours et « aller à une page » s'essaie dans
// `NotebookSizes.test.tsx`.
import { describe, expect, it } from 'vitest';
import { pageSize } from './pageSize';
import {
  buildPageTable,
  nextPageTable,
  pageAt,
  pageHeight,
  pagesBetween,
  pagesHeight,
  pageTop,
} from './pageTable';

const GAP = 24;
const LANDSCAPE = { width: 841.89, height: 595.28 };
/** A4, paysage (707,1), A4, bande haute (2000), paysage. */
const MIXED = [
  { id: 'a' },
  { id: 'b', size: LANDSCAPE },
  { id: 'c' },
  { id: 'd', size: { width: 500, height: 1000 } },
  { id: 'e', size: LANDSCAPE },
];
const HEIGHTS = [1414, 707.1, 1414, 2000, 707.1];

describe('table des positions', () => {
  it('se construit depuis la taille de chaque page : hauteurs et sommes', () => {
    const table = buildPageTable(MIXED);
    expect(table.sizes.map((s) => s.height)).toEqual(HEIGHTS);
    // Des sommes de dixièmes : égales à 1e-9 près, jamais comparées à l'unité.
    [0, 1414, 2121.1, 3535.1, 5535.1, 6242.2].forEach((sum, i) =>
      expect(table.before[i]).toBeCloseTo(sum, 9),
    );
    expect(table.before).toHaveLength(6);
    expect(HEIGHTS.map((_, i) => pageHeight(table, i))).toEqual(HEIGHTS);
    // Un rang au-delà : la dernière page ; un carnet vide : rien.
    expect(pageHeight(table, 99)).toBe(707.1);
    expect(pageHeight(buildPageTable([]), 0)).toBe(0);
  });

  it('haut d’une page : les pages à l’échelle, les intervalles en pixels', () => {
    const table = buildPageTable(MIXED);
    expect(pageTop(table, 0, 0.5, GAP)).toBe(0);
    expect(pageTop(table, 1, 0.5, GAP)).toBe(707 + 24);
    expect(pageTop(table, 3, 0.5, GAP)).toBeCloseTo(3535.1 * 0.5 + 3 * 24);
    // À une autre échelle, les intervalles ne changent pas.
    expect(pageTop(table, 3, 2, GAP)).toBeCloseTo(3535.1 * 2 + 3 * 24);
    // Un rang égal au nombre de pages : la place d'une page qui viendrait à la suite.
    expect(pageTop(table, 5, 1, GAP)).toBeCloseTo(6242.2 + 5 * 24);
    expect(pageTop(table, 99, 1, GAP)).toBeCloseTo(6242.2 + 5 * 24);
    expect(pageTop(table, -3, 1, GAP)).toBe(0);
  });

  it('hauteur de toutes les pages : un intervalle de moins que de pages', () => {
    expect(pagesHeight(buildPageTable(MIXED), 0.5, GAP)).toBeCloseTo(6242.2 * 0.5 + 4 * 24);
    expect(pagesHeight(buildPageTable([{}]), 1, GAP)).toBe(1414);
    expect(pagesHeight(buildPageTable([]), 1, GAP)).toBe(0);
  });

  it('un carnet sans taille propre : les positions d’avant, par multiplication', () => {
    const table = buildPageTable(Array.from({ length: 200 }, () => ({})));
    const scale = 0.623;
    const step = 1414 * scale + GAP;
    for (const i of [0, 1, 57, 199]) expect(pageTop(table, i, scale, GAP)).toBeCloseTo(i * step);
    expect(pagesHeight(table, scale, GAP)).toBeCloseTo(200 * step - GAP);
    for (const offset of [0, 10, step - 1, step, 57.5 * step, 199 * step + 5])
      expect(pageAt(table, offset, scale, GAP)).toBe(Math.floor(offset / step));
  });
});

describe('page à un endroit de la colonne (recherche dichotomique)', () => {
  const table = buildPageTable(MIXED);
  const scale = 0.5;
  const tops = MIXED.map((_, i) => pageTop(table, i, scale, GAP));

  it('chaque page commence à son haut, et garde l’intervalle qui la suit', () => {
    tops.forEach((top, i) => {
      expect(pageAt(table, top, scale, GAP)).toBe(i);
      expect(pageAt(table, top + 1, scale, GAP)).toBe(i);
      // Dernier pixel de l'intervalle qui suit la page.
      if (i < tops.length - 1) expect(pageAt(table, tops[i + 1] - 0.01, scale, GAP)).toBe(i);
    });
  });

  it('au-dessus de la première page ou au-dessous de la dernière : les extrêmes', () => {
    expect(pageAt(table, -500, scale, GAP)).toBe(0);
    expect(pageAt(table, 1e9, scale, GAP)).toBe(4);
    expect(pageAt(buildPageTable([]), 100, scale, GAP)).toBe(0);
    expect(pageAt(buildPageTable([{}]), 5000, scale, GAP)).toBe(0);
  });

  it('une page en paysage ne décale pas les suivantes d’une hauteur d’A4', () => {
    // À 1 150 px du haut : avec des pages toutes en A4 (731 px l'une, intervalle compris), ce
    // serait la deuxième ; la deuxième, en paysage, finit à 731 + 353,55, et la troisième commence
    // à 1 108,55 : c'est elle.
    expect(pageAt(table, 1150, scale, GAP)).toBe(2);
    expect(Math.floor(1150 / (1414 * scale + GAP))).toBe(1);
  });

  it('retrouve la bonne page partout dans 2 000 pages de hauteurs mêlées', () => {
    const pages = Array.from({ length: 2000 }, (_, i) =>
      i % 3 === 1 ? { size: LANDSCAPE } : i % 7 === 0 ? { size: { width: 500, height: 1000 } } : {},
    );
    const big = buildPageTable(pages);
    for (const i of [0, 1, 2, 7, 500, 1234, 1998, 1999]) {
      const top = pageTop(big, i, 0.37, GAP);
      expect(pageAt(big, top + 3, 0.37, GAP)).toBe(i);
      expect(pageAt(big, top - 0.5, 0.37, GAP)).toBe(Math.max(0, i - 1));
    }
  });
});

describe('pages à monter', () => {
  const table = buildPageTable(MIXED);
  const scale = 0.5;

  it('les pages que la fenêtre touche, avec les pages de marge de chaque côté', () => {
    // Fenêtre de 900 px qui commence 100 px sous le haut de la troisième page.
    const top = pageTop(table, 2, scale, GAP) + 100;
    expect(pagesBetween(table, top, top + 900, scale, GAP)).toEqual([2, 3]);
    expect(pagesBetween(table, top, top + 900, scale, GAP, 1)).toEqual([1, 4]);
    // En haut du carnet : rien avant la première page.
    expect(pagesBetween(table, 0, 900, scale, GAP, 1)).toEqual([0, 2]);
    // Tout en bas : rien après la dernière.
    expect(pagesBetween(table, 1e6, 1e6 + 900, scale, GAP, 1)).toEqual([3, 4]);
  });

  it('des pages en paysage : il en tient plus dans la même fenêtre', () => {
    const landscape = buildPageTable(Array.from({ length: 10 }, () => ({ size: LANDSCAPE })));
    const portrait = buildPageTable(Array.from({ length: 10 }, () => ({})));
    expect(pagesBetween(landscape, 0, 900, scale, GAP)).toEqual([0, 2]);
    expect(pagesBetween(portrait, 0, 900, scale, GAP)).toEqual([0, 1]);
  });

  it('un carnet vide ou d’une page', () => {
    expect(pagesBetween(buildPageTable([]), 0, 900, scale, GAP, 1)).toEqual([0, 0]);
    expect(pagesBetween(buildPageTable([{}]), 0, 900, scale, GAP, 1)).toEqual([0, 0]);
  });
});

describe('table d’un carnet qui change', () => {
  it('reste le même objet tant que les tailles ne changent pas', () => {
    const table = buildPageTable(MIXED);
    // Un tracé posé : la page est un nouvel objet, son champ `size` le même.
    const drawn = MIXED.map((page, i) => (i === 1 ? { ...page, strokes: [{}] } : page));
    expect(nextPageTable(table, drawn)).toBe(table);
    expect(nextPageTable(table, [...MIXED])).toBe(table);
  });

  it('est refaite quand une page est ajoutée, retirée, déplacée ou change de taille', () => {
    const table = buildPageTable(MIXED);
    const heights = (pages: { size?: unknown }[]) => {
      const next = nextPageTable(table, pages);
      expect(next).not.toBe(table);
      return next.sizes.map((s) => s.height);
    };
    expect(heights([...MIXED, {}])).toEqual([...HEIGHTS, 1414]);
    expect(heights(MIXED.slice(1))).toEqual(HEIGHTS.slice(1));
    expect(heights([MIXED[1], MIXED[0], ...MIXED.slice(2)])).toEqual([
      707.1,
      1414,
      ...HEIGHTS.slice(2),
    ]);
    expect(heights(MIXED.map((p, i) => (i === 2 ? { ...p, size: LANDSCAPE } : p)))).toEqual([
      1414, 707.1, 707.1, 2000, 707.1,
    ]);
  });

  it('se construit une fois pour 2 000 pages, en un passage', () => {
    const pages = Array.from({ length: 2000 }, (_, i) => (i % 2 ? { size: LANDSCAPE } : {}));
    const table = buildPageTable(pages);
    expect(table.sizes).toHaveLength(2000);
    expect(table.before).toHaveLength(2001);
    expect(table.before[2000]).toBeCloseTo(1000 * 1414 + 1000 * 707.1);
    // Toutes les pages en paysage partagent la même taille lue (un seul calcul par `size`).
    expect(new Set(table.sizes).size).toBe(2);
    expect(table.sizes[1]).toBe(pageSize({ size: LANDSCAPE }));
  });
});
