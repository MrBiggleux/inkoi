import { describe, expect, it } from 'vitest';
import { shapeGeometry } from '@/features/diagram/shapes';
import { PRINT_INK, WHITEBOARD_PRINT } from '@/features/theme/contentColors';
import { FONT_STACKS } from '@/features/theme/tokens';
import {
  buildScene,
  ESTIMATE,
  inkColor,
  layBoard,
  missingImages,
  outsideFrames,
  PADDING,
  readBoard,
  sceneSize,
  wrapText,
  type FontSpec,
  type Scene,
  type SceneOp,
  type TextMeasure,
} from './scene';
import { exportBoard } from './test-fixtures/exportBoard';

/* Essais de la scène d'export (lot W1.5) : un essai par cas de la liste du lot. */

const font: FontSpec = { family: 'Inter', size: 10, weight: 400 };
/** Une lettre vaut 5 unités à la taille 10 (`ESTIMATE`) ; un émoji, une lettre. */
const measure = ESTIMATE;

const board = (items: unknown[], background = 'none') =>
  readBoard({ schema: 1, background, items });
const scene = (items: unknown[], scope: Parameters<typeof buildScene>[1] = { kind: 'board' }) =>
  buildScene(layBoard(board(items)), scope);

/** Toutes les opérations d'une scène, groupes ouverts, dans l'ordre du dessin. */
function flat(ops: readonly SceneOp[]): SceneOp[] {
  return ops.flatMap((op) => (op.type === 'group' ? [op, ...flat(op.ops)] : [op]));
}
const texts = (s: Scene) =>
  flat(s.ops).flatMap((op) => (op.type === 'text' ? op.lines.map((l) => l.text) : []));
const inks = (s: Scene) => flat(s.ops).filter((op) => op.type === 'ink');

const stroke = (id: string, z: string, x: number, y: number, extra: object = {}) => ({
  id,
  type: 'stroke',
  z,
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x, y, p: 0.5 },
    { x: x + 40, y: y + 10, p: 0.5 },
  ],
  ...extra,
});
const note = (id: string, z: string, x: number, y: number, extra: object = {}) => ({
  id,
  type: 'note',
  z,
  x,
  y,
  width: 200,
  height: 100,
  text: id,
  ...extra,
});

describe('scène : ce qui sort', () => {
  it('tableau vide : une feuille blanche, jamais une erreur', () => {
    for (const content of [null, 'abîmé', { items: 'pas une liste' }, { items: [] }]) {
      const s = buildScene(layBoard(readBoard(content)), { kind: 'board' });
      expect(s.empty).toBe(true);
      expect(s.ops).toEqual([]);
      expect(sceneSize(s)).toEqual({ width: 400, height: 200 });
    }
  });

  it('un seul tracé : la boîte de ses points, épaisseur et marge comprises', () => {
    const s = scene([stroke('s1', 'a0', 100, 200)]);
    expect(s.empty).toBe(false);
    // Points de 100 à 140 et de 200 à 210, épaisseur 4 (2 de chaque côté), marge de 24.
    expect(s.rect).toEqual({
      x0: 98 - PADDING,
      y0: 198 - PADDING,
      x1: 142 + PADDING,
      y1: 212 + PADDING,
    });
    const [ink] = inks(s);
    expect(ink).toMatchObject({ type: 'ink', color: PRINT_INK, opacity: 1 });
  });

  it('coordonnées négatives et très éloignées : tout est pris, rien ne plante', () => {
    const s = scene([note('près', 'a0', -500, -300), note('loin', 'a1', 50_000, 50_000)]);
    expect(s.rect.x0).toBe(-500 - PADDING);
    expect(s.rect.y0).toBe(-300 - PADDING);
    expect(s.rect.x1).toBe(50_200 + PADDING);
    expect(s.rect.y1).toBe(50_100 + PADDING);
    expect(texts(s)).toEqual(['près', 'loin']);
  });

  it('empilement : objets et connecteurs par clé, puis l’encre, surligneur dessous', () => {
    const s = scene([
      stroke('pen', 'a0', 0, 0),
      stroke('surligneur', 'z9', 0, 0, { tool: 'highlighter', color: '#ffd84d', size: 16 }),
      note('dessus', 'b2', 50, 0),
      note('dessous', 'b1', 0, 0),
    ]);
    const order = flat(s.ops)
      .filter((op) => op.type === 'text' || op.type === 'ink')
      .map((op) => (op.type === 'text' ? op.lines[0].text : op.type === 'ink' ? op.stroke.id : ''));
    // L'encre au-dessus des objets, quelle que soit sa clé (« Constats du lot W1.3 »).
    expect(order).toEqual(['dessous', 'dessus', 'surligneur', 'pen']);
    const highlighter = inks(s).find((op) => op.type === 'ink' && op.stroke.id === 'surligneur');
    expect(highlighter).toMatchObject({ opacity: 0.35, color: '#ffd84d' });
  });

  it('objet tourné : tourné autour de son centre, sa boîte tournée comprise', () => {
    const laid = layBoard(board([note('n', 'a0', 0, 0, { width: 100, height: 100, rotate: 90 })]));
    const placed = laid.placed.get('n')!;
    const [a, b, c, d, e, f] = placed.matrix;
    expect([a, b, c, d].map((v) => Math.round(v))).toEqual([0, 1, -1, 0]);
    // Le centre (50, 50) ne bouge pas.
    expect(Math.round(a * 50 + c * 50 + e)).toBe(50);
    expect(Math.round(b * 50 + d * 50 + f)).toBe(50);
    const wide = layBoard(board([note('n', 'a0', 0, 0, { width: 200, height: 100, rotate: 90 })]));
    const box = wide.placed.get('n')!.box;
    expect([box.x0, box.y0, box.x1, box.y1].map(Math.round)).toEqual([50, -50, 150, 150]);
  });
});

