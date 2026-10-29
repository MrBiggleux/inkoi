// Repris de Gitsune `ConfirmDialog` (`src/components/dialogs/SimpleDialogs.tsx`, 36e18ba) ;
// écart : appel par promesse (`await askConfirm(…)`), à la place de `window.confirm` ;
// fenêtre dans ConfirmHost.tsx.
import { create } from 'zustand';

export interface Confirmation {
  title: string;
  message?: string;
  /** Libellé du bouton qui confirme (verbe d'action : « Supprimer », « Effacer »…). */
  confirmLabel: string;
  cancelLabel?: string;
  /** Action destructrice : bouton rouge. */
  danger?: boolean;
}

interface Pending extends Confirmation {
  resolve: (ok: boolean) => void;
}

/** `shown` garde la dernière demande affichée pendant l'animation de fermeture. */
export const useConfirmations = create<{ pending: Pending | null; shown: Pending | null }>(() => ({
  pending: null,
  shown: null,
}));

/**
 * Demande une confirmation dans une fenêtre thémée, au clavier (Entrée confirme, Échap
 * annule), à la place de `window.confirm` (dessiné par le système, hors thème, bloquant).
 * Une seule à la fois : une nouvelle demande annule la précédente.
 */
export function askConfirm(confirmation: Confirmation): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirmations.getState().pending?.resolve(false);
    const pending = { ...confirmation, resolve };
    useConfirmations.setState({ pending, shown: pending });
  });
}

/** Réponse à la confirmation affichée (boutons de `ConfirmHost`). */
export function answer(ok: boolean) {
  const { pending } = useConfirmations.getState();
  if (!pending) return;
  useConfirmations.setState({ pending: null });
  pending.resolve(ok);
}
