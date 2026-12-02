//! Documents en Yjs (ADR 0005, B3.2, issue 101).
//!
//! L'état d'un document à blocs est un `Y.Doc`, partagé par l'éditeur (`y-tiptap`, extension
//! `Collaboration` de TipTap) et le cœur (`yrs`), au même format binaire. Le cœur garde aussi le
//! **JSON ProseMirror** de la page (`pages.content`) : c'est lui que lisent l'index, les relations,
//! les tâches, la recherche et les exports, qui ne changent donc pas.
//!
//! - **Forme** (celle de `y-tiptap`) : fragment XML `default` ; un nœud est un élément XML dont le
//!   nom est le type et les attributs ceux du nœud (sauf les valeurs nulles) ; des nœuds texte
//!   consécutifs forment un texte XML dont chaque attribut de mise en forme est une marque (clé :
//!   son type, valeur : ses attributs). Les attributs du nœud racine (`doc`, décorations de la
//!   page, #91), que `y-tiptap` ne synchronise pas, sont dans la carte `docAttrs`.
//! - **JSON dérivé** ([`to_json`]) : même règle que `yXmlFragmentToProsemirrorJSON` de `y-tiptap`
//!   (attributs nuls absents), marques triées par type pour qu'il soit le même partout. Il ne
//!   diffère du JSON de l'éditeur que par ces deux points ([`normalize`] les efface).
//! - **Amorce** ([`seed`]) : un document qui n'a pas encore d'état Yjs en reçoit un, construit
//!   depuis son JSON avec un identifiant de client dérivé de la page et du contenu. Deux appareils
//!   qui amorcent la même page au même contenu produisent la même mise à jour : Yjs la reconnaît
//!   et ne duplique rien.
//! - **Stockage** (table `doc_states`) : l'état complet, ce que le coffre en a déjà (`shared`,
//!   pour n'envoyer que la différence), un compteur de modifications à publier (`dirty`) et
//!   l'attente de l'état d'un autre appareil (`awaiting`, page reçue avant son journal).

use std::collections::{HashMap, HashSet};
use std::sync::Arc;

use rusqlite::{params, OptionalExtension};
use serde_json::{Map, Value};
use yrs::types::text::YChange;
use yrs::types::{Attrs, ToJson};
use yrs::updates::decoder::Decode;
use yrs::{
    Any, Doc, GetString, Map as _, Options, Out, ReadTxn, StateVector, Text, Transact, Update, Xml, XmlElementPrelim,
    XmlFragment, XmlOut, XmlTextPrelim, XmlTextRef,
};

use crate::error::{CoreError, Result};
use crate::model::{Page, PageKind, PagePatch};
use crate::store::SqliteStore;

/// Nom du fragment XML (option `field` de l'extension `Collaboration`, `default` par défaut).
pub const FRAGMENT: &str = "default";
/// Carte des attributs du nœud racine.
pub const DOC_ATTRS: &str = "docAttrs";
/// Réglage local : curseurs de lecture du journal des documents (`inkoi-sync`).
pub const CURSORS_KEY: &str = "sync.docCursors";

/// Migration 11 : état Yjs des documents.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE doc_states (
        page_id   TEXT PRIMARY KEY,
        state     BLOB NOT NULL,
        shared    BLOB NOT NULL,
        dirty     INTEGER NOT NULL DEFAULT 0,
        awaiting  INTEGER NOT NULL DEFAULT 0
    );
    -- Mises à jour de l'éditeur ajoutées à la suite de l'état, regroupées de temps en temps :
    -- un enregistrement n'écrit que quelques octets, pas tout l'état (ADR 0007).
    CREATE TABLE doc_pending (
        id       INTEGER PRIMARY KEY,
        page_id  TEXT NOT NULL,
        data     BLOB NOT NULL
    );
    CREATE INDEX doc_pending_page ON doc_pending(page_id, id);
"#;

/// Au-delà de ce nombre de mises à jour en attente, elles rejoignent l'état.
const PENDING_MAX: i64 = 64;

/// Mise à jour vide (aucune structure, aucune suppression).
pub fn empty_update() -> Vec<u8> {
    Doc::new().transact().encode_state_as_update_v1(&StateVector::default())
}

fn invalid(reason: impl Into<String>) -> CoreError {
    CoreError::InvalidContent {
        page: String::new(),
        reason: reason.into(),
    }
}

/// Mise à jour en base64 (échanges avec l'interface).
pub fn to_base64(update: &[u8]) -> String {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD.encode(update)
}

/// Mise à jour reçue de l'interface, en base64.
pub fn from_base64(text: &str) -> Result<Vec<u8>> {
    use base64::Engine as _;
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .map_err(|_| invalid("mise à jour Yjs illisible"))
}

/// Vérifie qu'une mise à jour Yjs (encodage v1) se décode.
pub fn check_update(update: &[u8]) -> Result<()> {
    Update::decode_v1(update)
        .map(|_| ())
        .map_err(|_| invalid("mise à jour Yjs illisible"))
}

/// Fusionne des mises à jour en une seule.
pub fn merge(updates: &[&[u8]]) -> Result<Vec<u8>> {
    yrs::merge_updates_v1(updates).map_err(|_| invalid("mise à jour Yjs illisible"))
}

/// État complet après application de `updates` à `state` : lu dans un document puis réencodé.
/// Plus rapide à relire que la fusion brute des mises à jour (`merge`), qui garde leur découpage :
/// c'est la forme gardée en base (ADR 0007, enregistrement du document de 2 000 blocs).
pub fn apply(state: &[u8], updates: &[&[u8]]) -> Result<Vec<u8>> {
    let doc = load(state)?;
    {
        let mut txn = doc.transact_mut();
        for update in updates {
            let decoded = Update::decode_v1(update).map_err(|_| invalid("mise à jour Yjs illisible"))?;
            txn.apply_update(decoded)
                .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
        }
    }
    let state = doc.transact().encode_state_as_update_v1(&StateVector::default());
    Ok(state)
}

/// Ce que `update` contient de plus que `base` (à envoyer). Les suppressions sont toujours
/// incluses : Yjs les décrit par un ensemble, pas par des numéros.
pub fn diff(update: &[u8], base: &[u8]) -> Result<Vec<u8>> {
    let sv = yrs::encode_state_vector_from_update_v1(base).map_err(|_| invalid("mise à jour Yjs illisible"))?;
    yrs::diff_updates_v1(update, &sv).map_err(|_| invalid("mise à jour Yjs illisible"))
}

fn load(update: &[u8]) -> Result<Doc> {
    let doc = Doc::new();
    let decoded = Update::decode_v1(update).map_err(|_| invalid("mise à jour Yjs illisible"))?;
    doc.transact_mut()
        .apply_update(decoded)
        .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
    Ok(doc)
}

// ---------------------------------------------------------------------------------------------
// Valeurs

pub(crate) fn any_to_json(any: &Any) -> Value {
    match any {
        Any::Null | Any::Undefined | Any::Buffer(_) => Value::Null,
        Any::Bool(b) => Value::Bool(*b),
        Any::Number(yrs::Number::Int(i)) => Value::from(*i),
        Any::Number(yrs::Number::Float(f)) => number(*f),
        Any::String(s) => Value::String(s.to_string()),
        Any::Array(items) => Value::Array(items.iter().map(any_to_json).collect()),
        Any::Map(map) => Value::Object(map.iter().map(|(k, v)| (k.clone(), any_to_json(v))).collect()),
    }
}

/// Un nombre entier s'écrit comme en JavaScript (`2`, pas `2.0`) : même JSON des deux côtés.
pub(crate) fn number(f: f64) -> Value {
    if f.fract() == 0.0 && f.abs() <= 9_007_199_254_740_991.0 {
        Value::from(f as i64)
    } else {
        serde_json::Number::from_f64(f).map_or(Value::Null, Value::Number)
    }
}

pub(crate) fn json_to_any(value: &Value) -> Any {
    match value {
        Value::Null => Any::Null,
        Value::Bool(b) => Any::Bool(*b),
        Value::Number(n) => match n.as_i64() {
            Some(i) => Any::Number(yrs::Number::Int(i)),
            None => Any::Number(yrs::Number::Float(n.as_f64().unwrap_or(0.0))),
        },
        Value::String(s) => Any::String(Arc::from(s.as_str())),
        Value::Array(items) => Any::Array(items.iter().map(json_to_any).collect()),
        Value::Object(map) => Any::Map(Arc::new(
            map.iter()
                .map(|(k, v)| (k.clone(), json_to_any(v)))
                .collect::<HashMap<_, _>>(),
        )),
    }
}

fn out_to_json<T: ReadTxn>(out: &Out, txn: &T) -> Value {
    match out {
        Out::Any(any) => any_to_json(any),
        other => any_to_json(&other.to_json(txn)),
    }
}

// ---------------------------------------------------------------------------------------------
// Y → JSON

/// Nom d'une marque d'après sa clé : `y-tiptap` suffixe d'une empreinte (`--` et 8 caractères
/// base64) les marques qui peuvent se superposer.
fn mark_name(key: &str) -> &str {
    if let Some((name, hash)) = key.rsplit_once("--") {
        let base64 = |b: u8| b.is_ascii_alphanumeric() || b == b'+' || b == b'/' || b == b'=';
        if hash.len() == 8 && hash.bytes().all(base64) {
            return name;
        }
    }
    key
}

fn text_to_json<T: ReadTxn>(text: &XmlTextRef, txn: &T, out: &mut Vec<Value>) {
    for chunk in text.diff(txn, YChange::identity) {
        let Out::Any(Any::String(s)) = &chunk.insert else {
            continue;
        };
        let mut node = Map::new();
        node.insert("type".into(), "text".into());
        node.insert("text".into(), Value::String(s.to_string()));
        if let Some(attributes) = chunk.attributes.filter(|a| !a.is_empty()) {
            let mut marks: Vec<(String, Value)> = attributes
                .iter()
                .filter(|(_, v)| !matches!(v, Any::Null | Any::Undefined))
                .map(|(k, v)| (mark_name(k).to_owned(), any_to_json(v)))
                .collect();
            marks.sort_by(|a, b| a.0.cmp(&b.0));
            let marks: Vec<Value> = marks
                .into_iter()
                .map(|(name, attrs)| {
                    let mut mark = Map::new();
                    mark.insert("type".into(), Value::String(name));
                    if attrs.as_object().is_some_and(|o| !o.is_empty()) {
                        mark.insert("attrs".into(), attrs);
                    }
                    Value::Object(mark)
                })
                .collect();
            if !marks.is_empty() {
                node.insert("marks".into(), Value::Array(marks));
            }
        }
        out.push(Value::Object(node));
    }
}

