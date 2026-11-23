import { create } from 'zustand';

/** Fenêtre des espaces ouverte (E1.4) : choisir, créer ou gérer. */
export type SpaceDialog = 'switch' | 'create' | 'manage';

export const useSpaceDialog = create<{
  dialog: SpaceDialog | null;
  /** Création depuis « Déplacer vers un espace › Nouvel espace… » : la page à y ranger. */
  movePageId: string | null;
}>(() => ({ dialog: null, movePageId: null }));

export const openSpaceDialog = (dialog: SpaceDialog, options: { movePageId?: string } = {}) =>
  useSpaceDialog.setState({ dialog, movePageId: options.movePageId ?? null });
export const closeSpaceDialog = () => useSpaceDialog.setState({ dialog: null, movePageId: null });
