import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { EmptyState } from '@/components/Illustration';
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
import { imageFiles, importPageImage } from '@/features/ink/pageImages';
import { SelectionBox, type SelectionAction } from '@/features/ink/SelectionBox';
import { AwaitingJournalNotice } from '@/features/sync/AwaitingJournalNotice';
import { HIGHLIGHTERS } from '@/features/theme/contentColors';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { draggedFromApp } from '@/lib/dragOrigin';
import { usePendingEdit } from '@/lib/hooks';
import { reducedMotion } from '@/lib/motion';
import { isMac } from '@/lib/platform';
import { matchesShortcut } from '@/lib/shortcuts';
import type { InkStroke, Page } from '@/lib/types';
import { useDevTools } from '@/store/devtools';
import { toast, useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
// Cadre de la sélection, pastilles d'encre et épaisseurs : les classes des carnets.
import '@/features/ink/notebook.css';
import { clearActiveBoard, useActiveBoard, type BoardInsert } from './activeBoard';
import { Corner, Minimap, Palette } from './controls';
import { CanvasEngine, ViewStore, type BoardTool, type EngineStats, type Visible } from './engine';
import {
  centredOn,
  clampMove,
  fitRect,
  insidePlane,
  placeBar,
  union,
  zoomAt,
  type Rect,
  type View,
} from './geometry';
import {
  boardStroke,
  isStroke,
  itemBox,
  itemRaw,
  objectBox,
  readingOrder,
  readObject,
  readStroke,
  type BoardItem,
  type BoardObject,
  type BoardStroke,
  type RawItem,
} from './model';
import { ObjectEditor } from './ObjectEditor';
import {
  alignShift,
  copyObject,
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
import { useObjectName } from './objectName';
import { ObjectsLayer, ObjectView } from './ObjectsLayer';
import { ObjectBox, SelectionBar } from './SelectionTools';
import { BoardSession } from './session';
import { loadView, saveView } from './viewMemory';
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

interface Board {
  session: BoardSession;
  engine: CanvasEngine;
  store: ViewStore;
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

/** Boîte commune de tracés et d'objets (un texte, à sa hauteur affichée) ; `null` : rien. */
function selectionBox(
  items: readonly BoardItem[],
  measure: (object: BoardObject) => number | null,
): Rect | null {
  let box: Rect | null = null;
  for (const item of items)
    box = union(box, isStroke(item) ? item.box : shownBox(item, measure(item)));
  return box;
}

const inField = (target: EventTarget | null) =>
  !!(target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable="true"]');

/**
 * Vue d'un tableau ouvert pour la première fois sur cet appareil : son premier cadre (le début de
 * son plan) ; sans cadre, tout le tableau s'il reste lisible (25 % au moins), sinon sa région la
 * plus fournie. Jamais au-delà de 100 %. Un tableau vide : l'origine au centre (§ 3).
 */
function firstView(session: BoardSession, width: number, height: number): View {
  const capped = (rect: Rect): View => {
    const fitted = fitRect(rect, width, height);
    return fitted.zoom <= 1
      ? fitted
      : centredOn((rect.x0 + rect.x1) / 2, (rect.y0 + rect.y1) / 2, 1, width, height);
  };
  const [frame] = readingOrder(session.frames);
  if (frame) return capped(objectBox(frame));
  const bounds = session.bounds();
  if (!bounds) return centredOn(0, 0, 1, width, height);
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

const noSubscribe = () => () => undefined;
const zero = () => 0;

interface Props {
  page: Page;
  /** Banc de mesure : reçoit les prises du tableau ouvert, puis `null` à sa fermeture. */
  onProbe?: (probe: BoardProbe | null) => void;
}

export function WhiteboardView({ page, onProbe }: Props) {
  const t = useT();
  const locale = useLocale();
  const name = useObjectName();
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
      },
      { coarse: window.matchMedia?.('(pointer: coarse)').matches ?? false, deviceMemory: memory },
    );
    // Vue de départ : la dernière sur cet appareil ; sinon ce que le tableau a de plus parlant,
    // ou l'origine au centre d'un tableau neuf.
    const { width, height } = engine.size;
    const saved = loadView(pageId);
    engine.setView(
      saved
        ? centredOn(saved.x, saved.y, saved.zoom, width, height)
        : firstView(session, width, height),
    );
    // Dernière vue : gardée sur cet appareil seulement, après une rafale et en quittant.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const keep = () => {
      const view = store.get();
      const now = engine!.size;
      if (!now.width || !now.height) return;
      saveView(pageId, {
        x: (now.width / 2 - view.tx) / view.zoom,
        y: (now.height / 2 - view.ty) / view.zoom,
        zoom: view.zoom,
      });
    };
    const unsubscribe = store.subscribe(() => {
      clearTimeout(timer);
      timer = setTimeout(keep, VIEW_SAVE_MS);
    });
    // Molette non passive : `preventDefault` garde la page immobile pendant un zoom.
    const element = root.current!;
    const created = engine;
    const onWheel = (event: WheelEvent) => created.wheel(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    setBoard({ session, engine, store });
    setSelected([]);
    setEditing(null);
    setMoving(null);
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
      clearTimeout(timer);
      unsubscribe();
      keep();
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
  const chosenObjects = useMemo(
    () => chosen.filter((item): item is BoardObject => !isStroke(item)),
    [chosen],
  );
  // Tracés de la sélection, pour l'aperçu du moteur : le même ensemble tant qu'elle ne change pas.
  const strokeIds = useMemo(() => new Set(chosenStrokes.map((s) => s.id)), [chosenStrokes]);
  // Un objet seul a son cadre à lui (poignées) ; le reste, celui du lasso.
  const single = chosenObjects.length === 1 && !chosenStrokes.length ? chosenObjects[0] : null;
  const edited = editing && session ? (session.object(editing) ?? null) : null;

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
    () => overlay.current?.querySelector<HTMLElement>('.lasso-box')?.focus({ preventScroll: true }),
    [],
  );

  /** Tracés et objets de la sélection, transformés (un objet inconnu ne se modifie pas, § 3). */
  const transformed = useCallback(
    (transform: Transform): BoardItem[] => [
      ...transformStrokes(chosenStrokes, strokeIds, transform).map((s, i) =>
        boardStroke(s, chosenStrokes[i]),
      ),
      ...chosenObjects
        .filter((o) => o.kind !== 'unknown')
        .map((o) => transformObject(o, transform, measure(o))),
    ],
    [chosenStrokes, chosenObjects, strokeIds, measure],
  );

  /** Montre la sélection transformée, sans rien écrire ; `null` : fin de l'aperçu. */
  const previewSelection = useCallback(
    (transform: Transform | null) => {
      if (!board) return;
      board.engine.previewSelection(transform ? strokeIds : null, transform);
      if (!transform) return setMoving(null);
      const shown = new Map<string, BoardObject>();
      for (const object of chosenObjects)
        if (object.kind !== 'unknown')
          shown.set(object.id, transformObject(object, transform, measure(object)));
      setMoving(shown);
    },
    [board, chosenObjects, strokeIds, measure],
  );

  /** Écrit la sélection transformée, à la fin du geste. */
  const transformSelection = useCallback(
    (transform: Transform) => {
      if (!session || !chosen.length) return;
      const before = selectionBox(chosen, measure);
      let moved = transformed(transform);
      if (!before || !moved.length) return;
      // Au bord du plan, un déplacement s'arrête ; une autre transformation qui en sortirait
      // n'est pas faite. Rien n'est envoyé au cœur pour être refusé (ADR 0023 § 3).
      if (!moved.every((item) => insidePlane(itemBox(item)))) {
        if (transform.scale !== 1 || transform.angle !== 0) return toast(t('whiteboard.edge'));
        moved = transformed({ ...transform, ...clampMove(before, transform.dx, transform.dy) });
        toast(t('whiteboard.edge'));
        if (!moved.every((item) => insidePlane(itemBox(item)))) return;
      }
      void session.commit({ remove: [], put: moved });
    },
    [session, chosen, transformed, measure, t],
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

  /** Pose des objets copiés (tracés et objets), décalés, sous de nouveaux identifiants. */
  const paste = useCallback(
    (items: readonly BoardItem[], dx: number, dy: number) => {
      if (!session || !items.length) return;
      const strokes = items.filter(isStroke);
      const ids = new Set(strokes.map((s) => s.id));
      const copies: BoardItem[] = [
        ...copyStrokes(strokes, ids, { x: dx, y: dy }).map((copy, i) =>
          freshCopy(copy, strokes[i]),
        ),
        // Dans l'ordre de leur empilement : le cœur pose chacun devant le précédent.
        ...items
          .filter((item): item is BoardObject => !isStroke(item) && item.kind !== 'unknown')
          .map((object) => copyObject(object, { x: dx, y: dy })),
      ];
      if (!copies.length) return;
      if (!copies.every((item) => insidePlane(itemBox(item)))) return toast(t('whiteboard.edge'));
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
      if (action === 'duplicate') return paste(chosen, COPY_OFFSET / zoom, COPY_OFFSET / zoom);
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
    const { width, height } = board.engine.size;
    const view = board.store.get();
    return { x: (width / 2 - view.tx) / view.zoom, y: (height / 2 - view.ty) / view.zoom };
  }, [board]);

  /**
   * Marque des écritures d'une même séance d'écriture dans un objet (pose comprise) : le tableau
   * n'en fait qu'un geste à annuler.
   */
  const editNonce = useRef(0);
  const editKey = (id: string) => `texte:${id}:${editNonce.current}`;

  /** Pose un objet neuf, le choisit, et ouvre son texte : le focus y est (docs/UI.md § 4). */
  const place = useCallback(
    (kind: Placeable, at: Rect | Point, options: { shape?: string; text?: string } = {}) => {
      if (!session || locked) return;
      const object = newObject(kind, at, {
        shape: options.shape ?? (shape === 'frame' ? 'rounded' : shape),
        text: options.text,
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

  const insert = useCallback(
    (what: BoardInsert) => {
      const centre = viewCentre();
      if (typeof what === 'string') {
        // Un texte se pose par son coin : centré sur la vue à sa largeur par défaut.
        const at = what === 'text' ? { x: centre.x - 160, y: centre.y - 16 } : centre;
        return place(what, at);
      }
      place('shape', centre, { shape: what.shape });
    },
    [place, viewCentre],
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

  /** Écrit le texte tapé dans un objet : les écritures d'une même frappe font un seul geste. */
  const writeText = useCallback(
    (id: string, text: string) => {
      const object = session?.object(id);
      if (!session || !object) return undefined;
      const next = retextObject(object, text);
      if (next === object) return undefined;
      return session.commit({ remove: [], put: [next] }, { merge: editKey(id) });
    },
    [session],
  );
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
      const put = chosenObjects
        .map((object) => restyleObject(object, style))
        .filter((object, i) => object !== chosenObjects[i]);
      if (put.length) void session.commit({ remove: [], put });
    },
    [session, chosenObjects],
  );

  const alignSelection = useCallback(
    (how: Alignment) => {
      const all = selectionBox(chosen, measure);
      if (!session || !all) return;
      const put: BoardItem[] = [];
      for (const item of chosen) {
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
    [session, chosen, measure],
  );

  const stack = useCallback(
    (at: 'front' | 'back') => {
      if (session)
        void session.restack(
          chosenObjects.map((o) => o.id),
          at,
        );
    },
    [session, chosenObjects],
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
    };
  });

  /* ── Presse-papiers et dépôt (§ 8) ────────────────────────────────────── */

  const onCopy = (event: React.ClipboardEvent, cut = false) => {
    if (inField(event.target) || !chosen.length) return;
    const items = chosen.filter((item) => isStroke(item) || item.kind !== 'unknown');
    if (!items.length) return;
    const data = JSON.stringify({ items: items.map(itemRaw) });
    // Le texte des objets, pour le coller ailleurs que dans un tableau.
    const text = items
      .flatMap((item) => (!isStroke(item) && item.text ? [item.text] : []))
      .join('\n');
    event.clipboardData.setData(CLIPBOARD_TYPE, data);
    event.clipboardData.setData('text/plain', text);
    clipboard.current = { data, text };
    event.preventDefault();
    if (cut && !locked) removeSelection();
  };

  /** Objets copiés d'un tableau → objets, au milieu de ce que l'on voit. */
  const pasteCopied = (data: string): boolean => {
    let raws: unknown;
    try {
      raws = (JSON.parse(data) as { items?: unknown }).items;
    } catch {
      return false;
    }
    if (!Array.isArray(raws)) return false;
    const items = raws.flatMap((raw): BoardItem[] => {
      const item = readStroke(raw) ?? readObject(raw as RawItem);
      return item ? [item] : [];
    });
    const box = selectionBox(items, () => null);
    if (!box) return false;
    const centre = viewCentre();
    paste(items, centre.x - (box.x0 + box.x1) / 2, centre.y - (box.y0 + box.y1) / 2);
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

  const onDrop = (event: React.DragEvent) => {
    // Le dépôt est toujours pris : `onDragOver` l'a accepté, et le moteur ouvrirait sinon le
    // fichier à la place de l'application.
    event.preventDefault();
    // Un glisser parti de la fenêtre n'est jamais un import (`dragOrigin.ts`) ; en lecture
    // seule, le fichier n'est pas ajouté.
    if (draggedFromApp() || locked || !board) return;
    const dropped = [...event.dataTransfer.files];
    const files = imageFiles(dropped);
    // Autre chose qu'une image (PDF, document) : dit, pas ignoré en silence.
    if (files.length < dropped.length) toast(t('whiteboard.imagesOnly'), 'info');
    if (!files.length) return;
    const box = root.current!.getBoundingClientRect();
    const view = board.store.get();
    void addImages(files, {
      x: (event.clientX - box.left - view.tx) / view.zoom,
      y: (event.clientY - box.top - view.ty) / view.zoom,
    });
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
      const { width, height } = board.engine.size;
      move(fitRect(rect, width, height, 0.25));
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
    });
  }, [board, page.id, version, locked, showRect, insert]);

  /* ── Clavier ──────────────────────────────────────────────────────────── */

  // Objet atteint par Tab en lecture seule : il prend le focus dès qu'il est monté (un cadre
  // loin de l'écran ne l'est qu'une fois la vue arrivée).
  useEffect(() => {
    if (!focusId) return;
    const element = layer.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`);
    if (element && document.activeElement !== element) element.focus({ preventScroll: true });
  }, [focusId, visible]);

  /**
   * Tab et Maj + Tab : d'un objet à l'autre dans l'ordre de lecture, cadres d'abord (§ 6).
   * L'objet atteint est choisi : son cadre prend le focus, les flèches le déplacent. En lecture
   * seule, il prend seulement le focus, pour être lu.
   */
  const walk = (backwards: boolean): boolean => {
    if (!board) return false;
    const frames = board.session.frames;
    const others = visible.objects.filter((o) => o.kind !== 'frame');
    const order = readingOrder([...frames, ...others]);
    const at = locked ? focusId : selected.length === 1 ? selected[0] : null;
    const current = order.findIndex((o) => o.id === at);
    const next: BoardObject | undefined =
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
    const box = objectBox(next);
    const { width, height } = board.engine.size;
    const view = board.store.get();
    const seen = {
      x0: -view.tx / view.zoom,
      y0: -view.ty / view.zoom,
      x1: (width - view.tx) / view.zoom,
      y1: (height - view.ty) / view.zoom,
    };
    const inside = box.x0 >= seen.x0 && box.y0 >= seen.y0 && box.x1 <= seen.x1 && box.y1 <= seen.y1;
    if (!inside) showRect(box);
    if (locked) setFocusId(next.id);
    else {
      setEditing(null);
      setSelected([next.id]);
    }
    return true;
  };

  /** Change d'outil : la sélection de l'outil d'avant s'en va. */
  const pickTool = useCallback((next: BoardTool, frame?: boolean) => {
    setTool(next);
    if (frame !== undefined)
      setShape((current) => (frame ? 'frame' : current === 'frame' ? 'rounded' : current));
    setSelected([]);
    setEditing(null);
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
    else if (event.code === 'Digit2' && event.shiftKey) showRect(selectionBox(chosen, measure));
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
    else return void onViewKey(event, engine);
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
    void (undo ? board.session.undo() : board.session.redo());
  };

  /**
   * ⌘/Ctrl + C et X : le cadre du lasso (celui des carnets) les prendrait pour lui, sans passer
   * par le presse-papiers du système. Arrêtés ici, sans être annulés : le navigateur envoie
   * alors `copy` ou `cut`, que le tableau remplit (`onCopy`).
   */
  const onStageKeyDownCapture = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const mod = isMac ? event.metaKey : event.ctrlKey;
    if (!mod || event.altKey || event.shiftKey || inField(event.target)) return;
    const key = event.key.toLowerCase();
    if (key === 'c' || key === 'x') event.stopPropagation();
  };

  // Lecture seule : l'outil revient à la main, le seul qui serve, et rien n'est choisi.
  if (awaiting === true && tool !== 'hand') setTool('hand');
  if (locked && (selected.length || editing)) {
    setSelected([]);
    setEditing(null);
  }

  const empty = !!session && session.empty && !started && !locked;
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
    <div className="wb-shell">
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
        onKeyDownCapture={onStageKeyDownCapture}
        onKeyDown={onStageKeyDown}
        onCopy={onCopy}
        onCut={(event) => onCopy(event, true)}
        onPaste={onPaste}
        onDragOver={(event) => {
          if ([...event.dataTransfer.items].some((item) => item.kind === 'file'))
            event.preventDefault();
        }}
        onDrop={onDrop}
      >
        <div
          ref={root}
          className={`wb-canvas tool-${tool}${locked ? ' locked' : ''}`}
          role="application"
          tabIndex={0}
          aria-label={t('whiteboard.canvas')}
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
                connectors={visible.connectors}
                find={(id) => session.objectById(id)}
                moving={moving}
                editing={edited?.id}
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
            {board && chosen.length > 0 && !locked && (
              <SelectionLayer
                key={selected.join('|')}
                board={board}
                items={chosen}
                single={single}
                label={single ? name(single) : ''}
                measure={measure}
                edited={edited}
                editorLabel={edited ? t('whiteboard.objects.editor', { label: name(edited) }) : ''}
                onPreview={previewSelection}
                onCommit={transformSelection}
                onPreviewObject={previewObject}
                onCommitObject={commitObject}
                onEdit={startEdit}
                onText={writeText}
                onEndEdit={endEdit}
                onAction={onSelectionAction}
              />
            )}
          </div>
        </div>
        {board && chosen.length > 0 && !locked && !moving && (
          <BarPlace board={board} stage={stage} items={chosen} measure={measure}>
            <SelectionBar
              objects={chosenObjects}
              count={chosen.length}
              onStyle={restyle}
              onAlign={alignSelection}
              onStack={stack}
              onDelete={removeSelection}
            />
          </BarPlace>
        )}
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
              locked={locked}
            />
            <Corner
              store={board.store}
              canUndo={!locked && board.session.canUndo}
              canRedo={!locked && board.session.canRedo}
              onUndo={() => {
                setSelected([]);
                setEditing(null);
                void board.session.undo();
              }}
              onRedo={() => {
                setSelected([]);
                setEditing(null);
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
                  const { width, height } = board.engine.size;
                  board.engine.setView(centredOn(x, y, board.store.get().zoom, width, height));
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
  label,
  measure,
  edited,
  editorLabel,
  onPreview,
  onCommit,
  onPreviewObject,
  onCommitObject,
  onEdit,
  onText,
  onEndEdit,
  onAction,
}: {
  board: Board;
  items: readonly BoardItem[];
  /** L'objet choisi, s'il est seul. */
  single: BoardObject | null;
  label: string;
  measure: (object: BoardObject) => number | null;
  /** Objet dont le texte est en cours d'écriture. */
  edited: BoardObject | null;
  editorLabel: string;
  onPreview: (transform: Transform | null) => void;
  onCommit: (transform: Transform) => void;
  onPreviewObject: (object: BoardObject | null) => void;
  onCommitObject: (object: BoardObject) => void;
  onEdit: (id: string) => void;
  onText: (id: string, text: string) => unknown;
  onEndEdit: (id: string, text: string, byKey: boolean) => void;
  onAction: (action: SelectionAction) => void;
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
  const box = selectionBox(items, measure);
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
          onAction={onAction}
        />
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
              <ObjectEditor
                key={edited.id}
                object={edited}
                label={editorLabel}
                onText={(text) => onText(edited.id, text)}
                onDone={(text, byKey) => onEndEdit(edited.id, text, byKey)}
              />
            }
          />
        </div>
      )}
    </>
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
  items,
  measure,
  children,
}: {
  board: Board;
  stage: React.RefObject<HTMLDivElement | null>;
  items: readonly BoardItem[];
  measure: (object: BoardObject) => number | null;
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
  const box = selectionBox(items, measure);
  if (!box) return null;
  const size = board.engine.size;
  const selection = {
    top: box.y0 * view.zoom + view.ty,
    bottom: box.y1 * view.zoom + view.ty,
    centre: ((box.x0 + box.x1) / 2) * view.zoom + view.tx,
  };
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
      style={placeBar(selection, size, bar, floor, BAR_GAP, BAR_ROTATE)}
    >
      {children}
    </div>
  );
}
