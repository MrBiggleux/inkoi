/**
 * Ajout ou modification d'un widget (C6.1, C6.2) : titre, base et vue, puis selon le type le
 * calcul (indicateur), le regroupement et la forme (graphique), le tri et les colonnes (liste) ou
 * la date (frise). Les champs inconnus d'une version plus récente sont gardés.
 */
import { useEffect, useMemo, useState } from 'react';
import { Modal } from '@/bestiaire/Modal';
import { Select } from '@/bestiaire/Select';
import type { Property } from '@/features/database/model';
import { useT, type MessageKey } from '@/i18n';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import {
  AGGREGATE_OPS,
  BUCKETS,
  CHART_KINDS,
  type AggregateOp,
  type Bucket,
  type ChartKind,
  type Widget,
  type WidgetQuery,
  type WidgetType,
} from './model';

/** Propriétés calculées par l'interface : le cœur ne sait ni les agréger ni les regrouper. */
const COMPUTED = new Set(['formula', 'relation', 'rollup']);
const MAX_LIMIT = 200;

/** Taille d'un widget neuf, selon son type (colonnes × lignes de la grille). */
const SIZES: Record<WidgetType, [number, number]> = {
  metric: [3, 2],
  chart: [6, 3],
  list: [6, 3],
  timeline: [4, 4],
  count: [3, 2],
  note: [4, 2],
  // Widgets GitHub et Jira : leur propre fenêtre (GitHubWidgetDialog, JiraWidgetDialog).
  github: [4, 3],
  jira: [5, 3],
};

interface BaseInfo {
  views: { id: string; name: string }[];
  properties: Property[];
}

/** Vues et propriétés d'une base, pour les choix de la fenêtre. */
function useBase(pageId: string): BaseInfo {
  const [info, setInfo] = useState<BaseInfo>({ views: [], properties: [] });
  useEffect(() => {
    if (!pageId) return;
    let alive = true;
    void backend
      .getPage(pageId)
      .then((page) => {
        const content = (page.content ?? {}) as {
          views?: { id?: unknown; name?: unknown }[];
          properties?: Property[];
        };
        if (!alive) return;
        setInfo({
          views: (Array.isArray(content.views) ? content.views : [])
            .filter((v) => typeof v.id === 'string')
            .map((v) => ({ id: v.id as string, name: String(v.name ?? '') })),
          properties: Array.isArray(content.properties) ? content.properties : [],
        });
      })
      .catch(() => alive && setInfo({ views: [], properties: [] }));
    return () => {
      alive = false;
    };
  }, [pageId]);
  return pageId ? info : { views: [], properties: [] };
}

export type DraftWidget = Omit<Widget, 'x' | 'y'> & { id?: string; x?: number; y?: number };

