//! Diagrammes tenus en Yjs (#124) : deux appareils qui modifient le même diagramme en même temps
//! gardent tous leurs changements, sans copie en conflit.
//!
//! Un diagramme (`docs/formats/diagram.md`) tient dans un seul état, l'identifiant de sa page :
//!
//! - `dgMeta` : les champs du diagramme (`schema`, `mode`, `viewport`, champs inconnus…), chacun
//!   en texte JSON : une amorce ne dépend pas de l'ordre (non garanti) des tables de yrs, et deux
//!   appareils créent bien la même ;
//! - `dgNodes`, `dgEdges` : une entrée par forme et par connecteur (`Y.Map`, clé : identifiant ;
//!   valeur : l'objet en texte JSON, champs inconnus compris) ;
//! - `dgNodeOrder`, `dgEdgeOrder` : leur ordre (ordre d'affichage des formes, ordre des enfants
//!   d'une carte mentale), comme l'ordre des pages d'un carnet ;
//! - `dgInk` : le calque d'encre du tableau blanc, un élément par tracé, comme un carnet.
//!
//! Deux appareils qui touchent deux formes différentes gardent les deux changements ; une même
//! forme modifiée des deux côtés suit la règle « dernier écrivain ». Une forme ajoutée d'un côté
//! et un tracé ajouté de l'autre se retrouvent tous deux. Le cœur reporte chaque écriture du
//! diagramme dans son état ([`reconcile_diagram`]) : l'interface n'en sait rien.

use std::collections::HashSet;

use serde_json::{Map, Value};
use yrs::updates::decoder::Decode;
use yrs::{Any, Doc, Map as _, MapRef, Out, ReadTxn, Transact, Update};

use crate::error::{CoreError, Result};
use crate::model::{PageKind, PagePatch};
use crate::store::SqliteStore;
use crate::versions::VersionOrigin;
use crate::ydoc::{empty_update, random_client, seed_client};
use crate::ynotebook::{align, encode_state, load_into, new_doc, read_order, read_strings};

const META: &str = "dgMeta";
const NODES: &str = "dgNodes";
const EDGES: &str = "dgEdges";
const NODE_ORDER: &str = "dgNodeOrder";
const EDGE_ORDER: &str = "dgEdgeOrder";
const INK: &str = "dgInk";

/// Champs portés par les listes, et non par `dgMeta`.
const LISTS: [&str; 3] = ["nodes", "edges", "ink"];

/// Éléments d'une liste de formes ou de connecteurs : clé (identifiant, rendu unique) et texte JSON.
fn keyed(items: Option<&Value>) -> Vec<(String, String)> {
    let mut seen = HashSet::new();
    items
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .enumerate()
        .map(|(index, item)| {
            let base = item
                .get("id")
                .and_then(Value::as_str)
                .filter(|id| !id.is_empty())
                .map_or_else(|| format!("~{index}"), str::to_owned);
            // Un identifiant en double (fichier abîmé, import) garde ses deux éléments.
            let mut key = base.clone();
            let mut n = 2;
            while !seen.insert(key.clone()) {
                key = format!("{base}~{n}");
                n += 1;
            }
            (key, item.to_string())
        })
        .collect()
}

/// Aligne une map d'éléments sur `items` : entrées retirées, valeurs changées seulement.
fn write_items(map: &MapRef, txn: &mut yrs::TransactionMut, items: &[(String, String)]) -> bool {
    let wanted: std::collections::HashMap<&str, &str> = items.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect();
    let mut changed = false;
    let mut removed: Vec<String> = map
        .keys(txn)
        .filter(|key| !wanted.contains_key(key))
        .map(str::to_owned)
        .collect();
    removed.sort();
    for key in removed {
        map.remove(txn, &key);
        changed = true;
    }
    for (key, text) in items {
        let same = matches!(map.get(txn, key), Some(Out::Any(Any::String(old))) if old.as_ref() == text.as_str());
        if !same {
            map.insert(txn, key.as_str(), Any::String(text.as_str().into()));
            changed = true;
        }
    }
    changed
}

