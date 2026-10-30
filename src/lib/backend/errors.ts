/**
 * Erreurs du moteur, miroir de `src-tauri/src/error.rs` : un code stable, le sujet concerné
 * et un détail technique éventuel. Le texte lisible est construit ici, en français tant que
 * l'i18n n'est pas en place (épique F3) ; il passera alors par les fichiers de langue.
 */
export type ErrorCode =
  /* Pages et base */
  | 'pageNotFound'
  | 'invalidParent'
  | 'database'
  | 'databaseUnavailable'
  | 'invalidData'
  | 'settingNotAllowed'
  /* Fichiers */
  | 'pathNotAllowed'
  | 'invalidAttachment'
  | 'io'
  | 'invalidInput'
  /* IA */
  | 'aiNotConfigured'
  | 'aiConfigInvalid'
  | 'aiApi'
  | 'aiRefused'
  | 'aiKeyRejected'
  | 'aiKeyMissing'
  | 'aiBusy'
  | 'aiContextExceeded'
  | 'aiModelMissing'
  | 'aiServerUnreachable'
  | 'copilotMissing'
  | 'copilotLogin'
  | 'commandFailed'
  /* Connecteurs */
  | 'connectorNotFound'
  | 'connectorDisabled'
  | 'connectorActionNotFound'
  | 'connectorFailed'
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
  | 'wrongPassphrase'
  | 'notAVault'
  | 'unsupportedVault'
  | 'vaultExists'
  | 'vaultCorrupt'
  /* Archive « toutes mes données » */
  | 'notAnArchive'
  | 'unsupportedArchive'
  | 'notANotionExport'
  /* Secrets */
  | 'keyringUnavailable'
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
    super(describeError({ code, subject, detail }));
    this.name = 'BackendError';
  }
}

export const isEngineError = (error: unknown): error is EngineError =>
  typeof error === 'object' && error !== null && typeof (error as EngineError).code === 'string';

const MESSAGES: Record<ErrorCode, (subject: string) => string> = {
  pageNotFound: () => 'Page introuvable',
  invalidParent: () =>
    'Une page ne peut pas être placée dans elle-même ou dans une de ses sous-pages',
  database: () => 'Erreur de la base de données',
  databaseUnavailable: () => "Base de données indisponible : relancez l'application",
  invalidData: () => 'Données illisibles',
  settingNotAllowed: (s) => `Réglage non accessible depuis l'interface : ${s}`,
  pathNotAllowed: () => 'Emplacement non autorisé : choisissez-le dans la boîte de dialogue',
  invalidAttachment: () => 'Pièce jointe introuvable',
  io: () => 'Lecture ou écriture du fichier impossible',
  invalidInput: () => 'Paramètres invalides',
  aiNotConfigured: () => "Aucun fournisseur d'IA configuré",
  aiConfigInvalid: () => "Configuration de l'IA invalide",
  aiApi: (s) => `Erreur du service d'IA (${s})`,
  aiRefused: () => 'Le modèle a refusé la demande',
  aiKeyRejected: (s) => `Clé refusée par ${s} : vérifiez-la dans les réglages`,
  aiKeyMissing: (s) => `Aucune clé enregistrée pour ${s}`,
  aiBusy: (s) => `${s} est saturé ou la limite de débit est atteinte : réessayez dans un instant`,
  aiContextExceeded: (s) =>
    `Texte trop long pour le modèle ${s} : choisissez un passage plus court`,
  aiModelMissing: (s) =>
    s ? `Modèle « ${s} » introuvable sur le serveur` : 'Aucun modèle choisi pour le serveur',
  aiServerUnreachable: (s) => `Serveur injoignable (${s}) : est-il démarré ?`,
  copilotMissing: () => 'GitHub Copilot CLI est introuvable : installez-la, puis réessayez',
  copilotLogin: () => 'Connexion de GitHub Copilot CLI impossible',
  commandFailed: () => 'Le programme externe a échoué',
  connectorNotFound: (s) => `Connecteur inconnu : ${s}`,
  connectorDisabled: (s) => `Le connecteur « ${s} » n'est pas activé`,
  connectorActionNotFound: (s) => `Action inconnue : ${s}`,
  connectorFailed: () => 'Échec du connecteur',
  invalidUrl: (s) => `Adresse invalide : ${s}`,
  urlNotPublic: () => 'Adresse locale ou privée : aucun aperçu pour ce lien',
  httpStatus: (s) => `La page a répondu ${s}`,
  network: (s) => (s ? `Erreur réseau (${s})` : 'Erreur réseau'),
  timeout: (s) => (s ? `Délai dépassé (${s})` : 'Délai dépassé'),
  syncNotConfigured: () => 'Synchronisation non configurée',
  syncLocked: () => 'Coffre verrouillé : saisissez la phrase secrète',
  syncFolderMissing: () => 'Dossier de synchronisation introuvable (lecteur réseau déconnecté ?)',
  syncPassphraseChanged: () => 'La phrase secrète du coffre a changé : déverrouillez-le à nouveau',
  wrongPassphrase: () => 'Phrase secrète incorrecte',
  notAVault: () => 'Ce dossier ne contient pas de coffre Notylus valide',
  unsupportedVault: () => 'Ce coffre a été créé par une version plus récente de Notylus',
  vaultExists: () => 'Un coffre existe déjà dans ce dossier',
  vaultCorrupt: () => 'Fichier du coffre illisible (incomplet ou modifié)',
  notAnArchive: () => "Ce fichier n'est pas une archive Notylus",
  unsupportedArchive: () =>
    'Archive créée par une version plus récente de Notylus : mettez l’application à jour',
  notANotionExport: () =>
    'Ce fichier n’est pas un export Notion : dans Notion, choisissez « Exporter », format « Markdown & CSV »',
  keyringUnavailable: () =>
    'Trousseau du système indisponible : la clé n’a pas été enregistrée (déverrouillez-le, ou installez GNOME Keyring ou KWallet sous Linux)',
  interrupted: () => 'Boîte de dialogue interrompue',
  cancelled: () => 'Opération annulée : rien n’a été écrit',
  internal: () => 'Erreur interne',
  unavailableInBrowser: () => "Fonction disponible seulement dans l'application",
};

/** Message lisible pour une erreur du moteur ou de JavaScript. */
export function describeError(error: unknown): string {
  if (isEngineError(error)) {
    const message =
      MESSAGES[error.code]?.(error.subject ?? '') ?? `Erreur inattendue (${error.code})`;
    return error.detail ? `${message} : ${error.detail}` : message;
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
