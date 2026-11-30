// Mesures de l'accueil : colonnes de la grille, lignes qui tiennent, et compte des tâches
// montrées (« Toutes les tâches (+n) »).
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgendaItem } from '@/features/database/agenda';
import { useAgenda } from '@/store/agenda';
import { fitCount } from './fit';
import { gridMetrics } from './grid';
import { TasksWidget } from './widgets';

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
