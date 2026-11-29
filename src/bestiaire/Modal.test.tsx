// Fenêtre du kit : le focus revient d'où il venait à la fermeture (docs/UI.md §4), que l'on ferme
// par Échap ou par un clic sur le fond, que le contenu ait un champ `autoFocus` ou non, et que
// React rejoue les effets (mode strict du développement) ou non.
import { MotionGlobalConfig } from 'motion/react';
import { act, StrictMode, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Modal } from './Modal';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let opener: HTMLButtonElement;
/** Ouvre ou ferme la fenêtre de l'essai en cours, comme le ferait l'application. */
let setOpen: (open: boolean) => void = () => {};

interface WindowProps {
  open: boolean;
  onClose: () => void;
  /** Gardée montée et pilotée par `open` (réglages) ; sinon montée à l'ouverture (modèles). */
  kept: boolean;
  children?: ReactNode;
}

/** Fenêtre d'essai, avec un champ `autoFocus` comme les fenêtres « Modèles » ou « Version ». */
function Window({ open, onClose, kept, children }: WindowProps) {
  if (!kept && !open) return null;
  return (
    <Modal open={open} onClose={onClose} title="Essai" closeLabel="Fermer">
      <input id="field" autoFocus />
      {children}
    </Modal>
  );
}

/** Monte la fenêtre d'essai, fermée ; `setOpen` la rend de nouveau avec son nouvel état. */
function mount({
  kept,
  strict = false,
  children,
}: {
  kept: boolean;
  strict?: boolean;
  children?: ReactNode;
}) {
  opener = document.body.appendChild(document.createElement('button'));
  root = createRoot(document.body.appendChild(document.createElement('div')));
  setOpen = (open) => {
    const tree = (
      <Window open={open} onClose={() => setOpen(false)} kept={kept}>
        {children}
      </Window>
    );
    root.render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  act(() => setOpen(false));
}
/** Laisse passer une image et les tâches en attente (focus initial, focus rendu). */
const settle = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const field = () => document.getElementById('field');
const overlay = () => document.querySelector<HTMLElement>('.overlay');
async function openFrom(element: HTMLElement | null) {
  element?.focus();
  act(() => setOpen(true));
  await settle();
}
async function escape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  act(() => void document.activeElement!.dispatchEvent(event));
  await settle();
}
/** Clic sur un élément, vu par la fenêtre : `mousedown`, annulable comme dans le navigateur. */
async function mouseDown(target: Element) {
  const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
  act(() => void target.dispatchEvent(event));
  await settle();
  return event;
}

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  document.body.replaceChildren();
});
afterEach(() => {
  act(() => root.unmount());
  MotionGlobalConfig.skipAnimations = false;
});

const MODES = [
  ['gardée montée', true, false],
  ['montée à l’ouverture', false, false],
  ['gardée montée, effets rejoués (mode strict)', true, true],
  ['montée à l’ouverture, effets rejoués (mode strict)', false, true],
] as const;

describe.each(MODES)('fenêtre %s', (_name, kept, strict) => {
  const render = () => mount({ kept, strict });

  it('le champ `autoFocus` du contenu a le focus à l’ouverture', async () => {
    render();
    await openFrom(opener);
    expect(document.activeElement).toBe(field());
  });

  it('Échap : le focus revient à l’élément qui l’avait, pas à un champ de la fenêtre', async () => {
    render();
    await openFrom(opener);
    await escape();
    expect(document.activeElement).toBe(opener);
  });

  it('clic sur le fond : la fenêtre se ferme et le focus revient de même', async () => {
    render();
    await openFrom(opener);
    // Annulé, le clic ne laisse pas le navigateur retirer le focus une fois rendu.
    const event = await mouseDown(overlay()!);
    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(opener);
  });
});

describe('fenêtre du kit : focus', () => {
  it('un clic dans la fenêtre ne la ferme pas et garde son effet (sélection, focus d’un champ)', async () => {
    mount({ kept: true });
    await openFrom(opener);
    const event = await mouseDown(document.querySelector('.modal')!);
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(field());
  });

  it('bouton cliqué sans prendre le focus (WebKit sous macOS) : il le reçoit à la fermeture', async () => {
    mount({ kept: true });
    opener.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await openFrom(null);
    await escape();
    expect(document.activeElement).toBe(opener);
  });

  it('fenêtres emboîtées : chacune rend le focus à celui qui l’a ouverte', async () => {
    function Inner() {
      const [open, set] = useState(false);
      return (
        <>
          <button id="ask" onClick={() => set(true)}>
            Demander
          </button>
          <Modal open={open} onClose={() => set(false)} title="Confirmation" closeLabel="Annuler">
            <button id="yes" data-autofocus>
              Oui
            </button>
          </Modal>
        </>
      );
    }
    mount({ kept: true, children: <Inner /> });
    await openFrom(opener);
    const ask = document.getElementById('ask')!;
    ask.focus();
    act(() => ask.click());
    await settle();
    expect(document.activeElement).toBe(document.getElementById('yes'));
    await escape();
    expect(document.activeElement).toBe(ask);
    await escape();
    expect(document.activeElement).toBe(opener);
  });

  it('ne reprend pas un focus déjà parti ailleurs à la fermeture', async () => {
    mount({ kept: true });
    const elsewhere = document.body.appendChild(document.createElement('input'));
    await openFrom(opener);
    act(() => {
      setOpen(false);
      elsewhere.focus();
    });
    await settle();
    expect(document.activeElement).toBe(elsewhere);
  });
});
