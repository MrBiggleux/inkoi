import { beforeEach, describe, expect, it } from 'vitest';
import { groupPanels, zoneVisible, type Docking } from '@/bestiaire/docking';
import {
  DEFAULT_DOCKING,
  keepOneDrawer,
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

/** Requête de largeur simulée (`(max-width: 1099px)`, `(max-width: 720px)`). */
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

describe('fenêtre de moins de 1 100 px', () => {
  const watch = (tight: ReturnType<typeof query>) => keepRoomForPage(tight);
  const rightShown = () => zoneVisible(useLayout.getState().docking, 'right');
  const leftShown = () => zoneVisible(useLayout.getState().docking, 'left');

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
    const narrow = query(true);
    const stop = keepRoomForPage(tight, narrow);
    expect(rightShown()).toBe(false);
    narrow.set(false);
    tight.set(false);
    expect(rightShown()).toBe(true);
    expect(leftShown()).toBe(false);
    stop();
  });

  it('ne touche à rien si une seule zone latérale est ouverte', () => {
    useLayout.getState().collapse('left');
    const stop = watch(query(true));
    expect(rightShown()).toBe(true);
    stop();
  });
});

describe('fenêtre rétrécie sous 720 px (tiroirs)', () => {
  const shown = () => {
    const { docking } = useLayout.getState();
    return { left: zoneVisible(docking, 'left'), right: zoneVisible(docking, 'right') };
  };
  /** Fenêtre de `width` pixels : les deux requêtes changent, comme dans le navigateur. */
  function window_(width: number) {
    const tight = query(width < 1100);
    const narrow = query(width <= 720);
    return {
      tight,
      narrow,
      resize(next: number) {
        // Les deux requêtes sont à jour avant que leurs évènements ne partent.
        const changed = [
          [tight, next < 1100],
          [narrow, next <= 720],
        ] as const;
        for (const [q, matches] of changed) q.matches = matches;
        for (const [q, matches] of changed) q.set(matches);
      },
    };
  }

  it('un panneau ancré ne devient pas un tiroir ouvert, et revient au large', () => {
    const win = window_(1280);
    const stop = keepRoomForPage(win.tight, win.narrow);
    expect(shown()).toEqual({ left: true, right: true });
    win.resize(600);
    expect(shown()).toEqual({ left: false, right: false });
    win.resize(1280);
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });

  it('par paliers : la droite se replie à 900 px, la gauche à 600 px, et chacune revient à son seuil', () => {
    const win = window_(1280);
    const stop = keepRoomForPage(win.tight, win.narrow);
    win.resize(900);
    expect(shown()).toEqual({ left: true, right: false });
    win.resize(600);
    expect(shown()).toEqual({ left: false, right: false });
    win.resize(900);
    expect(shown()).toEqual({ left: true, right: false });
    win.resize(1280);
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });

  it('ouvrir puis refermer un tiroir ne change pas la disposition retrouvée au large', () => {
    const win = window_(1280);
    const stop = keepRoomForPage(win.tight, win.narrow);
    win.resize(600);
    // Tiroir de droite ouvert, puis celui de gauche, puis tout refermé.
    useLayout.getState().show('format');
    useLayout.getState().collapse('right');
    useLayout.getState().toggleZone('left');
    useLayout.getState().collapse('left');
    expect(shown()).toEqual({ left: false, right: false });
    win.resize(1280);
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });

  it('une zone repliée à la main avant de rétrécir le reste au retour', () => {
    useLayout.getState().collapse('left');
    const win = window_(1280);
    const stop = keepRoomForPage(win.tight, win.narrow);
    win.resize(600);
    expect(shown()).toEqual({ left: false, right: false });
    win.resize(1280);
    expect(shown()).toEqual({ left: false, right: true });
    stop();
  });

  it('un tiroir ouvert au moment d’élargir reste ouvert', () => {
    useLayout.getState().collapse('left');
    const win = window_(1280);
    const stop = keepRoomForPage(win.tight, win.narrow);
    win.resize(600);
    useLayout.getState().toggleZone('left');
    expect(shown()).toEqual({ left: true, right: false });
    // À 900 px, la page n'a pas la place des deux : la droite attend 1 100 px.
    win.resize(900);
    expect(shown()).toEqual({ left: true, right: false });
    win.resize(1280);
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });

  it('lancée étroite : la page d’abord ; élargie, la disposition enregistrée revient', () => {
    const win = window_(390);
    const stop = keepRoomForPage(win.tight, win.narrow);
    expect(shown()).toEqual({ left: false, right: false });
    stop();
    // Relance, toujours étroite, puis élargie : ce qui avait été replié est rendu.
    const next = window_(390);
    const stopNext = keepRoomForPage(next.tight, next.narrow);
    expect(shown()).toEqual({ left: false, right: false });
    next.resize(1280);
    expect(shown()).toEqual({ left: true, right: true });
    stopNext();
  });

  it('quittée étroite, relancée large : la disposition d’avant revient', () => {
    const win = window_(1280);
    keepRoomForPage(win.tight, win.narrow);
    win.resize(600);
    const next = window_(1280);
    const stop = keepRoomForPage(next.tight, next.narrow);
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });

  it('en tiroirs, rien ne se replie tout seul : un tiroir ouvert le reste', () => {
    const win = window_(600);
    const stop = keepRoomForPage(win.tight, win.narrow);
    useLayout.getState().toggleZone('left');
    // Autre changement de largeur sans quitter l'écran étroit (rotation, 600 → 500 px).
    win.tight.set(true);
    win.narrow.set(true);
    expect(shown()).toEqual({ left: true, right: false });
    stop();
  });
});

describe('écran étroit : un seul tiroir à la fois', () => {
  const shown = () => {
    const { docking } = useLayout.getState();
    return { left: zoneVisible(docking, 'left'), right: zoneVisible(docking, 'right') };
  };

  it('le tiroir que l’on ouvre referme l’autre', () => {
    useLayout.getState().collapse('right');
    const stop = keepOneDrawer(() => true);
    useLayout.getState().show('format');
    expect(shown()).toEqual({ left: false, right: true });
    useLayout.getState().toggleZone('left');
    expect(shown()).toEqual({ left: true, right: false });
    stop();
  });

  it('deux zones déjà visibles ne sont pas un tiroir ouvert : rien n’est replié sans être noté', () => {
    const tight = query(true);
    const narrow = query(true);
    const stop = keepOneDrawer(() => narrow.matches);
    // Première disposition d'un profil neuf (`seedLayout`), dans une fenêtre étroite.
    seedLayout('left', 280);
    expect(shown()).toEqual({ left: true, right: true });
    // `keepRoomForPage` replie alors les deux, et les rend quand la fenêtre s'élargit.
    const stopRoom = keepRoomForPage(tight, narrow);
    expect(shown()).toEqual({ left: false, right: false });
    narrow.set(false);
    tight.set(false);
    expect(shown()).toEqual({ left: true, right: true });
    stopRoom();
    stop();
  });

  it('ne touche à rien sur un écran large', () => {
    useLayout.getState().collapse('right');
    const stop = keepOneDrawer(() => false);
    useLayout.getState().show('format');
    expect(shown()).toEqual({ left: true, right: true });
    stop();
  });
});
