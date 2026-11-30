import { isDay, nextOccurrence, TASK_PRIORITIES, TASK_REPEATS } from '@/lib/tasks';
import type { TaskPriority, TaskRepeat } from '@/lib/tasks';

/**
 * Détails d'une case à cocher (« tâche enrichie ») : échéance, heure, rappel, répétition,
 * priorité, indicateur, rangés dans les attributs du `taskItem` (donc dans le document, Yjs et
 * la synchronisation compris). Logique pure et testée (`taskDetails.test.ts`) ; l'extension et la
 * fenêtre sont dans `taskDetails.tsx`.
 */
export interface TaskDetails {
  /** Identifiant stable de la tâche (ligne `task` du panneau Tâches). */
  id: string | null;
  /** `YYYY-MM-DD`, ou `null` sans échéance. */
  due: string | null;
  /** `HH:mm`, ou `null` (toute la journée). */
  time: string | null;
  /** `none`, minutes avant l'échéance, ou `at:YYYY-MM-DDTHH:mm`. */
  reminder: string;
  repeat: TaskRepeat | null;
  priority: TaskPriority | null;
  flagged: boolean;
}

export const EMPTY_DETAILS: Omit<TaskDetails, 'id'> = {
  due: null,
  time: null,
  reminder: 'none',
  repeat: null,
  priority: null,
  flagged: false,
};

const isTime = (v: unknown): v is string => typeof v === 'string' && /^\d{2}:\d{2}$/.test(v);
const AT = /^at:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;
const OFFSETS = new Set(['none', '0', '5', '15', '60', '1440']);

/** Détails lus dans des attributs quelconques (contenu importé, ancienne version) : valeurs sûres. */
export function readTaskDetails(attrs: Record<string, unknown> | undefined): TaskDetails {
  const a = attrs ?? {};
  const reminder = typeof a.reminder === 'string' ? a.reminder : 'none';
  return {
    id: typeof a.id === 'string' && a.id ? a.id : null,
    due: isDay(a.due) ? a.due : null,
    time: isTime(a.time) ? a.time : null,
    reminder: OFFSETS.has(reminder) || AT.test(reminder) ? reminder : 'none',
    repeat: (TASK_REPEATS as readonly unknown[]).includes(a.repeat)
      ? (a.repeat as TaskRepeat)
      : null,
    priority: (TASK_PRIORITIES as readonly unknown[]).includes(a.priority)
      ? (a.priority as TaskPriority)
      : null,
    flagged: a.flagged === true,
  };
}

/** La tâche porte-t-elle un détail à montrer sous son texte ? */
export const hasDetails = (d: TaskDetails) =>
  d.due !== null || d.reminder !== 'none' || d.priority !== null || d.flagged;

const pad = (n: number) => String(n).padStart(2, '0');

/** `YYYY-MM-DDTHH:mm` d'une date locale. */
export const localStamp = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

/** Écart en jours entre deux `YYYY-MM-DD` (heure locale, à midi pour ignorer l'heure d'été). */
const dayDelta = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T12:00`).getTime() - new Date(`${from}T12:00`).getTime()) / 86_400_000,
  );

/**
 * Tâche répétée qu'on coche : elle reste ouverte et passe à l'échéance suivante ; un rappel à un
 * moment choisi avance d'autant (un rappel avant l'échéance la suit de lui-même). `null` si la
 * tâche ne se répète pas : elle se coche normalement.
 */
export function rolledOver(details: TaskDetails): Pick<TaskDetails, 'due' | 'reminder'> | null {
  if (!details.repeat || !details.due) return null;
  const due = nextOccurrence(details.due, details.repeat);
  let reminder = details.reminder;
  if (reminder.startsWith('at:')) {
    const at = new Date(reminder.slice(3));
    at.setDate(at.getDate() + dayDelta(details.due, due));
    reminder = `at:${localStamp(at)}`;
  }
  return { due, reminder };
}

/**
 * Rappel « dans N minutes » (1 heure, 4 heures…) : moment choisi, et l'échéance du jour du rappel
 * si la tâche n'en a pas (le panneau Tâches range les tâches par échéance).
 */
export function reminderIn(
  details: TaskDetails,
  minutes: number,
  now = new Date(),
): Pick<TaskDetails, 'due' | 'reminder'> {
  const at = localStamp(new Date(now.getTime() + minutes * 60_000));
  return { due: details.due ?? at.slice(0, 10), reminder: `at:${at}` };
}

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
}

/**
 * Coche ou décoche la case `task` d'identifiant `id` (panneau Tâches, accueil) : contenu du
 * document mis à jour. Cochée alors qu'elle se répète, elle passe à l'échéance suivante.
 */
export function setTaskDone(content: unknown, id: string, done: boolean): unknown {
  const patch = taskDonePatch(content, id, done);
  return patch ? setTaskAttrs(content, id, patch) : content;
}

/** Première case `task` d'identifiant `id` du contenu, `null` si elle n'y est pas. */
function findTask(node: JsonNode, id: string): JsonNode | null {
  if (!node || typeof node !== 'object') return null;
  if (node.type === 'taskItem' && node.attrs?.id === id) return node;
  for (const child of node.content ?? []) {
    const found = findTask(child, id);
    if (found) return found;
  }
  return null;
}

/**
 * Ce que cocher (ou décocher) la case `id` change à ses attributs : `checked`, ou, pour une
 * tâche répétée qu'on coche, l'échéance suivante. `null` si la case n'est pas dans le contenu.
 * Calculé une fois puis posé tel quel (`setTaskAttrs`), il peut s'appliquer deux fois sans
 * faire avancer deux fois une tâche répétée.
 */
export function taskDonePatch(
  content: unknown,
  id: string,
  done: boolean,
): Record<string, unknown> | null {
  const node = findTask(content as JsonNode, id);
  if (!node) return null;
  return (done ? rolledOver(readTaskDetails(node.attrs)) : null) ?? { checked: done };
}

/** Pose `attrs` sur la case `task` d'identifiant `id` : contenu mis à jour. */
export function setTaskAttrs(
  content: unknown,
  id: string,
  attrs: Record<string, unknown>,
): unknown {
  const update = (node: JsonNode): JsonNode => {
    if (!node || typeof node !== 'object') return node;
    let next = node;
    if (node.type === 'taskItem' && node.attrs?.id === id)
      next = { ...node, attrs: { ...node.attrs, ...attrs } };
    return next.content ? { ...next, content: next.content.map(update) } : next;
  };
  return update(content as JsonNode);
}
