import {
  Grip,
  Hash,
  MoveDiagonal2,
  Pencil,
  Plus,
  RefreshCw,
  StickyNote,
  Trash2,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import { describeError, useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page, PageSummary, WidgetResult } from '@/lib/types';
import { toast } from '@/store/toasts';
import { usePageSaver, useWorkspace } from '@/store/workspace';
import {
  addWidget,
  cellAt,
  moveWidget,
  placeWidget,
  queriesKey,
  readDashboard,
  readingOrder,
  removeWidget,
  resizeWidget,
  updateWidget,
  type DashboardContent,
  type Widget,
  type WidgetQuery,
} from './model';
import './dashboard.css';

type Commit = (update: (content: DashboardContent) => DashboardContent) => void;

/** Page Tableau de bord (C6.1) : widgets sur une grille, chiffres calculés par le cœur. */
export function DashboardView({ page }: { page: Page }) {
  const initial = useMemo(() => readDashboard(page.content), [page.content]);
  const save = usePageSaver<DashboardContent>(page, 400);
  return <Board initial={initial} onSave={save} />;
}

/** Glisser en cours : widget, mode et case visée (aperçu avant de lâcher). */
interface Drag {
  id: string;
  mode: 'move' | 'resize';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Écart entre le pointeur et le coin du widget, en cases (déplacement). */
  dx: number;
  dy: number;
}

function Board({
  initial,
  onSave,
}: {
  initial: DashboardContent;
  onSave: (content: DashboardContent) => void;
}) {
  const t = useT();
  const [content, setContent] = useState(initial);
  const current = useRef(initial);
  // Astuce React : `commit` lit la dernière version dans une ref et garde la même identité ; les
  // widgets en `memo` qui la reçoivent ne se redessinent pas quand un autre bouge.
  const commit = useCallback<Commit>(
    (update) => {
      const next = update(current.current);
      if (next === current.current) return;
      current.current = next;
      setContent(next);
      onSave(next);
    },
    [onSave],
  );

  // Résultats : recalculés seulement quand une requête change (pas quand un widget bouge).
  const key = queriesKey(content);
  const [results, setResults] = useState<Map<string, WidgetResult>>(new Map());
  const [running, setRunning] = useState(false);
  const run = useCallback(async () => {
    const widgets = current.current.widgets
      .filter((w) => w.query)
      .map((w) => ({ id: w.id, query: w.query }));
    if (!widgets.length) {
      setResults(new Map());
      return;
    }
    setRunning(true);
    try {
      const list = await backend.dashboardRun(widgets);
      setResults(new Map(list.map((r) => [r.id, r])));
    } catch (error) {
      toast(describeError(error), 'error');
    } finally {
      setRunning(false);
    }
  }, []);
  useEffect(() => {
    void run();
  }, [key, run]);

  const [editing, setEditing] = useState<Widget | 'count' | 'note' | null>(null);
  const [live, setLive] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  const ordered = useMemo(() => readingOrder(content.widgets), [content.widgets]);

  const announce = useCallback(
    (id: string) => {
      const w = current.current.widgets.find((x) => x.id === id);
      if (w) setLive(t('dashboard.position', { x: w.x + 1, y: w.y + 1, w: w.w, h: w.h }));
    },
    [t],
  );

  const remove = useCallback(
    async (widget: Widget) => {
      const title = widget.title || t('dashboard.untitled');
      if (
        !(await askConfirm({
          title: t('dashboard.removeTitle', { title }),
          message: t('dashboard.removeMessage'),
          confirmLabel: t('dashboard.remove'),
          danger: true,
        }))
      )
        return;
      commit((c) => removeWidget(c, widget.id));
    },
    [commit, t],
  );

  /* Glisser à la souris, au doigt ou au stylet : la grille donne la case sous le pointeur. */
  const metrics = () => {
    const el = grid.current!;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return {
      rect,
      row: parseFloat(style.gridAutoRows) || 96,
      gap: parseFloat(style.columnGap) || 12,
    };
  };
  const startDrag = useCallback((event: ReactPointerEvent, widget: Widget, mode: Drag['mode']) => {
    if (event.button !== 0 || !grid.current) return;
    event.preventDefault();
    const { rect, row, gap } = metrics();
    const cell = cellAt({ x: event.clientX, y: event.clientY }, rect, row, gap);
    const target = event.currentTarget as HTMLElement;
    target.setPointerCapture(event.pointerId);
    setDrag({
      id: widget.id,
      mode,
      x: widget.x,
      y: widget.y,
      w: widget.w,
      h: widget.h,
      dx: cell.x - widget.x,
      dy: cell.y - widget.y,
    });
  }, []);
  const onPointerMove = (event: ReactPointerEvent) => {
    if (!drag || !grid.current) return;
    const { rect, row, gap } = metrics();
    const cell = cellAt({ x: event.clientX, y: event.clientY }, rect, row, gap);
    setDrag((d) =>
      !d
        ? d
        : d.mode === 'move'
          ? { ...d, x: Math.max(0, cell.x - d.dx), y: Math.max(0, cell.y - d.dy) }
          : { ...d, w: cell.x - d.x + 1, h: cell.y - d.y + 1 },
    );
  };
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    commit((c) =>
      d.mode === 'move'
        ? placeWidget(c, d.id, { x: d.x, y: d.y })
        : resizeWidget(c, d.id, { w: d.w, h: d.h }),
    );
  };

  /* Clavier, sur le widget sélectionné : flèches, Maj + flèches, Entrée, Suppr. */
  const onKeyDown = useCallback(
    (event: KeyboardEvent, widget: Widget) => {
      if (event.target !== event.currentTarget) return;
      const step: Record<string, [number, number]> = {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      };
      const delta = step[event.key];
      if (delta) {
        event.preventDefault();
        commit((c) =>
          event.shiftKey
            ? resizeWidget(c, widget.id, { w: widget.w + delta[0], h: widget.h + delta[1] })
            : moveWidget(c, widget.id, delta[0], delta[1]),
        );
        announce(widget.id);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        setEditing(widget);
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        void remove(widget);
      }
    },
    [announce, commit, remove],
  );

  return (
    <div className="dashboard" aria-label={t('dashboard.label')}>
      <div className="dashboard-toolbar" role="toolbar" aria-label={t('dashboard.label')}>
        <button type="button" className="btn primary" onClick={() => setEditing('count')}>
          <Hash size={15} aria-hidden /> {t('dashboard.types.count')}
        </button>
        <button type="button" className="btn" onClick={() => setEditing('note')}>
          <StickyNote size={15} aria-hidden /> {t('dashboard.types.note')}
        </button>
        <span className="spacer" />
        <button
          type="button"
          className="icon-btn"
          aria-label={t('dashboard.refresh')}
          data-tip={t('dashboard.refresh')}
          onClick={() => void run()}
          disabled={running}
        >
          <RefreshCw size={16} aria-hidden className={running ? 'spinning' : undefined} />
        </button>
      </div>
      <p className="hint dashboard-hint">{t('dashboard.keyboardHint')}</p>
      {content.widgets.length === 0 ? (
        <div className="dashboard-empty">
          <strong>{t('dashboard.empty.title')}</strong>
          <p className="hint">{t('dashboard.empty.hint')}</p>
          <button type="button" className="btn primary" onClick={() => setEditing('count')}>
            <Plus size={15} aria-hidden /> {t('dashboard.add')}
          </button>
        </div>
      ) : (
        <div
          ref={grid}
          className={`dashboard-grid${drag ? ' dragging' : ''}`}
          onPointerMove={onPointerMove}
          onPointerUp={endDrag}
          onPointerCancel={() => setDrag(null)}
        >
          {ordered.map((widget) => (
            <WidgetCard
              key={widget.id}
              widget={widget}
              result={results.get(widget.id)}
              running={running}
              onKeyDown={onKeyDown}
              onEdit={setEditing}
              onRemove={remove}
              onDrag={startDrag}
            />
          ))}
          {drag && (
            <div
              className="dashboard-ghost"
              aria-hidden
              style={{
                gridColumn: `${drag.x + 1} / span ${Math.max(1, drag.w)}`,
                gridRow: `${drag.y + 1} / span ${Math.max(1, drag.h)}`,
              }}
            />
          )}
        </div>
      )}
      <div className="sr-only" role="status" aria-live="polite">
        {live}
      </div>
      {editing && (
        <WidgetDialog
          initial={typeof editing === 'string' ? null : editing}
          kind={typeof editing === 'string' ? editing : null}
          onClose={() => setEditing(null)}
          onSave={(widget, isNew) => {
            commit((c) => (isNew ? addWidget(c, widget) : updateWidget(c, widget.id!, widget)));
            setEditing(null);
          }}
        />
      )}
    </div>
  );
}

