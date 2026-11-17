use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Type de page : document à blocs (façon Notion/Craft), carnet manuscrit
/// (façon GoodNotes), base de données, tableur, dossier, diagramme (organigrammes, flux…) ou
/// portfolio (collection d'images, vidéos, liens et fichiers).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PageKind {
    Document,
    Notebook,
    Database,
    Spreadsheet,
    Folder,
    /// Contenu `DiagramContent` versionné (`docs/formats/diagram.md`).
    Diagram,
    /// Contenu `PortfolioContent` versionné (`docs/formats/portfolio.md`).
    Portfolio,
}

impl PageKind {
    pub fn as_str(self) -> &'static str {
        match self {
            PageKind::Document => "document",
            PageKind::Notebook => "notebook",
            PageKind::Database => "database",
            PageKind::Spreadsheet => "spreadsheet",
            PageKind::Folder => "folder",
            PageKind::Diagram => "diagram",
            PageKind::Portfolio => "portfolio",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "notebook" => PageKind::Notebook,
            "database" => PageKind::Database,
            "spreadsheet" => PageKind::Spreadsheet,
            "folder" => PageKind::Folder,
            "diagram" => PageKind::Diagram,
            "portfolio" => PageKind::Portfolio,
            _ => PageKind::Document,
        }
    }
}

/// Page complète, contenu inclus.
///
/// `content` est un JSON opaque pour le cœur : document ProseMirror pour les
/// documents, `NotebookContent` pour les carnets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    /// Image de couverture (dégradé, couleur ou image), JSON opaque pour le cœur.
    #[serde(default)]
    pub cover: Option<serde_json::Value>,
    pub kind: PageKind,
    pub content: serde_json::Value,
    pub position: f64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Version légère d'une page pour l'arborescence de la barre latérale.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSummary {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    pub kind: PageKind,
    pub position: f64,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPage {
    pub parent_id: Option<String>,
    #[serde(default)]
    pub title: String,
    pub icon: Option<String>,
    pub kind: PageKind,
}

/// Mise à jour partielle : seuls les champs présents sont modifiés.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PagePatch {
    pub title: Option<String>,
    /// `Some(None)` retire l'icône.
    #[serde(default, with = "double_option")]
    pub icon: Option<Option<String>>,
    /// `Some(None)` remonte la page à la racine.
    #[serde(default, with = "double_option")]
    pub parent_id: Option<Option<String>>,
    /// Absent : inchangé. `null` (`Some(Value::Null)`) : page vierge, par exemple pour repartir
    /// d'un contenu neuf après une quarantaine.
    #[serde(default, deserialize_with = "present")]
    pub content: Option<serde_json::Value>,
    pub position: Option<f64>,
    /// `Some(None)` retire la couverture.
    #[serde(default, with = "double_option")]
    pub cover: Option<Option<serde_json::Value>>,
}

/// Métadonnées d'une page (table `page_meta`, ADR 0003) : hors du contenu, pour être lues sans
/// l'ouvrir (accueil, épinglés, filtres).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMeta {
    pub page_id: String,
    pub pinned: bool,
    /// Étiquettes sans doublon (casse ignorée), dans l'ordre choisi.
    pub tags: Vec<String>,
    /// Apparence propre à la page (papier, police, accent…), JSON opaque pour le cœur.
    pub appearance: Option<serde_json::Value>,
}

/// Mise à jour partielle des métadonnées : seuls les champs présents changent.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMetaPatch {
    pub pinned: Option<bool>,
    pub tags: Option<Vec<String>>,
    /// `Some(None)` retire l'apparence propre.
    #[serde(default, with = "double_option")]
    pub appearance: Option<Option<serde_json::Value>>,
}

/// Page mise à la corbeille, avec ses sous-pages (`pages` les compte toutes).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrashEntry {
    pub page_id: String,
    /// Parent au moment de la suppression ; à la restauration, la racine s'il a disparu.
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    pub kind: PageKind,
    pub pages: usize,
    pub deleted_at: DateTime<Utc>,
}

/// État de synchronisation d'une page sur cet appareil.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SyncRow {
    pub page_id: String,
    /// Vecteur de versions (JSON) de la dernière version échangée.
    pub vv: String,
    /// Empreinte du contenu de cette version.
    pub hash: String,
    /// `updated_at` local à ce moment : une page plus récente a peut-être changé.
    pub updated_at: String,
    /// La page a été supprimée (localement ou par un autre appareil).
    pub deleted: bool,
}

/// Distingue « champ absent » de « champ à null » lors de la désérialisation.
/// Valeur présente, même `null` : `Some(Value::Null)` plutôt que `None`.
fn present<'de, D>(deserializer: D) -> Result<Option<serde_json::Value>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    serde_json::Value::deserialize(deserializer).map(Some)
}

mod double_option {
    use serde::{Deserialize, Deserializer};

    pub fn deserialize<'de, T, D>(deserializer: D) -> Result<Option<Option<T>>, D::Error>
    where
        T: Deserialize<'de>,
        D: Deserializer<'de>,
    {
        Option::<T>::deserialize(deserializer).map(Some)
    }
}

/// Identifiant de pièce jointe (`uuid.ext`) : aucun chemin ne peut sortir du dossier.
pub fn is_attachment_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('.')
        && !id.contains("..")
        && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'.')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patch_distinguishes_absent_and_null_content() {
        let absent: PagePatch = serde_json::from_str(r#"{"title":"x"}"#).unwrap();
        assert_eq!(absent.content, None);
        let null: PagePatch = serde_json::from_str(r#"{"content":null}"#).unwrap();
        assert_eq!(null.content, Some(serde_json::Value::Null));
    }

    #[test]
    fn page_kind_roundtrip() {
        for kind in [
            PageKind::Document,
            PageKind::Notebook,
            PageKind::Database,
            PageKind::Spreadsheet,
            PageKind::Folder,
            PageKind::Diagram,
            PageKind::Portfolio,
        ] {
            assert_eq!(PageKind::parse(kind.as_str()), kind);
            assert_eq!(serde_json::to_value(kind).unwrap(), kind.as_str());
        }
    }

    #[test]
    fn patch_distinguishes_missing_and_null() {
        let patch: PagePatch = serde_json::from_str(r#"{"icon": null}"#).unwrap();
        assert_eq!(patch.icon, Some(None));
        assert_eq!(patch.parent_id, None);
    }
}
