import { useVirtualizer } from '@tanstack/react-virtual';
import { CalendarPlus, Plus } from 'lucide-react';
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from 'react';
import { Select } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { isoDate } from '@/lib/time';
import { useDatabase } from './context';
import { rowOpener } from './rowOpener';
import type { Row, TimelineScale } from './model';
import { addProperty, addRow, updateView } from './ops';
import {
  addDays,
  DAY_WIDTH,
  daysBetween,
  dependencyLinks,
  dependencyProperty,
  durationOf,
  isoWeek,
  progressOf,
  rescheduleSuccessors,
  scheduleRow,
  shiftRow,
  TIMELINE_SCALES,
  timelineItems,
  visibleRange,
  type DependencyLink,
  type DragMode,
  type Span,
  type TimelineItem,
} from './timeline';
import { titleProperty } from './values';
import { isSelfRelation } from './relations';
import { RowIcon } from './RowIcon';
import { RowTickets } from './RowPreviewBadges';
import './timeline.css';
import { scrollBehavior } from '@/lib/motion';

const ROW_HEIGHT = 36;
const HEADER_HEIGHT = 52;

interface BarProps {
  rowId: string;
  title: string;
  /** Icône de la ligne (ADR 0021), devant son titre. */
  icon?: string | null;
  span: Span;
  /** Jours entre le début de la frise et le début de la tâche. */
  offset: number;
  dayWidth: number;
  progress: number;
  /** Teinte du thème (`--hue-*`) de l'option de regroupement, sinon l'accent. */
  hue: string | null;
  done: boolean;
  canResize: boolean;
  label: string;
  onShift: (rowId: string, days: number, mode: DragMode) => void;
  onOpen: (rowId: string) => void;
}

/**
 * Barre d'une tâche (ou losange d'un jalon) : glisser pour la déplacer, tirer ses bords pour
 * changer son début ou sa fin ; au clavier, flèches (déplacer), Maj (fin), Alt (début).
 *
 * Astuce React : `memo` ne redessine la barre que si ses props changent ; pendant un glisser,
 * seule la barre tirée change d'état (`draft`), pas les 2 000 autres lignes.
 */
const Bar = memo(function Bar({
  rowId,
  title,
  icon,
  span,
  offset,
  dayWidth,
  progress,
  hue,
  done,
  canResize,
  label,
  onShift,
  onOpen,
}: BarProps) {
  const drag = useRef<{ x: number; mode: DragMode; moved: boolean } | null>(null);
  // Un glisser se termine par un clic : il ne doit pas ouvrir la ligne.
  const dragged = useRef(false);
  const [draft, setDraft] = useState<{ mode: DragMode; days: number } | null>(null);
  const days = draft?.days ?? 0;
  const length = span.milestone ? 1 : durationOf(span);
  const left = (offset + (draft?.mode === 'end' ? 0 : days)) * dayWidth;
  const width =
    (draft?.mode === 'start' ? length - days : draft?.mode === 'end' ? length + days : length) *
    dayWidth;

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const handle = (event.target as HTMLElement).dataset.handle as DragMode | undefined;
    const mode = canResize && handle ? handle : 'move';
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, mode, moved: false };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current) return;
    const dx = event.clientX - drag.current.x;
    if (Math.abs(dx) > 3) drag.current.moved = true;
    if (drag.current.moved) setDraft({ mode: drag.current.mode, days: Math.round(dx / dayWidth) });
  };
  const onPointerUp = () => {
    const current = drag.current;
    drag.current = null;
    dragged.current = !!current?.moved;
    if (current?.moved && draft?.days) onShift(rowId, draft.days, current.mode);
    setDraft(null);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const mode: DragMode =
      canResize && event.shiftKey ? 'end' : canResize && event.altKey ? 'start' : 'move';
    onShift(rowId, step, mode);
  };

  const style = {
    left,
    width: span.milestone ? undefined : Math.max(width, dayWidth),
    '--bar-hue': hue ? `var(--hue-${hue})` : undefined,
    '--bar-progress': `${Math.round(progress * 100)}%`,
  } as CSSProperties;

  return (
    <button
      type="button"
      className={`timeline-bar${span.milestone ? ' milestone' : ''}${done ? ' done' : ''}${draft ? ' dragging' : ''}`}
      style={style}
      aria-label={label}
      title={label}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={() => {
        drag.current = null;
        setDraft(null);
      }}
      onKeyDown={onKeyDown}
      onClick={() => {
        if (dragged.current) dragged.current = false;
        else onOpen(rowId);
      }}
    >
      {!span.milestone && canResize && (
        <span className="timeline-handle start" data-handle="start" aria-hidden />
      )}
      {!span.milestone && (
        <span className="timeline-bar-label">
          <RowIcon icon={icon} size={12} />
          {title}
        </span>
      )}
      {!span.milestone && canResize && (
        <span className="timeline-handle end" data-handle="end" aria-hidden />
      )}
    </button>
  );
});

