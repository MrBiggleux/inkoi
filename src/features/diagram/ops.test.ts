import { describe, expect, it } from 'vitest';
import { DIAGRAM_SCHEMA } from './model';
import {
  addNode,
  connect,
  emptyDiagram,
  readDiagram,
  removeItems,
  snap,
  updateNodes,
  visibleEdges,
} from './ops';
import { leaveRequestFlow } from './samples';
import { shapeGeometry } from './shapes';

describe('format des diagrammes', () => {
  it('page vierge : diagramme vide de la version courante', () => {
    expect(readDiagram(null)).toEqual({ ok: true, diagram: emptyDiagram() });
    expect(emptyDiagram().schema).toBe(DIAGRAM_SCHEMA);
  });

  it('version plus récente ou contenu abîmé : jamais ouvert en écriture', () => {
    expect(readDiagram({ ...emptyDiagram(), schema: DIAGRAM_SCHEMA + 1 })).toEqual({
      ok: false,
      reason: 'newer',
    });
    for (const bad of [
      'texte',
      { nodes: [], edges: [] },
      { schema: 1, nodes: 'x', edges: [] },
      { schema: 1, nodes: [{ id: 'a', x: 'zéro', y: 0, width: 10, height: 10 }], edges: [] },
      { schema: 1, nodes: [], edges: [{ id: 'e' }] },
    ])
      expect(readDiagram(bad), JSON.stringify(bad)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('relecture : formes inconnues gardées telles quelles, champs inconnus gardés', () => {
    const read = readDiagram({
      schema: 1,
      mode: 'inconnu',
      nodes: [
        { id: 'a', shape: 'formeFuture', x: 0, y: 0, width: 10, height: 10, extra: 42 },
        { id: 'b', shape: 12, x: 0, y: 0, width: 10, height: 10 },
      ],
      edges: [{ id: 'e', source: 'a', target: 'disparu' }],
    });
    expect(read.ok).toBe(true);
    if (!read.ok) return;
    expect(read.diagram.mode).toBe('flow');
    expect(read.diagram.nodes[0]).toMatchObject({ shape: 'formeFuture', text: '', extra: 42 });
    expect(read.diagram.nodes[1].shape).toBe('rectangle');
    // Le connecteur vers un nœud disparu est gardé, mais pas tracé.
    expect(read.diagram.edges).toHaveLength(1);
    expect(visibleEdges(read.diagram)).toEqual([]);
    expect(read.diagram.viewport).toEqual({ x: 0, y: 0, zoom: 1 });
  });

  it('l’exemple de la démo se relit à l’identique', () => {
    const flow = leaveRequestFlow();
    const read = readDiagram(JSON.parse(JSON.stringify(flow)));
    expect(read).toEqual({ ok: true, diagram: flow });
  });
});

describe('opérations', () => {
  it('ajouter une forme : centrée sur le point, aimantée à la grille', () => {
    const [diagram, node] = addNode(emptyDiagram(), 'diamond', 205, 103, 'Valide ?');
    expect(diagram.nodes).toEqual([node]);
    expect([node.x, node.y]).toEqual([snap(205 - 70), snap(103 - 50)]);
    expect(node.x % 16).toBe(0);
  });

  it('relier : ni boucle, ni doublon, ni nœud inconnu', () => {
    let d = emptyDiagram();
    const [d1, a] = addNode(d, 'rectangle', 0, 0);
    const [d2, b] = addNode(d1, 'rectangle', 300, 0);
    d = d2;
    const [linked, edge] = connect(d, { source: a.id, target: b.id, sourceSide: 'right' });
    expect(edge).not.toBeNull();
    expect(connect(linked, { source: a.id, target: b.id, sourceSide: 'right' })[1]).toBeNull();
    expect(connect(linked, { source: a.id, target: b.id, sourceSide: 'bottom' })[1]).not.toBeNull();
    expect(connect(linked, { source: a.id, target: a.id })[1]).toBeNull();
    expect(connect(linked, { source: a.id, target: 'inconnu' })[1]).toBeNull();
  });

  it('supprimer une forme emporte ses connecteurs', () => {
    const flow = leaveRequestFlow();
    const without = removeItems(flow, ['manager']);
    expect(without.nodes.some((n) => n.id === 'manager')).toBe(false);
    expect(without.edges.map((e) => e.id)).toEqual(['e1', 'e2', 'e3', 'e5']);
    expect(removeItems(flow, [], ['e2']).edges).toHaveLength(flow.edges.length - 1);
  });

  it('modifier des formes', () => {
    const flow = leaveRequestFlow();
    const next = updateNodes(flow, ['debut', 'refus'], (n) => ({ x: n.x + 16 }));
    expect(next.nodes.find((n) => n.id === 'debut')!.x).toBe(flow.nodes[0].x + 16);
    expect(next.nodes.find((n) => n.id === 'saisie')).toBe(flow.nodes[1]);
  });
});

describe('géométrie des formes', () => {
  it('contours fermés, dans la boîte du nœud', () => {
    for (const shape of [
      'rectangle',
      'rounded',
      'ellipse',
      'diamond',
      'parallelogram',
      'hexagon',
      'cylinder',
      'document',
      'note',
      'text',
    ] as const) {
      const { outline } = shapeGeometry(shape, 160, 80);
      expect(outline.endsWith('Z'), shape).toBe(true);
      const numbers = outline.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(Math.max(...numbers), shape).toBeLessThanOrEqual(160);
    }
  });
});
