import { create } from 'zustand';
import type { PageCover } from '@/lib/types';

/**
 * Couverture choisie hors de la page (panneau Apparence, #315) : la vue de la page, qui tient la
 * page ouverte, l'applique (elle suit `nonce`). `null` : couverture retirée.
 */
export const useCoverRequest = create<{
  nonce: number;
  pageId: string | null;
  cover: PageCover | null;
  request: (pageId: string, cover: PageCover | null) => void;
}>((set, get) => ({
  nonce: 0,
  pageId: null,
  cover: null,
  request: (pageId, cover) => set({ pageId, cover, nonce: get().nonce + 1 }),
}));
