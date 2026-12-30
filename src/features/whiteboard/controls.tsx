import {
  Eraser,
  Hand,
  Highlighter,
  Lasso,
  Map as MapIcon,
  Maximize,
  MousePointer2,
  PenLine,
  Redo2,
  Shapes,
  SlidersHorizontal,
  Spline,
  Sticker,
  StickyNote,
  Type,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import {
  Fragment,
  memo,
  useSyncExternalStore,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Popover, useAnchor } from '@/components/Popover';
import { Switch } from '@/components/ui';
import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import { DRAWING_INK_NAMES, HIGHLIGHTER_NAMES } from '@/features/ink/drawingTools';
import type { EraserMode } from '@/features/ink/eraser';
import { DRAWING_INKS, HIGHLIGHTERS } from '@/features/theme/contentColors';
import { useLocale, useT } from '@/i18n';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import type { WhiteboardRegionSummary } from '@/lib/types';
import type { BoardTool, ViewStore } from './engine';
import { fromBounds, union, viewRect, type Rect } from './geometry';
import { SHAPE_CHOICES, SHAPE_ICONS } from './shapeChoices';

/*
 * Commandes posées sur le canevas du tableau blanc (ADR 0023 § 7) : la palette d'outils, en bas au
 * centre ; annuler, rétablir et le zoom, en bas à droite ; la mini-carte, à la demande. Classes du
 * système (`.icon-btn`, `.segmented`, `.swatch`), 44 px au doigt.
 */

/**
 * Outils de la palette (§ 7) : ceux de l'encre (lot W1.2), puis post-it, forme et texte (lot
 * W1.3), puis le connecteur (lot W1.4).
 */
const TOOLS: [BoardTool, LucideIcon, ShortcutName][] = [
  ['select', MousePointer2, 'boardSelect'],
  ['hand', Hand, 'whiteboardHand'],
  ['pen', PenLine, 'boardPen'],
  ['highlighter', Highlighter, 'boardHighlighter'],
  ['eraser', Eraser, 'boardEraser'],
  ['lasso', Lasso, 'boardLasso'],
  ['note', StickyNote, 'whiteboardNote'],
  ['shape', Shapes, 'whiteboardShape'],
  ['text', Type, 'whiteboardText'],
  ['connector', Spline, 'whiteboardConnector'],
];
/** Rang du premier outil qui pose un objet : un trait le sépare des outils de l'encre. */
const FIRST_OBJECT_TOOL = 6;

const SIZES = [3, 6, 12];
/** Encres du tableau : celle du texte du thème, puis `DRAWING_INKS` (ADR 0023 § 3, lot W1.2). */
const BOARD_INKS = [AUTO_COLOR, ...DRAWING_INKS];

export interface PaletteProps {
  tool: BoardTool;
  onTool: (tool: BoardTool) => void;
  ink: string;
  onInk: (color: string) => void;
  highlight: string;
  onHighlight: (color: string) => void;
  size: number;
  onSize: (size: number) => void;
  eraser: EraserMode;
  onEraser: (mode: EraserMode) => void;
  shapes: boolean;
  onShapes: (on: boolean) => void;
  /** Ce que pose l'outil Forme : une forme de base, ou `frame`. */
  shape: string;
  onShape: (shape: string) => void;
  penOnly: boolean;
  onPenOnly: (on: boolean) => void;
  /** Ouvre la fenêtre des décorations (#701) : ce n'est pas un outil, elle pose une fois. */
  onDecor: () => void;
  /** Tableau en lecture seule : seuls la main et le zoom servent. */
  locked: boolean;
}

/** Palette d'outils. La couleur et l'épaisseur s'ouvrent depuis l'outil choisi, en popover. */
export const Palette = memo(function Palette(props: PaletteProps) {
  const t = useT();
  const options = useAnchor();
  const { tool } = props;
  const drawing = tool === 'pen' || tool === 'highlighter';
  const inkLabel = (c: string) => {
    if (c === AUTO_COLOR) return t('editor.drawing.textColor');
    const name = DRAWING_INK_NAMES[DRAWING_INKS.indexOf(c)];
    return name ? t('ink.color', { name: t(`ink.inks.${name}`) }) : c;
  };
  const highlightLabel = (c: string) => {
    const name = HIGHLIGHTER_NAMES[HIGHLIGHTERS.indexOf(c)];
    return name ? t('ink.highlightColor', { name: t(`ink.highlights.${name}`) }) : c;
  };
  const swatches = (
    colors: string[],
    current: string,
    label: (c: string) => string,
    pick: (c: string) => void,
  ) => (
    <div className="swatches">
      {colors.map((c) => (
        <button
          key={c}
          type="button"
          className={`swatch${c === current ? ' active' : ''}${c === AUTO_COLOR ? ' wb-swatch-auto' : ''}`}
          // Couleur de contenu (contentColors.ts), posée en style ; l'encre du thème par sa classe.
          style={c === AUTO_COLOR ? undefined : { background: c }}
          title={label(c)}
          aria-label={label(c)}
          aria-pressed={c === current}
          onClick={() => pick(c)}
        />
      ))}
    </div>
  );
  const current = tool === 'highlighter' ? props.highlight : props.ink;
  const dot: CSSProperties | undefined =
    drawing && current !== AUTO_COLOR ? { color: current } : undefined;

  return (
    <div className="wb-palette" role="toolbar" aria-label={t('whiteboard.tools.label')}>
      {TOOLS.map(([id, Icon, shortcut], index) => {
        const disabled = props.locked && id !== 'hand';
        const label = t(`whiteboard.tools.${id}`);
        // Le geste des formes reconnues se trouve là où l'on dessine (#702) : l'infobulle du
        // stylo et du surligneur le dit tant que « Formes » est actif. Le nom lu reste court.
        const hint =
          props.shapes && (id === 'pen' || id === 'highlighter')
            ? t('ink.shapes.tool', { tool: label })
            : label;
        // L'outil déjà choisi ouvre ses réglages (couleur, épaisseur, forme), comme le dit le § 7.
        const settings = drawing || id === 'shape';
        return (
          <Fragment key={id}>
            {index === FIRST_OBJECT_TOOL && <span className="wb-sep" aria-hidden />}
            <button
              type="button"
              className={`icon-btn${tool === id ? ' active' : ''}`}
              title={t('common.withShortcut', { label: hint, keys: shortcutText(shortcut, t) })}
              aria-label={label}
              aria-pressed={tool === id}
              disabled={disabled}
              onClick={(event) =>
                tool === id && settings ? options.toggle(event) : props.onTool(id)
              }
            >
              <Icon size={16} aria-hidden />
            </button>
          </Fragment>
        );
      })}
      <button
        type="button"
        className="icon-btn"
        title={t('decor.menu')}
        aria-label={t('decor.menu')}
        aria-haspopup="dialog"
        disabled={props.locked}
        onClick={props.onDecor}
      >
        <Sticker size={16} aria-hidden />
      </button>
      <span className="wb-sep" aria-hidden />
      <button
        type="button"
        className={`icon-btn${options.anchor ? ' active' : ''}`}
        title={t('whiteboard.tools.options')}
        aria-label={t('whiteboard.tools.options')}
        aria-haspopup="dialog"
        aria-expanded={!!options.anchor}
        onClick={options.toggle}
      >
        {drawing ? (
          <span className="wb-ink-dot" style={dot} aria-hidden />
        ) : (
          <SlidersHorizontal size={16} aria-hidden />
        )}
      </button>
      <Popover
        anchor={options.anchor}
        onClose={options.close}
        placement="top-start"
        className="wb-options"
      >
        {drawing && (
          <div className="wb-options-row">
            <span>
              {tool === 'highlighter' ? t('whiteboard.tools.highlight') : t('whiteboard.tools.ink')}
            </span>
            {tool === 'highlighter'
              ? swatches(HIGHLIGHTERS, props.highlight, highlightLabel, props.onHighlight)
              : swatches(BOARD_INKS, props.ink, inkLabel, props.onInk)}
          </div>
        )}
        {drawing && (
          <div className="wb-options-row">
            <span>{t('whiteboard.tools.size')}</span>
            <div className="segmented">
              {SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={s === props.size ? 'active' : ''}
                  aria-pressed={s === props.size}
                  aria-label={t('ink.size', { size: s })}
                  onClick={() => props.onSize(s)}
                >
                  <span className="size-dot" style={{ width: s + 2, height: s + 2 }} />
                </button>
              ))}
            </div>
          </div>
        )}
        {drawing && (
          <div className="wb-options-row" title={t('ink.shapes.hint')}>
            <span>{t('ink.shapes.label')}</span>
            <Switch on={props.shapes} onChange={props.onShapes} label={t('ink.shapes.label')} />
          </div>
        )}
        {tool === 'shape' && (
          <div className="wb-options-column">
            <span>{t('whiteboard.tools.shapeKind')}</span>
            <div
              className="wb-shape-choices"
              role="group"
              aria-label={t('whiteboard.tools.shapeKind')}
            >
              {SHAPE_CHOICES.map((id) => {
                const Icon = SHAPE_ICONS[id];
                const label = t(`whiteboard.shapes.${id}`);
                return (
                  <button
                    key={id}
                    type="button"
                    className={`icon-btn${props.shape === id ? ' active' : ''}`}
                    title={label}
                    aria-label={label}
                    aria-pressed={props.shape === id}
                    onClick={() => props.onShape(id)}
                  >
                    <Icon size={16} aria-hidden />
                  </button>
                );
              })}
            </div>
          </div>
        )}
        {tool === 'eraser' && (
          <div className="wb-options-row">
            <span>{t('ink.eraser.mode')}</span>
            <div className="segmented" role="group" aria-label={t('ink.eraser.mode')}>
              {(['stroke', 'area'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={props.eraser === mode ? 'active' : ''}
                  aria-pressed={props.eraser === mode}
                  title={t(`ink.eraser.${mode}Hint`)}
                  onClick={() => props.onEraser(mode)}
                >
                  {t(`ink.eraser.${mode}`)}
                </button>
              ))}
            </div>
          </div>
        )}
        <div className="wb-options-row" title={t('ink.penOnlyHint')}>
          <span>{t('ink.penOnly')}</span>
          <Switch on={props.penOnly} onChange={props.onPenOnly} label={t('ink.penOnly')} />
        </div>
      </Popover>
    </div>
  );
});

