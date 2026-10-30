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
import { eventDays, eventsByDay, eventTimeLabel } from '@/features/googleCalendar/agenda';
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
import type { Property, Row } from './model';
import { addProperty, addRow, setCell, updateView } from './ops';
import { isRowDone } from './agenda';
import { titleProperty } from './values';
import { Select } from '@/bestiaire/Select';
import { useLocale } from '@/i18n';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];
/** Liste vide partagée : une case sans évènement garde la même prop d'un rendu à l'autre. */
const NO_EVENTS: GoogleEvent[] = [];

/** 6 semaines complètes (lundi → dimanche) couvrant le mois. */
function monthGrid(year: number, month: number): Date[] {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(year, month, 1 - offset + i));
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
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: row.id });
  const title = titleProperty(db);
  const value = String(row.cells[property.id]);
  const done = isRowDone(db, row);
  return (
    <button
      ref={setNodeRef}
      className={`event-chip${done ? ' done' : ''}${isDragging ? ' dragging' : ''}`}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      {...attributes}
      {...listeners}
      onClick={(e) => {
        e.stopPropagation();
        openRow(row.id);
      }}
    >
      {value.includes('T') && <span className="event-time">{value.slice(11, 16)}</span>}
      <span>{String(row.cells[title.id] ?? '') || 'Sans titre'}</span>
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
  const first = eventDays(event)[0] === day;
  const label = eventTimeLabel(event, day);
  const url = event.url;
  return (
    <button
      type="button"
      className={`event-chip gcal-chip${event.allDay ? ' all-day' : ''}${first ? '' : ' continued'}${event.tentative ? ' tentative' : ''}`}
      style={{ '--gcal-color': event.color ?? undefined } as CSSProperties}
      title={`${event.title} · ${label} · ${event.calendarName}`}
      aria-label={`${event.title}, ${label}, ${event.calendarName} (Google Agenda)`}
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
        <button className="icon-btn small day-add" title="Ajouter" onClick={add}>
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
  const [cursor, setCursor] = useState(() => initialMonth(rows, view.dateProperty));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 6 } }),
  );
  const dates = db.properties.filter((p) => p.type === 'date');
  const property = dates.find((p) => p.id === view.dateProperty) ?? dates[0];
  // Google Agenda en surimpression : bascule propre à la vue, visible si le connecteur a un
  // compte connecté ou une adresse iCal.
  const googleAvailable = useGoogleCalendar((s) => s.enabled && hasGoogleSources(s.config));
  const showGoogle = googleAvailable && !!view.googleCalendar;
  const google = useGoogleEvents(showGoogle, cursor.year, cursor.month);

  const byDay = useMemo(() => {
    const map = new Map<string, Row[]>();
    if (!property) return map;
    for (const row of rows) {
      const value = row.cells[property.id];
      if (typeof value !== 'string' || !value) continue;
      const day = value.slice(0, 10);
      map.set(day, [...(map.get(day) ?? []), row]);
    }
    for (const list of map.values())
      list.sort((a, b) => String(a.cells[property.id]).localeCompare(String(b.cells[property.id])));
    return map;
  }, [rows, property]);

  if (!property) {
    return (
      <div className="view-empty">
        <p>Le calendrier place les lignes selon une propriété de type « Date ».</p>
        <button
          className="btn primary"
          onClick={() =>
            change((d) => {
              const [next, date] = addProperty(d, 'date', 'Date');
              return updateView(next, view.id, { dateProperty: date.id });
            })
          }
        >
          Créer une propriété « Date »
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
        <button className="icon-btn" title="Mois précédent" onClick={() => shift(-1)}>
          <ChevronLeft size={16} />
        </button>
        <button
          className="btn small"
          onClick={() => {
            const now = new Date();
            setCursor({ year: now.getFullYear(), month: now.getMonth() });
          }}
        >
          Aujourd'hui
        </button>
        <button className="icon-btn" title="Mois suivant" onClick={() => shift(1)}>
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
            <CalendarDays size={12} aria-hidden /> Afficher Google Agenda
          </button>
        )}
        {dates.length > 1 && (
          <Select
            value={property.id}
            aria-label="Propriété de date"
            onChange={(dateProperty) => change((d) => updateView(d, view.id, { dateProperty }))}
            options={dates.map((p) => ({ value: p.id, label: p.name }))}
          />
        )}
        {undated > 0 && <span className="faint">{undated} sans date</span>}
      </div>
      <div className="calendar-weekdays">
        {WEEKDAYS.map((d) => (
          <span key={d}>{d}</span>
        ))}
      </div>
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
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
