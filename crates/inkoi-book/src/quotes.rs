//! Citations de bloc et blocs synchronisés (`blockRef`, #21) dans un livre (#709).
//!
//! Le bloc ne porte qu'une adresse (page et bloc cités). Avant la conversion et la recherche des
//! figures, il est remplacé par le bloc cité, lu dans sa page, avec les règles de l'export d'un
//! document (`resolveBlockRefs`, `src/features/editor/blockRefs.ts` ; cas partagés :
//! `tests/fixtures/block_ref_cases.json`). Un tableau blanc, un diagramme ou un dessin du bloc
//! cité devient ainsi une figure du livre comme une autre.
//!
//! Sans bloc à montrer, il reste un `blockRef` qui dit pourquoi (`issue`) : une figure que
//! l'interface remplace par une phrase et signale (`figures.rs`).

use std::collections::HashMap;

use inkoi_core::{CoreError, SqliteStore};
use serde_json::{json, Value};

use crate::convert::{attr_str, children, kind};

/// Page source d'une citation.
#[derive(Debug, Clone)]
pub(crate) enum Source {
    Page {
        title: String,
        content: Value,
    },
    /// Entrée d'un journal verrouillé : jamais lue, même journal ouvert.
    Locked,
    /// Page supprimée ou illisible.
    Gone,
}

/// Page telle qu'elle est en base : scellée, elle reste fermée quoi que dise sa fiche.
fn stored(title: String, content: Value) -> Source {
    if inkoi_core::journal::is_sealed(&content) {
        Source::Locked
    } else {
        Source::Page { title, content }
    }
}

/// Lit la page `id` ; une entrée de journal scellée n'est pas déchiffrée.
fn read(store: &SqliteStore, id: &str) -> Source {
    let Ok(meta) = store.page_meta(id) else {
        return Source::Gone;
    };
    let locked = meta
        .appearance
        .as_ref()
        .and_then(|a| a.pointer("/journal/locked"))
        .and_then(Value::as_bool);
    if locked == Some(true) {
        return Source::Locked;
    }
    match store.get_page_stored(id) {
        Ok(page) => stored(page.title, page.content),
        Err(CoreError::JournalLocked(_)) => Source::Locked,
        Err(_) => Source::Gone,
    }
}

/// Le bloc d'identifiant `id`, où qu'il soit dans le document.
fn find<'a>(node: &'a Value, id: &str) -> Option<&'a Value> {
    if attr_str(node, "blockId") == Some(id) {
        return Some(node);
    }
    children(node).iter().find_map(|child| find(child, id))
}

/// Copie d'un bloc cité, sans les identifiants de bloc ni les citations qu'il contiendrait (pas de
/// citation en cascade ni de boucle).
fn clean(node: &Value) -> Value {
    let mut node = node.clone();
    fn visit(node: &mut Value) {
        if let Some(attrs) = node.get_mut("attrs").and_then(Value::as_object_mut) {
            attrs.remove("blockId");
        }
        if let Some(content) = node.get_mut("content").and_then(Value::as_array_mut) {
            content.retain(|child| kind(child) != "blockRef");
            content.iter_mut().for_each(visit);
        }
    }
    visit(&mut node);
    node
}

/// Le bloc cité, prêt à être montré seul : un élément de liste devient une liste d'un élément.
fn fragment(block: &Value) -> Value {
    let node = clean(block);
    let list = match kind(block) {
        "listItem" => "bulletList",
        "taskItem" => "taskList",
        "bulletEntry" => "bulletLog",
        _ => return node,
    };
    json!({ "type": list, "content": [node] })
}

/// Remplace les citations des documents d'un livre ; chaque page source n'est lue qu'une fois.
pub(crate) struct Quotes<'a> {
    read: Box<dyn Fn(&str) -> Source + 'a>,
    /// Nom d'une page sans titre, dans la langue de l'interface.
    untitled: &'a str,
    sources: HashMap<String, Source>,
}

impl<'a> Quotes<'a> {
    pub fn new(store: &'a SqliteStore, untitled: &'a str) -> Self {
        Self {
            read: Box::new(move |id| read(store, id)),
            untitled,
            sources: HashMap::new(),
        }
    }

    /// Remplace les citations de `node`, à toute profondeur.
    pub fn resolve(&mut self, node: &mut Value) {
        let Some(content) = node.get_mut("content").and_then(Value::as_array_mut) else {
            return;
        };
        if !content.iter().any(|child| kind(child) == "blockRef") {
            content.iter_mut().for_each(|child| self.resolve(child));
            return;
        }
        for mut child in std::mem::take(content) {
            if kind(&child) == "blockRef" {
                content.extend(self.cited(&child));
            } else {
                self.resolve(&mut child);
                content.push(child);
            }
        }
    }

