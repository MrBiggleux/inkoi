// Repris de Loginu `src/store/layout.ts` (d1cbe0a) ; écarts : fabrique générique
// (`createLayoutStore`, panneaux et disposition fournis par l'application, ADR 0001), sans le
// partage du panneau Détail ni la reprise des anciennes versions de Loginu ; `toggleZone`
// (bouton de la barre latérale), `seeded` (première disposition, voir l'application) et `upgrade`
// (reprise par l'application d'une disposition enregistrée par une de ses versions précédentes).
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { persist, type PersistOptions } from 'zustand/middleware';
import {
  closeGroup,
  hideGroup,
  hidePanel,
  movePanel,
  normalizeDocking,
  openPanels,
  resizeGroups,
  setCollapsed,
  showPanel,
  togglePanel,
  zoneVisible,
  type DockTarget,
  type Docking,
  type Zone,
} from './docking';

export interface LayoutState<P extends string = string> {
  /** Largeur (gauche, droite) ou hauteur (zones du bas) de chaque zone, en pixels. */
  sizes: Record<Zone, number>;
  /** Panneaux dans les zones, onglets affichés, panneaux fermés, zones repliées. */
  docking: Docking<P>;
  /**
   * Mode focus : la page seule, sans panneaux. Non enregistré : chaque démarrage le quitte.
   */
  focus: boolean;
  /** Une disposition a déjà été enregistrée (sinon l'application peut en préparer une). */
  seeded: boolean;

  setFocus: (focus: boolean) => void;
  /** Affiche un panneau (rouvert, zone dépliée, onglet au premier plan). */
  show: (panel: P) => void;
  hide: (panel: P) => void;
  /** Raccourci : affiche le panneau, ou ferme son groupe s'il est à l'écran. */
  toggle: (panel: P) => void;
  /** Bouton de fermeture d'un groupe : replie la zone s'il y est seul, sinon le ferme. */
  closeGroup: (zone: Zone, group: string) => void;
  /** Ferme les panneaux d'un groupe d'onglets. */
  hideGroup: (group: string) => void;
  /** Ancre un panneau : dans une zone, dans un groupe, ou dans un nouveau groupe à côté. */
  move: (panel: P, target: DockTarget) => void;
  /** Parts des groupes d'une zone (poignée entre deux groupes). */
  resizeGroups: (weights: Record<string, number>) => void;
  collapse: (zone: Zone) => void;
  /** Replie la zone si elle est visible, sinon la déplie (si elle a des panneaux ouverts). */
  toggleZone: (zone: Zone) => void;
  /** Taille d'une zone, entre sa taille minimale et `max` (place que la page peut céder). */
  resize: (zone: Zone, size: number, max?: number) => void;
  /** Remplace la disposition (première disposition préparée par l'application). */
  seed: (docking: Docking<P>, sizes?: Partial<Record<Zone, number>>) => void;
  /** Disposition d'origine : panneaux à leur place, tailles initiales. */
  resetLayout: () => void;
}

export interface LayoutOptions<P extends string> {
  /** Clé du stockage local. */
  name: string;
  panels: readonly P[];
  defaults: Docking<P>;
  sizes: Record<Zone, number>;
  minSizes: Record<Zone, number>;
  /**
   * Reprise d'une disposition enregistrée par une version précédente de l'application, telle
   * qu'elle a été lue (non vérifiée), avant d'être complétée par `normalizeDocking` : l'application
   * y range elle-même les panneaux qu'elle a ajoutés ou déplacés depuis.
   */
  upgrade?: (saved: unknown) => unknown;
}

type Persisted<P extends string> = Pick<LayoutState<P>, 'sizes' | 'docking' | 'seeded'>;

/** Store de disposition, avec l'API `persist` de zustand (relecture, tests). */
export type LayoutStore<P extends string = string> = UseBoundStore<
  StoreApi<LayoutState<P>> & {
    persist: {
      rehydrate: () => Promise<void> | void;
      getOptions: () => Partial<PersistOptions<LayoutState<P>, Persisted<P>>>;
    };
  }
>;

/** Parts limites d'un groupe quand on répartit la place entre deux groupes voisins. */
export const GROUP_RATIO_LIMITS: [number, number] = [0.15, 0.85];

/**
 * Disposition des panneaux d'une application (persistée dans le stockage local). Astuce
 * React/zustand : `partialize` choisit ce qui est enregistré ; le mode focus, transitoire, ne
 * l'est pas.
 */
export function createLayoutStore<P extends string>(options: LayoutOptions<P>): LayoutStore<P> {
  const { defaults, panels } = options;
  return create<LayoutState<P>>()(
    persist(
      (set) => {
        const dock = (f: (d: Docking<P>) => Docking<P>) =>
          set((s) => ({ docking: f(s.docking), seeded: true }));
        return {
          sizes: options.sizes,
          docking: defaults,
          focus: false,
          seeded: false,

          setFocus: (focus) => set({ focus }),
          show: (panel) => dock((d) => showPanel(d, panel)),
          hide: (panel) => dock((d) => hidePanel(d, panel)),
          toggle: (panel) => dock((d) => togglePanel(d, panel)),
          closeGroup: (zone, group) => dock((d) => closeGroup(d, zone, group)),
          hideGroup: (group) => dock((d) => hideGroup(d, group)),
          move: (panel, target) => dock((d) => movePanel(d, panel, target)),
          resizeGroups: (weights) => dock((d) => resizeGroups(d, weights)),
          collapse: (zone) => dock((d) => setCollapsed(d, zone, true)),
          toggleZone: (zone) =>
            dock((d) =>
              zoneVisible(d, zone)
                ? setCollapsed(d, zone, true)
                : openPanels(d, zone).length > 0
                  ? setCollapsed(d, zone, false)
                  : d,
            ),

          resize(zone, size, max = Infinity) {
            const min = options.minSizes[zone];
            const clamped = Math.max(min, Math.min(Math.max(min, max), size));
            set((s) => ({ sizes: { ...s.sizes, [zone]: Math.round(clamped) }, seeded: true }));
          },

          seed: (docking, sizes) =>
            set((s) => ({ docking, sizes: { ...s.sizes, ...sizes }, seeded: true })),

          resetLayout: () => set({ sizes: options.sizes, docking: defaults, seeded: true }),
        };
      },
      {
        name: options.name,
        version: 1,
        partialize: (s) => ({ sizes: s.sizes, docking: s.docking, seeded: s.seeded }),
        // Disposition enregistrée, complétée (panneaux ajoutés depuis, tailles manquantes).
        merge: (persisted, current) => {
          const saved = persisted as Partial<LayoutState<P>> | undefined;
          return {
            ...current,
            sizes: { ...options.sizes, ...saved?.sizes },
            docking: normalizeDocking(
              saved?.docking && options.upgrade ? options.upgrade(saved.docking) : saved?.docking,
              defaults,
              panels,
            ),
            seeded: saved?.seeded === true,
          };
        },
      },
    ),
  );
}
