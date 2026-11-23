import { describe, expect, it } from 'vitest';
import type { BookPart } from '@/lib/types';
import { neighbours, prefixAnchors, readableParts } from './reader';

const part = (
  id: string,
  role: BookPart['role'],
  kind: BookPart['kind'] = 'document',
): BookPart => ({
  id,
  title: id,
  depth: 0,
  kind,
  role,
  words: 10,
});

describe('lecture du livre', () => {
  const parts = [
    part('couv', 'cover'),
    part('titre', 'titlePage'),
    part('toc', 'toc'),
    part('c1', 'chapter'),
    part('carnet', 'chapter', 'notebook'),
    part('c2', 'chapter'),
    part('idx', 'index'),
  ];
  it('ne lit ni la couverture, ni la table des matières, ni l’index, ni un carnet', () => {
    expect(readableParts(parts).map((p) => p.id)).toEqual(['titre', 'c1', 'c2']);
  });
  it('trouve les voisines d’une partie', () => {
    expect(neighbours(parts, 'c1')).toMatchObject({
      index: 3,
      previous: { id: 'toc' },
      next: { id: 'carnet' },
    });
    expect(neighbours(parts, 'couv').previous).toBeNull();
    expect(neighbours(parts, 'idx').next).toBeNull();
    expect(neighbours(parts, 'absente').index).toBe(-1);
  });
  it('préfixe les ancres des notes de chaque partie', () => {
    const html =
      '<sup id="fnref-1"><a href="#fn-1">1</a></sup><li id="fn-1">Note <a href="#fnref-1">↩</a></li>';
    expect(prefixAnchors(html, 'p3')).toBe(
      '<sup id="p3-fnref-1"><a href="#p3-fn-1">1</a></sup><li id="p3-fn-1">Note <a href="#p3-fnref-1">↩</a></li>',
    );
  });
});
