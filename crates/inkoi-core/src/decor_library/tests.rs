//! Registre de la bibliothèque des décors (#665) : fusion, vue, opérations, écritures étrangères.

use chrono::{DateTime, Duration, TimeZone, Utc};
use serde_json::{json, Value};

use super::*;

fn at(seconds: i64) -> DateTime<Utc> {
    Utc.timestamp_opt(1_765_000_000 + seconds, 0).unwrap()
}

/// Pièce jointe fabriquée : `<n>` en fin d'UUID.
fn att(device: char, n: u32) -> String {
    format!("0000000{device}-0000-4000-8000-{n:012}.png")
}

fn image(id: &str, hash: Option<&str>, collection: &str) -> LibraryImage {
    LibraryImage {
        id: id.to_owned(),
        name: format!("Sticker {}", &id[id.len() - 7..id.len() - 4]),
        kind: "png".into(),
        collection: Some(collection.to_owned()).filter(|c| !c.is_empty()),
        tags: vec!["Fleurs".into()],
        hash: hash.map(str::to_owned),
        origin: Some("files".into()),
    }
}

/// Un zip importé sur l'appareil `device` : mêmes empreintes partout, pièces jointes à lui.
fn zip(device: char, count: u32, collection: &str) -> Vec<LibraryImage> {
    (0..count)
        .map(|n| image(&att(device, n), Some(&format!("{n:016x}")), collection))
        .collect()
}

fn add(state: &mut LibraryState, images: Vec<LibraryImage>, now: DateTime<Utc>) -> usize {
    state.apply(&LibraryChange::Add { images }, now)
}

fn ids(state: &LibraryState) -> Vec<String> {
    state.view().into_iter().map(|i| i.id).collect()
}

fn merged(parts: &[&LibraryState]) -> LibraryState {
    let mut out = LibraryState::default();
    for part in parts {
        out.merge(part);
    }
    out
}

#[test]
fn the_merge_does_not_depend_on_the_order_of_passes() {
    // Trois appareils, des ajouts, un renommage, des retraits, une réimportation.
    let mut a = LibraryState::default();
    let mut b = LibraryState::default();
    let mut c = LibraryState::default();
    add(&mut a, zip('a', 6, "Fleurs"), at(1));
    add(&mut b, zip('b', 4, "Fleurs"), at(2));
    add(&mut c, vec![image(&att('c', 90), None, "")], at(3));
    b.merge(&a);
    b.apply(
        &LibraryChange::Remove {
            // Ce que B voit : l'image 1 sous la pièce jointe de son propre import (le plus récent).
            ids: vec![att('b', 1), att('a', 5)],
        },
        at(4),
    );
    a.apply(
        &LibraryChange::RenameCollection {
            from: "Fleurs".into(),
            to: "Printemps".into(),
        },
        at(5),
    );
    c.merge(&b);
    add(
        &mut c,
        vec![image(&att('c', 5), Some(&format!("{:016x}", 5)), "Retour")],
        at(6),
    );

    let orders: [[&LibraryState; 3]; 6] = [
        [&a, &b, &c],
        [&a, &c, &b],
        [&b, &a, &c],
        [&b, &c, &a],
        [&c, &a, &b],
        [&c, &b, &a],
    ];
    let reference = merged(&orders[0]);
    for order in &orders {
        let result = merged(order);
        assert_eq!(result, reference);
        assert_eq!(result.view(), reference.view());
        // Fusionner deux fois, ou un état avec lui-même, ne change rien.
        let mut again = result.clone();
        assert!(!again.merge(&result));
        assert!(!again.merge(order[1]));
    }
    // Pas à pas aussi : A lit B, C lit A, B lit C… tous arrivent au même registre.
    let (mut a2, mut b2, mut c2) = (a.clone(), b.clone(), c.clone());
    a2.merge(&b2);
    c2.merge(&a2);
    b2.merge(&c2);
    a2.merge(&c2);
    assert_eq!((&a2, &b2), (&reference, &reference));
    assert_eq!(c2, reference);

    let view = reference.view();
    // Les deux retirés ont disparu ; le 5, réimporté ensuite, est revenu avec sa pièce jointe.
    assert!(!view.iter().any(|i| i.hash.as_deref() == Some("0000000000000001")));
    let five = view
        .iter()
        .find(|i| i.hash.as_deref() == Some("0000000000000005"))
        .unwrap();
    assert_eq!(
        (five.id.as_str(), five.collection.as_deref()),
        (att('c', 5).as_str(), Some("Retour"))
    );
    // Le renommage est fait après le zip de B : les images communes changent de collection.
    let zero = view
        .iter()
        .find(|i| i.hash.as_deref() == Some("0000000000000000"))
        .unwrap();
    assert_eq!(zero.collection.as_deref(), Some("Printemps"));
    // Pas de double : une image par empreinte, plus l'image d'avant #663.
    assert_eq!(view.len(), 4 + 1 + 1);
}

