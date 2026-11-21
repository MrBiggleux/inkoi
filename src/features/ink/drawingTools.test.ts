import { describe, expect, it } from 'vitest';
import { PAPER_PALETTES } from '@/features/theme/contentColors';
import type { InkStroke } from '@/lib/types';
import {
  arrowNudge,
  drawingNodeSvg,
  heightFor,
  PAPER_STEP,
  paperMarks,
  paperSvg,
  readPaper,
} from './drawingTools';

const stroke = (points: [number, number][], size = 6): InkStroke => ({
  id: 's',
  tool: 'pen',
  color: 'currentColor',
  size,
  points: points.map(([x, y]) => ({ x, y, p: 0.5 })),
});

describe('bloc dessin (#10)', () => {
  it('papier : un papier inconnu redevient uni', () => {
    expect(readPaper('grid')).toBe('grid');
    expect(readPaper('music')).toBe('blank');
    expect(readPaper(undefined)).toBe('blank');
  });

  it('papier : motifs sur toute la hauteur', () => {
    expect(paperMarks('blank', 400)).toEqual({ lines: [], dots: [] });
    const lined = paperMarks('lined', 400);
    expect(lined.dots).toEqual([]);
    expect(lined.lines).toHaveLength(Math.floor((400 - 1) / PAPER_STEP));
    expect(lined.lines.every(([x1, , x2]) => x1 === 0 && x2 === 1000)).toBe(true);
    const grid = paperMarks('grid', 400);
    // Lignes horizontales puis verticales, toutes dans le dessin.
    expect(grid.lines.length).toBe(lined.lines.length + Math.floor((1000 - 1) / PAPER_STEP));
    expect(grid.lines.every(([, y1, , y2]) => y1 <= 400 && y2 <= 400)).toBe(true);
    const dots = paperMarks('dots', 120);
    expect(dots.lines).toEqual([]);
    expect(dots.dots).toHaveLength(2 * Math.floor((1000 - 1) / PAPER_STEP));
  });

  it('papier : exporté aux couleurs du papier blanc des carnets', () => {
    expect(paperSvg('blank', 400)).toBe('');
    expect(paperSvg('grid', 200)).toContain(`stroke="${PAPER_PALETTES.white.line}"`);
    expect(paperSvg('dots', 200)).toContain('<circle');
  });

  it('export : le papier passe sous les tracés ; un dessin vide ne donne rien', () => {
    expect(drawingNodeSvg({ strokes: [], height: 200 })).toBeNull();
    const svg = drawingNodeSvg({
      strokes: [
        stroke([
          [10, 10],
          [200, 120],
        ]),
      ],
      height: 200,
      paper: 'lined',
    })!;
    expect(svg.indexOf('stroke=')).toBeLessThan(svg.indexOf('fill="#'));
    expect(svg).toContain('viewBox="0 0 1000 200"');
  });

  it('clavier : flèches pour déplacer la sélection, Maj pour aller plus loin', () => {
    expect(arrowNudge('ArrowLeft', false)).toEqual({ dx: -10, dy: 0 });
    expect(arrowNudge('ArrowDown', true)).toEqual({ dx: 0, dy: 50 });
    expect(arrowNudge('Enter', false)).toBeNull();
  });

  it('un tracé déplacé vers le bas agrandit le dessin, sans dépasser la limite', () => {
    const low = [
      stroke([
        [10, 10],
        [20, 500],
      ]),
    ];
    expect(heightFor(low, 360, 1600)).toBe(500 + 6 + 16);
    expect(heightFor(low, 800, 1600)).toBe(800);
    expect(heightFor(low, 360, 400)).toBe(400);
  });
});
