//! Niveau de la sauvegarde : le fichier `.goodnotesmeta` à sa racine (dossiers, icône, couleur)
//! et la liste des carnets qu'elle contient.

use std::io::{Read, Seek};

use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};

/// Version de `.goodnotesmeta` lue par l'étude.
pub const META_VERSION: u64 = 1;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderMeta {
    /// Chemin du dossier depuis la racine de la sauvegarde.
    pub path: String,
    /// Nom d'un symbole, propre à GoodNotes.
    #[serde(default)]
    pub symbol: Option<String>,
    /// Nom d'une couleur, en anglais.
    #[serde(default)]
    pub color: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupMeta {
    #[serde(default)]
    pub items: Vec<FolderMeta>,
    pub compatibility_version: u64,
}

/// Lit `.goodnotesmeta` (JSON). Une version plus récente rend une erreur.
pub fn parse_meta(bytes: &[u8]) -> Result<BackupMeta> {
    if bytes.len() > 16 << 20 {
        return Err(Error::TooLarge {
            context: ".goodnotesmeta",
            size: bytes.len() as u64,
            limit: 16 << 20,
        });
    }
    let meta: BackupMeta =
        serde_json::from_slice(bytes).map_err(|e| Error::malformed(".goodnotesmeta", e.to_string()))?;
    if meta.compatibility_version != META_VERSION {
        return Err(Error::UnsupportedVersion {
            found: meta.compatibility_version,
            min: META_VERSION,
            max: META_VERSION,
        });
    }
    Ok(meta)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum BackupEntryKind {
    Notebook,
    Meta,
    /// Autre fichier (`.DS_Store`…), ignoré.
    Other,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub index: usize,
    pub path: String,
    /// Dossier du carnet dans la sauvegarde (`None` à la racine).
    pub folder: Option<String>,
    pub kind: BackupEntryKind,
    pub size: u64,
}

/// Entrées de l'archive d'une sauvegarde : carnets (`.goodnotes`), `.goodnotesmeta`, le reste.
/// Les chemins sont ceux de l'archive, jamais utilisés pour écrire sur le disque.
pub fn backup_entries<R: Read + Seek>(zip: &mut zip::ZipArchive<R>) -> Result<Vec<BackupEntry>> {
    let mut out = Vec::new();
    for index in 0..zip.len() {
        let file = zip.by_index_raw(index)?;
        if file.is_dir() {
            continue;
        }
        let path = file.name()?.into_owned();
        let name = path.rsplit('/').next().unwrap_or(&path);
        let kind = if name.ends_with(".goodnotes") {
            BackupEntryKind::Notebook
        } else if name == ".goodnotesmeta" {
            BackupEntryKind::Meta
        } else {
            BackupEntryKind::Other
        };
        let folder = path
            .rsplit_once('/')
            .map(|(dir, _)| dir.to_owned())
            .filter(|d| !d.is_empty());
        out.push(BackupEntry {
            index,
            path: path.clone(),
            folder,
            kind,
            size: file.size(),
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lit_les_dossiers() {
        let m = parse_meta(
            br#"{"items":[{"path":"A","symbol":"star","color":"green"},{"path":"B/C"}],"compatibilityVersion":1}"#,
        )
        .unwrap();
        assert_eq!(m.items.len(), 2);
        assert_eq!(m.items[0].symbol.as_deref(), Some("star"));
        assert_eq!(m.items[1].color, None);
    }

    #[test]
    fn refuse_une_autre_version_ou_un_autre_format() {
        assert!(matches!(
            parse_meta(br#"{"items":[],"compatibilityVersion":2}"#),
            Err(Error::UnsupportedVersion { found: 2, .. })
        ));
        assert!(parse_meta(b"{").is_err());
        assert!(parse_meta(b"\x00\x01").is_err());
    }
}
