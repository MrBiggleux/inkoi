// Focus de la coque (docs/UI.md §4) : rendu à la fermeture de la palette, jamais laissé sur `<body>`.
import type { Editor } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { focusPage, holdFocus, returnFocus } from './focus';

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

function add<K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element = document.body) {
  return parent.appendChild(document.createElement(tag));
}

/** Coque minimale : la surface de contenu et son conteneur défilant. */
function shell() {
  const main = add('main');
  main.className = 'main';
  const scroller = add('div', main);
  scroller.style.overflowY = 'auto';
  return { main, scroller };
}

/** Document ouvert : le texte de son éditeur, comme `DocumentEditor` le déclare. */
function openDocument(parent: Element, editable = true) {
  const dom = add('div', parent);
  dom.tabIndex = 0;
  const editor = { isEditable: editable, view: { dom, focus: () => dom.focus() } };
  useActiveEditor.setState({ editor: editor as unknown as Editor });
  return dom;
}

let stop: (() => void) | undefined;
beforeEach(() => {
  document.body.replaceChildren();
  useActiveEditor.setState({ editor: null });
});
afterEach(() => stop?.());

describe('focusPage', () => {
  it('le texte du document ouvert', () => {
    const { scroller } = shell();
    const text = openDocument(scroller);
    focusPage();
    expect(document.activeElement).toBe(text);
  });

  it('sans document : le conteneur défilant de la surface, hors de l’ordre de Tab', () => {
    const { scroller } = shell();
    focusPage();
    expect(document.activeElement).toBe(scroller);
    expect(scroller.tabIndex).toBe(-1);
    // Le focus parti, le conteneur ne le reprend pas au premier clic dans un vide de la page.
    add('button').focus();
    expect(scroller.hasAttribute('tabindex')).toBe(false);
  });

  it('document en lecture seule ou vue sans défilement : la surface', () => {
    const { main, scroller } = shell();
    openDocument(scroller, false);
    scroller.style.overflowY = 'visible';
    focusPage();
    expect(document.activeElement).toBe(main);
  });
});

describe('returnFocus', () => {
  it('rend le focus à l’élément qui l’avait', () => {
    shell();
    const origin = add('button');
    const palette = add('div');
    add('input', palette).focus();
    returnFocus(origin, palette);
    expect(document.activeElement).toBe(origin);
  });

  it('ne reprend pas un focus déjà posé ailleurs (une commande qui ouvre un panneau)', () => {
    shell();
    const origin = add('button');
    const tab = add('button');
    tab.focus();
    returnFocus(origin, add('div'));
    expect(document.activeElement).toBe(tab);
  });

  it('élément d’origine disparu, ou aucun : la page', () => {
    const { scroller } = shell();
    const gone = add('button');
    gone.remove();
    returnFocus(gone);
    expect(document.activeElement).toBe(scroller);
    (document.activeElement as HTMLElement).blur();
    returnFocus(null);
    expect(document.activeElement).toBe(scroller);
  });
});

describe('holdFocus', () => {
  it('la commande retire l’élément d’origine (autre page) : le focus passe à la page', async () => {
    const { scroller } = shell();
    const origin = add('button', scroller);
    stop = holdFocus(origin);
    expect(document.activeElement).toBe(origin);
    origin.remove();
    expect(document.activeElement).toBe(document.body);
    await frame();
    expect(document.activeElement).toBe(scroller);
  });

  it('posé sur la surface en attendant, il passe au texte du document dès qu’il est là', async () => {
    const { scroller } = shell();
    stop = holdFocus(null);
    expect(document.activeElement).toBe(scroller);
    const text = openDocument(scroller);
    await frame();
    expect(document.activeElement).toBe(text);
  });

  it('s’arrête au premier geste : le focus est alors à l’utilisateur', async () => {
    const { scroller } = shell();
    const origin = add('button', scroller);
    stop = holdFocus(origin);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }));
    origin.remove();
    await frame();
    await frame();
    expect(document.activeElement).toBe(document.body);
  });

  it('ne dérange pas un focus posé par la commande (fenêtre, onglet d’un panneau)', async () => {
    shell();
    const origin = add('button');
    stop = holdFocus(origin);
    const field = add('input');
    field.focus();
    await frame();
    await frame();
    expect(document.activeElement).toBe(field);
  });
});
