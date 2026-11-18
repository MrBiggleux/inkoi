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
    /// Une page de même identifiant existe déjà (restauration depuis la corbeille).
    #[error("une page de même identifiant existe déjà : {0}")]
    AlreadyExists(String),
    /// Contenu de page illisible, mis en quarantaine (`pages_quarantine`) et jamais remplacé.
    #[error("contenu illisible, mis en quarantaine : {0}")]
    CorruptContent(String),
    /// Sauvegarde avant migration impossible : la base n'est pas migrée.
    #[error("sauvegarde avant migration impossible : {0}")]
    Backup(std::io::Error),
    /// Filtre ou tri qu'il faut laisser à l'interface (formule, texte localisé) : `{0}` dit lequel.
    #[error("requête non prise en charge par le cœur : {0}")]
    UnsupportedQuery(String),
    /// Connexion inutilisable : un fil s'est interrompu en la tenant (verrou empoisonné).
    #[error("base de données indisponible")]
    Unavailable,
    /// Contenu d'un type ou d'un schéma inconnu de cette version : lisible, jamais réécrit (#94).
    #[error("contenu en lecture seule pour cette version : {0}")]
    ReadOnlyContent(String),
    /// Création d'une page d'un type que cette version ne connaît pas.
    #[error("type de page inconnu : {0}")]
    UnknownKind(String),
    /// Contenu dont la forme ne correspond pas à son type (document sans nœud `doc`…).
    #[error("contenu invalide pour la page {page} : {reason}")]
    InvalidContent { page: String, reason: String },
}

pub type Result<T> = std::result::Result<T, CoreError>;
