import { shapeDef, type ShapeId } from './library';
import type { DiagramContent, DiagramEdge, DiagramNode, Side } from './model';
import { emptyDiagram, snap } from './ops';

/*
 * Conversion d'un diagramme Mermaid en diagramme Inkoi (#123) : organigrammes et logigrammes
 * (`flowchart` / `graph`). Formes, textes, liens (étiquettes, pointillés, sans flèche) et sens
 * de lecture ; la mise en page est refaite par couches, comme le ferait Mermaid. Les autres
 * types (séquence, Gantt…) ne se convertissent pas : leur bloc Mermaid reste tel quel.
 */

type Direction = 'TB' | 'BT' | 'LR' | 'RL';

interface Parsed {
  direction: Direction;
  nodes: Map<string, { text: string; shape: ShapeId }>;
  edges: { source: string; target: string; label?: string; dashed?: boolean; arrow: boolean }[];
}

/** Formes Mermaid : délimiteurs (du plus long au plus court) → forme de la bibliothèque. */
const SHAPES: [string, string, ShapeId][] = [
  ['(((', ')))', 'circle'],
  ['((', '))', 'circle'],
  ['([', '])', 'flowTerminator'],
  ['[[', ']]', 'rectangle'],
  ['[(', ')]', 'cylinder'],
  ['{{', '}}', 'hexagon'],
  ['[/', '/]', 'parallelogram'],
  ['[\\', '\\]', 'parallelogram'],
  ['[/', '\\]', 'trapezoid'],
  ['[', ']', 'rectangle'],
  ['(', ')', 'rounded'],
  ['{', '}', 'diamond'],
  ['>', ']', 'rectangle'],
];

/** Texte d'une forme : guillemets ôtés, `<br>` en retour à la ligne, entités courantes. */
function cleanText(raw: string): string {
  let text = raw.trim();
  if (text.length >= 2 && text.startsWith('"') && text.endsWith('"')) text = text.slice(1, -1);
  return text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/#quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim();
}

const ID = /^[\p{L}\p{N}_]+(?:-[\p{L}\p{N}_]+)*/u;

/** Lit une forme en tête de `src` : identifiant, puis délimiteurs facultatifs. */
function readNode(
  src: string,
): { id: string; text?: string; shape?: ShapeId; rest: string } | null {
  const match = ID.exec(src);
  if (!match) return null;
  const id = match[0];
  let rest = src.slice(id.length);
  for (const [open, close, shape] of SHAPES) {
    if (!rest.startsWith(open)) continue;
    const end = rest.indexOf(close, open.length);
    if (end < 0) continue;
    const text = cleanText(rest.slice(open.length, end));
    rest = rest.slice(end + close.length);
    return { id, text, shape, rest: rest.replace(/^:::[\w-]+/, '') };
  }
  return { id, rest: rest.replace(/^:::[\w-]+/, '') };
}

/** Lien en tête de `src` : `-->`, `---`, `-.->`, `==>`, avec `|texte|` ou `-- texte -->`. */
function readLink(
  src: string,
): { label?: string; dashed: boolean; arrow: boolean; rest: string } | null {
  const text =
    /^\s*(--|==|-\.)\s*([^|>\-=.][^>]*?)\s*(-{2,}>|={2,}>|\.-+>|-{3,}|={3,}|\.-+)\s*/.exec(src);
  if (text) {
    return {
      label: cleanText(text[2]),
      dashed: text[1] === '-.',
      arrow: text[3].endsWith('>'),
      rest: src.slice(text[0].length),
    };
  }
  const link = /^\s*<?(-{2,}|={2,}|-\.+-)(>|o|x)?\s*(?:\|([^|]*)\|)?\s*/.exec(src);
  if (!link || (!link[2] && link[1].length < 3 && !link[1].includes('.'))) return null;
  return {
    label: link[3] !== undefined ? cleanText(link[3]) : undefined,
    dashed: link[1].includes('.'),
    arrow: link[2] === '>',
    rest: src.slice(link[0].length),
  };
}

