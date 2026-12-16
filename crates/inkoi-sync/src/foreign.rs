//! Fichiers étrangers au coffre (#171) : copies en conflit laissées par l'outil de
//! synchronisation (QSync, OneDrive, Syncthing, Nextcloud…), dossiers en double, fichiers posés
//! à la main.
//!
//! Chaque appareil n'écrit que dans son dossier, si bien qu'un outil de synchronisation ne devrait
//! jamais voir deux appareils modifier le même fichier. Il peut pourtant créer une copie quand il
//! confond deux états d'un même fichier (dossier copié à la main, horloges décalées, reprise après
//! une coupure) : « 3f…a1(1).enc », « device-PC.enc », « x.sync-conflict-20261124-….enc ». Inkoi
//! les ignore (leur nom ne correspond à aucun objet), mais leur présence signale un outil mal
//! réglé. Plutôt que de deviner les motifs de chaque outil, on liste ce que le coffre contient
//! hors de ses noms attendus : tout le reste est étranger.
//!
//! Ignorés : les fichiers cachés (temporaires d'Inkoi `.nom.tmp`, `.DS_Store`, dossiers de
//! service des outils) et les fichiers du système (`desktop.ini`, `Thumbs.db`).

use std::path::Path;

use serde::Serialize;

use crate::engine::{
    is_device_id, ATTACHMENTS_DIR, DEVICES_DIR, DEVICE_FILE, HEADER_FILE, JOURNAL_KEYS_FILE, PAGES_DIR,
    RENAMED_HEADER_FILE, SPACES_FILE,
};
use crate::journal::{parse_name, DOCS_DIR};
use crate::versions::VERSIONS_DIR;

/// Nombre de chemins gardés pour l'affichage ; le total compte tout.
pub const FOREIGN_SAMPLE: usize = 20;

/// Fichiers et dossiers étrangers au coffre.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ForeignFiles {
    /// Nombre d'entrées étrangères (un dossier étranger compte pour une, sans son contenu).
    pub total: usize,
    /// Les premières, en chemins relatifs au coffre (`devices/…/pages/…(1).enc`), triées.
    pub sample: Vec<String>,
}

impl ForeignFiles {
    fn push(&mut self, path: String) {
        self.total += 1;
        self.sample.push(path);
    }
}

