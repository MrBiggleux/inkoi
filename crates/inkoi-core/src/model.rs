use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Type de page : document à blocs (façon Notion/Craft), carnet manuscrit
/// (façon GoodNotes), base de données, tableur, dossier, diagramme (organigrammes, flux…) ou
/// portfolio (collection d'images, vidéos, liens et fichiers).
///
/// `Unknown` garde le nom d'un type venu d'une version plus récente (synchronisation, archive) :
/// la page reste listée, déplaçable et renommable, mais son contenu n'est jamais réécrit
/// (`CoreError::ReadOnlyContent`, #94). Sérialisé comme une simple chaîne.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum PageKind {
    Document,
    Notebook,
    Database,
    Spreadsheet,
    Folder,
    /// Contenu `DiagramContent` versionné (`docs/formats/diagram.md`).
    Diagram,
    /// Tableau blanc infini (ADR 0023) : contenu `WhiteboardContent` (`docs/formats/whiteboard.md`),
    /// rangé par régions (`whiteboard.rs`).
    Whiteboard,
    /// Contenu `PortfolioContent` versionné (`docs/formats/portfolio.md`).
    Portfolio,
    /// Projet Livre (ADR 0016) : contenu `BookContent`, la mise en page (`docs/formats/book.md`) ;
    /// ses parties sont des documents enfants.
    Book,
    /// Projet (C2.1) : contenu `ProjectContent` (`docs/formats/project.md`) : état, dates,
    /// description, jalons et pages liées.
    Project,
    /// Tableau de bord (C6.1) : contenu `DashboardContent` (`docs/formats/dashboard.md`) : widgets
    /// placés sur une grille, chacun avec sa requête et son rendu.
    Dashboard,
    /// Type inconnu de cette version, conservé tel quel.
    Unknown(String),
}

impl PageKind {
    /// Types connus de cette version, dans l'ordre du menu « Nouveau ».
    pub const KNOWN: [PageKind; 11] = [
        PageKind::Document,
        PageKind::Notebook,
        PageKind::Database,
        PageKind::Spreadsheet,
        PageKind::Folder,
        PageKind::Diagram,
        PageKind::Whiteboard,
        PageKind::Portfolio,
        PageKind::Book,
        PageKind::Project,
        PageKind::Dashboard,
    ];

    pub fn as_str(&self) -> &str {
        match self {
            PageKind::Document => "document",
            PageKind::Notebook => "notebook",
            PageKind::Database => "database",
            PageKind::Spreadsheet => "spreadsheet",
            PageKind::Folder => "folder",
            PageKind::Diagram => "diagram",
            PageKind::Whiteboard => "whiteboard",
            PageKind::Portfolio => "portfolio",
            PageKind::Book => "book",
            PageKind::Project => "project",
            PageKind::Dashboard => "dashboard",
            PageKind::Unknown(kind) => kind,
        }
    }

    /// Type lu tel quel : un nom inconnu devient `Unknown` (jamais un document, qui serait
    /// réécrit par l'éditeur de documents).
    pub fn parse(value: &str) -> Self {
        match value {
            "document" => PageKind::Document,
            "notebook" => PageKind::Notebook,
            "database" => PageKind::Database,
            "spreadsheet" => PageKind::Spreadsheet,
            "folder" => PageKind::Folder,
            "diagram" => PageKind::Diagram,
            "whiteboard" => PageKind::Whiteboard,
            "portfolio" => PageKind::Portfolio,
            "book" => PageKind::Book,
            "project" => PageKind::Project,
            "dashboard" => PageKind::Dashboard,
            other => PageKind::Unknown(other.to_owned()),
        }
    }

    pub fn is_known(&self) -> bool {
        !matches!(self, PageKind::Unknown(_))
    }
}

impl Serialize for PageKind {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PageKind {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        Ok(PageKind::parse(&String::deserialize(deserializer)?))
    }
}

/// Côté TypeScript, les seuls types connus (`PageKind::KNOWN`) : un type inconnu arrive comme une
/// chaîne quelconque, que l'interface traite par `kindInfo` (#94).
#[cfg(test)]
impl ts_rs::TS for PageKind {
    type WithoutGenerics = Self;
    type OptionInnerType = Self;

    fn name(_: &ts_rs::Config) -> String {
        "PageKind".into()
    }

    fn inline(_: &ts_rs::Config) -> String {
        PageKind::KNOWN
            .iter()
            .map(|kind| format!("\"{}\"", kind.as_str()))
            .collect::<Vec<_>>()
            .join(" | ")
    }

    fn decl(cfg: &ts_rs::Config) -> String {
        format!("type PageKind = {};", Self::inline(cfg))
    }

    fn decl_concrete(cfg: &ts_rs::Config) -> String {
        Self::decl(cfg)
    }
}

