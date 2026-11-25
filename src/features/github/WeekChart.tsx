import type { WeekActivity } from '@bestiaire/connectors';
import { memo, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useLocale, useT } from '@/i18n';
import { bars, niceMax } from './statsModel';

/** Largeur de départ, avant la première mesure. */
const START_WIDTH = 640;
const H = 180;
const LEFT = 36;
const BOTTOM = 22;

/**
 * Graphique par semaine : commits (une série, barres vers le haut) ou lignes (ajoutées
 * au-dessus de l'axe, supprimées en dessous, deux séries avec légende). Survol à la souris,
 * flèches au clavier ; la valeur de la semaine pointée est lue par les lecteurs d'écran.
 * Astuce React : `memo` évite de redessiner le SVG quand seul le reste de la vue change.
 */
export const WeekChart = memo(function WeekChart({
  weeks,
  mode,
  title,
}: {
  weeks: readonly WeekActivity[];
  mode: 'commits' | 'lines';
  title: string;
}) {
  const t = useT();
  const locale = useLocale();
  const [active, setActive] = useState<number | null>(null);
  // Dessiné à la largeur réelle (une unité = un pixel) : le texte n'est jamais étiré.
  const plot = useRef<HTMLDivElement>(null);
  const [W, setWidth] = useState(START_WIDTH);
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(200, Math.round(entry.contentRect.width))),
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const live = useId();
  const day = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }),
    [locale],
  );
  const number = useMemo(() => new Intl.NumberFormat(locale), [locale]);

  const plotW = W - LEFT;
  const plotH = H - BOTTOM;
  const geometry = useMemo(() => {
    if (mode === 'commits') {
      const max = niceMax(Math.max(0, ...weeks.map((w) => w.commits)));
      return {
        max,
        mid: plotH,
        up: bars(
          weeks.map((w) => w.commits),
          plotW,
          plotH - 4,
          max,
          plotH,
        ),
        down: [],
      };
    }
    const max = niceMax(Math.max(0, ...weeks.flatMap((w) => [w.additions, w.deletions])));
    const half = (plotH - 8) / 2;
    const mid = plotH / 2;
    return {
      max,
      mid,
      up: bars(
        weeks.map((w) => w.additions),
        plotW,
        half,
        max,
        mid,
      ),
      down: bars(
        weeks.map((w) => w.deletions),
        plotW,
        half,
        max,
        mid,
        false,
      ),
    };
  }, [weeks, mode, plotW, plotH]);

  const describe = (w: WeekActivity) =>
    mode === 'commits'
      ? t('github.stats.tooltip.commits', {
          week: day.format(new Date(w.week * 1000)),
          count: w.commits,
          n: number.format(w.commits),
        })
      : t('github.stats.tooltip.lines', {
          week: day.format(new Date(w.week * 1000)),
          additions: number.format(w.additions),
          deletions: number.format(w.deletions),
        });

  const onKey = (e: KeyboardEvent) => {
    if (!weeks.length) return;
    const last = weeks.length - 1;
    const next =
      e.key === 'ArrowRight'
        ? Math.min(last, (active ?? -1) + 1)
        : e.key === 'ArrowLeft'
          ? Math.max(0, (active ?? last + 1) - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (e.key === 'Escape') setActive(null);
    if (next === null) return;
    e.preventDefault();
    setActive(next);
  };

  const slot = weeks.length ? plotW / weeks.length : 0;
  const ticks = weeks.length
    ? [...new Set([0, Math.floor((weeks.length - 1) / 2), weeks.length - 1])]
    : [];
  const shown = active !== null ? weeks[active] : null;

  return (
    <figure className="gh-chart">
      <figcaption className="gh-chart-head">
        <span className="gh-chart-title">{title}</span>
        {mode === 'lines' && (
          <span className="gh-chart-legend">
            <span className="gh-chart-key additions" aria-hidden />
            {t('github.stats.additions')}
            <span className="gh-chart-key deletions" aria-hidden />
            {t('github.stats.deletions')}
          </span>
        )}
      </figcaption>
      <div
        ref={plot}
        className="gh-chart-plot"
        tabIndex={0}
        role="group"
        aria-label={t('github.stats.chartHelp', { title })}
        aria-describedby={live}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        onMouseLeave={() => setActive(null)}
      >
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden>
          {/* Grille discrète : haut, milieu, ligne de base. */}
          {[0, 0.5, 1].map((f) => {
            const y =
              mode === 'commits' ? plotH - f * (plotH - 4) : geometry.mid - f * ((plotH - 8) / 2);
            return <line key={f} className="gh-chart-grid" x1={LEFT} x2={W} y1={y} y2={y} />;
          })}
          {mode === 'lines' && (
            <line
              className="gh-chart-grid"
              x1={LEFT}
              x2={W}
              y1={geometry.mid + (plotH - 8) / 2}
              y2={geometry.mid + (plotH - 8) / 2}
            />
          )}
          <text
            className="gh-chart-axis"
            x={LEFT - 6}
            y={mode === 'commits' ? 10 : geometry.mid - (plotH - 8) / 2 + 4}
            textAnchor="end"
          >
            {number.format(geometry.max)}
          </text>
          <text className="gh-chart-axis" x={LEFT - 6} y={geometry.mid + 4} textAnchor="end">
            0
          </text>
          {mode === 'lines' && (
            <text
              className="gh-chart-axis"
              x={LEFT - 6}
              y={geometry.mid + (plotH - 8) / 2 + 4}
              textAnchor="end"
            >
              {`−${number.format(geometry.max)}`}
            </text>
          )}
          <g transform={`translate(${LEFT} 0)`}>
            {geometry.up.map((b, i) => (
              <rect
                key={`u${i}`}
                className={`gh-chart-bar ${mode === 'commits' ? 'commits' : 'additions'}${active === i ? ' active' : ''}`}
                x={b.x}
                y={b.y}
                width={b.width}
                height={b.height}
                rx={Math.min(3, b.width / 2, b.height)}
              />
            ))}
            {geometry.down.map((b, i) => (
              <rect
                key={`d${i}`}
                className={`gh-chart-bar deletions${active === i ? ' active' : ''}`}
                x={b.x}
                y={b.y}
                width={b.width}
                height={b.height}
                rx={Math.min(3, b.width / 2, b.height)}
              />
            ))}
            {/* Zones de survol : toute la hauteur de la semaine. */}
            {weeks.map((w, i) => (
              <rect
                key={`h${w.week}`}
                className="gh-chart-hit"
                x={i * slot}
                y={0}
                width={slot}
                height={plotH}
                onMouseEnter={() => setActive(i)}
              />
            ))}
            {ticks.map((i) => (
              <text
                key={`t${i}`}
                className="gh-chart-axis"
                x={i * slot + slot / 2}
                y={H - 6}
                textAnchor={i === 0 ? 'start' : i === weeks.length - 1 ? 'end' : 'middle'}
              >
                {day.format(new Date(weeks[i].week * 1000))}
              </text>
            ))}
          </g>
        </svg>
        {shown && (
          <div
            className="gh-chart-tip"
            style={{ left: `${((LEFT + (active! + 0.5) * slot) / W) * 100}%` }}
            aria-hidden
          >
            {describe(shown)}
          </div>
        )}
        <span id={live} className="sr-only" aria-live="polite">
          {shown ? describe(shown) : ''}
        </span>
      </div>
    </figure>
  );
});