describe('scène : un cadre, la sélection', () => {
  const items = [
    { id: 'c', type: 'frame', z: 'a0', x: 0, y: 0, width: 400, height: 300, title: 'Plan' },
    note('dedans', 'a1', 50, 50),
    note('à cheval', 'a2', 350, 50),
    note('dehors', 'a3', 1000, 1000),
    stroke('trait', 'b0', 380, 280),
    stroke('loin', 'b1', 900, 900),
  ];

  it('un cadre : ce qui touche sa boîte, coupé à ses bords, son titre au-dessus', () => {
    const s = scene(items, { kind: 'frame', id: 'c' });
    expect(texts(s)).toEqual(['dedans', 'à cheval', 'Plan']);
    expect(inks(s).map((op) => op.type === 'ink' && op.stroke.id)).toEqual(['trait']);
    // La découpe : la boîte du cadre ; le titre est dessiné hors d'elle, au-dessus.
    const clipped = s.ops.find((op) => op.type === 'group' && op.clip);
    expect(clipped).toMatchObject({ clip: { x: 0, y: 0, width: 400, height: 300 } });
    const title = s.ops[s.ops.length - 1];
    expect(title.type === 'group' && flat(title.ops)[0]).toMatchObject({
      type: 'text',
      fill: WHITEBOARD_PRINT.muted,
      font: { weight: 600 },
    });
    expect(s.rect.y0).toBeLessThan(0);
    expect(s.rect).toMatchObject({ x0: 0, x1: 400, y1: 300 });
  });

  it('un cadre disparu entre-temps : une feuille blanche', () => {
    expect(scene(items, { kind: 'frame', id: 'perdu' }).empty).toBe(true);
    expect(scene(items, { kind: 'frame', id: 'dedans' }).empty).toBe(true);
  });

  it('la sélection : ce qui est choisi, et les connecteurs entre deux choisis', () => {
    const linked = [
      ...items,
      {
        id: 'k1',
        type: 'connector',
        z: 'c0',
        from: { item: 'dedans' },
        to: { item: 'à cheval' },
        label: 'entre les deux',
      },
      {
        id: 'k2',
        type: 'connector',
        z: 'c1',
        from: { item: 'dedans' },
        to: { item: 'dehors' },
        label: 'vers dehors',
      },
    ];
    const both = scene(linked, { kind: 'selection', ids: ['dedans', 'à cheval'] });
    expect(texts(both)).toEqual(['dedans', 'à cheval', 'entre les deux']);
    // Un connecteur choisi seul : son tracé jusqu'aux accroches, sans ses objets.
    const alone = scene(linked, { kind: 'selection', ids: ['k2'] });
    expect(texts(alone)).toEqual(['vers dehors']);
    expect(scene(linked, { kind: 'selection', ids: ['inconnu'] }).empty).toBe(true);
  });

  it('PDF du tableau entier : une page de plus si quelque chose sort des cadres', () => {
    expect(outsideFrames(layBoard(board(items)))).toBe(true);
    expect(outsideFrames(layBoard(board(items.slice(0, 2))))).toBe(false);
    // Un seul objet hors des cadres, sans aucun tracé : la page de plus.
    const frame = items[0];
    const inside = note('dedans', 'a1', 50, 50);
    expect(outsideFrames(layBoard(board([frame, inside, note('seul', 'a9', 900, 900)])))).toBe(
      true,
    );
    // Un seul connecteur qui sort du cadre, vers un point où plus rien n'est : aussi.
    const leaving = {
      id: 'k',
      type: 'connector',
      z: 'c',
      from: { item: 'dedans', point: { x: 250, y: 100 } },
      to: { item: 'parti', point: { x: 900, y: 900 } },
    };
    expect(outsideFrames(layBoard(board([frame, inside, leaving])))).toBe(true);
    // Sans cadre : tout est « dehors », le tableau fait sa page.
    expect(outsideFrames(layBoard(board([note('seul', 'a0', 0, 0)])))).toBe(true);
  });
});

