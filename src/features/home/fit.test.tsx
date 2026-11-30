// Mesures de l'accueil : colonnes de la grille, lignes qui tiennent, et compte des tâches
// montrées (« Toutes les tâches (+n) »).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgendaItem } from '@/features/database/agenda';
import { useJira } from '@/lib/jira';
import { useAgenda } from '@/store/agenda';
import { useJiraWatch } from '@/store/jiraWatch';
import { useWorkspace } from '@/store/workspace';
import { fitCount, useFit } from './fit';
import { gridMetrics } from './grid';
import { JiraWidget, RecentsWidget, TasksWidget } from './widgets';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('gridMetrics', () => {
  const style = (values: Record<string, string>) =>
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      columnGap: values.columnGap ?? '',
      rowGap: values.rowGap ?? '',
      gridAutoRows: values.gridAutoRows ?? '',
      getPropertyValue: (name: string) => values[name] ?? '',
    } as unknown as CSSStyleDeclaration);
  const grid = (width: number) => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'clientWidth', { value: width });
    return el;
  };
  afterEach(() => vi.restoreAllMocks());

  it('compte les colonnes comme `auto-fill` (250 px au moins, gouttière de 20 px)', () => {
    style({ columnGap: '20px', rowGap: '20px', gridAutoRows: '130px', '--home-col': '250px' });
    // Une colonne sous 520 px, deux de 520 à 789, trois à 790.
    expect(gridMetrics(grid(519)).columns).toBe(1);
    expect(gridMetrics(grid(520)).columns).toBe(2);
    expect(gridMetrics(grid(789)).columns).toBe(2);
    expect(gridMetrics(grid(790)).columns).toBe(3);
    expect(gridMetrics(grid(634))).toEqual({
      columns: 2,
      column: 307,
      row: 130,
      columnGap: 20,
      rowGap: 20,
    });
    expect(gridMetrics(grid(0)).columns).toBe(1);
  });
});

describe('fitCount', () => {
  it('éléments entiers seulement, gouttières comprises ; 0 sans mesure', () => {
    expect(fitCount(212, 36)).toBe(5);
    expect(fitCount(216, 36)).toBe(6);
    expect(fitCount(259, 44, 8)).toBe(5);
    // Deux tranches de 44 px et leur écart de 8 px font 96 px : 92 px n'en tiennent qu'une.
    expect(fitCount(92, 44, 8)).toBe(1);
    expect(fitCount(0, 36)).toBe(0);
    expect(fitCount(200, 0)).toBe(0);
  });
});

describe('TasksWidget : autant de tâches qu’il en tient, au moins six', () => {
  let host: HTMLElement;
  let root: Root;
  let listHeight = 0;
  const kept: (() => void)[] = [];

  beforeEach(() => {
    // Mise en page simulée : liste de `listHeight` px, lignes de 36 px.
    const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.tagName === 'UL' ? listHeight : 0;
      },
    });
    const rect = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      return { height: this.tagName === 'LI' ? 36 : 0, width: 0 } as DOMRect;
    };
    const observer = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      constructor(private readonly callback: () => void) {}
      observe() {
        this.callback();
      }
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver;
    kept.push(() => {
      if (height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', height);
      HTMLElement.prototype.getBoundingClientRect = rect;
      globalThis.ResizeObserver = observer;
    });
    const today = new Date();
    const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const items: AgendaItem[] = Array.from({ length: 14 }, (_, i) => ({
      pageId: 'p',
      rowId: `r${i}`,
      propertyId: 'due',
      title: `Tâche ${i + 1}`,
      date: day,
      reminder: null as never,
      done: false,
    }));
    useAgenda.setState({ items, jira: [] });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    for (const undo of kept.splice(0)) undo();
  });

  const render = async (height: number) => {
    listHeight = height;
    await act(async () => root.render(<TasksWidget />));
    return {
      rows: host.querySelectorAll('li').length,
      more: host.querySelector('.home-more')!.textContent,
    };
  };

  it('petite liste : six tâches, comme avant (la liste défile)', async () => {
    expect(await render(100)).toEqual({ rows: 6, more: 'Toutes les tâches (+8)' });
  });

  it('grande liste : la place remplie, le reste compté', async () => {
    expect(await render(400)).toEqual({ rows: 11, more: 'Toutes les tâches (+3)' });
  });

  it('tout tient : pas de « +n »', async () => {
    expect(await render(800)).toEqual({ rows: 14, more: 'Toutes les tâches' });
  });
});

