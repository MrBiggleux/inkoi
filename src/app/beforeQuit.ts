import { freezesOver } from '@/features/editor/editorFreeze';
import { suspendAutoTranscription } from '@/features/voice/autoTranscribe';
import { drainRecordings } from '@/features/voice/recorder';
import { writesSettled } from '@/lib/backend/writesInFlight';
import { heldWritesSettled, startPendingSaves } from '@/lib/hooks';
import { useHome } from '@/store/home';
import { themeActionsSettled } from '@/store/theme';

/**
 * Avant de quitter (`src-tauri/src/quit.rs`, `backend.onBeforeQuit`) : tout ce qui attendait part
 * maintenant, et l'on attend que ce soit écrit.
 *
 * 1. Les saisies en cours (titre d'une ligne, cellule, dessin d'un diagramme), puis les
 *    enregistrements retardés : pages, documents, fiches, livres, thème, onglets
 *    (`startPendingSaves`). Chacun rend la promesse de son écriture, attendue ici, même s'il lit
 *    avant d'écrire (un livre relit son contenu).
 * 2. La taille d'un widget de l'accueil en fin de rafale.
 * 3. Le dernier morceau d'une note vocale en cours. Une transcription automatique s'arrête et
 *    reprendra au lancement suivant ; si son texte rejoignait sa page, il est attendu et enregistré.
 *    Et un changement de thème fait avant que ses réglages ne soient lus : rejoué une fois la
 *    lecture faite (`themeActionsSettled`), son écriture retardée part à son tour.
 * 4. Les enregistrements retenus par un gel (« Alléger les pages ») : ils repartent à sa fin ;
 *    et ceux qu'une base retient pendant un geste (image déplacée entre le contenu d'une fiche et
 *    sa couverture, `rowSync.ts`) : ils partent à la fin du geste, avec l'état le plus récent.
 * 5. Enfin, toute écriture locale encore en vol (`writesSettled`) : celles qu'un enregistrement
 *    a lancées sans les rendre.
 *
 * Une étape qui échoue n'empêche pas les suivantes, et l'attente des écritures a toujours lieu.
 * Le cœur quitte de toute façon au bout de quelques secondes (`quit::WAIT`).
 */
export async function prepareToQuit(): Promise<void> {
  const steps: (() => unknown)[] = [
    () => startPendingSaves().started,
    () => useHome.getState().flush(),
    () => drainRecordings(),
    async () => {
      if (await suspendAutoTranscription()) await startPendingSaves().started;
    },
    async () => {
      if (await themeActionsSettled()) await startPendingSaves().started;
    },
  ];
  const started = steps.map((step) => {
    try {
      return step();
    } catch (error) {
      return Promise.reject(error);
    }
  });
  try {
    await Promise.allSettled(started);
    await freezesOver();
    await heldWritesSettled();
  } finally {
    await writesSettled();
  }
}
