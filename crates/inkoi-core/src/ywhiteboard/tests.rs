//! Fusion d'un tableau blanc entre deux appareils (ADR 0023 §4) : les essais que l'ADR demande au
//! lot W1.1, au niveau du cœur. Les deux bases s'échangent ce que le coffre transporterait
//! (`doc_pushes` → `apply_remote_doc`) ; les passages réels sont dans `crates/inkoi-sync/tests`.

use serde_json::{json, Value};

use super::*;
use crate::model::{NewPage, Page};
use crate::versions::VersionOrigin;
use crate::whiteboard::tests::{board, note, sample, stroke};
use crate::whiteboard::{WhiteboardPlace, WhiteboardPlaceAt, WhiteboardWrite, WhiteboardWritten};
use crate::ydoc::{route_state, state_owner_sql, StateRoute, WHITEBOARD_UPDATE_FORMAT};

fn set(store: &SqliteStore, id: &str, content: Value) {
    store
        .update_page(
            id,
            PagePatch {
                content: Some(content),
                ..PagePatch::default()
            },
        )
        .unwrap();
}

fn write(store: &SqliteStore, id: &str, items: Vec<Value>) -> WhiteboardWritten {
    store
        .whiteboard_write(
            id,
            WhiteboardWrite {
                items,
                ..WhiteboardWrite::default()
            },
        )
        .unwrap()
}

fn remove(store: &SqliteStore, id: &str, item: &str) {
    store
        .whiteboard_write(
            id,
            WhiteboardWrite {
                removed: vec![item.to_owned()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
}

/// Un tableau créé puis écrit sur un appareil : tenu en Yjs dès sa création, rien de publié.
fn held(content: Value) -> (SqliteStore, String) {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    set(&a, &id, content);
    (a, id)
}

/// Le même tableau sur deux appareils : créé sur A, reçu par B comme par le coffre (ses
/// journaux, puis sa page). Tout ce que A a écrit est publié.
fn twins(content: Value) -> (SqliteStore, SqliteStore, String) {
    let (a, id) = held(content);
    let b = SqliteStore::open_in_memory().unwrap();
    send(&a, &b);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert!(!b.whiteboard_awaiting(&id).unwrap());
    (a, b, id)
}

/// Ce que `from` a écrit arrive chez `to`, comme par le journal du coffre.
fn send(from: &SqliteStore, to: &SqliteStore) -> Vec<String> {
    let mut sent = Vec::new();
    for push in from.doc_pushes().unwrap() {
        assert_eq!(push.format, WHITEBOARD_UPDATE_FORMAT, "{}", push.page_id);
        to.apply_remote_doc(&push.page_id, &push.update).unwrap();
        from.doc_published(&push).unwrap();
        sent.push(push.page_id);
    }
    sent.sort();
    sent
}

fn exchange(a: &SqliteStore, b: &SqliteStore) {
    send(a, b);
    send(b, a);
}

fn item(store: &SqliteStore, id: &str, item: &str) -> Option<Value> {
    store.get_page(id).unwrap().content["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == item)
        .cloned()
}

fn items_named(store: &SqliteStore, id: &str, item: &str) -> Vec<Value> {
    store.get_page(id).unwrap().content["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["id"] == item)
        .cloned()
        .collect()
}

fn content(store: &SqliteStore, id: &str) -> Value {
    store.get_page(id).unwrap().content
}

fn content_of(store: &SqliteStore, id: &str) -> Value {
    content(store, id)
}

fn one_note(text: &str) -> Value {
    let mut n1 = note("n1", 0.0, 0.0, text);
    n1["z"] = json!("a0");
    let mut s1 = stroke("s1", 300.0, 300.0);
    s1["z"] = json!("a1");
    json!({ "schema": 1, "background": "dots", "items": [n1, s1] })
}

fn with(mut item: Value, field: &str, value: Value) -> Value {
    item[field] = value;
    item
}

// ---------------------------------------------------------------------------------------------
// Tenu en Yjs dès sa création (ADR 0023 §4, amendement du 9 décembre 2026)

/// Mises à jour en attente d'un état, fusionnées avec lui : ce que le tableau tient.
fn held_state(store: &SqliteStore, state: &str) -> Vec<u8> {
    store.read_doc_state(state).unwrap().unwrap().state
}

#[test]
fn a_board_is_held_in_yjs_from_its_creation() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    // Créé, pas encore écrit : l'état de son enveloppe est là, vide comme lui, et à publier.
    assert_eq!(a.doc_awaiting(&id).unwrap(), Some(false));
    assert_eq!(a.doc_state_ids().unwrap().len(), 1);
    assert_eq!(held_state(&a, &id), empty_update());
    assert_eq!(a.get_page(&id).unwrap().content, Value::Null);
    assert!(!a.whiteboard_awaiting(&id).unwrap() && !a.awaits_journal(&id).unwrap());
    let pushes = a.doc_pushes().unwrap();
    assert_eq!(pushes.len(), 1);
    assert_eq!(
        (pushes[0].page_id.as_str(), pushes[0].format),
        (id.as_str(), WHITEBOARD_UPDATE_FORMAT)
    );
    // Sa première écriture va dans ses états : l'enveloppe, puis un état par région qui a des
    // tracés (`<tableau>@<rx>,<ry>`). Les trois autres régions n'ont que des objets, qui sont
    // dans l'état de l'enveloppe.
    set(&a, &id, sample());
    let mut states: Vec<String> = a.doc_state_ids().unwrap().into_iter().collect();
    states.sort();
    assert_eq!(states, vec![id.clone(), format!("{id}@0,0")]);
    assert_eq!(state_ids(&a, &states[1]), ["s1"]);
    assert_eq!(envelope_ids(&a, &id), ["c1", "f1", "i1", "k1", "n1", "n2", "t1", "x1"]);
    // Les états redonnent le contenu, objet inconnu et champ inconnu compris.
    assert_eq!(a.doc_content(&id).unwrap().unwrap(), content(&a, &id));
    // Tous ces états partent au format 4, l'enveloppe comme les régions, et un autre appareil
    // qui les reçoit puis reçoit la page a le même tableau, sans rien attendre.
    let b = SqliteStore::open_in_memory().unwrap();
    assert_eq!(send(&a, &b), states);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert_eq!(content(&b, &id), content(&a, &id));
    assert!(!b.whiteboard_awaiting(&id).unwrap());
}

/// Écrit par objets dès sa création (le chemin de la vue) : même règle, sans passer par
/// `update_page`.
#[test]
fn a_new_board_written_by_objects_holds_them_in_its_states() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    write(
        &a,
        &id,
        vec![stroke("s1", 100.0, 100.0), note("n1", 300.0, 300.0, "Idée")],
    );
    assert_eq!(state_ids(&a, &format!("{id}@0,0")), ["s1"]);
    assert_eq!(envelope_ids(&a, &id), ["n1"]);
    let (fields, _) = envelope_from_state(&held_state(&a, &id)).unwrap();
    assert_eq!(fields.get("schema"), Some(&json!(1)));
    assert_eq!(a.doc_content(&id).unwrap().unwrap(), content(&a, &id));
}

/// Le journal d'un tableau créé et jamais écrit est vide : il lève l'attente de l'appareil qui a
/// reçu la page, sans rien ranger, et ne prend pas le chemin des documents.
#[test]
fn the_empty_journal_of_a_new_board_ends_the_wait_of_the_device_that_received_it() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    let b = SqliteStore::open_in_memory().unwrap();
    b.set_auto_versions(true);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert_eq!(b.doc_awaiting(&id).unwrap(), Some(true));
    assert!(refused(&b, &id, vec![stroke("sb", 10.0, 10.0)]));
    let before = raw_page(&b, &id);
    assert_eq!(send(&a, &b), std::slice::from_ref(&id));
    assert_eq!(b.doc_awaiting(&id).unwrap(), Some(false));
    assert_eq!(
        raw_page(&b, &id),
        before,
        "rien à ranger : ni contenu ni date ne bougent"
    );
    assert!(b.list_versions(&id).unwrap().is_empty());
    // B y écrit, A le reçoit : un seul tableau, sans état rival.
    write(&b, &id, vec![stroke("sb", 10.0, 10.0)]);
    send(&b, &a);
    assert_eq!(content(&a, &id), content(&b, &id));
    assert!(item(&a, &id, "sb").is_some());
}

/// Un tableau sans état d'enveloppe n'a pas été créé ici (archive, corbeille ou base d'une
/// version d'avant) : il attend, se lit, ne s'écrit par aucun chemin, et rien n'est amorcé à la
/// place du journal d'un autre appareil. Le premier journal qui arrive pose ses attentes, puis
/// chaque partie rejoint son état.
#[test]
fn a_board_without_an_envelope_state_awaits_and_is_never_seeded() {
    let (a, id) = held(one_note("Idée"));
    // La copie qu'une archive apporte : la page, sans aucun état.
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    assert!(b.doc_state_ids().unwrap().is_empty());
    assert!(b.whiteboard_awaiting(&id).unwrap() && b.awaits_journal(&id).unwrap());
    assert_eq!(content(&b, &id), content(&a, &id), "il se lit");
    // Aucune écriture : par objets (un tracé, mais aussi un post-it, un retrait ou le fond, qui
    // ne passent par l'état d'aucune région), par la page entière, par la page légère.
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
    assert!(refused(&b, &id, vec![note("nb", 40.0, 40.0, "Ici")]));
    for write in [
        WhiteboardWrite {
            removed: vec!["n1".into()],
            ..WhiteboardWrite::default()
        },
        WhiteboardWrite {
            background: Some("grid".into()),
            ..WhiteboardWrite::default()
        },
    ] {
        assert!(matches!(
            b.whiteboard_write(&id, write),
            Err(CoreError::AwaitingJournal(_))
        ));
    }
    assert_eq!(content(&b, &id), content(&a, &id), "rien n'a été écrit");
    for content in [one_note("Autre"), b.get_page_light(&id).unwrap().content] {
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        assert!(matches!(b.update_page(&id, patch), Err(CoreError::AwaitingJournal(_))));
    }
    assert!(b.doc_state_ids().unwrap().is_empty(), "rien n'est amorcé");
    assert!(b.doc_pushes().unwrap().is_empty());
    // Son titre, lui, se change : il n'est dans aucun état.
    let rename = PagePatch {
        title: Some("Renommé".into()),
        ..PagePatch::default()
    };
    b.update_page(&id, rename).unwrap();
    assert!(b.doc_state_ids().unwrap().is_empty());

    // A continue ; le journal de l'enveloppe arrive seul : l'attente est écrite pour la région
    // qui a des tracés, et ses tracés restent ceux de la copie.
    let n1 = item(&a, &id, "n1").unwrap();
    write(
        &a,
        &id,
        vec![with(n1, "text", json!("Idée de A")), stroke("sa", 320.0, 320.0)],
    );
    remove(&a, &id, "s1");
    let near = format!("{id}@0,0");
    let pushes = a.doc_pushes().unwrap();
    let update = |state: &str| pushes.iter().find(|p| p.page_id == state).unwrap().update.clone();
    assert!(b.apply_remote_doc(&id, &update(&id)).unwrap());
    assert_eq!(awaiting(&b, &[&id, &near]), [Some(false), Some(true)]);
    assert_eq!(item(&b, &id, "n1").unwrap()["text"], "Idée de A");
    assert!(item(&b, &id, "s1").is_some() && item(&b, &id, "sa").is_none());
    assert!(b.whiteboard_awaiting(&id).unwrap());
    // Un tracé dans la région attendue est refusé, un objet s'écrit.
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
    // Le journal de la région arrive : le tableau est celui de A, le tracé effacé là-bas aussi.
    assert!(b.apply_remote_doc(&near, &update(&near)).unwrap());
    assert!(!b.whiteboard_awaiting(&id).unwrap());
    assert_eq!(content(&b, &id)["items"], content(&a, &id)["items"]);
    assert_eq!(item(&b, &id, "s1"), None);
    // B écrit enfin : rien de A n'est retiré, aucun état n'a été amorcé ici.
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)]);
    for push in &pushes {
        a.doc_published(push).unwrap();
    }
    send(&b, &a);
    assert_eq!(content(&a, &id)["items"], content(&b, &id)["items"]);
    assert!(item(&a, &id, "sa").is_some() && item(&a, &id, "sb").is_some());
}

/// La garde est aussi dans le report d'une région, pas seulement chez ses appelants : pour un
/// tableau sans état d'enveloppe, aucun état de région n'est amorcé depuis les tracés d'ici.
#[test]
fn the_region_of_a_board_without_an_envelope_state_is_never_seeded() {
    let (a, id) = held(one_note("Idée"));
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    let strokes = [item(&b, &id, "s1").unwrap()];
    let reported = b
        .reconcile_whiteboard_region(&id, RegionKey { rx: 0, ry: 0 }, &strokes)
        .unwrap();
    assert!(!reported, "rien n'est reporté");
    assert!(b.doc_state_ids().unwrap().is_empty(), "aucun état amorcé");
    assert!(b.doc_pushes().unwrap().is_empty());
}

/// Le journal d'une région arrive avant celui de l'enveloppe, pour un tableau sans état :
/// l'attente de l'enveloppe est écrite à ce moment-là, et le tableau reste en lecture seule
/// jusqu'à elle.
#[test]
fn a_region_journal_received_first_writes_the_wait_of_the_envelope() {
    let (a, id) = held(one_note("Idée"));
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    write(&a, &id, vec![stroke("sa", 320.0, 320.0)]);
    let near = format!("{id}@0,0");
    let pushes = a.doc_pushes().unwrap();
    let update = |state: &str| pushes.iter().find(|p| p.page_id == state).unwrap().update.clone();
    assert!(b.apply_remote_doc(&near, &update(&near)).unwrap());
    assert_eq!(awaiting(&b, &[&id, &near]), [Some(true), Some(false)]);
    assert!(item(&b, &id, "sa").is_some(), "le tracé reçu se lit");
    assert!(b.whiteboard_awaiting(&id).unwrap());
    assert!(refused(&b, &id, vec![note("nb", 40.0, 40.0, "Ici")]));
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
    // L'enveloppe arrive : plus rien n'attend, le tableau est celui de A.
    b.apply_remote_doc(&id, &update(&id)).unwrap();
    assert_eq!(awaiting(&b, &[&id, &near]), [Some(false), Some(false)]);
    assert_eq!(content(&b, &id)["items"], content(&a, &id)["items"]);
}

