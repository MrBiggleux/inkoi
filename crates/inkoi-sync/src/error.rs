use thiserror::Error;

#[derive(Debug, Error)]
pub enum SyncError {
    #[error("phrase secrète incorrecte")]
    WrongPassphrase,
    #[error("ce dossier ne contient pas de coffre Inkoi valide")]
    NotAVault,
    #[error("ce coffre a été créé par une version plus récente d'Inkoi")]
    UnsupportedVault,
    #[error("un coffre existe déjà dans ce dossier")]
    VaultExists,
    /// Déplacer ou copier le coffre (M2.5) : la destination contient un autre coffre.
    #[error("ce dossier contient un autre coffre")]
    VaultDifferent,
    #[error("le dossier de destination n'est pas vide")]
    DestinationNotEmpty,
    /// La destination est le dossier du coffre, ou l'un des deux contient l'autre.
    #[error("la destination est le dossier du coffre")]
    SameFolder,
    #[error("place libre insuffisante : {needed} octets nécessaires, {available} libres")]
    NoRoom { needed: u64, available: u64 },
    /// La copie relue ne correspond pas à ce qui a été copié ; elle est retirée.
    #[error("la copie du coffre diffère de l'original : {0}")]
    CopyMismatch(String),
    /// L'ancien dossier contient des fichiers que le nouveau n'a pas : il n'est pas retiré.
    #[error("l'ancien dossier contient {} fichiers que le nouveau n'a pas", .0.total)]
    FolderAhead(crate::relocate::Uncovered),
    /// Copier le coffre (#662) : des fichiers n'y sont pas téléchargés sur cet appareil (l'outil de
    /// synchronisation les a laissés à leur taille, faits de zéros). Rien n'est copié.
    #[error("{} fichiers du coffre ne sont pas téléchargés sur cet appareil", .0.total)]
    NotDownloaded(crate::relocate::Uncovered),
    /// Retirer l'ancien dossier (#662) : des fichiers de l'ancien dossier, ou leur exemplaire dans
    /// le nouveau, ne sont pas téléchargés sur cet appareil. Rien n'est retiré ni écrit.
    #[error("{} fichiers ne sont pas téléchargés sur cet appareil : l'ancien dossier n'est pas retiré", .0.total)]
    FolderNotDownloaded(crate::relocate::Uncovered),
    /// Le coffre contient un lien symbolique : il ne se copie pas, la copie serait incomplète.
    #[error("le coffre contient un lien symbolique : {0}")]
    SymbolicLink(String),
    #[error("opération annulée")]
    Cancelled,
    #[error("déchiffrement impossible (fichier incomplet ou modifié)")]
    Crypto,
    #[error("fichier illisible : {0}")]
    Corrupt(String),
    #[error("accès au dossier : {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Core(#[from] inkoi_core::CoreError),
    #[error("données invalides : {0}")]
    Json(#[from] serde_json::Error),
    #[error("base de données indisponible")]
    Poisoned,
}

pub type Result<T> = std::result::Result<T, SyncError>;
