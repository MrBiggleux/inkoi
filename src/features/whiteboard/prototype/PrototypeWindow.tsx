import { useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from 'react';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page, RegionKey } from '@/lib/types';
import { useLanguageStore } from '@/store/language';
import { applyTheme, useThemeStore } from '@/store/theme';
import type { DiagramContent } from '@/features/diagram/model';
import type { View } from '../geometry';
import type { BoardProbe } from '../WhiteboardView';
import { frameRecorder, nextPaint, strokeLatency, tasksBetween } from './probe';
import type { ReferenceBoard } from './referenceBoard';
import './prototype.css';

/*
 * Banc de mesure du tableau blanc (ADR 0023 § 2 et § 6), dans le moteur de démonstration
 * seulement : `npm run dev`, puis `http://localhost:1420/#whiteboard-prototype`. Chargé par
 * `React.lazy` depuis `main.tsx`, jamais dans l'application de bureau.
 *
 * Né comme le prototype du lot W1.0 (#618), qui comparait un canevas maison minimal au mode
 * `board` des diagrammes. Depuis le lot W1.2 (#620), le canevas du prototype est retiré : c'est
 * la vraie vue (`WhiteboardView`) qui ouvre le tableau de référence, rangé dans une page du
 * moteur de démonstration, lue par régions et écrite comme dans l'application. Le mode `board`
 * (`DiagramCanvas`, React Flow) reste monté tel quel à côté, pour la comparaison de l'ADR.
 * `?engine=board` l'ouvre ; `?manual` attend l'ordre du script de mesure
 * (`window.__inkoiWhiteboard`, `spikes/whiteboard/measure.mjs`).
 */

/**
 * `board-noink` : le mode `board` sans ses tracés, pour mesurer ce qui resterait de l'option A
 * (React Flow) une fois l'encre passée en tuiles de canevas. Réservé au script de mesure.
 */
export type Engine = 'canvas' | 'board' | 'board-noink';

interface Engines {
  WhiteboardView: typeof import('../WhiteboardView').WhiteboardView;
  DiagramCanvas: ComponentType<{
    initial: DiagramContent;
    onSave: (diagram: DiagramContent) => void;
  }>;
  toDiagram: typeof import('./toDiagram').toDiagram;
}

interface OpenReport {
  /** Lecture de la page légère (moteur de démonstration ; dans l'application, le cœur). */
  read: number;
  /** Du choix du moteur à la première image peinte, lecture de la page comprise. */
  firstFrame: number;
  /** Jusqu'à l'image où toute la vue est lue et peinte (régions et tuiles comprises). */
  painted: number;
  longTasks: number[] | null;
}

/** Ce que lit le script de mesure. */
export interface WhiteboardProbe {
  ready: Promise<{ generate: number; strokes: number; boxes: number; connectors: number }>;
  open(engine: Engine): Promise<OpenReport>;
  close(): Promise<void>;
  fit(): Promise<{ painted: number; longTasks: number[] | null }>;
  /**
   * « Tout afficher » une seconde fois, depuis la vue de départ : les régions sont déjà lues et
   * leurs tuiles gardées, ce que paie alors la vue seule.
   */
  fitAgain(): Promise<{ painted: number; longTasks: number[] | null } | null>;
  frames: ReturnType<typeof frameRecorder>;
  latency: ReturnType<typeof strokeLatency>;
  /** Fin d'un tracé : du relâchement à l'image peinte qui suit. */
  afterStroke(): Promise<{ painted: number; longTasks: number[] | null }>;
  stats(): {
    dom: number;
    strokes: number;
    heap: number | null;
    canvas: ReturnType<BoardProbe['stats']> | null;
  };
  /**
   * Mémoire des tuiles au plafond, puis retour sur une zone oubliée (amendement du § 2,
   * point 3) : la vue parcourt le tableau jusqu'à ce que des tuiles soient oubliées, revient à
   * son point de départ, et mesure le temps jusqu'à ce que tout y soit repeint.
   */
  forgottenReturn(): Promise<{
    budget: number;
    peak: number;
    evicted: number;
    steps: number;
    back: number;
    longTasks: number[] | null;
  } | null>;
  /**
   * Point de l'écran sans objet, où un glisser déplace la vue dans les deux moteurs ; depuis le
   * bas à droite si `fromEnd`.
   */
  emptyPoint(fromEnd?: boolean): { x: number; y: number } | null;
}

