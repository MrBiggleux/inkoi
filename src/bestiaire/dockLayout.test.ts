import { beforeEach, describe, expect, it } from 'vitest';
import type { DockGroup, Docking } from './docking';
import { createLayoutStore } from './dockLayout';

const IDS = ['pages', 'tasks', 'outline'] as const;
type Panel = (typeof IDS)[number];
const group = (id: string, panels: Panel[]): DockGroup<Panel> => ({
  id,
  panels,
  active: panels[0],
  weight: 1,
});
const DEFAULTS: Docking<Panel> = {
  zones: {
    left: [group('left', ['pages', 'tasks'])],
    right: [group('right', ['outline'])],
    bottom: [],
    footer: [],
  },
  hidden: [],
  collapsed: ['right'],
};
const SIZES = { left: 280, right: 300, bottom: 220, footer: 220 };
const MIN = { left: 200, right: 200, bottom: 120, footer: 120 };
const NAME = 'test.layout';

const make = () =>
  createLayoutStore({ name: NAME, panels: IDS, defaults: DEFAULTS, sizes: SIZES, minSizes: MIN });

beforeEach(() => localStorage.clear());

describe('disposition des panneaux (kit)', () => {
  it('bascule une zone, garde ses panneaux, et ne déplie pas une zone vide', () => {
    const store = make();
    store.getState().toggleZone('left');
    expect(store.getState().docking.collapsed).toContain('left');
    store.getState().toggleZone('left');
    expect(store.getState().docking.collapsed).not.toContain('left');
    expect(store.getState().docking.zones.left[0].panels).toEqual(['pages', 'tasks']);
    store.getState().toggleZone('bottom');
    expect(store.getState().docking.collapsed).not.toContain('bottom');
  });

  it('borne la taille d’une zone', () => {
    const store = make();
    store.getState().resize('left', 50);
    expect(store.getState().sizes.left).toBe(200);
    store.getState().resize('left', 900, 500);
    expect(store.getState().sizes.left).toBe(500);
  });

  it('enregistre la disposition (sans le mode focus) et la relit complétée', async () => {
    const store = make();
    store.getState().setFocus(true);
    store.getState().move('outline', { zone: 'left' });
    store.getState().resize('left', 320);
    const saved = JSON.parse(localStorage.getItem(NAME)!);
    expect(saved.state.focus).toBeUndefined();
    expect(saved.state.seeded).toBe(true);
    // Un panneau inconnu disparaît, un panneau absent revient à sa place d'origine.
    saved.state.docking.zones.left[0].panels = ['pages', 'outline', 'disparu'];
    localStorage.setItem(NAME, JSON.stringify(saved));
    const again = make();
    await again.persist.rehydrate();
    expect(again.getState().sizes.left).toBe(320);
    expect(again.getState().focus).toBe(false);
    expect(again.getState().docking.zones.left[0].panels).toEqual(['pages', 'outline', 'tasks']);
  });

  it('laisse l’application reprendre une disposition enregistrée avant de la compléter', async () => {
    const store = make();
    store.getState().move('outline', { zone: 'left' });
    const again = createLayoutStore({
      name: NAME,
      panels: IDS,
      defaults: DEFAULTS,
      sizes: SIZES,
      minSizes: MIN,
      // Version suivante de l'application : le sommaire revient à droite, fermé.
      upgrade: (saved) => {
        const docking = saved as Docking<Panel>;
        return {
          ...docking,
          zones: { ...docking.zones, left: [group('left', ['pages', 'tasks'])] },
          hidden: ['outline'],
        };
      },
    });
    await again.persist.rehydrate();
    expect(again.getState().docking.zones.left[0].panels).toEqual(['pages', 'tasks']);
    expect(again.getState().docking.zones.right[0].panels).toEqual(['outline']);
    expect(again.getState().docking.hidden).toEqual(['outline']);
  });

  it('prépare une première disposition, puis revient à celle d’origine', () => {
    const store = make();
    expect(store.getState().seeded).toBe(false);
    store.getState().seed({ ...DEFAULTS, collapsed: ['left'] }, { left: 400 });
    expect(store.getState()).toMatchObject({ seeded: true, sizes: { left: 400 } });
    store.getState().resetLayout();
    expect(store.getState().docking).toEqual(DEFAULTS);
    expect(store.getState().sizes).toEqual(SIZES);
  });
});
