import { Editor, type JSONContent } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { listToTogglesTr } from './listToggle';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

const item = (text: string, children: string[] = []): JSONContent => ({
  type: 'listItem',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text }] },
    ...(children.length ? [{ type: 'bulletList', content: children.map((c) => item(c)) }] : []),
  ],
});

/** La liste de l'auteur (import Craft) : 001 seul, 002 et 003 avec deux sous-éléments. */
function editorWithList() {
  const editor = new Editor({
    extensions: documentExtensions('page', true),
    content: {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            item('Item 001'),
            item('Item 002', ['Item 002.001', 'Item 002.002']),
            item('Item 003', ['Item 003.001', 'Item 003.002']),
          ],
        },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

const shape = (editor: Editor) =>
  editor
    .getJSON()
    .content!.map((block: JSONContent) =>
      block.type === 'details'
        ? `▸ ${block.content![0].content?.[0]?.text} (${block.content![1].content![0].type})`
        : `${block.type} × ${block.content?.length ?? 0}`,
    );

describe('Transformer en bloc dépliant depuis une liste', () => {
  it('toute la liste : les éléments à sous-éléments deviennent des blocs dépliants', () => {
    const editor = editorWithList();
    const { doc } = editor.state;
    editor.view.dispatch(
      editor.state.tr.setSelection(
        TextSelection.between(doc.resolve(1), doc.resolve(doc.content.size - 1)),
      ),
    );
    editor.view.dispatch(listToTogglesTr(editor.state)!);
    expect(shape(editor)).toEqual([
      'bulletList × 1',
      '▸ Item 002 (bulletList)',
      '▸ Item 003 (bulletList)',
      // Paragraphe final que l'éditeur garde toujours en bas de page.
      'paragraph × 0',
    ]);
    // Le document reste valide pour le schéma (rien en lecture seule).
    expect(() => editor.state.doc.check()).not.toThrow();
  });

  it('curseur dans un élément : celui-là seulement', () => {
    const editor = editorWithList();
    const at = editor.state.doc.textContent.indexOf('Item 001');
    editor.commands.setTextSelection(at + 3);
    editor.view.dispatch(listToTogglesTr(editor.state)!);
    expect(shape(editor)[0]).toBe('▸ Item 001 (paragraph)');
    expect(shape(editor)[1]).toBe('bulletList × 2');
  });

  it('hors d’une liste : rien', () => {
    const editor = new Editor({
      extensions: documentExtensions('page', true),
      content: '<p>x</p>',
    });
    editors.push(editor);
    expect(listToTogglesTr(editor.state)).toBeNull();
  });
});
