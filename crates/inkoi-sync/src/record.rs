//! Fichiers du coffre : versions de pages, appareils et pièces jointes, tous chiffrés.

use std::io::{Read, Write};

use chrono::{DateTime, Utc};
use flate2::read::DeflateDecoder;
use flate2::write::DeflateEncoder;
use flate2::Compression;
use inkoi_core::{Page, PageMeta};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::crypto::Vault;
use crate::error::{Result, SyncError};
use crate::vv::VersionVector;

/// Format des versions de pages écrites par cette version (#94). Les versions d'avant #94 n'ont
/// pas de champ `format` : elles sont au format 1. Une version d'un format plus récent n'est ni
/// lue ni remplacée : elle attend une mise à jour d'Inkoi (`SyncReport::newer`).
pub const RECORD_FORMAT: u16 = 1;

fn first_format() -> u16 {
    1
}

/// Format d'une version encore brute, avant de la lire comme `PageRecord`.
pub fn record_format(value: &Value) -> u16 {
    value
        .get("format")
        .and_then(Value::as_u64)
        .map_or(1, |f| u16::try_from(f).unwrap_or(u16::MAX))
}

/// Une version d'une page, écrite par un appareil dans son propre dossier.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageRecord {
    #[serde(default = "first_format")]
    pub format: u16,
    pub id: String,
    /// Appareil auteur de cette version.
    pub device: String,
    pub vv: VersionVector,
    /// `None` : la page a été supprimée.
    pub page: Option<Page>,
    /// Métadonnées de la page (épinglée, étiquettes, apparence : #86). Absentes des versions
    /// écrites avant elles : les métadonnées locales sont alors gardées.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meta: Option<PageMeta>,
    /// Document tenu en Yjs par l'appareil auteur (#101) : son contenu arrive par le journal
    /// (`docs/`), celui de la version n'est qu'un aperçu pour les appareils plus anciens.
    /// Absent des versions d'avant (ignoré par elles à la lecture).
    #[serde(default, skip_serializing_if = "is_false")]
    pub yjs: bool,
    /// Espace d'une page racine (E1.5, ADR 0017 §4) ; une sous-page prend celui de son parent.
    /// Absent des versions d'avant (ignoré par elles à la lecture) : l'espace d'ici est gardé.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub space: Option<String>,
}

/// Espace publié avec une page : seulement à la racine (une sous-page suit son parent).
pub fn published_space(page: Option<&Page>, space: &str) -> Option<String> {
    page.filter(|p| p.parent_id.is_none()).map(|_| space.to_owned())
}

fn is_false(value: &bool) -> bool {
    !value
}