describe('scène : objets', () => {
  it('post-it au texte trop haut : coupé à son bord, comme à l’écran', () => {
    const long = Array.from({ length: 40 }, () => 'mot').join(' ');
    const laid = layBoard(board([note('n', 'a0', 0, 0, { text: long, width: 100, height: 60 })]));
    const ops = laid.placed.get('n')!.laid.ops;
    const clip = ops.find((op) => op.type === 'group' && op.clip);
    expect(clip).toMatchObject({ clip: { x: 0, y: 0, width: 100, height: 60 } });
    // Les lignes vont au-delà du bord ; la découpe les cache.
    const lines = flat(ops).find((op) => op.type === 'text');
    expect(lines?.type === 'text' && lines.lines.length).toBeGreaterThan(3);
  });

  it('texte libre : sa police, son gras, sa teinte ; sa hauteur, ses lignes', () => {
    const laid = layBoard(
      board([
        {
          id: 't',
          type: 'text',
          z: 'a0',
          x: 0,
          y: 0,
          width: 100,
          fontSize: 10,
          font: 'caveat',
          bold: true,
          hue: 'purple',
          text: 'un deux trois quatre',
        },
      ]),
    );
    const placed = laid.placed.get('t')!;
    const [text] = flat(placed.laid.ops);
    expect(text).toMatchObject({
      type: 'text',
      font: { family: FONT_STACKS.caveat, size: 10, weight: 700 },
      fill: WHITEBOARD_PRINT.hues.purple,
    });
    // « un deux trois » (13 signes, 68 unités en gras) tient dans 100 ; « quatre » passe dessous.
    expect(text.type === 'text' && text.lines.map((l) => l.text)).toEqual([
      'un deux trois',
      'quatre',
    ]);
    expect(placed.laid.height).toBe(2 * 10 * 1.3);
  });

  it('forme à compartiments : titre centré en 600, un trait entre deux sections', () => {
    const laid = layBoard(
      board([
        {
          id: 's',
          type: 'shape',
          z: 'a0',
          shape: 'umlClass',
          x: 0,
          y: 0,
          width: 190,
          height: 128,
          text: 'Classe\n--\n+ nom\n--\n+ saluer()',
        },
      ]),
    );
    const ops = flat(laid.placed.get('s')!.laid.ops);
    const sections = ops.filter((op) => op.type === 'text');
    expect(
      sections.map((op) => op.type === 'text' && [op.lines[0].text, op.font.weight, op.anchor]),
    ).toEqual([
      ['Classe', 600, 'middle'],
      ['+ nom', 400, 'start'],
      ['+ saluer()', 400, 'start'],
    ]);
    const rules = ops.filter((op) => op.type === 'path' && op.d.startsWith('M0,'));
    expect(rules).toHaveLength(2);
  });

  it('forme inconnue : le repli de l’écran, un rectangle, son texte gardé', () => {
    const laid = layBoard(
      board([
        {
          id: 's',
          type: 'shape',
          z: 'a0',
          shape: 'inconnue',
          x: 0,
          y: 0,
          width: 120,
          height: 80,
          text: 'Gardé',
        },
      ]),
    );
    const ops = laid.placed.get('s')!.laid.ops;
    expect(ops[0]).toMatchObject({ type: 'path', d: shapeGeometry('rectangle', 120, 80).outline });
    expect(flat(ops).some((op) => op.type === 'text' && op.lines[0].text === 'Gardé')).toBe(true);
  });

  it('objet d’un type inconnu : sa boîte en pointillés ; sans boîte, rien (comme à l’écran)', () => {
    const s = scene([
      { id: 'u', type: 'autocollant', z: 'a0', x: 0, y: 0, width: 100, height: 80 },
      { id: 'v', type: 'autocollant', z: 'a1' },
    ]);
    const [box] = flat(s.ops).filter((op) => op.type === 'path');
    expect(box).toMatchObject({ stroke: WHITEBOARD_PRINT.muted, dash: [4, 3] });
    expect(sceneSize(s)).toEqual({ width: 100 + 2 * PADDING, height: 80 + 2 * PADDING });
  });

  it('cadres titrés : le titre trop long finit par des points de suspension', () => {
    const laid = layBoard(
      board([
        {
          id: 'c',
          type: 'frame',
          z: 'a0',
          x: 0,
          y: 0,
          width: 100,
          height: 100,
          title: 'Un titre bien trop long pour sa largeur',
        },
      ]),
    );
    const title = laid.placed.get('c')!.laid.title!;
    expect(title.type === 'text' && title.lines[0].text).toMatch(/…$/);
    expect(
      title.type === 'text' && measure.width(title.lines[0].text, title.font),
    ).toBeLessThanOrEqual(100);
  });

  it('images : une par objet, comptée une fois si elle manque sur plusieurs pages', () => {
    const content = exportBoard('present.png', 'absente.png');
    const laid = layBoard(readBoard(content));
    const pages = [
      buildScene(laid, { kind: 'board' }),
      buildScene(laid, { kind: 'frame', id: 'f2' }),
    ];
    expect(missingImages(pages, (ref) => ref === 'present.png')).toBe(1);
    expect(missingImages(pages, () => false)).toBe(2);
    expect([...pages[0].refs].sort()).toEqual(['absente.png', 'present.png']);
  });

  it('décoration : son dessin, entier dans sa boîte ; une washi tape y est étirée', () => {
    const art = { width: 100, height: 50, defs: '', body: '<path d="M0 0"/>' };
    const item = (decor: string) => ({
      id: decor,
      type: 'decoration',
      decor,
      motif: 'dots',
      x: 0,
      y: 0,
      width: 100,
      height: 100,
    });
    const drawn = (decor: string) =>
      flat(
        buildScene(layBoard(board([item(decor)]), { decor: () => art }), { kind: 'board' }).ops,
      ).find((op) => op.type === 'art');
    expect(drawn('stamp')).toMatchObject({ x: 0, y: 25, width: 100, height: 50 });
    expect(drawn('washi')).toMatchObject({ x: 0, y: 0, width: 100, height: 100 });
  });

  it('image posée en décoration : ni plaque ni découpe, et lue à part', () => {
    const image = { id: 'i', type: 'image', ref: 'a.png', x: 0, y: 0, width: 100, ratio: 1 };
    const bare = scene([{ ...image, decor: true }]);
    expect(flat(bare.ops).map((op) => op.type)).toEqual(['group', 'image']);
    expect([[...bare.refs], [...bare.decorRefs]]).toEqual([[], ['a.png']]);
    expect([...scene([image]).refs]).toEqual(['a.png']);
    expect(missingImages([bare], (_, decor) => !decor)).toBe(1);
  });
});