/// Éléments d'une map dans l'ordre : ceux de `order` d'abord, puis les autres (ajoutés ailleurs
/// sans leur place, triés par clé pour que chaque appareil obtienne le même résultat).
fn read_items<T: ReadTxn>(map: &MapRef, order: &[String], txn: &T) -> Vec<Value> {
    let mut entries: std::collections::BTreeMap<String, Value> = map
        .iter(txn)
        .filter_map(|(key, value)| match value {
            Out::Any(Any::String(text)) => serde_json::from_str(&text).ok().map(|v| (key.to_owned(), v)),
            _ => None,
        })
        .collect();
    let mut out: Vec<Value> = order.iter().filter_map(|key| entries.remove(key)).collect();
    out.extend(entries.into_values());
    out
}

/// Éléments clés en main : (clé, texte JSON).
type Items = Vec<(String, String)>;

/// Champs, formes, connecteurs et tracés d'un diagramme.
fn split(content: &Value) -> (Map<String, Value>, Items, Items, Vec<String>) {
    let fields = content
        .as_object()
        .map(|object| {
            object
                .iter()
                .filter(|(key, _)| !LISTS.contains(&key.as_str()))
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect()
        })
        .unwrap_or_default();
    let ink = content
        .get("ink")
        .and_then(Value::as_array)
        .map(|items| items.iter().map(Value::to_string).collect())
        .unwrap_or_default();
    (fields, keyed(content.get("nodes")), keyed(content.get("edges")), ink)
}

/// Racines du document Yjs d'un diagramme. Prises avant toute transaction : yrs ouvre la sienne
/// pour les créer, et attendrait sans fin celle déjà ouverte.
struct Roots {
    meta: MapRef,
    nodes: MapRef,
    edges: MapRef,
    node_order: yrs::ArrayRef,
    edge_order: yrs::ArrayRef,
    ink: yrs::ArrayRef,
}

impl Roots {
    fn of(doc: &Doc) -> Self {
        Self {
            meta: doc.get_or_insert_map(META),
            nodes: doc.get_or_insert_map(NODES),
            edges: doc.get_or_insert_map(EDGES),
            node_order: doc.get_or_insert_array(NODE_ORDER),
            edge_order: doc.get_or_insert_array(EDGE_ORDER),
            ink: doc.get_or_insert_array(INK),
        }
    }

    /// Écrit `content` ; vrai si quelque chose a changé.
    fn write(&self, txn: &mut yrs::TransactionMut, content: &Value) -> bool {
        let (fields, node_items, edge_items, strokes) = split(content);
        let keys = |items: &[(String, String)]| items.iter().map(|(k, _)| k.clone()).collect::<Vec<_>>();
        let fields: Vec<(String, String)> = fields.iter().map(|(k, v)| (k.clone(), v.to_string())).collect();
        write_items(&self.meta, txn, &fields)
            | write_items(&self.nodes, txn, &node_items)
            | write_items(&self.edges, txn, &edge_items)
            | align(&self.node_order, txn, &keys(&node_items))
            | align(&self.edge_order, txn, &keys(&edge_items))
            | align(&self.ink, txn, &strokes)
    }
}

/// Vrai si `content` peut être tenu en Yjs : un objet avec ses listes de formes et de connecteurs.
pub fn is_diagram_content(content: &Value) -> bool {
    content.get("nodes").is_some_and(Value::is_array) && content.get("edges").is_some_and(Value::is_array)
}

/// État initial d'un diagramme au nom de `client`.
pub fn seed_diagram(content: &Value, client: u64) -> Vec<u8> {
    let doc = new_doc(client);
    let roots = Roots::of(&doc);
    {
        let mut txn = doc.transact_mut();
        roots.write(&mut txn, content);
    }
    encode_state(&doc)
}

/// Amène l'état du diagramme (`parts` : état puis mises à jour en attente) à `content`. Renvoie
/// la mise à jour et le nouvel état, `None` si rien ne change.
pub fn reconcile_diagram(parts: &[&[u8]], content: &Value, client: u64) -> Result<Option<(Vec<u8>, Vec<u8>)>> {
    let doc = new_doc(client);
    load_into(&doc, parts)?;
    let roots = Roots::of(&doc);
    let mut txn = doc.transact_mut();
    if !roots.write(&mut txn, content) {
        return Ok(None);
    }
    let update = txn.encode_update_v1();
    drop(txn);
    Ok(Some((update, encode_state(&doc))))
}

