// Conversion d'un diagramme en mode tableau en tableau blanc (ADR 0023 § 5, lot W1.6) : chaque
// règle de `fromDiagram.ts` a son essai, sur des diagrammes fabriqués.
import { describe, expect, it } from 'vitest';
import { readInk } from '@/features/diagram/board';
import { SHAPE_IDS } from '@/features/diagram/library';
import type { DiagramContent, DiagramEdge, DiagramNode } from '@/features/diagram/model';
import { emptyDiagram, readDiagram } from '@/features/diagram/ops';
import { retroBoard } from '@/features/diagram/samples';
import { edgePath } from '@/features/diagram/svg';
import { connectorLink } from './connectors';
import { boardToWhiteboard, isPlainReport, UNREADABLE_INK } from './fromDiagram';
import { PLANE_LIMIT } from './geometry';
import { readConnector, readItems, readObject, readStroke, type RawItem } from './model';

const node = (id: string, shape: string, extra: Partial<DiagramNode> = {}): DiagramNode => ({
  id,
  shape,
  x: 0,
  y: 0,
  width: 160,
  height: 120,
  text: '',
  ...extra,
});
const edge = (id: string, source: string, target: string, extra: object = {}): DiagramEdge =>
  ({ id, source, target, ...extra }) as DiagramEdge;
const stroke = (id: string, extra: object = {}) => ({
  id,
  tool: 'pen',
  color: 'currentColor',
  size: 4,
  points: [
    { x: 10, y: 10, p: 0.5 },
    { x: 60, y: 40, p: 0.5 },
  ],
  ...extra,
});
const board = (part: Partial<DiagramContent>): DiagramContent => ({
  ...emptyDiagram('board'),
  ...part,
});
const convert = (part: Partial<DiagramContent>) => boardToWhiteboard(board(part));
const itemsOf = (part: Partial<DiagramContent>) => convert(part).content.items;
const byId = (items: RawItem[], id: string) => items.find((item) => item.id === id)!;
/** Fige tout le diagramme : une conversion qui écrirait dedans ferait tomber l'essai. */
function frozen<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

describe('tableau d’exemple (`retroBoard`)', () => {
  const source = frozen(retroBoard());
  const { content, report } = boardToWhiteboard(source);

  it('compte ce qui a été converti, sans rien à signaler', () => {
    expect(report).toEqual({
      notes: 6,
      frames: 2,
      texts: 1,
      shapes: 0,
      connectors: 0,
      strokes: 3,
      unreadableInk: 0,
      looseConnectors: 0,
      unsized: 0,
      // Le titre garde la hauteur de sa boîte (`diagram.height`), ce qui ne se compte pas.
      withExtras: 0,
      outside: 0,
    });
    expect(isPlainReport(report)).toBe(true);
    expect(content.schema).toBe(1);
    expect(content.background).toBe('dots');
  });

  it('garde les identifiants, l’ordre et les coordonnées, sans clé d’empilement', () => {
    expect(content.items.map((item) => item.id)).toEqual([
      ...source.nodes.map((n) => n.id),
      'hl',
      'ring',
      'arrow',
    ]);
    for (const n of source.nodes) {
      const item = byId(content.items, n.id);
      expect([item.x, item.y, item.width]).toEqual([n.x, n.y, n.width]);
      if (n.shape !== 'text') expect(item.height).toBe(n.height);
    }
    expect(content.items.some((item) => 'z' in item)).toBe(false);
  });

  it('chaque forme devient l’objet de son type', () => {
    expect(byId(content.items, 'title')).toEqual({
      id: 'title',
      type: 'text',
      x: 40,
      y: 0,
      width: 420,
      text: source.nodes[0].text,
      fontSize: 24,
      hue: null,
      rotate: 0,
      bold: true,
      diagram: { height: 48 },
    });
    expect(byId(content.items, 'good')).toEqual({
      id: 'good',
      type: 'frame',
      x: 40,
      y: 80,
      width: 400,
      height: 320,
      title: source.nodes[1].text,
      hue: null,
    });
    expect(byId(content.items, 'b3')).toEqual({
      id: 'b3',
      type: 'note',
      x: 504,
      y: 256,
      width: 160,
      height: 120,
      rotate: 0,
      hue: 'pink',
      text: source.nodes[8].text,
      fontSize: 14,
      bold: false,
    });
  });

  it('chaque tracé est le même tracé, ses points non recopiés', () => {
    const ink = readInk(source.ink);
    for (const original of ink) {
      const item = byId(content.items, original.id);
      expect(item).toEqual({ ...original, type: 'stroke' });
      expect(item.points).toBe(original.points);
      const read = readStroke(item)!;
      expect(read.intact).toBe(true);
      expect([read.tool, read.color, read.size]).toEqual([
        original.tool,
        original.color,
        original.size,
      ]);
    }
  });

  it('le tableau lit tout ce qui est écrit', () => {
    const read = readItems(content.items);
    expect(read.objects).toHaveLength(9);
    expect(read.strokes).toHaveLength(3);
    expect(read.objects.every((object) => object.kind !== 'unknown')).toBe(true);
  });
});

