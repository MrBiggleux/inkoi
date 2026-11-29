import type {
  GoogleAccessRole,
  GoogleCalendarAccount,
  GoogleCalendarChoice,
  GoogleCalendarConfig,
  GoogleCalendarFeed,
  GoogleEvent,
} from '../googleCalendar';
import { GOOGLE_CALENDAR_COLORS as COLORS } from '../../features/theme/contentColors';
import { BackendError } from './errors';

/*
 * Google Agenda simulé pour le moteur de démonstration (`demo.ts`) : deux comptes « connectés »
 * (personnel et travail), leurs agendas, dont un agenda partagé visible des deux, et des
 * évènements placés autour d'aujourd'hui, pour que le calendrier et les rappels aient toujours
 * quelque chose à montrer. Aucune requête ne part vers Google.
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
    accessRole: 'owner',
  },
  {
    id: 'famille@group.calendar.google.com',
    name: 'Famille',
    color: COLORS.basil,
    selected: true,
    primary: false,
    accessRole: 'owner',
  },
  {
    id: 'fr.french#holiday@group.v.calendar.google.com',
    name: 'Jours fériés en France',
    color: COLORS.tomato,
    selected: true,
    primary: false,
    accessRole: 'reader',
  },
];

/** Agendas du compte de travail ; il voit aussi « Famille », partagé avec lui. */
const WORK_CALENDARS: GoogleCalendarChoice[] = [
  {
    id: 'camille@atelier-martin.example',
    name: 'Atelier Martin',
    color: COLORS.grape,
    selected: true,
    primary: true,
    accessRole: 'owner',
  },
  {
    id: 'equipe@group.calendar.google.com',
    name: 'Équipe',
    color: COLORS.banana,
    selected: true,
    primary: false,
    accessRole: 'writer',
  },
  // Partagé en lecture avec le compte de travail : s'il est coché des deux côtés, c'est le
  // compte personnel, propriétaire, qui le lit.
  { ...CALENDARS[1], selected: false, accessRole: 'reader' },
];

/** Agendas d'un troisième compte, que « Ajouter un compte » connecte dans la démo. */
const CLUB_CALENDARS: GoogleCalendarChoice[] = [
  {
    id: 'camille@chorale-des-quais.example',
    name: 'Chorale des quais',
    color: COLORS.flamingo,
    selected: true,
    primary: true,
    accessRole: 'owner',
  },
];

/** Comptes que la démo sait « connecter », dans l'ordre ; les deux premiers le sont d'emblée. */
const ACCOUNTS: GoogleCalendarAccount[] = [
  { id: 'account-1', email: CALENDARS[0].id, hasToken: true, calendars: CALENDARS },
  { id: 'account-2', email: WORK_CALENDARS[0].id, hasToken: true, calendars: WORK_CALENDARS },
  { id: 'account-3', email: CLUB_CALENDARS[0].id, hasToken: true, calendars: CLUB_CALENDARS },
];

