import { describe, expect, it } from 'vitest';
import type { InkStroke } from '@/lib/types';
import { outlineToSvgPath, paintOrder, strokeHit, strokeOutline } from './strokes';

const line: InkStroke = {
  id: 's1',
  tool: 'pen',
  color: '#000',
  size: 4,
  points: [
    { x: 0, y: 0, p: 0.5 },
    { x: 100, y: 0, p: 0.5 },
  ],
};

describe('strokeHit', () => {
  it('détecte un contact sur le segment', () => {
    expect(strokeHit(line, { x: 50, y: 5, p: 0.5 }, 4)).toBe(true);
  });

  it('ignore un point éloigné', () => {
    expect(strokeHit(line, { x: 50, y: 30, p: 0.5 }, 4)).toBe(false);
  });
});

describe('rendu', () => {
  it('produit un chemin SVG fermé', () => {
    const path = outlineToSvgPath(strokeOutline(line));
    expect(path.startsWith('M')).toBe(true);
    expect(path.endsWith('Z')).toBe(true);
  });
});

describe('ordre de peinture', () => {
  it('passe le surligneur sous l’encre, sans copier une liste sans surligneur', () => {
    const pen = { id: 'p', tool: 'pen' as const };
    const marker = { id: 'h', tool: 'highlighter' as const };
    expect(paintOrder([pen, marker, pen]).map((s) => s.id)).toEqual(['h', 'p', 'p']);
    const plain = [pen, pen];
    expect(paintOrder(plain)).toBe(plain);
  });
});
