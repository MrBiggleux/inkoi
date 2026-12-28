import type { Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';
import { currentPageId } from '@/features/editor/pageLinks';
import { createTree } from '@/features/templates/instantiate';
import { t } from '@/i18n';
import { backend } from '@/lib/backend';
import { useToasts } from '@/store/toasts';
import { useWorkspace } from '@/store/workspace';
import { templateBlocks, type ButtonAttrs } from './model';
import { buttonTemplates, fitsHere } from './templates';

/**
 * Insère des blocs juste après celui de `pos`, dans son conteneur (encadré, élément de liste… : tous
 * acceptent n'importe quel bloc) ; le curseur va dedans.
 */
export function insertAfter(editor: Editor, pos: number, blocks: object[]): boolean {
  const { doc, schema } = editor.state;
  const node = doc.nodeAt(pos);
  if (!node || !blocks.length) return false;
  const at = pos + node.nodeSize;
  return editor
    .chain()
    .command(({ tr }) => (tr.insert(at, Fragment.fromJSON(schema, blocks)), true))
    .setTextSelection(at + 1)
    .focus()
    .scrollIntoView()
    .run();
}

/**
 * Insère le modèle du bouton. Sous-page : créée sans quitter la page, son lien va sous le bouton
 * et la notification l'ouvre. Rend `false` si le modèle n'existe plus.
 */
export async function runTemplate(
  editor: Editor,
  attrs: ButtonAttrs,
  getPos: () => number | undefined,
): Promise<boolean> {
  const template = (await buttonTemplates()).find((m) => m.id === attrs.templateId);
  if (!template) return false;
  const page = template.build();
  // Position relue après l'attente : le document a pu changer entre-temps.
  const insert = (blocks: object[]) => {
    const pos = editor.isDestroyed ? undefined : getPos();
    if (pos !== undefined) insertAfter(editor, pos, blocks);
  };
  if (attrs.place === 'here' && fitsHere(page)) {
    insert(templateBlocks(page.content));
    return true;
  }
  const id = await createTree(page, currentPageId(editor));
  useWorkspace.setState({ pages: await backend.listPages() });
  insert([{ type: 'pageLink', attrs: { pageId: id, title: page.title } }]);
  useToasts.getState().push({
    message: t('templates.created', { name: template.name }),
    kind: 'success',
    action: { label: t('editor.actionButton.open'), run: () => useWorkspace.getState().open(id) },
  });
  return true;
}
