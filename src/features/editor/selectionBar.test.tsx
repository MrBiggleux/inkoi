// Barre de la sélection : gestionnaires posés sur le vrai `BubbleMenu` de Tiptap 3, qui leur passe
// `Object.create(évènement)` (issue 285, relecture de la PR 529).
import { Editor } from '@tiptap/core';
import { BubbleMenu } from '@tiptap/react/menus';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import {
  leaveBar,
  moveInToolbar,
  pasteIntoEditor,
  SELECTION_BAR,
  shouldShowBar,
} from './selectionBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom ne mesure rien : le menu se place d'après la sélection (comme `mentionMenu.test.tsx`).
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;
// ProseMirror crée un `ClipboardEvent` pour coller un texte (`pasteText`) ; jsdom n'en a pas.
(globalThis as { ClipboardEvent?: unknown }).ClipboardEvent ??= class extends Event {};

let editor: Editor;
let root: Root;
let host: HTMLElement;
let page: HTMLElement;
let button: HTMLButtonElement | null;

beforeEach(async () => {
  // L'éditeur dans la page : sans cela, il ne peut pas reprendre le focus.
  page = document.createElement('div');
  document.body.append(page);
  editor = new Editor({
    element: page,
    extensions: documentExtensions('page'),
    content: '<p>Un mot choisi ici</p>',
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root.render(
      <BubbleMenu
        editor={editor}
        pluginKey={SELECTION_BAR}
        shouldShow={() => true}
        onBlur={(event) => leaveBar(editor, event)}
        onPaste={(event) => pasteIntoEditor(editor, event)}
        onKeyDown={(event) => moveInToolbar(editor, event)}
      >
        <div className="bubble-group">
          <button ref={(el) => void (button = el)}>B</button>
          <button>I</button>
        </div>
      </BubbleMenu>,
    );
  });
  // « mot » sélectionné.
  editor.commands.setTextSelection({ from: 4, to: 7 });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  editor.destroy();
  page.remove();
});

/**
 * Collage tel que le navigateur l'envoie : `clipboardData` est un accesseur natif, qui refuse un
 * autre objet que l'évènement lui-même (« Illegal invocation » dans Chromium et WebKit). jsdom ne
 * connaît ni `ClipboardEvent` ni `DataTransfer` : l'accesseur reproduit ce contrôle.
 */
function pasteEvent(text: string): Event {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  const data = { getData: (type: string) => (type === 'text/plain' ? text : '') };
  Object.defineProperty(event, 'clipboardData', {
    get(this: unknown) {
      if (this !== event) throw new TypeError('Illegal invocation');
      return data;
    },
  });
  return event;
}

describe('barre de la sélection sur le vrai BubbleMenu', () => {
  it('un collage arrivé sur un bouton remplace la sélection dans l’éditeur (issue 285)', () => {
    expect(button).not.toBeNull();
    const event = pasteEvent('texte');
    button!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(editor.getText()).toBe('Un texte choisi ici');
  });

  it('flèches d’un bouton à l’autre, Échap rend le focus au texte', async () => {
    const [first, second] = button!.parentElement!.querySelectorAll('button');
    // Le menu de Tiptap n'est dans la page qu'affiché : on l'y met pour que le focus s'y pose.
    const bar = first.closest('.bubble-group')!.parentElement!;
    if (!bar.isConnected) document.body.append(bar);
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(document.activeElement).toBe(second);
    second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    // `commands.focus()` de Tiptap pose le focus à l'image suivante.
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.from).toBe(4);
    expect(editor.state.selection.to).toBe(7);
  });
});

describe('affichage de la barre', () => {
  const show = (bar: HTMLElement) =>
    shouldShowBar({ editor, element: bar, state: editor.state, from: 4, to: 7 });

  it('reste affichée quand le focus est sur un de ses boutons, pas ailleurs', () => {
    const bar = button!.closest('.bubble-group')!.parentElement!;
    if (!bar.isConnected) document.body.append(bar);
    editor.view.focus();
    expect(show(bar)).toBe(true);
    button!.focus();
    expect(show(bar)).toBe(true);
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    expect(show(bar)).toBe(false);
    outside.remove();
  });

  it('sortie par Tab depuis son dernier bouton : elle se cache', async () => {
    const bar = button!.closest('.bubble-group')!.parentElement!;
    if (!bar.isConnected) document.body.append(bar);
    const metas: unknown[] = [];
    editor.on('transaction', ({ transaction }) => {
      const meta: unknown = transaction.getMeta(SELECTION_BAR);
      if (meta !== undefined) metas.push(meta);
    });
    const [first, last] = bar.querySelectorAll('button');
    const outside = document.createElement('button');
    document.body.append(outside);
    // D'un bouton à l'autre : rien ; du dernier vers le texte : rien ; vers ailleurs : cachée.
    first.focus();
    last.focus();
    last.focus();
    editor.view.focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(metas).toEqual([]);
    last.focus();
    outside.focus();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(metas).toEqual(['hide']);
    outside.remove();
  });
});
