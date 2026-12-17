//! Écriture commune des imports (archive « toutes mes données », export Notion…).
//!
//! Même règle partout : **rien n'est écrasé**. Une page déjà présente (même identifiant) est
//! laissée telle quelle, les pages racines de l'import arrivent dans un dossier créé pour
//! l'occasion, tout est écrit dans une transaction (à ouvrir par l'appelant) et une pièce jointe
//! déjà présente n'est jamais remplacée.
//!
//! Seule exception, à la demande de l'utilisateur : un réimport qui met à jour les pages déjà
//! importées, version d'avant gardée ([`reimport`]).

pub mod images;
pub mod metadata;
pub mod reimport;

use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

use chrono::{DateTime, Utc};
use serde_json::Value;

use crate::{is_attachment_id, NewPage, Page, PageKind, Result, SqliteStore};

/// Page à importer. Les dates absentes prennent l'heure de l'import.
#[derive(Debug, Clone, PartialEq)]
pub struct ImportedPage {
    pub id: String,
    pub parent_id: Option<String>,
    pub title: String,
    pub icon: Option<String>,
    pub cover: Option<Value>,
    pub kind: PageKind,
    pub content: Value,
    /// Schéma du contenu (`content::FIRST_SCHEMA` hors archive d'une version plus récente).
    pub schema: u16,
    pub position: f64,
    pub created_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}

/// Dossier d'accueil des pages racines, créé seulement si au moins une page y arrive.
#[derive(Debug, Clone, Copy)]
pub struct ImportFolder<'a> {
    pub title: &'a str,
    pub icon: &'a str,
    /// Espace du dossier (E1.3) ; `None` : l'espace par défaut. Ses pages le suivent.
    pub space: Option<&'a str>,
}

/// Bilan de l'écriture.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Written {
    pub pages: usize,
    /// Pages déjà présentes, laissées telles quelles.
    pub skipped: usize,
    pub folder_id: Option<String>,
}

/// Parents avant enfants, pour que chaque page trouve son parent déjà écrit. Une page dont le
/// parent ne fait pas partie de l'import garde ce parent (il est peut-être déjà dans la base).
pub(crate) fn parents_first(pages: Vec<ImportedPage>) -> Vec<ImportedPage> {
    let ids: HashSet<String> = pages.iter().map(|p| p.id.clone()).collect();
    let mut children: HashMap<Option<String>, Vec<ImportedPage>> = HashMap::new();
    for page in pages {
        let parent = page.parent_id.clone().filter(|p| ids.contains(p));
        children.entry(parent).or_default().push(page);
    }
    let mut ordered = Vec::new();
    let mut queue = vec![None];
    while let Some(parent) = queue.pop() {
        for page in children.remove(&parent).unwrap_or_default() {
            queue.push(Some(page.id.clone()));
            ordered.push(page);
        }
    }
    // Pages restées hors de l'arbre (cycle dans les données) : à la racine de l'import.
    for (_, rest) in children {
        ordered.extend(rest.into_iter().map(|mut p| {
            p.parent_id = None;
            p
        }));
    }
    ordered
}

/// Écrit les pages sans rien écraser. À appeler dans [`SqliteStore::transaction`] : tout est
/// importé, ou rien.
pub fn write_pages(store: &SqliteStore, pages: Vec<ImportedPage>, folder: ImportFolder<'_>) -> Result<Written> {
    write_pages_inner(store, pages, folder, false)
}

/// Comme [`write_pages`] ; `track` : l'empreinte de chaque page écrite est notée, pour qu'un
/// réimport sache plus tard si elle a été modifiée ([`reimport`]).
pub(crate) fn write_pages_inner(
    store: &SqliteStore,
    pages: Vec<ImportedPage>,
    folder: ImportFolder<'_>,
    track: bool,
) -> Result<Written> {
    write_pages_with(store, pages, folder, track, &mut |store, page| store.import_page(page))
}

