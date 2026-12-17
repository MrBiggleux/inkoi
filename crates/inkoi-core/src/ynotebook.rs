//! Carnets tenus en Yjs (#109, ADR 0005 : « un tracé = un élément de `Y.Array` ») : deux appareils
//! qui écrivent en même temps dans le même carnet gardent tous leurs tracés, sans copie en conflit.
//!
//! Un carnet est découpé en petits états, pour qu'enregistrer un tracé ne relise que sa page :
//!
//! - l'état du **carnet** (identifiant de la page) : ses champs (`nbMeta`, papier par défaut,
//!   champs inconnus…) et l'ordre de ses pages (`nbOrder`) ;
//! - l'état de chaque **page** (`<carnet>#<page>`) : ses champs (`pageFields` : papier, couleur,
//!   décorations, images, textes, PDF…) et ses tracés (`strokes`), un élément par tracé, rangé en
//!   texte JSON (rapide à décoder, comparé tel quel).
//!
//! Les champs suivent la règle « dernier écrivain » un par un ; les tracés et les pages s'ajoutent
//! et se retirent sans conflit. Une page retirée de l'ordre disparaît du carnet (son état reste,
//! inutilisé). Le cœur reporte chaque écriture du carnet dans ces états ([`reconcile_page`],
//! [`reconcile_notebook`]) : l'interface n'en sait rien.

use std::collections::HashSet;
use std::sync::Arc;

use serde_json::{Map, Value};
use yrs::updates::decoder::Decode;
use yrs::{Any, Array, ArrayRef, Doc, Map as _, MapRef, Options, Out, ReadTxn, StateVector, Transact, Update};

use rusqlite::{params, OptionalExtension};

use crate::error::{CoreError, Result};
use crate::model::{PageKind, PagePatch};
use crate::notebook_pages::NOTEBOOK_SCHEMA;
use crate::store::SqliteStore;
use crate::versions::VersionOrigin;
use crate::ydoc::{any_to_json, empty_update, json_to_any, random_client, seed_client};

const NB_META: &str = "nbMeta";
const NB_ORDER: &str = "nbOrder";
const PAGE_FIELDS: &str = "pageFields";
const PAGE_STROKES: &str = "strokes";

/// Séparateur entre le carnet et la page dans l'identifiant de l'état d'une page.
pub const PAGE_SEPARATOR: char = '#';

/// Identifiant de l'état d'une page de carnet.
pub fn page_doc_id(notebook_id: &str, page_id: &str) -> String {
    format!("{notebook_id}{PAGE_SEPARATOR}{page_id}")
}

/// Carnet et page d'un identifiant d'état de page ; `None` pour un état de page entière.
pub fn split_doc_id(doc_id: &str) -> Option<(&str, &str)> {
    // Par l'aiguillage commun : l'état d'une région de tableau blanc n'est pas une page de carnet.
    let route = crate::ydoc::route_state(doc_id);
    match route.part {
        crate::ydoc::StatePart::NotebookPage(page) => Some((route.owner, page)),
        _ => None,
    }
}

fn invalid(reason: impl Into<String>) -> CoreError {
    CoreError::InvalidContent {
        page: String::new(),
        reason: reason.into(),
    }
}

pub(crate) fn new_doc(client: u64) -> Doc {
    Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(client),
        ..Options::default()
    })
}

pub(crate) fn load_into(doc: &Doc, parts: &[&[u8]]) -> Result<()> {
    let mut txn = doc.transact_mut();
    for part in parts {
        let decoded = Update::decode_v1(part).map_err(|_| invalid("mise à jour Yjs illisible"))?;
        txn.apply_update(decoded)
            .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))?;
    }
    Ok(())
}

pub(crate) fn encode_state(doc: &Doc) -> Vec<u8> {
    doc.transact().encode_state_as_update_v1(&StateVector::default())
}

/// Champs d'une map (`Any` → JSON).
pub(crate) fn read_fields<T: ReadTxn>(map: &MapRef, txn: &T) -> Map<String, Value> {
    map.iter(txn)
        .filter_map(|(key, value)| match value {
            Out::Any(any) => Some((key.to_owned(), any_to_json(&any))),
            _ => None,
        })
        .collect()
}

/// Aligne les champs d'une map sur `fields` : clés retirées, valeurs changées seulement.
pub(crate) fn write_fields(map: &MapRef, txn: &mut yrs::TransactionMut, fields: &Map<String, Value>) -> bool {
    let old = read_fields(map, txn);
    let mut changed = false;
    let mut removed: Vec<&String> = old.keys().filter(|k| !fields.contains_key(*k)).collect();
    removed.sort();
    for key in removed {
        map.remove(txn, key);
        changed = true;
    }
    let mut keys: Vec<&String> = fields.keys().collect();
    keys.sort();
    for key in keys {
        let value = &fields[key];
        if old.get(key) != Some(value) {
            map.insert(txn, key.as_str(), json_to_any(value));
            changed = true;
        }
    }
    changed
}

