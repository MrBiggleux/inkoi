import { describe, expect, it } from 'vitest';
import {
  boardStroke,
  byStack,
  objectBox,
  readBackground,
  readConnector,
  readItems,
  readObject,
  readStroke,
  readingOrder,
  strokeItem,
} from './model';

// Lecture des objets d'un tableau blanc (ADR 0023 § 3) : rien n'est perdu, un objet inconnu se
// dessine en pointillés s'il a une boîte, et un tracé repart avec tous ses champs.

const stroke = {
  id: 's1',
  type: 'stroke',
  z: 'a0',
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x: 10, y: 20, p: 0.5 },
    { x: 60, y: 30, p: 0.7, tilt: 12 },
  ],
  // Champ d'une version plus récente.
  smoothing: 'ink2',
};

describe('tracé', () => {
  it('se lit avec sa boîte, épaisseur comprise', () => {
    const read = readStroke(stroke)!;
    expect(read).toMatchObject({ id: 's1', tool: 'pen', color: 'currentColor', size: 4, z: 'a0' });
    expect(read.box).toEqual({ x0: 8, y0: 18, x1: 62, y1: 32 });
    expect(read.intact).toBe(true);
    // Le point enregistré tel quel : son champ de plus est gardé.
    expect(read.points[1]).toBe(stroke.points[1]);
  });

  it('repart au cœur avec tous ses champs, connus ou non', () => {
    const read = readStroke(stroke)!;
    expect(strokeItem(read)).toEqual(stroke);
    // Changé par un outil : seuls ses champs d'outil changent.
    const moved = boardStroke({ ...read, points: [{ x: 0, y: 0, p: 0.5 }], size: 8 }, read);
    expect(strokeItem(moved)).toEqual({
      ...stroke,
      size: 8,
      points: [{ x: 0, y: 0, p: 0.5 }],
    });
    expect(moved.z).toBe('a0');
  });

  it('un tracé neuf part sans clé d’empilement : le cœur le place', () => {
    const fresh = boardStroke({
      id: 'neuf',
      tool: 'highlighter',
      color: '#f2c94c',
      size: 9,
      points: [{ x: 1, y: 2, p: 0.5 }],
    });
    expect(strokeItem(fresh)).toEqual({
      id: 'neuf',
      type: 'stroke',
      tool: 'highlighter',
      color: '#f2c94c',
      size: 9,
      points: [{ x: 1, y: 2, p: 0.5 }],
    });
    expect('z' in strokeItem(fresh)).toBe(false);
  });

  it('un point illisible : dessiné avec les autres, jamais pris par un outil', () => {
    const broken = readStroke({
      ...stroke,
      points: [
        { x: 1, y: 2, p: 0.5 },
        { x: 'a', y: 3 },
        { x: 4, y: 5 },
      ],
    })!;
    expect(broken.points).toEqual([
      { x: 1, y: 2, p: 0.5 },
      { x: 4, y: 5, p: 0.5 },
    ]);
    expect(broken.intact).toBe(false);
    expect(readStroke({ ...stroke, tool: 'brush' })).toMatchObject({ tool: 'pen', intact: false });
    expect(readStroke({ ...stroke, size: -1 })).toMatchObject({ size: 3, intact: false });
  });

  it('sans point lisible, ou sans identifiant : pas un tracé à dessiner', () => {
    expect(readStroke({ ...stroke, points: [] })).toBeNull();
    expect(readStroke({ ...stroke, points: 'x' })).toBeNull();
    expect(readStroke({ ...stroke, id: '' })).toBeNull();
    expect(readStroke({ ...stroke, type: 'note' })).toBeNull();
    expect(readStroke(null)).toBeNull();
  });
});

describe('objets', () => {
  it('lit post-it, forme, texte et cadre par leur coin haut gauche', () => {
    const note = readObject({
      id: 'n1',
      type: 'note',
      z: 'a1',
      x: 0,
      y: 0,
      width: 200,
      height: 200,
      rotate: 0,
      hue: 'yellow',
      text: 'Idée',
      fontSize: 20,
      bold: true,
    })!;
    expect(note).toMatchObject({ kind: 'note', hue: 'yellow', text: 'Idée', bold: true });
    expect(objectBox(note)).toEqual({ x0: 0, y0: 0, x1: 200, y1: 200 });
    const frame = readObject({
      id: 'c1',
      type: 'frame',
      x: -40,
      y: -40,
      width: 1600,
      height: 900,
      title: 'Atelier',
    })!;
    expect(frame).toMatchObject({ kind: 'frame', text: 'Atelier' });
    // Un texte grandit vers le bas : sa hauteur se mesure à l'affichage, une ligne pour sa boîte.
    const text = readObject({ id: 't1', type: 'text', x: 0, y: 260, width: 420, fontSize: 24 })!;
    expect(text.height).toBeNull();
    expect(objectBox(text)).toEqual({ x0: 0, y0: 260, x1: 420, y1: 260 + 24 * 1.3 });
  });

  it('place une image par son centre', () => {
    const image = readObject({
      id: 'i1',
      type: 'image',
      ref: 'a.jpg',
      x: 640,
      y: 120,
      width: 400,
      ratio: 0.75,
    })!;
    expect(image).toMatchObject({ kind: 'image', x: 440, y: -30, width: 400, height: 300 });
  });

  it('compte la rotation dans la boîte', () => {
    const turned = readObject({
      id: 'n',
      type: 'note',
      x: 0,
      y: 0,
      width: 200,
      height: 100,
      rotate: 90,
    })!;
    const box = objectBox(turned);
    expect(box.x0).toBeCloseTo(50);
    expect(box.x1).toBeCloseTo(150);
    expect(box.y0).toBeCloseTo(-50);
    expect(box.y1).toBeCloseTo(150);
  });

  it('un objet inconnu : une boîte s’il en a une, rien sinon', () => {
    const sticker = { id: 'x1', type: 'sticker', x: 5, y: 6, width: 70, height: 80, glue: true };
    const read = readObject(sticker)!;
    expect(read).toMatchObject({ kind: 'unknown', x: 5, y: 6, width: 70, height: 80 });
    // L'objet enregistré est gardé tel quel.
    expect(read.raw).toBe(sticker);
    expect(readObject({ id: 'x2', type: 'sticker', x: 5, y: 6 })).toBeNull();
    expect(readObject({ id: 'x3', type: 'sound' })).toBeNull();
    // Un type connu auquel il manque un champ se lit comme un inconnu, s'il a une boîte.
    expect(readObject({ id: 'i2', type: 'image', x: 1, y: 2, width: 3, height: 4 })).toMatchObject({
      kind: 'unknown',
    });
    expect(readObject({ id: 'n2', type: 'note', x: 1, y: 2, width: 3 })).toBeNull();
  });

  it('une teinte qui n’est pas un nom simple est ignorée (jamais du CSS)', () => {
    const tinted = { id: 'n', type: 'note', x: 0, y: 0, width: 1, height: 1 };
    expect(readObject({ ...tinted, hue: 'blue' })!.hue).toBe('blue');
    expect(readObject({ ...tinted, hue: 'red);background:url(x' })!.hue).toBeNull();
    expect(readObject({ ...tinted, hue: 4 })!.hue).toBeNull();
  });
});

