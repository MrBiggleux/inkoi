//! Tableaux blancs tenus en Yjs (ADR 0023 §4) : deux appareils qui dessinent en même temps sur le
//! même tableau gardent tout, sans copie en conflit.
//!
//! Un tableau est découpé en petits états, pour qu'enregistrer un tracé ne relise que sa région :
//!
//! - l'état de l'**enveloppe** (identifiant de la page) : ses champs (`wbMeta`, chacun en texte
//!   JSON : `background`, champs inconnus…) et, dans `wbItems`, **tous ses objets sauf les
//!   tracés** : cadres, connecteurs, post-its, formes, textes, images, objets inconnus, où
//!   qu'ils soient rangés en base ;
//! - l'état de chaque **région** (`<tableau>@<rx>,<ry>`) : ses **tracés** (`wbItems`).
//!
//! Dans `wbItems`, une entrée par objet, sous son identifiant :
//!
//! - un **tracé** est une seule valeur, l'objet en texte JSON, comme dans un carnet : modifié, il
//!   est remplacé en entier ;
//! - tout autre objet est une **carte de champs** (`Y.Map`), chaque champ en texte JSON : un
//!   post-it déplacé sur un appareil et recoloré sur l'autre garde les deux changements, et un
//!   même champ changé des deux côtés suit le dernier écrivain ;
//! - le champ `text` d'un post-it, d'une forme ou d'un texte est un **`Y.Text`** : l'interface
//!   envoie le texte entier, le cœur en déduit la différence (préfixe et suffixe communs) et
//!   l'applique. Deux frappes à deux endroits du même post-it se gardent toutes les deux ;
//! - le dernier point connu de chaque bout d'un connecteur a son champ à lui, `from.point` et
//!   `to.point` (lot W1.4) : un bout rattaché sur un appareil et le point du même bout réécrit sur
//!   l'autre (son ancien objet déplacé) se gardent tous les deux. `from` et `to` portent encore un
//!   point, celui du dernier changement d'objet ou de côté, pour une version d'avant qui ne lit
//!   pas `from.point`. Le cœur recompose le bout à la lecture : rien de cela ne sort de lui.
//!
//! Un objet supprimé d'un côté et modifié de l'autre est supprimé : la carte retirée emporte ses
//! champs. Un objet qui change de région ne change pas d'état : ce n'est qu'un changement de ses
//! champs de position, qui fusionne champ par champ avec ce qu'un autre appareil modifie (ADR
//! 0023 §4, amendement du 8 décembre 2026). Un tracé qui change de région est retiré de l'état de
//! l'une et écrit dans l'état de l'autre : voir « Changement de région » dans
//! `docs/SYNC-FORMAT.md`.
//!
//! Le rangement en base ne suit pas ce découpage : une région de la table garde tous ses objets,
//! tracés ou non. Le cœur reporte chaque écriture du tableau dans ces états, et range ce qu'ils
//! reçoivent : l'interface n'en sait rien.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use rusqlite::{params, OptionalExtension};
use serde_json::{Map, Value};
use yrs::types::text::TextPrelim;
use yrs::updates::decoder::Decode;
use yrs::{Any, Doc, GetString, Map as _, MapPrelim, MapRef, Out, ReadTxn, Text, TextRef, Transact, Update};

use crate::error::{CoreError, Result};
use crate::model::{Page, PageKind, PagePatch};
use crate::store::SqliteStore;
use crate::versions::VersionOrigin;
use crate::whiteboard::{self, is_stroke, item_id, item_type, RegionKey, LIGHT_KEY};
use crate::ydoc::{empty_update, random_client, StatePart};
use crate::ynotebook::{encode_state, load_into, new_doc};

#[cfg(test)]
mod tests;

const WB_META: &str = "wbMeta";
const WB_ITEMS: &str = "wbItems";

/// Séparateur entre le tableau et la région dans l'identifiant de l'état d'une région. Pas `#`,
/// qui est celui des pages de carnet.
pub const REGION_SEPARATOR: char = '@';

/// Identifiant de l'état d'une région.
pub fn region_doc_id(board: &str, key: RegionKey) -> String {
    format!("{board}{REGION_SEPARATOR}{}", key.label())
}

/// Un tracé (ou ce qui n'est pas un objet JSON) reste une seule valeur.
fn single_value(item: &Value) -> bool {
    !item.is_object() || item_type(item) == "stroke"
}

/// Le champ `text` de cet objet se fusionne comme le texte d'un document.
fn merged_text(item: &Value) -> Option<&str> {
    matches!(item_type(item), "note" | "shape" | "text")
        .then(|| item.get("text").and_then(Value::as_str))
        .flatten()
}

/// Longueur en octets du plus long préfixe commun, coupé entre deux caractères.
fn common_prefix(a: &str, b: &str) -> usize {
    a.char_indices()
        .zip(b.chars())
        .find(|((_, x), y)| x != y)
        .map_or_else(|| a.len().min(b.len()), |((index, _), _)| index)
}

/// Amène un `Y.Text` à `new` en ne touchant que ce qui change entre leur préfixe et leur suffixe
/// communs : ce qu'un autre appareil tape ailleurs dans le même texte reste.
fn write_text(text: &TextRef, txn: &mut yrs::TransactionMut, new: &str) -> bool {
    let old = text.get_string(txn);
    if old == new {
        return false;
    }
    let prefix = common_prefix(&old, new);
    let (old_rest, new_rest) = (&old[prefix..], &new[prefix..]);
    let reversed = |s: &str| s.chars().rev().collect::<String>();
    let suffix = common_prefix(&reversed(old_rest), &reversed(new_rest));
    let removed = old_rest.len() - suffix;
    let inserted = &new_rest[..new_rest.len() - suffix];
    if removed > 0 {
        text.remove_range(txn, prefix as u32, removed as u32);
    }
    if !inserted.is_empty() {
        text.insert(txn, prefix as u32, inserted);
    }
    true
}

/// Bouts d'un connecteur.
const CONNECTOR_ENDS: [&str; 2] = ["from", "to"];

/// Champ de l'état Yjs qui porte le dernier point connu d'un bout (`from.point`, `to.point`).
fn point_field(end: &str) -> String {
    format!("{end}.point")
}

/// Le bout sans son point.
fn bare_end(end: &Map<String, Value>) -> Map<String, Value> {
    let mut bare = end.clone();
    bare.remove("point");
    bare
}

