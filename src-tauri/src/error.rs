//! Erreurs renvoyées à l'interface (ADR 0004). Plutôt qu'un message dans une langue donnée,
//! une erreur porte un code stable que l'interface traduit, le sujet concerné (page, réglage,
//! connecteur, adresse…) et un détail technique éventuel (message SQLite, réponse HTTP…).
//! Sérialisée telle quelle pour Tauri : `{ code, subject?, detail? }`.
//!
//! Les crates du cœur gardent leurs propres erreurs ; elles sont converties ici, à la frontière
//! avec l'interface. Miroir côté TypeScript : `src/lib/backend/errors.ts`.

/// Construit une erreur : `err!(Code)` ou `err!(Code, sujet)`.
macro_rules! err {
    ($code:ident) => {
        $crate::error::Error::new($crate::error::ErrorCode::$code)
    };
    ($code:ident, $subject:expr) => {
        $crate::error::Error::new($crate::error::ErrorCode::$code).subject($subject)
    };
}

/// Renvoie une erreur : `bail!(Code)` ou `bail!(Code, sujet)`.
macro_rules! bail {
    ($($args:tt)+) => {
        return Err(err!($($args)+).into())
    };
}

use std::fmt;

use bestiaire_ai::{Error as AiError, ErrorCode as AiCode};
use bestiaire_secrets::SecretError;
use inkoi_connectors::{Error as ConnectorError, ErrorCode as ConnectorCode};
use inkoi_core::CoreError;
use inkoi_links::LinkError;
use inkoi_sync::SyncError;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ErrorCode {
    /* Pages et base */
    /// `subject` : l'identifiant de la page.
    PageNotFound,
    /// Une page placée dans elle-même ou dans une de ses sous-pages.
    InvalidParent,
    /// Erreur SQLite ; `detail` : son message.
    Database,
    /// Base verrouillée par un fil interrompu : relancer l'application.
    DatabaseUnavailable,
    /// Données illisibles (JSON invalide) ; `detail`.
    InvalidData,
    /// Restauration impossible : une page de même identifiant existe déjà ; `subject` : la page.
    PageExists,
    /// Contenu de page illisible, mis en quarantaine sans être remplacé ; `subject` : la page.
    CorruptContent,
    /// Contenu d'un type ou d'un schéma venu d'une version plus récente : jamais réécrit (#94) ;
    /// `subject` : la page.
    ReadOnlyContent,
    /// Page, ou page d'un carnet, reçue d'un autre appareil avant son journal : elle se lit, et
    /// ne s'écrit qu'une fois le journal arrivé (#646) ; `subject` : la page.
    AwaitingJournal,
    /// Copie modifiable demandée pour une page qui n'attend pas son journal (#649) ; `subject` :
    /// la page.
    NotAwaitingJournal,
    /// Type de page inconnu de cette version ; `subject` : le type.
    UnknownKind,
    /// Contenu dont la forme ne correspond pas au type de la page ; `subject` : la page, `detail`.
    InvalidContent,
    /// Objet d'un tableau blanc écrit au-delà des bornes du plan (ADR 0023 §3) : rien n'est
    /// écrit ; `subject` : `<tableau>/<objet>`.
    WhiteboardOutOfBounds,
    /// Mise à jour d'un document qui suppose une écriture que le moteur n'a pas (#635) : rien
    /// n'est écrit, l'éditeur renvoie ce qui manque ; `subject` : la page.
    DocUpdateIncomplete,
    /// Image entre le contenu d'une ligne et sa couverture : la couverture ou l'image a changé
    /// entre-temps, rien n'est écrit ; `subject` : `<base>/<ligne>`.
    RowImageChanged,
    /// Le déplacement ferait disparaître une image de la ligne : refusé ; `subject` : la ligne.
    RowImageLost,
    /// L'image intégrée que le geste mettrait en couverture ne peut pas sortir en pièce jointe :
    /// rien n'est écrit ; `subject` : la ligne ou la page.
    ImageNotAttachable,
    /// L'image que le geste mettrait en couverture d'une entrée du journal ne s'y afficherait
    /// pas (format) : rien n'est écrit ; `subject` : la page.
    CoverNotShown,
    /// Réglage absent de la liste de `settings_access` ; `subject` : la clé.
    SettingNotAllowed,
    /* Compactage de la base (M2.1) */
    /// Base tenue par une synchronisation, un import ou un allègement : l'action est refusée.
    DatabaseBusy,
    /// Place libre insuffisante pour compacter ; `subject` : octets nécessaires, `detail` :
    /// octets libres.
    DiskSpace,
    /// Contrôle d'intégrité de la base en échec, rien n'a été modifié ; `detail` : ce que SQLite
    /// a relevé.
    DatabaseDamaged,
    /// La base a été compactée, mais son contrôle a ensuite relevé une anomalie ; `detail`.
    CompactedDamaged,
    /* Espaces (E1.3, ADR 0017) */
    /// `subject` : l'identifiant de l'espace.
    SpaceNotFound,
    /// Un espace qui contient des pages ne se supprime pas ; `subject` : l'espace.
    SpaceNotEmpty,
    /// Le dernier espace ne se supprime pas.
    LastSpace,
    /* Versions des pages (V1.1, ADR 0018) */
    /// `subject` : l'identifiant de la version.
    VersionNotFound,
    /// Version abîmée, jamais remplacée ; `detail` : la raison.
    VersionCorrupt,
    /// La page a changé de type depuis la version : à restaurer comme copie ; `subject` : la page.
    VersionKindChanged,
    /// Une entrée du journal ne se copie pas hors du journal ; `subject` : la page.
    VersionSealed,
    /* Journal verrouillable (#111) */
    /// Entrée lue ou écrite journal verrouillé ; `subject` : la page (vide : le journal).
    JournalLocked,
    JournalWrongPassphrase,
    JournalWrongRecovery,
    JournalAlreadyEnabled,
    JournalNotEnabled,
    /// Enveloppe de la clé ou entrée scellée abîmée, jamais remplacée.
    JournalCorrupt,
    /* Fichiers */
    /// Emplacement ou dossier non choisi dans la boîte de dialogue (jeton absent ou périmé).
    PathNotAllowed,
    /// `subject` : l'identifiant reçu.
    InvalidAttachment,
    /// Lecture ou écriture d'un fichier ; `detail`.
    Io,
    /// Paramètres invalides ; `detail`.
    InvalidInput,
    /* IA */
    AiNotConfigured,
    /// Aides IA désactivées par la règle du poste ; `subject` : la variable d'environnement.
    AiDisabled,
    /// Configuration enregistrée illisible ; `detail`.
    AiConfigInvalid,
    /// Le fournisseur a répondu une erreur ; `subject` : son hôte (ou le statut HTTP),
    /// `detail` : la réponse.
    AiApi,
    /// Réponse refusée par le modèle ; `subject` : la catégorie.
    AiRefused,
    /// Clé refusée ; `subject` : le fournisseur.
    AiKeyRejected,
    /// Aucune clé enregistrée pour ce fournisseur ; `subject` : le fournisseur.
    AiKeyMissing,
    /// Service saturé ou limite de débit atteinte ; `subject` : le fournisseur.
    AiBusy,
    /// Texte trop long pour le modèle ; `subject` : le modèle.
    AiContextExceeded,
    /// Modèle absent du serveur ; `subject` : le modèle.
    AiModelMissing,
    /// Serveur local arrêté ou adresse invalide ; `subject` : l'adresse.
    AiServerUnreachable,
    /// Adresse d'un service d'IA locale ou privée, refusée (protection SSRF) ; `subject` : l'hôte.
    AiBlocked,
    /// Outil de l'IA inconnu ou d'un connecteur désactivé ; `subject` : le nom de l'outil.
    AiToolUnknown,
    /// Écriture d'un outil de l'IA sans la confirmation de l'utilisateur, bloquée ; `subject` :
    /// le nom de l'outil.
    AiToolNotConfirmed,
    /// GitHub Copilot CLI introuvable.
    CopilotMissing,
    /// Connexion de GitHub Copilot CLI échouée ; `detail`.
    CopilotLogin,
    /// Programme externe impossible à lancer ou en échec (Copilot CLI, shell d'un bloc de
    /// commande) ; `subject` : la commande, `detail` : sa sortie d'erreur.
    CommandFailed,
    /* Connecteurs */
    /// `subject` : l'identifiant du connecteur.
    ConnectorNotFound,
    /// `subject` : l'identifiant du connecteur.
    ConnectorDisabled,
    /// `subject` : l'action demandée.
    ConnectorActionNotFound,
    /// Échec d'un connecteur d'Inkoi (Notion, Google Agenda) ; `detail`.
    ConnectorFailed,
    /// Le connecteur n'a pas de réglages ; `subject` : son identifiant.
    ConnectorNotConfigurable,
    /// Aucun site configuré ; `subject` : le connecteur (`jira`, `confluence`).
    ConnectorNoSite,
    /// `subject` : l'identifiant de site demandé.
    ConnectorUnknownSite,
    /// Adresse d'un site non ajouté dans les réglages ; `subject` : son hôte.
    ConnectorSiteNotConfigured,
    /// Deux sites ont le même identifiant ; `subject`.
    ConnectorDuplicateSite,
    /// Ni une clé, ni un identifiant, ni une adresse ; `subject` : le texte reçu.
    ConnectorInvalidReference,
    /// Adresse d'un site configuré qui ne désigne ni un ticket ni une page ; `subject`.
    ConnectorUnrecognizedUrl,
    /// Lien court de Confluence (`/x/…`) ; `subject` : l'adresse.
    ConnectorShortLink,
    /// Ticket inexistant ou invisible pour ce compte ; `subject` : sa clé.
    ConnectorIssueNotFound,
    /// Page inexistante ou invisible pour ce compte ; `subject` : son identifiant ou son titre.
    ConnectorPageNotFound,
    /// Action qui demande un compte sur un site anonyme ; `subject` : le connecteur.
    ConnectorAccountRequired,
    /// Réponse illisible ou incomplète ; `subject` : le site.
    ConnectorUnexpectedResponse,
    /// Adresse locale ou privée refusée (SSRF) : option « réseau local » du site ; `subject`.
    ConnectorBlocked,
    /// Identifiants refusés (401) ; `subject` : le site, `detail` : la réponse.
    ConnectorTokenRejected,
    /// Accès refusé (403) ; `subject` : le site, `detail`.
    ConnectorForbidden,
    /// Adresse ou ressource introuvable (404) ; `subject` : le site, `detail`.
    ConnectorResourceNotFound,
    /// Limite de débit atteinte (429) malgré les reprises ; `subject` : le site, `detail`.
    ConnectorRateLimited,
    /// Autre réponse en erreur ; `subject` : le site, `detail` : statut et message de l'API.
    ConnectorApi,
    /// GitHub : pull request inexistante ou invisible pour ce compte ; `subject` : `owner/repo#42`.
    ConnectorPullRequestNotFound,
    /// GitHub : portée ou permission absente du jeton ; `subject` : la portée.
    ConnectorMissingScope,
    /// Contenu plus gros que la limite (artefact de GitHub Actions…) ; `subject` : ce qui était
    /// lu, `detail` : la limite en octets.
    ConnectorTooLarge,
    /// GitHub : organisation protégée par SAML, jeton à y autoriser ; `subject` : l'hôte,
    /// `detail` : l'adresse d'autorisation.
    ConnectorSsoRequired,
    /// GitHub : approbation ou demande de changements sur sa propre pull request.
    ConnectorOwnPullRequest,
    /// GitHub : code de connexion expiré avant l'autorisation.
    ConnectorDeviceCodeExpired,
    /// GitHub : connexion par code refusée sur la page de GitHub.
    ConnectorAuthorizationDenied,
    /// GitHub : connexion par code désactivée pour l'application OAuth ; `subject` : son
    /// identifiant client.
    ConnectorDeviceFlowDisabled,
    /* Liens et réseau */
    /// `subject` : l'adresse saisie.
    InvalidUrl,
    /// Ordinateur local, réseau privé, adresse réservée : jamais contactés (protection SSRF).
    UrlNotPublic,
    /// La page a répondu une erreur ; `subject` : le statut HTTP.
    HttpStatus,
    /// Réseau coupé, certificat refusé ; `subject` : l'hôte, `detail`.
    Network,
    /// Délai dépassé ; `subject` : l'hôte ou l'adresse.
    Timeout,
    /* Synchronisation */
    SyncNotConfigured,
    /// Coffre verrouillé : la phrase secrète est demandée.
    SyncLocked,
    /// Dossier du coffre introuvable (lecteur réseau déconnecté…).
    SyncFolderMissing,
    /// La phrase secrète du coffre a changé sur un autre appareil.
    SyncPassphraseChanged,
    /// Rejoindre : aucun coffre dans le dossier (copie pas encore arrivée, mauvais dossier).
    SyncVaultNotFound,
    WrongPassphrase,
    NotAVault,
    /// Coffre créé par une version plus récente.
    UnsupportedVault,
    VaultExists,
    /// Fichier du coffre incomplet, modifié ou illisible ; `detail`.
    VaultCorrupt,
    /* Déplacer ou copier le coffre (M2.5) */
    /// Un passage de synchronisation est en cours : l'action est refusée, rien n'a changé.
    SyncBusy,
    /// Le dossier choisi contient un autre coffre.
    VaultDifferent,
    /// Le dossier de destination contient déjà autre chose.
    SyncDestinationNotEmpty,
    /// La destination est le dossier du coffre, ou l'un des deux contient l'autre.
    SyncSameFolder,
    /// La copie relue diffère de l'original : elle a été retirée ; `detail` : le premier écart.
    VaultCopyMismatch,
    /// L'ancien dossier contient des fichiers que le nouveau n'a pas : il n'est pas retiré ;
    /// `subject` : leur nombre, `detail` : les premiers.
    SyncFolderAhead,
    /// Des fichiers du coffre ne sont pas téléchargés sur cet appareil (#662) : il n'est pas
    /// copié ; `subject` : leur nombre, `detail` : les premiers.
    SyncNotDownloaded,
    /// Des fichiers de l'ancien dossier, ou leur exemplaire du nouveau, ne sont pas téléchargés
    /// sur cet appareil (#662) : l'ancien dossier n'est pas retiré ; `subject` : leur nombre,
    /// `detail` : les premiers.
    SyncFolderNotDownloaded,
    /// Le coffre contient un lien symbolique : il n'est ni copié ni retiré ; `subject` : son
    /// chemin dans le coffre.
    VaultSymlink,
    /// Ancien dossier du coffre introuvable (lecteur débranché, déjà retiré) : rien n'a été
    /// supprimé ni oublié ; `subject` : son chemin.
    SyncOldFolderMissing,
    /* Mises à jour */
    /// Manifeste illisible, version introuvable, installation impossible ; `detail`.
    UpdateFailed,
    /// Taille ou empreinte de l'installateur différente du site ; `subject` : le fichier.
    UpdateChecksum,
    /// Signature absente ou invalide : la mise à jour est refusée ; `detail`.
    UpdateSignature,
    /* Archive « toutes mes données » */
    /// Le fichier choisi n'est pas une archive Inkoi.
    NotAnArchive,
    /// Archive créée par une version plus récente ; `subject` : son format.
    UnsupportedArchive,
    /// Le fichier choisi n'est pas un export Notion « Markdown & CSV ».
    NotANotionExport,
    /// Le fichier choisi n'est pas un export Craft en Markdown (ZIP ou `.md`).
    NotACraftExport,
    /// Aucune note Markdown ou texte dans les fichiers, le dossier ou le ZIP choisis.
    NoNotesToImport,
    /// Le fichier choisi n'est pas une sauvegarde GoodNotes (ZIP sans carnet `.goodnotes`).
    NotAGoodnotesBackup,
    /// Sauvegarde GoodNotes illisible avant tout carnet ; `subject` : le code du lecteur
    /// (`goodnotes.tooLarge`…), `detail`.
    GoodnotesUnreadable,
    /// Un import GoodNotes est déjà en cours : le second est refusé, rien n'est lu.
    GoodnotesImportRunning,
    /* Transcription (#322) */
    /// Modèle Whisper pas encore téléchargé.
    TranscribeModelMissing,
    /// Modèle téléchargé incomplet ou altéré (empreinte différente) : effacé.
    TranscribeModelCorrupt,
    /// whisper.cpp a échoué ; `detail`.
    TranscribeFailed,
    /// Le fournisseur d'IA choisi ne transcrit pas les sons ; `subject` : son nom.
    AiTranscribeUnsupported,
    /// Son trop lourd pour être envoyé au fournisseur (25 Mo au plus).
    AudioTooLarge,
    /* Blocs de commande (#318) */
    /// Réglage « Autoriser les blocs de commande » désactivé sur cet appareil.
    CommandBlocksDisabled,
    /// Import de recettes depuis le web non permis (réglage `recipes.webImport`).
    WebImportDisabled,
    /// La page ne publie pas de recette structurée (schema.org `Recipe`).
    NoWebRecipe,
    /// Le fichier téléchargé n'est pas une image.
    NotAnImage,
    /// Fichier téléchargé trop lourd.
    DownloadTooLarge,
    /// Aucun dossier de travail choisi pour ce bloc, ou dossier disparu ; `subject` : le chemin.
    CommandNoFolder,
    /* Secrets */
    /// Trousseau du système absent, verrouillé ou refusé ; `detail`. Rien n'est écrit ailleurs.
    KeyringUnavailable,
    /// Un ancien élément du trousseau reste après son effacement (`keyring` ne dit pas l'échec
    /// sous macOS) ; `subject` : service et compte, à supprimer à la main. Rien n'a changé.
    KeyringStaleItem,
    /* Manuscrit Word (L1.11) */
    /// Fichier qui n'est pas un document Word (.docx).
    NotADocx,
    /* Livres (L1.5) */
    /// Composition du livre impossible (défaut du gabarit, jamais du texte) ; `detail`.
    BookCompose,
    /// Un tableau blanc ou un diagramme du livre a changé pendant l'export (#700) : l'interface
    /// rend de nouveau les figures, puis recommence.
    BookFiguresChanged,
    /* Génériques */
    /// Boîte de dialogue fermée de façon inattendue.
    Interrupted,
    /// Opération longue (import) annulée par l'utilisateur ; rien n'a été écrit.
    Cancelled,
    /// Erreur interne (tâche interrompue…) ; `detail`.
    Internal,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Error {
    pub code: ErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subject: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            subject: None,
            detail: None,
        }
    }

    pub fn subject(mut self, subject: impl Into<String>) -> Self {
        self.subject = Some(subject.into());
        self
    }

    pub fn detail(mut self, detail: impl fmt::Display) -> Self {
        let text = detail.to_string();
        if !text.trim().is_empty() {
            self.detail = Some(text.trim().to_string());
        }
        self
    }
}