describe('décoration (#701)', () => {
  const star = {
    id: 'd',
    type: 'decoration',
    decor: 'sticker',
    motif: 'star',
    tone: 'warn',
    x: 0,
    y: 0,
    width: 110,
    height: 110,
  };
  it('lue avec son motif et sa teinte ; une teinte inconnue prend l’accent, sans être réécrite', () => {
    expect(readObject(star)).toMatchObject({ kind: 'decoration', decor: 'sticker', motif: 'star' });
    const odd = readObject({ ...star, tone: 'fuchsia' })!;
    expect(odd.tone).toBe('accent');
    expect(odd.raw.tone).toBe('fuchsia');
  });
  it('d’un genre inconnu ou sans motif : un objet inconnu, que rien n’écrit', () => {
    for (const change of [
      { decor: 'gommette' },
      { decor: 'toString' },
      { motif: '' },
      { motif: 3 },
    ])
      expect(readObject({ ...star, ...change })!.kind).toBe('unknown');
  });
});

describe('connecteur', () => {
  it('garde le dernier point connu de chaque bout', () => {
    const read = readConnector({
      id: 'k1',
      type: 'connector',
      from: { item: 'n1', side: 'right', point: { x: 200, y: 100 } },
      to: { item: 'f1', point: { x: 300, y: 45 } },
      path: 'step',
      arrow: 'both',
      dashed: true,
      label: 'mène à',
    })!;
    expect(read.from).toEqual({ item: 'n1', side: 'right', point: { x: 200, y: 100 } });
    expect(read.to).toEqual({ item: 'f1', side: null, point: { x: 300, y: 45 } });
    expect(read).toMatchObject({ path: 'step', arrow: 'both', dashed: true, label: 'mène à' });
    // Valeurs inconnues : celles par défaut ; un bout sans rien : rien à tracer.
    const bare = readConnector({ id: 'k2', type: 'connector', path: 'zigzag' })!;
    expect(bare).toMatchObject({ path: 'curve', arrow: 'end' });
    expect(bare.from).toEqual({ item: null, side: null, point: null });
  });
});

describe('listes', () => {
  it('trie par clé d’empilement, puis par identifiant, et sépare les genres', () => {
    const read = readItems([
      { id: 'b', type: 'note', z: 'a1', x: 0, y: 0, width: 1, height: 1 },
      { ...stroke, id: 's2', z: 'a0' },
      { id: 'a', type: 'note', z: 'a1', x: 0, y: 0, width: 1, height: 1 },
      { id: 'k', type: 'connector', z: 'Zz' },
      { id: 'fantôme', type: 'sound' },
      'pas un objet',
    ]);
    expect(read.objects.map((o) => o.id)).toEqual(['a', 'b']);
    expect(read.strokes.map((s) => s.id)).toEqual(['s2']);
    expect(read.connectors.map((c) => c.id)).toEqual(['k']);
    // Clés comparées comme des textes : « Zz » (majuscule) avant « a0 ».
    expect(
      [
        { z: 'a0', id: 'x' },
        { z: 'Zz', id: 'y' },
      ].sort(byStack)[0].id,
    ).toBe('y');
  });

  it('ordre de lecture : cadres d’abord, puis de haut en bas et de gauche à droite', () => {
    const at = (id: string, type: string, x: number, y: number) =>
      readObject({ id, type, x, y, width: 10, height: 10 })!;
    const order = readingOrder([
      at('n-bas', 'note', 0, 500),
      // Les cadres sont plus bas que les post-its : ils passent devant quand même.
      at('c-droite', 'frame', 900, 300),
      at('n-haut-droite', 'note', 300, 10),
      at('c-gauche', 'frame', 0, 300),
      at('n-haut-gauche', 'note', 20, 10),
    ]);
    expect(order.map((o) => o.id)).toEqual([
      'c-gauche',
      'c-droite',
      'n-haut-gauche',
      'n-haut-droite',
      'n-bas',
    ]);
  });

  it('fond : une valeur inconnue s’affiche sans motif', () => {
    expect(readBackground('grid')).toBe('grid');
    expect(readBackground('hexagons')).toBe('none');
    expect(readBackground(undefined)).toBe('none');
  });
});