/// Nom HMAC d'un objet : 32 chiffres hexadécimaux en minuscules.
fn is_object_name(name: &str) -> bool {
    name.len() == 32 && name.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn is_sealed_object(name: &str) -> bool {
    name.strip_suffix(".enc").is_some_and(is_object_name)
}

/// Entrées ignorées : cachées ou propres au système de fichiers.
pub(crate) fn ignored(name: &str) -> bool {
    name.starts_with('.') || matches!(name.to_lowercase().as_str(), "desktop.ini" | "thumbs.db" | "icon\r")
}

/// Entrées d'un dossier : (nom, est un dossier) ; les noms non UTF-8 sont étrangers d'office.
fn entries(dir: &Path) -> Vec<(String, bool)> {
    let Ok(read) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    read.flatten()
        .map(|e| {
            let is_dir = e.file_type().is_ok_and(|t| t.is_dir());
            (e.file_name().to_string_lossy().into_owned(), is_dir)
        })
        .filter(|(name, _)| !ignored(name))
        .collect()
}

/// Parcourt le coffre et liste ce qui n'y a pas sa place. Lecture seule ; un dossier illisible est
/// passé. Coût : une lecture de dossier par appareil, par document Yjs et pour les pièces jointes.
pub fn foreign_files(root: &Path) -> ForeignFiles {
    let mut found = ForeignFiles::default();
    for (name, is_dir) in entries(root) {
        let expected = match name.as_str() {
            HEADER_FILE | RENAMED_HEADER_FILE => !is_dir,
            DEVICES_DIR | ATTACHMENTS_DIR => is_dir,
            _ => false,
        };
        if !expected {
            found.push(name);
        }
    }
    for (name, is_dir) in entries(&root.join(ATTACHMENTS_DIR)) {
        if is_dir || !is_sealed_object(&name) {
            found.push(format!("{ATTACHMENTS_DIR}/{name}"));
        }
    }
    for (device, is_dir) in entries(&root.join(DEVICES_DIR)) {
        let base = format!("{DEVICES_DIR}/{device}");
        if !is_dir || !is_device_id(&device) {
            found.push(base);
            continue;
        }
        let dir = root.join(DEVICES_DIR).join(&device);
        for (name, is_dir) in entries(&dir) {
            let expected = match name.as_str() {
                DEVICE_FILE
                | SPACES_FILE
                | JOURNAL_KEYS_FILE
                | crate::removals::REMOVED_FILE
                | crate::decor::DECOR_LIBRARY_FILE => !is_dir,
                PAGES_DIR | DOCS_DIR | VERSIONS_DIR => is_dir,
                _ => false,
            };
            if !expected {
                found.push(format!("{base}/{name}"));
            }
        }
        for (name, is_dir) in entries(&dir.join(PAGES_DIR)) {
            if is_dir || !is_sealed_object(&name) {
                found.push(format!("{base}/{PAGES_DIR}/{name}"));
            }
        }
        // Versions nommées (V1.6) : versions/<page>/<version>.enc.
        for (page, is_dir) in entries(&dir.join(VERSIONS_DIR)) {
            if !is_dir || !is_object_name(&page) {
                found.push(format!("{base}/{VERSIONS_DIR}/{page}"));
                continue;
            }
            for (name, is_dir) in entries(&dir.join(VERSIONS_DIR).join(&page)) {
                if is_dir || !is_sealed_object(&name) {
                    found.push(format!("{base}/{VERSIONS_DIR}/{page}/{name}"));
                }
            }
        }
        for (doc, is_dir) in entries(&dir.join(DOCS_DIR)) {
            if !is_dir || !is_object_name(&doc) {
                found.push(format!("{base}/{DOCS_DIR}/{doc}"));
                continue;
            }
            for (name, is_dir) in entries(&dir.join(DOCS_DIR).join(&doc)) {
                if is_dir || parse_name(&name).is_none() {
                    found.push(format!("{base}/{DOCS_DIR}/{doc}/{name}"));
                }
            }
        }
    }
    found.sample.sort();
    found.sample.truncate(FOREIGN_SAMPLE);
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    fn touch(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }

    #[test]
    fn un_coffre_propre_n_a_rien_d_etranger() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let device = "0123456789abcdef0123456789abcdef";
        let object = "fedcba9876543210fedcba9876543210";
        touch(&root.join(HEADER_FILE));
        touch(&root.join(ATTACHMENTS_DIR).join(format!("{object}.enc")));
        let base = root.join(DEVICES_DIR).join(device);
        for name in [DEVICE_FILE, SPACES_FILE, JOURNAL_KEYS_FILE] {
            touch(&base.join(name));
        }
        touch(&base.join(PAGES_DIR).join(format!("{object}.enc")));
        touch(&base.join(DOCS_DIR).join(object).join("000000000000002a.enc"));
        touch(&base.join(DOCS_DIR).join(object).join("s000000000000002a.enc"));
        touch(&base.join(VERSIONS_DIR).join(object).join(format!("{object}.enc")));
        // Temporaires d'Inkoi, fichiers du système et dossiers de service : ignorés.
        touch(&base.join(PAGES_DIR).join(format!(".{object}.enc.1234.tmp")));
        touch(&root.join(".DS_Store"));
        touch(&root.join("desktop.ini"));
        touch(&root.join(".qsync").join("meta"));
        assert_eq!(foreign_files(root), ForeignFiles::default());
    }

    #[test]
    fn copies_en_conflit_reperees() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let device = "0123456789abcdef0123456789abcdef";
        let object = "fedcba9876543210fedcba9876543210";
        touch(&root.join(HEADER_FILE));
        // QSync, OneDrive, Syncthing, Nextcloud : chacun sa façon de nommer la copie.
        touch(&root.join("notylus-sync (1).json"));
        let base = root.join(DEVICES_DIR).join(device);
        touch(&base.join(PAGES_DIR).join(format!("{object}(1).enc")));
        touch(&base.join("device-MacBook.enc"));
        touch(
            &base
                .join(DOCS_DIR)
                .join(object)
                .join("000000000000002a.sync-conflict-20261124-101010-ABCDEF.enc"),
        );
        touch(
            &root
                .join(ATTACHMENTS_DIR)
                .join(format!("{object} (conflicted copy).enc")),
        );
        // Dossier d'appareil dupliqué : compté une fois, sans son contenu.
        touch(&root.join(DEVICES_DIR).join(format!("{device} (1)")).join(DEVICE_FILE));
        let found = foreign_files(root);
        assert_eq!(found.total, 6, "{found:?}");
        assert_eq!(
            found.sample[0],
            format!("{ATTACHMENTS_DIR}/{object} (conflicted copy).enc")
        );
        assert!(found.sample.contains(&"notylus-sync (1).json".to_owned()));
        assert!(found.sample.contains(&format!("{DEVICES_DIR}/{device} (1)")));
    }

    #[test]
    fn echantillon_borne() {
        let dir = tempfile::tempdir().unwrap();
        for n in 0..(FOREIGN_SAMPLE + 5) {
            touch(&dir.path().join(format!("copie {n:02}.txt")));
        }
        let found = foreign_files(dir.path());
        assert_eq!(found.total, FOREIGN_SAMPLE + 5);
        assert_eq!(found.sample.len(), FOREIGN_SAMPLE);
    }
}
