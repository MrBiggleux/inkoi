// Papiers à la taille de la page (ADR 0022 §6, lot 4) : un papier se dessine pour la page qui le
// porte, à 707 unités de haut (un A4 en paysage) comme aux deux bornes, et rien n'en dépasse.
// Sur un A4 en portrait, aucun papier ne change d'un caractère : relevé pris sur `main` avant le
// lot (`test-fixtures/papers.before.json`, une empreinte par papier et par teinte).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { PaperStyle } from '@/lib/types';
import { MAX_PAGE_HEIGHT, MIN_PAGE_HEIGHT, pageSize } from './pageSize';
import { PAPER_COLORS, PAPERS, paperSvg } from './paper';
import before from './test-fixtures/papers.before.json';

const LANDSCAPE = pageSize({ size: { width: 841.89, height: 595.28 } });
const HEIGHTS = [MIN_PAGE_HEIGHT, LANDSCAPE.height, 1000, MAX_PAGE_HEIGHT];
const at = (style: PaperStyle, height: number) => paperSvg(style, 'cream', { width: 1000, height });

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Nombres d'une suite d'arguments de chemin (« 12.5 -3 .1 »). */
const numbers = (args: string) => (args.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number);

/**
 * Boîte de tout ce qu'un papier dessine, hors du fond : chemins (commandes M, L, H, V et leurs
 * formes relatives, Z), rectangles et textes. Les papiers n'écrivent que cela (`paper.ts` : des
 * chemins explicites, pas de `<pattern>`) ; une autre commande fait tomber l'essai plutôt que
 * d'être ignorée.
 */
function drawnBox(svg: string): Box {
  const box: Box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  const see = (x: number, y: number) => {
    box.left = Math.min(box.left, x);
    box.right = Math.max(box.right, x);
    box.top = Math.min(box.top, y);
    box.bottom = Math.max(box.bottom, y);
  };
  // Le fond : le premier rectangle, qui couvre la page.
  const body = svg.replace(/<rect x="0" y="0"[^>]*\/>/, '');
  for (const [, d] of body.matchAll(/<path d="([^"]+)"/g)) {
    let x = 0;
    let y = 0;
    let start = { x: 0, y: 0 };
    for (const [, command, args] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
      const v = numbers(args);
      switch (command) {
        case 'M':
        case 'L':
          for (let i = 0; i + 1 < v.length; i += 2) see((x = v[i]), (y = v[i + 1]));
          if (command === 'M') start = { x, y };
          break;
        case 'm':
        case 'l':
          for (let i = 0; i + 1 < v.length; i += 2) see((x += v[i]), (y += v[i + 1]));
          if (command === 'm') start = { x, y };
          break;
        case 'H':
          for (const n of v) see((x = n), y);
          break;
        case 'h':
          for (const n of v) see((x += n), y);
          break;
        case 'V':
          for (const n of v) see(x, (y = n));
          break;
        case 'v':
          for (const n of v) see(x, (y += n));
          break;
        case 'z':
        case 'Z':
          ({ x, y } = start);
          break;
        default:
          throw new Error(`commande de chemin inconnue de l'essai : ${command}`);
      }
    }
  }
  const attr = (tag: string, name: string) =>
    Number(new RegExp(` ${name}="([^"]+)"`).exec(tag)![1]);
  for (const [tag] of body.matchAll(/<rect [^>]*\/>/g)) {
    see(attr(tag, 'x'), attr(tag, 'y'));
    see(attr(tag, 'x') + attr(tag, 'width'), attr(tag, 'y') + attr(tag, 'height'));
  }
  for (const [tag] of body.matchAll(/<text [^>]*>/g)) see(attr(tag, 'x'), attr(tag, 'y'));
  return box;
}