/// Un tableau sans état qui porte un objet reçoit le journal vide d'un tableau créé ailleurs et
/// jamais écrit (l'objet vient d'un appareil d'avant, qui ne tient aucun état). L'état vide ne
/// porte rien à quoi reconnaître un tableau : il l'est au type de sa page, et la table suit
/// l'état, comme pour tout tableau tenu ici. Le chemin des documents n'est pas pris : il
/// laisserait dans la table un objet qu'aucun état ne porte.
#[test]
fn an_empty_envelope_journal_is_stored_as_a_board_s_and_the_table_follows_it() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    let b = SqliteStore::open_in_memory().unwrap();
    b.set_auto_versions(true);
    let page = Page {
        content: json!({ "schema": 1, "items": [note("n1", 0.0, 0.0, "D'avant")] }),
        ..a.get_page(&id).unwrap()
    };
    b.import_page(&page).unwrap();
    assert!(b.doc_state_ids().unwrap().is_empty());
    assert!(item(&b, &id, "n1").is_some());
    assert_eq!(send(&a, &b), std::slice::from_ref(&id));
    assert_eq!(b.doc_awaiting(&id).unwrap(), Some(false));
    assert_eq!(item(&b, &id, "n1"), None, "la table suit l'état");
    // B y écrit, A le reçoit : les deux tableaux sont les mêmes. Celui de A, jamais écrit, n'a
    // pas d'enveloppe en base : l'objet reçu se lit quand même, par les deux lectures.
    write(&b, &id, vec![note("nb", 40.0, 40.0, "Ici")]);
    send(&b, &a);
    assert_eq!(content(&a, &id)["items"], content(&b, &id)["items"]);
    assert!(item(&a, &id, "nb").is_some());
    let light = a.get_page_light(&id).unwrap().content;
    assert_eq!(light["regions"].as_array().unwrap().len(), 1);
}

/// Un tableau créé et jamais écrit ici reçoit le journal d'une région avant celui de
/// l'enveloppe : son contenu est encore `null` en base, et le tracé reçu se lit quand même, par
/// la lecture entière comme par la page légère. L'enveloppe arrive ensuite, et sa première
/// écriture d'ici ne retire rien.
#[test]
fn a_region_received_by_a_board_never_written_here_is_read() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    let b = SqliteStore::open_in_memory().unwrap();
    send(&a, &b);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert_eq!(b.get_page_light(&id).unwrap().content, Value::Null);
    write(&a, &id, vec![stroke("sa", 100.0, 100.0)]);
    let near = format!("{id}@0,0");
    let pushes = a.doc_pushes().unwrap();
    let update = |state: &str| pushes.iter().find(|p| p.page_id == state).unwrap().update.clone();
    assert!(b.apply_remote_doc(&near, &update(&near)).unwrap());
    assert_eq!(raw_page(&b, &id).0, "null");
    assert_eq!(
        content(&b, &id),
        json!({ "schema": 1, "items": [item(&a, &id, "sa").unwrap()] })
    );
    let light = b.get_page_light(&id).unwrap().content;
    assert_eq!(light["items"], json!([]));
    assert_eq!(light["regions"].as_array().unwrap().len(), 1);
    // B y écrit avant l'enveloppe de A, puis elle arrive : rien n'est perdu, des deux côtés.
    write(&b, &id, vec![note("nb", 40.0, 40.0, "Ici")]);
    b.apply_remote_doc(&id, &update(&id)).unwrap();
    for push in &pushes {
        a.doc_published(push).unwrap();
    }
    send(&b, &a);
    assert_eq!(content(&a, &id), content(&b, &id));
    assert!(item(&a, &id, "sa").is_some() && item(&a, &id, "nb").is_some());
}

#[test]
fn a_stroke_stays_one_value_and_an_object_is_a_map_of_fields_with_a_text() {
    let (a, _, id) = twins(one_note("Idée"));
    let entries = |state: &str| {
        let state = a.read_doc_state(state).unwrap().unwrap().state;
        let doc = Doc::new();
        load_into(&doc, &[&state]).unwrap();
        doc
    };
    // Le tracé, dans l'état de sa région : une seule valeur.
    let region = entries(&region_doc_id(&id, RegionKey { rx: 0, ry: 0 }));
    let map = region.get_or_insert_map(WB_ITEMS);
    let txn = region.transact();
    assert!(matches!(map.get(&txn, "s1"), Some(Out::Any(Any::String(_)))));
    assert!(
        map.get(&txn, "n1").is_none(),
        "le post-it de la même région n'y est pas"
    );
    // Le post-it, dans l'état de l'enveloppe : une carte de champs, son texte en `Y.Text`.
    let envelope = entries(&id);
    let map = envelope.get_or_insert_map(WB_ITEMS);
    let txn = envelope.transact();
    assert!(map.get(&txn, "s1").is_none(), "le tracé n'est pas dans l'enveloppe");
    let Some(Out::YMap(fields)) = map.get(&txn, "n1") else {
        panic!("carte de champs attendue");
    };
    assert!(matches!(fields.get(&txn, "text"), Some(Out::YText(_))));
    assert!(matches!(fields.get(&txn, "hue"), Some(Out::Any(Any::String(json))) if json.as_ref() == "\"yellow\""));
    assert!(fields.get(&txn, "id").is_none(), "l'identifiant est la clé de l'entrée");
}

// ---------------------------------------------------------------------------------------------
// Les fusions que l'ADR demande d'essayer