export interface CornerProps {
  store: ViewStore;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onReset: () => void;
  onFit: () => void;
  minimap: boolean;
  onMinimap: () => void;
}

/** Annuler, rétablir, et le zoom en `.segmented` comme dans les carnets (§ 7). */
export function Corner(props: CornerProps) {
  const t = useT();
  const locale = useLocale();
  // Astuce React : seul ce composant suit la vue par React (`useSyncExternalStore`) ; le canevas,
  // lui, est redessiné par son moteur, sans rendu.
  const zoom = useSyncExternalStore(props.store.subscribe, () => props.store.get().zoom);
  const percent = Math.round(zoom * 100).toLocaleString(locale);
  const reset = t('whiteboard.zoom.reset', { percent });
  const fit = t('common.withShortcut', {
    label: t('whiteboard.zoom.fit'),
    keys: shortcutText('whiteboardFit', t),
  });
  return (
    <div className="wb-corner">
      <div className="wb-history" role="group">
        <button
          type="button"
          className="icon-btn"
          title={t('common.withShortcut', { label: t('ink.undo'), keys: shortcutText('undo', t) })}
          aria-label={t('ink.undo')}
          disabled={!props.canUndo}
          onClick={props.onUndo}
        >
          <Undo2 size={16} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          title={t('common.withShortcut', { label: t('ink.redo'), keys: shortcutText('redo', t) })}
          aria-label={t('ink.redo')}
          disabled={!props.canRedo}
          onClick={props.onRedo}
        >
          <Redo2 size={16} aria-hidden />
        </button>
      </div>
      <div className="segmented wb-zoom" role="group" aria-label={t('whiteboard.zoom.label')}>
        <button type="button" title={reset} aria-label={reset} onClick={props.onReset}>
          {percent} %
        </button>
        <button
          type="button"
          title={fit}
          aria-label={t('whiteboard.zoom.fit')}
          onClick={props.onFit}
        >
          <Maximize size={15} aria-hidden />
        </button>
        <button
          type="button"
          className={props.minimap ? 'active' : ''}
          title={t('whiteboard.zoom.minimap')}
          aria-label={t('whiteboard.zoom.minimap')}
          aria-pressed={props.minimap}
          onClick={props.onMinimap}
        >
          <MapIcon size={15} aria-hidden />
        </button>
      </div>
    </div>
  );
}

