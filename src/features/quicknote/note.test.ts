import { describe, expect, it } from 'vitest';
import type { PageSummary } from '@/lib/types';
import { destinations, noteContent, noteTitle } from './note';

describe('note rapide (#298)', () => {
  it('convertit le Markdown léger en blocs', () => {
    const doc = noteContent('# Courses\n- [ ] pain\n- [x] lait\n\nAvec **beurre**.');
    expect(doc.content.map((b) => b.type)).toEqual(['heading', 'taskList', 'paragraph']);
    expect(noteContent('').content).toEqual([{ type: 'paragraph' }]);
  });

  it('prend le titre saisi, sinon la première ligne, sinon la date', () => {
    expect(noteTitle({ title: ' Idée ', text: 'x' })).toBe('Idée');
    expect(noteTitle({ title: '', text: '\n## **Appeler** Zoé\nsuite' })).toBe('Appeler Zoé');
    expect(noteTitle({ title: '', text: '- [ ] Réserver' })).toBe('Réserver');
    expect(noteTitle({ title: '', text: 'a'.repeat(80) })).toHaveLength(60);
    expect(noteTitle({ title: '', text: '  ' }, new Date(2026, 10, 20, 14, 32))).toMatch(/2026/);
  });

  it('propose les dossiers puis les documents récents', () => {
    const page = (id: string, kind: string, updatedAt = '2026-01-01'): PageSummary =>
      ({ id, kind, title: id, updatedAt, parentId: null, icon: null, position: 0 }) as PageSummary;
    const list = destinations([
      page('b', 'document', '2026-03-01'),
      page('z', 'folder'),
      page('t', 'database'),
      page('a', 'folder'),
    ]);
    expect(list.map((p) => p.id)).toEqual(['a', 'z', 'b']);
  });
});