#[test]
fn two_libraries_from_the_same_zip_keep_the_same_attachment_on_both_devices() {
    // Deux appareils remplis par le même zip avant cette version : leurs images datent de
    // l'origine des temps, sous les mêmes empreintes, avec des pièces jointes différentes.
    let a = LibraryState::seeded(&zip('a', 50, "Stickers"));
    let b = LibraryState::seeded(&zip('b', 50, "Stickers"));
    let mut on_a = a.clone();
    on_a.merge(&b);
    let mut on_b = b.clone();
    on_b.merge(&a);
    assert_eq!(on_a, on_b);
    assert_eq!(on_a.view().len(), 50, "aucun double");
    // La même pièce jointe retenue des deux côtés, et dans l'ordre du zip.
    assert_eq!(ids(&on_a), ids(&on_b));
    let hashes: Vec<_> = on_a.view().into_iter().map(|i| i.hash.unwrap()).collect();
    let expected: Vec<_> = (0..50).map(|n| format!("{n:016x}")).collect();
    assert_eq!(hashes, expected);
}

#[test]
fn images_from_before_663_have_no_hash_and_are_kept_side_by_side() {
    let mut a = LibraryState::default();
    let mut b = LibraryState::default();
    add(&mut a, vec![image(&att('a', 1), None, "")], at(1));
    add(&mut b, vec![image(&att('b', 1), None, "")], at(1));
    a.merge(&b);
    // Sans empreinte, rien ne dit qu'elles sont la même image : les deux restent.
    assert_eq!(ids(&a), vec![att('a', 1), att('b', 1)]);
    // Une même pièce jointe des deux côtés n'en fait qu'une.
    let mut c = LibraryState::default();
    add(&mut c, vec![image(&att('a', 1), None, "")], at(3));
    c.merge(&a);
    assert_eq!(c.view().len(), 2);
}

#[test]
fn a_removed_image_does_not_come_back_but_a_reimported_one_does() {
    let mut a = LibraryState::default();
    add(&mut a, zip('a', 3, "Fleurs"), at(10));
    let mut b = a.clone();
    // A retire la collection ; B, hors ligne, la gardait.
    a.apply(&LibraryChange::RemoveCollection { name: "Fleurs".into() }, at(20));
    let mut on_b = b.clone();
    on_b.merge(&a);
    assert!(on_b.view().is_empty(), "retirée sur A, elle disparaît de B");
    // B la renomme pendant ce temps : un renommage ne la fait pas revenir.
    b.apply(
        &LibraryChange::RenameCollection {
            from: "Fleurs".into(),
            to: "Été".into(),
        },
        at(30),
    );
    let mut on_a = a.clone();
    on_a.merge(&b);
    assert!(on_a.view().is_empty());
    // Réimportée sur B après le retrait (même si l'horloge de B retarde) : elle revient partout,
    // avec les pièces jointes du nouvel import.
    on_b.merge(&b);
    add(&mut on_b, zip('b', 3, "Fleurs"), at(5));
    assert_eq!(ids(&on_b), (0..3).map(|n| att('b', n)).collect::<Vec<_>>());
    on_a.merge(&on_b);
    assert_eq!(ids(&on_a), ids(&on_b));
}

