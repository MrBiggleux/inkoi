import { create } from 'zustand';
import { backend, describeError } from '@/lib/backend';
import {
  hasGoogleSources,
  sourcesKey,
  syncGoogleCalendar,
  useGoogleCalendar,
} from '@/lib/googleCalendar';

const SETTINGS_KEY = 'googleCalendar.watch';
/** La boucle se réveille chaque minute et n'interroge Google qu'à la fréquence choisie. */
const TICK = 60_000;

export interface GoogleCalendarWatchSettings {
  /** Synchroniser en arrière-plan. */
  enabled: boolean;
  /** Minutes entre deux synchronisations. */
  intervalMinutes: number;
}

export const DEFAULT_GOOGLE_WATCH: GoogleCalendarWatchSettings = {
  enabled: true,
  intervalMinutes: 15,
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
  load: () => Promise<void>;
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
        error: report.errors.map((e) => `${e.calendar} : ${e.message}`).join(' · ') || null,
      });
      // Accès retiré chez Google : les réglages montrent aussitôt le compte déconnecté.
      if (!report.connected && config.connected) await useGoogleCalendar.getState().load();
    } catch (e) {
      set({ error: describeError(e) });
    } finally {
      set((s) => ({ syncing: false, lastAttempt: Date.now(), version: s.version + 1 }));
    }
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
  void Promise.all([useGoogleCalendarWatch.getState().load(), useGoogleCalendar.getState().load()])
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