/// Champs d'un objet tels qu'ils s'écrivent dans sa carte. Pour un connecteur, le point de chaque
/// bout part dans un champ à lui ; le bout ne se réécrit que si son objet, son côté ou un autre de
/// ses champs change. Il garde alors le point du moment, pour une version d'avant ; sinon, il
/// reste tel qu'il est dans l'état, son ancien point compris.
fn stored_fields<T: ReadTxn>(map: &MapRef, txn: &T, item: &Map<String, Value>) -> Map<String, Value> {
    let mut fields = item.clone();
    if item.get("type").and_then(Value::as_str) != Some("connector") {
        return fields;
    }
    for end in CONNECTOR_ENDS {
        let Some(Value::Object(value)) = item.get(end) else {
            continue;
        };
        let Some(point) = value.get("point") else {
            continue;
        };
        fields.insert(point_field(end), point.clone());
        let stored = match map.get(txn, end) {
            Some(Out::Any(Any::String(json))) => serde_json::from_str::<Value>(&json).ok(),
            _ => None,
        };
        if let Some(Value::Object(stored)) = stored {
            if bare_end(&stored) == bare_end(value) {
                fields.insert(end.to_owned(), Value::Object(stored));
            }
        }
    }
    fields
}

/// Le connecteur lu dans sa carte, ses bouts recomposés : le point de `from.point` (`to.point`)
/// l'emporte sur celui que `from` (`to`) garde pour une version d'avant. Un bout qui n'est pas un
/// objet JSON laisse le champ du point tel quel, gardé comme un champ inconnu.
fn recompose_connector(item: &mut Map<String, Value>) {
    if item.get("type").and_then(Value::as_str) != Some("connector") {
        return;
    }
    for end in CONNECTOR_ENDS {
        let key = point_field(end);
        if !matches!(item.get(end), Some(Value::Object(_))) {
            continue;
        }
        if let Some(point) = item.remove(&key) {
            if let Some(Value::Object(value)) = item.get_mut(end) {
                value.insert("point".into(), point);
            }
        }
    }
}

/// Aligne la carte de champs d'un objet sur `item` : champs retirés, valeurs changées seulement.
fn write_object(map: &MapRef, txn: &mut yrs::TransactionMut, item: &Value) -> bool {
    let Some(item_fields) = item.as_object() else {
        return false;
    };
    let fields = &stored_fields(map, txn, item_fields);
    let text = merged_text(item);
    let mut changed = false;
    let mut gone: Vec<String> = map
        .keys(txn)
        .filter(|key| *key == "id" || !fields.contains_key(*key))
        .map(str::to_owned)
        .collect();
    gone.sort();
    for key in gone {
        map.remove(txn, &key);
        changed = true;
    }
    // `serde_json::Map` est trié : l'ordre d'écriture ne dépend pas de l'appareil.
    for (key, value) in fields {
        if key == "id" {
            continue;
        }
        let current = map.get(txn, key);
        if let (true, Some(new)) = (key == "text", text) {
            match current {
                Some(Out::YText(existing)) => changed |= write_text(&existing, txn, new),
                _ => {
                    map.insert(txn, key.as_str(), TextPrelim::new(new));
                    changed = true;
                }
            }
            continue;
        }
        let json = value.to_string();
        if !matches!(&current, Some(Out::Any(Any::String(old))) if old.as_ref() == json) {
            map.insert(txn, key.as_str(), json);
            changed = true;
        }
    }
    changed
}

/// Aligne `wbItems` sur `items` (déjà dans l'ordre canonique) : objets retirés, ajoutés, changés.
fn write_items(map: &MapRef, txn: &mut yrs::TransactionMut, items: &[Value]) -> bool {
    let wanted: HashSet<&str> = items.iter().filter_map(item_id).collect();
    let mut changed = false;
    let mut gone: Vec<String> = map
        .keys(txn)
        .filter(|key| !wanted.contains(*key))
        .map(str::to_owned)
        .collect();
    gone.sort();
    for key in gone {
        map.remove(txn, &key);
        changed = true;
    }
    for item in items {
        changed |= write_item(map, txn, item);
    }
    changed
}

/// Écrit un objet dans `wbItems` sous son identifiant : une valeur pour un tracé, sinon sa carte
/// de champs, alignée champ par champ si elle existe déjà.
fn write_item(map: &MapRef, txn: &mut yrs::TransactionMut, item: &Value) -> bool {
    let Some(id) = item_id(item) else { return false };
    let current = map.get(txn, id);
    if single_value(item) {
        let json = item.to_string();
        if matches!(&current, Some(Out::Any(Any::String(old))) if old.as_ref() == json) {
            return false;
        }
        map.insert(txn, id, json);
        return true;
    }
    match current {
        Some(Out::YMap(fields)) => write_object(&fields, txn, item),
        _ => {
            let fields = map.insert(txn, id, MapPrelim::default());
            write_object(&fields, txn, item);
            true
        }
    }
}

/// Aligne les cadres, les connecteurs et ce qui ne se range dans aucune région sur `items`, sans
/// toucher aux objets des régions : c'est ce qu'une page légère écrit.
fn write_unplaced(map: &MapRef, txn: &mut yrs::TransactionMut, items: &[Value]) -> bool {
    let wanted: HashSet<&str> = items.iter().filter_map(item_id).collect();
    let mut gone: Vec<String> = read_items(map, txn)
        .iter()
        .filter(|item| whiteboard::place(item).region.is_none())
        .filter_map(item_id)
        .filter(|id| !wanted.contains(id))
        .map(str::to_owned)
        .collect();
    gone.sort();
    let mut changed = !gone.is_empty();
    for id in gone {
        map.remove(txn, &id);
    }
    for item in items {
        changed |= write_item(map, txn, item);
    }
    changed
}

/// Aligne `wbMeta` sur les champs de l'enveloppe, chacun en texte JSON.
fn write_meta(map: &MapRef, txn: &mut yrs::TransactionMut, fields: &Map<String, Value>) -> bool {
    let mut changed = false;
    let mut gone: Vec<String> = map
        .keys(txn)
        .filter(|key| !fields.contains_key(*key))
        .map(str::to_owned)
        .collect();
    gone.sort();
    for key in gone {
        map.remove(txn, &key);
        changed = true;
    }
    for (key, value) in fields {
        let json = value.to_string();
        if !matches!(map.get(txn, key), Some(Out::Any(Any::String(old))) if old.as_ref() == json) {
            map.insert(txn, key.as_str(), json);
            changed = true;
        }
    }
    changed
}

fn read_meta<T: ReadTxn>(map: &MapRef, txn: &T) -> Map<String, Value> {
    map.iter(txn)
        .filter_map(|(key, value)| match value {
            Out::Any(Any::String(json)) => Some((key.to_owned(), serde_json::from_str(&json).ok()?)),
            _ => None,
        })
        .collect()
}

