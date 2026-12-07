import { useEffect, useMemo, useRef, useState, type ComponentType, type RefObject } from 'react';
import { useSystemContrast } from '@/features/theme/useSystemContrast';
import { useT } from '@/i18n';
import { useLanguageStore } from '@/store/language';
import { applyTheme, useThemeStore } from '@/store/theme';
import type { DiagramContent } from '@/features/diagram/model';
import type { CanvasBoardApi } from './CanvasBoard';
import { frameRecorder, nextPaint, strokeLatency, tasksBetween } from './probe';
import type { ReferenceBoard } from './referenceBoard';
import type { View } from './spatial';
import './prototype.css';

/*
 * Prototype mesuré du tableau blanc (ADR 0023 § 2, lot W1.0, #618), dans le moteur de
 * démonstration seulement : `npm run dev`, puis `http://localhost:1420/#whiteboard-prototype`.
 * Chargé par `React.lazy` depuis `main.tsx`, jamais dans l'application de bureau. Rien n'est
 * enregistré, aucun type de page n'est ajouté.
 *
 * Deux moteurs sur le même tableau de référence : le canevas maison (`CanvasBoard`) et le mode
 * `board` des diagrammes (`DiagramCanvas`, React Flow), monté tel quel. `?engine=board` ouvre le
 * second ; `?manual` attend l'ordre du script de mesure (`window.__inkoiWhiteboard`).
 */

/**
 * `board-noink` : le mode `board` sans ses tracés, pour mesurer ce qui resterait de l'option A
 * (React Flow) une fois l'encre passée en tuiles de canevas. Réservé au script de mesure.
 */
export type Engine = 'canvas' | 'board' | 'board-noink';

interface Engines {
  CanvasBoard: typeof import('./CanvasBoard').CanvasBoard;
  DiagramCanvas: ComponentType<{
    initial: DiagramContent;
    onSave: (diagram: DiagramContent) => void;
  }>;
  toDiagram: typeof import('./toDiagram').toDiagram;
}

interface OpenReport {
  /** Du montage à la première image peinte. */
  firstFrame: number;
  /** Du montage à l'image où toute la vue est peinte (tuiles comprises). */
  painted: number;
  longTasks: number[] | null;
}

