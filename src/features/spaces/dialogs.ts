import { create } from 'zustand';

/** Fenêtre des espaces ouverte (E1.4) : choisir, créer ou gérer. */
export type SpaceDialog = 'switch' | 'create' | 'manage';

export const useSpaceDialog = create<{ dialog: SpaceDialog | null }>(() => ({ dialog: null }));

export const openSpaceDialog = (dialog: SpaceDialog) => useSpaceDialog.setState({ dialog });
export const closeSpaceDialog = () => useSpaceDialog.setState({ dialog: null });
