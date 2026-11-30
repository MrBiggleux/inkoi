import { create } from 'zustand';
import {
  agendaItemKey,
  agendaItems,
  bucketOf,
  dueReminders,
  reminderKey,
  setRowDone,
  withFallbackTitle,
  type AgendaItem,
} from '@/features/database/agenda';
import type { DatabaseContent } from '@/features/database/model';
import { rewriteRowContent, RowRewriteConflict } from '@/features/database/rowRewrite';
import { documentAgendaItems, setBulletDone, setMentionDone } from '@/features/editor/docAgenda';
import { setTaskAttrs, setTaskDone, taskDonePatch } from '@/features/editor/taskDetails';
import { describeError } from '@/i18n/errors';
import { logDay, rowContentTasks } from '@/lib/tasks';
import { useLibrary } from './library';
import {
  dueGoogleReminders,
  eventSourceLabel,
  reminderLabel,
} from '@/features/googleCalendar/agenda';
import { currentLocale, t } from '@/i18n';
import { notify } from '@/lib/notify';
import { backend } from '@/lib/backend';
import { useGoogleCalendar } from '@/lib/googleCalendar';
import { openExternal } from '@/lib/links';
import { isDemo } from '@/lib/platform';
import { useLanguageStore } from './language';
import { useGoogleCalendarWatch } from './googleCalendarWatch';
import { playSound } from './sounds';
import { toast, useToasts } from './toasts';
import { openRow } from './rowTarget';
import { openRowAt } from './searchTarget';
import { useWorkspace } from './workspace';

const FIRED_KEY = 'reminders.fired';
const CHECK_INTERVAL = 30_000;

interface AgendaState {
  /** Échéances des bases de données et des documents. */
  items: AgendaItem[];
  /** Tickets Jira assignés avec une échéance (`store/jiraWatch.ts`), en lecture seule. */
  jira: AgendaItem[];
  /** Échéances en retard ou du jour, non terminées (pastille de la barre d'activité). */
  urgentCount: number;
  loadAll: () => Promise<void>;
  /** Appelé à chaque sauvegarde d'une base de données. */
  updateDatabase: (pageId: string, db: DatabaseContent | null) => void;
  /** Appelé à chaque sauvegarde d'un document (dates avec rappel, dates dans les tâches). */
  updateDocument: (pageId: string, content: unknown) => void;
  /**
   * Appelé à chaque enregistrement du contenu d'une ligne (ADR 0021 §5) : ses tâches, celles de
   * la vue Tâches qui ont cette ligne pour source. `null` : la ligne n'a plus de contenu.
   */
  updateRow: (pageId: string, rowId: string, content: unknown) => void;
  /** Remplace les tâches venues de Jira (à chaque interrogation). */
  setJiraItems: (items: AgendaItem[]) => void;
}

const countUrgent = (items: AgendaItem[]) =>
  items.filter((i) => ['overdue', 'today'].includes(bucketOf(i, new Date()))).length;

/** Toutes les tâches : pages, puis Jira. */
export const allAgendaItems = (state: Pick<AgendaState, 'items' | 'jira'>) => [
  ...state.items,
  ...state.jira,
];

export const useAgenda = create<AgendaState>((set, get) => ({
  items: [],
  jira: [],
  urgentCount: 0,

  async loadAll() {
    // Index des tâches du cœur (#98) : une requête au lieu d'ouvrir toutes les pages.
    const items = (await backend.listTasks()).map(withFallbackTitle);
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  updateDocument(pageId, content) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId),
      // Registre d'un jour (#114) : ses puces de tâches sans date en prennent le jour (#116).
      ...documentAgendaItems(
        pageId,
        content,
        logDay(useLibrary.getState().metas.get(pageId)?.appearance),
      ),
    ];
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  updateDatabase(pageId, db) {
    // La vue d'une base n'a pas le contenu de ses lignes : leurs tâches (ADR 0021 §5) restent,
    // sauf celles d'une ligne qui n'y est plus.
    const rows = new Set(db?.rows.map((row) => row.id));
    const items = [
      ...get().items.filter(
        (i) => i.pageId !== pageId || (i.sourceRow !== undefined && rows.has(i.sourceRow)),
      ),
      ...(db ? agendaItems(pageId, db) : []),
    ];
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  updateRow(pageId, rowId, content) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId || i.sourceRow !== rowId),
      ...(content ? rowContentTasks(pageId, rowId, content).map(withFallbackTitle) : []),
    ];
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  setJiraItems(jira) {
    set({ jira, urgentCount: countUrgent([...get().items, ...jira]) });
  },
}));