#[test]
fn a_move_on_one_device_and_a_hue_on_the_other_are_both_kept() {
    let (a, b, id) = twins(one_note("Idée"));
    let n1 = item(&a, &id, "n1").unwrap();
    // A déplace le post-it (dans sa région), B change sa teinte, chacun hors ligne.
    write(&a, &id, vec![with(with(n1.clone(), "x", json!(400)), "y", json!(120))]);
    write(&b, &id, vec![with(n1.clone(), "hue", json!("pink"))]);
    exchange(&a, &b);
    let merged = item(&a, &id, "n1").unwrap();
    assert_eq!(
        (&merged["x"], &merged["y"], &merged["hue"]),
        (&json!(400), &json!(120), &json!("pink"))
    );
    assert_eq!(content(&a, &id), content(&b, &id));
    // Le même champ changé des deux côtés : un des deux l'emporte, le même partout.
    write(&a, &id, vec![with(merged.clone(), "hue", json!("green"))]);
    write(&b, &id, vec![with(merged, "hue", json!("blue"))]);
    exchange(&a, &b);
    let hue = item(&a, &id, "n1").unwrap()["hue"].clone();
    assert!(hue == "green" || hue == "blue", "{hue}");
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn an_item_removed_on_one_device_and_changed_on_the_other_is_removed() {
    let (a, b, id) = twins(one_note("Idée"));
    let n1 = item(&a, &id, "n1").unwrap();
    remove(&a, &id, "n1");
    write(
        &b,
        &id,
        vec![with(with(n1, "hue", json!("pink")), "text", json!("Idée gardée ?"))],
    );
    exchange(&a, &b);
    assert_eq!(item(&a, &id, "n1"), None);
    assert_eq!(item(&b, &id, "n1"), None, "la carte retirée emporte ses champs");
    assert_eq!(content(&a, &id), content(&b, &id));
    // Son texte n'est plus cherché, d'un côté comme de l'autre.
    for store in [&a, &b] {
        assert!(store.search("gardée", 10).unwrap().is_empty());
        assert!(store.search("idée", 10).unwrap().is_empty());
    }
    // Un tracé effacé d'un côté pendant que l'autre en ajoute un : les deux se font.
    remove(&a, &id, "s1");
    write(&b, &id, vec![stroke("s2", 320.0, 320.0)]);
    exchange(&a, &b);
    assert_eq!(item(&a, &id, "s1"), None);
    assert!(item(&a, &id, "s2").is_some());
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn two_typings_in_the_same_note_are_both_kept() {
    let (a, b, id) = twins(one_note("Idée lumineuse"));
    let n1 = item(&a, &id, "n1").unwrap();
    // Deux frappes à deux endroits du même texte, de part et d'autre d'un caractère accentué
    // (les positions d'un `Y.Text` se comptent ici en octets).
    write(&a, &id, vec![with(n1.clone(), "text", json!("Idée très lumineuse"))]);
    write(
        &b,
        &id,
        vec![with(n1.clone(), "text", json!("Idée lumineuse, évidemment"))],
    );
    exchange(&a, &b);
    assert_eq!(item(&a, &id, "n1").unwrap()["text"], "Idée très lumineuse, évidemment");
    assert_eq!(content(&a, &id), content(&b, &id));
    // Au début et à la fin, puis un mot remplacé d'un côté pendant que l'autre complète.
    let n1 = item(&a, &id, "n1").unwrap();
    write(
        &a,
        &id,
        vec![with(n1.clone(), "text", json!("Une idée très lumineuse, évidemment"))],
    );
    write(
        &b,
        &id,
        vec![with(n1, "text", json!("Idée très lumineuse, évidemment !"))],
    );
    exchange(&a, &b);
    assert_eq!(
        item(&b, &id, "n1").unwrap()["text"],
        "Une idée très lumineuse, évidemment !"
    );
    assert_eq!(content(&a, &id), content(&b, &id));
    // Le texte cherché suit la fusion, des deux côtés.
    for store in [&a, &b] {
        let hits = store.search("évidemment", 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].block, "w:n1");
    }
    // Une frappe d'un côté, la teinte de l'autre : le texte et la teinte.
    let n1 = item(&a, &id, "n1").unwrap();
    write(&a, &id, vec![with(n1.clone(), "text", json!("Une idée"))]);
    write(&b, &id, vec![with(n1, "hue", json!("pink"))]);
    exchange(&a, &b);
    let merged = item(&a, &id, "n1").unwrap();
    assert_eq!((&merged["text"], &merged["hue"]), (&json!("Une idée"), &json!("pink")));
}

/// Un objet déplacé dans une autre région d'un côté, modifié de l'autre (ADR 0023 §4, amendement
/// du 8 décembre 2026).
///
/// Un **tracé** est une seule valeur dans l'état de sa région : il se retrouve dans les deux
/// régions, avec le même identifiant, et le cœur garde les deux. Tout **autre objet** vit dans
/// l'état de l'enveloppe : changer de région n'y est qu'un changement de ses champs de position,
/// qui fusionne champ par champ avec ce que l'autre appareil a modifié. Rien n'est perdu, et
/// l'objet n'est qu'à une place.
#[test]
fn a_region_change_against_a_change() {
    let (a, b, id) = twins(one_note("Idée"));
    // 1. Un tracé : A le déplace dans une autre région, B le retouche sur place.
    let s1 = item(&a, &id, "s1").unwrap();
    let mut moved = stroke("s1", 5000.0, 300.0);
    moved["z"] = s1["z"].clone();
    write(&a, &id, vec![moved.clone()]);
    let retouched = with(s1.clone(), "color", json!("red"));
    write(&b, &id, vec![retouched.clone()]);
    exchange(&a, &b);
    // Il est dans les deux régions, avec le même identifiant : rien de perdu.
    assert_eq!(items_named(&a, &id, "s1"), vec![retouched.clone(), moved.clone()]);
    assert_eq!(content(&a, &id), content(&b, &id));
    // À sa prochaine écriture, le second reçoit un identifiant, le même sur les deux appareils.
    let written = write(&a, &id, vec![with(retouched.clone(), "color", json!("blue"))]);
    assert_eq!(written.renamed.len(), 1);
    assert_eq!(written.renamed[0].to, "s1~2,0~2");
    exchange(&a, &b);
    assert_eq!(content(&a, &id), content(&b, &id));
    assert_eq!(item(&b, &id, "s1").unwrap()["color"], "blue");
    assert_eq!(
        item(&b, &id, "s1~2,0~2").unwrap()["points"],
        moved["points"],
        "le tracé déplacé est toujours là"
    );

    // 2. Un post-it : A le déplace dans une autre région, B change sa teinte. Les deux sont
    //    gardés, et il n'est qu'à sa nouvelle place.
    let regions_of = |store: &SqliteStore| {
        let mut stmt = store
            .conn
            .prepare("SELECT rx, ry FROM whiteboard_items WHERE board_id = ?1 AND item_id = 'n1'")
            .unwrap();
        let rows = stmt.query_map([&id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.collect::<rusqlite::Result<Vec<(i32, i32)>>>().unwrap()
    };
    let n1 = item(&a, &id, "n1").unwrap();
    write(&a, &id, vec![with(n1.clone(), "x", json!(9000))]);
    write(&b, &id, vec![with(n1.clone(), "hue", json!("pink"))]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let found = items_named(store, &id, "n1");
        assert_eq!(found.len(), 1, "un seul exemplaire");
        assert_eq!(
            (&found[0]["x"], &found[0]["hue"]),
            (&json!(9000), &json!("pink")),
            "le déplacement et la teinte"
        );
        assert_eq!(regions_of(store), [(4, 0)]);
    }
    assert_eq!(content(&a, &id), content(&b, &id));

    // 3. A le ramène, B change son texte : les deux encore.
    let n1 = item(&a, &id, "n1").unwrap();
    write(&a, &id, vec![with(n1.clone(), "x", json!(0))]);
    write(&b, &id, vec![with(n1.clone(), "text", json!("Idée gardée"))]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let found = items_named(store, &id, "n1");
        assert_eq!(found.len(), 1);
        assert_eq!((&found[0]["x"], &found[0]["text"]), (&json!(0), &json!("Idée gardée")));
        assert_eq!(regions_of(store), [(0, 0)]);
        let hits = store.search("gardée", 5).unwrap();
        assert_eq!(hits.len(), 1, "son texte est cherché, une fois");
    }
    assert_eq!(content(&a, &id), content(&b, &id));

    // 4. A le déplace, B change sa teinte et son texte à la fois.
    let n1 = item(&a, &id, "n1").unwrap();
    write(
        &a,
        &id,
        vec![with(with(n1.clone(), "x", json!(-5000)), "y", json!(4200))],
    );
    let both = with(
        with(n1.clone(), "hue", json!("green")),
        "text",
        json!("Idée gardée, et verte"),
    );
    write(&b, &id, vec![both]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let found = items_named(store, &id, "n1");
        assert_eq!(found.len(), 1);
        assert_eq!(
            (&found[0]["x"], &found[0]["y"], &found[0]["hue"], &found[0]["text"]),
            (
                &json!(-5000),
                &json!(4200),
                &json!("green"),
                &json!("Idée gardée, et verte")
            )
        );
        assert_eq!(regions_of(store), [(-3, 2)]);
    }
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// Deux appareils déplacent le même post-it vers deux régions différentes : un seul exemplaire,
/// à la même place partout. Chaque champ de position suit le dernier écrivain ; quand les deux
/// déplacements ne changent pas les mêmes champs, la place fusionnée prend l'un à chacun.
#[test]
fn two_moves_to_two_regions_leave_a_single_item() {
    let (a, b, id) = twins(one_note("Idée"));
    let rows = |store: &SqliteStore| {
        count(
            store,
            "SELECT count(*) FROM whiteboard_items WHERE board_id = ?1 AND item_id = 'n1'",
            &id,
        )
    };
    exchange(&a, &b);
    // 1. Les deux changent `x` et `y` : l'un des deux déplacements l'emporte, en entier ou champ
    //    par champ, le même sur les deux appareils.
    let n1 = item(&a, &id, "n1").unwrap();
    write(
        &a,
        &id,
        vec![with(with(n1.clone(), "x", json!(-5000)), "y", json!(-5000))],
    );
    write(
        &b,
        &id,
        vec![with(with(n1.clone(), "x", json!(7000)), "y", json!(7000))],
    );
    assert_eq!(
        send(&a, &b),
        std::slice::from_ref(&id),
        "un déplacement ne publie que l'enveloppe"
    );
    send(&b, &a);
    for store in [&a, &b] {
        let found = items_named(store, &id, "n1");
        assert_eq!(found.len(), 1, "un seul exemplaire");
        assert!(found[0]["x"] == -5000 || found[0]["x"] == 7000, "{}", found[0]["x"]);
        assert!(found[0]["y"] == -5000 || found[0]["y"] == 7000, "{}", found[0]["y"]);
        assert_eq!(rows(store), 1, "rangé dans une seule région");
        assert_eq!(found[0]["text"], "Idée");
    }
    assert_eq!(content(&a, &id), content(&b, &id));
    // 2. L'un ne change que `x`, l'autre que `y` : la place fusionnée a les deux, dans une
    //    troisième région. Toujours un seul exemplaire.
    let n1 = with(with(item(&a, &id, "n1").unwrap(), "x", json!(0)), "y", json!(0));
    write(&a, &id, vec![n1.clone()]);
    exchange(&a, &b);
    write(&a, &id, vec![with(n1.clone(), "x", json!(-5000))]);
    write(&b, &id, vec![with(n1, "y", json!(7000))]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let found = items_named(store, &id, "n1");
        assert_eq!(found.len(), 1);
        assert_eq!((&found[0]["x"], &found[0]["y"]), (&json!(-5000), &json!(7000)));
        assert_eq!(rows(store), 1);
    }
    assert_eq!(content(&a, &id), content(&b, &id));
    // Les régions quittées ne gardent rien : seules restent celle du post-it et celle du tracé.
    let regions = count(&a, "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1", &id);
    assert_eq!(regions, 2);
}

#[test]
fn frames_connectors_and_the_background_merge_in_the_envelope() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    // A renomme le cadre, B change sa teinte et le fond ; A retire le connecteur.
    let frame = item(&a, &id, "c1").unwrap();
    write(&a, &id, vec![with(frame.clone(), "title", json!("Atelier du mardi"))]);
    remove(&a, &id, "k1");
    b.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![with(frame, "hue", json!("green"))],
            background: Some("grid".into()),
            ..WhiteboardWrite::default()
        },
    )
    .unwrap();
    assert_eq!(send(&a, &b), vec![id.clone()], "seule l'enveloppe a changé");
    send(&b, &a);
    for store in [&a, &b] {
        let merged = item(store, &id, "c1").unwrap();
        assert_eq!(
            (&merged["title"], &merged["hue"]),
            (&json!("Atelier du mardi"), &json!("green"))
        );
        assert_eq!(content(store, &id)["background"], "grid");
        assert_eq!(content(store, &id)["futur"], json!({ "gardé": true }));
        assert_eq!(item(store, &id, "k1"), None);
        assert_eq!(store.search("mardi", 10).unwrap().len(), 1);
        assert!(store.search("mène", 10).unwrap().is_empty());
    }
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// ADR 0023 §3, critère du lot W1.4 : « un objet supprimé sur un autre appareil ne fait perdre
/// aucun connecteur ». Le connecteur reste, son bout est dit disparu, et redevient présent quand
/// l'objet revient.
#[test]
fn an_item_removed_on_another_device_loses_no_connector() {
    let lost = |store: &SqliteStore, id: &str| store.get_page_light(id).unwrap().content["lostEnds"].clone();
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let k1 = item(&a, &id, "k1").unwrap();
    let n2 = item(&b, &id, "n2").unwrap();
    assert_eq!(lost(&a, &id), json!([]));
    // B supprime le post-it du bout d'arrivée ; A, hors ligne, renomme le connecteur.
    remove(&b, &id, "n2");
    write(&a, &id, vec![with(k1.clone(), "label", json!("mène toujours à"))]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let kept = item(store, &id, "k1").expect("le connecteur est gardé");
        assert_eq!(kept["label"], "mène toujours à");
        assert_eq!(kept["to"], k1["to"], "son dernier point connu aussi");
        assert_eq!(item(store, &id, "n2"), None);
        assert_eq!(lost(store, &id), json!(["n2"]));
    }
    // B annule sa suppression : le bout revient sur les deux appareils.
    write(&b, &id, vec![n2]);
    exchange(&a, &b);
    for store in [&a, &b] {
        assert_eq!(lost(store, &id), json!([]));
    }
    // Les deux bouts supprimés, chacun sur un appareil : le connecteur reste entre ses deux points.
    remove(&a, &id, "n1");
    remove(&b, &id, "n2");
    exchange(&a, &b);
    for store in [&a, &b] {
        assert_eq!(lost(store, &id), json!(["n1", "n2"]));
        assert_eq!(item(store, &id, "k1").unwrap()["from"], k1["from"]);
    }
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// Relecture du lot W1.4 : un appareil rattache le bout d'un connecteur à un autre objet ; l'autre,
/// au même moment, déplace l'ancien objet, ce qui réécrit le dernier point connu de ce bout. Le
/// rattachement est un geste voulu, le point une réécriture automatique : le premier ne doit
/// jamais être effacé par la seconde, quel que soit l'appareil qui écrit en dernier. Dans l'état
/// Yjs, le point d'un bout est donc un champ à lui (`from.point`), à côté de `item` et `side`.
#[test]
fn a_relinked_end_survives_a_move_of_its_former_object_elsewhere() {
    let content = || {
        let mut k1 = json!({ "id": "k1", "type": "connector", "z": "a9",
            "from": { "item": "n1", "point": { "x": 200, "y": 100 } },
            "to": { "item": "n2", "point": { "x": 5000, "y": -2900 } },
            "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": "" });
        k1["futur"] = json!(1);
        let mut items = sample()["items"].as_array().unwrap().clone();
        items.retain(|item| item["id"] != "k1");
        items.push(k1);
        json!({ "schema": 1, "items": items })
    };
    // Les deux rôles, échangés : le dernier écrivain de chaque champ change.
    for relinker_first in [true, false] {
        let (a, b, id) = twins(content());
        exchange(&a, &b);
        let (relinker, mover) = if relinker_first { (&a, &b) } else { (&b, &a) };
        let k1 = item(relinker, &id, "k1").unwrap();
        // Rattaché à la forme `f1`, côté gauche, son point posé sur elle.
        let mut relinked = k1.clone();
        relinked["from"] = json!({ "item": "f1", "side": "left", "point": { "x": 300, "y": 45 } });
        write(relinker, &id, vec![relinked]);
        // De l'autre côté, `n1` déplacé : le connecteur est réécrit, son point avec lui.
        let mut moved = item(mover, &id, "n1").unwrap();
        moved["y"] = json!(400);
        let mut followed = item(mover, &id, "k1").unwrap();
        followed["from"]["point"] = json!({ "x": 200, "y": 500 });
        write(mover, &id, vec![moved, followed]);
        exchange(&a, &b);
        exchange(&a, &b);
        for store in [&a, &b] {
            let merged = item(store, &id, "k1").unwrap();
            assert_eq!(merged["from"]["item"], "f1", "rattachement perdu ({relinker_first})");
            assert_eq!(merged["from"]["side"], "left");
            // Le point est celui du dernier écrivain de ce seul champ : périmé peut-être, jamais
            // absent, et remis à jour à la prochaine écriture du connecteur.
            assert!(merged["from"]["point"].is_object(), "{merged}");
            assert_eq!(merged["futur"], 1, "champ inconnu gardé");
            assert!(
                merged.get("from.point").is_none(),
                "le champ de l'état ne sort pas du cœur"
            );
        }
        assert_eq!(content_of(&a, &id), content_of(&b, &id));
    }
}

/// Le dernier point connu reste aussi dans `from` à chaque changement de l'objet ou du côté : une
/// version d'avant ce lot, qui ne connaît pas `from.point`, garde un point pour dessiner le bout.
/// Seul le point qui suit un déplacement ne réécrit plus `from`.
#[test]
fn an_older_reader_still_finds_a_point_in_the_end() {
    let (a, _, id) = twins(sample());
    let raw = |store: &SqliteStore, end: &str| -> Value {
        let state = store.read_doc_state(&id).unwrap().unwrap().state;
        let doc = Doc::new();
        load_into(&doc, &[&state]).unwrap();
        let map = doc.get_or_insert_map(WB_ITEMS);
        let txn = doc.transact();
        let Some(Out::YMap(fields)) = map.get(&txn, "k1") else {
            panic!("carte de champs attendue");
        };
        match fields.get(&txn, end) {
            Some(Out::Any(Any::String(json))) => serde_json::from_str(&json).unwrap(),
            _ => Value::Null,
        }
    };
    let mut k1 = item(&a, &id, "k1").unwrap();
    k1["from"]["point"] = json!({ "x": 210, "y": 110 });
    write(&a, &id, vec![k1.clone()]);
    // Le point a changé, pas l'objet : `from` garde le point d'avant, `from.point` le nouveau.
    assert_eq!(
        raw(&a, "from"),
        json!({ "item": "n1", "side": "right", "point": { "x": 200, "y": 100 } })
    );
    assert_eq!(raw(&a, "from.point"), json!({ "x": 210, "y": 110 }));
    assert_eq!(
        item(&a, &id, "k1").unwrap()["from"]["point"],
        json!({ "x": 210, "y": 110 })
    );
    // Rattaché : `from` est réécrit en entier, point du moment compris.
    k1["from"] = json!({ "item": "f1", "point": { "x": 300, "y": 45 } });
    write(&a, &id, vec![k1.clone()]);
    assert_eq!(raw(&a, "from"), json!({ "item": "f1", "point": { "x": 300, "y": 45 } }));
    // Un bout sans point : aucun champ de point ; un bout abîmé reste tel quel.
    k1["from"] = json!({ "item": "f1" });
    k1["to"] = json!("abîmé");
    write(&a, &id, vec![k1]);
    assert_eq!(raw(&a, "from.point"), Value::Null);
    assert_eq!(raw(&a, "to"), json!("abîmé"));
    let read = item(&a, &id, "k1").unwrap();
    assert_eq!(
        (&read["from"], &read["to"]),
        (&json!({ "item": "f1" }), &json!("abîmé"))
    );
}

#[test]
fn a_write_only_sends_the_states_of_the_regions_it_touches() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    assert!(a.doc_pushes().unwrap().is_empty());
    // Un tracé dans une région : un seul état à publier, et rien pour la page elle-même.
    write(&a, &id, vec![stroke("s2", 5100.0, -2900.0)]);
    assert_eq!(send(&a, &b), vec![format!("{id}@2,-2")]);
    assert!(item(&b, &id, "s2").is_some());
    // Une région nouvelle : son état naît avec elle.
    write(&a, &id, vec![stroke("s3", -9000.0, -9000.0)]);
    assert_eq!(send(&a, &b), vec![format!("{id}@-5,-5")]);
    assert_eq!(content(&a, &id), content(&b, &id));
    // Une région vidée garde son état : c'est lui qui dit aux autres que ses tracés sont partis.
    remove(&a, &id, "s3");
    assert_eq!(send(&a, &b), vec![format!("{id}@-5,-5")]);
    assert_eq!(item(&b, &id, "s3"), None);
    assert_eq!(
        b.whiteboard_regions(&id, &[RegionKey { rx: -5, ry: -5 }]).unwrap(),
        vec![]
    );
    assert_eq!(content(&a, &id), content(&b, &id));
    // Un post-it, où qu'il soit : l'état de l'enveloppe seul, et aucun état pour sa région.
    write(&a, &id, vec![note("n7", 20_000.0, 20_000.0, "Au loin")]);
    assert_eq!(send(&a, &b), vec![id.clone()]);
    assert_eq!(a.doc_awaiting(&format!("{id}@9,9")).unwrap(), None);
    assert_eq!(item(&b, &id, "n7").unwrap()["text"], "Au loin");
    // Un tracé et un post-it de la même région : l'état de la région pour l'un, l'enveloppe pour
    // l'autre.
    let n7 = with(item(&a, &id, "n7").unwrap(), "hue", json!("pink"));
    write(&a, &id, vec![stroke("s7", 20_010.0, 20_010.0), n7]);
    assert_eq!(send(&a, &b), vec![id.clone(), format!("{id}@9,9")]);
    assert_eq!(state_ids(&a, &format!("{id}@9,9")), ["s7"]);
    assert_eq!(content(&a, &id), content(&b, &id));
    // Le post-it retiré : l'enveloppe encore, et le tracé reste.
    remove(&a, &id, "n7");
    assert_eq!(send(&a, &b), vec![id.clone()]);
    assert_eq!(item(&b, &id, "n7"), None);
    assert!(item(&b, &id, "s7").is_some());
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// Un objet qui devient un tracé, ou l'inverse, change d'état : retiré de l'un, écrit dans
/// l'autre, sans rester dans les deux.
#[test]
fn an_item_that_becomes_a_stroke_changes_state() {
    let (a, b, id) = twins(one_note("Idée"));
    exchange(&a, &b);
    let near = format!("{id}@0,0");
    let mut drawn = stroke("n1", 10.0, 10.0);
    drawn["z"] = json!("a0");
    write(&a, &id, vec![drawn.clone()]);
    assert_eq!(state_ids(&a, &near), ["n1", "s1"]);
    assert_eq!(envelope_ids(&a, &id), [] as [&str; 0]);
    exchange(&a, &b);
    assert_eq!(items_named(&b, &id, "n1"), vec![drawn]);
    // Et retour : un post-it à la place du tracé.
    let mut back = note("n1", 0.0, 0.0, "Revenu");
    back["z"] = json!("a0");
    write(&b, &id, vec![back.clone()]);
    assert_eq!(state_ids(&b, &near), ["s1"]);
    assert_eq!(envelope_ids(&b, &id), ["n1"]);
    exchange(&a, &b);
    assert_eq!(items_named(&a, &id, "n1"), vec![back]);
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn a_restored_version_reaches_the_other_device_as_an_ordinary_change() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let version = a.create_version(&id, VersionOrigin::Manual, None).unwrap();
    let then = content(&a, &id);
    write(
        &a,
        &id,
        vec![stroke("s2", 100.0, 100.0), note("n9", 7000.0, 7000.0, "Ajout")],
    );
    remove(&a, &id, "n2");
    exchange(&a, &b);
    assert_ne!(content(&b, &id), then);
    // Pendant ce temps, B a écrit ailleurs.
    write(&b, &id, vec![stroke("s8", -9000.0, 0.0)]);
    a.restore_version(&version.id).unwrap();
    assert_eq!(content(&a, &id), then);
    exchange(&a, &b);
    // B reçoit la restauration région par région et garde ce qu'il a écrit ailleurs.
    assert!(item(&b, &id, "s8").is_some());
    assert_eq!(item(&b, &id, "s2"), None);
    assert_eq!(item(&b, &id, "n9"), None);
    assert!(item(&b, &id, "n2").is_some());
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn a_board_that_waits_for_its_journal_is_read_only() {
    // Reçu d'un autre appareil, avant ses journaux.
    let (source, id) = held(one_note("Idée"));
    let a = SqliteStore::open_in_memory().unwrap();
    a.import_whiteboard_received(&source.get_page(&id).unwrap()).unwrap();
    assert_eq!(a.doc_awaiting(&id).unwrap(), Some(true));
    let refused = a.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![stroke("s9", 0.0, 0.0)],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::AwaitingJournal(_))));
    assert_eq!(item(&a, &id, "s9"), None);
    // Ni par objets, ni en entier.
    assert!(a.whiteboard_awaiting(&id).unwrap());
    let whole = PagePatch {
        content: Some(one_note("Autre")),
        ..PagePatch::default()
    };
    assert!(matches!(a.update_page(&id, whole), Err(CoreError::AwaitingJournal(_))));
    assert_eq!(item(&a, &id, "n1").unwrap()["text"], "Idée");
    // Son titre, lui, se change.
    let title = PagePatch {
        title: Some("Renommé".into()),
        ..PagePatch::default()
    };
    assert_eq!(a.update_page(&id, title).unwrap().title, "Renommé");
}

/// Une écriture sans effet (objet renvoyé tel quel, retrait d'un objet absent, écriture vide)
/// ne change ni la date du tableau ni ses états : rien à relire ni à publier au passage suivant.
#[test]
fn a_write_without_effect_changes_neither_the_date_nor_the_states() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let before = raw_page(&a, &id);
    let page = a.get_page(&id).unwrap();
    std::thread::sleep(std::time::Duration::from_millis(5));
    let same = WhiteboardWrite {
        items: vec![item(&a, &id, "n1").unwrap(), item(&a, &id, "c1").unwrap()],
        removed: vec!["absent".into()],
        ..WhiteboardWrite::default()
    };
    let written = a.whiteboard_write(&id, same).unwrap();
    assert_eq!(written.updated_at, page.updated_at);
    assert!(written.regions.is_empty(), "aucune région réécrite");
    assert_eq!(written.items.len(), 2, "les objets nommés sont rendus avec leur place");
    let empty = a.whiteboard_write(&id, WhiteboardWrite::default()).unwrap();
    assert_eq!(empty.updated_at, page.updated_at);
    assert_eq!(raw_page(&a, &id), before);
    assert!(a.doc_pushes().unwrap().is_empty());
    // Une écriture qui change quelque chose avance la date.
    let moved = with(item(&a, &id, "n1").unwrap(), "x", json!(40));
    assert!(write(&a, &id, vec![moved]).updated_at > page.updated_at);
    assert!(a.get_page(&id).unwrap().updated_at > page.updated_at);
    assert_eq!(a.doc_pushes().unwrap().len(), 1);
}

