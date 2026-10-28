import { describe, expect, it } from 'vitest';
import type { PaperColor, PaperStyle } from '@/lib/types';
import { PAPER_CATEGORIES, PAPER_COLORS, PAPERS, paletteOf, paperDataUri, paperSvg } from './paper';

const STYLES: PaperStyle[] = [
  'blank',
  'lined',
  'linedWide',
  'college',
  'grid',
  'gridSmall',
  'dots',
  'graph',
  'isometric',
  'hexagon',
  'music',
  'tablature',
  'tasks',
  'cornell',
  'storyboard',
  'calligraphy',
];
const COLORS: PaperColor[] = ['white', 'cream', 'gray', 'dark'];

/** Nombre de segments horizontaux du premier chemin (les lignes de portée). */
function firstPathSegments(svg: string): number {
  const d = /<path d="([^"]+)"/.exec(svg)?.[1] ?? '';
  return (d.match(/H/g) ?? []).length;
}

describe('catalogue', () => {
  it('couvre chaque style exactement une fois', () => {
    const ids = PAPERS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual([...STYLES].sort());
  });

  it("n'utilise que des catégories déclarées", () => {
    const categories = new Set(PAPER_CATEGORIES.map((c) => c.id));
    for (const paper of PAPERS) expect(categories.has(paper.category)).toBe(true);
  });

  it('propose chaque couleur de papier', () => {
    expect(PAPER_COLORS.map((c) => c.id)).toEqual(COLORS);
  });

  it('utilise le crème par défaut', () => {
    expect(paletteOf(undefined)).toBe(PAPER_COLORS.find((c) => c.id === 'cream')?.palette);
  });
});

describe('paperSvg', () => {
  it('produit un SVG avec le bon fond et la bonne viewBox', () => {
    for (const style of STYLES) {
      for (const color of COLORS) {
        const svg = paperSvg(style, color);
        expect(svg.startsWith('<svg')).toBe(true);
        expect(svg).toContain('viewBox="0 0 1000 1414"');
        expect(svg).toContain(`fill="${paletteOf(color).background}"`);
        expect(svg.endsWith('</svg>')).toBe(true);
      }
    }
  });

  it('respecte une taille personnalisée', () => {
    expect(paperSvg('lined', 'white', { width: 800, height: 600 })).toContain(
      'viewBox="0 0 800 600"',
    );
  });

  it('reste sous 60 Ko pour chaque style', () => {
    for (const style of STYLES) expect(paperSvg(style, 'dark').length).toBeLessThan(60 * 1024);
  });

  it('dessine des portées de 5 lignes pour la partition', () => {
    const count = firstPathSegments(paperSvg('music'));
    expect(count).toBeGreaterThanOrEqual(50);
    expect(count % 5).toBe(0);
  });

  it('dessine des portées de 6 lignes avec « TAB » pour la tablature', () => {
    const svg = paperSvg('tablature');
    const count = firstPathSegments(svg);
    expect(count).toBeGreaterThanOrEqual(36);
    expect(count % 6).toBe(0);
    expect(svg).toContain('>T</text>');
  });

  it('ne produit aucune valeur numérique invalide', () => {
    for (const style of STYLES) expect(paperSvg(style)).not.toMatch(/NaN|Infinity/);
  });
});

describe('paperDataUri', () => {
  it('encode le SVG en URI de données', () => {
    const uri = paperDataUri('grid', 'gray');
    expect(uri.startsWith('data:image/svg+xml')).toBe(true);
    expect(decodeURIComponent(uri.slice(uri.indexOf(',') + 1))).toBe(paperSvg('grid', 'gray'));
  });
});
