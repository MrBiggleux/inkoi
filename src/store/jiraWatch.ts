import { create } from 'zustand';
import { describeError, t } from '@/i18n';
import { backend } from '@/lib/backend';
import {
  compactIssue,
  jiraMentions,
  MY_ISSUES_JQL,
  queryJira,
  useJira,
  type JiraIssue,
} from '@/lib/jira';
import { notify } from './notifications';
import type { AgendaItem } from '@/features/database/agenda';
import type { ReminderOffset } from '@/features/database/model';
import { useAgenda } from './agenda';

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
  /** Tickets qui me sont assignés, ajoutés aux tâches (datés s'ils ont une échéance). */
  assignedTasks: boolean;
  /** Rappel d'un ticket assigné à son échéance : le jour même ou la veille, à 9 h. */
  assignedReminder: ReminderOffset;
}

export const DEFAULT_WATCH: JiraWatchSettings = {
  enabled: true,
  intervalMinutes: 5,
  notify: true,
  mentions: true,
  assignedTasks: true,
  assignedReminder: '0',
};

/**
 * Rappels proposés pour l'échéance d'un ticket (minutes avant 9 h le jour de l'échéance). Les
 * libellés sont lus à chaque appel, dans la langue courante.
 */
export const assignedReminders = (): { value: ReminderOffset; label: string }[] => [
  { value: '0', label: t('notices.jira.reminders.sameDay') },
  { value: '1440', label: t('notices.jira.reminders.dayBefore') },
  { value: 'none', label: t('notices.jira.reminders.none') },
];

export const WATCH_INTERVALS = [5, 15, 30, 60];

/**
 * État gardé entre deux lancements. Les tickets assignés y sont réduits à ce qu'affiche une
 * tâche (clé, résumé, statut, échéance), pour les montrer et faire sonner leurs rappels avant
 * la première interrogation ou hors ligne.
 */
interface StoredState {
  /** Clés assignées à la dernière interrogation, par site. */
  assigned: Record<string, string[]>;
  /** Tickets assignés à la dernière interrogation réussie, par site. */
  tasks: Record<string, JiraIssue[]>;
  /** Tâches masquées (`site:clé`), mentions comme tickets assignés. */
  hidden: string[];
}

/** Ticket assigné réduit à ce qu'affiche sa tâche. */
const taskOf = (issue: JiraIssue): JiraIssue => ({
  ...compactIssue(issue),
  assignee: null,
  project: null,
  updated: null,
});

/**
 * Tâches datées des tickets assignés : une par ticket avec une échéance, non masqué. La date
 * fait partie de la clé du rappel : une échéance déplacée dans Jira réarme le rappel.
 */
export function assignedAgendaItems(
  issues: JiraIssue[],
  hidden: string[],
  reminder: ReminderOffset,
): AgendaItem[] {
  return issues
    .filter((issue) => issue.dueDate && !hidden.includes(issueId(issue)))
    .map((issue) => ({
      pageId: `jira:${issue.siteId}`,
      rowId: issue.key,
      propertyId: 'jira',
      title: `${issue.key} · ${issue.summary || t('common.untitled')}`,
      date: issue.dueDate!.slice(0, 10),
      reminder,
      done: false,
      jira: { key: issue.key, siteId: issue.siteId, url: issue.url, siteName: issue.siteName },
    }));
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
  /** Tickets en cours où je suis mentionné (dernière interrogation réussie), hors assignés. */
  mentions: JiraIssue[];
  /** Tickets qui me sont assignés, non terminés (dernière interrogation réussie par site). */
  assigned: JiraIssue[];
  hidden: string[];
  lastCheck: number | null;
  error: string | null;
  checking: boolean;
  load: () => Promise<void>;
  saveSettings: (patch: Partial<JiraWatchSettings>) => Promise<void>;
  /** Masque une tâche : mention ou ticket assigné (jusqu'à ce qu'il quitte la liste). */
  hide: (issue: Pick<JiraIssue, 'siteId' | 'key'>) => Promise<void>;
  check: () => Promise<void>;
}

let stored: StoredState = { assigned: {}, tasks: {}, hidden: [] };

const persist = () => backend.setSetting(STATE_KEY, stored);

/** Tickets assignés des sites encore configurés, sans doublon. */
const currentAssigned = () => {
  const sites = new Set(useJira.getState().sites.map((s) => s.id));
  return uniqueIssues(
    Object.entries(stored.tasks).flatMap(([site, issues]) => (sites.has(site) ? issues : [])),
  );
};

