import { useLocale, useT } from '@/i18n';
import type { WritingDay } from '@/lib/types';
import './writing.css';

/**
 * Mots écrits par jour (L1.8) : une barre par jour, la ligne de l'objectif du jour s'il y en a
 * un. Le tableau des valeurs reste lisible par les lecteurs d'écran (`<title>` de chaque barre et
 * résumé en `aria-label`).
 */
export function WritingChart({
  days,
  goal,
  height = 72,
}: {
  days: readonly WritingDay[];
  goal?: number | null;
  height?: number;
}) {
  const t = useT();
  const locale = useLocale();
  const max = Math.max(1, goal ?? 0, ...days.map((d) => d.words));
  const width = days.length * 10;
  const date = (day: string) =>
    new Date(`${day}T12:00:00`).toLocaleDateString(locale, { day: 'numeric', month: 'short' });
  const total = days.reduce((sum, d) => sum + d.words, 0);
  return (
    <svg
      className="writing-chart"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={t('writing.chartLabel', {
        days: days.length,
        words: total.toLocaleString(locale),
      })}
    >
      {days.map((d, i) => {
        const h = (d.words / max) * (height - 2);
        return (
          <rect
            key={d.day}
            className={`writing-bar${goal && d.words >= goal ? ' reached' : ''}`}
            x={i * 10 + 1.5}
            y={height - Math.max(h, d.words ? 1.5 : 0.6)}
            width={7}
            height={Math.max(h, d.words ? 1.5 : 0.6)}
            rx={1.5}
          >
            <title>
              {t('writing.dayTitle', { date: date(d.day), words: d.words.toLocaleString(locale) })}
            </title>
          </rect>
        );
      })}
      {goal ? (
        <line
          className="writing-goal-line"
          x1={0}
          x2={width}
          y1={height - (goal / max) * (height - 2)}
          y2={height - (goal / max) * (height - 2)}
        />
      ) : null}
    </svg>
  );
}

/** Barre d'avancement vers un objectif (rôle `progressbar`). */
export function GoalProgress({
  value,
  goal,
  label,
}: {
  value: number;
  goal: number;
  label: string;
}) {
  const ratio = Math.min(1, goal ? value / goal : 0);
  return (
    <div
      className={`goal-progress${ratio >= 1 ? ' reached' : ''}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={goal}
      aria-valuenow={Math.min(value, goal)}
    >
      <span style={{ width: `${ratio * 100}%` }} />
    </div>
  );
}
