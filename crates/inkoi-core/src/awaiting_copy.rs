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
//!
//! Un tableau blanc se copie de même (#653) : sa copie est un tableau créé ici, donc tenu en Yjs
//! dès sa création, et tout ce qui est présent ici y est rangé par régions.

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
    /// La copie, page neuve juste après l'original. Pour un tableau blanc, sa page légère
    /// (enveloppe et résumé des régions), comme la vue l'ouvre.
    pub page: Page,
    /// Carnet : pages que son ordre cite et qui ne sont pas sur cet appareil ; la copie ne les
    /// porte pas. Toujours 0 pour un document ou un diagramme, et pour un carnet attendu en entier
    /// (son ordre n'est pas connu ici : la copie porte les pages de la version reçue).
    ///
    /// Toujours 0 pour un tableau blanc : rien, ici, ne cite ses régions. L'ordre d'un carnet est
    /// dans son état, qui nomme les pages à venir ; un tableau n'a pas de liste de ses régions,
    /// chacune n'existe que par son propre état. Une région dont ni la page reçue ni un journal
    /// n'a rien apporté n'est donc pas connue de cet appareil, et aucun compte honnête ne peut
    /// en être donné. La copie porte tout ce qui est présent ici.
    #[cfg_attr(test, ts(type = "number"))]
    pub missing_pages: usize,
}

