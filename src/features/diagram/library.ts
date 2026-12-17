import {
  Activity,
  Bell,
  BrickWall,
  Building2,
  Calendar,
  Camera,
  ChartColumn,
  CircleCheck,
  Clock,
  Cloud,
  Code,
  Container,
  Cpu,
  CreditCard,
  Database,
  Factory,
  FileText,
  Flag,
  Folder,
  Globe,
  HardDrive,
  Heart,
  Key,
  Laptop,
  Lightbulb,
  ListOrdered,
  Lock,
  Mail,
  MessageSquare,
  Monitor,
  Network,
  Phone,
  Printer,
  Rocket,
  Router,
  Server,
  Settings,
  ShoppingCart,
  Smartphone,
  Split,
  Star,
  Store,
  Tablet,
  Target,
  TriangleAlert,
  Truck,
  User,
  Users,
  Warehouse,
  Webhook,
  Wifi,
  type LucideIcon,
} from 'lucide-react';

/*
 * Bibliothèque des formes, façon Visio / draw.io : chaque forme a un identifiant stable (écrit
 * dans le fichier), une taille par défaut et une disposition du texte ; sa géométrie est dans
 * `shapes.ts`. Les catégories rangent les formes par type de diagramme ; une forme peut figurer
 * dans plusieurs catégories (le rectangle est aussi le « Traitement » du logigramme).
 *
 * Un identifiant inconnu (fichier d'une version plus récente) est gardé tel quel et affiché comme
 * un rectangle (`shapeDef`).
 */

/** Disposition du texte dans la forme. */
export type ShapeLayout =
  /** Centré dans la forme (marges de `shapes.ts`). */
  | 'center'
  /** Sections séparées par une ligne `--` : titre en gras, puis listes (classe UML, table). */
  | 'compartments'
  /** Sous la forme, hors de son cadre (évènement BPMN, acteur). */
  | 'below'
  /** Pictogramme qui remplit la forme, texte dessous. */
  | 'icon'
  /** Bandeau vertical à gauche (piscine BPMN). */
  | 'band'
  /** Bandeau en haut, le reste vide (ligne de vie UML, unité d'organigramme). */
  | 'header'
  /** Aligné à gauche, centré verticalement (champ de saisie). */
  | 'start';

interface ShapeSpec {
  width: number;
  height: number;
  layout?: ShapeLayout;
  /** Pictogramme des dispositions `icon`. */
  icon?: LucideIcon;
  /** Texte de départ traduit (`diagram.defaults.<id>`), pour les formes à compartiments. */
  defaultText?: boolean;
  /** Texte souligné (objet UML, attribut clé). */
  underline?: boolean;
}

const icon = (Icon: LucideIcon): ShapeSpec => ({
  width: 64,
  height: 64,
  layout: 'icon',
  icon: Icon,
});

