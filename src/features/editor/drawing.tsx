import { mergeAttributes, Node } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from '@tiptap/react';
import {
  Copy,
  Eraser,
  Highlighter,
  Lasso,
  Pencil,
  PencilRuler,
  PenLine,
  Shapes,
  Trash2,
  Undo2,
  type LucideIcon,
} from 'lucide-react';
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Select } from '@/bestiaire/Select';
import { AUTO_COLOR, DRAWING_WIDTH, strokePath } from '@/features/ink/drawingSvg';
import {
  arrowNudge,
  DRAWING_INK_NAMES,
  DRAWING_PAPERS,
  heightFor,
  HIGHLIGHTER_NAMES,
  paperMarks,
  readPaper,
  type DrawingPaper,
} from '@/features/ink/drawingTools';
import { eraseArea, type EraserMode } from '@/features/ink/eraser';
import {
  copyStrokes,
  removeStrokes,
  restyleStrokes,
  selectionBounds,
  strokesInLasso,
  transformStrokes,
  IDENTITY,
  type Point,
} from '@/features/ink/lasso';
import { recognizeShape, straightenStrokes } from '@/features/ink/shapes';
import { paintOrder, strokeHit } from '@/features/ink/strokes';
import { DRAWING_INKS, HIGHLIGHTERS } from '@/features/theme/contentColors';
import { useT } from '@/i18n';
import { uid } from '@/lib/id';
import type { InkPoint, InkStroke } from '@/lib/types';
import { toast } from '@/store/toasts';

/**
 * Dessin au milieu d'un document (#143), aligné sur les carnets (#10) : stylo, surligneur, gomme
 * par tracé ou par zone, formes reconnues après un maintien, lasso (déplacer, recolorer,
 * dupliquer, redresser, supprimer, au pointeur comme au clavier) et papier (uni, lignes, carreaux, points).
 * Le stylet posé sur une zone vide du document crée un dessin et y écrit tout de suite.
 */

const MIN_HEIGHT = 160;
const MAX_HEIGHT = 1600;
/** Maintien immobile qui transforme le tracé en forme nette, comme dans les carnets (#106). */
const HOLD_MS = 550;
/** Bougé toléré pendant le maintien, en pixels à l'écran. */
const HOLD_TOLERANCE = 4;
/** Bouton « gomme » de certains stylets (bit 5 de `buttons`). */
const PEN_ERASER_BUTTON = 32;
/** Rayons de la gomme, en unités du dessin. */
const STROKE_ERASER = 14;
const AREA_ERASER = 12;
/** Décalage d'une sélection dupliquée. */
const COPY_OFFSET = 20;
const SIZES = [3, 6, 12];

type Tool = 'pen' | 'highlighter' | 'eraser' | 'lasso';

const TOOLS: [Tool, LucideIcon][] = [
  ['pen', PenLine],
  ['highlighter', Highlighter],
  ['eraser', Eraser],
  ['lasso', Lasso],
];

/** Glisser en cours : tracé, gomme, boucle du lasso ou déplacement de la sélection. */
type Gesture =
  | { kind: 'stroke'; stroke: InkStroke; anchor: Point; timer?: number }
  | { kind: 'erase' }
  | { kind: 'lasso'; points: Point[] }
  | { kind: 'move'; from: Point; dx: number; dy: number };

/**
 * Stylet posé sur une zone vide du document : le dessin créé à cet endroit reprend le pointeur
 * (`setPointerCapture`) pour que le premier tracé ne soit pas perdu.
 */
let pendingPen: { pointerId: number; x: number; y: number; pressure: number } | null = null;

