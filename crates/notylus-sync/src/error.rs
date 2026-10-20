use thiserror::Error;

#[derive(Debug, Error)]
pub enum SyncError {
    #[error("phrase secrète incorrecte")]
    WrongPassphrase,
    #[error("ce dossier ne contient pas de coffre Notylus valide")]
    NotAVault,
    #[error("ce coffre a été créé par une version plus récente de Notylus")]
    UnsupportedVault,
    #[error("un coffre existe déjà dans ce dossier")]
    VaultExists,
    #[error("déchiffrement impossible (fichier incomplet ou modifié)")]
    Crypto,
    #[error("fichier illisible : {0}")]
    Corrupt(String),
    #[error("accès au dossier : {0}")]
    Io(#[from] std::io::Error),
    #[error(transparent)]
    Core(#[from] notylus_core::CoreError),
    #[error("données invalides : {0}")]
    Json(#[from] serde_json::Error),
    #[error("base de données indisponible")]
    Poisoned,
}

pub type Result<T> = std::result::Result<T, SyncError>;
