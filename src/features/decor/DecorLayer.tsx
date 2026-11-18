import { RotateCw, Trash2 } from 'lucide-react';
import {
  memo,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { useAttachmentUrl } from '@/features/portfolio/media';
import { useT } from '@/i18n';
import { BuiltinArt } from './library';
import { TONE_VAR } from './motifs';
import {
  angleFrom,
  ASPECT,
  bringToFront,
  keyboardChange,
  resizeFrom,
  updateDecoration,
  type Decoration,
} from './model';
import './decor.css';

interface LayerProps {
  decorations: Decoration[];
  /** Pixels à l'écran par unité de page. */
  scale: number;
  onChange: (next: Decoration[]) => void;
}

/**
 * Calque des décorations (#91), posé au-dessus d'un document ou d'une page de carnet. Il ne capte
 * aucun clic hors des décorations (le texte et l'encre restent accessibles). Une décoration se
 * déplace au doigt ou à la souris, pivote et change de taille par ses poignées ; au clavier :
 * Tab pour l'atteindre, flèches, `[` `]`, `+` `−`, Suppr. Le geste en cours n'est enregistré
 * qu'au relâcher.
 */
export function DecorLayer({ decorations, scale, onChange }: LayerProps) {
  const t = useT();
  const hint = useId();
  // Décoration en cours de geste (dessinée sans enregistrer à chaque mouvement).
  const [draft, setDraft] = useState<Decoration | null>(null);
  const shown = draft ? decorations.map((d) => (d.id === draft.id ? draft : d)) : decorations;

  const change = (id: string, patch: Partial<Decoration> | null) =>
    onChange(updateDecoration(decorations, id, patch));

  return (
    <div className="decor-layer">
      <p id={hint} className="sr-only">
        {t('decor.keyboardHint')}
      </p>
      {shown.map((d) => (
        <DecorItem
          key={d.id}
          decoration={d}
          scale={scale}
          hint={hint}
          onDraft={setDraft}
          onCommit={(next) => {
            setDraft(null);
            onChange(bringToFront(updateDecoration(decorations, next.id, next), next.id));
          }}
          onChange={change}
        />
      ))}
    </div>
  );
}

interface ItemProps {
  decoration: Decoration;
  scale: number;
  hint: string;
  onDraft: (d: Decoration | null) => void;
  onCommit: (d: Decoration) => void;
  onChange: (id: string, patch: Partial<Decoration> | null) => void;
}

type Gesture = 'move' | 'rotate' | 'resize';

/** Une décoration. Astuce React : `memo` ; seule celle que l'on tire se redessine. */
const DecorItem = memo(function DecorItem({
  decoration: d,
  scale,
  hint,
  onDraft,
  onCommit,
  onChange,
}: ItemProps) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const gesture = useRef<{
    kind: Gesture;
    start: { x: number; y: number };
    origin: Decoration;
    center: { x: number; y: number };
    distance: number;
    current: Decoration;
  } | null>(null);

  const label =
    d.type === 'image'
      ? t('decor.types.image')
      : `${t(`decor.types.${d.type}`)} · ${t(`decor.tones.${d.tone}`)}`;

  /** Début d'un geste ; le geste vient de `data-gesture` de l'élément saisi. */
  const begin = (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const kind = (e.currentTarget.dataset.gesture ?? 'move') as Gesture;
    e.preventDefault();
    e.stopPropagation();
    const box = ref.current!.getBoundingClientRect();
    const center = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    gesture.current = {
      kind,
      start: { x: e.clientX, y: e.clientY },
      origin: d,
      center,
      distance: Math.hypot(e.clientX - center.x, e.clientY - center.y),
      current: d,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ref.current!.focus({ preventScroll: true });
  };

  const move = (e: PointerEvent<HTMLElement>) => {
    const g = gesture.current;
    if (!g) return;
    const point = { x: e.clientX, y: e.clientY };
    const next: Decoration =
      g.kind === 'move'
        ? {
            ...g.origin,
            x: g.origin.x + (point.x - g.start.x) / scale,
            y: g.origin.y + (point.y - g.start.y) / scale,
          }
        : g.kind === 'rotate'
          ? { ...g.origin, rotate: Math.round(angleFrom(g.center, point)) }
          : {
              ...g.origin,
              size: resizeFrom({ size: g.origin.size, distance: g.distance }, g.center, point),
            };
    g.current = next;
    onDraft(next);
  };

  const end = () => {
    const g = gesture.current;
    gesture.current = null;
    if (!g) return;
    if (g.current === g.origin) onDraft(null);
    else onCommit(g.current);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onChange(d.id, null);
      return;
    }
    if (e.key === 'Escape') {
      ref.current?.blur();
      return;
    }
    const patch = keyboardChange(d, e.key, e.shiftKey);
    if (!patch) return;
    e.preventDefault();
    onChange(d.id, patch);
  };

  const width = d.size * scale;
  const style = {
    left: d.x * scale,
    top: d.y * scale,
    width,
    ...(d.type !== 'image' && { height: width * ASPECT[d.type] }),
    transform: `translate(-50%, -50%) rotate(${d.rotate}deg)`,
    '--decor-tone': TONE_VAR[d.tone],
  } as CSSProperties;
  const handlers = {
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  };

  return (
    <div
      ref={ref}
      className={`decor decor-${d.type}`}
      style={style}
      tabIndex={0}
      role="button"
      aria-label={label}
      aria-describedby={hint}
      aria-roledescription={t('decor.roleDescription')}
      onKeyDown={onKeyDown}
      data-gesture="move"
      onPointerDown={begin}
      {...handlers}
    >
      {d.type === 'image' ? <DecorImage id={d.ref} /> : <BuiltinArt type={d.type} motif={d.ref} />}
      <span className="decor-frame" aria-hidden />
      <button
        type="button"
        className="decor-handle decor-rotate"
        tabIndex={-1}
        aria-label={t('decor.rotate')}
        data-gesture="rotate"
        onPointerDown={begin}
        {...handlers}
      >
        <RotateCw size={12} aria-hidden />
      </button>
      <span
        className="decor-handle decor-resize"
        aria-hidden
        data-gesture="resize"
        onPointerDown={begin}
        {...handlers}
      />
      <button
        type="button"
        className="decor-handle decor-remove"
        tabIndex={-1}
        aria-label={t('decor.remove')}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => onChange(d.id, null)}
      >
        <Trash2 size={12} aria-hidden />
      </button>
    </div>
  );
});

/** Image importée (pièce jointe, SVG déjà assaini) : affichée par `<img>`, jamais exécutée. */
function DecorImage({ id }: { id: string }) {
  const url = useAttachmentUrl(id);
  return url ? (
    <img className="decor-art" src={url} alt="" draggable={false} />
  ) : (
    <span className="decor-art decor-missing" />
  );
}
