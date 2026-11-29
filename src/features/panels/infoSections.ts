import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/** Sections de l'onglet Infos, chacune reprise d'un panneau du même nom. */
export type SectionId = 'outline' | 'backlinks' | 'tags' | 'versions';

/**
 * Sections dépliées de l'onglet Infos, gardées dans le stockage local comme la disposition des
 * panneaux (confort propre à cet appareil). Le sommaire et les rétroliens sont ouverts d'origine ;
 * les étiquettes et les versions, plus longues, attendent qu'on les ouvre.
 */
export const useInfoSections = create<{
  open: Record<SectionId, boolean>;
  toggle: (id: SectionId) => void;
}>()(
  persist(
    (set) => ({
      open: { outline: true, backlinks: true, tags: false, versions: false },
      toggle: (id) => set((s) => ({ open: { ...s.open, [id]: !s.open[id] } })),
    }),
    {
      name: 'inkoi.infoSections',
      version: 1,
      // Section ajoutée depuis l'enregistrement : elle garde son état d'origine.
      merge: (persisted, current) => ({
        ...current,
        open: { ...current.open, ...(persisted as { open?: Record<string, boolean> })?.open },
      }),
    },
  ),
);
