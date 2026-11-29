import { beforeEach, describe, expect, it } from 'vitest';
import { groupPanels, zoneVisible, type Docking } from '@/bestiaire/docking';
import {
  DEFAULT_DOCKING,
  keepRoomForPage,
  PANEL_IDS,
  seedLayout,
  upgradeDocking,
  useLayout,
  type PanelId,
} from './layout';

/** Disposition d'origine d'avant l'ADR 0019, telle qu'une version précédente l'enregistrait. */
const legacy = (): Docking<PanelId> => ({
  zones: {
    left: [{ id: 'left', panels: ['pages', 'tasks', 'journal'], active: 'pages', weight: 1 }],
    right: [
      {
        id: 'right',
        panels: [
          'outline',
          'index',
          'backlinks',
          'versions',
          'tags',
          'appearance',
          'insert',
          'format',
          'assistant',
        ],
        active: 'outline',
        weight: 1,
      },
    ],
    bottom: [],
    footer: [],
  },
  hidden: ['assistant', 'insert', 'format', 'index', 'versions'],
  collapsed: ['right'],
});

const openTabs = (docking: Docking<PanelId>, zone: 'left' | 'right') =>
  docking.zones[zone].flatMap((g) => groupPanels(docking, g));

/** Relit le store depuis une disposition enregistrée (comme au lancement). */
async function reload(docking: unknown) {
  localStorage.setItem(
    'inkoi.layout',
    JSON.stringify({ state: { docking, sizes: { left: 310 }, seeded: true }, version: 1 }),
  );
  await useLayout.persist.rehydrate();
  return useLayout.getState();
}

beforeEach(() => {
  localStorage.clear();
  useLayout.setState({ docking: DEFAULT_DOCKING, seeded: false, focus: false });
});

describe('disposition d’origine (ADR 0019 §2)', () => {
  it('ouvre à droite quatre onglets : Insérer, Format, Style et Infos', () => {
    expect(openTabs(DEFAULT_DOCKING, 'right')).toEqual(['insert', 'format', 'appearance', 'info']);
    expect(zoneVisible(DEFAULT_DOCKING, 'right')).toBe(true);
    expect(openTabs(DEFAULT_DOCKING, 'left')).toEqual(['pages', 'tasks', 'journal']);
  });

  it('garde les autres panneaux, fermés, pour le menu Panneaux', () => {
    const placed = Object.values(DEFAULT_DOCKING.zones).flatMap((groups) =>
      groups.flatMap((g) => g.panels),
    );
    expect([...placed].sort()).toEqual([...PANEL_IDS].sort());
    expect([...DEFAULT_DOCKING.hidden].sort()).toEqual(
      ['assistant', 'backlinks', 'index', 'outline', 'tags', 'versions'].sort(),
    );
  });

  it('barre latérale à droite (thème d’avant les panneaux) : les quatre onglets en face', () => {
    seedLayout('right', 280);
    const { docking, sizes } = useLayout.getState();
    expect(openTabs(docking, 'right')).toEqual(['pages', 'tasks', 'journal']);
    expect(openTabs(docking, 'left')).toEqual(['insert', 'format', 'appearance', 'info']);
    expect(sizes.right).toBe(280);
  });
});