/** Un widget : en-tête (poignée, titre, actions), rendu, poignée de taille. */
const WidgetCard = memo(function WidgetCard({
  widget,
  result,
  running,
  onKeyDown,
  onEdit,
  onRemove,
  onDrag,
}: {
  widget: Widget;
  result: WidgetResult | undefined;
  running: boolean;
  onKeyDown: (event: KeyboardEvent, widget: Widget) => void;
  onEdit: (widget: Widget) => void;
  onRemove: (widget: Widget) => void;
  onDrag: (event: ReactPointerEvent, widget: Widget, mode: Drag['mode']) => void;
}) {
  const t = useT();
  const title = widget.title || t('dashboard.untitled');
  return (
    <section
      className={`dashboard-widget view-${widget.view.type}`}
      style={{
        gridColumn: `${widget.x + 1} / span ${widget.w}`,
        gridRow: `${widget.y + 1} / span ${widget.h}`,
      }}
      tabIndex={0}
      aria-label={t('dashboard.widget', { title })}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Shift+ArrowLeft Shift+ArrowRight Shift+ArrowUp Shift+ArrowDown Enter Delete"
      onKeyDown={(e) => onKeyDown(e, widget)}
      onDoubleClick={() => onEdit(widget)}
    >
      <header className="dashboard-widget-head">
        <span
          className="dashboard-handle"
          role="presentation"
          data-tip={t('dashboard.move')}
          onPointerDown={(e) => onDrag(e, widget, 'move')}
        >
          <Grip size={14} aria-hidden />
        </span>
        <h3 className="dashboard-widget-title">{title}</h3>
        <button
          type="button"
          className="icon-btn"
          tabIndex={-1}
          aria-label={t('dashboard.edit')}
          data-tip={t('dashboard.edit')}
          onClick={() => onEdit(widget)}
        >
          <Pencil size={14} aria-hidden />
        </button>
        <button
          type="button"
          className="icon-btn"
          tabIndex={-1}
          aria-label={t('dashboard.remove')}
          data-tip={t('dashboard.remove')}
          onClick={() => onRemove(widget)}
        >
          <Trash2 size={14} aria-hidden />
        </button>
      </header>
      <div className="dashboard-widget-body">
        <WidgetBody widget={widget} result={result} running={running} />
      </div>
      <span
        className="dashboard-resize"
        role="presentation"
        data-tip={t('dashboard.resize')}
        onPointerDown={(e) => onDrag(e, widget, 'resize')}
      >
        <MoveDiagonal2 size={13} aria-hidden />
      </span>
    </section>
  );
});