/// Contenu du diagramme d'après son état.
pub fn diagram_from_state(state: &[u8]) -> Result<Value> {
    let doc = Doc::new();
    load_into(&doc, &[state])?;
    let meta = doc.get_or_insert_map(META);
    let nodes = doc.get_or_insert_map(NODES);
    let edges = doc.get_or_insert_map(EDGES);
    let node_order = doc.get_or_insert_array(NODE_ORDER);
    let edge_order = doc.get_or_insert_array(EDGE_ORDER);
    let ink = doc.get_or_insert_array(INK);
    let txn = doc.transact();
    let mut content: Map<String, Value> = meta
        .iter(&txn)
        .filter_map(|(key, value)| match value {
            Out::Any(Any::String(text)) => serde_json::from_str(&text).ok().map(|v| (key.to_owned(), v)),
            _ => None,
        })
        .collect();
    content.insert(
        "nodes".into(),
        Value::Array(read_items(&nodes, &read_order(&node_order, &txn), &txn)),
    );
    content.insert(
        "edges".into(),
        Value::Array(read_items(&edges, &read_order(&edge_order, &txn), &txn)),
    );
    let strokes = read_strings(&ink, &txn)
        .iter()
        .filter_map(|text| serde_json::from_str(text).ok())
        .collect();
    content.insert("ink".into(), Value::Array(strokes));
    Ok(Value::Object(content))
}

/// Vrai si `state` est l'état d'un diagramme.
pub fn is_diagram_state(state: &[u8]) -> bool {
    let Ok(update) = Update::decode_v1(state) else {
        return false;
    };
    let doc = Doc::new();
    if doc.transact_mut().apply_update(update).is_err() {
        return false;
    }
    let txn = doc.transact();
    txn.get_map(NODES).is_some() || txn.get_map(META).is_some()
}