/**
 * Tâches de fiche dont une réécriture est en file : l'état que la dernière posera (cochée ou
 * non), et combien sont en cours. Un second clic part de cet état, pas de celui que la liste
 * montre encore : cocher puis décocher aussitôt finit décoché.
 */
const pending = new Map<string, { done: boolean; count: number }>();

/** Le nœud d'identifiant `id` (case à cocher, date écrite) est-il dans ce contenu ? */
function holdsNode(node: unknown, id: string): boolean {
  if (!node || typeof node !== 'object') return false;
  const { attrs, content } = node as { attrs?: { id?: unknown }; content?: unknown[] };
  return attrs?.id === id || (content ?? []).some((child) => holdsNode(child, id));
}

/**
 * Tâche du contenu d'une ligne (ADR 0021 §5) : ce contenu seul est réécrit, sans lire la base,
 * et une fiche ouverte sur cette ligne le relit (`rewriteRowContent`).
 */
async function toggleRowTask(item: AgendaItem, sourceRow: string): Promise<void> {
  const key = agendaItemKey(item);
  const queued = pending.get(key);
  const done = !(queued ? queued.done : item.done);
  // Une tâche répétée qu'on coche reste à faire : elle passe à l'échéance suivante.
  const after = done && !item.repeat;
  pending.set(key, { done: after, count: (queued?.count ?? 0) + 1 });
  if (done) playSound('check');
  // Calculé une fois, sur le contenu lu à la première reprise : une reprise pose le même état,
  // une tâche répétée n'avance que d'une échéance.
  let patch: Record<string, unknown> | null = null;
  const change = (current: unknown) => {
    if (!holdsNode(current, item.rowId)) throw new Error(t('database.row.taskGone'));
    if (item.propertyId !== 'task') return setMentionDone(current, item.rowId, done);
    patch ??= taskDonePatch(current, item.rowId, done);
    return patch ? setTaskAttrs(current, item.rowId, patch) : current;
  };
  try {
    const content = await rewriteRowContent(item.pageId, sourceRow, change);
    useAgenda.getState().updateRow(item.pageId, sourceRow, content);
  } catch (error) {
    // Reprises épuisées : la vue montre ce qui est enregistré, et l'échec est rendu.
    if (error instanceof RowRewriteConflict)
      useAgenda.getState().updateRow(item.pageId, sourceRow, error.stored);
    throw error;
  } finally {
    const left = pending.get(key);
    if (left && left.count > 1) pending.set(key, { ...left, count: left.count - 1 });
    else pending.delete(key);
  }
}

/**
 * Coche ou décoche une tâche d'une page (ligne de base ou tâche d'un document qui porte une
 * date), depuis le panneau Tâches ou l'accueil (#88). Rejette en cas d'échec : une liste passe
 * plutôt par `toggleOrReport`, qui le dit.
 */