/** Qualité de lecture d'un agenda selon le niveau d'accès, comme `access_rank` du cœur. */
const ACCESS_RANK: Record<GoogleAccessRole, number> = {
  owner: 5,
  writer: 4,
  writerWithoutPrivateAccess: 3,
  reader: 2,
  freeBusyReader: 0,
};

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
    // Le compte qui affiche l'agenda est posé à la lecture (`events`).
    accountId: null,
    accountEmail: null,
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
  const [work, team] = WORK_CALENDARS;
  const [club] = CLUB_CALENDARS;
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
    // Compte de travail.
    event(work, 'devis', 'Devis de la librairie', at(0, 15), 60, { location: 'Atelier' }),
    event(work, 'livraison', 'Livraison des présentoirs', at(2, 8, 30), 90),
    event(team, 'atelier', 'Atelier d’équipe', at(4, 14), 120, { reminders: [30] }),
    // Troisième compte, une fois ajouté.
    event(club, 'repetition', 'Répétition générale', at(6, 20), 120, { reminders: [60] }),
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
    accounts: structuredClone(ACCOUNTS.slice(0, 2)),
    feeds: [] as GoogleCalendarFeed[],
    lastSync: null as string | null,
    connecting: null as { cancelled: boolean } | null,
    started: new Date(),
  };

  const config = (): GoogleCalendarConfig => ({
    client: { id: state.clientId, secret: '', hasSecret: state.hasSecret },
    accounts: structuredClone(state.accounts),
    feeds: state.feeds.map((f) => ({ ...f, secret: '', hasSecret: true })),
    connected: state.accounts.some((a) => a.hasToken),
  });

  const account = (input: Record<string, unknown>) => {
    const id = typeof input.accountId === 'string' ? input.accountId : '';
    const found = state.accounts.find((a) => a.id === id);
    if (!found) throw new BackendError('invalidInput', undefined, '`accountId` : compte inconnu');
    return found;
  };

  /**
   * Agendas affichés : un agenda coché dans plusieurs comptes n'y est qu'une fois, sous le
   * compte qui le voit le mieux, le premier à égalité (comme le cœur, qui ne le fait lire que
   * par celui-là).
   */
  const shown = () => {
    const calendars = new Map<
      string,
      { account: GoogleCalendarAccount; name: string; rank: number }
    >();
    for (const account of state.accounts)
      for (const calendar of account.calendars) {
        if (!calendar.selected) continue;
        const rank = ACCESS_RANK[calendar.accessRole ?? 'reader'];
        const current = calendars.get(calendar.id);
        if (!current || rank > current.rank)
          calendars.set(calendar.id, { account, name: calendar.name, rank });
      }
    return calendars;
  };

  return {
    config,

    setConfig(input: GoogleCalendarConfig): GoogleCalendarConfig {
      const clientId = input.client?.id?.trim() ?? '';
      if (clientId && !clientId.endsWith('.apps.googleusercontent.com'))
        throw new BackendError('invalidInput', undefined, 'identifiant client inattendu');
      if (clientId !== state.clientId) {
        // Comme le cœur : un autre client déconnecte tous les comptes.
        state.accounts = [];
        state.hasSecret = false;
      }
      state.clientId = clientId;
      if (input.client?.secret) state.hasSecret = true;
      // L'interface ne change que les cases : un compte ou un agenda inconnu est ignoré.
      for (const sent of input.accounts ?? []) {
        const known = state.accounts.find((a) => a.id === sent.id);
        for (const choice of sent.calendars ?? []) {
          const calendar = known?.calendars.find((c) => c.id === choice.id);
          if (calendar) calendar.selected = choice.selected;
        }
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
          // Reconnexion d'un compte de la liste, sinon le premier compte simulé pas encore là ;
          // tous déjà là : Google « rend » le premier, dont le jeton est remplacé (pas de doublon).
          const requested = input.accountId ? account(input) : null;
          // La démo « revient » du navigateur d'elle-même, sauf si l'on annule.
          const run = { cancelled: false };
          state.connecting = run;
          for (let i = 0; i < 15 && !run.cancelled; i++) await wait(100);
          state.connecting = null;
          if (run.cancelled) throw new BackendError('connectorFailed', ID, 'connexion annulée');
          const next =
            requested ??
            ACCOUNTS.find((a) => !state.accounts.some((known) => known.email === a.email)) ??
            ACCOUNTS[0];
          const known = state.accounts.find((a) => a.email === next.email);
          if (known) known.hasToken = true;
          else state.accounts.push(structuredClone({ ...next, hasToken: true }));
          return { ...config(), connectedAccountId: (known ?? next).id };
        }
        case 'cancel_connect':
          if (state.connecting) state.connecting.cancelled = true;
          return null;
        case 'disconnect': {
          const gone = account(input);
          state.accounts = state.accounts.filter((a) => a !== gone);
          return { ...config(), revoked: true };
        }
        case 'calendars':
          // Un compte, ou tous (outil de l'IA) : la liste simulée ne change pas.
          if (input.accountId) account(input);
          return config();
        case 'sync':
          await wait(300);
          state.lastSync = new Date().toISOString();
          return {
            lastSync: state.lastSync,
            errors: [],
            connected: state.accounts.some((a) => a.hasToken),
            reconnect: state.accounts.filter((a) => !a.hasToken).map((a) => a.id),
          };
        case 'events': {
          const from = new Date(
            String(input.from ?? new Date(Date.now() - 86_400_000).toISOString()),
          );
          const to = new Date(
            String(input.to ?? new Date(from.getTime() + 31 * 86_400_000).toISOString()),
          );
          const calendars = shown();
          const feeds = new Set(state.feeds.map((f) => f.id));
          const instant = (value: string) =>
            new Date(value.length === 10 ? `${value}T00:00:00` : value).getTime();
          const events = demoGoogleEvents(state.feeds, state.started)
            .filter((e) =>
              e.source === 'ical' ? feeds.has(e.calendarId) : calendars.has(e.calendarId),
            )
            .filter((e) => instant(e.start) < to.getTime() && instant(e.end) > from.getTime())
            .sort((a, b) => instant(a.start) - instant(b.start))
            .map((e) => {
              const source = e.source === 'google' ? calendars.get(e.calendarId) : undefined;
              return source
                ? {
                    ...e,
                    calendarName: source.name,
                    accountId: source.account.id,
                    accountEmail: source.account.email,
                  }
                : e;
            });
          return { events, lastSync: state.lastSync };
        }
        default:
          throw new BackendError('connectorActionNotFound', action);
      }
    },
  };
}
