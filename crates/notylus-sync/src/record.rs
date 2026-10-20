//! Fichiers du coffre : versions de pages, appareils et pièces jointes, tous chiffrés.

use std::io::{Read, Write};

use chrono::{DateTime, Utc};
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use notylus_core::Page;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::crypto::Vault;
use crate::error::{Result, SyncError};
use crate::vv::VersionVector;

/// Une version d'une page, écrite par un appareil dans son propre dossier.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRecord {
    pub id: String,
    /// Appareil auteur de cette version.
    pub device: String,
    pub vv: VersionVector,
    /// `None` : la page a été supprimée.
    pub page: Option<Page>,
}

/// Un appareil relié au coffre, pour l'affichage (« PC du bureau, il y a 5 min »).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    pub id: String,
    pub name: String,
    pub last_sync: DateTime<Utc>,
}

/// Empreinte d'une version : ce qui compte pour l'utilisateur (titre, contenu, place…),
/// sans les dates, pour qu'un simple réenregistrement ne crée pas de nouvelle version.
pub fn content_hash(page: Option<&Page>) -> String {
    match page {
        None => "supprimée".into(),
        Some(p) => digest(&serde_json::json!({
            "parentId": p.parent_id,
            "title": p.title,
            "icon": p.icon,
            "cover": p.cover,
            "kind": p.kind,
            "content": p.content,
            "position": p.position,
        })),
    }
}

/// Empreinte du seul corps de la page : deux versions qui ne diffèrent que par le titre
/// ou la place ne justifient pas une copie de conflit.
pub fn body_hash(page: &Page) -> String {
    digest(&serde_json::json!({ "kind": page.kind, "content": page.content }))
}

fn digest(value: &Value) -> String {
    let mut text = String::new();
    canonical(value, &mut text);
    hex::encode(Sha256::digest(text.as_bytes()))
}

/// JSON aux clés triées : la même page donne la même empreinte sur tous les appareils.
fn canonical(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<_> = map.keys().collect();
            keys.sort();
            out.push('{');
            for (i, key) in keys.into_iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String(key.clone()).to_string());
                out.push(':');
                canonical(&map[key], out);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                canonical(item, out);
            }
            out.push(']');
        }
        other => out.push_str(&other.to_string()),
    }
}

/// JSON compressé puis chiffré (les pages à images se compressent bien).
pub fn seal_json<T: Serialize>(vault: &Vault, label: &str, value: &T) -> Result<Vec<u8>> {
    let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
    encoder.write_all(&serde_json::to_vec(value)?)?;
    vault.seal(label, &encoder.finish()?)
}

pub fn open_json<T: for<'de> Deserialize<'de>>(vault: &Vault, label: &str, data: &[u8]) -> Result<T> {
    let compressed = vault.open(label, data)?;
    let mut json = Vec::new();
    DeflateDecoder::new(compressed.as_slice()).read_to_end(&mut json)?;
    Ok(serde_json::from_slice(&json)?)
}

/// Pièce jointe : identifiant puis octets bruts (déjà compressés : images, PDF, vidéos).
pub fn seal_attachment(vault: &Vault, id: &str, data: &[u8]) -> Result<Vec<u8>> {
    let mut plain = Vec::with_capacity(4 + id.len() + data.len());
    plain.extend_from_slice(&(id.len() as u32).to_be_bytes());
    plain.extend_from_slice(id.as_bytes());
    plain.extend_from_slice(data);
    vault.seal("attachment", &plain)
}

pub fn open_attachment(vault: &Vault, data: &[u8]) -> Result<(String, Vec<u8>)> {
    let mut plain = vault.open("attachment", data)?;
    let invalid = || SyncError::Corrupt("pièce jointe".into());
    let len = u32::from_be_bytes(plain.get(..4).ok_or_else(invalid)?.try_into().map_err(|_| invalid())?) as usize;
    let id = String::from_utf8(plain.get(4..4 + len).ok_or_else(invalid)?.to_vec()).map_err(|_| invalid())?;
    let bytes = plain.split_off(4 + len);
    Ok((id, bytes))
}

#[cfg(test)]
mod tests {
    use super::*;
    use notylus_core::PageKind;
    use serde_json::json;

    fn page(content: Value) -> Page {
        Page {
            id: "p".into(),
            parent_id: None,
            title: "Titre".into(),
            icon: None,
            cover: None,
            kind: PageKind::Document,
            content,
            position: 1.0,
            created_at: Utc::now(),
            updated_at: Utc::now(),
        }
    }

    #[test]
    fn hash_ignores_key_order_and_dates() {
        let a = page(serde_json::from_str(r#"{"type":"doc","content":[{"a":1,"b":2}]}"#).unwrap());
        let mut b = page(serde_json::from_str(r#"{"content":[{"b":2,"a":1}],"type":"doc"}"#).unwrap());
        b.updated_at = a.updated_at + chrono::Duration::hours(1);
        assert_eq!(content_hash(Some(&a)), content_hash(Some(&b)));
        b.title = "Autre".into();
        assert_ne!(content_hash(Some(&a)), content_hash(Some(&b)));
        assert_eq!(body_hash(&a), body_hash(&b));
        assert_ne!(content_hash(Some(&a)), content_hash(None));
    }

    #[test]
    fn records_and_attachments_roundtrip() {
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let record = PageRecord {
            id: "p".into(),
            device: "d".into(),
            vv: [("d".to_string(), 3)].into(),
            page: Some(page(json!({"type": "doc"}))),
        };
        let sealed = seal_json(&vault, "page", &record).unwrap();
        assert_eq!(open_json::<PageRecord>(&vault, "page", &sealed).unwrap(), record);
        let sealed = seal_attachment(&vault, "a.pdf", b"%PDF").unwrap();
        assert_eq!(
            open_attachment(&vault, &sealed).unwrap(),
            ("a.pdf".to_string(), b"%PDF".to_vec())
        );
    }
}
