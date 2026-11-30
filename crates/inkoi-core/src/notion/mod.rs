//! Import depuis Notion (épique C10).
//!
//! - [`export`] lit un export « Markdown & CSV » (ZIP, ZIP imbriqués compris) ;
//! - [`markdown`] et [`blocks`] convertissent le contenu en blocs de l'éditeur ;
//! - [`database`] convertit les bases (CSV) en bases d'Inkoi.
//!
//! L'import suit la règle commune (`crate::import`) : rien n'est écrasé, tout arrive dans un
//! dossier créé pour l'occasion, en une transaction. Ce qui ne se convertit pas reste dans la page
//! (en texte) et figure au [rapport](NotionReport) : rien n'est perdu en silence.

pub mod api;
pub mod blocks;
pub mod database;
pub mod export;
pub mod markdown;

use serde::Serialize;

pub use export::{import_export, plan, Plan};

/// Ce qui n'a pas pu être converti tel quel. Les libellés sont dans l'interface
/// (`describeImportIssue`), pour les traduire.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IssueCode {
    /// HTML inconnu, gardé en texte brut.
    HtmlKept,
    /// Lien relatif vers une page ou un fichier absent de l'export ; le texte est gardé.
    UnresolvedLink,
    /// Image ou fichier introuvable dans l'export.
    MissingFile,
    /// Image restée un fichier joint au lieu d'un bloc image : trop lourde pour être lue en
    /// mémoire (plus de 32 Mio).
    ImageAsAttachment,
    /// Image distante qui n'a pas pu être enregistrée (injoignable, refusée, trop lourde) : le
    /// bloc garde son adresse, et l'image dépend du réseau.
    RemoteImage,
    /// Étiquettes ou épingle d'une page importée qui n'ont pas pu être posées : la page est là.
    MetaNotApplied,
    /// Image gardée avec ses métadonnées (position GPS, appareil, auteur…), faute de savoir les
    /// retirer sans risque : format non pris en charge, fichier abîmé (ADR 0020 §2).
    MetadataKept,
    /// Texte qui n'était pas en UTF-8 : caractères illisibles remplacés.
    UnreadableText,
    /// CSV illisible : gardé tel quel dans un document.
    InvalidCsv,
    /// Fichier de l'export cité par aucune page : ajouté en pièce jointe.
    OrphanFile,
    /// Fichier texte trop gros pour être converti : gardé en pièce jointe.
    TooLarge,
    /// Bloc de l'API sans équivalent : son texte est gardé, avec son type.
    UnsupportedBlock,
    /// Vue d'une base reprise en partie (filtre « ou », date relative) ou pas du tout (formulaire,
    /// graphique, carte) : la base garde ses autres vues.
    ViewPartial,
    /// Réimport : page modifiée dans Inkoi depuis son import ; gardée telle quelle.
    KeptModified,
    /// Réimport : sous-page d'un import précédent absente de la source ; jamais supprimée.
    MissingInSource,
    /// Réimport : pièce jointe que la page mise à jour ne cite plus ; le fichier reste, avec la
    /// version d'avant l'import.
    AttachmentDropped,
    /// Export : ligne d'une base déjà importée (ajoutée ou remplie depuis) ; la base n'est pas
    /// réécrite, son contenu est gardé dans une page sous elle (lot R1.5).
    RowAsPage,
    /// Export : deux lignes de même titre que rien ne départage ; leurs contenus sont attribués
    /// dans l'ordre des fichiers (lot R1.5).
    RowAmbiguous,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportIssue {
    /// Titre de la page concernée.
    pub page: String,
    pub code: IssueCode,
    pub detail: String,
}

/// Au-delà, les remarques sont seulement comptées : le rapport reste lisible.
pub const MAX_ISSUES: usize = 300;