impl From<ErrorCode> for Error {
    fn from(code: ErrorCode) -> Self {
        Self::new(code)
    }
}

impl From<CoreError> for Error {
    fn from(e: CoreError) -> Self {
        match e {
            CoreError::PageNotFound(id) => err!(PageNotFound, id),
            CoreError::InvalidParent => err!(InvalidParent),
            CoreError::Database(e) => err!(Database).detail(e),
            CoreError::Serde(e) => err!(InvalidData).detail(e),
            CoreError::CorruptContent(id) => err!(CorruptContent, id),
            CoreError::AlreadyExists(id) => err!(PageExists, id),
            CoreError::Backup(e) => err!(Io).detail(e),
            CoreError::Attachment(e) | CoreError::AttachmentFolder(e) => err!(Io).detail(e),
            CoreError::Unavailable => err!(DatabaseUnavailable),
            CoreError::UnsupportedQuery(reason) => err!(InvalidInput).detail(reason),
            CoreError::ReadOnlyContent(id) => err!(ReadOnlyContent, id),
            CoreError::AwaitingJournal(id) => err!(AwaitingJournal, id),
            CoreError::NotAwaitingJournal(id) => err!(NotAwaitingJournal, id),
            CoreError::UnknownKind(kind) => err!(UnknownKind, kind),
            CoreError::InvalidContent { page, reason } => err!(InvalidContent, page).detail(reason),
            CoreError::WhiteboardOutOfBounds(item) => err!(WhiteboardOutOfBounds, item),
            CoreError::DocUpdateIncomplete(id) => err!(DocUpdateIncomplete, id),
            CoreError::RowImageChanged(row) => err!(RowImageChanged, row),
            CoreError::RowImageLost(row) => err!(RowImageLost, row),
            CoreError::ImageNotAttachable(subject) => err!(ImageNotAttachable, subject),
            CoreError::CoverNotShown(subject) => err!(CoverNotShown, subject),
            CoreError::JournalLocked(id) => err!(JournalLocked, id),
            CoreError::JournalWrongPassphrase => err!(JournalWrongPassphrase),
            CoreError::JournalWrongRecovery => err!(JournalWrongRecovery),
            CoreError::JournalAlreadyEnabled => err!(JournalAlreadyEnabled),
            CoreError::JournalNotEnabled => err!(JournalNotEnabled),
            CoreError::JournalCorrupt => err!(JournalCorrupt),
            CoreError::SpaceNotFound(id) => err!(SpaceNotFound, id),
            CoreError::SpaceNotEmpty(id) => err!(SpaceNotEmpty, id),
            CoreError::LastSpace => err!(LastSpace),
            CoreError::VersionNotFound(id) => err!(VersionNotFound, id),
            CoreError::VersionCorrupt(reason) => err!(VersionCorrupt).detail(reason),
            CoreError::VersionKindChanged(id) => err!(VersionKindChanged, id),
            CoreError::VersionSealed(id) => err!(VersionSealed, id),
            CoreError::Busy => err!(DatabaseBusy),
            CoreError::DiskSpace { needed, available } => err!(DiskSpace, needed.to_string()).detail(available),
            CoreError::Damaged(found) => err!(DatabaseDamaged).detail(found),
            CoreError::DamagedAfterCompaction(found) => err!(CompactedDamaged).detail(found),
        }
    }
}

