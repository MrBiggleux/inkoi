import type { GoogleEvent } from '@/lib/googleCalendar';
import { isoDate, parseLocalDate } from '@/lib/time';
import { currentLocale, t } from '@/i18n';

/*
 * Évènements Google Agenda dans le calendrier, le panneau des échéances et les rappels :
 * fonctions pures, testées. Les évènements viennent du cache du connecteur (lecture seule).
 */

/** Rappels les plus lointains permis par Google : 4 semaines. */
export const MAX_REMINDER_DAYS = 28;

/**
 * Agenda d'un évènement, pour une infobulle ou une notification. Avec plusieurs comptes, deux
 * agendas peuvent porter le même nom : le compte suit, sauf pour l'agenda principal, qui porte
 * déjà son adresse.
 */
export const eventSourceLabel = (event: GoogleEvent, severalAccounts: boolean) =>
  severalAccounts &&
  event.accountEmail &&
  event.accountEmail !== event.calendarId &&
  event.accountEmail !== event.calendarName
    ? `${event.calendarName} · ${event.accountEmail}`
    : event.calendarName;

/** Début ou fin d'un évènement : une date seule vaut minuit, heure locale. */
export const eventInstant = (value: string) => parseLocalDate(value);

/** Jours (`YYYY-MM-DD`, heure locale) couverts par l'évènement, fin exclusive. */
export function eventDays(event: GoogleEvent, limit = 62): string[] {
  const start = eventInstant(event.start);
  const end = eventInstant(event.end);
  // La fin est exclusive : un évènement de 9 h à minuit ne déborde pas sur le lendemain.
  const last = new Date(Math.max(start.getTime(), end.getTime() - 1));
  const days: string[] = [];
  const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  while (day <= last && days.length < limit) {
    days.push(isoDate(day));
    day.setDate(day.getDate() + 1);
  }
  return days.length ? days : [isoDate(start)];
}

/** Évènements par jour, journées entières d'abord, puis par heure de début. */
export function eventsByDay(events: GoogleEvent[]): Map<string, GoogleEvent[]> {
  const map = new Map<string, GoogleEvent[]>();
  const sorted = [...events].sort(
    (a, b) =>
      Number(b.allDay) - Number(a.allDay) ||
      eventInstant(a.start).getTime() - eventInstant(b.start).getTime() ||
      a.title.localeCompare(b.title),
  );
  for (const event of sorted)
    for (const day of eventDays(event)) map.set(day, [...(map.get(day) ?? []), event]);
  return map;
}

const time = (date: Date) =>
  date.toLocaleTimeString(currentLocale(), { hour: '2-digit', minute: '2-digit' });

const shortDay = (date: Date) =>
  date.toLocaleDateString(currentLocale(), { weekday: 'short', day: 'numeric', month: 'short' });

/** « 09:30 – 10:00 », « Toute la journée », « Jusqu'au mer. 5 nov. »… */
export function eventTimeLabel(event: GoogleEvent, day?: string): string {
  const start = eventInstant(event.start);
  const end = eventInstant(event.end);
  const days = eventDays(event);
  if (event.allDay)
    return days.length > 1
      ? t('googleCalendar.event.until', { day: shortDay(parseLocalDate(days[days.length - 1])) })
      : t('googleCalendar.event.allDay');
  if (days.length > 1) {
    if (day && day !== days[0])
      return day === days[days.length - 1]
        ? t('googleCalendar.event.untilTime', { time: time(end) })
        : t('googleCalendar.event.allDay');
    return `${time(start)} → ${shortDay(end)} ${time(end)}`;
  }
  return `${time(start)} – ${time(end)}`;
}

/** Identifiant d'un rappel : stable d'une synchronisation à l'autre, change si l'heure change. */
export const googleReminderKey = (event: GoogleEvent, minutes: number) =>
  `google:${event.id}:${event.start}:${minutes}`;

export interface GoogleReminder {
  event: GoogleEvent;
  minutes: number;
  key: string;
}

/**
 * Rappels à déclencher : échus, pas encore envoyés, et seulement si l'évènement n'est pas
 * terminé (et au plus un jour après l'heure prévue, comme ceux des bases de données).
 */
export function dueGoogleReminders(
  events: GoogleEvent[],
  now: Date,
  fired: Set<string>,
): GoogleReminder[] {
  const due: GoogleReminder[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    const start = eventInstant(event.start).getTime();
    const end = eventInstant(event.end).getTime();
    if (end <= now.getTime() && end > start) continue;
    for (const minutes of event.reminders) {
      const key = googleReminderKey(event, minutes);
      const delta = now.getTime() - (start - minutes * 60_000);
      if (delta < 0 || delta >= 24 * 3600_000 || fired.has(key) || seen.has(key)) continue;
      seen.add(key);
      due.push({ event, minutes, key });
    }
  }
  return due;
}

/** « dans 10 minutes », « maintenant », « demain à 09:00 »… pour une notification. */
export function reminderLabel(event: GoogleEvent, now: Date): string {
  const start = eventInstant(event.start);
  if (event.allDay) {
    const today = isoDate(now);
    return event.start === today ? t('googleCalendar.event.today') : shortDay(start);
  }
  const minutes = Math.round((start.getTime() - now.getTime()) / 60_000);
  if (minutes <= 0) return t('googleCalendar.event.now');
  if (minutes < 60) return t('googleCalendar.event.inMinutes', { count: minutes });
  return isoDate(start) === isoDate(now)
    ? t('googleCalendar.event.at', { time: time(start) })
    : t('googleCalendar.event.dayAt', { day: shortDay(start), time: time(start) });
}

export type GoogleBucket = 'today' | 'tomorrow' | 'week';

/** Titre de chaque groupe, lu dans la langue courante à chaque accès (accesseurs). */
export const GOOGLE_BUCKET_LABELS: Readonly<Record<GoogleBucket, string>> = {
  get today() {
    return t('googleCalendar.buckets.today');
  },
  get tomorrow() {
    return t('googleCalendar.buckets.tomorrow');
  },
  get week() {
    return t('googleCalendar.buckets.week');
  },
};

/** Évènements du jour (pas encore terminés) et des 7 prochains jours, par groupe. */
export function upcomingGroups(
  events: GoogleEvent[],
  now: Date,
): { bucket: GoogleBucket; events: GoogleEvent[] }[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayOffset = (event: GoogleEvent) => {
    const start = eventInstant(event.start);
    // Un évènement commencé avant aujourd'hui et encore en cours compte pour aujourd'hui.
    const first = start < today ? today : start;
    const day = new Date(first.getFullYear(), first.getMonth(), first.getDate());
    return Math.round((day.getTime() - today.getTime()) / 86_400_000);
  };
  const groups: Record<GoogleBucket, GoogleEvent[]> = { today: [], tomorrow: [], week: [] };
  const sorted = [...events].sort(
    (a, b) => eventInstant(a.start).getTime() - eventInstant(b.start).getTime(),
  );
  for (const event of sorted) {
    if (eventInstant(event.end) <= now) continue;
    const offset = dayOffset(event);
    if (offset < 0 || offset >= 7) continue;
    groups[offset === 0 ? 'today' : offset === 1 ? 'tomorrow' : 'week'].push(event);
  }
  return (['today', 'tomorrow', 'week'] as const)
    .map((bucket) => ({ bucket, events: groups[bucket] }))
    .filter((g) => g.events.length > 0);
}
