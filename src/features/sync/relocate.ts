// Déplacer ou copier le coffre (M2.5) : ce que permet la destination choisie, hors de tout
// composant (testé seul).
import type { DestinationInfo, RelocateMode } from '@/lib/sync';

/**
 * - `move` : copie contrôlée puis bascule, ou simple changement de dossier si la destination
 *   contient déjà ce coffre ;
 * - `copy` : copie contrôlée, le dossier de synchronisation ne change pas ;
 * - `change` : le coffre a bougé, l'appareil est relié au dossier où il se trouve.
 */
export type RelocateIntent = 'move' | 'copy' | 'change';

/** Ce que l'on peut faire du dossier choisi : l'action, ou le texte qui dit pourquoi aucune. */
export type Outcome =
  | { mode: RelocateMode; note: 'free' | 'sameVault' | 'sameVaultComplete' }
  | {
      mode: null;
      note: 'sameVaultCopy' | 'otherVault' | 'occupied' | 'current' | 'notYet';
      recheck?: true;
    };

/**
 * L'action que permet la destination. Le cœur revérifie tout au moment d'agir (identifiant du
 * coffre, texte de contrôle relu avec la clé, dossier libre) : ceci ne sert qu'à dire d'avance ce
 * qui va se passer.
 */
export function outcomeOf(intent: RelocateIntent, destination: DestinationInfo): Outcome {
  switch (destination.state) {
    case 'current':
      return { mode: null, note: 'current' };
    case 'other-vault':
      return { mode: null, note: 'otherVault' };
    case 'occupied':
      return { mode: null, note: 'occupied' };
    case 'same-vault':
      if (intent === 'copy') return { mode: null, note: 'sameVaultCopy' };
      // Le dossier courant se lit encore : la destination, peut-être plus ancienne, est d'abord
      // complétée depuis lui. Sinon l'appareil y est relié, et renvoie ce qu'elle n'a pas.
      return {
        mode: 'relink',
        note: destination.sourceAvailable ? 'sameVaultComplete' : 'sameVault',
      };
    case 'free':
      // Rien à copier depuis un dossier qui n'a plus le coffre : on attend qu'il arrive ici.
      if (intent === 'change' || !destination.sourceAvailable)
        return { mode: null, note: 'notYet', recheck: true };
      return { mode: intent === 'copy' ? 'copy' : 'move', note: 'free' };
  }
}
