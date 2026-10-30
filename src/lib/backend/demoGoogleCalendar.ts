import type {
  GoogleCalendarChoice,
  GoogleCalendarConfig,
  GoogleCalendarFeed,
  GoogleEvent,
} from '../googleCalendar';
import { GOOGLE_CALENDAR_COLORS as COLORS } from '../../features/theme/contentColors';
import { BackendError } from './errors';

/*
 * Google Agenda simulé pour le moteur de démonstration (`demo.ts`) : un compte « connecté »,
 * trois agendas et des évènements placés autour d'aujourd'hui, pour que le calendrier et les
 * rappels aient toujours quelque chose à montrer. Aucune requête ne part vers Google.
 *
 * Chargé avec `demo.ts` : n'importe que des types, `errors.ts` et des constantes sans dépendance
 * vers `backend` (scripts/check-bundle.mjs).
 */

const ID = 'google-calendar';

/** Couleurs des agendas telles que Google les renvoie : données du contenu, pas du thème. */
const CALENDARS: GoogleCalendarChoice[] = [
  {
    id: 'camille.martin@gmail.com',
    name: 'Camille',
    color: COLORS.peacock,
    selected: true,
    primary: true,
  },
  {
    id: 'famille@group.calendar.google.com',
    name: 'Famille',
    color: COLORS.basil,
    selected: true,
    primary: false,
  },
  {
    id: 'fr.french#holiday@group.v.calendar.google.com',
    name: 'Jours fériés en France',
    color: COLORS.tomato,
    selected: true,
    primary: false,
  },
];

const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** Jour `offset` à partir d'aujourd'hui, à l'heure locale `hh:mm`. */
function at(offset: number, hour: number, minute = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  d.setHours(hour, minute, 0, 0);
  return d;
}

function event(
  calendar: GoogleCalendarChoice | { id: string; name: string; color: null },
  id: string,
  title: string,
  start: Date,
  minutes: number,
  extra: Partial<GoogleEvent> = {},
): GoogleEvent {
  const source = 'primary' in calendar ? 'google' : 'ical';
  return {
    id: `${source}:${calendar.id}:${id}`,
    source,
    calendarId: calendar.id,
    calendarName: calendar.name,
    color: calendar.color,
    title,
    location: null,
    url: source === 'google' ? `https://calendar.google.com/calendar/r/eventedit/${id}` : null,
    start: start.toISOString(),
    end: new Date(start.getTime() + minutes * 60_000).toISOString(),
    allDay: false,
    reminders: [10],
    tentative: false,
    ...extra,
  };
}

function allDay(
  calendar: GoogleCalendarChoice,
  id: string,
  title: string,
  first: Date,
  days: number,
): GoogleEvent {
  const end = new Date(first);
  end.setDate(end.getDate() + days);
  return {
    ...event(calendar, id, title, first, 0),
    start: day(first),
    end: day(end),
    allDay: true,
    reminders: [],
  };
}

