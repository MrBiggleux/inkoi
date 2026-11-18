import { create } from 'zustand';
import {
  agendaItems,
  bucketOf,
  dueReminders,
  reminderKey,
  setRowDone,
  type AgendaItem,
} from '@/features/database/agenda';
import type { DatabaseContent } from '@/features/database/model';
import { documentAgendaItems, setMentionDone } from '@/features/editor/docAgenda';
import { dueGoogleReminders, reminderLabel } from '@/features/googleCalendar/agenda';
import { currentLocale, t } from '@/i18n';
import { notify } from '@/lib/notify';
import { backend } from '@/lib/backend';
import { openExternal } from '@/lib/links';
import { useGoogleCalendarWatch } from './googleCalendarWatch';
import { playSound } from './sounds';
import { useToasts } from './toasts';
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
    const sources = (await backend.listPages()).filter(
      (p) => p.kind === 'database' || p.kind === 'document',
    );
    const pages = await Promise.all(sources.map((p) => backend.getPage(p.id)));
    const items = pages.flatMap((p) => {
      if (!p.content) return [];
      return p.kind === 'database'
        ? agendaItems(p.id, p.content as DatabaseContent)
        : documentAgendaItems(p.id, p.content);
    });
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  updateDocument(pageId, content) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId),
      ...documentAgendaItems(pageId, content),
    ];
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  updateDatabase(pageId, db) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId),
      ...(db ? agendaItems(pageId, db) : []),
    ];
    set({ items, urgentCount: countUrgent([...items, ...get().jira]) });
  },

  setJiraItems(jira) {
    set({ jira, urgentCount: countUrgent([...get().items, ...jira]) });
  },
}));

/**
 * Coche ou décoche une tâche d'une page (ligne de base ou tâche d'un document qui porte une
 * date), depuis le panneau Tâches ou l'accueil (#88).
 */
export async function toggleAgendaItem(item: AgendaItem): Promise<void> {
  if (!item.done) playSound('check');
  const page = await backend.getPage(item.pageId);
  const { updateContent } = useWorkspace.getState();
  // Date écrite dans un document : la tâche qui la contient est cochée.
  if (item.propertyId === 'mention') {
    const content = setMentionDone(page.content, item.rowId, !item.done);
    await updateContent(item.pageId, content);
    useAgenda.getState().updateDocument(item.pageId, content);
    return;
  }
  const db = setRowDone(page.content as DatabaseContent, item.rowId, !item.done);
  await updateContent(item.pageId, db);
  useAgenda.getState().updateDatabase(item.pageId, db);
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

/**
 * Vérifie régulièrement les rappels échus (bases, documents, évènements Google Agenda) :
 * notification système + toast. Les rappels déjà envoyés sont mémorisés pour ne pas sonner
 * deux fois.
 * Limite connue : les rappels ne sonnent que lorsque l'application est ouverte.
 */
export function startReminderLoop(): () => void {
  let fired: Set<string> | null = null;

  const check = async () => {
    fired ??= new Set((await backend.getSetting<string[]>(FIRED_KEY)) ?? []);
    const now = new Date();
    const due = dueReminders(allAgendaItems(useAgenda.getState()), now, fired);
    // Rappels des évènements Google Agenda (cache du connecteur), coupés par leur réglage. Leur
    // clé ne dépend que de l'évènement, de son heure et du délai : une synchronisation qui
    // relit le même évènement ne le fait pas sonner une seconde fois.
    const watch = useGoogleCalendarWatch.getState();
    const google = watch.settings.reminders ? dueGoogleReminders(watch.upcoming, now, fired) : [];
    if (due.length === 0 && google.length === 0) return;
    for (const { event, key } of google) {
      fired.add(key);
      const when = reminderLabel(event, now);
      void notify(t('notices.reminder', { title: event.title }), `${event.calendarName} · ${when}`);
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
      useToasts.getState().push(
        {
          kind: 'reminder',
          message: `${item.title}${when}`,
          action: {
            label: t('notices.open'),
            run: () => useWorkspace.getState().open(item.pageId),
          },
        },
        12_000,
      );
    }
    await backend.setSetting(FIRED_KEY, [...fired].slice(-500));
    // Le passage d'un jour à l'autre change aussi le nombre d'échéances urgentes.
    useAgenda.setState({ urgentCount: countUrgent(allAgendaItems(useAgenda.getState())) });
  };

  void check();
  const timer = setInterval(() => void check(), CHECK_INTERVAL);
  return () => clearInterval(timer);
}
