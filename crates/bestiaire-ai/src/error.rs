//! Erreurs des fournisseurs : un code stable, le sujet (fournisseur, modèle, adresse) et un
//! détail technique. Mêmes codes que Gitsune ; l'application les traduit (`describeError`).

use std::fmt;

/// Construit une erreur : `err!(Code)` ou `err!(Code, sujet)`.
macro_rules! err {
    ($code:ident) => {
        $crate::error::Error::new($crate::error::ErrorCode::$code)
    };
    ($code:ident, $subject:expr) => {
        $crate::error::Error::new($crate::error::ErrorCode::$code).subject($subject)
    };
}
pub(crate) use err;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum ErrorCode {
    /// Clé refusée ; `subject` : le fournisseur.
    AiKeyRejected,
    /// Aucune clé enregistrée ; `subject` : le fournisseur.
    AiKeyMissing,
    /// Service saturé ou limite de débit ; `subject` : le fournisseur.
    AiBusy,
    /// Demande trop longue pour le modèle ; `subject` : le modèle.
    AiContextExceeded,
    /// Modèle absent du serveur (local) ; `subject` : le modèle.
    AiModelMissing,
    /// Serveur local arrêté ou adresse invalide ; `subject` : l'adresse.
    AiServerUnreachable,
    /// Réponse refusée par le modèle ; `subject` : la catégorie.
    AiRefused,
    /// Autre erreur du service ; `subject` : l'hôte.
    ProviderApi,
    /// Réseau coupé, certificat refusé ; `subject` : l'hôte.
    Network,
    /// Délai dépassé ; `subject` : l'hôte ou l'adresse.
    Timeout,
    /// GitHub Copilot CLI introuvable.
    CopilotMissing,
    /// Connexion de Copilot CLI échouée.
    CopilotLogin,
    /// Programme externe en échec ; `detail` : sa sortie d'erreur.
    CommandFailed,
    /// Lecture ou écriture d'un fichier temporaire.
    Io,
    /// Tâche interrompue.
    Task,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Error {
    pub code: ErrorCode,
    pub subject: Option<String>,
    pub detail: Option<String>,
}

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

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{:?}", self.code)?;
        if let Some(subject) = &self.subject {
            write!(f, " ({subject})")?;
        }
        if let Some(detail) = &self.detail {
            write!(f, " : {detail}")?;
        }
        Ok(())
    }
}

impl std::error::Error for Error {}