/// Chaînes d'un tableau (tracés en JSON, identifiants de pages), dans l'ordre.
pub(crate) fn read_strings<T: ReadTxn>(array: &ArrayRef, txn: &T) -> Vec<Arc<str>> {
    array
        .iter(txn)
        .filter_map(|item| match item {
            Out::Any(Any::String(text)) => Some(text),
            _ => None,
        })
        .collect()
}

/// Aligne les chaînes de `array` (tracés en JSON, ordre des pages) sur `new` en touchant le moins
/// d'éléments possible : celles qui restent gardent leur élément Yjs (ce qui garde les ajouts faits
/// ailleurs en même temps), celles qui partent ou changent sont supprimées, les nouvelles insérées
/// à leur place. Une chaîne gardée qui recule dans l'ordre est supprimée puis réinsérée (ordre
/// d'affichage des tracés : le surligneur sous l'encre, le plus récent au-dessus).
pub(crate) fn align(array: &ArrayRef, txn: &mut yrs::TransactionMut, new: &[String]) -> bool {
    let old = read_strings(array, txn);
    if old.len() == new.len() && old.iter().zip(new).all(|(a, b)| a.as_ref() == b.as_str()) {
        return false;
    }
    // Première position de chaque chaîne dans la nouvelle liste.
    let mut wanted: std::collections::HashMap<&str, usize> = std::collections::HashMap::new();
    for (i, text) in new.iter().enumerate() {
        wanted.entry(text.as_str()).or_insert(i);
    }
    let mut keep = vec![false; old.len()];
    let mut last = None;
    for (i, text) in old.iter().enumerate() {
        if let Some(&at) = wanted.get(text.as_ref()) {
            if last.is_none_or(|l| at > l) {
                keep[i] = true;
                last = Some(at);
            }
        }
    }
    for i in (0..old.len()).rev() {
        if !keep[i] {
            array.remove_range(txn, i as u32, 1);
        }
    }
    let mut kept_at: Vec<usize> = old
        .iter()
        .zip(&keep)
        .filter(|(_, k)| **k)
        .map(|(text, _)| wanted[text.as_ref()])
        .collect();
    kept_at.reverse();
    // Les nouvelles chaînes consécutives partent d'un bloc (`insert_range`) : une amorce de 250
    // tracés est un seul élément Yjs, pas 250 insertions qui cherchent chacune leur place.
    let mut i = 0;
    while i < new.len() {
        if kept_at.last() == Some(&i) {
            kept_at.pop();
            i += 1;
            continue;
        }
        let end = (i..new.len()).find(|j| kept_at.last() == Some(j)).unwrap_or(new.len());
        let run: Vec<Any> = new[i..end]
            .iter()
            .map(|text| Any::String(Arc::from(text.as_str())))
            .collect();
        array.insert_range(txn, i as u32, run);
        i = end;
    }
    true
}

/// Champs d'une page sans ses tracés, et ses tracés en textes JSON s'ils sont fournis.
fn split_page(page: &Value) -> (Map<String, Value>, Option<Vec<String>>) {
    let Some(object) = page.as_object() else {
        return (Map::new(), None);
    };
    // Sans copier les tracés : ils passent directement en texte.
    let fields = object
        .iter()
        .filter(|(key, _)| *key != PAGE_STROKES && *key != "strokeCount")
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    let strokes = object
        .get(PAGE_STROKES)
        .and_then(Value::as_array)
        .map(|items| items.iter().map(Value::to_string).collect());
    (fields, strokes)
}

/// Champs d'un carnet sans ses pages, et l'identifiant de chaque page (dans l'ordre).
///
/// Les pages ne sont pas copiées : un carnet de 50 000 tracés n'en lit que les identifiants.
fn split_notebook(content: &Value) -> (Map<String, Value>, Vec<String>) {
    let Some(object) = content.as_object() else {
        return (Map::new(), Vec::new());
    };
    let fields = object
        .iter()
        .filter(|(key, _)| *key != "pages")
        .map(|(key, value)| (key.clone(), value.clone()))
        .collect();
    let ids = object
        .get("pages")
        .and_then(Value::as_array)
        .map(|pages| pages.iter().enumerate().map(|(i, page)| page_id(page, i)).collect())
        .unwrap_or_default();
    (fields, ids)
}

/// Client de l'amorce du carnet : ne dépend que de ce que son état contient (champs et ordre
/// des pages), pas des tracés, qui ont chacun l'amorce de leur page.
fn notebook_seed_client(id: &str, content: &Value) -> u64 {
    let (mut fields, ids) = split_notebook(content);
    fields.insert("pages".into(), Value::from(ids));
    seed_client(id, &Value::Object(fields))
}