#[test]
fn simultaneous_additions_offline_are_all_kept() {
    let base = {
        let mut s = LibraryState::default();
        add(&mut s, zip('a', 2, "Fleurs"), at(1));
        s
    };
    let (mut a, mut b) = (base.clone(), base.clone());
    add(
        &mut a,
        (10..13)
            .map(|n| image(&att('a', n), Some(&format!("a{n:015x}")), "Fleurs"))
            .collect(),
        at(5),
    );
    add(
        &mut b,
        (20..24)
            .map(|n| image(&att('b', n), Some(&format!("b{n:015x}")), "Fleurs"))
            .collect(),
        at(5),
    );
    // B retire une image commune ; A en ajoute une à la même collection au même moment.
    b.apply(&LibraryChange::Remove { ids: vec![att('a', 0)] }, at(6));
    a.merge(&b);
    assert_eq!(a.view().len(), 2 + 3 + 4 - 1);
}

#[test]
fn the_last_rename_wins() {
    let mut a = LibraryState::default();
    add(&mut a, zip('a', 2, "Fleurs"), at(1));
    let mut b = a.clone();
    let rename = |s: &mut LibraryState, to: &str, when| {
        s.apply(
            &LibraryChange::RenameCollection {
                from: "Fleurs".into(),
                to: to.into(),
            },
            when,
        )
    };
    rename(&mut a, "Printemps", at(10));
    rename(&mut b, "Été", at(12));
    a.merge(&b);
    b.merge(&a);
    assert_eq!(a, b);
    assert!(a.view().iter().all(|i| i.collection.as_deref() == Some("Été")));
}

#[test]
fn a_seeded_library_gives_way_to_a_dated_removal() {
    // A est à jour et a retiré une image ; B la gardait dans une bibliothèque d'avant.
    let mut a = LibraryState::seeded(&zip('a', 2, "Fleurs"));
    a.apply(&LibraryChange::Remove { ids: vec![att('a', 1)] }, at(1));
    let mut b = LibraryState::seeded(&zip('b', 2, "Fleurs"));
    b.merge(&a);
    assert_eq!(b.view().len(), 1);
}

#[test]
fn additions_stop_at_the_ceiling_but_a_merge_keeps_everything() {
    let mut a = LibraryState::default();
    assert_eq!(add(&mut a, zip('a', 4990, "Grand"), at(1)), 4990);
    let more: Vec<_> = (0..20)
        .map(|n| image(&att('c', n), Some(&format!("c{n:015x}")), "Plus"))
        .collect();
    assert_eq!(add(&mut a, more, at(2)), 10, "rien au-delà de 5 000 ici");
    assert_eq!(a.view().len(), MAX_IMAGES);
    let mut b = LibraryState::default();
    add(
        &mut b,
        (0..300)
            .map(|n| image(&att('b', n), Some(&format!("b{n:015x}")), "Autre"))
            .collect(),
        at(3),
    );
    a.merge(&b);
    // La réunion de deux bibliothèques n'est pas coupée : rien ne disparaît en silence.
    assert_eq!(a.view().len(), MAX_IMAGES + 300);
    assert_eq!(add(&mut a, vec![image(&att('d', 1), None, "")], at(4)), 0);
}

