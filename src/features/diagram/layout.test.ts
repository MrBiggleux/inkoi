import { describe, expect, it } from 'vitest';
import {
  alignmentGuides,
  alignNodes,
  distributeNodes,
  duplicateNodes,
  facingSides,
  nextNode,
  record,
  redo,
  selectionOf,
  undo,
  type History,
} from './layout';
import { emptyDiagram } from './ops';
import { leaveRequestFlow } from './samples';

const box = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });
const byId = (d: ReturnType<typeof leaveRequestFlow>, id: string) =>
  d.nodes.find((n) => n.id === id)!;

describe('guides d’alignement', () => {
  it('recale sur le bord ou le centre le plus proche et trace le guide', () => {
    const guides = alignmentGuides(box(203, 300), [box(200, 100), box(500, 297)]);
    expect([guides.x, guides.y]).toEqual([200, 297]);
    expect(guides.vertical.map((g) => g.x)).toContain(200);
    expect(guides.horizontal.map((g) => g.y)).toContain(297);
    // Centre sur centre : une forme plus étroite se centre sous l'autre.
    const centered = alignmentGuides(box(144, 300, 60, 40), [box(120, 100, 100, 50)]);
    expect(centered.x + 30).toBe(170);
  });

  it('trop loin : aucune correction', () => {
    const guides = alignmentGuides(box(220, 300), [box(200, 100)]);
    expect([guides.x, guides.y, guides.vertical.length]).toEqual([220, 300, 0]);
  });
});

describe('alignement et répartition', () => {
  it('aligne à gauche, au centre, en bas', () => {
    const flow = leaveRequestFlow();
    const left = alignNodes(flow, ['refus', 'saisie', 'base'], 'left');
    expect(['refus', 'saisie', 'base'].map((id) => byId(left, id).x)).toEqual([32, 32, 32]);
    const center = alignNodes(flow, ['debut', 'base'], 'center');
    const middle = (id: string) => byId(center, id).x + byId(center, id).width / 2;
    expect(middle('debut')).toBe(middle('base'));
    const bottom = alignNodes(flow, ['saisie', 'base'], 'bottom');
    expect(byId(bottom, 'saisie').y + byId(bottom, 'saisie').height).toBe(
      byId(bottom, 'base').y + byId(bottom, 'base').height,
    );
    // Une seule forme : rien à aligner.
    expect(alignNodes(flow, ['saisie'], 'left')).toBe(flow);
  });

  it('répartit à intervalles égaux', () => {
    const flow = leaveRequestFlow();
    const ids = ['debut', 'saisie', 'decision', 'manager'];
    const spread = distributeNodes(flow, ids, 'vertical');
    const nodes = ids.map((id) => byId(spread, id));
    const gaps = nodes.slice(1).map((n, i) => n.y - (nodes[i].y + nodes[i].height));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThanOrEqual(1);
    expect(nodes[0].y).toBe(byId(flow, 'debut').y);
    expect(distributeNodes(flow, ['debut', 'saisie'], 'vertical')).toBe(flow);
  });
});

describe('copie, liaison au clavier, ordre de lecture', () => {
  it('duplique les formes et les connecteurs qui les relient', () => {
    const flow = leaveRequestFlow();
    const [next, ids] = duplicateNodes(flow, selectionOf(flow, ['decision', 'manager', 'accord']));
    expect(ids).toHaveLength(3);
    expect(next.nodes).toHaveLength(flow.nodes.length + 3);
    // e4 (décision → validation) et e6 (validation → confirmation) ; pas e5 (vers le refus).
    expect(next.edges).toHaveLength(flow.edges.length + 2);
    const copy = next.nodes.find((n) => n.id === ids[0])!;
    expect([copy.x, copy.y]).toEqual([
      byId(flow, 'decision').x + 32,
      byId(flow, 'decision').y + 32,
    ]);
  });

  it('côtés face à face', () => {
    expect(facingSides(box(0, 0), box(300, 10))).toEqual({
      sourceSide: 'right',
      targetSide: 'left',
    });
    expect(facingSides(box(0, 300), box(10, 0))).toEqual({
      sourceSide: 'top',
      targetSide: 'bottom',
    });
  });

  it('Tab : de haut en bas, puis de gauche à droite, en boucle', () => {
    const flow = leaveRequestFlow();
    expect(nextNode(flow, null)).toBe('debut');
    expect(nextNode(flow, 'debut')).toBe('base');
    expect(nextNode(flow, 'debut', true)).toBe('accord');
    expect(nextNode(emptyDiagram(), null)).toBeNull();
  });
});

describe('annuler et rétablir', () => {
  it('garde la vue du moment et vide le futur après une nouvelle modification', () => {
    const a = emptyDiagram();
    const b = { ...a, nodes: leaveRequestFlow().nodes };
    let history: History = record({ past: [], future: [] }, a);
    const moved = { ...b, viewport: { x: 10, y: 10, zoom: 2 } };
    const [h1, back] = undo(history, moved)!;
    expect(back.nodes).toEqual([]);
    expect(back.viewport).toEqual(moved.viewport);
    const [h2, again] = redo(h1, back)!;
    expect(again.nodes).toEqual(b.nodes);
    expect(undo({ past: [], future: [] }, a)).toBeNull();
    history = record(h2, again);
    expect(history.future).toEqual([]);
  });
});