describe('formes', () => {
  it('note, conteneur et texte ont leur objet ; toute autre forme garde son identifiant', () => {
    expect(SHAPE_IDS.length).toBeGreaterThan(100);
    for (const id of SHAPE_IDS) {
      const [item] = itemsOf({ nodes: [node('n', id, { text: 'Texte' })] });
      if (id === 'note') expect(item.type).toBe('note');
      else if (id === 'container') expect([item.type, item.title]).toEqual(['frame', 'Texte']);
      else if (id === 'text') expect(item.type).toBe('text');
      else expect([item.type, item.shape, item.text], id).toEqual(['shape', id, 'Texte']);
      // Lu par le tableau, à la même place.
      expect(readObject(item), id).toMatchObject({ x: 0, y: 0, width: 160 });
    }
  });

  it('une forme inconnue des deux côtés reste une forme, avec son identifiant', () => {
    const { content, report } = convert({ nodes: [node('n', 'formeDuFutur', { text: 'A' })] });
    expect(content.items[0]).toEqual({
      id: 'n',
      type: 'shape',
      shape: 'formeDuFutur',
      x: 0,
      y: 0,
      width: 160,
      height: 120,
      rotate: 0,
      hue: null,
      fill: true,
      text: 'A',
      bold: false,
    });
    expect(report.shapes).toBe(1);
    expect(isPlainReport(report)).toBe(true);
    expect(readObject(content.items[0])?.kind).toBe('shape');
  });

  it('une forme à compartiments garde son texte et ses séparateurs', () => {
    const text = 'Commande\n--\nnuméro\ndate\n--\nvalider()';
    const [item] = itemsOf({ nodes: [node('c', 'umlClass', { text })] });
    expect([item.shape, item.text]).toEqual(['umlClass', text]);
  });

  it('teinte, taille et gras passent quand le diagramme les montre', () => {
    const style = { hue: 'blue', fontSize: 18, bold: true } as const;
    const items = itemsOf({
      nodes: [
        node('f', 'rounded', { style }),
        node('n', 'note', { style }),
        node('t', 'text', { style }),
        node('c', 'container', { style }),
      ],
    });
    for (const id of ['f', 'n', 't'])
      expect(byId(items, id)).toMatchObject({ hue: 'blue', fontSize: 18, bold: true });
    // Un cadre n'a que la teinte : la taille et le gras réglés sont gardés à part.
    expect(byId(items, 'c')).toEqual({
      id: 'c',
      type: 'frame',
      x: 0,
      y: 0,
      width: 160,
      height: 120,
      title: '',
      hue: 'blue',
      diagram: { style: { fontSize: 18, bold: true } },
    });
  });

  it('sans réglage : une note en jaune et en 14, un texte en 14, une forme sans taille écrite', () => {
    const items = itemsOf({
      nodes: [node('n', 'note'), node('t', 'text'), node('f', 'diamond'), node('c', 'container')],
    });
    expect(byId(items, 'n')).toMatchObject({ hue: 'yellow', fontSize: 14, bold: false });
    expect(byId(items, 't')).toMatchObject({ hue: null, fontSize: 14, bold: false });
    expect(byId(items, 'f')).toMatchObject({ hue: null, bold: false, fill: true });
    expect('fontSize' in byId(items, 'f')).toBe(false);
    expect(byId(items, 'c')).toMatchObject({ hue: null });
    expect('diagram' in byId(items, 'c')).toBe(false);
  });

  it('une teinte inconnue est gardée ; une valeur qui n’en est pas une est mise à part', () => {
    const styled = (style: object) =>
      itemsOf({ nodes: [node('n', 'rounded', { style } as Partial<DiagramNode>)] })[0];
    expect(styled({ hue: 'turquoise' })).toMatchObject({ hue: 'turquoise' });
    expect(styled({ hue: null })).not.toHaveProperty('diagram');
    expect(styled({ hue: 12 })).toMatchObject({ hue: null, diagram: { style: { hue: 12 } } });
    expect(styled({ hue: 'Bleu 2' })).toMatchObject({
      hue: null,
      diagram: { style: { hue: 'Bleu 2' } },
    });
  });

  it('une taille ou un gras que le diagramme ne lit pas : sa valeur par défaut, l’original à part', () => {
    const styled = (shape: string, style: object) =>
      itemsOf({ nodes: [node('n', shape, { style } as Partial<DiagramNode>)] })[0];
    for (const fontSize of [0, -4, '18', Number.POSITIVE_INFINITY]) {
      const note = styled('note', { fontSize });
      expect(note).toMatchObject({ fontSize: 14, diagram: { style: { fontSize } } });
      const shape = styled('rounded', { fontSize });
      expect('fontSize' in shape).toBe(false);
      expect(shape.diagram).toEqual({ style: { fontSize } });
    }
    expect(styled('note', { bold: 1 })).toMatchObject({
      bold: true,
      diagram: { style: { bold: 1 } },
    });
    expect(styled('note', { bold: 0 })).toMatchObject({
      bold: false,
      diagram: { style: { bold: 0 } },
    });
    expect(styled('note', { bold: false })).not.toHaveProperty('diagram');
  });

  it('ce qui n’a pas d’équivalent est gardé dans `diagram`, tel quel', () => {
    const futur = { depuis: '0.9', liste: [1, 2] };
    const source = {
      ...node('n', 'rounded', { collapsed: true, side: 'left' }),
      style: { hue: 'green', italique: true },
      futur,
      rotate: 45,
      type: 'ancien',
      diagram: 'déjà là',
    } as unknown as DiagramNode;
    const [item] = itemsOf({ nodes: [source] });
    expect(item).toMatchObject({ type: 'shape', rotate: 0, hue: 'green' });
    expect(item.diagram).toEqual({
      collapsed: true,
      side: 'left',
      futur,
      rotate: 45,
      type: 'ancien',
      diagram: 'déjà là',
      style: { italique: true },
    });
    expect((item.diagram as RawItem).futur).toBe(futur);
    expect(convert({ nodes: [source] }).report.withExtras).toBe(1);
  });

  it('un texte qui ne garde que la hauteur de sa boîte n’est pas compté ; avec autre chose, si', () => {
    const plain = convert({ nodes: [node('t', 'text', { height: 48 })] });
    expect(plain.content.items[0].diagram).toEqual({ height: 48 });
    expect(plain.report.withExtras).toBe(0);
    const more = convert({ nodes: [node('t', 'text', { height: 48, collapsed: true })] });
    expect(more.content.items[0].diagram).toEqual({ collapsed: true, height: 48 });
    expect(more.report.withExtras).toBe(1);
    // Un autre objet qui garderait une « hauteur » inconnue compte, lui.
    const shape = { ...node('f', 'rounded'), diagram: { height: 1 } } as unknown as DiagramNode;
    expect(convert({ nodes: [shape] }).report.withExtras).toBe(1);
  });

  it('un style qui n’est pas un objet est gardé à part', () => {
    const [item] = itemsOf({
      nodes: [{ ...node('n', 'note'), style: 'gras' } as unknown as DiagramNode],
    });
    expect(item).toMatchObject({
      hue: 'yellow',
      fontSize: 14,
      bold: false,
      diagram: { style: 'gras' },
    });
  });

  it('une forme d’un côté négatif est gardée avec ses nombres, et dite', () => {
    const { content, report } = convert({
      nodes: [node('n', 'note', { width: -20 }), node('t', 'text', { height: -5 })],
    });
    expect(content.items[0]).toMatchObject({ type: 'note', width: -20, height: 120 });
    expect(readObject(content.items[0])).toBeNull();
    // La hauteur d'un texte ne compte pas : il se dessine.
    expect(readObject(content.items[1])).not.toBeNull();
    expect(report).toMatchObject({ notes: 1, texts: 1, unsized: 1 });
  });

  it('les coordonnées sont celles du diagramme, absolues, dans un cadre comme ailleurs', () => {
    const { content } = convert({
      nodes: [
        node('cadre', 'container', { x: -300.25, y: 120.5, width: 400, height: 300 }),
        node('dedans', 'note', { x: -280.125, y: 168.75 }),
      ],
    });
    expect(byId(content.items, 'cadre')).toMatchObject({ x: -300.25, y: 120.5 });
    expect(byId(content.items, 'dedans')).toMatchObject({ x: -280.125, y: 168.75 });
  });

  it('au-delà des bornes du plan : gardé où il est, et compté', () => {
    const far = PLANE_LIMIT + 500;
    const { content, report } = convert({
      nodes: [
        node('loin', 'note', { x: far, y: 0 }),
        node('bord', 'rounded', { x: PLANE_LIMIT - 160, y: 0 }),
        node('texte', 'text', { x: 0, y: -far }),
        node('ici', 'note'),
      ],
      ink: [stroke('s', { points: [{ x: -far, y: 0, p: 0.5 }] }), stroke('dedans')],
    });
    expect(byId(content.items, 'loin')).toMatchObject({ type: 'note', x: far, y: 0 });
    expect(byId(content.items, 'texte')).toMatchObject({ type: 'text', y: -far });
    expect((byId(content.items, 's').points as { x: number }[])[0].x).toBe(-far);
    expect(report.outside).toBe(3);
  });
});

