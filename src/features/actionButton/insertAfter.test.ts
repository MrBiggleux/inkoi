import { Editor, type JSONContent } from '@tiptap/core';
import { afterEach, expect, it } from 'vitest';
import { documentExtensions } from '@/features/editor/extensions';
import { insertAfter } from './runTemplate';

const editors: Editor[] = [];
const make = (content: JSONContent[]) => {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: documentExtensions('p'),
    content: { type: 'doc', content },
  });
  editors.push(editor);
  return editor;
};
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const button = {
  type: 'actionButton',
  attrs: { action: 'tool', tool: 'github__comment_issue', input: { number: 3 } },
};
const find = (editor: Editor) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'actionButton') at = pos;
  });
  return at;
};
const types = (editor: Editor) => editor.getJSON().content!.map((n) => n.type);

it('insère le modèle juste sous le bouton, et place le curseur dedans', () => {
  const editor = make([button, p('après')]);
  expect(insertAfter(editor, find(editor), [p('un'), p('deux')])).toBe(true);
  expect(types(editor).slice(0, 4)).toEqual([
    'actionButton',
    'paragraph',
    'paragraph',
    'paragraph',
  ]);
  expect(editor.state.selection.$from.parent.textContent).toBe('un');
  // Un seul « Annuler » retire tout.
  editor.commands.undo();
  expect(editor.getText()).not.toContain('deux');
});

it('dans un encadré, reste dans l’encadré', () => {
  const editor = make([{ type: 'callout', content: [button, p('fin')] }]);
  insertAfter(editor, find(editor), [p('un')]);
  expect(editor.getJSON().content![0].content!.map((n) => n.type)).toEqual([
    'actionButton',
    'paragraph',
    'paragraph',
  ]);
});

it('se copie et se colle avec ses réglages', () => {
  const editor = make([button]);
  const copy = make([]);
  copy.commands.setContent(editor.getHTML());
  expect(copy.getJSON().content![0]).toMatchObject(button);
});
