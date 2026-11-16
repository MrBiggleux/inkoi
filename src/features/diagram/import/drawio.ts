import { inflateSync, strFromU8 } from 'fflate';
import { t } from '@/i18n';
import type { ShapeId } from '../library';
import type { DiagramEdge, DiagramNode, EdgePath, Side } from '../model';
import {
  htmlToText,
  ImportError,
  nearestHue,
  shapeFromName,
  type ImportedDiagram,
  type ImportPage,
} from './common';

/*
 * Import draw.io / diagrams.net : `.drawio`, `.xml` et `.drawio.svg` (le fichier est rangé dans
 * l'attribut `content` du SVG). Un fichier `mxfile` contient une ou plusieurs pages
 * (`<diagram>`), chacune un `mxGraphModel` en clair, ou compressé (DEFLATE brut, base64,
 * encodage d'URL). Les formes (`vertex`) et connecteurs (`edge`) sont des `mxCell` dont la
 * géométrie est relative au parent (groupe, couloir).
 */

type Style = Record<string, string> & { _name?: string };

/** `rounded=1;whiteSpace=wrap;ellipse` : clés et valeurs, et le nom de base (`ellipse`). */
export function parseStyle(style: string | null): Style {
  const result: Style = {};
  for (const part of (style ?? '').split(';')) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq < 0) result._name ??= part;
    else result[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return result;
}

const parseXml = (text: string): Document => {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new ImportError('invalid');
  return doc;
};

/** Page compressée : base64 → DEFLATE brut → texte encodé pour les URL. */
function inflatePage(data: string): string {
  const bytes = Uint8Array.from(atob(data.trim()), (c) => c.charCodeAt(0));
  return decodeURIComponent(strFromU8(inflateSync(bytes)));
}

/** Pages d'un fichier draw.io. */
export function readDrawio(text: string): ImportPage[] {
  let doc = parseXml(text);
  // `.drawio.svg` : le fichier draw.io est dans l'attribut `content` de la racine.
  if (doc.documentElement.localName === 'svg') {
    const content = doc.documentElement.getAttribute('content');
    if (!content) throw new ImportError('unsupported');
    doc = parseXml(content);
  }
  const root = doc.documentElement;
  if (root.localName === 'mxGraphModel')
    return [{ name: t('diagram.import.pageName', { number: 1 }), read: () => readModel(root) }];
  if (root.localName !== 'mxfile') throw new ImportError('unsupported');
  const pages = [...root.getElementsByTagName('diagram')].map((diagram, index) => ({
    name: diagram.getAttribute('name') || t('diagram.import.pageName', { number: index + 1 }),
    read: () => {
      const inline = diagram.getElementsByTagName('mxGraphModel')[0];
      if (inline) return readModel(inline);
      const data = diagram.textContent ?? '';
      if (!data.trim()) return { nodes: [], edges: [], skipped: 0 };
      return readModel(parseXml(inflatePage(data)).documentElement);
    },
  }));
  if (!pages.length) throw new ImportError('empty');
  return pages;
}

interface Cell {
  id: string;
  parent: string | null;
  vertex: boolean;
  edge: boolean;
  value: string;
  style: Style;
  source: string | null;
  target: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  relative: boolean;
}

/** Cellules du modèle ; une cellule enveloppée (`UserObject`, `object`) prend leur id et libellé. */
function cellsOf(model: Element): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  for (const element of model.getElementsByTagName('mxCell')) {
    const wrapper = element.parentElement;
    const wrapped = wrapper && /^(UserObject|object)$/.test(wrapper.localName) ? wrapper : null;
    const id = (wrapped ?? element).getAttribute('id');
    if (!id) continue;
    const geometry = [...element.children].find((c) => c.localName === 'mxGeometry');
    const num = (name: string) => Number(geometry?.getAttribute(name) ?? 0) || 0;
    cells.set(id, {
      id,
      parent: element.getAttribute('parent'),
      vertex: element.getAttribute('vertex') === '1',
      edge: element.getAttribute('edge') === '1',
      value: (wrapped ? wrapped.getAttribute('label') : element.getAttribute('value')) ?? '',
      style: parseStyle(element.getAttribute('style')),
      source: element.getAttribute('source'),
      target: element.getAttribute('target'),
      x: num('x'),
      y: num('y'),
      width: num('width'),
      height: num('height'),
      relative: geometry?.getAttribute('relative') === '1',
    });
  }
  return cells;
}

