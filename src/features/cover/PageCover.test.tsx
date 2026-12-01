// Repositionnement de l'image de couverture : le glissement ne doit jamais prendre le clic des
// boutons « Enregistrer » et « Annuler ».
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageCover as Cover } from '@/lib/types';
import { PageCover } from './PageCover';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cover: Cover = { type: 'image', value: 'https://example.com/photo.jpg', y: 50 };

let host: HTMLDivElement;
let unmount: () => void;
let onChange: ReturnType<typeof vi.fn<(cover: Cover | null) => void>>;
// jsdom ne connaît pas la capture du pointeur : on observe seulement qui la demande.
const capture = vi.fn();

const banner = () => host.querySelector<HTMLElement>('.page-cover')!;
const buttons = () => [...host.querySelectorAll<HTMLButtonElement>('.cover-actions button')];
const repositioning = () => banner().classList.contains('repositioning');

function pointer(target: Element, type: string, clientY = 0) {
  act(() => {
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientY }));
  });
}
const click = (target: HTMLElement) => act(() => target.click());
const key = (target: EventTarget, name: string) =>
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true }));
  });

/** Monte la couverture et clique sur « Repositionner » (le deuxième bouton d'une image). */
function startRepositioning() {
  click(buttons()[1]);
  expect(repositioning()).toBe(true);
  const [save, cancel] = buttons();
  return { save, cancel };
}

beforeEach(() => {
  capture.mockClear();
  Element.prototype.setPointerCapture = capture;
  onChange = vi.fn<(cover: Cover | null) => void>();
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  unmount = () => act(() => root.unmount());
  act(() => root.render(<PageCover cover={cover} onChange={onChange} />));
  // Hauteur du bandeau : 200 px, donc 20 px de glissement valent 10 %.
  Object.defineProperty(banner(), 'clientHeight', { value: 200 });
});

afterEach(() => {
  unmount();
  host.remove();
});

describe('repositionnement de la couverture', () => {
  it('« Annuler » répond : son appui ne capture pas le pointeur', () => {
    const { cancel } = startRepositioning();
    pointer(cancel, 'pointerdown');
    expect(capture).not.toHaveBeenCalled();
    click(cancel);
    expect(repositioning()).toBe(false);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('« Enregistrer » répond et garde la position trouvée en glissant', () => {
    const { save } = startRepositioning();
    pointer(banner(), 'pointerdown', 100);
    expect(capture).toHaveBeenCalledTimes(1);
    // Glisser de 20 px vers le bas montre davantage le haut de l'image : 50 % → 40 %.
    pointer(banner(), 'pointermove', 120);
    pointer(banner(), 'pointerup', 120);
    pointer(save, 'pointerdown');
    expect(capture).toHaveBeenCalledTimes(1);
    click(save);
    expect(onChange).toHaveBeenCalledWith({ ...cover, y: 40 });
    expect(repositioning()).toBe(false);
  });

  it('un glissement ne reprend pas après le relâchement', () => {
    const { save } = startRepositioning();
    pointer(banner(), 'pointerdown', 100);
    pointer(banner(), 'pointerup', 100);
    pointer(banner(), 'pointermove', 180);
    click(save);
    expect(onChange).toHaveBeenCalledWith({ ...cover, y: 50 });
  });

  it('au clavier : le focus est sur « Enregistrer », les flèches déplacent, Échap annule', () => {
    const { save } = startRepositioning();
    expect(document.activeElement).toBe(save);
    key(save, 'ArrowUp');
    click(save);
    expect(onChange).toHaveBeenCalledWith({ ...cover, y: 55 });
    // Le focus revient sur « Repositionner », pas sur <body>.
    expect(document.activeElement).toBe(buttons()[1]);

    startRepositioning();
    key(window, 'Escape');
    expect(repositioning()).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(buttons()[1]);
  });
});

describe('« Déplacer dans le contenu »', () => {
  const toContent = () =>
    host.querySelector<HTMLButtonElement>('.cover-actions button.cover-to-content');

  it('absent tant que l’hôte ne sait pas le faire', () => {
    expect(toContent()).toBeNull();
  });

  it('nommé en toutes lettres, pas par une flèche seule', () => {
    const moved = vi.fn();
    unmount();
    const root = createRoot(host);
    unmount = () => act(() => root.unmount());
    act(() => root.render(<PageCover cover={cover} onChange={onChange} onMoveToContent={moved} />));
    const button = toContent()!;
    expect(button.textContent).toBe('Déplacer dans le contenu');
    // Le libellé se replie à l'étroit (cover.css) : le nom accessible ne dépend pas de lui.
    expect(button.getAttribute('aria-label')).toBe('Déplacer dans le contenu');
    expect(button.querySelector('.cover-action-label')).not.toBeNull();
    click(button);
    expect(moved).toHaveBeenCalledTimes(1);
  });
});
