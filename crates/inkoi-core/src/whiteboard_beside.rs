//! Tableau blanc créé à côté d'une page, avec son contenu, en une transaction (ADR 0023 §5, lot
//! W1.6) : la copie que « Convertir en tableau blanc » tire d'un diagramme en mode `board`.
//!
//! La conversion elle-même n'est pas ici : le contenu d'un diagramme appartient à l'interface
//! (`content.rs`, « contenu opaque »), qui le traduit en objets de tableau
//! (`src/features/whiteboard/fromDiagram.ts`). Le cœur fait ce qui lui revient (ADR 0006) : créer
//! la page à sa place, ranger chaque objet dans sa région, écrire les clés d'empilement, tenir les
//! états Yjs et le texte cherché. Tout, ou rien : un refus ne laisse ni page vide ni tableau à
//! moitié rempli.
//!
//! Le tableau est **créé ici** (ADR 0023 §4, amendement du 9 décembre 2026) : tenu en Yjs dès sa
//! création, il s'écrit aussitôt et n'attend aucun journal. Ses objets passent par le chemin de
//! `whiteboards_write`, comme pour la copie modifiable d'un tableau qui attend
//! ([`SqliteStore::copy_awaiting_page`]), pas par `update_page`.

use serde::Deserialize;
use serde_json::Value;

use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{NewPage, Page, PageKind, PagePatch};
use crate::store::SqliteStore;
use crate::whiteboard::WhiteboardWrite;

/// Le tableau à créer : son titre, son icône, sa couverture et son contenu entier.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct NewWhiteboard {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    #[cfg_attr(test, ts(optional = nullable))]
    pub icon: Option<String>,
    /// Couverture de la page, telle que `pages_update` la reçoit ; absente ou `null` : aucune.
    #[serde(default)]
    #[cfg_attr(test, ts(optional, type = "unknown"))]
    pub cover: Option<Value>,
    /// Le tableau, dans sa forme d'échange (`docs/formats/whiteboard.md`) : `items` du fond vers
    /// le devant ; le cœur écrit les clés `z` dans cet ordre.
    #[cfg_attr(test, ts(type = "unknown"))]
    pub content: Value,
}

