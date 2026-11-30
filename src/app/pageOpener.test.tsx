// Ouvrir une page dans un nouvel onglet (#518) : le même geste partout où une page s'ouvre
// (`pageOpener`), au clic, au clic du milieu, au clavier, par le menu et au doigt.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tabKey } from '@/features/tabs/model';
import type { PageSummary } from '@/lib/types';

vi.mock('@/lib/backend', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend')>()),
  backend: {
    getSetting: async () => null,
    setSetting: async () => undefined,
  },
}));

const { useMenu } = await import('@/bestiaire/contextMenu');
const { useTabs } = await import('@/store/tabs');
const { useWorkspace } = await import('@/store/workspace');
const { LONG_PRESS_MS, pageOpener } = await import('./pageOpener');

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const ids = () => useTabs.getState().tabs.map(tabKey);
const current = () => useWorkspace.getState().currentId;

/** Liens de la page `b` : ils disparaissent quand une autre page s'affiche, comme un document. */
function Links() {
  const shown = useWorkspace((s) => s.currentId === 'b');
  if (!shown) return null;
  return (
    <>
      <button type="button" data-a {...pageOpener('a')}>
        A
      </button>
      <span role="link" tabIndex={0} data-c {...pageOpener('c', { keys: true })}>
        C
      </span>
    </>
  );
}

let root: Root;
let host: HTMLElement;
const a = () => host.querySelector<HTMLElement>('[data-a]')!;
const c = () => host.querySelector<HTMLElement>('[data-c]')!;

function fire(target: Element, event: Event) {
  act(() => void target.dispatchEvent(event));
  return event;
}
const mouse = (type: string, init: MouseEventInit = {}) =>
  new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
const key = (init: KeyboardEventInit) =>
  new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
/** Évènement tactile d'un doigt en (x, y) : jsdom n'a pas de `Touch`. */
function touch(type: string, x = 10, y = 10) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const touches = type === 'touchend' ? [] : [{ clientX: x, clientY: y }];
  Object.defineProperty(event, 'touches', { value: touches });
  return event;
}
const wait = (ms: number) => act(() => new Promise<void>((done) => setTimeout(done, ms)));
const labels = () =>
  useMenu
    .getState()
    .menu?.items.map((item) => (typeof item === 'object' && item ? item.label : item));
/** Entrée du menu ouvert, par son libellé. */
function entry(label: string) {
  const found = useMenu
    .getState()
    .menu?.items.find((item) => typeof item === 'object' && item && item.label === label);
  if (!found || typeof found !== 'object') throw new Error(`pas d'entrée « ${label} »`);
  return found;
}

beforeEach(async () => {
  document.body.replaceChildren();
  const main = document.body.appendChild(document.createElement('main'));
  main.className = 'main';
  host = document.body.appendChild(document.createElement('div'));
  useMenu.setState({ menu: null });
  useTabs.setState({ tabs: [], closed: [], ready: false, fresh: false });
  useWorkspace.setState({
    pages: ['a', 'b', 'c'].map(summary),
    currentId: 'b',
    currentRowId: null,
  });
  await useTabs.getState().load();
  root = createRoot(host);
  act(() => root.render(<Links />));
});
afterEach(() => {
  act(() => root.unmount());
});

