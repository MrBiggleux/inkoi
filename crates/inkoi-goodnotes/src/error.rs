//! Erreurs structurées du lecteur. Aucune ne contient de contenu du carnet (texte, titre) : un
//! message d'erreur peut finir dans un bilan d'import ou dans un journal.

use thiserror::Error;

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Error, Clone, PartialEq, Eq)]
pub enum Error {
    /// Pas une archive ZIP, ou une archive abîmée (somme de contrôle, méthode inconnue).
    #[error("archive illisible : {0}")]
    Zip(String),
    /// Entrée attendue absente : ce n'est pas un carnet GoodNotes, ou il est incomplet.
    #[error("entrée manquante dans l'archive : {0}")]
    MissingEntry(String),
    /// Version du format hors de celles que ce lecteur a vues (`schema.pb`, en-tête des éléments,
    /// `.goodnotesmeta`).
    #[error("version de format non prise en charge : {found} (connues : {min} à {max})")]
    UnsupportedVersion { found: u64, min: u64, max: u64 },
    /// Les données s'arrêtent avant la fin d'une structure.
    #[error("données tronquées : {context}")]
    Truncated { context: &'static str },
    /// Structure incohérente (longueurs mensongères, types inattendus, identifiants qui ne
    /// correspondent pas).
    #[error("données invalides ({context}) : {detail}")]
    Malformed { context: &'static str, detail: String },
    /// Taille déclarée ou réelle au-delà des limites (`Limits`) : rien n'est alloué au-delà.
    #[error("taille hors limite ({context}) : {size} > {limit}")]
    TooLarge {
        context: &'static str,
        size: u64,
        limit: u64,
    },
    /// Conteneur ou bloc d'un type que ce lecteur ne sait pas lire (autre compression d'Apple,
    /// image « tpl » d'une autre forme).
    #[error("structure non prise en charge ({context}) : {detail}")]
    Unsupported { context: &'static str, detail: String },
    #[error("erreur d'entrée-sortie : {0}")]
    Io(String),
}

impl Error {
    /// Code stable, pour un bilan d'import ou une traduction (`src-tauri/src/error.rs`).
    pub fn code(&self) -> &'static str {
        match self {
            Error::Zip(_) => "goodnotes.zip",
            Error::MissingEntry(_) => "goodnotes.missingEntry",
            Error::UnsupportedVersion { .. } => "goodnotes.unsupportedVersion",
            Error::Truncated { .. } => "goodnotes.truncated",
            Error::Malformed { .. } => "goodnotes.malformed",
            Error::TooLarge { .. } => "goodnotes.tooLarge",
            Error::Unsupported { .. } => "goodnotes.unsupported",
            Error::Io(_) => "goodnotes.io",
        }
    }

    pub(crate) fn malformed(context: &'static str, detail: impl Into<String>) -> Self {
        Error::Malformed {
            context,
            detail: detail.into(),
        }
    }
}

impl From<zip::result::ZipError> for Error {
    fn from(e: zip::result::ZipError) -> Self {
        match e {
            zip::result::ZipError::FileNotFound => Error::MissingEntry("?".into()),
            zip::result::ZipError::Io(io) => Error::Io(io.to_string()),
            other => Error::Zip(other.to_string()),
        }
    }
}

impl From<std::io::Error> for Error {
    fn from(e: std::io::Error) -> Self {
        // Le lecteur ZIP signale une somme de contrôle fausse par une erreur d'E/S « invalid
        // data » : c'est une archive abîmée, pas un disque en panne.
        if e.kind() == std::io::ErrorKind::InvalidData {
            Error::Zip(e.to_string())
        } else {
            Error::Io(e.to_string())
        }
    }
}
