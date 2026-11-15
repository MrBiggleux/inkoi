import type { AgendaItem } from '@/features/database/agenda';
import type { ReminderOffset } from '@/features/database/model';
import { t } from '@/i18n';

interface JsonNode {
  type?: string;
  attrs?: Record<string, unknown>;
  content?: JsonNode[];
  text?: string;
}

/** Texte d'un bloc sans ses puces de date (le titre de l'échéance). */
function blockText(node: JsonNode): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'dateMention') return '';
  if (node.type === 'pageMention') return String(node.attrs?.title ?? '');
  if (node.type === 'personMention') return `@${String(node.attrs?.name ?? '')}`;
  return (node.content ?? []).map(blockText).join('');
}

/**
 * Échéances d'un document pour le panneau Tâches : les dates avec rappel, et les dates écrites
 * dans une tâche (case à cocher), terminées quand la tâche est cochée.
 */
export function documentAgendaItems(pageId: string, content: unknown): AgendaItem[] {
  const items: AgendaItem[] = [];
  const visit = (node: JsonNode, task: JsonNode | null, block: JsonNode | null) => {
    if (!node || typeof node !== 'object') return;
    const inTask = node.type === 'taskItem' ? node : task;
    const textBlock = node.content?.some((c) => c.type === 'text' || c.type === 'dateMention')
      ? node
      : block;
    if (node.type === 'dateMention' && typeof node.attrs?.date === 'string' && node.attrs.date) {
      const reminder = (node.attrs.reminder as ReminderOffset | null) ?? 'none';
      if (reminder !== 'none' || inTask) {
        const time =
          typeof node.attrs.time === 'string' && node.attrs.time ? `T${node.attrs.time}` : '';
        items.push({
          pageId,
          rowId: String(node.attrs.id ?? ''),
          propertyId: 'mention',
          title:
            (block ? blockText(block) : '').replace(/\s+/g, ' ').trim() ||
            t('editor.mentions.reminder'),
          date: `${node.attrs.date}${time}`,
          reminder,
          done: inTask ? inTask.attrs?.checked === true : node.attrs.done === true,
        });
      }
    }
    for (const child of node.content ?? []) visit(child, inTask, textBlock);
  };
  visit(content as JsonNode, null, null);
  return items.filter((i) => i.rowId);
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
