/**
 * Erreurs du moteur, miroir de `src-tauri/src/error.rs` : un code stable, le sujet concerné
 * et un détail technique éventuel. Le texte lisible, dans la langue de l'interface, est
 * construit par `describeError` (`src/i18n`, textes dans `locales/*\/errors.ts`) : ce module
 * reste sans dépendance, car les moteurs (`tauri.ts`, `demo.ts`) l'importent
 * (`scripts/check-bundle.mjs`).
 */
export type ErrorCode =
  /* Pages et base */
  | 'pageNotFound'
  | 'invalidParent'
  | 'database'
  | 'databaseUnavailable'
  | 'invalidData'
  | 'corruptContent'
  | 'readOnlyContent'
  | 'awaitingJournal'
  | 'notAwaitingJournal'
  | 'unknownKind'
  | 'invalidContent'
  | 'whiteboardOutOfBounds'
  | 'docUpdateIncomplete'
  | 'rowImageChanged'
  | 'rowImageLost'
  | 'imageNotAttachable'
  | 'coverNotShown'
  | 'pageExists'
  | 'settingNotAllowed'
  /* Compactage de la base (M2.1) */
  | 'databaseBusy'
  | 'diskSpace'
  | 'databaseDamaged'
  | 'compactedDamaged'
  | 'spaceNotFound'
  | 'spaceNotEmpty'
  | 'lastSpace'
  /* Versions des pages (V1.1, ADR 0018) */
  | 'versionNotFound'
  | 'versionCorrupt'
  | 'versionKindChanged'
  | 'versionSealed'
  /* Journal verrouillable (#111) */
  | 'journalLocked'
  | 'journalWrongPassphrase'
  | 'journalWrongRecovery'
  | 'journalAlreadyEnabled'
  | 'journalNotEnabled'
  | 'journalCorrupt'
  /* Fichiers */
  | 'pathNotAllowed'
  | 'invalidAttachment'
  | 'io'
  | 'invalidInput'
  /* IA */
  | 'aiNotConfigured'
  | 'aiToolUnknown'
  | 'aiToolNotConfirmed'
  | 'aiDisabled'
  | 'aiConfigInvalid'
  | 'aiApi'
  | 'aiRefused'
  | 'aiKeyRejected'
  | 'aiKeyMissing'
  | 'aiBusy'
  | 'aiContextExceeded'
  | 'aiModelMissing'
  | 'aiServerUnreachable'
  | 'aiBlocked'
  | 'copilotMissing'
  | 'copilotLogin'
  | 'commandFailed'
  /* Connecteurs */
  | 'connectorNotFound'
  | 'connectorDisabled'
  | 'connectorActionNotFound'
  | 'connectorFailed'
  | 'connectorNotConfigurable'
  | 'connectorNoSite'
  | 'connectorUnknownSite'
  | 'connectorSiteNotConfigured'
  | 'connectorDuplicateSite'
  | 'connectorInvalidReference'
  | 'connectorUnrecognizedUrl'
  | 'connectorShortLink'
  | 'connectorIssueNotFound'
  | 'connectorPageNotFound'
  | 'connectorAccountRequired'
  | 'connectorUnexpectedResponse'
  | 'connectorBlocked'
  | 'connectorTokenRejected'
  | 'connectorForbidden'
  | 'connectorResourceNotFound'
  | 'connectorRateLimited'
  | 'connectorApi'
  | 'connectorPullRequestNotFound'
  | 'connectorMissingScope'
  | 'connectorSsoRequired'
  | 'connectorTooLarge'
  | 'connectorOwnPullRequest'
  | 'connectorDeviceCodeExpired'
  | 'connectorAuthorizationDenied'
  | 'connectorDeviceFlowDisabled'
  /* Liens et réseau */
  | 'invalidUrl'
  | 'urlNotPublic'
  | 'httpStatus'
  | 'network'
  | 'timeout'
  /* Synchronisation */
  | 'syncNotConfigured'
  | 'syncLocked'
  | 'syncFolderMissing'
  | 'syncPassphraseChanged'
  | 'syncVaultNotFound'
  | 'wrongPassphrase'
  | 'notAVault'
  | 'unsupportedVault'
  | 'vaultExists'
  | 'vaultCorrupt'
  /* Déplacer ou copier le coffre (M2.5) */
  | 'syncBusy'
  | 'vaultDifferent'
  | 'syncDestinationNotEmpty'
  | 'syncSameFolder'
  | 'vaultCopyMismatch'
  | 'syncFolderAhead'
  | 'syncNotDownloaded'
  | 'syncFolderNotDownloaded'
  | 'vaultSymlink'
  | 'syncOldFolderMissing'
  /* Mises à jour */
  | 'updateFailed'
  | 'updateChecksum'
  | 'updateSignature'
  /* Archive « toutes mes données » */
  | 'notAnArchive'
  | 'unsupportedArchive'
  | 'notANotionExport'
  | 'notACraftExport'
  | 'notAGoodnotesBackup'
  | 'goodnotesUnreadable'
  | 'goodnotesImportRunning'
  | 'noNotesToImport'
  | 'transcribeModelMissing'
  | 'transcribeModelCorrupt'
  | 'transcribeFailed'
  | 'aiTranscribeUnsupported'
  | 'audioTooLarge'
  | 'commandBlocksDisabled'
  | 'webImportDisabled'
  | 'noWebRecipe'
  | 'notAnImage'
  | 'downloadTooLarge'
  | 'commandNoFolder'
  /* Secrets */
  | 'keyringUnavailable'
  | 'keyringStaleItem'
  /* Manuscrit Word (L1.11) */
  | 'notADocx'
  /* Livres (L1.5) */
  | 'bookCompose'
  | 'bookFiguresChanged'
  /* Génériques */
  | 'interrupted'
  | 'cancelled'
  | 'internal'
  /** Fonction réservée à l'application (version navigateur). Propre à l'interface. */
  | 'unavailableInBrowser';

/** Erreur structurée, telle que la commande Tauri la rejette : `{ code, subject?, detail? }`. */
export interface EngineError {
  code: ErrorCode;
  subject?: string;
  detail?: string;
}

/**
 * Même forme, levée par le moteur du navigateur. Hérite d'`Error` pour garder la pile d'appels.
 *
 * Astuce React : une promesse rejetée dans un gestionnaire d'évènement n'atteint aucun
 * « error boundary » ; c'est au composant d'attraper l'erreur et de l'afficher avec
 * `describeError`, comme un `catchError` RxJS côté Angular.
 */
export class BackendError extends Error implements EngineError {
  constructor(
    readonly code: ErrorCode,
    readonly subject?: string,
    readonly detail?: string,
  ) {
    // Message technique (journaux, tests) ; l'interface affiche `describeError(erreur)`.
    super([code, subject, detail].filter(Boolean).join(' : '));
    this.name = 'BackendError';
  }
}

export const isEngineError = (error: unknown): error is EngineError =>
  typeof error === 'object' && error !== null && typeof (error as EngineError).code === 'string';
