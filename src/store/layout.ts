import {
  locate,
  zoneOf as zoneOfPanel,
  zoneVisible,
  type DockGroup,
  type Docking,
  type Zone,
} from '@/bestiaire/docking';
import { createLayoutStore } from '@/bestiaire/dockLayout';

/**
 * Panneaux d'Inkoi (#82, ADR 0013), dans l'ordre du menu Panneaux. Nouveau panneau : l'ajouter
 * ici, à sa place d'origine dans `DEFAULT_DOCKING`, puis dans le registre (`app/panels.tsx`).
 */
export const PANEL_IDS = [
  'pages',
  'tasks',
  'journal',
  'tags',
  'outline',
  'index',
  'backlinks',
  'versions',
  'appearance',
  'insert',
  'format',
  'assistant',
] as const;
export type PanelId = (typeof PANEL_IDS)[number];

const group = (id: string, panels: PanelId[]): DockGroup<PanelId> => ({
  id,
  panels,
  active: panels[0],
  weight: 1,
});

/**
 * Disposition d'origine, volontairement simple (ADR 0013, DESIGN §1) : la barre latérale à
 * gauche (Pages, Tâches, Journal), rien à droite. Le Sommaire, les Rétroliens et l'Apparence (#89) y attendent, zone
 * repliée, d'être ouverts par le menu Panneaux.
 */
export const DEFAULT_DOCKING: Docking<PanelId> = {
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
  // Assistant (#7) : fermé tant qu'on ne l'ouvre pas (menu Panneaux, palette), IA ou non.
  // Versions (V1.3) : ouvert par le menu de la page, la palette ou le menu Panneaux.
  hidden: ['assistant', 'insert', 'format', 'index', 'versions'],
  collapsed: ['right'],
};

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
});

/**
 * Première disposition d'après le thème des versions d'avant les panneaux : barre latérale à
 * droite (Pages et Tâches passent dans la zone de droite) et sa largeur. Une seule fois : une
 * disposition déjà enregistrée n'est jamais remplacée.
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
        left: [],
        right: [
          group('right', ['pages', 'tasks', 'journal']),
          group('right-2', [
            'tags',
            'outline',
            'backlinks',
            'versions',
            'appearance',
            'insert',
            'format',
            'assistant',
          ]),
        ],
      },
      hidden: [
        'outline',
        'backlinks',
        'versions',
        'tags',
        'appearance',
        'insert',
        'format',
        'assistant',
      ],
      collapsed: [],
    },
    { right: width },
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
