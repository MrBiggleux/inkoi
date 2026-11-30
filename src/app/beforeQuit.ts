import { flushPendingSaves } from '@/lib/hooks';
import { writesSettled } from '@/lib/backend/writesInFlight';
import { useHome } from '@/store/home';

/**
 * Avant de quitter (`src-tauri/src/quit.rs`, `backend.onBeforeQuit`) : tout ce qui attendait part
 * maintenant, puis on attend que ces écritures soient faites.
 *
 * - les saisies en cours (titre d'une ligne, cellule) et les enregistrements retardés des pages
 *   et des documents (`flushPendingSaves`) ;
 * - la taille d'un widget de l'accueil en fin de rafale (`useHome.flush`).
 *
 * Une écriture retardée ailleurs s'ajoute ici.
 */
export async function prepareToQuit(): Promise<void> {
  flushPendingSaves();
  useHome.getState().flush();
  await writesSettled();
}
