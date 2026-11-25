import { useLayoutEffect, useRef, useState } from 'react';
import { formatValue } from '@/lib/formula';
import type { ChartType } from './model';
import type { ChartData } from './ops';
import { currentLocale, useLocale, useT } from '@/i18n';
import './chart.css';

const DEFAULT_HEIGHT = 260;
const MARGIN = { top: 14, right: 16, bottom: 30, left: 48 };
/** Au-delà, les catégories d'un anneau sont regroupées dans « Autres ». */
const MAX_SLICES = 6;
const SERIES = 8;

/** Nombres abrégés (« 1,2 k ») dans la langue de l'interface, un format par langue. */
const compactFormats = new Map<string, Intl.NumberFormat>();
const compact = {
  format(value: number) {
    const locale = currentLocale();
    let format = compactFormats.get(locale);
    if (!format)
      compactFormats.set(
        locale,
        (format = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 1 })),
      );
    return format.format(value);
  },
};

/** Graduations « rondes » (1, 2, 5 × 10ⁿ) couvrant [min, max]. */
function niceTicks(min: number, max: number, count = 5): number[] {
  if (min === max) max = min + 1;
  const raw = (max - min) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw)!;
  const start = Math.floor(min / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= max + step * 0.001; v += step) ticks.push(Number(v.toPrecision(12)));
  if (ticks[ticks.length - 1] < max) ticks.push(ticks[ticks.length - 1] + step);
  return ticks;
}

/** Barre au bout arrondi (4 px) côté valeur, carrée côté ligne de base. */
function barPath(x: number, y0: number, y1: number, width: number): string {
  const r = Math.min(4, width / 2, Math.abs(y1 - y0));
  if (y1 <= y0) {
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + width - r}Q${x + width},${y1} ${x + width},${y1 + r}V${y0}Z`;
  }
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + width - r}Q${x + width},${y1} ${x + width},${y1 - r}V${y0}Z`;
}

const seriesColor = (i: number) => `var(--series-${(i % SERIES) + 1})`;

interface ChartProps {
  type: ChartType;
  data: ChartData;
  /** Hauteur du dessin en pixels (tableur : 260 ; widget : la place disponible). */
  height?: number;
  /** Mise en forme des valeurs (bulle, légende, total) ; nombres du tableur par défaut. */
  format?: (value: number) => string;
}

export function Chart({ type, data, height = DEFAULT_HEIGHT, format = formatValue }: ChartProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<number | null>(null);
  const t = useT();

  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setWidth(Math.max(240, entry.contentRect.width)),
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);

  const empty = !data.labels.length || data.series.every((s) => s.values.every((v) => v === null));
  if (empty) {
    return (
      <div ref={ref} className="chart-empty">
        {t('spreadsheet.chart.empty')}
      </div>
    );
  }

  return (
    <div ref={ref} className="chart">
      {type === 'pie' ? (
        <Donut data={data} width={width} height={height} format={format} />
      ) : (
        <Cartesian
          type={type}
          data={data}
          width={width}
          height={height}
          format={format}
          hover={hover}
          setHover={setHover}
        />
      )}
    </div>
  );
}

function Legend({ items }: { items: { name: string; color: string; value?: string }[] }) {
  return (
    <div className="chart-legend">
      {items.map((item, i) => (
        <span key={i}>
          <i style={{ background: item.color }} />
          {item.name}
          {item.value && <b>{item.value}</b>}
        </span>
      ))}
    </div>
  );
}

