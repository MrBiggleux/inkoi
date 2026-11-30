import { Check, ExternalLink, Pin, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { agendaItemKey } from '@/features/database/agenda';
import { bookCover, documentLines, recentOf, type ThumbLine } from '@/features/library/model';
import { StatusPill, TypeIcon } from '@/features/jira/JiraCard';
import { useLocale, useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { MY_ISSUES_JQL, useJira, type JiraIssue } from '@/lib/jira';
import { openExternal } from '@/lib/links';
import { relativeTime } from '@/lib/time';
import { useNow } from '@/lib/useNow';
import { allAgendaItems, toggleOrReport, useAgenda } from '@/store/agenda';
import { SpaceTag } from '@/features/spaces/SpaceFilter';
import { openDailyPage } from '@/store/home';
import { useJiraWatch } from '@/store/jiraWatch';
import { useLayout } from '@/store/layout';
import { useUiStore } from '@/store/ui';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { dayDate, journalEntries, onThisDay } from '@/features/journal/model';
import { assignedForHome, dailyPage, dayKey, quoteIndex, todayTasks } from './model';
import { useFit } from './fit';
import { pageOpener } from '@/app/pageOpener';

/** Nombre de citations (`home.quotes.q1` à `q9`). */
const QUOTES = 9;
/**
 * Livres de l'étagère « Récents » : autant que la largeur en tient (mesurés, `useFit`), douze au
 * plus ; six avant la première mesure.
 */
const RECENTS = 6;
const MAX_RECENTS = 12;
/**
 * Lignes de la page du jour et de « Il y a un an » : lues en nombre, puis montrées tant qu'elles
 * tiennent entières (`.fit-lines`, home.css).
 */
const TODAY_LINES = 24;
/**
 * Tâches et tickets : autant qu'il en tient dans la liste (lignes rendues mesurées, `useFit`),
 * et au moins ce que l'accueil montrait avant le redimensionnement (six tâches, sept tickets,
 * la liste défilant au-delà de la place) : à sa taille par défaut, un widget ne montre pas moins
 * qu'avant.
 */
const TASKS = 6;
const ISSUES = 7;
/** Hauteurs des tranches (px en plus de la hauteur de base), pour une étagère irrégulière. */
const HEIGHTS = [14, 26, 6, 20, 0, 24];

/** Page du jour (journal) : ses premières lignes, ou un bouton pour l'écrire. */
export function TodayWidget() {
  const t = useT();
  const now = useNow();
  const date = dayKey(new Date(now));
  // Retrouvée par sa date de journal (`page_meta`, lue en une fois avec les autres métadonnées).
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const found = useMemo(() => dailyPage(pages, metas, date), [pages, metas, date]);
  const foundId = found?.id;
  const foundStamp = found?.updatedAt;
  const [lines, setLines] = useState<ThumbLine[] | null>(null);
  useEffect(() => {
    if (!foundId) return;
    let cancelled = false;
    backend
      .getPage(foundId)
      .then((p) => !cancelled && setLines(documentLines(p.content, TODAY_LINES)))
      .catch(() => !cancelled && setLines([]));
    return () => {
      cancelled = true;
    };
  }, [foundId, foundStamp]);

  return (
    <div className="today-paper">
      <span className="today-tape" aria-hidden />
      {found ? (
        <button type="button" className="today-open" onClick={() => void openDailyPage()}>
          <span className="sr-only">{t('home.today.open')}</span>
          <span className="fit-lines">
            {(lines ?? []).map((line, i) => (
              <span key={i} className={`today-line${line.heading ? ' heading' : ''}`}>
                {line.text}
              </span>
            ))}
            {lines?.length === 0 && <span className="today-line">{found.title}</span>}
          </span>
        </button>
      ) : (
        <div className="today-empty">
          <p>{t('home.today.empty')}</p>
          <button type="button" className="btn" onClick={() => void openDailyPage()}>
            {t('home.today.write')}
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * « Il y a un an » (#110) : l'entrée du journal la plus proche écrite le même jour une année
 * passée, ses premières lignes, puis les plus anciennes en liens.
 */
export function OnThisDayWidget() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const date = dayKey(new Date(now));
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const memories = useMemo(
    () => onThisDay(journalEntries(pages, metas), date),
    [pages, metas, date],
  );
  const first = memories[0];
  const firstId = first?.page.id;
  const firstStamp = first?.page.updatedAt;
  const [lines, setLines] = useState<ThumbLine[] | null>(null);
  useEffect(() => {
    if (!firstId) return;
    let cancelled = false;
    backend
      .getPage(firstId)
      .then((p) => !cancelled && setLines(documentLines(p.content, TODAY_LINES)))
      .catch(() => !cancelled && setLines([]));
    return () => {
      cancelled = true;
    };
  }, [firstId, firstStamp]);

  if (!first) return <p className="widget-empty">{t('home.onThisDay.empty')}</p>;
  const label = (key: string) =>
    dayDate(key).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
  return (
    <div className="on-this-day">
      <button
        type="button"
        className="on-this-day-main"
        aria-label={t('home.onThisDay.open', { date: label(first.date) })}
        {...pageOpener(first.page.id)}
      >
        <span className="on-this-day-ago">
          {t('journal.yearsAgo', { count: first.years })} · {label(first.date)}
        </span>
        <span className="on-this-day-title">{first.page.title || t('common.untitled')}</span>
        <span className="fit-lines">
          {(lines ?? []).map((line, i) => (
            <span key={i} className={`today-line${line.heading ? ' heading' : ''}`}>
              {line.text}
            </span>
          ))}
        </span>
      </button>
      {memories.length > 1 && (
        <ul className="on-this-day-more">
          {memories.slice(1).map((m) => (
            <li key={m.date}>
              <button type="button" className="btn small ghost" {...pageOpener(m.page.id)}>
                {t('journal.yearsAgo', { count: m.years })}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Citation du domaine public, la même toute la journée. */
export function QuoteWidget() {
  const t = useT();
  const now = useNow();
  const n = (quoteIndex(new Date(now), QUOTES) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;
  return (
    <figure className="quote">
      <blockquote>{t(`home.quotes.q${n}.text`)}</blockquote>
      <figcaption>{t(`home.quotes.q${n}.author`)}</figcaption>
    </figure>
  );
}

/** Tâches en retard et du jour, à cocher sur place. */
export function TasksWidget() {
  const t = useT();
  const now = useNow();
  const items = useAgenda((s) => s.items);
  const jira = useAgenda((s) => s.jira);
  const tasks = useMemo(
    () => todayTasks(allAgendaItems({ items, jira }), new Date(now)),
    [items, jira, now],
  );
  const [list, fit] = useFit<HTMLUListElement>('y');
  const shown = tasks.slice(0, Math.max(TASKS, fit));
  // Accueil commun à tous les espaces (E1.4) : celui de chaque tâche en étiquette.
  const pages = useWorkspace((s) => s.pages);
  const spaceOf = useMemo(() => new Map(pages.map((p) => [p.id, p.spaceId])), [pages]);
  return (
    <div className="home-tasks">
      {shown.length === 0 ? (
        <p className="widget-empty">{t('home.tasks.empty')}</p>
      ) : (
        <ul ref={list}>
          {shown.map((item) => {
            const late = !item.done && item.date.slice(0, 10) < dayKey(new Date(now));
            return (
              <li key={agendaItemKey(item)} className={item.done ? 'done' : ''}>
                {item.jira ? (
                  <button
                    type="button"
                    className="home-task-check jira"
                    aria-label={item.jira.key}
                    onClick={() => void openExternal(item.jira!.url)}
                  >
                    <ExternalLink size={12} aria-hidden />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="home-task-check"
                    role="checkbox"
                    aria-checked={item.done}
                    aria-label={item.title}
                    onClick={() => void toggleOrReport(item)}
                  >
                    {item.done && <Check size={12} className="check-pop" aria-hidden />}
                  </button>
                )}
                <button
                  type="button"
                  className="home-task-title"
                  {...(item.jira
                    ? { onClick: () => void openExternal(item.jira!.url) }
                    : pageOpener(item.pageId))}
                >
                  {item.title}
                </button>
                {!item.jira && spaceOf.has(item.pageId) && (
                  <SpaceTag spaceId={spaceOf.get(item.pageId)!} />
                )}
                {late && <span className="home-task-late">{t('home.tasks.overdue')}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <button
        type="button"
        className="btn small ghost home-more"
        onClick={() => useLayout.getState().show('tasks')}
      >
        {tasks.length > shown.length
          ? `${t('home.tasks.all')} (+${tasks.length - shown.length})`
          : t('home.tasks.all')}
      </button>
    </div>
  );
}

/** Étagère des pages récentes : leurs tranches, à la couleur de leur couverture. */
export function RecentsWidget() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const [shelf, fit] = useFit<HTMLDivElement>('x');
  const count = fit > 0 ? Math.min(MAX_RECENTS, fit) : RECENTS;
  const recents = useMemo(() => recentOf(pages, count), [pages, count]);
  if (recents.length === 0) return <p className="widget-empty">{t('home.recents.empty')}</p>;
  return (
    <div ref={shelf} className="spines">
      {recents.map((page, i) => {
        const cover = bookCover(page.id, metas.get(page.id)?.appearance);
        const title = page.title || t('common.untitled');
        return (
          <button
            key={page.id}
            type="button"
            className="spine"
            title={title}
            aria-label={title}
            style={
              {
                '--book': cover.base,
                '--book-shade': cover.shade,
                '--book-label': cover.label,
                '--h': HEIGHTS[i % HEIGHTS.length],
              } as CSSProperties
            }
            {...pageOpener(page.id)}
          >
            <span className="spine-icon" aria-hidden>
              <PageIcon kind={page.kind} icon={page.icon} size={14} />
            </span>
          </button>
        );
      })}
      <span className="spines-board" aria-hidden />
    </div>
  );
}

/** Pages épinglées (menu de la page, bibliothèque, dossiers). */
export function PinnedWidget() {
  const t = useT();
  const pages = useWorkspace((s) => s.pages);
  const metas = useLibrary((s) => s.metas);
  const pinned = useMemo(() => pages.filter((p) => metas.get(p.id)?.pinned), [pages, metas]);
  if (pinned.length === 0) return <p className="widget-empty">{t('home.pinned.empty')}</p>;
  return (
    <ul className="home-pinned">
      {pinned.map((page) => (
        <li key={page.id}>
          <button type="button" {...pageOpener(page.id)}>
            <PageIcon kind={page.kind} icon={page.icon} size={16} />
            <span>{page.title || t('common.untitled')}</span>
            <Pin size={12} className="faint" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * Tickets Jira qui me sont assignés et pas terminés. Aucune requête en plus : la liste vient de
 * la surveillance de Jira (`store/jiraWatch.ts`, une requête par site à l'intervalle choisi,
 * gardée pour le démarrage et hors ligne) ; « Actualiser » lance une interrogation tout de suite.
 */
export function JiraWidget() {
  const t = useT();
  const locale = useLocale();
  const now = useNow();
  const enabled = useJira((s) => s.enabled);
  const sites = useJira((s) => s.sites);
  const assigned = useJiraWatch((s) => s.assigned);
  const checking = useJiraWatch((s) => s.checking);
  const lastCheck = useJiraWatch((s) => s.lastCheck);
  const error = useJiraWatch((s) => s.error);
  const watching = useJiraWatch((s) => s.settings.enabled);
  const accounts = useMemo(() => sites.filter((s) => s.auth.type !== 'none'), [sites]);
  const issues = useMemo(() => assignedForHome(assigned), [assigned]);
  const [list, fit] = useFit<HTMLUListElement>('y');
  const ready = enabled && accounts.length > 0;
  // Surveillance coupée : une interrogation à l'ouverture de l'accueil, pour ne pas rester vide.
  useEffect(() => {
    if (ready && !watching && useJiraWatch.getState().lastCheck === null)
      void useJiraWatch.getState().check();
  }, [ready, watching]);

  if (!ready)
    return (
      <div className="widget-empty home-jira-empty">
        <p>{t('home.jira.notReady')}</p>
        <button
          type="button"
          className="btn small"
          onClick={() => useUiStore.getState().openSettings('connectors')}
        >
          {t('home.jira.configure')}
        </button>
      </div>
    );

  const today = dayKey(new Date(now));
  const shown = issues.slice(0, Math.max(ISSUES, fit));
  const site = accounts[0];
  const all = `${site.baseUrl.replace(/\/+$/, '')}/issues/?jql=${encodeURIComponent(MY_ISSUES_JQL)}`;
  const dueLabel = (issue: JiraIssue) => {
    const day = issue.dueDate!.slice(0, 10);
    const [y, m, d] = day.split('-').map(Number);
    const date = new Date(y, m - 1, d).toLocaleDateString(locale, {
      day: 'numeric',
      month: 'short',
    });
    return { late: day < today, text: date };
  };
  return (
    <div className="home-jira">
      {shown.length === 0 ? (
        <p className="widget-empty">{checking ? t('home.jira.loading') : t('home.jira.empty')}</p>
      ) : (
        <ul ref={list}>
          {shown.map((issue) => {
            const due = issue.dueDate ? dueLabel(issue) : null;
            return (
              <li key={`${issue.siteId}:${issue.key}`}>
                <button
                  type="button"
                  className="home-jira-issue"
                  title={`${issue.key} · ${issue.summary}`}
                  onClick={() => void openExternal(issue.url)}
                >
                  <TypeIcon name={issue.issueType?.name} size={14} />
                  <span className="home-jira-text">
                    <span className="home-jira-summary">
                      {issue.summary || t('common.untitled')}
                    </span>
                    <span className="home-jira-meta">
                      <span className="home-jira-key">{issue.key}</span>
                      {due && (
                        <span className={`home-jira-due${due.late ? ' late' : ''}`}>
                          {due.late ? t('home.jira.overdue', { date: due.text }) : due.text}
                        </span>
                      )}
                      <StatusPill status={issue.status} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {error && <p className="home-jira-error">{error}</p>}
      <footer className="home-jira-foot">
        <button type="button" className="btn small ghost" onClick={() => void openExternal(all)}>
          {issues.length > shown.length
            ? `${t('home.jira.all')} (+${issues.length - shown.length})`
            : t('home.jira.all')}
          <ExternalLink size={12} aria-hidden />
        </button>
        <span className="spacer" />
        {lastCheck && (
          <span className="faint home-jira-checked">
            {relativeTime(new Date(lastCheck).toISOString(), now)}
          </span>
        )}
        <button
          type="button"
          className={`icon-btn home-jira-refresh${checking ? ' spinning' : ''}`}
          aria-label={t('home.jira.refresh')}
          title={t('home.jira.refresh')}
          disabled={checking}
          onClick={() => void useJiraWatch.getState().check()}
        >
          <RefreshCw size={14} aria-hidden />
        </button>
      </footer>
    </div>
  );
}
