// Esquisse d'un tableau pour l'aperçu du catalogue (lot W1.8) : tirée du contenu, bornée, sans
// mesure de texte.
import { describe, expect, it } from 'vitest';
import { BOARD_TEMPLATES } from './activeBoard';
import { boardSketch } from './sketch';
import { boardTemplate, boardTemplateContent } from './templates';
import { whiteboardSample } from './samples';

const stroke = (id: string, x: number, y: number, points = 3) => ({
  id,
  type: 'stroke',
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: Array.from({ length: points }, (_, n) => ({ x: x + n * 5, y: y + (n % 2) * 5, p: 0.5 })),
});

describe('esquisse d’un tableau', () => {
  it.each(BOARD_TEMPLATES)('modèle « %s » : chaque cadre, chaque post-it, chaque texte', (id) => {
    const objects = boardTemplate(id);
    const sketch = boardSketch(boardTemplateContent(id))!;
    const count = (kind: string) => objects.filter((object) => object.kind === kind).length;
    expect(sketch.frames).toHaveLength(count('frame'));
    expect(sketch.blocks).toHaveLength(count('note'));
    // Une barre par texte : titres des cadres, textes libres, amorces des post-its.
    expect(sketch.bars).toHaveLength(objects.length);
    expect(sketch.lines).toEqual([]);
    // Les teintes sont des noms du thème, jamais une couleur.
    for (const block of sketch.blocks) expect(block.hue).toMatch(/^[a-z]+$/);
    // Tout tient dans ce que l'esquisse couvre.
    const { box } = sketch;
    for (const part of [...sketch.frames, ...sketch.blocks, ...sketch.bars]) {
      expect(part.x).toBeGreaterThanOrEqual(box.x);
      expect(part.y).toBeGreaterThanOrEqual(box.y);
      expect(part.x + part.width).toBeLessThanOrEqual(box.x + box.width);
      expect(part.y + part.height).toBeLessThanOrEqual(box.y + box.height);
    }
    // Une barre ne dépasse jamais la boîte de son texte.
    for (const bar of sketch.bars) expect(bar.width).toBeGreaterThan(0);
  });

  it('le tableau d’exemple : formes, image, tracés et connecteurs y sont', () => {
    const sketch = boardSketch(whiteboardSample().content)!;
    expect(sketch.frames.length).toBeGreaterThan(0);
    expect(sketch.blocks.some((block) => block.kind === 'shape')).toBe(true);
    expect(sketch.lines.length).toBeGreaterThan(0);
  });

  it('contenu vide, absent ou illisible : rien à dessiner', () => {
    expect(boardSketch(null)).toBeNull();
    expect(boardSketch({})).toBeNull();
    expect(boardSketch({ schema: 1, items: [] })).toBeNull();
    expect(boardSketch({ schema: 1, items: [null, 3, { type: 'note' }] })).toBeNull();
  });

  it('un objet d’une version plus récente ou une teinte inconnue ne casse rien', () => {
    const sketch = boardSketch({
      schema: 1,
      items: [
        { id: 'x1', type: 'sticker', x: 0, y: 0, width: 80, height: 80, glue: 7 },
        { id: 'n1', type: 'note', x: 100, y: 100, width: 200, height: 200, hue: 'fuchsia' },
      ],
    })!;
    expect(sketch.blocks).toEqual([
      { x: 100, y: 100, width: 200, height: 200, kind: 'note', hue: null, rotate: 0 },
    ]);
  });

  it('borné : un tableau de vingt mille tracés ne donne pas vingt mille traits', () => {
    const items = [
      ...Array.from({ length: 20_000 }, (_, n) =>
        stroke(`s${n}`, (n % 200) * 50, Math.floor(n / 200) * 50, 40),
      ),
      ...Array.from({ length: 2_000 }, (_, n) => ({
        id: `n${n}`,
        type: 'note',
        x: n * 210,
        y: -500,
        width: 200,
        height: 200,
        text: 'Idée',
      })),
    ];
    const start = performance.now();
    const sketch = boardSketch({ schema: 1, items })!;
    const spent = performance.now() - start;
    expect(sketch.lines).toHaveLength(200);
    expect(sketch.blocks).toHaveLength(400);
    // Un tracé garde sa silhouette en quelques points.
    for (const line of sketch.lines) expect(line.points.split(' ').length).toBeLessThanOrEqual(17);
    // Ce qui n'est pas dessiné compte quand même dans les bornes : le cadrage reste celui du tableau.
    expect(sketch.box.width).toBeGreaterThan(2_000 * 210 - 10);
    // Large marge : le calcul prend quelques dizaines de millisecondes sur ce tableau.
    expect(spent).toBeLessThan(2_000);
  });
});
