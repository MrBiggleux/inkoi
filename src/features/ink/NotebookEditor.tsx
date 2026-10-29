import { Eraser, Hand, Highlighter, PenTool, Redo2, ScrollText, Trash2, Undo2 } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { useAnchor } from '@/components/Popover';
import { useHotkey } from '@/lib/hooks';
import type {
  InkPoint,
  InkStroke,
  InkTool,
  NotebookContent,
  Page,
  PaperColor,
  PaperStyle,
} from '@/lib/types';
import { usePageSaver } from '@/store/workspace';
import { PAPERS, paletteOf, paperDataUri } from './paper';
import { PaperPicker } from './PaperPicker';
import { PAGE_HEIGHT, PAGE_WIDTH, drawStroke, readNotebook, strokeHit } from './strokes';
import './notebook.css';
import { HIGHLIGHTER, INKS } from '@/features/theme/contentColors';
import { askConfirm } from '@/bestiaire/confirm';

type Tool = InkTool | 'eraser';

/** Couleurs d'encre ; la première suit le papier (noire sur clair, claire sur ardoise). */
const SIZES = [3, 6, 12];
const TOOLS: [Tool, typeof PenTool, string][] = [
  ['pen', PenTool, 'Stylo'],
  ['highlighter', Highlighter, 'Surligneur'],
  ['eraser', Eraser, 'Gomme'],
];
const ERASER_RADIUS = 10;
/** Bouton « gomme » à l'arrière de nombreux stylets (Surface Pen, Wacom…). */
const PEN_ERASER_BUTTON = 32;

