import { strFromU8, unzipSync } from 'fflate';
import { t } from '@/i18n';
import type { ShapeId } from '../library';
import type { DiagramEdge, DiagramNode } from '../model';
import {
  ImportError,
  nearestHue,
  shapeFromName,
  type ImportedDiagram,
  type ImportPage,
} from './common';

/*
 * Import Visio `.vsdx` (Visio 2013 et suivants : paquet OPC, c'est-à-dire un ZIP de XML).
 * - `visio/pages/pages.xml` liste les pages (nom, hauteur), reliées à `pageN.xml` par
 *   `_rels/pages.xml.rels` ;
 * - une forme (`Shape`) porte ses cellules (`Cell N="PinX" V="…"`, en pouces, origine en bas à
 *   gauche) et hérite de son master (`visio/masters/`), dont le nom universel (`NameU` :
 *   « Process », « Decision »…) donne la forme de la bibliothèque ;
 * - les connecteurs sont des formes 1D (`BeginX`, `EndX`) reliées par `Connects`.
 * L'ancien format binaire `.vsd` n'est pas lisible : il faut l'enregistrer en `.vsdx` dans Visio.
 */

/** Pixels du canevas par pouce Visio. */
const PX = 96;

type Files = Record<string, Uint8Array>;

const xml = (files: Files, path: string): Document | null => {
  const data = files[path];
  if (!data) return null;
  const doc = new DOMParser().parseFromString(strFromU8(data), 'application/xml');
  return doc.getElementsByTagName('parsererror').length ? null : doc;
};

const children = (element: Element, name: string) =>
  [...element.children].filter((c) => c.localName === name);

/** Cibles des relations d'un fichier (`Id` → chemin complet). */
function relations(files: Files, folder: string, file: string): Map<string, string> {
  const doc = xml(files, `${folder}/_rels/${file}.rels`);
  const map = new Map<string, string>();
  for (const rel of doc?.getElementsByTagName('Relationship') ?? [])
    map.set(
      rel.getAttribute('Id') ?? '',
      `${folder}/${(rel.getAttribute('Target') ?? '').replace(/^\.\//, '')}`,
    );
  return map;
}

const relId = (element: Element) =>
  children(element, 'Rel')[0]?.getAttribute('r:id') ??
  children(element, 'Rel')[0]?.getAttributeNS(
    'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'id',
  ) ??
  '';

/** Cellules directes d'une forme (`N` → `V`). */
function cellsOf(shape: Element): Map<string, string> {
  const cells = new Map<string, string>();
  for (const cell of children(shape, 'Cell'))
    cells.set(cell.getAttribute('N') ?? '', cell.getAttribute('V') ?? '');
  return cells;
}

interface MasterShape {
  cells: Map<string, string>;
  text: string;
  ellipse: boolean;
}

interface Master {
  name: string;
  /** Formes du master, par identifiant ; la première sert de forme par défaut. */
  shapes: Map<string, MasterShape>;
  first?: MasterShape;
}

/** Une géométrie d'ellipse (`Ellipse` dans une section `Geometry`) : ellipse ou cercle. */
const hasEllipse = (shape: Element) =>
  [...shape.getElementsByTagName('Row')].some((row) => row.getAttribute('T') === 'Ellipse');

function textOf(shape: Element): string {
  const text = children(shape, 'Text')[0];
  return (text?.textContent ?? '').replace(/\r\n?/g, '\n').trim();
}

function masters(files: Files): Map<string, Master> {
  const result = new Map<string, Master>();
  const doc = xml(files, 'visio/masters/masters.xml');
  if (!doc) return result;
  const rels = relations(files, 'visio/masters', 'masters.xml');
  for (const master of doc.getElementsByTagName('Master')) {
    const content = xml(files, rels.get(relId(master)) ?? '');
    const shapes = new Map<string, MasterShape>();
    for (const shape of content?.getElementsByTagName('Shape') ?? [])
      shapes.set(shape.getAttribute('ID') ?? '', {
        cells: cellsOf(shape),
        text: textOf(shape),
        ellipse: hasEllipse(shape),
      });
    result.set(master.getAttribute('ID') ?? '', {
      name: master.getAttribute('NameU') ?? master.getAttribute('Name') ?? '',
      shapes,
      first: shapes.values().next().value,
    });
  }
  return result;
}

/** Pages d'un fichier `.vsdx`. */
export function readVsdx(bytes: Uint8Array): ImportPage[] {
  // Ancien format binaire (conteneur OLE) : D0 CF 11 E0.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0)
    throw new ImportError('vsd');
  let files: Files;
  try {
    files = unzipSync(bytes, { filter: (file) => file.name.startsWith('visio/') });
  } catch {
    throw new ImportError('invalid');
  }
  const index = xml(files, 'visio/pages/pages.xml');
  if (!index) throw new ImportError('unsupported');
  const rels = relations(files, 'visio/pages', 'pages.xml');
  const library = masters(files);
  const pages = [...index.getElementsByTagName('Page')]
    // Pages d'arrière-plan : décor commun, pas un diagramme.
    .filter((page) => page.getAttribute('Background') !== '1')
    .map((page, i) => {
      const sheet = children(page, 'PageSheet')[0];
      const height = Number(sheet ? cellsOf(sheet).get('PageHeight') : NaN) || 8.5;
      return {
        name:
          page.getAttribute('Name') ??
          page.getAttribute('NameU') ??
          t('diagram.import.pageName', { number: i + 1 }),
        read: () => {
          const doc = xml(files, rels.get(relId(page)) ?? '');
          if (!doc) return { nodes: [], edges: [], skipped: 0 };
          return readPage(doc, height, library);
        },
      };
    });
  if (!pages.length) throw new ImportError('empty');
  return pages;
}

