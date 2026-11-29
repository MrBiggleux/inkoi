import {
  locate,
  normalizeDocking,
  zoneOf as zoneOfPanel,
  zoneVisible,
  ZONES,
  type DockGroup,
  type Docking,
  type Zone,
} from '@/bestiaire/docking';
import { createLayoutStore } from '@/bestiaire/dockLayout';

/**
 * Panneaux d'Inkoi (#82, ADR 0013), dans l'ordre du menu Panneaux : la barre latérale, les quatre
 * onglets du panneau de droite (ADR 0019 §2), puis les panneaux à ouvrir à la demande. Nouveau
 * panneau : l'ajouter ici, à sa place d'origine dans `DEFAULT_DOCKING`, puis dans le registre
 * (`app/panels.tsx`).
 */
export const PANEL_IDS = [
  'pages',
  'tasks',
  'journal',
  'insert',
  'format',
  'appearance',
  'info',
  'outline',
  'index',
  'backlinks',
  'versions',
  'tags',
  'assistant',
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

const group = (id: string, panels: PanelId[]): DockGroup<PanelId> => ({
  id,
  panels,
  active: panels[0],
  weight: 1,
});

/** Onglets du panneau de droite (ADR 0019 §2) : Insérer, Format, Style (`appearance`) et Infos. */
const TOOL_TABS: PanelId[] = ['insert', 'format', 'appearance', 'info'];
/**
 * Panneaux à ouvrir à la demande (menu Panneaux, palette, bouton de l'assistant) : fermés d'origine,
 * ils se rouvrent en onglet à côté des quatre autres. Le sommaire, les rétroliens, les étiquettes
 * et les versions sont aussi des sections de l'onglet Infos.
 */
const ON_DEMAND: PanelId[] = ['outline', 'index', 'backlinks', 'versions', 'tags', 'assistant'];

/**
 * Disposition d'origine (ADR 0013, modifié par l'ADR 0019 §2) : la barre latérale à gauche (Pages,
 * Tâches, Journal) et, à droite, un panneau ouvert à quatre onglets : Insérer, Format, Style et
 * Infos. Ils remplacent la barre de mise en forme, masquée par défaut.
 */
export const DEFAULT_DOCKING: Docking<PanelId> = {
  zones: {
    left: [group('left', ['pages', 'tasks', 'journal'])],
    right: [group('right', [...TOOL_TABS, ...ON_DEMAND])],
    bottom: [],
    footer: [],
  },
  hidden: ON_DEMAND,
  collapsed: [],
};

/**
 * Disposition d'origine d'avant l'ADR 0019 : neuf panneaux à droite, zone repliée. Gardée pour
 * reconnaître une disposition enregistrée que l'on n'a jamais retouchée (`upgradeDocking`).
 */
const LEGACY_PANELS = PANEL_IDS.filter((panel) => panel !== 'info');
const LEGACY_DOCKING: Docking<PanelId> = {
  zones: {
    left: [group('left', ['pages', 'tasks', 'journal'])],
    right: [
      group('right', [
        'outline',
        'index',
        'backlinks',
        'versions',
        'tags',
        'appearance',
        'insert',
        'format',
        'assistant',
      ]),
    ],
    bottom: [],
    footer: [],
  },
  hidden: ['assistant', 'insert', 'format', 'index', 'versions'],
  collapsed: ['right'],
};

/** Ce que l'on a rangé : les panneaux de chaque groupe et ceux qui sont fermés, sans leur ordre. */
const arrangement = (docking: Docking<PanelId>) => {
  const sorted = (list: readonly string[]) => [...list].sort().join(',');
  return JSON.stringify([
    ZONES.map((zone) => docking.zones[zone].map((g) => sorted(g.panels))),
    sorted(docking.hidden),
  ]);
};

/**
 * Disposition enregistrée par une version d'avant l'ADR 0019 (elle ne connaît pas l'onglet Infos),
 * lue avant d'être complétée. **Une disposition personnalisée n'est pas touchée** : seule celle
 * d'origine change.
 *
 * - Jamais retouchée (les mêmes panneaux dans les mêmes groupes, les mêmes fermés ; l'onglet
 *   affiché, les tailles et le repli d'une zone ne comptent pas) : elle devient la nouvelle
 *   disposition d'origine, en gardant la barre latérale comme elle était. C'est le cas courant :
 *   `seedLayout` enregistre la disposition d'origine dès le premier lancement.
 * - Personnalisée : gardée telle quelle. L'onglet Infos y arrive fermé, dans le menu Panneaux ;
 *   « Réinitialiser la disposition » donne la nouvelle.
 */
export function upgradeDocking(saved: unknown): unknown {
  const zones = (saved as { zones?: unknown } | null | undefined)?.zones;
  if (!zones || typeof zones !== 'object') return saved;
  const known = Object.values(zones).flatMap((groups) =>
    Array.isArray(groups)
      ? groups.flatMap((g: { panels?: unknown } | null) =>
          Array.isArray(g?.panels) ? g.panels : [],
        )
      : [],
  );
  // Enregistrée par cette version : rien à reprendre.
  if (known.includes('info')) return saved;
  // Lue comme la version précédente la lisait (panneaux manquants à leur place, fermés).
  const before = normalizeDocking(saved, LEGACY_DOCKING, LEGACY_PANELS);
  if (arrangement(before) !== arrangement(LEGACY_DOCKING))
    return { ...before, hidden: [...before.hidden, 'info'] };
  return {
    ...DEFAULT_DOCKING,
    zones: { ...DEFAULT_DOCKING.zones, left: before.zones.left },
    collapsed: before.collapsed.filter((zone) => zone !== 'right'),
  };
}

export const DEFAULT_SIZES: Record<Zone, number> = {
  left: 264,
  right: 300,
  bottom: 240,
  footer: 240,
};

const MIN_SIZES: Record<Zone, number> = { left: 200, right: 220, bottom: 120, footer: 120 };

/** Disposition des panneaux, gardée dans le stockage local (confort propre à cet appareil). */
export const useLayout = createLayoutStore<PanelId>({
  name: 'inkoi.layout',
  panels: PANEL_IDS,
  defaults: DEFAULT_DOCKING,
  sizes: DEFAULT_SIZES,
  minSizes: MIN_SIZES,
  upgrade: upgradeDocking,
});

/**
 * Première disposition d'après le thème des versions d'avant les panneaux : barre latérale à
 * droite (Pages, Tâches et Journal passent dans la zone de droite, les quatre onglets en face, à
 * gauche) et sa largeur. Une seule fois : une disposition déjà enregistrée n'est jamais remplacée.
 */
export function seedLayout(side: 'left' | 'right', width: number) {
  const { seeded, seed } = useLayout.getState();
  if (seeded) return;
  if (side === 'left') return seed(DEFAULT_DOCKING, { left: width });
  seed(
    {
      ...DEFAULT_DOCKING,
      zones: {
        ...DEFAULT_DOCKING.zones,
        left: [group('left', [...TOOL_TABS, ...ON_DEMAND])],
        right: [group('right', ['pages', 'tasks', 'journal'])],
      },
    },
    { right: width, left: DEFAULT_SIZES.right },
  );
}

/** Côté de la barre latérale : celui de la zone du panneau Pages (gauche par défaut). */
export const sidebarSideOf = (docking: Docking<PanelId>): 'left' | 'right' =>
  zoneOfPanel(docking, 'pages') === 'right' ? 'right' : 'left';

/**
 * Réglage « Barre latérale » de l'apparence (#82) : Pages et Tâches passent du côté choisi,
 * dans le même groupe d'onglets ; sa zone est dépliée.
 */
export function placeSidebar(side: 'left' | 'right') {
  const { docking, move } = useLayout.getState();
  if (sidebarSideOf(docking) === side) return;
  move('pages', { zone: side });
  move('tasks', { group: locate(useLayout.getState().docking, 'pages').group.id });
  useLayout.getState().show('pages');
}

/** Largeur de la barre latérale : celle de la zone du panneau Pages. */
export function resizeSidebar(width: number) {
  const { docking, resize } = useLayout.getState();
  resize(sidebarSideOf(docking), width);
}

/**
 * Écran étroit (#82) : un seul tiroir à la fois. Quand une zone latérale s'ouvre alors que
 * l'autre l'était déjà, l'ancienne se replie. Renvoie l'arrêt de l'abonnement.
 */
export function keepOneDrawer(isNarrow: () => boolean): () => void {
  return useLayout.subscribe((state, previous) => {
    if (!isNarrow()) return;
    const shown = (d: Docking<PanelId>, zone: Zone) => zoneVisible(d, zone);
    const now = { left: shown(state.docking, 'left'), right: shown(state.docking, 'right') };
    if (!now.left || !now.right) return;
    const before = shown(previous.docking, 'left') ? 'left' : 'right';
    state.collapse(before);
  });
}

/** Largeur de fenêtre sous laquelle la page manque de place entre les deux zones latérales. */
export const TIGHT_WIDTH = 1100;
/** La zone de droite a été repliée faute de place (et non par l'utilisateur). */
const TIGHT_KEY = 'inkoi.layout.tight';

/**
 * Fenêtre de moins de 1 100 px (ADR 0019 §2) : entre la barre latérale et le panneau de droite,
 * ouvert par défaut, la page n'aurait plus que 500 px. La zone de droite se replie alors d'elle-même
 * (au lancement et quand la fenêtre rétrécit), et se rouvre quand la place revient, sauf si on l'a
 * ouverte ou repliée à la main entre-temps : ce choix-là est gardé. `tight` est la requête
 * `(max-width: 1099px)` ; sur un écran étroit (`narrow`, tiroirs), la zone de droite se replie
 * même seule. Renvoie l'arrêt du suivi.
 */
export function keepRoomForPage(
  tight: Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'>,
  narrow: () => boolean = () => false,
): () => void {
  // Changement fait ici, à ne pas prendre pour un geste de l'utilisateur.
  let own = false;
  const byUs = (change: () => void) => {
    own = true;
    change();
    own = false;
  };
  const apply = () => {
    const { docking, collapse, toggleZone } = useLayout.getState();
    if (tight.matches) {
      if (!zoneVisible(docking, 'right')) return;
      if (!zoneVisible(docking, 'left') && !narrow()) return;
      byUs(() => collapse('right'));
      localStorage.setItem(TIGHT_KEY, '1');
    } else if (localStorage.getItem(TIGHT_KEY)) {
      localStorage.removeItem(TIGHT_KEY);
      if (docking.collapsed.includes('right')) byUs(() => toggleZone('right'));
    }
  };
  const folded = (docking: Docking<PanelId>) => docking.collapsed.includes('right');
  const stop = useLayout.subscribe((state, previous) => {
    if (!own && folded(state.docking) !== folded(previous.docking))
      localStorage.removeItem(TIGHT_KEY);
  });
  apply();
  tight.addEventListener('change', apply);
  return () => {
    stop();
    tight.removeEventListener('change', apply);
  };
}
