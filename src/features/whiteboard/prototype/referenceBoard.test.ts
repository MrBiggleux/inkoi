import { describe, expect, it } from 'vitest';
import { readDiagram } from '@/features/diagram/ops';
import { readInk } from '@/features/diagram/board';
import { lightWhiteboard, whiteboardRegions } from '@/lib/backend/demoWhiteboard';
import type { WhiteboardRegionSummary } from '@/lib/types';
import { boardBounds, fitRect, viewRect } from '../geometry';
import { readItems } from '../model';
import {
  REFERENCE_COUNTS,
  referenceBoard,
  referenceContent,
  referenceDecorations,
  referenceRich,
  REGION_COLS,
  REGION_ROWS,
} from './referenceBoard';
import { toDiagram } from './toDiagram';

// Le tableau complet (20 000 tracés) se fabrique en une fraction de seconde : il sert tel quel.
const board = referenceBoard();
const content = referenceContent(board);
const light = lightWhiteboard(content) as { items: unknown[]; regions: WhiteboardRegionSummary[] };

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

  it('relie chaque connecteur à deux objets du tableau', () => {
    const ids = new Set(board.boxes.map((b) => b.id));
    for (const c of board.connectors) expect(ids.has(c.from) && ids.has(c.to)).toBe(true);
  });
});

describe('le tableau de référence dans une page Tableau blanc', () => {
  it('porte tous ses objets et tous ses tracés, lisibles par la vue', () => {
    expect(content.items).toHaveLength(2000 + REFERENCE_COUNTS.strokes);
    const read = readItems(content.items);
    expect(read.strokes).toHaveLength(REFERENCE_COUNTS.strokes);
    expect(read.strokes.every((stroke) => stroke.intact)).toBe(true);
    expect(read.connectors).toHaveLength(REFERENCE_COUNTS.connectors);
    // Tous les objets ont une boîte : aucun n'est écarté, aucun n'est lu comme un inconnu.
    expect(read.objects).toHaveLength(2000 - REFERENCE_COUNTS.connectors);
    expect(read.objects.some((object) => object.kind === 'unknown')).toBe(false);
    // Celles que le banc peut y ajouter se lisent aussi, sous des identifiants à elles.
    const decorations = readItems(referenceDecorations(200)).objects;
    expect(decorations).toHaveLength(200);
    expect(decorations.every((object) => object.kind === 'decoration')).toBe(true);
    expect(read.objects.some(({ id }) => id === decorations[0].id)).toBe(false);
    // Mis en forme par le banc, tout texte se lit comme tel, et reste le même texte en clair.
    const rich = readItems(referenceRich(content.items)).objects;
    expect(rich.map((object) => object.text)).toEqual(read.objects.map((object) => object.text));
    const written = rich.filter((object) => object.kind !== 'frame' && object.text);
    expect(written.length).toBeGreaterThan(1000);
    expect(written.every((object) => object.rich)).toBe(true);
    // Une image se place par son centre : sa boîte lue est celle du tableau de référence.
    const image = board.boxes.find((b) => b.kind === 'image')!;
    expect(read.objects.find((o) => o.id === image.id)).toMatchObject({
      x: image.x,
      y: image.y,
      width: image.width,
      height: image.height,
    });
  });

  it('se range sur environ 300 régions, cadres et connecteurs dans l’enveloppe', () => {
    expect(light.regions.length).toBeGreaterThanOrEqual(290);
    expect(light.regions.length).toBeLessThanOrEqual(REGION_COLS * REGION_ROWS + 30);
    expect(light.items).toHaveLength(REFERENCE_COUNTS.frames + REFERENCE_COUNTS.connectors);
    const inRegions = light.regions.reduce((n, region) => n + region.count, 0);
    expect(inRegions + light.items.length).toBe(content.items.length);
    // Une région se lit seule, avec ses tracés et ses objets.
    const [first] = light.regions;
    const [read] = whiteboardRegions(content, [first]);
    expect(read.items).toHaveLength(first.count);
  });

  it('tient dans 1 280 × 800 à « tout afficher », sous 5 %', () => {
    const frames = readItems(light.items).objects.map((o) => ({
      x0: o.x,
      y0: o.y,
      x1: o.x + o.width,
      y1: o.y + (o.height ?? 0),
    }));
    const bounds = boardBounds(light.regions, frames)!;
    const view = fitRect(bounds, 1280, 800);
    const seen = viewRect(view, 1280, 800);
    expect(seen.x0).toBeLessThanOrEqual(bounds.x0);
    expect(seen.x1).toBeGreaterThanOrEqual(bounds.x1);
    expect(seen.y0).toBeLessThanOrEqual(bounds.y0);
    expect(seen.y1).toBeGreaterThanOrEqual(bounds.y1);
    // À 5 %, le plus petit zoom d'abord proposé par l'ADR, le tableau ne tenait pas : d'où 2 %.
    expect(view.zoom).toBeLessThan(0.05);
    expect(view.zoom).toBeGreaterThanOrEqual(0.02);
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