/// Un champ retiré d'un objet l'est aussi dans son état, donc chez l'autre appareil.
#[test]
fn a_field_removed_from_an_item_is_removed_on_the_other_device() {
    let (a, b, id) = twins(one_note("Idée"));
    let mut n1 = item(&a, &id, "n1").unwrap();
    assert_eq!(n1["bold"], false);
    n1.as_object_mut().unwrap().remove("bold");
    write(&a, &id, vec![n1]);
    exchange(&a, &b);
    assert_eq!(item(&a, &id, "n1").unwrap().get("bold"), None);
    assert_eq!(item(&b, &id, "n1").unwrap().get("bold"), None);
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// Un post-it déplacé d'une région à l'autre ailleurs arrive par le journal de l'enveloppe : les
/// deux régions sont réécrites, il n'est que dans la seconde, et son texte reste cherché quel que
/// soit l'ordre dans lequel elles le sont.
#[test]
fn an_item_moved_to_another_region_elsewhere_keeps_its_searched_text() {
    let mut board = one_note("Idée");
    let mut far = note("nm", 8300.0, 100.0, "Voyageur");
    far["z"] = json!("a2");
    board["items"].as_array_mut().unwrap().push(far);
    let (a, b, id) = twins(board);
    exchange(&a, &b);
    let regions = |store: &SqliteStore| {
        let mut stmt = store
            .conn
            .prepare("SELECT rx, ry FROM whiteboard_items WHERE board_id = ?1 AND item_id = 'nm'")
            .unwrap();
        let rows = stmt.query_map([&id], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.collect::<rusqlite::Result<Vec<(i32, i32)>>>().unwrap()
    };
    // De (4,0) vers (0,0), puis retour : la région d'arrivée est réécrite avant celle de départ,
    // puis après.
    for (x, region) in [(100, (0, 0)), (8300, (4, 0))] {
        let moved = with(item(&a, &id, "nm").unwrap(), "x", json!(x));
        write(&a, &id, vec![moved]);
        assert_eq!(send(&a, &b), std::slice::from_ref(&id));
        assert_eq!(items_named(&b, &id, "nm").len(), 1);
        assert_eq!(regions(&b), [region]);
        let hits: Vec<String> = b.search("Voyageur", 5).unwrap().into_iter().map(|h| h.block).collect();
        assert_eq!(hits, ["w:nm"]);
        assert_eq!(content(&a, &id), content(&b, &id));
    }
}

/// À la réception d'une mise à jour de l'enveloppe, seules les régions dont un objet a changé
/// sont relues et réécrites : pas le tableau.
#[test]
fn an_envelope_update_only_rewrites_the_regions_whose_items_changed() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    // Chez B, toute lecture d'une autre région que celles du changement échouerait : leur JSON
    // est illisible. Celles du post-it déplacé ((2,-2) puis (4,4)) restent saines.
    b.conn
        .execute(
            "UPDATE whiteboard_regions SET items = '[' WHERE board_id = ?1 AND NOT (rx = 2 AND ry = -2)",
            [&id],
        )
        .unwrap();
    let n2 = with(item(&a, &id, "n2").unwrap(), "x", json!(9000));
    write(&a, &id, vec![with(n2, "y", json!(9000))]);
    assert_eq!(send(&a, &b), std::slice::from_ref(&id));
    let rows = |store: &SqliteStore| {
        let mut stmt = store
            .conn
            .prepare("SELECT rx, ry, item_count FROM whiteboard_regions WHERE board_id = ?1 ORDER BY rx, ry")
            .unwrap();
        let rows = stmt
            .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap();
        rows.collect::<rusqlite::Result<Vec<(i32, i32, i64)>>>().unwrap()
    };
    // La région quittée est retirée, celle d'arrivée créée, les autres n'ont pas bougé.
    assert_eq!(rows(&b), [(-1, 0, 1), (0, 0, 4), (2, 0, 1), (4, 4, 1)]);
    assert_eq!(rows(&b), rows(&a));
    let moved = b.whiteboard_regions(&id, &[RegionKey { rx: 4, ry: 4 }]).unwrap();
    assert_eq!(moved[0].items[0]["id"], "n2");
    // Un champ du tableau, un cadre : aucune région relue, toutes sont devenues illisibles.
    b.conn
        .execute("UPDATE whiteboard_regions SET items = '[' WHERE board_id = ?1", [&id])
        .unwrap();
    let c1 = with(item(&a, &id, "c1").unwrap(), "title", json!("Atelier du mardi"));
    a.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![c1],
            background: Some("grid".into()),
            ..WhiteboardWrite::default()
        },
    )
    .unwrap();
    let pushes = a.doc_pushes().unwrap();
    assert_eq!(pushes.len(), 1);
    assert!(b.apply_remote_doc(&id, &pushes[0].update).unwrap());
    let light = b.get_page_light(&id).unwrap().content;
    assert_eq!(light["background"], "grid");
    assert_eq!(light["items"][0]["title"], "Atelier du mardi");
    // La même mise à jour reçue une seconde fois : rien n'est réécrit, la date ne bouge pas.
    let before = raw_page(&b, &id);
    assert!(!b.apply_remote_doc(&id, &pushes[0].update).unwrap());
    assert_eq!(raw_page(&b, &id), before);
}

/// Une région reçue change le tableau : sa date suit, pour que le passage suivant le sache.
#[test]
fn a_region_received_moves_the_date_of_the_board() {
    let (a, b, id) = twins(one_note("Idée"));
    exchange(&a, &b);
    let before = b.get_page(&id).unwrap().updated_at;
    std::thread::sleep(std::time::Duration::from_millis(5));
    write(&a, &id, vec![stroke("sa", 150.0, 150.0)]);
    assert_eq!(send(&a, &b), [format!("{id}@0,0")]);
    assert!(b.get_page(&id).unwrap().updated_at > before);
}

/// Les états d'un tableau présent ne sont pas ceux d'une page supprimée : ils restent quand une
/// autre page part pour de bon, même si aucun coffre ne les a encore vus.
#[test]
fn the_states_of_a_present_board_are_not_orphans() {
    let (a, ..) = twins(sample());
    let states = || {
        let mut ids: Vec<String> = a.doc_state_ids().unwrap().into_iter().collect();
        ids.sort();
        ids
    };
    let before = states();
    assert_eq!(before.len(), 2);
    let other = board(&a);
    set(&a, &other, one_note("Ailleurs"));
    assert_eq!(states().len(), 4);
    // L'autre tableau est supprimé pour de bon : ses états partent, enveloppe et région.
    a.delete_page(&other).unwrap();
    assert_eq!(states(), before);
}

// ---------------------------------------------------------------------------------------------
// Tableau resté entier dans son JSON (reçu par une version d'avant, rangement de l'ouverture
// impossible faute de sauvegarde) : chaque chemin qui lit ou écrit ses régions le range d'abord

/// Le tableau de [`sample`] tel qu'une version d'avant le garde : tout dans le JSON de la page.
/// Rend l'appareil qui l'a créé, où il est rangé et tenu en Yjs, et son identifiant.
fn kept_whole(store: &SqliteStore) -> (SqliteStore, String) {
    let (source, id) = held(sample());
    let page = Page {
        kind: PageKind::Unknown("whiteboard".into()),
        ..source.get_page(&id).unwrap()
    };
    store.import_page(&page).unwrap();
    assert_eq!(
        count(
            store,
            "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1",
            &id
        ),
        0
    );
    (source, id)
}

/// L'appareil qui vient d'être mis à jour : son tableau gardé entier n'a pas d'état. Il attend
/// les journaux de l'appareil qui le tient, et n'amorce rien depuis sa copie.
#[test]
fn a_board_kept_whole_awaits_its_journals_and_is_never_seeded() {
    let b = SqliteStore::open_in_memory().unwrap();
    let (a, id) = kept_whole(&b);
    assert!(b.awaits_journal(&id).unwrap());
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
    assert!(b.doc_state_ids().unwrap().is_empty());
    // Les journaux arrivent : mêmes états que l'appareil où il était rangé, l'enveloppe et les
    // tracés de la seule région qui en a ; le tableau est rangé.
    let states = a.doc_state_ids().unwrap();
    assert_eq!(states.len(), 2);
    send(&a, &b);
    assert_eq!(b.doc_state_ids().unwrap(), states);
    assert!(!b.awaits_journal(&id).unwrap());
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(
        count(&b, "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1", &id),
        4
    );
}

/// Le journal de l'enveloppe arrive seul pour un tableau gardé entier que rien n'a encore
/// rangé : il l'est avant que ses attentes soient posées, sans quoi la région qui a des tracés
/// n'attendrait pas, et son premier tracé amorcerait un état rival de celui qui voyage.
#[test]
fn an_envelope_received_first_for_a_board_kept_whole_makes_its_strokes_wait() {
    let b = SqliteStore::open_in_memory().unwrap();
    let (a, id) = kept_whole(&b);
    let near = format!("{id}@0,0");
    let pushes = a.doc_pushes().unwrap();
    let update = |state: &str| pushes.iter().find(|p| p.page_id == state).unwrap().update.clone();
    b.apply_remote_doc(&id, &update(&id)).unwrap();
    assert_eq!(awaiting(&b, &[&id, &near]), [Some(false), Some(true)]);
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
    assert!(b.doc_pushes().unwrap().is_empty(), "aucun état amorcé ici");
    // Le journal de la région arrive : mêmes états et même tableau que sur A.
    b.apply_remote_doc(&near, &update(&near)).unwrap();
    assert!(!b.awaits_journal(&id).unwrap());
    assert_eq!(b.doc_state_ids().unwrap(), a.doc_state_ids().unwrap());
    assert_eq!(content(&b, &id), content(&a, &id));
}

#[test]
fn a_region_received_for_a_board_kept_whole_stores_it_first() {
    let b = SqliteStore::open_in_memory().unwrap();
    let (a, id) = kept_whole(&b);
    write(&a, &id, vec![stroke("sa", 150.0, 150.0)]);
    let near = format!("{id}@0,0");
    let push = a.doc_pushes().unwrap().into_iter().find(|p| p.page_id == near).unwrap();
    assert!(b.apply_remote_doc(&near, &push.update).unwrap());
    // Le tracé reçu se lit, à côté de tout ce que le tableau gardait.
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(
        count(&b, "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1", &id),
        4
    );
}

#[test]
fn an_envelope_received_for_a_board_kept_whole_stores_it_without_a_change() {
    let b = SqliteStore::open_in_memory().unwrap();
    let (a, id) = kept_whole(&b);
    let before = raw_page(&b, &id).1;
    std::thread::sleep(std::time::Duration::from_millis(5));
    // La même enveloppe que celle d'ici : rien ne change, ni le tableau ni sa date.
    let push = a.doc_pushes().unwrap().into_iter().find(|p| p.page_id == id).unwrap();
    assert!(!b.apply_remote_doc(&id, &push.update).unwrap());
    assert_eq!(raw_page(&b, &id).1, before);
    // Mais ses objets sont rangés : l'enveloppe se compare à celle de la base, sans eux.
    assert_eq!(
        count(&b, "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1", &id),
        4
    );
    assert_eq!(content(&b, &id), content(&a, &id));
}