    /// Ce qui remplace une citation ; rien si sa page ou son bloc n'est pas encore choisi.
    fn cited(&mut self, node: &Value) -> Option<Value> {
        let (page, block) = (attr_str(node, "pageId")?, attr_str(node, "blockId")?);
        let missing =
            |issue: &str, title: &str| Some(json!({ "type": "blockRef", "attrs": { "issue": issue, "title": title } }));
        if !self.sources.contains_key(page) {
            self.sources.insert(page.to_owned(), (self.read)(page));
        }
        let (title, content) = match &self.sources[page] {
            Source::Page { title, content } => (title, content),
            Source::Locked => return missing("locked", ""),
            Source::Gone => return missing("page", ""),
        };
        let Some(found) = find(content, block) else {
            return missing("block", title);
        };
        let shown = fragment(found);
        if attr_str(node, "mode") == Some("synced") {
            return Some(shown);
        }
        let title = if title.is_empty() { self.untitled } else { title };
        Some(json!({ "type": "blockquote", "content": [
            shown,
            { "type": "paragraph", "content": [
                { "type": "text", "text": format!("— {title}"), "marks": [{ "type": "italic" }] }
            ]},
        ]}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::assemble::tests::{doc, page};
    use inkoi_core::model::{PageKind, PageMetaPatch};

    #[test]
    fn citations_follow_the_rules_shared_with_the_interface() {
        let fixture: Value = serde_json::from_str(include_str!("../tests/fixtures/block_ref_cases.json")).unwrap();
        let mut quotes = Quotes {
            read: Box::new(|id| match &fixture["sources"][id] {
                Value::Null => Source::Gone,
                Value::String(_) => Source::Locked,
                source => Source::Page {
                    title: source["title"].as_str().unwrap().into(),
                    content: source["content"].clone(),
                },
            }),
            untitled: fixture["untitled"].as_str().unwrap(),
            sources: HashMap::new(),
        };
        let cases = fixture["cases"].as_array().unwrap();
        assert!(cases.len() >= 12);
        for case in cases {
            // Dans un dépliant : une citation se remplace à toute profondeur, à sa place.
            let node = json!({ "type": "blockRef", "attrs": case["ref"] });
            let before = json!({ "type": "paragraph" });
            let mut content = json!({ "type": "doc", "content": [
                { "type": "detailsContent", "content": [before, node, before] }
            ]});
            quotes.resolve(&mut content);
            let mut expected = match case.get("issue") {
                Some(attrs) => vec![json!({ "type": "blockRef", "attrs": attrs })],
                None => case["expected"].as_array().unwrap().clone(),
            };
            expected.insert(0, before.clone());
            expected.push(before);
            assert_eq!(
                content["content"][0]["content"],
                Value::Array(expected),
                "{}",
                case["name"]
            );
        }
    }

    #[test]
    fn a_source_is_read_in_the_store_and_a_locked_journal_never() {
        let store = SqliteStore::open_in_memory().unwrap();
        let note = page(&store, PageKind::Document, None, "Note", doc("Texte"));
        assert!(matches!(read(&store, &note), Source::Page { title, .. } if title == "Note"));
        assert!(matches!(read(&store, "absente"), Source::Gone));

        let entry = page(&store, PageKind::Document, None, "Mardi", doc("Secret"));
        let journal = |locked: bool| {
            store
                .update_page_meta(
                    &entry,
                    PageMetaPatch {
                        appearance: Some(Some(json!({ "journal": { "date": "2026-12-28", "locked": locked } }))),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        journal(false);
        assert!(matches!(read(&store, &entry), Source::Page { .. }));
        journal(true);
        assert!(matches!(read(&store, &entry), Source::Locked));
        // Scellée par la clé du journal : ni ouverte ni fermée elle n'est lue.
        store.journal_enable("une phrase assez longue", "fr").unwrap();
        assert!(matches!(read(&store, &entry), Source::Locked));
        store.journal_lock().unwrap();
        assert!(matches!(read(&store, &entry), Source::Locked));
        let sealed = store.get_page_stored(&entry).unwrap();
        assert!(matches!(stored(sealed.title, sealed.content), Source::Locked));
        // À la corbeille : comme supprimée.
        store.trash_page(&note).unwrap();
        assert!(matches!(read(&store, &note), Source::Gone));
    }
}
