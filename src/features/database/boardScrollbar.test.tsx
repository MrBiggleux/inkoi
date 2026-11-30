// Barre de défilement horizontale de la vue Kanban : atteignable où que l'on soit dans la page.
//
// Comme la table (`tableScrollbar.test.tsx`), le kanban défile en largeur dans son propre
// conteneur, dont la barre native est sous la colonne la plus haute : hors de l'écran en haut d'une
// base à couverture, et bien plus bas dans un kanban à sous-groupes, où les sections s'empilent.
// Il reçoit la même barre relais, collée au bas de la zone visible, à la souris seulement.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/backend', async (original) => {
  const actual = await original<typeof import('@/lib/backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      getSetting: vi.fn(async () => null),
      setSetting: vi.fn(async () => undefined),
      updatePage: vi.fn(async (id: string, patch: object) => ({ id, ...patch })),
    },
  };
});

import type { Page } from '@/lib/types';
import { DatabaseView } from './DatabaseView';
import type { DatabaseContent } from './model';

// React exige ce drapeau pour `act` hors d'une bibliothèque de test.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** `ResizeObserver` absent de jsdom : un observateur que le test déclenche lui-même. */
const observers = new Set<() => void>();
class FakeResizeObserver {
  constructor(private readonly callback: () => void) {}
  observe() {
    observers.add(this.callback);
  }
  unobserve() {}
  disconnect() {
    observers.delete(this.callback);
  }
}
const resize = () => act(async () => observers.forEach((callback) => callback()));

const at = '2026-11-20T08:00:00.000Z';
const options = Array.from({ length: 6 }, (_, i) => ({
  id: `o${i}`,
  name: `Saison ${i}`,
  color: 'gray' as const,
}));
/** Kanban de 6 colonnes, presque toutes les cartes dans la première ; sous-groupé si demandé. */
const content = (grouped: boolean): DatabaseContent => ({
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    { id: 's', name: 'Saison', type: 'select', options },
    { id: 'p', name: 'Plateforme', type: 'select', options: options.slice(0, 2) },
  ],
  rows: Array.from({ length: 55 }, (_, i) => ({
    id: `r${i}`,
    cells: { t: `Anime ${i}`, s: i < 50 ? 'o0' : `o${(i % 5) + 1}`, p: `o${i % 2}` },
    createdAt: at,
    updatedAt: at,
  })),
  views: [
    { id: 'v', name: 'Kanban', type: 'board', groupBy: 's', ...(grouped && { subGroupBy: 'p' }) },
  ],
  activeViewId: 'v',
});
const page = (grouped: boolean) =>
  ({
    id: 'animes',
    kind: 'database',
    title: 'Animes',
    icon: null,
    parentId: null,
    position: 0,
    updatedAt: at,
    createdAt: at,
    cover: null,
    schema: 1,
    content: content(grouped),
  }) as unknown as Page;

let host: HTMLDivElement;
let unmount: () => void;

async function mount(grouped: boolean) {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  // `matchMedia` absent de jsdom : lu par le capteur clavier (« réduire les animations »).
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<DatabaseView page={page(grouped)} />));
  unmount = () => act(() => root.unmount());
}
afterEach(() => {
  unmount();
  host.remove();
  observers.clear();
  vi.unstubAllGlobals();
});

/** Largeurs que jsdom ne calcule pas : celles d'un kanban plus large que sa page. */
function layout(el: Element, sizes: { scrollWidth: number; clientWidth: number }) {
  for (const [key, value] of Object.entries(sizes))
    Object.defineProperty(el, key, { configurable: true, value });
}

describe.each([false, true])('barre horizontale du kanban (sous-groupé : %s)', (grouped) => {
  it('a une barre relais après le kanban, hors du parcours au clavier', async () => {
    await mount(grouped);
    const frame = host.querySelector('.board-frame');
    const board = frame?.querySelector(':scope > .board');
    const bar = frame?.querySelector<HTMLElement>(':scope > .hscroll-relay');
    expect(board?.querySelectorAll('.board-column').length).toBeGreaterThan(0);
    expect(board?.classList.contains('hscroll-relayed')).toBe(true);
    expect(board?.nextElementSibling).toBe(bar);
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect(bar?.tabIndex).toBe(-1);
  });

  it('n’apparaît que si le kanban déborde, et défile avec lui', async () => {
    await mount(grouped);
    const board = host.querySelector<HTMLElement>('.board')!;
    const bar = host.querySelector<HTMLElement>('.hscroll-relay')!;
    layout(board, { scrollWidth: 800, clientWidth: 800 });
    await resize();
    expect(bar.hidden).toBe(true);

    layout(board, { scrollWidth: 1800, clientWidth: 800 });
    await resize();
    expect(bar.hidden).toBe(false);
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('1800px');

    bar.scrollLeft = 300;
    bar.dispatchEvent(new Event('scroll'));
    expect(board.scrollLeft).toBe(300);
    // Le kanban défile de lui-même : trackpad, ou glisser d'une carte vers une colonne cachée.
    board.scrollLeft = 900;
    board.dispatchEvent(new Event('scroll'));
    expect(bar.scrollLeft).toBe(900);
  });
});

describe('styles de la barre relais du kanban', () => {
  const css = readFileSync(path.resolve(__dirname, 'database.css'), 'utf8');
  const rich = readFileSync(path.resolve(__dirname, '../editor/rich.css'), 'utf8');
  /** Déclarations d'une règle dont le sélecteur est exactement `selector`. */
  const rule = (selector: string, source = css) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(source);
    return match?.[1] ?? '';
  };
  const overflow = /overflow(?:-[xy])?:\s*([a-z]+)/g;

  it('aucun cadre du kanban ne retient la barre collante', () => {
    // `.board-frame` ne défile pas : sans `overflow`, ou en `clip`.
    for (const [, value] of rule('.board-frame').matchAll(overflow))
      expect(['visible', 'clip']).toContain(value);
    // Dans un document, la vue ne défile pas non plus quand elle montre un kanban.
    const inline = rule('.db-inline .database:has(> .table-wrap, > .board-frame)', rich);
    expect(inline).toMatch(/overflow/);
    for (const [, value] of inline.matchAll(overflow)) expect(['visible', 'clip']).toContain(value);
  });

  it('sa barre a le fond de la page, sur laquelle le kanban est posé', () => {
    expect(rule('.board-frame > .hscroll-relay')).toMatch(/background:\s*var\(--bg\)/);
  });
});