// ---------------------------------------------------------------------------------------------
// L'aiguillage des états

#[test]
fn every_state_id_is_routed_by_a_single_function() {
    let key = |rx, ry| StatePart::WhiteboardRegion(RegionKey { rx, ry });
    let cases: [(&str, &str, StatePart); 9] = [
        ("page", "page", StatePart::Whole),
        ("carnet#p1", "carnet", StatePart::NotebookPage("p1")),
        ("tableau@0,0", "tableau", key(0, 0)),
        ("tableau@-12,488", "tableau", key(-12, 488)),
        // Le premier séparateur décide : une page de carnet dont l'identifiant contient un `@`
        // reste une page de carnet.
        ("carnet#p@1,2", "carnet", StatePart::NotebookPage("p@1,2")),
        ("carnet#", "carnet", StatePart::NotebookPage("")),
        // Un `@` qui n'est pas suivi d'une région : ni région, ni carnet, ni page entière.
        ("tableau@1,2#p", "tableau", StatePart::Other("1,2#p")),
        ("tableau@nord", "tableau", StatePart::Other("nord")),
        ("tableau@01,2", "tableau", StatePart::Other("01,2")),
    ];
    let store = SqliteStore::open_in_memory().unwrap();
    for (id, owner, part) in cases {
        assert_eq!(route_state(id), StateRoute { owner, part }, "{id}");
        // L'identifiant d'une région se refait à l'identique.
        if let StatePart::WhiteboardRegion(region) = part {
            assert_eq!(region_doc_id(owner, region), id);
        }
        // La requête SQL dit la même chose que la fonction.
        let sql_owner: String = store
            .conn
            .query_row(
                &format!("SELECT {} FROM (SELECT ?1 AS id)", state_owner_sql("id")),
                [id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sql_owner, owner, "{id}");
    }
    assert_eq!(crate::ynotebook::split_doc_id("carnet#p1"), Some(("carnet", "p1")));
    assert_eq!(crate::ynotebook::split_doc_id("tableau@0,0"), None);
    assert_eq!(crate::ynotebook::split_doc_id("page"), None);
}

fn notebook(store: &SqliteStore) -> String {
    let id = store
        .create_page(NewPage {
            parent_id: None,
            title: "Carnet".into(),
            icon: None,
            kind: PageKind::Notebook,
        })
        .unwrap()
        .id;
    set(
        store,
        &id,
        json!({ "paper": "dots", "pages": [{ "id": "p1", "strokes": [{ "id": "t1", "points": [[0, 0], [1, 1]] }] }] }),
    );
    id
}

fn raw_page(store: &SqliteStore, id: &str) -> (String, String) {
    store
        .conn
        .query_row("SELECT content, updated_at FROM pages WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?))
        })
        .unwrap()
}

fn count(store: &SqliteStore, sql: &str, id: &str) -> i64 {
    store.conn.query_row(sql, [id], |r| r.get(0)).unwrap()
}

