import {
  DndContext,
  PointerSensor,
  TouchSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  eventDays,
  eventsByDay,
  eventSourceLabel,
  eventTimeLabel,
} from '@/features/googleCalendar/agenda';
import '@/features/googleCalendar/googleCalendar.css';
import {
  googleCalendarEvents,
  hasGoogleSources,
  useGoogleCalendar,
  type GoogleEvent,
} from '@/lib/googleCalendar';
import { openExternal } from '@/lib/links';
import { isoDate } from '@/lib/time';
import { useGoogleCalendarWatch } from '@/store/googleCalendarWatch';
import { useDatabase } from './context';
import { rowOpener } from './rowOpener';
import type { Property, Row } from './model';
import { addProperty, addRow, setCell, updateView } from './ops';
import { isRowDone } from './agenda';
import { RowIcon } from './RowIcon';
import { titleProperty } from './values';
import { Select } from '@/bestiaire/Select';
import { useLocale, useT } from '@/i18n';
import { cancelLongPress } from '@/app/pageOpener';

/** Jours de la semaine abrégés (lundi → dimanche) dans la langue de l'interface : « Lun », « Mon »… */
function weekdays(locale: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short' });
  // Le 5 janvier 2026 est un lundi.
  return Array.from({ length: 7 }, (_, i) => {
    const name = format.format(new Date(2026, 0, 5 + i)).replace(/\.$/, '');
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  });
}
/** Liste vide partagée : une case sans évènement garde la même prop d'un rendu à l'autre. */
const NO_EVENTS: GoogleEvent[] = [];

/** 6 semaines complètes (lundi → dimanche) couvrant le mois. */
function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - offset + i));
}

/** Mois courant, ou celui de la prochaine échéance si le mois courant est vide. */
/** Propriété « date » de la vue, sinon la première de la base. */
function datePropertyId(properties: Property[], chosen: string | undefined): string | undefined {
  const dates = properties.filter((p) => p.type === 'date');
  return (dates.find((p) => p.id === chosen) ?? dates[0])?.id;
}

/**
 * Lignes datées par jour (`YYYY-MM-DD`), dans l'ordre de leur date et heure. Fonction pure hors
 * du composant : React Compiler garde ainsi la mémorisation de `useMemo`.
 */
function rowsByDay(rows: Row[], propertyId: string | undefined): Map<string, Row[]> {
  const map = new Map<string, Row[]>();
  if (!propertyId) return map;
  const when = (row: Row) => String(row.cells[propertyId]);
  const dated = rows
    .filter((row) => typeof row.cells[propertyId] === 'string' && row.cells[propertyId])
    .toSorted((a, b) => when(a).localeCompare(when(b)));
  for (const row of dated) {
    const day = when(row).slice(0, 10);
    map.set(day, [...(map.get(day) ?? []), row]);
  }
  return map;
}

/** Mois courant, ou celui de la prochaine échéance si le mois courant est vide. */
function initialMonth(rows: Row[], propertyId: string | undefined) {
  const now = new Date();
  const current = isoDate(now).slice(0, 7);
  const dates = propertyId
    ? rows
        .map((r) => r.cells[propertyId])
        .filter((v): v is string => typeof v === 'string' && !!v)
        .sort()
    : [];
  const target = dates.some((d) => d.startsWith(current))
    ? null
    : dates.find((d) => d.slice(0, 7) > current);
  return target
    ? { year: Number(target.slice(0, 4)), month: Number(target.slice(5, 7)) - 1 }
    : { year: now.getFullYear(), month: now.getMonth() };
}

function EventChip({ row, property }: { row: Row; property: Property }) {
  const { db, openRow } = useDatabase();
  const t = useT();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: row.id });
  const title = titleProperty(db);
  const value = String(row.cells[property.id]);
  const done = isRowDone(db, row);
  const gestures = rowOpener(openRow, row.id);
  return (
    <button
      ref={setNodeRef}
      className={`event-chip${done ? ' done' : ''}${isDragging ? ' dragging' : ''}`}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      {...attributes}
      {...listeners}
      {...gestures}
      onClick={(e) => {
        // Le jour, dessous, ne s'ouvre pas en plus ; Ctrl/⌘ + clic : nouvel onglet (`rowOpener`).
        e.stopPropagation();
        gestures.onClick(e);
      }}
      // Le glisser au doigt (dnd-kit) d'abord, puis l'appui long, que le glisser annule.
      onTouchStart={(e) => {
        listeners?.onTouchStart?.(e);
        gestures.onTouchStart(e);
      }}
    >
      {value.includes('T') && <span className="event-time">{value.slice(11, 16)}</span>}
      <RowIcon icon={row.icon} size={12} />
      <span>{String(row.cells[title.id] ?? '') || t('database.untitled')}</span>
    </button>
  );
}

