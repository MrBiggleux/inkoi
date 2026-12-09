//! Copie modifiable d'une page qui attend son journal Yjs (#649).
//!
//! Une page reçue d'un autre appareil avant son journal se lit et ne s'écrit pas (#646). L'attente
//! peut ne jamais finir : appareil d'origine perdu, journal jamais copié, journal illisible ici.
//! La sortie est une **page sœur neuve** avec le contenu présent sur cet appareil : nouvel
//! identifiant, états Yjs à elle, amorcés comme pour toute page créée ici. L'original continue
//! d'attendre ; si son journal arrive, il se met à jour, et la copie garde ce qui y a été écrit.
//!
//! Lever l'attente sur la page elle-même est écarté : l'amorce et le vrai journal auraient des
//! clients différents, et le texte ou les tracés seraient doublés à son arrivée. Un état Yjs ne
//! s'aligne jamais sur une page qui ne l'a pas absorbé.

use serde::Serialize;

use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageKind, PageMetaPatch, PagePatch};
use crate::store::SqliteStore;

/// Ce que donne la copie d'une page qui attend son journal.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AwaitingCopy {
    /// La copie, page neuve juste après l'original.
    pub page: Page,
    /// Carnet : pages que son ordre cite et qui ne sont pas sur cet appareil ; la copie ne les
    /// porte pas. Toujours 0 pour un document ou un diagramme, et pour un carnet attendu en entier
    /// (son ordre n'est pas connu ici : la copie porte les pages de la version reçue).
    #[cfg_attr(test, ts(type = "number"))]
    pub missing_pages: usize,
}

