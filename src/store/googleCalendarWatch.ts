import { create } from 'zustand';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import { MAX_REMINDER_DAYS } from '@/features/googleCalendar/agenda';
import {
  accountsToReconnect,
  googleCalendarEvents,
  hasGoogleSources,
  sourcesKey,
  syncGoogleCalendar,
  useGoogleCalendar,
  type GoogleEvent,
} from '@/lib/googleCalendar';
import { toast } from './toasts';

const SETTINGS_KEY = 'googleCalendar.watch';
/** La boucle se réveille chaque minute et n'interroge Google qu'à la fréquence choisie. */
const TICK = 60_000;

export interface GoogleCalendarWatchSettings {
  /** Synchroniser en arrière-plan. */
  enabled: boolean;
  /** Minutes entre deux synchronisations. */
  intervalMinutes: number;
  /** Rappels des évènements (notification de l'application). */
  reminders: boolean;
  /** Évènements à venir dans le panneau « Tâches et rappels ». */
  agenda: boolean;
}

export const DEFAULT_GOOGLE_WATCH: GoogleCalendarWatchSettings = {
  enabled: true,
  intervalMinutes: 15,
  reminders: true,
  agenda: true,
};

export const GOOGLE_WATCH_INTERVALS = [5, 15, 30, 60];

interface GoogleCalendarWatchState {
  settings: GoogleCalendarWatchSettings;
  loaded: boolean;
  /** Dernière synchronisation réussie (selon le cœur, gardée d'un lancement à l'autre). */
  lastSync: string | null;
  /** Heure du dernier essai, réussi ou non (espacement des essais). */
  lastAttempt: number | null;
  error: string | null;
  syncing: boolean;
  /** Augmente après chaque synchronisation : les vues relisent alors le cache. */
  version: number;
  /**
   * Évènements d'hier à dans 4 semaines (portée des rappels), lus dans le cache du
   * connecteur : disponibles hors ligne, pour le panneau des échéances et les rappels.
   */
  upcoming: GoogleEvent[];
  load: () => Promise<void>;
  /** Relit `upcoming` dans le cache (aucune requête réseau). */
  loadUpcoming: () => Promise<void>;
  saveSettings: (patch: Partial<GoogleCalendarWatchSettings>) => Promise<void>;
  sync: () => Promise<void>;
}

export const useGoogleCalendarWatch = create<GoogleCalendarWatchState>((set, get) => ({
  settings: DEFAULT_GOOGLE_WATCH,
  loaded: false,
  lastSync: null,
  lastAttempt: null,
  error: null,
  syncing: false,
  version: 0,
  upcoming: [],

  async loadUpcoming() {
    const { enabled, config } = useGoogleCalendar.getState();
    if (!enabled || !hasGoogleSources(config)) return set({ upcoming: [] });
    const now = Date.now();
    try {
      const { events, lastSync } = await googleCalendarEvents(
        new Date(now - 86_400_000),
        new Date(now + (MAX_REMINDER_DAYS + 1) * 86_400_000),
      );
      set({ upcoming: events, lastSync: get().lastSync ?? lastSync });
    } catch {
      // Connecteur désactivé entre-temps : rien à montrer.
      set({ upcoming: [] });
    }
  },

  async load() {
    const settings = await backend.getSetting<Partial<GoogleCalendarWatchSettings>>(SETTINGS_KEY);
    set({ settings: { ...DEFAULT_GOOGLE_WATCH, ...settings }, loaded: true });
  },

  async saveSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    await backend.setSetting(SETTINGS_KEY, settings);
  },

  async sync() {
    const { enabled, config } = useGoogleCalendar.getState();
    if (get().syncing || !enabled || !hasGoogleSources(config)) return;
    set({ syncing: true });
    try {
      const report = await syncGoogleCalendar();
      set({
        lastSync: report.lastSync,
        error:
          report.errors
            .map((e) => t('common.labelled', { label: e.calendar, value: e.message }))
            .join(' · ') || null,
      });
      // Accès d'un compte retiré chez Google : les réglages le montrent aussitôt « à
      // reconnecter », et un message dit lequel, une seule fois. Les autres comptes continuent.
      const known = new Set(accountsToReconnect(config).map((a) => a.id));
      const lost = (report.reconnect ?? []).filter((id) => !known.has(id));
      if (lost.length > 0 || report.connected !== config.connected) {
        await useGoogleCalendar.getState().load();
        for (const id of lost) {
          const account = config.accounts.find((a) => a.id === id);
          toast(
            t('googleCalendar.account.reconnectNotice', {
              account: account?.email ?? t('googleCalendar.account.connectedAccount'),
            }),
            'error',
          );
        }
      }
    } catch (e) {
      set({ error: describeError(e) });
    } finally {
      set((s) => ({ syncing: false, lastAttempt: Date.now(), version: s.version + 1 }));
    }
    await get().loadUpcoming();
  },
}));

/**
 * Synchronisation espacée de Google Agenda (15 minutes par défaut, réglable, désactivable).
 * Suspendue hors ligne et fenêtre cachée ; reprise dès le retour si l'intervalle est écoulé.
 */
export function startGoogleCalendarWatch(): () => void {
  const tick = () => {
    const { settings, loaded, lastAttempt, sync } = useGoogleCalendarWatch.getState();
    const google = useGoogleCalendar.getState();
    if (!loaded || !settings.enabled || !google.loaded || !google.enabled) return;
    if (!navigator.onLine || document.visibilityState === 'hidden') return;
    if (lastAttempt && Date.now() - lastAttempt < settings.intervalMinutes * 60_000) return;
    void sync();
  };
  const watch = useGoogleCalendarWatch.getState();
  void Promise.all([watch.load(), useGoogleCalendar.getState().load()])
    // Le cache d'abord (hors ligne compris), puis la synchronisation si elle est due.
    .then(() => useGoogleCalendarWatch.getState().loadUpcoming())
    .then(tick)
    .catch(() => undefined);
  // Connexion, agenda coché, nouvelle adresse iCal, connecteur activé : sans attendre.
  const unsubscribe = useGoogleCalendar.subscribe((state, previous) => {
    if (
      (state.loaded && !previous.loaded) ||
      (state.enabled && !previous.enabled) ||
      sourcesKey(state.config) !== sourcesKey(previous.config)
    ) {
      useGoogleCalendarWatch.setState({ lastAttempt: null });
      // Agenda décoché, compte déconnecté : la liste suit tout de suite, même sans réseau.
      void useGoogleCalendarWatch.getState().loadUpcoming();
      tick();
    }
  });
  const timer = setInterval(tick, TICK);
  window.addEventListener('online', tick);
  document.addEventListener('visibilitychange', tick);
  return () => {
    unsubscribe();
    clearInterval(timer);
    window.removeEventListener('online', tick);
    document.removeEventListener('visibilitychange', tick);
  };
}