const FLOWCHART: Record<string, ShapeId> = {
  decision: 'diamond',
  process: 'rectangle',
  terminator: 'flowTerminator',
  start_1: 'flowTerminator',
  start_2: 'flowTerminator',
  data: 'parallelogram',
  document: 'document',
  multi_document: 'flowMultiDocument',
  database: 'cylinder',
  direct_data: 'flowDirectData',
  stored_data: 'flowStoredData',
  internal_storage: 'flowInternalStorage',
  predefined_process: 'flowPredefined',
  manual_input: 'flowManualInput',
  manual_operation: 'flowManualOperation',
  preparation: 'hexagon',
  delay: 'flowDelay',
  display: 'flowDisplay',
  off_page_reference: 'flowOffPage',
  on_page_reference: 'circle',
  merge_or_storage: 'flowMerge',
  extract_or_measurement: 'triangle',
  sort: 'flowSort',
  collate: 'flowCollate',
  summing_function: 'flowSummingJunction',
  or: 'flowOr',
  loop_limit: 'flowLoopLimit',
  paper_tape: 'flowPunchedTape',
  card: 'flowCard',
  annotation_1: 'bpmnAnnotation',
  annotation_2: 'bpmnAnnotation',
};

const BASIC: Record<string, ShapeId> = {
  rhombus: 'diamond',
  ellipse: 'ellipse',
  doubleellipse: 'erMultivalued',
  triangle: 'triangle',
  cylinder: 'cylinder',
  cylinder3: 'cylinder',
  datastore: 'bpmnDataStore',
  document: 'document',
  note: 'note',
  card: 'flowCard',
  cloud: 'cloud',
  hexagon: 'hexagon',
  parallelogram: 'parallelogram',
  trapezoid: 'trapezoid',
  process: 'flowPredefined',
  step: 'step',
  singlearrow: 'arrowRight',
  doublearrow: 'arrowBoth',
  callout: 'callout',
  umlactor: 'umlActor',
  umllifeline: 'umlLifeline',
  umlframe: 'container',
  actor: 'umlActor',
  text: 'text',
  cross: 'cross',
  plus: 'cross',
  star: 'star',
  'mxgraph.basic.star': 'star',
  'mxgraph.basic.octagon2': 'octagon',
  'mxgraph.basic.pentagon': 'pentagon',
  'mxgraph.arrows2.arrow': 'arrowRight',
  'mxgraph.arrows2.twowayarrow': 'arrowBoth',
  'mxgraph.basic.rect': 'rectangle',
};

/** Forme de la bibliothèque pour un style draw.io. */
export function drawioShape(style: Style, width: number, height: number): ShapeId {
  const name = (style.shape ?? style._name ?? '').toLowerCase();
  const flow = /^mxgraph\.flowchart\.(.+)$/.exec(name)?.[1];
  if (flow) return FLOWCHART[flow.replace(/-/g, '_')] ?? shapeFromName(flow) ?? 'rectangle';
  if (name.startsWith('mxgraph.bpmn')) {
    if (name.includes('gateway')) {
      const type = (style.gwType ?? style.symbol ?? '').toLowerCase();
      return type.includes('parallel')
        ? 'bpmnParallel'
        : type.includes('inclusive')
          ? 'bpmnInclusive'
          : type.includes('event')
            ? 'bpmnEventBased'
            : 'bpmnExclusive';
    }
    const outline = (style.outline ?? '').toLowerCase();
    if (outline === 'end') return 'bpmnEnd';
    if (outline === 'standard' || outline === 'eventint' || outline === 'eventnonint')
      return outline === 'standard' ? 'bpmnStart' : 'bpmnIntermediate';
    if (outline) return 'bpmnIntermediate';
    if (name.includes('task')) return 'bpmnTask';
    if (name.includes('data')) return 'bpmnDataObject';
    return shapeFromName(name.split('.').pop()) ?? 'bpmnTask';
  }
  if (name === 'ellipse' && Math.abs(width - height) < 2) return 'circle';
  if (name === 'triangle' && style.direction === 'south') return 'flowMerge';
  if (name === 'swimlane') return 'container';
  if (BASIC[name]) return BASIC[name];
  // Bibliothèques de pictogrammes (Cisco, AWS, Azure, réseau…) : par mots-clés.
  if (name.startsWith('mxgraph.')) {
    const found = shapeFromName(name.split('.').slice(1).join(' ').replace(/_/g, ' '));
    if (found) return found;
  }
  return style.rounded === '1' ? 'rounded' : 'rectangle';
}

const side = (x: string | undefined, y: string | undefined): Side | undefined => {
  if (x === undefined && y === undefined) return undefined;
  const fx = Number(x ?? 0.5);
  const fy = Number(y ?? 0.5);
  if (fx <= 0.05) return 'left';
  if (fx >= 0.95) return 'right';
  if (fy <= 0.05) return 'top';
  if (fy >= 0.95) return 'bottom';
  return undefined;
};

const noArrow = (value: string | undefined) => value === 'none' || value === '';

