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
  pageExists: 'Cette page existe déjà : elle est revenue entre-temps (synchronisation ou import)',
  corruptContent: 'Contenu de la page illisible, mis de côté sans être modifié',
  readOnlyContent:
    'Page créée ou modifiée par une version plus récente d’Inkoi : mettez Inkoi à jour pour la modifier',
  awaitingJournal:
    'Page reçue d’un autre appareil avant ses dernières modifications : elle sera modifiable dès leur arrivée. Rien n’a été écrit',
  notAwaitingJournal:
    'Cette page n’attend plus ses dernières modifications : elle est déjà modifiable. Rien n’a été copié',
  unknownKind: 'Type de page inconnu de cette version d’Inkoi',
  invalidContent: 'Contenu refusé : il ne correspond pas au type de la page',
  whiteboardOutOfBounds: 'Cet objet sortirait des limites du tableau : rien n’a été enregistré',
  docUpdateIncomplete:
    'Modification non enregistrée : il manque une écriture précédente de cette page. Rien n’est perdu, la modification reste à enregistrer',
  rowImageChanged: 'La couverture ou l’image a changé entre-temps : rien n’a été déplacé',
  rowImageLost: 'Ce déplacement aurait fait disparaître une image : rien n’a été modifié',
  imageNotAttachable:
    'Cette image intégrée ne peut pas sortir en pièce jointe (illisible, ou d’un format que tous les appareils n’affichent pas) : rien n’a été déplacé',
  coverNotShown:
    'Ce format d’image ne s’affiche pas en couverture d’une entrée du journal : rien n’a été déplacé',
  journalLocked: 'Le journal est verrouillé : déverrouillez-le pour lire ou modifier cette entrée',
  journalWrongPassphrase: 'Phrase secrète du journal incorrecte',
  journalWrongRecovery: 'Clé de secours incorrecte : vérifiez les 24 mots et leur ordre',
  journalAlreadyEnabled: 'Le verrouillage du journal est déjà activé',
  journalNotEnabled: 'Le verrouillage du journal n’est pas activé',
  journalCorrupt: 'Journal illisible : rien n’a été modifié',
  settingNotAllowed: "Réglage non accessible depuis l'interface : {subject}",
  databaseBusy:
    'La base est occupée par une synchronisation, un import ou un allègement : réessayez une fois l’opération finie. Rien n’a été modifié',
  diskSpace: 'Place libre insuffisante sur le disque : rien n’a été modifié',
  databaseDamaged:
    'Le contrôle d’intégrité de la base a relevé une anomalie : rien n’a été modifié. Exportez vos données (Réglages › Données) avant toute autre opération',
  compactedDamaged:
    'La base a été compactée, mais son contrôle a ensuite relevé une anomalie. Exportez vos données (Réglages › Données) avant toute autre opération',
  spaceNotFound: 'Espace introuvable',
  spaceNotEmpty: 'Cet espace contient encore des pages : déplacez-les ou supprimez-les d’abord',
  lastSpace: 'Le dernier espace ne peut pas être supprimé',
  versionNotFound: 'Version introuvable : elle a peut-être été supprimée',
  versionCorrupt: 'Version illisible : rien n’a été modifié',
  versionKindChanged: 'Cette page a changé de type depuis cette version : restaurez-la comme copie',
  versionSealed: 'Une version d’une entrée du journal ne se copie pas hors du journal',
  pathNotAllowed: 'Emplacement non autorisé : choisissez-le dans la boîte de dialogue',
  invalidAttachment: 'Pièce jointe introuvable',
  io: 'Lecture ou écriture du fichier impossible',
  invalidInput: 'Paramètres invalides',
  aiNotConfigured: "Aucun fournisseur d'IA configuré",
  aiToolUnknown: 'Outil inconnu ou connecteur désactivé : {subject}',
  aiToolNotConfirmed: 'Écriture bloquée, faute de votre confirmation : {subject}',
  aiDisabled: "Les aides IA sont désactivées sur ce poste par l'administrateur ({subject})",
  aiConfigInvalid: "Configuration de l'IA invalide",
  aiApi: "Erreur du service d'IA ({subject})",
  aiRefused: 'Le modèle a refusé la demande',
  aiKeyRejected: 'Clé refusée par {subject} : vérifiez-la dans les réglages',
  aiKeyMissing: 'Aucune clé enregistrée pour {subject}',
  aiBusy: '{subject} est saturé ou la limite de débit est atteinte : réessayez dans un instant',
  aiContextExceeded: 'Texte trop long pour le modèle {subject} : choisissez un passage plus court',
  aiModelMissing: 'Modèle « {subject} » introuvable sur le serveur',
  aiServerUnreachable: 'Serveur injoignable ({subject}) : est-il démarré ?',
  aiBlocked:
    'Adresse locale ou privée refusée pour un service en ligne ({subject}) : pour un serveur de votre réseau, choisissez « Modèle local » ou « Compatible OpenAI »',
  copilotMissing: 'GitHub Copilot CLI est introuvable : installez-la, puis réessayez',
  copilotLogin: 'Connexion de GitHub Copilot CLI impossible',
  commandFailed: 'Le programme externe a échoué',
  connectorNotFound: 'Connecteur inconnu : {subject}',
  connectorDisabled: "Le connecteur « {subject} » n'est pas activé",
  connectorActionNotFound: 'Action inconnue : {subject}',
  connectorFailed: 'Échec du connecteur',
  connectorNotConfigurable: "Le connecteur « {subject} » n'a pas de réglages",
  connectorNoSite:
    'Aucun site configuré pour ce connecteur ({subject}) : ajoutez-en un dans Réglages → Connecteurs',
  connectorUnknownSite: 'Site inconnu : {subject}',
  connectorSiteNotConfigured:
    "Le site {subject} n'est pas configuré : ajoutez-le dans Réglages → Connecteurs",
  connectorDuplicateSite: 'Deux sites ont le même identifiant : {subject}',
  connectorInvalidReference: '« {subject} » n’est ni une clé, ni un identifiant, ni une adresse',
  connectorUnrecognizedUrl: 'Cette adresse ne désigne ni un ticket ni une page : {subject}',
  connectorShortLink:
    'Les liens courts de Confluence (/x/…) ne sont pas reconnus : ouvrez la page et copiez son adresse complète',
  connectorIssueNotFound: 'Ticket {subject} introuvable ou invisible pour ce compte',
  connectorPageNotFound: 'Page {subject} introuvable ou invisible pour ce compte',
  connectorAccountRequired:
    'Cette action demande un compte : ajoutez vos identifiants au site ({subject})',
  connectorUnexpectedResponse: 'Réponse inattendue de {subject}',
  connectorBlocked:
    'Adresse locale ou privée refusée ({subject}) : pour un serveur de votre réseau, activez « Serveur du réseau local » dans les réglages du site',
  connectorTokenRejected:
    "{subject} refuse les identifiants : vérifiez l'adresse e-mail et le jeton d'API (Cloud) ou le jeton d'accès personnel (auto-hébergé)",
  connectorForbidden:
    'Accès refusé par {subject} ; après plusieurs échecs, Atlassian peut exiger une connexion dans le navigateur',
  connectorResourceNotFound: "Introuvable sur {subject} : vérifiez l'adresse du site",
  connectorRateLimited: '{subject} limite le nombre de requêtes : réessayez dans un instant',
  connectorApi: '{subject} a répondu une erreur',
  connectorPullRequestNotFound: 'Pull request {subject} introuvable ou invisible pour ce compte',
  connectorMissingScope:
    'Le jeton n’a pas la portée nécessaire ({subject}) : créez-en un nouveau avec cette portée',
  connectorTooLarge: '{subject} dépasse la taille autorisée',
  connectorSsoRequired:
    'Organisation protégée par SAML ({subject}) : autorisez le jeton pour cette organisation sur GitHub',
  connectorOwnPullRequest:
    'Impossible d’approuver ou de demander des changements sur votre propre pull request',
  connectorDeviceCodeExpired: 'Le code de connexion a expiré : recommencez la connexion',
  connectorAuthorizationDenied: 'Connexion refusée sur la page de GitHub',
  connectorDeviceFlowDisabled:
    'La connexion par code est désactivée pour cette application OAuth ({subject}) : activez « Device Flow » dans ses réglages sur GitHub',
  invalidUrl: 'Adresse invalide : {subject}',
  urlNotPublic: 'Adresse locale ou privée : aucun aperçu pour ce lien',
  httpStatus: 'La page a répondu {subject}',
  network: 'Erreur réseau ({subject})',
  timeout: 'Délai dépassé ({subject})',
  syncNotConfigured: 'Synchronisation non configurée',
  syncLocked: 'Coffre verrouillé : saisissez la phrase secrète',
  syncFolderMissing:
    'Coffre introuvable dans le dossier de synchronisation : lecteur déconnecté, ou coffre déplacé depuis un autre appareil ?',
  syncPassphraseChanged: 'La phrase secrète du coffre a changé : déverrouillez-le à nouveau',
  syncVaultNotFound:
    'Aucun coffre dans ce dossier : vérifiez le dossier choisi ou attendez que votre outil de synchronisation ait fini de le copier',
  wrongPassphrase: 'Phrase secrète incorrecte',
  notAVault: 'Ce dossier ne contient pas de coffre Inkoi valide',
  unsupportedVault:
    'Ce coffre utilise un format plus récent : mettez Inkoi à jour pour le synchroniser',
  vaultExists: 'Un coffre existe déjà dans ce dossier',
  vaultCorrupt: 'Fichier du coffre illisible (incomplet ou modifié)',
  syncBusy:
    'Une synchronisation est en cours : réessayez une fois le passage terminé. Rien n’a été modifié',
  vaultDifferent: 'Ce dossier contient un autre coffre : rien n’a été modifié',
  syncDestinationNotEmpty:
    'Ce dossier contient déjà d’autres fichiers : choisissez un dossier vide',
  syncSameFolder: 'Ce dossier est déjà celui du coffre : choisissez-en un autre',
  vaultCopyMismatch:
    'La copie relue diffère du coffre d’origine : elle a été retirée, rien d’autre n’a changé',
  syncFolderAhead:
    'L’ancien dossier contient des fichiers que le nouveau n’a pas, ou pas lisibles ({subject}) : un autre appareil y écrit peut-être encore, ou un fichier y manque. Reliez d’abord vos autres appareils au nouveau dossier et laissez-les synchroniser ; rien n’a été supprimé. Si vous êtes sûr de ne rien perdre, choisissez « Le garder » et supprimez le dossier à la main',
  syncNotDownloaded:
    'Le coffre n’est pas encore entièrement sur cet appareil (fichiers pas encore téléchargés : {subject}) : il n’a pas été copié, rien n’a changé. Demandez à votre outil de synchronisation de télécharger le dossier du coffre en entier, puis réessayez',
  syncFolderNotDownloaded:
    'Des fichiers du coffre ne sont pas encore sur cet appareil, dans l’ancien dossier ou dans le nouveau (fichiers pas encore téléchargés : {subject}) : l’ancien dossier n’a pas été supprimé, rien n’a changé. Demandez à votre outil de synchronisation de télécharger les deux dossiers en entier, puis réessayez',
  vaultSymlink:
    'Le coffre contient un lien symbolique ({subject}) : Inkoi ne le suit pas, la copie serait incomplète. Remplacez-le par le dossier ou le fichier qu’il désigne ; rien n’a été modifié',
  syncOldFolderMissing:
    'Ancien dossier introuvable (lecteur débranché, ou dossier déjà supprimé) : rien n’a été supprimé. Rebranchez le lecteur, ou choisissez « Le garder » pour ne plus le proposer',
  updateFailed: 'Mise à jour impossible',
  updateChecksum:
    'Fichier de mise à jour abîmé ({subject}) : son empreinte ne correspond pas, il a été supprimé',
  updateSignature:
    'Mise à jour refusée : sa signature est absente ou invalide. Rien n’a été installé',
  notAnArchive: "Ce fichier n'est pas une archive Inkoi",
  unsupportedArchive:
    'Archive créée par une version plus récente d’Inkoi : mettez l’application à jour',
  notANotionExport:
    'Ce fichier n’est pas un export Notion : dans Notion, choisissez « Exporter », format « Markdown & CSV »',
  transcribeModelMissing: 'Modèle de transcription absent : téléchargez-le d’abord',
  transcribeModelCorrupt:
    'Modèle de transcription incomplet ou altéré : il a été effacé, retéléchargez-le',
  transcribeFailed: 'La transcription a échoué',
  aiTranscribeUnsupported: '{subject} ne transcrit pas les sons',
  audioTooLarge:
    'Son trop lourd pour être envoyé (25 Mo au plus) : transcrivez-le sur cet appareil',
  commandBlocksDisabled:
    'Les blocs de commande sont désactivés : activez-les dans Réglages › Général › Blocs de commande',
  webImportDisabled:
    "La lecture de pages web pour importer une recette n'est pas permise : activez-la dans la fenêtre d'import",
  noWebRecipe: "Cette page ne publie pas de recette structurée : rien n'a été importé",
  notAnImage: "Le fichier téléchargé n'est pas une image",
  downloadTooLarge: 'Fichier téléchargé trop lourd',
  commandNoFolder: 'Choisissez d’abord le dossier de travail de ce bloc',
  notACraftExport:
    'Ce fichier n’est pas un export Craft : dans Craft, exportez un dossier ou un document au format Markdown',
  notAGoodnotesBackup:
    'Ce fichier n’est pas une sauvegarde Goodnotes : dans Goodnotes, Réglages › Sauvegarde, exportez une sauvegarde (un fichier ZIP)',
  goodnotesUnreadable: 'Sauvegarde Goodnotes illisible ({subject}) : rien n’a été importé',
  goodnotesImportRunning: 'Un import Goodnotes est déjà en cours : attendez qu’il se termine',
  noNotesToImport:
    'Aucune note à importer : choisissez des fichiers Markdown (.md) ou texte (.txt), ou le dossier d’un coffre Obsidian',
  keyringUnavailable:
    'Trousseau du système refusé, verrouillé ou indisponible depuis le lancement d’Inkoi : rien n’a été enregistré ni effacé. Relancez Inkoi et autorisez l’accès quand le système le demande ; sous Linux, installez GNOME Keyring ou KWallet',
  keyringStaleItem:
    'Un ancien élément du trousseau ne s’efface pas ({subject}) : rien n’a été enregistré. Supprimez-le à la main (Trousseaux d’accès sous macOS : cherchez le service, puis le compte indiqués), puis recommencez.',
  notADocx:
    'Ce fichier n’est pas un document Word (.docx) : dans Word, enregistrez-le au format .docx',
  bookCompose: 'Le livre n’a pas pu être composé (défaut d’Inkoi, à signaler)',
  bookFiguresChanged: 'Un tableau blanc ou un diagramme du livre vient de changer : recommencez',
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
  aiDisabled: "Les aides IA sont désactivées sur ce poste par l'administrateur",
  aiApi: "Erreur du service d'IA",
  aiBlocked:
    'Adresse locale ou privée refusée pour un service en ligne : pour un serveur de votre réseau, choisissez « Modèle local » ou « Compatible OpenAI »',
  connectorMissingScope:
    'Le jeton n’a pas la portée nécessaire : créez-en un nouveau avec la portée demandée',
  aiModelMissing: 'Aucun modèle choisi pour le serveur',
  network: 'Erreur réseau',
  timeout: 'Délai dépassé',
  connectorBlocked:
    'Adresse locale ou privée refusée : pour un serveur de votre réseau, activez « Serveur du réseau local » dans les réglages du site',
  connectorTokenRejected:
    "Identifiants refusés : vérifiez l'adresse e-mail et le jeton d'API (Cloud) ou le jeton d'accès personnel (auto-hébergé)",
  connectorRateLimited: 'Le service limite le nombre de requêtes : réessayez dans un instant',
  connectorApi: 'Le service a répondu une erreur',
} satisfies Partial<Record<ErrorCode, string>>;
