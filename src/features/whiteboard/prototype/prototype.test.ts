import { describe, expect, it } from 'vitest';
import { readDiagram } from '@/features/diagram/ops';
import { readInk } from '@/features/diagram/board';
import { REFERENCE_COUNTS, referenceBoard, REGION_COLS, REGION_ROWS } from './referenceBoard';
import {
  addStroke,
  boxesIn,
  boxRect,
  fitRect,
  indexBoard,
  intersects,
  levelFor,
  REGION,
  strokeRect,
  strokesIn,
  tilesFor,
  tileWorld,
  viewRect,
  zoomAt,
} from './spatial';
import { toDiagram } from './toDiagram';

// Le tableau complet (20 000 tracés) se fabrique en une fraction de seconde : il sert tel quel.
const board = referenceBoard();
const index = indexBoard(board);

describe('tableau de référence (ADR 0023 § 6)', () => {
  it('a les nombres de l’ADR', () => {
    const count = (kind: string) => board.boxes.filter((b) => b.kind === kind).length;
    expect(count('note')).toBe(REFERENCE_COUNTS.notes);
    expect(count('shape')).toBe(REFERENCE_COUNTS.shapes);
    expect(count('text')).toBe(REFERENCE_COUNTS.texts);
    expect(count('image')).toBe(REFERENCE_COUNTS.images);
    expect(count('frame')).toBe(REFERENCE_COUNTS.frames);
    expect(board.connectors).toHaveLength(REFERENCE_COUNTS.connectors);
    expect(board.boxes.length + board.connectors.length).toBe(2000);
    expect(board.strokes).toHaveLength(REFERENCE_COUNTS.strokes);
  });

  it('est le même d’une fois à l’autre (graine fixe)', () => {
    const again = referenceBoard();
    expect(again.strokes[12_345]).toEqual(board.strokes[12_345]);
    expect(again.boxes[1_234]).toEqual(board.boxes[1_234]);
    expect(referenceBoard(1).strokes[0]).not.toEqual(board.strokes[0]);
  });

  it('se range sur environ 300 régions', () => {
    expect(index.regions.length).toBeGreaterThanOrEqual(290);
    expect(index.regions.length).toBeLessThanOrEqual(REGION_COLS * REGION_ROWS + 30);
    const strokes = index.regions.reduce((n, r) => n + r.strokes.length, 0);
    expect(strokes).toBe(board.strokes.length);
    expect(index.frames).toHaveLength(REFERENCE_COUNTS.frames);
  });

  it('relie chaque connecteur à deux objets du tableau', () => {
    const ids = new Set(board.boxes.map((b) => b.id));
    for (const c of board.connectors) expect(ids.has(c.from) && ids.has(c.to)).toBe(true);
  });
});

describe('régions et tuiles', () => {
  const rect = { x0: -3000, y0: -2000, x1: 1500, y1: 900 };

  it('trouve par les régions les mêmes tracés qu’un parcours complet', () => {
    const all = board.strokes
      .map((s, i) => [s, i] as const)
      .filter(([s]) => intersects(strokeRect(s), rect))
      .map(([, i]) => i);
    expect(strokesIn(index, rect)).toEqual(all);
  });

  it('trouve les boîtes, cadres compris, dans l’ordre d’empilement', () => {
    const all = board.boxes
      .map((b, i) => [b, i] as const)
      .filter(([b]) => intersects(boxRect(b), rect))
      .map(([, i]) => i);
    expect(boxesIn(index, board, rect)).toEqual(all);
  });

  it('range un tracé ajouté dans la région de son centre', () => {
    const copy = { ...board, strokes: [...board.strokes] };
    const stroke = {
      id: 'x',
      tool: 'pen' as const,
      color: 'currentColor',
      size: 4,
      points: [
        { x: 10 * REGION + 5, y: 10 * REGION + 5, p: 0.5 },
        { x: 10 * REGION + 50, y: 10 * REGION + 9, p: 0.5 },
      ],
    };
    const next = addStroke(index, copy, stroke);
    const region = next.regions.find((r) => r.rx === 10 && r.ry === 10);
    expect(region?.strokes).toEqual([copy.strokes.length - 1]);
    expect(next.bounds!.x1).toBeGreaterThanOrEqual(10 * REGION + 52);
    expect(index.regions.some((r) => r.rx === 10 && r.ry === 10)).toBe(false);
  });

  it('choisit le palier au-dessus du zoom, borné', () => {
    expect(levelFor(1)).toBe(0);
    expect(levelFor(0.6)).toBe(0);
    expect(levelFor(0.5)).toBe(-1);
    expect(levelFor(3)).toBe(2);
    expect(levelFor(0.001)).toBe(-6);
    expect(levelFor(100)).toBe(3);
    expect(tileWorld(-2)).toBe(1024);
  });

  it('couvre la vue de tuiles', () => {
    const view = { tx: 640, ty: 400, zoom: 1 };
    const tiles = tilesFor(viewRect(view, 1280, 800), 0);
    expect(tiles).toHaveLength(6 * 4);
  });

  it('zoome sous le pointeur sans déplacer le point visé', () => {
    const view = { tx: 100, ty: -40, zoom: 0.7 };
    const next = zoomAt(view, 300, 200, 2.1);
    const world = { x: (300 - view.tx) / view.zoom, y: (200 - view.ty) / view.zoom };
    expect(world.x * next.zoom + next.tx).toBeCloseTo(300);
    expect(world.y * next.zoom + next.ty).toBeCloseTo(200);
  });

  it('montre tout le tableau à « tout afficher »', () => {
    const view = fitRect(index.bounds!, 1280, 800, 0.02, 8);
    const seen = viewRect(view, 1280, 800);
    expect(seen.x0).toBeLessThanOrEqual(index.bounds!.x0);
    expect(seen.x1).toBeGreaterThanOrEqual(index.bounds!.x1);
    expect(seen.y0).toBeLessThanOrEqual(index.bounds!.y0);
    expect(seen.y1).toBeGreaterThanOrEqual(index.bounds!.y1);
    // À 5 %, le plus petit zoom proposé par l'ADR, le tableau ne tient pas dans 1 280 × 800.
    expect(view.zoom).toBeLessThan(0.05);
  });
});

describe('le même tableau au mode `board`', () => {
  it('donne un diagramme lisible, au même repère', () => {
    const diagram = toDiagram(board, { tx: 640, ty: 400, zoom: 1 });
    const read = readDiagram(diagram);
    expect(read.ok).toBe(true);
    expect(diagram.mode).toBe('board');
    expect(diagram.nodes).toHaveLength(board.boxes.length);
    expect(diagram.edges).toHaveLength(board.connectors.length);
    expect(readInk(diagram.ink)).toHaveLength(board.strokes.length);
    expect(diagram.nodes[0]).toMatchObject({ x: board.boxes[0].x, y: board.boxes[0].y });
    expect(diagram.viewport).toEqual({ x: 640, y: 400, zoom: 1 });
  });
});
