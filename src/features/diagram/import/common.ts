import { uid } from '@/lib/id';
import { facingSides } from '../layout';
import type { ShapeId } from '../library';
import type { DiagramContent, DiagramEdge, DiagramHue, DiagramNode } from '../model';

/*
 * Socle commun des imports de diagrammes (draw.io, Visio) : chaque format produit des formes et
 * des connecteurs dans le format de Notylus (`docs/formats/diagram.md`), puis `mergeImported`
 * les ajoute au diagramme ouvert. Fonctions pures, testées.
 */

/** Une page du fichier importé ; lue à la demande (choix de la page). */
export interface ImportPage {
  name: string;
  read: () => ImportedDiagram;
}

export interface ImportedDiagram {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** Éléments sans équivalent (image, connecteur sans extrémité…), non importés. */
  skipped: number;
}

/** Erreur d'import, traduite par l'interface (`diagram.import.errors.<code>`). */
export class ImportError extends Error {
  constructor(readonly code: 'unsupported' | 'vsd' | 'invalid' | 'empty') {
    super(code);
    this.name = 'ImportError';
  }
}

/**
 * Teinte du thème la plus proche d'une couleur du fichier (`#rrggbb`) : les couleurs d'un
 * diagramme suivent la palette (jamais de couleur en dur). Blanc, noir et gris très peu saturés :
 * couleurs par défaut (`null`).
 */