/// Objets de `wbItems`, dans l'ordre canonique.
fn read_items<T: ReadTxn>(map: &MapRef, txn: &T) -> Vec<Value> {
    let mut items: Vec<Value> = map
        .iter(txn)
        .filter_map(|(id, value)| match value {
            Out::Any(Any::String(json)) => {
                let mut item: Value = serde_json::from_str(&json).ok()?;
                if item.is_object() {
                    item["id"] = Value::String(id.to_owned());
                }
                Some(item)
            }
            Out::YMap(fields) => {
                let mut item = Map::new();
                for (key, field) in fields.iter(txn) {
                    let value = match field {
                        Out::Any(Any::String(json)) => serde_json::from_str(&json).ok()?,
                        Out::YText(text) => Value::String(text.get_string(txn)),
                        _ => continue,
                    };
                    item.insert(key.to_owned(), value);
                }
                item.insert("id".into(), Value::String(id.to_owned()));
                recompose_connector(&mut item);
                Some(Value::Object(item))
            }
            _ => None,
        })
        .collect();
    whiteboard::sort_items(&mut items);
    items
}

// ---------------------------------------------------------------------------------------------
// États initiaux
//
// Un tableau n'est jamais amorcé depuis un contenu déjà là (#653) : l'état de son enveloppe est posé
// vide à sa création, celui d'une région à son premier tracé.

/// État initial d'une région (ses tracés) au nom de `client`.
pub fn seed_region(items: &[Value], client: u64) -> Vec<u8> {
    let doc = new_doc(client);
    let map = doc.get_or_insert_map(WB_ITEMS);
    {
        let mut txn = doc.transact_mut();
        write_items(&map, &mut txn, items);
    }
    encode_state(&doc)
}

/// État d'une enveloppe (champs, et tous les objets sauf les tracés) au nom de `client` : ce
/// qu'un autre appareil publierait. Ne sert plus qu'aux essais, qui fabriquent ainsi un journal.
pub fn seed_envelope(fields: &Map<String, Value>, items: &[Value], client: u64) -> Vec<u8> {
    let doc = new_doc(client);
    let meta = doc.get_or_insert_map(WB_META);
    let map = doc.get_or_insert_map(WB_ITEMS);
    {
        let mut txn = doc.transact_mut();
        write_meta(&meta, &mut txn, fields);
        write_items(&map, &mut txn, items);
    }
    encode_state(&doc)
}

// ---------------------------------------------------------------------------------------------
// Report d'une écriture

/// Amène l'état d'une région (`parts` : état puis mises à jour en attente) à ses tracés. Renvoie
/// la mise à jour, `None` si rien ne change. L'état entier n'est pas réencodé : une écriture
/// s'ajoute à la suite, et celui de l'enveloppe pèse près d'un mégaoctet sur un grand tableau.
pub fn reconcile_region(parts: &[&[u8]], items: &[Value], client: u64) -> Result<Option<Vec<u8>>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let map = doc.get_or_insert_map(WB_ITEMS);
    let mut txn = doc.transact_mut();
    if !write_items(&map, &mut txn, items) {
        return Ok(None);
    }
    Ok(Some(txn.encode_update_v1()))
}

/// Amène l'état de l'enveloppe à ses champs et à tous ses objets (tableau écrit en entier).
pub fn reconcile_envelope(
    parts: &[&[u8]],
    fields: &Map<String, Value>,
    items: &[Value],
    client: u64,
) -> Result<Option<Vec<u8>>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let meta = doc.get_or_insert_map(WB_META);
    let map = doc.get_or_insert_map(WB_ITEMS);
    let mut txn = doc.transact_mut();
    let changed = write_meta(&meta, &mut txn, fields) | write_items(&map, &mut txn, items);
    if !changed {
        return Ok(None);
    }
    Ok(Some(txn.encode_update_v1()))
}

/// Ce qu'une écriture change dans l'état de l'enveloppe, sans relire le reste du tableau.
pub enum EnvelopeChange<'a> {
    /// Écriture par objets : ceux qu'elle écrit, ceux qu'elle retire.
    Objects {
        written: &'a [Value],
        removed: &'a [String],
    },
    /// Page légère : les cadres et les connecteurs, alignés ; les objets des régions restent.
    Unplaced(&'a [Value]),
}

/// Reporte dans l'état de l'enveloppe les champs du tableau (s'ils sont donnés) et `change`.
pub fn amend_envelope(
    parts: &[&[u8]],
    fields: Option<&Map<String, Value>>,
    change: EnvelopeChange,
    client: u64,
) -> Result<Option<Vec<u8>>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let meta = doc.get_or_insert_map(WB_META);
    let map = doc.get_or_insert_map(WB_ITEMS);
    let mut txn = doc.transact_mut();
    let mut changed = fields.is_some_and(|fields| write_meta(&meta, &mut txn, fields));
    match change {
        EnvelopeChange::Objects { written, removed } => {
            for id in removed {
                changed |= map.remove(&mut txn, id).is_some();
            }
            for item in written {
                changed |= write_item(&map, &mut txn, item);
            }
        }
        EnvelopeChange::Unplaced(items) => changed |= write_unplaced(&map, &mut txn, items),
    }
    if !changed {
        return Ok(None);
    }
    Ok(Some(txn.encode_update_v1()))
}

// ---------------------------------------------------------------------------------------------
// Lecture

/// Tracés d'une région, d'après son état.
pub fn region_from_state(state: &[u8]) -> Result<Vec<Value>> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let map = doc.get_or_insert_map(WB_ITEMS);
    let txn = doc.transact();
    let mut strokes = read_items(&map, &txn);
    strokes.retain(is_stroke);
    Ok(strokes)
}

/// Champs du tableau et objets de l'état de l'enveloppe (tous sauf les tracés).
pub fn envelope_from_state(state: &[u8]) -> Result<(Map<String, Value>, Vec<Value>)> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let meta = doc.get_or_insert_map(WB_META);
    let map = doc.get_or_insert_map(WB_ITEMS);
    let txn = doc.transact();
    let mut objects = read_items(&map, &txn);
    objects.retain(|item| !is_stroke(item));
    Ok((read_meta(&meta, &txn), objects))
}

/// Vrai si `state` est un état de tableau blanc (enveloppe ou région).
pub fn is_whiteboard_state(state: &[u8]) -> bool {
    let Ok(update) = Update::decode_v1(state) else {
        return false;
    };
    let doc = Doc::new();
    if doc.transact_mut().apply_update(update).is_err() {
        return false;
    }
    let txn = doc.transact();
    txn.get_map(WB_ITEMS).is_some() || txn.get_map(WB_META).is_some()
}