describe('scène : connecteurs', () => {
  const ends = [note('a', 'a0', 0, 0), note('b', 'a1', 400, 0)];
  const connector = (extra: object) => ({
    id: 'k',
    type: 'connector',
    z: 'b0',
    from: { item: 'a', point: { x: 200, y: 50 } },
    to: { item: 'b', point: { x: 400, y: 50 } },
    ...extra,
  });
  const paths = (extra: object) =>
    flat(scene([...ends, connector(extra)]).ops).filter(
      (op) =>
        op.type === 'path' &&
        (op.stroke === WHITEBOARD_PRINT.stroke || op.fill === WHITEBOARD_PRINT.stroke),
    );

  it('droit, à angles droits, courbe : le tracé des diagrammes', () => {
    expect(paths({ path: 'straight', arrow: 'none' })[0]).toMatchObject({ d: 'M200,50 L400,50' });
    expect(paths({ path: 'step', arrow: 'none' })[0]).toMatchObject({
      d: expect.stringMatching(/^M200,50 L220,50 L/),
    });
    expect(paths({ path: 'curve', arrow: 'none' })[0]).toMatchObject({
      d: expect.stringMatching(/^M200,50 C/),
    });
  });

  it('flèches, pointillés, bout disparu', () => {
    expect(paths({ arrow: 'none' })).toHaveLength(1);
    expect(paths({ arrow: 'end' })).toHaveLength(2);
    expect(paths({ arrow: 'both' })).toHaveLength(3);
    expect(paths({ dashed: true })[0]).toMatchObject({ dash: [6, 4] });
    // Bout disparu (§ 3) : jusqu'au dernier point connu, en pointillés fins.
    const lost = flat(
      scene([ends[0], connector({ to: { item: 'parti', point: { x: 900, y: 900 } } })]).ops,
    ).find((op) => op.type === 'path' && op.round);
    expect(lost).toMatchObject({ dash: [2, 5], d: expect.stringMatching(/900,900$/) });
  });

  it('étiquette longue : coupée comme à l’écran, détourée', () => {
    const label = 'Une étiquette bien trop longue pour tenir sur le tracé';
    const s = scene([...ends, connector({ label, hue: 'red' })]);
    const text = flat(s.ops).find((op) => op.type === 'text' && op.halo);
    expect(text).toMatchObject({ halo: WHITEBOARD_PRINT.paper, anchor: 'middle' });
    expect(text?.type === 'text' && text.lines[0].text).toBe('Une étiquette bien trop longu…');
    expect(flat(s.ops).find((op) => op.type === 'path' && op.stroke)).toMatchObject({
      stroke: WHITEBOARD_PRINT.hues.red,
    });
  });

  it('bout hors du cadre exporté : tracé jusqu’à l’objet, coupé au bord', () => {
    const framed = [
      { id: 'c', type: 'frame', z: 'a', x: -50, y: -50, width: 300, height: 200 },
      ...ends,
      connector({ label: 'vers dehors' }),
    ];
    const s = scene(framed, { kind: 'frame', id: 'c' });
    expect(texts(s)).toContain('vers dehors');
    expect(texts(s)).not.toContain('b');
  });
});

