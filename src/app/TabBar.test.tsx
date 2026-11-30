// Barre d'onglets (#292, #518) : le bouton « + » et l'onglet neuf sur l'Accueil, au bout de la
// rangée, à la souris et au clavier.
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PageSummary } from '@/lib/types';

vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: { getSetting: async () => null, setSetting: async () => undefined },
}));

// jsdom n'a ni `matchMedia` (Accueil, écran étroit) ni `scrollIntoView`.
window.matchMedia ??= (() => ({ matches: false })) as unknown as typeof window.matchMedia;
const scrolled = vi.fn();
Element.prototype.scrollIntoView = function (this: Element) {
  scrolled(this);
};

const { useTabs } = await import('@/store/tabs');
const { useUiStore } = await import('@/store/ui');
const { useWorkspace } = await import('@/store/workspace');
const { TabBar } = await import('./TabBar');

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const fresh = () => document.querySelector<HTMLElement>('[data-fresh-tab]');
const tab = (key: string) => document.querySelector<HTMLElement>(`[data-tab="${key}"]`)!;
const frame = () =>
  act(async () => new Promise<void>((done) => requestAnimationFrame(() => done())));
const press = async (target: Element, init: KeyboardEventInit) => {
  act(() => void target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
  await frame();
};

let unmount: () => void;
beforeEach(async () => {
  document.body.replaceChildren();
  const main = document.body.appendChild(document.createElement('main'));
  main.className = 'main';
  scrolled.mockClear();
  useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
  useUiStore.setState({ view: 'page' });
  useWorkspace.setState({ pages: ['a', 'b'].map(summary), currentId: 'a', currentRowId: null });
  await useTabs.getState().load();
  act(() => useTabs.getState().openInNewTab('b'));
  const root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(<TabBar />));
  unmount = () => act(() => root.unmount());
});
afterEach(() => unmount());

describe('onglet neuf dans la barre (#518)', () => {
  it('« + » l’ouvre au bout de la rangée, choisi, et la rangée défile jusqu’à lui', async () => {
    expect(fresh()).toBeNull();
    act(() => document.querySelector<HTMLButtonElement>('.tab-new')!.click());
    await frame();
    expect(fresh()).not.toBeNull();
    expect(fresh()!.getAttribute('aria-selected')).toBe('true');
    expect(fresh()!.textContent).toBe('Accueil');
    expect(fresh()!.closest('.tab')).toBe(document.querySelector('.tab-list > .tab:last-child'));
    expect(scrolled).toHaveBeenLastCalledWith(fresh());
    // Seul lui est atteignable par Tab dans la rangée.
    expect(tab('a').tabIndex).toBe(-1);
    expect(tab('b').tabIndex).toBe(-1);
  });

  it('les flèches, Début et Fin le comptent comme le dernier onglet', async () => {
    act(() => useTabs.getState().newTab());
    await press(tab('b'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(fresh());
    await press(fresh()!, { key: 'End' });
    expect(document.activeElement).toBe(fresh());
    await press(fresh()!, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tab('b'));
    await press(tab('a'), { key: 'End' });
    expect(document.activeElement).toBe(fresh());
    await press(fresh()!, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tab('a'));
    await press(tab('a'), { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(fresh());
  });

  it('Fin y reste sans faire défiler ; Maj + F10 ouvre son menu', async () => {
    act(() => useTabs.getState().newTab());
    const end = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
    act(() => void fresh()!.dispatchEvent(end));
    expect(end.defaultPrevented).toBe(true);
    await press(fresh()!, { key: 'F10', shiftKey: true });
    expect(
      [...document.querySelectorAll('button')].some((b) => b.textContent === 'Fermer l’onglet'),
    ).toBe(true);
  });

  it('sans aucun onglet, la rangée se dit vide (masquée sur écran étroit)', async () => {
    const bar = () => document.querySelector('.tab-bar')!;
    expect(bar().classList.contains('empty')).toBe(false);
    act(() => useTabs.setState({ tabs: [] }));
    expect(bar().classList.contains('empty')).toBe(true);
    act(() => useTabs.getState().newTab());
    expect(bar().classList.contains('empty')).toBe(false);
  });

  it('clic droit ou touche Menu : « Fermer l’onglet » ; Suppr le ferme aussi', async () => {
    act(() => useTabs.getState().newTab());
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
    act(() => void fresh()!.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    const close = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent === 'Fermer l’onglet',
    )!;
    act(() => close.click());
    expect(useTabs.getState().fresh).toBe(false);
    expect(fresh()).toBeNull();

    act(() => useTabs.getState().newTab());
    await press(fresh()!, { key: 'Delete' });
    expect(useTabs.getState().fresh).toBe(false);
  });
});
