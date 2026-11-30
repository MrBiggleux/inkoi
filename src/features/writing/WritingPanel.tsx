import { Flame } from 'lucide-react';
import { useRef, useState } from 'react';
import { describeError, useLocale, useT } from '@/i18n';
import type { BookContent } from '@/lib/types';
import { toast } from '@/store/toasts';
import { patchBook } from '@/features/book/saveBook';
import { useDebouncedCallback } from '@/lib/hooks';
import { GoalProgress, WritingChart } from './WritingChart';
import { useWritingStats } from './useWritingStats';

/** Jours montrés par le graphique du livre. */
const DAYS = 30;

const parseGoal = (value: string): number | undefined => {
  const n = Math.round(Number(value.replace(/[\s\u00a0\u202f]/g, '')));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 100_000_000) : undefined;
};

/**
 * Écriture d'un livre (L1.8) : objectif total (mots du livre) et objectif du jour (mots écrits
 * aujourd'hui), enregistrés dans le livre ; mots écrits ces 30 derniers jours et série de jours.
 * Les mots écrits viennent du cœur (`writing_stats`), comptés à chaque enregistrement.
 */
export function WritingPanel({
  bookId,
  content,
  totalWords,
}: {
  bookId: string;
  content: BookContent;
  totalWords: number;
}) {
  const t = useT();
  const locale = useLocale();
  const stats = useWritingStats(bookId, DAYS);
  const [goal, setGoal] = useState(content.goalWords ? String(content.goalWords) : '');
  const [daily, setDaily] = useState(content.dailyGoal ? String(content.dailyGoal) : '');
  const number = (n: number) => n.toLocaleString(locale);
  const pending = useRef<Partial<BookContent>>({});
  const flush = useDebouncedCallback(() => {
    const patch = pending.current;
    pending.current = {};
    // Rendue pour être attendue avant de quitter : `patchBook` lit le livre avant d'écrire.
    return patchBook(bookId, patch).catch((e: unknown) =>
      toast(t('writing.saveFailed', { error: describeError(e) }), 'error'),
    );
  }, 600);
  const save = (patch: Partial<BookContent>) => {
    pending.current = { ...pending.current, ...patch };
    flush();
  };

  const goalWords = parseGoal(goal);
  const dailyGoal = parseGoal(daily);
  const today = stats?.today ?? 0;

  return (
    <section className="writing-panel" aria-labelledby="writing-panel-title">
      <h3 id="writing-panel-title">{t('writing.title')}</h3>
      <div className="writing-goals">
        <div className="writing-goal">
          <label>
            <span>{t('writing.goalWords')}</span>
            <input
              className="input"
              inputMode="numeric"
              value={goal}
              placeholder={t('writing.none')}
              onChange={(e) => {
                setGoal(e.target.value);
                save({ goalWords: parseGoal(e.target.value) });
              }}
            />
          </label>
          {goalWords ? (
            <>
              <GoalProgress value={totalWords} goal={goalWords} label={t('writing.goalWords')} />
              <span className="writing-figure">
                {t('writing.ofGoal', {
                  words: number(totalWords),
                  goal: number(goalWords),
                  percent: Math.min(100, Math.floor((totalWords / goalWords) * 100)),
                })}
              </span>
            </>
          ) : (
            <span className="writing-figure">
              {t('writing.bookWords', { count: totalWords, n: number(totalWords) })}
            </span>
          )}
        </div>
        <div className="writing-goal">
          <label>
            <span>{t('writing.dailyGoal')}</span>
            <input
              className="input"
              inputMode="numeric"
              value={daily}
              placeholder={t('writing.none')}
              onChange={(e) => {
                setDaily(e.target.value);
                save({ dailyGoal: parseGoal(e.target.value) });
              }}
            />
          </label>
          {dailyGoal ? (
            <GoalProgress value={today} goal={dailyGoal} label={t('writing.dailyGoal')} />
          ) : null}
          <span className="writing-figure" aria-live="polite">
            {dailyGoal
              ? t('writing.todayOfGoal', { words: number(today), goal: number(dailyGoal) })
              : t('writing.today', { count: today, n: number(today) })}
          </span>
        </div>
      </div>
      {stats && (
        <>
          <WritingChart days={stats.days} goal={dailyGoal} />
          <span className="writing-figure">
            <Flame size={13} aria-hidden />{' '}
            {t('writing.streak', { count: stats.streak, n: number(stats.streak) })} ·{' '}
            {t('writing.best', { n: number(stats.best) })}
          </span>
        </>
      )}
    </section>
  );
}