function WidgetBody({
  widget,
  result,
  running,
}: {
  widget: Widget;
  result: WidgetResult | undefined;
  running: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const pages = useWorkspace((s) => s.pages);
  if (widget.view.type === 'note') {
    return <p className="dashboard-note">{String(widget.view.text ?? '')}</p>;
  }
  if (widget.view.type !== 'count') {
    return <p className="faint">{t('dashboard.newer')}</p>;
  }
  const base = widget.query ? pages.find((p) => p.id === widget.query!.pageId) : undefined;
  if (!result) {
    return <p className="faint">{running ? t('dashboard.computing') : '—'}</p>;
  }
  if (result.error) {
    const code = result.error as keyof typeof ERRORS;
    return (
      <p className="dashboard-error" role="note">
        {t(ERRORS[code] ?? ERRORS.failed)}
      </p>
    );
  }
  const count = result.count ?? 0;
  const format = new Intl.NumberFormat(locale);
  return (
    <div className="dashboard-count">
      <span className="dashboard-number">{format.format(count)}</span>
      <span className="dashboard-unit">{t('dashboard.rows', { count })}</span>
      {result.total !== undefined && (
        <span className="faint dashboard-total">
          {t('dashboard.outOf', { count: result.total })}
        </span>
      )}
      {base && (
        <button
          type="button"
          className="link-btn dashboard-base"
          onClick={() => useWorkspace.getState().open(base.id)}
        >
          {t('dashboard.openBase', { title: base.title || t('common.untitled') })}
        </button>
      )}
    </div>
  );
}

const ERRORS = {
  pageNotFound: 'dashboard.errors.pageNotFound',
  notDatabase: 'dashboard.errors.notDatabase',
  viewNotFound: 'dashboard.errors.viewNotFound',
  unsupportedQuery: 'dashboard.errors.unsupportedQuery',
  unknownSource: 'dashboard.errors.unknownSource',
  failed: 'dashboard.errors.failed',
} as const;

/** Vues d'une base, pour le choix de la vue (ses filtres). */
function useViews(pageId: string): { id: string; name: string }[] {
  const [views, setViews] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    void backend
      .getPage(pageId)
      .then((page) => {
        const list = (page.content as { views?: { id?: unknown; name?: unknown }[] } | null)?.views;
        if (alive)
          setViews(
            (Array.isArray(list) ? list : [])
              .filter((v) => typeof v.id === 'string')
              .map((v) => ({ id: v.id as string, name: String(v.name ?? '') })),
          );
      })
      .catch(() => alive && setViews([]));
    return () => {
      alive = false;
    };
  }, [pageId]);
  return pageId ? views : [];
}

