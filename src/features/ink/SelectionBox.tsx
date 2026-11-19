import { RotateCw } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useT } from '@/i18n';
import { isMac } from '@/lib/platform';
import { IDENTITY, type Bounds, type Transform } from './lasso';

export type SelectionAction = 'delete' | 'duplicate' | 'copy' | 'clear';

interface Props {
  bounds: Bounds;
  scale: number;
  count: number;
  onPreview: (transform: Transform | null) => void;
  onCommit: (transform: Transform) => void;
  onAction: (action: SelectionAction) => void;
}

/** Marge autour des tracés, en pixels à l'écran. */
const PAD = 6;
/** Pas du clavier : déplacement (unités de page), échelle, rotation. */
const STEP = 5;
const BIG_STEP = 20;
const SCALE_STEP = 1.1;
const TURN = Math.PI / 12;

type Gesture =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'scale'; distance: number }
  | { kind: 'rotate'; angle: number };

/**
 * Cadre d'une sélection au lasso (#3) : glisser l'intérieur déplace, la poignée d'angle
 * redimensionne (proportions gardées), la poignée du haut fait pivoter. Au clavier, une fois le
 * cadre atteint (il prend le focus) : flèches pour déplacer (Maj : plus loin), + et − pour la
 * taille, [ et ] pour pivoter, Suppr pour effacer, Échap pour désélectionner, ⌘/Ctrl + C ou D
 * pour copier ou dupliquer. Pendant un geste, l'aperçu est dessiné par la page (`onPreview`).
 */
export function SelectionBox({ bounds, scale, count, onPreview, onCommit, onAction }: Props) {
  const t = useT();
  const box = useRef<HTMLDivElement>(null);
  const [transform, setTransform] = useState<Transform | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const origin = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };

  // La sélection prend le focus : le clavier agit tout de suite sur elle.
  useEffect(() => {
    box.current?.focus({ preventScroll: true });
  }, []);

  const center = () => {
    const rect = box.current!.getBoundingClientRect();
    return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
  };

  const begin = (event: ReactPointerEvent, next: Gesture) => {
    event.stopPropagation();
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    gesture.current = next;
  };

  const preview = (next: Transform) => {
    setTransform(next);
    onPreview(next);
  };

  const onMove = (event: ReactPointerEvent) => {
    const g = gesture.current;
    if (!g) return;
    const base = transform ?? { ...IDENTITY, origin };
    if (g.kind === 'move')
      preview({ ...base, dx: (event.clientX - g.x) / scale, dy: (event.clientY - g.y) / scale });
    else if (g.kind === 'scale') {
      const c = center();
      const distance = Math.hypot(event.clientX - c.x, event.clientY - c.y);
      preview({ ...base, scale: Math.max(0.1, distance / g.distance) });
    } else {
      const c = center();
      preview({ ...base, angle: Math.atan2(event.clientY - c.y, event.clientX - c.x) - g.angle });
    }
  };

  const onUp = () => {
    gesture.current = null;
    if (transform) onCommit(transform);
    setTransform(null);
    onPreview(null);
  };

  const commitNow = (patch: Partial<Transform>) => onCommit({ ...IDENTITY, origin, ...patch });

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const mod = isMac ? event.metaKey : event.ctrlKey;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    let handled = true;
    if (moves[event.key] && !event.altKey && !mod) {
      const [dx, dy] = moves[event.key];
      commitNow({ dx, dy });
    } else if (event.key === '+' || event.key === '=') commitNow({ scale: SCALE_STEP });
    else if (event.key === '-') commitNow({ scale: 1 / SCALE_STEP });
    else if (event.key === ']') commitNow({ angle: TURN });
    else if (event.key === '[') commitNow({ angle: -TURN });
    else if (event.key === 'Delete' || event.key === 'Backspace') onAction('delete');
    else if (event.key === 'Escape') onAction('clear');
    else if (mod && event.key.toLowerCase() === 'c') onAction('copy');
    else if (mod && event.key.toLowerCase() === 'd') onAction('duplicate');
    else handled = false;
    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const tr = transform;
  const style = {
    left: bounds.x * scale - PAD,
    top: bounds.y * scale - PAD,
    width: bounds.width * scale + PAD * 2,
    height: bounds.height * scale + PAD * 2,
    transform: tr
      ? `translate(${tr.dx * scale}px, ${tr.dy * scale}px) rotate(${tr.angle}rad) scale(${tr.scale})`
      : undefined,
  };

  return (
    <div
      ref={box}
      className="lasso-box"
      style={style}
      role="group"
      tabIndex={0}
      aria-label={t('ink.lasso.selection', { count })}
      aria-describedby="lasso-help"
      onPointerDown={(e) => begin(e, { kind: 'move', x: e.clientX, y: e.clientY })}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onKeyDown={onKeyDown}
    >
      <span id="lasso-help" className="sr-only">
        {t('ink.lasso.keyboard')}
      </span>
      <span
        className="lasso-handle lasso-rotate"
        aria-hidden
        onPointerDown={(e) => {
          const c = center();
          begin(e, { kind: 'rotate', angle: Math.atan2(e.clientY - c.y, e.clientX - c.x) });
        }}
      >
        <RotateCw size={12} />
      </span>
      <span
        className="lasso-handle lasso-scale"
        aria-hidden
        onPointerDown={(e) => {
          const c = center();
          begin(e, {
            kind: 'scale',
            distance: Math.max(1, Math.hypot(e.clientX - c.x, e.clientY - c.y)),
          });
        }}
      />
    </div>
  );
}