fn node_to_json<T: ReadTxn>(node: &XmlOut, txn: &T, out: &mut Vec<Value>) {
    match node {
        XmlOut::Element(el) => {
            let mut json = Map::new();
            json.insert("type".into(), Value::String(el.tag().to_string()));
            let attrs: Map<String, Value> = el
                .attributes(txn)
                .map(|(k, v)| (k.to_owned(), out_to_json(&v, txn)))
                .filter(|(_, v)| !v.is_null())
                .collect();
            if !attrs.is_empty() {
                json.insert("attrs".into(), Value::Object(sorted(attrs)));
            }
            let mut children = Vec::new();
            for child in el.children(txn) {
                node_to_json(&child, txn, &mut children);
            }
            if !children.is_empty() {
                json.insert("content".into(), Value::Array(children));
            }
            out.push(Value::Object(json));
        }
        XmlOut::Text(text) => text_to_json(text, txn, out),
        XmlOut::Fragment(_) => {}
    }
}

fn sorted(map: Map<String, Value>) -> Map<String, Value> {
    let mut entries: Vec<_> = map.into_iter().collect();
    entries.sort_by(|a, b| a.0.cmp(&b.0));
    entries.into_iter().collect()
}

/// JSON ProseMirror d'un document Yjs (état complet ou mise à jour).
pub fn to_json(update: &[u8]) -> Result<Value> {
    let doc = load(update)?;
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let attrs_map = doc.get_or_insert_map(DOC_ATTRS);
    let txn = doc.transact();
    Ok(doc_json(&fragment, &attrs_map, &txn))
}

/// JSON ProseMirror d'un document Yjs déjà ouvert.
fn doc_json<T: ReadTxn>(fragment: &yrs::XmlFragmentRef, attrs_map: &yrs::MapRef, txn: &T) -> Value {
    let mut content = Vec::new();
    for child in fragment.children(txn) {
        node_to_json(&child, txn, &mut content);
    }
    let mut json = Map::new();
    json.insert("type".into(), "doc".into());
    let attrs: Map<String, Value> = attrs_map
        .iter(txn)
        .map(|(k, v)| (k.to_owned(), out_to_json(&v, txn)))
        .filter(|(_, v)| !v.is_null())
        .collect();
    if !attrs.is_empty() {
        json.insert("attrs".into(), Value::Object(sorted(attrs)));
    }
    json.insert("content".into(), Value::Array(content));
    Value::Object(json)
}

/// Nœuds texte voisins aux mêmes marques réunis, comme ProseMirror le fait toujours (un JSON écrit
/// à la main ou par une ancienne version peut les avoir séparés ; Yjs les réunit).
fn merge_texts(items: impl Iterator<Item = Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for item in items {
        let is_text = |v: &Value| v.get("type").and_then(Value::as_str) == Some("text");
        if let Some(last) = out.last_mut() {
            if is_text(last) && is_text(&item) && last.get("marks") == item.get("marks") {
                let joined = format!(
                    "{}{}",
                    last.get("text").and_then(Value::as_str).unwrap_or(""),
                    item.get("text").and_then(Value::as_str).unwrap_or("")
                );
                last["text"] = Value::String(joined);
                continue;
            }
        }
        out.push(item);
    }
    out
}

/// Forme comparable d'un JSON ProseMirror : attributs nuls et vides retirés, marques triées.
/// Le JSON de l'éditeur et le JSON dérivé d'un même document ont la même forme normalisée.
pub fn normalize(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::new();
            for (key, v) in map {
                match key.as_str() {
                    "attrs" => {
                        let attrs: Map<String, Value> = v
                            .as_object()
                            .map(|o| {
                                o.iter()
                                    .filter(|(_, x)| !x.is_null())
                                    .map(|(k, x)| (k.clone(), x.clone()))
                            })
                            .into_iter()
                            .flatten()
                            .collect();
                        if !attrs.is_empty() {
                            out.insert(key.clone(), Value::Object(attrs));
                        }
                    }
                    "marks" => {
                        let mut marks: Vec<Value> = v.as_array().into_iter().flatten().map(normalize).collect();
                        marks.sort_by(|a, b| {
                            let name = |m: &Value| m.get("type").and_then(Value::as_str).unwrap_or("").to_owned();
                            name(a).cmp(&name(b))
                        });
                        if !marks.is_empty() {
                            out.insert(key.clone(), Value::Array(marks));
                        }
                    }
                    "content" => {
                        let items = merge_texts(v.as_array().into_iter().flatten().map(normalize));
                        if !items.is_empty() || map.get("type").and_then(Value::as_str) == Some("doc") {
                            out.insert(key.clone(), Value::Array(items));
                        }
                    }
                    _ => {
                        out.insert(key.clone(), normalize(v));
                    }
                }
            }
            Value::Object(out)
        }
        Value::Array(items) => Value::Array(items.iter().map(normalize).collect()),
        other => other.clone(),
    }
}

// ---------------------------------------------------------------------------------------------
// JSON → Y

/// Identifiant de client de l'amorce : dérivé de la page et de son contenu normalisé, pour que
/// deux appareils produisent la même amorce. Plus grand que 2³¹ pour ne pas croiser les
/// identifiants que tire `yjs` (entiers non signés de 32 bits).
pub fn seed_client(page_id: &str, content: &Value) -> u64 {
    use std::hash::Hasher;
    // FNV-1a 64 bits : stable d'une version et d'une machine à l'autre (pas `DefaultHasher`).
    struct Fnv(u64);
    impl Hasher for Fnv {
        fn finish(&self) -> u64 {
            self.0
        }
        fn write(&mut self, bytes: &[u8]) {
            for b in bytes {
                self.0 ^= u64::from(*b);
                self.0 = self.0.wrapping_mul(0x100_0000_01b3);
            }
        }
    }
    let mut hasher = Fnv(0xcbf2_9ce4_8422_2325);
    hasher.write(page_id.as_bytes());
    hasher.write(b"\0");
    hasher.write(normalize(content).to_string().as_bytes());
    // Entre 2³² et 2⁵³ : entier exact en JavaScript, hors des tirages de `yjs`.
    (1u64 << 32) | (hasher.finish() & ((1u64 << 52) - 1))
}

fn attrs_of(value: &Value) -> impl Iterator<Item = (&String, &Value)> {
    value
        .get("attrs")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(|(_, v)| !v.is_null())
}

/// Écrit une suite de nœuds texte dans un texte XML, toujours dans le même ordre (marques
/// triées, une par appel) : la mise à jour ne dépend pas de l'ordre d'une table de hachage.
fn write_text(text: &XmlTextRef, txn: &mut yrs::TransactionMut, nodes: &[&Value]) {
    // Du dernier au premier, au début : aucune mise en forme héritée du morceau précédent.
    for node in nodes.iter().rev() {
        let chunk = node.get("text").and_then(Value::as_str).unwrap_or("");
        if chunk.is_empty() {
            continue;
        }
        let len = chunk.encode_utf16().count() as u32;
        let mut marks: Vec<(&str, Value)> = node
            .get("marks")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|m| {
                let name = m.get("type")?.as_str()?;
                let attrs = m.get("attrs").cloned().unwrap_or_else(|| Value::Object(Map::new()));
                Some((name, attrs))
            })
            .collect();
        marks.sort_by(|a, b| a.0.cmp(b.0));
        match marks.split_first() {
            None => text.insert(txn, 0, chunk),
            Some(((name, attrs), rest)) => {
                let first: Attrs = HashMap::from([(Arc::from(*name), json_to_any(attrs))]);
                text.insert_with_attributes(txn, 0, chunk, first);
                for (name, attrs) in rest {
                    let one: Attrs = HashMap::from([(Arc::from(*name), json_to_any(attrs))]);
                    text.format(txn, 0, len, one);
                }
            }
        }
    }
}

fn write_children<F: XmlFragment>(parent: &F, txn: &mut yrs::TransactionMut, children: &[Value]) {
    write_children_at(parent, txn, 0, children);
}

fn write_children_at<F: XmlFragment>(parent: &F, txn: &mut yrs::TransactionMut, start: u32, children: &[Value]) {
    let mut index = start;
    let mut i = 0;
    while i < children.len() {
        let child = &children[i];
        if child.get("type").and_then(Value::as_str) == Some("text") {
            let mut run = Vec::new();
            while i < children.len() && children[i].get("type").and_then(Value::as_str) == Some("text") {
                run.push(&children[i]);
                i += 1;
            }
            let text = parent.insert(txn, index, XmlTextPrelim::new(""));
            write_text(&text, txn, &run);
            index += 1;
            continue;
        }
        let tag = child.get("type").and_then(Value::as_str).unwrap_or("paragraph");
        let element = parent.insert(txn, index, XmlElementPrelim::empty(tag));
        let mut attrs: Vec<_> = attrs_of(child).collect();
        attrs.sort_by(|a, b| a.0.cmp(b.0));
        for (key, value) in attrs {
            element.insert_attribute(txn, key.as_str(), json_to_any(value));
        }
        if let Some(content) = child.get("content").and_then(Value::as_array) {
            write_children(&element, txn, content);
        }
        index += 1;
        i += 1;
    }
}

/// Mise à jour qui crée un document Yjs depuis un JSON ProseMirror (`doc`), au nom du client
/// `client`. Le même JSON et le même client donnent la même mise à jour.
pub fn seed(content: &Value, client: u64) -> Vec<u8> {
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(client),
        // Positions en UTF-16, comme `yjs` dans l'éditeur.
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let attrs_map = doc.get_or_insert_map(DOC_ATTRS);
    let mut txn = doc.transact_mut();
    let mut attrs: Vec<_> = attrs_of(content).collect();
    attrs.sort_by(|a, b| a.0.cmp(b.0));
    for (key, value) in attrs {
        attrs_map.insert(&mut txn, key.as_str(), json_to_any(value));
    }
    if let Some(children) = content.get("content").and_then(Value::as_array) {
        write_children(&fragment, &mut txn, children);
    }
    txn.encode_update_v1()
}

/// État Yjs qu'aurait un document à sa première ouverture : son amorce, la même sur tous les
/// appareils pour la même page au même contenu.
pub(crate) fn seed_state(page_id: &str, content: &Value) -> Result<Vec<u8>> {
    apply(&seed(content, seed_client(page_id, content)), &[])
}

/// Identifiant de client pour une modification faite par le cœur : tiré au hasard (comme `yjs`),
/// hors de la plage des amorces.
pub(crate) fn random_client() -> u64 {
    let bytes = uuid::Uuid::new_v4().into_bytes();
    u64::from(u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) | 1)
}

