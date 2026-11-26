import { WifiOff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { StatusPill, TypeIcon } from '@/features/jira/JiraCard';
import { Chart } from '@/features/spreadsheet/Chart';
import { describeError, useLocale, useT, type MessageKey } from '@/i18n';
import { jiraBoard, queryJira, useJira } from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { useUiStore } from '@/store/ui';
import { formatNumber } from './format';
import {
  boardSnapshotOf,
  COUNT_LIMIT,
  listQuery,
  missingOf,
  readJiraView,
  snapshotOf,
  snapshotState,
  sourceKey,
  type JiraCount,
  type JiraSnapshot,
  type JiraView,
} from './jira';
import type { Widget } from './model';
import { useHeight } from './useHeight';

/** Groupes montrés au plus dans un graphique ; les autres sont réunis. */
const MAX_GROUPS = 8;

/**
 * Widget Jira (C6.5). Le dernier résultat, gardé dans le widget, s'affiche tout de suite ; il est
 * relu s'il a plus de dix minutes, si les réglages ont changé ou sur « Actualiser ». Sans réseau,
 * il reste affiché avec sa date et la raison de l'échec.
 */
export function JiraBody({
  widget,
  nonce,
  onCache,
}: {
  widget: Widget;
  nonce: number;
  onCache: (id: string, last: JiraSnapshot) => void;
}) {
  const t = useT();
  const view = useMemo(() => readJiraView(widget.view as Record<string, unknown>), [widget.view]);
  const ready = useJira((s) => s.enabled && s.sites.length > 0);
  const loaded = useJira((s) => s.loaded);
  const missing = missingOf(view);
  const { last, stale } = snapshotState(view);
  const key = sourceKey(view);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  // « Actualiser » relit même un résultat récent ; au montage, seulement s'il est ancien.
  const firstNonce = useRef(nonce);

  useEffect(() => {
    if (!loaded) void useJira.getState().load();
  }, [loaded]);

  useEffect(() => {
    if (!ready || missing) return;
    if (!stale && nonce === firstNonce.current) return;
    let alive = true;
    setLoading(true);
    const read =
      view.source === 'board'
        ? jiraBoard(view.boardId!, view.siteId).then((board) => boardSnapshotOf(view, board))
        : queryJira(listQuery(view), view.siteId, COUNT_LIMIT).then((list) =>
            snapshotOf(view, list.issues, list.truncated),
          );
    read.then(
      (snapshot) => {
        if (!alive) return;
        setError(null);
        setLoading(false);
        onCache(widget.id, snapshot);
      },
      (e: unknown) => {
        if (!alive) return;
        setError(e);
        setLoading(false);
      },
    );
    return () => {
      alive = false;
    };
    // Astuce React : seuls la source et « Actualiser » relancent la lecture ; le résultat gardé
    // (qui change justement après elle) ou l'affichage n'en font pas partie.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, nonce, ready, missing]);

  if (loaded && !ready)
    return (
      <p className="faint" role="note">
        {t('dashboard.jira.notReady')}{' '}
        <button
          type="button"
          className="link-btn"
          onClick={() => useUiStore.getState().openSettings('connectors')}
        >
          {t('dashboard.jira.connect')}
        </button>
      </p>
    );
  if (missing) return <p className="faint">{t(`dashboard.jira.missing.${missing}`)}</p>;
  if (!last) {
    if (error)
      return (
        <p className="dashboard-error" role="note">
          {describeError(error)}
        </p>
      );
    return <p className="faint">{loading ? t('dashboard.computing') : '—'}</p>;
  }
  return (
    <div className="dashboard-gh">
      <Content view={view} last={last} title={widget.title || t('dashboard.untitled')} />
      <footer className="dashboard-list-foot">
        {error ? (
          <span className="faint dashboard-gh-offline" role="status">
            <WifiOff size={13} aria-hidden />
            {t('dashboard.jira.stale', {
              when: relativeTime(new Date(last.fetchedAt).toISOString()),
            })}
          </span>
        ) : (
          <span className="faint">{relativeTime(new Date(last.fetchedAt).toISOString())}</span>
        )}
      </footer>
    </div>
  );
}

function Content({ view, last, title }: { view: JiraView; last: JiraSnapshot; title: string }) {
  const t = useT();
  const locale = useLocale();
  const caption =
    view.source === 'board' && last.sprint
      ? `${t('dashboard.jira.issues', { count: last.total })} · ${last.sprint}`
      : t('dashboard.jira.issues', { count: last.total });
  return (
    <>
      <p className="dashboard-gh-figure">
        <span className="dashboard-number">
          {formatNumber(last.total, locale)}
          {last.truncated ? '+' : ''}
        </span>
        <span className="dashboard-unit">{caption}</span>
      </p>
      {view.display === 'chart' ? (
        <Groups view={view} last={last} title={title} />
      ) : (
        <>
          {last.columns && <Columns columns={last.columns} />}
          {last.issues.length === 0 ? (
            <p className="faint">{t('dashboard.jira.none')}</p>
          ) : (
            <ul className="dashboard-list">
              {last.issues.slice(0, view.limit ?? 8).map((issue) => (
                <li key={issue.key}>
                  <button
                    type="button"
                    className="link-btn dashboard-list-title dashboard-jira-title"
                    data-tip={t('dashboard.jira.open')}
                    onClick={() => void openExternal(issue.url)}
                  >
                    <TypeIcon name={issue.issueType?.name} size={12} />
                    <span className="dashboard-jira-key">{issue.key}</span>
                    <span className="dashboard-jira-summary">
                      {issue.summary || t('connectors.untitled')}
                    </span>
                  </button>
                  <StatusPill status={issue.status} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

/** Colonnes d'un tableau et leur nombre de tickets, dans l'ordre du tableau. */
function Columns({ columns }: { columns: JiraCount[] }) {
  const t = useT();
  return (
    <ul className="dashboard-jira-columns" aria-label={t('dashboard.jira.columns')}>
      {columns.map((c) => (
        <li key={c.name}>
          <span>{c.name}</span>
          <strong>{c.count}</strong>
        </li>
      ))}
    </ul>
  );
}

/** Graphique des compteurs du regroupement choisi, avec ses valeurs en tableau. */
function Groups({ view, last, title }: { view: JiraView; last: JiraSnapshot; title: string }) {
  const t = useT();
  const locale = useLocale();
  const [ref, height] = useHeight<HTMLDivElement>();
  const group = view.groupBy ?? 'status';
  const counts = useMemo(() => {
    // Les colonnes d'un tableau, dans leur ordre, plutôt que ses statuts.
    const all =
      view.source === 'board' && group === 'status' && last.columns
        ? last.columns
        : last.groups[group];
    if (all.length <= MAX_GROUPS) return all;
    const rest = all.slice(MAX_GROUPS - 1).reduce((sum, c) => sum + c.count, 0);
    return [...all.slice(0, MAX_GROUPS - 1), { name: t('dashboard.groups.other'), count: rest }];
  }, [view.source, group, last, t]);
  const name = t('dashboard.jira.issues', { count: last.total });
  const labels = counts.map((c) => c.name || t('dashboard.groups.empty'));
  if (!counts.length) return <p className="faint">{t('dashboard.jira.none')}</p>;
  return (
    <div className="dashboard-chart" ref={ref}>
      <div aria-hidden>
        <Chart
          type={view.chart === 'donut' ? 'pie' : 'bar'}
          data={{ labels, series: [{ name, values: counts.map((c) => c.count) }] }}
          height={height}
          format={(v) => formatNumber(v, locale)}
        />
      </div>
      <table className="sr-only">
        <caption>{t('dashboard.chartTable', { title })}</caption>
        <thead>
          <tr>
            <th scope="col">{t(`dashboard.jira.groups.${group}` as MessageKey)}</th>
            <th scope="col">{name}</th>
          </tr>
        </thead>
        <tbody>
          {counts.map((c, i) => (
            <tr key={i}>
              <th scope="row">{labels[i]}</th>
              <td>{formatNumber(c.count, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
