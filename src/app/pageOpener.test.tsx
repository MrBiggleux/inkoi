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
const { LONG_PRESS_MS, cancelLongPress, opener, pageOpener, wantsNewTab } =
  await import('./pageOpener');

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const summary = (id: string): PageSummary =>
  ({ id, kind: 'document', title: id, icon: null, parentId: null, position: 0 }) as PageSummary;
const ids = () => useTabs.getState().tabs.map(tabKey);
const current = () => useWorkspace.getState().currentId;

/** Ce que reçoit l'élément qui les contient : un geste traité ne doit pas y remonter. */
const parent = { aux: vi.fn(), menu: vi.fn(), key: vi.fn() };
/** Ouverture d'un élément sans menu. */
const plain = vi.fn();

/**
 * Liens de la page `b` : ils disparaissent quand une autre page s'affiche, comme un document. Une
 * carte qui ouvre `a` contient une pastille qui ouvre `c`, comme une relation dans un kanban.
 */
function Links() {
  const shown = useWorkspace((s) => s.currentId === 'b');
  if (!shown) return null;
  return (
    <div onAuxClick={parent.aux} onContextMenu={parent.menu} onKeyDown={parent.key}>
      <button type="button" data-a {...pageOpener('a')}>
        A
      </button>
      <span role="link" tabIndex={0} data-c {...pageOpener('c', { keys: true })}>
        C
      </span>
      <div role="button" tabIndex={0} data-card {...pageOpener('a', { keys: true })}>
        <button type="button" data-chip {...pageOpener('c')}>
          pastille
        </button>
      </div>
      <button type="button" data-plain {...opener(plain, { menu: false })}>
        sans menu
      </button>
    </div>
  );
}

let root: Root;
let host: HTMLElement;
const a = () => host.querySelector<HTMLElement>('[data-a]')!;
const c = () => host.querySelector<HTMLElement>('[data-c]')!;
const card = () => host.querySelector<HTMLElement>('[data-card]')!;
const chip = () => host.querySelector<HTMLElement>('[data-chip]')!;
const plainButton = () => host.querySelector<HTMLElement>('[data-plain]')!;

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
  for (const spy of [parent.aux, parent.menu, parent.key, plain]) spy.mockClear();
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

describe('le geste reste à l’élément qui l’a reçu', () => {
  it('clic du milieu, clic droit, Ctrl + Entrée, touche Menu : rien ne remonte au parent', () => {
    fire(a(), mouse('auxclick', { button: 1 }));
    expect(parent.aux).not.toHaveBeenCalled();
    act(() => useWorkspace.getState().open('b'));
    fire(a(), mouse('contextmenu'));
    expect(parent.menu).not.toHaveBeenCalled();
    fire(a(), key({ key: 'F10', shiftKey: true }));
    fire(a(), key({ key: 'Enter', ctrlKey: true }));
    expect(parent.key).not.toHaveBeenCalled();
  });

  it('le clic du milieu, Ctrl ou ⌘ demandent un nouvel onglet ; un clic simple, non', () => {
    expect(wantsNewTab({ button: 1, ctrlKey: false, metaKey: false })).toBe(true);
    expect(wantsNewTab({ button: 0, ctrlKey: true, metaKey: false })).toBe(true);
    expect(wantsNewTab({ button: 0, ctrlKey: false, metaKey: true })).toBe(true);
    expect(wantsNewTab({ button: 0, ctrlKey: false, metaKey: false })).toBe(false);
  });

  it('Ctrl / ⌘ + Maj + Entrée : un nouvel onglet aussi, comme Ctrl + Maj + clic', () => {
    fire(a(), key({ key: 'Enter', metaKey: true, shiftKey: true }));
    expect(ids()).toEqual(['b', 'a']);
    expect(current()).toBe('a');
  });

  it('sans menu (`menu: false`) : ni le sien au clic droit, à la touche Menu, à l’appui long', async () => {
    expect(fire(plainButton(), mouse('contextmenu')).defaultPrevented).toBe(false);
    fire(plainButton(), key({ key: 'F10', shiftKey: true }));
    fire(plainButton(), touch('touchstart'));
    await wait(LONG_PRESS_MS + 50);
    expect(useMenu.getState().menu).toBeNull();
    // Les gestes d'ouverture restent.
    fire(plainButton(), mouse('auxclick', { button: 1 }));
    expect(plain).toHaveBeenCalledWith(true);
  });
});

describe('une carte qui s’ouvre (galerie, liste, blog)', () => {
  it('Entrée et Espace l’ouvrent, avec Maj ou Alt aussi, comme avant', () => {
    for (const init of [
      { key: 'Enter' },
      { key: ' ' },
      { key: 'Enter', shiftKey: true },
      { key: ' ', shiftKey: true },
      { key: 'Enter', altKey: true },
    ]) {
      act(() => useWorkspace.getState().open('b'));
      expect(fire(card(), key(init)).defaultPrevented).toBe(true);
      expect(current()).toBe('a');
    }
    expect(ids()).toEqual(['a']);
  });

  it('appui long sur une pastille dans la carte : le menu de la pastille, pas celui de la carte', async () => {
    fire(chip(), touch('touchstart'));
    await wait(LONG_PRESS_MS + 50);
    fire(chip(), touch('touchend'));
    act(() => entry('Ouvrir dans un nouvel onglet').onClick!());
    expect(ids()).toEqual(['b', 'c']);
    expect(current()).toBe('c');
  });

  it('après le menu d’un appui long, un nouvel appui bref redevient un clic', async () => {
    fire(a(), touch('touchstart'));
    await wait(LONG_PRESS_MS + 50);
    fire(a(), touch('touchend'));
    expect(useMenu.getState().menu).not.toBeNull();
    // Moins d'une seconde après : un toucher bref sur un autre lien l'ouvre.
    fire(c(), touch('touchstart'));
    fire(c(), touch('touchend'));
    fire(c(), mouse('click'));
    expect(current()).toBe('c');
  });
});

describe('un glisser-déposer qui commence (carte du kanban, évènement du calendrier)', () => {
  it('annule l’appui long en cours : pas de menu', async () => {
    fire(card(), touch('touchstart'));
    act(() => cancelLongPress());
    await wait(LONG_PRESS_MS + 50);
    expect(useMenu.getState().menu).toBeNull();
  });

  it('ferme le menu que l’appui long vient d’ouvrir, doigt resté avant de bouger', async () => {
    fire(card(), touch('touchstart'));
    await wait(LONG_PRESS_MS + 50);
    expect(useMenu.getState().menu).not.toBeNull();
    act(() => cancelLongPress());
    expect(useMenu.getState().menu).toBeNull();
  });

  it('ne ferme pas un menu ouvert autrement (clic droit)', () => {
    fire(a(), mouse('contextmenu'));
    act(() => cancelLongPress());
    expect(useMenu.getState().menu).not.toBeNull();
  });
});
