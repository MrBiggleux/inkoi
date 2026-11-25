import { describe, expect, it } from 'vitest';
import type { VersionSummary } from '@/lib/types';
import {
  neighbour,
  partsUnit,
  previewContent,
  relativeDay,
  versionRows,
  PREVIEW_ROWS,
} from './model';

const version = (id: string, createdAt: Date): VersionSummary => ({
  id,
  pageId: 'p',
  createdAt: createdAt.toISOString(),
  origin: 'auto',
  label: null,
  pinned: false,
  kind: 'document',
  title: 'Page',
  icon: null,
  bytes: 10,
  sealed: false,
  parts: 3,
});

describe('versions du panneau', () => {
  const now = new Date(2026, 10, 25, 15, 0);
  const list = [
    version('c', new Date(2026, 10, 25, 14, 0)),
    version('b', new Date(2026, 10, 25, 9, 0)),
    version('a', new Date(2026, 10, 24, 23, 30)),
  ];

  it('regroupe les versions par jour local, la plus récente d’abord', () => {
    const rows = versionRows(list);
    expect(rows.map((r) => (r.type === 'day' ? r.key : r.version.id))).toEqual([
      '2026-11-25',
      'c',
      'b',
      '2026-11-24',
      'a',
    ]);
    expect(versionRows([])).toEqual([]);
  });

  it('nomme aujourd’hui et hier', () => {
    expect(relativeDay('2026-11-25', now)).toBe('today');
    expect(relativeDay('2026-11-24', now)).toBe('yesterday');
    expect(relativeDay('2026-11-20', now)).toBeNull();
    // Passage d'un mois à l'autre.
    expect(relativeDay('2026-10-31', new Date(2026, 10, 1, 8))).toBe('yesterday');
  });

  it('va à la version voisine', () => {
    expect(neighbour(list, 'c', 1)?.id).toBe('b');
    expect(neighbour(list, 'c', -1)).toBeNull();
    expect(neighbour(list, 'a', 1)).toBeNull();
    expect(neighbour(list, 'x', 1)).toBeNull();
  });

  it('compte blocs, lignes ou pages selon le type', () => {
    expect(partsUnit('document')).toBe('blocks');
    expect(partsUnit('database')).toBe('rows');
    expect(partsUnit('notebook')).toBe('pages');
    expect(partsUnit('diagram')).toBeNull();
  });

  it('réduit l’aperçu d’une grande base à ses premières lignes', () => {
    const rows = Array.from({ length: PREVIEW_ROWS + 20 }, (_, i) => ({ id: `r${i}` }));
    const big = previewContent('database', { rows, views: [] });
    expect(big.total).toBe(PREVIEW_ROWS + 20);
    expect((big.content as { rows: unknown[] }).rows).toHaveLength(PREVIEW_ROWS);
    expect(previewContent('database', { rows: rows.slice(0, 3) }).total).toBe(0);
    const doc = { type: 'doc' };
    expect(previewContent('document', doc)).toEqual({ content: doc, total: 0 });
  });
});
