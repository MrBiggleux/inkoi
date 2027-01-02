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
  // Copie modifiable d'une page qui attend son journal (#649)
  'copyAwaitingPage',
  // Tableau blanc créé à côté d'une page, avec son contenu (ADR 0023 § 5) : une transaction.
  'createWhiteboardBeside',
  'saveDoc',
  'mergeDocUpdate',
  'lightenPage',
  'setRowContent',
  // Image déplacée entre le contenu d'une ligne et sa couverture : une transaction du cœur.
  'moveRowImage',
  'movePageImage',
  // Tableau blanc (ADR 0023) : objets écrits dans leurs régions.
  'writeWhiteboard',
  'updatePageMeta',
  'renameTag',
  // Corbeille
  'restoreFromTrash',
  'deleteFromTrash',
  'emptyTrash',
  // Réglages, pièces jointes, notes vocales
  'setSetting',
  // « Mes images » (#665) : une opération appliquée par le cœur.
  'decorLibraryChange',
  'saveAttachment',
  'recordingAppend',
  'recordingFinish',
  'setConnectorEnabled',
  'setConnectorConfig',
  'setBackgroundSettings',
  'recordingStart',
  'recordingDiscard',
  'recipesSavePhoto',
  'configureReminders',
  'mcpServerSet',
  'syncConfigure',
  // Journal verrouillé : ce qui change sa phrase de passe ou son état chiffré
  'journalEnable',
  'journalDisable',
  'journalChangePassphrase',
  // Outil de l'IA confirmé par l'utilisateur : il écrit dans les pages
  'aiToolRun',
  // Pièces jointes orphelines mises de côté, ou rendues : une sortie au milieu laisserait les
  // fichiers et leur trace en base en désaccord
  'setAttachmentsAside',
  'restoreAttachments',
] as const;

/**
 * Le reste du contrat, **pas** attendu avant de quitter : lectures, opérations longues ou
 * distantes (IA, synchronisation, imports, exports, transcription, connecteurs, réseau), actions
 * de l'interface (fenêtres, liens, notifications) et abonnements. Une commande ajoutée au contrat
 * doit être rangée ici ou dans `WRITES` : un test le vérifie.
 */
const NOT_AWAITED = [
  // Lectures
  'listPages',
  'getPage',
  'listSpaces',
  'backlinks',
  'linkSources',
  'rowLabels',
  'searchRows',
  'bookOutline',
  'writingStats',
  'searchPages',
  'dashboardRun',
  'listVersions',
  'getVersion',
  'versionsUsage',
  'getDocState',
  'awaitsJournal',
  'pageWeight',
  'lightenPlan',
  'getRowContent',
  'getRowContents',
  'getNotebookPages',
  'getWhiteboardRegions',
  'getPageMeta',
  'listPageMeta',
  'journalStatus',
  'listTrash',
  'getSetting',
  'recordingsPending',
  'transcribeModels',
  'attachmentUrl',
  'storageUsage',
  'attachmentInventory',
  'aiTools',
  'aiToolLog',
  'mcpServerInfo',
  'shellDir',
  'aiStatus',
  'aiCheck',
  'aiLocalModels',
  'aiCopilotStatus',
  'listConnectors',
  'getConnectorConfig',
  'githubRead',
  'githubOutbox',
  'listTasks',
  'backgroundSettings',
  'linkPreview',
  'secretsStatus',
  'syncStatus',
  'syncInspectFolder',
  'syncInspectDestination',
  'syncCheckFolder',
  'checkUpdate',
  // Opérations longues, distantes ou interrompues par la sortie de toute façon
  'bookFigures',
  'bookPreview',
  'bookExportPdf',
  'bookExportEpub',
  'bookCancel',
  'saveFile',
  'transcribeDownload',
  'transcribeRemove',
  'transcribeRun',
  'transcribeCancel',
  'dataExport',
  'dataImport',
  'dataImportNotion',
  'dataImportCraft',
  'dataImportMarkdown',
  'dataImportEvernote',
  'dataImportDocs',
  'dataImportKeep',
  'compactDatabase',
  'manuscriptOpen',
  'manuscriptImport',
  'manuscriptDiscard',
  'aiComplete',
  'aiCancel',
  'aiConverse',
  'aiToolLogClear',
  'aiTranscribe',
  'shellPickDir',
  'shellRun',
  'shellStop',
  'aiCopilotLogin',
  'aiCopilotLoginCancel',
  'invokeConnector',
  'githubWrite',
  'githubOutboxFlush',
  'githubOutboxResolve',
  'notionImport',
  'notionCancel',
  'craftImport',
  'craftCancel',
  // Sauvegarde Goodnotes (#559) : chaque carnet s'écrit en une transaction, un import
  // interrompu par la sortie garde ceux qui sont arrivés
  'goodnotesChoose',
  'goodnotesImport',
  'goodnotesCancel',
  'onenoteImport',
  'onenoteCancel',
  'recipesFetch',
  'recipeBookPdf',
  'syncChooseFolder',
  'syncConnect',
  'syncUnlock',
  'syncNow',
  'syncDisconnect',
  // Déplacer ou copier le coffre (M2.5) : copie longue, annulée et retirée par une sortie
  'syncChooseDestination',
  'syncRelocate',
  'syncRelocateCancel',
  'syncOldFolder',
  'downloadUpdate',
  'installUpdate',
  'journalUnlock',
  'journalUnlockRecovery',
  'journalLock',
  // Interface et abonnements
  'openAttachment',
  'onReminder',
  'quickNoteShow',
  'quickNoteHide',
  'quickNoteSaved',
  'onQuickNoteSaved',
  'onBeforeQuit',
  'openUrl',
  'notify',
] as const;

/** Classement complet, pour le test qui refuse une commande oubliée. */
export const QUIT_CLASSIFIED: { awaited: readonly string[]; notAwaited: readonly string[] } = {
  awaited: WRITES,
  notAwaited: NOT_AWAITED,
};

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

/** Nombre d'écritures suivies encore en vol (tests). */
export const writesInFlightCount = () => inFlight.size;

/**
 * Attend que les écritures en cours soient terminées, réussies ou non, y compris celles qui
 * partent pendant l'attente (une écriture qui en déclenche une autre).
 */
export async function writesSettled(): Promise<void> {
  while (inFlight.size) await Promise.allSettled([...inFlight]);
}
