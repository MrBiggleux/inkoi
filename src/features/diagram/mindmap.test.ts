import { describe, expect, it } from 'vitest';
import type { DiagramContent } from './model';
import {
  addChild,
  addSibling,
  branchSides,
  descendantCount,
  estimateMeasure,
  GAP_X,
  hiddenNodes,
  indent,
  layoutMindmap,
  mindTree,
  moveHorizontally,
  neighbour,
  outdent,
  removeSubtree,
  reorder,
  startMindmap,
  toggleFold,
} from './mindmap';
import { emptyDiagram } from './ops';

/** Carte de test : racine, puis une suite d'ajouts `[parent, texte]` (parent par texte). */
function build(...steps: [string, string][]): { d: DiagramContent; id: (text: string) => string } {
  let [d] = startMindmap(emptyDiagram(), 'Racine', 0, 0);
  const id = (text: string) => d.nodes.find((n) => n.text === text)!.id;
  for (const [parent, text] of steps) [d] = addChild(d, id(parent), text);
  return { d, id: (text) => d.nodes.find((n) => n.text === text)!.id };
}

const children = (d: DiagramContent, id: string) =>
  (mindTree(d).children.get(id) ?? []).map((c) => d.nodes.find((n) => n.id === c)!.text);

describe('arbre', () => {
  it('suit les connecteurs, sans boucle ni second parent', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'A1']);
    const looped: DiagramContent = {
      ...d,
      edges: [
        ...d.edges,
        { id: 'loop', source: id('A1'), target: id('Racine') },
        { id: 'second', source: id('Racine'), target: id('A1') },
      ],
    };
    const tree = mindTree(looped);
    expect(tree.roots).toEqual([id('Racine')]);
    expect(tree.parent.get(id('A1'))).toBe(id('A'));
    expect(tree.edgeOf.has(id('Racine'))).toBe(false);
  });
});

describe('ajouts', () => {
  it('Tab : enfant à la fin, branches équilibrées et colorées', () => {
    const { d, id } = build(['Racine', 'A'], ['Racine', 'B'], ['Racine', 'C'], ['A', 'A1']);
    expect(children(d, id('Racine'))).toEqual(['A', 'B', 'C']);
    const sides = branchSides(mindTree(d));
    expect([sides.get(id('A')), sides.get(id('B')), sides.get(id('C'))]).toEqual([
      'right',
      'left',
      'right',
    ]);
    const hues = ['A', 'B', 'C'].map((t) => d.nodes.find((n) => n.text === t)!.style?.hue);
    expect(new Set(hues).size).toBe(3);
    // Un descendant hérite de la teinte de sa branche.
    expect(d.nodes.find((n) => n.text === 'A1')!.style?.hue).toBe(hues[0]);
  });

  it('Entrée : frère juste après, du même côté ; sur la racine, un enfant', () => {
    const { d: base, id } = build(['Racine', 'A'], ['Racine', 'B'], ['Racine', 'C']);
    const [d] = addSibling(base, id('A'), 'A+');
    expect(children(d, id('Racine'))).toEqual(['A', 'A+', 'B', 'C']);
    expect(d.nodes.find((n) => n.text === 'A+')!.side).toBe('right');
    const [d2] = addSibling(d, id('Racine'), 'D');
    expect(children(d2, id('Racine')).at(-1)).toBe('D');
  });

  it('ajouter sous un nœud replié le déplie', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'A1']);
    const folded = toggleFold(d, id('A'));
    const [opened] = addChild(folded, id('A'), 'A2');
    expect(opened.nodes.find((n) => n.text === 'A')!.collapsed).toBeUndefined();
  });
});

describe('replier', () => {
  it('cache les descendants et les compte', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'A1'], ['A1', 'A11'], ['Racine', 'B']);
    const folded = toggleFold(d, id('A'));
    const tree = mindTree(folded);
    expect([...hiddenNodes(tree)].sort()).toEqual([id('A1'), id('A11')].sort());
    expect(descendantCount(tree, id('A'))).toBe(2);
    expect(
      toggleFold(folded, id('A')).nodes.find((n) => n.text === 'A')!.collapsed,
    ).toBeUndefined();
    // Un nœud sans enfant ne se replie pas.
    expect(toggleFold(d, id('B'))).toBe(d);
  });
});

describe('réorganiser', () => {
  it('Alt+↑ / Alt+↓ parmi les frères du même côté', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'x'], ['A', 'y'], ['A', 'z']);
    expect(children(reorder(d, id('z'), -1), id('A'))).toEqual(['x', 'z', 'y']);
    expect(children(reorder(d, id('x'), 1), id('A'))).toEqual(['y', 'x', 'z']);
    expect(children(reorder(reorder(d, id('y'), -1), id('y'), -1), id('A'))).toEqual([
      'y',
      'x',
      'z',
    ]);
    expect(reorder(d, id('x'), -1)).toBe(d);
  });

  it('Maj+Tab remonte, Alt vers l’extérieur descend sous le frère précédent', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'x'], ['A', 'y'], ['Racine', 'B']);
    const up = outdent(d, id('y'));
    expect(children(up, id('Racine'))).toEqual(['A', 'y', 'B']);
    // Devenu branche, il garde le côté de A.
    expect(up.nodes.find((n) => n.text === 'y')!.side).toBe('right');
    const down = indent(d, id('y'));
    expect(children(down, id('x'))).toEqual(['y']);
    expect(down.nodes.find((n) => n.text === 'y')!.side).toBeUndefined();
    expect(outdent(d, id('A'))).toBe(d);
  });

  it('Alt+← / Alt+→ : une branche change de côté, plus loin remonte ou descend', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'x'], ['A', 'y']);
    const moved = moveHorizontally(d, id('A'), 'left');
    expect(moved.nodes.find((n) => n.text === 'A')!.side).toBe('left');
    // A est à droite : → descend y sous x, ← le remonte au premier niveau.
    expect(children(moveHorizontally(d, id('y'), 'right'), id('x'))).toEqual(['y']);
    expect(children(moveHorizontally(d, id('y'), 'left'), id('Racine'))).toEqual(['A', 'y']);
  });
});

