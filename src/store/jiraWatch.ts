import { create } from 'zustand';
import { backend, describeError } from '@/lib/backend';
import {
  compactIssue,
  jiraMentions,
  MY_ISSUES_JQL,
  queryJira,
  useJira,
  type JiraIssue,
} from '@/lib/jira';
import { notify } from '@/lib/notify';

const SETTINGS_KEY = 'jira.watch';
const STATE_KEY = 'jira.watch.state';
/** La boucle se réveille chaque minute et n'interroge Jira qu'à la fréquence choisie. */
const TICK = 60_000;
/** Au-delà, une seule notification résume les nouvelles assignations. */
const MAX_NOTIFICATIONS = 3;
/** Assignés suivis par site : bien au-delà d'une charge de travail réelle, en une requête. */
const ASSIGNED_LIMIT = 100;

export interface JiraWatchSettings {
  /** Interroger Jira en arrière-plan (sites avec identifiants seulement). */
  enabled: boolean;
  /** Minutes entre deux interrogations. */
  intervalMinutes: number;
  /** Notification système pour un ticket nouvellement assigné. */
  notify: boolean;
  /** Tickets en cours où je suis mentionné, ajoutés aux tâches. */
  mentions: boolean;
}

export const DEFAULT_WATCH: JiraWatchSettings = {
  enabled: true,
  intervalMinutes: 5,
  notify: true,
  mentions: true,
};

export const WATCH_INTERVALS = [5, 15, 30, 60];

/** État gardé entre deux lancements : clés seulement, aucun contenu de ticket. */
interface StoredState {
  /** Clés assignées à la dernière interrogation, par site. */
  assigned: Record<string, string[]>;
  /** Tâches de mention masquées (`site:clé`). */
  hidden: string[];
}

/** Identifiant d'un ticket entre sites. */
export const issueId = (issue: Pick<JiraIssue, 'siteId' | 'key'>) => `${issue.siteId}:${issue.key}`;

/**
 * Tickets nouvellement assignés depuis la dernière interrogation. Premier passage sur un site
 * (`known` absent) : rien n'est nouveau, les tickets déjà assignés ne sonnent pas.
 */
export function newAssignments(known: string[] | undefined, issues: JiraIssue[]): JiraIssue[] {
  if (!known) return [];
  const seen = new Set(known);
  return issues.filter((issue) => !seen.has(issue.key));
}

/** Tickets uniques (`site:clé`), dans l'ordre reçu. */
export function uniqueIssues(issues: JiraIssue[]): JiraIssue[] {
  const seen = new Set<string>();
  return issues.filter((issue) => !seen.has(issueId(issue)) && !!seen.add(issueId(issue)));
}

interface JiraWatchState {
  settings: JiraWatchSettings;
  loaded: boolean;
  /** Tickets en cours où je suis mentionné (dernière interrogation réussie). */
  mentions: JiraIssue[];
  hidden: string[];
  lastCheck: number | null;
  error: string | null;
  checking: boolean;
  load: () => Promise<void>;
  saveSettings: (patch: Partial<JiraWatchSettings>) => Promise<void>;
  /** Masque la tâche d'une mention (jusqu'à ce qu'elle quitte « En cours »). */
  hide: (issue: JiraIssue) => Promise<void>;
  check: () => Promise<void>;
}

let stored: StoredState = { assigned: {}, hidden: [] };

const persist = () => backend.setSetting(STATE_KEY, stored);

export const useJiraWatch = create<JiraWatchState>((set, get) => ({
  settings: DEFAULT_WATCH,
  loaded: false,
  mentions: [],
  hidden: [],
  lastCheck: null,
  error: null,
  checking: false,

  async load() {
    const [settings, state] = await Promise.all([
      backend.getSetting<Partial<JiraWatchSettings>>(SETTINGS_KEY),
      backend.getSetting<Partial<StoredState>>(STATE_KEY),
    ]);
    stored = { assigned: state?.assigned ?? {}, hidden: state?.hidden ?? [] };
    set({ settings: { ...DEFAULT_WATCH, ...settings }, hidden: stored.hidden, loaded: true });
  },

  async saveSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    await backend.setSetting(SETTINGS_KEY, settings);
    if (!settings.mentions) set({ mentions: [] });
  },

  async hide(issue) {
    stored.hidden = [...new Set([...stored.hidden, issueId(issue)])];
    set({ hidden: stored.hidden });
    await persist();
  },

  async check() {
    const { settings, checking } = get();
    const { enabled, sites } = useJira.getState();
    if (checking || !enabled) return;
    // Lecture seule, et seulement les sites avec un compte : « currentUser() » l'exige.
    const watched = sites.filter((s) => s.auth.type !== 'none');
    if (!watched.length) return;
    set({ checking: true });
    const mentions: JiraIssue[] = [];
    let error: string | null = null;
    for (const site of watched) {
      try {
        // Une requête par site, quel que soit le nombre de tickets.
        const { issues } = await queryJira({ jql: MY_ISSUES_JQL }, site.id, ASSIGNED_LIMIT);
        const fresh = newAssignments(stored.assigned[site.id], issues);
        stored.assigned[site.id] = issues.map((i) => i.key);
        if (settings.notify && fresh.length) await notifyAssigned(fresh);
        if (settings.mentions) mentions.push(...(await jiraMentions(site.id)).map(compactIssue));
      } catch (e) {
        error = `${site.name} : ${describeError(e)}`;
      }
    }
    // Une mention qui a quitté « En cours » disparaît de la liste, et son masquage avec elle.
    const current = uniqueIssues(mentions);
    if (settings.mentions && !error) {
      const ids = new Set(current.map(issueId));
      stored.hidden = stored.hidden.filter((id) => ids.has(id));
    }
    await persist();
    set({
      checking: false,
      lastCheck: Date.now(),
      error,
      hidden: stored.hidden,
      // En cas d'erreur, la dernière liste connue reste affichée.
      mentions: error && !current.length ? get().mentions : current,
    });
  },
}));

async function notifyAssigned(issues: JiraIssue[]) {
  if (issues.length > MAX_NOTIFICATIONS) {
    await notify(
      `${issues.length} tickets Jira vous sont assignés`,
      issues
        .slice(0, MAX_NOTIFICATIONS)
        .map((i) => i.key)
        .join(', ') + '…',
    );
    return;
  }
  for (const issue of issues)
    await notify(`Ticket Jira assigné : ${issue.key}`, `${issue.summary} · ${issue.siteName}`);
}

/**
 * Interrogation espacée de Jira : nouvelles assignations et mentions. Suspendue hors ligne
 * et fenêtre cachée ; reprise dès le retour (si l'intervalle est écoulé).
 */
export function startJiraWatch(): () => void {
  const tick = () => {
    const { settings, loaded, lastCheck, check } = useJiraWatch.getState();
    if (!loaded || !settings.enabled || !useJira.getState().loaded) return;
    if (!navigator.onLine || document.visibilityState === 'hidden') return;
    if (lastCheck && Date.now() - lastCheck < settings.intervalMinutes * 60_000) return;
    void check();
  };
  void useJiraWatch
    .getState()
    .load()
    .then(tick)
    .catch(() => undefined);
  // Premier passage dès que les sites Jira sont chargés.
  const unsubscribe = useJira.subscribe((state, previous) => {
    if (state.loaded && !previous.loaded) tick();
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
