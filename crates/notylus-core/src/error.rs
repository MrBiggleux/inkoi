use thiserror::Error;

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("page introuvable : {0}")]
    PageNotFound(String),
    #[error("une page ne peut pas être placée dans elle-même ou dans une de ses sous-pages")]
    InvalidParent,
    #[error("erreur de base de données : {0}")]
    Database(#[from] rusqlite::Error),
    #[error("erreur de sérialisation : {0}")]
    Serde(#[from] serde_json::Error),
    /// Sauvegarde avant migration impossible : la base n'est pas migrée.
    #[error("sauvegarde avant migration impossible : {0}")]
    Backup(std::io::Error),
}

pub type Result<T> = std::result::Result<T, CoreError>;
