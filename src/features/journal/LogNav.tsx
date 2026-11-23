import { CalendarDays, ChevronLeft, ChevronRight, PenLine, Telescope } from 'lucide-react';
import { useMemo } from 'react';
import { useLocale, useT } from '@/i18n';
import { useNow } from '@/lib/useNow';
import { openLog, openTodayLog } from '@/store/bulletJournal';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { dayDate, dayKey } from './model';
import {
  bujoLogs,
  INDEX_LOG,
  indexOutline,
  logOf,
  monthTitle,
  nearestLog,
  readLog,
  type LogInfo,
} from './logs';
import './journal.css';

/**
 * Navigation du bullet journal (#114), sous le titre d'un log : l'index, le registre futur de
 * l'année, le mois et le jour, puis le log précédent et le suivant de même sorte. Un clic ouvre le
 * log, ou le crée s'il n'existe pas encore. Sur l'index, la table des logs suit.
 */
export function LogNav({ pageId }: { pageId: string }) {
  // Astuce React : un sélecteur étroit (l'apparence de cette page) ; on ne parcourt les pages que
  // pour un log, dans le composant enfant.
  const appearance = useLibrary((s) => s.metas.get(pageId)?.appearance);
  const info = readLog(appearance);
  if (!info) return null;
  return <LogLinks pageId={pageId} info={info} />;
}

function LogLinks({ pageId, info }: { pageId: string; info: LogInfo }) {
  const t = useT();
  const locale = useLocale();
  const today = dayKey(new Date(useNow()));
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const logs = useMemo(() => bujoLogs(pages, metas), [pages, metas]);

  // Période de référence des niveaux au-dessus : celle du log, ou aujourd'hui pour l'index.
  const day = info.kind === 'daily' ? info.period : null;
  const month = info.kind === 'monthly' || day ? info.period.slice(0, 7) : today.slice(0, 7);
  const year = info.kind === 'index' ? today.slice(0, 4) : info.period.slice(0, 4);
  const crumbs: { info: LogInfo; label: string }[] = [
    { info: INDEX_LOG, label: t('journal.bujo.index') },
    { info: { kind: 'future', period: year }, label: t('journal.bujo.futureTitle', { year }) },
    { info: { kind: 'monthly', period: month }, label: monthTitle(month, locale) },
  ];
  if (day)
    crumbs.push({
      info: { kind: 'daily', period: day },
      label: dayDate(day).toLocaleDateString(locale, { day: 'numeric', month: 'short' }),
    });
  const previous = info.kind === 'index' ? null : nearestLog(logs, info, -1);
  const next = info.kind === 'index' ? null : nearestLog(logs, info, 1);
  const isToday = info.kind === 'daily' && info.period === today;
  const isCurrent = (other: LogInfo) => other.kind === info.kind && other.period === info.period;

  return (
    <>
      <nav className="bujo-nav" aria-label={t('journal.bujo.nav')}>
        <ol className="bujo-crumbs">
          {crumbs.map((crumb) => (
            <li key={crumb.info.kind}>
              <button
                type="button"
                className="bujo-crumb"
                aria-current={isCurrent(crumb.info) ? 'page' : undefined}
                title={
                  logs.has(`${crumb.info.kind}:${crumb.info.period}`)
                    ? undefined
                    : t('journal.bujo.create')
                }
                onClick={() => !isCurrent(crumb.info) && void openLog(crumb.info)}
              >
                {crumb.label}
              </button>
            </li>
          ))}
        </ol>
        <span className="bujo-steps">
          {info.kind !== 'index' && (
            <>
              <button
                type="button"
                className="icon-btn"
                disabled={!previous}
                aria-label={t(`journal.bujo.previous.${info.kind}`)}
                title={
                  previous
                    ? previous.page.title || t('common.untitled')
                    : t(`journal.bujo.previous.${info.kind}`)
                }
                onClick={() => previous && useWorkspace.getState().open(previous.page.id)}
              >
                <ChevronLeft size={16} aria-hidden />
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!next}
                aria-label={t(`journal.bujo.next.${info.kind}`)}
                title={
                  next
                    ? next.page.title || t('common.untitled')
                    : t(`journal.bujo.next.${info.kind}`)
                }
                onClick={() => next && useWorkspace.getState().open(next.page.id)}
              >
                <ChevronRight size={16} aria-hidden />
              </button>
            </>
          )}
          {!isToday && (
            <button
              type="button"
              className="btn ghost bujo-today"
              onClick={() => void openTodayLog('daily')}
            >
              <PenLine size={15} aria-hidden /> {t('journal.today')}
            </button>
          )}
        </span>
      </nav>
      {info.kind === 'index' && <BujoIndex indexId={pageId} logs={logs} />}
    </>
  );
}