/// Mise à jour qui amène le document `state` au contenu `content`, au nom du client `client` :
/// les blocs identiques au début et à la fin sont gardés, ceux du milieu remplacés, et les
/// attributs du nœud racine alignés. `None` si rien ne change.
///
/// `previous` : le contenu que l'état représentait (celui de la page avant l'écriture). Les blocs
/// sont alors comparés sur ce JSON déjà en mémoire, sans dériver tout le document (chemin chaud :
/// une tâche cochée depuis l'agenda dans le document de 2 000 blocs, ADR 0007).
///
/// `state` : l'état puis les mises à jour qui le suivent, lus dans un seul document. Renvoie la
/// mise à jour et le nouvel état complet.
pub fn replace_update(
    state: &[&[u8]],
    content: &Value,
    previous: Option<&Value>,
    client: u64,
) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(client),
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    {
        let mut txn = doc.transact_mut();
        for part in state {
            let decoded = Update::decode_v1(part).map_err(|_| invalid("mise à jour Yjs illisible"))?;
            txn.apply_update(decoded)
                .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
        }
    }
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let attrs_map = doc.get_or_insert_map(DOC_ATTRS);
    let empty = Vec::new();
    let new_blocks = content.get("content").and_then(Value::as_array).unwrap_or(&empty);
    let (old_blocks, old_attrs) = {
        let txn = doc.transact();
        let len = fragment.len(&txn) as usize;
        // Le contenu d'avant décrit l'état (même nombre de blocs) : il sert de référence. Sinon
        // (archive, corbeille, contenu illisible), les blocs sont dérivés de l'état.
        let blocks: std::borrow::Cow<[Value]> = match previous.and_then(|p| p.get("content")).and_then(Value::as_array)
        {
            Some(blocks) if blocks.len() == len => std::borrow::Cow::Borrowed(blocks.as_slice()),
            _ => fragment
                .children(&txn)
                .map(|child| {
                    let mut out = Vec::new();
                    node_to_json(&child, &txn, &mut out);
                    out.into_iter().next().unwrap_or(Value::Null)
                })
                .collect::<Vec<_>>()
                .into(),
        };
        let attrs: Map<String, Value> = attrs_map
            .iter(&txn)
            .map(|(k, v)| (k.to_owned(), out_to_json(&v, &txn)))
            .collect();
        (blocks, attrs)
    };
    // Même bloc : JSON identique (cas courant, sans copie), sinon même forme normalisée.
    let same = |a: &Value, b: &Value| a == b || normalize(a) == normalize(b);
    let prefix = old_blocks
        .iter()
        .zip(new_blocks)
        .take_while(|(a, b)| same(a, b))
        .count();
    let max_suffix = old_blocks.len().min(new_blocks.len()) - prefix;
    let suffix = old_blocks
        .iter()
        .rev()
        .zip(new_blocks.iter().rev())
        .take(max_suffix)
        .take_while(|(a, b)| same(a, b))
        .count();
    let new_attrs: Map<String, Value> = attrs_of(content).map(|(k, v)| (k.clone(), v.clone())).collect();
    let blocks_same = prefix + suffix == old_blocks.len() && prefix + suffix == new_blocks.len();
    let attrs_same = old_attrs.iter().filter(|(_, v)| !v.is_null()).count() == new_attrs.len()
        && new_attrs.iter().all(|(k, v)| old_attrs.get(k) == Some(v));
    if blocks_same && attrs_same {
        return Ok(None);
    }
    let mut txn = doc.transact_mut();
    let removed = (old_blocks.len() - prefix - suffix) as u32;
    if removed > 0 {
        fragment.remove_range(&mut txn, prefix as u32, removed);
    }
    write_children_at(
        &fragment,
        &mut txn,
        prefix as u32,
        &new_blocks[prefix..new_blocks.len() - suffix],
    );
    let mut keys: Vec<&String> = old_attrs.keys().collect();
    keys.sort();
    for key in keys {
        if !new_attrs.contains_key(key) {
            attrs_map.remove(&mut txn, key);
        }
    }
    let mut sorted_attrs: Vec<_> = new_attrs.iter().collect();
    sorted_attrs.sort_by(|a, b| a.0.cmp(b.0));
    for (key, value) in sorted_attrs {
        if old_attrs.get(key) != Some(value) {
            attrs_map.insert(&mut txn, key.as_str(), json_to_any(value));
        }
    }
    let update = txn.encode_update_v1();
    drop(txn);
    let state = doc.transact().encode_state_as_update_v1(&StateVector::default());
    Ok(Some((update, state)))
}

/// Changement d'un attribut d'un nœud : sa nouvelle valeur, ou `None` pour le retirer.
pub(crate) type AttrChange = (String, Option<Value>);

fn collect_elements<T: ReadTxn>(node: &XmlOut, txn: &T, tag: &str, out: &mut Vec<yrs::XmlElementRef>) {
    if let XmlOut::Element(element) = node {
        if element.tag().as_ref() == tag {
            out.push(element.clone());
        }
        for child in element.children(txn) {
            collect_elements(&child, txn, tag, out);
        }
    }
}

/// Mise à jour qui change **en place** des attributs des nœuds `tag` du document `state`, où
/// qu'ils soient (liste, tableau), dans l'ordre du document. `edit` reçoit les attributs d'un
/// nœud et rend ce qui change. Aucun bloc n'est retiré ni réinséré : une modification faite
/// ailleurs en même temps, dans le même bloc ou dans un bloc voisin, est gardée à la fusion, et
/// deux appareils qui posent la même valeur convergent sans rien dupliquer ([`replace_update`],
/// lui, remplace les blocs du premier au dernier changé).
///
/// Renvoie le nouvel état complet et le JSON du document qui en résulte ; `None` si rien ne
/// change. L'état rendu ne porte plus les valeurs retirées (Yjs ne garde que leur trace) : c'est
/// lui qu'il faut garder, pas l'ancien suivi d'une mise à jour, qui les porterait encore.
pub(crate) fn edit_attrs_update(
    state: &[u8],
    tag: &str,
    client: u64,
    mut edit: impl FnMut(&Map<String, Value>) -> Result<Vec<AttrChange>>,
) -> Result<Option<(Vec<u8>, Value)>> {
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(client),
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    let decoded = Update::decode_v1(state).map_err(|_| invalid("mise à jour Yjs illisible"))?;
    doc.transact_mut()
        .apply_update(decoded)
        .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let attrs_map = doc.get_or_insert_map(DOC_ATTRS);
    let mut txn = doc.transact_mut();
    let mut elements = Vec::new();
    for child in fragment.children(&txn) {
        collect_elements(&child, &txn, tag, &mut elements);
    }
    let mut changed = false;
    for element in elements {
        let attrs: Map<String, Value> = element
            .attributes(&txn)
            .map(|(k, v)| (k.to_owned(), out_to_json(&v, &txn)))
            .filter(|(_, v)| !v.is_null())
            .collect();
        for (key, value) in edit(&attrs)? {
            match value {
                Some(value) => {
                    element.insert_attribute(&mut txn, key.as_str(), json_to_any(&value));
                }
                None => element.remove_attribute(&mut txn, &key),
            }
            changed = true;
        }
    }
    if !changed {
        return Ok(None);
    }
    drop(txn);
    let txn = doc.transact();
    let state = txn.encode_state_as_update_v1(&StateVector::default());
    Ok(Some((state, doc_json(&fragment, &attrs_map, &txn))))
}

/// Applique un changement de blocs au conteneur au bout de `path` : chaque niveau doit être un
/// élément (un bloc), jamais un texte.
fn edit_blocks_at<F: XmlFragment>(
    parent: &F,
    txn: &mut yrs::TransactionMut,
    path: &[usize],
    edit: &crate::row_image::ContentEdit,
) -> Result<()> {
    match path.split_first() {
        None => {
            if edit.index + edit.remove > parent.len(txn) as usize {
                return Err(invalid("bloc à remplacer introuvable dans l'état Yjs"));
            }
            if edit.remove > 0 {
                parent.remove_range(txn, edit.index as u32, edit.remove as u32);
            }
            write_children_at(parent, txn, edit.index as u32, &edit.insert);
            Ok(())
        }
        Some((first, rest)) => match parent.get(txn, *first as u32) {
            Some(XmlOut::Element(child)) => edit_blocks_at(&child, txn, rest, edit),
            _ => Err(invalid("conteneur introuvable dans l'état Yjs")),
        },
    }
}

/// Applique des changements de blocs ([`ContentEdit`](crate::row_image::ContentEdit)) au
/// document `state`, dans l'ordre : dans le conteneur désigné, des blocs retirés, d'autres posés
/// à leur place. Rien d'autre n'est retiré ni réinséré : une saisie faite ailleurs en même temps,
/// dans un bloc voisin, est gardée à la fusion ([`replace_update`], lui, remplace les blocs du
/// premier au dernier changé, au premier niveau).
///
/// Renvoie le nouvel état complet et le JSON du document qui en résulte. Les chemins des
/// changements sont ceux du JSON dérivé de cet état ([`to_json`]) : un conteneur de blocs n'a que
/// des éléments pour enfants, ses indices sont donc les mêmes des deux côtés. L'appelant compare
/// le JSON rendu à celui qu'il attend avant d'écrire quoi que ce soit.
pub(crate) fn edit_blocks_update(
    state: &[u8],
    client: u64,
    edits: &[crate::row_image::ContentEdit],
) -> Result<(Vec<u8>, Value)> {
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(client),
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    let decoded = Update::decode_v1(state).map_err(|_| invalid("mise à jour Yjs illisible"))?;
    doc.transact_mut()
        .apply_update(decoded)
        .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let attrs_map = doc.get_or_insert_map(DOC_ATTRS);
    {
        let mut txn = doc.transact_mut();
        for edit in edits {
            edit_blocks_at(&fragment, &mut txn, &edit.parent, edit)?;
        }
    }
    let txn = doc.transact();
    let state = txn.encode_state_as_update_v1(&StateVector::default());
    Ok((state, doc_json(&fragment, &attrs_map, &txn)))
}

/// Texte brut d'un document Yjs (tests et vérifications).
pub fn plain_text(update: &[u8]) -> Result<String> {
    let doc = load(update)?;
    let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
    let txn = doc.transact();
    Ok(fragment.get_string(&txn))
}

// ---------------------------------------------------------------------------------------------
// Stockage

/// État Yjs d'un document, tel que l'éditeur le charge.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocState {
    pub state: Vec<u8>,
    /// Page reçue d'un appareil qui l'édite en Yjs, avant son journal : en lecture seule tant
    /// que l'état n'est pas arrivé (l'amorcer ici dupliquerait le texte à la fusion).
    pub awaiting: bool,
}

/// Format des mises à jour d'un document dans le journal du coffre (`inkoi-sync`), tant que rien
/// n'y demande plus : celui de toutes les versions depuis #100.
pub const FIRST_UPDATE_FORMAT: u16 = 1;
/// Format des mises à jour d'un document à blocs passé au schéma 2 (image en pièce jointe,
/// ADR 0020 §7). Une version d'avant arrête la lecture du journal devant lui : elle ne reçoit
/// pas le nœud image, donc ne peut pas en retirer l'attribut `attachment`.
pub const ATTACHMENT_IMAGE_UPDATE_FORMAT: u16 = 2;