/** Pousse les tâches datées vers l'agenda (panneau Tâches, rappels, pastille). */
function publishTasks(state: Pick<JiraWatchState, 'settings' | 'assigned' | 'hidden'>) {
  const { settings, assigned, hidden } = state;
  const on = settings.enabled && settings.assignedTasks;
  useAgenda
    .getState()
    .setJiraItems(on ? assignedAgendaItems(assigned, hidden, settings.assignedReminder) : []);
}

export const useJiraWatch = create<JiraWatchState>((set, get) => ({
  settings: DEFAULT_WATCH,
  loaded: false,
  mentions: [],
  assigned: [],
  hidden: [],
  lastCheck: null,
  error: null,
  checking: false,

  async load() {
    const [settings, state] = await Promise.all([
      backend.getSetting<Partial<JiraWatchSettings>>(SETTINGS_KEY),
      backend.getSetting<Partial<StoredState>>(STATE_KEY),
    ]);
    stored = {
      assigned: state?.assigned ?? {},
      tasks: state?.tasks ?? {},
      hidden: state?.hidden ?? [],
    };
    set({
      settings: { ...DEFAULT_WATCH, ...settings },
      hidden: stored.hidden,
      assigned: currentAssigned(),
      loaded: true,
    });
    publishTasks(get());
  },

  async saveSettings(patch) {
    const settings = { ...get().settings, ...patch };
    set({ settings });
    await backend.setSetting(SETTINGS_KEY, settings);
    if (!settings.mentions) set({ mentions: [] });
    publishTasks(get());
  },

  async hide(issue) {
    stored.hidden = [...new Set([...stored.hidden, issueId(issue)])];
    set({ hidden: stored.hidden });
    publishTasks(get());
    await persist();
  },

  async check() {
    const { settings, checking } = get();
    const { enabled, sites } = useJira.getState();
    if (checking || !enabled) return;
    // Lecture seule, et seulement les sites avec un compte : « currentUser() » l'exige.
    const watched = sites.filter((s) => s.auth.type !== 'none');
    if (!watched.length) {
      // Plus aucun site avec un compte : plus de tâches Jira.
      if (get().assigned.length || get().mentions.length) {
        set({ assigned: [], mentions: [] });
        publishTasks(get());
      }
      return;
    }
    set({ checking: true });
    const mentions: JiraIssue[] = [];
    let error: string | null = null;
    for (const site of watched) {
      try {
        // Une requête par site, quel que soit le nombre de tickets.
        const { issues } = await queryJira({ jql: MY_ISSUES_JQL }, site.id, ASSIGNED_LIMIT);
        const fresh = newAssignments(stored.assigned[site.id], issues);
        stored.assigned[site.id] = issues.map((i) => i.key);
        stored.tasks[site.id] = issues.map(taskOf);
        if (settings.notify && fresh.length) await notifyAssigned(fresh);
        if (settings.mentions) mentions.push(...(await jiraMentions(site.id)).map(compactIssue));
      } catch (e) {
        error = t('common.labelled', { label: site.name, value: describeError(e) });
      }
    }
    const assigned = currentAssigned();
    const assignedIds = new Set(assigned.map(issueId));
    // Un ticket à la fois assigné et mentionné n'apparaît qu'une fois, parmi les assignés.
    const current = uniqueIssues(mentions).filter(
      (issue) => !settings.assignedTasks || !assignedIds.has(issueId(issue)),
    );
    // Un ticket qui a quitté la liste (terminé, désassigné, plus en cours) perd son masquage.
    if (!error) {
      const ids = new Set([...assignedIds, ...uniqueIssues(mentions).map(issueId)]);
      stored.hidden = stored.hidden.filter((id) => ids.has(id));
    }
    await persist();
    set({
      checking: false,
      lastCheck: Date.now(),
      error,
      hidden: stored.hidden,
      assigned,
      // En cas d'erreur, la dernière liste connue reste affichée.
      mentions: error && !current.length ? get().mentions : current,
    });
    publishTasks(get());
  },
}));

async function notifyAssigned(issues: JiraIssue[]) {
  if (issues.length > MAX_NOTIFICATIONS) {
    await notify(
      t('notices.jira.assignedMany', { count: issues.length }),
      issues
        .slice(0, MAX_NOTIFICATIONS)
        .map((i) => i.key)
        .join(', ') + '…',
    );
    return;
  }
  for (const issue of issues)
    await notify(
      t('notices.jira.assigned', { key: issue.key }),
      `${issue.summary} · ${issue.siteName}`,
    );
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
