import type { Editor } from '@tiptap/core';
import { create } from 'zustand';
import { AI_PROVIDER_KEY, type AiConfig } from '@/lib/ai';
import { backend } from '@/lib/backend';

/** Attentes avant chaque nouvelle lecture du réglage. */
const LOAD_RETRIES = [500, 1500, 4000];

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
    // Une lecture qui échoue (moteur encore occupé au démarrage) ne vaut pas « désactivée » :
    // elle est refaite, et le réglage connu jusque-là est gardé.
    for (let attempt = 0; ; attempt++) {
      try {
        const config = await backend.getSetting<AiConfig>(AI_PROVIDER_KEY);
        set({ config: config ?? null });
        return;
      } catch {
        if (attempt >= LOAD_RETRIES.length) return;
        await new Promise((resolve) => setTimeout(resolve, LOAD_RETRIES[attempt]));
      }
    }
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

/**
 * Invite « / IA » (#21) : ouverte au curseur par la commande du menu « / ». `pos` : position dans
 * le document où la réponse sera insérée ; `at` : coin de la fenêtre à l'écran ; `editor` : celui de la
 * commande, seul à l'afficher (une fiche peut s'ouvrir par-dessus un document).
 */
export const useAiPrompt = create<{
  editor: Editor | null;
  at: { left: number; top: number } | null;
  pos: number;
  open: (editor: Editor, pos: number, at: { left: number; top: number }) => void;
  close: () => void;
}>((set) => ({
  editor: null,
  at: null,
  pos: 0,
  open: (editor, pos, at) => set({ editor, pos, at }),
  close: () => set({ editor: null, at: null }),
}));
