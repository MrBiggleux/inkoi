import { create } from 'zustand';
import { useLayout } from '@/store/layout';

/**
 * État d'interface des étiquettes : la page dont on saisit les étiquettes (une à la fois) et
 * les étiquettes choisies dans le panneau Étiquettes (pages qui les portent toutes).
 */
export const useTagUi = create<{
  editing: string | null;
  selected: string[];
  edit: (pageId: string | null) => void;
  select: (tags: string[]) => void;
}>((set) => ({
  editing: null,
  selected: [],
  edit: (editing) => set({ editing }),
  select: (selected) => set({ selected }),
}));

/** Montre les pages d'une étiquette : la choisit et ouvre le panneau Étiquettes. */
export function showTag(tag: string) {
  useTagUi.getState().select([tag]);
  useLayout.getState().show('tags');
}
