// Vrai éditeur de document monté dans jsdom, avec ses vues React : pour essayer un bloc comme on
// s'en sert (clavier, clics, réglage), sur le moteur de démonstration.
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorContent } from '@tiptap/react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { documentExtensions } from '@/features/editor/extensions';
import { runSlash, slashItems, type SlashId } from '@/features/editor/slashCommands';
import { settle } from '@/features/lighten/testEditors';

let cleanups: (() => void)[] = [];

export async function mountEditor(content: JSONContent[], { pageId = 'p', editable = true } = {}) {
  const host = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({
    extensions: documentExtensions(pageId),
    content: { type: 'doc', content },
    editable,
  });
  const root = createRoot(host);
  cleanups.push(() => {
    act(() => root.unmount());
    editor.destroy();
    host.remove();
  });
  await act(async () => root.render(<EditorContent editor={editor} />));
  await settle(20);
  return { editor, host };
}

/** À appeler dans `afterEach`. */
export function unmountEditors() {
  cleanups.forEach((clean) => clean());
  cleanups = [];
}

/** Commande du menu « / », lancée au curseur. */
export async function slash(editor: Editor, id: SlashId) {
  // Comme quand on tape « / » : le texte a déjà le focus.
  await act(async () => editor.view.focus());
  const item = slashItems().find((i) => i.key === id)!;
  await act(async () => {
    const { from } = editor.state.selection;
    runSlash(editor, item, { from, to: from });
  });
  await settle(30);
}

/** Touche pressée sur l'élément qui a le focus. */
export async function press(key: string, init: KeyboardEventInit = {}) {
  await act(async () => {
    document.activeElement!.dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }),
    );
  });
  await settle(30);
}

export async function click(element: Element | null | undefined) {
  // i18n-ignore : erreur d'un test, jamais affichée par l'application.
  if (!element) throw new Error('élément à cliquer introuvable');
  await act(async () => (element as HTMLElement).click());
  await settle(30);
}

/** Saisie dans un champ contrôlé par React. */
export async function type(field: Element | null | undefined, value: string) {
  // i18n-ignore : erreur d'un test, jamais affichée par l'application.
  if (!field) throw new Error('champ introuvable');
  await act(async () => {
    const proto = Object.getPrototypeOf(field) as object;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** Bouton dont le texte ou le libellé est `name`. */
export const button = (name: string, root: ParentNode = document) =>
  [...root.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === name || b.getAttribute('aria-label') === name,
  );