/// État d'un tableau apporté par une archive (#656), prêt à être reposé. Une erreur si `state`
/// n'est pas une mise à jour Yjs lisible ; `None` si ce n'est pas l'état de cette partie d'un
/// tableau.
///
/// Un état Yjs ne dit pas de quelle page il vient. Ce qui se vérifie, c'est sa forme : ses racines
/// sont celles de la partie (`wbMeta` et `wbItems` pour l'enveloppe, `wbItems` pour une région),
/// et aucune autre. L'état d'un document, d'un carnet ou d'un diagramme rangé sous l'identifiant
/// d'un tableau est ainsi écarté ; l'état vide d'un tableau qui vient d'être créé n'a aucune
/// racine, et passe. Rendu réencodé depuis un document, la forme gardée en base.
pub(crate) fn archived_state(part: StatePart, state: &[u8]) -> Result<Option<Vec<u8>>> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let roots: &[&str] = match part {
        StatePart::Whole => &[WB_META, WB_ITEMS],
        StatePart::WhiteboardRegion(_) => &[WB_ITEMS],
        StatePart::NotebookPage(_) | StatePart::Other(_) => return Ok(None),
    };
    let txn = doc.transact();
    if !txn.root_refs().all(|(name, _)| roots.contains(&name)) {
        return Ok(None);
    }
    Ok(Some(txn.encode_state_as_update_v1(&yrs::StateVector::default())))
}

/// Champs et objets de l'enveloppe telle qu'elle est en base (`pages.content`).
fn envelope_parts(content: &Value) -> (Map<String, Value>, Vec<Value>) {
    let mut fields = content.as_object().cloned().unwrap_or_default();
    fields.remove(LIGHT_KEY);
    let items = match fields.remove("items") {
        Some(Value::Array(items)) => items,
        _ => Vec::new(),
    };
    (fields, items)
}

fn envelope_value(mut fields: Map<String, Value>, items: Vec<Value>) -> Value {
    fields.insert("items".into(), Value::Array(items));
    Value::Object(fields)
}

// ---------------------------------------------------------------------------------------------
// Stockage (états dans `doc_states`, comme les documents)

impl SqliteStore {
    fn insert_whiteboard_state(&self, doc_id: &str, state: &[u8]) -> Result<()> {
        self.conn.execute(
            "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(page_id) DO NOTHING",
            params![doc_id, state, empty_update()],
        )?;
        Ok(())
    }

    /// Le tableau est-il tenu en Yjs ici ? `Some(attend son journal)`, `None` : pas d'état.
    fn whiteboard_state_row(&self, board: &str) -> Result<Option<bool>> {
        Ok(self
            .conn
            .prepare_cached("SELECT awaiting FROM doc_states WHERE page_id = ?1")?
            .query_row([board], |r| r.get(0))
            .optional()?)
    }