/// Métadonnées aux valeurs par défaut (aucune ligne dans `page_meta`).
pub fn is_default_meta(meta: &PageMeta) -> bool {
    !meta.pinned && meta.tags.is_empty() && meta.appearance.is_none() && meta.description.is_none()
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
/// Les métadonnées n'y entrent que si elles diffèrent des valeurs par défaut : une page sans
/// métadonnées garde l'empreinte qu'elle avait avant leur synchronisation (#86), et n'est pas
/// renvoyée pour rien.
pub fn content_hash(page: Option<&Page>, meta: Option<&PageMeta>) -> String {
    content_hash_with(page, meta, false)
}

/// Contenu d'une version dans les empreintes : celui d'un document tenu en Yjs est remplacé par
/// une marque, car il se fusionne par le journal et non par les versions (#101).
fn hashed_content(page: &Page, yjs: bool) -> Value {
    if yjs {
        Value::String("yjs".into())
    } else {
        page.content.clone()
    }
}

/// [`content_hash`] d'une version qui peut être tenue en Yjs : son contenu n'y entre pas.
pub fn content_hash_with(page: Option<&Page>, meta: Option<&PageMeta>, yjs: bool) -> String {
    content_hash_in(page, meta, yjs, None)
}

/// [`content_hash_with`] avec l'espace d'une page racine (E1.5). Il n'y entre qu'hors de
/// « Personnel » : les empreintes d'avant les espaces ne changent pas, et aucune page n'est
/// renvoyée pour rien après la mise à jour.
pub fn content_hash_in(page: Option<&Page>, meta: Option<&PageMeta>, yjs: bool, space: Option<&str>) -> String {
    content_hash_at(
        page,
        meta,
        yjs,
        space,
        page.map_or(inkoi_core::FIRST_SCHEMA, |p| p.schema),
    )
}

/// Le schéma entre-t-il dans les empreintes de cette version ? Au-delà de 1 seulement : les
/// empreintes d'avant #94 ne changent pas. Jamais pour un document tenu en Yjs (ADR 0020 §7) :
/// son schéma suit son contenu, qui fusionne par le journal, et chaque appareil le pose lui-même.
/// Sinon la première image d'un document publierait une version de page, qui l'emporterait sur
/// un renommage fait ailleurs au même moment. Carnets et diagrammes gardent leur empreinte.
fn hashed_schema(kind: &inkoi_core::PageKind, schema: u16, yjs: bool) -> Option<u16> {
    let merged_by_journal = yjs && *kind == inkoi_core::PageKind::Document;
    (schema != inkoi_core::FIRST_SCHEMA && !merged_by_journal).then_some(schema)
}

/// [`content_hash_in`] au schéma `schema` plutôt qu'à celui de la page : ce que vaudrait cette
/// version une fois son schéma fusionné au plus grand (deux versions qui ne diffèrent que par le
/// schéma ne sont pas en conflit).
pub fn content_hash_at(
    page: Option<&Page>,
    meta: Option<&PageMeta>,
    yjs: bool,
    space: Option<&str>,
    schema: u16,
) -> String {
    match page {
        None => "supprimée".into(),
        Some(p) => {
            let mut value = serde_json::json!({
                "parentId": p.parent_id,
                "title": p.title,
                "icon": p.icon,
                "cover": p.cover,
                "kind": p.kind,
                "content": hashed_content(p, yjs),
                "position": p.position,
            });
            if let Some(schema) = hashed_schema(&p.kind, schema, yjs) {
                value["schema"] = schema.into();
            }
            if let Some(meta) = meta.filter(|m| !is_default_meta(m)) {
                value["meta"] = serde_json::json!({
                    "pinned": meta.pinned,
                    "tags": meta.tags,
                    "appearance": meta.appearance,
                });
                // Description (#287) : seulement présente, les empreintes d'avant ne changent pas.
                if let Some(description) = &meta.description {
                    value["meta"]["description"] = serde_json::to_value(description).unwrap_or_default();
                }
            }
            if let Some(space) = space.filter(|s| p.parent_id.is_none() && *s != inkoi_core::PERSONAL_SPACE) {
                value["space"] = space.into();
            }
            digest(&value)
        }
    }
}

/// Empreinte du seul corps de la page : deux versions qui ne diffèrent que par le titre
/// ou la place ne justifient pas une copie de conflit.
pub fn body_hash(page: &Page) -> String {
    body_hash_with(page, false)
}

/// [`body_hash`] : deux documents tenus en Yjs ne demandent jamais de copie, leurs corps fusionnent.
pub fn body_hash_with(page: &Page, yjs: bool) -> String {
    let mut value = serde_json::json!({ "kind": page.kind, "content": hashed_content(page, yjs) });
    if let Some(schema) = hashed_schema(&page.kind, page.schema, yjs) {
        value["schema"] = schema.into();
    }
    digest(&value)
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
    use inkoi_core::PageKind;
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
            schema: 1,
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
        assert_eq!(content_hash(Some(&a), None), content_hash(Some(&b), None));
        b.title = "Autre".into();
        assert_ne!(content_hash(Some(&a), None), content_hash(Some(&b), None));
        assert_eq!(body_hash(&a), body_hash(&b));
        assert_ne!(content_hash(Some(&a), None), content_hash(None, None));
    }

    #[test]
    fn default_meta_keeps_the_previous_hash() {
        let a = page(json!({"type": "doc"}));
        let mut meta = PageMeta {
            page_id: "p".into(),
            pinned: false,
            tags: vec![],
            appearance: None,
            description: None,
        };
        let plain = content_hash(Some(&a), None);
        assert_eq!(content_hash(Some(&a), Some(&meta)), plain);
        meta.pinned = true;
        let pinned = content_hash(Some(&a), Some(&meta));
        assert_ne!(pinned, plain);
        meta.appearance = Some(json!({"folder": {"view": "list"}}));
        let styled = content_hash(Some(&a), Some(&meta));
        assert_ne!(styled, pinned);
        meta.description = Some(inkoi_core::PageDescription {
            text: "Résumé".into(),
            hidden: false,
        });
        assert_ne!(content_hash(Some(&a), Some(&meta)), styled);
    }

    #[test]
    fn records_and_attachments_roundtrip() {
        let (vault, _) = Vault::create_light("phrase").unwrap();
        let record = PageRecord {
            format: RECORD_FORMAT,
            id: "p".into(),
            device: "d".into(),
            vv: [("d".to_string(), 3)].into(),
            page: Some(page(json!({"type": "doc"}))),
            meta: Some(PageMeta {
                page_id: "p".into(),
                pinned: true,
                tags: vec!["Voyage".into()],
                appearance: None,
                description: Some(inkoi_core::PageDescription {
                    text: "Carnet de **voyage**".into(),
                    hidden: true,
                }),
            }),
            yjs: false,
            space: Some("travail".into()),
        };
        let sealed = seal_json(&vault, "page", &record).unwrap();
        assert_eq!(open_json::<PageRecord>(&vault, "page", &sealed).unwrap(), record);
        // Version écrite avant la synchronisation des métadonnées : toujours lisible.
        let old = PageRecord {
            meta: None,
            space: None,
            ..record
        };
        let sealed = seal_json(&vault, "page", &old).unwrap();
        let json = String::from_utf8_lossy(&serde_json::to_vec(&old).unwrap()).into_owned();
        assert!(!json.contains("meta") && !json.contains("space"));
        assert_eq!(open_json::<PageRecord>(&vault, "page", &sealed).unwrap(), old);
        let sealed = seal_attachment(&vault, "a.pdf", b"%PDF").unwrap();
        assert_eq!(
            open_attachment(&vault, &sealed).unwrap(),
            ("a.pdf".to_string(), b"%PDF".to_vec())
        );
    }

    #[test]
    fn space_enters_the_hash_of_a_root_page_outside_personal() {
        let root = page(json!({"type": "doc"}));
        let plain = content_hash(Some(&root), None);
        // « Personnel » ou aucun espace : l'empreinte d'avant les espaces (E1.5).
        assert_eq!(content_hash_in(Some(&root), None, false, None), plain);
        assert_eq!(
            content_hash_in(Some(&root), None, false, Some(inkoi_core::PERSONAL_SPACE)),
            plain
        );
        assert_ne!(content_hash_in(Some(&root), None, false, Some("travail")), plain);
        // Une sous-page suit son parent : son espace n'y entre pas.
        let child = Page {
            parent_id: Some("parent".into()),
            ..root.clone()
        };
        assert_eq!(
            content_hash_in(Some(&child), None, false, Some("travail")),
            content_hash(Some(&child), None)
        );
        assert_eq!(published_space(Some(&child), "travail"), None);
        assert_eq!(published_space(Some(&root), "travail").as_deref(), Some("travail"));
    }

    #[test]
    fn record_format_and_schema_in_hashes() {
        // Version d'avant #94 : sans `format`, lue au format 1, et sans `schema` (page au schéma 1).
        let old = json!({ "id": "p", "device": "d", "vv": {}, "page": null });
        assert_eq!(record_format(&old), 1);
        let record: PageRecord = serde_json::from_value(old).unwrap();
        assert_eq!(record.format, 1);
        assert_eq!(record_format(&json!({ "format": 2 })), 2);
        assert!(record_format(&json!({ "format": 70000 })) > RECORD_FORMAT);

        // L'empreinte d'une page au schéma 1 ne change pas avec #94 ; un autre schéma la change.
        let a = page(json!({"type": "doc"}));
        let unchanged = content_hash(Some(&a), None);
        let b = Page { schema: 2, ..a.clone() };
        assert_ne!(content_hash(Some(&b), None), unchanged);
        assert_ne!(body_hash(&b), body_hash(&a));
        // Document tenu en Yjs (ADR 0020 §7) : son schéma n'est pas une modification de la page.
        assert_eq!(
            content_hash_with(Some(&b), None, true),
            content_hash_with(Some(&a), None, true)
        );
        assert_eq!(body_hash_with(&b, true), body_hash_with(&a, true));
        // Un carnet tenu en Yjs garde son schéma dans l'empreinte, comme avant.
        let notebook = |schema| Page {
            kind: PageKind::Notebook,
            schema,
            ..a.clone()
        };
        assert_ne!(
            content_hash_with(Some(&notebook(2)), None, true),
            content_hash_with(Some(&notebook(1)), None, true)
        );
        // L'empreinte d'une version à un autre schéma que le sien : celle de sa fusion.
        assert_eq!(
            content_hash_at(Some(&a), None, false, None, 2),
            content_hash(Some(&b), None)
        );
        assert_eq!(content_hash_at(Some(&b), None, false, None, 1), unchanged);
        // Type inconnu : gardé dans l'empreinte comme dans la version.
        let c = Page {
            kind: PageKind::Unknown("slides".into()),
            ..a.clone()
        };
        assert_ne!(content_hash(Some(&c), None), unchanged);
        let json = serde_json::to_value(&c).unwrap();
        assert_eq!(json["kind"], "slides");
        assert_eq!(serde_json::from_value::<Page>(json).unwrap(), c);
    }
}