/** Toutes les formes, par identifiant. Ne jamais renommer un identifiant publié. */
const SPECS = {
  /* Général */
  rectangle: { width: 160, height: 72 },
  rounded: { width: 160, height: 72 },
  ellipse: { width: 150, height: 80 },
  circle: { width: 88, height: 88 },
  diamond: { width: 140, height: 100 },
  parallelogram: { width: 170, height: 72 },
  hexagon: { width: 160, height: 80 },
  cylinder: { width: 120, height: 96 },
  document: { width: 150, height: 90 },
  note: { width: 160, height: 120 },
  text: { width: 160, height: 40 },
  triangle: { width: 120, height: 100 },
  rightTriangle: { width: 110, height: 100 },
  pentagon: { width: 110, height: 104 },
  octagon: { width: 110, height: 110 },
  trapezoid: { width: 160, height: 80 },
  star: { width: 110, height: 104 },
  cross: { width: 96, height: 96 },
  cloud: { width: 170, height: 104 },
  callout: { width: 170, height: 100 },
  container: { width: 320, height: 200, layout: 'header' },
  /* Flèches */
  arrowRight: { width: 150, height: 72 },
  arrowLeft: { width: 150, height: 72 },
  arrowUp: { width: 72, height: 130 },
  arrowDown: { width: 72, height: 130 },
  arrowBoth: { width: 170, height: 72 },
  arrowBothVertical: { width: 72, height: 150 },
  chevron: { width: 140, height: 64 },
  step: { width: 150, height: 64 },
  /* Logigramme */
  flowTerminator: { width: 150, height: 56 },
  flowPredefined: { width: 170, height: 72 },
  flowManualInput: { width: 160, height: 80 },
  flowManualOperation: { width: 160, height: 72 },
  flowDelay: { width: 140, height: 72 },
  flowDisplay: { width: 160, height: 72 },
  flowStoredData: { width: 160, height: 72 },
  flowInternalStorage: { width: 140, height: 96 },
  flowMultiDocument: { width: 160, height: 100 },
  flowDirectData: { width: 170, height: 72 },
  flowOffPage: { width: 80, height: 80 },
  flowMerge: { width: 100, height: 80 },
  flowSort: { width: 110, height: 100 },
  flowCollate: { width: 80, height: 100 },
  flowSummingJunction: { width: 64, height: 64 },
  flowOr: { width: 64, height: 64 },
  flowLoopLimit: { width: 160, height: 72 },
  flowPunchedTape: { width: 160, height: 80 },
  flowCard: { width: 150, height: 90 },
  /* BPMN */
  bpmnStart: { width: 48, height: 48, layout: 'below' },
  bpmnIntermediate: { width: 48, height: 48, layout: 'below' },
  bpmnEnd: { width: 48, height: 48, layout: 'below' },
  bpmnTask: { width: 150, height: 80 },
  bpmnSubprocess: { width: 170, height: 96 },
  bpmnExclusive: { width: 56, height: 56, layout: 'below' },
  bpmnParallel: { width: 56, height: 56, layout: 'below' },
  bpmnInclusive: { width: 56, height: 56, layout: 'below' },
  bpmnEventBased: { width: 56, height: 56, layout: 'below' },
  bpmnDataObject: { width: 48, height: 64, layout: 'below' },
  bpmnDataStore: { width: 64, height: 64, layout: 'below' },
  bpmnMessage: { width: 56, height: 40, layout: 'below' },
  bpmnPool: { width: 560, height: 176, layout: 'band' },
  bpmnAnnotation: { width: 150, height: 64, layout: 'start' },
  /* UML */
  umlClass: { width: 190, height: 128, layout: 'compartments', defaultText: true },
  umlInterface: { width: 190, height: 96, layout: 'compartments', defaultText: true },
  umlActor: { width: 40, height: 72, layout: 'below' },
  umlUseCase: { width: 170, height: 80 },
  umlComponent: { width: 170, height: 80 },
  umlPackage: { width: 180, height: 120 },
  umlNote: { width: 160, height: 96 },
  umlState: { width: 150, height: 64 },
  umlInitial: { width: 32, height: 32, layout: 'below' },
  umlFinal: { width: 36, height: 36, layout: 'below' },
  umlFork: { width: 160, height: 12, layout: 'below' },
  umlLifeline: { width: 140, height: 280, layout: 'header' },
  umlNode: { width: 170, height: 110 },
  umlObject: { width: 160, height: 64, underline: true },
  umlActivity: { width: 160, height: 64 },
  /* Entité-relation */
  erEntity: { width: 150, height: 64 },
  erWeakEntity: { width: 150, height: 64 },
  erRelationship: { width: 140, height: 90 },
  erIdentifying: { width: 140, height: 90 },
  erAttribute: { width: 130, height: 64 },
  erKeyAttribute: { width: 130, height: 64, underline: true },
  erMultivalued: { width: 130, height: 64 },
  erDerived: { width: 130, height: 64 },
  erTable: { width: 190, height: 140, layout: 'compartments', defaultText: true },
  /* Organigramme */
  orgPerson: { width: 210, height: 72 },
  orgUnit: { width: 220, height: 120, layout: 'header' },
  orgRole: { width: 170, height: 64 },
  orgVacant: { width: 170, height: 64 },
  /* Réseau et infrastructure */
  netServer: icon(Server),
  netDesktop: icon(Monitor),
  netLaptop: icon(Laptop),
  netPhone: icon(Smartphone),
  netTablet: icon(Tablet),
  netRouter: icon(Router),
  netSwitch: icon(Network),
  netFirewall: icon(BrickWall),
  netCloud: icon(Cloud),
  netInternet: icon(Globe),
  netDatabase: icon(Database),
  netStorage: icon(HardDrive),
  netUser: icon(User),
  netUsers: icon(Users),
  netPrinter: icon(Printer),
  netWifi: icon(Wifi),
  netLock: icon(Lock),
  netMail: icon(Mail),
  netContainer: icon(Container),
  netCpu: icon(Cpu),
  netApi: icon(Webhook),
  netLoadBalancer: icon(Split),
  netQueue: icon(ListOrdered),
  netMonitoring: icon(Activity),
  netCode: icon(Code),
  /* Maquettes */
  uiBrowser: { width: 320, height: 220, layout: 'header' },
  uiMobile: { width: 150, height: 280, layout: 'header' },
  uiButton: { width: 120, height: 40 },
  uiInput: { width: 200, height: 40, layout: 'start' },
  uiCheckbox: { width: 160, height: 32, layout: 'start' },
  uiImage: { width: 160, height: 110 },
  uiCard: { width: 200, height: 140, layout: 'header' },
  /* Pictogrammes */
  picDocument: icon(FileText),
  picFolder: icon(Folder),
  picCalendar: icon(Calendar),
  picClock: icon(Clock),
  picCart: icon(ShoppingCart),
  picPayment: icon(CreditCard),
  picBuilding: icon(Building2),
  picFactory: icon(Factory),
  picTruck: icon(Truck),
  picWarehouse: icon(Warehouse),
  picStore: icon(Store),
  picRocket: icon(Rocket),
  picIdea: icon(Lightbulb),
  picTarget: icon(Target),
  picFlag: icon(Flag),
  picChart: icon(ChartColumn),
  picSettings: icon(Settings),
  picBell: icon(Bell),
  picChat: icon(MessageSquare),
  picCheck: icon(CircleCheck),
  picWarning: icon(TriangleAlert),
  picStar: icon(Star),
  picHeart: icon(Heart),
  picKey: icon(Key),
  picPhone: icon(Phone),
  picCamera: icon(Camera),
} satisfies Record<string, ShapeSpec>;