describe('empilement', () => {
  it('les liens d’abord, puis les formes dans leur ordre, cadres compris, puis l’encre', () => {
    const items = itemsOf({
      nodes: [
        node('n1', 'note'),
        node('cadre', 'container'),
        node('f', 'rounded', { x: 400 }),
        node('n2', 'note'),
      ],
      edges: [edge('e1', 'n1', 'f'), edge('e2', 'f', 'n2')],
      ink: [stroke('s1'), { illisible: true }, stroke('s2', { tool: 'highlighter' })],
    });
    expect(items.map((item) => item.id)).toEqual([
      'e1',
      'e2',
      'n1',
      'cadre',
      'f',
      'n2',
      's1',
      'ink~1',
      's2',
    ]);
    expect(items.some((item) => 'z' in item)).toBe(false);
  });
});

describe('liens', () => {
  const from = node('a', 'rounded', { x: 0, y: 0, width: 160, height: 80 });
  const to = node('b', 'note', { x: 400, y: 260 });

  it('côtés, tracé, flèche, pointillés, teinte et étiquette passent tels quels', () => {
    const [item] = itemsOf({
      nodes: [from, to],
      edges: [
        edge('e', 'a', 'b', {
          sourceSide: 'bottom',
          targetSide: 'left',
          path: 'curve',
          arrow: 'both',
          dashed: true,
          hue: 'red',
          label: 'oui',
        }),
      ],
    });
    expect(item).toEqual({
      id: 'e',
      type: 'connector',
      from: { item: 'a', side: 'bottom', point: { x: 80, y: 80 } },
      to: { item: 'b', side: 'left', point: { x: 400, y: 320 } },
      path: 'curve',
      arrow: 'both',
      dashed: true,
      hue: 'red',
      label: 'oui',
    });
  });

  it('sans réglage : à angles droits, flèche à l’arrivée, côtés qui se font face', () => {
    const [item] = itemsOf({ nodes: [from, to], edges: [edge('e', 'a', 'b')] });
    expect(item).toEqual({
      id: 'e',
      type: 'connector',
      // Pas de côté écrit : le tableau prend celui qui fait face, comme `facingSides`.
      from: { item: 'a', point: { x: 160, y: 40 } },
      to: { item: 'b', point: { x: 400, y: 320 } },
      path: 'step',
      arrow: 'end',
      dashed: false,
      hue: null,
      label: '',
    });
  });

  it('le tableau dessine le tracé du diagramme, pour chaque tracé et chaque placement', () => {
    const places: [number, number][] = [
      [400, 260],
      [-400, 20],
      [40, 400],
      [60, -300],
      [300, 0],
      [0, 300],
    ];
    const sides = [undefined, 'top', 'right', 'bottom', 'left'] as const;
    for (const path of [undefined, 'step', 'straight', 'curve'])
      for (const [x, y] of places)
        for (const sourceSide of sides)
          for (const targetSide of [undefined, 'left'] as const) {
            const target = { ...to, x, y };
            const link = edge('e', 'a', 'b', { path, sourceSide, targetSide });
            const items = itemsOf({ nodes: [from, target], edges: [link] });
            const objects = new Map(
              items.slice(1).map((item) => [item.id as string, readObject(item)!]),
            );
            const drawn = connectorLink(
              readConnector(items[0])!,
              (id) => objects.get(id),
              () => null,
            )!;
            expect(drawn.d, `${path} ${x},${y} ${sourceSide} ${targetSide}`).toBe(
              edgePath(link, from, target).d,
            );
          }
  });

  it('une valeur que le diagramme lit autrement que le tableau : ce qu’il montre, l’original à part', () => {
    const converted = (extra: object) =>
      itemsOf({ nodes: [from, to], edges: [edge('e', 'a', 'b', extra)] })[0];
    // Tracé inconnu : à angles droits dans un diagramme (une courbe dans un tableau).
    expect(converted({ path: 'zigzag' })).toMatchObject({
      path: 'step',
      diagram: { path: 'zigzag' },
    });
    // Flèche inconnue du diagramme : à l'arrivée, même si le tableau connaît `start`.
    expect(converted({ arrow: 'start' })).toMatchObject({
      arrow: 'end',
      diagram: { arrow: 'start' },
    });
    expect(converted({ arrow: 'none' })).toMatchObject({ arrow: 'none' });
    expect(converted({ arrow: 'none' })).not.toHaveProperty('diagram');
    expect(converted({ dashed: 'oui' })).toMatchObject({
      dashed: true,
      diagram: { dashed: 'oui' },
    });
    expect(converted({ hue: 3 })).toMatchObject({ hue: null, diagram: { hue: 3 } });
    expect(converted({ label: 7 })).toMatchObject({ label: '', diagram: { label: 7 } });
    const sided = converted({ sourceSide: 'centre', targetSide: 2 });
    expect(sided.from).toEqual({ item: 'a', point: { x: 160, y: 40 } });
    expect(sided.diagram).toEqual({ sourceSide: 'centre', targetSide: 2 });
    expect(converted({ futur: [1] })).toMatchObject({ diagram: { futur: [1] } });
    expect(converted({ hue: null, label: undefined })).not.toHaveProperty('diagram');
  });

  it('un lien vers une forme absente est gardé, sans point, et compté', () => {
    const { content, report } = convert({
      nodes: [from],
      edges: [edge('e', 'a', 'partie'), edge('vide', '', 'a')],
    });
    expect(byId(content.items, 'e')).toMatchObject({ from: { item: 'a' }, to: { item: 'partie' } });
    // Rien à tracer sans l'autre bout, comme dans le diagramme : aucun point n'est inventé.
    expect(byId(content.items, 'e').from).toEqual({ item: 'a' });
    // Un bout qui ne nomme rien ne vise rien.
    expect(byId(content.items, 'vide').from).toEqual({});
    expect(report).toMatchObject({ connectors: 2, looseConnectors: 2 });
  });

  it('un bout sans forme ne s’accroche jamais à un tracé ou à un lien du même nom', () => {
    const { content } = convert({
      nodes: [from],
      edges: [edge('lien', 'a', 'trait'), edge('trait', 'a', 'lien')],
      ink: [stroke('trait'), stroke('lien')],
    });
    const ids = content.items.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Les noms visés ne sont portés par rien : le cœur dira ces bouts disparus.
    expect(ids).not.toContain('trait');
    expect(ids).not.toContain('lien');
    expect((content.items[0].to as RawItem).item).toBe('trait');
    expect((content.items[1].to as RawItem).item).toBe('lien');
  });

  it('un lien d’une forme vers elle-même est gardé tel quel, avec ses points', () => {
    const { content, report } = convert({
      nodes: [from],
      edges: [edge('e', 'a', 'a', { sourceSide: 'right', targetSide: 'bottom' })],
    });
    expect(content.items[0]).toMatchObject({
      from: { item: 'a', side: 'right', point: { x: 160, y: 40 } },
      to: { item: 'a', side: 'bottom', point: { x: 80, y: 80 } },
    });
    expect(report).toMatchObject({ connectors: 1, looseConnectors: 0 });
  });

  it('l’accroche d’un texte est celle de sa boîte dans le diagramme', () => {
    const text = node('t', 'text', { x: 0, y: 0, width: 200, height: 48 });
    const [item] = itemsOf({
      nodes: [text, to],
      edges: [edge('e', 't', 'b', { sourceSide: 'bottom', targetSide: 'top' })],
    });
    expect((item.from as RawItem).point).toEqual({ x: 100, y: 48 });
  });
});

