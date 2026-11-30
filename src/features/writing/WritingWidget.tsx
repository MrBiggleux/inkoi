import { Flame } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocale, useT } from '@/i18n';
import type { BookContent, PageSummary } from '@/lib/types';
import { useWorkspace } from '@/store/workspace';
import { backend } from '@/lib/backend';
import { GoalProgress, WritingChart } from './WritingChart';
import { useWritingStats } from './useWritingStats';
import './writing.css';
import { pageOpener } from '@/app/pageOpener';

/**
 * Widget « Écriture du jour » (L1.8) : mots écrits aujourd'hui dans tout l'espace, série de
 * jours, les sept derniers jours, et l'objectif du jour de chaque livre qui en a un.
 */
export function WritingWidget() {
  const t = useT();
  const locale = useLocale();
  const stats = useWritingStats(null, 7);
  const pages = useWorkspace((s) => s.pages);
  const books = useMemo(() => pages.filter((p) => p.kind === 'book'), [pages]);
  if (!stats) return null;
  const number = (n: number) => n.toLocaleString(locale);
  return (
    <div className="writing-widget">
      <div>
        <div className="writing-widget-today">{number(stats.today)}</div>
        <span className="writing-figure">
          {t('writing.widgetToday', { count: stats.today })} · <Flame size={12} aria-hidden />{' '}
          {t('writing.streak', { count: stats.streak, n: number(stats.streak) })}
        </span>
      </div>
      <WritingChart days={stats.days} height={48} />
      {books.length > 0 && (
        <ul className="writing-widget-books">
          {books.map((book) => (
            <BookGoal key={book.id} book={book} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** Objectif du jour d'un livre (rien s'il n'en a pas). */
function BookGoal({ book }: { book: PageSummary }) {
  const t = useT();
  const locale = useLocale();
  const goal = useDailyGoal(book.id, book.updatedAt);
  const stats = useWritingStats(goal ? book.id : null, 1);
  if (!goal || !stats) return null;
  const title = book.title || t('common.untitled');
  return (
    <li>
      <button type="button" {...pageOpener(book.id)}>
        <span>
          {title} ·{' '}
          {t('writing.todayOfGoal', {
            words: stats.today.toLocaleString(locale),
            goal: goal.toLocaleString(locale),
          })}
        </span>
        <GoalProgress value={stats.today} goal={goal} label={title} />
      </button>
    </li>
  );
}

/** Objectif du jour enregistré dans un livre (relu quand le livre change). */
function useDailyGoal(bookId: string, version: string): number | null {
  const [state, setState] = useState<{ key: string; goal: number | null } | null>(null);
  const key = `${bookId}|${version}`;
  useEffect(() => {
    let live = true;
    backend
      .getPage(bookId)
      .then(
        (page) =>
          live && setState({ key, goal: (page.content as BookContent | null)?.dailyGoal ?? null }),
      )
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [bookId, key]);
  return state?.key === key ? state.goal : null;
}