/// Identifiant d'une page de carnet (comme `notebook_pages` : `p<n>` à défaut).
pub fn page_id(page: &Value, index: usize) -> String {
    page.get("id")
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .unwrap_or_else(|| format!("p{}", index + 1))
}

// ---------------------------------------------------------------------------------------------
// Amorces

/// État initial du carnet (champs et ordre des pages) au nom de `client`.
pub fn seed_notebook(content: &Value, client: u64) -> Vec<u8> {
    let doc = new_doc(client);
    let meta = doc.get_or_insert_map(NB_META);
    let order = doc.get_or_insert_array(NB_ORDER);
    let (fields, ids) = split_notebook(content);
    {
        let mut txn = doc.transact_mut();
        write_fields(&meta, &mut txn, &fields);
        align(&order, &mut txn, &ids);
    }
    encode_state(&doc)
}

/// État initial d'une page (champs et tracés) au nom de `client`.
pub fn seed_page(page: &Value, client: u64) -> Vec<u8> {
    let doc = new_doc(client);
    let fields_map = doc.get_or_insert_map(PAGE_FIELDS);
    let strokes = doc.get_or_insert_array(PAGE_STROKES);
    let (fields, texts) = split_page(page);
    {
        let mut txn = doc.transact_mut();
        write_fields(&fields_map, &mut txn, &fields);
        align(&strokes, &mut txn, &texts.unwrap_or_default());
    }
    encode_state(&doc)
}

pub(crate) fn read_order<T: ReadTxn>(array: &ArrayRef, txn: &T) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    array
        .iter(txn)
        .filter_map(|item| match item {
            Out::Any(Any::String(id)) => Some(id.to_string()),
            _ => None,
        })
        // Une page ajoutée des deux côtés n'apparaît qu'une fois.
        .filter(|id| seen.insert(id.clone()))
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Report d'une écriture

/// Amène l'état du carnet (`parts` : état puis mises à jour en attente) aux champs et à l'ordre
/// de `content`. Renvoie la mise à jour et le nouvel état, `None` si rien ne change.
///
/// `waiting` est demandé pour chaque page que l'ordre cite et que `content` n'a pas : vrai si
/// elle attend son journal (#646). Elle reste alors à sa place dans l'ordre : `content` ne l'a
/// pas parce que cet appareil ne peut pas encore la montrer, pas parce qu'elle a été retirée.
pub fn reconcile_notebook(
    parts: &[&[u8]],
    content: &Value,
    client: u64,
    waiting: &mut dyn FnMut(&str) -> Result<bool>,
) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let meta = doc.get_or_insert_map(NB_META);
    let order = doc.get_or_insert_array(NB_ORDER);
    let (fields, ids) = split_notebook(content);
    let mut txn = doc.transact_mut();
    let ids = keep_waiting(&read_order(&order, &txn), ids, waiting)?;
    let changed = write_fields(&meta, &mut txn, &fields) | align(&order, &mut txn, &ids);
    if !changed {
        return Ok(None);
    }
    let update = txn.encode_update_v1();
    drop(txn);
    Ok(Some((update, encode_state(&doc))))
}

/// Ordre `ids` d'un contenu écrit, où reviennent les pages de l'ordre d'avant (`old`) qui
/// attendent leur journal (`waiting`) : chacune juste après celle qui la précédait, ou en tête.
/// Seules les pages absentes de `ids` sont demandées à `waiting`.
fn keep_waiting(
    old: &[String],
    mut ids: Vec<String>,
    waiting: &mut dyn FnMut(&str) -> Result<bool>,
) -> Result<Vec<String>> {
    let written: HashSet<&str> = ids.iter().map(String::as_str).collect();
    let mut kept = Vec::new();
    for (at, id) in old.iter().enumerate() {
        if !written.contains(id.as_str()) && waiting(id)? {
            kept.push(at);
        }
    }
    for at in kept {
        let after = old[..at]
            .iter()
            .rev()
            .find_map(|before| ids.iter().position(|id| id == before));
        ids.insert(after.map_or(0, |i| i + 1), old[at].clone());
    }
    Ok(ids)
}

/// Amène l'état d'une page à `page` : ses champs, et ses tracés s'ils sont fournis (une page
/// enregistrée sans `strokes` garde les siens, comme dans `notebook_pages`).
pub fn reconcile_page(parts: &[&[u8]], page: &Value, client: u64) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let fields_map = doc.get_or_insert_map(PAGE_FIELDS);
    let strokes = doc.get_or_insert_array(PAGE_STROKES);
    let (fields, texts) = split_page(page);
    let mut txn = doc.transact_mut();
    let mut changed = write_fields(&fields_map, &mut txn, &fields);
    if let Some(texts) = texts {
        changed |= align(&strokes, &mut txn, &texts);
    }
    if !changed {
        return Ok(None);
    }
    let update = txn.encode_update_v1();
    drop(txn);
    Ok(Some((update, encode_state(&doc))))
}

