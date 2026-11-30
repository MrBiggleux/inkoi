import type { Backend } from './index';

/**
 * Écritures locales en cours, pour quitter sans rien perdre (`src-tauri/src/quit.rs`,
 * `app/beforeQuit.ts`). Avant de quitter, l'interface envoie ce qui attendait (saisies,
 * enregistrements retardés), puis attend que **ces écritures-là** soient faites : celles qui
 * écrivent dans la base ou dans les réglages, et rendent la main vite.
 *
 * Ne sont pas attendues : les lectures, et les opérations longues ou distantes (IA,
 * synchronisation, imports, exports, transcription, GitHub, Jira…), qu'une sortie interrompt de
 * toute façon et que le cœur n'attendrait pas plus de quelques secondes (`quit::WAIT`).
 *
 * Sans dépendance : les moteurs sont chargés par `index.ts`, qui applique ce suivi.
 */
const WRITES = [
  // Pages, espaces, versions, contenus
  'createPage',
  'updatePage',
  'updatePageFields',
  'movePage',
  'movePageToSpace',
  'movePages',
  'deletePage',
  'createSpace',
  'updateSpace',
  'reorderSpaces',
  'deleteSpace',
  'createVersion',
  'labelVersion',
  'deleteVersion',
  'restoreVersion',
  'restoreVersionAsCopy',
  'saveDoc',
  'mergeDocUpdate',
  'lightenPage',
  'setRowContent',
  // Image déplacée entre le contenu d'une ligne et sa couverture : une transaction du cœur.
  'moveRowImage',
  'updatePageMeta',
  'renameTag',
  // Corbeille
  'restoreFromTrash',
  'deleteFromTrash',
  'emptyTrash',
  // Réglages, pièces jointes, notes vocales
  'setSetting',
  'saveAttachment',
  'recordingAppend',
  'recordingFinish',
  'setConnectorEnabled',
  'setConnectorConfig',
  'setBackgroundSettings',
] as const;

/** Commandes suivies, pour un test : une commande renommée sortirait du suivi sans bruit. */
export const QUIT_WRITES: readonly string[] = WRITES;

/** Écritures parties et pas encore terminées. */
const inFlight = new Set<Promise<unknown>>();

type AnyCall = (...args: unknown[]) => Promise<unknown>;

export function trackWrites(engine: Backend): Backend {
  const tracked: Record<string, AnyCall> = {};
  for (const name of WRITES) {
    tracked[name] = (...args) => {
      // La commande du moteur est prise à chaque appel (voir `readAfterWrite.ts`).
      const pending = (engine as unknown as Record<string, AnyCall>)[name](...args);
      inFlight.add(pending);
      const done = () => inFlight.delete(pending);
      pending.then(done, done);
      return pending;
    };
  }
  return { ...engine, ...tracked } as Backend;
}

/**
 * Attend que les écritures en cours soient terminées, réussies ou non, y compris celles qui
 * partent pendant l'attente (une écriture qui en déclenche une autre).
 */
export async function writesSettled(): Promise<void> {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}
