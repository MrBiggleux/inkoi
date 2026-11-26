import { describe, expect, it } from 'vitest';
import {
  changedFields,
  compareDatabases,
  compareDiagrams,
  compareDocuments,
  compareNotebooks,
  countChanges,
  diffSequence,
  diffWords,
} from './compare';

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const h = (text: string) => ({
  type: 'heading',
  attrs: { level: 2 },
  content: [{ type: 'text', text }],
});
const doc = (...blocks: unknown[]) => ({ type: 'doc', content: blocks });

describe('comparaison des versions (V1.5)', () => {
  it('trouve ce qui est gardé, retiré et ajouté dans une séquence', () => {
    const ops = diffSequence(['a', 'b', 'c', 'd'], ['a', 'c', 'x', 'd']);
    expect(ops.map((o) => `${o.op}:${o.op === 'added' ? o.after : o.before}`)).toEqual([
      'same:a',
      'removed:b',
      'same:c',
      'added:x',
      'same:d',
    ]);
    expect(diffSequence([], ['a'])).toEqual([{ op: 'added', after: 'a' }]);
  });

  it('surligne les mots changés', () => {
    expect(diffWords('Le chat dort ici', 'Le chien dort là')).toEqual([
      { text: 'Le' },
      { text: ' chat', change: 'removed' },
      { text: ' chien', change: 'added' },
      { text: ' dort' },
      { text: ' ici', change: 'removed' },
      { text: ' là', change: 'added' },
    ]);
  });

  it('compare les blocs d’un document', () => {
    const before = doc(h('Plan'), p('Un'), p('Deux mots'), p('Trois'));
    const after = doc(h('Plan'), p('Deux mots changés'), p('Trois'), p('Quatre'));
    const entries = compareDocuments(before, after);
    expect(entries).toEqual([
      { change: 'same', count: 1 },
      { change: 'removed', type: 'paragraph', text: 'Un' },
      {
        change: 'modified',
        type: 'paragraph',
        parts: [{ text: 'Deux mots' }, { text: ' changés', change: 'added' }],
      },
      { change: 'same', count: 1 },
      { change: 'added', type: 'paragraph', text: 'Quatre' },
    ]);
    expect(countChanges(entries)).toEqual({ added: 1, removed: 1, modified: 1 });
    // Un bloc qui change de type n'est pas « modifié » : retiré puis ajouté.
    expect(compareDocuments(doc(p('Titre')), doc(h('Titre'))).map((e) => e.change)).toEqual([
      'removed',
      'added',
    ]);
  });

  it('compare un long document en gardant le préfixe et le suffixe communs', () => {
    const blocks = Array.from({ length: 2000 }, (_, i) => p(`Bloc ${i}`));
    const after = [...blocks];
    after[1000] = p('Bloc 1000 revu');
    const started = performance.now();
    const entries = compareDocuments(doc(...blocks), doc(...after));
    expect(performance.now() - started).toBeLessThan(500);
    expect(countChanges(entries)).toEqual({ added: 0, removed: 0, modified: 1 });
  });

  it('compare les lignes d’une base par identifiant', () => {
    const properties = [
      { id: 't', name: 'Nom', type: 'title' },
      { id: 's', name: 'Statut', type: 'select' },
    ];
    const before = {
      properties,
      rows: [
        { id: 'r1', cells: { t: 'Alpha', s: 'À faire' } },
        { id: 'r2', cells: { t: 'Beta' } },
      ],
    };
    const after = {
      properties: [
        { id: 't', name: 'Titre', type: 'title' },
        { id: 'n', name: 'Note', type: 'text' },
      ],
      rows: [
        { id: 'r1', cells: { t: 'Alpha', s: 'Fait' }, content: doc(p('fiche')) },
        { id: 'r3', cells: { t: 'Gamma' } },
      ],
    };
    const result = compareDatabases(before, after);
    expect(result.columns).toEqual({
      added: ['Note'],
      removed: ['Statut'],
      renamed: [['Nom', 'Titre']],
    });
    expect(result.rows).toEqual([
      {
        change: 'modified',
        id: 'r1',
        title: 'Alpha',
        cells: [{ name: 'Statut', before: 'À faire', after: 'Fait' }],
        contentChanged: true,
      },
      { change: 'added', id: 'r3', title: 'Gamma', cells: [], contentChanged: false },
      { change: 'removed', id: 'r2', title: 'Beta', cells: [], contentChanged: false },
    ]);
  });

  it('compare les pages d’un carnet et les formes d’un diagramme', () => {
    const before = {
      pages: [
        { id: 'a', strokes: [1] },
        { id: 'b', strokes: [] },
      ],
    };
    const after = {
      pages: [
        { id: 'a', strokes: [1, 2] },
        { id: 'c', strokes: [] },
      ],
    };
    expect(compareNotebooks(before, after)).toEqual([
      { change: 'modified', id: 'a', before: 1, after: 1, strokes: [1, 2] },
      { change: 'added', id: 'c', before: null, after: 2, strokes: [0, 0] },
      { change: 'removed', id: 'b', before: 2, after: null, strokes: [0, 0] },
    ]);
    const d1 = {
      nodes: [
        { id: 'n1', text: 'Début' },
        { id: 'n2', text: 'Fin' },
      ],
      edges: [],
    };
    const d2 = { nodes: [{ id: 'n1', text: 'Départ' }], edges: [{ id: 'e1', label: 'lien' }] };
    expect(compareDiagrams(d1, d2)).toEqual([
      { change: 'modified', kind: 'node', id: 'n1', text: 'Départ' },
      { change: 'removed', kind: 'node', id: 'n2', text: 'Fin' },
      { change: 'added', kind: 'edge', id: 'e1', text: 'lien' },
    ]);
    expect(changedFields({ a: 1, b: [1] }, { a: 1, b: [2], c: true })).toEqual(['b', 'c']);
  });
});