/**
 * Évènement Google Agenda dans une case : lecture seule (ni glisser, ni fiche), ouvert dans
 * Google Agenda. Un évènement sur plusieurs jours a une puce par jour, en pointillé après le
 * premier.
 *
 * Astuce React : `memo` évite de redessiner les puces quand la case se redessine (survol du
 * glisser-déposer) ; les props restent stables (même objet évènement, même jour).
 */
const GoogleChip = memo(function GoogleChip({ event, day }: { event: GoogleEvent; day: string }) {
  const t = useT();
  const first = eventDays(event)[0] === day;
  const label = eventTimeLabel(event, day);
  // Plusieurs comptes : l'infobulle dit aussi de quel compte vient l'agenda.
  const source = eventSourceLabel(
    event,
    useGoogleCalendar((s) => s.config.accounts.length > 1),
  );
  const url = event.url;
  return (
    <button
      type="button"
      className={`event-chip gcal-chip${event.allDay ? ' all-day' : ''}${first ? '' : ' continued'}${event.tentative ? ' tentative' : ''}`}
      style={{ '--gcal-color': event.color ?? undefined } as CSSProperties}
      title={`${event.title} · ${label} · ${source}`}
      aria-label={t('database.calendar.googleEvent', {
        title: event.title,
        when: label,
        calendar: source,
      })}
      disabled={!url}
      onDoubleClick={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (url) void openExternal(url);
      }}
    >
      {!event.allDay && first && <span className="event-time">{label.slice(0, 5)}</span>}
      <span>{event.title}</span>
    </button>
  );
});

/**
 * Évènements Google Agenda des 6 semaines affichées, lus dans le cache du connecteur (aucune
 * requête réseau, lisible hors ligne) et relus après chaque synchronisation.
 */
function useGoogleEvents(show: boolean, year: number, month: number): Map<string, GoogleEvent[]> {
  const version = useGoogleCalendarWatch((s) => s.version);
  const [events, setEvents] = useState<GoogleEvent[]>([]);
  useEffect(() => {
    if (!show) return;
    let cancelled = false;
    const grid = monthGrid(year, month);
    const end = new Date(grid[grid.length - 1]);
    end.setDate(end.getDate() + 1);
    googleCalendarEvents(grid[0], end).then(
      ({ events }) => !cancelled && setEvents(events),
      () => !cancelled && setEvents([]),
    );
    return () => {
      cancelled = true;
    };
  }, [show, year, month, version]);
  return useMemo(() => eventsByDay(show ? events : []), [events, show]);
}

function Day({
  date,
  month,
  rows,
  property,
  google,
}: {
  date: Date;
  month: number;
  rows: Row[];
  property: Property;
  google: GoogleEvent[];
}) {
  const { change, openRow } = useDatabase();
  const t = useT();
  const key = isoDate(date);
  const { setNodeRef, isOver } = useDroppable({ id: key });
  const today = key === isoDate(new Date());

  const add = () => {
    let id = '';
    change((d) => {
      const [next, row] = addRow(d, { [property.id]: property.withTime ? `${key}T09:00` : key });
      id = row.id;
      return next;
    });
    openRow(id);
  };

  return (
    <div
      ref={setNodeRef}
      className={`day${date.getMonth() !== month ? ' outside' : ''}${today ? ' today' : ''}${isOver ? ' over' : ''}`}
      onDoubleClick={add}
    >
      <div className="day-head">
        <span className="day-number">{date.getDate()}</span>
        <button className="icon-btn small day-add" title={t('database.add')} onClick={add}>
          <Plus size={12} />
        </button>
      </div>
      <div className="day-events">
        {google
          .filter((e) => e.allDay)
          .map((event) => (
            <GoogleChip key={event.id} event={event} day={key} />
          ))}
        {rows.map((row) => (
          <EventChip key={row.id} row={row} property={property} />
        ))}
        {google
          .filter((e) => !e.allDay)
          .map((event) => (
            <GoogleChip key={event.id} event={event} day={key} />
          ))}
      </div>
    </div>
  );
}