/** Formes et connecteurs d'une page. */
export function readModel(model: Element): ImportedDiagram {
  const cells = cellsOf(model);
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  let skipped = 0;
  // Position absolue : la géométrie d'une forme est relative à son parent quand c'est une forme.
  const origin = (id: string | null): { x: number; y: number } => {
    const parent = id ? cells.get(id) : undefined;
    if (!parent?.vertex) return { x: 0, y: 0 };
    const above = origin(parent.parent);
    return { x: above.x + parent.x, y: above.y + parent.y };
  };
  // Classes UML de draw.io : un couloir à pile (`stackLayout`) dont les enfants sont les lignes.
  const stacks = new Set(
    [...cells.values()]
      .filter((c) => c.vertex && c.style.childLayout === 'stackLayout')
      .map((c) => c.id),
  );
  const stackText = new Map<string, string[]>();
  const edgeLabels = new Map<string, string[]>();

  for (const cell of cells.values()) {
    if (!cell.vertex) continue;
    const text = cell.style.html === '1' ? htmlToText(cell.value) : cell.value;
    const parent = cell.parent ? cells.get(cell.parent) : undefined;
    if (parent?.edge) {
      if (text) edgeLabels.set(parent.id, [...(edgeLabels.get(parent.id) ?? []), text]);
      continue;
    }
    if (parent && stacks.has(parent.id)) {
      // Ligne d'une classe : un séparateur (`line`) ouvre une nouvelle section.
      const lines = stackText.get(parent.id) ?? [];
      lines.push(cell.style._name === 'line' || cell.style.shape === 'line' ? '--' : text);
      stackText.set(parent.id, lines);
      continue;
    }
    if (
      cell.style._name === 'group' ||
      cell.style.shape === 'image' ||
      cell.style._name === 'image'
    ) {
      if (cell.style._name !== 'group') skipped++;
      continue;
    }
    const at = origin(cell.parent);
    const shape = stacks.has(cell.id)
      ? 'umlClass'
      : drawioShape(cell.style, cell.width, cell.height);
    const hue = nearestHue(cell.style.fillColor) ?? nearestHue(cell.style.strokeColor);
    const fontSize = Number(cell.style.fontSize);
    // Classe UML : le titre est déjà en gras (compartiments), pas les attributs.
    const bold = (Number(cell.style.fontStyle) & 1) === 1 && !stacks.has(cell.id);
    nodes.push({
      id: cell.id,
      shape,
      x: at.x + cell.x,
      y: at.y + cell.y,
      width: cell.width || 120,
      height: cell.height || 60,
      text,
      ...((hue || fontSize || bold) && {
        style: {
          ...(hue && { hue }),
          ...(fontSize && fontSize !== 12 && { fontSize }),
          ...(bold && { bold }),
        },
      }),
    });
  }
  for (const node of nodes) {
    const lines = stackText.get(node.id);
    if (lines) node.text = [node.text, '--', ...lines].join('\n').replace(/\n--\n--\n/g, '\n--\n');
  }
  const known = new Set(nodes.map((n) => n.id));

  for (const cell of cells.values()) {
    if (!cell.edge) continue;
    if (!cell.source || !cell.target || !known.has(cell.source) || !known.has(cell.target)) {
      skipped++;
      continue;
    }
    const s = cell.style;
    const edgeStyle = (s.edgeStyle ?? '').toLowerCase();
    const path: EdgePath =
      s.curved === '1'
        ? 'curve'
        : /orthogonal|elbow|entityrelation|isometric|segment/.test(edgeStyle)
          ? 'step'
          : 'straight';
    // Flèche au départ seulement : on inverse le sens pour la garder « à l'arrivée ».
    const endArrow = !noArrow(s.endArrow ?? 'classic');
    const startArrow = !noArrow(s.startArrow ?? 'none');
    const reversed = startArrow && !endArrow;
    const label = [
      cell.style.html === '1' ? htmlToText(cell.value) : cell.value,
      ...(edgeLabels.get(cell.id) ?? []),
    ]
      .filter(Boolean)
      .join('\n');
    const hue = nearestHue(s.strokeColor);
    const sourceSide = side(s.exitX, s.exitY);
    const targetSide = side(s.entryX, s.entryY);
    edges.push({
      id: cell.id,
      source: reversed ? cell.target : cell.source,
      target: reversed ? cell.source : cell.target,
      ...(sourceSide && { [reversed ? 'targetSide' : 'sourceSide']: sourceSide }),
      ...(targetSide && { [reversed ? 'sourceSide' : 'targetSide']: targetSide }),
      ...(label && { label }),
      path,
      arrow: startArrow && endArrow ? 'both' : endArrow || startArrow ? 'end' : 'none',
      ...(s.dashed === '1' && { dashed: true }),
      ...(hue && { hue }),
    });
  }
  return { nodes, edges, skipped };
}
