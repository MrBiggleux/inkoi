import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { LookFamily } from './model';

/**
 * Familles repliées de la galerie de styles, gardées dans le stockage local comme les sections de
 * l'onglet Infos (confort propre à cet appareil). Toutes sont dépliées d'origine : la galerie se
 * montre entière, et l'on replie celles dont on ne se sert pas pour atteindre plus vite les
 * réglages qui suivent.
 */
export const useGalleryFamilies = create<{
  closed: Partial<Record<LookFamily, boolean>>;
  toggle: (family: LookFamily) => void;
}>()(
  persist(
    (set) => ({
      closed: {},
      toggle: (family) => set((s) => ({ closed: { ...s.closed, [family]: !s.closed[family] } })),
    }),
    { name: 'inkoi.styleFamilies', version: 1 },
  ),
);
