import { Check, ExternalLink, Pin } from 'lucide-react';
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { PageIcon } from '@/components/PageIcon';
import { bookCover, documentLines, recentOf, type ThumbLine } from '@/features/library/model';
import { useT } from '@/i18n';
import { backend } from '@/lib/backend';
import { openExternal } from '@/lib/links';
import { useNow } from '@/lib/useNow';
import { allAgendaItems, toggleAgendaItem, useAgenda } from '@/store/agenda';
import { openDailyPage } from '@/store/home';
import { useLayout } from '@/store/layout';
import { useLibrary } from '@/store/library';
import { useWorkspace } from '@/store/workspace';
import { dailyPage, dayKey, quoteIndex, todayTasks } from './model';

/** Nombre de citations (`home.quotes.q1` à `q9`). */
const QUOTES = 9;
/** Nombre de livres de l'étagère « Récents ». */
const RECENTS = 6;
/** Lignes de la page du jour et tâches montrées au plus. */
const TODAY_LINES = 6;
const TASKS = 6;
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
          {(lines ?? []).map((line, i) => (
            <span key={i} className={`today-line${line.heading ? ' heading' : ''}`}>
              {line.text}
            </span>
          ))}
          {lines?.length === 0 && <span className="today-line">{found.title}</span>}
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
  const shown = tasks.slice(0, TASKS);
  return (
    <div className="home-tasks">
      {shown.length === 0 ? (
        <p className="widget-empty">{t('home.tasks.empty')}</p>
      ) : (
        <ul>
          {shown.map((item) => {
            const late = !item.done && item.date.slice(0, 10) < dayKey(new Date(now));
            return (
              <li key={`${item.pageId}:${item.rowId}`} className={item.done ? 'done' : ''}>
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
                    onClick={() => void toggleAgendaItem(item)}
                  >
                    {item.done && <Check size={12} className="check-pop" aria-hidden />}
                  </button>
                )}
                <button
                  type="button"
                  className="home-task-title"
                  onClick={() =>
                    item.jira
                      ? void openExternal(item.jira.url)
                      : useWorkspace.getState().open(item.pageId)
                  }
                >
                  {item.title}
                </button>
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
        {tasks.length > TASKS
          ? `${t('home.tasks.all')} (+${tasks.length - TASKS})`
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
  const recents = useMemo(() => recentOf(pages, RECENTS), [pages]);
  if (recents.length === 0) return <p className="widget-empty">{t('home.recents.empty')}</p>;
  return (
    <div className="spines">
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
            onClick={() => useWorkspace.getState().open(page.id)}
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
          <button type="button" onClick={() => useWorkspace.getState().open(page.id)}>
            <PageIcon kind={page.kind} icon={page.icon} size={16} />
            <span>{page.title || t('common.untitled')}</span>
            <Pin size={12} className="faint" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