describe('supprimer et naviguer', () => {
  it('supprime le sous-arbre et sélectionne le voisin', () => {
    const { d, id } = build(['Racine', 'A'], ['A', 'x'], ['A', 'y'], ['x', 'x1']);
    const [left, next] = removeSubtree(d, id('x'));
    expect(left.nodes.map((n) => n.text)).toEqual(['Racine', 'A', 'y']);
    expect(left.edges).toHaveLength(2);
    expect(next).toBe(id('y'));
    expect(removeSubtree(left, id('y'))[1]).toBe(id('A'));
  });

  it('les flèches suivent la carte', () => {
    const { d, id } = build(['Racine', 'A'], ['Racine', 'B'], ['A', 'x'], ['A', 'y'], ['B', 'b']);
    expect(neighbour(d, id('Racine'), 'ArrowRight')).toBe(id('A'));
    expect(neighbour(d, id('Racine'), 'ArrowLeft')).toBe(id('B'));
    expect(neighbour(d, id('A'), 'ArrowRight')).toBe(id('x'));
    expect(neighbour(d, id('x'), 'ArrowLeft')).toBe(id('A'));
    expect(neighbour(d, id('B'), 'ArrowLeft')).toBe(id('b'));
    expect(neighbour(d, id('b'), 'ArrowRight')).toBe(id('B'));
    expect(neighbour(d, id('x'), 'ArrowDown')).toBe(id('y'));
    expect(neighbour(d, id('x'), 'ArrowUp')).toBeNull();
  });
});

describe('mise en page', () => {
  it('branches à droite et à gauche, sous-arbres empilés sans chevauchement', () => {
    const { d, id } = build(
      ['Racine', 'A'],
      ['Racine', 'B'],
      ['A', 'x'],
      ['A', 'y'],
      ['A', 'z'],
      ['B', 'b'],
    );
    const laid = layoutMindmap(d, estimateMeasure);
    const at = (text: string) => laid.nodes.find((n) => n.text === text)!;
    const root = at('Racine');
    expect(at('A').x).toBe(root.x + root.width + GAP_X);
    expect(at('B').x + at('B').width).toBe(root.x - GAP_X);
    expect(at('x').y + at('x').height).toBeLessThan(at('y').y);
    expect(at('y').y + at('y').height).toBeLessThan(at('z').y);
    // A est centré sur ses enfants.
    const middle = (at('x').y + at('z').y + at('z').height) / 2;
    expect(Math.abs(at('A').y + at('A').height / 2 - middle)).toBeLessThanOrEqual(1);
    // Connecteurs accrochés du côté de l'enfant.
    const edge = laid.edges.find((e) => e.target === id('b'))!;
    expect([edge.sourceSide, edge.targetSide]).toEqual(['left', 'right']);
    // Rien ne bouge : même objet.
    expect(layoutMindmap(laid, estimateMeasure)).toBe(laid);
  });

  it('la racine garde son centre, un nœud inchangé garde son objet', () => {
    const { d } = build(['Racine', 'A'], ['Racine', 'B']);
    const laid = layoutMindmap(d, estimateMeasure);
    const before = laid.nodes[0];
    const renamed = {
      ...laid,
      nodes: laid.nodes.map((n, i) =>
        i === 0 ? { ...n, text: 'Un sujet central bien plus long' } : n,
      ),
    };
    const again = layoutMindmap(renamed, estimateMeasure);
    const root = again.nodes[0];
    expect(root.x + root.width / 2).toBeCloseTo(before.x + before.width / 2, 0);
    expect(root.width).toBeGreaterThan(before.width);
  });

  it('une carte de 500 nœuds se met en page vite', () => {
    let [d, root] = startMindmap(emptyDiagram(), 'Racine', 0, 0);
    const ids = [root];
    for (let i = 1; i < 500; i++) {
      const parent = ids[Math.floor((i - 1) / 5)];
      let created: string;
      [d, created] = addChild(d, parent, `Idée ${i}`);
      ids.push(created);
    }
    const started = performance.now();
    const laid = layoutMindmap(d, estimateMeasure);
    expect(performance.now() - started).toBeLessThan(50);
    expect(laid.nodes).toHaveLength(500);
    // Deux nœuds d'une même colonne ne se chevauchent jamais.
    const byColumn = new Map<number, { y: number; h: number }[]>();
    for (const n of laid.nodes) {
      const column = byColumn.get(n.x) ?? [];
      column.push({ y: n.y, h: n.height });
      byColumn.set(n.x, column);
    }
    for (const column of byColumn.values()) {
      column.sort((a, b) => a.y - b.y);
      for (let i = 1; i < column.length; i++)
        expect(column[i].y).toBeGreaterThanOrEqual(column[i - 1].y + column[i - 1].h);
    }
  });
});
