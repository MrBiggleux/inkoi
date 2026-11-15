import { describe, expect, it } from 'vitest';
import { CATEGORIES, compartments, SHAPE_IDS, shapeDef } from './library';
import { shapeGeometry } from './shapes';

describe('bibliothèque des formes', () => {
  it('plus de 100 formes, chacune rangée dans au moins une catégorie', () => {
    expect(SHAPE_IDS.length).toBeGreaterThan(100);
    const listed = new Set(CATEGORIES.flatMap((c) => c.shapes));
    expect(SHAPE_IDS.filter((id) => !listed.has(id))).toEqual([]);
    for (const category of CATEGORIES)
      expect(new Set(category.shapes).size, category.id).toBe(category.shapes.length);
  });

  it('géométrie valide pour chaque forme, à plusieurs tailles', () => {
    for (const id of SHAPE_IDS)
      for (const [w, h] of [
        [shapeDef(id).width, shapeDef(id).height],
        [40, 30],
        [400, 260],
      ]) {
        const g = shapeGeometry(id, w, h);
        for (const path of [g.outline, g.detail, g.solid].filter(Boolean) as string[]) {
          expect(path, id).toMatch(/^M/);
          expect(path, id).not.toMatch(/NaN|undefined|Infinity/);
        }
      }
  });

  it('les pictogrammes ont une icône, les formes inconnues sont des rectangles', () => {
    for (const id of SHAPE_IDS)
      if (shapeDef(id).layout === 'icon') expect(shapeDef(id).icon, id).toBeDefined();
    expect(shapeDef('formeFuture').id).toBe('rectangle');
    expect(shapeGeometry('formeFuture', 100, 50).ghost).toBeUndefined();
  });

  it('compartiments séparés par une ligne « -- »', () => {
    expect(compartments('Client\n--\nid\nnom\n -- \nsave()')).toEqual([
      'Client',
      'id\nnom',
      'save()',
    ]);
    expect(compartments('Seul')).toEqual(['Seul']);
  });
});
