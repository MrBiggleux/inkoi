import { describe, expect, it } from 'vitest';
import { BOOK_COVERS } from '@/features/theme/contentColors';
import type { PageMeta, PageSummary } from '@/lib/types';
import {
  arrange,
  DEFAULT_FOLDER,
  folderCounts,
  folderPalette,
  folderSettings,
  withFolderSettings,
} from './model';

const page = (
  id: string,
  kind: PageSummary['kind'],
  title: string,
  updatedAt: string,
  parentId: string | null = 'f',
): PageSummary => ({
  id,
  parentId,
  title,
  icon: null,
  kind,
  position: 0,
  updatedAt,
  spaceId: 'personal',
});

const meta = (pageId: string, pinned: boolean): PageMeta => ({
  pageId,
  pinned,
  tags: [],
  appearance: null,
});

// Ordre manuel : celui du panneau Pages.
const CHILDREN = [
  page('a', 'document', 'Valise', '2026-11-02'),
  page('b', 'folder', 'kyoto', '2026-11-01'),
  page('c', 'notebook', 'Croquis', '2026-11-05'),
  page('d', 'folder', 'Islande', '2026-11-03'),
];

describe('réglages d’un dossier', () => {
  it('lit les réglages et reprend le défaut pour une valeur inconnue', () => {
    expect(folderSettings(null)).toEqual(DEFAULT_FOLDER);
    expect(folderSettings({ cover: {} })).toEqual(DEFAULT_FOLDER);
    expect(
      folderSettings({
        folder: { color: 'teal', view: 'list', sort: 'title', pinnedFirst: false },
      }),
    ).toEqual({ color: 'teal', view: 'list', sort: 'title', pinnedFirst: false });
    expect(folderSettings({ folder: { color: '#ff0000', view: 'mosaic', sort: 1 } })).toEqual(
      DEFAULT_FOLDER,
    );
  });

  it('ne garde que les écarts au défaut, sans toucher au reste de l’apparence', () => {
    const cover = { style: 'color' };
    const one = withFolderSettings({ cover }, { view: 'list' });
    expect(one).toEqual({ cover, folder: { view: 'list' } });
    const two = withFolderSettings(one, { color: 'sage', view: 'grid' });
    expect(two).toEqual({ cover, folder: { color: 'sage' } });
    expect(withFolderSettings(two, { color: null })).toEqual({ cover });
    expect(withFolderSettings(null, { pinnedFirst: true })).toBeNull();
  });

  it('donne une teinte choisie ou toujours la même', () => {
    expect(folderPalette('x', { ...DEFAULT_FOLDER, color: 'plum' }).id).toBe('plum');
    const auto = folderPalette('dossier-1', DEFAULT_FOLDER);
    expect(BOOK_COVERS).toContain(auto);
    expect(folderPalette('dossier-1', DEFAULT_FOLDER)).toBe(auto);
  });
});

describe('contenu d’un dossier', () => {
  const ids = (pages: PageSummary[]) => pages.map((p) => p.id);
  const none = new Map<string, PageMeta>();
  const pins = new Map([['d', meta('d', true)]]);

  it('trie selon le réglage', () => {
    const at = (sort: (typeof DEFAULT_FOLDER)['sort']) =>
      ids(arrange(CHILDREN, { ...DEFAULT_FOLDER, sort }, none, 'fr', 'Sans titre'));
    expect(at('manual')).toEqual(['a', 'b', 'c', 'd']);
    expect(at('recent')).toEqual(['c', 'd', 'a', 'b']);
    expect(at('title')).toEqual(['c', 'd', 'b', 'a']);
    expect(at('kind')).toEqual(['d', 'b', 'c', 'a']);
  });

  it('met les épinglés d’abord, sans changer l’ordre de chaque groupe', () => {
    const arranged = (pinnedFirst: boolean) =>
      ids(arrange(CHILDREN, { ...DEFAULT_FOLDER, pinnedFirst }, pins, 'fr', 'Sans titre'));
    expect(arranged(true)).toEqual(['d', 'a', 'b', 'c']);
    expect(arranged(false)).toEqual(['a', 'b', 'c', 'd']);
    expect(ids(CHILDREN)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('compte les sous-dossiers et tous les éléments', () => {
    const pages = [
      page('f', 'folder', 'Voyages', '2026-11-01', null),
      ...CHILDREN,
      page('e', 'document', 'Hôtel', '2026-11-01', 'b'),
      page('g', 'document', 'Ailleurs', '2026-11-01', null),
    ];
    expect(folderCounts(pages, 'f')).toEqual({ folders: 2, items: 5 });
    expect(folderCounts(pages, 'b')).toEqual({ folders: 0, items: 1 });
  });
});
