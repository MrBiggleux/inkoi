import { mergeAttributes, Node } from '@tiptap/core';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import { Eraser, Highlighter, Pencil, PenLine, Trash2, Undo2 } from 'lucide-react';
import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { AUTO_COLOR, DRAWING_WIDTH, strokePath } from '@/features/ink/drawingSvg';
import { paintOrder, strokeHit } from '@/features/ink/strokes';
import { uid } from '@/lib/id';
import type { InkPoint, InkStroke } from '@/lib/types';
import { DRAWING_INKS } from '@/features/theme/contentColors';
import { useT } from '@/i18n';

const MIN_HEIGHT = 160;
const MAX_HEIGHT = 1600;
const COLORS = [AUTO_COLOR, ...DRAWING_INKS];

type Tool = 'pen' | 'highlighter' | 'eraser';

function DrawingView({ node, updateAttributes, deleteNode, selected, editor }: ReactNodeViewProps) {
  const t = useT();
  const strokes = (node.attrs.strokes ?? []) as InkStroke[];
  const height = Number(node.attrs.height) || 360;
  const [active, setActive] = useState(strokes.length === 0 && editor.isEditable);
  const [tool, setTool] = useState<Tool>('pen');
  const [color, setColor] = useState(AUTO_COLOR);
  const [size, setSize] = useState(6);
  const [live, setLive] = useState<InkStroke | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // Historique d'annulation : un état (et non une ref), pour que le bouton « Annuler » suive
  // (une ref ne provoque aucun rendu ; le bouton restait figé).
  const [history, setHistory] = useState<InkStroke[][]>([]);

  const point = (e: ReactPointerEvent): InkPoint => {
    const box = svg.current!.getBoundingClientRect();
    const scale = DRAWING_WIDTH / box.width;
    return {
      x: (e.clientX - box.left) * scale,
      y: (e.clientY - box.top) * scale,
      p: e.pointerType === 'pen' ? e.pressure || 0.5 : 0.5,
    };
  };

  const commit = (next: InkStroke[]) => {
    setHistory((h) => [...h.slice(-49), strokes]);
    updateAttributes({ strokes: next });
  };

  const erase = (p: InkPoint) => {
    const kept = strokes.filter((s) => !strokeHit(s, p, 14));
    if (kept.length !== strokes.length) commit(kept);
  };

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active || e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = point(e);
    if (tool === 'eraser') return erase(p);
    setLive({
      id: uid(),
      tool,
      color,
      size: tool === 'highlighter' ? size * 3 : size,
      points: [p],
    });
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active || !(e.buttons & 1)) return;
    // Points intermédiaires du stylet (plus fluide qu'un point par image).
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    if (tool === 'eraser') return erase(point(e));
    if (!live) return;
    const points = events.map((ev) =>
      point({
        clientX: ev.clientX,
        clientY: ev.clientY,
        pointerType: ev.pointerType,
        pressure: ev.pressure,
      } as ReactPointerEvent),
    );
    setLive({ ...live, points: [...live.points, ...points] });
  };

  const onUp = () => {
    if (live) commit([...strokes, live]);
    setLive(null);
  };

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((h) => h.slice(0, -1));
    updateAttributes({ strokes: previous });
  };

  const startResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const box = svg.current!.getBoundingClientRect();
    const scale = DRAWING_WIDTH / box.width;
    const startY = e.clientY;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const onPointerUp = (ev: PointerEvent) => {
      target.removeEventListener('pointerup', onPointerUp);
      const next = Math.round(
        Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height + (ev.clientY - startY) * scale)),
      );
      updateAttributes({ height: next });
    };
    target.addEventListener('pointerup', onPointerUp);
  };

  const render = (s: InkStroke) => (
    <path
      key={s.id}
      d={strokePath(s)}
      fill={s.color}
      fillOpacity={s.tool === 'highlighter' ? 0.35 : undefined}
    />
  );

  return (
    <NodeViewWrapper
      className={`drawing-block${selected ? ' is-selected' : ''}${active ? ' active' : ''}`}
      contentEditable={false}
    >
      {editor.isEditable && (
        <div className="drawing-bar">
          {active ? (
            <>
              <button
                type="button"
                className={`icon-btn small${tool === 'pen' ? ' on' : ''}`}
                title={t('editor.drawing.pen')}
                onClick={() => setTool('pen')}
              >
                <PenLine size={14} />
              </button>
              <button
                type="button"
                className={`icon-btn small${tool === 'highlighter' ? ' on' : ''}`}
                title={t('editor.drawing.highlighter')}
                onClick={() => setTool('highlighter')}
              >
                <Highlighter size={14} />
              </button>
              <button
                type="button"
                className={`icon-btn small${tool === 'eraser' ? ' on' : ''}`}
                title={t('editor.drawing.eraser')}
                onClick={() => setTool('eraser')}
              >
                <Eraser size={14} />
              </button>
              <span className="drawing-sep" />
              {COLORS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`drawing-color${c === color ? ' on' : ''}`}
                  style={{ color: c === AUTO_COLOR ? undefined : c }}
                  title={c === AUTO_COLOR ? t('editor.drawing.textColor') : c}
                  aria-label={
                    c === AUTO_COLOR
                      ? t('editor.drawing.textColor')
                      : t('editor.drawing.colorNamed', { color: c })
                  }
                  onClick={() => {
                    setColor(c);
                    if (tool === 'eraser') setTool('pen');
                  }}
                />
              ))}
              <span className="drawing-sep" />
              {[3, 6, 12].map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`drawing-size${s === size ? ' on' : ''}`}
                  title={t('editor.drawing.thickness', { size: s })}
                  onClick={() => setSize(s)}
                >
                  <span style={{ width: s + 2, height: s + 2 }} />
                </button>
              ))}
              <span className="drawing-sep" />
              <button
                type="button"
                className="icon-btn small"
                title={t('editor.drawing.undo')}
                onClick={undo}
                disabled={!history.length}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="icon-btn small"
                title={t('editor.drawing.clearAll')}
                onClick={() => strokes.length && commit([])}
              >
                <Trash2 size={14} />
              </button>
              <button type="button" className="btn small" onClick={() => setActive(false)}>
                {t('editor.actions.done')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn small ghost" onClick={() => setActive(true)}>
                <Pencil size={13} /> {t('editor.drawing.draw')}
              </button>
              <button
                type="button"
                className="icon-btn small"
                title={t('editor.drawing.deleteDrawing')}
                onClick={deleteNode}
              >
                <Trash2 size={14} />
              </button>
            </>
          )}
        </div>
      )}
      <svg
        ref={svg}
        className="drawing-surface"
        viewBox={`0 0 ${DRAWING_WIDTH} ${height}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={() => editor.isEditable && setActive(true)}
      >
        {paintOrder(strokes).map(render)}
        {live && render(live)}
      </svg>
      {!strokes.length && !live && (
        <p className="drawing-empty">
          {active ? t('editor.drawing.drawHere') : t('editor.drawing.empty')}
        </p>
      )}
      {active && (
        <div
          className="drawing-resizer"
          title={t('editor.embed.resizeHeight')}
          onPointerDown={startResize}
        />
      )}
    </NodeViewWrapper>
  );
}

/** Dessin à main levée au milieu d'un document (encre des carnets). */
export const DrawingBlock = Node.create({
  name: 'drawing',
  group: 'block',
  atom: true,
  draggable: true,

  addAttributes() {
    return {
      // Les tracés vivent dans le JSON du document, pas dans le HTML.
      strokes: { default: [], parseHTML: () => [], renderHTML: () => ({}) },
      height: { default: 360, renderHTML: (attrs) => ({ 'data-height': attrs.height }) },
    };
  },

  parseHTML() {
    return [{ tag: 'figure[data-type="drawing"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['figure', mergeAttributes(HTMLAttributes, { 'data-type': 'drawing' })];
  },

  addNodeView() {
    return ReactNodeViewRenderer(DrawingView);
  },
});
