// Tiroirs du dock (écran étroit) et focus : Échap ferme le tiroir où que soit le focus, et le
// focus ne retombe pas sur `<body>` quand une zone disparaît avec lui (docs/UI.md §4).
import { PanelLeft } from 'lucide-react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DockLayout } from './Dock';
import { DockProvider, type DockContextValue, type DockLabels } from './dockContext';
import { createLayoutStore, type LayoutStore } from './dockLayout';
import type { Docking } from './docking';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Panel = 'pages' | 'tools';
const DOCKING: Docking<Panel> = {
  zones: {
    left: [{ id: 'left', panels: ['pages'], active: 'pages', weight: 1 }],
    right: [{ id: 'right', panels: ['tools'], active: 'tools', weight: 1 }],
    bottom: [],
    footer: [],
  },
  hidden: [],
  collapsed: ['left', 'right'],
};
const SIZES = { left: 240, right: 240, bottom: 200, footer: 200 };
const labels = new Proxy({} as DockLabels, {
  get: (_, key) => (key === 'dock' ? { left: '', right: '', bottom: '', footer: '' } : String(key)),
});

let narrow = true;
let root: Root;
let store: LayoutStore<Panel>;
let outside: HTMLButtonElement;

/** Rend le dock autour d'une page (un champ de texte), avec un bouton hors du dock. */
function mount(focusPage?: () => void) {
  outside = document.body.appendChild(document.createElement('button'));
  const container = document.body.appendChild(document.createElement('div'));
  const value: DockContextValue = {
    store: store as unknown as LayoutStore,
    labels,
    defaultSizes: SIZES,
    focusPage,
    panels: {
      pages: { title: 'Pages', icon: PanelLeft, render: () => <button id="row">Page</button> },
      tools: { title: 'Outils', icon: PanelLeft, render: () => <input id="tool" /> },
    },
  };
  root = createRoot(container);
  act(() =>
    root.render(
      <DockProvider value={value}>
        <DockLayout>
          <textarea id="text" />
        </DockLayout>
      </DockProvider>,
    ),
  );
}

const frame = () => act(() => new Promise<void>((done) => requestAnimationFrame(() => done())));
const zone = (side: 'left' | 'right') => document.querySelector(`.dock-${side}`);
const press = (target: Element, init: KeyboardEventInit = { key: 'Escape' }) => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  return event;
};
/** Ouvre un tiroir depuis `opener`, comme un clic sur son bouton, et attend qu'il soit affiché. */
async function openDrawer(side: 'left' | 'right', opener: HTMLElement | null = outside) {
  opener?.focus();
  act(() => store.getState().toggleZone(side));
  await frame();
}

beforeEach(() => {
  narrow = true;
  localStorage.clear();
  document.body.replaceChildren();
  vi.stubGlobal('matchMedia', () => ({
    matches: narrow,
    addEventListener() {},
    removeEventListener() {},
  }));
  store = createLayoutStore<Panel>({
    name: 'test.layout',
    panels: ['pages', 'tools'],
    defaults: DOCKING,
    sizes: SIZES,
    minSizes: SIZES,
  });
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

describe('tiroir du dock : Échap', () => {
  for (const side of ['left', 'right'] as const) {
    it(`ferme le tiroir (${side}) avec le focus sur <body>, et le rend au bouton d’ouverture`, async () => {
      mount();
      await openDrawer(side);
      expect(zone(side)).not.toBeNull();
      outside.blur();
      expect(document.activeElement).toBe(document.body);
      press(document.body);
      expect(zone(side)).toBeNull();
      expect(document.activeElement).toBe(outside);
    });
  }

  it('ferme le tiroir depuis l’intérieur, et rend le focus d’où il venait', async () => {
    mount();
    await openDrawer('left');
    document.getElementById('row')!.focus();
    press(document.activeElement!);
    expect(zone('left')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('ferme le tiroir avant que la page, sous le voile, ne traite la touche', async () => {
    mount();
    const text = document.getElementById('text') as HTMLTextAreaElement;
    // L'éditeur traite Échap : sans priorité au tiroir, il le garderait ouvert.
    let seenByPage = false;
    text.addEventListener('keydown', (e) => {
      seenByPage = true;
      e.preventDefault();
    });
    await openDrawer('left', text);
    press(text);
    expect(zone('left')).toBeNull();
    expect(seenByPage).toBe(false);
    expect(document.activeElement).toBe(text);
  });

  it('laisse la touche à un champ du tiroir qui la traite (renommage)', async () => {
    mount();
    await openDrawer('right');
    const field = document.getElementById('tool')!;
    field.addEventListener('keydown', (e) => e.preventDefault());
    field.focus();
    press(field);
    expect(zone('right')).not.toBeNull();
  });

  it('laisse une liste ou un menu ouvert se fermer d’abord', async () => {
    mount();
    await openDrawer('left');
    const menu = document.body.appendChild(document.createElement('div'));
    menu.className = 'context-menu';
    press(document.body);
    expect(zone('left')).not.toBeNull();
    menu.remove();
    press(document.body);
    expect(zone('left')).toBeNull();
  });

  it('ne fait rien sans tiroir : zone ancrée sur un écran large', async () => {
    narrow = false;
    mount();
    act(() => store.getState().toggleZone('left'));
    await frame();
    const event = press(document.body);
    expect(zone('left')).not.toBeNull();
    expect(event.defaultPrevented).toBe(false);
  });
});

describe('tiroir du dock : focus rendu', () => {
  it('fermé par le voile : au bouton d’ouverture', async () => {
    mount();
    await openDrawer('left');
    const backdrop = document.querySelector<HTMLButtonElement>('.dock-backdrop')!;
    backdrop.focus();
    act(() => backdrop.click());
    expect(zone('left')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });

  it('bouton pressé sans prendre le focus (WebKit sous macOS) : il le reçoit quand même', async () => {
    mount();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await openDrawer('left', null);
    expect(document.activeElement).toBe(document.body);
    press(document.body);
    expect(document.activeElement).toBe(outside);
  });

  it('élément d’origine disparu : la page de l’application, sinon la zone de la page', async () => {
    const focusPage = vi.fn(() => document.getElementById('text')!.focus());
    mount(focusPage);
    await openDrawer('left');
    document.getElementById('row')!.focus();
    outside.remove();
    press(document.activeElement!);
    expect(focusPage).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(document.getElementById('text'));
  });

  it('sans repli fourni par l’application : la zone de la page', async () => {
    mount();
    await openDrawer('left');
    document.getElementById('row')!.focus();
    outside.remove();
    press(document.activeElement!);
    expect(document.activeElement).toBe(document.querySelector('.dock-main'));
  });

  it('tiroir d’un seul rendu (fenêtre qui passe le seuil) : le focus n’est pas déplacé', () => {
    mount();
    act(() => store.getState().toggleZone('left'));
    act(() => store.getState().collapse('left'));
    expect(document.activeElement).toBe(document.body);
  });
});

describe('zone ancrée repliée avec le focus', () => {
  it('le focus va à la page, pas sur <body>', async () => {
    narrow = false;
    mount();
    act(() => store.getState().toggleZone('left'));
    await frame();
    document.getElementById('row')!.focus();
    act(() => store.getState().collapse('left'));
    expect(document.activeElement).toBe(document.querySelector('.dock-main'));
  });

  it('le focus resté ailleurs n’est pas déplacé', async () => {
    narrow = false;
    mount();
    act(() => store.getState().toggleZone('left'));
    await frame();
    outside.focus();
    act(() => store.getState().collapse('left'));
    expect(document.activeElement).toBe(outside);
  });
});