/// Bilan d'un import Notion, affiché à l'utilisateur.
#[derive(Debug, Clone, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotionReport {
    /// Pages créées (documents, dossiers et bases comprises).
    pub pages: usize,
    pub databases: usize,
    pub rows: usize,
    /// Pièces jointes copiées (les petites images sont incorporées aux pages).
    pub attachments: usize,
    /// Pages déjà importées (même identifiant Notion), laissées telles quelles.
    pub skipped: usize,
    /// Pages déjà importées mises à jour, à la demande de l'utilisateur.
    pub updated: usize,
    /// Réimport : identifiants des pages mises à jour (l'interface recharge celles qui sont
    /// ouvertes).
    pub updated_ids: Vec<String>,
    /// Réimport : pages gardées parce que modifiées dans Inkoi (nommées dans `issues`).
    pub kept: usize,
    /// Réimport : pages déjà à jour, ni réécrites ni versionnées.
    pub unchanged: usize,
    /// Dossier « Importé de Notion » qui reçoit les pages racines.
    pub folder_id: Option<String>,
    pub issues: Vec<ImportIssue>,
    /// Remarques au-delà de [`MAX_ISSUES`], comptées seulement.
    pub issues_omitted: usize,
}

impl NotionReport {
    pub fn issue(&mut self, page: &str, code: IssueCode, detail: String) {
        // Une image gardée avec ses métadonnées touche à la vie privée : cette remarque a sa propre
        // réserve, et n'est pas omise parce que le rapport est déjà plein d'autres remarques.
        let room = if code == IssueCode::MetadataKept {
            self.issues.iter().filter(|issue| issue.code == code).count() < MAX_ISSUES
        } else {
            self.issues.len() < MAX_ISSUES
        };
        if room {
            self.issues.push(ImportIssue {
                page: page.to_owned(),
                code,
                detail,
            });
        } else {
            self.issues_omitted += 1;
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum NotionError {
    #[error("ce fichier n'est pas un export Notion (Markdown & CSV)")]
    NotAnExport,
    #[error("lecture ou écriture : {0}")]
    Io(#[from] std::io::Error),
    #[error("export illisible : {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error(transparent)]
    Core(#[from] crate::CoreError),
}

pub type Result<T> = std::result::Result<T, NotionError>;

/// Identifiant Notion (32 chiffres hexadécimaux, avec ou sans tirets) mis en forme d'UUID : il
/// sert d'identifiant à la page importée, pour qu'un second import ne la duplique pas.
pub fn page_id(notion_id: &str) -> Option<String> {
    let hex: String = notion_id.chars().filter(|c| *c != '-').collect();
    if hex.len() != 32 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return None;
    }
    let hex = hex.to_ascii_lowercase();
    Some(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    ))
}

/// Titre et identifiant Notion d'un nom de fichier sans extension (`Réunion 1a2b…`).
pub fn split_title(stem: &str) -> (String, Option<String>) {
    let stem = stem.trim();
    if let Some(id) = page_id(stem) {
        return (String::new(), Some(id));
    }
    if let Some((title, tail)) = stem.rsplit_once(' ') {
        if let Some(id) = page_id(tail) {
            return (title.trim().to_owned(), Some(id));
        }
    }
    (stem.to_owned(), None)
}

#[cfg(test)]
mod report_tests {
    use super::*;

    /// Une image gardée avec ses métadonnées est dite même quand le rapport est déjà plein.
    #[test]
    fn la_remarque_sur_les_metadonnees_n_est_pas_omise() {
        let mut report = NotionReport::default();
        for n in 0..MAX_ISSUES + 5 {
            report.issue("Page", IssueCode::MissingFile, format!("fichier {n}"));
        }
        assert_eq!((report.issues.len(), report.issues_omitted), (MAX_ISSUES, 5));
        report.issue("Page", IssueCode::MetadataKept, "photo.avif".into());
        assert_eq!(
            report.issues.last().map(|issue| issue.code),
            Some(IssueCode::MetadataKept)
        );
        assert_eq!(report.issues_omitted, 5);
        // Elle a sa propre limite.
        for n in 0..MAX_ISSUES + 3 {
            report.issue("Page", IssueCode::MetadataKept, format!("image {n}"));
        }
        assert_eq!((report.issues.len(), report.issues_omitted), (2 * MAX_ISSUES, 9));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titres_et_identifiants() {
        assert_eq!(
            split_title("Réunion d'équipe 0123456789abcdef0123456789ABCDEF"),
            (
                "Réunion d'équipe".into(),
                Some("01234567-89ab-cdef-0123-456789abcdef".into())
            )
        );
        assert_eq!(split_title("Sans identifiant"), ("Sans identifiant".into(), None));
        assert_eq!(split_title("0123456789abcdef0123456789abcdef").0, "");
        assert_eq!(page_id("pas-un-id"), None);
    }
}
