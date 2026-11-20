import { describe, expect, it } from 'vitest';
import { buildOneNoteTree, sectionsUnder, type OneNoteNode } from './onenote';

const nodes: OneNoteNode[] = [
  { id: 'nb', kind: 'notebook', title: 'Travail', parentId: null },
  { id: 'sg', kind: 'sectionGroup', title: 'Projets', parentId: 'nb' },
  { id: 's1', kind: 'section', title: 'Atlas', parentId: 'sg' },
  { id: 's2', kind: 'section', title: 'Réunions', parentId: 'nb' },
  { id: 'orphan', kind: 'section', title: 'Seule', parentId: 'disparu' },
];

describe('arbre des carnets OneNote (#299)', () => {
  it('range chaque élément sous son parent, les orphelins à la racine', () => {
    const tree = buildOneNoteTree(nodes);
    expect(tree.map((e) => e.node.id)).toEqual(['nb', 'orphan']);
    expect(tree[0].children.map((e) => e.node.id)).toEqual(['sg', 's2']);
  });

  it('un carnet ou un groupe désigne toutes ses sections', () => {
    const [notebook] = buildOneNoteTree(nodes);
    expect(sectionsUnder(notebook)).toEqual(['s1', 's2']);
    expect(sectionsUnder(notebook.children[0])).toEqual(['s1']);
  });
});