export function CalendarView() {
  const { db, view, rows, change } = useDatabase();
  const locale = useLocale();
  const t = useT();
  const weekdayNames = useMemo(() => weekdays(locale), [locale]);
  const [cursor, setCursor] = useState(() => initialMonth(rows, view.dateProperty));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
  );
  const propertyId = datePropertyId(db.properties, view.dateProperty);
  const property = db.properties.find((p) => p.id === propertyId);
  const dates = db.properties.filter((p) => p.type === 'date');
  // Google Agenda en surimpression : bascule propre à la vue, visible si le connecteur a un
  // compte connecté ou une adresse iCal.
  const googleAvailable = useGoogleCalendar((s) => s.enabled && hasGoogleSources(s.config));
  const showGoogle = googleAvailable && !!view.googleCalendar;
  const google = useGoogleEvents(showGoogle, cursor.year, cursor.month);

  const byDay = useMemo(() => rowsByDay(rows, propertyId), [rows, propertyId]);

  if (!property) {
    return (
      <div className="view-empty">
        <p>{t('database.calendar.emptyHint')}</p>
        <button
          className="btn primary"
          onClick={() =>
            change((d) => {
              const [next, date] = addProperty(d, 'date', t('database.defaults.date'));
              return updateView(next, view.id, { dateProperty: date.id });
            })
          }
        >
          {t('database.calendar.createDate')}
        </button>
      </div>
    );
  }

  const shift = (delta: number) =>
    setCursor(({ year, month }) => {
      const d = new Date(year, month + delta, 1);
      return { year: d.getFullYear(), month: d.getMonth() };
    });

  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over) return;
    const row = db.rows.find((r) => r.id === active.id);
    const previous = row ? String(row.cells[property.id] ?? '') : '';
    // Conserve l'heure en changeant de jour.
    const next = previous.includes('T') ? `${over.id}${previous.slice(10)}` : String(over.id);
    if (row && next !== previous) change((d) => setCell(d, row.id, property.id, next));
  };

  const label = new Date(cursor.year, cursor.month, 1).toLocaleDateString(locale, {
    month: 'long',
    year: 'numeric',
  });
  const undated = rows.filter((r) => !r.cells[property.id]).length;

  return (
    <div className="calendar">
      <div className="calendar-head">
        <h3>{label}</h3>
        <button
          className="icon-btn"
          title={t('database.calendar.previousMonth')}
          onClick={() => shift(-1)}
        >
          <ChevronLeft size={16} />
        </button>
        <button
          className="btn small"
          onClick={() => {
            const now = new Date();
            setCursor({ year: now.getFullYear(), month: now.getMonth() });
          }}
        >
          {t('database.today')}
        </button>
        <button
          className="icon-btn"
          title={t('database.calendar.nextMonth')}
          onClick={() => shift(1)}
        >
          <ChevronRight size={16} />
        </button>
        <span className="spacer" />
        {googleAvailable && (
          <button
            type="button"
            className={`chip calendar-google-toggle${showGoogle ? ' on' : ''}`}
            aria-pressed={showGoogle}
            onClick={() =>
              change((d) => updateView(d, view.id, { googleCalendar: !view.googleCalendar }))
            }
          >
            <CalendarDays size={12} aria-hidden /> {t('database.calendar.showGoogle')}
          </button>
        )}
        {dates.length > 1 && (
          <Select
            value={property.id}
            aria-label={t('database.calendar.dateProperty')}
            onChange={(dateProperty) => change((d) => updateView(d, view.id, { dateProperty }))}
            options={dates.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        {undated > 0 && (
          <span className="faint">{t('database.calendar.undated', { count: undated })}</span>
        )}
      </div>
      <div className="calendar-weekdays">
        {weekdayNames.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <DndContext sensors={sensors} onDragStart={cancelLongPress} onDragEnd={onDragEnd}>
        <div className="calendar-grid">
          {monthGrid(cursor.year, cursor.month).map((date) => (
            <Day
              key={isoDate(date)}
              date={date}
              month={cursor.month}
              rows={byDay.get(isoDate(date)) ?? []}
              property={property}
              google={google.get(isoDate(date)) ?? NO_EVENTS}
            />
          ))}
        </div>
      </DndContext>
    </div>
  );
}
