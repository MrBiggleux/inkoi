import { create } from 'zustand';

/**
 * Historique des versions (V1.3, ADR 0018 §5) : version ouverte en aperçu et signal de relecture
 * de la liste. Les versions elles-mêmes restent dans le cœur ; le panneau les relit à la demande.
 */
interface VersionsState {
  /** Version affichée à la place de la page, en lecture seule. */
  preview: { pageId: string; versionId: string } | null;
  /** Augmente après une création, un nom ou une suppression : la liste ouverte est relue. */
  nonce: number;
  openPreview: (pageId: string, versionId: string) => void;
  closePreview: () => void;
  changed: () => void;
}

export const useVersions = create<VersionsState>()((set) => ({
  preview: null,
  nonce: 0,
  openPreview: (pageId, versionId) => set({ preview: { pageId, versionId } }),
  closePreview: () => set({ preview: null }),
  changed: () => set((s) => ({ nonce: s.nonce + 1 })),
}));