declare global {
  interface Window {
    __inkoiWhiteboard?: WhiteboardProbe;
  }
}

const params = new URLSearchParams(window.location.hash.split('?')[1] ?? '');

/** Vue de départ : l'origine du plan au centre de l'écran, zoom 100 %. */
const startView = (): View => ({
  tx: Math.round(window.innerWidth / 2),
  ty: Math.round(window.innerHeight / 2),
  zoom: 1,
});

/** Le mode `board` est prêt : formes mesurées (visibles) et tracés dans le SVG. */
const boardShown = (ink: boolean) =>
  (!ink || !!document.querySelector('.dg-ink path')) &&
  [...document.querySelectorAll<HTMLElement>('.react-flow__node')].some(
    (n) => n.style.visibility !== 'hidden',
  );

interface Controls {
  /** Page du tableau de référence dans le moteur de démonstration. */
  pageId: () => string | null;
  show: (engine: Engine | null, page: Page | null) => void;
  setView: (view: View) => void;
  board: RefObject<BoardProbe | null>;
  /** Appelé quand la vraie vue donne ses prises. */
  mounted: RefObject<((probe: BoardProbe) => void) | null>;
}

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));

/** La sonde du script de mesure, hors du rendu. */
function createProbe(ready: WhiteboardProbe['ready'], c: Controls): WhiteboardProbe {
  const latency = strokeLatency();
  const since = (start: number) => ({
    ms: performance.now() - start,
    longTasks: tasksBetween(start, performance.now()),
  });
  const probe: WhiteboardProbe = {
    ready,
    async open(next) {
      await probe.close();
      c.setView(startView());
      const start = performance.now();
      if (next === 'canvas') {
        const id = c.pageId();
        // i18n-ignore : erreur du banc de mesure, lue par son script.
        if (!id) throw new Error('tableau de référence absent');
        const mounted = new Promise<BoardProbe>((resolve) => (c.mounted.current = resolve));
        // Comme l'application : la page légère est lue, puis la vue s'ouvre.
        const page = await backend.getPage(id);
        const read = performance.now() - start;
        c.show(next, page);
        const board = await mounted;
        // Vue de départ de la mesure, la même que celle du mode `board` : l'origine au centre.
        const area = document.querySelector('.wb-canvas')!.getBoundingClientRect();
        board.setView({ tx: area.width / 2, ty: area.height / 2, zoom: 1 });
        await board.firstFrame;
        const first = performance.now() - start;
        await board.painted();
        const done = since(start);
        return { read, firstFrame: first, painted: done.ms, longTasks: done.longTasks };
      }
      c.show(next, null);
      while (!boardShown(next === 'board')) await frame();
      await frame();
      const done = since(start);
      return { read: 0, firstFrame: done.ms, painted: done.ms, longTasks: done.longTasks };
    },
    async close() {
      c.show(null, null);
      await nextPaint();
    },
    async fit() {
      const start = performance.now();
      const board = c.board.current;
      if (board) {
        board.fit();
        await board.painted();
      } else {
        document.querySelector<HTMLElement>('.react-flow__controls-fitview')?.click();
        await nextPaint();
      }
      const done = since(start);
      return { painted: done.ms, longTasks: done.longTasks };
    },
    async fitAgain() {
      const board = c.board.current;
      if (!board) return null;
      const area = document.querySelector('.wb-canvas')!.getBoundingClientRect();
      board.setView({ tx: area.width / 2, ty: area.height / 2, zoom: 1 });
      await board.painted();
      return probe.fit();
    },
    frames: frameRecorder(),
    latency,
    async afterStroke() {
      const start = performance.now();
      const board = c.board.current;
      await (board ? board.painted() : nextPaint());
      const done = since(start);
      return { painted: done.ms, longTasks: done.longTasks };
    },
    stats() {
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      const canvas = c.board.current?.stats() ?? null;
      return {
        dom: document.getElementsByTagName('*').length,
        strokes: canvas?.count ?? document.querySelectorAll('.dg-ink path').length,
        heap: memory ? memory.usedJSHeapSize : null,
        canvas,
      };
    },
    async forgottenReturn() {
      const board = c.board.current;
      if (!board) return null;
      const home = board.view();
      await board.painted();
      const area = document.querySelector('.wb-canvas')!.getBoundingClientRect();
      let peak = board.stats().tileBytes;
      let steps = 0;
      // Un écran de côté à chaque pas, en serpentin, jusqu'à ce que des tuiles soient oubliées.
      for (; steps < 400 && board.stats().evicted === 0; steps++) {
        const row = Math.floor(steps / 12);
        const column = row % 2 ? 11 - (steps % 12) : steps % 12;
        board.setView({
          zoom: home.zoom,
          tx: home.tx - (column + 1) * area.width,
          ty: home.ty - row * area.height,
        });
        await board.painted();
        peak = Math.max(peak, board.stats().tileBytes);
      }
      const { tileBudget: budget, evicted } = board.stats();
      const start = performance.now();
      board.setView(home);
      await board.painted();
      const done = since(start);
      return { budget, peak, evicted, steps, back: done.ms, longTasks: done.longTasks };
    },
    emptyPoint(fromEnd) {
      const area = document.querySelector('.react-flow__pane, .wb-live')?.getBoundingClientRect();
      if (!area) return null;
      const free = (x: number, y: number) =>
        !!document.elementFromPoint(x, y)?.matches('.react-flow__pane, .wb-live');
      for (let i = 40; i < area.height - 40; i += 24)
        for (let j = 40; j < area.width - 40; j += 24) {
          const x = fromEnd ? area.right - j : area.left + j;
          const y = fromEnd ? area.bottom - i : area.top + i;
          if (free(x, y)) return { x, y };
        }
      return null;
    },
  };
  return probe;
}

