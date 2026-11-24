import { AUTO_COLOR, strokePath } from '@/features/ink/drawingSvg';
import { paintOrder } from '@/features/ink/strokes';
import { DIAGRAM_PRINT } from '@/features/theme/contentColors';
import { readInk } from './board';
import { compartments, shapeDef } from './library';
import { facingSides } from './layout';
import { hiddenNodes, mindTree } from './mindmap';
import type { DiagramContent, DiagramEdge, DiagramHue, DiagramNode, Side } from './model';
import { readDiagram, visibleEdges } from './ops';
import { shapeGeometry } from './shapes';

/*
 * Diagramme en SVG autonome (#123) : aperçu du bloc diagramme d'un document et exports (HTML,
 * Markdown, Word, PDF). Aucun script, aucune ressource extérieure, aucune dépendance à React
 * Flow. Deux peintures : `theme` (variables du thème, pour l'écran) et `print` (couleurs fixes de
 * contentColors.ts, pour ce qui sort de l'application).
 */

export type Paint = 'theme' | 'print';

export interface DiagramSvg {
  svg: string;
  width: number;
  height: number;
}

const PADDING = 24;
const HEADER = 28;

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);
const n2 = (v: number) => Math.round(v * 100) / 100;

/** Mélange une couleur `#rrggbb` avec du blanc (`amount` de la couleur). */
function tint(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const mix = (c: number) => Math.round(c * amount + 255 * (1 - amount));
  return `#${[n >> 16, (n >> 8) & 255, n & 255]
    .map((c) => mix(c).toString(16).padStart(2, '0'))
    .join('')}`;
}

interface Colors {
  fill: (hue?: DiagramHue | null, shape?: string) => string;
  stroke: (hue?: DiagramHue | null) => string;
  text: string;
  edge: (hue?: DiagramHue | null) => string;
  labelBg: string;
  ink: string;
}

function colors(paint: Paint): Colors {
  if (paint === 'print') {
    const hue = (h: DiagramHue) => DIAGRAM_PRINT.hues[h];
    return {
      fill: (h, shape) =>
        h ? tint(hue(h), 0.16) : shape === 'note' ? DIAGRAM_PRINT.note : DIAGRAM_PRINT.fill,
      stroke: (h) => (h ? hue(h) : DIAGRAM_PRINT.stroke),
      text: DIAGRAM_PRINT.text,
      edge: (h) => (h ? hue(h) : DIAGRAM_PRINT.stroke),
      labelBg: DIAGRAM_PRINT.fill,
      ink: DIAGRAM_PRINT.text,
    };
  }
  const hue = (h: DiagramHue) => `var(--hue-${h})`;
  return {
    fill: (h, shape) =>
      h
        ? `color-mix(in srgb, ${hue(h)} 16%, var(--bg-elev))`
        : shape === 'note'
          ? 'color-mix(in srgb, var(--hue-yellow) 18%, var(--bg-elev))'
          : 'var(--bg-elev)',
    stroke: (h) => (h ? hue(h) : 'var(--text-muted)'),
    text: 'var(--text)',
    edge: (h) => (h ? hue(h) : 'var(--text-muted)'),
    labelBg: 'var(--bg)',
    ink: 'var(--text)',
  };
}