/// Erreurs de la couche IA du kit (`bestiaire-ai`) : un code par cas, sujet et détail repris
/// tels quels. Les codes du kit qui ont déjà un équivalent dans Inkoi le gardent
/// (`aiProvider` → `aiApi`, `processFailed` → `commandFailed`, trousseau → `keyringUnavailable`).
impl From<AiError> for Error {
    fn from(e: AiError) -> Self {
        use ErrorCode::*;
        let code = match e.code {
            AiCode::AiDisabled => AiDisabled,
            AiCode::AiKeyMissing => AiKeyMissing,
            AiCode::AiKeyRejected => AiKeyRejected,
            AiCode::AiKeystore => KeyringUnavailable,
            AiCode::AiBusy => AiBusy,
            AiCode::AiContextExceeded => AiContextExceeded,
            AiCode::AiModelMissing => AiModelMissing,
            AiCode::AiServerUnreachable => AiServerUnreachable,
            AiCode::AiRefused => AiRefused,
            AiCode::AiProvider => AiApi,
            AiCode::InvalidInput => InvalidInput,
            AiCode::CopilotMissing => CopilotMissing,
            AiCode::CopilotLogin => CopilotLogin,
            AiCode::ProcessFailed => CommandFailed,
            AiCode::Io => Io,
            AiCode::Internal => Internal,
            AiCode::InvalidUrl => InvalidUrl,
            AiCode::Blocked => AiBlocked,
            AiCode::Timeout => Timeout,
            AiCode::Network => Network,
        };
        Error {
            code,
            subject: e.subject,
            detail: e.detail,
        }
    }
}