export default function PrototypeWindow() {
  const t = useT();
  const theme = useThemeStore((s) => s.theme);
  const language = useLanguageStore((s) => s.language);
  const { high, forced } = useSystemContrast();
  const [board, setBoard] = useState<ReferenceBoard | null>(null);
  const [engines, setEngines] = useState<Engines | null>(null);
  const [shown, setShown] = useState<{ engine: Engine; page: Page | null; mount: number } | null>(
    null,
  );
  const boardProbe = useRef<BoardProbe | null>(null);
  const mounted = useRef<((probe: BoardProbe) => void) | null>(null);
  const pageId = useRef<string | null>(null);
  const [view, setView] = useState<View>(startView);
  const engine = shown?.engine ?? null;
  const diagram = useMemo(
    () =>
      board && engines && engine?.startsWith('board')
        ? engines.toDiagram(engine === 'board-noink' ? { ...board, strokes: [] } : board, view)
        : null,
    [board, engines, view, engine],
  );

  // Langue et thème de l'interface, comme la fenêtre de la note rapide.
  useEffect(() => {
    void useLanguageStore.getState().load();
    useThemeStore
      .getState()
      .loadOnce()
      .catch(() => {});
  }, []);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  useEffect(() => {
    applyTheme(theme, { high, forced });
  }, [theme, high, forced]);

  const show = (next: Engine | null, page: Page | null) =>
    setShown((old) => (next ? { engine: next, page, mount: (old?.mount ?? 0) + 1 } : null));

  // Le tableau, sa page dans le moteur de démonstration et les deux moteurs sont prêts avant
  // toute mesure : l'ouverture ne compte que la lecture et le rendu, pas le téléchargement
  // (mesuré à part, poids du lot).
  useEffect(() => {
    let alive = true;
    const start = performance.now();
    let ready: (value: Awaited<WhiteboardProbe['ready']>) => void = () => {};
    window.__inkoiWhiteboard = createProbe(new Promise((resolve) => (ready = resolve)), {
      pageId: () => pageId.current,
      show,
      setView,
      board: boardProbe,
      mounted,
    });
    void Promise.all([
      import('./referenceBoard'),
      import('../WhiteboardView'),
      import('@/features/diagram/DiagramEditor'),
      import('./toDiagram'),
    ]).then(async ([reference, whiteboard, diagramEditor, convert]) => {
      const made = reference.referenceBoard();
      const generate = performance.now() - start;
      // La page du tableau de référence : créée comme tout tableau, puis écrite en entier.
      const created = await backend.createPage({
        kind: 'whiteboard',
        parentId: null,
        // i18n-ignore : page du banc de mesure, jamais affichée.
        title: 'Référence',
        icon: null,
      });
      // `?decorations=200` : autant de décorations en plus du tableau de l'ADR (#701).
      const content = reference.referenceContent(made);
      content.items.push(...reference.referenceDecorations(Number(params.get('decorations')) || 0));
      // `?rich=1` : tout son texte mis en forme (issue 703).
      if (params.get('rich') === '1') content.items = reference.referenceRich(content.items);
      const light = await backend.updatePage(created.id, { content });
      // Le cœur garde chaque région en texte JSON et l'envoie tel quel : l'interface ne paie que
      // sa lecture. Le moteur de démonstration compose ce texte à la première lecture d'une
      // région ; elles sont donc toutes lues une fois ici, avant toute mesure.
      const { regions } = light.content as { regions: RegionKey[] };
      for (let i = 0; i < regions.length; i += 48)
        await backend.getWhiteboardRegions(created.id, regions.slice(i, i + 48));
      if (!alive) return;
      pageId.current = created.id;
      setBoard(made);
      setEngines({
        WhiteboardView: whiteboard.WhiteboardView,
        DiagramCanvas: diagramEditor.DiagramCanvas,
        toDiagram: convert.toDiagram,
      });
      ready({
        generate,
        strokes: made.strokes.length,
        boxes: made.boxes.length,
        connectors: made.connectors.length,
      });
      if (!params.has('manual')) {
        if (params.get('engine') === 'board') show('board', null);
        else show('canvas', await backend.getPage(created.id));
      }
    });
    return () => {
      alive = false;
      delete window.__inkoiWhiteboard;
    };
  }, []);

  const choose = async (next: Engine) => {
    setView(startView());
    const id = pageId.current;
    show(next, next === 'canvas' && id ? await backend.getPage(id) : null);
  };

  return (
    <div className="wbp-window">
      {engines && shown?.engine === 'canvas' && shown.page && (
        <div className="wbp-view" key={shown.mount}>
          <engines.WhiteboardView
            page={shown.page}
            onProbe={(probe) => {
              boardProbe.current = probe;
              if (probe) mounted.current?.(probe);
            }}
          />
        </div>
      )}
      {board && engines && engine?.startsWith('board') && diagram && (
        <div className="wbp-board" key={shown?.mount}>
          {/* Le mode `board` tel quel ; rien n'est enregistré. */}
          <engines.DiagramCanvas initial={diagram} onSave={() => {}} />
        </div>
      )}
      {!board && <p className="wbp-loading">{t('whiteboard.prototype.loading')}</p>}
      <div
        className="segmented wbp-engines"
        role="group"
        aria-label={t('whiteboard.prototype.engine')}
      >
        {(['canvas', 'board'] as const).map((id) => (
          <button
            key={id}
            type="button"
            className={engine === id ? 'active' : undefined}
            aria-pressed={engine === id}
            disabled={!board}
            onClick={() => void choose(id)}
          >
            {t(`whiteboard.prototype.engines.${id}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
