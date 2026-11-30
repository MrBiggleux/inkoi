import { databaseTasks, type TaskItem, type TaskPriority, type TaskRepeat } from '@/lib/tasks';
import { parseLocalDate } from '@/lib/time';
import type { DatabaseContent, ReminderOffset, Row } from './model';
import { t, type MessageKey } from '@/i18n';
import { translatedLabels } from './labels';

/** Une échéance : une ligne datée d'une base de données. */
export interface AgendaItem {
  pageId: string;
  rowId: string;
  propertyId: string;
  title: string;
  /** `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`. */
  date: string;
  reminder: ReminderOffset;
  done: boolean;
  /**
   * Tâche venue d'un ticket Jira assigné (lecture seule) : un clic ouvre le ticket, elle ne se
   * coche pas. `pageId` vaut alors `jira:<site>` et `rowId` la clé du ticket.
   */
  jira?: { key: string; siteId: string; url: string; siteName: string };
  /** Case à cocher d'un document (`task`) : priorité, indicateur, répétition. */
  priority?: TaskPriority;
  flagged?: boolean;
  repeat?: TaskRepeat;
  /**
   * Tâche du contenu d'une ligne de base (ADR 0021 §5) : la ligne qui la porte ; `rowId` est
   * alors l'identifiant de la tâche dans ce contenu.
   */
  sourceRow?: string;
}

/** Heure du rappel pour une date sans heure. */
const DEFAULT_HOUR = 9;

/** Une ligne est terminée si une case est cochée ou si une option « terminé » est choisie. */
export function isRowDone(db: DatabaseContent, row: Row): boolean {
  return db.properties.some((p) => {
    const value = row.cells[p.id];
    if (p.type === 'checkbox') return value === true;
    if (p.type === 'select') return !!p.options?.find((o) => o.id === value)?.done;
    return false;
  });
}

/** Marque une ligne terminée (ou non) : case à cocher en priorité, sinon statut. */
export function setRowDone(db: DatabaseContent, rowId: string, done: boolean): DatabaseContent {
  const checkbox = db.properties.find((p) => p.type === 'checkbox');
  const status = db.properties.find((p) => p.type === 'select' && p.options?.some((o) => o.done));
  const rows = db.rows.map((row) => {
    if (row.id !== rowId) return row;
    const cells = { ...row.cells };
    if (checkbox) cells[checkbox.id] = done;
    else if (status) {
      const option = done
        ? status.options!.find((o) => o.done)
        : status.options!.find((o) => !o.done);
      cells[status.id] = option?.id ?? null;
    }
    return { ...row, cells, updatedAt: new Date().toISOString() };
  });
  return { ...db, rows };
}

/** Échéances d'une base (titre par défaut traduit pour une ligne sans nom). */
export function agendaItems(pageId: string, db: DatabaseContent): AgendaItem[] {
  return databaseTasks(pageId, db).map(withFallbackTitle);
}

/**
 * Titre affiché d'une tâche : celui de la ligne ou du bloc, sinon un titre par défaut traduit
 * (le cœur et `src/lib/tasks.ts` gardent un titre vide).
 */
export function withFallbackTitle(task: TaskItem): AgendaItem {
  const fallback =
    task.propertyId === 'mention' || task.propertyId === 'task'
      ? t('editor.mentions.reminder')
      : t('database.untitled');
  return { ...task, title: task.title || fallback, reminder: task.reminder as ReminderOffset };
}

/** Moment où le rappel doit sonner, ou `null` sans rappel. */
export function reminderTime(item: AgendaItem): Date | null {
  if (item.reminder === 'none') return null;
  // Moment choisi (« dans 1 heure », « personnalisé ») plutôt qu'un délai avant l'échéance.
  if (item.reminder.startsWith('at:')) return parseLocalDate(item.reminder.slice(3));
  const date = parseLocalDate(item.date);
  if (!item.date.includes('T')) date.setHours(DEFAULT_HOUR, 0, 0, 0);
  return new Date(date.getTime() - Number(item.reminder) * 60_000);
}

/**
 * Ligne qui porte une tâche de fiche, devant son identifiant : deux lignes au contenu copié
 * (ligne dupliquée) portent des tâches de mêmes identifiants. Rien pour les autres tâches, dont
 * les clés ne changent pas.
 */
const inRow = (item: Pick<AgendaItem, 'rowId' | 'sourceRow'>) =>
  item.sourceRow === undefined ? item.rowId : `${item.sourceRow}/${item.rowId}`;

/** Clé d'une tâche dans une liste (React), unique même entre deux lignes au contenu copié. */
export const agendaItemKey = (
  item: Pick<AgendaItem, 'pageId' | 'rowId' | 'propertyId' | 'sourceRow'>,
) => `${item.pageId}:${inRow(item)}:${item.propertyId}`;

/** Clé d'un rappel envoyé, la même que celle du cœur (`Task::reminder_key`). */
export const reminderKey = (item: AgendaItem) =>
  `${item.pageId}:${inRow(item)}:${item.propertyId}:${item.date}:${item.reminder}`;

/** Rappels à déclencher : échus depuis moins d'un jour, non terminés, pas encore envoyés. */
export function dueReminders(items: AgendaItem[], now: Date, fired: Set<string>): AgendaItem[] {
  return items.filter((item) => {
    const at = reminderTime(item);
    if (!at || item.done || fired.has(reminderKey(item))) return false;
    const delta = now.getTime() - at.getTime();
    return delta >= 0 && delta < 24 * 3600_000;
  });
}

export type AgendaBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'done';

export const BUCKET_KEYS: Record<AgendaBucket, MessageKey> = {
  overdue: 'database.agenda.overdue',
  today: 'database.agenda.today',
  tomorrow: 'database.agenda.tomorrow',
  week: 'database.agenda.week',
  later: 'database.agenda.later',
  done: 'database.agenda.done',
};

/** Libellés des groupes, dans la langue courante à chaque lecture. */
export const BUCKET_LABELS: Record<AgendaBucket, string> = translatedLabels(BUCKET_KEYS);

export function bucketOf(item: AgendaItem, now: Date): AgendaBucket {
  if (item.done) return 'done';
  const day = parseLocalDate(item.date.slice(0, 10));
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) return 'overdue';
  if (days === 0)
    return item.date.includes('T') && parseLocalDate(item.date) < now ? 'overdue' : 'today';
  if (days === 1) return 'tomorrow';
  if (days < 7) return 'week';
  return 'later';
}