impl SqliteStore {
    /// Copie modifiable de la page `id`, qui attend son journal : même parent, juste après elle,
    /// même espace, titre `title` (le sien sans lui), mêmes icône, couverture, étiquettes,
    /// apparence et description. Document, diagramme, carnet ou tableau blanc ; pour un carnet,
    /// les pages présentes ici, dans l'ordre connu ([`AwaitingCopy::missing_pages`] dit combien
    /// manquent).
    ///
    /// Tableau blanc (#653) : il attend si son enveloppe ou l'une de ses régions attend, ou s'il
    /// n'a pas d'état d'enveloppe ([`Self::whiteboard_awaiting`]). Sa copie est un tableau créé
    /// ici, tenu en Yjs dès sa création, où tout ce qui est présent ici est rangé par régions
    /// ([`Self::whiteboard_take`], le chemin de `whiteboards_write`, pas `update_page`).
    ///
    /// L'original n'est pas touché : ni son contenu, ni son état, ni son attente.
    ///
    /// Une page qui n'attend pas est refusée (`NotAwaitingJournal`) : il y a la duplication pour
    /// elle, et une copie silencieuse cacherait une erreur de l'interface. Une entrée scellée du
    /// journal n'attend jamais (elle n'a pas d'état Yjs) : elle est refusée de même, sa copie
    /// sortirait du journal, en clair.
    pub fn copy_awaiting_page(&self, id: &str, title: Option<&str>) -> Result<AwaitingCopy> {
        self.transaction(|s| {
            if !s.awaits_journal(id)? || s.journal_is_sealed_id(id)? {
                return Err(CoreError::NotAwaitingJournal(id.to_owned()));
            }
            let original = s.get_page(id)?;
            if !matches!(
                original.kind,
                PageKind::Document | PageKind::Diagram | PageKind::Notebook | PageKind::Whiteboard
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
            // Tableau blanc : ses objets par le rangement en régions, dans les états que sa
            // création vient de poser. Les autres : le chemin d'écriture habituel (index, liens,
            // tâches, pages du carnet) ; la copie n'a pas encore d'état Yjs, elle l'aura comme
            // toute page créée ici.
            let board = original.kind == PageKind::Whiteboard;
            if board {
                s.whiteboard_take(&created.id, &original.content)?;
            }
            let mut page = s.update_page(
                &created.id,
                PagePatch {
                    content: (!board).then_some(original.content),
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
            if board {
                page = s.get_page_light(&page.id)?;
            }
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

    // -----------------------------------------------------------------------------------------
    // Tableau blanc (#653)

    use crate::whiteboard::tests::{note, sample, stroke as board_stroke};
    use crate::whiteboard::WhiteboardWrite;

    /// Un tableau créé et écrit sur un autre appareil : sa page, et ses journaux par état.
    fn board_elsewhere(content: Value) -> (Page, Vec<(String, Vec<u8>)>) {
        let source = SqliteStore::open_in_memory().unwrap();
        let board = create(&source, None, PageKind::Whiteboard, "Atelier");
        write(&source, &board.id, content);
        let journals = source
            .doc_pushes()
            .unwrap()
            .into_iter()
            .map(|push| (push.page_id, push.update))
            .collect();
        (source.get_page(&board.id).unwrap(), journals)
    }

    fn items(store: &SqliteStore, id: &str) -> std::collections::BTreeMap<String, Value> {
        store.get_page(id).unwrap().content["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|item| (item["id"].as_str().unwrap().to_owned(), item.clone()))
            .collect()
    }

    /// États d'une page et de ses parties : identifiant, attente, à publier.
    fn states(store: &SqliteStore, id: &str) -> Vec<(String, Option<bool>, Vec<u8>)> {
        let mut ids: Vec<String> = store
            .doc_state_ids()
            .unwrap()
            .into_iter()
            .filter(|state| crate::ydoc::route_state(state).owner == id)
            .collect();
        ids.sort();
        ids.into_iter()
            .map(|state| {
                let bytes = store.read_doc_state(&state).unwrap().unwrap().state;
                let awaiting = store.doc_awaiting(&state).unwrap();
                (state, awaiting, bytes)
            })
            .collect()
    }

    fn try_stroke(store: &SqliteStore, id: &str, stroke: Value) -> Result<()> {
        let write = WhiteboardWrite {
            items: vec![stroke],
            ..WhiteboardWrite::default()
        };
        store.whiteboard_write(id, write).map(|_| ())
    }

    /// Le tableau reçu avant ses journaux : sa copie est un tableau neuf, tenu en Yjs dès sa
    /// création, avec tout ce qui est présent ici rangé par régions. L'original n'est pas touché ;
    /// quand ses journaux arrivent il se met à jour, et rien n'est doublé.
    #[test]
    fn a_whiteboard_awaiting_its_journal_is_copied_by_regions() {
        let (page, journals) = board_elsewhere(sample());
        let id = page.id.clone();
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = create(&store, None, PageKind::Document, "Dossier");
        store
            .import_whiteboard_received(&Page {
                parent_id: Some(parent.id.clone()),
                icon: Some("🐟".into()),
                ..page
            })
            .unwrap();
        let after = create(&store, Some(&parent.id), PageKind::Document, "Après");
        store
            .update_page_meta(
                &id,
                PageMetaPatch {
                    tags: Some(vec!["atelier".into()]),
                    appearance: Some(Some(json!({ "accent": "teal" }))),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store.awaits_journal(&id).unwrap());
        let kept = (snapshot(&store, &id), states(&store, &id));
        // L'enveloppe et la région du tracé attendent.
        assert_eq!(
            kept.1
                .iter()
                .map(|(state, awaiting, _)| (state.as_str(), *awaiting))
                .collect::<Vec<_>>(),
            [(id.as_str(), Some(true)), (format!("{id}@0,0").as_str(), Some(true))]
        );

        let copy = store.copy_awaiting_page(&id, Some("Atelier (copie)")).unwrap();

        assert_eq!(copy.missing_pages, 0);
        let copy_id = copy.page.id.clone();
        assert_ne!(copy_id, id);
        assert_eq!(copy.page.title, "Atelier (copie)");
        assert_eq!(copy.page.icon.as_deref(), Some("🐟"));
        assert_eq!(copy.page.parent_id.as_deref(), Some(parent.id.as_str()));
        assert_eq!(copy.page.kind, PageKind::Whiteboard);
        // Juste après l'original, avant la page suivante.
        let original = store.get_page(&id).unwrap();
        assert!(copy.page.position > original.position);
        assert!(copy.page.position < store.get_page(&after.id).unwrap().position);
        // La page rendue est la page légère : l'enveloppe et le résumé de ses régions.
        assert_eq!(copy.page.content["regions"].as_array().unwrap().len(), 4);
        assert_eq!(copy.page.content["items"].as_array().unwrap().len(), 2);
        // Tout ce qui est ici y est : chaque objet tel quel (clé d'empilement, champ inconnu,
        // objet d'un type inconnu), et les champs de l'enveloppe.
        assert_eq!(items(&store, &copy_id), items(&store, &id));
        assert_eq!(items(&store, &copy_id).len(), 9);
        let content = store.get_page(&copy_id).unwrap().content;
        assert_eq!(content["background"], "dots");
        assert_eq!(content["futur"], json!({ "gardé": true }));
        assert_eq!(content["schema"], 1);
        assert_eq!(store.page_meta(&copy_id).unwrap().tags, ["atelier"]);
        assert_eq!(
            store.page_meta(&copy_id).unwrap().appearance,
            Some(json!({ "accent": "teal" }))
        );
        // Rangée par régions, comme une écriture de la vue : mêmes régions que l'original, et
        // son texte se cherche.
        let regions = |board: &str| -> i64 {
            store
                .conn
                .query_row(
                    "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1",
                    [board],
                    |r| r.get(0),
                )
                .unwrap()
        };
        assert_eq!((regions(&copy_id), regions(&id)), (4, 4));
        assert_eq!(store.search("lumineuse", 5).unwrap().len(), 2);
        // Tenue en Yjs dès sa création : ses états à elle, qui n'attendent rien, à publier, et
        // qui redonnent son contenu.
        let own = states(&store, &copy_id);
        assert_eq!(
            own.iter()
                .map(|(state, awaiting, _)| (state.as_str(), *awaiting))
                .collect::<Vec<_>>(),
            [
                (copy_id.as_str(), Some(false)),
                (format!("{copy_id}@0,0").as_str(), Some(false))
            ]
        );
        assert!(!store.awaits_journal(&copy_id).unwrap());
        assert_eq!(store.doc_content(&copy_id).unwrap().unwrap(), content);
        let mut pushed: Vec<String> = store.doc_pushes().unwrap().into_iter().map(|p| p.page_id).collect();
        pushed.sort();
        assert_eq!(pushed, [copy_id.clone(), format!("{copy_id}@0,0")]);
        // L'original n'est pas touché : ni son contenu, ni ses états, ni son attente.
        assert_eq!((snapshot(&store, &id), states(&store, &id)), kept);

        // La copie s'écrit tout de suite ; l'original refuse toujours.
        try_stroke(&store, &copy_id, board_stroke("sc", 150.0, 150.0)).unwrap();
        assert!(matches!(
            try_stroke(&store, &id, board_stroke("so", 150.0, 150.0)),
            Err(CoreError::AwaitingJournal(_))
        ));
        // Les journaux de l'original arrivent : il se met à jour et se rouvre ; la copie garde ce
        // qui y a été écrit, et rien n'est doublé.
        let written = items(&store, &copy_id);
        for (state, update) in &journals {
            store.apply_remote_doc(state, update).unwrap();
        }
        assert!(!store.awaits_journal(&id).unwrap());
        assert_eq!(items(&store, &id).len(), 9);
        try_stroke(&store, &id, board_stroke("so", 150.0, 150.0)).unwrap();
        assert_eq!(items(&store, &copy_id), written);
        assert_eq!(written.len(), 10);
        assert_eq!(states(&store, &copy_id).len(), 2);
    }

    /// Une région seule attend (l'enveloppe est arrivée) : le tableau attend, il se copie.
    #[test]
    fn a_whiteboard_with_only_a_region_awaiting_is_copied() {
        let (page, journals) = board_elsewhere(sample());
        let id = page.id.clone();
        let store = SqliteStore::open_in_memory().unwrap();
        store.import_whiteboard_received(&page).unwrap();
        let (_, envelope) = journals.iter().find(|(state, _)| *state == id).unwrap();
        store.apply_remote_doc(&id, envelope).unwrap();
        assert_eq!(store.doc_awaiting(&id).unwrap(), Some(false));
        assert!(store.awaits_journal(&id).unwrap());
        let kept = (snapshot(&store, &id), states(&store, &id));
        let copy = store.copy_awaiting_page(&id, None).unwrap();
        assert_eq!(copy.page.title, "Atelier");
        assert_eq!(items(&store, &copy.page.id), items(&store, &id));
        assert!(!store.awaits_journal(&copy.page.id).unwrap());
        assert_eq!((snapshot(&store, &id), states(&store, &id)), kept);
    }

    /// Un tableau sans état d'enveloppe (archive, base d'une version d'avant) attend : sa copie
    /// est la sortie, et elle est tenue en Yjs. L'original, lui, n'est toujours pas amorcé.
    #[test]
    fn a_whiteboard_without_any_state_is_copied_and_stays_unseeded() {
        let (page, _) = board_elsewhere(sample());
        let id = page.id.clone();
        let store = SqliteStore::open_in_memory().unwrap();
        store.import_page(&page).unwrap();
        assert!(states(&store, &id).is_empty());
        assert!(store.awaits_journal(&id).unwrap());
        let copy = store.copy_awaiting_page(&id, None).unwrap();
        assert_eq!(items(&store, &copy.page.id), items(&store, &id));
        assert_eq!(states(&store, &copy.page.id).len(), 2);
        try_stroke(&store, &copy.page.id, board_stroke("sc", 150.0, 150.0)).unwrap();
        assert!(states(&store, &id).is_empty(), "l'original n'est pas amorcé");
        assert!(store.awaits_journal(&id).unwrap());
    }

    /// Ce qu'une écriture de la vue refuserait, la copie le reprend : ces objets sont déjà ici.
    #[test]
    fn a_whiteboard_copy_takes_what_the_view_could_not_write() {
        // Un post-it au-delà des bornes du plan, un objet sans identifiant, le même tracé dans
        // deux régions (laissé par une fusion), et une valeur qui n'est pas un objet.
        let far = note("loin", 2_000_000.0, 0.0, "Hors du plan");
        let mut nameless = note("x", 300.0, 300.0, "Sans nom");
        nameless.as_object_mut().unwrap().remove("id");
        let content = json!({ "schema": 1, "items": [
            far, nameless, board_stroke("s1", 100.0, 100.0), board_stroke("s1", 5000.0, 100.0), 7
        ] });
        let now = chrono::Utc::now();
        let page = Page {
            id: "reçu".into(),
            parent_id: None,
            title: "Reçu".into(),
            icon: None,
            cover: None,
            kind: PageKind::Whiteboard,
            content,
            schema: 1,
            position: 1.0,
            created_at: now,
            updated_at: now,
        };
        let store = SqliteStore::open_in_memory().unwrap();
        store.import_whiteboard_received(&page).unwrap();
        let copy = store.copy_awaiting_page("reçu", None).unwrap();
        let copied = store.get_page(&copy.page.id).unwrap().content["items"]
            .as_array()
            .cloned()
            .unwrap();
        let texts: Vec<&str> = copied.iter().filter_map(|item| item["text"].as_str()).collect();
        assert!(texts.contains(&"Hors du plan") && texts.contains(&"Sans nom"));
        assert!(copied
            .iter()
            .all(|item| item["id"].as_str().is_some_and(|id| !id.is_empty())));
        let far = copied.iter().find(|item| item["id"] == "loin").unwrap();
        assert_eq!(far["x"], json!(2_000_000.0));
        // Les deux tracés y sont, sous deux identifiants.
        let strokes: Vec<&str> = copied
            .iter()
            .filter(|item| item["type"] == "stroke")
            .filter_map(|item| item["id"].as_str())
            .collect();
        assert_eq!(strokes.len(), 2);
        assert!(strokes.contains(&"s1") && strokes.iter().any(|id| id.starts_with("s1~")));
        assert_eq!(copied.len(), 4, "la valeur qui n'est pas un objet n'est pas reprise");
        assert_eq!(
            store.doc_content(&copy.page.id).unwrap().unwrap()["items"]
                .as_array()
                .unwrap()
                .len(),
            4
        );
    }

    /// Un tableau créé ici n'attend rien : pas de copie, comme pour toute page qui n'attend pas.
    #[test]
    fn a_whiteboard_created_here_does_not_await_and_is_not_copied() {
        let store = SqliteStore::open_in_memory().unwrap();
        let board = create(&store, None, PageKind::Whiteboard, "Tableau");
        assert!(!store.awaits_journal(&board.id).unwrap());
        write(&store, &board.id, sample());
        let count = store.list_pages().unwrap().len();
        assert!(matches!(
            store.copy_awaiting_page(&board.id, None),
            Err(CoreError::NotAwaitingJournal(refused)) if refused == board.id
        ));
        assert_eq!(store.list_pages().unwrap().len(), count);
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