/// Un état de région n'atteint jamais le chemin des carnets, et l'inverse (ADR 0023 §4).
#[test]
fn a_region_state_never_reaches_the_notebook_path_and_the_reverse() {
    let a = SqliteStore::open_in_memory().unwrap();
    // Les états d'un vrai tableau et d'un vrai carnet, pris sur un autre appareil.
    let source = SqliteStore::open_in_memory().unwrap();
    let source_board = board(&source);
    set(&source, &source_board, sample());
    let region_state = source
        .read_doc_state(&format!("{source_board}@0,0"))
        .unwrap()
        .unwrap()
        .state;
    let source_notebook = notebook(&source);
    source.seed_notebook_states(&source_notebook).unwrap();
    let page_state = source
        .read_doc_state(&format!("{source_notebook}#p1"))
        .unwrap()
        .unwrap()
        .state;

    // 1. Un état de région adressé à un carnet : gardé, mais le carnet n'est pas relu ni réécrit,
    //    et sa table de pages ne bouge pas.
    let carnet = notebook(&a);
    a.seed_notebook_states(&carnet).unwrap();
    let before = (raw_page(&a, &carnet), a.get_page(&carnet).unwrap().content);
    assert!(!a.apply_remote_doc(&format!("{carnet}@0,0"), &region_state).unwrap());
    assert_eq!((raw_page(&a, &carnet), a.get_page(&carnet).unwrap().content), before);
    assert_eq!(
        count(
            &a,
            "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1",
            &carnet
        ),
        0
    );
    assert_eq!(
        count(
            &a,
            "SELECT count(*) FROM notebook_pages WHERE notebook_id = ?1",
            &carnet
        ),
        1
    );
    // Le contenu que ses états donnent est toujours celui du carnet.
    assert_eq!(
        a.doc_content(&carnet).unwrap().unwrap()["pages"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // 2. Un état de page de carnet adressé à un tableau : gardé, le tableau n'est pas réécrit.
    let tableau = board(&a);
    set(&a, &tableau, sample());
    let before = (raw_page(&a, &tableau), a.get_page(&tableau).unwrap().content);
    let regions = count(
        &a,
        "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1",
        &tableau,
    );
    assert!(!a.apply_remote_doc(&format!("{tableau}#p1"), &page_state).unwrap());
    assert_eq!((raw_page(&a, &tableau), a.get_page(&tableau).unwrap().content), before);
    assert_eq!(
        count(
            &a,
            "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1",
            &tableau
        ),
        regions
    );
    assert_eq!(
        count(
            &a,
            "SELECT count(*) FROM notebook_pages WHERE notebook_id = ?1",
            &tableau
        ),
        0
    );
    assert_eq!(a.doc_content(&tableau).unwrap().unwrap(), before.1);

    // 3. Même un tableau au contenu illisible n'est pas refait depuis un état de carnet.
    a.conn
        .execute("UPDATE pages SET content = '{\"items\": [' WHERE id = ?1", [&tableau])
        .unwrap();
    assert!(!a.apply_remote_doc(&format!("{tableau}#p2"), &page_state).unwrap());
    assert_eq!(raw_page(&a, &tableau).0, "{\"items\": [");

    // 4. Les deux états publient au format de leur page propriétaire, trouvée par l'aiguillage.
    let formats: std::collections::HashMap<String, u16> = a
        .doc_pushes()
        .unwrap()
        .into_iter()
        .map(|push| (push.page_id, push.format))
        .collect();
    assert_eq!(formats[&format!("{tableau}@0,0")], WHITEBOARD_UPDATE_FORMAT);
    assert_eq!(formats[&tableau], WHITEBOARD_UPDATE_FORMAT);
    assert!(formats[&format!("{carnet}#p1")] < WHITEBOARD_UPDATE_FORMAT);
    assert!(formats[&carnet] < WHITEBOARD_UPDATE_FORMAT);

    // 5. Une partie inconnue (`@` sans région) : l'état est gardé pour la page, rien n'est relu.
    let healthy = board(&a);
    set(&a, &healthy, sample());
    let before = raw_page(&a, &healthy);
    assert!(!a
        .apply_remote_doc(&format!("{healthy}@plus-tard"), &region_state)
        .unwrap());
    assert_eq!(raw_page(&a, &healthy), before);
}

/// La liste que lit chaque passage de synchronisation pour amorcer ne cite plus aucun tableau :
/// ni celui qui est tenu en Yjs depuis sa création, ni celui qui n'a pas d'état (il attend).
#[test]
fn no_board_is_ever_listed_for_seeding() {
    use crate::model::SyncRow;
    let store = SqliteStore::open_in_memory().unwrap();
    let held_here = board(&store);
    set(&store, &held_here, sample());
    let (source, from_elsewhere) = held(sample());
    store.import_page(&source.get_page(&from_elsewhere).unwrap()).unwrap();
    let diagram = store
        .create_page(NewPage {
            parent_id: None,
            title: "Schéma".into(),
            icon: None,
            kind: PageKind::Diagram,
        })
        .unwrap()
        .id;
    for id in [&held_here, &from_elsewhere, &diagram] {
        let updated_at: String = store
            .conn
            .query_row("SELECT updated_at FROM pages WHERE id = ?1", [id], |r| r.get(0))
            .unwrap();
        store
            .put_sync_row(&SyncRow {
                page_id: id.clone(),
                vv: "{}".into(),
                hash: "h".into(),
                updated_at,
                deleted: false,
            })
            .unwrap();
    }
    assert_eq!(store.unseeded_synced_diagrams().unwrap(), [diagram]);
    assert_eq!(store.doc_awaiting(&from_elsewhere).unwrap(), None);
}

// ---------------------------------------------------------------------------------------------
// Un tableau reçu : sa page et ses journaux arrivent dans n'importe quel ordre

fn awaiting(store: &SqliteStore, states: &[&str]) -> Vec<Option<bool>> {
    states.iter().map(|state| store.doc_awaiting(state).unwrap()).collect()
}

fn refused(store: &SqliteStore, id: &str, items: Vec<Value>) -> bool {
    let write = WhiteboardWrite {
        items,
        ..WhiteboardWrite::default()
    };
    matches!(store.whiteboard_write(id, write), Err(CoreError::AwaitingJournal(_)))
}

/// Identifiants des tracés que tient l'état d'une région.
fn state_ids(store: &SqliteStore, state: &str) -> Vec<String> {
    let state = store.read_doc_state(state).unwrap().unwrap().state;
    let mut ids: Vec<String> = region_from_state(&state)
        .unwrap()
        .iter()
        .filter_map(|item| item_id(item).map(str::to_owned))
        .collect();
    ids.sort();
    ids
}

/// Identifiants des objets que tient l'état de l'enveloppe.
fn envelope_ids(store: &SqliteStore, board: &str) -> Vec<String> {
    let state = store.read_doc_state(board).unwrap().unwrap().state;
    let (_, objects) = envelope_from_state(&state).unwrap();
    let mut ids: Vec<String> = objects
        .iter()
        .filter_map(|item| item_id(item).map(str::to_owned))
        .collect();
    ids.sort();
    ids
}

/// Ce que le coffre transporte pour un tableau que A tient en Yjs : la copie publiée avec la
/// page, puis ce que A a écrit ensuite, qui ne part que par les journaux. Un tracé dans la région
/// (0,0) et un autre dans la région (2,-2) : l'état de chacune. Un mot dans le post-it de la
/// région (2,-2) et le titre du cadre : l'état de l'enveloppe. La région (-1,0) a un tracé, que A
/// ne touche pas.
struct Published {
    a: SqliteStore,
    id: String,
    frozen: Page,
    updates: std::collections::HashMap<String, Vec<u8>>,
}

impl Published {
    fn new() -> Self {
        let mut board = sample();
        let mut far = stroke("s2", 5100.0, -2900.0);
        far["z"] = json!("a9");
        let mut west = stroke("s3", -1000.0, 100.0);
        west["z"] = json!("aA");
        board["items"].as_array_mut().unwrap().extend([far, west]);
        // Rien de publié encore : chaque journal porte tout son état.
        let (a, id) = held(board);
        let frozen = a.get_page(&id).unwrap();
        let (n2, c1) = (item(&a, &id, "n2").unwrap(), item(&a, &id, "c1").unwrap());
        write(
            &a,
            &id,
            vec![
                stroke("sa", 150.0, 150.0),
                stroke("sf", 5200.0, -2800.0),
                with(n2, "text", json!("Bien plus loin")),
                with(c1, "title", json!("Atelier du mardi")),
            ],
        );
        let updates = a
            .doc_pushes()
            .unwrap()
            .into_iter()
            .map(|push| (push.page_id, push.update))
            .collect();
        Self { a, id, frozen, updates }
    }

    fn near(&self) -> String {
        format!("{}@0,0", self.id)
    }

    fn far(&self) -> String {
        format!("{}@2,-2", self.id)
    }

    fn west(&self) -> String {
        format!("{}@-1,0", self.id)
    }

    fn states(&self) -> [String; 4] {
        [self.id.clone(), self.west(), self.near(), self.far()]
    }

    /// Le journal de cet état arrive chez `to` ; vrai si le tableau rangé a changé.
    fn arrives(&self, to: &SqliteStore, state: &str) -> bool {
        to.apply_remote_doc(state, &self.updates[state]).unwrap()
    }
}

#[test]
fn a_board_received_after_all_its_journals_is_the_one_they_hold() {
    let p = Published::new();
    let b = SqliteStore::open_in_memory().unwrap();
    // Les journaux arrivent avant la page : les états sont gardés, rien n'est rangé.
    for state in p.states() {
        assert!(!p.arrives(&b, &state), "{state}");
    }
    assert!(b.get_page(&p.id).is_err());
    // La page arrive : chaque partie est celle de son état, pas celle de la copie.
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(content(&b, &p.id), content(&p.a, &p.id));
    assert_ne!(content(&b, &p.id), p.frozen.content);
    assert!(!b.whiteboard_awaiting(&p.id).unwrap());
    assert_eq!(b.search("mardi", 5).unwrap().len(), 1);
}

#[test]
fn a_received_board_takes_the_parts_already_here_from_their_states_and_awaits_the_others() {
    let p = Published::new();
    let (id, near, far, west) = (p.id.as_str(), p.near(), p.far(), p.west());
    let b = SqliteStore::open_in_memory().unwrap();

    // 1. Le journal de la région (0,0), puis la page : les tracés de la région sont ceux de son
    //    état, le reste celui de la copie, qui attend ses journaux.
    assert!(!p.arrives(&b, &near));
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert!(
        item(&b, id, "sa").is_some(),
        "la région reçue avant la page est rangée avec elle"
    );
    assert_eq!(item(&b, id, "sf"), None);
    assert_eq!(item(&b, id, "n2").unwrap()["text"], "Plus loin");
    assert_eq!(item(&b, id, "c1").unwrap()["title"], "Atelier du lundi");
    assert_eq!(
        awaiting(&b, &[id, &near, &far, &west]),
        [Some(true), Some(false), Some(true), Some(true)]
    );
    // La région (2,0) n'a qu'un objet inconnu, pas de tracé : rien à attendre pour elle.
    assert_eq!(b.doc_awaiting(&format!("{id}@2,0")).unwrap(), None);
    assert!(b.whiteboard_awaiting(id).unwrap());
    assert!(
        refused(&b, id, vec![stroke("sb", 160.0, 160.0)]),
        "l'enveloppe est attendue"
    );

    // 2. L'enveloppe arrive, avec tous les objets : le tableau s'écrit là où l'état est arrivé, et
    //    l'état de la région garde ce que A y a écrit.
    assert!(p.arrives(&b, id));
    assert_eq!(item(&b, id, "c1").unwrap()["title"], "Atelier du mardi");
    assert_eq!(item(&b, id, "n2").unwrap()["text"], "Bien plus loin");
    assert!(
        b.whiteboard_awaiting(id).unwrap(),
        "deux régions attendent encore leurs tracés"
    );
    write(&b, id, vec![stroke("sb", 160.0, 160.0)]);
    assert_eq!(state_ids(&b, &near), ["s1", "sa", "sb"]);
    // Un post-it d'une région dont les tracés attendent s'écrit : il est dans l'enveloppe, qui
    // est arrivée. L'état de la région, lui, attend toujours.
    let n2 = with(item(&b, id, "n2").unwrap(), "hue", json!("pink"));
    write(&b, id, vec![n2]);
    assert_eq!(item(&b, id, "n2").unwrap()["hue"], "pink");
    assert_eq!(b.doc_awaiting(&far).unwrap(), Some(true));
    assert!(item(&b, id, "s2").is_some(), "le tracé de la copie est toujours là");

    // 3. Une écriture qui touche les tracés d'une région en attente est refusée en entier : ni
    //    rangée, ni reportée dans un état amorcé ici à la place de celui qu'on attend.
    let n2 = item(&b, id, "n2").unwrap();
    assert!(refused(
        &b,
        id,
        vec![stroke("sc", 5300.0, -2700.0), with(n2, "hue", json!("green"))]
    ));
    assert_eq!(item(&b, id, "sc"), None);
    assert_eq!(item(&b, id, "n2").unwrap()["hue"], "pink");
    assert!(refused(
        &b,
        id,
        vec![with(item(&b, id, "s2").unwrap(), "color", json!("red"))]
    ));
    let erased = WhiteboardWrite {
        removed: vec!["s2".into()],
        ..WhiteboardWrite::default()
    };
    assert!(matches!(
        b.whiteboard_write(id, erased),
        Err(CoreError::AwaitingJournal(_))
    ));
    assert_eq!(b.doc_awaiting(&far).unwrap(), Some(true));
    // Le tableau entier non plus.
    let whole = PagePatch {
        content: Some(content(&b, id)),
        ..PagePatch::default()
    };
    assert!(matches!(b.update_page(id, whole), Err(CoreError::AwaitingJournal(_))));

    // 4. La page revient (renommée ailleurs, avec une copie d'avant) : ce qui est rangé ici reste.
    let renamed = Page {
        title: "Renommé".into(),
        ..p.frozen.clone()
    };
    b.import_whiteboard_received(&renamed).unwrap();
    assert_eq!(b.get_page(id).unwrap().title, "Renommé");
    assert!(item(&b, id, "sa").is_some() && item(&b, id, "sb").is_some());
    assert_eq!(item(&b, id, "n2").unwrap()["hue"], "pink");

    // 5. Les dernières régions arrivent : plus rien n'attend, et rien n'est perdu.
    assert!(p.arrives(&b, &far));
    assert!(item(&b, id, "sf").is_some());
    assert_eq!(b.doc_awaiting(&far).unwrap(), Some(false));
    assert!(b.whiteboard_awaiting(id).unwrap(), "il en manque une");
    assert!(!p.arrives(&b, &west), "rien n'y a changé depuis la copie");
    assert!(!b.whiteboard_awaiting(id).unwrap());
    send(&b, &p.a);
    assert_eq!(content(&b, id), content(&p.a, id));
    assert!(item(&p.a, id, "sa").is_some() && item(&p.a, id, "sb").is_some());
    assert_eq!(item(&p.a, id, "n2").unwrap()["text"], "Bien plus loin");
    assert_eq!(item(&p.a, id, "n2").unwrap()["hue"], "pink");
}

#[test]
fn a_copy_received_again_never_takes_a_region_back_behind_its_state() {
    let p = Published::new();
    let (id, near) = (p.id.as_str(), p.near());
    let b = SqliteStore::open_in_memory().unwrap();
    // La page d'abord, seule : tout attend, et se lit.
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(content(&b, id), p.frozen.content);
    let states = p.states();
    let all: Vec<&str> = states.iter().map(String::as_str).collect();
    assert_eq!(
        awaiting(&b, &all),
        [Some(true); 4],
        "l'enveloppe et chaque région de la copie qui a des tracés"
    );
    // Une région arrive, puis la copie d'un troisième appareil, qui n'a pas ce tracé : la région
    // reste celle de son état.
    assert!(p.arrives(&b, &near));
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert!(item(&b, id, "sa").is_some());
    assert_eq!(b.doc_awaiting(id).unwrap(), Some(true));
    // L'enveloppe arrive, puis la même copie : les objets restent ceux de l'état de l'enveloppe.
    assert!(p.arrives(&b, id));
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(item(&b, id, "n2").unwrap()["text"], "Bien plus loin");
    assert_eq!(item(&b, id, "c1").unwrap()["title"], "Atelier du mardi");
    // Le reste arrive : B écrit, et rien de ce que A a écrit ne quitte les états.
    for state in [p.west(), p.far()] {
        p.arrives(&b, &state);
    }
    assert!(!b.whiteboard_awaiting(id).unwrap());
    let n1 = with(item(&b, id, "n1").unwrap(), "hue", json!("pink"));
    write(&b, id, vec![stroke("sb", 160.0, 160.0), n1]);
    assert_eq!(state_ids(&b, &near), ["s1", "sa", "sb"]);
    assert_eq!(envelope_ids(&b, id), envelope_ids(&p.a, id));
    send(&b, &p.a);
    assert_eq!(content(&b, id), content(&p.a, id));
    assert_eq!(item(&p.a, id, "n2").unwrap()["text"], "Bien plus loin");
}

/// Une version de page reçue pour un tableau tenu en Yjs ici, et présent : seules ses
/// métadonnées sont écrites (ADR 0023 §4, amendement du 8 décembre 2026). Ni région ni état n'est
/// relu : ils sont rendus illisibles le temps de l'essai, toute lecture échouerait. Le contenu
/// d'ici, qui vient de ses états, ne bouge pas, quoi que porte la copie reçue.
#[test]
fn a_page_version_received_for_a_board_held_here_only_brings_its_metadata() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    // A dessine et colle un post-it : rien de cela n'est dans la copie que B renvoie.
    write(
        &a,
        &id,
        vec![stroke("sa", 150.0, 150.0), note("na", 9000.0, 9000.0, "Depuis")],
    );
    let here = content(&a, &id);
    let envelope = raw_page(&a, &id).0;
    let pending = a.doc_pushes().unwrap().len();
    let parent = a
        .create_page(NewPage {
            parent_id: None,
            title: "Dossier".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    let mut stale = b.get_page(&id).unwrap();
    assert_ne!(stale.content, here);
    stale.title = "Renommé".into();
    stale.icon = Some("🧭".into());
    stale.parent_id = Some(parent.clone());
    stale.position = 7.5;
    stale.cover = Some(json!({ "kind": "color", "value": "sable" }));
    stale.updated_at += chrono::Duration::seconds(90);
    // Régions et états illisibles : les lire, ou les comparer, ferait échouer la réception.
    let regions: Vec<(i32, i32, String)> = {
        let mut stmt = a
            .conn
            .prepare("SELECT rx, ry, items FROM whiteboard_regions WHERE board_id = ?1")
            .unwrap();
        let rows = stmt
            .query_map([&id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    };
    let states: Vec<(String, Vec<u8>)> = {
        let mut stmt = a.conn.prepare("SELECT page_id, state FROM doc_states").unwrap();
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        rows.collect::<rusqlite::Result<_>>().unwrap()
    };
    a.conn
        .execute("UPDATE whiteboard_regions SET items = '[' WHERE board_id = ?1", [&id])
        .unwrap();
    a.conn.execute("UPDATE doc_states SET state = x'ff'", []).unwrap();
    assert!(a.get_page(&id).is_err() && a.read_doc_state(&id).is_err());
    // Reçue deux fois (un appareil d'avant la republie à chaque réception).
    for _ in 0..2 {
        assert_eq!(a.import_whiteboard_received(&stale).unwrap(), stale.schema);
    }
    // Rien n'a été réécrit : ce qui était illisible l'est toujours, et se remet tel quel.
    assert_eq!(
        count(
            &a,
            "SELECT count(*) FROM whiteboard_regions WHERE board_id = ?1 AND items = '['",
            &id
        ),
        regions.len() as i64
    );
    for (rx, ry, items) in &regions {
        a.conn
            .execute(
                "UPDATE whiteboard_regions SET items = ?4 WHERE board_id = ?1 AND rx = ?2 AND ry = ?3",
                params![id, rx, ry, items],
            )
            .unwrap();
    }
    for (state, bytes) in &states {
        let changed = a
            .conn
            .execute(
                "UPDATE doc_states SET state = ?2 WHERE page_id = ?1 AND state = x'ff'",
                params![state, bytes],
            )
            .unwrap();
        assert_eq!(changed, 1, "{state}");
    }
    // Les métadonnées sont celles de la version reçue ; le contenu, celui d'ici.
    let page = a.get_page(&id).unwrap();
    assert_eq!(
        (&page.title, &page.icon, &page.parent_id, page.position, &page.cover),
        (&stale.title, &stale.icon, &stale.parent_id, 7.5, &stale.cover)
    );
    assert_eq!(page.updated_at, stale.updated_at);
    assert_eq!((page.kind, page.schema), (PageKind::Whiteboard, stale.schema));
    assert_eq!(page.content, here);
    assert_eq!(raw_page(&a, &id).0, envelope);
    assert!(item(&a, &id, "sa").is_some() && item(&a, &id, "na").is_some());
    assert_eq!(a.search("Renommé", 5).unwrap().len(), 1, "le titre cherché suit");
    assert_eq!(a.search("Depuis", 5).unwrap().len(), 1);
    assert!(!a.whiteboard_awaiting(&id).unwrap());
    // Rien de plus à publier : les états n'ont pas été touchés.
    assert_eq!(a.doc_pushes().unwrap().len(), pending);
    // Un parent qui n'existe pas ici (pas encore reçu) : la racine, comme pour toute page reçue.
    stale.parent_id = Some("pas-encore-là".into());
    a.import_whiteboard_received(&stale).unwrap();
    assert_eq!(a.get_page(&id).unwrap().parent_id, None);
    assert_eq!(content(&a, &id), here);
}

/// Tant que l'enveloppe est attendue, la version reçue apporte son contenu : le raccourci ne
/// vaut que pour un tableau dont les états ont fait le contenu d'ici.
#[test]
fn a_page_version_brings_its_content_while_the_board_is_not_held_here() {
    let p = Published::new();
    let id = p.id.as_str();
    let mut later = p.a.get_page(id).unwrap();
    later.title = "Plus tard".into();
    // Enveloppe attendue : la copie plus récente est prise, et attend toujours.
    let waiting = SqliteStore::open_in_memory().unwrap();
    waiting.import_whiteboard_received(&p.frozen).unwrap();
    waiting.import_whiteboard_received(&later).unwrap();
    assert_eq!(content(&waiting, id), later.content);
    assert_eq!(waiting.doc_awaiting(id).unwrap(), Some(true));
    // Contenu d'ici illisible, états présents : il part en quarantaine et les états le refont.
    let (a, b, twin) = twins(sample());
    exchange(&a, &b);
    a.conn
        .execute("UPDATE pages SET content = '{\"items\": [' WHERE id = ?1", [&twin])
        .unwrap();
    a.import_whiteboard_received(&b.get_page(&twin).unwrap()).unwrap();
    assert_eq!(content(&a, &twin), content(&b, &twin));
}

#[test]
fn what_makes_a_received_board_wait() {
    let p = Published::new();
    let (id, near, far) = (p.id.as_str(), p.near(), p.far());
    // Rien d'arrivé : un tableau reçu est toujours tenu en Yjs ailleurs, quelle que soit la
    // version lue (celle d'un appareil à jour ou la copie figée d'un appareil d'avant). Tout
    // attend, rien n'est amorcé.
    let plain = SqliteStore::open_in_memory().unwrap();
    plain.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(
        awaiting(&plain, &[id, &near, &far]),
        [Some(true), Some(true), Some(true)]
    );
    assert!(plain.whiteboard_awaiting(id).unwrap());
    assert!(refused(&plain, id, vec![stroke("sb", 160.0, 160.0)]));
    assert!(plain.doc_pushes().unwrap().is_empty());
    // Un état déjà ici : ce qui manque attend.
    let early = SqliteStore::open_in_memory().unwrap();
    assert!(!p.arrives(&early, &near));
    early.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(
        awaiting(&early, &[id, &near, &far]),
        [Some(true), Some(false), Some(true)]
    );
    assert_eq!(item(&early, id, "c1").unwrap()["title"], "Atelier du lundi");
    assert_eq!(content(&early, id)["futur"], json!({ "gardé": true }));
    // Pareil quand c'est l'enveloppe qui est déjà ici : les régions attendent.
    let enveloped = SqliteStore::open_in_memory().unwrap();
    assert!(!p.arrives(&enveloped, id));
    enveloped.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(
        awaiting(&enveloped, &[id, &near, &far]),
        [Some(false), Some(true), Some(true)]
    );
    assert_eq!(item(&enveloped, id, "c1").unwrap()["title"], "Atelier du mardi");
    assert!(enveloped.whiteboard_awaiting(id).unwrap());
    // Version d'un schéma plus récent : gardée telle quelle, même si un état est déjà ici.
    let newer = SqliteStore::open_in_memory().unwrap();
    assert!(!p.arrives(&newer, &near));
    let from_the_future = Page {
        schema: 99,
        ..p.frozen.clone()
    };
    newer.import_whiteboard_received(&from_the_future).unwrap();
    assert_eq!(content(&newer, id), p.frozen.content);
    assert_eq!(awaiting(&newer, &[id, &far]), [Some(true), None]);
    // Tableau neuf, sans contenu, tenu ailleurs : il attend son enveloppe.
    let empty = SqliteStore::open_in_memory().unwrap();
    let blank = Page {
        content: Value::Null,
        ..p.frozen.clone()
    };
    empty.import_whiteboard_received(&blank).unwrap();
    assert_eq!(empty.doc_awaiting(id).unwrap(), Some(true));
}

#[test]
fn a_board_back_from_the_trash_holds_what_its_journals_brought_meanwhile() {
    let (a, b, id) = twins(sample());
    send(&a, &b);
    send(&b, &a);
    b.trash_page(&id).unwrap();
    // Pendant ce temps A dessine, tape et renomme le cadre : les journaux arrivent chez B, qui
    // n'a plus de page où les ranger.
    let (n2, c1) = (item(&a, &id, "n2").unwrap(), item(&a, &id, "c1").unwrap());
    write(
        &a,
        &id,
        vec![
            stroke("sa", 150.0, 150.0),
            // Un tracé dans une région que le tableau n'avait pas : seul son état dit qu'elle
            // existe.
            stroke("sn", 9000.0, 9000.0),
            with(n2, "text", json!("Bien plus loin")),
            with(c1, "title", json!("Atelier du mardi")),
        ],
    );
    for push in a.doc_pushes().unwrap() {
        assert!(!b.apply_remote_doc(&push.page_id, &push.update).unwrap());
        a.doc_published(&push).unwrap();
    }
    // Le tableau revient : au niveau de ses états, pas comme au jour de son départ.
    b.trash_restore(&id, None).unwrap();
    assert!(item(&b, &id, "sn").is_some(), "la région neuve est rangée");
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(b.search("mardi", 5).unwrap().len(), 1);
    assert_eq!(b.search("loin", 5).unwrap().len(), 1);
    // La première écriture d'ici ne retire donc rien à personne.
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)]);
    exchange(&a, &b);
    assert!(item(&a, &id, "sa").is_some() && item(&a, &id, "sb").is_some());
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn a_board_back_from_the_trash_before_its_envelope_takes_the_strokes_arrived_meanwhile() {
    let p = Published::new();
    let (id, near) = (p.id.as_str(), p.near());
    let b = SqliteStore::open_in_memory().unwrap();
    // La page arrive avant tous ses journaux, puis part à la corbeille.
    b.import_whiteboard_received(&p.frozen).unwrap();
    assert_eq!(b.doc_awaiting(id).unwrap(), Some(true));
    b.trash_page(id).unwrap();
    // Le journal de la région (0,0) arrive pendant ce temps : gardé, sans page où le ranger.
    assert!(!p.arrives(&b, &near));
    // Au retour, l'enveloppe attend toujours ; les tracés de la région arrivée sont ceux de son
    // état, pas ceux du jour du départ. La table ne reste jamais derrière un état arrivé.
    b.trash_restore(id, None).unwrap();
    assert_eq!(awaiting(&b, &[id, &near]), [Some(true), Some(false)]);
    assert!(item(&b, id, "sa").is_some());
    // Puis l'enveloppe et les autres régions : le tableau de A.
    for state in p.states() {
        if state != near {
            p.arrives(&b, &state);
        }
    }
    assert_eq!(content(&b, id), content(&p.a, id));
}

#[test]
fn a_board_written_whole_gives_no_state_to_a_region_without_a_stroke() {
    let (a, b, id) = twins(one_note("Idée"));
    exchange(&a, &b);
    // Un contenu entier (version restaurée, import) : un post-it dans une région neuve.
    let mut whole = content(&a, &id);
    let far = with(note("n2", 5000.0, 5000.0, "Loin"), "z", json!("a2"));
    whole["items"].as_array_mut().unwrap().push(far);
    set(&a, &id, whole);
    // Le post-it est dans l'état de l'enveloppe ; sa région, sans tracé, n'a pas d'état.
    assert_eq!(envelope_ids(&a, &id), ["n1", "n2"]);
    assert!(a.read_doc_state(&format!("{id}@2,2")).unwrap().is_none());
    assert_eq!(send(&a, &b), std::slice::from_ref(&id));
    assert_eq!(content(&b, &id), content(&a, &id));
}

#[test]
fn a_light_page_written_keeps_the_objects_of_the_regions_in_the_envelope_state() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let held = envelope_ids(&a, &id);
    assert_eq!(held, ["c1", "f1", "i1", "k1", "n1", "n2", "t1", "x1"]);
    // L'interface renvoie la page légère (champs, cadres, connecteurs), fond changé : les objets
    // des régions n'y sont pas, et ne sont pas retirés pour autant.
    let mut light = a.get_page_light(&id).unwrap().content;
    assert!(light.get("regions").is_some());
    light["background"] = json!("grid");
    set(&a, &id, light);
    assert_eq!(envelope_ids(&a, &id), held);
    assert_eq!(send(&a, &b), std::slice::from_ref(&id));
    assert_eq!(content(&b, &id)["background"], "grid");
    assert!(item(&b, &id, "n1").is_some() && item(&b, &id, "n2").is_some());
    assert_eq!(content(&b, &id), content(&a, &id));
}

#[test]
fn an_object_of_the_received_copy_that_the_envelope_no_longer_holds_goes_with_its_journal() {
    let (a, id) = held(sample());
    // La copie publiée avec la page a encore le post-it ; A le retire ensuite, par le journal.
    let frozen = a.get_page(&id).unwrap();
    remove(&a, &id, "n2");
    let envelope = a
        .doc_pushes()
        .unwrap()
        .into_iter()
        .find(|push| push.page_id == id)
        .unwrap();
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_whiteboard_received(&frozen).unwrap();
    assert_eq!(b.doc_awaiting(&id).unwrap(), Some(true));
    assert!(item(&b, &id, "n2").is_some());
    // Le journal de l'enveloppe arrive : l'état qui l'attendait n'est pas un état que la table
    // avait absorbé, tout est comparé, et le post-it de la copie s'en va.
    assert!(b.apply_remote_doc(&id, &envelope.update).unwrap());
    assert!(item(&b, &id, "n2").is_none());
    assert!(b.search("loin", 5).unwrap().is_empty());
    assert_eq!(content(&b, &id), content(&a, &id));
}

#[test]
fn a_region_state_only_gives_strokes_and_the_envelope_state_none() {
    // Un état écrit par autre chose que ce code (les états d'avant l'amendement du § 4 portaient
    // les objets dans leur région) : chaque lecture ne rend que ce que l'état doit porter, pour
    // qu'un objet ne soit pas rangé deux fois.
    let (s, n) = (stroke("s1", 10.0, 10.0), note("n1", 0.0, 0.0, "Idée"));
    let ids = |items: &[Value]| -> Vec<String> { items.iter().filter_map(|i| item_id(i).map(str::to_owned)).collect() };
    let region = seed_region(&[s.clone(), n.clone()], 1);
    assert_eq!(ids(&region_from_state(&region).unwrap()), ["s1"]);
    let envelope = seed_envelope(&Map::new(), &[n, s], 1);
    assert_eq!(ids(&envelope_from_state(&envelope).unwrap().1), ["n1"]);
}

#[test]
fn a_stroke_moved_in_the_stack_reaches_its_region_state() {
    let (a, b, id) = twins(one_note("Idée"));
    exchange(&a, &b);
    // A replace le tracé tout derrière, sans écrire aucun objet : seule sa clé change.
    let written = a
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                places: vec![WhiteboardPlace {
                    id: "s1".into(),
                    at: WhiteboardPlaceAt::Back,
                    item: None,
                }],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    let z = written.items[0].z.clone();
    assert_eq!(item(&a, &id, "s1").unwrap()["z"], json!(z));
    // La clé part dans l'état de la région, et B la reçoit.
    assert_eq!(send(&a, &b), [format!("{id}@0,0")]);
    assert_eq!(item(&b, &id, "s1").unwrap()["z"], json!(z));
    // B dessine dans la même région : la clé de A ne revient pas en arrière, ni chez l'un ni chez
    // l'autre.
    write(&b, &id, vec![stroke("s2", 320.0, 320.0)]);
    exchange(&a, &b);
    for store in [&a, &b] {
        assert_eq!(item(store, &id, "s1").unwrap()["z"], json!(z));
        assert!(item(store, &id, "s2").is_some());
    }
    assert_eq!(content(&a, &id), content(&b, &id));
}

#[test]
fn a_board_held_here_moved_under_a_parent_of_another_space_takes_that_space() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let space = a
        .create_space(crate::spaces::NewSpace {
            name: "Atelier".into(),
            ..crate::spaces::NewSpace::default()
        })
        .unwrap();
    let parent = a
        .create_page(NewPage {
            parent_id: None,
            title: "Dossier".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    a.move_page_to_space(&parent, &space.id).unwrap();
    assert_ne!(a.page_space(&id).unwrap(), space.id);
    // La copie figée arrive sous ce parent : métadonnées seules, et l'espace de son parent.
    let mut moved = b.get_page(&id).unwrap();
    moved.parent_id = Some(parent.clone());
    moved.updated_at += chrono::Duration::seconds(60);
    let here = content(&a, &id);
    a.import_whiteboard_received(&moved).unwrap();
    assert_eq!(a.get_page(&id).unwrap().parent_id, Some(parent));
    assert_eq!(a.page_space(&id).unwrap(), space.id);
    assert_eq!(content(&a, &id), here);
}

#[test]
fn a_page_version_never_lowers_the_schema_of_a_board_held_here() {
    let (a, b, id) = twins(sample());
    exchange(&a, &b);
    let current = a.get_page(&id).unwrap().schema;
    let here = content(&a, &id);
    // Une version d'un schéma plus ancien (la copie figée d'un appareil resté en arrière, le jour
    // où celui d'ici sera plus récent) : ses métadonnées, pas son schéma. Le schéma décrit le
    // contenu, que ce chemin ne réécrit pas, et le moteur reçoit celui qui est en base.
    let mut older = b.get_page(&id).unwrap();
    older.schema = current - 1;
    older.title = "Renommé ailleurs".into();
    assert_eq!(a.import_whiteboard_received(&older).unwrap(), current);
    let page = a.get_page(&id).unwrap();
    assert_eq!((page.schema, page.title.as_str()), (current, "Renommé ailleurs"));
    assert_eq!(page.content, here);
    // Une version d'un schéma plus récent n'est pas réduite à ses métadonnées : gardée telle
    // quelle, comme partout ; le tableau devient une page d'une version plus récente.
    let mut newer = b.get_page(&id).unwrap();
    newer.schema = current + 1;
    newer.title = "Plus récent".into();
    assert_eq!(a.import_whiteboard_received(&newer).unwrap(), current + 1);
    let page = a.get_page(&id).unwrap();
    assert_eq!((page.schema, page.title.as_str()), (current + 1, "Plus récent"));
}

#[test]
fn a_board_back_from_the_trash_takes_no_version_and_never_the_document_path() {
    // Une enveloppe assez lourde pour qu'une page qui en perd beaucoup garde une version d'avant
    // (V1.2) : lue comme un document, l'état de l'enveloppe ne porte presque rien.
    let mut board = sample();
    let long = "Un titre de cadre assez long pour peser. ".repeat(80);
    board["items"][0]["title"] = json!(long);
    let (a, b, id) = twins(board);
    exchange(&a, &b);
    b.set_auto_versions(true);
    b.trash_page(&id).unwrap();
    let n2 = item(&a, &id, "n2").unwrap();
    write(
        &a,
        &id,
        vec![stroke("sa", 150.0, 150.0), with(n2, "text", json!("Bien plus loin"))],
    );
    for push in a.doc_pushes().unwrap() {
        b.apply_remote_doc(&push.page_id, &push.update).unwrap();
        a.doc_published(&push).unwrap();
    }
    let versions = b.list_versions(&id).unwrap().len();
    b.trash_restore(&id, None).unwrap();
    // Au niveau de ses états, sans version de plus : le tableau ne perd rien.
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(content(&b, &id)["items"][0]["title"], json!(long));
    assert_eq!(b.list_versions(&id).unwrap().len(), versions);
}

/// L'état de l'enveloppe d'un tableau sans champ, ni cadre, ni objet autre qu'un tracé est vide :
/// au retour de la corbeille, le tableau est reconnu au type de sa page, pas à cet état.
#[test]
fn a_bare_board_back_from_the_trash_takes_the_strokes_drawn_meanwhile() {
    let bare = json!({ "items": [with(stroke("s1", 120.0, 80.0), "z", json!("a0"))] });
    let (a, b, id) = twins(bare);
    exchange(&a, &b);
    b.set_auto_versions(true);
    b.trash_page(&id).unwrap();
    write(&a, &id, vec![with(stroke("sa", 150.0, 150.0), "z", json!("a1"))]);
    for push in a.doc_pushes().unwrap() {
        b.apply_remote_doc(&push.page_id, &push.update).unwrap();
        a.doc_published(&push).unwrap();
    }
    let versions = b.list_versions(&id).unwrap().len();
    b.trash_restore(&id, None).unwrap();
    assert_eq!(content(&b, &id), content(&a, &id));
    assert!(item(&b, &id, "s1").is_some() && item(&b, &id, "sa").is_some());
    assert_eq!(b.list_versions(&id).unwrap().len(), versions);
}

#[test]
fn a_board_back_by_sync_while_its_parent_was_in_the_trash_keeps_its_regions() {
    let store = SqliteStore::open_in_memory().unwrap();
    let parent = store
        .create_page(NewPage {
            parent_id: None,
            title: "Dossier".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    let id = board(&store);
    set(&store, &id, sample());
    store.move_page(&id, Some(&parent), None).unwrap();
    let left = store.get_page(&id).unwrap();
    store.trash_page(&parent).unwrap();
    assert!(store.get_page(&id).is_err());
    // Le tableau revient par la synchronisation pendant que son parent est à la corbeille, avec
    // un tracé de plus dans une région qu'il avait déjà.
    let mut back = left.clone();
    back.content["items"]
        .as_array_mut()
        .unwrap()
        .push(with(stroke("sb", 160.0, 160.0), "z", json!("b0")));
    back.updated_at += chrono::Duration::seconds(60);
    store.import_page(&back).unwrap();
    let here = content(&store, &id);
    assert!(item(&store, &id, "sb").is_some());
    // Le parent revient : le tableau, revenu entre-temps, garde sa version, régions comprises.
    store.trash_restore(&parent, None).unwrap();
    assert_eq!(content(&store, &id), here);
    assert!(item(&store, &id, "sb").is_some());
}

// ---------------------------------------------------------------------------------------------
// Chaque chemin qui fait naître ou revenir un tableau (#653) : seule la création amorce

/// Tous les états d'un tableau, dans l'ordre : identifiant, attente, contenu.
fn all_states(store: &SqliteStore, id: &str) -> Vec<(String, Option<bool>, Vec<u8>)> {
    let mut ids: Vec<String> = store
        .doc_state_ids()
        .unwrap()
        .into_iter()
        .filter(|state| route_state(state).owner == id)
        .collect();
    ids.sort();
    ids.into_iter()
        .map(|state| {
            let bytes = held_state(store, &state);
            (state.clone(), store.doc_awaiting(&state).unwrap(), bytes)
        })
        .collect()
}

/// Duplication et modèle : l'interface crée une page, puis lui donne son contenu entier
/// (`pages_create`, `pages_update`). Le tableau obtenu est un tableau créé ici : ses états à lui,
/// posés à sa création, qui portent tout son contenu ; rien de l'original.
#[test]
fn a_board_duplicated_or_made_from_a_template_is_a_new_board_held_from_its_creation() {
    let (a, original) = held(sample());
    let before = all_states(&a, &original);
    let copy = board(&a);
    assert_eq!(a.doc_awaiting(&copy).unwrap(), Some(false), "tenu avant tout contenu");
    set(&a, &copy, content(&a, &original));
    assert_eq!(content(&a, &copy), content(&a, &original));
    let states: Vec<(String, Option<bool>)> = all_states(&a, &copy)
        .into_iter()
        .map(|(state, awaiting, _)| (state, awaiting))
        .collect();
    assert_eq!(
        states,
        [(copy.clone(), Some(false)), (format!("{copy}@0,0"), Some(false))]
    );
    assert_eq!(a.doc_content(&copy).unwrap().unwrap(), content(&a, &copy));
    assert!(!a.awaits_journal(&copy).unwrap());
    assert_eq!(all_states(&a, &original), before);
    // Un autre appareil reçoit les deux : deux tableaux, que rien ne mêle.
    let b = SqliteStore::open_in_memory().unwrap();
    send(&a, &b);
    for id in [&original, &copy] {
        b.import_whiteboard_received(&a.get_page(id).unwrap()).unwrap();
        assert!(!b.awaits_journal(id).unwrap());
        assert_eq!(content(&b, id), content(&a, id));
    }
}

/// Import d'archive (#656) : la page arrive avec ses états, ceux de l'appareil qui l'a exportée.
/// Le tableau n'est pas amorcé : il est tenu par ces états-là, s'écrit aussitôt, et ce que
/// l'appareil d'origine écrit ensuite s'y fusionne sans rien doubler. Les essais de l'archive,
/// dont celle qui n'a pas d'états (le tableau attend), sont dans `archive/states_tests.rs`.
#[test]
fn a_board_brought_by_an_archive_is_held_by_the_states_of_the_device_that_made_it() {
    let (a, id) = held(one_note("Idée"));
    let files = tempfile::tempdir().unwrap();
    let mut archive = std::io::Cursor::new(Vec::new());
    crate::archive::export(&a, &[], files.path(), "Inkoi test", &mut archive).unwrap();
    archive.set_position(0);
    let b = SqliteStore::open_in_memory().unwrap();
    let report = crate::archive::import(&b, files.path(), &|_| true, "Données importées", None, archive).unwrap();
    assert_eq!((report.pages, report.whiteboards_held), (1, 1));
    assert_eq!(b.get_page(&id).unwrap().kind, PageKind::Whiteboard);
    assert_eq!(content(&b, &id), content(&a, &id), "il se lit");
    assert_eq!(
        all_states(&b, &id),
        all_states(&a, &id),
        "les mêmes états, aucun amorcé ici"
    );
    assert!(!b.awaits_journal(&id).unwrap());
    // Les deux appareils continuent chacun de son côté, puis s'échangent leurs journaux.
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)]);
    write(&a, &id, vec![stroke("sa", 320.0, 320.0)]);
    remove(&a, &id, "s1");
    exchange(&a, &b);
    assert_eq!(content(&a, &id)["items"], content(&b, &id)["items"]);
    assert!(item(&b, &id, "sa").is_some() && item(&a, &id, "sb").is_some());
    assert!(
        items_named(&b, &id, "s1").is_empty(),
        "ce que A a effacé l'est ici aussi"
    );
    assert_eq!(items_named(&a, &id, "n1").len(), 1, "rien n'est doublé");
}

/// Retour de la corbeille d'un tableau créé ici : ses états l'ont attendu, aucun n'est amorcé
/// ni remplacé, et il s'écrit aussitôt.
#[test]
fn a_board_created_here_back_from_the_trash_keeps_its_states() {
    let (a, id) = held(sample());
    let before = all_states(&a, &id);
    assert_eq!(before.len(), 2);
    a.trash_page(&id).unwrap();
    assert_eq!(all_states(&a, &id), before, "ses états restent pendant la corbeille");
    a.trash_restore(&id, None).unwrap();
    assert_eq!(all_states(&a, &id), before);
    assert!(!a.awaits_journal(&id).unwrap());
    write(&a, &id, vec![stroke("sa", 150.0, 150.0)]);
    assert_eq!(state_ids(&a, &format!("{id}@0,0")), ["s1", "sa"]);
    // Créé, jamais écrit, mis à la corbeille puis restauré : toujours tenu.
    let blank = board(&a);
    a.trash_page(&blank).unwrap();
    a.trash_restore(&blank, None).unwrap();
    assert_eq!(a.doc_awaiting(&blank).unwrap(), Some(false));
    write(&a, &blank, vec![stroke("s1", 10.0, 10.0)]);
}

/// Retour de la corbeille d'un tableau qui n'a pas d'état (mis à la corbeille par une version
/// d'avant ce lot, ou venu d'une archive) : il revient comme il est parti, et il attend.
#[test]
fn a_board_trashed_without_a_state_comes_back_awaiting() {
    let (source, id) = held(sample());
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_page(&source.get_page(&id).unwrap()).unwrap();
    b.trash_page(&id).unwrap();
    b.trash_restore(&id, None).unwrap();
    assert_eq!(content(&b, &id), content(&source, &id));
    assert!(all_states(&b, &id).is_empty(), "rien n'est amorcé au retour");
    assert!(b.awaits_journal(&id).unwrap());
    assert!(refused(&b, &id, vec![stroke("sb", 160.0, 160.0)]));
}

/// Version restaurée sur place : une écriture ordinaire dans les états du tableau. Restaurée
/// comme copie : un tableau créé ici, tenu dès sa création.
#[test]
fn a_version_restored_in_place_or_as_a_copy_never_leaves_a_board_without_its_states() {
    let (a, id) = held(one_note("Idée"));
    let version = a.create_version(&id, VersionOrigin::Manual, Some("avant")).unwrap().id;
    write(&a, &id, vec![stroke("sa", 150.0, 150.0)]);
    remove(&a, &id, "n1");
    let before: Vec<String> = all_states(&a, &id).into_iter().map(|(state, ..)| state).collect();
    a.restore_version(&version).unwrap();
    let after: Vec<String> = all_states(&a, &id).into_iter().map(|(state, ..)| state).collect();
    assert_eq!(after, before, "les mêmes états, aucun amorcé");
    assert!(item(&a, &id, "n1").is_some() && item(&a, &id, "sa").is_none());
    assert_eq!(a.doc_content(&id).unwrap().unwrap(), content(&a, &id));
    // La copie : un autre tableau, avec ses propres états.
    let copy = a.restore_version_as_copy(&version, None).unwrap().id;
    assert_ne!(copy, id);
    assert_eq!(a.doc_awaiting(&copy).unwrap(), Some(false));
    assert_eq!(a.doc_content(&copy).unwrap().unwrap(), content(&a, &copy));
    assert_eq!(content(&a, &copy)["items"], content(&a, &id)["items"]);
    // Un tableau qui attend ne se restaure pas sur place (aucune écriture), mais sa version se
    // restaure comme copie : c'est une autre sortie de l'attente.
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    let kept = b.create_version(&id, VersionOrigin::Manual, None).unwrap().id;
    assert!(matches!(b.restore_version(&kept), Err(CoreError::AwaitingJournal(_))));
    let sister = b.restore_version_as_copy(&kept, None).unwrap().id;
    assert_eq!(b.doc_awaiting(&sister).unwrap(), Some(false));
    assert!(b.awaits_journal(&id).unwrap() && !b.awaits_journal(&sister).unwrap());
}

// --- Texte riche (#703) ------------------------------------------------------------------------

/// Un post-it dont le texte porte un lien vers `page`, `text` en clair à côté.
fn linking_note(id: &str, x: f64, page: &str) -> Value {
    json!({
        "id": id, "type": "note", "z": "a0", "x": x, "y": 0, "width": 200, "height": 200,
        "hue": "yellow", "text": "Voir le plan",
        "rich": [{ "list": "bullet", "runs": [{ "text": "Voir " }, { "text": "le plan", "bold": true, "link": { "page": page } }] }],
    })
}

#[test]
fn the_pages_cited_in_a_note_follow_each_write() {
    let (store, board) = held(json!({ "schema": 1, "background": "dots", "items": [] }));
    let far = 3.0 * whiteboard::REGION_SIZE;
    write(
        &store,
        &board,
        vec![linking_note("n1", 0.0, "plan"), linking_note("n2", far, "plan")],
    );
    assert_eq!(store.backlinks("plan").unwrap(), std::slice::from_ref(&board));
    // Le texte cherché est le texte en clair.
    assert_eq!(item(&store, &board, "n1").unwrap()["text"], "Voir le plan");
    // Un seul des deux post-its perd son lien : la page reste citée par l'autre, dans sa région.
    write(
        &store,
        &board,
        vec![with(linking_note("n1", 0.0, "plan"), "rich", json!([]))],
    );
    assert_eq!(store.outgoing_links(&board).unwrap(), ["plan"]);
    // Un post-it qui vise une autre page, puis retiré.
    write(&store, &board, vec![linking_note("n2", far, "budget")]);
    assert_eq!(store.outgoing_links(&board).unwrap(), ["budget"]);
    // L'enveloppe seule (cadre, fond) ne touche pas aux liens.
    write(
        &store,
        &board,
        vec![json!({ "id": "c", "type": "frame", "x": 0, "y": 0, "width": 9, "height": 9, "title": "" })],
    );
    let light = store.get_page_light(&board).unwrap().content;
    store
        .update_page(
            &board,
            PagePatch {
                content: Some(light),
                ..PagePatch::default()
            },
        )
        .unwrap();
    assert_eq!(store.outgoing_links(&board).unwrap(), ["budget"]);
    remove(&store, &board, "n2");
    assert!(store.outgoing_links(&board).unwrap().is_empty());
}

#[test]
fn the_links_of_a_board_come_with_its_whole_content_and_from_the_trash() {
    let (store, board) = held(json!({ "schema": 1, "background": "dots", "items": [linking_note("n1", 0.0, "plan")] }));
    assert_eq!(store.outgoing_links(&board).unwrap(), ["plan"]);
    store.trash_page(&board).unwrap();
    assert!(store.backlinks("plan").unwrap().is_empty());
    store.trash_restore(&board, None).unwrap();
    assert_eq!(store.backlinks("plan").unwrap(), std::slice::from_ref(&board));
    // Reçu entier par un autre appareil, avec ses journaux.
    let other = SqliteStore::open_in_memory().unwrap();
    send(&store, &other);
    other
        .import_whiteboard_received(&store.get_page(&board).unwrap())
        .unwrap();
    assert_eq!(other.backlinks("plan").unwrap(), [board]);
}

#[test]
fn a_link_written_on_another_device_is_a_backlink_here() {
    let (a, b, board) = twins(one_note("Voir le plan"));
    write(&a, &board, vec![linking_note("n1", 0.0, "plan")]);
    exchange(&a, &b);
    assert_eq!(b.outgoing_links(&board).unwrap(), ["plan"]);
    assert_eq!(
        item(&b, &board, "n1").unwrap()["rich"],
        linking_note("n1", 0.0, "plan")["rich"]
    );
    // Déplacé loin (autre région) : le lien reste ; retiré : il part des deux côtés.
    write(
        &b,
        &board,
        vec![linking_note("n1", 3.0 * whiteboard::REGION_SIZE, "plan")],
    );
    exchange(&a, &b);
    assert_eq!(a.outgoing_links(&board).unwrap(), ["plan"]);
    remove(&b, &board, "n1");
    exchange(&a, &b);
    assert!(a.outgoing_links(&board).unwrap().is_empty());
    assert!(b.outgoing_links(&board).unwrap().is_empty());
}

#[test]
fn a_text_typed_elsewhere_keeps_the_rich_text_written_here() {
    // Une version d'avant ne connaît pas `rich` : elle change `text` et renvoie le reste tel quel.
    let (a, b, board) = twins(one_note("Voir le plan"));
    write(&a, &board, vec![linking_note("n1", 0.0, "plan")]);
    exchange(&a, &b);
    let typed = with(item(&b, &board, "n1").unwrap(), "text", json!("Voir vite le plan"));
    write(&b, &board, vec![typed]);
    exchange(&a, &b);
    for store in [&a, &b] {
        let note = item(store, &board, "n1").unwrap();
        assert_eq!(note["text"], "Voir vite le plan");
        assert_eq!(note["rich"], linking_note("n1", 0.0, "plan")["rich"]);
    }
}

#[test]
fn a_board_received_by_an_older_version_is_cited_once_updated() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    let board = {
        let store = SqliteStore::open(&path).unwrap();
        let board = board(&store);
        set(
            &store,
            &board,
            json!({ "schema": 1, "background": "dots", "items": [linking_note("n1", 0.0, "plan")] }),
        );
        // Ce que laisse une version d'avant : les objets, sans leurs liens, et une base à migrer.
        store
            .conn
            .execute_batch("DELETE FROM links; PRAGMA user_version = 32;")
            .unwrap();
        board
    };
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.backlinks("plan").unwrap(), std::slice::from_ref(&board));
    assert!(store.pending_catch_ups().unwrap().is_empty());
    assert_eq!(item(&store, &board, "n1").unwrap(), linking_note("n1", 0.0, "plan"));
}

