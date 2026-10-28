import { create } from 'zustand';
import {
  agendaItems,
  bucketOf,
  dueReminders,
  reminderKey,
  type AgendaItem,
} from '@/features/database/agenda';
import type { DatabaseContent } from '@/features/database/model';
import { documentAgendaItems } from '@/features/editor/docAgenda';
import { notify } from '@/lib/notify';
import { backend } from '@/lib/backend';
import { useToasts } from './toasts';
import { useWorkspace } from './workspace';

const FIRED_KEY = 'reminders.fired';
const CHECK_INTERVAL = 30_000;

interface AgendaState {
  items: AgendaItem[];
  /** Échéances en retard ou du jour, non terminées (pastille de la barre d'activité). */
  urgentCount: number;
  loadAll: () => Promise<void>;
  /** Appelé à chaque sauvegarde d'une base de données. */
  updateDatabase: (pageId: string, db: DatabaseContent | null) => void;
  /** Appelé à chaque sauvegarde d'un document (dates avec rappel, dates dans les tâches). */
  updateDocument: (pageId: string, content: unknown) => void;
}

const countUrgent = (items: AgendaItem[]) =>
  items.filter((i) => ['overdue', 'today'].includes(bucketOf(i, new Date()))).length;

export const useAgenda = create<AgendaState>((set, get) => ({
  items: [],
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
    set({ items, urgentCount: countUrgent(items) });
  },

  updateDocument(pageId, content) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId),
      ...documentAgendaItems(pageId, content),
    ];
    set({ items, urgentCount: countUrgent(items) });
  },

  updateDatabase(pageId, db) {
    const items = [
      ...get().items.filter((i) => i.pageId !== pageId),
      ...(db ? agendaItems(pageId, db) : []),
    ];
    set({ items, urgentCount: countUrgent(items) });
  },
}));

/**
 * Vérifie régulièrement les rappels échus : notification système + toast.
 * Les rappels déjà envoyés sont mémorisés pour ne pas sonner deux fois.
 * Limite connue : les rappels ne sonnent que lorsque l'application est ouverte.
 */
export function startReminderLoop(): () => void {
  let fired: Set<string> | null = null;

  const check = async () => {
    fired ??= new Set((await backend.getSetting<string[]>(FIRED_KEY)) ?? []);
    const due = dueReminders(useAgenda.getState().items, new Date(), fired);
    if (due.length === 0) return;
    for (const item of due) {
      fired.add(reminderKey(item));
      const page = useWorkspace.getState().pages.find((p) => p.id === item.pageId);
      const when = item.date.includes('T') ? ` à ${item.date.slice(11, 16)}` : '';
      void notify(`Rappel : ${item.title}`, `${page?.title || 'Tâches'}${when}`);
      useToasts.getState().push(
        {
          kind: 'reminder',
          message: `${item.title}${when}`,
          action: { label: 'Ouvrir', run: () => useWorkspace.getState().open(item.pageId) },
        },
        12_000,
      );
    }
    await backend.setSetting(FIRED_KEY, [...fired].slice(-500));
    // Le passage d'un jour à l'autre change aussi le nombre d'échéances urgentes.
    useAgenda.setState({ urgentCount: countUrgent(useAgenda.getState().items) });
  };

  void check();
  const timer = setInterval(() => void check(), CHECK_INTERVAL);
  return () => clearInterval(timer);
}
