/**
 * Rendus des widgets de C6.2 : indicateur, graphique, liste filtrée et frise. Les chiffres viennent
 * du cœur (`dashboard_run`) ; ici, seulement la mise en forme et le dessin.
 */
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Chart } from '@/features/spreadsheet/Chart';
import { formatDate } from '@/features/database/values';
import { localToday } from '@/features/database/relativeDates';
import { useLocale, useT, type MessageKey } from '@/i18n';
import type { WidgetResult } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { cellDisplay, chartData, formatNumber, timelineItems, type TimelineItem } from './format';
import type { AggregateOp, ChartKind, Widget } from './model';

interface BodyProps {
  widget: Widget;
  result: WidgetResult;
}

/** Lien vers la base d'un widget (ouvrir pour voir ou modifier les lignes). */
export function BaseLink({ widget }: { widget: Widget }) {
  const t = useT();
  const pageId = widget.query?.pageId;
  // Astuce React : un sélecteur qui ne rend qu'une page (pas toute la liste) évite de redessiner
  // ce lien quand une autre page change de titre.
  const base = useWorkspace((s) => (pageId ? s.pages.find((p) => p.id === pageId) : undefined));
  if (!base) return null;
  return (
    <button
      type="button"
      className="link-btn dashboard-base"
      onClick={() => useWorkspace.getState().open(base.id)}
    >
      {t('dashboard.openBase', { title: base.title || t('common.untitled') })}
    </button>
  );
}

const opOf = (widget: Widget): AggregateOp => widget.query?.aggregate?.op ?? 'count';

/** Indicateur : une valeur (nombre de lignes, somme, moyenne, minimum ou maximum). */
export function MetricBody({ widget, result }: BodyProps) {
  const t = useT();
  const locale = useLocale();
  const op = opOf(widget);
  const count = result.count ?? 0;
  const value = op === 'count' ? count : result.value;
  return (
    <div className="dashboard-count">
      <span className="dashboard-number">
        {value === undefined ? '—' : formatNumber(value, locale)}
      </span>
      <span className="dashboard-unit">
        {op === 'count'
          ? t('dashboard.rows', { count })
          : t(`dashboard.captions.${op}` as MessageKey, {
              property: result.aggregated?.name ?? '',
            })}
      </span>
      <span className="faint dashboard-total">
        {op === 'count'
          ? result.total !== undefined && t('dashboard.outOf', { count: result.total })
          : `${formatNumber(count, locale)} ${t('dashboard.rows', { count })}`}
      </span>
      <BaseLink widget={widget} />
    </div>
  );
}

/** Taille de la zone d'un widget, suivie au redimensionnement. */
function useHeight<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [height, setHeight] = useState(160);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setHeight(Math.max(120, Math.floor(entry.contentRect.height))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, height] as const;
}

/** Graphique (barres, courbes, aires, anneau) d'un regroupement, dessiné par le graphique du tableur. */
export function ChartBody({ widget, result }: BodyProps) {
  const t = useT();
  const locale = useLocale();
  const [ref, height] = useHeight<HTMLDivElement>();
  const kind = ((widget.view as { chart?: ChartKind }).chart ?? 'bar') as ChartKind;
  const bucket = widget.query?.groupBy?.bucket;
  const op = opOf(widget);
  const name =
    op === 'count'
      ? t('dashboard.aggregates.count')
      : t(`dashboard.captions.${op}` as MessageKey, { property: result.aggregated?.name ?? '' });
  const data = useMemo(
    () => chartData(result, name, bucket, t, locale),
    [result, name, bucket, t, locale],
  );
  const title = widget.title || t('dashboard.untitled');
  if (!data.labels.length) return <p className="faint">{t('dashboard.noData')}</p>;
  return (
    <div className="dashboard-chart" ref={ref}>
      <div aria-hidden>
        <Chart
          type={kind === 'donut' ? 'pie' : kind}
          data={data}
          height={height}
          format={(v) => formatNumber(v, locale)}
        />
      </div>
      {/* Les mêmes valeurs en tableau, pour les lecteurs d'écran. */}
      <table className="sr-only">
        <caption>{t('dashboard.chartTable', { title })}</caption>
        <thead>
          <tr>
            <th scope="col">{t('dashboard.group')}</th>
            <th scope="col">{name}</th>
          </tr>
        </thead>
        <tbody>
          {data.labels.map((label, i) => (
            <tr key={i}>
              <th scope="row">{label}</th>
              <td>
                {data.series[0].values[i] === null
                  ? '—'
                  : formatNumber(data.series[0].values[i]!, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Liste filtrée : les premières lignes, triées, avec les colonnes choisies. */
export function ListBody({ widget, result }: BodyProps) {
  const t = useT();
  const locale = useLocale();
  const rows = result.rows ?? [];
  const columns = result.columns ?? [];
  const count = result.count ?? 0;
  if (!rows.length) return <p className="faint">{t('dashboard.noData')}</p>;
  return (
    <div className="dashboard-list-wrap">
      <ul className="dashboard-list">
        {rows.map((row) => (
          <li key={row.id}>
            <span className="dashboard-list-title">{row.title || t('common.untitled')}</span>
            {columns.map((c) => {
              const text = cellDisplay(c, row.cells[c.id] ?? '', locale);
              return text ? (
                <span key={c.id} className="dashboard-list-cell" data-tip={c.name}>
                  <span className="sr-only">{c.name} </span>
                  {text}
                </span>
              ) : null;
            })}
          </li>
        ))}
      </ul>
      <footer className="dashboard-list-foot">
        <span className="faint">
          {count > rows.length
            ? `${formatNumber(rows.length, locale)} ${t('dashboard.outOf', { count })}`
            : `${formatNumber(count, locale)} ${t('dashboard.rows', { count })}`}
        </span>
        <BaseLink widget={widget} />
      </footer>
    </div>
  );
}

/** Frise : les lignes datées sur une ligne du temps, avec le repère d'aujourd'hui. */
export function TimelineBody({ widget, result }: BodyProps) {
  const t = useT();
  const propertyId = String((widget.view as { propertyId?: unknown }).propertyId ?? '');
  const { items, todayAt } = useMemo(
    () => timelineItems(result.rows ?? [], propertyId, localToday()),
    [result.rows, propertyId],
  );
  if (!items.length) return <p className="faint">{t('dashboard.timeline.noDate')}</p>;
  const title = widget.title || t('dashboard.untitled');
  const today = (
    <li key="today" className="dashboard-today" aria-current="date">
      <span>{t('dashboard.timeline.today')}</span>
    </li>
  );
  return (
    <ol className="dashboard-timeline" aria-label={t('dashboard.timeline.label', { title })}>
      {items.map((item, i) => (
        <TimelineEntry key={item.row.id} item={item} before={i === todayAt ? today : null} />
      ))}
      {todayAt === items.length && today}
    </ol>
  );
}

function TimelineEntry({ item, before }: { item: TimelineItem; before: ReactNode }) {
  const t = useT();
  return (
    <>
      {before}
      <li className={item.past ? 'past' : undefined}>
        <time dateTime={item.day}>{formatDate(item.day, false)}</time>
        <span className="dashboard-timeline-title">{item.row.title || t('common.untitled')}</span>
      </li>
    </>
  );
}