/// Erreurs des connecteurs (`bestiaire-connectors` du kit, et ceux d'Inkoi) : un code par
/// cas, sujet et détail repris tels quels.
impl From<ConnectorError> for Error {
    fn from(e: ConnectorError) -> Self {
        use ErrorCode::*;
        let code = match e.code {
            ConnectorCode::UnknownConnector => ConnectorNotFound,
            ConnectorCode::Disabled => ConnectorDisabled,
            ConnectorCode::UnknownAction => ConnectorActionNotFound,
            ConnectorCode::NotConfigurable => ConnectorNotConfigurable,
            ConnectorCode::InvalidInput => InvalidInput,
            ConnectorCode::Cancelled => Cancelled,
            ConnectorCode::NoSite => ConnectorNoSite,
            ConnectorCode::UnknownSite => ConnectorUnknownSite,
            ConnectorCode::SiteNotConfigured => ConnectorSiteNotConfigured,
            ConnectorCode::DuplicateSite => ConnectorDuplicateSite,
            ConnectorCode::InvalidReference => ConnectorInvalidReference,
            ConnectorCode::UnrecognizedUrl => ConnectorUnrecognizedUrl,
            ConnectorCode::ShortLink => ConnectorShortLink,
            ConnectorCode::IssueNotFound => ConnectorIssueNotFound,
            ConnectorCode::PageNotFound => ConnectorPageNotFound,
            ConnectorCode::AccountRequired => ConnectorAccountRequired,
            ConnectorCode::UnexpectedResponse => ConnectorUnexpectedResponse,
            ConnectorCode::KeyringUnavailable => KeyringUnavailable,
            ConnectorCode::PullRequestNotFound => ConnectorPullRequestNotFound,
            ConnectorCode::MissingScope => ConnectorMissingScope,
            ConnectorCode::TooLarge => ConnectorTooLarge,
            ConnectorCode::SsoRequired => ConnectorSsoRequired,
            ConnectorCode::OwnPullRequest => ConnectorOwnPullRequest,
            ConnectorCode::DeviceCodeExpired => ConnectorDeviceCodeExpired,
            ConnectorCode::AuthorizationDenied => ConnectorAuthorizationDenied,
            ConnectorCode::DeviceFlowDisabled => ConnectorDeviceFlowDisabled,
            ConnectorCode::InvalidUrl => InvalidUrl,
            ConnectorCode::Blocked => ConnectorBlocked,
            ConnectorCode::Timeout => Timeout,
            ConnectorCode::Network => Network,
            ConnectorCode::TokenRejected => ConnectorTokenRejected,
            ConnectorCode::Forbidden => ConnectorForbidden,
            ConnectorCode::NotFound => ConnectorResourceNotFound,
            ConnectorCode::RateLimited => ConnectorRateLimited,
            ConnectorCode::Api => ConnectorApi,
            ConnectorCode::Failed => ConnectorFailed,
        };
        Error {
            code,
            subject: e.subject,
            detail: e.detail,
        }
    }
}

