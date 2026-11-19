import { withFallbackTitle, type AgendaItem } from '@/features/database/agenda';
import { documentTasks } from '@/lib/tasks';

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
export function documentAgendaItems(pageId: string, content: unknown): AgendaItem[] {
  return documentTasks(pageId, content).map(withFallbackTitle);
}

/** Coche la tâche qui contient la date (ou marque le rappel fait) : nouveau contenu du document. */
export function setMentionDone(content: unknown, mentionId: string, done: boolean): unknown {
  const contains = (node: JsonNode): boolean =>
    (node.type === 'dateMention' && node.attrs?.id === mentionId) ||
    (node.content ?? []).some(contains);
  const update = (node: JsonNode, inTask: boolean): JsonNode => {
    if (!node || typeof node !== 'object') return node;
    if (
      node.type === 'taskItem' &&
      contains(node) &&
      !(node.content ?? []).some((c) => c.type === 'taskList' && contains(c))
    ) {
      return { ...node, attrs: { ...node.attrs, checked: done } };
    }
    if (node.type === 'dateMention' && node.attrs?.id === mentionId && !inTask)
      return { ...node, attrs: { ...node.attrs, done } };
    if (!node.content) return node;
    return {
      ...node,
      content: node.content.map((c) => update(c, inTask || node.type === 'taskItem')),
    };
  };
  return update(content as JsonNode, false);
}