export type ShapeId = keyof typeof SPECS;

/**
 * Type de donnée d'une forme glissée de la bibliothèque vers un canevas (diagramme, tableau
 * blanc) : sa valeur est l'identifiant de la forme.
 */
export const SHAPE_DRAG_TYPE = 'application/x-inkoi-shape';

export interface ShapeDef extends ShapeSpec {
  id: ShapeId;
  layout: ShapeLayout;
}

export const SHAPE_DEFS: ReadonlyMap<ShapeId, ShapeDef> = new Map(
  (Object.entries(SPECS) as [ShapeId, ShapeSpec][]).map(([id, spec]) => [
    id,
    { ...spec, id, layout: spec.layout ?? 'center' },
  ]),
);

export const SHAPE_IDS = [...SHAPE_DEFS.keys()];

export const isShapeId = (id: string): id is ShapeId => SHAPE_DEFS.has(id as ShapeId);

/** Définition d'une forme ; celle du rectangle pour un identifiant inconnu. */
export const shapeDef = (id: string): ShapeDef =>
  SHAPE_DEFS.get(id as ShapeId) ?? SHAPE_DEFS.get('rectangle')!;

export type CategoryId =
  | 'general'
  | 'arrows'
  | 'flowchart'
  | 'bpmn'
  | 'uml'
  | 'er'
  | 'org'
  | 'network'
  | 'mockup'
  | 'pictograms';

