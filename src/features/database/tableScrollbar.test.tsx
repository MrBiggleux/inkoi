// Barre de défilement horizontale de la vue Tableau : atteignable où que l'on soit dans la page.
//
// La table défile en largeur dans son propre conteneur ; la barre native de ce conteneur est sous
// la dernière ligne, hors de l'écran tant que l'on n'a pas fait défiler la page jusqu'au bas d'une
// grande base (« Animes », une cinquantaine de lignes). La vue pose donc, à la souris, une barre
// relais collée au bas de la zone visible (`position: sticky`), synchronisée avec la table ; au
// doigt, la table garde son défilement natif et la barre relais disparaît (pas de double barre).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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
const content: DatabaseContent = {
  properties: [
    { id: 't', name: 'Nom', type: 'title' },
    ...['Note', 'Plateforme', 'Saison', 'Statut', 'Studio', 'Épisodes'].map((name, i) => ({
      id: `p${i}`,
      name,
      type: 'text' as const,
    })),
  ],
  rows: Array.from({ length: 50 }, (_, i) => ({
    id: `r${i}`,
    cells: { t: `Anime ${i}` },
    createdAt: at,
    updatedAt: at,
  })),
  views: [{ id: 'v', name: 'Table', type: 'table' }],
  activeViewId: 'v',
};
const page = {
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
  content,
} as unknown as Page;

let host: HTMLDivElement;
let unmount: () => void;

beforeEach(async () => {
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<DatabaseView page={page} />));
  unmount = () => act(() => root.unmount());
});
afterEach(() => {
  unmount();
  host.remove();
  observers.clear();
  vi.unstubAllGlobals();
});

/** Largeurs que jsdom ne calcule pas : celles d'une table plus large que sa page. */
function layout(el: Element, sizes: { scrollWidth: number; clientWidth: number }) {
  for (const [key, value] of Object.entries(sizes))
    Object.defineProperty(el, key, { configurable: true, value });
}

describe('barre de défilement horizontale du tableau', () => {
  it('a une barre relais, hors de la table qui défile et hors du parcours au clavier', () => {
    const wrap = host.querySelector('.table-wrap');
    const scroller = wrap?.querySelector(':scope > .table-scroll');
    const bar = wrap?.querySelector<HTMLElement>(':scope > .hscroll-relay');
    expect(scroller?.querySelector('table.db-table')).toBeTruthy();
    // La barre native de la table cède la place à la souris (`.hscroll-relayed`).
    expect(scroller?.classList.contains('hscroll-relayed')).toBe(true);
    expect(bar).toBeTruthy();
    // Après la table, au bas de son cadre : là où était la barre native.
    expect(scroller?.nextElementSibling).toBe(bar);
    // Doublure de la barre native : ni lue, ni atteinte par Tab (Chromium rend un conteneur qui
    // défile atteignable au clavier quand il ne contient rien d'autre).
    expect(bar?.getAttribute('aria-hidden')).toBe('true');
    expect(bar?.tabIndex).toBe(-1);
  });

  it("n'apparaît que si la table déborde, et prend sa largeur", async () => {
    const scroller = host.querySelector<HTMLElement>('.table-scroll')!;
    const bar = host.querySelector<HTMLElement>('.hscroll-relay')!;
    layout(scroller, { scrollWidth: 900, clientWidth: 900 });
    await resize();
    expect(bar.hidden).toBe(true);

    layout(scroller, { scrollWidth: 1640, clientWidth: 900 });
    await resize();
    expect(bar.hidden).toBe(false);
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('1640px');
  });

  it('défile avec la table, dans les deux sens', async () => {
    const scroller = host.querySelector<HTMLElement>('.table-scroll')!;
    const bar = host.querySelector<HTMLElement>('.hscroll-relay')!;
    layout(scroller, { scrollWidth: 1640, clientWidth: 900 });
    await resize();

    // La souris tire la barre relais : la table suit.
    bar.scrollLeft = 320;
    bar.dispatchEvent(new Event('scroll'));
    expect(scroller.scrollLeft).toBe(320);

    // La table défile d'elle-même (trackpad, Maj + molette, Tab vers une cellule cachée).
    scroller.scrollLeft = 640;
    scroller.dispatchEvent(new Event('scroll'));
    expect(bar.scrollLeft).toBe(640);
  });
});

describe('styles de la barre relais', () => {
  const css = readFileSync(path.resolve(__dirname, 'database.css'), 'utf8');
  /** Déclarations d'une règle dont le sélecteur est exactement `selector`. */
  const rule = (selector: string, source = css) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`, 'm').exec(source);
    return match?.[1] ?? '';
  };
  /** Contenu d'un bloc `@media <condition>`. */
  const media = (condition: string) => {
    const start = css.indexOf(`@media ${condition} {`);
    if (start < 0) return '';
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i++) {
      if (css[i] === '{') depth++;
      if (css[i] === '}' && --depth === 0) return css.slice(css.indexOf('{', start) + 1, i);
    }
    return '';
  };

  it('collée au bas de la zone visible de la page, avec le fond de la table', () => {
    const bar = rule('.hscroll-relay');
    expect(bar).toMatch(/position:\s*sticky/);
    // Au bas de la zone visible, la marge du bas de la page déduite par `sticky` rendue.
    expect(bar).toMatch(/bottom:\s*calc\(var\(--page-pad-bottom, 0px\) \* -1\)/);
    expect(bar).toMatch(/overflow-x:\s*auto/);
    expect(rule('.table-wrap > .hscroll-relay')).toMatch(/background:\s*var\(--bg-elev\)/);
  });

  it('aucun cadre de la table ne retient la barre : seule la page défile en hauteur', () => {
    // Un `overflow` autre que `visible` ou `clip` ferait du cadre le défilement de référence de
    // `position: sticky` : la barre resterait au bas du cadre, hors de l'écran, comme avant.
    const overflow = /overflow(?:-[xy])?:\s*([a-z]+)/g;
    for (const [, value] of rule('.table-wrap').matchAll(overflow))
      expect(['visible', 'clip']).toContain(value);
    // Vue intégrée à un document : `.db-inline .database` défile en largeur pour les autres vues ;
    // pour un tableau (ou un kanban), il ne défile pas.
    const rich = readFileSync(path.resolve(__dirname, '../editor/rich.css'), 'utf8');
    const inline = rule('.db-inline .database:has(> .table-wrap, > .board-frame)', rich);
    expect(inline).toMatch(/overflow/);
    for (const [, value] of inline.matchAll(overflow)) expect(['visible', 'clip']).toContain(value);
  });

  it('à la souris, la barre native de la vue cède la place ; au doigt, rien ne change', () => {
    const fine = media('(pointer: fine)');
    expect(rule('.hscroll-relayed', fine)).toMatch(/scrollbar-width:\s*none/);
    expect(rule('.hscroll-relayed::-webkit-scrollbar', fine)).toMatch(/display:\s*none/);
    expect(rule('.hscroll-relay', media('not (pointer: fine)'))).toMatch(/display:\s*none/);
    // Hors de ces blocs, la barre native reste : elle sert au doigt et sans pointeur.
    expect(rule('.table-scroll')).not.toMatch(/scrollbar-width/);
    expect(rule('.board')).not.toMatch(/scrollbar-width/);
  });
});