describe('identifiants', () => {
  it('le premier garde son nom, les suivants en reçoivent un que rien ne porte', () => {
    const { content } = convert({
      nodes: [node('a', 'note'), node('a', 'rounded'), node('a~2', 'note'), node('', 'note')],
      edges: [edge('a', 'a', 'a~2'), edge('', 'a', ''), edge('e', 'a', 'a')],
      ink: [stroke('e'), stroke(''), { points: 'abîmé' }, stroke('a')],
    });
    const ids = content.items.map((item) => item.id);
    expect(ids).toEqual([
      // Liens, nommés après les formes : `a` est le nom d'une forme ; le vide en reçoit un.
      'a~4',
      'edge~1',
      'e',
      // Formes : la seconde `a` ne prend pas `a~2`, porté plus loin.
      'a',
      'a~3',
      'a~2',
      'node~1',
      // Encre : `e` est pris par un lien.
      'e~2',
      'ink~1',
      'ink~2',
      'a~5',
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => typeof id === 'string' && id)).toBe(true);
  });

  it('les bouts d’un lien suivent la première forme de ce nom, renommée ou non', () => {
    const { content } = convert({
      nodes: [node('', 'note'), node('a', 'note', { x: 300 }), node('a', 'rounded', { x: 600 })],
      edges: [edge('e', '', 'a')],
    });
    expect(content.items[0]).toMatchObject({ from: { item: 'node~1' }, to: { item: 'a' } });
    expect(content.items.map((item) => item.id)).toEqual(['e', 'node~1', 'a', 'a~2']);
    // Le lien est relié à ses deux formes : rien de lâche.
    expect(convert({ nodes: [node('', 'note')], edges: [edge('e', '', '')] }).report).toMatchObject(
      {
        looseConnectors: 0,
      },
    );
  });

  it('quels que soient les noms, chaque objet du tableau a le sien', () => {
    // Suite pseudo-aléatoire à graine fixe : les mêmes diagrammes à chaque passage.
    let seed = 20261218;
    const random = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const names = ['', 'a', 'b', 'a~2', 'node~1', 'edge~1', 'ink~1', 'a~2~2'];
    const pick = () => names[random(names.length)];
    for (let run = 0; run < 300; run++) {
      const nodes = Array.from({ length: random(6) }, () =>
        node(pick(), ['note', 'rounded', 'text', 'container'][random(4)]),
      );
      const edges = Array.from({ length: random(6) }, () => edge(pick(), pick(), pick()));
      const ink = Array.from({ length: random(6) }, () =>
        random(4) ? stroke(pick()) : random(2) ? { id: pick() } : 7,
      );
      const { content } = convert({ nodes, edges, ink });
      const ids = content.items.map((item) => item.id as string);
      expect(ids).toHaveLength(nodes.length + edges.length + ink.length);
      expect(new Set(ids).size, JSON.stringify({ nodes, edges, ink })).toBe(ids.length);
      expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
      // Un bout de lien vise une forme, ou un nom que rien ne porte.
      const kinds = new Map(content.items.map((item) => [item.id as string, item.type]));
      for (const item of content.items.filter((item) => item.type === 'connector'))
        for (const end of [item.from, item.to] as RawItem[])
          if (typeof end.item === 'string')
            expect(['note', 'shape', 'text', 'frame', undefined]).toContain(kinds.get(end.item));
    }
  });
});