/// Comme [`write_pages_inner`] ; `write` écrit chaque page retenue (absente d'ici, parent décidé),
/// à la place de [`SqliteStore::import_page`] : l'archive y repose les états Yjs d'un tableau
/// blanc avec sa page (#656). Une page déjà présente n'y passe jamais.
pub(crate) fn write_pages_with(
    store: &SqliteStore,
    pages: Vec<ImportedPage>,
    folder: ImportFolder<'_>,
    track: bool,
    write: &mut dyn FnMut(&SqliteStore, &Page) -> Result<()>,
) -> Result<Written> {
    let mut written = Written::default();
    let mut imported: HashSet<String> = HashSet::new();
    let now = Utc::now();
    for page in parents_first(pages) {
        // Déjà présente : par son identifiant, sans lire toutes les pages.
        if page.id.is_empty() || imported.contains(&page.id) || store.page_exists(&page.id)? {
            written.skipped += 1;
            continue;
        }
        // Parent connu (importé à l'instant ou déjà dans la base) : gardé ; sinon, le dossier.
        let known = match &page.parent_id {
            Some(parent) => imported.contains(parent) || store.page_exists(parent)?,
            None => false,
        };
        let source_parent = page.parent_id.clone();
        let parent_id = match page.parent_id.filter(|_| known) {
            Some(parent) => parent,
            None => match &written.folder_id {
                Some(id) => id.clone(),
                None => {
                    let created = store.create_page_in_space(
                        NewPage {
                            parent_id: None,
                            title: folder.title.into(),
                            icon: Some(folder.icon.into()),
                            kind: PageKind::Folder,
                        },
                        folder.space,
                    )?;
                    written.folder_id = Some(created.id.clone());
                    created.id
                }
            },
        };
        let hash = (track && page.kind != PageKind::Folder).then(|| reimport::fingerprint(&page.title, &page.content));
        write(
            store,
            &Page {
                id: page.id.clone(),
                parent_id: Some(parent_id),
                title: page.title,
                icon: page.icon,
                cover: page.cover,
                kind: page.kind,
                content: page.content,
                schema: page.schema,
                position: page.position,
                created_at: page.created_at.unwrap_or(now),
                updated_at: page.updated_at.unwrap_or(now),
            },
        )?;
        if track {
            store.record_import(&page.id, hash.as_ref(), source_parent.as_deref())?;
        }
        imported.insert(page.id);
        written.pages += 1;
    }
    Ok(written)
}

/// Met à jour des pages déjà présentes (réimport **confirmé** par l'utilisateur) : titre, icône et
/// contenu seulement ; la page garde sa place dans l'arborescence. À appeler dans une transaction.
/// Renvoie le nombre de pages mises à jour. Une page disparue entre-temps est ignorée, comme une
/// page reçue d'un autre appareil qui attend encore son journal (#646) : elle ne s'écrit pas
/// avant son arrivée, et le réimport continue sans elle.
pub fn update_pages(store: &SqliteStore, pages: Vec<ImportedPage>) -> Result<usize> {
    let mut updated = 0;
    for page in pages {
        if !store.page_exists(&page.id)? || store.doc_awaiting(&page.id)? == Some(true) {
            continue;
        }
        // Import par-dessus une page : version d'avant (ADR 0018 §2).
        store.version_before(&page.id, crate::versions::VersionOrigin::BeforeImport)?;
        store.update_page(
            &page.id,
            crate::PagePatch {
                title: Some(page.title),
                icon: Some(page.icon),
                content: Some(page.content),
                ..Default::default()
            },
        )?;
        updated += 1;
    }
    Ok(updated)
}

/// Pièce jointe importée d'une archive, au plus (une vidéo peut être lourde, mais une archive
/// piégée de quelques Mo ne doit pas remplir le disque en se décompressant).
pub const MAX_IMPORTED_FILE: u64 = 4 * 1024 * 1024 * 1024;
/// Fichier JSON ou texte lu d'une archive, au plus (gardé en mémoire).
pub const MAX_IMPORTED_TEXT: u64 = 1024 * 1024 * 1024;

/// Erreur d'un fichier d'archive qui dépasse sa limite une fois décompressé.
fn too_large() -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, "fichier d'archive trop volumineux")
}

/// Lit au plus `limit` octets : au-delà, erreur. La taille annoncée par l'archive n'est pas
/// crue, c'est la décompression réelle qui est bornée.
pub fn read_limited(reader: &mut dyn Read, limit: u64) -> std::io::Result<Vec<u8>> {
    let mut data = Vec::new();
    reader.take(limit + 1).read_to_end(&mut data)?;
    if data.len() as u64 > limit {
        return Err(too_large());
    }
    Ok(data)
}

