import { create } from 'zustand';
import {
  connectorsAvailable,
  getConnectorConfig,
  invokeConnector,
  listConnectors,
  setConnectorConfig,
} from './connectors';

// Miroir des types du connecteur Rust `inkoi-connectors::google_calendar` (camelCase).

export const GOOGLE_CALENDAR = 'google-calendar';

/** Niveau d'accès d'un compte à un agenda (`accessRole` de l'API Google Agenda). */
export type GoogleAccessRole =
  'freeBusyReader' | 'reader' | 'writerWithoutPrivateAccess' | 'writer' | 'owner';

export interface GoogleCalendarChoice {
  id: string;
  name: string;
  /** Couleur de l'agenda dans Google Agenda (`#rrggbb`) : donnée du contenu, pas du thème. */
  color: string | null;
  selected: boolean;
  primary: boolean;
  /**
   * Ce que ce compte voit de l'agenda ; absent tant que le cœur ne l'a pas lu. Quand plusieurs
   * comptes affichent le même agenda, le cœur le fait lire par celui qui le voit le mieux.
   */
  accessRole?: GoogleAccessRole;
}

/**
 * Ce qu'il en est chez Google après une déconnexion : accès révoqué (ou déjà refusé par
 * Google), Google injoignable, ou jeton illisible au trousseau pendant cette session (il existe
 * peut-être encore chez Google : rien n'a pu être révoqué).
 */
export type GoogleDisconnectOutcome = 'revoked' | 'unreachable' | 'noToken';

export interface GoogleCalendarFeed {
  id: string;
  name: string;
  /** Adresse iCal secrète : toujours vide à la lecture, renseignée seulement pour l'enregistrer. */
  secret: string;
  hasSecret?: boolean;
}

/** Compte Google connecté, avec ses agendas. */
export interface GoogleCalendarAccount {
  /** Identifiant stable (`account-1`…), à passer aux actions `connect`, `disconnect`, `calendars`. */
  id: string;
  email: string | null;
  /** `false` : compte à reconnecter (accès retiré chez Google, ou jeton illisible au trousseau). */
  hasToken: boolean;
  /**
   * Google a refusé le jeton (accès retiré ou expiré). Sans jeton et sans cette marque, le jeton
   * n'a pas pu être lu au trousseau : il existe peut-être encore.
   */
  accessLost?: boolean;
  calendars: GoogleCalendarChoice[];
}

/** Réglages tels que l'interface les reçoit : aucun jeton, seulement des booléens. */
export interface GoogleCalendarConfig {
  /** Client OAuth, le même pour tous les comptes. */
  client: { id: string; secret: string; hasSecret?: boolean };
  accounts: GoogleCalendarAccount[];
  feeds: GoogleCalendarFeed[];
  /** Au moins un compte a son jeton. */
  connected: boolean;
  /** Réponse de `disconnect` : le jeton a bien été révoqué chez Google (ou n'y valait plus). */
  revoked?: boolean;
  /** Réponse de `disconnect` quand `revoked` est faux : pourquoi. */
  notRevoked?: 'unreachable' | 'noToken';
  /** Réponse de `connect` : le compte ajouté, ou celui dont le jeton vient d'être remplacé. */
  connectedAccountId?: string;
}

export interface GoogleEvent {
  /**
   * Unique entre agendas, stable d'une synchronisation à l'autre et quel que soit le compte qui
   * lit l'agenda (`google:<agenda>:<évènement>`) : la clé des rappels en dépend.
   */
  id: string;
  source: 'google' | 'ical';
  /** Compte qui affiche l'agenda ; `null` pour une adresse iCal. */
  accountId: string | null;
  accountEmail: string | null;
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
  /** `calendar` : l'agenda en échec, ou l'adresse du compte quand c'est lui qui est en cause. */
  errors: { calendar: string; accountId?: string; message: string }[];
  connected: boolean;
  /** Comptes sans jeton : ils ne sont plus lus tant qu'ils ne sont pas reconnectés. */
  reconnect: string[];
}

const EMPTY: GoogleCalendarConfig = {
  client: { id: '', secret: '' },
  accounts: [],
  feeds: [],
  connected: false,
};

/** Réglages reçus du moteur, complétés : une liste absente vaut une liste vide. */
const read = (config: GoogleCalendarConfig | null | undefined): GoogleCalendarConfig => ({
  ...EMPTY,
  ...config,
  accounts: (config?.accounts ?? []).map((a) => ({ ...a, calendars: a.calendars ?? [] })),
  feeds: config?.feeds ?? [],
});

