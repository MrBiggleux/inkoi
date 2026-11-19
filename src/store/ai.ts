import { create } from 'zustand';
import { AI_PROVIDER_KEY, type AiConfig } from '@/lib/ai';
import { backend } from '@/lib/backend';

interface AiStore {
  /** `undefined` : pas encore lu ; `null` : IA désactivée (par défaut). */
  config: AiConfig | null | undefined;
  /** Relit le réglage (au premier besoin, et après un changement dans les réglages). */
  load: () => Promise<void>;
}

/**
 * Réglage de l'IA vu par l'interface (sans clé : `hasKey`). Tant qu'aucun fournisseur n'est
 * choisi, rien de l'IA n'est affiché dans les pages.
 */
export const useAi = create<AiStore>((set) => ({
  config: undefined,
  async load() {
    const config = await backend.getSetting<AiConfig>(AI_PROVIDER_KEY).catch(() => null);
    set({ config: config ?? null });
  },
}));

/**
 * Vrai quand un fournisseur est choisi. Astuce React : le sélecteur renvoie un booléen, les
 * composants ne se redessinent que lorsqu'il change (pas à chaque modification du réglage).
 */
export const useAiEnabled = () => useAi((s) => !!s.config);

/**
 * Ouverture du menu IA depuis la poignée d'un bloc (#104) : le bloc est sélectionné, puis le menu
 * de la barre de sélection s'ouvre (il suit `nonce`).
 */
export const useAiMenu = create<{ nonce: number; open: () => void }>((set, get) => ({
  nonce: 0,
  open: () => set({ nonce: get().nonce + 1 }),
}));
