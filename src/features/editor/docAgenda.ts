import { withFallbackTitle, type AgendaItem } from '@/features/database/agenda';
import { BULLET_ROW, documentTasks, isBulletTask } from '@/lib/tasks';

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

/**
 * Échéances d'un document pour le panneau Tâches : les dates avec rappel, et les dates écrites
 * dans une tâche (case à cocher), terminées quand la tâche est cochée. Extraction commune avec
 * le cœur (`src/lib/tasks.ts`, #98) ; titre par défaut traduit pour un bloc sans texte.
 */
export function documentAgendaItems(
  pageId: string,
  content: unknown,
  /** Jour du registre quotidien du bullet journal (#114, #116), sinon `null`. */
  day: string | null = null,
): AgendaItem[] {
  return documentTasks(pageId, content, day).map(withFallbackTitle);
}

/**
 * Coche la tâche qui contient la date (case à cocher ou puce de tâche du bullet journal), ou
 * marque le rappel fait : nouveau contenu du document.
 */
export function setMentionDone(content: unknown, mentionId: string, done: boolean): unknown {
  const contains = (node: JsonNode): boolean =>
    (node.type === 'dateMention' && node.attrs?.id === mentionId) ||
    (node.content ?? []).some(contains);
  const isTask = (node: JsonNode) => node.type === 'taskItem' || isBulletTask(node);
  const update = (node: JsonNode, inTask: boolean): JsonNode => {
    if (!node || typeof node !== 'object') return node;
    if (
      isTask(node) &&
      contains(node) &&
      !(node.content ?? []).some(
        (c) => (c.type === 'taskList' || c.type === 'bulletLog') && contains(c),
      )
    ) {
      return node.type === 'taskItem'
        ? { ...node, attrs: { ...node.attrs, checked: done } }
        : { ...node, attrs: { ...node.attrs, state: done ? 'done' : 'open' } };
    }
    if (node.type === 'dateMention' && node.attrs?.id === mentionId && !inTask)
      return { ...node, attrs: { ...node.attrs, done } };
    if (!node.content) return node;
    return {
      ...node,
      content: node.content.map((c) => update(c, inTask || isTask(node))),
    };
  };
  return update(content as JsonNode, false);
}

/**
 * Fait ou rouvre la puce de tâche `bullet:<rang>` d'un registre quotidien (#116) : même rang que
 * l'extraction (puces de tâches à faire ou faites, dans l'ordre du document). Contenu inchangé si
 * la puce n'existe plus.
 */
export function setBulletDone(content: unknown, rowId: string, done: boolean): unknown {
  const target = Number(rowId.slice(BULLET_ROW.length));
  if (!rowId.startsWith(BULLET_ROW) || !Number.isInteger(target)) return content;
  let rank = 0;
  const update = (node: JsonNode): JsonNode => {
    if (!node || typeof node !== 'object') return node;
    let next = node;
    if (isBulletTask(node) && rank++ === target)
      next = { ...node, attrs: { ...node.attrs, state: done ? 'done' : 'open' } };
    return next.content ? { ...next, content: next.content.map(update) } : next;
  };
  return update(content as JsonNode);
}