/** Mise en page simulée : tailles par balise, `ResizeObserver` qui relève tout de suite. */
function fakeBoxes(size: (el: HTMLElement) => { w: number; h: number; cw?: number; ch?: number }) {
  const kept = {
    width: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
    height: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight'),
    rect: HTMLElement.prototype.getBoundingClientRect,
    observer: globalThis.ResizeObserver,
  };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return size(this).cw ?? 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return size(this).ch ?? 0;
    },
  });
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const { w, h } = size(this);
    return { width: w, height: h } as DOMRect;
  };
  globalThis.ResizeObserver = class {
    constructor(private readonly callback: () => void) {}
    observe() {
      this.callback();
    }
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver;
  return () => {
    if (kept.width) Object.defineProperty(HTMLElement.prototype, 'clientWidth', kept.width);
    if (kept.height) Object.defineProperty(HTMLElement.prototype, 'clientHeight', kept.height);
    HTMLElement.prototype.getBoundingClientRect = kept.rect;
    globalThis.ResizeObserver = kept.observer;
  };
}

describe('useFit : marges et gouttières de la liste déduites', () => {
  let host: HTMLElement;
  let root: Root;
  let undo: () => void;
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    undo();
  });

  it('largeur : 300 px moins 2 × 26 px de marge, éléments de 44 px séparés de 8 px', async () => {
    undo = fakeBoxes((el) => (el.dataset.list ? { w: 0, h: 0, cw: 300 } : { w: 44, h: 0 }));
    let seen = -1;
    function Probe() {
      const [ref, fit] = useFit<HTMLDivElement>('x');
      seen = fit;
      return (
        <div
          ref={ref}
          data-list="1"
          style={{ paddingLeft: '26px', paddingRight: '26px', columnGap: '8px' }}
        >
          <span />
          <span />
        </div>
      );
    }
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<Probe />));
    // (300 − 52 + 8) / (44 + 8) = 4,9 : quatre ; sans les marges, ce serait cinq.
    expect(seen).toBe(4);
  });
});

describe('JiraWidget : au moins sept tickets, comme avant', () => {
  let host: HTMLElement;
  let root: Root;
  let undo: () => void;
  let listHeight = 0;
  beforeEach(() => {
    undo = fakeBoxes((el) =>
      el.tagName === 'UL'
        ? { w: 0, h: 0, ch: listHeight }
        : { w: 0, h: el.tagName === 'LI' ? 56 : 0 },
    );
    useJira.setState({
      enabled: true,
      loaded: true,
      sites: [
        { id: 's', name: 'Acme', baseUrl: 'https://acme.example', auth: { type: 'token' } },
      ] as never,
    });
    useJiraWatch.setState({
      lastCheck: Date.now(),
      checking: false,
      error: null,
      assigned: Array.from({ length: 12 }, (_, i) => ({
        siteId: 's',
        key: `ACME-${i + 1}`,
        summary: `Ticket ${i + 1}`,
        url: `https://acme.example/browse/ACME-${i + 1}`,
      })) as never,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    undo();
  });
  const render = async (height: number) => {
    listHeight = height;
    await act(async () => root.render(<JiraWidget />));
    return {
      rows: host.querySelectorAll('li').length,
      more: host.querySelector('.home-jira-foot .btn')!.textContent,
    };
  };

  it('petite liste : sept tickets (la liste défile)', async () => {
    expect(await render(120)).toEqual({ rows: 7, more: 'Tout voir dans Jira (+5)' });
  });

  it('grande liste : la place remplie', async () => {
    expect(await render(560)).toEqual({ rows: 10, more: 'Tout voir dans Jira (+2)' });
  });
});

describe('RecentsWidget : autant de livres que la largeur en tient, douze au plus', () => {
  let host: HTMLElement;
  let root: Root;
  let undo: () => void;
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    undo();
  });

  it('une étagère très large montre douze livres', async () => {
    undo = fakeBoxes((el) =>
      el.classList.contains('spines') ? { w: 0, h: 0, cw: 3000 } : { w: 44, h: 0 },
    );
    useWorkspace.setState({
      pages: Array.from({ length: 20 }, (_, i) => ({
        id: `p${i}`,
        kind: 'document',
        title: `Page ${i}`,
        parentId: null,
        position: i,
        updatedAt: `2026-11-${String(i + 1).padStart(2, '0')}T10:00:00Z`,
      })) as never,
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<RecentsWidget />));
    expect(host.querySelectorAll('.spine').length).toBe(12);
  });
});
