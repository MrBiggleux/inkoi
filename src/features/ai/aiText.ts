import type { Editor } from '@tiptap/core';
import { addRow, readDatabase } from '@/features/database/ops';
import { titleProperty } from '@/features/database/values';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';

/**
 * Passage entre l'éditeur et l'IA (#104) : le texte choisi part en Markdown (titres, listes,
 * gras, liens gardés) et la réponse revient en blocs (`insertMarkdown`).
 */

/** Texte de la sélection en Markdown ; texte brut si le Markdown n'est pas disponible. */
export function selectionMarkdown(editor: Editor, from: number, to: number): string {
  const slice = editor.state.doc.slice(from, to);
  const markdown = editor.markdown?.serialize({ type: 'doc', content: slice.content.toJSON() });
  return markdown?.trim() || editor.state.doc.textBetween(from, to, '\n');
}

/** Remplace `from`–`to` (ou insère en `from` si égaux) par les blocs d'une réponse Markdown. */
export function insertMarkdown(editor: Editor, from: number, to: number, markdown: string) {
  return editor
    .chain()
    .focus()
    .insertContentAt({ from, to }, markdown, { contentType: 'markdown' })
    .run();
}

/**
 * Insère une réponse Markdown après le bloc du curseur (ou à la fin de la page sans sélection),
 * sans couper le paragraphe en cours.
 */
export function insertAfterSelection(editor: Editor, markdown: string) {
  const { $to } = editor.state.selection;
  const at =
    editor.isFocused || $to.pos > 1
      ? $to.depth
        ? $to.after(1)
        : $to.pos
      : editor.state.doc.content.size;
  return insertMarkdown(editor, at, at, markdown);
}

/** Bases proposées pour les tâches extraites : celle qui s'appelle « Tâches » (ou proche) d'abord. */
export function taskDatabases(pages: readonly PageSummary[]): PageSummary[] {
  const bases = pages.filter((p) => p.kind === 'database');
  const tasks = (p: PageSummary) => (/t[âa]ch|task|zadat/i.test(p.title) ? 0 : 1);
  return [...bases].sort((a, b) => tasks(a) - tasks(b));
}

/** Ajoute une ligne par tâche (titre de la ligne) à la fin d'une base ; renvoie leur nombre. */
export async function addTasksToDatabase(pageId: string, tasks: string[]): Promise<number> {
  const page = await backend.getPage(pageId);
  let db = readDatabase(page.content);
  const title = titleProperty(db);
  for (const task of tasks) [db] = addRow(db, { [title.id]: task });
  await backend.updatePage(pageId, { content: db });
  return tasks.length;
}