/// Page complète, contenu inclus.
///
/// `content` est un JSON opaque pour le cœur : document ProseMirror pour les
/// documents, `NotebookContent` pour les carnets.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    /// Image de couverture (dégradé, couleur ou image), JSON opaque pour le cœur.
    #[serde(default)]
    #[cfg_attr(test, ts(type = "unknown"))]
    pub cover: Option<serde_json::Value>,
    pub kind: PageKind,
    #[cfg_attr(test, ts(type = "unknown"))]
    pub content: serde_json::Value,
    /// Schéma du contenu, posé par le cœur à chaque écriture (`content::schema_after`) ; 1 pour
    /// tout contenu d'avant #94.
    #[serde(default = "crate::content::first_schema")]
    pub schema: u16,
    pub position: f64,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

/// Version légère d'une page pour l'arborescence de la barre latérale.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageSummary {
    pub id: String,
    pub parent_id: Option<String>,
    /// Espace de la page (E1.3, ADR 0017), sous-pages comprises.
    #[serde(default)]
    pub space_id: String,
    pub title: String,
    pub icon: Option<String>,
    pub kind: PageKind,
    pub position: f64,
    pub updated_at: DateTime<Utc>,
}

#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewPage {
    pub parent_id: Option<String>,
    #[serde(default)]
    pub title: String,
    #[cfg_attr(test, ts(optional = nullable))]
    pub icon: Option<String>,
    pub kind: PageKind,
}

/// Mise à jour partielle : seuls les champs présents sont modifiés.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PagePatch {
    #[cfg_attr(test, ts(optional))]
    pub title: Option<String>,
    /// `Some(None)` retire l'icône.
    #[serde(default, with = "double_option")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub icon: Option<Option<String>>,
    /// `Some(None)` remonte la page à la racine.
    #[serde(default, with = "double_option")]
    #[cfg_attr(test, ts(optional, type = "string | null"))]
    pub parent_id: Option<Option<String>>,
    /// Absent : inchangé. `null` (`Some(Value::Null)`) : page vierge, par exemple pour repartir
    /// d'un contenu neuf après une quarantaine.
    #[serde(default, deserialize_with = "present")]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub content: Option<serde_json::Value>,
    #[cfg_attr(test, ts(optional))]
    pub position: Option<f64>,
    /// `Some(None)` retire la couverture.
    #[serde(default, with = "double_option")]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub cover: Option<Option<serde_json::Value>>,
}

/// Métadonnées d'une page (table `page_meta`, ADR 0003) : hors du contenu, pour être lues sans
/// l'ouvrir (accueil, épinglés, filtres).
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMeta {
    pub page_id: String,
    pub pinned: bool,
    /// Étiquettes sans doublon (casse ignorée), dans l'ordre choisi.
    pub tags: Vec<String>,
    /// Apparence propre à la page (papier, police, accent…), JSON opaque pour le cœur.
    #[cfg_attr(test, ts(type = "unknown"))]
    pub appearance: Option<serde_json::Value>,
    /// Description entre le titre et le contenu (#287). Absente des enregistrements qui n'en ont
    /// pas : les versions d'avant la lisent sans erreur.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(test, ts(optional))]
    pub description: Option<PageDescription>,
}

/// Description d'une page (#287) : texte Markdown léger (gras, italique, code, liens), affiché
/// sous le titre ou masqué.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDescription {
    pub text: String,
    #[serde(default)]
    pub hidden: bool,
}

/// Mise à jour partielle des métadonnées : seuls les champs présents changent.
#[cfg_attr(test, derive(ts_rs::TS))]
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageMetaPatch {
    #[cfg_attr(test, ts(optional))]
    pub pinned: Option<bool>,
    #[cfg_attr(test, ts(optional))]
    pub tags: Option<Vec<String>>,
    /// `Some(None)` retire l'apparence propre.
    #[serde(default, with = "double_option")]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub appearance: Option<Option<serde_json::Value>>,
    /// `Some(None)` retire la description.
    #[serde(default, with = "double_option")]
    #[cfg_attr(test, ts(optional, type = "PageDescription | null"))]
    pub description: Option<Option<PageDescription>>,
}

/// Page mise à la corbeille, avec ses sous-pages (`pages` les compte toutes).
#[cfg_attr(test, derive(ts_rs::TS))]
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

pub(crate) mod double_option {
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
        for kind in PageKind::KNOWN {
            assert_eq!(PageKind::parse(kind.as_str()), kind);
            assert_eq!(serde_json::to_value(&kind).unwrap(), kind.as_str());
            assert!(kind.is_known());
        }
        // Un type d'une version plus récente garde son nom, à l'aller comme au retour.
        let future: PageKind = serde_json::from_str(r#""slides""#).unwrap();
        assert_eq!(future, PageKind::Unknown("slides".into()));
        assert!(!future.is_known());
        assert_eq!(serde_json::to_string(&future).unwrap(), r#""slides""#);
    }

    #[test]
    fn patch_distinguishes_missing_and_null() {
        let patch: PagePatch = serde_json::from_str(r#"{"icon": null}"#).unwrap();
        assert_eq!(patch.icon, Some(None));
        assert_eq!(patch.parent_id, None);
    }
}
