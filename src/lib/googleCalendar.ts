import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

// Miroir des types du connecteur Rust `notylus-connectors::google_calendar` (camelCase).

export const GOOGLE_CALENDAR = 'google-calendar';

export interface GoogleCalendarChoice {
  id: string;
  name: string;
  /** Couleur de l'agenda dans Google Agenda (`#rrggbb`) : donnée du contenu, pas du thème. */
  color: string | null;
  selected: boolean;
  primary: boolean;
}

export interface GoogleCalendarFeed {
  id: string;
  name: string;
  /** Adresse iCal secrète : toujours vide à la lecture, renseignée seulement pour l'enregistrer. */
  secret: string;
  hasSecret?: boolean;
}

/** Réglages tels que l'interface les reçoit : aucun jeton, seulement des booléens. */
export interface GoogleCalendarConfig {
  client: { id: string; secret: string; hasSecret?: boolean };
  account: { email: string | null; hasToken: boolean } | null;
  calendars: GoogleCalendarChoice[];
  feeds: GoogleCalendarFeed[];
  connected: boolean;
  /** Réponse de `disconnect` : le jeton a bien été révoqué chez Google. */
  revoked?: boolean;
}

export interface GoogleEvent {
  /** Unique entre agendas, stable d'une synchronisation à l'autre. */
  id: string;
  source: 'google' | 'ical';
  calendarId: string;
  calendarName: string;
  color: string | null;
  title: string;
  location: string | null;
  url: string | null;
  /** RFC 3339, ou `YYYY-MM-DD` pour la journée entière. */
  start: string;
  /** Fin exclusive (journée entière : le lendemain du dernier jour). */
  end: string;
  allDay: boolean;
  /** Rappels « popup », en minutes avant le début. */
  reminders: number[];
  tentative: boolean;
}

export interface GoogleSyncReport {
  lastSync: string | null;
  errors: { calendar: string; message: string }[];
  connected: boolean;
}

const EMPTY: GoogleCalendarConfig = {
  client: { id: '', secret: '' },
  account: null,
  calendars: [],
  feeds: [],
  connected: false,
};

interface GoogleCalendarState {
  /** Connecteur disponible (application ou démo) et activé. */
  enabled: boolean;
  config: GoogleCalendarConfig;
  loaded: boolean;
  /** Connexion OAuth en cours (navigateur ouvert). */
  connecting: boolean;
  load: () => Promise<void>;
  /** Enregistre l'identifiant client, les agendas cochés et les adresses iCal. */
  save: (
    patch: Partial<Pick<GoogleCalendarConfig, 'client' | 'calendars' | 'feeds'>>,
  ) => Promise<void>;
  connect: () => Promise<void>;
  cancelConnect: () => Promise<void>;
  /** Révoque l'accès ; renvoie `false` si Google n'a pas pu être joint. */
  disconnect: () => Promise<boolean>;
  refreshCalendars: () => Promise<void>;
}

/**
 * État du connecteur Google Agenda, partagé par les réglages, l'interrogation périodique et
 * (#199) le calendrier et les rappels.
 *
 * Astuce React : avec Zustand, un composant qui lit `useGoogleCalendar((s) => s.connected)` ne
 * se redessine que si ce booléen change, comme un `select` d'un store NgRx en Angular.
 */
export const useGoogleCalendar = create<GoogleCalendarState>((set, get) => ({
  enabled: false,
  config: EMPTY,
  loaded: false,
  connecting: false,

  async load() {
    if (!connectorsAvailable) return set({ loaded: true });
    const [connectors, config] = await Promise.all([
      listConnectors(),
      getConnectorConfig<GoogleCalendarConfig>(GOOGLE_CALENDAR),
    ]);
    set({
      enabled: connectors.some((c) => c.id === GOOGLE_CALENDAR && c.enabled),
      config: config ?? EMPTY,
      loaded: true,
    });
  },

  async save(patch) {
    const current = get().config;
    const next = { ...current, ...patch };
    const config = await setConnectorConfig<GoogleCalendarConfig>(GOOGLE_CALENDAR, {
      ...next,
      // Les cases cochées seulement : le cœur garde le reste de la liste venue de Google.
      calendars: next.calendars.map(({ id, selected }) => ({ id, selected })),
    } as GoogleCalendarConfig);
    set({ config: config ?? EMPTY });
  },

  async connect() {
    set({ connecting: true });
    try {
      const config = await invokeConnector<GoogleCalendarConfig>(GOOGLE_CALENDAR, 'connect', {});
      set({ config });
    } finally {
      set({ connecting: false });
    }
  },

  async cancelConnect() {
    await invokeConnector(GOOGLE_CALENDAR, 'cancel_connect', {});
  },

  async disconnect() {
    const config = await invokeConnector<GoogleCalendarConfig>(GOOGLE_CALENDAR, 'disconnect', {});
    set({ config });
    return config.revoked !== false;
  },

  async refreshCalendars() {
    set({ config: await invokeConnector<GoogleCalendarConfig>(GOOGLE_CALENDAR, 'calendars', {}) });
  },
}));

/** Le connecteur a quelque chose à lire : un compte connecté ou une adresse iCal. */
export const hasGoogleSources = (config: GoogleCalendarConfig) =>
  config.connected || config.feeds.length > 0;

/** Ce qui est synchronisé : un changement relance la synchronisation sans attendre. */
export const sourcesKey = (config: GoogleCalendarConfig) =>
  [
    config.connected,
    ...config.calendars.filter((c) => c.selected).map((c) => c.id),
    ...config.feeds.map((f) => f.id),
  ].join('|');

/** Met à jour le cache local : une requête par agenda, incrémentale après la première. */
export const syncGoogleCalendar = () =>
  invokeConnector<GoogleSyncReport>(GOOGLE_CALENDAR, 'sync', {});

/** Évènements du cache local dans `[from, to)` : aucune requête réseau, lisible hors ligne. */
export const googleCalendarEvents = (from: Date, to: Date) =>
  invokeConnector<{ events: GoogleEvent[]; lastSync: string | null }>(GOOGLE_CALENDAR, 'events', {
    from: from.toISOString(),
    to: to.toISOString(),
  });

/** Adresse iCal secrète de Google Agenda (même règle que le cœur Rust). */
export function isGoogleFeedUrl(input: string): boolean {
  try {
    const url = new URL(input.trim().replace(/^webcal:\/\//i, 'https://'));
    return (
      url.protocol === 'https:' &&
      url.hostname === 'calendar.google.com' &&
      url.pathname.startsWith('/calendar/ical/')
    );
  } catch {
    return false;
  }
}

/** Identifiant client OAuth d'une application Google (`….apps.googleusercontent.com`). */
export const isGoogleClientId = (input: string) =>
  /^[\w-]+\.apps\.googleusercontent\.com$/.test(input.trim());
