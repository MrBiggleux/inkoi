// Fonction unique de taille d'une page de carnet (ADR 0022 §1) : le calcul seul. Ce que chaque
// écran en fait s'essaie à sa place (`pageTable.test.ts`, `pdfFrame.sized.test.ts`,
// `NotebookSizes.test.tsx`…), et un garde-fou refuse la hauteur fixe ailleurs
// (`pageSize.guard.test.ts`).
import { describe, expect, it } from 'vitest';
import { MAX_PAGE_HEIGHT, MIN_PAGE_HEIGHT, PAGE_HEIGHT, PAGE_WIDTH, pageSize } from './pageSize';

describe('taille d’une page de carnet (ADR 0022 §1)', () => {
  it('sans taille propre : un A4 en portrait, 1000 × 1414 unités', () => {
    for (const page of [{}, { id: 'p1', strokes: [] }, { size: undefined }, null, undefined]) {
      expect(pageSize(page)).toMatchObject({ width: 1000, height: 1414 });
      expect(pageSize(page).points).toEqual({ width: 595.28, height: 841.89 });
    }
    expect([PAGE_WIDTH, PAGE_HEIGHT]).toEqual([1000, 1414]);
  });

  it('la largeur vaut toujours 1000, la hauteur 1000 × hauteur / largeur au dixième', () => {
    // A4 en paysage.
    expect(pageSize({ size: { width: 841.89, height: 595.28 } })).toMatchObject({
      width: 1000,
      height: 707.1,
    });
    // Letter en portrait, diapositive 16:9, carré.
    expect(pageSize({ size: { width: 612, height: 792 } }).height).toBe(1294.1);
    expect(pageSize({ size: { width: 960, height: 540 } }).height).toBe(562.5);
    expect(pageSize({ size: { width: 500, height: 500 } }).height).toBe(1000);
    // L'A4 écrit en points ne tombe pas sur 1414 tout rond : c'est bien l'arrondi au dixième.
    expect(pageSize({ size: { width: 595.28, height: 841.89 } }).height).toBe(1414.3);
  });

  it('garde les points tels qu’ils sont enregistrés, pour l’export', () => {
    expect(pageSize({ size: { width: 841.89, height: 595.28 } }).points).toEqual({
      width: 841.89,
      height: 595.28,
    });
  });

  it('rend le même objet pour la même taille enregistrée : une dépendance stable', () => {
    const page = { size: { width: 841.89, height: 595.28 } };
    expect(pageSize(page)).toBe(pageSize(page));
    // Une page réécrite (un tracé posé) garde son champ `size` : même objet encore.
    const redrawn = { ...page, strokes: [] };
    expect(pageSize(redrawn)).toBe(pageSize(page));
    // Toutes les pages sans taille partagent le même A4.
    expect(pageSize({})).toBe(pageSize(null));
    expect(Object.isFrozen(pageSize(page))).toBe(true);
    expect(Object.isFrozen(pageSize(null))).toBe(true);
  });

  it('une taille illisible se lit comme une page sans taille', () => {
    const plain = pageSize(null);
    for (const size of [
      'A4',
      42,
      true,
      [],
      {},
      { width: 600 },
      { width: 0, height: 800 },
      { width: 600, height: -1 },
      { width: '600', height: '800' },
      { width: Number.NaN, height: 800 },
      { width: 600, height: Number.POSITIVE_INFINITY },
    ])
      expect(pageSize({ size })).toBe(plain);
  });

  it('les bornes sont celles du cœur, comparées après l’arrondi', () => {
    expect([MIN_PAGE_HEIGHT, MAX_PAGE_HEIGHT]).toEqual([354, 2828]);
    // Juste aux bornes : acceptées telles quelles.
    expect(pageSize({ size: { width: 1000, height: 354 } }).height).toBe(354);
    expect(pageSize({ size: { width: 1000, height: 2828 } }).height).toBe(2828);
    // 353,96 s'arrondit à 354 : dans les bornes, comme pour le cœur (`check_page_size`).
    expect(pageSize({ size: { width: 1000, height: 353.96 } }).height).toBe(354);
    expect(pageSize({ size: { width: 1000, height: 2828.04 } }).height).toBe(2828);
  });

  it('hors bornes (le cœur ne l’écrit pas) : la page est dessinée à la borne', () => {
    // Un ruban de 100 × 10 000 points : sans borne, un canevas de 100 000 unités de haut.
    const tall = pageSize({ size: { width: 100, height: 10000 } });
    expect(tall).toMatchObject({ width: 1000, height: 2828 });
    // Les points suivent la hauteur dessinée : la page exportée a les proportions de l'écran.
    expect(tall.points.width).toBe(100);
    expect(tall.points.height).toBeCloseTo(282.8);
    const flat = pageSize({ size: { width: 10000, height: 100 } });
    expect(flat).toMatchObject({ width: 1000, height: 354 });
    expect(flat.points).toEqual({ width: 10000, height: 3540 });
  });
});
