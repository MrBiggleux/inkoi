// Vue « Pièces jointes » (M2.2) : tri, filtre et recherche sur la liste rendue par le cœur.
import { describe, expect, it } from 'vitest';
import type { AttachmentInventory, AttachmentUse } from '@/lib/types';
import { counts, kindOf, selectable, visibleFiles, type AttachmentFilter } from './inventory';
import { foldSuite } from '@/test/foldSuite';

const entry = (id: string, over: Partial<AttachmentUse> = {}): AttachmentUse => ({
  id,
  name: null,
  size: 1000,
  modified: '2026-11-01T10:00:00Z',
  status: 'cited',
  cited: 1,
  kept: 0,
  citations: [],
  aside: null,
  ...over,
});

const inventory: AttachmentInventory = {
  unread: 0,
  unreadable: [],
  foreign: 0,
  orphanAfterDays: 7,
  asideDays: 30,
  files: [
    entry('a.png', { name: 'Éléphant', size: 5000, modified: '2026-11-03T10:00:00Z', cited: 3 }),
    entry('b.pdf', { name: 'devis', size: 9000, modified: '2026-11-01T10:00:00Z' }),
    entry('c.mp4', { status: 'orphan', cited: 0, size: 100, modified: '2026-11-02T10:00:00Z' }),
    entry('d.m4a', {
      status: 'kept',
      cited: 0,
      kept: 1,
      name: 'Mémo',
      citations: [
        {
          place: 'version',
          pageId: 'p',
          rowId: null,
          title: 'Réunion',
          pageKind: 'document',
          journal: false,
        },
      ],
    }),
  ],
};
const ids = (files: AttachmentUse[]) => files.map((f) => f.id);
const show = (over: Partial<Parameters<typeof visibleFiles>[1]> = {}) =>
  ids(visibleFiles(inventory, { filter: 'all', sort: 'date', query: '', locale: 'fr', ...over }));

describe('vue des pièces jointes', () => {
  it('trie par date, nom, poids, type et citations', () => {
    expect(show()).toEqual(['a.png', 'c.mp4', 'b.pdf', 'd.m4a']);
    // Le nom affiché (l'identifiant à défaut), sans tenir compte des accents ni de la casse.
    expect(show({ sort: 'name' })).toEqual(['c.mp4', 'b.pdf', 'a.png', 'd.m4a']);
    expect(show({ sort: 'size' })).toEqual(['b.pdf', 'a.png', 'd.m4a', 'c.mp4']);
    // Images, vidéos, sons, PDF, autres fichiers.
    expect(show({ sort: 'type' })).toEqual(['a.png', 'c.mp4', 'd.m4a', 'b.pdf']);
    // Les orphelines d'abord, puis les gardées, puis les moins citées.
    expect(show({ sort: 'citations' })).toEqual(['c.mp4', 'd.m4a', 'b.pdf', 'a.png']);
  });

  it('filtre les orphelines et les gardées, et les compte', () => {
    expect(show({ filter: 'orphan' })).toEqual(['c.mp4']);
    expect(show({ filter: 'kept' })).toEqual(['d.m4a']);
    expect(counts(inventory)).toEqual({
      all: 4,
      orphan: 1,
      aside: 0,
      recent: 0,
      kept: 1,
      unknown: 0,
      decor: 0,
    });
  });

  it('isole les images de la bibliothèque des décors (#663)', () => {
    const cited = (title: string) => ({
      status: 'cited' as const,
      cited: 1,
      citations: [
        {
          place: 'settings' as const,
          pageId: null,
          rowId: null,
          title,
          pageKind: null,
          journal: false,
        },
      ],
    });
    const library: AttachmentInventory = {
      ...inventory,
      files: [
        ...inventory.files,
        entry('sticker-1.png', cited('decor.library')),
        entry('sticker-2.png', cited('decor.library')),
        entry('icone.png', cited('ui.icons')),
      ],
    };
    expect(counts(library).decor).toBe(2);
    expect(
      ids(visibleFiles(library, { filter: 'decor', sort: 'name', query: '', locale: 'fr' })),
    ).toEqual(['sticker-1.png', 'sticker-2.png']);
  });

  it('range les mises de côté à part des orphelines, et seules les orphelines se choisissent', () => {
    const aside = { at: '2026-12-01T10:00:00Z', until: '2026-12-31T10:00:00Z', received: false };
    const files = [
      entry('libre.png', { status: 'orphan', cited: 0 }),
      entry('de-cote.png', { status: 'orphan', cited: 0, aside }),
      // Mise de côté, puis citée de nouveau : dans « mises de côté », pas choisissable.
      entry('revenue.png', { aside }),
      entry('gardee.png', { status: 'kept', cited: 0, kept: 1 }),
    ];
    const list: AttachmentInventory = { ...inventory, files };
    const ids = (filter: AttachmentFilter) =>
      visibleFiles(list, { filter, sort: 'name', query: '', locale: 'fr' }).map((f) => f.id);
    expect(ids('orphan')).toEqual(['libre.png']);
    expect(ids('aside')).toEqual(['de-cote.png', 'revenue.png']);
    expect(counts(list)).toMatchObject({ all: 4, orphan: 1, aside: 2, kept: 1 });
    expect(files.filter(selectable).map((f) => f.id)).toEqual(['libre.png']);
  });

  it('cherche dans le nom, l’identifiant et ce qui cite, sans accents', () => {
    expect(show({ query: 'elephant' })).toEqual(['a.png']);
    expect(show({ query: 'c.mp4' })).toEqual(['c.mp4']);
    expect(show({ query: 'reunion' })).toEqual(['d.m4a']);
    expect(show({ query: 'mémo réunion' })).toEqual(['d.m4a']);
    expect(show({ query: 'rien' })).toEqual([]);
  });

  it('lit le genre sur l’extension du fichier', () => {
    expect(['a.png', 'b.pdf', 'c.mp4', 'd.m4a', 'e.zip', 'f'].map(kindOf)).toEqual([
      'image',
      'pdf',
      'video',
      'audio',
      'file',
      'file',
    ]);
  });

  it('range les récentes après les orphelines et avant les inconnues dans le tri par citations', () => {
    const mixed: AttachmentInventory = {
      ...inventory,
      files: [
        entry('cite.png', { status: 'cited', cited: 1 }),
        entry('inconnue.png', { status: 'unknown', cited: 0 }),
        entry('recente.png', { status: 'recent', cited: 0 }),
        entry('gardee.png', { status: 'kept', cited: 0, kept: 1 }),
        entry('orpheline.png', { status: 'orphan', cited: 0 }),
      ],
    };
    const sorted = visibleFiles(mixed, {
      filter: 'all',
      sort: 'citations',
      query: '',
      locale: 'fr',
    });
    expect(ids(sorted)).toEqual([
      'orpheline.png',
      'recente.png',
      'inconnue.png',
      'gardee.png',
      'cite.png',
    ]);
  });
});

// Règle commune du repli (#520) : suite partagée avec le cœur (`fold_cases.json`).
describe('recherche des pièces jointes : suite du repli partagée avec le cœur', () => {
  it.each(foldSuite.finds)('trouve : $name', ({ query, text, found }) => {
    const named = { ...inventory, files: [entry('f.bin', { name: text })] };
    const shown = visibleFiles(named, { filter: 'all', sort: 'date', query, locale: 'fr' });
    expect(shown.length === 1).toBe(found);
  });
});