#[test]
fn duplicates_and_invalid_images_are_not_added() {
    let mut a = LibraryState::default();
    let images = vec![
        image(&att('a', 1), Some("00000000000000aa"), "Fleurs"),
        // Même empreinte, autre pièce jointe : le même fichier d'origine.
        image(&att('a', 2), Some("00000000000000aa"), "Fleurs"),
        // Même pièce jointe sous une autre empreinte.
        image(&att('a', 1), Some("00000000000000bb"), "Fleurs"),
        LibraryImage {
            id: "../secret".into(),
            ..image(&att('a', 3), None, "")
        },
        LibraryImage {
            kind: "gif".into(),
            ..image(&att('a', 4), None, "")
        },
        LibraryImage {
            collection: Some("  Très\u{0007}  longue\ncollection ".repeat(4)),
            tags: vec![" ".into(), "Bleu".into()],
            hash: Some("PAS-UNE-EMPREINTE".into()),
            origin: Some("web".into()),
            ..image(&att('a', 5), None, "")
        },
    ];
    assert_eq!(add(&mut a, images, at(1)), 2);
    let view = a.view();
    let cleaned = &view[1];
    assert_eq!(cleaned.collection.as_deref().map(|c| c.chars().count()), Some(60));
    assert!(cleaned
        .collection
        .as_deref()
        .unwrap()
        .starts_with("Très longue collection Très"));
    assert_eq!(
        (cleaned.tags.clone(), cleaned.hash.clone(), cleaned.origin.clone()),
        (vec!["Bleu".to_owned()], None, None)
    );
    // Reçue d'un autre appareil sous une autre clé (sans empreinte là-bas), la même pièce jointe
    // reste une seule image dans la vue.
    let mut b = LibraryState::default();
    add(&mut b, vec![image(&att('a', 1), None, "")], at(2));
    a.merge(&b);
    assert_eq!(a.entries.len(), 3);
    assert_eq!(ids(&a), vec![att('a', 1), att('a', 5)]);
}

#[test]
fn a_received_file_is_read_with_care() {
    let mut a = LibraryState::default();
    add(&mut a, zip('a', 3, "Fleurs"), at(1));
    let mut value = serde_json::to_value(&a).unwrap();
    // Une entrée mal formée est écartée, le reste se lit.
    value["entries"]
        .as_array_mut()
        .unwrap()
        .push(json!({ "key": "h:zz", "id": "x" }));
    value["entries"].as_array_mut().unwrap().push(json!({
        "key": "i:autre", "added": { "at": 1 }, "id": att('a', 9), "kind": "png",
        "fields": { "at": 1, "name": "clé qui ne dit pas sa pièce jointe" }
    }));
    assert_eq!(LibraryState::read(&value).unwrap(), a);
    // Un format plus récent n'est pas lu ; un fichier sans entrées non plus.
    assert_eq!(
        LibraryState::read(&json!({ "format": 2, "entries": [] })),
        Err(Refusal::Newer)
    );
    assert_eq!(LibraryState::read(&json!({ "format": 1 })), Err(Refusal::Damaged));
    assert_eq!(LibraryState::read(&json!([1, 2])), Err(Refusal::Damaged));
    let many = vec![Value::Null; MAX_ENTRIES + 1];
    assert_eq!(
        LibraryState::read(&json!({ "format": 1, "entries": many })),
        Err(Refusal::Damaged)
    );
}

#[test]
fn fields_of_a_newer_version_are_kept_and_republished() {
    let mut a = LibraryState::default();
    add(&mut a, zip('a', 1, "Fleurs"), at(1));
    let mut value = serde_json::to_value(&a).unwrap();
    value["entries"][0]["fields"]["color"] = json!("bleu");
    value["entries"][0]["pinned"] = json!(true);
    let newer = LibraryState::read(&value).unwrap();
    let mut b = LibraryState::default();
    b.merge(&newer);
    let out = serde_json::to_value(&b).unwrap();
    assert_eq!(out["entries"][0]["fields"]["color"], "bleu");
    assert_eq!(out["entries"][0]["pinned"], true);
}

// ── Dans la base ─────────────────────────────────────────────────────────────

fn store() -> SqliteStore {
    SqliteStore::open_in_memory().unwrap()
}

fn view_of(store: &SqliteStore) -> Vec<LibraryImage> {
    serde_json::from_value(store.get_setting(LIBRARY_KEY).unwrap().unwrap_or(json!([]))).unwrap()
}