function Cartesian({
  type,
  data,
  width,
  height: HEIGHT,
  format,
  hover,
  setHover,
}: {
  type: Exclude<ChartType, 'pie'>;
  data: ChartData;
  width: number;
  height: number;
  format: (value: number) => string;
  hover: number | null;
  setHover: (i: number | null) => void;
}) {
  const series = data.series.slice(0, SERIES);
  const values = series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const [lo, hi] = [ticks[0], ticks[ticks.length - 1]];
  const plotW = width - MARGIN.left - MARGIN.right;
  const plotH = HEIGHT - MARGIN.top - MARGIN.bottom;
  const y = (v: number) => MARGIN.top + plotH - ((v - lo) / (hi - lo)) * plotH;
  const band = plotW / data.labels.length;
  const cx = (i: number) => MARGIN.left + band * i + band / 2;
  // Un libellé sur n s'il n'y a pas la place de tous les afficher.
  const labelEvery = Math.ceil(data.labels.length / Math.max(1, Math.floor(plotW / 64)));
  const t = useT();
  const barGap = 2;
  const barWidth = Math.min(24, (band * 0.72 - barGap * (series.length - 1)) / series.length);

  return (
    <>
      {series.length > 1 && (
        <Legend items={series.map((s, i) => ({ name: s.name, color: seriesColor(i) }))} />
      )}
      <svg
        width={width}
        height={HEIGHT}
        role="img"
        aria-label={t('spreadsheet.chart.label')}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              className="grid-line"
              x1={MARGIN.left}
              x2={width - MARGIN.right}
              y1={y(tick)}
              y2={y(tick)}
            />
            <text
              className="axis-label"
              x={MARGIN.left - 8}
              y={y(tick)}
              dy="0.32em"
              textAnchor="end"
            >
              {compact.format(tick)}
            </text>
          </g>
        ))}
        <line className="baseline" x1={MARGIN.left} x2={width - MARGIN.right} y1={y(0)} y2={y(0)} />
        {data.labels.map((label, i) =>
          i % labelEvery === 0 ? (
            <text key={i} className="axis-label" x={cx(i)} y={HEIGHT - 10} textAnchor="middle">
              {label.length > 12 ? `${label.slice(0, 11)}…` : label}
            </text>
          ) : null,
        )}
        {hover !== null && (
          <rect
            className="hover-band"
            x={MARGIN.left + band * hover}
            y={MARGIN.top}
            width={band}
            height={plotH}
          />
        )}

        {type === 'bar' &&
          series.map((s, si) =>
            s.values.map((v, i) => {
              if (v === null) return null;
              const x =
                cx(i) -
                (series.length * barWidth + (series.length - 1) * barGap) / 2 +
                si * (barWidth + barGap);
              return (
                <path
                  key={`${si}-${i}`}
                  className="bar"
                  d={barPath(x, y(0), y(v), barWidth)}
                  fill={seriesColor(si)}
                />
              );
            }),
          )}

        {type !== 'bar' &&
          series.map((s, si) => {
            const points = s.values.map((v, i) => (v === null ? null : ([cx(i), y(v)] as const)));
            const line = points.reduce(
              (d, p, i) => (p ? `${d}${d && points[i - 1] ? 'L' : 'M'}${p[0]},${p[1]}` : d),
              '',
            );
            const defined = points.filter((p): p is readonly [number, number] => p !== null);
            const last = defined[defined.length - 1];
            return (
              <g key={si}>
                {type === 'area' && defined.length > 1 && (
                  <path
                    d={`M${defined[0][0]},${y(0)}${defined.map((p) => `L${p[0]},${p[1]}`).join('')}L${last[0]},${y(0)}Z`}
                    fill={seriesColor(si)}
                    opacity={0.1}
                  />
                )}
                <path className="series-line" d={line} stroke={seriesColor(si)} />
                {last && (
                  <circle className="dot" cx={last[0]} cy={last[1]} r={4} fill={seriesColor(si)} />
                )}
                {hover !== null && points[hover] && (
                  <circle
                    className="dot"
                    cx={points[hover]![0]}
                    cy={points[hover]![1]}
                    r={5}
                    fill={seriesColor(si)}
                  />
                )}
              </g>
            );
          })}

        {/* Zones de survol plus larges que les marques. */}
        {data.labels.map((_, i) => (
          <rect
            key={i}
            x={MARGIN.left + band * i}
            y={MARGIN.top}
            width={band}
            height={plotH}
            fill="transparent"
            onMouseEnter={() => setHover(i)}
            onTouchStart={() => setHover(i)}
          />
        ))}
      </svg>
      {hover !== null && (
        <div
          className="chart-tooltip"
          style={{ left: Math.min(cx(hover) + 12, width - 180), top: MARGIN.top }}
        >
          <strong>{data.labels[hover]}</strong>
          {series.map((s, si) => (
            <span key={si}>
              <i style={{ background: seriesColor(si) }} />
              {s.name}
              <b>{s.values[hover] === null ? '—' : format(s.values[hover])}</b>
            </span>
          ))}
        </div>
      )}
    </>
  );
}