/// Erreurs des mises à jour (`bestiaire-updater`).
impl From<bestiaire_updater::Error> for Error {
    fn from(e: bestiaire_updater::Error) -> Self {
        use bestiaire_updater::Error as Update;
        match e {
            Update::Net(e) => e.into(),
            Update::Failed(detail) => err!(UpdateFailed).detail(detail),
            Update::Checksum(file) => err!(UpdateChecksum, file),
            Update::Signature(detail) => err!(UpdateSignature).detail(detail),
            Update::Io(e) => err!(Io).detail(e),
        }
    }
}

/// Erreurs réseau du kit (`bestiaire-net`), hors connecteurs (aperçus de liens).
impl From<bestiaire_net::Error> for Error {
    fn from(e: bestiaire_net::Error) -> Self {
        use bestiaire_net::ErrorCode as Net;
        let code = match e.code {
            Net::InvalidUrl => ErrorCode::InvalidUrl,
            Net::Blocked => ErrorCode::UrlNotPublic,
            Net::Timeout => ErrorCode::Timeout,
            Net::TokenRejected | Net::Forbidden | Net::NotFound | Net::RateLimited | Net::Api => ErrorCode::HttpStatus,
            Net::Network => ErrorCode::Network,
        };
        Error {
            code,
            subject: e.subject,
            detail: e.detail,
        }
    }
}