/** Forme de la bibliothèque : nom du master, sinon géométrie (ellipse, arrondi). */
function vsdxShape(
  masterName: string,
  cells: (name: string) => number,
  ellipse: boolean,
  width: number,
  height: number,
): ShapeId {
  const named = shapeFromName(masterName);
  if (named) return named;
  if (ellipse) return Math.abs(width - height) < 2 ? 'circle' : 'ellipse';
  return cells('Rounding') > 0 ? 'rounded' : 'rectangle';
}

function readPage(
  doc: Document,
  pageHeight: number,
  library: Map<string, Master>,
): ImportedDiagram {
  const nodes: DiagramNode[] = [];
  const connectors = new Map<
    string,
    {
      label: string;
      dashed: boolean;
      begin: boolean;
      end: boolean;
      hue: ReturnType<typeof nearestHue>;
    }
  >();
  let skipped = 0;
  const root = doc.getElementsByTagName('Shapes')[0];
  if (!root) return { nodes, edges: [], skipped };

  /**
   * Parcourt les formes ; `ox`, `oy` : coin inférieur gauche du groupe parent (pouces, repère de
   * la page). `master` : master hérité d'un groupe (les sous-formes d'une instance de master).
   */
  const walk = (container: Element, ox: number, oy: number, inherited: Master | undefined) => {
    for (const shape of children(container, 'Shape')) {
      const master = library.get(shape.getAttribute('Master') ?? '') ?? inherited;
      const fromMaster =
        master?.shapes.get(shape.getAttribute('MasterShape') ?? '') ??
        (shape.getAttribute('Master') ? master?.first : undefined);
      const own = cellsOf(shape);
      const raw = (name: string) => own.get(name) ?? fromMaster?.cells.get(name);
      const num = (name: string) => Number(raw(name)) || 0;
      const width = num('Width');
      const height = num('Height');
      const left = ox + num('PinX') - (raw('LocPinX') !== undefined ? num('LocPinX') : width / 2);
      const bottom =
        oy + num('PinY') - (raw('LocPinY') !== undefined ? num('LocPinY') : height / 2);
      const text = textOf(shape) || fromMaster?.text || '';
      const id = shape.getAttribute('ID') ?? '';
      const name = master?.name ?? '';
      const hue = nearestHue(raw('FillForegnd'));

      // Connecteur (forme 1D) : ses extrémités viennent de `Connects`.
      if ((raw('BeginX') !== undefined && raw('EndX') !== undefined) || /connector/i.test(name)) {
        connectors.set(id, {
          label: text,
          dashed: num('LinePattern') > 1,
          begin: num('BeginArrow') > 0,
          end: num('EndArrow') > 0,
          hue: nearestHue(raw('LineColor')),
        });
        continue;
      }
      const sub = children(shape, 'Shapes')[0];
      // Groupe sans master connu (décor, cadre…) : on importe ses formes une à une.
      if (shape.getAttribute('Type') === 'Group' && sub && !shapeFromName(name)) {
        walk(sub, left, bottom, master);
        if (!text) continue;
      }
      if (width <= 0 || height <= 0) {
        skipped++;
        continue;
      }
      if (shape.getAttribute('Type') === 'Foreign') {
        // Image ou objet incorporé : sans équivalent.
        skipped++;
        continue;
      }
      const shapeId = vsdxShape(
        name,
        num,
        hasEllipse(shape) || !!fromMaster?.ellipse,
        width,
        height,
      );
      nodes.push({
        id,
        shape: shapeId,
        x: left * PX,
        y: (pageHeight - bottom - height) * PX,
        width: width * PX,
        height: height * PX,
        text,
        ...(hue && { style: { hue } }),
      });
    }
  };
  walk(root, 0, 0, undefined);

  // Extrémités des connecteurs : `FromCell` BeginX / EndX → forme d'arrivée.
  const ends = new Map<string, { begin?: string; end?: string }>();
  for (const connect of doc.getElementsByTagName('Connect')) {
    const from = connect.getAttribute('FromSheet') ?? '';
    const to = connect.getAttribute('ToSheet') ?? '';
    const cell = connect.getAttribute('FromCell') ?? '';
    const entry = ends.get(from) ?? {};
    if (cell === 'BeginX') entry.begin = to;
    else if (cell === 'EndX') entry.end = to;
    ends.set(from, entry);
  }
  const known = new Set(nodes.map((n) => n.id));
  const edges: DiagramEdge[] = [];
  for (const [id, connector] of connectors) {
    const { begin, end } = ends.get(id) ?? {};
    if (!begin || !end || !known.has(begin) || !known.has(end)) {
      skipped++;
      continue;
    }
    const reversed = connector.begin && !connector.end;
    edges.push({
      id,
      source: reversed ? end : begin,
      target: reversed ? begin : end,
      path: 'step',
      arrow:
        connector.begin && connector.end
          ? 'both'
          : connector.begin || connector.end
            ? 'end'
            : 'none',
      ...(connector.label && { label: connector.label }),
      ...(connector.dashed && { dashed: true }),
      ...(connector.hue && { hue: connector.hue }),
    });
  }
  return { nodes, edges, skipped };
}