export async function toggleAgendaItem(item: AgendaItem): Promise<void> {
  const { sourceRow } = item;
  if (sourceRow !== undefined) return toggleRowTask(item, sourceRow);
  if (!item.done) playSound('check');
  const page = await backend.getPage(item.pageId);
  const { updateContent } = useWorkspace.getState();
  // Date écrite dans un document : la tâche qui la contient est cochée. Puce du bullet journal
  // sans date (#116) : elle est faite ou rouverte, la même donnée qu'au clavier.
  // Case à cocher datée : cochée, ou, si elle se répète, passée à l'échéance suivante.
  if (item.propertyId === 'mention' || item.propertyId === 'bullet' || item.propertyId === 'task') {
    const content =
      item.propertyId === 'bullet'
        ? setBulletDone(page.content, item.rowId, !item.done)
        : item.propertyId === 'task'
          ? setTaskDone(page.content, item.rowId, !item.done)
          : setMentionDone(page.content, item.rowId, !item.done);
    await updateContent(item.pageId, content);
    useAgenda.getState().updateDocument(item.pageId, content);
    return;
  }
  const db = setRowDone(page.content as DatabaseContent, item.rowId, !item.done);
  await updateContent(item.pageId, db);
  useAgenda.getState().updateDatabase(item.pageId, db);
}

/**
 * Coche ou décoche depuis une liste (vue Tâches, accueil, projet) : un échec est dit (ligne
 * supprimée, base d'une version plus récente, fiche qui enregistrait en même temps) et les tâches
 * sont relues, pour que la liste montre ce qui est enregistré.
 */
export async function toggleOrReport(item: AgendaItem): Promise<void> {
  try {
    await toggleAgendaItem(item);
  } catch (error) {
    toast(describeError(error), 'error');
    await useAgenda
      .getState()
      .loadAll()
      .catch(() => undefined);
  }
}

/** Rappel d'un ticket Jira : notification système, et toast qui ouvre le ticket. */
function notifyJira(item: AgendaItem, jira: NonNullable<AgendaItem['jira']>) {
  void notify(
    t('notices.jira.due', { title: item.title }),
    `${jira.siteName} · ${formatDue(item.date)}`,
  );
  useToasts.getState().push(
    {
      kind: 'reminder',
      message: `${item.title} · ${formatDue(item.date)}`,
      action: { label: t('notices.open'), run: () => void openExternal(jira.url) },
    },
    12_000,
  );
}

/** « aujourd'hui », « demain » ou la date de l'échéance. */
function formatDue(date: string): string {
  const bucket = bucketOf({ date, done: false } as AgendaItem, new Date());
  if (bucket === 'today') return t('notices.due.today');
  if (bucket === 'tomorrow') return t('notices.due.tomorrow');
  if (bucket === 'overdue') return t('notices.due.overdue');
  const day = new Date(`${date.slice(0, 10)}T12:00`).toLocaleDateString(currentLocale(), {
    day: 'numeric',
    month: 'long',
  });
  return t('notices.due.on', { date: day });
}

/** Textes des rappels du cœur et du menu de l'icône, dans la langue de l'interface. */
function sendReminderTexts() {
  void backend
    .configureReminders({
      reminder: t('notices.reminder', { title: '{title}' }),
      tasks: t('notices.tasks'),
      atTime: t('notices.atTime', { time: '{time}' }),
      untitledRow: t('database.untitled'),
      untitledReminder: t('editor.mentions.reminder'),
      trayOpen: t('notices.tray.open'),
      trayQuit: t('notices.tray.quit'),
      trayQuickNote: t('notices.tray.quickNote'),
      trayTooltip: t('notices.tray.tooltip'),
    })
    .catch(() => undefined);
}

/**
 * Ouvre l'endroit d'une tâche : la fiche d'une ligne sur la case de son contenu (ADR 0021 §5), la
 * ligne d'une date de cellule, ou le document qui porte la date.
 */
export function openAgendaItem(
  item: Pick<AgendaItem, 'pageId' | 'rowId' | 'propertyId' | 'sourceRow'>,
) {
  if (item.sourceRow !== undefined) openRowAt(item.pageId, item.sourceRow, item.rowId);
  else if (['mention', 'bullet', 'task'].includes(item.propertyId))
    useWorkspace.getState().open(item.pageId);
  else openRow(item.pageId, item.rowId);
}