export function WidgetDialog({
  initial,
  kind,
  onClose,
  onSave,
}: {
  initial: Widget | null;
  kind: WidgetType | null;
  onClose: () => void;
  onSave: (widget: DraftWidget, isNew: boolean) => void;
}) {
  const t = useT();
  const type = (initial?.view.type ?? kind ?? 'count') as WidgetType;
  const query = initial?.query ?? null;
  const view = (initial?.view ?? {}) as { chart?: ChartKind; propertyId?: string; text?: string };

  const [title, setTitle] = useState(initial?.title ?? '');
  const [text, setText] = useState(type === 'note' ? String(view.text ?? '') : '');
  const [baseId, setBaseId] = useState(query?.pageId ?? '');
  const [viewId, setViewId] = useState(query?.viewId ?? '');
  const [op, setOp] = useState<AggregateOp>(query?.aggregate?.op ?? 'count');
  const [numberId, setNumberId] = useState(query?.aggregate?.propertyId ?? '');
  const [groupId, setGroupId] = useState(query?.groupBy?.propertyId ?? '');
  const [bucket, setBucket] = useState<Bucket>(query?.groupBy?.bucket ?? 'month');
  const [chart, setChart] = useState<ChartKind>(view.chart ?? 'bar');
  const [sortId, setSortId] = useState(query?.sorts?.[0]?.propertyId ?? '');
  const [direction, setDirection] = useState(query?.sorts?.[0]?.direction ?? 'asc');
  const [columns, setColumns] = useState<string[] | null>(query?.rows?.propertyIds ?? null);
  const [limit, setLimit] = useState(query?.rows?.limit ?? (type === 'timeline' ? 20 : 8));
  const [dateId, setDateId] = useState(view.propertyId ?? '');

  const pages = useWorkspace((s) => s.pages);
  const bases = useMemo(() => pages.filter((p: PageSummary) => p.kind === 'database'), [pages]);
  const { views, properties } = useBase(baseId);
  const usable = properties.filter((p) => !COMPUTED.has(p.type));
  const numbers = usable.filter((p) => p.type === 'number');
  const dates = usable.filter((p) => p.type === 'date');
  const groupable = usable.filter((p) => p.type !== 'files' && p.type !== 'title');
  const shown = usable.filter((p) => p.type !== 'title');
  // Choix par défaut tant que l'utilisateur n'a rien choisi (première propriété qui convient).
  const pick = (id: string, list: Property[]) =>
    list.some((p) => p.id === id) ? id : (list[0]?.id ?? '');
  const number = pick(numberId, numbers);
  // Sans propriété numérique, seul le nombre de lignes est possible.
  const operation: AggregateOp = numbers.length ? op : 'count';
  const groupBy =
    pick(
      groupId,
      groupable.filter((p) => p.type === 'select'),
    ) || pick(groupId, groupable);
  const date = pick(dateId, dates);
  const group = properties.find((p) => p.id === groupBy);
  const cols = columns ?? shown.slice(0, 2).map((p) => p.id);

  const needsBase = type !== 'note';
  const valid =
    type === 'note'
      ? text.trim() !== '' || title.trim() !== ''
      : baseId !== '' &&
        (!['metric', 'chart'].includes(type) || operation === 'count' || number !== '') &&
        (type !== 'chart' || groupBy !== '') &&
        (type !== 'timeline' || date !== '');

  const submit = () => {
    if (!valid) return;
    const aggregate =
      type === 'metric' || type === 'chart'
        ? { op: operation, propertyId: operation === 'count' ? null : number }
        : null;
    const rowsLimit = Math.min(MAX_LIMIT, Math.max(1, Math.round(limit) || 1));
    const next: WidgetQuery | null = needsBase
      ? {
          // Même base : ses filtres propres et champs inconnus sont gardés ; autre base : rien.
          ...(query?.pageId === baseId ? query : {}),
          source: 'database',
          pageId: baseId,
          viewId: viewId || null,
          aggregate,
          groupBy:
            type === 'chart'
              ? { propertyId: groupBy, bucket: group?.type === 'date' ? bucket : null, limit: 12 }
              : null,
          rows:
            type === 'list'
              ? { limit: rowsLimit, propertyIds: cols }
              : type === 'timeline'
                ? { limit: rowsLimit, propertyIds: [date] }
                : null,
          sorts:
            type === 'list' && sortId
              ? [{ propertyId: sortId, direction }]
              : type === 'timeline'
                ? [{ propertyId: date, direction: 'asc' }]
                : [],
        }
      : null;
    const [w, h] = SIZES[type];
    onSave(
      {
        ...(initial ?? {}),
        id: initial?.id,
        title: title.trim(),
        w: initial?.w ?? w,
        h: initial?.h ?? h,
        view:
          type === 'note'
            ? { ...(initial?.view ?? {}), type: 'note', text }
            : type === 'chart'
              ? { ...(initial?.view ?? {}), type: 'chart', chart }
              : type === 'timeline'
                ? { ...(initial?.view ?? {}), type: 'timeline', propertyId: date }
                : { ...(initial?.view ?? {}), type },
        query: next,
      },
      !initial,
    );
  };

  const options = (list: Property[]) => list.map((p) => ({ value: p.id, label: p.name || p.id }));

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
        <p className="hint dashboard-form-type">{t(`dashboard.types.${type}` as MessageKey)}</p>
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
        {needsBase &&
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
                    setColumns(null);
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
              {!!query?.filters?.length && baseId === query.pageId && (
                <p className="hint">
                  {t('dashboard.editor.ownFilters', { count: query.filters.length })}
                </p>
              )}
            </>
          ))}

        {baseId && (type === 'metric' || type === 'chart') && (
          <div className="dashboard-form-row">
            <label className="field">
              <span>{t('dashboard.editor.aggregate')}</span>
              <Select
                className="setting-select"
                aria-label={t('dashboard.editor.aggregate')}
                value={operation}
                options={AGGREGATE_OPS.filter((o) => o === 'count' || numbers.length).map((o) => ({
                  value: o,
                  label: t(`dashboard.aggregates.${o}` as MessageKey),
                }))}
                onChange={(v) => setOp(v as AggregateOp)}
              />
            </label>
            {operation !== 'count' && (
              <label className="field">
                <span>{t('dashboard.editor.property')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.property')}
                  value={number}
                  options={options(numbers)}
                  onChange={setNumberId}
                />
              </label>
            )}
          </div>
        )}
        {baseId && (type === 'metric' || type === 'chart') && !numbers.length && (
          <p className="hint">{t('dashboard.editor.noNumber')}</p>
        )}

        {baseId && type === 'chart' && (
          <>
            {groupable.length === 0 ? (
              <p className="hint">{t('dashboard.editor.noGroup')}</p>
            ) : (
              <div className="dashboard-form-row">
                <label className="field">
                  <span>{t('dashboard.editor.groupBy')}</span>
                  <Select
                    className="setting-select"
                    aria-label={t('dashboard.editor.groupBy')}
                    value={groupBy}
                    options={options(groupable)}
                    onChange={setGroupId}
                  />
                </label>
                {group?.type === 'date' && (
                  <label className="field">
                    <span>{t('dashboard.editor.bucket')}</span>
                    <Select
                      className="setting-select"
                      aria-label={t('dashboard.editor.bucket')}
                      value={bucket}
                      options={BUCKETS.map((b) => ({
                        value: b,
                        label: t(`dashboard.buckets.${b}` as MessageKey),
                      }))}
                      onChange={(v) => setBucket(v as Bucket)}
                    />
                  </label>
                )}
              </div>
            )}
            <fieldset className="dashboard-chart-kinds">
              <legend>{t('dashboard.editor.chart')}</legend>
              {CHART_KINDS.map((k) => (
                <label key={k} className={`chip${chart === k ? ' on' : ''}`}>
                  <input
                    type="radio"
                    name="chart-kind"
                    value={k}
                    checked={chart === k}
                    onChange={() => setChart(k)}
                  />
                  {t(`dashboard.charts.${k}` as MessageKey)}
                </label>
              ))}
            </fieldset>
          </>
        )}

        {baseId && type === 'list' && (
          <>
            <div className="dashboard-form-row">
              <label className="field">
                <span>{t('dashboard.editor.sortBy')}</span>
                <Select
                  className="setting-select"
                  aria-label={t('dashboard.editor.sortBy')}
                  value={sortId}
                  options={[
                    { value: '', label: t('dashboard.editor.baseOrder') },
                    ...options(usable),
                  ]}
                  onChange={setSortId}
                />
              </label>
              {sortId && (
                <label className="field">
                  <span>{t('dashboard.editor.direction')}</span>
                  <Select
                    className="setting-select"
                    aria-label={t('dashboard.editor.direction')}
                    value={direction}
                    options={[
                      { value: 'asc', label: t('dashboard.editor.asc') },
                      { value: 'desc', label: t('dashboard.editor.desc') },
                    ]}
                    onChange={(v) => setDirection(v as 'asc' | 'desc')}
                  />
                </label>
              )}
            </div>
            {shown.length > 0 && (
              <fieldset className="dashboard-columns">
                <legend>{t('dashboard.editor.columns')}</legend>
                {shown.map((p) => (
                  <label key={p.id} className="dashboard-check">
                    <input
                      type="checkbox"
                      checked={cols.includes(p.id)}
                      onChange={(e) =>
                        setColumns(
                          e.target.checked ? [...cols, p.id] : cols.filter((id) => id !== p.id),
                        )
                      }
                    />
                    {p.name || p.id}
                  </label>
                ))}
              </fieldset>
            )}
          </>
        )}

        {baseId && type === 'timeline' && (
          <>
            {dates.length === 0 ? (
              <p className="hint">{t('dashboard.editor.noDate')}</p>
            ) : (
              <label className="field full">
                <span>{t('dashboard.editor.dateProperty')}</span>
                <Select
                  className="setting-select wide"
                  aria-label={t('dashboard.editor.dateProperty')}
                  value={date}
                  options={options(dates)}
                  onChange={setDateId}
                />
              </label>
            )}
          </>
        )}

        {baseId && (type === 'list' || type === 'timeline') && (
          <label className="field">
            <span>{t('dashboard.editor.limit')}</span>
            <input
              className="input dashboard-limit"
              type="number"
              min={1}
              max={MAX_LIMIT}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </label>
        )}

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