/** Lit un flowchart Mermaid ; `null` pour un autre type de diagramme. */
export function parseMermaid(code: string): Parsed | null {
  const lines = code
    .split(/\n/)
    .map((l) => l.replace(/%%.*$/, '').trim())
    .filter(Boolean);
  const header = /^(flowchart|graph)(?:\s+(TB|TD|BT|RL|LR))?\s*;?$/i.exec(lines[0] ?? '');
  if (!header) return null;
  const dir = (header[2] ?? 'TB').toUpperCase();
  const parsed: Parsed = {
    direction: (dir === 'TD' ? 'TB' : dir) as Direction,
    nodes: new Map(),
    edges: [],
  };
  const declare = (n: { id: string; text?: string; shape?: ShapeId }) => {
    const known = parsed.nodes.get(n.id);
    if (!known) parsed.nodes.set(n.id, { text: n.text ?? n.id, shape: n.shape ?? 'rectangle' });
    else if (n.text !== undefined)
      parsed.nodes.set(n.id, { text: n.text, shape: n.shape ?? known.shape });
  };
  const ignored = /^(subgraph|end$|direction|classDef|class |style |linkStyle|click )/;
  for (const statement of lines.slice(1).flatMap((l) => l.split(';'))) {
    let src = statement.trim();
    if (!src || ignored.test(src)) continue;
    // Groupe de formes : `A & B --> C`.
    const group = (): string[] => {
      const ids: string[] = [];
      for (;;) {
        const node = readNode(src);
        if (!node) return ids;
        declare(node);
        ids.push(node.id);
        src = node.rest.trimStart();
        if (!src.startsWith('&')) return ids;
        src = src.slice(1).trimStart();
      }
    };
    let from = group();
    while (from.length && src) {
      const link = readLink(src);
      if (!link) break;
      src = link.rest;
      const to = group();
      if (!to.length) break;
      for (const source of from)
        for (const target of to)
          parsed.edges.push({
            source,
            target,
            label: link.label,
            dashed: link.dashed,
            arrow: link.arrow,
          });
      from = to;
    }
  }
  return parsed;
}