export interface MinimapProps {
  store: ViewStore;
  /** Taille du canevas, en pixels, et hauteur que l'en-tête de la page y occupe. */
  size: { width: number; height: number; top?: number };
  summaries: readonly WhiteboardRegionSummary[];
  frames: readonly Rect[];
  /** Amène ce point du plan au milieu de l'écran. */
  onGo: (x: number, y: number) => void;
}

/**
 * Mini-carte (§ 6, à la demande) : les bornes des régions et les cadres, sans lire un seul objet,
 * et le rectangle de ce que l'on voit. Cliquer ou glisser amène la vue.
 */
export function Minimap({ store, size, summaries, frames, onGo }: MinimapProps) {
  const t = useT();
  const view = useSyncExternalStore(store.subscribe, store.get);
  // Ce que l'on voit sans rien dessus : là où un clic sur la carte amène le point choisi.
  const seen = viewRect(view, size.width, size.height, size.top);
  const regions = summaries.flatMap((s) => (s.bounds ? [fromBounds(s.bounds)] : []));
  let all: Rect = seen;
  for (const rect of [...regions, ...frames]) all = union(all, rect);
  const width = Math.max(1, all.x1 - all.x0);
  const height = Math.max(1, all.y1 - all.y0);
  const pad = Math.max(width, height) * 0.04;
  const go = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!event.buttons && event.type !== 'pointerdown') return;
    const svg = event.currentTarget;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      svg.getScreenCTM()?.inverse(),
    );
    onGo(point.x, point.y);
  };
  const box = (r: Rect) => ({
    x: r.x0,
    y: r.y0,
    width: Math.max(r.x1 - r.x0, width / 200),
    height: Math.max(r.y1 - r.y0, height / 200),
  });
  return (
    <div className="wb-minimap" title={t('whiteboard.zoom.minimapHint')}>
      <svg
        viewBox={`${all.x0 - pad} ${all.y0 - pad} ${width + pad * 2} ${height + pad * 2}`}
        role="img"
        aria-label={t('whiteboard.zoom.minimap')}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          go(event);
        }}
        onPointerMove={go}
      >
        {regions.map((r, i) => (
          <rect key={i} className="region" {...box(r)} />
        ))}
        {frames.map((r, i) => (
          <rect key={`f${i}`} className="frame" {...box(r)} />
        ))}
        <rect className="view" {...box(seen)} />
      </svg>
    </div>
  );
}
