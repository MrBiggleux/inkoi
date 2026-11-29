// Menu contextuel du kit : il rend le focus à son élément d'origine avant d'exécuter une entrée,
// si bien qu'une fenêtre ouverte par cette entrée le lui rend à son tour (docs/UI.md §4).
import { MotionGlobalConfig } from 'motion/react';
import { act, StrictMode, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openMenu, openMenuFrom, useMenu, type MenuItem } from './contextMenu';
import { ContextMenu } from './Menu';
import { Modal } from './Modal';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;

/** Carte à menu contextuel : une entrée ouvre une fenêtre, comme « Couverture du carnet… ». */
function Card() {
  const [dialog, setDialog] = useState(false);
  const items: MenuItem[] = [
    { label: 'Ouvrir', onClick: () => {} },
    { label: 'Couverture…', onClick: () => setDialog(true) },
  ];
  return (
    <>
      <button
        id="card"
        onContextMenu={(e) => openMenu(e, items)}
        onKeyDown={(e) => e.key === 'F10' && e.shiftKey && openMenuFrom(e.currentTarget, items)}
      >
        Carnet
      </button>
      <ContextMenu />
      <Modal open={dialog} onClose={() => setDialog(false)} title="Couverture" closeLabel="Fermer">
        <input id="field" autoFocus />
      </Modal>
    </>
  );
}

function mount(node: ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(node));
}
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const el = (id: string) => document.getElementById(id) as HTMLElement;
const entry = (label: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.context-menu .menu-item')].find((b) =>
    b.textContent?.includes(label),
  )!;
async function escape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  act(() => void document.activeElement!.dispatchEvent(event));
  await settle();
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  document.body.replaceChildren();
});
afterEach(() => {
  act(() => useMenu.getState().hide());
  act(() => root.unmount());
  MotionGlobalConfig.skipAnimations = false;
});

describe.each([false, true])('menu contextuel du kit (mode strict : %s)', (strict) => {
  const render = () => mount(strict ? <StrictMode>{<Card />}</StrictMode> : <Card />);

  it('ouvert au clavier : la fenêtre d’une entrée rend le focus à l’élément du menu', async () => {
    render();
    el('card').focus();
    const key = new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true });
    act(() => void el('card').dispatchEvent(key));
    await settle();
    act(() => entry('Couverture').click());
    await settle();
    expect(document.activeElement).toBe(el('field'));
    await escape();
    expect(document.activeElement).toBe(el('card'));
  });

  it('ouvert par un clic droit : de même', async () => {
    render();
    el('card').focus();
    const click = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => void el('card').dispatchEvent(click));
    await settle();
    act(() => entry('Couverture').click());
    await settle();
    await escape();
    expect(document.activeElement).toBe(el('card'));
  });

  it('Échap sur le menu : le focus revient à son élément', async () => {
    render();
    el('card').focus();
    const key = new KeyboardEvent('keydown', { key: 'F10', shiftKey: true, bubbles: true });
    act(() => void el('card').dispatchEvent(key));
    await settle();
    expect(document.activeElement).toBe(entry('Ouvrir'));
    await escape();
    expect(document.querySelector('.context-menu')).toBeNull();
    expect(document.activeElement).toBe(el('card'));
  });
});