/// Copie une pièce jointe dans le dossier, sans rien écraser. `false` si l'identifiant ferait
/// sortir du dossier ou si le fichier est déjà là.
pub fn copy_attachment(dir: &Path, id: &str, reader: &mut dyn Read) -> std::io::Result<bool> {
    if !is_attachment_id(id) {
        return Ok(false);
    }
    std::fs::create_dir_all(dir)?;
    let target = dir.join(id);
    if target.exists() {
        // Déjà là (même image, même fichier d'un import, image d'un allègement) : il est réutilisé
        // tel quel, mais sa date est remise à maintenant. Écrit hors de l'écrivain, avant la page qui
        // le citera, il redevient « récent » : un retrait en attente (M2.3) ne l'efface pas entre
        // les deux. Si la date ne se pose pas (retiré entre-temps, droits), il est réécrit.
        let touched = std::fs::OpenOptions::new()
            .write(true)
            .open(&target)
            .and_then(|file| file.set_modified(std::time::SystemTime::now()));
        if touched.is_ok() {
            return Ok(false);
        }
    }
    // Écriture dans un fichier voisin renommé à la fin : jamais de pièce jointe tronquée.
    let partial = dir.join(format!(".{id}.partiel"));
    let result = (|| {
        let mut out = std::fs::File::create(&partial)?;
        if std::io::copy(&mut reader.take(MAX_IMPORTED_FILE + 1), &mut out)? > MAX_IMPORTED_FILE {
            return Err(too_large());
        }
        out.sync_all()?;
        std::fs::rename(&partial, &target)
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&partial);
    }
    result.map(|()| true)
}

/// Identifiant d'une nouvelle pièce jointe : `uuid.ext`, comme `attachments_save`.
pub fn new_attachment_id(original_name: &str) -> String {
    let extension: String = original_name
        .rsplit_once('.')
        .map(|(_, ext)| {
            ext.chars()
                .filter(char::is_ascii_alphanumeric)
                .take(8)
                .collect::<String>()
        })
        .unwrap_or_default()
        .to_ascii_lowercase();
    let id = uuid::Uuid::new_v4();
    if extension.is_empty() {
        id.to_string()
    } else {
        format!("{id}.{extension}")
    }
}

