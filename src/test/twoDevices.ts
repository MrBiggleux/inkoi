// Deux appareils sur la même page, pour les essais de synchronisation : deux éditeurs branchés
// chacun sur son `Y.Doc`, avec les extensions de l'application, et l'échange de leurs mises à jour.
import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, expect } from 'vitest';
import * as Y from 'yjs';
import { documentExtensions } from '@/features/editor/extensions';
import { collaborationExtensions } from '@/features/editor/sharedContent';

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

/** Éditeur de l'application sur ce `Y.Doc` (mêmes extensions que `DocumentEditor`). */
export function editorOn(doc: Y.Doc): Editor {
  const editor = new Editor({
    extensions: [
      ...documentExtensions('page', true),
      ...collaborationExtensions(doc, { onProblem: () => {}, onRefused: () => {} }),
    ],
  });
  editors.push(editor);
  return editor;
}

/** Un passage de synchronisation : chaque appareil reçoit ce que l'autre a de plus. */
export function exchange(a: Y.Doc, b: Y.Doc) {
  const fromA = Y.encodeStateAsUpdate(a, Y.encodeStateVector(b));
  const fromB = Y.encodeStateAsUpdate(b, Y.encodeStateVector(a));
  Y.applyUpdate(b, fromA);
  Y.applyUpdate(a, fromB);
}

// Mêmes éléments et mêmes suppressions (une suppression ne fait pas avancer le vecteur d'état).
const sameState = (a: Y.Doc, b: Y.Doc) => Y.equalSnapshots(Y.snapshot(a), Y.snapshot(b));

/**
 * Synchronise jusqu'au repos : ce qu'un appareil écrit en recevant l'autre (une frappe reportée
 * dans un bloc déplacé) part au passage suivant, comme dans l'application. Rend le nombre de
 * passages faits.
 */
export function sync(a: Y.Doc, b: Y.Doc): number {
  for (let pass = 1; pass <= 6; pass++) {
    exchange(a, b);
    if (sameState(a, b)) return pass;
  }
  // i18n-ignore : message d'un essai, jamais affiché
  throw new Error('les deux appareils ne convergent pas');
}

export const p = (text = ''): JSONContent => ({
  type: 'paragraph',
  content: text ? [{ type: 'text', text }] : [],
});
export const callout = (...content: JSONContent[]): JSONContent => ({ type: 'callout', content });
export const quote = (...content: JSONContent[]): JSONContent => ({ type: 'blockquote', content });
export const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content });
export const bullets = (...content: JSONContent[]): JSONContent => ({
  type: 'bulletList',
  content,
});

/** Forme d'un document en une ligne : types, imbrication et texte des blocs. */
export const outline = (node: PMNode): string =>
  node.isTextblock
    ? `${node.type.name}${node.textContent ? `"${node.textContent}"` : ''}`
    : node.isLeaf
      ? node.type.name
      : `${node.type.name}(${Array.from({ length: node.childCount }, (_, i) => outline(node.child(i))).join(' ')})`;

/** Position du bloc de texte `text` (avant son nœud). */
export function blockPos(editor: Editor, text: string): number {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent === text) at = pos;
  });
  // i18n-ignore : message d'un essai, jamais affiché
  if (at < 0) throw new Error(`bloc « ${text} » introuvable`);
  return at;
}

/** Curseur à la fin du bloc de texte `text`. */
export function cursorIn(editor: Editor, text: string): number {
  const pos = blockPos(editor, text);
  const at = pos + 1 + editor.state.doc.nodeAt(pos)!.content.size;
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
  return at;
}

/** Frappe à la fin du bloc de texte `text`. */
export function typeIn(editor: Editor, text: string, typed: string) {
  cursorIn(editor, text);
  editor.commands.insertContent(typed);
}

export function press(editor: Editor, key: string, shiftKey = false) {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }),
  );
}

/** Deux appareils sur la même page, déjà synchronisés. */
export function devices(...content: JSONContent[]) {
  const [a, b] = [new Y.Doc(), new Y.Doc()];
  const [ea, eb] = [editorOn(a), editorOn(b)];
  ea.commands.setContent({ type: 'doc', content });
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  expect(outline(eb.state.doc)).toBe(outline(ea.state.doc));
  return { a, b, ea, eb };
}