export function nearestHue(color: string | null | undefined): DiagramHue | null {
  const match = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(color?.trim() ?? '');
  if (!match) return null;
  const hex = match[1].length === 3 ? [...match[1]].map((c) => c + c).join('') : match[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  const delta = max - min;
  if (lightness > 0.97 || lightness < 0.06) return null;
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
  if (saturation < 0.12) return lightness < 0.9 ? 'gray' : null;
  const hue =
    (max === r ? ((g - b) / delta) % 6 : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) *
    60;
  const angle = (hue + 360) % 360;
  if (angle < 15 || angle >= 345) return 'red';
  if (angle < 40) return lightness < 0.4 ? 'brown' : 'orange';
  if (angle < 70) return 'yellow';
  if (angle < 170) return 'green';
  if (angle < 255) return 'blue';
  if (angle < 290) return 'purple';
  return 'pink';
}

/** Texte brut d'un libellé HTML (draw.io `html=1`) : retours à la ligne gardés. */
export function htmlToText(html: string): string {
  if (!/[<&]/.test(html)) return html;
  const marked = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(div|p|li|h\d)(\s[^>]*)?>/gi, '\n');
  const doc = new DOMParser().parseFromString(`<body>${marked}</body>`, 'text/html');
  return (doc.body.textContent ?? '')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Forme de la bibliothèque d'après un nom de forme (master Visio, style draw.io), par mots-clés.
 * L'ordre compte : le plus précis d'abord. `null` : aucune correspondance.
 */
const NAMES: [RegExp, ShapeId][] = [
  // Logigramme
  [/start.?end|terminat|start_[12]\b|^start$/, 'flowTerminator'],
  [/multi.?doc/, 'flowMultiDocument'],
  [/predefined|sub.?routine|^subprocess$/, 'flowPredefined'],
  [/manual.?input/, 'flowManualInput'],
  [/manual.?op/, 'flowManualOperation'],
  [/internal.?stor/, 'flowInternalStorage'],
  [/stored.?data/, 'flowStoredData'],
  [/direct.?(data|access)/, 'flowDirectData'],
  [/off.?page/, 'flowOffPage'],
  [/on.?page/, 'circle'],
  [/merge/, 'flowMerge'],
  [/extract/, 'triangle'],
  [/collate/, 'flowCollate'],
  [/summing/, 'flowSummingJunction'],
  [/loop.?limit/, 'flowLoopLimit'],
  [/paper.?tape|punched/, 'flowPunchedTape'],
  [/^or$/, 'flowOr'],
  [/^sort$/, 'flowSort'],
  [/^delay$/, 'flowDelay'],
  [/^display$/, 'flowDisplay'],
  [/^preparation$/, 'hexagon'],
  [/annotation/, 'bpmnAnnotation'],
  // BPMN
  [/start.?event/, 'bpmnStart'],
  [/intermediate/, 'bpmnIntermediate'],
  [/end.?event/, 'bpmnEnd'],
  [/parallel.?gateway/, 'bpmnParallel'],
  [/inclusive.?gateway/, 'bpmnInclusive'],
  [/event.?based/, 'bpmnEventBased'],
  [/gateway/, 'bpmnExclusive'],
  [/sub.?process/, 'bpmnSubprocess'],
  [/data.?object/, 'bpmnDataObject'],
  [/data.?store/, 'bpmnDataStore'],
  [/\bpool\b|\blane\b|swimlane/, 'bpmnPool'],
  [/^message$/, 'bpmnMessage'],
  [/^task$/, 'bpmnTask'],
  // UML et entité-relation
  [/^class$/, 'umlClass'],
  [/^interface$/, 'umlInterface'],
  [/actor|stick/, 'umlActor'],
  [/use.?case/, 'umlUseCase'],
  [/lifeline/, 'umlLifeline'],
  [/initial.?(state|node)/, 'umlInitial'],
  [/final.?(state|node)/, 'umlFinal'],
  [/fork|join/, 'umlFork'],
  [/^component$/, 'umlComponent'],
  [/^package$/, 'umlPackage'],
  [/^state$/, 'umlState'],
  [/^object$/, 'umlObject'],
  [/weak.?entity/, 'erWeakEntity'],
  [/^entity$/, 'erEntity'],
  [/^relationship$/, 'erRelationship'],
  [/^attribute$/, 'erAttribute'],
  // Organigramme
  [/vacan/, 'orgVacant'],
  [/executive|manager|assistant|consultant|^position$|^staff/, 'orgPerson'],
  // Réseau et infrastructure
  [/load.?balanc/, 'netLoadBalancer'],
  [/firewall/, 'netFirewall'],
  [/router/, 'netRouter'],
  [/switch|\bhub\b/, 'netSwitch'],
  [/database.?server|db.?server|\brds\b/, 'netDatabase'],
  [/server|mainframe|\bec2\b|instance/, 'netServer'],
  [/laptop|notebook/, 'netLaptop'],
  [/tablet|ipad/, 'netTablet'],
  [/phone|mobile|smartphone/, 'netPhone'],
  [/\bpc\b|desktop|workstation|computer|monitor/, 'netDesktop'],
  [/printer/, 'netPrinter'],
  [/wireless|wi.?fi|access.?point/, 'netWifi'],
  [/internet|globe|\bweb\b|\bwww\b/, 'netInternet'],
  [/users|group|people|team/, 'netUsers'],
  [/\buser\b|person/, 'netUser'],
  [/storage|disk|\bs3\b|nas\b|san\b/, 'netStorage'],
  [/queue|\bsqs\b|kafka/, 'netQueue'],
  [/docker|kubernetes|container.?(service|registry)|\becs\b|\beks\b/, 'netContainer'],
  [/lambda|function|\bapi\b|gateway/, 'netApi'],
  [/monitor|cloudwatch|metric/, 'netMonitoring'],
  [/\block\b|security|key.?vault|\biam\b/, 'netLock'],
  [/\bmail\b|e.?mail|\bses\b/, 'netMail'],
  // Formes générales
  [/rounded/, 'rounded'],
  [/right.?triangle/, 'rightTriangle'],
  [/triangle/, 'triangle'],
  [/pentagon/, 'pentagon'],
  [/hexagon/, 'hexagon'],
  [/octagon/, 'octagon'],
  [/star/, 'star'],
  [/cross|plus/, 'cross'],
  [/cloud/, 'cloud'],
  [/callout|speech|bubble/, 'callout'],
  [/trapezoid/, 'trapezoid'],
  [/parallelogram|^data$/, 'parallelogram'],
  [/double.?arrow|two.?way|left.?right/, 'arrowBoth'],
  [/left.?arrow|arrow.?left/, 'arrowLeft'],
  [/up.?arrow|arrow.?up/, 'arrowUp'],
  [/down.?arrow|arrow.?down/, 'arrowDown'],
  [/arrow/, 'arrowRight'],
  [/chevron/, 'chevron'],
  [/^step$|process.?step/, 'step'],
  [/decision|diamond|rhomb/, 'diamond'],
  [/cylinder|database|\bdb\b/, 'cylinder'],
  [/document/, 'document'],
  [/^note$|sticky/, 'note'],
  [/^card$/, 'flowCard'],
  [/container|frame|group/, 'container'],
  [/circle/, 'circle'],
  [/ellipse|oval/, 'ellipse'],
  [/^text$|label|title/, 'text'],
  [/^process$|rectangle|square|^box$/, 'rectangle'],
];

export function shapeFromName(name: string | null | undefined): ShapeId | null {
  const key = (name ?? '')
    .toLowerCase()
    .replace(/\.\d+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  if (!key) return null;
  return NAMES.find(([pattern]) => pattern.test(key))?.[1] ?? null;
}

/**
 * Ajoute un diagramme importé au diagramme ouvert : identifiants neufs (aucun conflit), côtés
 * d'accroche face à face quand le fichier n'en donne pas, placement en haut à gauche d'un
 * diagramme vide, sinon à droite de l'existant. Renvoie le diagramme et les formes ajoutées.
 */
export function mergeImported(
  diagram: DiagramContent,
  imported: ImportedDiagram,
): [DiagramContent, string[]] {
  if (!imported.nodes.length) return [diagram, []];
  const left = Math.min(...imported.nodes.map((n) => n.x));
  const top = Math.min(...imported.nodes.map((n) => n.y));
  const offsetX = diagram.nodes.length
    ? Math.max(...diagram.nodes.map((n) => n.x + n.width)) + 96
    : 32;
  const offsetY = diagram.nodes.length ? Math.min(...diagram.nodes.map((n) => n.y)) : 32;
  const ids = new Map(imported.nodes.map((n) => [n.id, uid()]));
  const nodes = imported.nodes.map((n) => ({
    ...n,
    id: ids.get(n.id)!,
    x: Math.round(n.x - left + offsetX),
    y: Math.round(n.y - top + offsetY),
    width: Math.max(8, Math.round(n.width)),
    height: Math.max(8, Math.round(n.height)),
  }));
  const placed = new Map(nodes.map((n) => [n.id, n]));
  const edges = imported.edges.flatMap((e) => {
    const source = ids.get(e.source);
    const target = ids.get(e.target);
    if (!source || !target || source === target) return [];
    const facing = facingSides(placed.get(source)!, placed.get(target)!);
    return [
      {
        ...e,
        id: uid(),
        source,
        target,
        sourceSide: e.sourceSide ?? facing.sourceSide,
        targetSide: e.targetSide ?? facing.targetSide,
      },
    ];
  });
  return [
    { ...diagram, nodes: [...diagram.nodes, ...nodes], edges: [...diagram.edges, ...edges] },
    nodes.map((n) => n.id),
  ];
}
