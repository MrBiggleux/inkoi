import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { DecorLayer } from '@/features/decor/DecorLayer';
import { readDecorations, type Decoration } from '@/features/decor/model';
import { HIGHLIGHTER } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import type {
  InkPoint,
  InkStroke,
  InkTool,
  PaperColor,
  PaperStyle,
  NotebookPage,
} from '@/lib/types';
import {
  selectionBounds,
  strokesInLasso,
  transformStrokes,
  type Point,
  type Transform,
} from './lasso';
import { paperDataUri } from './paper';
import { SelectionBox, type SelectionAction } from './SelectionBox';
import { PAGE_HEIGHT, PAGE_WIDTH, drawStroke, strokeHit } from './strokes';

export type Tool = InkTool | 'eraser' | 'lasso';

const ERASER_RADIUS = 10;
/** Bouton « gomme » à l'arrière de nombreux stylets (Surface Pen, Wacom…). */
const PEN_ERASER_BUTTON = 32;

export interface PageViewProps {
  page: NotebookPage;
  paper: PaperStyle;
  paperColor: PaperColor;
  scale: number;
  /** Proche de l'écran : canevas et décorations montés ; sinon, le papier seul. */
  visible: boolean;
  index: number;
  total: number;
  tool: Tool;
  ink: string;
  size: number;
  penOnly: boolean;
  /** Vrai pendant un geste à deux doigts (zoom) : aucun tracé ne commence ni ne continue. */
  pinching: { current: boolean };
  onCommit: (pageId: string, strokes: InkStroke[], before: InkStroke[]) => void;
  onDecorations: (pageId: string, decorations: Decoration[]) => void;
  onStrokeTime?: (timeStamp: number) => void;
  /** Tracés sélectionnés au lasso sur cette page (#3), `null` sans sélection ici. */
  selected: readonly string[] | null;
  onSelect: (pageId: string, ids: string[]) => void;
  onSelectionAction: (action: SelectionAction) => void;
}

/**
 * Une page de carnet (#2) : papier, tracés validés (canevas redessiné quand ils changent) et tracé
 * en cours (seul redessiné pendant l'écriture, ADR 0007). Hors de l'écran, seul le papier reste :
 * un carnet de 200 pages ne garde que quelques canevas.
 *
 * Astuce React : `memo` ne redessine une page que si ses props changent ; les rappels venus du
 * carnet sont stables (`useCallback` avec des mises à jour fonctionnelles), sinon chaque tracé
 * redessinerait toutes les pages.
 */
export const NotebookPageView = memo(function NotebookPageView(props: PageViewProps) {
  const { page, paper, paperColor, scale, visible, index, total } = props;
  const t = useT();
  const width = PAGE_WIDTH * scale;
  const height = PAGE_HEIGHT * scale;
  return (
    <section
      className="notebook-page"
      data-page-id={page.id}
      aria-label={t('ink.pages.label', { index: index + 1, total })}
      style={{ width, height }}
    >
      <img className="paper-bg" src={paperDataUri(paper, paperColor)} alt="" draggable={false} />
      {visible && <PageInk {...props} />}
      {!page.strokes && visible && <span className="page-loading" aria-hidden />}
    </section>
  );
});