impl From<LinkError> for Error {
    fn from(e: LinkError) -> Self {
        match e {
            LinkError::InvalidUrl(url) => err!(InvalidUrl, url),
            LinkError::NotPublic => err!(UrlNotPublic),
            LinkError::Status(status) => err!(HttpStatus, status.to_string()),
            LinkError::Http(e) => bestiaire_net::net_error(e).into(),
            LinkError::Net(e) => e.into(),
            LinkError::NoRecipe => err!(NoWebRecipe),
            LinkError::NotAnImage => err!(NotAnImage),
            LinkError::TooLarge => err!(DownloadTooLarge),
        }
    }
}

impl From<SyncError> for Error {
    fn from(e: SyncError) -> Self {
        match e {
            SyncError::WrongPassphrase => err!(WrongPassphrase),
            SyncError::NotAVault => err!(NotAVault),
            SyncError::UnsupportedVault => err!(UnsupportedVault),
            SyncError::VaultExists => err!(VaultExists),
            SyncError::VaultDifferent => err!(VaultDifferent),
            SyncError::DestinationNotEmpty => err!(SyncDestinationNotEmpty),
            SyncError::SameFolder => err!(SyncSameFolder),
            SyncError::NoRoom { needed, available } => err!(DiskSpace, needed.to_string()).detail(available),
            SyncError::CopyMismatch(detail) => err!(VaultCopyMismatch).detail(detail),
            SyncError::FolderAhead(missing) => {
                err!(SyncFolderAhead, missing.total.to_string()).detail(missing.sample.join("\n"))
            }
            SyncError::NotDownloaded(hollow) => {
                err!(SyncNotDownloaded, hollow.total.to_string()).detail(hollow.sample.join("\n"))
            }
            SyncError::FolderNotDownloaded(hollow) => {
                err!(SyncFolderNotDownloaded, hollow.total.to_string()).detail(hollow.sample.join("\n"))
            }
            SyncError::SymbolicLink(path) => err!(VaultSymlink, path),
            SyncError::Cancelled => err!(Cancelled),
            SyncError::Crypto => err!(VaultCorrupt),
            SyncError::Corrupt(detail) => err!(VaultCorrupt).detail(detail),
            SyncError::Io(e) => e.into(),
            SyncError::Core(e) => e.into(),
            SyncError::Json(e) => err!(InvalidData).detail(e),
            SyncError::Poisoned => err!(DatabaseUnavailable),
        }
    }
}

