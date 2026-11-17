import { create } from 'zustand';
import type { HelpTopicId } from '@/help/types';
import { useOnboarding } from './onboarding';

interface HelpState {
  open: boolean;
  /** Ouverte au moins une fois : la fenêtre (chargée à la demande) reste ensuite montée. */
  mounted: boolean;
  /** Sujet affiché (gardé d'une ouverture à l'autre). */
  topic: HelpTopicId;
  /** Ouverte d'elle-même après une mise à jour, sur les notes de version. */
  whatsNew: boolean;
  /** Ouvre l'aide, sur un sujet donné ou sur le dernier consulté. */
  show: (topic?: HelpTopicId) => void;
  showWhatsNew: () => void;
  setTopic: (topic: HelpTopicId) => void;
  /**
   * Ferme l'aide. Après les nouveautés (Échap et croix compris), la version est notée comme
   * vue ; `dontShowAgain` : plus de nouveautés aux mises à jour suivantes.
   */
  close: (dontShowAgain?: boolean) => void;
}

/** Aide intégrée (#74) : ouverte par F1, la barre de titre, la palette, les réglages ou au démarrage. */
export const useHelp = create<HelpState>((set, get) => ({
  open: false,
  mounted: false,
  topic: 'start',
  whatsNew: false,
  show: (topic) => set((s) => ({ open: true, mounted: true, topic: topic ?? s.topic })),
  showWhatsNew: () => set({ open: true, mounted: true, topic: 'releases', whatsNew: true }),
  setTopic: (topic) => set({ topic }),
  close(dontShowAgain = false) {
    if (!get().open) return;
    if (get().whatsNew) useOnboarding.getState().markSeen(dontShowAgain);
    set({ open: false, whatsNew: false });
  },
}));

/** Au démarrage : les nouveautés après une mise à jour. */
export async function greetAfterUpdate() {
  if (await useOnboarding.getState().greet()) useHelp.getState().showWhatsNew();
}