describe('lignes d’un texte (le CSS de l’écran)', () => {
  const wrap = (text: string, width: number, m: TextMeasure = measure) =>
    wrapText(text, width, font, m);

  it('paragraphes gardés, ligne vide comprise ; espaces de fin sans compter', () => {
    expect(wrap('un\n\ndeux', 100)).toEqual(['un', '', 'deux']);
    // « aa bb » fait 25 de large : l'espace de fin de « aa » ne compte pas.
    expect(wrap('aa bb', 15)).toEqual(['aa', 'bb']);
  });

  it('mot trop long coupé entre deux graphèmes, jamais au milieu d’un émoji', () => {
    expect(wrap('abcdefghij', 20)).toEqual(['abcd', 'efgh', 'ij']);
    const lines = wrap('👩‍💻👩‍💻👩‍💻', 10);
    expect(lines.join('')).toBe('👩‍💻👩‍💻👩‍💻');
    for (const line of lines) expect([...new Intl.Segmenter().segment(line)].length).toBe(1);
  });

  it('coupure après un trait d’union, entre deux émojis', () => {
    expect(wrap('grand-mère', 30)).toEqual(['grand-', 'mère']);
    // Coupé au trait d'union, pas à la lettre (qui donnerait « ab-cd », « ef »).
    expect(wrap('ab-cdef', 25)).toEqual(['ab-', 'cdef']);
    expect(wrap('ab 🎉🎉🎉', 20)).toEqual(['ab 🎉', '🎉🎉']);
  });

  it('textes sans espace et texte vide', () => {
    expect(wrap('', 100)).toEqual(['']);
    expect(wrap('x', 1)).toEqual(['x']);
  });
});