export function NotebookEditor({ page }: { page: Page }) {
  const [notebook, setNotebook] = useState<NotebookContent>(() => readNotebook(page.content));
  const [tool, setTool] = useState<Tool>('pen');
  const defaultInk = paletteOf(notebook.paperColor).defaultInk;
  const [color, setColor] = useState<string | null>(null);
  const ink = color ?? defaultInk;
  const paperMenu = useAnchor();
  const [size, setSize] = useState(SIZES[0]);
  // Ignore le doigt et la paume quand un stylet est utilisé (le doigt fait défiler).
  const [penOnly, setPenOnly] = useState(false);
  const [history, setHistory] = useState<{ undo: InkStroke[][]; redo: InkStroke[][] }>({
    undo: [],
    redo: [],
  });

  const containerRef = useRef<HTMLDivElement>(null);
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  const [scale, setScale] = useState(1);
  const drawing = useRef<{
    stroke: InkStroke | null;
    erasing: boolean;
    before: InkStroke[];
  } | null>(null);

  const save = usePageSaver<NotebookContent>(page, 800);

  const commit = (strokes: InkStroke[], before: InkStroke[]) => {
    const next = { ...notebook, strokes };
    setNotebook(next);
    setHistory((h) => ({ undo: [...h.undo.slice(-99), before], redo: [] }));
    save(next);
  };

  // Ajuste l'échelle à la largeur disponible (responsive, mobile compris).
  useLayoutEffect(() => {
    const container = containerRef.current!;
    const observer = new ResizeObserver(([entry]) =>
      setScale(Math.min(1.4, entry.contentRect.width / PAGE_WIDTH)),
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  const setupCanvas = useCallback(
    (canvas: HTMLCanvasElement | null) => {
      if (!canvas) return null;
      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(PAGE_WIDTH * scale * dpr);
      canvas.height = Math.round(PAGE_HEIGHT * scale * dpr);
      const ctx = canvas.getContext('2d')!;
      ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
      return ctx;
    },
    [scale],
  );

  // Redessine les tracés validés quand ils changent ou au redimensionnement.
  useEffect(() => {
    const ctx = setupCanvas(inkRef.current);
    if (!ctx) return;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    for (const stroke of notebook.strokes) drawStroke(ctx, stroke);
    setupCanvas(liveRef.current);
  }, [notebook.strokes, setupCanvas]);

  const toPoint = (event: PointerEvent): InkPoint => {
    const rect = liveRef.current!.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) / scale,
      y: (event.clientY - rect.top) / scale,
      p: event.pointerType === 'pen' ? event.pressure : 0.5,
    };
  };

  const eraseAt = (point: InkPoint) => {
    const current = drawing.current!;
    const remaining = notebook.strokes.filter((s) => !strokeHit(s, point, ERASER_RADIUS));
    if (remaining.length !== notebook.strokes.length) {
      setNotebook((n) => ({ ...n, strokes: remaining }));
      current.erasing = true;
    }
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (penOnly && event.pointerType !== 'pen') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.nativeEvent);
    const erasing = tool === 'eraser' || (event.buttons & PEN_ERASER_BUTTON) !== 0;
    drawing.current = { stroke: null, erasing: false, before: notebook.strokes };
    if (erasing) {
      eraseAt(point);
      return;
    }
    drawing.current.stroke = {
      id: crypto.randomUUID(),
      tool: tool as InkTool,
      color: tool === 'highlighter' ? HIGHLIGHTER : ink,
      size: tool === 'highlighter' ? size * 3 : size,
      points: [point],
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const current = drawing.current;
    if (!current) return;
    // Les événements regroupés donnent tous les points captés (120-240 Hz pour un stylet).
    const events = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    if (!current.stroke) {
      events.forEach((e) => eraseAt(toPoint(e)));
      return;
    }
    const points = current.stroke.points;
    for (const e of events) {
      const point = toPoint(e);
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) >= 0.5) points.push(point);
    }
    // Seul le tracé en cours est redessiné : la page entière reste intacte.
    const ctx = liveRef.current!.getContext('2d')!;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    drawStroke(ctx, current.stroke, false);
  };

  const onPointerUp = () => {
    const current = drawing.current;
    drawing.current = null;
    if (!current) return;
    liveRef.current?.getContext('2d')?.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    if (current.stroke) commit([...notebook.strokes, current.stroke], current.before);
    else if (current.erasing) commit(notebook.strokes, current.before);
  };

  const undo = () => {
    const previous = history.undo.at(-1);
    if (!previous) return;
    setHistory((h) => ({ undo: h.undo.slice(0, -1), redo: [...h.redo, notebook.strokes] }));
    const next = { ...notebook, strokes: previous };
    setNotebook(next);
    save(next);
  };

  const redo = () => {
    const following = history.redo.at(-1);
    if (!following) return;
    setHistory((h) => ({ undo: [...h.undo, notebook.strokes], redo: h.redo.slice(0, -1) }));
    const next = { ...notebook, strokes: following };
    setNotebook(next);
    save(next);
  };

  useHotkey('z', undo);
  useHotkey('y', redo);

  const setPaper = (paper: PaperStyle, paperColor: PaperColor) => {
    const next = { ...notebook, paper, paperColor };
    setNotebook(next);
    save(next);
  };

  const clearPage = async () => {
    if (!notebook.strokes.length) return;
    const ok = await askConfirm({
      title: 'Effacer tous les tracés de la page ?',
      message: 'Le bouton Annuler de la barre d’outils les rétablit.',
      confirmLabel: 'Effacer',
      danger: true,
    });
    if (ok) commit([], notebook.strokes);
  };

  const paperLabel = PAPERS.find((p) => p.id === notebook.paper)?.label ?? 'Papier';

  return (
    <div className="notebook">
      <div className="ink-toolbar" role="toolbar" aria-label="Outils d'écriture">
        <div className="segmented">
          {TOOLS.map(([id, Icon, label]) => (
            <button
              key={id}
              title={label}
              className={tool === id ? 'active' : ''}
              onClick={() => setTool(id)}
            >
              <Icon size={16} />
            </button>
          ))}
        </div>
        <div className="swatches">
          {[defaultInk, ...INKS].map((c) => (
            <button
              key={c}
              className={`swatch${ink === c ? ' active' : ''}`}
              style={{ background: c }}
              aria-label={`Couleur ${c}`}
              onClick={() => setColor(c === defaultInk ? null : c)}
            />
          ))}
        </div>
        <div className="segmented">
          {SIZES.map((s) => (
            <button
              key={s}
              className={size === s ? 'active' : ''}
              onClick={() => setSize(s)}
              aria-label={`Épaisseur ${s}`}
            >
              <span className="size-dot" style={{ width: s + 2, height: s + 2 }} />
            </button>
          ))}
        </div>
        <button className="btn small" onClick={paperMenu.toggle} title="Choisir le papier">
          <ScrollText size={14} /> {paperLabel}
        </button>
        <PaperPicker
          paper={notebook.paper}
          color={notebook.paperColor ?? 'cream'}
          anchor={paperMenu.anchor}
          onClose={paperMenu.close}
          onChange={setPaper}
        />
        <button
          className={`btn small${penOnly ? ' primary' : ''}`}
          title="Ignore le doigt et la paume : seul le stylet écrit, le doigt fait défiler"
          onClick={() => setPenOnly((v) => !v)}
        >
          <Hand size={14} /> Stylet seul
        </button>
        <span className="spacer" />
        <button className="icon-btn" onClick={undo} disabled={!history.undo.length} title="Annuler">
          <Undo2 size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={redo}
          disabled={!history.redo.length}
          title="Rétablir"
        >
          <Redo2 size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={clearPage}
          disabled={!notebook.strokes.length}
          title="Effacer la page"
        >
          <Trash2 size={16} />
        </button>
      </div>

      <div ref={containerRef} className="paper-viewport">
        <div className="paper" style={{ width: PAGE_WIDTH * scale, height: PAGE_HEIGHT * scale }}>
          <img
            className="paper-bg"
            src={paperDataUri(notebook.paper, notebook.paperColor)}
            alt=""
            draggable={false}
          />
          <canvas ref={inkRef} className="ink-layer" />
          <canvas
            ref={liveRef}
            className="ink-layer ink-live"
            style={{ touchAction: penOnly ? 'pan-y' : 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
          />
        </div>
      </div>
    </div>
  );
}