/** Ajout ou modification d'un widget : titre, base et vue, ou texte d'une note. */
function WidgetDialog({
  initial,
  kind,
  onClose,
  onSave,
}: {
  initial: Widget | null;
  kind: 'count' | 'note' | null;
  onClose: () => void;
  onSave: (
    widget: Omit<Widget, 'x' | 'y'> & { id?: string; x?: number; y?: number },
    isNew: boolean,
  ) => void;
}) {
  const t = useT();
  const type = initial?.view.type ?? kind ?? 'count';
  const [title, setTitle] = useState(initial?.title ?? '');
  const [text, setText] = useState(
    initial?.view.type === 'note' ? String(initial.view.text ?? '') : '',
  );
  const [baseId, setBaseId] = useState(initial?.query?.pageId ?? '');
  const [viewId, setViewId] = useState(initial?.query?.viewId ?? '');
  const pages = useWorkspace((s) => s.pages);
  const bases = useMemo(() => pages.filter((p: PageSummary) => p.kind === 'database'), [pages]);
  const views = useViews(baseId);
  const valid = type === 'note' ? text.trim() !== '' || title.trim() !== '' : baseId !== '';

  const submit = () => {
    if (!valid) return;
    const query: WidgetQuery | null =
      type === 'count'
        ? {
            // Même base : ses filtres propres et champs inconnus sont gardés ; autre base : rien.
            ...(initial?.query?.pageId === baseId ? initial.query : {}),
            source: 'database',
            pageId: baseId,
            viewId: viewId || null,
          }
        : null;
    onSave(
      {
        ...(initial ?? {}),
        id: initial?.id,
        title: title.trim(),
        w: initial?.w ?? (type === 'note' ? 4 : 3),
        h: initial?.h ?? 2,
        view:
          type === 'note' ? { ...(initial?.view ?? {}), type: 'note', text } : { type: 'count' },
        query,
      },
      !initial,
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={initial ? t('dashboard.editor.editTitle') : t('dashboard.editor.addTitle')}
      closeLabel={t('common.close')}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            {t('common.kit.cancel')}
          </button>
          <button type="button" className="btn primary" disabled={!valid} onClick={submit}>
            {t('dashboard.editor.save')}
          </button>
        </>
      }
    >
      <form
        className="modal-body dashboard-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="field full">
          <span>{t('dashboard.editor.name')}</span>
          <input
            className="input"
            value={title}
            placeholder={t('dashboard.editor.namePlaceholder')}
            onChange={(e) => setTitle(e.target.value)}
            data-autofocus
          />
        </label>
        {type === 'count' &&
          (bases.length === 0 ? (
            <p className="hint">{t('dashboard.editor.noBase')}</p>
          ) : (
            <>
              <label className="field full">
                <span>{t('dashboard.editor.base')}</span>
                <Select
                  className="setting-select wide"
                  aria-label={t('dashboard.editor.base')}
                  value={baseId}
                  placeholder={t('dashboard.editor.chooseBase')}
                  options={bases.map((b) => ({
                    value: b.id,
                    label: b.title || t('common.untitled'),
                  }))}
                  onChange={(id) => {
                    setBaseId(id);
                    setViewId('');
                  }}
                />
              </label>
              {baseId && (
                <label className="field full">
                  <span>{t('dashboard.editor.view')}</span>
                  <Select
                    className="setting-select wide"
                    aria-label={t('dashboard.editor.view')}
                    value={viewId ?? ''}
                    options={[
                      { value: '', label: t('dashboard.editor.allRows') },
                      ...views.map((v) => ({ value: v.id, label: v.name || v.id })),
                    ]}
                    onChange={setViewId}
                  />
                </label>
              )}
              {!!initial?.query?.filters?.length && baseId === initial.query.pageId && (
                <p className="hint">
                  {t('dashboard.editor.ownFilters', { count: initial.query.filters.length })}
                </p>
              )}
            </>
          ))}
        {type === 'note' && (
          <label className="field full">
            <span>{t('dashboard.editor.text')}</span>
            <textarea
              className="input"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          </label>
        )}
      </form>
    </Modal>
  );
}
