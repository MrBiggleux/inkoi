import { describe, expect, it } from 'vitest';
import type { GoogleEvent } from '@/lib/googleCalendar';
import {
  dueGoogleReminders,
  eventDays,
  eventsByDay,
  eventSourceLabel,
  eventTimeLabel,
  googleReminderKey,
  reminderLabel,
  upcomingGroups,
} from './agenda';

/** Heure locale `YYYY-MM-DDTHH:mm` en RFC 3339, comme l'API (le fuseau des tests importe peu). */
const local = (value: string) => new Date(value).toISOString();

function event(patch: Partial<GoogleEvent>): GoogleEvent {
  return {
    id: 'google:moi@gmail.com:a',
    source: 'google',
    accountId: 'account-1',
    accountEmail: 'moi@gmail.com',
    calendarId: 'moi@gmail.com',
    calendarName: 'Moi',
    color: null,
    title: 'Réunion',
    location: null,
    url: 'https://www.google.com/calendar/event?eid=a',
    start: local('2026-11-02T09:00'),
    end: local('2026-11-02T10:00'),
    allDay: false,
    reminders: [10],
    tentative: false,
    ...patch,
  };
}

describe('évènements Google Agenda', () => {
  it('agenda affiché : le compte suit quand plusieurs comptes sont connectés', () => {
    const shared = event({
      calendarId: 'famille@group.calendar.google.com',
      calendarName: 'Famille',
    });
    expect(eventSourceLabel(shared, false)).toBe('Famille');
    expect(eventSourceLabel(shared, true)).toBe('Famille · moi@gmail.com');
    // L'agenda principal porte déjà l'adresse du compte ; une adresse iCal n'a pas de compte.
    expect(eventSourceLabel(event({}), true)).toBe('Moi');
    const feed = event({
      source: 'ical',
      accountId: null,
      accountEmail: null,
      calendarName: 'Chorale',
    });
    expect(eventSourceLabel(feed, true)).toBe('Chorale');
  });

  it('jours couverts : fin exclusive, journées entières et plusieurs jours', () => {
    expect(eventDays(event({}))).toEqual(['2026-11-02']);
    expect(eventDays(event({ allDay: true, start: '2026-11-11', end: '2026-11-12' }))).toEqual([
      '2026-11-11',
    ]);
    expect(eventDays(event({ allDay: true, start: '2026-11-05', end: '2026-11-08' }))).toEqual([
      '2026-11-05',
      '2026-11-06',
      '2026-11-07',
    ]);
    // De 22 h à minuit : pas de débordement sur le lendemain.
    expect(
      eventDays(event({ start: local('2026-11-02T22:00'), end: local('2026-11-03T00:00') })),
    ).toEqual(['2026-11-02']);
    expect(
      eventDays(event({ start: local('2026-11-02T22:00'), end: local('2026-11-03T01:00') })),
    ).toEqual(['2026-11-02', '2026-11-03']);
  });

  it('par jour : journées entières d’abord, puis par heure', () => {
    const late = event({ id: 'b', title: 'Tard', start: local('2026-11-02T18:00') });
    const allDay = event({
      id: 'c',
      title: 'Férié',
      allDay: true,
      start: '2026-11-02',
      end: '2026-11-03',
    });
    const map = eventsByDay([late, event({}), allDay]);
    expect(map.get('2026-11-02')!.map((e) => e.title)).toEqual(['Férié', 'Réunion', 'Tard']);
  });

  it('libellés d’heure', () => {
    expect(eventTimeLabel(event({}))).toBe('09:00 – 10:00');
    expect(eventTimeLabel(event({ allDay: true, start: '2026-11-11', end: '2026-11-12' }))).toBe(
      'Toute la journée',
    );
    const multi = event({ start: local('2026-11-02T22:00'), end: local('2026-11-04T08:00') });
    expect(eventTimeLabel(multi, '2026-11-03')).toBe('Toute la journée');
    expect(eventTimeLabel(multi, '2026-11-04')).toBe("Jusqu'à 08:00");
  });

  it('un rappel ne sonne qu’une fois, même après plusieurs synchronisations', () => {
    const fired = new Set<string>();
    const now = new Date('2026-11-02T08:52');
    const first = dueGoogleReminders([event({})], now, fired);
    expect(first.map((r) => r.minutes)).toEqual([10]);
    first.forEach((r) => fired.add(r.key));
    // La synchronisation suivante renvoie le même évènement (nouvel objet) : rien ne ressonne.
    expect(dueGoogleReminders([event({})], new Date('2026-11-02T08:55'), fired)).toEqual([]);
    // Doublon dans la même liste (deux lectures fusionnées) : un seul rappel.
    expect(dueGoogleReminders([event({}), event({})], now, new Set())).toHaveLength(1);
    // Évènement déplacé : nouvelle heure, nouveau rappel.
    const moved = event({ start: local('2026-11-02T09:05'), end: local('2026-11-02T10:00') });
    expect(dueGoogleReminders([moved], new Date('2026-11-02T08:56'), fired)).toHaveLength(1);
    expect(googleReminderKey(moved, 10)).not.toBe(googleReminderKey(event({}), 10));
  });

  it('pas de rappel trop tôt, ni pour un évènement terminé', () => {
    expect(dueGoogleReminders([event({})], new Date('2026-11-02T08:49'), new Set())).toEqual([]);
    expect(dueGoogleReminders([event({})], new Date('2026-11-02T10:01'), new Set())).toEqual([]);
    expect(
      dueGoogleReminders([event({ reminders: [] })], new Date('2026-11-02T08:55'), new Set()),
    ).toEqual([]);
    // Plusieurs rappels : chacun à son heure.
    const two = event({ reminders: [60, 10] });
    expect(
      dueGoogleReminders([two], new Date('2026-11-02T08:30'), new Set()).map((r) => r.minutes),
    ).toEqual([60]);
  });

  it('texte de la notification', () => {
    expect(reminderLabel(event({}), new Date('2026-11-02T08:50'))).toBe('dans 10 minutes');
    expect(reminderLabel(event({}), new Date('2026-11-02T09:00'))).toBe('maintenant');
  });

  it('panneau des échéances : aujourd’hui (pas encore fini), demain, 7 jours', () => {
    const now = new Date('2026-11-02T09:30');
    const groups = upcomingGroups(
      [
        event({ id: 'passe', start: local('2026-11-02T07:00'), end: local('2026-11-02T08:00') }),
        event({ id: 'encours' }),
        event({ id: 'demain', start: local('2026-11-03T09:00'), end: local('2026-11-03T10:00') }),
        event({ id: 'semaine', allDay: true, start: '2026-11-06', end: '2026-11-07' }),
        event({ id: 'loin', start: local('2026-11-20T09:00'), end: local('2026-11-20T10:00') }),
        event({ id: 'seminaire', allDay: true, start: '2026-11-01', end: '2026-11-04' }),
      ],
      now,
    );
    expect(groups.map((g) => [g.bucket, g.events.map((e) => e.id)])).toEqual([
      ['today', ['seminaire', 'encours']],
      ['tomorrow', ['demain']],
      ['week', ['semaine']],
    ]);
  });
});