describe('ouvrir une page dans un nouvel onglet (#518)', () => {
  it('un clic remplace l’onglet courant, comme avant', () => {
    fire(a(), mouse('click'));
    expect(ids()).toEqual(['a']);
    expect(current()).toBe('a');
  });

  it('Ctrl + clic et ⌘ + clic : un nouvel onglet, montré, à droite du courant', () => {
    fire(a(), mouse('click', { ctrlKey: true }));
    expect(ids()).toEqual(['b', 'a']);
    expect(current()).toBe('a');
    act(() => useWorkspace.getState().open('b'));
    fire(c(), mouse('click', { metaKey: true }));
    expect(ids()).toEqual(['b', 'c', 'a']);
    expect(current()).toBe('c');
  });

  it('clic du milieu : un nouvel onglet, sans défilement automatique ni collage', () => {
    // Appui (défilement automatique sous Windows) et relâcher (collage sous Linux) annulés.
    expect(fire(a(), mouse('mousedown', { button: 1 })).defaultPrevented).toBe(true);
    expect(fire(a(), mouse('mouseup', { button: 1 })).defaultPrevented).toBe(true);
    fire(a(), mouse('auxclick', { button: 1 }));
    expect(ids()).toEqual(['b', 'a']);
    expect(current()).toBe('a');
  });

  it('un clic simple n’est pas annulé à l’appui : le texte reste sélectionnable', () => {
    expect(fire(a(), mouse('mousedown', { button: 0 })).defaultPrevented).toBe(false);
  });

  it('Ctrl / ⌘ + Entrée au clavier : un seul nouvel onglet ; Entrée seule, ici', () => {
    // Annulée, la touche ne tire pas en plus le clic du bouton.
    expect(fire(a(), key({ key: 'Enter', ctrlKey: true })).defaultPrevented).toBe(true);
    expect(ids()).toEqual(['b', 'a']);
    act(() => useWorkspace.getState().open('b'));
    // Un lien ne s'active pas à Espace, comme avant.
    expect(fire(c(), key({ key: ' ' })).defaultPrevented).toBe(false);
    expect(current()).toBe('b');
    fire(c(), key({ key: 'Enter' }));
    expect(ids()).toEqual(['c', 'a']);
    expect(current()).toBe('c');
  });

  it('une page déjà ouverte dans un onglet : il est montré, sans doublon', () => {
    act(() => useTabs.getState().openInNewTab('a'));
    act(() => useWorkspace.getState().open('b'));
    expect(ids()).toEqual(['b', 'a']);
    fire(a(), mouse('click', { ctrlKey: true }));
    expect(ids()).toEqual(['b', 'a']);
    expect(current()).toBe('a');
  });

  it('le focus va à la page ouverte quand le lien disparaît, jamais sur <body>', async () => {
    a().focus();
    fire(a(), mouse('click', { ctrlKey: true }));
    expect(a()).toBeNull();
    await wait(40);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(document.querySelector('main.main'));
  });
});

describe('menu d’un lien : clic droit, touche Menu, appui long', () => {
  it('clic droit : « Ouvrir » et « Ouvrir dans un nouvel onglet »', () => {
    expect(fire(a(), mouse('contextmenu')).defaultPrevented).toBe(true);
    expect(labels()).toEqual(['Ouvrir', 'Ouvrir dans un nouvel onglet']);
    act(() => entry('Ouvrir dans un nouvel onglet').onClick!());
    expect(ids()).toEqual(['b', 'a']);
    expect(current()).toBe('a');
  });

  it('touche Menu ou Maj + F10 : le même menu, le focus sur sa première entrée', () => {
    fire(c(), key({ key: 'F10', shiftKey: true }));
    expect(labels()).toEqual(['Ouvrir', 'Ouvrir dans un nouvel onglet']);
    expect(useMenu.getState().menu?.focusFirst).toBe(true);
  });

  it('un autre menu a déjà répondu (sélection, orthographe d’un document) : pas le sien', () => {
    a().addEventListener('contextmenu', (e) => e.preventDefault());
    fire(a(), mouse('contextmenu'));
    expect(useMenu.getState().menu).toBeNull();
  });

  it('appui long au doigt : le menu, puis ni clic ni second menu du système', async () => {
    fire(a(), touch('touchstart'));
    await wait(LONG_PRESS_MS + 50);
    expect(labels()).toEqual(['Ouvrir', 'Ouvrir dans un nouvel onglet']);
    // Le relâcher n'envoie ni clic ni souris simulée, qui refermeraient le menu.
    expect(fire(a(), touch('touchend')).defaultPrevented).toBe(true);
    fire(a(), mouse('click'));
    expect(current()).toBe('b');
    // Android et Windows envoient aussi leur `contextmenu` : le menu du système ne s'ouvre pas.
    const shown = useMenu.getState().menu;
    expect(fire(a(), mouse('contextmenu')).defaultPrevented).toBe(true);
    expect(useMenu.getState().menu).toBe(shown);
  });

  it('un doigt qui bouge fait défiler : pas de menu', async () => {
    fire(a(), touch('touchstart', 10, 10));
    fire(a(), touch('touchmove', 10, 40));
    await wait(LONG_PRESS_MS + 50);
    expect(useMenu.getState().menu).toBeNull();
  });

  it('un appui bref reste un clic', async () => {
    fire(a(), touch('touchstart'));
    expect(fire(a(), touch('touchend')).defaultPrevented).toBe(false);
    await wait(LONG_PRESS_MS + 50);
    expect(useMenu.getState().menu).toBeNull();
    fire(a(), mouse('click'));
    expect(current()).toBe('a');
  });
});
