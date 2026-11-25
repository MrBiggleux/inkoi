import { describe, expect, it } from 'vitest';
import {
  addWidget,
  cellAt,
  COLUMNS,
  moveWidget,
  overlaps,
  placeWidget,
  queriesKey,
  readDashboard,
  readingOrder,
  removeWidget,
  resizeWidget,
  type DashboardContent,
  type Widget,
} from './model';

const box = (id: string, x: number, y: number, w = 3, h = 2): Widget => ({
  id,
  title: id,
  x,
  y,
  w,
  h,
  view: { type: 'count' },
});

const noOverlap = (content: DashboardContent) => {
  const { widgets } = content;
  for (let i = 0; i < widgets.length; i++)
    for (let j = i + 1; j < widgets.length; j++)
      expect(overlaps(widgets[i], widgets[j]), `${widgets[i].id} / ${widgets[j].id}`).toBe(false);
  for (const w of widgets) expect(w.x + w.w).toBeLessThanOrEqual(COLUMNS);
};

const at = (content: DashboardContent, id: string) => {
  const w = content.widgets.find((x) => x.id === id)!;
  return [w.x, w.y, w.w, w.h];
};

describe('tableau de bord : grille', () => {
  it('lit un contenu neuf, abîmé ou d’une version plus récente', () => {
    expect(readDashboard(null)).toEqual({ widgets: [] });
    const read = readDashboard({
      futur: 1,
      widgets: [
        { id: 'a', x: 20, y: -3, w: 99, h: 0, view: { type: 'gauge', max: 3 } },
        { id: 'b', x: 0, y: 0 },
        { title: 'sans id' },
      ],
    });
    expect(read.futur).toBe(1);
    expect(read.widgets.map((w) => w.id)).toEqual(['a', 'b']);
    // Hors grille : ramené dedans ; chevauchement : le second descend.
    expect(at(read, 'a')).toEqual([0, 0, 12, 1]);
    expect(at(read, 'b')).toEqual([0, 1, 3, 2]);
    expect(read.widgets[0].view).toEqual({ type: 'gauge', max: 3 });
    expect(read.widgets[1].view).toEqual({ type: 'note', text: '' });
    noOverlap(read);
  });

  it('ajoute à la première place libre', () => {
    let content: DashboardContent = { widgets: [] };
    for (let i = 0; i < 5; i++)
      content = addWidget(content, { title: `w${i}`, w: 3, h: 2, view: { type: 'count' } });
    expect(content.widgets.map((w) => [w.x, w.y])).toEqual([
      [0, 0],
      [3, 0],
      [6, 0],
      [9, 0],
      [0, 2],
    ]);
    noOverlap(content);
  });

  it('déplace en poussant les autres, puis tasse vers le haut', () => {
    const content = { widgets: [box('a', 0, 0), box('b', 3, 0), box('c', 0, 2)] };
    // « c » posé sur « a » : « a » descend sous lui.
    const moved = placeWidget(content, 'c', { x: 0, y: 0 });
    expect(at(moved, 'c')).toEqual([0, 0, 3, 2]);
    expect(at(moved, 'a')).toEqual([0, 2, 3, 2]);
    noOverlap(moved);
    // Posé trop bas : il remonte sous ce qui le précède.
    expect(at(placeWidget(content, 'b', { x: 3, y: 9 }), 'b')).toEqual([3, 0, 3, 2]);
  });

  it('se pilote au clavier : flèches et agrandissement', () => {
    const content = { widgets: [box('a', 0, 0), box('b', 0, 2), box('c', 6, 0)] };
    expect(at(moveWidget(content, 'a', 1, 0), 'a')).toEqual([1, 0, 3, 2]);
    // Bord gauche : rien ne bouge.
    expect(at(moveWidget(content, 'a', -1, 0), 'a')).toEqual([0, 0, 3, 2]);
    // Descendre : passe sous « b », qui remonte.
    const down = moveWidget(content, 'a', 0, 1);
    expect(at(down, 'b')).toEqual([0, 0, 3, 2]);
    expect(at(down, 'a')).toEqual([0, 2, 3, 2]);
    // Puis remonter : retour à la case départ.
    const up = moveWidget(down, 'a', 0, -1);
    expect(at(up, 'a')).toEqual([0, 0, 3, 2]);
    expect(at(up, 'b')).toEqual([0, 2, 3, 2]);
    // Déjà en haut : rien.
    expect(moveWidget(content, 'c', 0, -1)).toBe(content);

    const wide = resizeWidget(content, 'a', { w: 8, h: 2 });
    expect(at(wide, 'a')).toEqual([0, 0, 8, 2]);
    // « c » touché : il descend.
    expect(at(wide, 'c')).toEqual([6, 2, 3, 2]);
    noOverlap(wide);
    // Bornes : largeur minimale, pas au-delà de la grille.
    expect(at(resizeWidget(content, 'c', { w: 1, h: 0 }), 'c')).toEqual([6, 0, 2, 1]);
    expect(at(resizeWidget(content, 'c', { w: 12, h: 2 }), 'c')).toEqual([0, 0, 12, 2]);
  });

  it('retire et garde un ordre de lecture', () => {
    const content = { widgets: [box('b', 3, 0), box('a', 0, 0), box('c', 0, 2)] };
    expect(readingOrder(content.widgets).map((w) => w.id)).toEqual(['a', 'b', 'c']);
    const without = removeWidget(content, 'a');
    expect(at(without, 'c')).toEqual([0, 0, 3, 2]);
    expect(removeWidget(content, 'z')).toBe(content);
  });

  it('ne relance les requêtes que si l’une change', () => {
    const content = { widgets: [box('a', 0, 0)] };
    const key = queriesKey(content);
    expect(queriesKey(moveWidget(content, 'a', 1, 0))).toBe(key);
    expect(
      queriesKey({
        widgets: [{ ...box('a', 0, 0), query: { source: 'database', pageId: 'p' } }],
      }),
    ).not.toBe(key);
  });

  it('trouve la case sous le pointeur', () => {
    const grid = { left: 100, top: 50, width: 1188 };
    // 12 colonnes de 100 px séparées de 12 px.
    expect(cellAt({ x: 100, y: 50 }, grid, 80, 12)).toEqual({ x: 0, y: 0 });
    expect(cellAt({ x: 100 + 112 * 5 + 10, y: 50 + 92 * 2 + 1 }, grid, 80, 12)).toEqual({
      x: 5,
      y: 2,
    });
    expect(cellAt({ x: 5000, y: -10 }, grid, 80, 12)).toEqual({ x: 11, y: 0 });
  });
});