// ---------------------------------------------------------------------------------------------
// Lecture

/// Ordre des pages d'un carnet, d'après son état et les mises à jour qui le suivent.
fn notebook_order(parts: &[&[u8]]) -> Result<Vec<String>> {
    let doc = Doc::new();
    load_into(&doc, parts)?;
    let order = doc.get_or_insert_array(NB_ORDER);
    let txn = doc.transact();
    Ok(read_order(&order, &txn))
}

/// Champs du carnet et ordre de ses pages, d'après son état.
pub fn notebook_from_state(state: &[u8]) -> Result<(Map<String, Value>, Vec<String>)> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let meta = doc.get_or_insert_map(NB_META);
    let order = doc.get_or_insert_array(NB_ORDER);
    let txn = doc.transact();
    Ok((read_fields(&meta, &txn), read_order(&order, &txn)))
}

/// Page complète (champs, identifiant et tracés), d'après son état.
pub fn page_from_state(state: &[u8], id: &str) -> Result<Value> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let fields_map = doc.get_or_insert_map(PAGE_FIELDS);
    let strokes = doc.get_or_insert_array(PAGE_STROKES);
    let txn = doc.transact();
    let mut page = read_fields(&fields_map, &txn);
    page.insert("id".into(), Value::String(id.to_owned()));
    let items = read_strings(&strokes, &txn)
        .iter()
        .filter_map(|text| serde_json::from_str(text).ok())
        .collect();
    page.insert(PAGE_STROKES.into(), Value::Array(items));
    Ok(Value::Object(page))
}

/// Vrai si `state` est l'état d'un carnet (et non d'un document).
pub fn is_notebook_state(state: &[u8]) -> bool {
    let Ok(update) = Update::decode_v1(state) else {
        return false;
    };
    let doc = Doc::new();
    if doc.transact_mut().apply_update(update).is_err() {
        return false;
    }
    let txn = doc.transact();
    txn.get_array(NB_ORDER).is_some() || txn.get_map(NB_META).is_some()
}

// ---------------------------------------------------------------------------------------------
// Stockage (états dans `doc_states`, comme les documents)

impl SqliteStore {
    fn insert_state(&self, doc_id: &str, state: &[u8]) -> Result<()> {
        self.conn.execute(
            "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)
             ON CONFLICT(page_id) DO NOTHING",
            params![doc_id, state, empty_update()],
        )?;
        Ok(())
    }