impl SqliteStore {
    /// Copie modifiable de la page `id`, qui attend son journal : même parent, juste après elle,
    /// même espace, titre `title` (le sien sans lui), mêmes icône, couverture, étiquettes,
    /// apparence et description. Document, diagramme ou carnet ; pour un carnet, les pages
    /// présentes ici, dans l'ordre connu ([`AwaitingCopy::missing_pages`] dit combien manquent).
    ///
    /// L'original n'est pas touché : ni son contenu, ni son état, ni son attente.
    ///
    /// Une page qui n'attend pas est refusée (`NotAwaitingJournal`) : il y a la duplication pour
    /// elle, et une copie silencieuse cacherait une erreur de l'interface. Une entrée scellée du
    /// journal n'attend jamais (elle n'a pas d'état Yjs) : elle est refusée de même, sa copie
    /// sortirait du journal, en clair. Un tableau blanc qui attend (son enveloppe ou une région)
    /// l'est aussi : la copie ne couvre que le document, le diagramme et le carnet, les trois qui
    /// ont une vue et un avis d'attente ; le tableau n'a pas encore de vue, et le copier écrirait
    /// son contenu par `update_page`, hors du rangement par régions de `whiteboards_write`.
    pub fn copy_awaiting_page(&self, id: &str, title: Option<&str>) -> Result<AwaitingCopy> {
        self.transaction(|s| {
            if !s.awaits_journal(id)? || s.journal_is_sealed_id(id)? {
                return Err(CoreError::NotAwaitingJournal(id.to_owned()));
            }
            let original = s.get_page(id)?;
            if !matches!(
                original.kind,
                PageKind::Document | PageKind::Diagram | PageKind::Notebook
            ) {
                return Err(CoreError::NotAwaitingJournal(id.to_owned()));
            }
            // Contenu d'une version plus récente (#94) : une copie le relabelliserait au schéma
            // actuel, comme une duplication.
            if !content::is_writable(&original.kind, original.schema) {
                return Err(CoreError::ReadOnlyContent(id.to_owned()));
            }
            let missing_pages = match original.kind {
                PageKind::Notebook => s.notebook_pages_absent(id, &original.content)?,
                _ => 0,
            };
            let meta = s.page_meta(id)?;
            let parent_id = original.parent_id.clone();
            let space = s.page_space(id)?;
            let created = s.create_page_in_space(
                NewPage {
                    parent_id: parent_id.clone(),
                    title: title.map_or_else(|| original.title.clone(), str::to_owned),
                    icon: original.icon.clone(),
                    kind: original.kind.clone(),
                },
                Some(&space),
            )?;
            let position = s.position_after(parent_id.as_deref(), original.position)?;
            // Le chemin d'écriture habituel : index, liens, tâches, pages du carnet ; la copie n'a
            // pas encore d'état Yjs, elle l'aura comme toute page créée ici.
            let page = s.update_page(
                &created.id,
                PagePatch {
                    content: Some(original.content),
                    cover: Some(original.cover),
                    position: Some(position),
                    ..PagePatch::default()
                },
            )?;
            s.update_page_meta(
                &page.id,
                PageMetaPatch {
                    pinned: None,
                    tags: Some(meta.tags),
                    appearance: Some(meta.appearance),
                    description: Some(meta.description),
                },
            )?;
            Ok(AwaitingCopy { page, missing_pages })
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::model::PageKind;

    fn doc(texts: &[&str]) -> Value {
        json!({ "type": "doc", "content": texts.iter().map(|t| json!({
            "type": "paragraph", "content": [{ "type": "text", "text": t }]
        })).collect::<Vec<_>>() })
    }

    fn create(store: &SqliteStore, parent: Option<&str>, kind: PageKind, title: &str) -> Page {
        store
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
                title: title.into(),
                icon: Some("🐟".into()),
                kind,
            })
            .unwrap()
    }

    fn write(store: &SqliteStore, id: &str, content: Value) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    /// Ce qu'une copie ne doit jamais toucher sur l'original.
    fn snapshot(store: &SqliteStore, id: &str) -> (Page, Option<Vec<u8>>, Option<bool>, bool) {
        let state = store.read_doc_state(id).unwrap().map(|s| s.state);
        (
            store.get_page(id).unwrap(),
            state,
            store.doc_awaiting(id).unwrap(),
            store.awaits_journal(id).unwrap(),
        )
    }

    fn stroke(id: &str) -> Value {
        json!({ "id": id, "tool": "pen", "color": "#23324d", "size": 3, "points": [{ "x": 1, "y": 1, "p": 0.5 }] })
    }

    #[test]
    fn a_document_awaiting_its_journal_is_copied_next_to_it() {
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = create(&store, None, PageKind::Document, "Dossier");
        let before = create(&store, Some(&parent.id), PageKind::Document, "Avant");
        let waiting = create(&store, Some(&parent.id), PageKind::Document, "Compte rendu");
        let after = create(&store, Some(&parent.id), PageKind::Document, "Après");
        write(
            &store,
            &waiting.id,
            json!({ "type": "doc", "content": [
                { "type": "paragraph", "content": [{ "type": "text", "text": "reçu" }] },
                { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": false },
                  "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "rappeler" }] }] }] }
            ] }),
        );
        store
            .update_page_meta(
                &waiting.id,
                PageMetaPatch {
                    tags: Some(vec!["réunion".into()]),
                    appearance: Some(Some(json!({ "font": "serif", "accent": "teal" }))),
                    description: Some(Some(crate::model::PageDescription {
                        text: "Notes de la réunion du lundi".into(),
                        hidden: true,
                    })),
                    ..Default::default()
                },
            )
            .unwrap();
        store.await_doc_state(&waiting.id).unwrap();
        let kept = snapshot(&store, &waiting.id);

        let copy = store
            .copy_awaiting_page(&waiting.id, Some("Compte rendu (copie)"))
            .unwrap();

        assert_eq!(copy.missing_pages, 0);
        let page = &copy.page;
        assert_ne!(page.id, waiting.id);
        assert_eq!(page.title, "Compte rendu (copie)");
        assert_eq!(page.icon.as_deref(), Some("🐟"));
        assert_eq!(page.parent_id.as_deref(), Some(parent.id.as_str()));
        assert_eq!(page.content, kept.0.content);
        // Juste après l'original, avant sa sœur suivante.
        let siblings: Vec<String> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.as_deref() == Some(parent.id.as_str()))
            .map(|p| p.id)
            .collect();
        assert_eq!(siblings, vec![before.id, waiting.id.clone(), page.id.clone(), after.id]);
        // Étiquettes, apparence et description reprises, comme une version restaurée en copie.
        let (meta, kept_meta) = (
            store.page_meta(&page.id).unwrap(),
            store.page_meta(&waiting.id).unwrap(),
        );
        assert_eq!(meta.tags, vec!["réunion".to_owned()]);
        assert_eq!(meta.appearance, Some(json!({ "font": "serif", "accent": "teal" })));
        assert_eq!(meta.appearance, kept_meta.appearance);
        assert_eq!(meta.description, kept_meta.description);
        assert_eq!(
            meta.description.as_ref().map(|d| (d.text.as_str(), d.hidden)),
            Some(("Notes de la réunion du lundi", true))
        );
        // Index à jour pour la copie : la recherche la trouve, comme l'original.
        let hits: Vec<String> = store
            .search("rappeler", 10)
            .unwrap()
            .into_iter()
            .map(|h| h.page_id)
            .collect();
        assert!(hits.contains(&page.id) && hits.contains(&waiting.id), "{hits:?}");
        // L'original attend toujours, intact.
        assert_eq!(snapshot(&store, &waiting.id), kept);
        // La copie n'attend rien et s'écrit.
        assert!(!store.awaits_journal(&page.id).unwrap());
        write(&store, &page.id, doc(&["écrit ici"]));
        assert!(matches!(
            store.update_page(
                &waiting.id,
                PagePatch {
                    content: Some(doc(&["refusé"])),
                    ..Default::default()
                }
            ),
            Err(CoreError::AwaitingJournal(_))
        ));
    }

    #[test]
    fn the_copy_goes_to_the_space_of_the_original_with_its_cover() {
        let store = SqliteStore::open_in_memory().unwrap();
        let space = store
            .create_space(crate::spaces::NewSpace {
                name: "Travail".into(),
                icon: None,
                color: None,
            })
            .unwrap();
        let waiting = store
            .create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "Reçue".into(),
                    icon: None,
                    kind: PageKind::Document,
                },
                Some(&space.id),
            )
            .unwrap();
        let cover = json!({ "kind": "gradient", "value": "dawn" });
        store
            .update_page(
                &waiting.id,
                PagePatch {
                    content: Some(doc(&["a"])),
                    cover: Some(Some(cover.clone())),
                    ..Default::default()
                },
            )
            .unwrap();
        store.await_doc_state(&waiting.id).unwrap();
        let copy = store.copy_awaiting_page(&waiting.id, None).unwrap().page;
        assert_eq!(store.page_space(&copy.id).unwrap(), space.id);
        assert_eq!(copy.cover, Some(cover));
    }

    #[test]
    fn a_page_of_a_newer_version_is_not_copied() {
        let store = SqliteStore::open_in_memory().unwrap();
        let waiting = create(&store, None, PageKind::Document, "Plus récente");
        write(&store, &waiting.id, doc(&["a"]));
        store
            .conn
            .execute("UPDATE pages SET content_schema = 999 WHERE id = ?1", [&waiting.id])
            .unwrap();
        store.await_doc_state(&waiting.id).unwrap();
        let count = store.list_pages().unwrap().len();
        assert!(matches!(
            store.copy_awaiting_page(&waiting.id, None),
            Err(CoreError::ReadOnlyContent(_))
        ));
        assert_eq!(store.list_pages().unwrap().len(), count);
    }

    #[test]
    fn a_notebook_without_states_misses_no_page() {
        let store = SqliteStore::open_in_memory().unwrap();
        let notebook = create(&store, None, PageKind::Notebook, "Carnet");
        write(
            &store,
            &notebook.id,
            json!({ "pages": [{ "id": "p1", "strokes": [] }] }),
        );
        let page = store.get_page(&notebook.id).unwrap();
        assert_eq!(store.notebook_pages_absent(&notebook.id, &page.content).unwrap(), 0);
    }

    #[test]
    fn a_page_without_title_keeps_its_own() {
        let store = SqliteStore::open_in_memory().unwrap();
        let waiting = create(&store, None, PageKind::Document, "Notes");
        write(&store, &waiting.id, doc(&["a"]));
        store.await_doc_state(&waiting.id).unwrap();
        let copy = store.copy_awaiting_page(&waiting.id, None).unwrap();
        assert_eq!(copy.page.title, "Notes");
        // À la racine aussi, juste après l'original.
        assert!(copy.page.position > waiting.position);
    }

    #[test]
    fn a_diagram_awaiting_its_journal_is_copied() {
        let store = SqliteStore::open_in_memory().unwrap();
        let waiting = create(&store, None, PageKind::Diagram, "Schéma");
        let content = json!({
            "nodes": [{ "id": "n1", "type": "rect", "position": { "x": 0, "y": 0 }, "data": { "label": "A" } }],
            "edges": []
        });
        write(&store, &waiting.id, content);
        store.await_doc_state(&waiting.id).unwrap();
        let kept = snapshot(&store, &waiting.id);

        let copy = store.copy_awaiting_page(&waiting.id, Some("Schéma (copie)")).unwrap();

        assert_eq!(copy.page.kind, PageKind::Diagram);
        assert_eq!(copy.page.content["nodes"], kept.0.content["nodes"]);
        assert_eq!(copy.missing_pages, 0);
        assert_eq!(snapshot(&store, &waiting.id), kept);
    }

    #[test]
    fn a_notebook_whose_page_awaits_is_copied_with_the_pages_present_here() {
        let store = SqliteStore::open_in_memory().unwrap();
        let notebook = create(&store, None, PageKind::Notebook, "Carnet");
        write(
            &store,
            &notebook.id,
            json!({ "pages": [
                { "id": "p1", "paper": "lined", "strokes": [stroke("a")] },
                { "id": "p2", "paper": "lined", "strokes": [stroke("b")] },
                { "id": "p3", "paper": "grid", "strokes": [] }
            ] }),
        );
        assert!(store.seed_notebook_states(&notebook.id).unwrap());
        // La page p2 attend son journal : son état n'est pas arrivé, et il n'y en a pas de copie
        // ici (page ajoutée ailleurs, `nbOrder` la cite déjà).
        store
            .conn
            .execute(
                "DELETE FROM doc_states WHERE page_id = ?1",
                [crate::ynotebook::page_doc_id(&notebook.id, "p2")],
            )
            .unwrap();
        store
            .conn
            .execute(
                "DELETE FROM notebook_pages WHERE notebook_id = ?1 AND id = 'p2'",
                [&notebook.id],
            )
            .unwrap();
        assert!(store.awaits_journal(&notebook.id).unwrap());
        let kept = snapshot(&store, &notebook.id);
        let ids = |page: &Page| -> Vec<String> {
            page.content["pages"]
                .as_array()
                .unwrap()
                .iter()
                .map(|p| p["id"].as_str().unwrap().to_owned())
                .collect()
        };
        assert_eq!(ids(&kept.0), vec!["p1", "p3"]);

        let copy = store.copy_awaiting_page(&notebook.id, Some("Carnet (copie)")).unwrap();

        assert_eq!(copy.missing_pages, 1);
        let full = store.get_page(&copy.page.id).unwrap();
        assert_eq!(ids(&full), vec!["p1", "p3"]);
        assert_eq!(full.content["pages"][0]["strokes"], json!([stroke("a")]));
        assert_eq!(snapshot(&store, &notebook.id), kept);
        // La copie s'écrit, l'original non.
        assert!(!store.awaits_journal(&copy.page.id).unwrap());
        let mut more = full.content.clone();
        more["pages"][1]["strokes"] = json!([stroke("c")]);
        write(&store, &copy.page.id, more);
        assert!(matches!(
            store.update_page(
                &notebook.id,
                PagePatch {
                    content: Some(json!({ "pages": [{ "id": "p2", "paper": "lined", "strokes": [] }] })),
                    ..Default::default()
                }
            ),
            Err(CoreError::AwaitingJournal(_))
        ));
    }

    #[test]
    fn a_notebook_awaiting_as_a_whole_is_copied_without_missing_pages() {
        let store = SqliteStore::open_in_memory().unwrap();
        let notebook = create(&store, None, PageKind::Notebook, "Carnet reçu");
        write(
            &store,
            &notebook.id,
            json!({ "pages": [{ "id": "p1", "paper": "lined", "strokes": [stroke("a")] }] }),
        );
        store.await_doc_state(&notebook.id).unwrap();
        let kept = snapshot(&store, &notebook.id);
        let copy = store.copy_awaiting_page(&notebook.id, None).unwrap();
        assert_eq!(copy.missing_pages, 0);
        assert_eq!(
            store.get_page(&copy.page.id).unwrap().content["pages"][0]["strokes"],
            json!([stroke("a")])
        );
        assert_eq!(snapshot(&store, &notebook.id), kept);
    }

    #[test]
    fn a_page_that_does_not_await_is_refused() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = create(&store, None, PageKind::Document, "Ordinaire");
        write(&store, &page.id, doc(&["a"]));
        let count = store.list_pages().unwrap().len();
        assert!(matches!(
            store.copy_awaiting_page(&page.id, None),
            Err(CoreError::NotAwaitingJournal(_))
        ));
        // Une page dont l'état est là (ouverte une fois) non plus.
        store.doc_state(&page.id).unwrap();
        assert!(matches!(
            store.copy_awaiting_page(&page.id, None),
            Err(CoreError::NotAwaitingJournal(_))
        ));
        assert_eq!(store.list_pages().unwrap().len(), count);
    }

    #[test]
    fn a_whiteboard_awaiting_its_journal_is_not_copied() {
        let store = SqliteStore::open_in_memory().unwrap();
        let count = store.list_pages().unwrap().len();
        // L'enveloppe attend.
        let board = create(&store, None, PageKind::Whiteboard, "Tableau");
        store.await_doc_state(&board.id).unwrap();
        // Une région seulement attend.
        let other = create(&store, None, PageKind::Whiteboard, "Autre tableau");
        store.await_doc_state(&format!("{}@0,0", other.id)).unwrap();
        for id in [&board.id, &other.id] {
            assert!(store.awaits_journal(id).unwrap());
            let before = store.get_page(id).unwrap();
            assert!(matches!(
                store.copy_awaiting_page(id, None),
                Err(CoreError::NotAwaitingJournal(refused)) if &refused == id
            ));
            assert_eq!(store.get_page(id).unwrap(), before);
            assert!(store.awaits_journal(id).unwrap());
        }
        assert_eq!(store.list_pages().unwrap().len(), count + 2);
    }

    #[test]
    fn a_sealed_journal_entry_is_never_copied_out_of_the_journal() {
        let store = SqliteStore::open_in_memory().unwrap();
        let entry = create(&store, None, PageKind::Document, "Entrée");
        write(&store, &entry.id, doc(&["secret"]));
        store
            .update_page_meta(
                &entry.id,
                PageMetaPatch {
                    appearance: Some(Some(json!({ "journal": { "date": "2026-11-30" } }))),
                    ..Default::default()
                },
            )
            .unwrap();
        store.journal_enable("une phrase longue et secrète", "fr").unwrap();
        assert!(store.journal_is_sealed_id(&entry.id).unwrap());
        // Une ligne d'attente restée d'avant (aucun chemin ne la crée pour une entrée scellée).
        store.await_doc_state(&entry.id).unwrap();
        assert!(store.awaits_journal(&entry.id).unwrap());
        let count = store.list_pages().unwrap().len();
        assert!(matches!(
            store.copy_awaiting_page(&entry.id, None),
            Err(CoreError::NotAwaitingJournal(_))
        ));
        assert_eq!(store.list_pages().unwrap().len(), count);
    }
}
