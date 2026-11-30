// Barre du document sous une fiche ouverte par-dessus lui, et recherche devant un éditeur sans
// barre (relecture du lot R1.2).
import { Editor } from '@tiptap/core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useThemeStore } from '@/store/theme';
import { activateEditor } from './activeEditor';
import { DocumentToolbar } from './DocumentToolbar';
import { documentExtensions } from './extensions';
import { hasFindBar, useFindUi } from './findUi';
import { ToolbarSlot } from './toolbarSlot';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const newEditor = () =>
  new Editor({ extensions: documentExtensions('page'), content: '<p>Texte</p>' });
/** Raccourci de l'éditeur, comme le clavier le lui envoie. */
const press = (editor: Editor, key: string) =>
  editor.view.someProp('handleKeyDown', (handle) =>
    // « Mod » : Ctrl sous jsdom (ce n'est pas un Mac).
    handle(editor.view, new KeyboardEvent('keydown', { key, ctrlKey: true })),
  );

let host: HTMLElement;
let unmount: () => void;
let doc: Editor;
let row: Editor;
let closers: (() => void)[];

beforeEach(async () => {
  useThemeStore.setState({ formatBar: true });
  useFindUi.getState().close();
  doc = newEditor();
  row = newEditor();
  closers = [activateEditor(doc)];
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  await act(async () =>
    root.render(
      <>
        <ToolbarSlot />
        <DocumentToolbar editor={doc} />
      </>,
    ),
  );
});
afterEach(() => {
  unmount();
  host.remove();
  closers.forEach((close) => close());
  doc.destroy();
  row.destroy();
  useThemeStore.setState({ formatBar: false });
});

describe('barre du document', () => {
  it('s’éteint tant qu’une fiche ouverte par-dessus le document a la main', async () => {
    const bar = () => host.querySelector<HTMLElement>('.doc-bar')!;
    expect(bar()).toBeTruthy();
    expect(bar().inert).toBeFalsy();
    // Volet ouvert depuis une vue de base dans le document : son éditeur passe devant.
    await act(async () => void closers.push(activateEditor(row, { overlay: true })));
    expect(bar().hasAttribute('inert')).toBe(true);
    // Volet fermé : le document reprend la main, sa barre aussi.
    await act(async () => closers.pop()!());
    expect(bar().hasAttribute('inert')).toBe(false);
  });

  it('la recherche ne s’ouvre que devant un éditeur qui a une barre', () => {
    expect(hasFindBar(doc)).toBe(true);
    // Le contenu d'une ligne a l'éditeur d'un document, mais pas sa barre.
    expect(hasFindBar(row)).toBe(false);
    press(row, 'f');
    expect(useFindUi.getState().editor).toBeNull();
    press(doc, 'f');
    expect(useFindUi.getState().editor).toBe(doc);
  });
});