function PageInk({
  page,
  scale,
  tool,
  ink,
  size,
  penOnly,
  pinching,
  onCommit,
  onDecorations,
  onStrokeTime,
  selected,
  onSelect,
  onSelectionAction,
}: PageViewProps) {
  const inkRef = useRef<HTMLCanvasElement>(null);
  const liveRef = useRef<HTMLCanvasElement>(null);
  // Gomme en cours : tracés restants, affichés avant d'être validés au relâchement.
  const [erased, setErased] = useState<InkStroke[] | null>(null);
  const strokes = erased ?? page.strokes;
  const drawing = useRef<{
    stroke: InkStroke | null;
    erasing: boolean;
    before: InkStroke[];
    /** Boucle du lasso en cours (#3). */
    lasso?: Point[];
  } | null>(null);
  // Sélection au lasso : ensemble, cadre et aperçu d'un geste (déplacer, pivoter…).
  const selection = useMemo(() => (selected?.length ? new Set(selected) : null), [selected]);
  const bounds = useMemo(
    () => (selection && page.strokes ? selectionBounds(page.strokes, selection) : null),
    [selection, page.strokes],
  );
  const [preview, setPreview] = useState<Transform | null>(null);
  const moving = preview !== null;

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

  // Redessine les tracés validés quand ils changent ou au zoom. Pendant un geste sur une
  // sélection, elle quitte ce canevas : seul son aperçu est redessiné, sur le canevas du dessus.
  useEffect(() => {
    const ctx = setupCanvas(inkRef.current);
    if (!ctx) return;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    for (const stroke of strokes ?? [])
      if (!(moving && selection?.has(stroke.id))) drawStroke(ctx, stroke);
    setupCanvas(liveRef.current);
  }, [strokes, setupCanvas, moving, selection]);
  useEffect(() => {
    const ctx = liveRef.current?.getContext('2d');
    if (!ctx || !preview || !selection || !page.strokes) return;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    const chosen = page.strokes.filter((s) => selection.has(s.id));
    for (const stroke of transformStrokes(chosen, selection, preview)) drawStroke(ctx, stroke);
    return () => ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  }, [preview, selection, page.strokes]);

  /** Boucle du lasso, en pointillés à l'accent du thème. */
  const drawLasso = (points: Point[]) => {
    const canvas = liveRef.current!;
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.lineWidth = 1.5 / scale;
    ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--accent').trim();
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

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
    const base = current.erasing ? (erasedRef.current ?? []) : (page.strokes ?? []);
    const remaining = base.filter((s) => !strokeHit(s, point, ERASER_RADIUS));
    if (remaining.length !== base.length || !current.erasing) {
      current.erasing = true;
      erasedRef.current = remaining;
      setErased(remaining);
    }
  };
  const erasedRef = useRef<InkStroke[] | null>(null);

  const cancel = () => {
    drawing.current = null;
    erasedRef.current = null;
    setErased(null);
    liveRef.current?.getContext('2d')?.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    // Page pas encore lue : rien ne s'écrit par-dessus des tracés absents.
    if (!page.strokes || pinching.current) return;
    if (penOnly && event.pointerType !== 'pen') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = toPoint(event.nativeEvent);
    const erasing = tool === 'eraser' || (event.buttons & PEN_ERASER_BUTTON) !== 0;
    drawing.current = { stroke: null, erasing: false, before: page.strokes };
    if (tool === 'lasso' && !erasing) {
      drawing.current.lasso = [point];
      return;
    }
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
    // Deux doigts : c'est un zoom, le tracé commencé est abandonné.
    if (pinching.current) return cancel();
    // Les événements regroupés donnent tous les points captés (120-240 Hz pour un stylet).
    const events = event.nativeEvent.getCoalescedEvents?.() ?? [event.nativeEvent];
    if (current.lasso) {
      for (const e of events) current.lasso.push(toPoint(e));
      drawLasso(current.lasso);
      return;
    }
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
    onStrokeTime?.(event.timeStamp);
  };

  const onPointerUp = () => {
    const current = drawing.current;
    drawing.current = null;
    if (!current) return;
    liveRef.current?.getContext('2d')?.clearRect(0, 0, PAGE_WIDTH, PAGE_HEIGHT);
    if (current.lasso) {
      onSelect(page.id, strokesInLasso(page.strokes ?? [], current.lasso));
      return;
    }
    if (current.stroke) onCommit(page.id, [...current.before, current.stroke], current.before);
    else if (current.erasing && erasedRef.current)
      onCommit(page.id, erasedRef.current, current.before);
    erasedRef.current = null;
    setErased(null);
  };

  // Décorations (#91) : en unités de page (largeur `PAGE_WIDTH`, comme l'encre).
  const decorations = useMemo(() => readDecorations(page.decorations), [page.decorations]);

  return (
    <>
      <canvas ref={inkRef} className="ink-layer" />
      <canvas
        ref={liveRef}
        className="ink-layer ink-live"
        style={{ touchAction: penOnly ? 'pan-x pan-y' : 'none' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={cancel}
      />
      <DecorLayer
        decorations={decorations}
        scale={scale}
        onChange={(next) => onDecorations(page.id, next)}
      />
      {selection && bounds && page.strokes && (
        <SelectionBox
          // Nouvelle sélection : nouveau cadre (et le focus le suit).
          key={selected!.join('|')}
          bounds={bounds}
          scale={scale}
          count={selection.size}
          onPreview={setPreview}
          onCommit={(t) =>
            onCommit(page.id, transformStrokes(page.strokes!, selection, t), page.strokes!)
          }
          onAction={onSelectionAction}
        />
      )}
    </>
  );
}