impl SqliteStore {
    /// Crée un tableau blanc juste après la page `beside` (même parent, même espace) et y range
    /// tout `new.content`. Rend sa page légère, comme la vue l'ouvre.
    ///
    /// - **Empilement** : l'ordre de `items` est l'ordre à l'écran, du fond vers le devant. Le
    ///   cœur écrit toutes les clés `z` (ADR 0006), chacune devant la précédente ; une clé qu'un
    ///   objet porterait déjà est remplacée, pour que la liste seule décide.
    /// - **Bornes du plan** : un objet au-delà est rangé où il est, sans refus. Ce n'est pas un
    ///   geste de la vue qui l'y pose : il y était déjà dans la page d'origine, et le refuser
    ///   ferait perdre la copie entière. Le déplacer plus loin, ensuite, reste refusé.
    /// - **Refusé** (`InvalidContent`), sans rien créer : un contenu qui n'a pas la forme d'un
    ///   tableau, un objet sans identifiant ou nommé deux fois (les bouts d'un connecteur ne
    ///   sauraient pas lequel suivre), le résumé d'une page légère (`regions`). Un schéma que
    ///   cette version ne sait pas écrire : `ReadOnlyContent`. `beside` inconnue ou à la
    ///   corbeille : `PageNotFound`.
    ///
    /// La page `beside` n'est pas touchée : ni son contenu, ni sa date, ni son état.
    pub fn create_whiteboard_beside(&self, beside: &str, new: NewWhiteboard) -> Result<Page> {
        self.transaction(|s| {
            let neighbour = s.page_summary(beside)?;
            let invalid = |reason: String| CoreError::InvalidContent {
                page: beside.to_owned(),
                reason,
            };
            let Value::Object(mut fields) = new.content else {
                return Err(invalid("objet attendu".into()));
            };
            let content = Value::Object(fields.clone());
            content::validate_shape(&PageKind::Whiteboard, &content).map_err(|e| invalid(e.0))?;
            if fields.contains_key(crate::whiteboard::LIGHT_KEY) {
                return Err(invalid("un tableau entier est attendu, pas une page légère".into()));
            }
            // Schéma annoncé par le contenu : celui d'une version plus récente n'est pas écrit
            // sous le nom du schéma d'ici.
            let schema = fields.get("schema").and_then(Value::as_u64);
            if schema.is_some_and(|schema| {
                u16::try_from(schema).map_or(true, |schema| !content::is_writable(&PageKind::Whiteboard, schema))
            }) {
                return Err(CoreError::ReadOnlyContent(beside.to_owned()));
            }
            let mut items = match fields.remove("items") {
                Some(Value::Array(items)) => items,
                _ => Vec::new(),
            };
            // L'ordre de la liste décide de l'empilement : aucune clé reçue ne le contredit.
            for item in &mut items {
                if let Some(item) = item.as_object_mut() {
                    item.remove("z");
                }
            }
            let created = s.create_page_in_space(
                NewPage {
                    parent_id: neighbour.parent_id.clone(),
                    title: new.title,
                    icon: new.icon,
                    kind: PageKind::Whiteboard,
                },
                Some(&neighbour.space_id),
            )?;
            // Les objets, dans l'ordre de la liste, par le chemin d'une écriture de la vue : un
            // identifiant absent ou répété y est refusé, et toute la création avec lui.
            s.whiteboard_fill(
                &created.id,
                WhiteboardWrite {
                    items,
                    ..WhiteboardWrite::default()
                },
                &fields,
            )?;
            let position = s.position_after(neighbour.parent_id.as_deref(), neighbour.position)?;
            s.update_page_fields(
                &created.id,
                PagePatch {
                    position: Some(position),
                    cover: new.cover.filter(|cover| !cover.is_null()).map(Some),
                    ..PagePatch::default()
                },
            )?;
            s.get_page_light(&created.id)
        })
    }
}

#[cfg(test)]
mod tests {
    use serde_json::{json, Value};

    use super::*;
    use crate::model::PageSummary;
    use crate::whiteboard::{RegionKey, PLANE_LIMIT};

    fn create(store: &SqliteStore, parent: Option<&str>, kind: PageKind, title: &str) -> Page {
        store
            .create_page(NewPage {
                parent_id: parent.map(str::to_owned),
                title: title.into(),
                icon: Some("🖍️".into()),
                kind,
            })
            .unwrap()
    }