describe('disposition enregistrée par une version précédente', () => {
  it('jamais retouchée : elle devient la nouvelle disposition d’origine', async () => {
    const { docking, sizes, seeded } = await reload(legacy());
    expect(openTabs(docking, 'right')).toEqual(['insert', 'format', 'appearance', 'info']);
    expect(zoneVisible(docking, 'right')).toBe(true);
    expect(docking.hidden).toEqual(DEFAULT_DOCKING.hidden);
    // Les tailles réglées sont gardées.
    expect(sizes.left).toBe(310);
    expect(seeded).toBe(true);
  });

  it('jamais retouchée : la barre latérale reste comme elle était', () => {
    const saved = legacy();
    saved.zones.left[0].active = 'tasks';
    saved.collapsed = ['right', 'left'];
    // Onglet affiché à droite, zone dépliée puis repliée : ce n'est pas la personnaliser.
    saved.zones.right[0].active = 'backlinks';
    const upgraded = upgradeDocking(saved) as Docking<PanelId>;
    expect(upgraded.zones.left[0].active).toBe('tasks');
    expect(upgraded.collapsed).toEqual(['left']);
    expect(upgraded.zones.right).toEqual(DEFAULT_DOCKING.zones.right);
  });

  it('plus ancienne encore (panneaux ajoutés depuis) : reconnue comme jamais retouchée', () => {
    const saved = legacy();
    // Avant l'index, les versions et les panneaux Insérer et Format.
    saved.zones.right[0].panels = ['outline', 'backlinks', 'tags', 'appearance', 'assistant'];
    saved.hidden = ['assistant'];
    const upgraded = upgradeDocking(saved) as Docking<PanelId>;
    expect(upgraded.zones.right).toEqual(DEFAULT_DOCKING.zones.right);
  });

  it('personnalisée (panneau déplacé) : gardée telle quelle, Infos fermé', async () => {
    const saved = legacy();
    saved.zones.right[0].panels = saved.zones.right[0].panels.filter((p) => p !== 'outline');
    saved.zones.left[0].panels.push('outline');
    saved.collapsed = [];
    const { docking } = await reload(saved);
    expect(openTabs(docking, 'left')).toEqual(['pages', 'tasks', 'journal', 'outline']);
    expect(openTabs(docking, 'right')).toEqual(['backlinks', 'tags', 'appearance']);
    expect(docking.collapsed).toEqual([]);
    // Infos existe (menu Panneaux), fermé, à sa place d'origine.
    expect(docking.hidden).toContain('info');
    expect(docking.zones.right[0].panels).toContain('info');
  });

  it('personnalisée (panneau ouvert ou fermé) : gardée telle quelle', () => {
    const saved = legacy();
    saved.hidden = saved.hidden.filter((p) => p !== 'format');
    const upgraded = upgradeDocking(saved) as Docking<PanelId>;
    expect(upgraded.hidden).toEqual(['assistant', 'insert', 'index', 'versions', 'info']);
    expect(upgraded.zones).toEqual(saved.zones);
    expect(upgraded.collapsed).toEqual(['right']);
  });

  it('enregistrée par cette version : jamais reprise', async () => {
    // Infos fermé par l'utilisateur, zone de droite repliée : son choix reste.
    const saved: Docking<PanelId> = {
      ...DEFAULT_DOCKING,
      hidden: [...DEFAULT_DOCKING.hidden, 'info'],
      collapsed: ['right'],
    };
    expect(upgradeDocking(saved)).toBe(saved);
    const { docking } = await reload(saved);
    expect(docking.hidden).toContain('info');
    expect(docking.collapsed).toEqual(['right']);
  });

  it('illisible : laissée à la lecture ordinaire', () => {
    expect(upgradeDocking(null)).toBeNull();
    expect(upgradeDocking({ zones: 'x' })).toEqual({ zones: 'x' });
  });
});

describe('fenêtre de moins de 1 100 px', () => {
  /** Requête `(max-width: 1099px)` simulée. */
  function query(matches: boolean) {
    const listeners = new Set<() => void>();
    return {
      matches,
      addEventListener: (_: string, listener: () => void) => void listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => void listeners.delete(listener),
      set(next: boolean) {
        this.matches = next;
        listeners.forEach((listener) => listener());
      },
    };
  }
  const watch = (tight: ReturnType<typeof query>) =>
    keepRoomForPage(tight as unknown as MediaQueryList);
  const rightShown = () => zoneVisible(useLayout.getState().docking, 'right');

  it('replie la zone de droite, puis la rouvre quand la place revient', () => {
    const tight = query(true);
    const stop = watch(tight);
    expect(rightShown()).toBe(false);
    expect(zoneVisible(useLayout.getState().docking, 'left')).toBe(true);
    tight.set(false);
    expect(rightShown()).toBe(true);
    tight.set(true);
    expect(rightShown()).toBe(false);
    stop();
  });

  it('se souvient du repli d’un lancement à l’autre', () => {
    watch(query(true))();
    expect(rightShown()).toBe(false);
    // Lancement suivant, dans une fenêtre large.
    watch(query(false))();
    expect(rightShown()).toBe(true);
  });

  it('garde le choix fait à la main : rouverte à l’étroit, repliée au large', () => {
    const tight = query(true);
    const stop = watch(tight);
    useLayout.getState().show('format');
    expect(rightShown()).toBe(true);
    tight.set(false);
    expect(rightShown()).toBe(true);
    // Repliée à la main dans une fenêtre large : rétrécir puis élargir ne la rouvre pas.
    useLayout.getState().collapse('right');
    tight.set(true);
    tight.set(false);
    expect(rightShown()).toBe(false);
    stop();
  });

  it('écran étroit (tiroirs) : repliée même seule, et rouverte au large', () => {
    useLayout.getState().collapse('left');
    const tight = query(true);
    const stop = keepRoomForPage(tight as unknown as MediaQueryList, () => true);
    expect(rightShown()).toBe(false);
    // Le repli des tiroirs au lancement (App) ne passe pas pour un geste : la zone l'est déjà.
    useLayout.getState().collapse('right');
    tight.set(false);
    expect(rightShown()).toBe(true);
    stop();
  });

  it('ne touche à rien si une seule zone latérale est ouverte', () => {
    useLayout.getState().collapse('left');
    const stop = watch(query(true));
    expect(rightShown()).toBe(true);
    stop();
  });
});