    fn state_row(&self, doc_id: &str) -> Result<Option<(Vec<u8>, bool)>> {
        Ok(self
            .conn
            .query_row(
                "SELECT state, awaiting FROM doc_states WHERE page_id = ?1",
                [doc_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?)
    }

    /// Vrai si la page attend son journal Yjs, pour un carnet si l'une des pages que cite son
    /// ordre l'attend encore, pour un tableau blanc si son enveloppe ou l'une de ses régions
    /// l'attend (#646, ADR 0023 §4) : l'éditeur la montre alors en lecture seule. Ne lit que
    /// l'état du carnet et une ligne par page, jamais les tracés.
    ///
    /// Un tableau blanc sans état d'enveloppe attend aussi (#653) : il n'a pas été créé ici
    /// ([`Self::whiteboard_awaiting`]). Le type n'est lu que pour une page sans état.
    pub fn awaits_journal(&self, id: &str) -> Result<bool> {
        // La page elle-même, ou une région de tableau (`<tableau>@<rx>,<ry>`) : lu dans les lignes
        // d'attente, pas dans l'état de l'enveloppe, vide pour un tableau sans champ ni cadre.
        if self.whiteboard_part_awaiting(id)? {
            return Ok(true);
        }
        let Some((state, awaiting)) = self.state_row(id)? else {
            return self.is_whiteboard(id);
        };
        if awaiting {
            return Ok(true);
        }
        if !is_notebook_state(&state) {
            return Ok(false);
        }
        // L'ordre est tout entier dans l'état : celui d'un carnet n'a jamais de mises à jour à la
        // suite (`save_doc` et `merge_doc_update` ne prennent que des documents, et chaque
        // écriture de l'état vide `doc_pending`).
        for page in notebook_order(&[&state])? {
            if self.doc_awaiting(&page_doc_id(id, &page))? != Some(false) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Pages que l'ordre du carnet cite et que `content` (le carnet tel qu'il se lit ici) ne
    /// porte pas : leur journal n'est pas arrivé, et il n'y en a pas de copie ici (#649). 0 pour
    /// un carnet sans état, ou attendu en entier : son ordre n'est pas connu ici (l'état d'un
    /// carnet qui attend est vide, `await_doc_state`, et son ordre aussi).
    pub(crate) fn notebook_pages_absent(&self, id: &str, content: &Value) -> Result<usize> {
        let Some((state, _)) = self.state_row(id)? else {
            return Ok(0);
        };
        let present: HashSet<String> = content
            .get("pages")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .enumerate()
            .map(|(index, p)| page_id(p, index))
            .collect();
        Ok(notebook_order(&[&state])?
            .into_iter()
            .filter(|p| !present.contains(p))
            .count())
    }

    /// Carnets déjà synchronisés (inchangés depuis le dernier passage) qui n'ont pas encore leurs
    /// états Yjs : leur contenu est le même sur chaque appareil, donc leur amorce aussi.
    pub fn unseeded_synced_notebooks(&self) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT p.id FROM pages p JOIN sync_pages s ON s.page_id = p.id
             WHERE p.kind = 'notebook' AND p.content_schema BETWEEN ?1 AND ?2 AND s.deleted = 0
               AND s.updated_at = p.updated_at
               AND NOT EXISTS (SELECT 1 FROM doc_states d WHERE d.page_id = p.id)",
        )?;
        // Tout schéma rangé (`notebook_pages::is_stored_schema`) : un carnet à pages de taille
        // propre se fusionne comme les autres.
        let known = crate::content::current_schema(&PageKind::Notebook).unwrap_or(NOTEBOOK_SCHEMA);
        let ids = stmt
            .query_map([NOTEBOOK_SCHEMA, known], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(ids)
    }

    /// Amorce les états Yjs d'un carnet (carnet et pages) depuis son contenu : vrai s'ils ont été
    /// créés. L'amorce ne dépend que du contenu : deux appareils au même carnet créent la même.
    pub fn seed_notebook_states(&self, id: &str) -> Result<bool> {
        self.transaction(|s| {
            if s.state_row(id)?.is_some() {
                return Ok(false);
            }
            let page = match s.get_page(id) {
                Ok(page) => page,
                Err(CoreError::CorruptContent(_) | CoreError::PageNotFound(_)) => return Ok(false),
                Err(e) => return Err(e),
            };
            if page.kind != PageKind::Notebook || !crate::content::is_writable(&page.kind, page.schema) {
                return Ok(false);
            }
            s.insert_state(
                id,
                &seed_notebook(&page.content, notebook_seed_client(id, &page.content)),
            )?;
            let pages = page
                .content
                .get("pages")
                .and_then(Value::as_array)
                .map_or(&[][..], Vec::as_slice);
            for (index, p) in pages.iter().enumerate() {
                let doc_id = page_doc_id(id, &page_id(p, index));
                s.insert_state(&doc_id, &seed_page(p, seed_client(&doc_id, p)))?;
            }
            s.resync_page(id)?;
            Ok(true)
        })
    }

    /// Reporte une écriture du carnet dans ses états, s'il en a (et qu'ils ne sont pas attendus
    /// d'un autre appareil) : champs et ordre du carnet, puis chaque page fournie. Une page
    /// nouvelle reçoit son état ; une page sans `strokes` garde ses tracés. Avec `touched`, seules
    /// ces pages sont relues : un tracé enregistré ne décode pas l'état des 199 autres.
    ///
    /// Une page que l'ordre cite et dont l'état n'est pas arrivé attend son journal (#646) : elle
    /// garde sa place dans l'ordre, et rien n'est amorcé à sa place. Écrite par cet appareil
    /// (`asked`), elle est refusée (`AwaitingJournal`) ; venue d'ailleurs (version reçue,
    /// import), elle est laissée telle quelle.
    pub(crate) fn reconcile_notebook_states(
        &self,
        id: &str,
        content: &Value,
        touched: Option<&HashSet<String>>,
        asked: bool,
    ) -> Result<()> {
        let Some((state, awaiting)) = self.state_row(id)? else {
            return Ok(());
        };
        if awaiting {
            return Ok(());
        }
        let pending = self.pending_updates(id)?;
        let parts: Vec<&[u8]> = std::iter::once(state.as_slice())
            .chain(pending.iter().map(Vec::as_slice))
            .collect();
        // Pages que l'ordre cite, lues seulement si une page fournie n'a pas d'état : page
        // nouvelle, ou page qui attend son journal.
        let mut cited: Option<HashSet<String>> = None;
        let mut waiting =
            |page: &str| -> Result<bool> { Ok(self.doc_awaiting(&page_doc_id(id, page))? != Some(false)) };
        if let Some((_, state)) = reconcile_notebook(&parts, content, random_client(), &mut waiting)? {
            self.write_doc_state(id, &state)?;
        }
        let pages = content
            .get("pages")
            .and_then(Value::as_array)
            .map_or(&[][..], Vec::as_slice);
        for (index, p) in pages.iter().enumerate() {
            let page = page_id(p, index);
            if touched.is_some_and(|t| !t.contains(&page)) {
                continue;
            }
            let doc_id = page_doc_id(id, &page);
            let page_state = match self.read_doc_state(&doc_id)? {
                Some(page_state) if !page_state.awaiting => page_state,
                // Pas d'état. Une ligne d'état en attente n'existe pas pour une page de carnet :
                // seule une page reçue (son identifiant, jamais `<carnet>#<page>`) est mise en
                // attente par la synchronisation. La page attend donc si l'ordre la cite.
                _ => {
                    if cited.is_none() {
                        cited = Some(notebook_order(&parts)?.into_iter().collect());
                    }
                    let waits = cited.as_ref().is_some_and(|c| c.contains(&page));
                    match (waits, asked) {
                        (true, true) => return Err(CoreError::AwaitingJournal(doc_id)),
                        (true, false) => {}
                        (false, _) => self.insert_state(&doc_id, &seed_page(p, random_client()))?,
                    }
                    continue;
                }
            };
            // Une écriture ne touche que sa page : la mise à jour s'ajoute à la suite.
            if let Some((update, _)) = reconcile_page(&[&page_state.state], p, random_client())? {
                self.append_doc_update(&doc_id, &update)?;
            }
        }
        Ok(())
    }

    /// Contenu du carnet d'après ses états : ses champs, puis ses pages dans l'ordre (une page
    /// dont l'état n'est pas encore arrivé reprend celle d'ici, s'il y en a une).
    pub(crate) fn notebook_content_from_states(&self, id: &str) -> Result<Option<Value>> {
        let state = match self.read_doc_state(id)? {
            Some(state) if !state.awaiting => state.state,
            _ => return Ok(None),
        };
        let (mut fields, order) = notebook_from_state(&state)?;
        // Pages d'ici : lues seulement si un état manque. Un carnet dont tous les états sont là
        // (le cas courant) n'est pas relu en entier une fois de plus.
        let mut local: Option<std::collections::HashMap<String, Value>> = None;
        let mut pages = Vec::with_capacity(order.len());
        for pid in order {
            match self.read_doc_state(&page_doc_id(id, &pid))? {
                Some(page) if !page.awaiting => pages.push(page_from_state(&page.state, &pid)?),
                _ => {
                    if local.is_none() {
                        let stored = self.stored_notebook_pages(id)?;
                        local = Some(
                            stored
                                .into_iter()
                                .enumerate()
                                .map(|(i, p)| (page_id(&p, i), p))
                                .collect(),
                        );
                    }
                    if let Some(p) = local.as_ref().and_then(|local| local.get(&pid)) {
                        pages.push(p.clone());
                    }
                }
            }
        }
        fields.insert("pages".into(), Value::Array(pages));
        Ok(Some(Value::Object(fields)))
    }

    /// Réécrit le carnet d'après ses états s'il en diffère ; vrai s'il a changé. `keep` : origine
    /// de la version qui garde alors le contenu remplacé.
    pub(crate) fn refresh_notebook(&self, id: &str, keep: Option<VersionOrigin>) -> Result<bool> {
        let page = match self.get_page(id) {
            Ok(page) => page,
            Err(CoreError::PageNotFound(_)) => return Ok(false),
            Err(CoreError::CorruptContent(_)) => {
                // Seul un carnet est refait depuis des états de carnet : un état `page#…` reçu
                // pour une page d'un autre type n'y écrit rien.
                if !matches!(self.kind_and_schema(id), Ok((PageKind::Notebook, _))) {
                    return Ok(false);
                }
                let Some(content) = self.notebook_content_from_states(id)? else {
                    return Ok(false);
                };
                self.update_page_from_doc(
                    id,
                    PagePatch {
                        content: Some(content),
                        ..PagePatch::default()
                    },
                )?;
                return Ok(true);
            }
            Err(e) => return Err(e),
        };
        if page.kind != PageKind::Notebook || !crate::content::is_writable(&page.kind, page.schema) {
            return Ok(false);
        }
        let Some(derived) = self.notebook_content_from_states(id)? else {
            return Ok(false);
        };
        if derived == page.content {
            return Ok(false);
        }
        if let Some(origin) = keep {
            self.create_version(id, origin, None)?;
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ydoc::{apply, merge};
    use serde_json::json;

    fn stroke(id: &str, x: i64) -> Value {
        json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": x, "y": 1, "p": 0.5 }] })
    }

    fn page(id: &str, strokes: Vec<Value>) -> Value {
        json!({ "id": id, "paper": "lined", "strokes": strokes })
    }

    #[test]
    fn a_page_round_trips() {
        let p = page("p1", vec![stroke("a", 1), stroke("b", 2)]);
        let state = seed_page(&p, 7);
        assert_eq!(page_from_state(&state, "p1").unwrap(), p);
        // Même contenu, même client : même amorce (deux appareils au même carnet).
        assert_eq!(seed_page(&p, 7), state);
    }

    #[test]
    fn strokes_added_on_two_devices_are_all_kept() {
        let base = seed_page(&page("p1", vec![stroke("a", 1)]), 1);
        let (left, _) = reconcile_page(&[&base], &page("p1", vec![stroke("a", 1), stroke("b", 2)]), 2)
            .unwrap()
            .unwrap();
        let (right, _) = reconcile_page(&[&base], &page("p1", vec![stroke("a", 1), stroke("c", 3)]), 3)
            .unwrap()
            .unwrap();
        let merged = apply(&base, &[&left, &right]).unwrap();
        let ids: Vec<String> = page_from_state(&merged, "p1").unwrap()["strokes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap().to_owned())
            .collect();
        assert_eq!(ids.len(), 3);
        assert!(ids.contains(&"b".to_owned()) && ids.contains(&"c".to_owned()));
        // Dans l'autre sens, même résultat.
        let other = apply(&base, &[&right, &left]).unwrap();
        assert_eq!(
            page_from_state(&other, "p1").unwrap(),
            page_from_state(&merged, "p1").unwrap()
        );
    }

    #[test]
    fn an_erased_stroke_stays_erased_while_the_other_side_draws() {
        let base = seed_page(&page("p1", vec![stroke("a", 1), stroke("b", 2)]), 1);
        let (left, _) = reconcile_page(&[&base], &page("p1", vec![stroke("b", 2)]), 2)
            .unwrap()
            .unwrap();
        let (right, _) = reconcile_page(
            &[&base],
            &page("p1", vec![stroke("a", 1), stroke("b", 2), stroke("c", 3)]),
            3,
        )
        .unwrap()
        .unwrap();
        let merged = apply(&base, &[&merge(&[&left, &right]).unwrap()]).unwrap();
        assert_eq!(
            page_from_state(&merged, "p1").unwrap(),
            page("p1", vec![stroke("b", 2), stroke("c", 3)])
        );
    }

    #[test]
    fn a_moved_stroke_and_changed_fields_follow() {
        let base = seed_page(&page("p1", vec![stroke("a", 1), stroke("b", 2)]), 1);
        let mut moved = page("p1", vec![stroke("a", 9), stroke("b", 2)]);
        moved["paper"] = json!("grid");
        let (_, state) = reconcile_page(&[&base], &moved, 2).unwrap().unwrap();
        assert_eq!(page_from_state(&state, "p1").unwrap(), moved);
        // Rien de neuf : pas de mise à jour.
        assert!(reconcile_page(&[&state], &moved, 2).unwrap().is_none());
        // Page enregistrée sans ses tracés : ils restent.
        let light = json!({ "id": "p1", "paper": "dots" });
        let (_, light_state) = reconcile_page(&[&state], &light, 3).unwrap().unwrap();
        let read = page_from_state(&light_state, "p1").unwrap();
        assert_eq!(read["paper"], "dots");
        assert_eq!(read["strokes"], moved["strokes"]);
    }

    #[test]
    fn a_page_waiting_for_its_journal_keeps_its_place_in_the_order() {
        let owned = |ids: &[&str]| ids.iter().map(|id| (*id).to_owned()).collect::<Vec<_>>();
        let old = owned(&["p1", "p2", "p3", "p4"]);
        let waiting = |ids: &'static [&'static str]| move |id: &str| -> Result<bool> { Ok(ids.contains(&id)) };
        // p2 et p3 attendent leur journal : l'écriture ne les a pas, elles restent après p1.
        let ids = keep_waiting(&old, owned(&["p1", "p4"]), &mut waiting(&["p2", "p3"])).unwrap();
        assert_eq!(ids, owned(&["p1", "p2", "p3", "p4"]));
        // p1 retirée ici, p2 en attente : p2 passe en tête ; p4 déplacée devant p3 reste devant.
        let ids = keep_waiting(&old, owned(&["p4", "p3"]), &mut waiting(&["p2"])).unwrap();
        assert_eq!(ids, owned(&["p2", "p4", "p3"]));
        // Une page retirée qui n'attend rien part ; seules les pages absentes sont demandées.
        let mut asked = Vec::new();
        let ids = keep_waiting(&old, owned(&["p1", "p3", "p4"]), &mut |id: &str| {
            asked.push(id.to_owned());
            Ok(false)
        })
        .unwrap();
        assert_eq!(ids, owned(&["p1", "p3", "p4"]));
        assert_eq!(asked, ["p2"]);
    }

    #[test]
    fn pages_added_on_two_devices_are_both_kept() {
        let content = json!({ "paper": "lined", "pages": [{ "id": "p1" }] });
        let base = seed_notebook(&content, 1);
        let (left, _) = reconcile_notebook(
            &[&base],
            &json!({ "paper": "lined", "pages": [{ "id": "p1" }, { "id": "p2" }] }),
            2,
            &mut |_| Ok(false),
        )
        .unwrap()
        .unwrap();
        let (right, _) = reconcile_notebook(
            &[&base],
            &json!({ "paper": "grid", "pages": [{ "id": "p1" }, { "id": "p3" }] }),
            3,
            &mut |_| Ok(false),
        )
        .unwrap()
        .unwrap();
        let merged = apply(&base, &[&left, &right]).unwrap();
        let (fields, order) = notebook_from_state(&merged).unwrap();
        assert_eq!(fields["paper"], "grid");
        assert_eq!(order.len(), 3);
        assert_eq!(order[0], "p1");
        assert!(is_notebook_state(&merged));
        assert!(!is_notebook_state(&crate::ydoc::seed(&json!({ "type": "doc" }), 1)));
    }

    #[test]
    fn a_stroke_saved_only_completes_the_touched_pages() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap()
            .id;
        let write = |content: Value| {
            store
                .update_page(
                    &id,
                    PagePatch {
                        content: Some(content),
                        ..PagePatch::default()
                    },
                )
                .unwrap();
        };
        write(json!({ "pages": [page("p1", vec![stroke("a", 1)]), page("p2", vec![stroke("b", 2)])] }));
        assert!(store.seed_notebook_states(&id).unwrap());
        let pending = |page: &str| store.pending_updates(&page_doc_id(&id, page)).unwrap().len();

        // Un tracé sur p1, p2 envoyée sans ses tracés et inchangée : son état n'est pas relu.
        write(json!({ "pages": [page("p1", vec![stroke("a", 1), stroke("c", 3)]), { "id": "p2", "paper": "lined" }] }));
        assert_eq!((pending("p1"), pending("p2")), (1, 0));

        // Le papier de p2 change sans ses tracés : son état suit, ses tracés restent.
        write(json!({ "pages": [{ "id": "p1", "paper": "lined" }, { "id": "p2", "paper": "grid" }] }));
        assert_eq!((pending("p1"), pending("p2")), (1, 1));
        let derived = store.notebook_content_from_states(&id).unwrap().unwrap();
        assert_eq!(derived["pages"][1]["paper"], "grid");
        assert_eq!(derived["pages"][1]["strokes"][0]["id"], "b");
        assert_eq!(derived["pages"][0]["strokes"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn a_page_whose_state_has_not_arrived_is_the_one_stored_here() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(
                        json!({ "pages": [page("p1", vec![stroke("a", 1)]), page("p2", vec![stroke("b", 2)])] }),
                    ),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert!(store.seed_notebook_states(&id).unwrap());
        // L'ordre du carnet cite p2, mais son état n'est pas là (journal pas encore arrivé).
        store
            .conn
            .execute("DELETE FROM doc_states WHERE page_id = ?1", [page_doc_id(&id, "p2")])
            .unwrap();
        let derived = store.notebook_content_from_states(&id).unwrap().unwrap();
        let ids: Vec<&str> = derived["pages"]
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["p1", "p2"]);
        assert_eq!(derived["pages"][1]["strokes"][0]["id"], "b");
    }

    /// Une écriture venue d'ailleurs (version reçue, import : `asked` faux) qui touche une page
    /// qui attend son journal la laisse telle quelle, sans erreur : un passage de synchronisation
    /// ne s'arrête pas pour elle (#646). Demandée ici, elle est refusée.
    #[test]
    fn a_page_waiting_for_its_journal_is_left_alone_by_a_received_write() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind: PageKind::Notebook,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(
                        json!({ "pages": [page("p1", vec![stroke("a", 1)]), page("p2", vec![stroke("b", 2)])] }),
                    ),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert!(store.seed_notebook_states(&id).unwrap());
        let p2 = page_doc_id(&id, "p2");
        store
            .conn
            .execute("DELETE FROM doc_states WHERE page_id = ?1", [&p2])
            .unwrap();
        let written = json!({ "pages": [
            page("p1", vec![stroke("a", 1)]),
            page("p2", vec![stroke("b", 2), stroke("c", 3)]),
            page("p3", vec![stroke("d", 4)]),
        ] });

        // Dans une transaction, comme `update_page` : le refus annule aussi l'ordre déjà écrit.
        let refused = store.transaction(|s| s.reconcile_notebook_states(&id, &written, None, true));
        assert!(
            matches!(refused, Err(CoreError::AwaitingJournal(ref doc)) if *doc == p2),
            "{refused:?}"
        );

        store.reconcile_notebook_states(&id, &written, None, false).unwrap();
        assert_eq!(store.doc_awaiting(&p2).unwrap(), None, "rien n'est amorcé à sa place");
        assert_eq!(
            store.doc_awaiting(&page_doc_id(&id, "p3")).unwrap(),
            Some(false),
            "page nouvelle amorcée"
        );
        assert!(store.awaits_journal(&id).unwrap());
    }
}