function Donut({
  data,
  width,
  height: HEIGHT,
  format,
}: {
  data: ChartData;
  width: number;
  height: number;
  format: (value: number) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const t = useT();
  const locale = useLocale();
  // Un anneau ne montre qu'une série : la première.
  const entries = data.labels
    .map((label, i) => ({ label, value: data.series[0].values[i] ?? 0 }))
    .filter((e) => e.value > 0)
    .sort((a, b) => b.value - a.value);
  const slices =
    entries.length > MAX_SLICES
      ? [
          ...entries.slice(0, MAX_SLICES - 1),
          {
            label: t('spreadsheet.chart.others'),
            value: entries.slice(MAX_SLICES - 1).reduce((a, e) => a + e.value, 0),
          },
        ]
      : entries;
  const total = slices.reduce((a, s) => a + s.value, 0);
  const size = Math.min(HEIGHT - 20, width * 0.45);
  const radius = size / 2;
  const inner = radius * 0.6;
  // Angles de début et de fin de chaque part, calculés d'avance (aucune variable réaffectée
  // pendant le rendu : React Compiler l'exige).
  const bounds = slices.reduce<{ start: number; end: number }[]>((acc, s) => {
    const start = acc.at(-1)?.end ?? -Math.PI / 2;
    return [...acc, { start, end: start + (s.value / total) * Math.PI * 2 }];
  }, []);

  const arc = (start: number, end: number) => {
    const large = end - start > Math.PI ? 1 : 0;
    const p = (r: number, a: number) => `${radius + r * Math.cos(a)},${radius + r * Math.sin(a)}`;
    if (end - start >= Math.PI * 2 - 1e-6) end = start + Math.PI * 2 - 1e-4;
    return `M${p(radius, start)}A${radius},${radius} 0 ${large} 1 ${p(radius, end)}L${p(inner, end)}A${inner},${inner} 0 ${large} 0 ${p(inner, start)}Z`;
  };

  return (
    <div className="donut">
      <svg
        width={size}
        height={size}
        role="img"
        aria-label={data.series[0].name}
        onMouseLeave={() => setHover(null)}
      >
        {slices.map((s, i) => {
          const { start, end } = bounds[i];
          return (
            <path
              key={s.label}
              className={`slice${hover === i ? ' active' : ''}`}
              d={arc(start, end)}
              fill={seriesColor(i)}
              onMouseEnter={() => setHover(i)}
            />
          );
        })}
        <text className="donut-total" x={radius} y={radius - 6} textAnchor="middle">
          {format(hover === null ? total : slices[hover].value)}
        </text>
        <text className="axis-label" x={radius} y={radius + 14} textAnchor="middle">
          {hover === null ? t('spreadsheet.chart.total') : slices[hover].label}
        </text>
      </svg>
      <Legend
        items={slices.map((s, i) => ({
          name: s.label,
          color: seriesColor(i),
          value: new Intl.NumberFormat(locale, {
            style: 'percent',
            maximumFractionDigits: 0,
          }).format(Math.round((s.value / total) * 100) / 100),
        }))}
      />
    </div>
  );
}
