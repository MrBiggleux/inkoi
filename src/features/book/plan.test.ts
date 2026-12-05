import { describe, expect, it } from 'vitest';
import type { BookPart } from '@/lib/types';
import {
  branches,
  groupPlace,
  indentMove,
  outdentMove,
  planRows,
  rowRange,
  topSelection,
} from './plan';

const part = (id: string, depth: number, title = id): BookPart => ({
  id,
  title,
  depth,
  kind: 'document',
  role: 'chapter',
  words: 0,
});

// Livre : P1 (A, B (B1, B2), C), P2 (D), E
const parts = [
  part('P1', 0, 'Première partie'),
  part('A', 1, 'Arrivée'),
  part('B', 1, 'Brume'),
  part('B1', 2, 'Écume'),
  part('B2', 2, 'Lanterne'),
  part('C', 1, 'Côte'),
  part('P2', 0, 'Deuxième partie'),
  part('D', 1, 'Départ'),
  part('E', 0, 'Épilogue'),
];
const ids = (rows: { part: BookPart }[]) => rows.map((r) => r.part.id);

describe('plan du livre', () => {
  it('replie une branche et marque les parties qui en ont', () => {
    expect(branches(parts)).toEqual(['P1', 'B', 'P2']);
    expect(ids(planRows(parts, new Set(['B'])))).toEqual(['P1', 'A', 'B', 'C', 'P2', 'D', 'E']);
    expect(ids(planRows(parts, new Set(['P1', 'B'])))).toEqual(['P1', 'P2', 'D', 'E']);
    expect(planRows(parts, new Set())[2].hasChildren).toBe(true);
  });

  it('filtre sans accents ni casse et garde les ancêtres, même repliés', () => {
    expect(ids(planRows(parts, new Set(['P1']), 'ecume'))).toEqual(['P1', 'B', 'B1']);
    expect(ids(planRows(parts, new Set(), 'DÉ'))).toEqual(['P2', 'D']);
    // Règle commune du repli (#520) : lettres doubles, tirets et apostrophes.
    const special = [part('X', 0, 'L’Œuvre'), part('Y', 0, 'Porte-monnaie')];
    expect(ids(planRows(special, new Set(), 'l oeuvre'))).toEqual(['X']);
    expect(ids(planRows(special, new Set(), "l'œuvre"))).toEqual(['X']);
    expect(ids(planRows(special, new Set(), 'porte monnaie'))).toEqual(['Y']);
  });

  it('ne garde pas une sous-partie dont l’ancêtre est choisi', () => {
    expect(topSelection(parts, new Set(['B', 'B1', 'C', 'E']))).toEqual(['B', 'C', 'E']);
    expect(rowRange(planRows(parts, new Set(['B'])), 'C', 'A')).toEqual(['A', 'B', 'C']);
  });

  it('descend dans la sœur précédente et remonte après le parent', () => {
    expect(indentMove(parts, 'C')).toEqual({ parentId: 'B', beforeId: null });
    expect(indentMove(parts, 'A')).toBeNull();
    expect(indentMove(parts, 'P2')).toEqual({ parentId: 'P1', beforeId: null });
    expect(outdentMove(parts, 'B1', 'livre')).toEqual({ parentId: 'P1', beforeId: 'C' });
    expect(outdentMove(parts, 'A', 'livre')).toEqual({ parentId: 'livre', beforeId: 'P2' });
    expect(outdentMove(parts, 'D', 'livre')).toEqual({ parentId: 'livre', beforeId: 'E' });
    expect(outdentMove(parts, 'E', 'livre')).toBeNull();
  });

  it('regroupe à la place de la première partie choisie', () => {
    expect(groupPlace(parts, ['B1', 'B2'], 'livre')).toEqual({ parentId: 'B', beforeId: 'B1' });
    expect(groupPlace(parts, ['P2', 'E'], 'livre')).toEqual({ parentId: 'livre', beforeId: 'P2' });
  });
});