fn changes(store: &SqliteStore) -> u64 {
    store.conn.total_changes()
}

#[test]
fn an_older_library_becomes_the_register_without_changing() {
    let s = store();
    let before: Vec<Value> = zip('a', 3, "Fleurs")
        .into_iter()
        .map(|i| serde_json::to_value(i).unwrap())
        .chain([json!({ "id": att('a', 7), "name": "Fougère", "kind": "svg" })])
        .collect();
    s.set_setting(LIBRARY_KEY, &Value::Array(before.clone())).unwrap();
    s.decor_library_merge(&[], at(1)).unwrap();
    assert_eq!(s.get_setting(LIBRARY_KEY).unwrap().unwrap(), Value::Array(before));
    let (state, _) = s.decor_library_state(at(2)).unwrap();
    assert!(
        state.entries.values().all(|e| e.added.at == 0),
        "daté de l'origine des temps"
    );
}

#[test]
fn a_pass_without_change_writes_nothing() {
    let s = store();
    s.decor_library_change(
        &LibraryChange::Add {
            images: zip('a', 50, "Fleurs"),
        },
        at(1),
    )
    .unwrap();
    let (other, _) = {
        let o = store();
        o.decor_library_change(
            &LibraryChange::Add {
                images: zip('b', 5, "Autre"),
            },
            at(2),
        )
        .unwrap();
        o.decor_library_state(at(2)).unwrap()
    };
    assert!(
        s.decor_library_merge(std::slice::from_ref(&other), at(3))
            .unwrap()
            .changed
    );
    let written = changes(&s);
    assert!(!s.decor_library_merge(&[], at(4)).unwrap().changed);
    assert!(!s.decor_library_merge(&[other], at(5)).unwrap().changed);
    assert_eq!(changes(&s), written, "aucune écriture");
}

#[test]
fn a_list_written_without_the_register_removes_nothing() {
    let s = store();
    s.decor_library_change(
        &LibraryChange::Add {
            images: zip('a', 3, "Fleurs"),
        },
        at(1),
    )
    .unwrap();
    // Une liste écrite telle quelle (archive reprise, code d'avant) : une image manque, une autre
    // est nouvelle, une troisième a changé de nom.
    let mut list = zip('a', 3, "Fleurs");
    list.remove(0);
    list[0].name = "Renommée".into();
    list.push(image(&att('z', 1), None, "Neuve"));
    s.set_setting(LIBRARY_KEY, &serde_json::to_value(&list).unwrap())
        .unwrap();
    s.decor_library_merge(&[], at(2)).unwrap();
    let view = view_of(&s);
    assert_eq!(view.len(), 4, "l'image absente de la liste est remise");
    assert_eq!(view[1].name, "Renommée");
    assert_eq!(view[3].id, att('z', 1));
}

#[test]
fn an_operation_applies_to_the_library_as_it_is_now() {
    // L'interface ajoute pendant qu'un passage apporte la bibliothèque d'un autre appareil :
    // aucune des deux écritures n'efface l'autre.
    let s = store();
    s.decor_library_change(
        &LibraryChange::Add {
            images: zip('a', 2, "Fleurs"),
        },
        at(1),
    )
    .unwrap();
    let other = {
        let o = store();
        o.decor_library_change(
            &LibraryChange::Add {
                images: zip('b', 5, "Autre"),
            },
            at(1),
        )
        .unwrap();
        o.decor_library_state(at(1)).unwrap().0
    };
    s.decor_library_merge(&[other], at(2)).unwrap();
    let out = s
        .decor_library_change(
            &LibraryChange::Add {
                images: vec![image(&att('a', 40), Some("0000000000000040"), "Fleurs")],
            },
            at(3),
        )
        .unwrap();
    assert_eq!(out.added, 1);
    assert_eq!(out.images.len(), 2 + 3 + 1, "les cinq de B moins les deux communes");
    assert_eq!(view_of(&s), out.images);
    // Un retrait ne vise que ce que l'interface nomme.
    let out = s
        .decor_library_change(
            &LibraryChange::Remove {
                ids: vec![att('a', 40)],
            },
            at(4),
        )
        .unwrap();
    assert_eq!(out.images.len(), 5);
}