describe('encre', () => {
  it('une entrée illisible devient un objet inconnu, gardée entière, jamais dessinée', () => {
    const broken = [
      7,
      null,
      'trait',
      [1, 2],
      { futur: true },
      { id: 'sans-points', tool: 'pen', color: 'currentColor', size: 3 },
      stroke('nan', { points: [{ x: Number.NaN, y: 0, p: 0.5 }] }),
      stroke('sans-taille', { size: '4' }),
      stroke('vide', { points: [] }),
      { ...stroke('x'), id: 12 },
    ];
    const { content, report } = convert({ ink: [...broken, stroke('bon')] });
    expect(report).toMatchObject({ strokes: 1, unreadableInk: broken.length });
    broken.forEach((entry, n) => {
      const item = content.items[n];
      expect(item.type).toBe(UNREADABLE_INK);
      expect(item.entry).toBe(entry);
      expect(typeof item.id === 'string' && item.id).toBeTruthy();
      // Ni un tracé, ni un objet à dessiner : il n'a pas de boîte.
      expect(readStroke(item)).toBeNull();
      expect(readObject(item)).toBeNull();
    });
    expect(content.items.map((item) => item.id)).toEqual([
      'ink~1',
      'ink~2',
      'ink~3',
      'ink~4',
      'ink~5',
      'sans-points',
      'nan',
      'sans-taille',
      'vide',
      'ink~6',
      'bon',
    ]);
  });

  it('ce que le diagramme trace, le tableau le trace : outil, couleur, épaisseur, points', () => {
    const ink = [
      stroke('stylo'),
      stroke('surligneur', { tool: 'highlighter', color: 'rgba(255, 213, 0, 0.5)', size: 18 }),
      stroke('theme', { color: 'currentColor' }),
      // Outil que cette version ne connaît pas : tracé au stylo des deux côtés, jamais réécrit.
      stroke('futur', { tool: 'pinceau', inclinaison: 12 }),
    ];
    const { content, report } = convert({ ink });
    expect(report.strokes).toBe(4);
    expect(readInk(ink)).toHaveLength(4);
    for (const original of ink) {
      const item = byId(content.items, original.id);
      expect(item).toEqual({ ...original, type: 'stroke' });
      const read = readStroke(item)!;
      expect(read.points).toEqual(original.points);
      expect([read.color, read.size]).toEqual([original.color, original.size]);
    }
    expect(readStroke(byId(content.items, 'futur'))).toMatchObject({ tool: 'pen', intact: false });
    expect(readStroke(byId(content.items, 'surligneur'))).toMatchObject({
      tool: 'highlighter',
      intact: true,
    });
  });

  it('un champ du tracé qui a un sens dans le tableau est gardé à part', () => {
    const [item] = itemsOf({
      ink: [stroke('s', { type: 'ancien', z: 'zz', diagram: 1, plus: 2 })],
    });
    expect(item).toMatchObject({ id: 's', type: 'stroke', plus: 2 });
    expect('z' in item).toBe(false);
    expect(item.diagram).toEqual({ type: 'ancien', z: 'zz', diagram: 1 });
  });
});