impl SqliteStore {
    /// Diagrammes déjà synchronisés (inchangés depuis le dernier passage) qui n'ont pas encore
    /// leur état Yjs : leur contenu est le même sur chaque appareil, donc leur amorce aussi.
    pub fn unseeded_synced_diagrams(&self) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare(
            "SELECT p.id FROM pages p JOIN sync_pages s ON s.page_id = p.id
             WHERE p.kind = 'diagram' AND s.deleted = 0 AND s.updated_at = p.updated_at
               AND NOT EXISTS (SELECT 1 FROM doc_states d WHERE d.page_id = p.id)",
        )?;
        let ids = stmt
            .query_map([], |r| r.get(0))?
            .collect::<rusqlite::Result<Vec<String>>>()?;
        Ok(ids)
    }

    /// Amorce l'état Yjs d'un diagramme depuis son contenu : vrai s'il a été créé. L'amorce ne
    /// dépend que du contenu : deux appareils au même diagramme créent la même.
    pub fn seed_diagram_state(&self, id: &str) -> Result<bool> {
        self.transaction(|s| {
            if s.doc_awaiting(id)?.is_some() {
                return Ok(false);
            }
            let page = match s.get_page(id) {
                Ok(page) => page,
                Err(CoreError::CorruptContent(_) | CoreError::PageNotFound(_)) => return Ok(false),
                Err(e) => return Err(e),
            };
            if page.kind != PageKind::Diagram
                || !crate::content::is_writable(&page.kind, page.schema)
                || !is_diagram_content(&page.content)
            {
                return Ok(false);
            }
            let state = seed_diagram(&page.content, seed_client(id, &page.content));
            s.conn.execute(
                "INSERT INTO doc_states (page_id, state, shared, dirty) VALUES (?1, ?2, ?3, 1)
                 ON CONFLICT(page_id) DO NOTHING",
                rusqlite::params![id, state, empty_update()],
            )?;
            s.resync_page(id)?;
            Ok(true)
        })
    }

    /// Reporte une écriture du diagramme dans son état, s'il en a un (et qu'il n'est pas attendu
    /// d'un autre appareil).
    pub(crate) fn reconcile_diagram_state(&self, id: &str, content: &Value) -> Result<()> {
        let state = match self.read_doc_state(id)? {
            Some(state) if !state.awaiting => state.state,
            _ => return Ok(()),
        };
        if !is_diagram_content(content) {
            return Ok(());
        }
        let pending = self.pending_updates(id)?;
        let parts: Vec<&[u8]> = std::iter::once(state.as_slice())
            .chain(pending.iter().map(Vec::as_slice))
            .collect();
        if let Some((_, state)) = reconcile_diagram(&parts, content, random_client())? {
            self.write_doc_state(id, &state)?;
        }
        Ok(())
    }

    /// Réécrit le diagramme d'après son état s'il en diffère ; vrai s'il a changé.
    /// `keep` : origine de la version qui garde alors le contenu remplacé.
    pub(crate) fn refresh_diagram(&self, id: &str, state: &[u8], keep: Option<VersionOrigin>) -> Result<bool> {
        let derived = diagram_from_state(state)?;
        let page = match self.get_page(id) {
            Ok(page) => page,
            Err(CoreError::PageNotFound(_)) => return Ok(false),
            // Contenu illisible : il part en quarantaine et l'état Yjs le remplace.
            Err(CoreError::CorruptContent(_)) => {
                self.update_page_from_doc(
                    id,
                    PagePatch {
                        content: Some(derived),
                        ..PagePatch::default()
                    },
                )?;
                return Ok(true);
            }
            Err(e) => return Err(e),
        };
        if page.kind != PageKind::Diagram
            || !crate::content::is_writable(&page.kind, page.schema)
            || derived == page.content
        {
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

    fn node(id: &str, x: i64, text: &str) -> Value {
        json!({ "id": id, "shape": "rounded", "x": x, "y": 0, "width": 160, "height": 60, "text": text })
    }

    fn edge(id: &str, source: &str, target: &str) -> Value {
        json!({ "id": id, "source": source, "target": target })
    }

    fn stroke(id: &str) -> Value {
        json!({ "id": id, "tool": "pen", "color": "currentColor", "size": 4, "points": [{ "x": 1, "y": 2, "p": 0.5 }] })
    }

    fn diagram(nodes: Vec<Value>, edges: Vec<Value>, ink: Vec<Value>) -> Value {
        json!({
            "schema": 1, "mode": "board", "nodes": nodes, "edges": edges, "ink": ink,
            "viewport": { "x": 0, "y": 0, "zoom": 1 }, "futur": { "garde": true }
        })
    }

    /// Un appareil part de `base`, écrit `next` ; renvoie sa mise à jour.
    fn edit(base: &[u8], next: &Value) -> Vec<u8> {
        reconcile_diagram(&[base], next, random_client()).unwrap().unwrap().0
    }

    #[test]
    fn round_trip_keeps_everything() {
        let d = diagram(
            vec![node("a", 0, "Un"), node("b", 200, "Deux")],
            vec![edge("e1", "a", "b")],
            vec![stroke("s1"), json!({ "id": "futur", "kind": "laser" })],
        );
        let state = seed_diagram(&d, 7);
        assert!(is_diagram_state(&state));
        assert_eq!(diagram_from_state(&state).unwrap(), d);
        // Même contenu : aucune mise à jour.
        assert!(reconcile_diagram(&[&state], &d, 9).unwrap().is_none());
        // Même amorce sur deux appareils.
        assert_eq!(seed_diagram(&d, 7), state);
        assert!(!crate::ynotebook::is_notebook_state(&state));
    }

    /// Critère de #124 : des modifications faites en même temps sur deux appareils sont fusionnées.
    #[test]
    fn concurrent_edits_are_merged() {
        let base = diagram(
            vec![node("a", 0, "Un"), node("b", 200, "Deux"), node("c", 400, "Trois")],
            vec![edge("e1", "a", "b"), edge("e2", "a", "c")],
            vec![stroke("s1")],
        );
        let state = seed_diagram(&base, 1);

        // Appareil A : déplace « a », ajoute une forme et un connecteur, dessine.
        let a = diagram(
            vec![
                node("a", 40, "Un"),
                node("b", 200, "Deux"),
                node("c", 400, "Trois"),
                node("d", 600, "Quatre"),
            ],
            vec![edge("e1", "a", "b"), edge("e2", "a", "c"), edge("e3", "c", "d")],
            vec![stroke("s1"), stroke("sa")],
        );
        // Appareil B : renomme « b », supprime « c » et son connecteur, change de vue, dessine.
        let mut b = diagram(
            vec![node("a", 0, "Un"), node("b", 200, "Deux bis")],
            vec![edge("e1", "a", "b")],
            vec![stroke("s1"), stroke("sb")],
        );
        b["viewport"] = json!({ "x": 10, "y": 0, "zoom": 2 });

        let (from_a, from_b) = (edit(&state, &a), edit(&state, &b));
        let merged = apply(&state, &[&from_a, &from_b]).unwrap();
        let other_order = apply(&state, &[&from_b, &from_a]).unwrap();
        let out = diagram_from_state(&merged).unwrap();
        assert_eq!(
            out,
            diagram_from_state(&other_order).unwrap(),
            "même résultat dans les deux ordres"
        );

        let texts: Vec<(&str, i64, &str)> = out["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| {
                (
                    n["id"].as_str().unwrap(),
                    n["x"].as_i64().unwrap(),
                    n["text"].as_str().unwrap(),
                )
            })
            .collect();
        assert_eq!(texts, [("a", 40, "Un"), ("b", 200, "Deux bis"), ("d", 600, "Quatre")]);
        let edges: Vec<&str> = out["edges"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["id"].as_str().unwrap())
            .collect();
        // « e3 » vise « c », supprimé ailleurs : il reste enregistré (l'interface ne le trace pas).
        assert_eq!(edges, ["e1", "e3"]);
        let ink: Vec<&str> = out["ink"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["id"].as_str().unwrap())
            .collect();
        assert_eq!(ink.len(), 3);
        assert!(ink.contains(&"sa") && ink.contains(&"sb"));
        assert_eq!(out["viewport"]["zoom"], 2);
        assert_eq!(out["futur"], json!({ "garde": true }));
    }

    #[test]
    fn same_node_follows_the_last_writer_and_order_is_kept() {
        let base = diagram(
            vec![node("a", 0, "Un"), node("b", 0, "Deux"), node("c", 0, "Trois")],
            vec![],
            vec![],
        );
        let state = seed_diagram(&base, 1);
        // Réordonner (carte mentale : ordre des enfants) puis écrire un texte.
        let reordered = diagram(
            vec![node("a", 0, "Un"), node("c", 0, "Trois"), node("b", 0, "Deux")],
            vec![],
            vec![],
        );
        let state = apply(&state, &[&edit(&state, &reordered)]).unwrap();
        let ids = |v: &Value| -> Vec<String> {
            v["nodes"]
                .as_array()
                .unwrap()
                .iter()
                .map(|n| n["id"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(ids(&diagram_from_state(&state).unwrap()), ["a", "c", "b"]);
        let x = diagram(
            vec![node("a", 0, "X"), node("c", 0, "Trois"), node("b", 0, "Deux")],
            vec![],
            vec![],
        );
        let y = diagram(
            vec![node("a", 0, "Y"), node("c", 0, "Trois"), node("b", 0, "Deux")],
            vec![],
            vec![],
        );
        let merged = merge(&[&state, &edit(&state, &x), &edit(&state, &y)]).unwrap();
        let text = diagram_from_state(&merged).unwrap()["nodes"][0]["text"].clone();
        assert!(text == "X" || text == "Y");
    }

    #[test]
    fn duplicate_ids_are_both_kept() {
        let d = diagram(vec![node("a", 0, "Un"), node("a", 50, "Doublon")], vec![], vec![]);
        let out = diagram_from_state(&seed_diagram(&d, 3)).unwrap();
        assert_eq!(out["nodes"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn store_follows_writes_and_remote_updates() {
        use crate::model::NewPage;
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::open(dir.path().join("notylus.db")).unwrap();
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: "Tableau".into(),
                icon: None,
                kind: PageKind::Diagram,
            })
            .unwrap()
            .id;
        let first = diagram(vec![node("a", 0, "Un")], vec![], vec![]);
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(first.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store.seed_diagram_state(&id).unwrap());
        assert!(!store.seed_diagram_state(&id).unwrap());
        let seeded = store.read_doc_state(&id).unwrap().unwrap().state;

        // Écriture locale : l'état suit.
        let local = diagram(vec![node("a", 0, "Un"), node("b", 0, "Ici")], vec![], vec![]);
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(local),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(
            store.doc_content(&id).unwrap().unwrap()["nodes"]
                .as_array()
                .unwrap()
                .len(),
            2
        );

        // Mise à jour d'un autre appareil, partie de la même amorce : fusionnée dans la page.
        let remote = edit(
            &seeded,
            &diagram(vec![node("a", 0, "Un"), node("c", 0, "Là-bas")], vec![], vec![]),
        );
        assert!(store.apply_remote_doc(&id, &remote).unwrap());
        let page = store.get_page(&id).unwrap();
        let mut texts: Vec<&str> = page.content["nodes"]
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n["text"].as_str().unwrap())
            .collect();
        // Deux insertions au même endroit : Yjs tranche l'ordre, les deux sont gardées.
        texts.sort();
        assert_eq!(texts, ["Ici", "Là-bas", "Un"]);
    }
}