/**
 * Table de l'index (#114), tenue à jour d'après les marques : chaque année, son registre futur, ses
 * mois et leurs jours ; puis les collections, les autres pages rangées sous l'index.
 */
function BujoIndex({ indexId, logs }: { indexId: string; logs: ReturnType<typeof bujoLogs> }) {
  const t = useT();
  const locale = useLocale();
  const pages = useWorkspace((s) => s.pages);
  const outline = useMemo(() => indexOutline(logs), [logs]);
  const collections = useMemo(() => {
    const ids = new Set([...logs.values()].map((log) => log.page.id));
    return pages
      .filter((page) => page.parentId === indexId && !ids.has(page.id))
      .sort((a, b) => a.position - b.position);
  }, [pages, logs, indexId]);
  const open = (id: string) => useWorkspace.getState().open(id);
  const dayLabel = (period: string) =>
    dayDate(period).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  const today = dayKey(new Date());

  return (
    <section className="bujo-index" aria-labelledby="bujo-index-title">
      <h2 id="bujo-index-title">{t('journal.bujo.contents')}</h2>
      <div className="bujo-actions">
        <button type="button" className="btn" onClick={() => void openTodayLog('daily')}>
          <PenLine size={15} aria-hidden /> {t('journal.bujo.dailyToday')}
        </button>
        <button type="button" className="btn" onClick={() => void openTodayLog('monthly')}>
          <CalendarDays size={15} aria-hidden /> {t('journal.bujo.monthlyNow')}
        </button>
        <button type="button" className="btn" onClick={() => void openLog(logOf('future', today))}>
          <Telescope size={15} aria-hidden /> {t('journal.bujo.futureNow')}
        </button>
      </div>
      {outline.length === 0 && <p className="bujo-empty">{t('journal.bujo.empty')}</p>}
      {outline.map((year) => (
        <section key={year.year} className="bujo-year" aria-label={year.year}>
          <h3>{year.year}</h3>
          <ul>
            {year.future && (
              <li>
                <button type="button" className="bujo-link" onClick={() => open(year.future!.id)}>
                  {t('journal.bujo.futureTitle', { year: year.year })}
                </button>
              </li>
            )}
            {year.months.map((month) => (
              <li key={month.period} className="bujo-month">
                <button
                  type="button"
                  className="bujo-link"
                  onClick={() => void openLog({ kind: 'monthly', period: month.period })}
                >
                  {monthTitle(month.period, locale)}
                </button>
                {month.days.length > 0 && (
                  <span className="bujo-days" role="group" aria-label={t('journal.bujo.days')}>
                    {month.days.map((d) => (
                      <button
                        key={d.period}
                        type="button"
                        className="bujo-day"
                        aria-label={dayLabel(d.period)}
                        title={dayLabel(d.period)}
                        onClick={() => open(d.page.id)}
                      >
                        {Number(d.period.slice(8))}
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
      {collections.length > 0 && (
        <section className="bujo-year" aria-labelledby="bujo-collections">
          <h3 id="bujo-collections">{t('journal.bujo.collections')}</h3>
          <ul>
            {collections.map((page) => (
              <li key={page.id}>
                <button type="button" className="bujo-link" onClick={() => open(page.id)}>
                  {page.icon && <span aria-hidden>{page.icon} </span>}
                  {page.title || t('common.untitled')}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </section>
  );
}
