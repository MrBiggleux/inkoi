// Palette de commandes : le focus revient d'où il venait à sa fermeture (docs/UI.md §4), que l'on
// annule ou que l'on lance une commande qui n'ouvre ni panneau ni document.
import { MotionGlobalConfig } from 'motion/react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Editor } from '@tiptap/core';
import { useActiveEditor } from '@/features/editor/activeEditor';
import { declareFindBar } from '@/features/editor/findUi';
import { backend } from '@/lib/backend';
import type { PageSummary } from '@/lib/types';
import { useSearchTarget } from '@/store/searchTarget';
import { useTabs } from '@/store/tabs';
import { useThemeStore } from '@/store/theme';
import { useUiStore } from '@/store/ui';
import { useWorkspace } from '@/store/workspace';
import { CommandPalette } from './CommandPalette';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let origin: HTMLButtonElement;

const field = () => document.querySelector<HTMLInputElement>('.palette input');
const press = (key: string) =>
  act(() => void field()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
/** Saisie dans un champ contrôlé par React : la valeur passe par le mutateur natif. */
function type(text: string) {
  const input = field()!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
const openPalette = () => act(() => useUiStore.getState().setPaletteOpen(true));

beforeEach(() => {
  // Pas d'animation de sortie à attendre : la palette quitte la page dès sa fermeture.
  MotionGlobalConfig.skipAnimations = true;
  document.body.replaceChildren();
  origin = document.body.appendChild(document.createElement('button'));
  const main = document.body.appendChild(document.createElement('main'));
  main.className = 'main';
  root = createRoot(document.body.appendChild(document.createElement('div')));
  act(() => root.render(<CommandPalette />));
});
afterEach(() => {
  act(() => root.unmount());
  act(() => useUiStore.getState().setPaletteOpen(false));
  MotionGlobalConfig.skipAnimations = false;
});

describe('palette de commandes : focus à la fermeture', () => {
  it('prend le focus à l’ouverture, et le rend sur Échap', () => {
    origin.focus();
    openPalette();
    expect(document.activeElement).toBe(field());
    press('Escape');
    expect(useUiStore.getState().paletteOpen).toBe(false);
    expect(document.activeElement).toBe(origin);
  });

  it('le rend après une commande qui n’ouvre rien (un thème)', () => {
    origin.focus();
    openPalette();
    type('Thème : Lanterne de jour');
    const before = useThemeStore.getState().theme.id;
    press('Enter');
    expect(useThemeStore.getState().theme.id).not.toBe(before);
    expect(useUiStore.getState().paletteOpen).toBe(false);
    expect(document.activeElement).toBe(origin);
  });

  it('ouverte sans focus : il va à la page, pas sur <body>', () => {
    openPalette();
    press('Escape');
    expect(document.activeElement).toBe(document.querySelector('main.main'));
  });

  it('fermée par un autre chemin (raccourci des réglages) : le focus est rendu quand même', async () => {
    origin.focus();
    openPalette();
    act(() => useUiStore.setState({ paletteOpen: false }));
    // La palette quitte la page à la fin de sa sortie (`AnimatePresence`), un instant plus tard.
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(origin);
  });
});

describe('palette de commandes : recherche dans la page', () => {
  // Éditeur réduit à ce que la palette en lit : non modifiable, il n'ajoute aucune autre commande.
  const editor = { isEditable: false } as unknown as Editor;
  const offered = () =>
    [...document.querySelectorAll('.palette li button')].some((item) =>
      item.textContent?.includes('Rechercher dans la page'),
    );
  let release: (() => void) | undefined;
  afterEach(() => {
    release?.();
    release = undefined;
    act(() => useActiveEditor.setState({ editor: null }));
  });

  it('proposée devant un document, qui a une barre où l’afficher', () => {
    release = declareFindBar(editor);
    act(() => useActiveEditor.setState({ editor }));
    openPalette();
    type('Rechercher dans la page');
    expect(offered()).toBe(true);
  });

  it('pas devant le contenu d’une ligne de base, qui n’en a pas', () => {
    act(() => useActiveEditor.setState({ editor }));
    openPalette();
    type('Rechercher dans la page');
    expect(offered()).toBe(false);
  });
});

describe('palette : une page dans un nouvel onglet (#518)', () => {
  const page = (id: string, title: string) =>
    ({ id, kind: 'document', title, icon: null, parentId: null, position: 0 }) as PageSummary;
  beforeEach(() => {
    act(() => {
      useWorkspace.setState({
        pages: [page('p1', 'Alpha'), page('p2', 'Bêta')],
        currentId: 'p1',
        currentRowId: null,
      });
      useTabs.setState({ tabs: [{ pageId: 'p1' }], closed: [], ready: true, fresh: false });
    });
  });
  const tabs = () => useTabs.getState().tabs.map((tab) => tab.pageId);
  const result = () =>
    [...document.querySelectorAll<HTMLButtonElement>('.palette li button')].find((button) =>
      button.textContent?.includes('Bêta'),
    )!;

  it('Ctrl / ⌘ + Entrée : un nouvel onglet ; Entrée seule remplace l’onglet courant', () => {
    openPalette();
    type('Bêta');
    act(
      () =>
        void field()!.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }),
        ),
    );
    expect(tabs()).toEqual(['p1', 'p2']);
    expect(useWorkspace.getState().currentId).toBe('p2');
    act(() => useWorkspace.getState().open('p1'));
    act(() => useTabs.getState().close('p2'));
    openPalette();
    type('Bêta');
    press('Enter');
    expect(tabs()).toEqual(['p2']);
  });

  it('clic du milieu ou ⌘ + clic sur un résultat : un nouvel onglet', () => {
    openPalette();
    type('Bêta');
    const down = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true });
    act(() => void result().dispatchEvent(down));
    expect(down.defaultPrevented).toBe(true);
    act(
      () =>
        void result().dispatchEvent(
          new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }),
        ),
    );
    expect(tabs()).toEqual(['p1', 'p2']);
    expect(useUiStore.getState().paletteOpen).toBe(false);
    act(() => useWorkspace.getState().open('p1'));
    act(() => useTabs.getState().close('p2'));
    openPalette();
    type('Bêta');
    act(
      () =>
        void result().dispatchEvent(
          new MouseEvent('click', { metaKey: true, bubbles: true, cancelable: true }),
        ),
    );
    expect(tabs()).toEqual(['p1', 'p2']);
  });

  const middle = (target: Element, type: string) => {
    const event = new MouseEvent(type, { button: 1, bubbles: true, cancelable: true });
    act(() => void target.dispatchEvent(event));
    return event;
  };

  it('un passage trouvé, au clic du milieu : sa page dans un nouvel onglet, sur le passage', async () => {
    const search = vi
      .spyOn(backend, 'searchPages')
      .mockResolvedValue([{ pageId: 'p2', spaceId: 's', block: 'b3', snippet: 'un passage' }]);
    openPalette();
    type('passage');
    await act(async () => new Promise<void>((done) => setTimeout(done, 250)));
    const hit = document.querySelector<HTMLButtonElement>('.palette-hit')!;
    // Ni défilement automatique à l'appui, ni collage au relâcher.
    expect(middle(hit, 'mousedown').defaultPrevented).toBe(true);
    expect(middle(hit, 'mouseup').defaultPrevented).toBe(true);
    middle(hit, 'auxclick');
    expect(tabs()).toEqual(['p1', 'p2']);
    expect(useSearchTarget.getState().target).toEqual({ pageId: 'p2', index: 3 });
    search.mockRestore();
  });

  it('une commande qui n’ouvre pas de page (un thème) : le clic du milieu n’y fait rien', () => {
    openPalette();
    type('Thème : Lanterne de jour');
    const before = useThemeStore.getState().theme.id;
    const theme = [...document.querySelectorAll<HTMLButtonElement>('.palette li button')].find(
      (button) => button.textContent?.includes('Lanterne de jour'),
    )!;
    expect(middle(theme, 'auxclick').defaultPrevented).toBe(false);
    expect(useThemeStore.getState().theme.id).toBe(before);
    expect(useUiStore.getState().paletteOpen).toBe(true);
  });
});