interface GoogleCalendarState {
  /** Connecteur disponible (application ou démo) et activé. */
  enabled: boolean;
  config: GoogleCalendarConfig;
  loaded: boolean;
  /** Connexion OAuth en cours (navigateur ouvert). */
  connecting: boolean;
  load: () => Promise<void>;
  /** Enregistre l'identifiant client, les agendas cochés de chaque compte et les adresses iCal. */
  save: (
    patch: Partial<Pick<GoogleCalendarConfig, 'client' | 'accounts' | 'feeds'>>,
  ) => Promise<void>;
  /** Coche ou décoche un agenda d'un compte. */
  selectCalendar: (accountId: string, calendarId: string, selected: boolean) => Promise<void>;
  /**
   * Ajoute un compte (Google fait choisir lequel), ou reconnecte `accountId`. Une adresse déjà
   * dans la liste garde sa place : son jeton est remplacé. Renvoie le compte obtenu.
   */
  connect: (accountId?: string) => Promise<GoogleCalendarAccount | null>;
  cancelConnect: () => Promise<void>;
  /** Oublie ce compte et révoque son accès ; dit si Google l'a bien révoqué. */
  disconnect: (accountId: string) => Promise<GoogleDisconnectOutcome>;
  /** Relit la liste des agendas d'un compte. */
  refreshCalendars: (accountId: string) => Promise<void>;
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
      config: read(config),
      loaded: true,
    });
  },

  async save(patch) {
    const current = get().config;
    const next = { ...current, ...patch };
    const config = await setConnectorConfig<GoogleCalendarConfig>(GOOGLE_CALENDAR, {
      ...next,
      // Les cases cochées seulement : le cœur garde les comptes et leurs listes, venus de Google.
      accounts: next.accounts.map(({ id, calendars }) => ({
        id,
        calendars: calendars.map(({ id, selected }) => ({ id, selected })),
      })),
    } as unknown as GoogleCalendarConfig);
    set({ config: read(config) });
  },

  async selectCalendar(accountId, calendarId, selected) {
    await get().save({
      accounts: get().config.accounts.map((account) =>
        account.id === accountId
          ? {
              ...account,
              calendars: account.calendars.map((c) =>
                c.id === calendarId ? { ...c, selected } : c,
              ),
            }
          : account,
      ),
    });
  },

  async connect(accountId) {
    set({ connecting: true });
    try {
      const config = read(
        await invokeConnector<GoogleCalendarConfig>(
          GOOGLE_CALENDAR,
          'connect',
          accountId ? { accountId } : {},
        ),
      );
      set({ config });
      return config.accounts.find((a) => a.id === config.connectedAccountId) ?? null;
    } catch (error) {
      // Connexion réussie chez Google mais réglages refusés par le trousseau : le compte existe
      // pour la session (le cœur le réenregistre dès qu'il le peut). La liste dit ce qui est.
      const config = await getConnectorConfig<GoogleCalendarConfig>(GOOGLE_CALENDAR).catch(
        () => null,
      );
      if (config) set({ config: read(config) });
      throw error;
    } finally {
      set({ connecting: false });
    }
  },

  async cancelConnect() {
    await invokeConnector(GOOGLE_CALENDAR, 'cancel_connect', {});
  },

  async disconnect(accountId) {
    const config = read(
      await invokeConnector<GoogleCalendarConfig>(GOOGLE_CALENDAR, 'disconnect', { accountId }),
    );
    set({ config });
    if (config.revoked !== false) return 'revoked';
    return config.notRevoked === 'noToken' ? 'noToken' : 'unreachable';
  },

  async refreshCalendars(accountId) {
    const config = await invokeConnector<GoogleCalendarConfig>(GOOGLE_CALENDAR, 'calendars', {
      accountId,
    });
    set({ config: read(config) });
  },
}));

/**
 * Le connecteur a quelque chose à lire : un compte ou une adresse iCal. Un compte à reconnecter
 * compte encore : ses évènements déjà en cache restent lisibles.
 */
export const hasGoogleSources = (config: GoogleCalendarConfig) =>
  config.accounts.length > 0 || config.feeds.length > 0;

/** Comptes sans jeton, à reconnecter. */
export const accountsToReconnect = (config: GoogleCalendarConfig) =>
  config.accounts.filter((a) => !a.hasToken);

/** Ce qui est synchronisé : un changement relance la synchronisation sans attendre. */
export const sourcesKey = (config: GoogleCalendarConfig) =>
  [
    ...config.accounts.flatMap((account) => [
      `${account.id}:${account.hasToken}`,
      ...account.calendars.filter((c) => c.selected).map((c) => `${account.id}/${c.id}`),
    ]),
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