/** Lignes d'un texte coupées pour tenir dans `width` (largeur moyenne d'un signe estimée). */
export function wrapText(text: string, width: number, fontSize: number): string[] {
  const perLine = Math.max(1, Math.floor(width / (fontSize * 0.55)));
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    let line = '';
    for (const word of raw.split(/\s+/).filter(Boolean)) {
      if (!line) line = word;
      else if (line.length + 1 + word.length <= perLine) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
      while (line.length > perLine) {
        lines.push(line.slice(0, perLine));
        line = line.slice(perLine);
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Bloc de texte centré sur `(cx, cy)` (ou aligné à gauche depuis `cx`). */
function textBlock(
  lines: string[],
  cx: number,
  cy: number,
  fontSize: number,
  fill: string,
  { bold = false, start = false } = {},
): string {
  if (!lines.some((l) => l)) return '';
  const lineHeight = fontSize * 1.3;
  // Ligne de base calée à la main (`dominant-baseline` n'est pas lu par tous les moteurs PDF).
  const top = cy - ((lines.length - 1) * lineHeight) / 2 + fontSize * 0.35;
  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${n2(cx)}" y="${n2(top + i * lineHeight)}">${escapeXml(line)}</tspan>`,
    )
    .join('');
  return `<text font-size="${fontSize}" fill="${fill}"${bold ? ' font-weight="bold"' : ''} text-anchor="${start ? 'start' : 'middle'}">${tspans}</text>`;
}

function nodeSvg(node: DiagramNode, c: Colors): string {
  const def = shapeDef(node.shape);
  const geometry = shapeGeometry(node.shape, node.width, node.height);
  const hue = node.style?.hue ?? null;
  const fontSize = node.style?.fontSize ?? 14;
  const bold = !!node.style?.bold;
  const fill = geometry.ghost ? 'none' : c.fill(hue, node.shape);
  const stroke = geometry.ghost ? 'none' : c.stroke(hue);
  const width = geometry.thick ? 3 : 1.5;
  const dash = geometry.dashed ? ' stroke-dasharray="6 4"' : '';
  const parts = [
    `<path d="${geometry.outline}" fill="${node.shape === 'container' ? 'none' : fill}" stroke="${stroke}" stroke-width="${width}"${dash}/>`,
  ];
  if (geometry.solid) parts.push(`<path d="${geometry.solid}" fill="${c.stroke(hue)}"/>`);
  if (geometry.detail)
    parts.push(
      `<path d="${geometry.detail}" fill="none" stroke="${c.stroke(hue)}" stroke-width="1.5"/>`,
    );

  const text = node.text;
  const pad = geometry.pad ?? {
    top: geometry.inset.y,
    right: geometry.inset.x,
    bottom: geometry.inset.y,
    left: geometry.inset.x,
  };
  const inner = Math.max(8, node.width - pad.left - pad.right);
  switch (def.layout) {
    case 'below':
    case 'icon': {
      const lines = wrapText(text, Math.max(node.width, 120), fontSize);
      const lineHeight = fontSize * 1.3;
      parts.push(
        textBlock(
          lines,
          node.width / 2,
          node.height + 6 + (lines.length * lineHeight) / 2,
          fontSize,
          c.text,
          { bold },
        ),
      );
      break;
    }
    case 'header': {
      const box = geometry.textBox ?? { x: 0, y: 0, width: node.width, height: HEADER };
      parts.push(
        textBlock(
          wrapText(text, box.width - 16, 12).slice(0, 2),
          box.x + 8,
          box.y + Math.min(box.height, HEADER) / 2,
          12,
          c.text,
          { bold, start: true },
        ),
      );
      break;
    }
    case 'compartments': {
      const [title, ...sections] = compartments(text);
      let y = pad.top + fontSize;
      parts.push(textBlock([title], node.width / 2, y, fontSize, c.text, { bold: true }));
      y += fontSize;
      for (const section of sections) {
        parts.push(
          `<path d="M0,${n2(y)} H${node.width}" stroke="${c.stroke(hue)}" stroke-width="1"/>`,
        );
        const lines = section.split('\n');
        y += 6 + (fontSize * 1.3) / 2;
        parts.push(
          textBlock(
            lines,
            pad.left,
            y + ((lines.length - 1) * fontSize * 1.3) / 2,
            fontSize - 1,
            c.text,
            { start: true },
          ),
        );
        y += lines.length * fontSize * 1.3;
      }
      break;
    }
    case 'band': {
      const box = geometry.textBox ?? { x: 0, y: 0, width: HEADER, height: node.height };
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      parts.push(
        `<g transform="rotate(-90 ${n2(cx)} ${n2(cy)})">${textBlock([text.replace(/\n/g, ' ')], cx, cy, 12, c.text, { bold })}</g>`,
      );
      break;
    }
    case 'start':
      parts.push(
        textBlock(wrapText(text, inner, fontSize), pad.left, node.height / 2, fontSize, c.text, {
          bold,
          start: true,
        }),
      );
      break;
    default: {
      const box = geometry.textBox;
      const lines = wrapText(text, box ? box.width - 8 : inner, fontSize);
      const cx = box ? box.x + box.width / 2 : pad.left + inner / 2;
      const cy = box ? box.y + box.height / 2 : pad.top + (node.height - pad.top - pad.bottom) / 2;
      parts.push(textBlock(lines, cx, cy, fontSize, c.text, { bold }));
    }
  }
  return `<g transform="translate(${n2(node.x)} ${n2(node.y)})">${parts.join('')}</g>`;
}

/** Point d'accroche d'un côté d'une forme, et direction sortante. */
function anchor(node: DiagramNode, side: Side): { x: number; y: number; dx: number; dy: number } {
  switch (side) {
    case 'top':
      return { x: node.x + node.width / 2, y: node.y, dx: 0, dy: -1 };
    case 'bottom':
      return { x: node.x + node.width / 2, y: node.y + node.height, dx: 0, dy: 1 };
    case 'left':
      return { x: node.x, y: node.y + node.height / 2, dx: -1, dy: 0 };
    default:
      return { x: node.x + node.width, y: node.y + node.height / 2, dx: 1, dy: 0 };
  }
}

/** Tracé d'un connecteur : droit, à angles droits ou courbe ; renvoie aussi le milieu et la fin. */
export function edgePath(
  edge: DiagramEdge,
  from: DiagramNode,
  to: DiagramNode,
): {
  d: string;
  mid: { x: number; y: number };
  end: { x: number; y: number; angle: number };
  start: { x: number; y: number; angle: number };
} {
  const sides = facingSides(from, to);
  const a = anchor(from, edge.sourceSide ?? sides.sourceSide);
  const b = anchor(to, edge.targetSide ?? sides.targetSide);
  const angleOf = (dx: number, dy: number) => Math.atan2(dy, dx);
  if (edge.path === 'straight') {
    const angle = angleOf(b.x - a.x, b.y - a.y);
    return {
      d: `M${n2(a.x)},${n2(a.y)} L${n2(b.x)},${n2(b.y)}`,
      mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      end: { x: b.x, y: b.y, angle },
      start: { x: a.x, y: a.y, angle: angle + Math.PI },
    };
  }
  if (edge.path === 'curve') {
    const reach = Math.max(40, Math.hypot(b.x - a.x, b.y - a.y) / 3);
    const c1 = { x: a.x + a.dx * reach, y: a.y + a.dy * reach };
    const c2 = { x: b.x + b.dx * reach, y: b.y + b.dy * reach };
    return {
      d: `M${n2(a.x)},${n2(a.y)} C${n2(c1.x)},${n2(c1.y)} ${n2(c2.x)},${n2(c2.y)} ${n2(b.x)},${n2(b.y)}`,
      mid: {
        x: (a.x + 3 * c1.x + 3 * c2.x + b.x) / 8,
        y: (a.y + 3 * c1.y + 3 * c2.y + b.y) / 8,
      },
      end: { x: b.x, y: b.y, angle: angleOf(-b.dx, -b.dy) },
      start: { x: a.x, y: a.y, angle: angleOf(-a.dx, -a.dy) },
    };
  }
  // À angles droits : on sort de chaque forme de 20 px, puis on se rejoint à mi-chemin.
  const out = 20;
  const p1 = { x: a.x + a.dx * out, y: a.y + a.dy * out };
  const p2 = { x: b.x + b.dx * out, y: b.y + b.dy * out };
  const horizontalFirst = a.dx !== 0;
  const points = horizontalFirst
    ? [a, p1, { x: (p1.x + p2.x) / 2, y: p1.y }, { x: (p1.x + p2.x) / 2, y: p2.y }, p2, b]
    : [a, p1, { x: p1.x, y: (p1.y + p2.y) / 2 }, { x: p2.x, y: (p1.y + p2.y) / 2 }, p2, b];
  return {
    d: `M${points.map((p) => `${n2(p.x)},${n2(p.y)}`).join(' L')}`,
    mid: { x: (points[2].x + points[3].x) / 2, y: (points[2].y + points[3].y) / 2 },
    end: { x: b.x, y: b.y, angle: angleOf(-b.dx, -b.dy) },
    start: { x: a.x, y: a.y, angle: angleOf(-a.dx, -a.dy) },
  };
}

/** Pointe de flèche pleine en `(x, y)`, orientée selon `angle`. */
function arrowHead(x: number, y: number, angle: number, color: string): string {
  const size = 9;
  const left = { x: x - size * Math.cos(angle - 0.45), y: y - size * Math.sin(angle - 0.45) };
  const right = { x: x - size * Math.cos(angle + 0.45), y: y - size * Math.sin(angle + 0.45) };
  return `<path d="M${n2(x)},${n2(y)} L${n2(left.x)},${n2(left.y)} L${n2(right.x)},${n2(right.y)} Z" fill="${color}"/>`;
}

function edgeSvg(
  edge: DiagramEdge,
  from: DiagramNode,
  to: DiagramNode,
  c: Colors,
  hue: DiagramHue | null,
): string {
  const { d, mid, end, start } = edgePath(edge, from, to);
  const color = c.edge(hue);
  const parts = [
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="${edge.arrow === 'none' && hue ? 2.5 : 1.5}"${edge.dashed ? ' stroke-dasharray="6 4"' : ''}/>`,
  ];
  if (edge.arrow !== 'none') parts.push(arrowHead(end.x, end.y, end.angle, color));
  if (edge.arrow === 'both') parts.push(arrowHead(start.x, start.y, start.angle, color));
  if (edge.label) {
    const width = edge.label.length * 12 * 0.55 + 12;
    parts.push(
      `<rect x="${n2(mid.x - width / 2)}" y="${n2(mid.y - 10)}" width="${n2(width)}" height="20" rx="4" fill="${c.labelBg}"/>`,
      textBlock([edge.label], mid.x, mid.y, 12, c.text),
    );
  }
  return parts.join('');
}

/** Boîte qui englobe un diagramme (formes, encre), marges comprises ; `null` s'il est vide. */
function extent(nodes: DiagramNode[], ink: ReturnType<typeof readInk>) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const grow = (x: number, y: number) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  for (const n of nodes) {
    grow(n.x, n.y);
    // Texte sous la forme (évènement, pictogramme) : un peu de place en dessous.
    const below = ['below', 'icon'].includes(shapeDef(n.shape).layout) ? 40 : 0;
    grow(n.x + n.width, n.y + n.height + below);
  }
  for (const s of ink)
    for (const p of s.points) {
      grow(p.x - s.size, p.y - s.size);
      grow(p.x + s.size, p.y + s.size);
    }
  return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
}

/**
 * Diagramme en SVG autonome. Une carte mentale ne montre pas les branches repliées, comme à
 * l'écran ; ses connecteurs prennent la couleur de leur branche.
 */
export function diagramSvg(diagram: DiagramContent, paint: Paint = 'theme'): DiagramSvg | null {
  const c = colors(paint);
  const mind = diagram.mode === 'mindmap' ? mindTree(diagram) : null;
  const hidden = mind ? hiddenNodes(mind) : new Set<string>();
  const nodes = diagram.nodes.filter((n) => !hidden.has(n.id));
  const ink = readInk(diagram.ink);
  const box = extent(nodes, ink);
  if (!box) return null;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const edges = visibleEdges(diagram)
    .filter((e) => byId.has(e.source) && byId.has(e.target))
    .map((e) => {
      const hue = e.hue ?? (mind ? (byId.get(e.target)?.style?.hue ?? null) : null);
      return edgeSvg(e, byId.get(e.source)!, byId.get(e.target)!, c, hue);
    });
  const strokes = paintOrder(ink).map((s) => {
    const fill = s.color === AUTO_COLOR ? c.ink : s.color;
    return `<path d="${strokePath(s)}" fill="${fill}"${s.tool === 'highlighter' ? ' fill-opacity="0.35"' : ''}/>`;
  });
  // Cadres et conteneurs d'abord : ils passent sous les autres formes.
  const ordered = [
    ...nodes.filter((n) => n.shape === 'container'),
    ...nodes.filter((n) => n.shape !== 'container'),
  ];
  const width = Math.ceil(box.maxX - box.minX + PADDING * 2);
  const height = Math.ceil(box.maxY - box.minY + PADDING * 2);
  const shift = `translate(${n2(PADDING - box.minX)} ${n2(PADDING - box.minY)})`;
  const body = `<g transform="${shift}" font-family="Inter, system-ui, sans-serif">${edges.join('')}${ordered
    .map((n) => nodeSvg(n, c))
    .join('')}${strokes.join('')}</g>`;
  return {
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`,
    width,
    height,
  };
}

/** SVG en adresse `data:` (base64 de l'UTF-8 : les textes accentués passent). */
export function svgDataUrl(svg: string): string {
  const bytes = new TextEncoder().encode(svg);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(binary)}`;
}

/** Diagramme d'un bloc de document, prêt à exporter (couleurs d'impression) ; `null` s'il est vide ou illisible. */
export function diagramNodeSvg(attrs: Record<string, unknown> | undefined): DiagramSvg | null {
  const read = readDiagram(attrs?.diagram ?? null);
  return read.ok ? diagramSvg(read.diagram, 'print') : null;
}

/**
 * Page Diagramme exportée (SVG, PNG, PDF ; #124) : couleurs d'impression. Un diagramme vide ou
 * illisible donne une image blanche, jamais une erreur.
 */
export function pageDiagramSvg(content: unknown): DiagramSvg {
  const read = readDiagram(content);
  const out = read.ok ? diagramSvg(read.diagram, 'print') : null;
  return (
    out ?? {
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" width="200" height="100"></svg>',
      width: 200,
      height: 100,
    }
  );
}