    fn board_diagram() -> Value {
        json!({ "schema": 1, "mode": "board", "nodes": [
            { "id": "n1", "shape": "note", "x": 0, "y": 0, "width": 160, "height": 120, "text": "Idée" }
        ], "edges": [], "ink": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } })
    }

    fn note(id: &str, x: f64, text: &str) -> Value {
        json!({ "id": id, "type": "note", "x": x, "y": 0, "width": 160, "height": 120, "rotate": 0,
                "hue": "yellow", "text": text, "fontSize": 14, "bold": false })
    }

    fn stroke(id: &str, x: f64) -> Value {
        json!({ "id": id, "type": "stroke", "tool": "pen", "color": "currentColor", "size": 4,
                "points": [{ "x": x, "y": 10, "p": 0.5 }, { "x": x + 40.0, "y": 30, "p": 0.5 }] })
    }

    /// Un tableau converti : un connecteur, un cadre, deux post-its dont un dans une autre
    /// région, un tracé et un objet inconnu, dans l'ordre d'empilement, sans clé `z`.
    fn converted() -> Value {
        json!({ "schema": 1, "background": "dots", "items": [
            { "id": "lien", "type": "connector",
              "from": { "item": "n1", "point": { "x": 160, "y": 60 } },
              "to": { "item": "n2", "point": { "x": 3000, "y": 60 } },
              "path": "step", "arrow": "end", "dashed": false, "hue": null, "label": "ensuite" },
            { "id": "cadre", "type": "frame", "x": -40, "y": -40, "width": 400, "height": 300,
              "title": "Atelier", "hue": null },
            note("n1", 0.0, "Première idée"),
            note("n2", 3000.0, "Seconde idée"),
            stroke("s1", 20.0),
            { "id": "ink~1", "type": "diagramInk", "entry": { "futur": true } },
        ] })
    }

    fn new(content: Value) -> NewWhiteboard {
        NewWhiteboard {
            title: "Rétro (tableau blanc)".into(),
            icon: Some("🖍️".into()),
            cover: None,
            content,
        }
    }

    /// Tout ce que la création ne doit pas toucher de la page d'à côté.
    fn snapshot(store: &SqliteStore, id: &str) -> (Page, Option<Vec<u8>>, PageSummary) {
        (
            store.get_page(id).unwrap(),
            store.read_doc_state(id).unwrap().map(|s| s.state),
            store.page_summary(id).unwrap(),
        )
    }

    fn doc_states(store: &SqliteStore) -> i64 {
        store
            .conn
            .query_row("SELECT COUNT(*) FROM doc_states", [], |r| r.get(0))
            .unwrap()
    }

    fn pages(store: &SqliteStore) -> usize {
        store.list_pages().unwrap().len()
    }

    fn by_id<'a>(items: &'a [Value], id: &str) -> &'a Value {
        items.iter().find(|item| item["id"] == id).unwrap()
    }

    fn items(store: &SqliteStore, id: &str) -> Vec<Value> {
        store.get_page(id).unwrap().content["items"].as_array().unwrap().clone()
    }

    #[test]
    fn the_board_is_created_right_after_its_neighbour_with_everything_stored() {
        let store = SqliteStore::open_in_memory().unwrap();
        let parent = create(&store, None, PageKind::Folder, "Dossier");
        let before = create(&store, Some(&parent.id), PageKind::Document, "Avant");
        let diagram = create(&store, Some(&parent.id), PageKind::Diagram, "Rétro");
        let after = create(&store, Some(&parent.id), PageKind::Document, "Après");
        store
            .update_page(
                &diagram.id,
                PagePatch {
                    content: Some(board_diagram()),
                    ..Default::default()
                },
            )
            .unwrap();
        let original = snapshot(&store, &diagram.id);

        let cover = json!({ "type": "gradient", "value": "aurore" });
        let page = store
            .create_whiteboard_beside(
                &diagram.id,
                NewWhiteboard {
                    cover: Some(cover.clone()),
                    ..new(converted())
                },
            )
            .unwrap();

        assert_eq!(page.kind, PageKind::Whiteboard);
        assert_eq!(page.title, "Rétro (tableau blanc)");
        assert_eq!(page.icon.as_deref(), Some("🖍️"));
        assert_eq!(page.cover, Some(cover));
        assert_eq!(page.parent_id.as_deref(), Some(parent.id.as_str()));
        assert_eq!(
            store.page_space(&page.id).unwrap(),
            store.page_space(&diagram.id).unwrap()
        );
        // Juste après le diagramme, avant la page qui le suivait.
        let order: Vec<String> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.as_deref() == Some(parent.id.as_str()))
            .map(|p| p.id)
            .collect();
        assert_eq!(order, [before.id, diagram.id.clone(), page.id.clone(), after.id]);
        // L'original : ni son contenu, ni sa date, ni son état.
        assert_eq!(snapshot(&store, &diagram.id), original);

        // Page légère rendue : l'enveloppe (cadre et connecteur) et le résumé des régions.
        let light = page.content["items"].as_array().unwrap();
        assert_eq!(light.len(), 2);
        assert_eq!(page.content["background"], "dots");
        assert_eq!(page.content["regions"].as_array().unwrap().len(), 2);
        // Tout est rangé, tel quel, objet inconnu compris.
        let all = items(&store, &page.id);
        assert_eq!(all.len(), 6);
        for mut expected in converted()["items"].as_array().unwrap().clone() {
            let stored = by_id(&all, expected["id"].as_str().unwrap());
            expected["z"] = stored["z"].clone();
            assert_eq!(stored, &expected);
        }
        let regions = store
            .whiteboard_regions(&page.id, &[RegionKey { rx: 1, ry: 0 }])
            .unwrap();
        assert_eq!(regions[0].items.len(), 1);
        assert_eq!(regions[0].items[0]["id"], "n2");
    }

    #[test]
    fn a_board_beside_a_root_page_is_at_the_root_of_the_same_space() {
        let store = SqliteStore::open_in_memory().unwrap();
        let space = store
            .create_space(crate::spaces::NewSpace {
                name: "Travail".into(),
                icon: None,
                color: None,
            })
            .unwrap();
        let diagram = store
            .create_page_in_space(
                NewPage {
                    parent_id: None,
                    title: "Rétro".into(),
                    icon: None,
                    kind: PageKind::Diagram,
                },
                Some(&space.id),
            )
            .unwrap();
        assert_ne!(store.default_space().unwrap(), space.id);
        let page = store
            .create_whiteboard_beside(
                &diagram.id,
                NewWhiteboard {
                    icon: None,
                    ..new(converted())
                },
            )
            .unwrap();
        assert_eq!(page.parent_id, None);
        assert_eq!(page.icon, None);
        assert_eq!(page.cover, None);
        assert_eq!(store.page_space(&page.id).unwrap(), space.id);
    }

    #[test]
    fn the_order_of_the_list_is_the_stacking_order() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let page = store.create_whiteboard_beside(&diagram.id, new(converted())).unwrap();
        let mut all = items(&store, &page.id);
        all.sort_by(|a, b| a["z"].as_str().unwrap().cmp(b["z"].as_str().unwrap()));
        let ids: Vec<&str> = all.iter().map(|item| item["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["lien", "cadre", "n1", "n2", "s1", "ink~1"]);
        // Des clés que le cœur sait prolonger : un objet posé ensuite va devant tout.
        let written = store
            .whiteboard_write(
                &page.id,
                WhiteboardWrite {
                    items: vec![note("n3", 400.0, "Après")],
                    ..Default::default()
                },
            )
            .unwrap();
        let last = all.last().unwrap()["z"].as_str().unwrap();
        assert!(written.items[0].z.as_str() > last);
        assert!(all
            .iter()
            .all(|item| crate::whiteboard::zkey::is_valid(item["z"].as_str().unwrap())));
    }

    #[test]
    fn a_key_already_carried_does_not_overrule_the_list() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let mut first = note("n1", 0.0, "A");
        // Deux clés valides, à rebours de la liste : gardées, elles mettraient `n1` devant tout.
        first["z"] = json!("a5");
        let mut last = note("n3", 400.0, "C");
        last["z"] = json!("a1");
        assert!(crate::whiteboard::zkey::is_valid("a5") && crate::whiteboard::zkey::is_valid("a1"));
        let content = json!({ "schema": 1, "items": [first, note("n2", 200.0, "B"), last] });
        let page = store.create_whiteboard_beside(&diagram.id, new(content)).unwrap();
        let all = items(&store, &page.id);
        let z = |id: &str| by_id(&all, id)["z"].as_str().unwrap().to_owned();
        assert!(
            z("n1") < z("n2") && z("n2") < z("n3"),
            "{} {} {}",
            z("n1"),
            z("n2"),
            z("n3")
        );
    }

    #[test]
    fn the_board_is_held_here_and_writable_at_once() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let page = store.create_whiteboard_beside(&diagram.id, new(converted())).unwrap();
        // Créé ici : un état d'enveloppe, tenu, et rien n'attend (ADR 0023 §4).
        assert_eq!(store.doc_awaiting(&page.id).unwrap(), Some(false));
        assert!(!store.awaits_journal(&page.id).unwrap());
        assert!(!store.whiteboard_awaiting(&page.id).unwrap());
        assert!(store.read_doc_state(&page.id).unwrap().is_some());
        // L'état de la région qui porte le tracé existe aussi.
        assert!(store.read_doc_state(&format!("{}@0,0", page.id)).unwrap().is_some());
        // La vue y écrit tout de suite : un objet changé, un tracé ajouté.
        let written = store
            .whiteboard_write(
                &page.id,
                WhiteboardWrite {
                    items: vec![note("n1", 16.0, "Première idée, déplacée"), stroke("s2", 300.0)],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(written.items.len(), 2);
        let all = items(&store, &page.id);
        assert_eq!(by_id(&all, "n1")["text"], "Première idée, déplacée");
        assert_eq!(all.len(), 7);
    }

    #[test]
    fn its_text_is_searchable() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let page = store.create_whiteboard_beside(&diagram.id, new(converted())).unwrap();
        for query in ["Première", "Seconde", "Atelier", "ensuite"] {
            let hits = store.search(query, 10).unwrap();
            assert!(hits.iter().any(|hit| hit.page_id == page.id), "{query}");
        }
    }

    #[test]
    fn an_object_beyond_the_plane_is_stored_where_it_is_and_cannot_go_further() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let far = PLANE_LIMIT + 500.0;
        let content = json!({ "schema": 1, "items": [note("loin", far, "Très loin"), stroke("s", -far - 100.0)] });
        let page = store.create_whiteboard_beside(&diagram.id, new(content)).unwrap();
        let all = items(&store, &page.id);
        assert_eq!(by_id(&all, "loin")["x"], json!(far));
        assert_eq!(by_id(&all, "s")["points"][0]["x"], json!(-far - 100.0));
        // Changer son texte sans le déplacer : permis. Le pousser plus loin : refusé.
        store
            .whiteboard_write(
                &page.id,
                WhiteboardWrite {
                    items: vec![note("loin", far, "Toujours loin")],
                    ..Default::default()
                },
            )
            .unwrap();
        let moved = store.whiteboard_write(
            &page.id,
            WhiteboardWrite {
                items: vec![note("loin", far + 10.0, "Plus loin")],
                ..Default::default()
            },
        );
        assert!(matches!(moved, Err(CoreError::WhiteboardOutOfBounds(_))));
    }

    #[test]
    fn a_refusal_leaves_no_page_behind() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let count = pages(&store);
        let states = doc_states(&store);
        let refused = |content: Value| store.create_whiteboard_beside(&diagram.id, new(content));

        // Nommé deux fois, le second après des objets déjà rangés : tout est annulé.
        let twice = json!({ "schema": 1, "items": [note("a", 0.0, "A"), stroke("s", 0.0), note("a", 300.0, "B")] });
        assert!(matches!(refused(twice), Err(CoreError::InvalidContent { .. })));
        let nameless = json!({ "schema": 1, "items": [note("a", 0.0, "A"), { "type": "note", "x": 0 }] });
        assert!(matches!(refused(nameless), Err(CoreError::InvalidContent { .. })));
        let empty_name = json!({ "schema": 1, "items": [{ "id": "", "type": "note" }] });
        assert!(matches!(refused(empty_name), Err(CoreError::InvalidContent { .. })));
        let not_an_object = json!({ "schema": 1, "items": [note("a", 0.0, "A"), 7] });
        assert!(matches!(refused(not_an_object), Err(CoreError::InvalidContent { .. })));
        for shape in [json!(null), json!([]), json!("tableau"), json!({ "items": "aucun" })] {
            assert!(matches!(refused(shape), Err(CoreError::InvalidContent { .. })));
        }
        let light = json!({ "schema": 1, "items": [], "regions": [] });
        assert!(matches!(refused(light), Err(CoreError::InvalidContent { .. })));
        let newer = json!({ "schema": 2, "items": [note("a", 0.0, "A")] });
        assert!(matches!(refused(newer), Err(CoreError::ReadOnlyContent(_))));

        assert_eq!(pages(&store), count);
        assert_eq!(doc_states(&store), states);
        assert!(store.search("A", 10).unwrap().is_empty());
        assert!(store.trash_list().unwrap().is_empty());
    }

    #[test]
    fn a_missing_or_trashed_neighbour_is_refused() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let missing = store.create_whiteboard_beside("absente", new(converted()));
        assert!(matches!(missing, Err(CoreError::PageNotFound(_))));
        store.trash_page(&diagram.id).unwrap();
        let count = pages(&store);
        let trashed = store.create_whiteboard_beside(&diagram.id, new(converted()));
        assert!(matches!(trashed, Err(CoreError::PageNotFound(_))));
        assert_eq!(pages(&store), count);
    }

    #[test]
    fn two_boards_in_a_row_are_two_pages_each_after_the_neighbour() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let last = create(&store, None, PageKind::Document, "Après");
        let first = store.create_whiteboard_beside(&diagram.id, new(converted())).unwrap();
        let second = store
            .create_whiteboard_beside(
                &diagram.id,
                NewWhiteboard {
                    title: "Rétro (tableau blanc) 2".into(),
                    ..new(converted())
                },
            )
            .unwrap();
        assert_ne!(first.id, second.id);
        let order: Vec<String> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.is_none())
            .map(|p| p.id)
            .collect();
        // La plus récente est la plus proche du diagramme.
        assert_eq!(
            order,
            [diagram.id.clone(), second.id.clone(), first.id.clone(), last.id]
        );
        // Deux tableaux distincts : écrire dans l'un ne change pas l'autre.
        store
            .whiteboard_write(
                &first.id,
                WhiteboardWrite {
                    removed: vec!["n1".into()],
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(items(&store, &first.id).len(), 5);
        assert_eq!(items(&store, &second.id).len(), 6);
    }

    /// Le chemin court du remplissage (`Drafts::blank`) ne vaut que pour un tableau sans objet :
    /// rempli une seconde fois, un objet déjà rangé est remplacé, pas doublé.
    #[test]
    fn filling_a_board_that_already_has_objects_replaces_them() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Rétro");
        let page = store.create_whiteboard_beside(&diagram.id, new(converted())).unwrap();
        let fields = serde_json::Map::new();
        for moved in [note("n2", 3100.0, "Seconde idée, déplacée"), stroke("s1", 5000.0)] {
            store
                .whiteboard_fill(
                    &page.id,
                    WhiteboardWrite {
                        items: vec![moved],
                        ..Default::default()
                    },
                    &fields,
                )
                .unwrap();
        }
        let all = items(&store, &page.id);
        assert_eq!(all.len(), 6);
        assert_eq!(by_id(&all, "n2")["text"], "Seconde idée, déplacée");
        assert_eq!(all.iter().filter(|item| item["id"] == "n2").count(), 1);
        assert_eq!(all.iter().filter(|item| item["id"] == "s1").count(), 1);
        // Un tableau sans cadre ni connecteur (enveloppe vide) mais avec des objets rangés n'est
        // pas vide : l'objet réécrit y est remplacé.
        let plain = json!({ "schema": 1, "items": [note("a", 0.0, "A"), note("b", 300.0, "B")] });
        let only_notes = store.create_whiteboard_beside(&diagram.id, new(plain)).unwrap();
        store
            .whiteboard_fill(
                &only_notes.id,
                WhiteboardWrite {
                    items: vec![note("a", 40.0, "A, déplacée")],
                    ..Default::default()
                },
                &fields,
            )
            .unwrap();
        let notes = items(&store, &only_notes.id);
        assert_eq!(notes.len(), 2);
        assert_eq!(by_id(&notes, "a")["text"], "A, déplacée");
        // Un tableau qui n'a que son enveloppe (un cadre, aucune région) n'est pas vide non plus.
        let framed = json!({ "schema": 1, "items": [
            { "id": "c", "type": "frame", "x": 0, "y": 0, "width": 100, "height": 100, "title": "A", "hue": null }
        ] });
        let board = store.create_whiteboard_beside(&diagram.id, new(framed)).unwrap();
        let again = json!({ "id": "c", "type": "frame", "x": 0, "y": 0, "width": 100, "height": 100,
                            "title": "B", "hue": null });
        store
            .whiteboard_fill(
                &board.id,
                WhiteboardWrite {
                    items: vec![again],
                    ..Default::default()
                },
                &fields,
            )
            .unwrap();
        let frames = items(&store, &board.id);
        assert_eq!(frames.len(), 1);
        assert_eq!(frames[0]["title"], "B");
    }

    #[test]
    fn an_empty_board_is_created_empty() {
        let store = SqliteStore::open_in_memory().unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Vide");
        let content = json!({ "schema": 1, "background": "dots", "items": [] });
        let page = store.create_whiteboard_beside(&diagram.id, new(content)).unwrap();
        assert_eq!(page.content["background"], "dots");
        assert!(items(&store, &page.id).is_empty());
        assert_eq!(store.doc_awaiting(&page.id).unwrap(), Some(false));
    }

    /// Mesure (lot W1.6) : le tableau converti d'un grand diagramme, 2 000 formes, 1 500 liens
    /// et 6 000 tracés de 40 points, créé en une transaction. À lancer en mode optimisé :
    /// `cargo test --release -p inkoi-core large_converted_board -- --ignored --nocapture`.
    #[test]
    #[ignore = "mesure, à lancer à la demande"]
    fn large_converted_board() {
        let dir = tempfile::tempdir().unwrap();
        let store = SqliteStore::open(dir.path().join("notylus.db")).unwrap();
        let diagram = create(&store, None, PageKind::Diagram, "Grand");
        let mut list = Vec::new();
        for n in 0..1500 {
            list.push(json!({ "id": format!("e{n}"), "type": "connector",
                "from": { "item": format!("n{n}"), "point": { "x": 0, "y": 0 } },
                "to": { "item": format!("n{}", n + 51), "point": { "x": 10, "y": 10 } },
                "path": "step", "arrow": "end", "dashed": false, "hue": null, "label": "" }));
        }
        for n in 0..2000 {
            let (x, y) = (f64::from(n % 50) * 220.0, f64::from(n / 50) * 180.0);
            list.push(match n % 4 {
                0 => json!({ "id": format!("n{n}"), "type": "frame", "x": x, "y": y, "width": 160, "height": 120,
                             "title": format!("Forme {n}"), "hue": null }),
                1 => json!({ "id": format!("n{n}"), "type": "text", "x": x, "y": y, "width": 160,
                             "text": format!("Forme {n}"), "fontSize": 14, "hue": null, "rotate": 0, "bold": false }),
                _ => note(&format!("n{n}"), x, &format!("Forme {n}")),
            });
        }
        for n in 0..6000 {
            let points: Vec<Value> = (0..40)
                .map(|k| json!({ "x": f64::from(n) * 1.8 + f64::from(k) * 3.0, "y": f64::from(n % 90) * 80.0 + f64::from(k), "p": 0.5 }))
                .collect();
            list.push(
                json!({ "id": format!("s{n}"), "type": "stroke", "tool": "pen", "color": "currentColor",
                              "size": 4, "points": points }),
            );
        }
        let content = json!({ "schema": 1, "background": "dots", "items": list });
        let bytes = content.to_string().len();
        let started = std::time::Instant::now();
        let page = store.create_whiteboard_beside(&diagram.id, new(content)).unwrap();
        let elapsed = started.elapsed();
        let regions = page.content["regions"].as_array().unwrap().len();
        println!(
            "tableau converti : 9 500 objets, {:.1} Mo de JSON, {regions} régions, créé en {:.0} ms",
            bytes as f64 / 1e6,
            elapsed.as_secs_f64() * 1000.0
        );
        assert_eq!(items(&store, &page.id).len(), 9500);
    }
}
