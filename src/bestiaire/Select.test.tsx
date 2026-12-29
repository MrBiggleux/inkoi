// Liste du kit ouverte à la souris : le clavier doit la suivre. WebKit (la WebView de macOS) ne
// donne pas le focus à un bouton cliqué ; jsdom non plus quand on lui envoie un `click`. C'est donc
// le bouton qui le prend, sinon ↑/↓, Entrée et Échap vont à l'élément resté actif.
import { MotionGlobalConfig } from 'motion/react';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Modal } from './Modal';
import { Select } from './Select';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom n'a pas `scrollIntoView` (l'option active est gardée visible dans une longue liste).
Element.prototype.scrollIntoView = () => {};

const SIZES = [
  { value: 'small', label: 'Petit' },
  { value: 'medium', label: 'Moyen' },
  { value: 'large', label: 'Grand' },
] as const;
type Size = (typeof SIZES)[number]['value'];

let root: Root;
const picked = vi.fn<(value: Size) => void>();

/** Une liste à côté d'un champ, comme dans un écran de réglages. */
function Field() {
  const [value, setValue] = useState<Size>('small');
  return (
    <>
      <input id="other" />
      <Select<Size>
        value={value}
        options={SIZES}
        aria-label="Taille"
        onChange={(next) => {
          picked(next);
          setValue(next);
        }}
      />
    </>
  );
}

const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const trigger = () => document.querySelector<HTMLButtonElement>('.select-trigger')!;
const list = () => document.querySelector('.select-popover');
/** Clic tel que WebKit le livre : l'événement, sans le focus. */
async function click(target: Element) {
  act(
    () => void target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })),
  );
  await settle();
}
/** Touche envoyée à l'élément actif, comme le navigateur. */
async function press(key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => void document.activeElement!.dispatchEvent(event));
  await settle();
}
function mount(tree: React.ReactNode) {
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(tree));
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  document.body.replaceChildren();
  picked.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  MotionGlobalConfig.skipAnimations = false;
});

describe('liste du kit ouverte à la souris', () => {
  it('le bouton prend le focus : ↓ puis Entrée choisissent l’option suivante', async () => {
    mount(<Field />);
    document.getElementById('other')!.focus();
    await click(trigger());
    expect(list()).not.toBeNull();
    expect(document.activeElement).toBe(trigger());

    await press('ArrowDown');
    await press('Enter');
    expect(picked).toHaveBeenCalledExactlyOnceWith('medium');
    expect(list()).toBeNull();
    expect(trigger().textContent).toBe('Moyen');
    // Le focus ne retombe pas sur <body> (docs/UI.md §4).
    expect(document.activeElement).toBe(trigger());
  });

  it('un second clic la referme et garde le focus sur le bouton', async () => {
    mount(<Field />);
    await click(trigger());
    await click(trigger());
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(picked).not.toHaveBeenCalled();
  });

  it('dans une fenêtre, Échap ferme la liste et laisse la fenêtre ouverte', async () => {
    const onClose = vi.fn();
    mount(
      <Modal open onClose={onClose} title="Réglages" closeLabel="Fermer">
        <Field />
      </Modal>,
    );
    await settle();
    await click(trigger());
    expect(list()).not.toBeNull();

    await press('Escape');
    expect(list()).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger());
    // Liste fermée, Échap revient à la fenêtre.
    await press('Escape');
    expect(onClose).toHaveBeenCalledOnce();
  });
});
