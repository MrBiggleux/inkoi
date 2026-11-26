import {
  ChartColumn,
  Gauge,
  GanttChart,
  GitPullRequest,
  Grip,
  Hash,
  List,
  MoveDiagonal2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  StickyNote,
  Ticket,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { askConfirm } from '@/bestiaire/confirm';
import { describeError, useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import type { Page, WidgetResult } from '@/lib/types';
import { useAi } from '@/store/ai';
import { toast } from '@/store/toasts';
import { usePageSaver } from '@/store/workspace';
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
  WIDGET_TYPES,
  type DashboardContent,
  type Widget,
  type WidgetType,
} from './model';
import type { JiraSnapshot } from './jira';
import { WidgetDialog, type DraftWidget } from './WidgetDialog';
import { ChartBody, ListBody, MetricBody, TimelineBody } from './widgets';
import './dashboard.css';

// Astuce React : `lazy` attend un module dont l'export par défaut est le composant ; `.then`
// adapte un export nommé. Le widget GitHub (et son graphique) ne se charge qu'à son premier usage.
const GitHubBody = lazy(() => import('./GitHubWidget').then((m) => ({ default: m.GitHubBody })));
const GitHubWidgetDialog = lazy(() =>
  import('./GitHubWidgetDialog').then((m) => ({ default: m.GitHubWidgetDialog })),
);
const AiDashboardDialog = lazy(() =>
  import('./AiDashboardDialog').then((m) => ({ default: m.AiDashboardDialog })),
);
const JiraBody = lazy(() => import('./JiraWidget').then((m) => ({ default: m.JiraBody })));
const JiraWidgetDialog = lazy(() =>
  import('./JiraWidgetDialog').then((m) => ({ default: m.JiraWidgetDialog })),
);

const ICONS: Record<WidgetType, LucideIcon> = {
  metric: Gauge,
  chart: ChartColumn,
  list: List,
  timeline: GanttChart,
  count: Hash,
  note: StickyNote,
  github: GitPullRequest,
  jira: Ticket,
};

const KNOWN = new Set<string>(WIDGET_TYPES);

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
  // Rafraîchir relit aussi GitHub et Jira : leurs widgets suivent ce compteur.
  const [nonce, setNonce] = useState(0);
  // Dernier résultat Jira gardé dans son widget (C6.5) : relu hors ligne.
  const cacheJira = useCallback(
    (id: string, last: JiraSnapshot) =>
      commit((c) => {
        const widget = c.widgets.find((w) => w.id === id);
        return widget ? updateWidget(c, id, { view: { ...widget.view, last } }) : c;
      }),
    [commit],
  );
  const refresh = useCallback(() => {
    setNonce((n) => n + 1);
    void run();
  }, [run]);

  const [editing, setEditing] = useState<Widget | WidgetType | null>(null);
  // Proposition de l'IA (C6.4) : seulement quand un fournisseur est choisi (IA désactivée sinon).
  const aiReady = useAi((s) => !!s.config?.provider);
  const aiLoaded = useAi((s) => s.config !== undefined);
  useEffect(() => {
    if (!aiLoaded) void useAi.getState().load();
  }, [aiLoaded]);
  const [proposing, setProposing] = useState(false);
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
        {WIDGET_TYPES.map((type, i) => {
          const Icon = ICONS[type];
          return (
            <button
              key={type}
              type="button"
              className={i === 0 ? 'btn primary' : 'btn'}
              onClick={() => setEditing(type)}
            >
              <Icon size={15} aria-hidden /> {t(`dashboard.types.${type}` as MessageKey)}
            </button>
          );
        })}
        <span className="spacer" />
        {aiReady && (
          <button type="button" className="btn" onClick={() => setProposing(true)}>
            <Sparkles size={15} aria-hidden /> {t('dashboard.ai.open')}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label={t('dashboard.refresh')}
          data-tip={t('dashboard.refresh')}
          onClick={refresh}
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
          <button type="button" className="btn primary" onClick={() => setEditing('metric')}>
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
              nonce={nonce}
              onCache={cacheJira}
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
      {proposing && (
        <Suspense fallback={null}>
          <AiDashboardDialog
            onClose={() => setProposing(false)}
            onAdd={(widgets) => {
              commit((c) => widgets.reduce((next, widget) => addWidget(next, widget), c));
              announce(t('dashboard.ai.added', { count: widgets.length }));
            }}
          />
        </Suspense>
      )}
      {editing && (
        <Suspense fallback={null}>
          <EditDialog
            editing={editing}
            onClose={() => setEditing(null)}
            onSave={(widget, isNew) => {
              commit((c) => (isNew ? addWidget(c, widget) : updateWidget(c, widget.id!, widget)));
              setEditing(null);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

/** Fenêtre de réglage d'un widget : celle de son type (GitHub et Jira ont la leur). */
function EditDialog({
  editing,
  onClose,
  onSave,
}: {
  editing: Widget | WidgetType;
  onClose: () => void;
  onSave: (widget: DraftWidget, isNew: boolean) => void;
}) {
  const initial = typeof editing === 'string' ? null : editing;
  const type = typeof editing === 'string' ? editing : editing.view.type;
  if (type === 'github')
    return <GitHubWidgetDialog initial={initial} onClose={onClose} onSave={onSave} />;
  if (type === 'jira')
    return <JiraWidgetDialog initial={initial} onClose={onClose} onSave={onSave} />;
  return (
    <WidgetDialog
      initial={initial}
      kind={typeof editing === 'string' ? editing : null}
      onClose={onClose}
      onSave={onSave}
    />
  );
}

/** Un widget : en-tête (poignée, titre, actions), rendu, poignée de taille. */
const WidgetCard = memo(function WidgetCard({
  widget,
  result,
  running,
  nonce,
  onCache,
  onKeyDown,
  onEdit,
  onRemove,
  onDrag,
}: {
  widget: Widget;
  result: WidgetResult | undefined;
  running: boolean;
  nonce: number;
  onCache: (id: string, last: JiraSnapshot) => void;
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
        <WidgetBody
          widget={widget}
          result={result}
          running={running}
          nonce={nonce}
          onCache={onCache}
        />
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
  nonce,
  onCache,
}: {
  widget: Widget;
  result: WidgetResult | undefined;
  running: boolean;
  nonce: number;
  onCache: (id: string, last: JiraSnapshot) => void;
}) {
  const t = useT();
  const type = widget.view.type;
  if (type === 'note') {
    return <p className="dashboard-note">{String(widget.view.text ?? '')}</p>;
  }
  if (type === 'github') {
    return (
      <Suspense fallback={<p className="faint">{t('dashboard.computing')}</p>}>
        <GitHubBody widget={widget} nonce={nonce} />
      </Suspense>
    );
  }
  if (type === 'jira') {
    return (
      <Suspense fallback={<p className="faint">{t('dashboard.computing')}</p>}>
        <JiraBody widget={widget} nonce={nonce} onCache={onCache} />
      </Suspense>
    );
  }
  if (!KNOWN.has(type)) {
    return <p className="faint">{t('dashboard.newer')}</p>;
  }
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
  switch (type) {
    case 'chart':
      return <ChartBody widget={widget} result={result} />;
    case 'list':
      return <ListBody widget={widget} result={result} />;
    case 'timeline':
      return <TimelineBody widget={widget} result={result} />;
    default:
      // « Nombre de lignes » (C6.1) : un indicateur qui compte.
      return <MetricBody widget={widget} result={result} />;
  }
}

const ERRORS = {
  pageNotFound: 'dashboard.errors.pageNotFound',
  notDatabase: 'dashboard.errors.notDatabase',
  viewNotFound: 'dashboard.errors.viewNotFound',
  propertyNotFound: 'dashboard.errors.propertyNotFound',
  unsupportedQuery: 'dashboard.errors.unsupportedQuery',
  unknownSource: 'dashboard.errors.unknownSource',
  failed: 'dashboard.errors.failed',
} as const;