#[test]
fn the_register_is_not_cited_but_an_unread_library_holds_everything() {
    let s = store();
    let dir = tempfile::TempDir::new().unwrap();
    let old = |id: &str| {
        let path = dir.path().join(id);
        std::fs::write(&path, b"png").unwrap();
        let past = std::time::SystemTime::now() - std::time::Duration::from_secs(60 * 86_400);
        std::fs::File::options()
            .write(true)
            .open(&path)
            .unwrap()
            .set_modified(past)
            .unwrap();
    };
    let kept = att('a', 1);
    let gone = att('a', 2);
    old(&kept);
    old(&gone);
    s.decor_library_change(
        &LibraryChange::Add {
            images: vec![image(&kept, None, "Fleurs"), image(&gone, None, "Fleurs")],
        },
        at(1),
    )
    .unwrap();
    s.decor_library_change(
        &LibraryChange::Remove {
            ids: vec![gone.clone()],
        },
        at(2),
    )
    .unwrap();
    let status = |id: &str| {
        let inventory = s.attachment_inventory(dir.path()).unwrap();
        inventory.files.iter().find(|f| f.id == id).unwrap().status
    };
    assert_eq!(status(&kept), crate::citations::AttachmentStatus::Cited);
    // Retirée de la bibliothèque, elle n'est plus citée : le registre qui la garde ne compte pas.
    assert_eq!(status(&gone), crate::citations::AttachmentStatus::Orphan);
    // La bibliothèque d'un autre appareil ne se lit pas encore : rien n'est dit orphelin.
    s.decor_library_unread(vec!["b".repeat(32)]).unwrap();
    assert_eq!(status(&gone), crate::citations::AttachmentStatus::Unknown);
    let holds = s.attachment_holds(std::slice::from_ref(&gone)).unwrap();
    assert_eq!(holds.of(&gone), None);
    let inventory = s.attachment_inventory(dir.path()).unwrap();
    assert_eq!(inventory.unreadable.len(), 1);
    assert_eq!(inventory.unreadable[0].title, LIBRARY_KEY);
    s.decor_library_unread(Vec::new()).unwrap();
    assert_eq!(status(&gone), crate::citations::AttachmentStatus::Orphan);
}

#[test]
fn the_clock_goes_after_everything_known() {
    let mut a = LibraryState::default();
    add(&mut a, zip('a', 1, "Fleurs"), at(1000));
    // Une horloge en retard ne fait pas passer une opération d'ici avant ce qu'elle suit.
    assert!(a.clock(at(0)) > at(1000).timestamp_millis());
    assert_eq!(a.clock(at(2000)), at(2000).timestamp_millis());
    let _ = Duration::zero();
}

fn standins_of(store: &SqliteStore) -> Option<Standins> {
    store.standins().unwrap()
}

