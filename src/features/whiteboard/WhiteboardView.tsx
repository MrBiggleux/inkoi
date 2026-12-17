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
import { copyStrokes, transformStrokes, type Transform } from '@/features/ink/lasso';
import { SelectionBox, type SelectionAction } from '@/features/ink/SelectionBox';
import { AwaitingJournalNotice } from '@/features/sync/AwaitingJournalNotice';
import { HIGHLIGHTERS } from '@/features/theme/contentColors';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { usePendingEdit } from '@/lib/hooks';
import { reducedMotion } from '@/lib/motion';
import { matchesShortcut } from '@/lib/shortcuts';
import type { InkStroke, Page } from '@/lib/types';
import { useDevTools } from '@/store/devtools';
import { toast, useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
// Cadre de la sélection, pastilles d'encre et épaisseurs : les classes des carnets.
import '@/features/ink/notebook.css';
import { clearActiveBoard, useActiveBoard } from './activeBoard';
import { Corner, Minimap, Palette } from './controls';
import { CanvasEngine, ViewStore, type BoardTool, type EngineStats, type Visible } from './engine';
import {
  centredOn,
  clampMove,
  fitRect,
  insidePlane,
  zoomAt,
  type Rect,
  type View,
} from './geometry';
import {
  boardStroke,
  objectBox,
  readingOrder,
  strokesBox,
  type BoardObject,
  type BoardStroke,
} from './model';
import { ObjectsLayer } from './ObjectsLayer';
import { BoardSession } from './session';
import { loadView, saveView } from './viewMemory';
import './whiteboard.css';

/*
 * Page « Tableau blanc » (ADR 0023, lot W1.2) : un canevas infini sous l'en-tête de la page, sans
 * barre au-dessus. Ce composant ne fait que relier trois choses qui vivent hors de React :
 * le tableau ouvert (`session.ts` : régions lues, écritures, annulation), le moteur du canevas
 * (`engine.ts` : tuiles, gestes) et la coque (panneaux Style et Infos, `activeBoard.ts`).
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
  const stage = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const pattern = useRef<HTMLDivElement>(null);
  const composite = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [board, setBoard] = useState<Board | null>(null);
  const [visible, setVisible] = useState<Visible>({ objects: [], connectors: [] });
  const [tool, setTool] = useState<BoardTool>('pen');
  const [ink, setInk] = useState(AUTO_COLOR);
  const [highlight, setHighlight] = useState(HIGHLIGHTERS[0]);
  const [size, setSize] = useState(3);
  const [eraser, setEraser] = useState<EraserMode>('stroke');
  const [shapes, setShapes] = useState(true);
  // Le doigt déplace la vue, seul le stylet dessine : activé au premier stylet vu, une fois.
  const [penOnly, setPenOnly] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [minimap, setMinimap] = useState(false);
  // « Dessiner » choisi sur un tableau vide : l'état vide s'efface avant le premier tracé.
  const [started, setStarted] = useState(false);
  const clipboard = useRef<BoardStroke[]>([]);
  const penSeen = useRef(false);
  // Objet atteint par Tab, à qui donner le focus dès qu'il est monté.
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
        onSelect: setSelected,
        onPen: () => {
          if (penSeen.current) return;
          penSeen.current = true;
          setPenOnly(true);
          toast(t('ink.palm.detected'), 'info');
        },
        onStrokeTime: (time) => record.current(time),
        onDrawn: () => setStarted(true),
        onFirstFrame: () => shown(),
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
      // Tracés gardés faute de journal, jamais écrits : dit, pas perdu en silence.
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
  // reprend l'enveloppe et relit ses régions, sans toucher à la vue ni au geste en cours.
  useEffect(() => {
    content.current = page.content;
    if (!board || opened.current === page.content) return;
    opened.current = page.content;
    board.session.refresh(page.content);
  }, [board, page.content]);

  // L'attente est levée : ce qui avait été gardé à l'écran repart au cœur.
  useEffect(() => {
    if (board && awaiting === false) void board.session.retryHeld();
  }, [board, awaiting, revision]);

  // Astuce React : les réglages des outils sont recopiés au moteur après chaque rendu, avant tout
  // évènement ; le moteur les lit au moment du geste, sans être recréé quand ils changent.
  useLayoutEffect(() => {
    board?.engine.setTools({ tool, ink, highlight, size, eraser, shapes, penOnly, locked });
  });

  // Quitter la page en plein tracé (changement d'onglet au clavier) : il est écrit d'abord.
  usePendingEdit(() => board?.engine.finish());

  const version = useSyncExternalStore(
    board?.session.subscribe ?? noSubscribe,
    board?.session.snapshot ?? zero,
  );
  const session = board?.session;

  /* ── Sélection ────────────────────────────────────────────────────────── */

  const selection = useMemo(() => new Set(selected), [selected]);
  const chosen = useMemo(
    () =>
      session ? selected.map((id) => session.stroke(id)).filter((s): s is BoardStroke => !!s) : [],
    // `version` : un tracé choisi change d'objet quand il est déplacé ou relu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, selected, version],
  );

  const transformSelection = useCallback(
    (transform: Transform) => {
      if (!session || !chosen.length) return;
      const before = strokesBox(chosen)!;
      let applied = transform;
      let moved = transformStrokes(chosen, selection, applied).map((s, i) =>
        boardStroke(s, chosen[i]),
      );
      // Au bord du plan, un déplacement s'arrête ; une autre transformation qui en sortirait
      // n'est pas faite. Rien n'est envoyé au cœur pour être refusé (ADR 0023 § 3).
      if (!insidePlane(strokesBox(moved)!)) {
        if (transform.scale !== 1 || transform.angle !== 0) return toast(t('whiteboard.edge'));
        applied = { ...transform, ...clampMove(before, transform.dx, transform.dy) };
        moved = transformStrokes(chosen, selection, applied).map((s, i) =>
          boardStroke(s, chosen[i]),
        );
        toast(t('whiteboard.edge'));
      }
      void session.commit({ remove: [], put: moved });
    },
    [session, chosen, selection, t],
  );

  const paste = useCallback(
    (strokes: BoardStroke[], dx: number, dy: number) => {
      if (!session || !strokes.length) return;
      const ids = new Set(strokes.map((s) => s.id));
      const copies = copyStrokes(strokes, ids, { x: dx, y: dy }).map((copy, i) =>
        freshCopy(copy, strokes[i]),
      );
      if (!insidePlane(strokesBox(copies)!)) return toast(t('whiteboard.edge'));
      void session.commit({ remove: [], put: copies });
      setSelected(copies.map((s) => s.id));
    },
    [session, t],
  );

  const onSelectionAction = useCallback(
    (action: SelectionAction) => {
      if (!board) return;
      const zoom = board.store.get().zoom;
      if (action === 'copy') clipboard.current = chosen;
      else if (action === 'duplicate') paste(chosen, COPY_OFFSET / zoom, COPY_OFFSET / zoom);
      else {
        if (action === 'delete') void board.session.commit({ remove: selected, put: [] });
        setSelected([]);
        // Le cadre disparaît avec le focus : il revient au canevas, pas à `<body>`.
        root.current?.focus({ preventScroll: true });
      }
    },
    [board, chosen, selected, paste],
  );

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

  // Panneaux de la coque : fond dans l'onglet Style, plan des cadres et compte dans l'onglet Infos.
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
        setFocusId(id);
      },
    });
  }, [board, page.id, version, locked, showRect]);

  /* ── Clavier ──────────────────────────────────────────────────────────── */

  // Objet atteint par Tab : il prend le focus dès qu'il est monté (un cadre loin de l'écran ne
  // l'est qu'une fois la vue arrivée).
  useEffect(() => {
    if (!focusId) return;
    const element = layer.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(focusId)}"]`);
    if (element && document.activeElement !== element) element.focus({ preventScroll: true });
  }, [focusId, visible]);

  /** Tab et Maj + Tab : d'un objet à l'autre dans l'ordre de lecture, cadres d'abord (§ 6). */
  const walk = (backwards: boolean): boolean => {
    if (!board) return false;
    const frames = board.session.frames;
    const others = visible.objects.filter((o) => o.kind !== 'frame');
    const order = readingOrder([...frames, ...others]);
    const current = order.findIndex((o) => o.id === focusId);
    const next: BoardObject | undefined =
      current < 0 ? (backwards ? undefined : order[0]) : order[current + (backwards ? -1 : 1)];
    if (!next) {
      // Au bout de la liste : Tab quitte le canevas, Maj + Tab y revient.
      const leaving = current >= 0;
      setFocusId(null);
      if (leaving && backwards) {
        root.current?.focus({ preventScroll: true });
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
    setFocusId(next.id);
    return true;
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const engine = board?.engine;
    if (!engine) return;
    if (matchesShortcut(event, 'paste')) {
      if (!clipboard.current.length || locked) return;
      // Collé au milieu de ce que l'on voit.
      const box = strokesBox(clipboard.current)!;
      const { width, height } = engine.size;
      const view = engine.store.get();
      const cx = (width / 2 - view.tx) / view.zoom;
      const cy = (height / 2 - view.ty) / view.zoom;
      paste(clipboard.current, cx - (box.x0 + box.x1) / 2, cy - (box.y0 + box.y1) / 2);
    } else if (event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (!walk(event.shiftKey)) return;
    } else if (event.ctrlKey || event.metaKey || event.altKey) return;
    else if (event.key === ' ') {
      engine.holdSpace(true);
      root.current?.classList.add('panning');
    } else if (event.key === 'Escape') {
      if (!selected.length && !focusId) return;
      setSelected([]);
      setFocusId(null);
      root.current?.focus({ preventScroll: true });
    } else if (event.code === 'Digit1' && event.shiftKey) fit();
    else if (event.code === 'Digit2' && event.shiftKey) showRect(strokesBox(chosen));
    else if (matchesShortcut(event, 'boardSelect')) setTool('select');
    else if (matchesShortcut(event, 'whiteboardHand')) setTool('hand');
    else if (locked) return;
    else if (matchesShortcut(event, 'boardPen')) setTool('pen');
    else if (matchesShortcut(event, 'boardHighlighter')) setTool('highlighter');
    else if (matchesShortcut(event, 'boardEraser')) setTool('eraser');
    else if (matchesShortcut(event, 'boardLasso')) setTool('lasso');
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

  /** Annuler et rétablir, quand le focus est dans le tableau (pas dans le titre de la page). */
  const onStageKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!board || locked) return;
    const undo = matchesShortcut(event, 'undo');
    if (!undo && !matchesShortcut(event, 'redo')) return;
    event.preventDefault();
    setSelected([]);
    void (undo ? board.session.undo() : board.session.redo());
  };

  const chooseTool = useCallback((next: BoardTool) => {
    setTool(next);
    setSelected([]);
  }, []);
  // Changer d'outil au clavier retire aussi la sélection de l'outil d'avant.
  const [toolSeen, setToolSeen] = useState(tool);
  if (tool !== toolSeen) {
    setToolSeen(tool);
    if (selected.length) setSelected([]);
  }
  // Lecture seule : l'outil revient à la main, le seul qui serve.
  if (awaiting === true && tool !== 'hand') setTool('hand');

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
      <div ref={stage} className="wb-stage" onKeyDown={onStageKeyDown}>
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
              if (!root.current?.contains(document.activeElement))
                root.current?.focus({ preventScroll: true });
              if (selected.length && tool !== 'select' && tool !== 'lasso') setSelected([]);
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
                ids={selection}
                strokes={chosen}
                onCommit={transformSelection}
                onAction={onSelectionAction}
              />
            )}
          </div>
        </div>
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
                  root.current?.focus({ preventScroll: true });
                }}
              >
                {t('whiteboard.empty.draw')}
              </button>
            </EmptyState>
          </div>
        )}
        {board && (
          <>
            <Palette
              tool={tool}
              onTool={chooseTool}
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
                void board.session.undo();
              }}
              onRedo={() => {
                setSelected([]);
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
 * Cadre de la sélection (celui des carnets), posé sur le canevas. Astuce React : lui seul suit le
 * zoom par React, pour garder ses poignées à la même taille à l'écran ; le reste de la vue ne se
 * redessine pas pendant un zoom.
 */
function SelectionLayer({
  board,
  ids,
  strokes,
  onCommit,
  onAction,
}: {
  board: Board;
  ids: ReadonlySet<string>;
  strokes: BoardStroke[];
  onCommit: (transform: Transform) => void;
  onAction: (action: SelectionAction) => void;
}) {
  const zoom = useSyncExternalStore(board.store.subscribe, () => board.store.get().zoom);
  const box = strokesBox(strokes);
  // La sélection se démonte (outil changé, annulation) en plein geste : l'aperçu s'arrête.
  useEffect(() => {
    return () => board.engine.previewSelection(null, null);
  }, [board]);
  if (!box) return null;
  return (
    <SelectionBox
      bounds={{ x: box.x0, y: box.y0, width: box.x1 - box.x0, height: box.y1 - box.y0 }}
      scale={zoom}
      count={strokes.length}
      // Pendant le geste, rien ne s'écrit : les tracés suivent l'aperçu sur le canevas du dessus.
      onPreview={(transform) => board.engine.previewSelection(transform ? ids : null, transform)}
      onCommit={onCommit}
      onAction={onAction}
    />
  );
}
