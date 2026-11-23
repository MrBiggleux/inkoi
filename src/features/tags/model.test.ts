import { describe, expect, it } from 'vitest';
import type { PageMeta } from '@/lib/types';
import {
  cleanTag,
  pagesWithTags,
  tagColor,
  tagCounts,
  tagSuggestions,
  withoutTag,
  withTag,
} from './model';

const meta = (pageId: string, tags: string[]): PageMeta => ({
  pageId,
  pinned: false,
  tags,
  appearance: null,
});
const metas = new Map(
  [
    meta('a', ['Travail', 'Projet Acme']),
    meta('b', ['travail']),
    meta('c', ['Idées']),
    meta('d', []),
  ].map((m) => [m.pageId, m]),
);
const all = () => true;

describe('étiquettes', () => {
  it('nettoie comme le cœur et ignore la casse', () => {
    expect(cleanTag('  Projet   Acme ')).toBe('Projet Acme');
    expect(cleanTag('x'.repeat(80))).toHaveLength(60);
    expect(withTag(['Travail'], ' travail ')).toEqual(['Travail']);
    expect(withTag(['Travail'], '  ')).toEqual(['Travail']);
    expect(withTag(['Travail'], 'Idées')).toEqual(['Travail', 'Idées']);
    expect(withoutTag(['Travail', 'Idées'], 'TRAVAIL')).toEqual(['Idées']);
  });

  it('compte les pages par étiquette, dans l’espace affiché', () => {
    expect(tagCounts(metas, all, 'fr')).toEqual([
      { tag: 'Idées', count: 1 },
      { tag: 'Projet Acme', count: 1 },
      { tag: 'Travail', count: 2 },
    ]);
    expect(tagCounts(metas, (id) => id !== 'a', 'fr').map((c) => c.tag)).toEqual([
      'Idées',
      'travail',
    ]);
  });

  it('trouve les pages qui portent toutes les étiquettes choisies', () => {
    expect(pagesWithTags(metas, ['TRAVAIL'], all)).toEqual(['a', 'b']);
    expect(pagesWithTags(metas, ['travail', 'projet acme'], all)).toEqual(['a']);
    expect(pagesWithTags(metas, [], all)).toEqual([]);
  });

  it('propose les étiquettes que la page n’a pas', () => {
    expect(tagSuggestions(tagCounts(metas, all, 'fr'), ['travail'])).toEqual([
      'Idées',
      'Projet Acme',
    ]);
  });

  it('donne une couleur stable, sans la casse', () => {
    expect(tagColor('Travail')).toBe(tagColor(' travail '));
    expect(['blue', 'green', 'orange', 'purple', 'pink', 'yellow', 'red', 'brown']).toContain(
      tagColor('Idées'),
    );
  });
});