/** Graduations : bandeau du haut (mois ou années) et du bas (jours, semaines ou mois). */
function useScale(start: Date, days: number, scale: TimelineScale, locale: string) {
  return useMemo(() => {
    const top: { key: string; label: string; left: number; width: number }[] = [];
    const bottom: { key: string; label: string; left: number; width: number; weekend?: boolean }[] =
      [];
    const month = new Intl.DateTimeFormat(locale, {
      month: scale === 'month' ? 'short' : 'long',
      year: scale === 'month' ? undefined : 'numeric',
    });
    const year = new Intl.DateTimeFormat(locale, { year: 'numeric' });
    let groupStart = 0;
    for (let i = 0; i <= days; i++) {
      const date = addDays(start, i);
      const boundary =
        i === days ||
        (scale === 'month' ? date.getMonth() === 0 && date.getDate() === 1 : date.getDate() === 1);
      if (boundary && i > groupStart) {
        const first = addDays(start, groupStart);
        top.push({
          key: `t${groupStart}`,
          label: scale === 'month' ? year.format(first) : month.format(first),
          left: groupStart,
          width: i - groupStart,
        });
        groupStart = i;
      }
      if (i === days) break;
      if (scale === 'day')
        bottom.push({
          key: `b${i}`,
          label: String(date.getDate()),
          left: i,
          width: 1,
          weekend: date.getDay() % 6 === 0,
        });
      else if (scale === 'week' && date.getDay() === 1)
        bottom.push({ key: `b${i}`, label: String(isoWeek(date)), left: i, width: 7 });
      else if (scale === 'month' && date.getDate() === 1)
        bottom.push({ key: `b${i}`, label: month.format(date), left: i, width: daysInMonth(date) });
    }
    return { top, bottom };
  }, [start, days, scale, locale]);
}

const daysInMonth = (date: Date) => new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();