/** Ce que lit le script de mesure. */
export interface WhiteboardProbe {
  ready: Promise<{ generate: number; strokes: number; boxes: number; connectors: number }>;
  open(engine: Engine): Promise<OpenReport>;
  close(): Promise<void>;
  fit(): Promise<{ painted: number; longTasks: number[] | null }>;
  frames: ReturnType<typeof frameRecorder>;
  latency: ReturnType<typeof strokeLatency> & { inner(): unknown };
  /** Fin d'un tracé : du relâchement à l'image peinte qui suit. */
  afterStroke(): Promise<{ painted: number; longTasks: number[] | null }>;
  stats(): {
    dom: number;
    strokes: number;
    heap: number | null;
    canvas: ReturnType<CanvasBoardApi['stats']>;
  };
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
  setEngine: (engine: Engine | null) => void;
  setMount: (update: (m: number) => number) => void;
  setView: (view: View) => void;
  canvasApi: RefObject<CanvasBoardApi | null>;
  firstFrame: RefObject<(() => void) | null>;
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
      const shown = new Promise<void>((resolve) => (c.firstFrame.current = resolve));
      c.setEngine(next);
      c.setMount((m) => m + 1);
      if (next === 'canvas') {
        await shown;
        const first = performance.now() - start;
        await c.canvasApi.current!.painted();
        const done = since(start);
        return { firstFrame: first, painted: done.ms, longTasks: done.longTasks };
      }
      while (!boardShown(next === 'board')) await frame();
      await frame();
      const done = since(start);
      return { firstFrame: done.ms, painted: done.ms, longTasks: done.longTasks };
    },
    async close() {
      c.setEngine(null);
      await nextPaint();
    },
    async fit() {
      const start = performance.now();
      const api = c.canvasApi.current;
      if (api) {
        api.fit();
        await api.painted();
      } else {
        document.querySelector<HTMLElement>('.react-flow__controls-fitview')?.click();
        await nextPaint();
      }
      const done = since(start);
      return { painted: done.ms, longTasks: done.longTasks };
    },
    frames: frameRecorder(),
    latency: { ...latency, inner: () => c.canvasApi.current?.latency() ?? null },
    async afterStroke() {
      const start = performance.now();
      const api = c.canvasApi.current;
      await (api ? api.painted() : nextPaint());
      const done = since(start);
      return { painted: done.ms, longTasks: done.longTasks };
    },
    stats() {
      const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
      return {
        dom: document.getElementsByTagName('*').length,
        strokes:
          c.canvasApi.current?.stats()?.strokes ?? document.querySelectorAll('.dg-ink path').length,
        heap: memory ? memory.usedJSHeapSize : null,
        canvas: c.canvasApi.current?.stats() ?? null,
      };
    },
    emptyPoint(fromEnd) {
      const area = document.querySelector('.react-flow__pane, .wbp-live')?.getBoundingClientRect();
      if (!area) return null;
      const free = (x: number, y: number) =>
        !!document.elementFromPoint(x, y)?.matches('.react-flow__pane, .wbp-live');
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
  const [engine, setEngine] = useState<Engine | null>(null);
  const [mount, setMount] = useState(0);
  const canvasApi = useRef<CanvasBoardApi | null>(null);
  const firstFrame = useRef<(() => void) | null>(null);
  const [view, setView] = useState<View>(startView);
  const diagram = useMemo(
    () =>
      board && engines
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

  // Le tableau et les deux moteurs sont chargés avant toute mesure : l'ouverture ne compte que
  // le rendu, pas le téléchargement (mesuré à part, poids du lot).
  useEffect(() => {
    let alive = true;
    const start = performance.now();
    let ready: (value: Awaited<WhiteboardProbe['ready']>) => void = () => {};
    window.__inkoiWhiteboard = createProbe(new Promise((resolve) => (ready = resolve)), {
      setEngine,
      setMount,
      setView,
      canvasApi,
      firstFrame,
    });
    void Promise.all([
      import('./referenceBoard'),
      import('./CanvasBoard'),
      import('@/features/diagram/DiagramEditor'),
      import('./toDiagram'),
    ]).then(([reference, canvas, diagramEditor, convert]) => {
      if (!alive) return;
      const made = reference.referenceBoard();
      const generate = performance.now() - start;
      setBoard(made);
      setEngines({
        CanvasBoard: canvas.CanvasBoard,
        DiagramCanvas: diagramEditor.DiagramCanvas,
        toDiagram: convert.toDiagram,
      });
      ready({
        generate,
        strokes: made.strokes.length,
        boxes: made.boxes.length,
        connectors: made.connectors.length,
      });
      if (!params.has('manual')) setEngine(params.get('engine') === 'board' ? 'board' : 'canvas');
    });
    return () => {
      alive = false;
      delete window.__inkoiWhiteboard;
    };
  }, []);

  // Mode `board` : la première image se relève par le script (`boardShown`), pas par un rappel.
  const choose = (next: Engine) => {
    setView(startView());
    setEngine(next);
    setMount((m) => m + 1);
  };

  return (
    <div className="wbp-window">
      {board && engines && engine === 'canvas' && (
        <engines.CanvasBoard
          key={mount}
          ref={canvasApi}
          board={board}
          initial={view}
          onFirstFrame={() => firstFrame.current?.()}
        />
      )}
      {board && engines && engine?.startsWith('board') && diagram && (
        <div className="wbp-board" key={mount}>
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
            onClick={() => choose(id)}
          >
            {t(`whiteboard.prototype.engines.${id}`)}
          </button>
        ))}
      </div>
    </div>
  );
}