describe('conversion', () => {
  it('ne modifie pas le diagramme, et rend deux fois le même tableau', () => {
    const source = frozen(
      board({
        nodes: [node('a', 'note'), node('a', 'text'), node('c', 'container')],
        edges: [edge('e', 'a', 'c', { path: 'zigzag' })],
        ink: [stroke('s'), 3],
      }),
    );
    const first = boardToWhiteboard(source);
    expect(boardToWhiteboard(source)).toEqual(first);
  });

  it('un diagramme vide donne un tableau vide', () => {
    const { content, report } = convert({});
    expect(content).toEqual({ schema: 1, background: 'dots', items: [] });
    expect(isPlainReport(report)).toBe(true);
  });

  it('rien ne manque : autant d’objets que de formes, de liens et d’entrées d’encre', () => {
    const source = readDiagram(retroBoard());
    if (!source.ok) throw new Error(source.reason);
    const { content } = boardToWhiteboard(source.diagram);
    expect(content.items).toHaveLength(
      source.diagram.nodes.length + source.diagram.edges.length + source.diagram.ink.length,
    );
  });

  it('un grand tableau (2 000 formes, 1 500 liens, 6 000 tracés) se convertit d’une traite', () => {
    const nodes = Array.from({ length: 2000 }, (_, n) =>
      node(`n${n}`, ['note', 'rounded', 'text', 'container'][n % 4], {
        x: (n % 50) * 220,
        y: Math.floor(n / 50) * 180,
        text: `Forme ${n}`,
      }),
    );
    const edges = Array.from({ length: 1500 }, (_, n) => edge(`e${n}`, `n${n}`, `n${n + 51}`));
    const ink = Array.from({ length: 6000 }, (_, n) =>
      stroke(`s${n}`, {
        points: Array.from({ length: 40 }, (_, k) => ({
          x: n + k * 3,
          y: (n % 90) * 40 + k,
          p: 0.5,
        })),
      }),
    );
    const started = performance.now();
    const { content, report } = convert({ nodes, edges, ink });
    const elapsed = performance.now() - started;
    expect(content.items).toHaveLength(9500);
    expect(report).toMatchObject({
      notes: 500,
      shapes: 500,
      texts: 500,
      frames: 500,
      connectors: 1500,
      strokes: 6000,
      looseConnectors: 0,
      unreadableInk: 0,
    });
    // Large : la mesure fine est faite dans un navigateur (PR du lot). Ici, un garde-fou contre
    // une boucle qui deviendrait quadratique.
    expect(elapsed).toBeLessThan(1500);
  });
});