/** Vue Chronologie : tâches à gauche, frise (Gantt) à droite, façon Microsoft Project. */
export function TimelineView() {
  const t = useT();
  const locale = useLocale();
  const { pageId, db, view, rows, change, openRow } = useDatabase();
  const scrollRef = useRef<HTMLDivElement>(null);
  const dates = db.properties.filter((p) => p.type === 'date');
  const numbers = db.properties.filter((p) => p.type === 'number');
  const selects = db.properties.filter((p) => p.type === 'select');
  const startProperty = dates.find((p) => p.id === view.dateProperty);
  const endProperty = dates.find((p) => p.id === view.endProperty && p.id !== startProperty?.id);
  const progressProperty = numbers.find((p) => p.id === view.progressProperty);
  const group = selects.find((p) => p.id === view.groupBy);
  // Dépendances (#128) : une relation vers cette base, « dépend de ».
  const selfRelations = db.properties.filter(
    (p) => p.type === 'relation' && isSelfRelation(p, pageId),
  );
  const dependency = dependencyProperty(db, view, pageId);
  const scale: TimelineScale = view.scale ?? 'week';
  const dayWidth = DAY_WIDTH[scale];
  const title = titleProperty(db);

  // Aujourd'hui, figé au montage : la frise ne bouge pas pendant qu'on travaille.
  const [today] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const items = useMemo(() => timelineItems(db, view, rows), [db, view, rows]);
  const links = useMemo(
    () => (dependency ? dependencyLinks(items, dependency.id) : []),
    [items, dependency],
  );
  const range = useMemo(
    () =>
      visibleRange(
        items.flatMap((i) => (i.span ? [i.span] : [])),
        today,
        scale,
      ),
    [items, today, scale],
  );
  const { top, bottom } = useScale(range.start, range.days, scale, locale);
  const short = useMemo(
    () => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }),
    [locale],
  );
  const long = useMemo(() => new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }), [locale]);
  const todayX = daysBetween(range.start, today) * dayWidth;

  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 10,
  });

  // Aujourd'hui en vue à l'ouverture et à chaque changement d'échelle.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller) scroller.scrollLeft = Math.max(0, todayX - scroller.clientWidth / 3);
    // `todayX` dépend de l'échelle et de la plage : recalculé quand elles changent.
  }, [todayX]);

  const onShift = useCallback(
    (rowId: string, days: number, mode: DragMode) =>
      change((d) =>
        rescheduleSuccessors(shiftRow(d, view, rowId, days, mode), view, rowId, dependency?.id),
      ),
    [change, view, dependency?.id],
  );
  const scrollToToday = () => {
    const scroller = scrollRef.current;
    // Défilement doux, sauf si l'utilisateur a demandé de réduire les animations.
    scroller?.scrollTo({
      left: Math.max(0, todayX - scroller.clientWidth / 3),
      behavior: scrollBehavior(),
    });
  };

  if (!startProperty) {
    return (
      <div className="view-empty">
        <p>{t('database.timeline.needDate')}</p>
        <button
          className="btn primary"
          onClick={() =>
            change((d) => {
              const [withStart, start] = addProperty(d, 'date', t('database.timeline.start'));
              const [withEnd, end] = addProperty(withStart, 'date', t('database.timeline.end'));
              return updateView(withEnd, view.id, { dateProperty: start.id, endProperty: end.id });
            })
          }
        >
          {t('database.timeline.createDates')}
        </button>
      </div>
    );
  }

  const newTask = () => {
    let id = '';
    change((d) => {
      const cells: Record<string, string> = { [startProperty.id]: isoDate(today) };
      if (endProperty) cells[endProperty.id] = isoDate(addDays(today, 2));
      const [next, row] = addRow(d, cells);
      id = row.id;
      return next;
    });
    openRow(id);
  };

  const labelOf = (row: Row, span: Span, progress: number) => {
    const name = String(row.cells[title.id] ?? '') || t('database.timeline.untitled');
    return span.milestone
      ? t('database.timeline.milestoneLabel', { title: name, start: long.format(span.start) })
      : t('database.timeline.barLabel', {
          title: name,
          start: long.format(span.start),
          end: long.format(span.end),
          progress: Math.round(progress * 100),
        });
  };

  const renderItem = (item: TimelineItem) => {
    if (item.kind === 'group') {
      const name = item.option?.name ?? t('database.timeline.noGroup');
      return (
        <>
          <div
            className="timeline-cells group"
            style={
              {
                '--bar-hue': item.option ? `var(--hue-${item.option.color})` : undefined,
              } as CSSProperties
            }
          >
            <span className="timeline-group-dot" aria-hidden />
            <strong className="timeline-name">{name}</strong>
            <span className="faint">{t('database.timeline.tasks', { count: item.count })}</span>
          </div>
          <div className="timeline-track">
            {item.span && (
              <span
                className="timeline-summary"
                style={{
                  left: daysBetween(range.start, item.span.start) * dayWidth,
                  width: (daysBetween(item.span.start, item.span.end) + 1) * dayWidth,
                }}
                aria-hidden
              />
            )}
          </div>
        </>
      );
    }
    const { row, span } = item;
    const name = String(row.cells[title.id] ?? '') || t('database.timeline.untitled');
    const progress = progressOf(db, row, progressProperty);
    const option = group?.options?.find((o) => o.id === row.cells[group.id]);
    return (
      <>
        <div className="timeline-cells">
          <span className="timeline-name-cell">
            <button
              type="button"
              className="timeline-name link-like"
              {...rowOpener(openRow, row.id)}
            >
              <RowIcon icon={row.icon} size={14} />
              {name}
            </button>
            {/* Élément de roadmap relié à une issue (C3.6) : son état, gardé hors ligne. */}
            <RowTickets tickets={row.preview?.tickets} compact />
          </span>
          <span className="timeline-date">{span ? short.format(span.start) : '—'}</span>
          <span className="timeline-date">{span && endProperty ? short.format(span.end) : ''}</span>
          <span className="timeline-duration">
            {span
              ? span.milestone
                ? t('database.timeline.milestone')
                : t('database.timeline.days', { count: durationOf(span) })
              : ''}
          </span>
        </div>
        <div
          className={`timeline-track${span ? '' : ' unscheduled'}`}
          onClick={
            span
              ? undefined
              : (event) => {
                  // Clic sur la frise d'une tâche sans date : elle commence ce jour-là.
                  const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
                  change((d) =>
                    scheduleRow(d, view, row.id, addDays(range.start, Math.floor(x / dayWidth))),
                  );
                }
          }
        >
          {span ? (
            <Bar
              rowId={row.id}
              title={name}
              icon={row.icon}
              span={span}
              offset={daysBetween(range.start, span.start)}
              dayWidth={dayWidth}
              progress={progress}
              hue={option?.color ?? null}
              done={progress >= 1}
              canResize={!!endProperty}
              label={labelOf(row, span, progress)}
              onShift={onShift}
              onOpen={openRow}
            />
          ) : (
            <button
              type="button"
              className="timeline-schedule"
              style={{ left: todayX }}
              onClick={(event) => {
                event.stopPropagation();
                change((d) => scheduleRow(d, view, row.id, today));
              }}
              aria-label={t('database.timeline.schedule', {
                title: name,
                date: long.format(today),
              })}
            >
              <CalendarPlus size={12} aria-hidden /> {t('database.timeline.unscheduled')}
            </button>
          )}
        </div>
      </>
    );
  };

  const option = <T extends string>(value: T, label: string) => ({ value, label });
  const width = range.days * dayWidth;

  return (
    <div
      className="timeline"
      style={
        {
          '--day-width': `${dayWidth}px`,
          '--today-x': `${todayX}px`,
          '--track-width': `${width}px`,
        } as CSSProperties
      }
    >
      <div className="timeline-toolbar">
        <label className="timeline-setting">
          <span>{t('database.timeline.start')}</span>
          <Select
            aria-label={t('database.timeline.start')}
            value={startProperty.id}
            options={dates.map((p) => option(p.id, p.name))}
            onChange={(dateProperty) => change((d) => updateView(d, view.id, { dateProperty }))}
          />
        </label>
        <label className="timeline-setting">
          <span>{t('database.timeline.end')}</span>
          <Select
            aria-label={t('database.timeline.end')}
            value={endProperty?.id ?? ''}
            options={[
              option('', t('database.timeline.noEnd')),
              ...dates.filter((p) => p.id !== startProperty.id).map((p) => option(p.id, p.name)),
            ]}
            onChange={(endProperty) =>
              change((d) => updateView(d, view.id, { endProperty: endProperty || undefined }))
            }
          />
        </label>
        <label className="timeline-setting">
          <span>{t('database.timeline.progress')}</span>
          <Select
            aria-label={t('database.timeline.progress')}
            value={progressProperty?.id ?? ''}
            options={[
              option('', t('database.timeline.none')),
              ...numbers.map((p) => option(p.id, p.name)),
            ]}
            onChange={(progressProperty) =>
              change((d) =>
                updateView(d, view.id, { progressProperty: progressProperty || undefined }),
              )
            }
          />
        </label>
        <label className="timeline-setting">
          <span>{t('database.timeline.group')}</span>
          <Select
            aria-label={t('database.timeline.group')}
            value={group?.id ?? ''}
            options={[
              option('', t('database.timeline.none')),
              ...selects.map((p) => option(p.id, p.name)),
            ]}
            onChange={(groupBy) =>
              change((d) => updateView(d, view.id, { groupBy: groupBy || undefined }))
            }
          />
        </label>
        {selfRelations.length > 0 && (
          <label className="timeline-setting">
            <span>{t('database.timeline.dependency')}</span>
            <Select
              aria-label={t('database.timeline.dependency')}
              value={dependency?.id ?? ''}
              options={[
                option('', t('database.timeline.none')),
                ...selfRelations.map((p) => option(p.id, p.name)),
              ]}
              onChange={(next) =>
                change((d) => updateView(d, view.id, { dependency: next || undefined }))
              }
            />
          </label>
        )}
        <span className="spacer" />
        <Select
          aria-label={t('database.timeline.scale')}
          value={scale}
          options={TIMELINE_SCALES.map((s) => option(s, t(`database.timeline.scales.${s}`)))}
          onChange={(next) => change((d) => updateView(d, view.id, { scale: next }))}
        />
        <button type="button" className="btn small" onClick={scrollToToday}>
          {t('database.timeline.today')}
        </button>
      </div>

      <div className="timeline-scroll" ref={scrollRef}>
        <div
          className="timeline-canvas"
          style={{ height: HEADER_HEIGHT + virtualizer.getTotalSize() }}
        >
          <div className="timeline-header" style={{ height: HEADER_HEIGHT }}>
            <div className="timeline-cells head">
              <span className="timeline-name">{t('database.timeline.task')}</span>
              <span className="timeline-date">{t('database.timeline.start')}</span>
              <span className="timeline-date">{endProperty ? t('database.timeline.end') : ''}</span>
              <span className="timeline-duration">{t('database.timeline.duration')}</span>
            </div>
            <div className="timeline-scale" aria-hidden>
              <div className="timeline-scale-top">
                {top.map((s) => (
                  <span key={s.key} style={{ left: s.left * dayWidth, width: s.width * dayWidth }}>
                    {s.label}
                  </span>
                ))}
              </div>
              <div className="timeline-scale-bottom">
                {bottom.map((s) => (
                  <span
                    key={s.key}
                    className={s.weekend ? 'weekend' : undefined}
                    style={{ left: s.left * dayWidth, width: s.width * dayWidth }}
                  >
                    {scale === 'week' ? t('database.timeline.week', { number: s.label }) : s.label}
                  </span>
                ))}
              </div>
            </div>
          </div>
          {links.length > 0 && (
            <DependencyArrows
              links={links}
              items={items}
              rangeStart={range.start}
              dayWidth={dayWidth}
              width={width}
              height={virtualizer.getTotalSize()}
            />
          )}
          {virtualizer.getVirtualItems().map((v) => {
            const item = items[v.index];
            return (
              <div
                key={item.key}
                className={`timeline-row${item.kind === 'group' ? ' group' : ''}`}
                style={{ top: HEADER_HEIGHT + v.start, height: v.size }}
              >
                {renderItem(item)}
              </div>
            );
          })}
        </div>
      </div>
      <div className="timeline-footer">
        <button type="button" className="btn small ghost" onClick={newTask}>
          <Plus size={13} aria-hidden /> {t('database.timeline.newTask')}
        </button>
        <span className="faint timeline-hint">{t('database.timeline.keyboardHint')}</span>
      </div>
    </div>
  );
}