/** Toast d'un rappel de page : ouvre la page, ou la fiche de la ligne qui porte la tâche. */
function reminderToast(pageId: string, message: string, at?: { rowId: string; sourceRow: string }) {
  useToasts.getState().push(
    {
      kind: 'reminder',
      message,
      action: {
        label: t('notices.open'),
        run: () =>
          at ? openRowAt(pageId, at.sourceRow, at.rowId) : useWorkspace.getState().open(pageId),
      },
    },
    12_000,
  );
}

/**
 * Rappels échus : notification système + toast.
 * - Pages (bases, documents) : calculés et notifiés par le cœur (#98), même fenêtre fermée ;
 *   l'interface ajoute le toast. Le moteur de démonstration n'a pas de cœur : ils sont calculés
 *   ici, comme avant.
 * - Évènements Google Agenda et tickets Jira : vérifiés ici (leurs données vivent dans
 *   l'interface). Les rappels déjà envoyés sont mémorisés pour ne pas sonner deux fois.
 */
export function startReminderLoop(): () => void {
  let fired: Set<string> | null = null;
  sendReminderTexts();
  const stopLanguage = useLanguageStore.subscribe((s, previous) => {
    if (s.language !== previous.language) sendReminderTexts();
  });
  const stopCore = backend.onReminder((notice) =>
    reminderToast(
      notice.pageId,
      notice.title,
      notice.sourceRow && notice.rowId
        ? { rowId: notice.rowId, sourceRow: notice.sourceRow }
        : undefined,
    ),
  );

  const check = async () => {
    fired ??= new Set((await backend.getSetting<string[]>(FIRED_KEY)) ?? []);
    const now = new Date();
    const tasks = allAgendaItems(useAgenda.getState()).filter((i) => isDemo || i.jira);
    const due = dueReminders(tasks, now, fired);
    // Rappels des évènements Google Agenda (cache du connecteur), coupés par leur réglage. Leur
    // clé ne dépend que de l'évènement, de son heure et du délai : une synchronisation qui
    // relit le même évènement ne le fait pas sonner une seconde fois.
    const watch = useGoogleCalendarWatch.getState();
    const google = watch.settings.reminders ? dueGoogleReminders(watch.upcoming, now, fired) : [];
    if (due.length === 0 && google.length === 0) return;
    // Plusieurs comptes : la notification dit aussi de quel compte vient l'agenda.
    const severalAccounts = useGoogleCalendar.getState().config.accounts.length > 1;
    for (const { event, key } of google) {
      fired.add(key);
      const when = reminderLabel(event, now);
      void notify(
        t('notices.reminder', { title: event.title }),
        `${eventSourceLabel(event, severalAccounts)} · ${when}`,
      );
      const url = event.url;
      useToasts.getState().push(
        {
          kind: 'reminder',
          message: `${event.title} · ${when}`,
          action: url ? { label: t('notices.open'), run: () => void openExternal(url) } : undefined,
        },
        12_000,
      );
    }
    for (const item of due) {
      fired.add(reminderKey(item));
      if (item.jira) {
        notifyJira(item, item.jira);
        continue;
      }
      const page = useWorkspace.getState().pages.find((p) => p.id === item.pageId);
      const when = item.date.includes('T')
        ? t('notices.atTime', { time: item.date.slice(11, 16) })
        : '';
      void notify(
        t('notices.reminder', { title: item.title }),
        `${page?.title || t('notices.tasks')}${when}`,
      );
      reminderToast(
        item.pageId,
        `${item.title}${when}`,
        item.sourceRow ? { rowId: item.rowId, sourceRow: item.sourceRow } : undefined,
      );
    }
    await backend.setSetting(FIRED_KEY, [...fired].slice(-500));
    // Le passage d'un jour à l'autre change aussi le nombre d'échéances urgentes.
    useAgenda.setState({ urgentCount: countUrgent(allAgendaItems(useAgenda.getState())) });
  };

  void check();
  const timer = setInterval(() => void check(), CHECK_INTERVAL);
  return () => {
    clearInterval(timer);
    stopLanguage();
    stopCore();
  };
}