function DrawingView({ node, updateAttributes, deleteNode, selected, editor }: ReactNodeViewProps) {
  const t = useT();
  const strokes = (node.attrs.strokes ?? []) as InkStroke[];
  const height = Number(node.attrs.height) || 360;
  const paper = readPaper(node.attrs.paper);
  const [active, setActive] = useState(strokes.length === 0 && editor.isEditable);
  const [tool, setTool] = useState<Tool>('pen');
  const [eraser, setEraser] = useState<EraserMode>('stroke');
  const [shapes, setShapes] = useState(true);
  const [ink, setInk] = useState(AUTO_COLOR);
  const [highlight, setHighlight] = useState(HIGHLIGHTERS[0]);
  const [size, setSize] = useState(6);
  // Astuce React : le geste en cours vit dans une ref (les évènements du pointeur arrivent plus vite
  // que les rendus), et `frame` ne sert qu'à redessiner ce qui bouge.
  const gesture = useRef<Gesture | null>(null);
  // Ce que le rendu montre du geste : une copie, posée à chaque image (le rendu ne lit pas la ref).
  const [shownGesture, setShownGesture] = useState<Gesture | null>(null);
  const redraw = () => {
    const g = gesture.current;
    setShownGesture(g && (g.kind === 'lasso' ? { ...g, points: [...g.points] } : { ...g }));
  };
  // Tracés modifiés pendant un glisser (gomme), écrits dans le document au lâcher.
  const [draft, setDraft] = useState<InkStroke[] | null>(null);
  const [selection, setSelection] = useState<ReadonlySet<string>>(new Set());
  // Ce qu'un lecteur d'écran entend après « Redresser » ; `n` change à chaque fois, pour que le
  // même résultat, redit, soit relu.
  const [straightened, setStraightened] = useState({ text: '', n: 0 });
  const svg = useRef<SVGSVGElement>(null);
  // Historique d'annulation : un état (et non une ref), pour que le bouton « Annuler » suive.
  const [history, setHistory] = useState<InkStroke[][]>([]);

  const shown = draft ?? strokes;
  const color = tool === 'highlighter' ? highlight : ink;

  const toPoint = (clientX: number, clientY: number, pressure: number, pen: boolean): InkPoint => {
    const box = svg.current!.getBoundingClientRect();
    const scale = DRAWING_WIDTH / box.width;
    return {
      x: (clientX - box.left) * scale,
      y: (clientY - box.top) * scale,
      p: pen ? pressure || 0.5 : 0.5,
    };
  };
  const point = (e: { clientX: number; clientY: number; pressure: number; pointerType: string }) =>
    toPoint(e.clientX, e.clientY, e.pressure, e.pointerType === 'pen');

  /** Écrit les tracés dans le document (une étape d'annulation) ; le bloc grandit au besoin. */
  const commit = (next: InkStroke[]) => {
    setHistory((h) => [...h.slice(-49), strokes]);
    const grown = heightFor(next, height, MAX_HEIGHT);
    updateAttributes(grown !== height ? { strokes: next, height: grown } : { strokes: next });
  };

  const stopHold = (g: Gesture | null) => {
    if (g?.kind === 'stroke' && g.timer) window.clearTimeout(g.timer);
  };

  /** Tracé tenu immobile : s'il ressemble à une forme, il devient cette forme, nette. */
  const armHold = (g: Extract<Gesture, { kind: 'stroke' }>, at: Point) => {
    stopHold(g);
    g.anchor = at;
    g.timer = shapes
      ? window.setTimeout(() => {
          if (gesture.current !== g) return;
          const shape = recognizeShape(g.stroke.points);
          if (!shape) return;
          g.stroke = { ...g.stroke, points: shape.points };
          redraw();
        }, HOLD_MS)
      : undefined;
  };

  const startStroke = (p: InkPoint) => {
    const g: Extract<Gesture, { kind: 'stroke' }> = {
      kind: 'stroke',
      stroke: {
        id: uid(),
        tool: tool === 'highlighter' ? 'highlighter' : 'pen',
        color,
        size: tool === 'highlighter' ? size * 3 : size,
        points: [p],
      },
      anchor: p,
    };
    gesture.current = g;
    armHold(g, p);
    redraw();
  };

  const eraseAt = (base: InkStroke[], p: InkPoint) =>
    eraser === 'area'
      ? eraseArea(base, p, AREA_ERASER, uid)
      : base.filter((s) => !strokeHit(s, p, STROKE_ERASER));

  const bounds = selection.size ? selectionBounds(shown, selection) : null;
  const inBounds = (p: Point) =>
    !!bounds &&
    p.x >= bounds.x - 8 &&
    p.x <= bounds.x + bounds.width + 8 &&
    p.y >= bounds.y - 8 &&
    p.y <= bounds.y + bounds.height + 8;

  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!active || (e.button !== 0 && e.button !== 5)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    svg.current?.focus({ preventScroll: true });
    const p = point(e);
    if (tool === 'eraser' || (e.buttons & PEN_ERASER_BUTTON) !== 0) {
      gesture.current = { kind: 'erase' };
      setDraft(eraseAt(strokes, p));
      return;
    }
    if (tool === 'lasso') {
      if (inBounds(p)) gesture.current = { kind: 'move', from: p, dx: 0, dy: 0 };
      else {
        setSelection(new Set());
        gesture.current = { kind: 'lasso', points: [p] };
      }
      redraw();
      return;
    }
    startStroke(p);
  };

  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    const g = gesture.current;
    if (!active || !g || !(e.buttons & (1 | PEN_ERASER_BUTTON))) return;
    // Points intermédiaires du stylet (plus fluide qu'un point par image).
    const events = e.nativeEvent.getCoalescedEvents?.() ?? [e.nativeEvent];
    const points = events.map(point);
    const last = points.at(-1) ?? point(e);
    switch (g.kind) {
      case 'erase':
        setDraft((d) => points.reduce(eraseAt, d ?? strokes));
        return;
      case 'lasso':
        g.points.push(...points);
        break;
      case 'move':
        g.dx = last.x - g.from.x;
        g.dy = last.y - g.from.y;
        break;
      case 'stroke': {
        g.stroke = { ...g.stroke, points: [...g.stroke.points, ...points] };
        const scale = svg.current!.getBoundingClientRect().width / DRAWING_WIDTH;
        if (Math.hypot(last.x - g.anchor.x, last.y - g.anchor.y) * scale > HOLD_TOLERANCE)
          armHold(g, last);
        break;
      }
    }
    redraw();
  };

  const onUp = () => {
    const g = gesture.current;
    gesture.current = null;
    stopHold(g);
    if (!g) return;
    switch (g.kind) {
      case 'stroke':
        commit([...strokes, g.stroke]);
        break;
      case 'erase':
        if (draft && (draft.length !== strokes.length || draft.some((s, i) => s !== strokes[i])))
          commit(draft);
        setDraft(null);
        break;
      case 'lasso':
        setSelection(new Set(strokesInLasso(strokes, g.points)));
        break;
      case 'move':
        if (g.dx || g.dy)
          commit(transformStrokes(strokes, selection, { ...IDENTITY, dx: g.dx, dy: g.dy }));
        break;
    }
    redraw();
  };

  // Dessin créé par le stylet posé sur une zone vide : il reprend ce pointeur et commence le tracé.
  useEffect(() => {
    const pen = pendingPen;
    if (!pen || !svg.current || strokes.length) return;
    pendingPen = null;
    try {
      svg.current.setPointerCapture(pen.pointerId);
    } catch {
      // Stylet déjà levé : le dessin attend le prochain tracé.
      return;
    }
    const frame = requestAnimationFrame(() =>
      startStroke(toPoint(pen.x, pen.y, pen.pressure, true)),
    );
    return () => cancelAnimationFrame(frame);
    // Une seule fois, au montage du dessin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Un bloc qui se démonte en plein maintien ne laisse pas de minuterie derrière lui.
  useEffect(() => {
    const current = gesture;
    return () => stopHold(current.current);
  }, []);

  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    setHistory((h) => h.slice(0, -1));
    setSelection(new Set());
    updateAttributes({ strokes: previous });
  };

  const removeSelection = () => {
    commit(removeStrokes(strokes, selection));
    setSelection(new Set());
  };
  const duplicateSelection = () => {
    const copies = copyStrokes(strokes, selection, { x: COPY_OFFSET, y: COPY_OFFSET }, uid);
    commit([...strokes, ...copies]);
    setSelection(new Set(copies.map((s) => s.id)));
  };
  // « Redresser » (#702) : une seule entrée d'historique ; rien de reconnu, rien d'écrit.
  const straightenSelection = () => {
    const result = straightenStrokes(strokes, selection);
    if (result) commit(result.strokes);
    else toast(t('ink.lasso.straightenNone'), 'info');
    const text = result ? t('ink.lasso.straightened', { count: result.count }) : '';
    setStraightened((last) => ({ text, n: last.n + 1 }));
  };
  const recolorSelection = (c: string, kind: 'ink' | 'highlight') =>
    commit(restyleStrokes(strokes, selection, kind === 'ink' ? { color: c } : { highlight: c }));

  const onKeyDown = (e: ReactKeyboardEvent<SVGSVGElement>) => {
    if (!selection.size) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      removeSelection();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSelection(new Set());
    } else {
      const nudge = arrowNudge(e.key, e.shiftKey);
      if (!nudge) return;
      e.preventDefault();
      commit(transformStrokes(strokes, selection, { ...IDENTITY, ...nudge }));
    }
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

  const g = shownGesture;
  const moving = g?.kind === 'move' && (g.dx || g.dy) ? g : null;
  const visible = moving
    ? transformStrokes(shown, selection, { ...IDENTITY, dx: moving.dx, dy: moving.dy })
    : shown;
  const live = g?.kind === 'stroke' ? g.stroke : null;
  const box =
    bounds && moving ? { ...bounds, x: bounds.x + moving.dx, y: bounds.y + moving.dy } : bounds;
  const marks = paperMarks(paper, height);

  const render = (s: InkStroke) => (
    <path
      key={s.id}
      d={strokePath(s)}
      fill={s.color}
      fillOpacity={s.tool === 'highlighter' ? 0.35 : undefined}
    />
  );

  const inkLabel = (c: string) => {
    if (c === AUTO_COLOR) return t('editor.drawing.textColor');
    const name = DRAWING_INK_NAMES[DRAWING_INKS.indexOf(c)];
    return name ? t('ink.color', { name: t(`ink.inks.${name}`) }) : c;
  };
  const highlightLabel = (c: string) => {
    const name = HIGHLIGHTER_NAMES[HIGHLIGHTERS.indexOf(c)];
    return name ? t('ink.highlightColor', { name: t(`ink.highlights.${name}`) }) : c;
  };

  const papers = DRAWING_PAPERS.map((id) => ({ value: id, label: t(`ink.papers.${id}.label`) }));
  const inks = [AUTO_COLOR, ...DRAWING_INKS];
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

  return (
    <NodeViewWrapper
      className={`drawing-block${selected ? ' is-selected' : ''}${active ? ' active' : ''}`}
      contentEditable={false}
    >
      {editor.isEditable && (
        <div className="drawing-bar" role="toolbar" aria-label={t('editor.drawing.toolbar')}>
          {active ? (
            <>
              {TOOLS.map(([id, Icon]) => (
                <button
                  key={id}
                  type="button"
                  className={`icon-btn small${tool === id ? ' on' : ''}`}
                  title={id === 'lasso' ? t('ink.tools.lasso') : t(`editor.drawing.${id}`)}
                  aria-label={id === 'lasso' ? t('ink.tools.lasso') : t(`editor.drawing.${id}`)}
                  aria-pressed={tool === id}
                  onClick={() => {
                    setTool(id);
                    if (id !== 'lasso') setSelection(new Set());
                  }}
                >
                  <Icon size={14} />
                </button>
              ))}
              <span className="drawing-sep" />
              {selection.size > 0 ? (
                <>
                  <span className="drawing-count" aria-live="polite">
                    {t('ink.lasso.selection', { count: selection.size })}
                  </span>
                  {swatches(inks, null, inkLabel, (c) => recolorSelection(c, 'ink'))}
                  <button
                    type="button"
                    className="icon-btn small"
                    title={t('ink.lasso.duplicate')}
                    aria-label={t('ink.lasso.duplicate')}
                    onClick={duplicateSelection}
                  >
                    <Copy size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn small"
                    title={t('ink.lasso.straightenHint')}
                    aria-label={t('ink.lasso.straighten')}
                    onClick={straightenSelection}
                  >
                    <PencilRuler size={14} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn small"
                    title={t('ink.lasso.delete')}
                    aria-label={t('ink.lasso.delete')}
                    onClick={removeSelection}
                  >
                    <Trash2 size={14} />
                  </button>
                  <span className="sr-only" aria-live="polite">
                    <span key={straightened.n}>{straightened.text}</span>
                  </span>
                </>
              ) : tool === 'eraser' ? (
                <div className="segmented" role="group" aria-label={t('ink.eraser.mode')}>
                  {(['stroke', 'area'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className={eraser === mode ? 'active' : ''}
                      aria-pressed={eraser === mode}
                      title={t(`ink.eraser.${mode}Hint`)}
                      onClick={() => setEraser(mode)}
                    >
                      {t(`ink.eraser.${mode}`)}
                    </button>
                  ))}
                </div>
              ) : tool === 'lasso' ? null : (
                <>
                  {tool === 'highlighter'
                    ? swatches(HIGHLIGHTERS, highlight, highlightLabel, setHighlight)
                    : swatches(inks, ink, inkLabel, setInk)}
                  <span className="drawing-sep" />
                  {SIZES.map((s) => (
                    <button
                      key={s}
                      type="button"
                      className={`drawing-size${s === size ? ' on' : ''}`}
                      title={t('editor.drawing.thickness', { size: s })}
                      aria-label={t('editor.drawing.thickness', { size: s })}
                      aria-pressed={s === size}
                      onClick={() => setSize(s)}
                    >
                      <span style={{ width: s + 2, height: s + 2 }} />
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`icon-btn small${shapes ? ' on' : ''}`}
                    title={t('ink.shapes.hint')}
                    aria-label={t('ink.shapes.label')}
                    aria-pressed={shapes}
                    onClick={() => setShapes((v) => !v)}
                  >
                    <Shapes size={14} />
                  </button>
                </>
              )}
              <span className="drawing-sep" />
              <Select<DrawingPaper>
                className="small"
                value={paper}
                options={papers}
                aria-label={t('editor.drawing.paper')}
                onChange={(next) => updateAttributes({ paper: next })}
              />
              <button
                type="button"
                className="icon-btn small"
                title={t('editor.drawing.undo')}
                aria-label={t('editor.drawing.undo')}
                onClick={undo}
                disabled={!history.length}
              >
                <Undo2 size={14} />
              </button>
              <button
                type="button"
                className="icon-btn small"
                title={t('editor.drawing.clearAll')}
                aria-label={t('editor.drawing.clearAll')}
                onClick={() => {
                  if (!strokes.length) return;
                  setSelection(new Set());
                  commit([]);
                }}
              >
                <Trash2 size={14} />
              </button>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setActive(false);
                  setSelection(new Set());
                }}
              >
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
                aria-label={t('editor.drawing.deleteDrawing')}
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
        className={`drawing-surface tool-${tool}`}
        viewBox={`0 0 ${DRAWING_WIDTH} ${height}`}
        // Taille propre en plus du viewBox : la zone garde sa hauteur même si le navigateur ne
        // la déduit pas du viewBox (dessin déposé depuis le panneau Insérer sous WebView2).
        width={DRAWING_WIDTH}
        height={height}
        style={{ aspectRatio: `${DRAWING_WIDTH} / ${height}` }}
        role="img"
        aria-label={
          selection.size
            ? `${t('editor.drawing.surface')}. ${t('editor.drawing.selectionKeys')}`
            : t('editor.drawing.surface')
        }
        tabIndex={active ? 0 : -1}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKeyDown}
        onDoubleClick={() => editor.isEditable && setActive(true)}
      >
        {(marks.lines.length > 0 || marks.dots.length > 0) && (
          <g className="drawing-paper" aria-hidden>
            {marks.lines.length > 0 && (
              <path d={marks.lines.map(([a, b, c, d]) => `M${a} ${b}L${c} ${d}`).join('')} />
            )}
            {marks.dots.map(([x, y]) => (
              <circle key={`${x}-${y}`} cx={x} cy={y} r={2} />
            ))}
          </g>
        )}
        {paintOrder(visible).map(render)}
        {live && render(live)}
        {box && (
          <rect
            className="drawing-selection"
            x={box.x - 6}
            y={box.y - 6}
            width={box.width + 12}
            height={box.height + 12}
            rx={6}
          />
        )}
        {g?.kind === 'lasso' && g.points.length > 1 && (
          <polyline
            className="drawing-lasso"
            points={g.points.map((p) => `${p.x},${p.y}`).join(' ')}
          />
        )}
      </svg>
      {!shown.length && !live && (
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

/**
 * Stylet posé dans le document hors d'un texte (sous le dernier bloc, ou sur un paragraphe vide) :
 * un dessin y est créé, qui reprend le tracé. La souris et le doigt ne sont pas concernés.
 */
function insertOnPen(view: EditorView, event: PointerEvent): boolean {
  if (event.pointerType !== 'pen' || !view.editable || event.button !== 0) return false;
  const target = event.target as HTMLElement | null;
  if (target?.closest('.drawing-block, [data-node-view-wrapper]')) return false;
  const { state } = view;
  const type = state.schema.nodes.drawing;
  if (!type) return false;
  const last = view.dom.lastElementChild?.getBoundingClientRect();
  let from: number;
  let to: number;
  if (last && event.clientY > last.bottom) {
    from = to = state.doc.content.size;
  } else {
    const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
    if (!at) return false;
    const $pos = state.doc.resolve(at.pos);
    const block = $pos.parent;
    // Seul un paragraphe vide devient un dessin, là où le schéma l'accepte à sa place (la page,
    // un encadré, un bloc dépliant, une colonne… ; pas la première ligne d'un élément de liste) :
    // écrire au stylet sur du texte reste une sélection. Une cellule vide de tableau reste une
    // cellule : le stylet y pose le curseur.
    if (block.type.name !== 'paragraph' || block.content.size > 0 || $pos.depth < 1) return false;
    const holder = $pos.node($pos.depth - 1);
    const index = $pos.index($pos.depth - 1);
    if (holder.type.spec.tableRole || !holder.canReplaceWith(index, index + 1, type)) return false;
    from = $pos.before();
    to = $pos.after();
  }
  event.preventDefault();
  pendingPen = {
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    pressure: event.pressure,
  };
  view.dispatch(state.tr.replaceWith(from, to, type.create()).scrollIntoView());
  return true;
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
      paper: {
        default: 'blank',
        parseHTML: (el) => readPaper(el.getAttribute('data-paper')),
        renderHTML: (attrs) => (attrs.paper === 'blank' ? {} : { 'data-paper': attrs.paper }),
      },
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

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('drawingPen'),
        props: { handleDOMEvents: { pointerdown: insertOnPen } },
      }),
    ];
  },
});