describe('couleurs d’impression', () => {
  it('l’encre : `currentColor` en encre d’impression, une couleur simple gardée, le reste remplacé', () => {
    expect(inkColor('currentColor')).toBe(PRINT_INK);
    expect(inkColor('#cf5548')).toBe('#cf5548');
    expect(inkColor('rgb(10, 20, 30)')).toBe('rgb(10, 20, 30)');
    expect(inkColor('red')).toBe('red');
    for (const bad of ['url(#x)', 'var(--text)', '"><script>', 'red; fill: blue'])
      expect(inkColor(bad), bad).toBe(PRINT_INK);
  });

  it('une teinte inconnue d’une version plus récente prend le trait neutre', () => {
    const s = scene([note('n', 'a0', 0, 0, { hue: 'turquoise' })]);
    const [fill] = flat(s.ops).filter((op) => op.type === 'path');
    expect(fill.type === 'path' && fill.fill).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('texte riche (issue 703)', () => {
  const rich = [
    { runs: [{ text: 'Courses ' }, { text: 'du samedi', bold: true }] },
    { list: 'check', checked: true, runs: [{ text: 'du pain et du lait', italic: true }] },
    { list: 'number', runs: [{ text: 'un' }] },
  ];
  const text = 'Courses du samedi\ndu pain et du lait\nun';
  const lines = (s: Scene) => flat(s.ops).flatMap((op) => (op.type === 'text' ? op.lines : []));

  it('coupé aux mêmes endroits qu’un texte simple de la même largeur', () => {
    const plain = scene([note('n', 'a0', 0, 0, { text, fontSize: 20, width: 164 })]);
    const styled = scene([
      note('n', 'a0', 0, 0, {
        text,
        fontSize: 20,
        width: 164,
        rich: text.split('\n').map((line) => ({ runs: [{ text: line, italic: true }] })),
      }),
    ]);
    expect(texts(styled)).toEqual(texts(plain));
    expect(lines(styled).map(({ x, y, width }) => [x, y, width])).toEqual(
      lines(plain).map(({ x, y, width }) => [x, y, width]),
    );
  });

  it('chaque morceau dans sa police, les listes en retrait avec leur marque', () => {
    const s = scene([note('n', 'a0', 0, 0, { text, fontSize: 20, width: 164, rich })]);
    const [first, second, item, , number] = lines(s);
    expect(first.spans!.map((span) => [span.text, span.font.weight, span.width])).toEqual([
      ['Courses ', 400, 80],
      ['du', 700, 21],
    ]);
    expect(texts(s)).toEqual(['Courses du', 'samedi', 'du pain et', 'du lait', 'un', '1.']);
    // Retrait d'une fois et demie la taille du texte, après la marge du post-it.
    expect([first.x, second.x, item.x, number.x]).toEqual([12, 12, 42, 42]);
    expect(second.spans![0].font.weight).toBe(700);
    // La case cochée : un carré et sa coche.
    expect(flat(s.ops).filter((op) => op.type === 'path')).toHaveLength(3);
  });

  it('forme : la liste part du bord du texte, centré ; compartiments', () => {
    const shape = { type: 'shape', shape: 'rounded', width: 300, height: 200, fontSize: 10 };
    const s = scene([
      note('s', 'a0', 0, 0, {
        ...shape,
        text: 'Titre long\nun',
        rich: [{ runs: [{ text: 'Titre long' }] }, { list: 'bullet', runs: [{ text: 'un' }] }],
      }),
    ]);
    const [title, item, bullet] = lines(s);
    expect([title.x, title.width]).toEqual([150, 50]);
    expect([bullet.x, item.x]).toEqual([125, 140]);
    const uml = scene([
      note('u', 'a0', 0, 0, {
        ...shape,
        shape: 'umlClass',
        text: 'A\n--\nb',
        rich: [
          { runs: [{ text: 'A' }] },
          { runs: [{ text: '--' }] },
          { list: 'bullet', runs: [{ text: 'b' }] },
        ],
      }),
    ]);
    expect(texts(uml)).toEqual(['A', 'b', '•']);
    expect(lines(uml)[0].spans![0].font.weight).toBe(600);
  });

  it('texte changé par une version d’avant : dessiné entier, le style de ce qui reste', () => {
    const s = scene([note('n', 'a0', 0, 0, { text: `Les ${text}`, fontSize: 10, rich })]);
    expect(texts(s)[0]).toBe('Les Courses du samedi');
    expect(lines(s)[0].spans!.at(-1)).toMatchObject({ text: 'du samedi', font: { weight: 700 } });
  });
});
