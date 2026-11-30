// Fenêtre « Caractères spéciaux » : focus, clavier, insertion, sélection gardée (relecture PR 529).
import { Editor } from '@tiptap/core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { insertById } from './insertBlocks';
import { openSpecialChars, useSpecialChars } from './specialChars';
import { SpecialCharsDialog } from './SpecialCharsDialog';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const noRects = () => [] as unknown as DOMRectList;
Range.prototype.getClientRects ??= noRects;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();
Element.prototype.getClientRects ??= noRects;
// jsdom ne fait pas défiler : la grille y amène la case choisie.
Element.prototype.scrollIntoView ??= () => {};

let editor: Editor;
let root: Root;
let page: HTMLElement;
let host: HTMLElement;

const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
const dialog = () => document.querySelector('.sc-dialog');
const active = () => document.activeElement;
const key = (target: Element | null, k: string) =>
  act(async () => {
    target!.dispatchEvent(
      new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }),
    );
    await frame();
  });

/** Saisie dans un champ tenu par React (la valeur passe par l'accesseur natif). */
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function open() {
  await act(async () => {
    openSpecialChars(editor);
    await frame();
    await frame();
  });
}

beforeEach(async () => {
  localStorage.clear();
  page = document.createElement('div');
  document.body.append(page);
  editor = new Editor({
    element: page,
    extensions: documentExtensions('page'),
    content: '<p>Bonjour le monde</p>',
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SpecialCharsDialog editor={editor} />));
  // « le » sélectionné, focus dans le texte.
  editor.commands.setTextSelection({ from: 9, to: 11 });
  editor.view.focus();
});

afterEach(async () => {
  await act(async () => useSpecialChars.setState({ editor: null }));
  await act(async () => root.unmount());
  editor.destroy();
  document.body.innerHTML = '';
});

describe('caractères spéciaux', () => {
  it('s’ouvre avec le focus dans la recherche ; Échap ferme et rend le texte, sélection gardée', async () => {
    await open();
    expect(dialog()).not.toBeNull();
    expect(active()?.matches('.sc-search input')).toBe(true);
    await key(active(), 'Escape');
    expect(dialog()).toBeNull();
    expect(active()).toBe(editor.view.dom);
    expect(editor.getText()).toBe('Bonjour le monde');
    expect(
      editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to),
    ).toBe('le');
  });

  it('depuis l’onglet Insérer, la sélection ne part pas tant qu’aucun caractère n’est choisi', async () => {
    await act(async () => {
      insertById(editor, 'specialChars');
      await frame();
      await frame();
    });
    expect(dialog()).not.toBeNull();
    expect(editor.getText()).toBe('Bonjour le monde');
    await key(active(), 'Escape');
    expect(editor.getText()).toBe('Bonjour le monde');
  });

  it('depuis l’onglet Insérer, une sélection qui commence par « / » reste aussi', async () => {
    editor.commands.setContent('<p>voir /usr/bin ici</p>');
    editor.commands.setTextSelection({ from: 6, to: 14 });
    await act(async () => {
      insertById(editor, 'specialChars');
      await frame();
      await frame();
    });
    expect(dialog()).not.toBeNull();
    await key(active(), 'Escape');
    expect(editor.getText()).toBe('voir /usr/bin ici');
  });

  it('recherche, flèche bas vers la grille, choix : le caractère remplace la sélection', async () => {
    await open();
    await type(active() as HTMLInputElement, 'em dash');
    const cells = document.querySelectorAll('.sc-cell');
    expect([...cells].map((c) => c.textContent)).toEqual(['—']);
    await key(active(), 'ArrowDown');
    expect(active()).toBe(cells[0]);
    await act(async () => {
      (active() as HTMLButtonElement).click();
      await frame();
    });
    expect(dialog()).toBeNull();
    expect(editor.getText()).toBe('Bonjour — monde');
    expect(active()).toBe(editor.view.dom);
    // Gardé dans les récents, en tête à la prochaine ouverture.
    await open();
    expect(document.querySelector('.sc-scroll section')?.getAttribute('data-group')).toBe('recent');
  });

  it('Entrée dans la recherche insère le premier résultat', async () => {
    await open();
    await type(active() as HTMLInputElement, 'euro');
    await key(active(), 'Enter');
    expect(editor.getText()).toBe('Bonjour € monde');
  });

  it('flèches gauche et droite, Début et Fin dans la grille', async () => {
    await open();
    await key(active(), 'ArrowDown');
    const cells = [...document.querySelectorAll('.sc-cell')];
    expect(active()).toBe(cells[0]);
    await key(active(), 'ArrowRight');
    expect(active()).toBe(cells[1]);
    await key(active(), 'ArrowLeft');
    expect(active()).toBe(cells[0]);
    await key(active(), 'End');
    expect(active()).toBe(cells.at(-1));
    await key(active(), 'Home');
    expect(active()).toBe(cells[0]);
  });
});
