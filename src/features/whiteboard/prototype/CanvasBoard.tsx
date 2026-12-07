import { Hand, Maximize, PenTool, ZoomIn, ZoomOut } from 'lucide-react';
import {
  memo,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type Ref,
} from 'react';
import { useInkLatency, type LatencyStats } from '@/features/ink/inkLatency';
import { useT } from '@/i18n';
import { CanvasEngine, ViewStore, type CanvasStats } from './canvasEngine';
import type { RefBox, ReferenceBoard } from './referenceBoard';
import type { View } from './spatial';

/*
 * Canevas maison du tableau blanc, prototype W1.0 (#618) : la vue React autour du moteur
 * (`canvasEngine.ts`). Elle ne se redessine que lorsque les objets à l'écran changent, jamais à
 * chaque image du déplacement ou du zoom.
 */

export type CanvasTool = 'hand' | 'pen';

export interface CanvasBoardApi {
  fit(): void;
  painted(): Promise<void>;
  stats(): (CanvasStats & { mounted: number }) | null;
  latency(): LatencyStats | null;
}

interface Props {
  board: ReferenceBoard;
  initial: View;
  /** Première image composée (tuiles peintes ou non). */
  onFirstFrame?: () => void;
  ref?: Ref<CanvasBoardApi>;
}

/**
 * Une boîte du tableau. Astuce React : en `memo` avec la boîte pour seule prop (objet stable),
 * une boîte déjà montée ne se redessine pas quand d'autres entrent à l'écran.
 */
const BoxView = memo(function BoxView({ box }: { box: RefBox }) {
  const style = {
    left: box.x,
    top: box.y,
    width: box.width,
    height: box.height,
    // Taille du contenu, en unités du plan (comme `style.fontSize` d'un diagramme).
    fontSize: box.fontSize,
    '--wbp-hue': box.hue ? `var(--hue-${box.hue})` : undefined,
  } as CSSProperties;
  return (
    <div className={`wbp-box ${box.kind}${box.shape ? ` ${box.shape}` : ''}`} style={style}>
      {box.kind === 'frame' ? <span className="wbp-frame-title">{box.text}</span> : box.text}
    </div>
  );
});

