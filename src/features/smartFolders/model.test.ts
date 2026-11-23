import { describe, expect, it } from 'vitest';
import type { PageMeta, PageSummary } from '@/lib/types';
import {
  allTags,
  matchesSmartFolder,
  readSmartFolders,
  smartFolderPages,
  type SmartFolder,
} from './model';

const NOW = Date.parse('2026-11-19T12:00:00Z');
const page = (id: string, kind: PageSummary['kind'], daysAgo: number): PageSummary => ({
  id,
  parentId: null,
  title: id,
  icon: null,
  kind,
  position: 1,
  updatedAt: new Date(NOW - daysAgo * 86_400_000).toISOString(),
  spaceId: 'personal',
});
const meta = (pageId: string, tags: string[]): PageMeta => ({
  pageId,
  pinned: false,
  tags,
  appearance: null,
});
const folder = (patch: Partial<SmartFolder>): SmartFolder => ({
  id: 'f',
  name: 'Dossier',
  tags: [],
  kinds: [],
  updated: 'any',
  text: '',
  ...patch,
});

const pages = [
  page('doc', 'document', 2),
  page('carnet', 'notebook', 20),
  page('vieux', 'document', 400),
  page('rangement', 'folder', 1),
];
const metas = new Map([
  ['doc', meta('doc', ['Voyage', 'Perso'])],
  ['carnet', meta('carnet', ['voyage'])],
]);
const ids = (f: SmartFolder, text: Set<string> | null = null) =>
  smartFolderPages(f, pages, metas, NOW, text).map((p) => p.id);

describe('dossiers intelligents (#99)', () => {
  it('sans critère : toutes les pages sauf les dossiers', () => {
    expect(ids(folder({}))).toEqual(['doc', 'carnet', 'vieux']);
  });

  it('étiquettes : toutes exigées, casse ignorée', () => {
    expect(ids(folder({ tags: ['VOYAGE'] }))).toEqual(['doc', 'carnet']);
    expect(ids(folder({ tags: ['voyage', 'perso'] }))).toEqual(['doc']);
  });

  it('types et date de modification', () => {
    expect(ids(folder({ kinds: ['notebook', 'folder'] }))).toEqual(['carnet', 'rangement']);
    expect(ids(folder({ updated: 'week' }))).toEqual(['doc']);
    expect(ids(folder({ updated: 'year' }))).toEqual(['doc', 'carnet']);
  });

  it('texte : pages trouvées par la recherche, aucune tant qu’elle n’a pas répondu', () => {
    const f = folder({ text: 'lisbonne', tags: ['voyage'] });
    expect(ids(f, null)).toEqual([]);
    expect(ids(f, new Set(['carnet', 'vieux']))).toEqual(['carnet']);
    expect(matchesSmartFolder(folder({ text: '  ' }), pages[0], undefined, NOW, null)).toBe(true);
  });

  it('lit les dossiers enregistrés et ignore le reste', () => {
    const read = readSmartFolders([
      { id: 'a', name: 'A', tags: ['x', 3], kinds: ['document'], updated: 'month', text: 't' },
      { id: 'b', name: 'B', updated: 'jamais' },
      { name: 'sans id' },
      'texte',
    ]);
    expect(read).toEqual([
      { id: 'a', name: 'A', tags: ['x'], kinds: ['document'], updated: 'month', text: 't' },
      { id: 'b', name: 'B', tags: [], kinds: [], updated: 'any', text: '' },
    ]);
    expect(readSmartFolders(null)).toEqual([]);
  });

  it('liste les étiquettes utilisées', () => {
    expect(allTags(metas, 'fr')).toEqual(['Perso', 'Voyage']);
  });
});
