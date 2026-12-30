import { TextSelection } from '@tiptap/pm/state';
import { EditorView } from '@tiptap/pm/view';
import { act } from 'react';
import { vi } from 'vitest';
import { docText, richDoc } from '../richEditing';
import { plainRich, writeRich, type RichText } from '../richText';

/*
 * Essais seulement : écrire dans l'objet ouvert, que son champ soit une ligne (`ObjectEditor`) ou
 * un texte riche (`RichEditor`). jsdom ne sait pas taper dans un `contenteditable` : la frappe
 * passe par la vue de ProseMirror, retrouvée par le focus qu'elle demande à son montage.
 */
export async function trackEditors() {
  // L'éditeur se charge à part ; lu d'avance, il s'ouvre dès la première frappe.
  await import('../RichEditor');
  const focus = vi.spyOn(EditorView.prototype, 'focus');
  const view = () => {
    const found = focus.mock.contexts.at(-1) as EditorView | undefined;
    if (!found || found.isDestroyed) throw new Error('no open editor');
    return found;
  };
  const isField = (element: Element): element is HTMLInputElement => element.tagName === 'INPUT';
  return {
    view,
    text: (element: Element) => (isField(element) ? element.value : docText(view().state.doc).text),
    rich: () => writeRich(docText(view().state.doc).rich),
    /** Remplace tout le texte, curseur à la fin, comme une frappe. */
    type(element: Element, value: string | RichText) {
      act(() => {
        if (isField(element)) {
          element.value = String(value);
          element.setSelectionRange(element.value.length, element.value.length);
          element.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        const { state } = view();
        const doc = richDoc(typeof value === 'string' ? plainRich(value) : value);
        const tr = state.tr.replaceWith(0, state.doc.content.size, doc.content);
        view().dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)));
      });
    },
    /** Choisit du texte, par ses positions dans la première ligne. */
    select(from: number, to = from) {
      act(() => {
        const { state } = view();
        view().dispatch(state.tr.setSelection(TextSelection.create(state.doc, from + 1, to + 1)));
      });
    },
  };
}