/** Hauts des cadres d'un storyboard, de haut en bas : deux cadres par rangée. */
const frameTops = (svg: string) =>
  [...svg.matchAll(/<rect x="[^"]+" y="([^"]+)" width="[^"]+" height="[^"]+" rx="10"/g)].map(
    ([, y]) => Number(y),
  );

describe('papiers d’une page A4 : inchangés par le lot 4', () => {
  it('le relevé couvre chaque papier et chaque teinte, pris sur main', () => {
    expect(before.commit).toBe('7ebb19d');
    expect(Object.keys(before).length - 1).toBe(PAPERS.length * PAPER_COLORS.length);
  });

  it('chaque papier sort au caractère près, storyboard compris', () => {
    const recorded = before as Record<string, string>;
    for (const paper of PAPERS)
      for (const color of PAPER_COLORS) {
        const hash = createHash('sha256').update(paperSvg(paper.id, color.id)).digest('hex');
        expect(hash, `${paper.id}/${color.id}`).toBe(recorded[`${paper.id}/${color.id}`]);
        // La taille d'un A4 donnée par `pageSize` (ce que font la page et sa miniature) rend
        // le même papier que l'absence de taille.
        expect(paperSvg(paper.id, color.id, pageSize(null))).toBe(paperSvg(paper.id, color.id));
      }
  });
});

describe('papiers à la taille de la page (ADR 0022 §6)', () => {
  it('rien ne dépasse de la page, à 707 unités de haut comme aux deux bornes', () => {
    for (const paper of PAPERS)
      for (const height of HEIGHTS) {
        const svg = at(paper.id, height);
        expect(svg).toContain(`viewBox="0 0 1000 ${height}"`);
        expect(svg).not.toMatch(/NaN|Infinity/);
        if (paper.id === 'blank') continue;
        const box = drawnBox(svg);
        const where = `${paper.id} à ${height}`;
        expect(box.left, where).toBeGreaterThanOrEqual(0);
        expect(box.top, where).toBeGreaterThanOrEqual(0);
        expect(box.right, where).toBeLessThanOrEqual(1000);
        // Un centième de jeu : les coordonnées sont écrites à deux décimales.
        expect(box.bottom, where).toBeLessThanOrEqual(height + 0.01);
      }
  });

  it('l’essai voit un motif qui dépasse : les trois rangées d’avant, sur une page en paysage', () => {
    // Ce que le storyboard dessinait avant le lot sur une page de 707 unités : sa dernière
    // rangée descendait à 1 172, bien sous la page.
    const overflowing =
      '<svg><rect x="0" y="0" width="1000" height="707.1"/>' +
      '<g><rect x="56" y="864.9" width="426" height="239.63" rx="10" fill="none"/></g>' +
      '<path d="M56 1138.53H482M56 1172.53H482"/></svg>';
    expect(drawnBox(overflowing).bottom).toBeCloseTo(1172.53);
    expect(drawnBox('<svg><path d="M10 10h5m20 0h.1v700z"/></svg>')).toEqual({
      left: 10,
      top: 10,
      right: 35.1,
      bottom: 710,
    });
    expect(() => drawnBox('<svg><path d="M0 0C1 2 3 4 5 6"/></svg>')).toThrow(/inconnue/);
  });

  it('lignes, quadrillages et points gardent leur pas en unités', () => {
    // Écart entre deux lignes horizontales qui se suivent, quel que soit la hauteur de la page.
    const pitch = (style: PaperStyle, height: number) => {
      const ys = [...at(style, height).matchAll(/M0 ([\d.]+)H1000/g)].map(([, y]) => Number(y));
      return Math.round((ys[1] - ys[0]) * 100) / 100;
    };
    for (const height of HEIGHTS) {
      expect(pitch('lined', height)).toBe(34);
      expect(pitch('linedWide', height)).toBe(46);
      expect(pitch('grid', height)).toBe(40);
      expect(pitch('gridSmall', height)).toBe(20);
      // Points : une rangée tous les 30, écrite par un déplacement relatif d'une colonne.
      expect(at('dots', height)).toContain('m29.9 0h.1');
    }
    // Une page moitié moins haute porte moitié moins de lignes, pas des lignes resserrées.
    const lines = (height: number) => (at('lined', height).match(/H1000/g) ?? []).length;
    expect(lines(1414)).toBe(37);
    expect(lines(LANDSCAPE.height)).toBe(16);
    expect(lines(MIN_PAGE_HEIGHT)).toBe(6);
  });

  it('storyboard : autant de rangées que la page en contient, centrées sous l’en-tête', () => {
    const rows = (height: number) => new Set(frameTops(at('storyboard', height))).size;
    expect(rows(1414)).toBe(3);
    expect(rows(LANDSCAPE.height)).toBe(1);
    expect(rows(MAX_PAGE_HEIGHT)).toBe(7);
    // Trop basse pour un cadre et sa légende : il reste l'en-tête, rien d'autre.
    expect(rows(MIN_PAGE_HEIGHT)).toBe(0);
    expect(at('storyboard', MIN_PAGE_HEIGHT)).not.toContain('<g ');
    expect(drawnBox(at('storyboard', MIN_PAGE_HEIGHT))).toMatchObject({ top: 120, bottom: 120 });
    // À la hauteur près où une rangée de plus tient : 1 de 488 à 859, 2 à partir de 860.
    expect([487, 488, 859, 860].map(rows)).toEqual([0, 1, 1, 2]);
    // Centrées : autant de place au-dessus de la première rangée (sous l'en-tête, à 120) que
    // sous la dernière légende (au-dessus de la marge basse, à 60 du bas).
    for (const height of [LANDSCAPE.height, 1414, 2000, MAX_PAGE_HEIGHT]) {
      const svg = at('storyboard', height);
      const tops = frameTops(svg);
      const captions = [...svg.matchAll(/M56 ([\d.]+)H/g)].map(([, y]) => Number(y));
      const above = tops[0] - 120;
      const below = height - 60 - Math.max(...captions);
      expect(Math.abs(above - below), `à ${height}`).toBeLessThan(0.02);
      expect(above).toBeGreaterThanOrEqual(0);
    }
  });

  it('cornell : le résumé reste sous les notes, même sur la page la plus basse', () => {
    const zones = (height: number) => {
      // Les deux traits forts horizontaux : sous l'en-tête, au-dessus du résumé.
      const strong = /<path d="M0 ([\d.]+)H1000M0 ([\d.]+)H1000M280/.exec(at('cornell', height))!;
      return { header: Number(strong[1]), summary: Number(strong[2]) };
    };
    // 260 unités de résumé tant que les notes gardent au moins autant de place.
    expect(zones(1414)).toEqual({ header: 120, summary: 1154 });
    expect(zones(LANDSCAPE.height)).toEqual({ header: 120, summary: 447.1 });
    expect(zones(MIN_PAGE_HEIGHT)).toEqual({ header: 120, summary: 237 });
    for (const height of HEIGHTS) expect(zones(height).summary).toBeGreaterThan(120);
  });

  it('portées et hexagones suivent la hauteur, comme avant le lot', () => {
    const staves = (height: number) => (at('music', height).match(/H930/g) ?? []).length / 5;
    expect(staves(1414)).toBe(12);
    expect(staves(LANDSCAPE.height)).toBe(5);
    expect(staves(MIN_PAGE_HEIGHT)).toBe(2);
    const cells = (height: number) => (at('hexagon', height).match(/z/g) ?? []).length;
    expect(cells(LANDSCAPE.height)).toBeLessThan(cells(1414) / 2 + 30);
    expect(cells(LANDSCAPE.height)).toBeGreaterThan(100);
  });
});
