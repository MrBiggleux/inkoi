import { beforeEach, describe, expect, it } from 'vitest';
import { loadView, saveView } from './viewMemory';

// Dernière vue d'un tableau (ADR 0023 § 3, décision 9) : propre à cet appareil, dans le stockage
// local seulement.

const KEY = 'notylus.whiteboard.views';

beforeEach(() => localStorage.clear());

describe('dernière vue', () => {
  it('se garde et se retrouve par tableau', () => {
    expect(loadView('a')).toBeNull();
    saveView('a', { x: 120.4, y: -80.6, zoom: 0.512345 });
    saveView('b', { x: 0, y: 0, zoom: 2 });
    expect(loadView('a')).toEqual({ x: 120, y: -81, zoom: 0.5123 });
    expect(loadView('b')).toEqual({ x: 0, y: 0, zoom: 2 });
    // La clé garde l'ancien nom de l'application (ADR 0015).
    expect(Object.keys(localStorage)).toEqual([KEY]);
  });

  it('une valeur abîmée ou hors bornes est ignorée', () => {
    localStorage.setItem(KEY, '{pas du JSON');
    expect(loadView('a')).toBeNull();
    localStorage.setItem(
      KEY,
      JSON.stringify({ a: [0, 0, 50, 1], b: [2e6, 0, 1, 1], c: ['x', 0, 1, 1], d: 'non' }),
    );
    for (const id of ['a', 'b', 'c', 'd']) expect(loadView(id)).toBeNull();
    // Un stockage abîmé n'empêche pas de garder la vue suivante.
    saveView('e', { x: 1, y: 2, zoom: 1 });
    expect(loadView('e')).toEqual({ x: 1, y: 2, zoom: 1 });
  });

  it('oublie les tableaux les moins récemment vus au-delà de 200', () => {
    for (let i = 0; i < 205; i++) saveView(`t${i}`, { x: i, y: 0, zoom: 1 }, 1000 + i);
    const kept = Object.keys(JSON.parse(localStorage.getItem(KEY)!) as object);
    expect(kept).toHaveLength(200);
    expect(loadView('t0')).toBeNull();
    expect(loadView('t4')).toBeNull();
    expect(loadView('t5')).toEqual({ x: 5, y: 0, zoom: 1 });
    expect(loadView('t204')).toEqual({ x: 204, y: 0, zoom: 1 });
  });
});