/// Format des mises à jour Yjs d'une page, d'après son type et son schéma. Le schéma voyage avec
/// la version de page, mais une version d'avant l'ignore pour un document qu'elle tient en Yjs :
/// c'est le journal qui doit s'arrêter devant elle. Carnets et diagrammes restent au format 1.
pub fn update_format(kind: &PageKind, schema: u16) -> u16 {
    if *kind == PageKind::Document && schema >= crate::content::ATTACHMENT_IMAGE_SCHEMA {
        ATTACHMENT_IMAGE_UPDATE_FORMAT
    } else {
        FIRST_UPDATE_FORMAT
    }
}

/// Différence à publier dans le coffre pour un document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DocPush {
    pub page_id: String,
    pub update: Vec<u8>,
    /// Compteur de modifications lu : la publication ne l'efface que s'il n'a pas bougé.
    pub generation: i64,
    /// Format sous lequel publier cette différence ([`update_format`] de la page, lu avec elle).
    pub format: u16,
}

impl SqliteStore {
    /// État Yjs d'un document, amorcé depuis son contenu s'il n'en a pas encore.
    pub fn doc_state(&self, id: &str) -> Result<DocState> {
        self.transaction(|s| {
            if let Some(state) = s.read_doc_state(id)? {
                return Ok(state);
            }
            let page = s.get_page(id)?;
            s.ensure_document(&page)?;
            // Entrée scellée du journal (#111) : état amorcé en mémoire, jamais gardé en base.
            if s.journal_is_sealed_id(id)? {
                let state = apply(&seed(&page.content, seed_client(id, &page.content)), &[])?;
                return Ok(DocState { state, awaiting: false });
            }
            let state = apply(&seed(&page.content, seed_client(id, &page.content)), &[])?;
            s.conn.execute(
                "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)",
                params![id, state, empty_update()],
            )?;
            // L'état amorcé porte tout le contenu, et sera publié : une page restée au schéma 1
            // alors qu'elle cite déjà une image en pièce jointe (écrite avant le lot M1.6) monte
            // ici, pour que son journal parte au format 2 (ADR 0020 §7).
            s.raise_schema(&page)?;
            s.resync_page(id)?;
            Ok(DocState { state, awaiting: false })
        })
    }

    /// Garde le premier état Yjs d'une page qui n'en avait pas (rien n'en est encore dans le
    /// coffre) : la page devient tenue en Yjs, à publier.
    pub(crate) fn insert_doc_state(&self, id: &str, state: &[u8]) -> Result<()> {
        self.conn.execute(
            "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)",
            params![id, state, empty_update()],
        )?;
        self.resync_page(id)
    }

    /// État complet : l'état gardé et les mises à jour ajoutées depuis.
    pub(crate) fn read_doc_state(&self, id: &str) -> Result<Option<DocState>> {
        let row: Option<(Vec<u8>, bool)> = self
            .conn
            .query_row("SELECT state, awaiting FROM doc_states WHERE page_id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let Some((state, awaiting)) = row else {
            return Ok(None);
        };
        let pending = self.pending_updates(id)?;
        let state = if pending.is_empty() {
            state
        } else {
            let refs: Vec<&[u8]> = pending.iter().map(Vec::as_slice).collect();
            apply(&state, &refs)?
        };
        Ok(Some(DocState { state, awaiting }))
    }

    pub(crate) fn pending_updates(&self, id: &str) -> Result<Vec<Vec<u8>>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT data FROM doc_pending WHERE page_id = ?1 ORDER BY id")?;
        let rows = stmt
            .query_map([id], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<Vec<u8>>>>()?;
        Ok(rows)
    }

    /// Ajoute une mise à jour à la suite de l'état (à publier) : l'état n'est ni relu ni réécrit à
    /// chaque saisie ; les mises à jour le rejoignent par paquets de [`PENDING_MAX`].
    pub(crate) fn append_doc_update(&self, id: &str, update: &[u8]) -> Result<()> {
        self.conn.execute(
            "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?2, 1)
             ON CONFLICT(page_id) DO UPDATE SET dirty = dirty + 1",
            params![id, empty_update()],
        )?;
        self.conn.execute(
            "INSERT INTO doc_pending (page_id, data) VALUES (?1, ?2)",
            params![id, update],
        )?;
        let pending: i64 = self
            .conn
            .query_row("SELECT count(*) FROM doc_pending WHERE page_id = ?1", [id], |r| {
                r.get(0)
            })?;
        if pending >= PENDING_MAX {
            if let Some(state) = self.read_doc_state(id)? {
                self.write_doc_state(id, &state.state)?;
            }
        }
        Ok(())
    }

    /// Remplace l'état gardé (mises à jour en attente comprises) et le marque à publier.
    pub(crate) fn write_doc_state(&self, id: &str, state: &[u8]) -> Result<()> {
        self.conn.execute(
            "UPDATE doc_states SET state = ?2, dirty = dirty + 1 WHERE page_id = ?1",
            params![id, state],
        )?;
        self.conn.execute("DELETE FROM doc_pending WHERE page_id = ?1", [id])?;
        Ok(())
    }

    /// La page devient tenue en Yjs : son empreinte de synchronisation change (le contenu n'y
    /// entre plus), le passage suivant la réexamine et publie sa version `yjs`.
    pub(crate) fn resync_page(&self, id: &str) -> Result<()> {
        self.conn
            .execute("UPDATE sync_pages SET updated_at = '' WHERE page_id = ?1", [id])?;
        Ok(())
    }

    fn ensure_document(&self, page: &Page) -> Result<()> {
        if page.kind != PageKind::Document || !crate::content::is_writable(&page.kind, page.schema) {
            return Err(CoreError::ReadOnlyContent(page.id.clone()));
        }
        Ok(())
    }

    /// Comme [`ensure_document`], sans lire le contenu (type et schéma seulement).
    fn ensure_document_id(&self, id: &str) -> Result<()> {
        let (kind, schema) = self.kind_and_schema(id)?;
        if kind != PageKind::Document || !crate::content::is_writable(&kind, schema) {
            return Err(CoreError::ReadOnlyContent(id.to_owned()));
        }
        Ok(())
    }

    /// Enregistre une modification de l'éditeur : la mise à jour Yjs rejoint l'état (à publier
    /// au prochain passage) et le JSON de l'éditeur devient le contenu de la page.
    pub fn save_doc(&self, id: &str, update: &[u8], content: Value) -> Result<Page> {
        check_update(update)?;
        self.transaction(|s| {
            if s.doc_awaiting(id)? == Some(true) {
                return Err(CoreError::ReadOnlyContent(id.to_owned()));
            }
            // Type vérifié sans lire le contenu : `update_page_from_doc` le lit une fois (#audit).
            s.ensure_document_id(id)?;
            // Version automatique d'avant la saisie (V1.2) : au plus une toutes les 10 minutes.
            s.auto_version(id)?;
            // La mise à jour s'ajoute à la suite : l'état n'est pas relu ni réécrit à chaque saisie.
            // Entrée scellée du journal (#111) : seul le contenu, scellé, est gardé.
            let sealed = s.journal_is_sealed_id(id)?;
            if !sealed {
                s.append_doc_update(id, update)?;
            }
            // Mots écrits du jour (L1.8) : jamais pour une entrée scellée du journal.
            let day = crate::writing::today_local();
            let before = if sealed { None } else { s.writing_before(id, day)? };
            let page = s.update_page_from_doc(
                id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )?;
            if !sealed {
                s.record_writing(id, day, before)?;
            }
            Ok(page)
        })
    }

    /// Modification d'un éditeur dont le JSON n'est plus sûr : sa page a été réécrite hors de lui
    /// depuis qu'il l'a ouverte (« Alléger les pages », ADR 0020 §4). Sa mise à jour Yjs rejoint
    /// l'état, où elle se fusionne avec ce qui a changé entre-temps, et le contenu de la page est
    /// relu de l'état : le JSON de cet éditeur, resté à l'état d'avant, n'est jamais écrit.
    ///
    /// Plus coûteuse que [`save_doc`] (tout l'état est relu) : pour ce cas seulement.
    pub fn merge_doc_update(&self, id: &str, update: &[u8]) -> Result<Page> {
        check_update(update)?;
        self.transaction(|s| {
            s.ensure_document_id(id)?;
            // Le contenu sera relu de l'état : il en faut un, complet. Sans état (page jamais
            // ouverte, entrée scellée du journal, qui n'en garde pas) ou avec un état attendu
            // d'un autre appareil, rien n'est écrit : ajouter la mise à jour créerait un état
            // vide, et le contenu de la page serait remplacé par ce seul ajout.
            if s.doc_awaiting(id)? != Some(false) || s.journal_is_sealed_id(id)? {
                return Err(CoreError::ReadOnlyContent(id.to_owned()));
            }
            s.auto_version(id)?;
            s.append_doc_update(id, update)?;
            let state = s
                .read_doc_state(id)?
                .ok_or_else(|| CoreError::ReadOnlyContent(id.to_owned()))?;
            let day = crate::writing::today_local();
            let before = s.writing_before(id, day)?;
            let page = s.update_page_from_doc(
                id,
                PagePatch {
                    content: Some(to_json(&state.state)?),
                    ..PagePatch::default()
                },
            )?;
            s.record_writing(id, day, before)?;
            Ok(page)
        })
    }

