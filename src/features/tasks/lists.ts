import { bucketOf, type AgendaBucket, type AgendaItem } from '@/features/database/agenda';
import type { TaskPriority } from '@/lib/tasks';

/**
 * Listes du panneau Tâches : la même liste de tâches vue sous plusieurs angles (Aujourd'hui,
 * À venir, Avec indicateur, Prioritaires, Répétées, Par page), comme les listes intelligentes
 * des agendas. Logique pure, testée (`lists.test.ts`) ; le panneau ne fait que l'afficher.
 */
export const TASK_LISTS = [
  'all',
  'today',
  'upcoming',
  'flagged',
  'priority',
  'repeating',
  'byPage',
] as const;
export type TaskListId = (typeof TASK_LISTS)[number];

export const isTaskList = (v: unknown): v is TaskListId =>
  (TASK_LISTS as readonly unknown[]).includes(v);

const BUCKETS: AgendaBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'done'];
const PRIORITIES: TaskPriority[] = ['high', 'medium', 'low'];

/** La tâche appartient-elle à la liste (faite ou non) ? */
export function inList(item: AgendaItem, list: TaskListId, now: Date): boolean {
  switch (list) {
    case 'all':
    case 'byPage':
      return true;
    case 'today':
      return ['overdue', 'today'].includes(bucketOf(item, now));
    case 'upcoming':
      return ['tomorrow', 'week', 'later'].includes(bucketOf(item, now));
    case 'flagged':
      return item.flagged === true;
    case 'priority':
      return item.priority !== undefined;
    case 'repeating':
      return item.repeat !== undefined;
  }
}

/** Nombre de tâches à faire de chaque liste (pastilles). */
export function listCounts(items: readonly AgendaItem[], now: Date): Record<TaskListId, number> {
  const counts = Object.fromEntries(TASK_LISTS.map((l) => [l, 0])) as Record<TaskListId, number>;
  for (const item of items) {
    if (item.done) continue;
    for (const list of TASK_LISTS) if (inList(item, list, now)) counts[list]++;
  }
  return counts;
}

/** Groupe affiché : un moment (en retard, aujourd'hui…), une priorité ou une page. */
export type TaskGroup =
  | { kind: 'bucket'; key: string; bucket: AgendaBucket; items: AgendaItem[] }
  | { kind: 'priority'; key: string; priority: TaskPriority; items: AgendaItem[] }
  | { kind: 'page'; key: string; pageId: string; items: AgendaItem[] };

const byDate = (a: AgendaItem, b: AgendaItem) => a.date.localeCompare(b.date);

/**
 * Groupes d'une liste, dans l'ordre d'affichage, sans groupe vide. Les tâches faites ne
 * paraissent qu'avec `showDone` : dans un groupe « Terminées » à la fin, ou dans leur page.
 */
export function groupList(
  items: readonly AgendaItem[],
  list: TaskListId,
  now: Date,
  showDone: boolean,
): TaskGroup[] {
  const kept = items.filter((i) => inList(i, list, now) && (showDone || !i.done)).sort(byDate);
  if (list === 'byPage') {
    // Pages dans l'ordre de leur prochaine échéance (les tâches sont déjà triées par date).
    const pages = new Map<string, AgendaItem[]>();
    for (const item of kept) {
      const group = pages.get(item.pageId);
      if (group) group.push(item);
      else pages.set(item.pageId, [item]);
    }
    return [...pages].map(([pageId, group]) => ({
      kind: 'page',
      key: `page:${pageId}`,
      pageId,
      // À faire d'abord, puis les faites.
      items: [...group.filter((i) => !i.done), ...group.filter((i) => i.done)],
    }));
  }
  if (list === 'priority') {
    const groups: TaskGroup[] = PRIORITIES.map((priority) => ({
      kind: 'priority',
      key: `priority:${priority}`,
      priority,
      items: kept.filter((i) => !i.done && i.priority === priority),
    }));
    groups.push({
      kind: 'bucket',
      key: 'bucket:done',
      bucket: 'done',
      items: kept.filter((i) => i.done),
    });
    return groups.filter((g) => g.items.length > 0);
  }
  return BUCKETS.map((bucket): TaskGroup => ({
    kind: 'bucket',
    key: `bucket:${bucket}`,
    bucket,
    items: kept.filter((i) => bucketOf(i, now) === bucket),
  })).filter((g) => g.items.length > 0);
}