impl From<SecretError> for Error {
    fn from(e: SecretError) -> Self {
        match e {
            SecretError::Unavailable(detail) => match detail.strip_prefix(crate::secrets::STALE_ITEM) {
                Some(item) => err!(KeyringStaleItem).subject(item),
                None => err!(KeyringUnavailable).detail(detail),
            },
        }
    }
}

impl From<inkoi_core::archive::ArchiveError> for Error {
    fn from(e: inkoi_core::archive::ArchiveError) -> Self {
        use inkoi_core::archive::ArchiveError;
        match e {
            ArchiveError::NotAnArchive => err!(NotAnArchive),
            ArchiveError::Unsupported(version) => err!(UnsupportedArchive, version.to_string()),
            ArchiveError::Io(e) => err!(Io).detail(e),
            ArchiveError::Zip(e) => err!(InvalidData).detail(e),
            ArchiveError::Json(e) => err!(InvalidData).detail(e),
            ArchiveError::Core(e) => e.into(),
        }
    }
}

impl From<inkoi_core::notion::NotionError> for Error {
    fn from(e: inkoi_core::notion::NotionError) -> Self {
        use inkoi_core::notion::NotionError;
        match e {
            NotionError::NotAnExport => err!(NotANotionExport),
            NotionError::Io(e) => err!(Io).detail(e),
            NotionError::Zip(e) => err!(InvalidData).detail(e),
            NotionError::Core(e) => e.into(),
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        err!(Io).detail(e)
    }
}

impl From<serde_json::Error> for Error {
    fn from(e: serde_json::Error) -> Self {
        err!(InvalidData).detail(e)
    }
}

/// Tâche de fond interrompue (`spawn_blocking`), chemin du dossier de l'application introuvable.
impl From<tauri::Error> for Error {
    fn from(e: tauri::Error) -> Self {
        err!(Internal).detail(e)
    }
}

/// Verrou empoisonné par un fil interrompu.
impl<T> From<std::sync::PoisonError<T>> for Error {
    fn from(_: std::sync::PoisonError<T>) -> Self {
        err!(Internal)
    }
}

impl std::error::Error for Error {}

/// Forme technique, pour les journaux : le texte lisible est construit par l'interface.
impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let code = serde_json::to_value(self.code).map_err(|_| fmt::Error)?;
        write!(f, "{}", code.as_str().unwrap_or_default())?;
        if let Some(subject) = &self.subject {
            write!(f, " ({subject})")?;
        }
        if let Some(detail) = &self.detail {
            write!(f, " : {detail}")?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serialisee_en_camel_case_sans_champs_vides() {
        let json = serde_json::to_value(err!(PageNotFound, "abc")).unwrap();
        assert_eq!(json, serde_json::json!({ "code": "pageNotFound", "subject": "abc" }));
        let json = serde_json::to_value(err!(Io).detail("  disque plein ")).unwrap();
        assert_eq!(json, serde_json::json!({ "code": "io", "detail": "disque plein" }));
    }

    /// #662 : les refus pour fichiers non téléchargés portent leur nombre et les premiers chemins,
    /// comme celui des fichiers que le nouveau dossier n'a pas.
    #[test]
    fn fichiers_non_telecharges_convertis() {
        let hollow = || inkoi_sync::relocate::Uncovered {
            total: 2,
            sample: vec!["devices/a/device.enc".into(), "attachments/b.enc".into()],
            not_downloaded: 2,
        };
        for (error, code) in [
            (SyncError::NotDownloaded(hollow()), ErrorCode::SyncNotDownloaded),
            (
                SyncError::FolderNotDownloaded(hollow()),
                ErrorCode::SyncFolderNotDownloaded,
            ),
            (SyncError::FolderAhead(hollow()), ErrorCode::SyncFolderAhead),
        ] {
            let e: Error = error.into();
            assert_eq!(e.code, code);
            assert_eq!(e.subject.as_deref(), Some("2"));
            assert_eq!(e.detail.as_deref(), Some("devices/a/device.enc\nattachments/b.enc"));
        }
        let json = serde_json::to_value(Error::from(SyncError::NotDownloaded(hollow()))).unwrap();
        assert_eq!(json["code"], "syncNotDownloaded");
        let json = serde_json::to_value(Error::from(SyncError::FolderNotDownloaded(hollow()))).unwrap();
        assert_eq!(json["code"], "syncFolderNotDownloaded");
    }

    #[test]
    fn un_detail_vide_est_ignore() {
        assert_eq!(err!(Internal).detail("   ").detail, None);
    }

    #[test]
    fn erreurs_du_coeur_converties() {
        let e: Error = CoreError::PageNotFound("p1".into()).into();
        assert_eq!((e.code, e.subject.as_deref()), (ErrorCode::PageNotFound, Some("p1")));
        let e: Error = SyncError::Core(CoreError::InvalidParent).into();
        assert_eq!(e.code, ErrorCode::InvalidParent);
        let e: Error = ConnectorError::new(ConnectorCode::Disabled).subject("jira").into();
        assert_eq!(
            (e.code, e.subject.as_deref()),
            (ErrorCode::ConnectorDisabled, Some("jira"))
        );
        let e: Error = ConnectorError::new(ConnectorCode::RateLimited)
            .subject("Acme")
            .detail("429 (retry-after: 60)")
            .into();
        assert_eq!(e.to_string(), "connectorRateLimited (Acme) : 429 (retry-after: 60)");
        let e: Error = LinkError::Status(404).into();
        assert_eq!((e.code, e.subject.as_deref()), (ErrorCode::HttpStatus, Some("404")));
        let e: Error = AiError::new(AiCode::AiKeyRejected)
            .subject("Claude")
            .detail("clé refusée")
            .into();
        assert_eq!(e.to_string(), "aiKeyRejected (Claude) : clé refusée");
        let e: Error = AiError::new(AiCode::AiProvider).subject("api.openai.com").into();
        assert_eq!(
            (e.code, e.subject.as_deref()),
            (ErrorCode::AiApi, Some("api.openai.com"))
        );
        let e: Error = bestiaire_secrets::SecretError::Unavailable("verrouillé".into()).into();
        assert_eq!(e.code, ErrorCode::KeyringUnavailable);
        let e: Error = crate::secrets::stale_item("Notylus", "ai:anthropic").into();
        assert_eq!(
            (e.code, e.subject.as_deref()),
            (ErrorCode::KeyringStaleItem, Some("Notylus : ai:anthropic"))
        );
        let e: Error = AiError::from(bestiaire_secrets::SecretError::Unavailable("verrouillé".into())).into();
        assert_eq!(e.code, ErrorCode::KeyringUnavailable);
    }

    /// Chaque code du kit devient un code d'Inkoi, traduit par l'interface (miroir
    /// `src/lib/backend/errors.ts`, textes `src/i18n/locales/*/errors.ts`).
    #[test]
    fn codes_du_kit_traduits_par_l_interface() {
        let codes = include_str!("../../src/lib/backend/errors.ts");
        let known = |code: ErrorCode| {
            let name = serde_json::to_value(code).unwrap();
            let name = name.as_str().unwrap();
            assert!(codes.contains(&format!("'{name}'")), "{name} absent de errors.ts");
        };
        for code in AiCode::ALL {
            known(Error::from(AiError::new(code)).code);
        }
    }

    #[test]
    fn bail_renvoie_l_erreur() {
        fn refuse() -> Result<()> {
            bail!(SettingNotAllowed, "connectors.config.jira");
        }
        assert_eq!(refuse().unwrap_err().subject.as_deref(), Some("connectors.config.jira"));
    }
}