    /// Un contenu écrit hors de l'éditeur (agenda, modèles, IA, archive, corbeille) rejoint l'état
    /// Yjs du document, s'il en a un : seuls les blocs qui ont changé sont remplacés, pour qu'une
    /// modification faite ailleurs en même temps dans un autre bloc soit gardée à la fusion.
    ///
    /// Carnet : seules les pages de `touched` sont relues (toutes sans elle).
    pub(crate) fn reconcile_doc(
        &self,
        page: &Page,
        previous: Option<&Value>,
        touched: Option<&HashSet<String>>,
    ) -> Result<()> {
        // Carnet tenu en Yjs (#109) : ses états de carnet et de pages suivent l'écriture.
        if page.kind == PageKind::Notebook {
            return self.reconcile_notebook_states(&page.id, &page.content, touched);
        }
        // Diagramme tenu en Yjs (#124) : formes, connecteurs et encre suivent l'écriture.
        if page.kind == PageKind::Diagram {
            if previous == Some(&page.content) {
                return Ok(());
            }
            return self.reconcile_diagram_state(&page.id, &page.content);
        }
        if page.kind != PageKind::Document || previous == Some(&page.content) {
            return Ok(());
        }
        // Entrée scellée du journal (#111) : jamais d'état Yjs.
        if crate::journal::is_sealed(&page.content) || self.journal_is_sealed_id(&page.id)? {
            return Ok(());
        }
        let base: Option<(Vec<u8>, bool)> = self
            .conn
            .query_row(
                "SELECT state, awaiting FROM doc_states WHERE page_id = ?1",
                [&page.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let base = match base {
            Some((state, false)) => state,
            _ => return Ok(()),
        };
        // L'état et ses mises à jour en attente, lus une seule fois ; le nouvel état les remplace.
        let pending = self.pending_updates(&page.id)?;
        let parts: Vec<&[u8]> = std::iter::once(base.as_slice())
            .chain(pending.iter().map(Vec::as_slice))
            .collect();
        let Some((_, state)) = replace_update(&parts, &page.content, previous, random_client())? else {
            return Ok(());
        };
        self.write_doc_state(&page.id, &state)
    }

    /// Documents qui n'ont pas encore d'état Yjs (migration du coffre au format 2, #102).
    pub fn unseeded_documents(&self) -> Result<Vec<String>> {
        let known = self.doc_state_ids()?;
        Ok(self
            .list_pages()?
            .into_iter()
            .filter(|p| p.kind == PageKind::Document && !known.contains(&p.id))
            .map(|p| p.id)
            .collect())
    }

    /// Amorce l'état Yjs d'un document pour la migration du coffre : vrai s'il en a reçu un. Un
    /// document illisible ou d'une version plus récente est laissé tel quel.
    pub fn seed_document(&self, id: &str) -> Result<bool> {
        match self.doc_state(id) {
            Ok(_) => Ok(true),
            Err(CoreError::CorruptContent(_) | CoreError::ReadOnlyContent(_) | CoreError::PageNotFound(_)) => Ok(false),
            Err(e) => Err(e),
        }
    }

    /// Pages dont le contenu est tenu par Yjs.
    pub fn doc_state_ids(&self) -> Result<std::collections::HashSet<String>> {
        let mut stmt = self.conn.prepare("SELECT page_id FROM doc_states")?;
        let ids = stmt.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids)
    }

    /// Modifications locales pas encore publiées dans le coffre.
    pub fn doc_pushes(&self) -> Result<Vec<DocPush>> {
        let mut stmt = self
            .conn
            .prepare("SELECT page_id, dirty FROM doc_states WHERE dirty > 0 AND awaiting = 0")?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut pushes = Vec::with_capacity(rows.len());
        for (page_id, generation) in rows {
            // Le format se lit sur la page (celle du carnet pour l'état d'une de ses pages,
            // `carnet#page`). Sans elle (corbeille, suppression reçue, coffre remplacé), l'état
            // n'est pas publié : on ne saurait plus dire son format, et il partirait au format 1
            // avec ses images. Il garde ses modifications à publier, pour le retour de la page.
            let owner = crate::ynotebook::split_doc_id(&page_id).map_or(page_id.as_str(), |(notebook, _)| notebook);
            let format = match self.kind_and_schema(owner) {
                Ok((kind, schema)) => update_format(&kind, schema),
                Err(CoreError::PageNotFound(_)) => continue,
                Err(e) => return Err(e),
            };
            // L'état publié n'est lu que pour une page présente. Celui d'une page supprimée pour
            // de bon reste en base, à publier pour toujours : lu avec les autres, il l'était en
            // entier à chaque passage.
            let shared: Vec<u8> = self
                .conn
                .prepare_cached("SELECT shared FROM doc_states WHERE page_id = ?1")?
                .query_row([&page_id], |r| r.get(0))?;
            let state = self.read_doc_state(&page_id)?.map(|s| s.state).unwrap_or_default();
            pushes.push(DocPush {
                update: diff(&state, &shared)?,
                page_id,
                generation,
                format,
            });
        }
        Ok(pushes)
    }

    /// Tout l'état d'un document et le format sous lequel le publier, pour en poser un
    /// instantané dans le journal (M2.5). `None` : pas d'état, état en attente de son journal,
    /// ou page absente (on ne saurait plus dire son format, comme pour [`Self::doc_pushes`]).
    pub fn doc_snapshot_source(&self, id: &str) -> Result<Option<(Vec<u8>, u16)>> {
        let Some(state) = self.read_doc_state(id)? else {
            return Ok(None);
        };
        if state.awaiting {
            return Ok(None);
        }
        let owner = crate::ynotebook::split_doc_id(id).map_or(id, |(notebook, _)| notebook);
        match self.kind_and_schema(owner) {
            Ok((kind, schema)) => Ok(Some((state.state, update_format(&kind, schema)))),
            Err(CoreError::PageNotFound(_)) => Ok(None),
            Err(e) => Err(e),
        }
    }

    /// La différence `push` est dans le coffre.
    pub fn doc_published(&self, push: &DocPush) -> Result<()> {
        self.transaction(|s| {
            let shared: Vec<u8> = s.conn.query_row(
                "SELECT shared FROM doc_states WHERE page_id = ?1",
                [&push.page_id],
                |r| r.get(0),
            )?;
            s.conn.execute(
                "UPDATE doc_states SET shared = ?2, dirty = CASE WHEN dirty = ?3 THEN 0 ELSE dirty END
                 WHERE page_id = ?1",
                params![push.page_id, apply(&shared, &[&push.update])?, push.generation],
            )?;
            Ok(())
        })
    }

    /// Applique des mises à jour reçues d'autres appareils. Le contenu de la page est dérivé du
    /// nouvel état ; renvoie vrai s'il a changé. Une page encore absente (journal arrivé avant
    /// elle) garde son état pour plus tard.
    pub fn apply_remote_doc(&self, id: &str, update: &[u8]) -> Result<bool> {
        check_update(update)?;
        self.transaction(|s| {
            let shared: Option<Vec<u8>> = s
                .conn
                .query_row("SELECT shared FROM doc_states WHERE page_id = ?1", [id], |r| r.get(0))
                .optional()?;
            let row = match (s.read_doc_state(id)?, shared) {
                (Some(state), Some(shared)) => Some((state.state, shared)),
                _ => None,
            };
            let (state, shared) = match row {
                Some((state, shared)) => (apply(&state, &[update])?, apply(&shared, &[update])?),
                None => {
                    s.resync_page(id)?;
                    let state = apply(&empty_update(), &[update])?;
                    (state.clone(), state)
                }
            };
            s.conn.execute(
                "INSERT INTO doc_states (page_id, state, shared) VALUES (?1, ?2, ?3)
                 ON CONFLICT(page_id) DO UPDATE SET state = excluded.state, shared = excluded.shared, awaiting = 0",
                params![id, state, shared],
            )?;
            s.conn.execute("DELETE FROM doc_pending WHERE page_id = ?1", [id])?;
            // Page d'un carnet (#109) : le carnet est réassemblé depuis ses états.
            if let Some((notebook, _)) = crate::ynotebook::split_doc_id(id) {
                return s.refresh_notebook(notebook);
            }
            if crate::ynotebook::is_notebook_state(&state) {
                return s.refresh_notebook(id);
            }
            if crate::ydiagram::is_diagram_state(&state) {
                return s.refresh_diagram(id, &state);
            }
            // Document qui perd beaucoup de contenu d'un autre appareil : version d'avant (V1.2).
            if s.auto_versions_on() {
                let incoming = to_json(&state)?.to_string();
                s.version_before_shrink(id, &incoming, crate::versions::VersionOrigin::BeforeSync)?;
            }
            s.refresh_doc_content(id, &state)
        })
    }

    /// Réécrit le contenu d'une page d'après son état Yjs s'il en diffère.
    fn refresh_doc_content(&self, id: &str, state: &[u8]) -> Result<bool> {
        let page = match self.get_page(id) {
            Ok(page) => page,
            Err(CoreError::PageNotFound(_)) => return Ok(false),
            // Contenu illisible : il part en quarantaine et l'état Yjs le remplace.
            Err(CoreError::CorruptContent(_)) => {
                self.update_page_from_doc(
                    id,
                    PagePatch {
                        content: Some(to_json(state)?),
                        ..PagePatch::default()
                    },
                )?;
                return Ok(true);
            }
            Err(e) => return Err(e),
        };
        if self.ensure_document(&page).is_err() {
            return Ok(false);
        }
        let derived = to_json(state)?;
        if normalize(&derived) == normalize(&page.content) {
            return Ok(false);
        }
        self.update_page_from_doc(
            id,
            PagePatch {
                content: Some(derived),
                ..PagePatch::default()
            },
        )?;
        Ok(true)
    }

    /// Page reçue d'un appareil qui l'édite en Yjs, sans état ici : elle attend son journal.
    pub fn await_doc_state(&self, id: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO doc_states (page_id, state, shared, awaiting) VALUES (?1, ?2, ?2, 1)
             ON CONFLICT(page_id) DO NOTHING",
            params![id, empty_update()],
        )?;
        Ok(())
    }

    /// `Some(attend)` si la page a un état Yjs (ou l'attend), `None` sinon.
    pub fn doc_awaiting(&self, id: &str) -> Result<Option<bool>> {
        Ok(self
            .conn
            .query_row("SELECT awaiting FROM doc_states WHERE page_id = ?1", [id], |r| r.get(0))
            .optional()?)
    }

    /// Contenu dérivé de l'état Yjs d'une page (`None` : pas d'état, ou état attendu).
    pub fn doc_content(&self, id: &str) -> Result<Option<Value>> {
        match self.read_doc_state(id)? {
            Some(state) if !state.awaiting && crate::ynotebook::is_notebook_state(&state.state) => {
                self.notebook_content_from_states(id)
            }
            Some(state) if !state.awaiting && crate::ydiagram::is_diagram_state(&state.state) => {
                crate::ydiagram::diagram_from_state(&state.state).map(Some)
            }
            Some(state) if !state.awaiting => to_json(&state.state).map(Some),
            _ => Ok(None),
        }
    }

    /// Oublie jusqu'où les journaux des autres appareils ont été lus, sans oublier qu'un échange
    /// a eu lieu ([`Self::no_sync_pass_started`] reste faux) : les curseurs ne valent que pour le
    /// dossier où ils ont avancé. L'appareil relié à un autre dossier du même coffre (M2.5) y
    /// relit les journaux depuis le début ; appliquer deux fois une mise à jour ne change rien.
    pub fn reset_doc_cursors(&self) -> Result<()> {
        self.set_setting(CURSORS_KEY, &serde_json::json!({}))
    }

    /// Le dossier du coffre a changé (M2.5) : `vault_has` est ce que ses journaux contiennent de
    /// ce document (`None` : rien). Il devient ce que le coffre « a déjà » ; si l'état d'ici a
    /// quelque chose de plus, il est marqué à publier et la fonction renvoie vrai. Un état en
    /// attente de son journal n'est pas touché.
    pub fn rebase_doc_shared(&self, id: &str, vault_has: Option<&[u8]>) -> Result<bool> {
        self.transaction(|s| {
            let Some(state) = s.read_doc_state(id)? else {
                return Ok(false);
            };
            if state.awaiting {
                return Ok(false);
            }
            let shared = match vault_has {
                Some(update) => apply(&empty_update(), &[update])?,
                None => empty_update(),
            };
            // Tout ce que l'état contient est-il déjà dans le coffre ? Le fusionner n'y change
            // alors rien. (Une différence n'est jamais « vide » : Yjs y remet les suppressions.)
            let ahead = apply(&shared, &[&state.state])? != shared;
            s.conn.execute(
                "UPDATE doc_states SET shared = ?2, dirty = dirty + ?3 WHERE page_id = ?1",
                params![id, shared, i64::from(ahead)],
            )?;
            Ok(ahead)
        })
    }

