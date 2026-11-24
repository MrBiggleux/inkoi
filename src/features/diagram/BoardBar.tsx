import {
  Eraser,
  Frame,
  Highlighter,
  Lasso,
  MousePointer2,
  PenLine,
  Shapes,
  StickyNote,
  Trash2,
  Type,
  type LucideIcon,
} from 'lucide-react';
import { memo } from 'react';
import { AUTO_COLOR } from '@/features/ink/drawingSvg';
import { DRAWING_INK_NAMES, HIGHLIGHTER_NAMES } from '@/features/ink/drawingTools';
import type { EraserMode } from '@/features/ink/eraser';
import { DRAWING_INKS, HIGHLIGHTERS } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import { shortcutText, type ShortcutName } from '@/lib/shortcuts';
import type { BoardTool } from './BoardInk';
import type { ShapeKind } from './model';

const TOOLS: [BoardTool, LucideIcon, ShortcutName][] = [
  ['select', MousePointer2, 'boardSelect'],
  ['pen', PenLine, 'boardPen'],
  ['highlighter', Highlighter, 'boardHighlighter'],
  ['eraser', Eraser, 'boardEraser'],
  ['lasso', Lasso, 'boardLasso'],
];
const ADD: [ShapeKind, LucideIcon, 'note' | 'frame' | 'text'][] = [
  ['note', StickyNote, 'note'],
  ['container', Frame, 'frame'],
  ['text', Type, 'text'],
];
const BOARD_SIZES = [3, 6, 12];

export interface BoardBarProps {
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
  /** Tracés pris au lasso. */
  selected: number;
  onRecolor: (color: string) => void;
  onDelete: () => void;
  onAdd: (shape: ShapeKind) => void;
}

/**
 * Barre du tableau blanc (#122) : outils (sélection et encre des carnets), couleurs et
 * épaisseurs, gomme par tracé ou par zone, formes reconnues, et ajout d'une note, d'un cadre ou
 * d'un texte. Tout est au clavier (Tab, puis Entrée) et chaque outil a sa lettre.
 */
export const BoardBar = memo(function BoardBar(props: BoardBarProps) {
  const t = useT();
  const { tool } = props;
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
    current: string | null,
    label: (c: string) => string,
    pick: (c: string) => void,
  ) =>
    colors.map((c) => (
      <button
        key={c}
        type="button"
        className={`drawing-color${c === current ? ' on' : ''}`}
        // Couleur de contenu (contentColors.ts), posée en variable locale.
        style={c === AUTO_COLOR ? undefined : { color: c }}
        title={label(c)}
        aria-label={label(c)}
        aria-pressed={c === current}
        onClick={() => pick(c)}
      />
    ));
  const inks = [AUTO_COLOR, ...DRAWING_INKS];

  return (
    <div className="dg-style dg-board-bar" role="toolbar" aria-label={t('diagram.board.toolbar')}>
      <span className="dg-style-group plain" role="group" aria-label={t('diagram.board.tool')}>
        {TOOLS.map(([id, Icon, shortcut]) => (
          <button
            key={id}
            type="button"
            className={`icon-btn dg-tool${tool === id ? ' on' : ''}`}
            title={t('common.withShortcut', {
              label: t(`diagram.board.tools.${id}`),
              keys: shortcutText(shortcut, t),
            })}
            aria-label={t(`diagram.board.tools.${id}`)}
            aria-pressed={tool === id}
            onClick={() => props.onTool(id)}
          >
            <Icon size={15} aria-hidden />
          </button>
        ))}
      </span>
      {props.selected > 0 ? (
        <>
          <span className="drawing-count" aria-live="polite">
            {t('ink.lasso.selection', { count: props.selected })}
          </span>
          {swatches(inks, null, inkLabel, props.onRecolor)}
          <button
            type="button"
            className="icon-btn dg-tool"
            title={t('ink.lasso.delete')}
            aria-label={t('ink.lasso.delete')}
            onClick={props.onDelete}
          >
            <Trash2 size={15} aria-hidden />
          </button>
        </>
      ) : tool === 'eraser' ? (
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
      ) : tool === 'pen' || tool === 'highlighter' ? (
        <>
          {tool === 'highlighter'
            ? swatches(HIGHLIGHTERS, props.highlight, highlightLabel, props.onHighlight)
            : swatches(inks, props.ink, inkLabel, props.onInk)}
          {BOARD_SIZES.map((s) => (
            <button
              key={s}
              type="button"
              className={`drawing-size${s === props.size ? ' on' : ''}`}
              title={t('editor.drawing.thickness', { size: s })}
              aria-label={t('editor.drawing.thickness', { size: s })}
              aria-pressed={s === props.size}
              onClick={() => props.onSize(s)}
            >
              <span style={{ width: s + 2, height: s + 2 }} />
            </button>
          ))}
          <button
            type="button"
            className={`icon-btn dg-tool${props.shapes ? ' on' : ''}`}
            title={t('ink.shapes.hint')}
            aria-label={t('ink.shapes.label')}
            aria-pressed={props.shapes}
            onClick={() => props.onShapes(!props.shapes)}
          >
            <Shapes size={15} aria-hidden />
          </button>
        </>
      ) : null}
      <span className="spacer" />
      {ADD.map(([shape, Icon, key]) => (
        <button
          key={shape}
          type="button"
          className="icon-btn dg-tool"
          title={t(`diagram.board.add.${key}`)}
          aria-label={t(`diagram.board.add.${key}`)}
          onClick={() => props.onAdd(shape)}
        >
          <Icon size={15} aria-hidden />
        </button>
      ))}
    </div>
  );
});