/** Catégories du panneau des formes, dans l'ordre d'affichage. */
export const CATEGORIES: readonly { id: CategoryId; shapes: readonly ShapeId[] }[] = [
  {
    id: 'general',
    shapes: [
      'rectangle',
      'rounded',
      'ellipse',
      'circle',
      'diamond',
      'triangle',
      'rightTriangle',
      'parallelogram',
      'trapezoid',
      'pentagon',
      'hexagon',
      'octagon',
      'star',
      'cross',
      'cylinder',
      'cloud',
      'callout',
      'document',
      'note',
      'text',
      'container',
    ],
  },
  {
    id: 'arrows',
    shapes: [
      'arrowRight',
      'arrowLeft',
      'arrowUp',
      'arrowDown',
      'arrowBoth',
      'arrowBothVertical',
      'chevron',
      'step',
    ],
  },
  {
    id: 'flowchart',
    shapes: [
      'flowTerminator',
      'rectangle',
      'diamond',
      'parallelogram',
      'flowPredefined',
      'document',
      'flowMultiDocument',
      'cylinder',
      'flowDirectData',
      'flowStoredData',
      'flowInternalStorage',
      'flowManualInput',
      'flowManualOperation',
      'hexagon',
      'flowDelay',
      'flowDisplay',
      'flowLoopLimit',
      'circle',
      'flowOffPage',
      'flowMerge',
      'triangle',
      'flowSort',
      'flowCollate',
      'flowSummingJunction',
      'flowOr',
      'flowPunchedTape',
      'flowCard',
      'note',
    ],
  },
  {
    id: 'bpmn',
    shapes: [
      'bpmnStart',
      'bpmnIntermediate',
      'bpmnEnd',
      'bpmnTask',
      'bpmnSubprocess',
      'bpmnExclusive',
      'bpmnParallel',
      'bpmnInclusive',
      'bpmnEventBased',
      'bpmnDataObject',
      'bpmnDataStore',
      'bpmnMessage',
      'bpmnPool',
      'bpmnAnnotation',
    ],
  },
  {
    id: 'uml',
    shapes: [
      'umlClass',
      'umlInterface',
      'umlObject',
      'umlActor',
      'umlUseCase',
      'umlComponent',
      'umlPackage',
      'umlNode',
      'umlNote',
      'umlState',
      'umlActivity',
      'umlInitial',
      'umlFinal',
      'umlFork',
      'diamond',
      'umlLifeline',
    ],
  },
  {
    id: 'er',
    shapes: [
      'erEntity',
      'erWeakEntity',
      'erRelationship',
      'erIdentifying',
      'erAttribute',
      'erKeyAttribute',
      'erMultivalued',
      'erDerived',
      'erTable',
    ],
  },
  { id: 'org', shapes: ['orgPerson', 'orgRole', 'orgUnit', 'orgVacant', 'container'] },
  {
    id: 'network',
    shapes: [
      'netServer',
      'netDesktop',
      'netLaptop',
      'netPhone',
      'netTablet',
      'netRouter',
      'netSwitch',
      'netFirewall',
      'netLoadBalancer',
      'netCloud',
      'netInternet',
      'netDatabase',
      'netStorage',
      'netContainer',
      'netCpu',
      'netApi',
      'netQueue',
      'netMonitoring',
      'netCode',
      'netUser',
      'netUsers',
      'netPrinter',
      'netWifi',
      'netLock',
      'netMail',
    ],
  },
  {
    id: 'mockup',
    shapes: ['uiBrowser', 'uiMobile', 'uiCard', 'uiButton', 'uiInput', 'uiCheckbox', 'uiImage'],
  },
  {
    id: 'pictograms',
    shapes: [
      'picDocument',
      'picFolder',
      'picCalendar',
      'picClock',
      'picCart',
      'picPayment',
      'picBuilding',
      'picFactory',
      'picTruck',
      'picWarehouse',
      'picStore',
      'picRocket',
      'picIdea',
      'picTarget',
      'picFlag',
      'picChart',
      'picSettings',
      'picBell',
      'picChat',
      'picCheck',
      'picWarning',
      'picStar',
      'picHeart',
      'picKey',
      'picPhone',
      'picCamera',
    ],
  },
];

/** Catégorie principale d'une forme : la première qui la contient. */
export const categoryOf = (id: string): CategoryId =>
  CATEGORIES.find((c) => c.shapes.includes(id as ShapeId))?.id ?? 'general';

/** Sections d'un texte à compartiments (classe UML, table) : séparées par une ligne `--`. */
export function compartments(text: string): string[] {
  const sections: string[][] = [[]];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === '--') sections.push([]);
    else sections[sections.length - 1].push(line);
  }
  return sections.map((lines) => lines.join('\n'));
}