    /// Oublie ce que le coffre a reçu des documents (appareil déconnecté de son dossier) : tout
    /// sera publié de nouveau dans le prochain coffre.
    pub fn clear_doc_sync_state(&self) -> Result<()> {
        self.conn.execute(
            "UPDATE doc_states SET shared = ?1, dirty = dirty + 1 WHERE awaiting = 0",
            [empty_update()],
        )?;
        self.conn
            .execute("DELETE FROM settings WHERE key = ?1", [CURSORS_KEY])?;
        Ok(())
    }

    /// Vrai tant que cet appareil n'a rien échangé avec un coffre depuis sa dernière connexion :
    /// aucun passage de synchronisation n'a commencé. Un passage enregistre ses curseurs avant
    /// d'écrire le moindre fichier dans le coffre (`pull_docs` d'`inkoi-sync`, premier geste d'un
    /// passage), et la connexion comme la déconnexion les oublient, avec `sync_pages`
    /// ([`SqliteStore::clear_sync_state`]).
    fn no_sync_pass_started(&self) -> Result<bool> {
        let started: bool = self.conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM settings WHERE key = ?1) OR EXISTS (SELECT 1 FROM sync_pages)",
            [CURSORS_KEY],
            |r| r.get(0),
        )?;
        Ok(!started)
    }

    /// Retire les états Yjs des pages supprimées pour de bon (ni dans l'arbre, ni à la corbeille,
    /// sous-pages d'une branche comprises), mises à jour en attente comprises. Renvoie leur nombre.
    ///
    /// Seulement tant qu'aucun passage de synchronisation n'a commencé depuis la dernière
    /// connexion ([`Self::no_sync_pass_started`]) : appareil jamais relié, délié, ou relié sans
    /// avoir encore synchronisé. Rien de ces états n'est alors dans un coffre sous l'identifiant
    /// actuel de l'appareil, et aucun curseur du journal n'a avancé : si la page revient un jour
    /// par un coffre, l'appareil la reçoit comme un appareil neuf, journal lu depuis le début
    /// (son ancien journal compris, rangé sous son ancien identifiant).
    ///
    /// Dès qu'un passage a commencé, plus rien n'est retiré. Un état sans page sert encore si la
    /// page revient (restaurée sur un autre appareil, version concurrente qui l'emporte sur la
    /// suppression) : sans lui, le document attendrait un journal que ses curseurs ont déjà
    /// dépassé, puis prendrait pour état la première différence reçue, donc un document vide.
    /// « Rien de publié » (`shared` vide) ne suffit pas à le dire sans risque : un passage
    /// interrompu a pu écrire dans le coffre avant de le noter ici.
    ///
    /// Par prudence, un état en attente de son journal reste (quelques octets, et il empêche
    /// d'amorcer un document qu'un autre appareil tient déjà), comme un état dont le coffre a
    /// reçu ou donné quelque chose. Les états d'un carnet (`carnet#page`) partent ensemble, ou
    /// pas du tout.
    pub(crate) fn drop_unsynced_orphan_states(&self) -> Result<usize> {
        if !self.no_sync_pass_started()? {
            return Ok(0);
        }
        // `CASE` : `shared` n'est lu que s'il a la taille d'une mise à jour vide (seule forme dont
        // SQLite garantit l'ordre d'évaluation). Un état publié pèse autant que le document.
        let mut stmt = self.conn.prepare(&format!(
            "WITH states AS (
                 SELECT page_id,
                        CASE WHEN instr(page_id, '{sep}') > 0
                             THEN substr(page_id, 1, instr(page_id, '{sep}') - 1) ELSE page_id END AS owner,
                        CASE WHEN awaiting = 0 AND length(shared) = length(?1) THEN shared = ?1 ELSE 0 END AS unseen
                 FROM doc_states
             )
             SELECT page_id FROM states
             WHERE owner IN (
                 SELECT owner FROM states
                 WHERE owner NOT IN (SELECT id FROM pages)
                   AND owner NOT IN (
                       SELECT json_extract(p.value, '$.id')
                       FROM trash,
                            json_each(CASE WHEN json_valid(trash.payload) THEN trash.payload ELSE '{{}}' END, '$.pages') p
                   )
                 GROUP BY owner
                 HAVING min(unseen) = 1
             )",
            sep = crate::ynotebook::PAGE_SEPARATOR,
        ))?;
        let ids = stmt
            .query_map([empty_update()], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        for id in &ids {
            self.conn.execute("DELETE FROM doc_pending WHERE page_id = ?1", [id])?;
            self.conn.execute("DELETE FROM doc_states WHERE page_id = ?1", [id])?;
        }
        Ok(ids.len())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn doc() -> Value {
        json!({
            "type": "doc",
            "attrs": { "decorations": [{ "id": "d1", "x": 10 }] },
            "content": [
                { "type": "heading", "attrs": { "level": 2, "id": null }, "content": [{ "type": "text", "text": "Titre" }] },
                { "type": "paragraph", "content": [
                    { "type": "text", "text": "Un " },
                    { "type": "text", "text": "mot", "marks": [{ "type": "italic" }, { "type": "bold" }] },
                    { "type": "text", "text": " et un ", "marks": [] },
                    { "type": "text", "text": "lien", "marks": [{ "type": "link", "attrs": { "href": "https://exemple.fr", "target": null } }] },
                    { "type": "mention", "attrs": { "id": "p2", "label": "Page" } },
                    { "type": "text", "text": " 😀 fin" }
                ]},
                { "type": "paragraph" },
                { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": true }, "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Tâche" }] }
                ]}]}
            ]
        })
    }

    #[test]
    fn seed_then_derive_gives_back_the_document() {
        let content = doc();
        let state = seed(&content, seed_client("p", &content));
        let derived = to_json(&state).unwrap();
        assert_eq!(normalize(&derived), normalize(&content));
        assert!(plain_text(&state).unwrap().contains("Titre"));
    }

    #[test]
    fn seeds_are_identical_for_the_same_page_and_content() {
        let content = doc();
        let client = seed_client("p", &content);
        // Mêmes éléments, mêmes identifiants : seul l'ordre des clés d'un objet peut changer dans
        // l'encodage (table de hachage de `yrs`), ce qui ne change rien pour Yjs.
        let (a, b) = (seed(&content, client), seed(&content, client));
        assert_eq!(a.len(), b.len());
        assert_eq!(
            yrs::encode_state_vector_from_update_v1(&a).unwrap(),
            yrs::encode_state_vector_from_update_v1(&b).unwrap()
        );
        // Le JSON de l'éditeur et le JSON dérivé donnent la même amorce.
        let derived = to_json(&seed(&content, client)).unwrap();
        assert_eq!(seed_client("p", &derived), client);
        assert_ne!(seed_client("q", &content), client);
        assert!(client > u64::from(u32::MAX));
        assert!(client < 1 << 53);
    }

    #[test]
    fn identical_seeds_merge_without_duplication() {
        let content = doc();
        let a = seed(&content, seed_client("p", &content));
        let b = seed(&content, seed_client("p", &content));
        let merged = merge(&[&a, &b]).unwrap();
        assert_eq!(normalize(&to_json(&merged).unwrap()), normalize(&content));
    }

    #[test]
    fn hashed_overlapping_mark_names_are_read_back() {
        assert_eq!(mark_name("comment--AbCd+/9="), "comment");
        assert_eq!(mark_name("bold"), "bold");
        assert_eq!(mark_name("a--b"), "a--b");
    }

    #[test]
    fn neighbouring_texts_with_the_same_marks_are_one() {
        let split = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": "Deux" }, { "type": "text", "text": " mots" },
            { "type": "text", "text": "!", "marks": [{ "type": "bold" }] }
        ]}]});
        let joined = json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": "Deux mots" },
            { "type": "text", "text": "!", "marks": [{ "type": "bold" }] }
        ]}]});
        assert_eq!(normalize(&split), normalize(&joined));
        // Yjs les réunit aussi : le JSON dérivé de l'amorce a la même forme.
        assert_eq!(normalize(&to_json(&seed(&split, 1 << 40)).unwrap()), normalize(&joined));
    }

    #[test]
    fn numbers_keep_their_javascript_form() {
        assert_eq!(number(2.0), json!(2));
        assert_eq!(number(2.5), json!(2.5));
        assert_eq!(
            any_to_json(&json_to_any(&json!({ "a": [1, 2.5, "x", null, true] }))),
            json!({ "a": [1, 2.5, "x", null, true] })
        );
    }

    #[test]
    fn empty_documents_round_trip() {
        let empty = json!({ "type": "doc", "content": [] });
        let state = seed(&empty, 1 << 40);
        assert_eq!(to_json(&state).unwrap(), empty);
        assert_eq!(to_json(&empty_update()).unwrap(), empty);
        // Contenu vierge (`null`) : document vide.
        assert_eq!(to_json(&seed(&Value::Null, 1 << 40)).unwrap(), empty);
    }

    #[test]
    fn diff_contains_only_what_is_missing() {
        let content = doc();
        let state = seed(&content, seed_client("p", &content));
        let none = diff(&state, &state).unwrap();
        let all = diff(&state, &empty_update()).unwrap();
        assert!(none.len() < all.len());
        assert_eq!(normalize(&to_json(&all).unwrap()), normalize(&content));
    }

    fn store_with_doc(content: Value) -> (SqliteStore, String) {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Doc".into(),
                kind: PageKind::Document,
                icon: None,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        (store, page.id)
    }

    /// Modification faite par un éditeur sur un état : le paragraphe `text` ajouté à la fin.
    fn edit(state: &[u8], client: u64, text: &str) -> Vec<u8> {
        let doc = Doc::with_options(Options {
            client_id: yrs::block::ClientID::new(client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..Options::default()
        });
        doc.transact_mut()
            .apply_update(Update::decode_v1(state).unwrap())
            .unwrap();
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        let before = doc.transact().state_vector();
        {
            let mut txn = doc.transact_mut();
            let len = fragment.len(&txn);
            let p = fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
            p.insert(&mut txn, 0, XmlTextPrelim::new(text));
        }
        let update = doc.transact().encode_state_as_update_v1(&before);
        update
    }

    #[test]
    fn saving_from_the_editor_counts_the_words_written_today() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Bonjour" }] }
        ]}));
        let first = store.doc_state(&id).unwrap();
        let update = edit(&first.state, 7, " deux trois");
        let content = to_json(&merge(&[&first.state, &update]).unwrap()).unwrap();
        store.save_doc(&id, &update, content).unwrap();
        // Le texte d'avant (« Bonjour », écrit à la création) ne compte pas : deux mots écrits.
        let today = crate::writing::today_local();
        assert_eq!(store.writing_stats(None, today, 1).unwrap().today, 2);
    }

    #[test]
    fn documents_are_seeded_once_and_saved_with_their_updates() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Bonjour" }] }
        ]}));
        let first = store.doc_state(&id).unwrap();
        assert!(!first.awaiting);
        assert_eq!(store.doc_state(&id).unwrap(), first);
        assert!(store.doc_state_ids().unwrap().contains(&id));

        let update = edit(&first.state, 7, "Suite");
        let content = to_json(&merge(&[&first.state, &update]).unwrap()).unwrap();
        let page = store.save_doc(&id, &update, content.clone()).unwrap();
        assert_eq!(page.content, content);
        assert!(plain_text(&store.doc_state(&id).unwrap().state)
            .unwrap()
            .contains("Suite"));
        // La recherche suit le contenu enregistré.
        assert_eq!(store.search("suite", 5).unwrap().len(), 1);
        // Une mise à jour illisible est refusée.
        assert!(store.save_doc(&id, &[1, 2, 3], content).is_err());
        // Pas d'état Yjs pour une page qui n'est pas un document.
        let sheet = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Tableur".into(),
                kind: PageKind::Spreadsheet,
                icon: None,
            })
            .unwrap();
        assert!(matches!(store.doc_state(&sheet.id), Err(CoreError::ReadOnlyContent(_))));
    }

    #[test]
    fn pushes_hold_only_what_the_vault_lacks() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [] }));
        let state = store.doc_state(&id).unwrap().state;
        let pushes = store.doc_pushes().unwrap();
        assert_eq!(pushes.len(), 1);
        store.doc_published(&pushes[0]).unwrap();
        assert!(store.doc_pushes().unwrap().is_empty());

        let update = edit(&state, 7, "Ajout");
        let merged = merge(&[&state, &update]).unwrap();
        store.save_doc(&id, &update, to_json(&merged).unwrap()).unwrap();
        let push = store.doc_pushes().unwrap().remove(0);
        // Une modification faite pendant la publication reste à publier.
        let again = edit(&merged, 7, "Encore");
        store
            .save_doc(&id, &again, to_json(&merge(&[&merged, &again]).unwrap()).unwrap())
            .unwrap();
        store.doc_published(&push).unwrap();
        assert_eq!(store.doc_pushes().unwrap().len(), 1);
        // Déconnecté du coffre : tout est à republier.
        store.doc_published(&store.doc_pushes().unwrap()[0]).unwrap();
        store.clear_doc_sync_state().unwrap();
        let all = store.doc_pushes().unwrap().remove(0);
        assert!(plain_text(&all.update).unwrap().contains("Encore"));
    }

    #[test]
    fn remote_updates_merge_and_rewrite_the_content() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Commun" }] }
        ]}));
        let state = store.doc_state(&id).unwrap().state;
        // Ici et ailleurs, en parallèle.
        let local = edit(&state, 7, "Ici");
        let merged = merge(&[&state, &local]).unwrap();
        store.save_doc(&id, &local, to_json(&merged).unwrap()).unwrap();
        let remote = edit(&state, 8, "Ailleurs");
        assert!(store.apply_remote_doc(&id, &remote).unwrap());
        let text = serde_json::to_string(&store.get_page(&id).unwrap().content).unwrap();
        assert!(text.contains("Ici") && text.contains("Ailleurs") && text.contains("Commun"));
        assert_eq!(store.search("ailleurs", 5).unwrap().len(), 1);
        // Déjà reçue : rien ne change.
        assert!(!store.apply_remote_doc(&id, &remote).unwrap());
        // Ce qui vient du coffre n'est pas republié.
        let push = store.doc_pushes().unwrap().remove(0);
        assert!(!plain_text(&push.update).unwrap().contains("Ailleurs"));
    }

    #[test]
    fn content_written_outside_the_editor_reaches_the_yjs_state() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Un" }] },
            { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": false }, "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "Tâche" }] }
            ]}]},
            { "type": "paragraph", "content": [{ "type": "text", "text": "Trois" }] }
        ]}));
        let state = store.doc_state(&id).unwrap().state;
        // Ailleurs, en parallèle, une modification du premier paragraphe… (bloc gardé ici)
        let remote = edit(&state, 9, "Fin d'ailleurs");
        // … et ici l'agenda coche la tâche (contenu écrit sans l'éditeur).
        let mut content = store.get_page(&id).unwrap().content;
        content["content"][1]["content"][0]["attrs"]["checked"] = json!(true);
        content["attrs"] = json!({ "decorations": [{ "id": "d" }] });
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content.clone()),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        let local = store.doc_state(&id).unwrap().state;
        assert_eq!(normalize(&to_json(&local).unwrap()), normalize(&content));
        // À publier, et fusionnable avec la modification d'ailleurs.
        assert_eq!(store.doc_pushes().unwrap().len(), 1);
        store.apply_remote_doc(&id, &remote).unwrap();
        let text = serde_json::to_string(&store.get_page(&id).unwrap().content).unwrap();
        assert!(
            text.contains("Fin d'ailleurs") && text.contains("\"checked\":true"),
            "{text}"
        );
        // Contenu inchangé : rien à faire.
        let before = store.doc_pushes().unwrap()[0].generation;
        let same = store.get_page(&id).unwrap().content;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(same),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert_eq!(store.doc_pushes().unwrap()[0].generation, before);
    }

    /// Éditeur resté à l'état d'avant une réécriture de sa page : sa mise à jour est fusionnée
    /// et le contenu relu de l'état ; le JSON de cet éditeur n'entre jamais dans la page.
    #[test]
    fn an_outdated_editor_merges_its_update_and_the_content_is_read_from_the_state() {
        let (store, id) = store_with_doc(doc());
        let opened = store.doc_state(&id).unwrap().state;
        // La page est réécrite hors de l'éditeur (ici : une saisie arrivée d'ailleurs).
        store.apply_remote_doc(&id, &edit(&opened, 7, "Ailleurs. ")).unwrap();
        let elsewhere = store.get_page(&id).unwrap().content;
        // L'éditeur, qui ne l'a pas vue, envoie sa mise à jour seule.
        let page = store.merge_doc_update(&id, &edit(&opened, 9, "Ici. ")).unwrap();
        let text = plain_text(&store.doc_state(&id).unwrap().state).unwrap();
        assert!(text.contains("Ailleurs. ") && text.contains("Ici. "), "{text}");
        assert_ne!(page.content, elsewhere);
        assert_eq!(page.content, store.get_page(&id).unwrap().content);
        assert_eq!(store.doc_content(&id).unwrap().unwrap(), page.content);
        // À publier, comme toute saisie.
        assert!(store.doc_pushes().unwrap().iter().any(|push| push.page_id == id));
        assert!(store.merge_doc_update(&id, b"pas du Yjs").is_err());
    }

    /// Sans état Yjs complet d'où relire le contenu, la fusion ne touche à rien : ajouter la
    /// mise à jour créerait un état vide, et la page ne garderait que cet ajout.
    #[test]
    fn merging_without_a_state_to_read_from_changes_nothing() {
        let update = edit(&seed(&doc(), 3), 9, "Ici. ");
        let refused = |store: &SqliteStore, id: &str| {
            let before = store.get_page(id).unwrap().content;
            let result = store.merge_doc_update(id, &update);
            assert!(matches!(result, Err(CoreError::ReadOnlyContent(_))), "{result:?}");
            assert_eq!(store.get_page(id).unwrap().content, before);
        };
        // Page jamais ouverte : aucun état, et aucun n'est créé.
        let (store, id) = store_with_doc(doc());
        refused(&store, &id);
        assert_eq!(store.doc_awaiting(&id).unwrap(), None);
        // Page qui attend son journal.
        store.await_doc_state(&id).unwrap();
        refused(&store, &id);
        assert!(store.pending_updates(&id).unwrap().is_empty());
        // Entrée scellée du journal : son état n'est jamais gardé.
        let (store, id) = store_with_doc(doc());
        let journal = crate::model::PageMetaPatch {
            appearance: Some(Some(serde_json::json!({ "journal": { "date": "2026-11-30" } }))),
            ..Default::default()
        };
        store.update_page_meta(&id, journal).unwrap();
        store.journal_enable("une phrase longue et secrète", "fr").unwrap();
        let result = store.merge_doc_update(&id, &update);
        assert!(result.is_err(), "{result:?}");
    }

    /// L'instantané de réparation (M2.5) part de tout l'état du document, au format de sa page ;
    /// jamais d'un état en attente de son journal (il dupliquerait le texte à la fusion), ni d'un
    /// état dont la page n'est plus là (son format ne se dirait plus).
    #[test]
    fn la_source_d_un_instantane_est_l_etat_publiable() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Écrite ici" }] }
        ]}));
        let seeded = store.doc_state(&id).unwrap().state;
        let (state, format) = store.doc_snapshot_source(&id).unwrap().unwrap();
        assert_eq!(state, seeded);
        assert_eq!(format, FIRST_UPDATE_FORMAT);
        assert_eq!(store.doc_snapshot_source("absente").unwrap(), None);
        // Reçue d'un appareil qui l'édite en Yjs, avant son journal : rien à poser.
        let (store, received) = store_with_doc(json!({ "type": "doc", "content": [] }));
        store.await_doc_state(&received).unwrap();
        assert!(store.doc_state(&received).unwrap().awaiting);
        assert_eq!(store.doc_snapshot_source(&received).unwrap(), None);
    }

    #[test]
    fn pages_awaiting_their_state_are_read_only_until_it_arrives() {
        let (store, id) = store_with_doc(json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Reçue" }] }
        ]}));
        store.await_doc_state(&id).unwrap();
        assert!(store.doc_state(&id).unwrap().awaiting);
        assert_eq!(store.doc_content(&id).unwrap(), None);
        assert!(store
            .save_doc(&id, &empty_update(), json!({ "type": "doc", "content": [] }))
            .is_err());
        assert!(store.doc_pushes().unwrap().is_empty());
        // L'état arrive : la page devient modifiable, son contenu suit l'état.
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Reçue puis complétée" }] }
        ]});
        store.apply_remote_doc(&id, &seed(&content, 1 << 40)).unwrap();
        assert!(!store.doc_state(&id).unwrap().awaiting);
        assert_eq!(normalize(&store.get_page(&id).unwrap().content), normalize(&content));
        // Journal arrivé avant la page : l'état est gardé pour elle.
        assert!(!store
            .apply_remote_doc("pas-encore-là", &seed(&content, 1 << 41))
            .unwrap());
        assert!(store.doc_content("pas-encore-là").unwrap().is_some());
    }

    /// Document tenu en Yjs, avec une modification de l'éditeur encore dans `doc_pending`.
    fn add_doc(store: &SqliteStore, parent: Option<&str>, text: &str) -> String {
        let page = store
            .create_page(crate::model::NewPage {
                parent_id: parent.map(Into::into),
                title: text.into(),
                kind: PageKind::Document,
                icon: None,
            })
            .unwrap();
        let state = store.doc_state(&page.id).unwrap().state;
        let update = edit(&state, 7, text);
        let content = to_json(&merge(&[&state, &update]).unwrap()).unwrap();
        store.save_doc(&page.id, &update, content).unwrap();
        page.id
    }

    /// Lignes de `doc_states` et de `doc_pending` d'une page (états `carnet#page` compris).
    fn rows(store: &SqliteStore, id: &str) -> (i64, i64) {
        let count = |table: &str| -> i64 {
            store
                .conn
                .query_row(
                    &format!("SELECT count(*) FROM {table} WHERE page_id = ?1 OR page_id LIKE ?1 || '#%'"),
                    [id],
                    |r| r.get(0),
                )
                .unwrap()
        };
        (count("doc_states"), count("doc_pending"))
    }

    fn expire_trash(store: &SqliteStore) {
        let old = (chrono::Utc::now() - chrono::Duration::days(31)).to_rfc3339();
        store.conn.execute("UPDATE trash SET deleted_at = ?1", [old]).unwrap();
    }

    #[test]
    fn a_page_deleted_for_good_takes_its_yjs_state_with_it_before_any_sync() {
        for way in ["trash_delete", "trash_empty", "trash_purge_expired", "delete_page"] {
            let store = SqliteStore::open_in_memory().unwrap();
            let kept = add_doc(&store, None, "Gardée");
            let root = add_doc(&store, None, "Racine");
            let child = add_doc(&store, Some(&root), "Sous-page");
            assert_eq!((rows(&store, &root), rows(&store, &child)), ((1, 1), (1, 1)));
            if way != "delete_page" {
                store.trash_page(&root).unwrap();
                // À la corbeille, la branche garde ses états : elle peut encore revenir.
                assert_eq!((rows(&store, &root), rows(&store, &child)), ((1, 1), (1, 1)), "{way}");
            }
            match way {
                "trash_delete" => store.trash_delete(&root).unwrap(),
                "trash_empty" => assert_eq!(store.trash_empty().unwrap(), 1),
                "trash_purge_expired" => {
                    expire_trash(&store);
                    assert_eq!(store.trash_purge_expired(chrono::Utc::now()).unwrap(), 1);
                }
                _ => store.delete_page(&root).unwrap(),
            }
            assert_eq!((rows(&store, &root), rows(&store, &child)), ((0, 0), (0, 0)), "{way}");
            // Une page présente n'est pas touchée.
            assert_eq!(rows(&store, &kept), (1, 1), "{way}");
        }
    }

    #[test]
    fn the_yjs_state_of_a_trashed_page_stays_and_comes_back_with_it() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = add_doc(&store, None, "Brouillon");
        let other = add_doc(&store, None, "Autre");
        let before = store.doc_state(&id).unwrap();
        store.trash_page(&id).unwrap();
        // La suppression définitive d'une autre page ne l'emporte pas.
        store.trash_page(&other).unwrap();
        store.trash_delete(&other).unwrap();
        assert_eq!((rows(&store, &id), rows(&store, &other)), ((1, 1), (0, 0)));
        store.trash_restore(&id, None).unwrap();
        // Le même état, pas une nouvelle amorce : elle dupliquerait le texte chez les autres.
        assert_eq!(store.doc_state(&id).unwrap(), before);

        // Sous-page mise seule à la corbeille : elle garde son état quand son ancien parent part.
        let parent = add_doc(&store, None, "Parent");
        let child = add_doc(&store, Some(&parent), "Enfant");
        store.trash_page(&child).unwrap();
        store.trash_page(&parent).unwrap();
        store.trash_delete(&parent).unwrap();
        assert_eq!((rows(&store, &parent), rows(&store, &child)), ((0, 0), (1, 1)));

        // Page revenue (archive, importeur) alors que la corbeille en garde une copie.
        let back = add_doc(&store, None, "Revenue");
        let saved = store.get_page(&back).unwrap();
        store.trash_page(&back).unwrap();
        store.import_page(&saved).unwrap();
        store.trash_empty().unwrap();
        assert_eq!(rows(&store, &back).0, 1);
        assert_eq!(rows(&store, &child), (0, 0));
    }

    #[test]
    fn nothing_is_dropped_once_a_sync_pass_has_started() {
        let store = SqliteStore::open_in_memory().unwrap();
        let first = add_doc(&store, None, "Un");
        let second = add_doc(&store, None, "Deux");
        let third = add_doc(&store, None, "Trois");
        // Un passage a commencé : ses curseurs sont enregistrés avant tout fichier du coffre.
        store.set_setting(CURSORS_KEY, &json!({})).unwrap();
        store.trash_page(&first).unwrap();
        store.trash_empty().unwrap();
        assert_eq!(rows(&store, &first), (1, 1));

        // Une version échangée suffit aussi (base synchronisée par une version sans curseurs).
        store
            .conn
            .execute("DELETE FROM settings WHERE key = ?1", [CURSORS_KEY])
            .unwrap();
        store
            .put_sync_row(&crate::model::SyncRow {
                page_id: "ailleurs".into(),
                vv: "{}".into(),
                hash: String::new(),
                updated_at: String::new(),
                deleted: true,
            })
            .unwrap();
        store.trash_page(&second).unwrap();
        store.trash_delete(&second).unwrap();
        assert_eq!((rows(&store, &first), rows(&store, &second)), ((1, 1), (1, 1)));

        // Délié du coffre : les états laissés partent à la suppression définitive suivante.
        store.clear_sync_state().unwrap();
        store.trash_page(&third).unwrap();
        expire_trash(&store);
        assert_eq!(store.trash_purge_expired(chrono::Utc::now()).unwrap(), 1);
        for id in [&first, &second, &third] {
            assert_eq!(rows(&store, id), (0, 0));
        }
    }

    #[test]
    fn states_a_vault_gave_or_still_owes_are_kept() {
        let store = SqliteStore::open_in_memory().unwrap();
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": "Venu du coffre" }] }
        ]});
        // Journal lu pour une page absente : le coffre a donné quelque chose.
        store.apply_remote_doc("donné", &seed(&content, 1 << 40)).unwrap();
        // Page reçue avant son journal, puis supprimée : la ligne d'attente reste.
        store.await_doc_state("attendu").unwrap();
        let id = add_doc(&store, None, "Locale");
        store.trash_page(&id).unwrap();
        store.trash_delete(&id).unwrap();
        assert_eq!(rows(&store, &id), (0, 0));
        assert_eq!((rows(&store, "donné").0, rows(&store, "attendu").0), (1, 1));
        assert!(store.doc_content("donné").unwrap().is_some());
    }

    #[test]
    fn the_states_of_a_notebook_or_a_diagram_leave_together_or_not_at_all() {
        let stroke = |id: &str| json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 2, "p": 0.5 }] });
        let notebook = |store: &SqliteStore| -> String {
            let page = store
                .create_page(crate::model::NewPage {
                    parent_id: None,
                    title: "Carnet".into(),
                    kind: PageKind::Notebook,
                    icon: None,
                })
                .unwrap();
            let content = json!({ "paper": "lined", "pages": [
                { "id": "p1", "paper": "lined", "strokes": [stroke("a")] },
                { "id": "p2", "paper": "lined", "strokes": [stroke("b")] }
            ]});
            store
                .update_page(
                    &page.id,
                    PagePatch {
                        content: Some(content),
                        ..PagePatch::default()
                    },
                )
                .unwrap();
            assert!(store.seed_notebook_states(&page.id).unwrap());
            page.id
        };
        let store = SqliteStore::open_in_memory().unwrap();
        let gone = notebook(&store);
        let kept = notebook(&store);
        assert_eq!((rows(&store, &gone).0, rows(&store, &kept).0), (3, 3));
        // L'état d'une page du second carnet attend son journal : aucun de ses états ne part.
        store.await_doc_state(&format!("{kept}#p3")).unwrap();
        let diagram = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Schéma".into(),
                kind: PageKind::Diagram,
                icon: None,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &diagram,
                PagePatch {
                    content: Some(json!({
                        "schema": 1, "mode": "board", "edges": [], "ink": [],
                        "nodes": [{ "id": "a", "shape": "rounded", "x": 0, "y": 0, "width": 160, "height": 60, "text": "Un" }],
                        "viewport": { "x": 0, "y": 0, "zoom": 1 }
                    })),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert!(store.seed_diagram_state(&diagram).unwrap());
        for id in [&gone, &kept, &diagram] {
            store.trash_page(id).unwrap();
        }
        store.trash_empty().unwrap();
        assert_eq!(rows(&store, &gone).0, 0);
        assert_eq!(rows(&store, &diagram).0, 0);
        assert_eq!(rows(&store, &kept).0, 4);
    }

    /// Le dossier du coffre a changé (M2.5) : `shared` repart de ce que le dossier contient, et
    /// le document n'est marqué à publier que s'il a quelque chose de plus. Un état en attente
    /// de son journal n'est pas touché, et les curseurs oubliés laissent la trace d'un échange.
    #[test]
    fn rebase_doc_shared_ne_publie_que_ce_que_le_dossier_n_a_pas() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = add_doc(&store, None, "bonjour");
        let read = |id: &str| -> (Vec<u8>, i64) {
            store
                .conn
                .query_row("SELECT shared, dirty FROM doc_states WHERE page_id = ?1", [id], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .unwrap()
        };
        let state = store.read_doc_state(&id).unwrap().unwrap().state;
        let (_, dirty) = read(&id);

        // Le dossier a tout : rien à publier, le compteur ne bouge pas.
        assert!(!store.rebase_doc_shared(&id, Some(&state)).unwrap());
        assert_eq!(read(&id), (apply(&empty_update(), &[&state]).unwrap(), dirty));
        // Le dossier n'a rien, ou n'a que le début : le document repart.
        assert!(store.rebase_doc_shared(&id, None).unwrap());
        assert_eq!(read(&id), (empty_update(), dirty + 1));
        let seed = store.doc_pushes().unwrap();
        assert_eq!(seed.len(), 1);
        assert_eq!(apply(&empty_update(), &[&seed[0].update]).unwrap(), state);
        // Sans état, rien à faire.
        assert!(!store.rebase_doc_shared("inconnu", None).unwrap());

        // Un état en attente de son journal : ni réaligné, ni marqué à publier.
        store.await_doc_state("attendu").unwrap();
        let before = read("attendu");
        assert!(!store.rebase_doc_shared("attendu", Some(&state)).unwrap());
        assert_eq!(read("attendu"), before);
        assert!(!store.rebase_doc_shared("attendu", None).unwrap());
        assert_eq!(read("attendu"), before);
        assert_eq!(store.doc_awaiting("attendu").unwrap(), Some(true));

        // Curseurs oubliés, mais un échange a bien eu lieu : un état orphelin n'est pas retiré.
        store.reset_doc_cursors().unwrap();
        assert_eq!(store.get_setting(CURSORS_KEY).unwrap(), Some(json!({})));
        assert!(!store.no_sync_pass_started().unwrap());
    }
}
