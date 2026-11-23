import { create } from 'zustand';
import { backend } from '@/lib/backend';
import type { ManuscriptOutline } from '@/lib/types';

/** Manuscrit Word lu, en attente de validation du découpage (L1.11). */
export interface OpenManuscript {
  id: string;
  outline: ManuscriptOutline;
  /** Dossier où créer le livre. */
  parentId: string | null;
}

interface ManuscriptStore {
  current: OpenManuscript | null;
  /** Choisit et lit un manuscrit ; `false` si l'utilisateur annule. */
  open: (parentId?: string | null) => Promise<boolean>;
  /** Ferme la fenêtre ; le cœur oublie le manuscrit s'il n'a pas été importé. */
  close: (imported?: boolean) => void;
}

export const useManuscript = create<ManuscriptStore>((set, get) => ({
  current: null,
  async open(parentId = null) {
    const opened = await backend.manuscriptOpen();
    if (!opened) return false;
    set({ current: { ...opened, parentId } });
    return true;
  },
  close(imported = false) {
    const current = get().current;
    if (current && !imported) void backend.manuscriptDiscard(current.id);
    set({ current: null });
  },
}));