/**
 * Flèches des dépendances (#128) : de la fin de chaque tâche précédente au début de la tâche qui
 * en dépend, en équerre. Une flèche en conflit (la suivante commence trop tôt) est marquée.
 * Les lignes ont une hauteur fixe : leur position se calcule sans mesurer le DOM.
 */
function DependencyArrows({
  links,
  items,
  rangeStart,
  dayWidth,
  width,
  height,
}: {
  links: DependencyLink[];
  items: TimelineItem[];
  rangeStart: Date;
  dayWidth: number;
  width: number;
  height: number;
}) {
  const y = (index: number) => index * ROW_HEIGHT + ROW_HEIGHT / 2;
  const spanAt = (index: number) => {
    const item = items[index];
    return item.kind === 'row' ? item.span : null;
  };
  return (
    <svg
      className="timeline-arrows"
      width={width}
      height={height}
      style={{ top: HEADER_HEIGHT }}
      aria-hidden
    >
      <defs>
        <marker
          id="timeline-arrow"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0L8 4L0 8z" className="timeline-arrow-head" />
        </marker>
        <marker
          id="timeline-arrow-conflict"
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M0 0L8 4L0 8z" className="timeline-arrow-head conflict" />
        </marker>
      </defs>
      {links.map((link) => {
        const from = spanAt(link.from)!;
        const to = spanAt(link.to)!;
        const x1 = from.milestone
          ? (daysBetween(rangeStart, from.start) + 0.5) * dayWidth
          : (daysBetween(rangeStart, from.end) + 1) * dayWidth;
        const x2 = daysBetween(rangeStart, to.start) * dayWidth;
        const [y1, y2] = [y(link.from), y(link.to)];
        const bend = x1 + 8;
        // Assez de place : une équerre ; sinon un détour entre les deux lignes.
        const d =
          x2 >= bend + 4
            ? `M${x1} ${y1}H${bend}V${y2}H${x2}`
            : `M${x1} ${y1}H${bend}V${(y1 + y2) / 2}H${x2 - 10}V${y2}H${x2}`;
        return (
          <path
            key={`${link.from}-${link.to}`}
            d={d}
            className={`timeline-arrow${link.conflict ? ' conflict' : ''}`}
            markerEnd={`url(#timeline-arrow${link.conflict ? '-conflict' : ''})`}
          />
        );
      })}
    </svg>
  );
}