/// Identifiant d'une pièce jointe tiré de `key` (ce qui désigne le fichier dans sa source : son
/// chemin, sa taille, sa somme de contrôle) : le même fichier, le même identifiant à chaque
/// import, donc ni copie en double ni page différente pour un réimport de la même source.
pub fn stable_attachment_id(key: &str, original_name: &str) -> String {
    let random = new_attachment_id(original_name);
    let extension = random.split_once('.').map(|(_, ext)| ext);
    let id = uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, format!("inkoi-attachment:{key}").as_bytes());
    match extension {
        Some(extension) => format!("{id}.{extension}"),
        None => id.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page(id: &str, parent: Option<&str>) -> ImportedPage {
        ImportedPage {
            id: id.into(),
            parent_id: parent.map(Into::into),
            title: id.into(),
            icon: None,
            cover: None,
            kind: PageKind::Document,
            content: json!(null),
            schema: crate::content::FIRST_SCHEMA,
            position: 1.0,
            created_at: None,
            updated_at: None,
        }
    }

    const FOLDER: ImportFolder<'static> = ImportFolder {
        title: "Import",
        icon: "📥",
        space: None,
    };

    #[test]
    fn rien_n_est_ecrase_et_les_parents_connus_sont_gardes() {
        let store = SqliteStore::open_in_memory().unwrap();
        let kept = store
            .create_page(NewPage {
                parent_id: None,
                title: "Existante".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        let written = store
            .transaction(|s| {
                write_pages(
                    s,
                    vec![
                        page("enfant", Some("racine")),
                        page("racine", None),
                        page(&kept.id, None),
                        page("sous-existante", Some(&kept.id)),
                        page("orpheline", Some("absente")),
                    ],
                    FOLDER,
                )
            })
            .unwrap();
        assert_eq!((written.pages, written.skipped), (4, 1));
        let folder = written.folder_id.unwrap();
        assert_eq!(store.get_page(&kept.id).unwrap().title, "Existante");
        assert_eq!(
            store.get_page("racine").unwrap().parent_id.as_deref(),
            Some(folder.as_str())
        );
        assert_eq!(store.get_page("enfant").unwrap().parent_id.as_deref(), Some("racine"));
        assert_eq!(
            store.get_page("sous-existante").unwrap().parent_id.as_deref(),
            Some(kept.id.as_str())
        );
        assert_eq!(
            store.get_page("orpheline").unwrap().parent_id.as_deref(),
            Some(folder.as_str())
        );
    }

    #[test]
    fn mise_a_jour_confirmee_garde_la_place() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .transaction(|s| write_pages(s, vec![page("a", None)], FOLDER))
            .unwrap();
        let before = store.get_page("a").unwrap();
        let mut next = page("a", Some("ailleurs"));
        next.title = "Nouveau titre".into();
        next.content = json!({ "type": "doc" });
        let updated = store
            .transaction(|s| update_pages(s, vec![next, page("absente", None)]))
            .unwrap();
        assert_eq!(updated, 1);
        let after = store.get_page("a").unwrap();
        assert_eq!(
            (after.title.as_str(), &after.content),
            ("Nouveau titre", &json!({ "type": "doc" }))
        );
        assert_eq!(after.parent_id, before.parent_id);
    }

    #[test]
    fn mise_a_jour_confirmee_passe_une_page_qui_attend_son_journal() {
        let store = SqliteStore::open_in_memory().unwrap();
        store
            .transaction(|s| write_pages(s, vec![page("a", None), page("b", None)], FOLDER))
            .unwrap();
        // Page reçue d'un autre appareil avant son journal (#646) : elle ne s'écrit pas encore.
        store.await_doc_state("a").unwrap();
        let before = store.get_page("a").unwrap();
        let next = |id: &str| {
            let mut next = page(id, None);
            next.title = "Nouveau titre".into();
            next
        };
        let updated = store
            .transaction(|s| update_pages(s, vec![next("a"), next("b")]))
            .unwrap();
        assert_eq!(updated, 1);
        assert_eq!(store.get_page("a").unwrap().title, before.title);
        assert_eq!(store.get_page("b").unwrap().title, "Nouveau titre");
    }

    #[test]
    fn aucun_dossier_si_rien_n_arrive() {
        let store = SqliteStore::open_in_memory().unwrap();
        let written = store.transaction(|s| write_pages(s, vec![], FOLDER)).unwrap();
        assert_eq!(written, Written::default());
        assert!(store.list_pages().unwrap().is_empty());
    }

    #[test]
    fn pieces_jointes_jamais_ecrasees() {
        let dir = std::env::temp_dir().join(format!("notylus-import-{}", uuid::Uuid::new_v4().simple()));
        assert!(copy_attachment(&dir, "a.png", &mut &b"un"[..]).unwrap());
        assert!(!copy_attachment(&dir, "a.png", &mut &b"deux"[..]).unwrap());
        assert!(!copy_attachment(&dir, "../evasion", &mut &b"x"[..]).unwrap());
        assert_eq!(std::fs::read(dir.join("a.png")).unwrap(), b"un");
        assert!(new_attachment_id("Mon fichier.PDF").ends_with(".pdf"));
        assert!(is_attachment_id(&new_attachment_id("sans extension")));
        // Identifiant stable : le même fichier le retrouve, un fichier changé en reçoit un autre.
        let stable = stable_attachment_id("craft:a/Plan.PDF:8:1234", "a/Plan.PDF");
        assert_eq!(stable, stable_attachment_id("craft:a/Plan.PDF:8:1234", "a/Plan.PDF"));
        assert_ne!(stable, stable_attachment_id("craft:a/Plan.PDF:9:5678", "a/Plan.PDF"));
        assert!(stable.ends_with(".pdf") && is_attachment_id(&stable));
        assert!(is_attachment_id(&stable_attachment_id(
            "craft:sans extension:1:2",
            "sans extension"
        )));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn archive_reads_are_bounded() {
        assert_eq!(read_limited(&mut &b"abc"[..], 3).unwrap(), b"abc");
        assert!(read_limited(&mut &b"abcd"[..], 3).is_err());
        // Une source sans fin (bombe de décompression) s'arrête à la limite.
        assert!(read_limited(&mut std::io::repeat(0), 1024).is_err());
    }
}
