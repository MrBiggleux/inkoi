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
      note:
        | 'sameVaultCopy'
        | 'otherVault'
        | 'otherVaultJoin'
        | 'occupied'
        | 'current'
        | 'notYet'
        | 'notHere';
      recheck?: true;
    };

/**
 * L'action que permet la destination. Le cœur revérifie tout au moment d'agir (identifiant du
 * coffre, texte de contrôle relu avec la clé, dossier libre) : ceci ne sert qu'à dire d'avance ce
 * qui va se passer.
 */
export function outcomeOf(
  intent: RelocateIntent,
  destination: DestinationInfo,
  unlocked = true,
): Outcome {
  // Changer de dossier ne transporte rien : le coffre doit déjà être là, ou y arriver (un outil de
  // synchronisation qui copie encore laisse un dossier « occupé », sans en-tête). S'il n'a pas
  // bougé, c'est « Déplacer le coffre » qu'il fallait, proposé seulement coffre ouvert.
  const absent: Outcome = {
    mode: null,
    note: intent === 'change' && destination.sourceAvailable && unlocked ? 'notHere' : 'notYet',
    recheck: true,
  };
  switch (destination.state) {
    case 'current':
      return { mode: null, note: 'current' };
    case 'other-vault':
      return { mode: null, note: intent === 'change' ? 'otherVaultJoin' : 'otherVault' };
    case 'occupied':
      return intent === 'change' ? absent : { mode: null, note: 'occupied' };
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
      if (intent === 'change' || !destination.sourceAvailable) return absent;
      return { mode: intent === 'copy' ? 'copy' : 'move', note: 'free' };
  }
}
