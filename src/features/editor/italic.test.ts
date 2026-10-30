import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it } from 'vitest';
import { InlineCalc } from './inlineCalc';
import { Italic } from './italic';

// Chaque éditeur est détruit après son test : sinon l'observateur DOM de ProseMirror garde un
// minuteur qui peut se déclencher après le démontage de jsdom (« document is not defined »).
const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

/** Tape le texte caractère par caractère, comme au clavier, pour déclencher les règles de saisie. */
function type(text: string): Editor {
  const editor = new Editor({
    extensions: [StarterKit.configure({ italic: false }), Italic, InlineCalc],
  });
  editors.push(editor);
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp('handleTextInput', (f) =>
      f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)),
    );
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
  }
  return editor;
}

describe('saisie', () => {
  it("les signes de multiplication ne deviennent pas de l'italique", () => {
    const editor = type('(340 + 2 * 129,5) * 1,1 = ');
    expect(editor.getText()).toBe('(340 + 2 * 129,5) * 1,1 = 658,9 ');
    expect(editor.getHTML()).not.toContain('<em>');
  });

  it("*mot* reste de l'italique", () => {
    const editor = type('un *mot* ');
    expect(editor.getHTML()).toContain('<em>mot</em>');
  });
});