/** Évènements de démonstration, recalculés à chaque lecture (autour d'aujourd'hui). */
export function demoGoogleEvents(
  feeds: GoogleCalendarFeed[] = [],
  started = new Date(),
): GoogleEvent[] {
  const [me, family, holidays] = CALENDARS;
  // Un rendez-vous 6 minutes après le lancement de la démo, avec un rappel 5 minutes avant : un
  // rappel Google Agenda sonne ainsi peu après le chargement, une seule fois (heure fixe).
  const soon = new Date(started.getTime() + 6 * 60_000);
  soon.setSeconds(0, 0);
  const events: GoogleEvent[] = [
    event(me, 'appel', 'Appel avec le client Acme', soon, 30, {
      reminders: [5],
      location: 'Google Meet',
    }),
    event(me, 'point', 'Point d’équipe', at(0, 9, 30), 30, { location: 'Salle Rivoli' }),
    event(me, 'dejeuner', 'Déjeuner avec Léa', at(-1, 12, 30), 90),
    event(me, 'dentiste', 'Dentiste', at(1, 14), 45, { reminders: [60, 15] }),
    event(me, 'revue', 'Revue de sprint', at(2, 10), 60, { tentative: true }),
    allDay(me, 'seminaire', 'Séminaire à Lyon', at(3, 0), 3),
    event(family, 'anniv', 'Anniversaire de Noah', at(5, 19), 180, { reminders: [1440] }),
  ];
  // Cours de piano chaque mercredi à 18 h (occurrences d'une série, comme `singleEvents`).
  const wednesday = at((3 - new Date().getDay() + 7) % 7, 18);
  for (let week = -1; week < 10; week++) {
    const start = new Date(wednesday);
    start.setDate(start.getDate() + week * 7);
    events.push(event(family, `piano_${day(start)}`, 'Cours de piano', start, 60));
  }
  const year = new Date().getFullYear();
  for (const y of [year, year + 1])
    for (const [month, date, title] of [
      [0, 1, 'Jour de l’an'],
      [4, 1, 'Fête du Travail'],
      [6, 14, 'Fête nationale'],
      [10, 1, 'Toussaint'],
      [10, 11, 'Armistice'],
      [11, 25, 'Noël'],
    ] as const)
      events.push(
        allDay(holidays, `ferie_${y}${month}${date}`, title, new Date(y, month, date), 1),
      );
  // Adresses iCal ajoutées dans les réglages : une séance chaque samedi à 10 h.
  for (const feed of feeds) {
    const saturday = at((6 - new Date().getDay() + 7) % 7, 10);
    for (let week = 0; week < 8; week++) {
      const start = new Date(saturday);
      start.setDate(start.getDate() + week * 7);
      events.push(
        event(
          { id: feed.id, name: feed.name, color: null },
          `seance_${week}`,
          `${feed.name} : séance`,
          start,
          90,
          {
            reminders: [30],
          },
        ),
      );
    }
  }
  return events;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Connecteur Google Agenda simulé : mêmes actions et mêmes réponses que le cœur Rust. */
export function createDemoGoogleCalendar() {
  const state = {
    clientId: '123456789-demo.apps.googleusercontent.com',
    hasSecret: true,
    connected: true,
    calendars: CALENDARS.map((c) => ({ ...c })),
    feeds: [] as GoogleCalendarFeed[],
    lastSync: null as string | null,
    connecting: null as { cancelled: boolean } | null,
    started: new Date(),
  };

  const config = (): GoogleCalendarConfig => ({
    client: { id: state.clientId, secret: '', hasSecret: state.hasSecret },
    account: state.connected ? { email: CALENDARS[0].id, hasToken: true } : null,
    calendars: state.connected ? structuredClone(state.calendars) : [],
    feeds: state.feeds.map((f) => ({ ...f, secret: '', hasSecret: true })),
    connected: state.connected,
  });

  const selected = () =>
    new Set([
      ...(state.connected ? state.calendars.filter((c) => c.selected).map((c) => c.id) : []),
      ...state.feeds.map((f) => f.id),
    ]);

  return {
    config,

    setConfig(input: GoogleCalendarConfig): GoogleCalendarConfig {
      const clientId = input.client?.id?.trim() ?? '';
      if (clientId && !clientId.endsWith('.apps.googleusercontent.com'))
        throw new BackendError('invalidInput', undefined, 'identifiant client inattendu');
      if (clientId !== state.clientId) {
        // Comme le cœur : un autre client déconnecte le compte.
        state.connected = false;
        state.hasSecret = false;
      }
      state.clientId = clientId;
      if (input.client?.secret) state.hasSecret = true;
      for (const choice of input.calendars ?? []) {
        const calendar = state.calendars.find((c) => c.id === choice.id);
        if (calendar) calendar.selected = choice.selected;
      }
      state.feeds = (input.feeds ?? []).map((feed, index) => {
        const old = state.feeds.find((f) => f.id && f.id === feed.id);
        if (
          !old &&
          !/^(https|webcal):\/\/calendar\.google\.com\/calendar\/ical\//.test(feed.secret)
        )
          throw new BackendError('invalidInput', undefined, 'adresse iCal inattendue');
        return {
          id: old?.id ?? `feed-${index + 1}-${Date.now().toString(36)}`,
          name: feed.name?.trim() || 'Agenda iCal',
          secret: '',
        };
      });
      return config();
    },

    async invoke(action: string, input: Record<string, unknown>): Promise<unknown> {
      switch (action) {
        case 'connect': {
          if (!state.clientId)
            throw new BackendError('connectorFailed', ID, 'indiquez d’abord l’identifiant client');
          // La démo « revient » du navigateur d'elle-même, sauf si l'on annule.
          const run = { cancelled: false };
          state.connecting = run;
          for (let i = 0; i < 15 && !run.cancelled; i++) await wait(100);
          state.connecting = null;
          if (run.cancelled) throw new BackendError('connectorFailed', ID, 'connexion annulée');
          state.connected = true;
          return config();
        }
        case 'cancel_connect':
          if (state.connecting) state.connecting.cancelled = true;
          return null;
        case 'disconnect':
          state.connected = false;
          return { ...config(), revoked: true };
        case 'calendars':
          if (!state.connected)
            throw new BackendError('connectorFailed', ID, 'compte non connecté');
          return config();
        case 'sync':
          await wait(300);
          state.lastSync = new Date().toISOString();
          return { lastSync: state.lastSync, errors: [], connected: state.connected };
        case 'events': {
          const from = new Date(
            String(input.from ?? new Date(Date.now() - 86_400_000).toISOString()),
          );
          const to = new Date(
            String(input.to ?? new Date(from.getTime() + 31 * 86_400_000).toISOString()),
          );
          const shown = selected();
          const instant = (value: string) =>
            new Date(value.length === 10 ? `${value}T00:00:00` : value).getTime();
          const events = demoGoogleEvents(state.feeds, state.started)
            .filter((e) => shown.has(e.calendarId))
            .filter((e) => instant(e.start) < to.getTime() && instant(e.end) > from.getTime())
            .sort((a, b) => instant(a.start) - instant(b.start));
          return { events, lastSync: state.lastSync };
        }
        default:
          throw new BackendError('connectorActionNotFound', action);
      }
    },
  };
}
