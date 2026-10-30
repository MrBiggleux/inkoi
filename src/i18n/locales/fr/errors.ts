import type { ErrorCode } from '@/lib/backend/errors';

/**
 * Erreurs du moteur (`src-tauri/src/error.rs`), une par code : `{subject}` est l'objet concerné
 * (page, fournisseur, adresse…). Le type exige un texte pour chaque `ErrorCode`.
 */
export const errors = {
  pageNotFound: 'Page introuvable',
  invalidParent: 'Une page ne peut pas être placée dans elle-même ou dans une de ses sous-pages',
  database: 'Erreur de la base de données',
  databaseUnavailable: "Base de données indisponible : relancez l'application",
  invalidData: 'Données illisibles',
  settingNotAllowed: "Réglage non accessible depuis l'interface : {subject}",
  pathNotAllowed: 'Emplacement non autorisé : choisissez-le dans la boîte de dialogue',
  invalidAttachment: 'Pièce jointe introuvable',
  io: 'Lecture ou écriture du fichier impossible',
  invalidInput: 'Paramètres invalides',
  aiNotConfigured: "Aucun fournisseur d'IA configuré",
  aiConfigInvalid: "Configuration de l'IA invalide",
  aiApi: "Erreur du service d'IA ({subject})",
  aiRefused: 'Le modèle a refusé la demande',
  aiKeyRejected: 'Clé refusée par {subject} : vérifiez-la dans les réglages',
  aiKeyMissing: 'Aucune clé enregistrée pour {subject}',
  aiBusy: '{subject} est saturé ou la limite de débit est atteinte : réessayez dans un instant',
  aiContextExceeded: 'Texte trop long pour le modèle {subject} : choisissez un passage plus court',
  aiModelMissing: 'Modèle « {subject} » introuvable sur le serveur',
  aiServerUnreachable: 'Serveur injoignable ({subject}) : est-il démarré ?',
  copilotMissing: 'GitHub Copilot CLI est introuvable : installez-la, puis réessayez',
  copilotLogin: 'Connexion de GitHub Copilot CLI impossible',
  commandFailed: 'Le programme externe a échoué',
  connectorNotFound: 'Connecteur inconnu : {subject}',
  connectorDisabled: "Le connecteur « {subject} » n'est pas activé",
  connectorActionNotFound: 'Action inconnue : {subject}',
  connectorFailed: 'Échec du connecteur',
  invalidUrl: 'Adresse invalide : {subject}',
  urlNotPublic: 'Adresse locale ou privée : aucun aperçu pour ce lien',
  httpStatus: 'La page a répondu {subject}',
  network: 'Erreur réseau ({subject})',
  timeout: 'Délai dépassé ({subject})',
  syncNotConfigured: 'Synchronisation non configurée',
  syncLocked: 'Coffre verrouillé : saisissez la phrase secrète',
  syncFolderMissing: 'Dossier de synchronisation introuvable (lecteur réseau déconnecté ?)',
  syncPassphraseChanged: 'La phrase secrète du coffre a changé : déverrouillez-le à nouveau',
  wrongPassphrase: 'Phrase secrète incorrecte',
  notAVault: 'Ce dossier ne contient pas de coffre Notylus valide',
  unsupportedVault: 'Ce coffre a été créé par une version plus récente de Notylus',
  vaultExists: 'Un coffre existe déjà dans ce dossier',
  vaultCorrupt: 'Fichier du coffre illisible (incomplet ou modifié)',
  notAnArchive: "Ce fichier n'est pas une archive Notylus",
  unsupportedArchive:
    'Archive créée par une version plus récente de Notylus : mettez l’application à jour',
  notANotionExport:
    'Ce fichier n’est pas un export Notion : dans Notion, choisissez « Exporter », format « Markdown & CSV »',
  keyringUnavailable:
    'Trousseau du système indisponible : la clé n’a pas été enregistrée (déverrouillez-le, ou installez GNOME Keyring ou KWallet sous Linux)',
  interrupted: 'Boîte de dialogue interrompue',
  cancelled: 'Opération annulée : rien n’a été écrit',
  internal: 'Erreur interne',
  unavailableInBrowser: "Fonction disponible seulement dans l'application",
  /* Hors codes du moteur. */
  unknown: 'Erreur inattendue ({subject})',
  withDetail: '{message} : {detail}',
} satisfies Record<ErrorCode | 'unknown' | 'withDetail', string>;

/** Variantes sans sujet, quand le moteur n'en donne pas (« Erreur réseau » tout court). */
export const errorsBare = {
  aiModelMissing: 'Aucun modèle choisi pour le serveur',
  network: 'Erreur réseau',
  timeout: 'Délai dépassé',
} satisfies Partial<Record<ErrorCode, string>>;