export function CanvasBoard({ board, initial, onFirstFrame, ref }: Props) {
  const t = useT();
  const [store] = useState(() => new ViewStore(initial));
  const root = useRef<HTMLDivElement>(null);
  const composite = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const engine = useRef<CanvasEngine | null>(null);
  const firstFrame = useRef(onFirstFrame);
  const [tool, setTool] = useState<CanvasTool>('hand');
  const [visible, setVisible] = useState<RefBox[]>([]);
  const latency = useInkLatency(true);

  useEffect(() => {
    firstFrame.current = onFirstFrame;
  }, [onFirstFrame]);

  // Astuce React : le moteur vit dans une ref, créé une fois les éléments montés ; React ne
  // voit que la liste des boîtes à l'écran.
  useEffect(() => {
    const created = new CanvasEngine(
      board,
      store,
      {
        root: root.current!,
        composite: composite.current!,
        live: live.current!,
        layer: layer.current!,
      },
      {
        onVisible: (indices) => setVisible(indices.map((i) => created.boxes[i])),
        onFirstFrame: () => firstFrame.current?.(),
      },
    );
    engine.current = created;
    // Molette non passive : `preventDefault` garde la page immobile pendant un zoom.
    const element = root.current!;
    const onWheel = (event: WheelEvent) => created.wheel(event);
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', onWheel);
      created.destroy();
      engine.current = null;
    };
  }, [board, store]);

  useImperativeHandle(ref, () => ({
    fit: () => engine.current?.fit(),
    painted: () => engine.current?.painted() ?? Promise.resolve(),
    stats: () =>
      engine.current
        ? { ...engine.current.stats(), mounted: layer.current?.childElementCount ?? 0 }
        : null,
    latency: () => latency.stats,
  }));

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const e = engine.current;
    if (!e) return;
    const step = event.shiftKey ? 512 : 64;
    if (event.key === ' ') e.space = true;
    else if (event.code === 'Digit1' && event.shiftKey) e.fit();
    else if (event.ctrlKey || event.metaKey || event.altKey) return;
    else if (event.key === 'p') setTool('pen');
    else if (event.key === 'v' || event.key === 'h') setTool('hand');
    else if (event.key === '+' || event.key === '=') e.zoomAround(1.25);
    else if (event.key === '-') e.zoomAround(0.8);
    else if (event.key === '0') e.zoomAround(1 / store.get().zoom);
    else if (event.key === 'ArrowLeft') e.panBy(step, 0);
    else if (event.key === 'ArrowRight') e.panBy(-step, 0);
    else if (event.key === 'ArrowUp') e.panBy(0, step);
    else if (event.key === 'ArrowDown') e.panBy(0, -step);
    else return;
    event.preventDefault();
  };

  return (
    <div
      ref={root}
      className={`wbp-canvas tool-${tool}`}
      role="application"
      tabIndex={0}
      aria-label={t('whiteboard.prototype.canvas')}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => {
        if (event.key === ' ' && engine.current) engine.current.space = false;
      }}
    >
      {/* L'encre passe au-dessus des objets, comme au mode `board`. */}
      <div ref={layer} className="wbp-objects" aria-hidden>
        {visible.map((box) => (
          <BoxView key={box.id} box={box} />
        ))}
      </div>
      <canvas ref={composite} className="wbp-layer wbp-ink" aria-hidden />
      <canvas
        ref={live}
        className="wbp-layer wbp-live"
        aria-hidden
        onPointerDown={(event) => {
          root.current?.focus({ preventScroll: true });
          engine.current?.pointerDown(event.nativeEvent, tool === 'pen');
        }}
        onPointerMove={(event) => {
          if (engine.current?.pointerMove(event.nativeEvent)) latency.record(event.timeStamp);
        }}
        onPointerUp={(event) => engine.current?.pointerUp(event.nativeEvent)}
        onPointerCancel={(event) => engine.current?.pointerUp(event.nativeEvent)}
      />
      <div
        className="segmented wbp-tools"
        role="group"
        aria-label={t('whiteboard.prototype.tools')}
      >
        {(['hand', 'pen'] as const).map((id) => (
          <button
            key={id}
            type="button"
            className={tool === id ? 'active' : undefined}
            aria-pressed={tool === id}
            title={t(`whiteboard.prototype.${id}`)}
            aria-label={t(`whiteboard.prototype.${id}`)}
            onClick={() => setTool(id)}
          >
            {id === 'hand' ? <Hand size={16} aria-hidden /> : <PenTool size={16} aria-hidden />}
          </button>
        ))}
      </div>
      <ZoomControls
        store={store}
        onZoom={(factor) => engine.current?.zoomAround(factor)}
        onFit={() => engine.current?.fit()}
      />
      {latency.stats && (
        <p className="wbp-latency" aria-live="off">
          {t('ink.latency', {
            median: latency.stats.median.toFixed(1),
            p95: latency.stats.p95.toFixed(1),
            max: latency.stats.max.toFixed(1),
            count: latency.stats.count,
          })}
        </p>
      )}
    </div>
  );
}

/** Zoom en bas à droite, comme dans les carnets : seul ce bouton suit la vue par React. */
function ZoomControls({
  store,
  onZoom,
  onFit,
}: {
  store: ViewStore;
  onZoom: (factor: number) => void;
  onFit: () => void;
}) {
  const t = useT();
  const zoom = useSyncExternalStore(store.subscribe, () => store.get().zoom);
  return (
    <div className="segmented wbp-zoom" role="group" aria-label={t('whiteboard.prototype.zoom')}>
      <button
        type="button"
        title={t('whiteboard.prototype.zoomOut')}
        aria-label={t('whiteboard.prototype.zoomOut')}
        onClick={() => onZoom(0.8)}
      >
        <ZoomOut size={15} aria-hidden />
      </button>
      <button
        type="button"
        title={t('whiteboard.prototype.zoomReset')}
        aria-label={t('whiteboard.prototype.zoomReset')}
        onClick={() => onZoom(1 / zoom)}
      >
        {Math.round(zoom * 100)} %
      </button>
      <button
        type="button"
        title={t('whiteboard.prototype.zoomIn')}
        aria-label={t('whiteboard.prototype.zoomIn')}
        onClick={() => onZoom(1.25)}
      >
        <ZoomIn size={15} aria-hidden />
      </button>
      <button
        type="button"
        title={t('whiteboard.prototype.fit')}
        aria-label={t('whiteboard.prototype.fit')}
        onClick={onFit}
      >
        <Maximize size={15} aria-hidden />
      </button>
    </div>
  );
}