/// Coût des liens sur un grand tableau : poser puis retirer un lien, et une écriture sans lien.
/// `cargo test --release -p inkoi-core --lib links_of_a_large_board -- --ignored --nocapture`
#[test]
#[ignore = "mesure, à lancer à la demande"]
fn links_of_a_large_board() {
    let items: Vec<Value> = (0..22_000)
        .map(|i| {
            let (x, y) = (f64::from(i % 150) * 280.0, f64::from(i / 150) * 280.0);
            let mut item = linking_note(&format!("n{i}"), x, &format!("page-{}", i % 500));
            item["y"] = json!(y);
            item
        })
        .collect();
    let (store, board) = held(json!({ "schema": 1, "background": "dots", "items": items }));
    let plain = with(linking_note("n5", 1400.0, "page-5"), "rich", json!([]));
    let time = |label: &str, item: Value| {
        let start = std::time::Instant::now();
        write(&store, &board, vec![item]);
        println!("{label} : {:?}", start.elapsed());
    };
    for _ in 0..3 {
        time("lien posé", linking_note("n5", 1400.0, "seule"));
        time("lien retiré, plus cité", plain.clone());
        time("post-it sans lien", with(plain.clone(), "hue", json!("pink")));
        time("lien posé, déjà cité ailleurs", linking_note("n5", 1400.0, "page-5"));
        time("lien retiré, encore cité", plain.clone());
    }
}