/** Couche de chaque forme : la plus longue chaîne depuis une source (les retours en arrière sont ignorés). */
function ranks(ids: string[], edges: Parsed['edges']): Map<string, number> {
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
  // Arêtes qui remontent (boucles) : repérées par un parcours en profondeur, puis ignorées.
  const state = new Map<string, 1 | 2>();
  const back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 1);
    for (const next of out.get(id) ?? []) {
      if (state.get(next) === 1) back.add(`${id}→${next}`);
      else if (!state.has(next)) visit(next);
    }
    state.set(id, 2);
  };
  for (const id of ids) if (!state.has(id)) visit(id);
  const rank = new Map(ids.map((id) => [id, 0]));
  // Relaxation : au plus `ids.length` passes sur un graphe sans boucle.
  for (let pass = 0; pass < ids.length; pass++) {
    let changed = false;
    for (const e of edges) {
      if (back.has(`${e.source}→${e.target}`) || e.source === e.target) continue;
      const next = rank.get(e.source)! + 1;
      if (next > rank.get(e.target)!) {
        rank.set(e.target, next);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return rank;
}

const RANK_GAP = 72;
const ITEM_GAP = 40;

/** Convertit un flowchart Mermaid en diagramme ; `null` pour un type non pris en charge ou vide. */
export function mermaidToDiagram(code: string): DiagramContent | null {
  const parsed = parseMermaid(code);
  if (!parsed || !parsed.nodes.size) return null;
  const ids = [...parsed.nodes.keys()];
  const rank = ranks(ids, parsed.edges);
  const vertical = parsed.direction === 'TB' || parsed.direction === 'BT';
  // Taille de chaque forme : celle de la bibliothèque, élargie pour son texte.
  const size = new Map(
    ids.map((id) => {
      const { text, shape } = parsed.nodes.get(id)!;
      const def = shapeDef(shape);
      const longest = Math.max(...text.split('\n').map((l) => l.length));
      const width = snap(Math.min(260, Math.max(def.width, longest * 7.6 + 40)));
      const height = shape === 'circle' ? width : def.height;
      return [id, { width, height }] as const;
    }),
  );
  // Couches, dans l'ordre d'apparition puis au barycentre des parents (moins de croisements).
  const layers: string[][] = [];
  for (const id of ids) (layers[rank.get(id)!] ??= []).push(id);
  const order = new Map<string, number>();
  layers.forEach((layer, r) => {
    if (r > 0) {
      const weight = (id: string) => {
        const parents = parsed.edges.filter((e) => e.target === id && order.has(e.source));
        return parents.length
          ? parents.reduce((sum, e) => sum + order.get(e.source)!, 0) / parents.length
          : Infinity;
      };
      layer.sort((a, b) => weight(a) - weight(b));
    }
    layer.forEach((id, i) => order.set(id, i));
  });
  // Position : les couches se suivent dans le sens de lecture, chacune centrée sur l'axe.
  const across = (id: string) => (vertical ? size.get(id)!.width : size.get(id)!.height);
  const along = (id: string) => (vertical ? size.get(id)!.height : size.get(id)!.width);
  const nodes: DiagramNode[] = [];
  let offset = 0;
  const flip = parsed.direction === 'BT' || parsed.direction === 'RL';
  const thickness = layers.map((layer) => Math.max(...(layer ?? []).map(along), 0));
  const total = thickness.reduce((s, t) => s + t, 0) + RANK_GAP * Math.max(0, layers.length - 1);
  layers.forEach((layer, r) => {
    const span = layer.reduce((s, id, i) => s + across(id) + (i ? ITEM_GAP : 0), 0);
    let side = -span / 2;
    for (const id of layer) {
      const { width, height } = size.get(id)!;
      const main = flip ? total - offset - thickness[r] : offset;
      // Centré sur l'épaisseur de sa couche.
      const lead = main + (thickness[r] - along(id)) / 2;
      const x = vertical ? side : lead;
      const y = vertical ? lead : side;
      const { text, shape } = parsed.nodes.get(id)!;
      nodes.push({ id, shape, x: snap(x), y: snap(y), width, height, text });
      side += across(id) + ITEM_GAP;
    }
    offset += thickness[r] + RANK_GAP;
  });
  const sides: [Side, Side] = vertical
    ? flip
      ? ['top', 'bottom']
      : ['bottom', 'top']
    : flip
      ? ['left', 'right']
      : ['right', 'left'];
  const edges: DiagramEdge[] = parsed.edges.map((e, i) => {
    const backward = rank.get(e.target)! <= rank.get(e.source)!;
    return {
      id: `m${i + 1}`,
      source: e.source,
      target: e.target,
      // Un lien qui remonte part et arrive par les côtés, pour ne pas traverser les formes.
      sourceSide: backward ? (vertical ? 'right' : 'bottom') : sides[0],
      targetSide: backward ? (vertical ? 'right' : 'bottom') : sides[1],
      path: 'step',
      ...(e.label && { label: e.label }),
      ...(e.dashed && { dashed: true }),
      ...(!e.arrow && { arrow: 'none' as const }),
    };
  });
  // Origine en haut à gauche du dessin.
  const minX = Math.min(...nodes.map((n) => n.x));
  const minY = Math.min(...nodes.map((n) => n.y));
  return {
    ...emptyDiagram('flow'),
    nodes: nodes.map((n) => ({ ...n, x: n.x - minX, y: n.y - minY })),
    edges,
    viewport: { x: 40, y: 40, zoom: 1 },
  };
}