    /// Identifiants des états de région d'un tableau, par leur plage de clés : aucun parcours de
    /// la table des états.
    fn whiteboard_region_states(&self, board: &str) -> Result<Vec<(RegionKey, String)>> {
        let low = format!("{board}{REGION_SEPARATOR}");
        // Le caractère qui suit `@` : la plage ne contient que les identifiants `<tableau>@…`.
        let high = format!("{board}{}", (REGION_SEPARATOR as u8 + 1) as char);
        let mut stmt = self
            .conn
            .prepare_cached("SELECT page_id FROM doc_states WHERE page_id >= ?1 AND page_id < ?2")?;
        let ids = stmt
            .query_map(params![low, high], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(ids
            .into_iter()
            .filter_map(|id| match crate::ydoc::route_state(&id).part {
                StatePart::WhiteboardRegion(key) => Some((key, id)),
                _ => None,
            })
            .collect())
    }

    /// Tient en Yjs un tableau qui vient d'être créé ici : l'état de son enveloppe, vide comme
    /// lui, à publier. Posé avec la page, dans la même transaction, avant toute écriture et
    /// toute publication, synchronisation configurée ou non (ADR 0023 §4, amendement du
    /// 9 décembre 2026). Les états de ses régions viennent chacun avec le premier tracé de la
    /// région ([`Self::reconcile_whiteboard_region`]).
    ///
    /// Seule la création passe ici. Un tableau venu d'ailleurs (coffre, archive, corbeille d'une
    /// version d'avant) n'est jamais amorcé : sans état d'enveloppe, il attend son journal
    /// ([`Self::whiteboard_awaiting`]).
    pub(crate) fn hold_new_whiteboard(&self, board: &str) -> Result<()> {
        self.insert_whiteboard_state(board, &empty_update())
    }

    /// État d'un tableau (enveloppe ou région) et ses mises à jour en attente, sans les fusionner :
    /// une écriture les relit ensemble, sans réécrire l'état. `None` : pas d'état, ou état attendu.
    fn whiteboard_state_parts(&self, doc_id: &str) -> Result<Option<Vec<Vec<u8>>>> {
        let row: Option<(Vec<u8>, bool)> = self
            .conn
            .prepare_cached("SELECT state, awaiting FROM doc_states WHERE page_id = ?1")?
            .query_row([doc_id], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let Some((state, false)) = row else {
            return Ok(None);
        };
        let mut parts = vec![state];
        parts.extend(self.pending_updates(doc_id)?);
        Ok(Some(parts))
    }

    /// Reporte les tracés d'une région (`items` : tous ses objets) dans son état. Une région qui
    /// reçoit son premier tracé reçoit son état ; une écriture s'ajoute à la suite de l'état, sans
    /// le réécrire.
    ///
    /// Faux pour une région dont les tracés attendent encore leur journal (reçus avec la page,
    /// avant lui) : rien n'y est reporté. L'état d'une région ne s'aligne jamais sur une table qui
    /// ne l'a pas absorbé : il en retirerait, chez tous, les tracés que la table n'a pas encore.
    /// Faux de même pour un tableau sans état d'enveloppe : il n'a pas été créé ici, il attend, et
    /// aucun état de région n'est amorcé à la place de celui qui voyage (les deux appelants
    /// l'ont déjà écarté).
    pub(crate) fn reconcile_whiteboard_region(&self, board: &str, key: RegionKey, items: &[Value]) -> Result<bool> {
        if self.whiteboard_state_row(board)? != Some(false) {
            return Ok(false);
        }
        let doc_id = region_doc_id(board, key);
        let strokes: Vec<Value> = items.iter().filter(|item| is_stroke(item)).cloned().collect();
        match self.whiteboard_state_parts(&doc_id)? {
            Some(parts) => {
                let parts: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
                if let Some(update) = reconcile_region(&parts, &strokes, random_client())? {
                    self.append_doc_update(&doc_id, &update)?;
                }
            }
            None if self.whiteboard_state_row(&doc_id)?.is_some() => return Ok(false),
            None if strokes.is_empty() => {}
            None => self.insert_whiteboard_state(&doc_id, &seed_region(&strokes, random_client()))?,
        }
        Ok(true)
    }

    /// Reporte dans l'état de l'enveloppe ce qu'une écriture change : les champs du tableau s'ils
    /// sont donnés, et les objets écrits ou retirés. Rien d'autre n'y est comparé : le coût ne
    /// dépend pas de ce que l'écriture ne touche pas. Sans effet si l'enveloppe attend son journal
    /// (les appelants l'ont déjà écartée).
    pub(crate) fn amend_whiteboard_envelope(
        &self,
        board: &str,
        fields: Option<&Map<String, Value>>,
        change: EnvelopeChange,
    ) -> Result<()> {
        let Some(parts) = self.whiteboard_state_parts(board)? else {
            return Ok(());
        };
        let parts: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
        if let Some(update) = amend_envelope(&parts, fields, change, random_client())? {
            self.append_doc_update(board, &update)?;
        }
        Ok(())
    }

    /// Reporte un tableau écrit en entier (`update_page`, import) dans ses états : l'enveloppe
    /// (champs et tous les objets sauf les tracés), puis les tracés des régions réécrites
    /// (`touched`, toutes sans lui). Une page légère ne reporte que ses champs, ses cadres et ses
    /// connecteurs.
    pub(crate) fn reconcile_whiteboard_states(
        &self,
        board: &str,
        content: &Value,
        touched: Option<&HashSet<String>>,
    ) -> Result<()> {
        if self.whiteboard_state_row(board)? != Some(false) {
            return Ok(());
        }
        let Some(split) = whiteboard::split(content) else {
            return Ok(());
        };
        if split.light {
            return self.amend_whiteboard_envelope(
                board,
                Some(&split.fields),
                EnvelopeChange::Unplaced(&split.envelope),
            );
        }
        let mut objects = split.envelope.clone();
        let placed = split.regions.values().flatten();
        objects.extend(placed.filter(|item| !is_stroke(item)).cloned());
        whiteboard::sort_items(&mut objects);
        if let Some(parts) = self.whiteboard_state_parts(board)? {
            let parts: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
            if let Some(update) = reconcile_envelope(&parts, &split.fields, &objects, random_client())? {
                self.append_doc_update(board, &update)?;
            }
        }
        let keys: Vec<RegionKey> = match touched {
            Some(touched) => whiteboard::touched_regions(touched).collect(),
            None => {
                // Toutes : celles du contenu, et celles dont l'état existe mais que le contenu
                // n'a plus (leurs tracés sont retirés).
                let mut keys: HashSet<RegionKey> = split.regions.keys().copied().collect();
                keys.extend(self.whiteboard_region_states(board)?.into_iter().map(|(key, _)| key));
                keys.into_iter().collect()
            }
        };
        for key in keys {
            let items = split.regions.get(&key).map_or(&[][..], Vec::as_slice);
            // Une région qui attend son journal garde ce qui vient d'être rangé, sans report.
            self.reconcile_whiteboard_region(board, key, items)?;
        }
        Ok(())
    }

    /// Le tableau `board` attend-il encore un journal : celui de son enveloppe, ou celui d'une
    /// région reçue avec sa page ? Ce qui attend se lit, et ne s'écrit pas.
    ///
    /// Un tableau **sans état d'enveloppe** attend aussi (ADR 0023 §4, amendement du 9 décembre
    /// 2026). Un tableau créé ici a son état dès sa création : celui qui n'en a pas vient
    /// d'ailleurs (archive, corbeille ou base d'une version d'avant, copie figée gardée par un
    /// appareil qui vient d'être mis à jour), et un autre appareil a pu le tenir en Yjs. L'amorcer
    /// ici ferait un état rival de celui qui voyage. Rien n'est écrit pour le dire : la règle se
    /// lit à l'absence de la ligne, sans migration de données.
    ///
    /// À n'appeler que pour un tableau : une page d'un autre type sans état n'attend rien
    /// ([`Self::whiteboard_part_awaiting`] ne regarde que les lignes d'attente).
    pub fn whiteboard_awaiting(&self, board: &str) -> Result<bool> {
        Ok(self.whiteboard_state_row(board)?.is_none() || self.whiteboard_part_awaiting(board)?)
    }

    /// Une ligne d'attente existe-t-elle pour `id` ou pour une région `<id>@<rx>,<ry>` ? Lu dans
    /// les lignes d'attente seules : vaut pour n'importe quelle page, faux si ce n'est pas un
    /// tableau qui attend.
    pub(crate) fn whiteboard_part_awaiting(&self, id: &str) -> Result<bool> {
        let low = format!("{id}{REGION_SEPARATOR}");
        let high = format!("{id}{}", (REGION_SEPARATOR as u8 + 1) as char);
        Ok(self
            .conn
            .prepare_cached(
                "SELECT EXISTS (SELECT 1 FROM doc_states
                                WHERE awaiting = 1 AND (page_id = ?1 OR (page_id >= ?2 AND page_id < ?3)))",
            )?
            .query_row(params![id, low, high], |r| r.get(0))?)
    }

    /// Premier journal reçu pour un tableau présent ici sans état d'enveloppe (venu d'une archive,
    /// d'une corbeille ou d'une base d'avant) : son attente, jusque-là lue à l'absence de la
    /// ligne, est écrite, pour l'enveloppe et pour chaque région qui a des tracés. Sans cela,
    /// l'enveloppe arrivée, la première écriture dans une de ces régions amorcerait son état
    /// depuis des tracés qui ne l'ont pas absorbé. Sans effet pour un tableau qui a déjà son
    /// état d'enveloppe, attendu ou non, ou dont la page n'est pas ici (elle posera ses attentes
    /// en arrivant, [`Self::import_whiteboard_received`]).
    pub(crate) fn await_unheld_whiteboard(&self, board: &str) -> Result<()> {
        if self.whiteboard_state_row(board)?.is_some() {
            return Ok(());
        }
        if !self.is_whiteboard(board)? {
            return Ok(());
        }
        // Tableau resté entier dans son JSON (reçu par une version d'avant) : rangé d'abord, ses
        // régions se lisent dans la table.
        self.settle_inline_whiteboard_at(board)?;
        self.await_doc_state(board)?;
        for region in self.stored_whiteboard_regions(board)? {
            let items: Vec<Value> = serde_json::from_str(&region.items)?;
            if items.iter().any(is_stroke) {
                let key = RegionKey {
                    rx: region.rx,
                    ry: region.ry,
                };
                self.await_doc_state(&region_doc_id(board, key))?;
            }
        }
        Ok(())
    }

    /// Écrit un tableau reçu (version de page publiée par un autre appareil).
    ///
    /// **Tenu en Yjs ici, page présente** : la version reçue n'apporte que ses métadonnées (titre,
    /// icône, place, apparence, dates). Le contenu d'ici vient de ses états et ne bouge pas ; ni
    /// région ni état ne sont relus (ADR 0023 §4, amendement du 8 décembre 2026).
    ///
    /// **Sinon** : ses états voyagent chacun dans son journal, et le client de synchronisation des
    /// fichiers les copie dans n'importe quel ordre, avant ou après la page. Chaque partie rangée
    /// est donc celle de son état s'il est déjà ici, sinon celle de la copie reçue avec la page ;
    /// cette partie-là attend alors son journal, en lecture seule. Les parties : les tracés de
    /// chaque région (l'état de la région), et tout le reste (l'état de l'enveloppe).
    ///
    /// Un tableau reçu est **toujours** tenu en Yjs ailleurs (amendement du 9 décembre 2026) : il
    /// l'est dès sa création, sur l'appareil qui l'a créé. Une version reçue sans `yjs` est donc
    /// la copie figée d'un appareil resté sur une version d'avant, jamais un tableau que personne
    /// ne tient : rien n'est amorcé ici, quelle que soit la version lue.
    ///
    /// C'est ici que se tient la règle : un état ne s'aligne jamais sur une table qui ne l'a pas
    /// absorbé. La copie reçue avec la page peut dater d'avant ce que les journaux ont apporté :
    /// rangée telle quelle, la première écriture d'ici retirerait de l'état, donc chez tous, ce
    /// que la copie n'a pas. Tenue ici plutôt qu'à l'arrivée d'un journal ou qu'au report d'une
    /// écriture : c'est le seul moment où la table recule, le tableau se lit juste dès sa
    /// réception, et une écriture ne relit rien de plus.
    pub fn import_whiteboard_received(&self, page: &Page) -> Result<u16> {
        self.transaction(|s| {
            let board = page.id.as_str();
            // Tenu en Yjs ici : la version reçue n'apporte que ses métadonnées. Pas une version
            // d'un schéma plus récent, gardée telle quelle comme partout (plus bas).
            let writable = crate::content::is_writable(&page.kind, page.schema);
            if writable && s.whiteboard_state_row(board)? == Some(false) {
                if let Some(schema) = s.import_page_metadata(page)? {
                    return Ok(schema);
                }
            }
            s.place_whiteboard(page)
        })
    }

    /// Range un tableau d'après ses états et, pour les parties dont l'état n'est pas ici, d'après
    /// `page` ; ces parties attendent leur journal. C'est la seconde moitié de
    /// [`Self::import_whiteboard_received`], et l'écriture d'un tableau venu d'une archive.
    fn place_whiteboard(&self, page: &Page) -> Result<u16> {
        self.transaction(|s| {
            let board = page.id.as_str();
            let writable = crate::content::is_writable(&page.kind, page.schema);
            let region_states = s.whiteboard_region_states(board)?;
            // Version d'un schéma plus récent, ou tableau sans contenu : la page telle quelle.
            let frozen = match page.content.as_object() {
                Some(frozen) if writable => frozen,
                _ => {
                    // Un schéma que cette version ne sait pas écrire n'aligne aucun état d'ici.
                    let schema = s.import_page_with(page, writable)?;
                    s.await_doc_state(board)?;
                    return Ok(schema);
                }
            };
            // Ce qui est déjà arrivé.
            let envelope = match s.read_doc_state(board)?.filter(|state| !state.awaiting) {
                Some(state) => Some(envelope_from_state(&state.state)?),
                None => None,
            };
            let mut arrived: BTreeMap<RegionKey, Vec<Value>> = BTreeMap::new();
            for (key, doc_id) in &region_states {
                if let Some(state) = s.read_doc_state(doc_id)?.filter(|state| !state.awaiting) {
                    arrived.insert(*key, region_from_state(&state.state)?);
                }
            }
            // Ce que la copie garde : les parties dont l'état n'est pas arrivé. Elles l'attendent,
            // et l'attente est posée avant de ranger : le rangement reporte les tracés d'une
            // région sans état dans un état neuf. (Sans effet pour un état déjà attendu.)
            let mut awaited: HashSet<RegionKey> = HashSet::new();
            let mut kept: Vec<&Value> = Vec::new();
            let items = frozen.get("items").and_then(Value::as_array);
            for item in items.into_iter().flatten() {
                match whiteboard::place(item).region.filter(|_| is_stroke(item)) {
                    Some(key) if !arrived.contains_key(&key) => {
                        awaited.insert(key);
                        kept.push(item);
                    }
                    None if envelope.is_none() => kept.push(item),
                    _ => {}
                }
            }
            s.await_doc_state(board)?;
            for key in awaited {
                s.await_doc_state(&region_doc_id(board, key))?;
            }
            let (fields, objects) = match envelope {
                Some(envelope) => envelope,
                None => {
                    let fields = frozen.iter().filter(|(key, _)| key.as_str() != "items");
                    (
                        fields.map(|(key, value)| (key.clone(), value.clone())).collect(),
                        Vec::new(),
                    )
                }
            };
            let mut all: Vec<Value> = kept.into_iter().cloned().collect();
            all.extend(objects);
            all.extend(arrived.into_values().flatten());
            s.import_page_stored(&Page {
                content: envelope_value(fields, all),
                ..page.clone()
            })
        })
    }

    /// Identifiants des états **tenus** d'un tableau, pour l'archive (#656) : celui de son
    /// enveloppe, puis ceux de ses régions. Un état qui attend son journal n'en est pas : il est
    /// vide, et l'archive ne doit pas le donner pour l'état du tableau. Lu par la plage de clés
    /// du tableau, sans parcourir la table des états.
    pub(crate) fn whiteboard_held_states(&self, board: &str) -> Result<Vec<String>> {
        let low = format!("{board}{REGION_SEPARATOR}");
        let high = format!("{board}{}", (REGION_SEPARATOR as u8 + 1) as char);
        let mut stmt = self.conn.prepare_cached(
            "SELECT page_id FROM doc_states
             WHERE awaiting = 0 AND (page_id = ?1 OR (page_id >= ?2 AND page_id < ?3))
             ORDER BY page_id",
        )?;
        let ids = stmt
            .query_map(params![board, low, high], |r| r.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(ids
            .into_iter()
            .filter(|id| {
                matches!(
                    crate::ydoc::route_state(id).part,
                    StatePart::Whole | StatePart::WhiteboardRegion(_)
                )
            })
            .collect())
    }

    /// Repose un état de tableau apporté par une archive (#656), déjà vérifié
    /// ([`archived_state`]), avant que sa page soit écrite.
    ///
    /// - **Aucun état ici** : celui de l'archive, tel quel, à publier en entier. Cette base ne
    ///   sait pas ce qu'un coffre en a déjà : publier deux fois une mise à jour Yjs ne change rien.
    /// - **Un état ici** (page supprimée après un passage de synchronisation, ou à la corbeille :
    ///   ses états restent) : c'est le même document Yjs à deux moments, puisqu'un tableau n'est
    ///   jamais amorcé. Les deux se fusionnent : une archive plus ancienne que l'état d'ici n'en
    ///   retire rien, et ce qui a été effacé depuis ne revient pas.
    /// - **Un état attendu ici** : celui de l'archive lève l'attente, comme le ferait le journal.
    ///
    /// L'état ne s'aligne sur aucune table : c'est la page, écrite ensuite, qui est rangée
    /// d'après lui ([`Self::import_whiteboard_archived`]).
    pub(crate) fn restore_archived_state(&self, doc_id: &str, archived: &[u8]) -> Result<()> {
        match self.read_doc_state(doc_id)? {
            None => {
                self.conn.execute(
                    "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)",
                    params![doc_id, archived, empty_update()],
                )?;
            }
            Some(here) if here.awaiting => {
                self.conn.execute(
                    "UPDATE doc_states SET state = ?2, awaiting = 0, dirty = dirty + 1 WHERE page_id = ?1",
                    params![doc_id, archived],
                )?;
            }
            Some(here) => {
                let merged = crate::ydoc::apply(&here.state, &[archived])?;
                if merged != here.state {
                    self.write_doc_state(doc_id, &merged)?;
                }
            }
        }
        Ok(())
    }

    /// Le tableau a-t-il au moins un état ici, tenu ou attendu ? Celui d'une région compte : son
    /// journal peut être arrivé seul.
    pub(crate) fn whiteboard_has_states(&self, board: &str) -> Result<bool> {
        Ok(self.whiteboard_state_row(board)?.is_some() || !self.whiteboard_region_states(board)?.is_empty())
    }

    /// Écrit un tableau importé d'une archive, absent d'ici, dont au moins un état est en base :
    /// reposé à l'instant depuis l'archive ([`Self::restore_archived_state`]) ou resté ici après
    /// une suppression (#647). Chaque partie est rangée d'après son état ; une partie sans état
    /// est celle de `pages.json`, et attend son journal. **L'état fait foi** : un état ne s'aligne
    /// jamais sur une table qui ne l'a pas absorbé.
    ///
    /// Vrai si le tableau rangé n'est pas celui de `pages.json`, dont le contenu est alors gardé
    /// en version de la page.
    ///
    /// Un tableau jamais écrit (contenu `null`) garde son contenu, et ses régions rejoignent
    /// leurs états s'il en a.
    pub(crate) fn import_whiteboard_archived(&self, page: &Page) -> Result<bool> {
        let place = |s: &Self| -> Result<()> {
            s.place_whiteboard(page)?;
            if !page.content.is_object() {
                s.absorb_whiteboard_states(&page.id)?;
            }
            Ok(())
        };
        self.transaction(|s| {
            place(s)?;
            if s.get_page(&page.id)?.content == page.content {
                return Ok(false);
            }
            // Cas rare, écrit trois fois : une version se prend sur les tables, qui reçoivent donc
            // le contenu de l'archive le temps de la prendre, sans qu'aucun état ne le suive.
            s.import_page_with(page, false)?;
            s.create_version(&page.id, VersionOrigin::FromArchive, None)?;
            place(s)?;
            Ok(true)
        })
    }

    /// Remet la table d'un tableau au niveau de ses états : l'enveloppe, tous ses objets et les
    /// tracés de chaque région qui a un état ; vrai si le tableau a changé. Pour un tableau qui
    /// revient de la corbeille (`catch_up_with_states`) : des journaux ont pu arriver pendant qu'il
    /// n'avait pas de page où les ranger, et ses régions reviennent comme au jour de son départ.
    pub(crate) fn absorb_whiteboard_states(&self, board: &str) -> Result<bool> {
        if self.whiteboard_state_row(board)? == Some(false) {
            return self.refresh_whiteboard_envelope(board, None);
        }
        // Enveloppe encore attendue : les tracés des régions dont l'état est arrivé.
        let mut changed = false;
        for (key, _) in self.whiteboard_region_states(board)? {
            changed |= self.refresh_whiteboard_region(board, key)?;
        }
        Ok(changed)
    }

    /// Contenu entier du tableau d'après ses états : l'enveloppe et ses objets, puis les tracés
    /// de chaque région (ceux d'une région dont l'état n'est pas encore arrivé sont ceux d'ici).
    pub(crate) fn whiteboard_content_from_states(&self, board: &str) -> Result<Option<Value>> {
        let state = match self.read_doc_state(board)? {
            Some(state) if !state.awaiting => state.state,
            _ => return Ok(None),
        };
        let (fields, objects) = envelope_from_state(&state)?;
        let mut strokes: BTreeMap<RegionKey, Vec<Value>> = BTreeMap::new();
        for region in self.stored_whiteboard_regions(board)? {
            let key = RegionKey {
                rx: region.rx,
                ry: region.ry,
            };
            let stored: Vec<Value> = serde_json::from_str(&region.items)?;
            strokes.insert(key, stored.into_iter().filter(is_stroke).collect());
        }
        for (key, doc_id) in self.whiteboard_region_states(board)? {
            if let Some(region) = self.read_doc_state(&doc_id)?.filter(|s| !s.awaiting) {
                strokes.insert(key, region_from_state(&region.state)?);
            }
        }
        // Dans l'ordre où le tableau se lit : les cadres et les connecteurs, puis chaque région.
        let mut items: Vec<Value> = Vec::new();
        let mut regions = strokes;
        for item in objects {
            match whiteboard::place(&item).region {
                None => items.push(item),
                Some(key) => regions.entry(key).or_default().push(item),
            }
        }
        for mut region in regions.into_values() {
            whiteboard::sort_items(&mut region);
            items.extend(region);
        }
        Ok(Some(envelope_value(fields, items)))
    }

    /// Le tableau peut-il ranger ce que ses états reçoivent ? Faux pour une page absente (journal
    /// arrivé avant elle : l'état est gardé pour elle), d'un autre type, ou d'un schéma que cette
    /// version ne sait pas écrire.
    fn whiteboard_absorbs(&self, board: &str) -> Result<bool> {
        match self.kind_and_schema(board) {
            Ok((kind, schema)) => Ok(kind == PageKind::Whiteboard && crate::content::is_writable(&kind, schema)),
            Err(CoreError::PageNotFound(_)) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Tracés d'une région d'après son état, s'il est arrivé.
    fn whiteboard_region_strokes(&self, board: &str, key: RegionKey) -> Result<Option<Vec<Value>>> {
        match self.read_doc_state(&region_doc_id(board, key))?.filter(|s| !s.awaiting) {
            Some(state) => Ok(Some(region_from_state(&state.state)?)),
            None => Ok(None),
        }
    }

    /// Réécrit les tracés d'une région d'après son état s'ils en diffèrent ; vrai si elle a
    /// changé. Seule cette région est relue : ni les autres, ni le tableau entier. Ses autres
    /// objets restent ceux de la table : ils viennent de l'état de l'enveloppe.
    pub(crate) fn refresh_whiteboard_region(&self, board: &str, key: RegionKey) -> Result<bool> {
        if !self.whiteboard_absorbs(board)? {
            return Ok(false);
        }
        let Some(strokes) = self.whiteboard_region_strokes(board, key)? else {
            return Ok(false);
        };
        // Tableau resté entier dans son JSON : rangé avant de recevoir une région.
        self.settle_inline_whiteboard_at(board)?;
        let previous = self.region_items(board, key)?.unwrap_or_default();
        let mut items: Vec<Value> = previous.iter().filter(|item| !is_stroke(item)).cloned().collect();
        items.extend(strokes);
        whiteboard::sort_items(&mut items);
        self.rewrite_whiteboard_region(board, key, &previous, items)
    }

    /// Range ce que l'état de l'enveloppe a reçu ; vrai si le tableau a changé.
    ///
    /// `previous` : cet état avant la mise à jour reçue, que la table avait absorbé. Seules les
    /// régions dont un objet a changé entre les deux (ajouté, retiré, modifié, parti ou arrivé)
    /// sont relues et réécrites, pas le tableau ; leurs tracés restent ceux de la table, ils
    /// viennent de l'état de leur région.
    ///
    /// Sans lui (premier journal reçu, retour de la corbeille), la table n'a rien absorbé : chaque
    /// région est comparée à ses états, objets et tracés.
    ///
    /// Une enveloppe illisible part en quarantaine et l'état la remplace.
    pub(crate) fn refresh_whiteboard_envelope(&self, board: &str, previous: Option<&[u8]>) -> Result<bool> {
        let stored = match self.load_stored(board) {
            Ok(stored) => stored,
            Err(CoreError::PageNotFound(_)) => return Ok(false),
            Err(e) => return Err(e),
        };
        let page = &stored.page;
        if page.kind != PageKind::Whiteboard || !crate::content::is_writable(&page.kind, page.schema) {
            return Ok(false);
        }
        let Some(state) = self.read_doc_state(board)?.filter(|s| !s.awaiting) else {
            return Ok(false);
        };
        let (fields, objects) = envelope_from_state(&state.state)?;
        if stored.content_error.is_none() {
            self.settle_inline_whiteboard(page)?;
        }
        // Régions à relire.
        let mut keys: BTreeSet<RegionKey> = BTreeSet::new();
        match previous {
            Some(previous) => {
                let (_, before) = envelope_from_state(previous)?;
                let before: HashMap<&str, &Value> =
                    before.iter().filter_map(|item| Some((item_id(item)?, item))).collect();
                let mut after: HashSet<&str> = HashSet::new();
                for item in &objects {
                    let Some(id) = item_id(item) else { continue };
                    after.insert(id);
                    let old = before.get(id).copied();
                    if old != Some(item) {
                        keys.extend(whiteboard::place(item).region);
                        keys.extend(old.and_then(|old| whiteboard::place(old).region));
                    }
                }
                let gone = before.iter().filter(|(id, _)| !after.contains(*id));
                keys.extend(gone.filter_map(|(_, old)| whiteboard::place(old).region));
            }
            None => {
                keys.extend(objects.iter().filter_map(|item| whiteboard::place(item).region));
                let stored = self.whiteboard_region_summaries(board)?;
                keys.extend(stored.iter().map(|region| RegionKey {
                    rx: region.rx,
                    ry: region.ry,
                }));
                keys.extend(self.whiteboard_region_states(board)?.into_iter().map(|(key, _)| key));
            }
        }
        let mut unplaced: Vec<Value> = Vec::new();
        let mut placed: BTreeMap<RegionKey, Vec<Value>> = BTreeMap::new();
        for item in objects {
            match whiteboard::place(&item).region {
                None => unplaced.push(item),
                Some(key) if keys.contains(&key) => placed.entry(key).or_default().push(item),
                Some(_) => {}
            }
        }
        let mut changed = false;
        for key in keys {
            let stored = self.region_items(board, key)?.unwrap_or_default();
            let strokes = match previous {
                Some(_) => None,
                None => self.whiteboard_region_strokes(board, key)?,
            };
            let mut items = placed.remove(&key).unwrap_or_default();
            match strokes {
                Some(strokes) => items.extend(strokes),
                None => items.extend(stored.iter().filter(|item| is_stroke(item)).cloned()),
            }
            whiteboard::sort_items(&mut items);
            changed |= self.rewrite_whiteboard_region(board, key, &stored, items)?;
        }
        // Champs du tableau, cadres et connecteurs : dans la page.
        if stored.content_error.is_none() {
            let current = self.load_stored(board)?.page.content;
            let (current_fields, mut current_items) = envelope_parts(&current);
            whiteboard::sort_items(&mut current_items);
            if current_fields == fields && current_items == unplaced {
                return Ok(changed);
            }
        }
        // Page légère : seule l'enveloppe est écrite, les régions restent celles de la table.
        let mut content = fields;
        content.insert("items".into(), Value::Array(unplaced));
        content.insert(LIGHT_KEY.into(), Value::Array(Vec::new()));
        self.update_page_from_doc(
            board,
            PagePatch {
                content: Some(Value::Object(content)),
                ..PagePatch::default()
            },
        )?;
        Ok(true)
    }
}