#[test]
fn a_dropped_copy_is_held_here_until_its_double_arrives() {
    let s = store();
    let hash = "00000000000000aa";
    s.decor_library_change(
        &LibraryChange::Add {
            images: vec![image(&att('a', 1), Some(hash), "Fleurs")],
        },
        at(1),
    )
    .unwrap();
    // Le même fichier, importé plus tard sur B : sa pièce jointe est retenue.
    let mut b = LibraryState::default();
    add(&mut b, vec![image(&att('b', 1), Some(hash), "Fleurs")], at(2));
    s.decor_library_merge(&[b], at(3)).unwrap();
    assert_eq!(view_of(&s)[0].id, att('b', 1));
    let held = BTreeMap::from([(att('b', 1), vec![att('a', 1)])]);
    assert_eq!(standins_of(&s), Some(held));
    // Remplacée à son tour avant d'être arrivée (C, plus tard encore) : la copie d'ici reste
    // tenue, avec celle de B, qui a pu arriver entre-temps.
    let mut c = LibraryState::default();
    add(&mut c, vec![image(&att('c', 1), Some(hash), "Fleurs")], at(4));
    s.decor_library_merge(&[c], at(5)).unwrap();
    let held = BTreeMap::from([(att('c', 1), vec![att('a', 1), att('b', 1)])]);
    assert_eq!(standins_of(&s), Some(held));
    // Rien de cela n'est publié.
    let (state, _) = s.decor_library_state(at(6)).unwrap();
    assert!(!serde_json::to_string(&state).unwrap().contains(&att('a', 1)));
    // Arrivée de la retenue : oubliée, la ligne disparaît.
    s.decor_library_arrived(|id| id == att('c', 1)).unwrap();
    assert_eq!(standins_of(&s), None);
    assert_eq!(s.get_setting(STANDINS_KEY).unwrap(), None);
    // Un passage sans double ne lit qu'une ligne absente et n'écrit rien.
    let before = changes(&s);
    s.decor_library_merge(&[], at(7)).unwrap();
    s.decor_library_arrived(|_| true).unwrap();
    assert_eq!(changes(&s), before);
}

#[test]
fn a_held_copy_is_forgotten_with_its_image() {
    let s = store();
    let hash = "00000000000000aa";
    s.decor_library_change(
        &LibraryChange::Add {
            images: vec![image(&att('a', 1), Some(hash), "Fleurs")],
        },
        at(1),
    )
    .unwrap();
    let mut b = LibraryState::default();
    add(&mut b, vec![image(&att('b', 1), Some(hash), "Fleurs")], at(2));
    s.decor_library_merge(&[b], at(3)).unwrap();
    assert!(standins_of(&s).is_some());
    s.decor_library_change(&LibraryChange::Remove { ids: vec![att('b', 1)] }, at(4))
        .unwrap();
    assert_eq!(standins_of(&s), None, "retirée : sa copie redevient un double");
}

fn entry_json(removed: Option<i64>, extra: Option<(&str, &str)>) -> Value {
    let mut entry = json!({
        "key": "h:00000000000000aa",
        "added": { "at": 5, "seq": 0 },
        "id": att('a', 1),
        "kind": "png",
        "fields": { "at": 5, "seq": 0, "name": "Rose" },
    });
    if let Some(at) = removed {
        entry["removed"] = json!({ "at": at, "seq": 0 });
    }
    if let Some((name, value)) = extra {
        entry[name] = json!(value);
    }
    json!({ "format": 1, "entries": [entry] })
}

#[test]
fn at_the_same_date_the_removal_wins() {
    let same = LibraryState::read(&entry_json(Some(5), None)).unwrap();
    assert!(same.view().is_empty(), "ajout et retrait à la même date : retirée");
    let after = LibraryState::read(&entry_json(Some(4), None)).unwrap();
    assert_eq!(after.view().len(), 1);
}

#[test]
fn fields_of_a_newer_version_on_an_entry_are_merged() {
    let mut own = LibraryState::read(&entry_json(None, None)).unwrap();
    let newer = LibraryState::read(&entry_json(None, Some(("halo", "doux")))).unwrap();
    assert!(own.merge(&newer), "un champ inconnu reçu change le registre");
    let entry = own.entries.values().next().unwrap();
    assert_eq!(entry.extra.get("halo"), Some(&json!("doux")));
    // Et il est republié tel quel.
    assert!(serde_json::to_string(&own).unwrap().contains("\"halo\":\"doux\""));
    // À valeurs différentes, la même des deux côtés quel que soit l'ordre.
    let other = LibraryState::read(&entry_json(None, Some(("halo", "vif")))).unwrap();
    let mut one = newer.clone();
    one.merge(&other);
    let mut two = other.clone();
    two.merge(&newer);
    assert_eq!(one, two);
}
