import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { EmptyState } from '@/components/Illustration';
import { shapeDefaultText } from '@/features/diagram/labels';
import { isShapeId, SHAPE_DRAG_TYPE, shapeDef } from '@/features/diagram/library';
import { rememberShape } from '@/features/diagram/recentShapes';
import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import type { EraserMode } from '@/features/ink/eraser';
import { LATENCY_TARGET, useInkLatency } from '@/features/ink/inkLatency';
import {
  copyStrokes,
  IDENTITY,
  transformStrokes,
  type Point,
  type Transform,
} from '@/features/ink/lasso';
import { decodedSize } from '@/features/export/decorRaster';
import { imageFiles, importPageImage } from '@/features/ink/pageImages';
import { SelectionBox, type SelectionAction } from '@/features/ink/SelectionBox';
import { AwaitingJournalNotice } from '@/features/sync/AwaitingJournalNotice';
import { HIGHLIGHTERS } from '@/features/theme/contentColors';
import { describeError, useLocale, useT } from '@/i18n';
import { attachmentUrl } from '@/lib/attachments';
import { backend } from '@/lib/backend';
import { draggedFromApp } from '@/lib/dragOrigin';
import { usePendingEdit } from '@/lib/hooks';
import { reducedMotion } from '@/lib/motion';
import { isMac } from '@/lib/platform';
import { matchesShortcut } from '@/lib/shortcuts';
import type { InkStroke, Page } from '@/lib/types';
import { useDecor, type DecorChoice } from '@/store/decor';
import { useDevTools } from '@/store/devtools';
import { useSearchTarget } from '@/store/searchTarget';
import { toast, useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { openPage } from '@/app/pageOpener';
import { openExternal } from '@/lib/links';
// Cadre de la sélection, pastilles d'encre et épaisseurs : les classes des carnets.
import '@/features/ink/notebook.css';
import {
  clearActiveBoard,
  useActiveBoard,
  type BoardInsert,
  type BoardTemplateId,
} from './activeBoard';
import { aimedView } from './aimedView';
import {
  connectorAnchors,
  connectorLink,
  copyConnector,
  linkPolyline,
  newConnector,
  otherEnd,
  reattachConnector,
  relabelConnector,
  restyleConnector,
  sideNear,
  transformConnector,
  type ConnectorStyle,
  type EndName,
} from './connectors';
import { ConnectorBox, LinkGhost, type EndDrag } from './ConnectorTools';
import { Corner, Minimap, Palette } from './controls';
import {
  CanvasEngine,
  ViewStore,
  type BoardTool,
  type EngineStats,
  type LinkGesture,
  type Visible,
} from './engine';
import {
  barFits,
  centredOn,
  clampMove,
  controlsLayout,
  fitRect,
  grown,
  insidePlane,
  intersects,
  placeBar,
  union,
  viewRect,
  zoomAt,
  type ControlsLayout,
  type Rect,
  type View,
} from './geometry';
import {
  boardStroke,
  byStack,
  connectorBox,
  isConnector,
  isObject,
  isStroke,
  itemBox,
  itemRaw,
  objectBox,
  readConnector,
  readingOrder,
  readObject,
  readStroke,
  type BoardConnector,
  type BoardItem,
  type BoardObject,
  type BoardStroke,
  type RawItem,
  type Side,
} from './model';
import { ObjectEditor } from './ObjectEditor';
import { richHit } from './richHit';
import { RichTextView } from './RichTextView';
import { plainRich, toggleCheck, type RichLink } from './richText';
import type { RichValue } from './RichEditor';
import {
  alignShift,
  copyObject,
  newDecoration,
  newDecorImage,
  newImage,
  newObject,
  restyleObject,
  retextObject,
  shownBox,
  transformObject,
  type Alignment,
  type ObjectStyle,
  type Placeable,
} from './objects';
import { useConnectorName, useObjectName } from './objectName';
import { ObjectsLayer, ObjectView } from './ObjectsLayer';
import { ObjectBox, SelectionBar } from './SelectionTools';
import { BoardSession } from './session';
import { boardTemplate, freePlace, groupBox } from './templates';
import { loadView, saveView, type SavedView } from './viewMemory';
import './whiteboard.css';

/*
 * Page « Tableau blanc » (ADR 0023, lots W1.2 et W1.3) : un canevas infini sous l'en-tête de la
 * page, sans barre au-dessus. Ce composant ne fait que relier trois choses qui vivent hors de
 * React : le tableau ouvert (`session.ts` : régions lues, écritures, annulation), le moteur du
 * canevas (`engine.ts` : tuiles, gestes) et la coque (panneaux Insérer, Style et Infos,
 * `activeBoard.ts`).
 *
 * Objets (lot W1.3) : une sélection mêle tracés et objets. Un geste sur elle se montre sans rien
 * écrire (les tracés sur le canevas du dessus, les objets par `moving`), et s'écrit une fois, à
 * sa fin. Le texte d'un objet s'écrit en différé (`ObjectEditor`).
 *
 * Connecteurs (lot W1.4) : ils se choisissent, se copient et se suppriment comme un objet, mais
 * n'ont pas de place à eux : ils suivent leurs objets. Un lien se fait par l'outil Connecteur
 * (glisser d'un objet à l'autre, ou toucher l'un puis l'autre), par une poignée de bout, ou au
 * clavier ; ces trois chemins passent par le même état (`linking`) et la même fin
 * (`completeLink`). Lâché dans le vide, un lien n'est pas créé.
 *
 * Astuce React : le déplacement et le zoom ne passent pas par un état. Le moteur dessine par
 * `requestAnimationFrame` et ne prévient React que lorsque la liste des objets à monter change ;
 * ce qui suit la vue à chaque image (zoom affiché, cadre de la sélection) s'y abonne par
 * `useSyncExternalStore`. Côté Angular, ce serait du code sorti de la zone (`runOutsideAngular`).
 *
 * `PageView` garde ce composant monté quand la page est relue après une synchronisation : le
 * nouveau contenu arrive par la prop `page`, la vue et le tracé en cours restent en place.
 */

/** Pas des flèches, en pixels à l'écran ; Maj : grand pas. */
const STEP = 64;
const BIG_STEP = 512;
const ZOOM_STEP = 1.25;
/** Délai avant de garder la dernière vue (rafale de déplacements). */
const VIEW_SAVE_MS = 400;
/** Décalage d'une copie, en pixels à l'écran. */
const COPY_OFFSET = 20;
/** Type des objets du tableau dans le presse-papiers (ADR 0023 § 8). */
const CLIPBOARD_TYPE = 'application/x-inkoi-whiteboard';
/** Un texte collé plus long que cela, ou de plus de lignes, devient un texte et non un post-it. */
const NOTE_PASTE = 280;
const NOTE_PASTE_LINES = 8;
/** Décalage entre deux images posées ensemble, en unités du plan. */
const IMAGE_STEP = 30;
/** Distance à une accroche (pixels) en deçà de laquelle un bout lâché choisit ce côté. */
const SIDE_REACH = 14;

/**
 * Lien en train de se faire : un connecteur neuf parti d'un objet, ou un bout d'un connecteur que
 * l'on rattache. `target` : l'objet visé pour l'instant ; `point` : le pointeur pendant un
 * glisser (`null` au clavier, ou entre deux touchers).
 */
type Linking = { target: string | null; side: Side | null; point: Point | null } & (
  { kind: 'new'; from: string } | { kind: 'end'; connector: string; end: EndName }
);

interface Board {
  session: BoardSession;
  engine: CanvasEngine;
  store: ViewStore;
  /**
   * Pose la hauteur que l'en-tête garde libre en haut du canevas. Tant que la vue est celle de
   * l'ouverture, elle est replacée : l'en-tête n'a pas toujours fini d'arriver quand le tableau
   * s'ouvre (navigateur d'un livre, avis de lecture seule).
   */
  keepTop: (top: number) => void;
}

/**
 * Prises de mesure d'un tableau ouvert (ADR 0023 § 6) : pour le banc de mesure
 * (`prototype/PrototypeWindow.tsx`, `spikes/whiteboard/measure.mjs`), et dans l'application quand
 * la mesure de la latence est active (mode développeur), sous `window.__inkoiBoard`, pour mesurer
 * dans la vraie WebView (`spikes/whiteboard/README.md`).
 */
export interface BoardProbe {
  /** Se résout à la première image composée de la vue. */
  firstFrame: Promise<void>;
  /** Se résout quand tout ce que montre la vue est lu et peint. */
  painted(): Promise<void>;
  stats(): EngineStats & { count: number; mounted: number };
  view(): View;
  /** Pose la vue d'un coup, sans transition. */
  setView(view: View): void;
  /** « Tout afficher », sans transition. */
  fit(): void;
}

declare global {
  interface Window {
    __inkoiBoard?: BoardProbe;
  }
}

/** Durée d'une transition de la vue : celle du thème, nulle si les animations sont coupées. */
function motionMs(element: HTMLElement | null): number {
  if (!element || reducedMotion()) return 0;
  const value = getComputedStyle(element).getPropertyValue('--motion-duration').trim();
  const number = parseFloat(value);
  if (!Number.isFinite(number)) return 0;
  return value.endsWith('ms') ? number : number * 1000;
}

/** Copie d'un tracé, sans sa clé d'empilement : le cœur la pose devant. */
function freshCopy(copy: InkStroke, from: BoardStroke): BoardStroke {
  const { z: _z, ...raw } = from.raw;
  return boardStroke(copy, { ...from, z: '', raw });
}

/** Clé de la session (onglet ou fenêtre) où le message d'aide d'un lien a déjà été montré. */
const LINK_HINT_KEY = 'notylus.whiteboard.linkHint';

/** Montre le message d'aide d'un lien au clavier, une fois par session au plus. */
function showLinkHint(t: ReturnType<typeof useT>) {
  try {
    if (sessionStorage.getItem(LINK_HINT_KEY)) return;
    sessionStorage.setItem(LINK_HINT_KEY, '1');
  } catch {
    // Stockage indisponible : le message se montre, sans rien retenir.
  }
  toast(t('whiteboard.link.start'), 'info');
}

/** Retire le message d'aide d'un lien, s'il est encore là : le lien vient de finir. */
function hideLinkHint(t: ReturnType<typeof useT>) {
  const hint = t('whiteboard.link.start');
  const toasts = useToasts.getState();
  for (const shown of toasts.toasts) if (shown.message === hint) toasts.dismiss(shown.id);
}

/** Boîte de ce qu'une chose occupe à l'écran ; `null` : rien à en dire. */
type BoxOf = (item: BoardItem) => Rect | null;

/** Boîte commune de tracés, d'objets et de connecteurs ; `null` : rien. */
function selectionBox(items: readonly BoardItem[], boxOf: BoxOf): Rect | null {
  let box: Rect | null = null;
  for (const item of items) {
    const own = boxOf(item);
    if (own) box = union(box, own);
  }
  return box;
}

/** Boîte d'une chose qui n'est pas dans le tableau (presse-papiers) : rien à mesurer. */
const copiedBox: BoxOf = (item) =>
  isStroke(item) ? item.box : isObject(item) ? shownBox(item, null) : connectorBox(item);

/** La chose tient-elle dans le plan ? Un connecteur sans point n'a rien qui en sorte. */
const inPlane = (item: BoardItem) => {
  const box = itemBox(item);
  return !box || insidePlane(box);
};

/**
 * Texte riche (issue 703) : son éditeur (ProseMirror) n'est pas lu à l'ouverture du tableau, mais
 * juste après, pour être là à la première frappe.
 *
 * Astuce React : `React.lazy` suspend toujours un rendu, même son module déjà lu ; le texte
 * s'ouvrirait alors une image trop tard. Le composant chargé est donc gardé, et utilisé tel quel.
 */
let LoadedEditor: typeof import('./RichEditor').RichEditor | null = null;
const loadEditor = () =>
  import('./RichEditor').then((module) => {
    LoadedEditor = module.RichEditor;
    return { default: module.RichEditor };
  });
const LazyEditor = lazy(loadEditor);

const inField = (target: EventTarget | null) =>
  !!(target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]');

/** La boîte est-elle entière dans ce que la vue montre, hors de l'en-tête posé sur le canevas ? */
function wholeInView(board: Board, box: Rect): boolean {
  const { width, height, top } = board.engine.size;
  const seen = viewRect(board.store.get(), width, height, top);
  return box.x0 >= seen.x0 && box.y0 >= seen.y0 && box.x1 <= seen.x1 && box.y1 <= seen.y1;
}

/**
 * Vue d'un tableau ouvert pour la première fois sur cet appareil : son premier cadre (le début de
 * son plan) ; sans cadre, tout le tableau s'il reste lisible (25 % au moins), sinon sa région la
 * plus fournie. Jamais au-delà de 100 %. Un tableau vide : l'origine au centre (§ 3). `top` :
 * hauteur de l'en-tête posé sur le canevas (§ 7) ; « au centre » est le milieu de ce qu'il laisse.
 */
function firstView(session: BoardSession, width: number, height: number, top = 0): View {
  const capped = (rect: Rect): View => {
    const fitted = fitRect(rect, width, height, undefined, top);
    return fitted.zoom <= 1
      ? fitted
      : centredOn((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, 1, width, height, top);
  };
  const [frame] = readingOrder(session.frames);
  if (frame) return capped(objectBox(frame));
  const bounds = session.bounds();
  if (!bounds) return centredOn(0, 0, 1, width, height, top);
  const all = capped(bounds);
  if (all.zoom >= 0.25) return all;
  let densest: { count: number; rect: Rect } | null = null;
  for (const summary of session.regionSummaries)
    if (summary.bounds && summary.count > (densest?.count ?? 0))
      densest = {
        count: summary.count,
        rect: {
          x0: summary.bounds.minX,
          y0: summary.bounds.minY,
          x1: summary.bounds.maxX,
          y1: summary.bounds.maxY,
        },
      };
  return densest ? capped(densest.rect) : all;
}

/** Délai avant le retour de l'en-tête après un geste : une suite de traits ne le fait pas clignoter. */
const HEAD_BACK_MS = 600;
/** Déplacement du pointeur, en pixels, à partir duquel un appui est un geste et non un clic. */
const HEAD_SLOP = 4;
/** Marge gardée autour d'une sélection posée sous l'en-tête (poignées, anneau du focus). */
const HEAD_MARGIN = 12;
/** Ce que l'en-tête posé sur le canevas montre : ses pièces, seules à retenir le pointeur. */
const HEAD_PIECES = '.breadcrumb, .head-title, .head-menu, .wb-head > :not(.page-header)';

const noSubscribe = () => () => undefined;
const zero = () => 0;

interface Props {
  page: Page;
  /**
   * En-tête de la page, posé sur le canevas (ADR 0023 § 7, amendement du 29 décembre 2026) : la
   * vue occupe alors toute la surface de la page. Sans lui (banc de mesure), elle remplit son
   * conteneur comme avant.
   */
  head?: ReactNode;
  /** Banc de mesure : reçoit les prises du tableau ouvert, puis `null` à sa fermeture. */
  onProbe?: (probe: BoardProbe | null) => void;
}

export function WhiteboardView({ page, head, onProbe }: Props) {
  const t = useT();
  const locale = useLocale();
  const name = useObjectName();
  const connectorName = useConnectorName();
  const shell = useRef<HTMLDivElement>(null);
  const headEl = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const pattern = useRef<HTMLDivElement>(null);
  const composite = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [visible, setVisible] = useState<Visible>({ objects: [], connectors: [] });
  const [tool, setTool] = useState<BoardTool>('pen');
  const [ink, setInk] = useState(AUTO_COLOR);
  const [highlight, setHighlight] = useState(HIGHLIGHTERS[0]);
  const [size, setSize] = useState(3);
  const [eraser, setEraser] = useState<EraserMode>('stroke');
  const [shapes, setShapes] = useState(true);
  // Ce que pose l'outil Forme : une forme de base, ou un cadre.
  const [shape, setShape] = useState<string>('rounded');
  // Le doigt déplace la vue, seul le stylet dessine : activé au premier stylet vu, une fois.
  const [penOnly, setPenOnly] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  // Objet dont le texte est en cours d'écriture.
  const [editing, setEditing] = useState<string | null>(null);
  // Objets montrés déplacés le temps d'un geste : rien n'est écrit avant sa fin.
  const [moving, setMoving] = useState<ReadonlyMap<string, BoardObject> | null>(null);
  // Connecteurs dont un bout sans objet suit la sélection, le temps du même geste.
  const [movingLinks, setMovingLinks] = useState<ReadonlyMap<string, BoardConnector> | null>(null);
  // Lien en train de se faire (outil Connecteur, poignée de bout, clavier).
  const [linking, setLinking] = useState<Linking | null>(null);
  // Ce qu'un lecteur d'écran entend pendant un lien fait au clavier.
  const [status, setStatus] = useState('');
  // Place des commandes du bas : la palette au centre, à gauche, ou sous le zoom.
  const [controls, setControls] = useState<ControlsLayout>('centre');
  const [minimap, setMinimap] = useState(false);
  // « Dessiner » choisi sur un tableau vide : l'état vide s'efface avant le premier tracé.
  const [started, setStarted] = useState(false);
  // Ce qui a été copié ici, pour un presse-papiers qui ne rend pas notre type.
  const clipboard = useRef<{ data: string; text: string } | null>(null);
  const penSeen = useRef(false);
  // Objet atteint par Tab en lecture seule, à qui donner le focus dès qu'il est monté.
  const [focusId, setFocusId] = useState<string | null>(null);

  /*
   * Tableau, ou l'une de ses régions, reçu d'un autre appareil avant son journal (#646, #653) :
   * il se lit et ne s'écrit pas. Relu à chaque synchronisation qui touche la page (sa révision
   * change), et quand une écriture vient d'être refusée pour cette raison (`recheck`).
   */
  const revision = useWorkspace((s) => s.revisions[page.id] ?? 0);
  const [recheck, setRecheck] = useState(0);
  const [known, setKnown] = useState<{ id: string; awaiting: boolean } | null>(null);
  useEffect(() => {
    let cancelled = false;
    backend.awaitsJournal(page.id).then(
      (awaiting) => !cancelled && setKnown({ id: page.id, awaiting }),
      // Une lecture qui échoue ne bloque rien : le cœur refuse de toute façon une écriture.
      () => !cancelled && setKnown({ id: page.id, awaiting: false }),
    );
    return () => {
      cancelled = true;
    };
  }, [page.id, revision, recheck]);
  const awaiting = known?.id === page.id ? known.awaiting : null;
  const locked = awaiting !== false;

  // Mode développeur : latence du trait (ADR 0007) et mémoire des tuiles.
  const measuring = useDevTools((s) => s.inkLatency);
  const latency = useInkLatency(measuring);
  const record = useRef(latency.record);
  const [stats, setStats] = useState<EngineStats | null>(null);
  useEffect(() => {
    record.current = latency.record;
  });
  useEffect(() => {
    if (!measuring || !board) return;
    const timer = setInterval(() => setStats(board.engine.stats()), 500);
    return () => clearInterval(timer);
  }, [measuring, board]);

  const probeRef = useRef(onProbe);
  useEffect(() => {
    probeRef.current = onProbe;
  });
  // Dernier contenu reçu du cœur : lu à l'ouverture, puis à chaque relecture de la page.
  const content = useRef(page.content);
  const opened = useRef<unknown>(undefined);
  // Gestes du moteur (créé une fois) vers l'état du moment : rangés après chaque rendu.
  const gestures = useRef({
    place: (_kind: Placeable, _at: Rect | Point) => {},
    drag: (_dx: number, _dy: number, _done: boolean) => {},
    tap: (_id: string) => {},
    link: (_gesture: LinkGesture) => {},
  });

  // Astuce React : le tableau et son moteur vivent dans un effet, créés une fois les éléments
  // montés et défaits ensemble ; en développement, StrictMode rejoue l'effet, d'où la création
  // ici plutôt que dans un `useState` (un tableau fermé ne se rouvre pas).
  useEffect(() => {
    const pageId = page.id;
    let engine: CanvasEngine | null = null;
    const session = new BoardSession(pageId, backend, {
      onInk: (rect, urgent) => engine?.inkChanged(rect, urgent),
      onError: (error, held) => {
        toast(describeError(error), 'error');
        if (held > 0) {
          // Plus long qu'un message ordinaire : il dit ce qui n'est pas encore enregistré.
          useToasts
            .getState()
            .push({ kind: 'info', message: t('whiteboard.held', { count: held, n: held }) }, 10000);
          setRecheck((n) => n + 1);
        }
      },
    });
    opened.current = content.current;
    session.open(content.current);
    const store = new ViewStore({ tx: 0, ty: 0, zoom: 1 });
    let shown = () => {};
    const firstFrame = new Promise<void>((resolve) => (shown = resolve));
    const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
    engine = new CanvasEngine(
      session,
      store,
      {
        root: root.current!,
        composite: composite.current!,
        live: live.current!,
        layer: layer.current!,
        overlay: overlay.current!,
        pattern: pattern.current!,
      },
      {
        onVisible: setVisible,
        onSelect: (ids) => {
          setSelected(ids);
          setEditing(null);
        },
        onPen: () => {
          if (penSeen.current) return;
          penSeen.current = true;
          setPenOnly(true);
          toast(t('ink.palm.detected'), 'info');
        },
        onStrokeTime: (time) => record.current(time),
        onDrawn: () => setStarted(true),
        onFirstFrame: () => shown(),
        onPlace: (kind, at) => gestures.current.place(kind, at),
        onDrag: (dx, dy, done) => gestures.current.drag(dx, dy, done),
        onTap: (id) => gestures.current.tap(id),
        onLink: (gesture) => gestures.current.link(gesture),
      },
      { coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, deviceMemory: memory },
    );
    // Le dernier point connu d'un bout se pose sur le côté d'un texte tel qu'il est affiché.
    session.measure = engine.heightOf;
    // Vue de départ : la dernière sur cet appareil ; sinon ce que le tableau a de plus parlant,
    // ou l'origine au centre d'un tableau neuf.
    const made = engine;
    const saved = loadView(pageId);
    // Ouvert depuis le bloc d'un document (lot W1.7) : sur le cadre que le bloc montre, ou sur
    // tout le tableau ; un cadre disparu entre-temps laisse la vue habituelle.
    const target = useSearchTarget.getState().peekFrame(pageId);
    // Retirée après ce passage : en développement, StrictMode monte cet effet deux fois.
    if (target !== undefined) setTimeout(() => useSearchTarget.getState().doneFrame());
    /*
     * Dernière vue : gardée sur cet appareil seulement, après une rafale et en quittant. Le point
     * gardé est celui du milieu de ce que l'en-tête laisse libre (`centredOn`). Il est pris
     * (`take`) aux moments où la mise en page est celle que l'on voit : quand la vue est posée,
     * quand elle bouge, quand on touche au tableau. Jamais en quittant : le canevas et l'en-tête
     * ont alors déjà changé de taille, et une vue relue à ce moment-là dériverait d'une ouverture
     * à l'autre.
     */
    let timer: ReturnType<typeof setTimeout> | undefined;
    let kept: SavedView | null = null;
    const take = () => {
      const view = store.get();
      const now = made.size;
      if (!now.width || !now.height) return;
      kept = {
        x: (now.width / 2 - view.tx) / view.zoom,
        y: (now.top + Math.max(1, now.height - now.top) / 2 - view.ty) / view.zoom,
        zoom: view.zoom,
      };
    };
    const keep = () => {
      clearTimeout(timer);
      if (kept) saveView(pageId, kept);
    };
    /*
     * La vue d'ouverture se calcule avec la hauteur de l'en-tête, qui n'a pas toujours fini
     * d'arriver : le navigateur d'un livre et l'avis de lecture seule se lisent après le montage.
     * Tant que personne n'a touché ni à la vue ni au tableau (`opening`), elle est donc recalculée
     * quand cette hauteur grandit (`keepTop`) : la vue est la même que l'en-tête arrive avant ou
     * après, et le point gardé revient au même endroit d'une ouverture à l'autre.
     */
    let opening = true;
    let placing = false;
    const place = () => {
      const { width, height, top } = made.size;
      placing = true;
      made.setView(
        aimedView(session, target, width, height, top) ??
          (saved
            ? centredOn(saved.x, saved.y, saved.zoom, width, height, top)
            : firstView(session, width, height, top)),
      );
      placing = false;
      // La vue d'ouverture est déjà la dernière vue : un tableau où l'on travaille sans la
      // déplacer se rouvre au même endroit, pas recadré sur ce que l'on vient d'y poser.
      take();
    };
    // L'en-tête est déjà monté : sa hauteur du moment est connue avant la première vue.
    made.keepTop(headEl.current?.offsetHeight ?? 0);
    place();
    const keepTop = (top: number) => {
      const before = made.size.top;
      made.keepTop(top);
      // Reposée seulement quand l'en-tête grandit : c'est alors qu'il couvrirait ce que la vue
      // montre. Quand il rétrécit rien n'est caché, et c'est aussi ce qui arrive en quittant la
      // page, où l'on ne veut ni déplacer la vue ni reprendre son point.
      if (opening && top > before) place();
    };
    // Un appui ou une touche dans la vue : elle n'est plus celle de l'ouverture, même si la vue
    // n'a pas bougé (on écrit le titre, on dessine). Le point est repris : l'en-tête a pu changer
    // de hauteur depuis que la vue a été posée.
    const frame = shell.current;
    const used = () => {
      opening = false;
      take();
    };
    const USES = ['pointerdown', 'keydown'] as const;
    for (const type of USES) frame?.addEventListener(type, used, { capture: true, passive: true });
    const unsubscribe = store.subscribe(() => {
      if (placing) return;
      opening = false;
      take();
      clearTimeout(timer);
      timer = setTimeout(keep, VIEW_SAVE_MS);
    });
    // Molette non passive : `preventDefault` garde la page immobile pendant un zoom.
    const element = root.current!;
    const created = engine;
    const onWheel = (event: WheelEvent) => created.wheel(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    setBoard({ session, engine, store, keepTop });
    setSelected([]);
    setEditing(null);
    setMoving(null);
    setMovingLinks(null);
    setLinking(null);
    const probe: BoardProbe = {
      firstFrame,
      painted: () => created.painted(),
      stats: () => ({
        ...created.stats(),
        count: session.count(),
        mounted: layer.current?.childElementCount ?? 0,
      }),
      view: () => store.get(),
      setView: (view) => created.setView(view),
      fit: () => {
        const view = created.fitView();
        if (view) created.setView(view);
      },
    };
    probeRef.current?.(probe);
    if (useDevTools.getState().inkLatency) window.__inkoiBoard = probe;
    return () => {
      probeRef.current?.(null);
      if (window.__inkoiBoard === probe) delete window.__inkoiBoard;
      unsubscribe();
      keep();
      for (const type of USES) frame?.removeEventListener(type, used, true);
      element.removeEventListener('wheel', onWheel);
      // Objets gardés faute de journal, jamais écrits : dit, pas perdu en silence.
      const lost = session.held.length;
      if (lost) toast(t('whiteboard.heldLost', { count: lost, n: lost }), 'error');
      created.destroy();
      session.close();
      clearActiveBoard(pageId);
      setBoard(null);
    };
    // `t` change avec la langue : le tableau ne se rouvre pas pour autant.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  // Le lien fini, abandonné, ou défait par la lecture seule : son message d'aide part avec lui.
  useEffect(() => {
    if (!linking) hideLinkHint(t);
  }, [linking, t]);

  // Commandes du bas : leur place suit les largeurs mesurées du canevas, de la palette et du zoom
  // (`controlsLayout`), pas un seuil écrit dans le CSS qu'un outil de plus rendrait faux.
  useEffect(() => {
    const host = stage.current;
    if (!board || !host) return;
    const read = () => {
      const palette = host.querySelector<HTMLElement>('.wb-palette');
      const corner = host.querySelector<HTMLElement>('.wb-corner');
      if (!palette || !corner) return;
      // Largeur entière de la palette, même quand elle défile : son contenu et ses bords.
      const full = palette.scrollWidth + palette.offsetWidth - palette.clientWidth;
      setControls(controlsLayout(host.clientWidth, full, corner.offsetWidth));
    };
    const observer = new ResizeObserver(read);
    observer.observe(host);
    for (const element of host.querySelectorAll('.wb-palette, .wb-corner'))
      observer.observe(element);
    read();
    return () => observer.disconnect();
  }, [board]);

  /*
   * En-tête de la page posé sur le canevas (§ 7) : sa hauteur, et celle de l'avis de lecture seule
   * posé sous lui, sont gardées libres par les cadrages (`engine.top`), par la barre de la
   * sélection (`headTop`) et par ce qui est posé sur le canevas (`--wb-top`). Mesurée par un
   * observateur : elle change avec le fil d'Ariane, la taille du texte, la largeur.
   */
  const [headTop, setHeadTop] = useState(0);
  const pieces = useRef<DOMRect[]>([]);
  const readHead = useCallback(() => {
    const host = shell.current;
    const element = headEl.current;
    if (!host || !element) return 0;
    const notice = host.querySelector<HTMLElement>(':scope > .page-notice');
    host.style.setProperty('--wb-head', `${element.offsetHeight}px`);
    const top = notice ? notice.offsetTop + notice.offsetHeight : element.offsetHeight;
    host.style.setProperty('--wb-top', `${top}px`);
    // Ce que l'en-tête montre vraiment : le reste de sa bande laisse voir et toucher le canevas.
    const origin = host.getBoundingClientRect();
    pieces.current = [...element.querySelectorAll(HEAD_PIECES)].map((piece) => {
      const box = piece.getBoundingClientRect();
      return new DOMRect(box.x - origin.x, box.y - origin.y, box.width, box.height);
    });
    return top;
  }, []);
  useEffect(() => {
    const host = shell.current;
    const element = headEl.current;
    if (!host || !element) return;
    const read = () => {
      const top = readHead();
      setHeadTop(top);
      board?.keepTop(top);
    };
    const observer = new ResizeObserver(read);
    observer.observe(element);
    for (const child of element.querySelectorAll(`.page-header, ${HEAD_PIECES}`))
      observer.observe(child);
    const notice = host.querySelector(':scope > .page-notice');
    if (notice) observer.observe(notice);
    read();
    return () => observer.disconnect();
    // `awaiting` : l'avis de lecture seule vient d'apparaître ou de partir.
  }, [board, readHead, awaiting]);

  /*
   * L'en-tête s'efface pendant un tracé ou un déplacement, et revient ensuite (§ 7). Tout se
   * passe sur l'élément (`data-gesture`, lu par la feuille de style) : aucun état React, donc
   * aucun rendu pendant un tracé. Le pointeur n'est suivi que jusqu'à ce que le geste soit
   * reconnu (quelques pixels) : un simple clic ne fait pas clignoter le titre, et une fois
   * l'en-tête effacé plus rien n'écoute les points du tracé.
   *
   * Un doigt posé sur une pièce de l'en-tête (titre, menu) lui appartient tant qu'il est seul. Dès
   * qu'un second doigt se pose, sur l'en-tête ou sur le canevas, c'est un pincement : les doigts
   * de l'en-tête sont rendus au moteur, qui pince la vue comme s'ils étaient partis du canevas.
   */
  useEffect(() => {
    const host = shell.current;
    const canvas = root.current;
    const element = headEl.current;
    if (!host || !canvas || !element) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = new Map<number, { x: number; y: number }>();
    /** Doigts posés sur une pièce de l'en-tête, pas encore rendus au moteur : là où ils sont. */
    const held = new Map<number, PointerEvent>();
    // Suivi seulement tant qu'un doigt attend sur l'en-tête : jamais pendant un tracé.
    const onHeldMove = (event: PointerEvent) => {
      if (held.has(event.pointerId)) held.set(event.pointerId, event);
    };
    const hold = (event: PointerEvent) => {
      if (!held.size) window.addEventListener('pointermove', onHeldMove, true);
      held.set(event.pointerId, event);
    };
    const release = (id?: number) => {
      if (!held.size) return;
      if (id === undefined) held.clear();
      else held.delete(id);
      if (!held.size) window.removeEventListener('pointermove', onHeldMove, true);
    };
    const away = () => {
      clearTimeout(timer);
      host.dataset.gesture = '';
      canvas.removeEventListener('pointermove', onMove, true);
    };
    const back = () => {
      clearTimeout(timer);
      timer = setTimeout(() => delete host.dataset.gesture, HEAD_BACK_MS);
    };
    function onMove(event: PointerEvent) {
      const from = down.get(event.pointerId);
      if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) >= HEAD_SLOP) away();
    }
    /** Rend au moteur les doigts posés sur l'en-tête : la suite de leur geste va au canevas. */
    const giveHeld = () => {
      const engine = board?.engine;
      if (!engine || !held.size) return;
      for (const [id, last] of held) {
        down.set(id, { x: last.clientX, y: last.clientY });
        live.current?.setPointerCapture?.(id);
        // Le moteur lit la place du doigt là où il est arrivé (son dernier évènement) : s'il a
        // glissé sur le titre avant que le second ne se pose, le pincement part de l'écart réel
        // des doigts, sans saut de zoom.
        engine.pointerDown(last);
      }
      release();
      // Le titre ne garde pas le focus qu'un doigt du pincement lui aurait donné.
      if (element.contains(document.activeElement)) canvas.focus({ preventScroll: true });
      away();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      const touch = event.pointerType === 'touch';
      if (touch && target && element.contains(target)) {
        if (!held.size && !down.size) {
          // Seul : il est à l'en-tête (appui sur le titre, le menu).
          hold(event);
          return;
        }
        // Second doigt, posé sur l'en-tête : il part au canevas avec le premier.
        hold(event);
        giveHeld();
        event.preventDefault();
        return;
      }
      if (!target || !canvas.contains(target)) return;
      // Second doigt, posé sur le canevas : celui de l'en-tête le rejoint, avant que le canevas
      // ne reçoive le sien (cet écouteur est en capture sur la fenêtre).
      if (touch) giveHeld();
      down.set(event.pointerId, { x: event.clientX, y: event.clientY });
      // Second contact : un pincement, reconnu sans attendre.
      if (down.size > 1) away();
      else canvas.addEventListener('pointermove', onMove, { capture: true, passive: true });
    };
    const onUp = (event: PointerEvent) => {
      release(event.pointerId);
      if (!down.delete(event.pointerId) || down.size) return;
      canvas.removeEventListener('pointermove', onMove, true);
      if ('gesture' in host.dataset) back();
    };
    const onWheel = () => {
      away();
      back();
    };
    // Sur une pièce de l'en-tête, la molette déplace et zoome le canevas comme juste à côté :
    // le navigateur d'un livre prend toute la largeur, et le canevas ne l'entend pas (il est son
    // voisin, pas son parent). Non passive : `preventDefault` retient le zoom de la fenêtre.
    const onHeadWheel = (event: WheelEvent) => {
      if (!board) return;
      board.engine.wheel(event);
      onWheel();
    };
    window.addEventListener('pointerdown', onDown, true);
    element.addEventListener('wheel', onHeadWheel, { passive: false });
    canvas.addEventListener('wheel', onWheel, { passive: true });
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      clearTimeout(timer);
      delete host.dataset.gesture;
      window.removeEventListener('pointerdown', onDown, true);
      canvas.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointermove', onHeldMove, true);
      element.removeEventListener('wheel', onHeadWheel);
      canvas.removeEventListener('wheel', onWheel);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [board]);

  // Page relue après une synchronisation (journal reçu) ou une version restaurée : le tableau
  // relit son enveloppe et ses régions, sans toucher à la vue ni au geste en cours. Il relit
  // lui-même plutôt que de reprendre cette page : elle a pu être lue avant une écriture d'ici.
  useEffect(() => {
    content.current = page.content;
    if (!board || opened.current === page.content) return;
    opened.current = page.content;
    board.session.refresh();
  }, [board, page.content]);

  // L'attente est levée : ce qui avait été gardé à l'écran repart au cœur.
  useEffect(() => {
    if (board && awaiting === false) void board.session.retryHeld();
  }, [board, awaiting, revision]);

  // Astuce React : les réglages des outils sont recopiés au moteur après chaque rendu, avant tout
  // évènement ; le moteur les lit au moment du geste, sans être recréé quand ils changent.
  useLayoutEffect(() => {
    board?.engine.setTools({
      tool,
      ink,
      highlight,
      size,
      eraser,
      shapes,
      penOnly,
      locked,
      frame: shape === 'frame',
    });
    board?.engine.setSelection(selected);
  });

  // Quitter la page en plein tracé (changement d'onglet au clavier) : il est écrit d'abord.
  usePendingEdit(() => board?.engine.finish());

  const version = useSyncExternalStore(
    board?.session.subscribe ?? noSubscribe,
    board?.session.snapshot ?? zero,
  );
  const session = board?.session;
  const measure = useCallback(
    (object: BoardObject) => board?.engine.heightOf(object) ?? null,
    [board],
  );

  /* ── Sélection ────────────────────────────────────────────────────────── */

  const chosen = useMemo(
    () =>
      session ? selected.map((id) => session.item(id)).filter((i): i is BoardItem => !!i) : [],
    // `version` : un objet choisi change quand il est déplacé ou relu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, selected, version],
  );
  const chosenStrokes = useMemo(() => chosen.filter(isStroke), [chosen]);
  const chosenObjects = useMemo(() => chosen.filter(isObject), [chosen]);
  const chosenConnectors = useMemo(() => chosen.filter(isConnector), [chosen]);
  // Tracés de la sélection, pour l'aperçu du moteur : le même ensemble tant qu'elle ne change pas.
  const strokeIds = useMemo(() => new Set(chosenStrokes.map((s) => s.id)), [chosenStrokes]);
  // Un objet seul a son cadre à lui (poignées) ; le reste, celui du lasso.
  const single = chosenObjects.length === 1 && chosen.length === 1 ? chosenObjects[0] : null;
  // Un connecteur seul a le sien aussi : une poignée par bout.
  const singleLink =
    chosenConnectors.length === 1 && chosen.length === 1 ? chosenConnectors[0] : null;
  const edited = editing && session ? (session.object(editing) ?? null) : null;
  const editedLink = editing && session ? (session.connector(editing) ?? null) : null;

  const findObject = useCallback((id: string) => session?.object(id) ?? null, [session]);
  /**
   * Un connecteur seul : sa boîte et celle de ses objets montés. La barre se pose autour, pour
   * ne pas couvrir l'objet qu'il relie, quand elle y tient.
   */
  const linkAround = useMemo((): Rect | null => {
    if (!singleLink) return null;
    const mounted = new Set(visible.objects.map((object) => object.id));
    let box: Rect | null = null;
    for (const end of [singleLink.from, singleLink.to]) {
      const object = end.item && mounted.has(end.item) ? findObject(end.item) : null;
      if (object) box = union(box, shownBox(object, measure(object)));
    }
    return box;
  }, [singleLink, visible, findObject, measure]);
  const isLoose = useCallback(
    (end: { item: string | null }) => !!session && session.isLoose(end),
    // `version` : un bout disparaît ou revient avec une réponse du cœur.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, version],
  );
  /** Ce qu'une chose du tableau occupe : un texte à sa hauteur affichée, un connecteur par son tracé. */
  const boxOf = useCallback<BoxOf>(
    (item) => {
      if (isStroke(item)) return item.box;
      if (isObject(item)) return shownBox(item, measure(item));
      const link = connectorLink(item, findObject, measure);
      if (!link) return connectorBox(item);
      let box: Rect | null = null;
      for (const p of linkPolyline(link, item.path))
        box = union(box, { x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      return box;
    },
    [findObject, measure],
  );

  /*
   * Ce que l'on a choisi, ou l'objet dont on écrit le texte, passe sous l'en-tête : il s'efface
   * tant que cela dure (`data-under`), pour que ni le titre ni le menu ne couvrent une poignée ou
   * un champ. La boîte de la sélection est calculée une fois par sélection ; pendant un
   * déplacement de la vue, il ne reste que la comparaison de quelques rectangles, hors de React.
   */
  useEffect(() => {
    const host = shell.current;
    if (!board || !host || !headEl.current) return;
    const box = locked ? null : selectionBox(chosen, boxOf);
    // Un objet seul a sa poignée de rotation au-dessus de lui.
    const lift = single ? BAR_ROTATE : 0;
    const check = () => {
      const view = board.store.get();
      const under =
        !!box &&
        pieces.current.some(
          (piece) =>
            box.x0 * view.zoom + view.tx - HEAD_MARGIN < piece.right &&
            box.x1 * view.zoom + view.tx + HEAD_MARGIN > piece.left &&
            box.y0 * view.zoom + view.ty - lift - HEAD_MARGIN < piece.bottom &&
            box.y1 * view.zoom + view.ty + HEAD_MARGIN > piece.top,
        );
      if (under) host.dataset.under = '';
      else delete host.dataset.under;
    };
    check();
    const unsubscribe = board.store.subscribe(check);
    return () => {
      unsubscribe();
      delete host.dataset.under;
    };
    // `headTop` : les pièces de l'en-tête viennent d'être remesurées.
  }, [board, chosen, boxOf, single, locked, headTop]);

  const focusCanvas = useCallback(() => root.current?.focus({ preventScroll: true }), []);
  /*
   * Le focus ne retombe jamais sur `<body>` (docs/UI.md § 4). Le cadre de la sélection, le champ
   * d'un objet et la barre flottante disparaissent avec ce qu'ils servent (objet supprimé,
   * annulé, retiré par un autre appareil, outil changé) : s'ils avaient le focus, il revient au
   * canevas. Un clic hors du tableau, lui, emporte le focus ailleurs : on ne le reprend pas.
   */
  const focusHere = useRef(false);
  useEffect(() => {
    const onFocus = (event: FocusEvent) => {
      focusHere.current = !!stage.current?.contains(event.target as Node);
    };
    const onDown = (event: PointerEvent) => {
      if (!stage.current?.contains(event.target as Node)) focusHere.current = false;
    };
    document.addEventListener('focusin', onFocus);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, []);
  useLayoutEffect(() => {
    if (focusHere.current && document.activeElement === document.body) focusCanvas();
  });
  const focusSelection = useCallback(
    () =>
      overlay.current
        ?.querySelector<HTMLElement>('.lasso-box, .wb-connector-box')
        ?.focus({ preventScroll: true }),
    [],
  );

  /**
   * Tracés et objets de la sélection, transformés (un objet inconnu ne se modifie pas, § 3). Un
   * connecteur n'a pas de place à lui : seul le dernier point d'un bout sans objet suit la
   * sélection ; un bout relié suit son objet, que le tableau réécrit avec lui (`session.commit`).
   */
  const transformed = useCallback(
    (transform: Transform): BoardItem[] => [
      ...transformStrokes(chosenStrokes, strokeIds, transform).map((s, i) =>
        boardStroke(s, chosenStrokes[i]),
      ),
      ...chosenObjects
        .filter((o) => o.kind !== 'unknown')
        .map((o) => transformObject(o, transform, measure(o))),
      ...chosenConnectors
        .map((c) => transformConnector(c, transform, isLoose))
        .filter((c, i) => c !== chosenConnectors[i]),
    ],
    [chosenStrokes, chosenObjects, chosenConnectors, strokeIds, measure, isLoose],
  );

  /** Montre la sélection transformée, sans rien écrire ; `null` : fin de l'aperçu. */
  const previewSelection = useCallback(
    (transform: Transform | null) => {
      if (!board) return;
      board.engine.previewSelection(transform ? strokeIds : null, transform);
      if (!transform) {
        setMovingLinks(null);
        return setMoving(null);
      }
      const shown = new Map<string, BoardObject>();
      for (const object of chosenObjects)
        if (object.kind !== 'unknown')
          shown.set(object.id, transformObject(object, transform, measure(object)));
      setMoving(shown);
      const links = new Map<string, BoardConnector>();
      for (const connector of chosenConnectors) {
        const moved = transformConnector(connector, transform, isLoose);
        if (moved !== connector) links.set(connector.id, moved);
      }
      setMovingLinks(links.size ? links : null);
    },
    [board, chosenObjects, chosenConnectors, strokeIds, measure, isLoose],
  );

  /** Écrit la sélection transformée, à la fin du geste. */
  const transformSelection = useCallback(
    (transform: Transform) => {
      if (!session || !chosen.length) return;
      const before = selectionBox(chosen, boxOf);
      let moved = transformed(transform);
      if (!before || !moved.length) return;
      // Au bord du plan, un déplacement s'arrête ; une autre transformation qui en sortirait
      // n'est pas faite. Rien n'est envoyé au cœur pour être refusé (ADR 0023 § 3).
      if (!moved.every(inPlane)) {
        if (transform.scale !== 1 || transform.angle !== 0) return toast(t('whiteboard.edge'));
        moved = transformed({ ...transform, ...clampMove(before, transform.dx, transform.dy) });
        toast(t('whiteboard.edge'));
        if (!moved.every(inPlane)) return;
      }
      void session.commit({ remove: [], put: moved });
    },
    [session, chosen, transformed, boxOf, t],
  );

  /** Un objet seul, changé par son cadre (déplacé, redimensionné, tourné) : écrit s'il tient dans le plan. */
  const commitObject = useCallback(
    (object: BoardObject) => {
      if (!session) return;
      if (!insidePlane(objectBox(object))) return toast(t('whiteboard.edge'));
      void session.commit({ remove: [], put: [object] });
    },
    [session, t],
  );
  const previewObject = useCallback(
    (object: BoardObject | null) => setMoving(object ? new Map([[object.id, object]]) : null),
    [],
  );

  /**
   * Pose des choses copiées (tracés, objets, connecteurs), décalées, sous de nouveaux
   * identifiants. Un connecteur copié avec ses objets relie les copies, pas les originaux ; copié
   * avec un seul, son autre bout reste sur l'objet d'origine. `here` : la copie vient de ce
   * tableau. Venue d'un autre, un bout sans copie n'y vise plus rien : il suit la copie, jusqu'à
   * son dernier point, et le cœur le dira disparu.
   */
  const paste = useCallback(
    (items: readonly BoardItem[], dx: number, dy: number, here: boolean) => {
      if (!session || !items.length) return;
      const offset = { x: dx, y: dy };
      const strokes = items.filter(isStroke);
      const strokeCopies = copyStrokes(strokes, new Set(strokes.map((s) => s.id)), offset);
      // Dans l'ordre de leur empilement : le cœur pose chacun devant le précédent.
      const others = items
        .filter(
          (item): item is BoardObject | BoardConnector =>
            !isStroke(item) && (isConnector(item) || item.kind !== 'unknown'),
        )
        .sort(byStack);
      const ids = new Map<string, string>();
      for (const item of others) if (isObject(item)) ids.set(item.id, crypto.randomUUID());
      const stays = (id: string) => here && !session.isLost(id);
      // Un connecteur copié sans aucun de ses objets, dont chaque bout reste sur un objet de ce
      // tableau, se dessinerait exactement sur l'original : il n'est pas recréé.
      const doubled = (connector: BoardConnector) =>
        [connector.from, connector.to].every(
          (end) => !!end.item && !ids.has(end.item) && stays(end.item),
        );
      const copies: BoardItem[] = [
        ...strokeCopies.map((copy, i) => freshCopy(copy, strokes[i])),
        ...others.flatMap((item): BoardItem[] => {
          if (isObject(item)) return [copyObject(item, offset, ids.get(item.id))];
          return doubled(item) ? [] : [copyConnector(item, ids, offset, stays)];
        }),
      ];
      if (!copies.length) return;
      if (!copies.every(inPlane)) return toast(t('whiteboard.edge'));
      void session.commit({ remove: [], put: copies });
      setEditing(null);
      setSelected(copies.map((item) => item.id));
      setStarted(true);
    },
    [session, t],
  );

  const removeSelection = useCallback(() => {
    if (!session || !selected.length) return;
    void session.commit({ remove: selected, put: [] });
    setSelected([]);
    setEditing(null);
    // Le cadre disparaît avec le focus : il revient au canevas, pas à `<body>`.
    focusCanvas();
  }, [session, selected, focusCanvas]);

  const onSelectionAction = useCallback(
    (action: SelectionAction) => {
      if (!board) return;
      const zoom = board.store.get().zoom;
      // Copier passe par le presse-papiers du système (`onCopy`).
      if (action === 'copy') return;
      if (action === 'duplicate')
        return paste(chosen, COPY_OFFSET / zoom, COPY_OFFSET / zoom, true);
      if (action === 'delete') return removeSelection();
      setSelected([]);
      setEditing(null);
      focusCanvas();
    },
    [board, chosen, paste, removeSelection, focusCanvas],
  );

  /* ── Objets ───────────────────────────────────────────────────────────── */

  /** Milieu de ce que l'on voit, dans le plan. */
  const viewCentre = useCallback((): Point => {
    if (!board) return { x: 0, y: 0 };
    // Le milieu de ce que l'en-tête laisse libre : ce que l'on pose n'arrive pas sous lui.
    const { width, height, top } = board.engine.size;
    const view = board.store.get();
    const middle = top + Math.max(1, height - top) / 2;
    return { x: (width / 2 - view.tx) / view.zoom, y: (middle - view.ty) / view.zoom };
  }, [board]);

  /**
   * Marque des écritures d'une même séance d'écriture dans un objet (pose comprise) : le tableau
   * n'en fait qu'un geste à annuler.
   */
  const editNonce = useRef(0);
  const editKey = (id: string) => `texte:${id}:${editNonce.current}`;

  /** Pose un objet neuf, le choisit, et ouvre son texte : le focus y est (docs/UI.md § 4). */
  const place = useCallback(
    (
      kind: Placeable,
      at: Rect | Point,
      options: { shape?: string; text?: string; size?: readonly [number, number] } = {},
    ) => {
      if (!session || locked) return;
      const object = newObject(kind, at, {
        shape: options.shape ?? (shape === 'frame' ? 'rounded' : shape),
        text: options.text,
        size: options.size,
      });
      if (!insidePlane(objectBox(object))) return toast(t('whiteboard.edge'));
      // Poser un objet et écrire dedans ne font qu'un geste à annuler (`editKey`).
      editNonce.current++;
      void session.commit({ remove: [], put: [object] }, { merge: editKey(object.id) });
      setSelected([object.id]);
      setEditing(object.id);
      setTool('select');
      setStarted(true);
    },
    [session, locked, shape, t],
  );

  /**
   * Pose une forme de la bibliothèque des diagrammes, centrée sur un point, à la taille que la
   * bibliothèque lui donne et avec son texte de départ. Trois d'entre elles ont leur objet à
   * elles sur un tableau (§ 5, la même correspondance que la conversion d'un diagramme) : la
   * note est un post-it, le conteneur un cadre, le texte un texte.
   */
  const placeShape = useCallback(
    (id: string, centre: Point) => {
      const def = shapeDef(id);
      if (id === 'note') return place('note', centre);
      if (id === 'container') return place('frame', centre);
      // Un texte se pose par son coin : centré sur le point à sa largeur par défaut.
      if (id === 'text') return place('text', { x: centre.x - 160, y: centre.y - 16 });
      place('shape', centre, {
        shape: id,
        size: [def.width, def.height],
        text: shapeDefaultText(t, id),
      });
    },
    [place, t],
  );

  /**
   * Pose un modèle (ADR 0023 § 8, lot W1.8) : un groupe de cadres, de post-its et de textes
   * ordinaires, à l'échelle du plan quel que soit le zoom, sous des identifiants neufs.
   *
   * - **Où** : centré sur le milieu de ce que l'on voit ; si la place est prise ou touche le bord
   *   du plan, à la première place libre (`freePlace`), jugée sur tout le tableau et pas
   *   seulement sur ce qui est monté (`session.occupied`).
   * - **Une écriture** : tous ses objets partent ensemble (`whiteboards_write`, une transaction du
   *   cœur), sans clé `z` : le cœur les pose devant tout le reste, dans l'ordre de la liste. Un
   *   seul geste à annuler ; refusée, il ne reste rien du modèle.
   * - **Geste en cours** : il finit d'abord, comme au relâchement (un tracé est écrit, une
   *   sélection déplacée est posée), un lien fait au clavier est abandonné, et le texte en cours
   *   de frappe part avec son champ. Le modèle fait ensuite son propre geste.
   * - **Après** : le groupe est choisi (son cadre prend le focus, les flèches le déplacent) ; s'il
   *   n'est pas en entier à l'écran, la vue va à lui, sans jamais s'approcher.
   */
  const placeTemplate = useCallback(
    (id: BoardTemplateId) => {
      if (!board || locked) return;
      board.engine.finish();
      setLinking(null);
      setStatus('');
      const centre = viewCentre();
      const size = groupBox(boardTemplate(id));
      if (!size) return;
      // La boîte du modèle, son milieu sur celui de la vue, à des coordonnées entières.
      const origin = {
        x: Math.round(centre.x - (size.x0 + size.x1) / 2),
        y: Math.round(centre.y - (size.y0 + size.y1) / 2),
      };
      const centred: Rect = {
        x0: size.x0 + origin.x,
        y0: size.y0 + origin.y,
        x1: size.x1 + origin.x,
        y1: size.y1 + origin.y,
      };
      const shift = freePlace(centred, board.session.occupied(measure));
      const objects = boardTemplate(id, { x: origin.x + shift.x, y: origin.y + shift.y });
      // Toujours dans le plan (`freePlace`) : rien à vérifier ici avant d'écrire.
      void board.session.commit({ remove: [], put: objects });
      setTool('select');
      setEditing(null);
      setSelected(objects.map((object) => object.id));
      setStarted(true);
      const box = groupBox(objects);
      const { width, height, top } = board.engine.size;
      if (!box || !width || !height || wholeInView(board, box)) return;
      // La vue se déplace, et s'éloigne s'il le faut : elle ne s'approche pas.
      const zoom = Math.min(
        board.store.get().zoom,
        fitRect(box, width, height, undefined, top).zoom,
      );
      board.engine.moveTo(
        centredOn((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, zoom, width, height, top),
        motionMs(root.current),
      );
    },
    [board, locked, viewCentre, measure],
  );

  const insert = useCallback(
    (what: BoardInsert) => {
      if (typeof what === 'object' && 'template' in what) return placeTemplate(what.template);
      const centre = viewCentre();
      if (typeof what === 'string') {
        const at = what === 'text' ? { x: centre.x - 160, y: centre.y - 16 } : centre;
        return place(what, at);
      }
      placeShape(what.shape, centre);
    },
    [place, placeShape, placeTemplate, viewCentre],
  );

  const [importing, setImporting] = useState(false);
  /** Images choisies, collées ou déposées : en pièces jointes (ADR 0020), jamais dans le contenu. */
  const addImages = useCallback(
    async (files: File[], at?: Point) => {
      if (!session || locked || !files.length) return;
      setImporting(true);
      try {
        const centre = at ?? viewCentre();
        const added: BoardObject[] = [];
        for (const file of files) {
          const { ref, ratio } = await importPageImage(file);
          const step = added.length * IMAGE_STEP;
          added.push(newImage(ref, ratio, { x: centre.x + step, y: centre.y + step }));
        }
        if (!added.every((image) => insidePlane(objectBox(image))))
          return void toast(t('whiteboard.edge'));
        void session.commit({ remove: [], put: added });
        // Les images posées restent choisies : on les place tout de suite.
        setTool('select');
        setEditing(null);
        setSelected(added.map((image) => image.id));
        setStarted(true);
      } catch {
        toast(t('ink.objects.importFailed'), 'error');
      } finally {
        setImporting(false);
      }
    },
    [session, locked, viewCentre, t],
  );

  /**
   * Pose le motif choisi dans la fenêtre des décorations (#701), au milieu de ce que l'on voit. Une
   * image de « Mes images » est déjà une pièce jointe : seules ses proportions sont à lire.
   */
  const decorate = useCallback(
    async ({ type, ref, tone }: DecorChoice) => {
      if (!session || locked) return;
      const centre = viewCentre();
      let object: BoardObject;
      if (type === 'image') {
        const size = await attachmentUrl(ref)
          .then(decodedSize)
          .catch(() => null);
        object = newDecorImage(ref, size ? size.height / size.width : 1, centre);
      } else object = newDecoration(type, ref, tone, centre);
      if (!insidePlane(objectBox(object))) return void toast(t('whiteboard.edge'));
      void session.commit({ remove: [], put: [object] });
      setTool('select');
      setEditing(null);
      setLinking(null);
      setSelected([object.id]);
      setStarted(true);
    },
    [session, locked, viewCentre, t],
  );
  // La fenêtre des décorations pose sur le tableau ouvert. Astuce React : l'effet rend la fonction
  // qui le retire ; il se rejoue quand `decorate` change, et le store garde la fenêtre ouverte.
  useEffect(() => {
    if (!session || locked) return;
    return useDecor.getState().register((choice) => void decorate(choice));
  }, [session, locked, decorate]);
  // Un tableau qui attend son journal ne se décore pas : une fenêtre demandée depuis le menu de la
  // page ne s'ouvrira pas plus tard, devant une autre page.
  useEffect(() => {
    if (awaiting) useDecor.getState().closePicker();
  }, [awaiting]);

  /**
   * Écrit le texte tapé dans un objet, ou l'étiquette d'un connecteur : les écritures d'une même
   * frappe font un seul geste.
   */
  const writeText = useCallback(
    (id: string, { text, rich }: { text: string; rich?: RichValue['rich'] }) => {
      const item = session?.item(id);
      if (!session || !item || isStroke(item)) return undefined;
      const next = isConnector(item)
        ? relabelConnector(item, text)
        : retextObject(item, text, rich);
      if (next === item) return undefined;
      return session.commit({ remove: [], put: [next] }, { merge: editKey(id) });
    },
    [session],
  );
  useEffect(() => {
    if (board && !locked) void loadEditor();
  }, [board, locked]);

  const openLink = useCallback(
    (link: RichLink) => {
      if (!('page' in link)) return void openExternal(link.url);
      if (!useWorkspace.getState().pages.some((page) => page.id === link.page))
        return toast(t('editor.pages.deletedTitle'), 'error');
      openPage(link.page);
    },
    [t],
  );
  /**
   * Toucher sur le texte de l'objet choisi : une case se coche sans ouvrir le texte. Un lien, avec
   * ⌘/Ctrl, s'ouvre par `onOpenLinkClick`.
   */
  const tapText = useCallback(
    (event: ReactPointerEvent, id: string) => {
      const { clientX, clientY, pointerType } = event;
      const hit = root.current && richHit(root.current, clientX, clientY, pointerType === 'touch');
      const object = session?.object(id);
      // Un objet posé par-dessus celui qui est choisi : ce n'est pas lui que l'on coche.
      if (!session || !object || hit?.id !== id) return false;
      if (hit.link) return isMac ? event.metaKey : event.ctrlKey;
      if (hit.line === undefined || !object.rich) return false;
      void session.commit({
        remove: [],
        put: [retextObject(object, object.text, toggleCheck(object.rich, hit.line))],
      });
      return true;
    },
    [session],
  );
  /** ⌘/Ctrl + clic sur un lien : il s'ouvre, quel que soit l'outil, même en lecture seule. */
  const onOpenLinkClick = (event: ReactMouseEvent) => {
    if (!(isMac ? event.metaKey : event.ctrlKey) || inField(event.target)) return;
    const link = root.current && richHit(root.current, event.clientX, event.clientY)?.link;
    if (link) openLink(link);
  };
  const startEdit = useCallback((id: string) => {
    editNonce.current++;
    setEditing(id);
  }, []);
  const endEdit = useCallback(
    (id: string, text: string, byKey: boolean) => {
      setEditing((current) => (current === id ? null : current));
      const object = session?.object(id);
      // Un texte laissé vide n'est rien : il part avec le champ.
      if (session && object?.kind === 'text' && !text.trim()) {
        // Même geste que sa pose ou sa frappe : posé puis abandonné vide, il ne laisse rien à
        // annuler ; vidé, « Annuler » le rend avec son texte, jamais vide.
        void session.commit({ remove: [id], put: [] }, { merge: editKey(id) });
        setSelected((ids) => ids.filter((other) => other !== id));
        if (byKey) focusCanvas();
        return;
      }
      // Fini au clavier : le focus revient à l'objet. Champ quitté : il est déjà ailleurs.
      if (byKey) focusSelection();
    },
    [session, focusCanvas, focusSelection],
  );

  const restyle = useCallback(
    (style: ObjectStyle) => {
      if (!session) return;
      const put: BoardItem[] = chosenObjects
        .map((object) => restyleObject(object, style))
        .filter((object, i) => object !== chosenObjects[i]);
      // La teinte est la seule commande commune aux objets et aux connecteurs.
      if (style.hue !== undefined)
        put.push(
          ...chosenConnectors
            .map((connector) => restyleConnector(connector, { hue: style.hue }))
            .filter((connector, i) => connector !== chosenConnectors[i]),
        );
      if (put.length) void session.commit({ remove: [], put });
    },
    [session, chosenObjects, chosenConnectors],
  );

  /** Tracé, flèche ou pointillés des connecteurs choisis. */
  const restyleLinks = useCallback(
    (style: ConnectorStyle) => {
      if (!session) return;
      const put = chosenConnectors
        .map((connector) => restyleConnector(connector, style))
        .filter((connector, i) => connector !== chosenConnectors[i]);
      if (put.length) void session.commit({ remove: [], put });
    },
    [session, chosenConnectors],
  );

  const alignSelection = useCallback(
    (how: Alignment) => {
      // Un connecteur ne s'aligne pas : il suit les objets qu'il relie.
      const placed = chosen.filter((item): item is BoardStroke | BoardObject => !isConnector(item));
      const all = selectionBox(placed, boxOf);
      if (!session || !all) return;
      const put: BoardItem[] = [];
      for (const item of placed) {
        if (!isStroke(item) && item.kind === 'unknown') continue;
        const box = isStroke(item) ? item.box : shownBox(item, measure(item));
        const { x, y } = alignShift(box, all, how);
        if (!x && !y) continue;
        const move = { ...IDENTITY, dx: x, dy: y };
        if (isStroke(item)) {
          const [moved] = transformStrokes([item], new Set([item.id]), move);
          put.push(boardStroke(moved, item));
        } else put.push(transformObject(item, move, measure(item)));
      }
      if (put.length) void session.commit({ remove: [], put });
    },
    [session, chosen, measure, boxOf],
  );

  /**
   * « Redresser » (#702) : les tracés choisis qui ressemblent à une forme la deviennent, en une
   * écriture (`engine.straighten`). La sélection et le focus restent où ils sont ; si rien n'est
   * reconnu, la commande le dit et rien n'est écrit. Le résultat n'est annoncé qu'une fois
   * l'écriture faite : refusée, la session le dit et rien n'a été redressé.
   */
  const straightenSelection = useCallback(() => {
    if (!board) return;
    // L'annonce d'avant s'efface : la même, redite, est relue, et rien ne reste d'un autre geste.
    setStatus('');
    const { found, kept } = board.engine.straighten(strokeIds);
    if (!found) toast(t('ink.lasso.straightenNone'), 'info');
    else
      void kept.then((count) => {
        if (count) setStatus(t('ink.lasso.straightened', { count }));
      });
  }, [board, strokeIds, t]);

  const stack = useCallback(
    (at: 'front' | 'back') => {
      if (session)
        void session.restack(
          [...chosenObjects, ...chosenConnectors].map((item) => item.id),
          at,
        );
    },
    [session, chosenObjects, chosenConnectors],
  );

  /* ── Connecteurs (lot W1.4) ───────────────────────────────────────────── */

  /** L'objet de l'autre bout d'un lien en cours : celui que le lien ne peut pas viser. */
  const fixedEnd = useCallback(
    (link: Linking): string | null =>
      link.kind === 'new'
        ? link.from
        : (session?.connector(link.connector)?.[otherEnd(link.end)].item ?? null),
    [session],
  );

  /** Côté choisi par un bout lâché sur une accroche de l'objet ; `null` : celui qui fait face. */
  const sideAt = useCallback(
    (object: BoardObject, point: Point): Side | null => {
      const zoom = board?.store.get().zoom ?? 1;
      return sideNear(object, point, SIDE_REACH / zoom, measure(object));
    },
    [board, measure],
  );

  /**
   * Fin d'un lien sur un objet : le connecteur est créé, ou son bout rattaché, en une écriture.
   * Un connecteur ne relie jamais un objet à lui-même : dans ce cas rien n'est écrit.
   */
  const completeLink = useCallback(
    (link: Linking, target: string, side: Side | null) => {
      setLinking(null);
      setStatus('');
      if (!session || locked) return;
      if (link.kind === 'new') {
        const made = newConnector({ item: link.from }, { item: target, side });
        if (!made) return;
        void session.commit({ remove: [], put: [made] });
        // Le connecteur posé est choisi : sa barre règle son tracé, Entrée ouvre son étiquette.
        setTool('select');
        setEditing(null);
        setSelected([made.id]);
        setStarted(true);
        return;
      }
      const connector = session.connector(link.connector);
      if (!connector) return;
      const next = reattachConnector(connector, link.end, target, side);
      if (next !== connector) void session.commit({ remove: [], put: [next] });
      setEditing(null);
      setSelected([connector.id]);
    },
    [session, locked],
  );

  const cancelLink = useCallback(() => {
    setLinking(null);
    setStatus('');
  }, []);

  /** Commence un lien au clavier ou depuis la barre : Tab choisit l'objet, Entrée relie. */
  const startLink = useCallback(
    (link: Linking) => {
      setLinking(link);
      setEditing(null);
      // Lu à chaque fois par un lecteur d'écran ; affiché une fois par session au plus, et retiré
      // quand le lien finit ou s'abandonne (docs/UI.md § 3 : pas de phrase d'aide permanente).
      setStatus(t('whiteboard.link.start'));
      showLinkHint(t);
      focusCanvas();
    },
    [t, focusCanvas],
  );

  /** Appui sans glisser sur une poignée de bout : ce qui est dessous est choisi, comme au canevas. */
  const tapThrough = useCallback(
    (at: { clientX: number; clientY: number; pointerType: string }) => {
      if (!board) return;
      const hit = board.engine.pick(board.engine.pointAt(at), at.pointerType === 'touch');
      setEditing(null);
      setSelected(hit ? [hit] : []);
    },
    [board],
  );

  /** Poignée d'un bout tirée : le bout suit le pointeur, puis se rattache à l'objet où il est lâché. */
  const dragEnd = useCallback(
    (end: EndName, phase: EndDrag, at: { clientX: number; clientY: number } | null) => {
      if (!board || !singleLink) return;
      if (phase === 'cancel' || !at) return cancelLink();
      const point = board.engine.pointAt(at);
      const over = board.engine.objectUnder(point);
      // L'autre bout est déjà sur cet objet : ce n'est pas une cible.
      const target = over && over.id !== singleLink[otherEnd(end)].item ? over : null;
      const side = target ? sideAt(target, point) : null;
      const link: Linking = {
        kind: 'end',
        connector: singleLink.id,
        end,
        target: target?.id ?? null,
        side,
        point,
      };
      if (phase === 'move') return setLinking(link);
      // Lâché dans le vide : le bout revient où il était, rien n'est écrit.
      if (target) completeLink(link, target.id, side);
      else cancelLink();
    },
    [board, singleLink, sideAt, completeLink, cancelLink],
  );

  // Gestes du moteur : l'outil Sélection tire ce qu'il vient de prendre, les outils de pose
  // donnent leur rectangle. Rangés après chaque rendu, pour lire la sélection du moment.
  useLayoutEffect(() => {
    gestures.current = {
      place: (kind, at) => place(kind, at),
      drag: (dx, dy, done) => {
        const transform = { ...IDENTITY, dx, dy };
        if (!done) return previewSelection(dx || dy ? transform : null);
        transformSelection(transform);
        previewSelection(null);
      },
      // Un connecteur déjà choisi, touché de nouveau : on écrit son étiquette (un objet, lui,
      // reçoit ce toucher par son cadre).
      tap: (id) => {
        if (!locked && session?.connector(id)) startEdit(id);
      },
      // Outil Connecteur. Glisser d'un objet à un autre les relie ; toucher un objet le prend
      // pour départ, et le prochain objet touché sera l'arrivée ; lâcher dans le vide ne crée
      // rien.
      link: (g) => {
        if (g.phase === 'cancel' || locked) return cancelLink();
        const over = g.over && g.over !== g.from ? session?.object(g.over) : undefined;
        const side = over ? sideAt(over, g.point) : null;
        const link: Linking = {
          kind: 'new',
          from: g.from,
          target: over?.id ?? null,
          side,
          point: g.moved ? g.point : null,
        };
        if (g.phase === 'move') return setLinking(link);
        if (over) return completeLink(link, over.id, side);
        if (g.moved) return cancelLink();
        setLinking({ ...link, target: null, side: null, point: null });
      },
    };
  });

  /* ── Presse-papiers et dépôt (§ 8) ────────────────────────────────────── */

  const onCopy = (event: React.ClipboardEvent, cut = false) => {
    if (inField(event.target) || !chosen.length) return;
    const items = chosen.filter((item) => !isObject(item) || item.kind !== 'unknown');
    if (!items.length) return;
    // `board` : le tableau d'où vient la copie. Recollé ici, un connecteur copié sans l'un de ses
    // objets reste relié à l'original.
    const data = JSON.stringify({ board: page.id, items: items.map(itemRaw) });
    // Le texte des objets et des étiquettes, pour le coller ailleurs que dans un tableau.
    const text = items
      .flatMap((item) => {
        const own = isObject(item) ? item.text : isConnector(item) ? item.label : '';
        return own ? [own] : [];
      })
      .join('\n');
    event.clipboardData.setData(CLIPBOARD_TYPE, data);
    event.clipboardData.setData('text/plain', text);
    clipboard.current = { data, text };
    event.preventDefault();
    if (cut && !locked) removeSelection();
  };

  /** Objets copiés d'un tableau → objets, au milieu de ce que l'on voit. */
  const pasteCopied = (data: string): boolean => {
    let copied: { board?: unknown; items?: unknown };
    try {
      copied = JSON.parse(data) as { board?: unknown; items?: unknown };
    } catch {
      return false;
    }
    const raws = copied?.items;
    if (!Array.isArray(raws)) return false;
    const items = raws.flatMap((raw): BoardItem[] => {
      const item = readStroke(raw) ?? readConnector(raw) ?? readObject(raw as RawItem);
      return item ? [item] : [];
    });
    const box = selectionBox(items, copiedBox);
    if (!box) return false;
    const centre = viewCentre();
    paste(
      items,
      centre.x - (box.x0 + box.x1) / 2,
      centre.y - (box.y0 + box.y1) / 2,
      copied.board === page.id,
    );
    return true;
  };

  const onPaste = (event: React.ClipboardEvent) => {
    if (inField(event.target) || locked) return;
    const data = event.clipboardData;
    // Objets copiés d'un tableau → objets, quand le presse-papiers rend notre type.
    const own = data.getData(CLIPBOARD_TYPE);
    if (own && pasteCopied(own)) return event.preventDefault();
    // Image → image. Avant le repli ci-dessous : une image copiée ailleurs depuis ne porte pas
    // de texte non plus, et ne doit pas faire revenir ce qui avait été copié ici.
    const files = imageFiles(data.files);
    if (files.length) {
      event.preventDefault();
      return void addImages(files);
    }
    const plain = data.getData('text/plain');
    // Moteur qui ne rend pas notre type : ce qui a été copié ici, seulement si le presse-papiers
    // le désigne vraiment. Soit par le texte posé avec, non vide ; soit, pour une copie sans texte
    // (tracés, image), parce qu'il ne porte rien d'autre.
    const kept = clipboard.current;
    const nothingElse = [...(data.types ?? [])].every(
      (kind) => kind === 'text/plain' || kind === CLIPBOARD_TYPE,
    );
    const ours = kept && (kept.text ? plain === kept.text : !plain && nothingElse);
    if (kept && ours && pasteCopied(kept.data)) return event.preventDefault();
    // Texte → post-it ; un texte long, ou de beaucoup de lignes, → texte.
    const text = plain.trim();
    if (!text) return;
    event.preventDefault();
    const long = text.length > NOTE_PASTE || text.split('\n').length > NOTE_PASTE_LINES;
    const centre = viewCentre();
    if (!session) return;
    const object = long
      ? newObject('text', { x: centre.x - 160, y: centre.y - 16 }, { text })
      : newObject('note', centre, { text });
    if (!insidePlane(objectBox(object))) return toast(t('whiteboard.edge'));
    void session.commit({ remove: [], put: [object] });
    setEditing(null);
    setSelected([object.id]);
    setTool('select');
    setStarted(true);
  };

  // Un fichier venu d'ailleurs, ou une forme de la bibliothèque (onglet Insérer). Un texte glissé
  // n'est pas pris : lâché sur le titre, il va au titre.
  const droppable = (event: React.DragEvent) =>
    event.dataTransfer.types.includes(SHAPE_DRAG_TYPE) ||
    [...event.dataTransfer.items].some((item) => item.kind === 'file');
  const onDragOver = (event: React.DragEvent) => {
    if (droppable(event)) event.preventDefault();
  };

  const onDrop = (event: React.DragEvent) => {
    // Le dépôt est toujours pris : `onDragOver` l'a accepté, et le moteur ouvrirait sinon le
    // fichier à la place de l'application.
    event.preventDefault();
    if (locked || !board) return;
    const point = board.engine.pointAt(event);
    // Forme glissée depuis l'onglet Insérer : posée là où on la lâche. C'est le seul glisser
    // parti de la fenêtre qui pose quelque chose, et il se reconnaît à son type, pas à ses
    // fichiers : une image de l'application glissée ici n'en porte pas.
    const dragged = event.dataTransfer.getData(SHAPE_DRAG_TYPE);
    if (isShapeId(dragged)) {
      rememberShape(dragged);
      return placeShape(dragged, point);
    }
    // Un autre glisser parti de la fenêtre n'est jamais un import (`dragOrigin.ts`).
    if (draggedFromApp()) return;
    const dropped = [...event.dataTransfer.files];
    const files = imageFiles(dropped);
    // Autre chose qu'une image (PDF, document) : dit, pas ignoré en silence.
    if (files.length < dropped.length) toast(t('whiteboard.imagesOnly'), 'info');
    if (!files.length) return;
    void addImages(files, point);
  };

  /* ── Vue ──────────────────────────────────────────────────────────────── */

  const move = useCallback(
    (view: View | null) => {
      if (board && view) board.engine.moveTo(view, motionMs(root.current));
    },
    [board],
  );
  const fit = useCallback(() => move(board?.engine.fitView() ?? null), [board, move]);
  const showRect = useCallback(
    (rect: Rect | null) => {
      if (!board || !rect) return;
      const { width, height, top } = board.engine.size;
      move(fitRect(rect, width, height, 0.25, top));
    },
    [board, move],
  );
  const resetZoom = useCallback(() => {
    if (!board) return;
    const { width, height } = board.engine.size;
    move(zoomAt(board.store.get(), width / 2, height / 2, 1));
  }, [board, move]);

  // Panneaux de la coque : fond dans l'onglet Style, plan des cadres et compte dans l'onglet
  // Infos, objets à poser dans l'onglet Insérer.
  useEffect(() => {
    if (!board) return;
    const frames = readingOrder(board.session.frames);
    useActiveBoard.setState({
      pageId: page.id,
      background: board.session.background,
      frames: frames.map((frame) => ({ id: frame.id, title: frame.text })),
      count: board.session.count(),
      locked,
      setBackground: (background) => void board.session.setBackground(background),
      goToFrame: (id) => {
        const frame = board.session.frames.find((f) => f.id === id);
        if (!frame) return;
        showRect(objectBox(frame));
        // Le cadre visé est choisi (il prend le focus) ; en lecture seule, il est seulement lu.
        if (locked) setFocusId(id);
        else {
          setEditing(null);
          setSelected([id]);
        }
      },
      insert,
      pickImage: () => imageInput.current?.click(),
      settle: () => board.session.settled(),
    });
  }, [board, page.id, version, locked, showRect, insert]);
  // Ce qui est choisi, pour « La sélection » de la fenêtre d'export (lot W1.5).
  useEffect(() => {
    if (useActiveBoard.getState().pageId === page.id)
      useActiveBoard.setState({ selection: selected });
  }, [page.id, selected, board]);

  /* ── Clavier ──────────────────────────────────────────────────────────── */

  // Objet atteint par Tab en lecture seule : il prend le focus dès qu'il est monté (un cadre
  // loin de l'écran ne l'est qu'une fois la vue arrivée).
  useEffect(() => {
    if (!focusId) return;
    const element = layer.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`);
    if (element && document.activeElement !== element) element.focus({ preventScroll: true });
  }, [focusId, visible]);

  /**
   * Ce que Tab parcourt, dans l'ordre de lecture (§ 6) : les cadres, puis les objets près de
   * l'écran, puis les connecteurs qui touchent l'un d'eux ou l'écran. Tous les connecteurs sont
   * dans l'enveloppe : sans ce tri, Tab passerait par ceux de tout le tableau.
   */
  const walkOrder = (): { id: string; box: Rect; object: boolean }[] => {
    if (!board) return [];
    const others = visible.objects.filter((o) => o.kind !== 'frame');
    const objects = readingOrder([...board.session.frames, ...others]);
    const known = new Set(objects.map((o) => o.id));
    const { width, height } = board.engine.size;
    const seen = viewRect(board.store.get(), width, height);
    const around = grown(seen, Math.max(seen.x1 - seen.x0, seen.y1 - seen.y0) * 0.25);
    const links = visible.connectors
      .flatMap((connector) => {
        const box = boxOf(connector);
        const near =
          !!box &&
          ((!!connector.from.item && known.has(connector.from.item)) ||
            (!!connector.to.item && known.has(connector.to.item)) ||
            intersects(box, around));
        return box && near ? [{ id: connector.id, box, object: false }] : [];
      })
      .sort((a, b) => a.box.y0 - b.box.y0 || a.box.x0 - b.box.x0 || (a.id < b.id ? -1 : 1));
    return [...objects.map((o) => ({ id: o.id, box: objectBox(o), object: true })), ...links];
  };

  /** Amène la vue sur une boîte si elle n'y est pas en entier. */
  const reveal = (box: Rect) => {
    if (board && !wholeInView(board, box)) showRect(box);
  };

  /**
   * Tab et Maj + Tab : d'un objet à l'autre dans l'ordre de lecture, cadres d'abord, connecteurs
   * ensuite (§ 6). Ce qui est atteint est choisi : son cadre prend le focus, les flèches le
   * déplacent. En lecture seule, il prend seulement le focus, pour être lu.
   */
  const walk = (backwards: boolean): boolean => {
    if (!board) return false;
    const order = walkOrder();
    const at = locked ? focusId : selected.length === 1 ? selected[0] : null;
    const current = order.findIndex((o) => o.id === at);
    const next =
      current < 0 ? (backwards ? undefined : order[0]) : order[current + (backwards ? -1 : 1)];
    if (!next) {
      // Au bout de la liste : Tab quitte le canevas. L'objet reste choisi, et son cadre garde
      // le focus jusqu'à ce que le navigateur l'ait porté plus loin.
      if (!locked) return false;
      const leaving = current >= 0;
      setFocusId(null);
      if (leaving && backwards) {
        focusCanvas();
        return true;
      }
      return false;
    }
    reveal(next.box);
    if (locked) setFocusId(next.id);
    else {
      setEditing(null);
      setSelected([next.id]);
    }
    return true;
  };

  /**
   * Lien en cours, au clavier : Tab et Maj + Tab passent d'un objet à l'autre (en boucle : on ne
   * quitte pas le canevas au milieu d'un lien), les flèches choisissent le côté de l'objet visé,
   * Suppr revient au côté qui fait face, Entrée relie, Échap abandonne.
   */
  const onLinkKey = (event: ReactKeyboardEvent, link: Linking): boolean => {
    if (!board || event.ctrlKey || event.metaKey || event.altKey) return false;
    const sides: Record<string, Side> = {
      ArrowUp: 'top',
      ArrowRight: 'right',
      ArrowDown: 'bottom',
      ArrowLeft: 'left',
    };
    if (event.key === 'Escape') cancelLink();
    else if (event.key === 'Enter') {
      if (link.target) completeLink(link, link.target, link.side);
    } else if (event.key === 'Tab') {
      const fixed = fixedEnd(link);
      const order = walkOrder().filter((o) => o.object && o.id !== fixed);
      if (!order.length) return true;
      const current = order.findIndex((o) => o.id === link.target);
      const step = event.shiftKey ? -1 : 1;
      const next =
        current < 0
          ? order[event.shiftKey ? order.length - 1 : 0]
          : order[(current + step + order.length) % order.length];
      reveal(next.box);
      const object = board.session.object(next.id);
      setLinking({ ...link, target: next.id, side: null, point: null });
      if (object) setStatus(t('whiteboard.link.target', { to: name(object) }));
    } else if (sides[event.key]) {
      if (!link.target) return true;
      setLinking({ ...link, side: sides[event.key] });
      setStatus(t(`whiteboard.link.sides.${sides[event.key]}`));
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      setLinking({ ...link, side: null });
      setStatus(t('whiteboard.link.sides.auto'));
    } else return false;
    return true;
  };

  /** Change d'outil : la sélection de l'outil d'avant s'en va. */
  const pickTool = useCallback((next: BoardTool, frame?: boolean) => {
    setTool(next);
    if (frame !== undefined)
      setShape((current) => (frame ? 'frame' : current === 'frame' ? 'rounded' : current));
    setSelected([]);
    setEditing(null);
    setLinking(null);
  }, []);

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const engine = board?.engine;
    // Une touche tapée dans un champ (texte d'un objet) n'est pas un raccourci du tableau.
    if (!engine || inField(event.target)) return;
    if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (!walk(event.shiftKey)) return;
    } else if (matchesShortcut(event, 'whiteboardBar')) {
      const first = stage.current?.querySelector<HTMLElement>('.wb-bar button:not(:disabled)');
      if (!first) return;
      first.focus();
    } else if (event.ctrlKey || event.metaKey || event.altKey) return;
    else if (event.key === ' ') {
      engine.holdSpace(true);
      root.current?.classList.add('panning');
    } else if (event.key === 'Escape') {
      if (!selected.length && !focusId) return;
      setSelected([]);
      setEditing(null);
      setFocusId(null);
      focusCanvas();
    } else if (event.code === 'Digit1' && event.shiftKey) fit();
    else if (event.code === 'Digit2' && event.shiftKey) showRect(selectionBox(chosen, boxOf));
    else if (matchesShortcut(event, 'boardSelect')) pickTool('select');
    else if (matchesShortcut(event, 'whiteboardHand')) pickTool('hand');
    else if (locked) return;
    else if (matchesShortcut(event, 'boardPen')) pickTool('pen');
    else if (matchesShortcut(event, 'boardHighlighter')) pickTool('highlighter');
    else if (matchesShortcut(event, 'boardEraser')) pickTool('eraser');
    else if (matchesShortcut(event, 'boardLasso')) pickTool('lasso');
    else if (matchesShortcut(event, 'whiteboardNote')) pickTool('note');
    else if (matchesShortcut(event, 'whiteboardShape')) pickTool('shape', false);
    else if (matchesShortcut(event, 'whiteboardFrame')) pickTool('shape', true);
    else if (matchesShortcut(event, 'whiteboardText')) pickTool('text');
    else if (matchesShortcut(event, 'whiteboardConnector')) {
      // Un objet choisi seul : il devient le départ d'un lien, que Tab et Entrée finissent.
      // Sinon l'outil est pris, pour relier au pointeur.
      if (single)
        startLink({ kind: 'new', from: single.id, target: null, side: null, point: null });
      else pickTool('connector');
    } else return void onViewKey(event, engine);
    event.preventDefault();
  };

  /** Touches de la vue : zoom et flèches. Rend la main aux autres touches. */
  const onViewKey = (event: ReactKeyboardEvent<HTMLDivElement>, engine: CanvasEngine) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    if (event.key === '+' || event.key === '=') engine.zoomAround(ZOOM_STEP);
    else if (event.key === '-') engine.zoomAround(1 / ZOOM_STEP);
    else if (event.key === '0') resetZoom();
    else if (event.key === 'ArrowLeft') engine.panBy(step, 0);
    else if (event.key === 'ArrowRight') engine.panBy(-step, 0);
    else if (event.key === 'ArrowUp') engine.panBy(0, step);
    else if (event.key === 'ArrowDown') engine.panBy(0, -step);
    else return;
    event.preventDefault();
  };

  const releaseSpace = () => {
    board?.engine.holdSpace(false);
    root.current?.classList.remove('panning');
  };

  /**
   * Touches valables partout dans le tableau (barre de la sélection, palette, zoom) : annuler et
   * rétablir ; Échap, qui ferme ce qui est ouvert où que soit le focus (docs/UI.md § 4).
   */
  const onStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!board || inField(event.target)) return;
    if (event.key === 'Escape' && !event.defaultPrevented && selected.length) {
      // Une fenêtre ouverte depuis la barre (teintes, aligner) se ferme d'abord, d'elle-même.
      if ((event.target as HTMLElement).closest('.popover')) return;
      event.preventDefault();
      setSelected([]);
      setEditing(null);
      return focusCanvas();
    }
    if (locked) return;
    const undo = matchesShortcut(event, 'undo');
    if (!undo && !matchesShortcut(event, 'redo')) return;
    event.preventDefault();
    setSelected([]);
    setEditing(null);
    setLinking(null);
    void (undo ? board.session.undo() : board.session.redo());
  };

  /**
   * ⌘/Ctrl + C et X : le cadre du lasso (celui des carnets) les prendrait pour lui, sans passer
   * par le presse-papiers du système. Arrêtés ici, sans être annulés : le navigateur envoie
   * alors `copy` ou `cut`, que le tableau remplit (`onCopy`).
   */
  const onStageKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    // Un lien en cours prend ses touches où que soit le focus (canevas, palette).
    if (linking && !inField(event.target) && onLinkKey(event, linking)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (!mod || event.altKey || event.shiftKey || inField(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === 'c' || key === 'x') event.stopPropagation();
  };

  // Lecture seule : l'outil revient à la main, le seul qui serve, et rien n'est choisi.
  if (awaiting === true && tool !== 'hand') setTool('hand');
  if (locked && (selected.length || editing || linking)) {
    setSelected([]);
    setEditing(null);
    setLinking(null);
    setStatus('');
  }

  const empty = !!session && session.empty && !started && !locked;
  // Bout d'un connecteur choisi tiré au pointeur.
  const dragged = linking?.kind === 'end' && !!linking.point;
  const frameRects = useMemo(
    () => (session ? session.frames.map(objectBox) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, version],
  );
  const summaries = useMemo(
    () => (session && minimap ? [...session.regionSummaries] : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, minimap, version],
  );
  const megabytes = (bytes: number) => Math.round(bytes / (1024 * 1024)).toLocaleString(locale);

  return (
    <div ref={shell} className={`wb-shell${head ? ' full' : ''}`}>
      {/* Avant le canevas dans le document : Tab passe de l'en-tête au canevas, puis aux outils. */}
      {head && (
        <div
          ref={headEl}
          className="wb-head"
          // Une image ou une forme lâchée sur une pièce de l'en-tête arrive sur le canevas, là où
          // on la lâche ; le reste (un texte glissé dans le titre) reste à l'en-tête.
          // Astuce React : un évènement remonte l'arbre des composants, pas celui du DOM. Un menu
          // ouvert depuis l'en-tête est rendu ailleurs (portail) mais remonte jusqu'ici : ce que
          // l'on lâche sur lui n'est pas pour le canevas, qui est derrière.
          onDragOver={(event) => {
            if (event.currentTarget.contains(event.target as Node)) onDragOver(event);
          }}
          onDrop={(event) => {
            if (event.currentTarget.contains(event.target as Node) && droppable(event))
              onDrop(event);
          }}
        >
          {head}
        </div>
      )}
      {awaiting && (
        <AwaitingJournalNotice
          pageId={page.id}
          title={page.title}
          message={t('whiteboard.awaiting')}
        />
      )}
      <div
        ref={stage}
        className={`wb-stage${importing ? ' importing' : ''}`}
        data-controls={controls}
        onKeyDownCapture={onStageKeyDownCapture}
        onKeyDown={onStageKeyDown}
        onCopy={onCopy}
        onCut={(event) => onCopy(event, true)}
        onPaste={onPaste}
        onDragOver={onDragOver}
        onDrop={onDrop}
      >
        <div
          ref={root}
          className={`wb-canvas tool-${tool}${locked ? ' locked' : ''}`}
          role="application"
          tabIndex={0}
          aria-label={t('whiteboard.canvas')}
          onClick={onOpenLinkClick}
          onKeyDown={onKeyDown}
          onKeyUp={(event) => event.key === ' ' && releaseSpace()}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) releaseSpace();
          }}
        >
          <div
            ref={pattern}
            className="wb-pattern"
            data-background={session?.background ?? 'none'}
            aria-hidden
          />
          {/* L'encre passe au-dessus des objets, comme au mode `board` des diagrammes. */}
          <div ref={layer} className="wb-objects">
            {session && (
              <ObjectsLayer
                objects={visible.objects}
                connectors={
                  movingLinks
                    ? visible.connectors.map((c) => movingLinks.get(c.id) ?? c)
                    : visible.connectors
                }
                find={(id) => session.objectById(id)}
                measure={measure}
                loose={isLoose}
                moving={moving}
                editing={edited?.id ?? editedLink?.id}
              />
            )}
          </div>
          <canvas ref={composite} className="wb-layer wb-ink" aria-hidden />
          <canvas
            ref={live}
            className="wb-layer wb-live"
            aria-hidden
            onPointerDown={(event) => {
              // Le focus vient au canevas (raccourcis), sauf s'il est déjà sur la sélection.
              if (!root.current?.contains(document.activeElement)) focusCanvas();
              // Un lien attend son autre bout (objet touché à l'outil Connecteur, bout à
              // rattacher) : l'objet touché le finit, le vide l'abandonne. Seul l'appui principal
              // compte : le clic du milieu déplace la vue, le clic droit ne fait rien, et un doigt
              // quand seul le stylet dessine déplace la vue, sans toucher au lien.
              const primary = event.button === 0 && !(event.pointerType === 'touch' && penOnly);
              if (linking && board && !board.engine.busy && primary) {
                const point = board.engine.pointAt(event);
                const over = board.engine.objectUnder(point);
                if (over && over.id !== fixedEnd(linking))
                  completeLink(linking, over.id, sideAt(over, point));
                else cancelLink();
                return;
              }
              if (selected.length && tool !== 'select' && tool !== 'lasso') {
                setSelected([]);
                setEditing(null);
              }
              board?.engine.pointerDown(event.nativeEvent);
            }}
            onPointerMove={(event) => board?.engine.pointerMove(event.nativeEvent)}
            onPointerUp={(event) => board?.engine.pointerUp(event.nativeEvent)}
            onPointerCancel={(event) => board?.engine.pointerUp(event.nativeEvent, true)}
          />
          <div ref={overlay} className="wb-overlay">
            {board && linking && !locked && (
              <LinkLayer
                board={board}
                linking={linking}
                find={findObject}
                measure={measure}
                loose={isLoose}
              />
            )}
            {/* Pendant un lien fait au clavier, la sélection s'efface : Tab et Entrée sont au
                lien. Un bout tiré au pointeur garde le cadre monté : sa poignée tient le geste. */}
            {board && chosen.length > 0 && !locked && (!linking || dragged) && (
              <SelectionLayer
                key={selected.join('|')}
                board={board}
                items={chosen}
                single={single}
                link={singleLink}
                label={
                  single
                    ? name(single)
                    : singleLink
                      ? connectorName(singleLink, findObject, isLoose)
                      : ''
                }
                measure={measure}
                boxOf={boxOf}
                find={findObject}
                loose={isLoose}
                edited={edited}
                editedLink={editedLink}
                editorLabel={
                  edited
                    ? t('whiteboard.objects.editor', { label: name(edited) })
                    : editedLink
                      ? t('whiteboard.connector.editor')
                      : ''
                }
                onPreview={previewSelection}
                onCommit={transformSelection}
                onPreviewObject={previewObject}
                onCommitObject={commitObject}
                onEdit={startEdit}
                onText={writeText}
                onTapText={tapText}
                onOpenLink={openLink}
                onEndEdit={endEdit}
                onAction={onSelectionAction}
                onEndDrag={dragEnd}
                onTapThrough={tapThrough}
                dragging={dragged}
              />
            )}
          </div>
        </div>
        {board && chosen.length > 0 && !locked && !moving && !movingLinks && !linking && (
          <BarPlace
            board={board}
            stage={stage}
            ceiling={headTop}
            items={chosen}
            boxOf={boxOf}
            lift={!!single}
            around={linkAround}
          >
            <SelectionBar
              writing={!!edited && edited.kind !== 'frame'}
              onOpenLink={openLink}
              objects={chosenObjects}
              connectors={chosenConnectors}
              // Aligner se fait entre tracés et objets : un connecteur suit les siens.
              count={chosen.length - chosenConnectors.length}
              onStyle={restyle}
              onConnector={restyleLinks}
              onLabel={singleLink ? () => startEdit(singleLink.id) : undefined}
              onRelink={
                singleLink
                  ? (end) =>
                      startLink({
                        kind: 'end',
                        connector: singleLink.id,
                        end,
                        target: null,
                        side: null,
                        point: null,
                      })
                  : undefined
              }
              onAlign={alignSelection}
              onStraighten={chosenStrokes.length ? straightenSelection : undefined}
              onStack={stack}
              onDelete={removeSelection}
            />
          </BarPlace>
        )}
        {/* Lien fait au clavier : ce qu'un lecteur d'écran en entend. */}
        <p className="sr-only wb-link-status" role="status">
          {status}
        </p>
        {empty && (
          <div className="wb-empty">
            <EmptyState kind="board" title={t('whiteboard.empty.title')}>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  setTool('pen');
                  setStarted(true);
                  // Le bouton disparaît avec l'état vide : le focus va au canevas.
                  focusCanvas();
                }}
              >
                {t('whiteboard.empty.draw')}
              </button>
              {/* Le post-it posé prend le focus dans son texte, à la place du bouton. */}
              <button type="button" className="btn" onClick={() => insert('note')}>
                {t('whiteboard.empty.note')}
              </button>
            </EmptyState>
          </div>
        )}
        {board && (
          <>
            <Palette
              tool={tool}
              onTool={pickTool}
              ink={ink}
              onInk={setInk}
              highlight={highlight}
              onHighlight={setHighlight}
              size={size}
              onSize={setSize}
              eraser={eraser}
              onEraser={setEraser}
              shapes={shapes}
              onShapes={setShapes}
              shape={shape}
              onShape={setShape}
              penOnly={penOnly}
              onPenOnly={setPenOnly}
              onDecor={useDecor.getState().openPicker}
              locked={locked}
            />
            <Corner
              store={board.store}
              canUndo={!locked && board.session.canUndo}
              canRedo={!locked && board.session.canRedo}
              onUndo={() => {
                setSelected([]);
                setEditing(null);
                setLinking(null);
                void board.session.undo();
              }}
              onRedo={() => {
                setSelected([]);
                setEditing(null);
                setLinking(null);
                void board.session.redo();
              }}
              onReset={resetZoom}
              onFit={fit}
              minimap={minimap}
              onMinimap={() => setMinimap((open) => !open)}
            />
            {minimap && (
              <Minimap
                store={board.store}
                size={board.engine.size}
                summaries={summaries}
                frames={frameRects}
                onGo={(x, y) => {
                  const { width, height, top } = board.engine.size;
                  board.engine.setView(centredOn(x, y, board.store.get().zoom, width, height, top));
                }}
              />
            )}
          </>
        )}
        <input
          ref={imageInput}
          type="file"
          accept="image/*"
          multiple
          hidden
          aria-hidden
          tabIndex={-1}
          onChange={(event) => {
            void addImages(imageFiles(event.currentTarget.files));
            event.currentTarget.value = '';
          }}
        />
        {measuring && (
          <p className="wb-latency" aria-live="off">
            {latency.stats &&
              t('ink.latency', {
                median: latency.stats.median.toFixed(1),
                p95: latency.stats.p95.toFixed(1),
                max: latency.stats.max.toFixed(1),
                count: latency.stats.count,
              })}
            {latency.stats && latency.stats.p95 > LATENCY_TARGET && (
              <strong> · {t('ink.latencySlow')}</strong>
            )}
            {latency.stats && stats && <br />}
            {stats &&
              t('whiteboard.stats', {
                tiles: stats.tiles,
                used: megabytes(stats.tileBytes),
                budget: megabytes(stats.tileBudget),
                evicted: stats.evicted,
                regions: stats.regions,
              })}
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Ce qui se pose sur la sélection, au-dessus de l'encre : le cadre d'un objet seul (poignées),
 * celui du lasso pour plusieurs choses, et l'objet dont on écrit le texte. Astuce React : cette
 * couche seule suit le zoom par React, pour garder ses poignées à la même taille à l'écran ; le
 * reste de la vue ne se redessine pas pendant un zoom.
 */
function SelectionLayer({
  board,
  items,
  single,
  link,
  label,
  measure,
  boxOf,
  find,
  loose,
  edited,
  editedLink,
  editorLabel,
  onPreview,
  onCommit,
  onPreviewObject,
  onCommitObject,
  onEdit,
  onText,
  onTapText,
  onOpenLink,
  onEndEdit,
  onAction,
  onEndDrag,
  onTapThrough,
  dragging,
}: {
  board: Board;
  items: readonly BoardItem[];
  /** L'objet choisi, s'il est seul. */
  single: BoardObject | null;
  /** Le connecteur choisi, s'il est seul. */
  link: BoardConnector | null;
  label: string;
  measure: (object: BoardObject) => number | null;
  boxOf: BoxOf;
  find: (id: string) => BoardObject | null;
  loose: (end: { item: string | null }) => boolean;
  /** Objet dont le texte est en cours d'écriture. */
  edited: BoardObject | null;
  /** Connecteur dont l'étiquette est en cours d'écriture. */
  editedLink: BoardConnector | null;
  editorLabel: string;
  onPreview: (transform: Transform | null) => void;
  onCommit: (transform: Transform) => void;
  onPreviewObject: (object: BoardObject | null) => void;
  onCommitObject: (object: BoardObject) => void;
  onEdit: (id: string) => void;
  onText: (id: string, value: { text: string; rich?: RichValue['rich'] }) => unknown;
  onTapText: (event: ReactPointerEvent, id: string) => boolean;
  onOpenLink: (link: RichLink) => void;
  onEndEdit: (id: string, text: string, byKey: boolean) => void;
  onAction: (action: SelectionAction) => void;
  onEndDrag: (
    end: EndName,
    phase: EndDrag,
    at: { clientX: number; clientY: number } | null,
  ) => void;
  onTapThrough: (at: { clientX: number; clientY: number; pointerType: string }) => void;
  dragging: boolean;
}) {
  const zoom = useSyncExternalStore(board.store.subscribe, () => board.store.get().zoom);
  // La sélection se démonte (outil changé, annulation) en plein geste : l'aperçu s'arrête.
  const stop = useRef(onPreview);
  useEffect(() => {
    stop.current = onPreview;
  });
  useEffect(() => {
    return () => stop.current(null);
  }, []);
  const box = selectionBox(items, boxOf);
  const anchors = link && connectorAnchors(link, find, measure);
  const TextEditor = LoadedEditor ?? LazyEditor;
  return (
    <>
      {single ? (
        <ObjectBox
          object={single}
          measured={measure(single)}
          scale={zoom}
          label={label}
          writing={edited?.id === single.id}
          onPreview={onPreviewObject}
          onCommit={onCommitObject}
          onEdit={() => onEdit(single.id)}
          onTap={(event) => onTapText(event, single.id)}
          onAction={onAction}
        />
      ) : link ? (
        anchors && (
          <ConnectorBox
            connector={link}
            anchors={anchors}
            scale={zoom}
            label={label}
            writing={editedLink?.id === link.id}
            movable={loose(link.from) || loose(link.to)}
            onNudge={(dx, dy) => onCommit({ ...IDENTITY, dx, dy })}
            onEdit={() => onEdit(link.id)}
            onAction={onAction}
            onEndDrag={onEndDrag}
            onTapThrough={onTapThrough}
            dragging={dragging}
            editor={
              editedLink?.id === link.id && (
                // Écrite sur place, au milieu du tracé : même champ que le texte d'un objet.
                <ObjectEditor
                  key={link.id}
                  text={link.label}
                  className="wb-label-editor"
                  label={editorLabel}
                  onText={(text) => onText(link.id, { text })}
                  onDone={(text, byKey) => onEndEdit(link.id, text, byKey)}
                />
              )
            }
          />
        )
      ) : (
        box && (
          <SelectionBox
            bounds={{ x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }}
            scale={zoom}
            count={items.length}
            // Pendant le geste, rien ne s'écrit : tracés et objets suivent l'aperçu.
            onPreview={onPreview}
            onCommit={onCommit}
            onAction={onAction}
          />
        )
      )}
      {edited && (
        // Monté au-dessus de l'encre, à l'échelle de la vue : on écrit dans l'objet même.
        <div className="wb-editing" style={{ transform: `scale(${zoom})` }}>
          <ObjectView
            object={edited}
            label={editorLabel}
            editor={
              edited.kind === 'frame' ? (
                <ObjectEditor
                  key={edited.id}
                  text={edited.text}
                  label={editorLabel}
                  onText={(text) => onText(edited.id, { text })}
                  onDone={(text, byKey) => onEndEdit(edited.id, text, byKey)}
                />
              ) : (
                // Pas encore lu (tableau tout juste ouvert) : le texte reste affiché d'ici là.
                <Suspense fallback={<RichTextView rich={edited.rich ?? plainRich(edited.text)} />}>
                  <TextEditor
                    key={edited.id}
                    text={edited.text}
                    rich={edited.rich}
                    bold={edited.bold}
                    label={editorLabel}
                    onText={(value) => onText(edited.id, value)}
                    onDone={({ text }, byKey) => onEndEdit(edited.id, text, byKey)}
                    onOpenLink={onOpenLink}
                  />
                </Suspense>
              )
            }
          />
        </div>
      )}
    </>
  );
}

/**
 * Lien en train de se faire, au-dessus de l'encre : le tracé qu'aurait le connecteur, l'objet d'où
 * il part et celui qu'il vise. Comme la sélection, cette couche seule suit le zoom par React.
 */
function LinkLayer({
  board,
  linking,
  find,
  measure,
  loose,
}: {
  board: Board;
  linking: Linking;
  find: (id: string) => BoardObject | null;
  measure: (object: BoardObject) => number | null;
  loose: (end: { item: string | null }) => boolean;
}) {
  const zoom = useSyncExternalStore(board.store.subscribe, () => board.store.get().zoom);
  // Le bout qui bouge : sur l'objet visé, sinon au pointeur ; rien au clavier avant le premier Tab.
  const moving = linking.target
    ? { item: linking.target, side: linking.side, point: null }
    : { item: null, side: null, point: linking.point };
  const existing = linking.kind === 'end' ? board.session.connector(linking.connector) : null;
  const base: BoardConnector | null =
    linking.kind === 'new'
      ? {
          id: '',
          z: '',
          from: { item: linking.from, side: null, point: null },
          to: moving,
          path: 'curve',
          arrow: 'end',
          dashed: false,
          hue: null,
          label: '',
          raw: {},
        }
      : existing
        ? { ...existing, [linking.end]: moving }
        : null;
  // L'autre bout, qui ne bouge pas : l'objet d'où part un lien neuf, ou celui du bout gardé.
  const fixed = base && base[linking.kind === 'end' ? otherEnd(linking.end) : 'from'];
  const source = fixed?.item && !loose(fixed) ? find(fixed.item) : null;
  return (
    <LinkGhost
      link={base && connectorLink(base, find, measure)}
      source={source}
      target={linking.target ? find(linking.target) : null}
      side={linking.side}
      measure={measure}
      scale={zoom}
    />
  );
}

/** Écart entre la sélection et sa barre, et place gardée pour la poignée de rotation (pixels). */
const BAR_GAP = 12;
const BAR_ROTATE = 50;

/**
 * Place de la barre flottante (`placeBar`) : au-dessus de la sélection, sinon dessous, sinon en
 * haut du canevas ; jamais sur la palette, ni sur annuler et le zoom. Astuce React : seule cette
 * enveloppe suit la vue (`useSyncExternalStore`), la barre elle-même ne change pas pendant un
 * déplacement.
 */
function BarPlace({
  board,
  stage,
  ceiling,
  items,
  boxOf,
  lift,
  around,
  children,
}: {
  board: Board;
  stage: React.RefObject<HTMLDivElement | null>;
  /** Bas de l'en-tête de la page posé sur le canevas : la barre ne se pose pas dessus. */
  ceiling: number;
  items: readonly BoardItem[];
  boxOf: BoxOf;
  /** Boîte à laisser libre elle aussi si la barre y tient (les objets d'un connecteur seul). */
  around?: Rect | null;
  /** Un objet seul a une poignée de rotation au-dessus de lui : la barre lui laisse sa place. */
  lift: boolean;
  children: React.ReactNode;
}) {
  const view = useSyncExternalStore(board.store.subscribe, board.store.get);
  // Taille de la barre, suivie par un observateur : ses commandes changent avec la sélection.
  // Astuce React : une référence « à rappel » rangée dans un état relance l'effet quand
  // l'élément apparaît, ce qu'un `useRef` ne fait pas.
  const [place, setPlace] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState({ width: 0, height: 0 });
  // Haut des commandes posées en bas du canevas (palette, annuler et zoom, mini-carte).
  const [floor, setFloor] = useState(Infinity);
  useEffect(() => {
    if (!place) return;
    const read = () => {
      setBar({ width: place.offsetWidth, height: place.offsetHeight });
      const host = stage.current;
      if (!host) return;
      const origin = host.getBoundingClientRect().top;
      let top = Infinity;
      for (const element of host.querySelectorAll('.wb-palette, .wb-corner, .wb-minimap')) {
        const box = element.getBoundingClientRect();
        if (box.height > 0) top = Math.min(top, box.top - origin);
      }
      setFloor(top);
    };
    const observer = new ResizeObserver(read);
    observer.observe(place);
    if (stage.current) observer.observe(stage.current);
    return () => observer.disconnect();
  }, [place, stage]);
  const box = selectionBox(items, boxOf);
  if (!box) return null;
  const size = board.engine.size;
  const onScreen = (rect: Rect) => ({
    top: rect.y0 * view.zoom + view.ty,
    bottom: rect.y1 * view.zoom + view.ty,
    centre: ((rect.x0 + rect.x1) / 2) * view.zoom + view.tx,
  });
  const lifted = lift ? BAR_ROTATE : 0;
  const wider = around ? onScreen(union(box, around)) : null;
  // La boîte élargie si la barre tient au-dessus ou au-dessous d'elle ; sinon la sélection seule.
  const selection =
    wider && barFits(wider, size, bar, floor, BAR_GAP, lifted, undefined, ceiling)
      ? wider
      : onScreen(box);
  // Sélection hors de l'écran : pas de barre qui flotterait seule.
  if (
    selection.bottom < 0 ||
    selection.top > size.height ||
    selection.centre < 0 ||
    selection.centre > size.width
  )
    return null;
  return (
    <div
      ref={setPlace}
      className="wb-bar-place"
      style={placeBar(selection, size, bar, floor, BAR_GAP, lifted, undefined, ceiling)}
    >
      {children}
    </div>
  );
}
