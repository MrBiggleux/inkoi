//! L'archive emporte les états Yjs des tableaux blancs (#656, ADR 0023 § 4) : essais du cœur.
//! Les vrais passages de synchronisation (appareil restauré qui rejoint un coffre, archive plus
//! ancienne que le coffre) sont dans `crates/inkoi-sync/tests/whiteboard_archive.rs`.

use std::io::{Cursor, Read, Write};

use serde_json::{json, Value};
use zip::write::SimpleFileOptions;

use super::*;
use crate::versions::VersionOrigin;
use crate::whiteboard::tests::{board, note, sample, stroke};
use crate::whiteboard::WhiteboardWrite;
use crate::ydoc;
use crate::{NewPage, PagePatch};

/// Archive d'une version publiée d'avant ce lot (0.2.0-beta.15, commit `7ebb19d`) : un dossier,
/// un document, un carnet et un tableau tenu en Yjs là où elle a été faite. Elle n'en porte que
/// la page. Écrite par `tests/fixtures/generer_archive_avant_656.rs`, jamais régénérée.
const BEFORE: &[u8] = include_bytes!("../../tests/fixtures/archive-avant-656.zip");

/// Archive au format 2 écrite par ce lot (`INKOI_BLESS=1`, essai
/// `the_archive_shared_with_the_interface_is_imported_held`) : un document et un tableau, avec ses
/// états. Lue aussi par l'interface (`src/lib/archive.test.ts`) et par le code d'avant
/// (`tests/fixtures/sonde_archive_avant_656.rs`).
const WITH_STATES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/archive-avec-etats.zip");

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

/// Ce que fera la vue : des objets écrits ou retirés par `whiteboards_write`.
fn write(store: &SqliteStore, id: &str, items: Vec<Value>, removed: &[&str]) {
    try_write(store, id, items, removed).unwrap();
}

fn try_write(store: &SqliteStore, id: &str, items: Vec<Value>, removed: &[&str]) -> crate::Result<()> {
    let write = WhiteboardWrite {
        items,
        removed: removed.iter().map(|id| (*id).to_owned()).collect(),
        ..WhiteboardWrite::default()
    };
    store.whiteboard_write(id, write).map(|_| ())
}

/// Vrai si un tracé posé en `(x, y)` est refusé parce que le tableau, ou cette région, attend.
/// Accepté, il est retiré : l'essai ne laisse rien sur le tableau.
fn refused(store: &SqliteStore, id: &str, x: f64, y: f64) -> bool {
    match try_write(store, id, vec![stroke("essai", x, y)], &[]) {
        Err(CoreError::AwaitingJournal(_)) => true,
        written => {
            written.unwrap();
            write(store, id, vec![], &["essai"]);
            false
        }
    }
}

fn content(store: &SqliteStore, id: &str) -> Value {
    store.get_page(id).unwrap().content
}

fn item(store: &SqliteStore, id: &str, item: &str) -> Option<Value> {
    content(store, id)["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == item)
        .cloned()
}

/// Combien d'objets portent cet identifiant : 1, ou quelque chose a été doublé.
fn named(store: &SqliteStore, id: &str, item: &str) -> usize {
    content(store, id)["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|i| i["id"] == item)
        .count()
}

/// Un tableau créé ici, donc tenu en Yjs : [`sample`], plus un tracé dans une autre région, écrit
/// comme le fera la vue (il laisse une mise à jour en attente).
fn held() -> (SqliteStore, String) {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    write(&store, &id, vec![stroke("s2", 5100.0, -2900.0)], &[]);
    (store, id)
}

fn document(store: &SqliteStore, text: &str) -> String {
    let id = store
        .create_page(NewPage {
            parent_id: None,
            title: "Compte rendu".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    set(
        store,
        &id,
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] }),
    );
    id
}

fn exported(store: &SqliteStore) -> Vec<u8> {
    let files = tempfile::tempdir().unwrap();
    let mut archive = Cursor::new(Vec::new());
    export(store, &[], files.path(), "Inkoi test", &mut archive).unwrap();
    archive.into_inner()
}

fn imported(store: &SqliteStore, archive: &[u8]) -> ImportReport {
    let files = tempfile::tempdir().unwrap();
    import(
        store,
        files.path(),
        &|_| true,
        "Données importées",
        None,
        Cursor::new(archive.to_vec()),
    )
    .unwrap()
}

/// États du tableau en base : identifiant, attente, état entier (mises à jour en attente
/// fusionnées).
fn states(store: &SqliteStore, id: &str) -> Vec<(String, Option<bool>, Vec<u8>)> {
    let mut ids: Vec<String> = store
        .doc_state_ids()
        .unwrap()
        .into_iter()
        .filter(|state| route_state(state).owner == id)
        .collect();
    ids.sort();
    ids.into_iter()
        .map(|state| {
            let bytes = store.read_doc_state(&state).unwrap().unwrap().state;
            // Réencodé depuis un document : deux états égaux ont les mêmes octets.
            let bytes = ydoc::apply(&bytes, &[]).unwrap();
            (state.clone(), store.doc_awaiting(&state).unwrap(), bytes)
        })
        .collect()
}

fn state_names(store: &SqliteStore, id: &str) -> Vec<(String, Option<bool>)> {
    states(store, id)
        .into_iter()
        .map(|(state, awaiting, _)| (state, awaiting))
        .collect()
}

/// Fichiers de l'archive, dans l'ordre : nom et contenu.
fn files(archive: &[u8]) -> Vec<(String, Vec<u8>)> {
    let mut zip = zip::ZipArchive::new(Cursor::new(archive)).unwrap();
    (0..zip.len())
        .map(|index| {
            let mut file = zip.by_index(index).unwrap();
            let mut data = Vec::new();
            file.read_to_end(&mut data).unwrap();
            (file.name().unwrap().into_owned(), data)
        })
        .collect()
}

fn names(archive: &[u8]) -> Vec<String> {
    files(archive).into_iter().map(|(name, _)| name).collect()
}

fn file(archive: &[u8], name: &str) -> Option<Vec<u8>> {
    files(archive)
        .into_iter()
        .find(|(n, _)| n == name)
        .map(|(_, data)| data)
}

fn json_file(archive: &[u8], name: &str) -> Value {
    serde_json::from_slice(&file(archive, name).unwrap_or_else(|| panic!("{name} manque"))).unwrap()
}

fn index(archive: &[u8]) -> Vec<ArchiveState> {
    file(archive, STATES_INDEX).map_or_else(Vec::new, |data| serde_json::from_slice(&data).unwrap())
}

/// L'archive réécrite : `edit` change un fichier, ou le retire (`None`).
fn rewritten(archive: &[u8], mut edit: impl FnMut(&str, Vec<u8>) -> Option<Vec<u8>>) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files(archive) {
        if let Some(data) = edit(&name, data) {
            zip.start_file(name, SimpleFileOptions::default()).unwrap();
            zip.write_all(&data).unwrap();
        }
    }
    zip.finish().unwrap().into_inner()
}

/// L'archive, un fichier JSON réécrit par `edit`.
fn with_json(archive: &[u8], name: &str, edit: impl Fn(&mut Value)) -> Vec<u8> {
    rewritten(archive, |file, data| {
        if file != name {
            return Some(data);
        }
        let mut value: Value = serde_json::from_slice(&data).unwrap();
        edit(&mut value);
        Some(serde_json::to_vec(&value).unwrap())
    })
}

/// L'archive, le fichier de l'état `state` remplacé par `data` ; `sized` : l'index dit la
/// nouvelle taille.
fn with_state(archive: &[u8], state: &str, data: &[u8], sized: bool) -> Vec<u8> {
    let entry = index(archive).into_iter().find(|entry| entry.id == state).unwrap();
    let swapped = rewritten(archive, |file, old| {
        Some(if file == entry.file { data.to_vec() } else { old })
    });
    if !sized {
        return swapped;
    }
    with_json(&swapped, STATES_INDEX, |index| {
        for row in index.as_array_mut().unwrap() {
            if row["id"] == state {
                row["size"] = json!(data.len());
            }
        }
    })
}

/// La même archive sans ses états, à la version 1 : celle qu'écrit une version d'avant, le moteur
/// de démonstration ou l'ancienne version web.
fn without_states(archive: &[u8]) -> Vec<u8> {
    let stripped = rewritten(archive, |file, data| {
        (file != STATES_INDEX && !file.starts_with("states/")).then_some(data)
    });
    with_json(&stripped, "manifest.json", |manifest| {
        manifest["version"] = json!(FIRST_VERSION);
        manifest.as_object_mut().unwrap().remove("states");
    })
}

/// Ce que `from` a écrit arrive chez `to`, comme par le journal du coffre.
fn send(from: &SqliteStore, to: &SqliteStore) {
    for push in from.doc_pushes().unwrap() {
        to.apply_remote_doc(&push.page_id, &push.update).unwrap();
        from.doc_published(&push).unwrap();
    }
}

/// Une ligne de `doc_states` : identifiant, état, ce que le coffre en a, à publier, attente.
type StateRow = (String, Vec<u8>, Vec<u8>, i64, bool);

/// Une archive abîmée : le cas, l'archive, les états écartés attendus, et si l'enveloppe est
/// reposée.
type Case = (&'static str, Vec<u8>, Vec<(String, StateRejection)>, bool);

fn rejected(report: &ImportReport) -> Vec<(String, Option<String>, StateRejection)> {
    report
        .states_rejected
        .iter()
        .map(|r| (r.state.clone(), r.page.clone(), r.reason))
        .collect()
}

// ---------------------------------------------------------------------------------------------
// Aller et retour

/// **Le critère de l'issue.** Un tableau créé ici, exporté, supprimé définitivement puis restauré
/// de l'archive, sans synchronisation : il n'attend pas, s'écrit, et a le même contenu, avec les
/// mêmes états. Avant ce lot, il revenait en lecture seule.
#[test]
fn a_board_exported_deleted_for_good_then_restored_is_held_writes_and_is_the_same() {
    let (a, id) = held();
    let (before, states_before) = (content(&a, &id), states(&a, &id));
    assert_eq!(
        state_names(&a, &id),
        [
            (id.clone(), Some(false)),
            (format!("{id}@0,0"), Some(false)),
            (format!("{id}@2,-2"), Some(false)),
        ],
        "l'enveloppe, et un état par région qui porte un tracé"
    );
    let archive = exported(&a);
    // Format : version 2, un fichier par état, un index, le compte dans le manifeste.
    let manifest = read_manifest(Cursor::new(archive.clone())).unwrap();
    assert_eq!(
        (manifest.version, manifest.pages, manifest.states),
        (STATES_VERSION, 1, 3)
    );
    let listed = index(&archive);
    assert_eq!(
        listed.iter().map(|entry| entry.id.clone()).collect::<Vec<_>>(),
        states_before
            .iter()
            .map(|(state, ..)| state.clone())
            .collect::<Vec<_>>()
    );
    for entry in &listed {
        let data = file(&archive, &entry.file).expect("le fichier que dit l'index");
        assert_eq!(data.len() as u64, entry.size);
        assert!(entry.file.starts_with("states/") && entry.file.ends_with(".yjs"));
    }

    // Supprimé pour de bon, sans coffre : la page, ses régions et ses états partent.
    a.trash_page(&id).unwrap();
    a.trash_delete(&id).unwrap();
    assert!(states(&a, &id).is_empty() && !a.page_exists(&id).unwrap());

    for target in [a, SqliteStore::open_in_memory().unwrap()] {
        let report = imported(&target, &archive);
        assert_eq!((report.pages, report.skipped), (1, 0));
        assert_eq!(
            (
                report.whiteboards_held,
                report.whiteboards_awaiting,
                report.whiteboards_realigned
            ),
            (1, 0, 0)
        );
        assert_eq!(report.states_rejected, []);
        assert!(!target.awaits_journal(&id).unwrap(), "il n'attend pas");
        assert_eq!(content(&target, &id), before, "même contenu");
        assert_eq!(states(&target, &id), states_before, "mêmes états, aucun amorcé");
        assert_eq!(target.doc_content(&id).unwrap().unwrap(), before);
        // À publier en entier, avant même d'y écrire : cette base ne sait pas ce qu'un coffre en a.
        let pushed: Vec<String> = target.doc_pushes().unwrap().into_iter().map(|p| p.page_id).collect();
        assert_eq!(pushed.len(), 3, "{pushed:?}");
        // Rangé comme un tableau d'ici : la recherche le trouve, et il s'écrit, objets et tracés.
        let found: Vec<String> = target
            .search("lumineuse", 10)
            .unwrap()
            .into_iter()
            .map(|h| h.block)
            .collect();
        assert_eq!(found, ["w:n1"]);
        write(
            &target,
            &id,
            vec![stroke("sn", 150.0, 150.0), note("nn", 400.0, 400.0, "Après")],
            &["s2"],
        );
        assert!(item(&target, &id, "sn").is_some() && item(&target, &id, "nn").is_some());
        assert_eq!(item(&target, &id, "s2"), None);
        assert_eq!(target.doc_content(&id).unwrap().unwrap(), content(&target, &id));
    }
}

/// Un tableau créé et jamais écrit : contenu `null`, état d'enveloppe vide. Il fait l'aller et
/// retour tel quel, et s'écrit.
#[test]
fn a_board_never_written_goes_round_with_its_empty_state() {
    let a = SqliteStore::open_in_memory().unwrap();
    let id = board(&a);
    let archive = exported(&a);
    assert_eq!(index(&archive).len(), 1);
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &archive);
    assert_eq!((report.whiteboards_held, report.whiteboards_realigned), (1, 0));
    assert_eq!(content(&b, &id), Value::Null);
    assert_eq!(state_names(&b, &id), [(id.clone(), Some(false))]);
    write(&b, &id, vec![stroke("s1", 10.0, 10.0)], &[]);
    assert!(item(&b, &id, "s1").is_some());
}

/// Les mises à jour en attente (`doc_pending`) partent fusionnées avec leur état, et l'export,
/// fait par un lecteur, ne les consomme pas.
#[test]
fn a_board_with_pending_updates_is_exported_with_them() {
    let (a, id) = held();
    for n in 0..5 {
        let x = 200.0 + f64::from(n) * 20.0;
        write(
            &a,
            &id,
            vec![
                stroke(&format!("p{n}"), x, 200.0),
                note("n1", x, 0.0, &format!("Idée {n}")),
            ],
            &[],
        );
    }
    let pending = |store: &SqliteStore, state: &str| -> i64 {
        store
            .conn
            .query_row("SELECT count(*) FROM doc_pending WHERE page_id = ?1", [state], |r| {
                r.get(0)
            })
            .unwrap()
    };
    let near = format!("{id}@0,0");
    let waiting = (pending(&a, &id), pending(&a, &near));
    assert!(waiting.0 > 0 && waiting.1 > 0, "{waiting:?}");
    let archive = exported(&a);
    assert_eq!((pending(&a, &id), pending(&a, &near)), waiting);
    let b = SqliteStore::open_in_memory().unwrap();
    imported(&b, &archive);
    assert_eq!(states(&b, &id), states(&a, &id));
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(item(&b, &id, "n1").unwrap()["text"], "Idée 4");
    assert!(item(&b, &id, "p4").is_some());
    assert_eq!((pending(&b, &id), pending(&b, &near)), (0, 0));
}

/// L'export depuis le pool (un lecteur, dans une transaction de lecture) emporte les états.
#[test]
fn the_export_from_the_pool_carries_the_states() {
    let dir = tempfile::tempdir().unwrap();
    let db = Database::open(dir.path().join("notylus.db"), 2).unwrap();
    let id = db
        .write(|s| {
            let id = board(s);
            set(s, &id, sample());
            Ok(id)
        })
        .unwrap();
    let path = dir.path().join("archive.zip");
    let manifest = export_to_file(&db, &[], &dir.path().join("attachments"), "Inkoi test", &path).unwrap();
    assert_eq!((manifest.version, manifest.states), (STATES_VERSION, 2));
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &std::fs::read(&path).unwrap());
    assert_eq!(report.whiteboards_held, 1);
    assert_eq!(content(&b, &id), db.read(|s| s.get_page(&id)).unwrap().content);
}

// ---------------------------------------------------------------------------------------------
// Ce que l'archive porte, et sa version

/// Rien pour les autres types de page, même tenus en Yjs : une archive sans tableau tenu est à la
/// version 1, sans `states.json`, lisible par toutes les versions publiées. Elle passe à la
/// version 2 avec son premier état, et n'y porte que ceux du tableau.
#[test]
fn only_boards_carry_states_and_an_archive_without_one_stays_at_version_1() {
    let a = SqliteStore::open_in_memory().unwrap();
    let doc = document(&a, "Ordre du jour");
    a.doc_state(&doc).unwrap();
    let notebook = a
        .create_page(NewPage {
            parent_id: None,
            title: "Croquis".into(),
            icon: None,
            kind: PageKind::Notebook,
        })
        .unwrap()
        .id;
    set(
        &a,
        &notebook,
        json!({ "schema": 2, "pages": [{ "id": "p1", "strokes": [] }] }),
    );
    a.conn
        .execute(
            "INSERT INTO doc_states (page_id, state, shared) VALUES (?1, ?2, ?2)",
            rusqlite::params![format!("{notebook}#p1"), ydoc::empty_update()],
        )
        .unwrap();
    assert!(a.doc_state_ids().unwrap().len() >= 2);
    let archive = exported(&a);
    let manifest = json_file(&archive, "manifest.json");
    assert_eq!(manifest["version"], 1);
    assert_eq!(manifest.get("states"), None, "le manifeste d'avant, champ pour champ");
    assert_eq!(names(&archive), names(BEFORE), "les fichiers d'une archive d'avant");

    // Avec un tableau : la version 2, et ses seuls états.
    let id = board(&a);
    set(&a, &id, sample());
    // Une partie que cette version ne connaît pas (`@` suivi d'autre chose) : gardée en base, pas
    // exportée, cette version ne saurait pas la reposer.
    a.apply_remote_doc(&format!("{id}@plus-tard"), &ydoc::empty_update())
        .unwrap();
    let archive = exported(&a);
    assert_eq!(json_file(&archive, "manifest.json")["version"], 2);
    assert_eq!(json_file(&archive, "manifest.json")["states"], 2);
    let listed: Vec<String> = index(&archive).into_iter().map(|entry| entry.id).collect();
    assert_eq!(listed, [id.clone(), format!("{id}@0,0")]);
    let extra: Vec<String> = names(&archive)
        .into_iter()
        .filter(|name| !names(BEFORE).contains(name))
        .collect();
    assert_eq!(extra, ["states/1.yjs", "states/2.yjs", "states.json"]);
}

/// Une version plus récente que la dernière connue est refusée ; les deux connues se lisent.
#[test]
fn the_two_known_versions_are_read_and_a_later_one_is_refused() {
    let (a, _) = held();
    let archive = exported(&a);
    for version in [FIRST_VERSION, STATES_VERSION] {
        let same = with_json(&archive, "manifest.json", |manifest| {
            manifest["version"] = json!(version)
        });
        assert_eq!(read_manifest(Cursor::new(same)).unwrap().version, version);
    }
    let later = with_json(&archive, "manifest.json", |manifest| manifest["version"] = json!(3));
    assert!(matches!(
        read_manifest(Cursor::new(later.clone())),
        Err(ArchiveError::Unsupported(3))
    ));
    let b = SqliteStore::open_in_memory().unwrap();
    let files = tempfile::tempdir().unwrap();
    assert!(matches!(
        import(&b, files.path(), &|_| true, "x", None, Cursor::new(later)),
        Err(ArchiveError::Unsupported(3))
    ));
    assert!(b.list_pages().unwrap().is_empty() && b.doc_state_ids().unwrap().is_empty());
}

// ---------------------------------------------------------------------------------------------
// Archive sans états

/// **Archive d'une version publiée d'avant ce lot** (fichier réel, écrit par le code d'avant) :
/// elle s'importe comme avant. Son tableau, tenu en Yjs là où elle a été faite, arrive sans état :
/// il se lit, attend, ne s'écrit pas, et se copie.
#[test]
fn an_archive_made_before_this_lot_imports_as_before_and_its_board_waits_and_copies() {
    assert_eq!(read_manifest(Cursor::new(BEFORE)).unwrap().version, 1);
    assert_eq!(index(BEFORE), []);
    let pages = json_file(BEFORE, "pages.json");
    let page = |kind: &str| -> Value {
        pages
            .as_array()
            .unwrap()
            .iter()
            .find(|page| page["kind"] == kind)
            .cloned()
            .unwrap()
    };
    let (frozen, document) = (page("whiteboard"), page("document"));
    let id = frozen["id"].as_str().unwrap();
    let store = SqliteStore::open_in_memory().unwrap();
    let report = imported(&store, BEFORE);
    assert_eq!((report.pages, report.skipped, report.settings), (4, 0, 1));
    assert_eq!(
        (
            report.whiteboards_held,
            report.whiteboards_awaiting,
            report.whiteboards_realigned
        ),
        (0, 1, 0)
    );
    assert_eq!(report.states_rejected, []);
    // Les autres pages, comme avant.
    assert_eq!(
        content(&store, document["id"].as_str().unwrap()),
        document["content"],
        "le document"
    );
    assert_eq!(
        store
            .get_page(page("notebook")["id"].as_str().unwrap())
            .unwrap()
            .content["pages"][0]["id"],
        "p1"
    );
    // Le tableau : son contenu, aucun état, en attente ; aucune ligne n'est écrite pour le dire.
    assert_eq!(content(&store, id), frozen["content"]);
    assert_eq!(item(&store, id, "s3").unwrap()["type"], "stroke");
    assert!(states(&store, id).is_empty(), "aucun état amorcé");
    assert!(store.awaits_journal(id).unwrap());
    assert!(refused(&store, id, 150.0, 150.0));
    assert!(store.doc_pushes().unwrap().is_empty());
    // On en sort par une copie, qui est un tableau créé ici.
    let copy = store.copy_awaiting_page(id, None).unwrap().page.id;
    assert!(!store.awaits_journal(&copy).unwrap());
    assert_eq!(content(&store, &copy)["items"], frozen["content"]["items"]);
    write(&store, &copy, vec![stroke("sc", 170.0, 170.0)], &[]);
    assert!(store.awaits_journal(id).unwrap(), "l'original attend toujours");
}

/// La même chose pour une archive que ce lot écrirait, ses états retirés (moteur de
/// démonstration, ancienne version web) : le tableau attend, et rejoint ses états quand le
/// journal de l'appareil qui le tient arrive.
#[test]
fn a_board_brought_without_its_states_waits_and_joins_the_journals() {
    let (a, id) = held();
    let archive = without_states(&exported(&a));
    assert_eq!(names(&archive), names(BEFORE));
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &archive);
    assert_eq!((report.whiteboards_held, report.whiteboards_awaiting), (0, 1));
    assert!(states(&b, &id).is_empty() && b.awaits_journal(&id).unwrap());
    assert_eq!(content(&b, &id), content(&a, &id));
    assert!(refused(&b, &id, 150.0, 150.0));
    write(&a, &id, vec![stroke("sa", 320.0, 320.0)], &["s1"]);
    send(&a, &b);
    assert!(!b.awaits_journal(&id).unwrap());
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(item(&b, &id, "s1"), None);
}

/// Origine et contenu des versions d'une page, la plus récente d'abord.
fn versions(store: &SqliteStore, id: &str) -> Vec<(VersionOrigin, Value)> {
    let list = store.list_versions(id).unwrap();
    list.iter()
        .map(|v| (v.origin, store.get_version(&v.id).unwrap().page.content))
        .collect()
}

/// Une archive **sans états**, importée alors que ceux du tableau sont restés ici (#647) : le
/// tableau les rejoint, aucun ne bouge, et le contenu de l'archive est gardé en version.
#[test]
fn an_archive_without_states_never_aligns_the_states_kept_here() {
    let (a, id) = held();
    let archive = without_states(&exported(&a));
    let archived = content(&a, &id);
    // Depuis l'archive : un tracé ajouté, un autre effacé, un texte changé.
    write(&a, &id, vec![stroke("sa", 320.0, 320.0)], &["s1"]);
    let (after, kept) = (content(&a, &id), states(&a, &id));
    a.trash_page(&id).unwrap();
    assert_eq!(states(&a, &id), kept, "les états restent en base");

    let report = imported(&a, &archive);
    assert_eq!((report.pages, report.whiteboards_held), (1, 1));
    assert_eq!((report.whiteboards_realigned, report.whiteboards_awaiting), (1, 0));
    assert_eq!(content(&a, &id), after);
    assert_eq!(states(&a, &id), kept, "aucun état ne suit l'archive");
    assert_eq!(versions(&a, &id), [(VersionOrigin::FromArchive, archived)]);
    write(&a, &id, vec![stroke("sb", 170.0, 170.0)], &[]);
    assert!(item(&a, &id, "sa").is_some() && item(&a, &id, "s1").is_none());

    // Au niveau de ses états : aucune version, rien à dire.
    let (b, id) = held();
    let archive = without_states(&exported(&b));
    let (before, kept) = (content(&b, &id), states(&b, &id));
    b.trash_page(&id).unwrap();
    let report = imported(&b, &archive);
    assert_eq!((report.whiteboards_held, report.whiteboards_realigned), (1, 0));
    assert_eq!((content(&b, &id), states(&b, &id)), (before, kept));
    assert!(versions(&b, &id).is_empty());
}

/// Seul le journal d'une région est arrivé avant l'archive : cette région suit son état, le reste
/// vient de l'archive et attend.
#[test]
fn an_archive_without_states_joins_the_only_region_that_arrived() {
    let (a, id) = held();
    let archive = without_states(&exported(&a));
    let archived = content(&a, &id);
    write(&a, &id, vec![stroke("sa", 170.0, 170.0)], &[]);
    let region = format!("{id}@0,0");
    let b = SqliteStore::open_in_memory().unwrap();
    b.apply_remote_doc(&region, &a.doc_state(&region).unwrap().state)
        .unwrap();
    let kept = b.doc_state(&region).unwrap().state;

    let report = imported(&b, &archive);
    assert_eq!((report.whiteboards_awaiting, report.whiteboards_realigned), (1, 1));
    assert!(item(&b, &id, "sa").is_some(), "la région arrivée suit son état");
    assert_eq!(b.doc_state(&region).unwrap().state, kept);
    assert!(item(&b, &id, "n1").is_some(), "le reste vient de l'archive");
    assert!(b.awaits_journal(&id).unwrap());
    assert_eq!(versions(&b, &id), [(VersionOrigin::FromArchive, archived)]);
}

/// Un tableau d'un schéma que cette version ne sait pas écrire est gardé tel quel, et n'aligne
/// aucun des états restés ici : ni par une archive, ni par une version reçue du coffre.
#[test]
fn a_board_of_a_newer_schema_never_aligns_the_states_kept_here() {
    let (a, id) = held();
    let archive = with_json(&without_states(&exported(&a)), "pages.json", |pages| {
        pages[0]["schema"] = json!(99);
    });
    write(&a, &id, vec![stroke("sa", 170.0, 170.0)], &["s1"]);
    let kept = states(&a, &id);
    let mut received = a.get_page(&id).unwrap();
    a.trash_page(&id).unwrap();
    let report = imported(&a, &archive);
    assert_eq!((report.pages, report.whiteboards_realigned), (1, 0));
    assert_eq!(a.get_page(&id).unwrap().schema, 99);
    assert_eq!(states(&a, &id), kept);

    received.schema = 99;
    received.content["items"] = json!([]);
    a.import_whiteboard_received(&received).unwrap();
    assert_eq!(states(&a, &id), kept);
}

// ---------------------------------------------------------------------------------------------
// Par-dessus ce qui est déjà là

/// Une page déjà présente (même identifiant) est laissée telle quelle, **états compris** : ni son
/// contenu, ni ses états, ni ce qu'elle a à publier ne changent, qu'elle soit tenue ou en attente.
#[test]
fn importing_over_a_board_already_here_changes_neither_its_content_nor_its_states() {
    let (a, id) = held();
    let archive = exported(&a);
    // Le tableau a continué depuis l'archive.
    write(&a, &id, vec![stroke("sa", 150.0, 150.0)], &["n1", "s1"]);
    let rows = |store: &SqliteStore| -> Vec<StateRow> {
        let mut stmt = store
            .conn
            .prepare("SELECT page_id, state, shared, dirty, awaiting FROM doc_states ORDER BY page_id")
            .unwrap();
        let rows = stmt
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap();
        rows.map(|row| row.unwrap()).collect()
    };
    let before = (
        content(&a, &id),
        states(&a, &id),
        rows(&a),
        a.get_page(&id).unwrap().updated_at,
    );
    let report = imported(&a, &archive);
    assert_eq!((report.pages, report.skipped), (0, 1));
    assert_eq!(
        (
            report.whiteboards_held,
            report.whiteboards_awaiting,
            report.whiteboards_realigned
        ),
        (0, 0, 0)
    );
    assert_eq!(
        report.states_rejected,
        [],
        "ses états de l'archive ne sont pas lus : rien à dire"
    );
    assert_eq!(
        (
            content(&a, &id),
            states(&a, &id),
            rows(&a),
            a.get_page(&id).unwrap().updated_at
        ),
        before
    );
    assert_eq!(item(&a, &id, "n1"), None, "ce qui a été effacé depuis ne revient pas");

    // Un tableau présent qui attend (venu d'une archive sans états) : il attend toujours.
    let b = SqliteStore::open_in_memory().unwrap();
    imported(&b, &without_states(&archive));
    assert!(b.awaits_journal(&id).unwrap());
    let report = imported(&b, &archive);
    assert_eq!((report.pages, report.skipped, report.whiteboards_held), (0, 1, 0));
    assert!(states(&b, &id).is_empty() && b.awaits_journal(&id).unwrap());
}

/// Tableau à la corbeille, côté export : il n'est pas dans l'archive, ni sa page ni ses états
/// (la corbeille n'est pas exportée).
#[test]
fn a_board_in_the_trash_is_not_in_the_archive() {
    let (a, id) = held();
    let kept = document(&a, "Reste");
    a.trash_page(&id).unwrap();
    assert_eq!(states(&a, &id).len(), 3, "ses états l'attendent en base");
    let archive = exported(&a);
    let manifest = read_manifest(Cursor::new(archive.clone())).unwrap();
    assert_eq!(
        (manifest.version, manifest.pages, manifest.states),
        (FIRST_VERSION, 1, 0)
    );
    assert_eq!(names(&archive), names(BEFORE));
    let b = SqliteStore::open_in_memory().unwrap();
    imported(&b, &archive);
    assert!(b.page_exists(&kept).unwrap() && !b.page_exists(&id).unwrap());
    assert!(b.doc_state_ids().unwrap().is_empty());
}

/// Tableau à la corbeille, côté import, avec une archive **plus ancienne que ses états** : ils
/// sont restés en base et ont reçu les journaux d'un autre appareil. L'état d'ici et celui de
/// l'archive sont deux moments du même document : ils se fusionnent, et le tableau importé est
/// rangé au niveau du résultat. Ce qui a été effacé depuis l'archive ne revient pas, ce qui a
/// été ajouté depuis est là, et la première écriture ne retire rien à personne.
#[test]
fn an_archive_older_than_the_states_kept_here_brings_nothing_back() {
    let (a, id) = held();
    // B tient le même tableau (reçu par le coffre : ses journaux, puis sa page).
    let b = SqliteStore::open_in_memory().unwrap();
    send(&a, &b);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert!(!b.awaits_journal(&id).unwrap());
    let archive = exported(&b);
    let archived = content(&b, &id);
    // B met le tableau à la corbeille ; A continue, et ses journaux arrivent chez B.
    b.trash_page(&id).unwrap();
    let n2 = item(&a, &id, "n2").unwrap();
    let mut renamed = n2.clone();
    renamed["text"] = json!("Bien plus loin");
    write(&a, &id, vec![stroke("sa", 150.0, 150.0), renamed], &["s1", "f1"]);
    send(&a, &b);
    // L'archive, plus ancienne, est importée chez B : la page manque, elle est écrite.
    let report = imported(&b, &archive);
    assert_eq!(
        (report.pages, report.whiteboards_held, report.whiteboards_awaiting),
        (1, 1, 0)
    );
    assert_eq!(
        report.whiteboards_realigned, 1,
        "le tableau rangé n'est pas celui de l'archive"
    );
    assert_ne!(content(&b, &id), archived);
    assert_eq!(content(&b, &id), content(&a, &id), "au niveau de ses états");
    assert_eq!(item(&b, &id, "s1"), None, "le tracé effacé depuis ne revient pas");
    assert_eq!(item(&b, &id, "f1"), None, "ni la forme");
    assert!(item(&b, &id, "sa").is_some());
    assert_eq!(item(&b, &id, "n2").unwrap()["text"], "Bien plus loin");
    assert_eq!(b.doc_content(&id).unwrap().unwrap(), content(&b, &id));
    // B écrit : rien n'est retiré chez A, rien n'est doublé.
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)], &[]);
    send(&b, &a);
    assert_eq!(content(&a, &id), content(&b, &id));
    for store in [&a, &b] {
        assert_eq!(named(store, &id, "sa"), 1);
        assert_eq!(named(store, &id, "s2"), 1);
        assert_eq!(named(store, &id, "n2"), 1);
        assert_eq!(named(store, &id, "s1"), 0);
    }
    // La copie restée à la corbeille ne revient pas par-dessus.
    assert!(matches!(b.trash_restore(&id, None), Err(CoreError::AlreadyExists(_))));
}

/// L'inverse : les états restés ici sont **plus anciens** que l'archive (le tableau est parti à la
/// corbeille, l'autre appareil a continué et c'est son archive qui arrive). La fusion les
/// complète : le tableau importé a tout ce que porte l'archive.
#[test]
fn an_archive_newer_than_the_states_kept_here_completes_them() {
    let (a, id) = held();
    let b = SqliteStore::open_in_memory().unwrap();
    send(&a, &b);
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    // B dessine, puis met le tableau à la corbeille ; A, qui n'en sait rien, continue et exporte.
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)], &[]);
    b.trash_page(&id).unwrap();
    write(
        &a,
        &id,
        vec![stroke("sa", 150.0, 150.0), note("na", 400.0, 400.0, "Depuis")],
        &["s1"],
    );
    let report = imported(&b, &exported(&a));
    assert_eq!((report.pages, report.whiteboards_held), (1, 1));
    // Ce que A a fait, et ce que B avait dessiné avant la corbeille : les deux, une fois.
    assert!(item(&b, &id, "sa").is_some() && item(&b, &id, "na").is_some());
    assert_eq!(item(&b, &id, "s1"), None);
    assert_eq!(named(&b, &id, "sb"), 1, "le tracé de B, que l'archive n'avait pas");
    assert_eq!(report.whiteboards_realigned, 1);
    assert_eq!(b.doc_content(&id).unwrap().unwrap(), content(&b, &id));
    send(&b, &a);
    assert_eq!(content(&a, &id), content(&b, &id));
}

/// Des états **attendus** ici (la page était arrivée du coffre avant ses journaux, puis elle est
/// partie à la corbeille) : ceux de l'archive lèvent l'attente, comme le feraient les journaux.
#[test]
fn the_states_of_an_archive_lift_the_wait_of_states_expected_here() {
    let (a, id) = held();
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    assert!(state_names(&b, &id).iter().all(|(_, awaiting)| *awaiting == Some(true)));
    b.trash_page(&id).unwrap();
    let report = imported(&b, &exported(&a));
    assert_eq!((report.whiteboards_held, report.whiteboards_awaiting), (1, 0));
    assert!(state_names(&b, &id)
        .iter()
        .all(|(_, awaiting)| *awaiting == Some(false)));
    assert!(!b.awaits_journal(&id).unwrap());
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(states(&b, &id), states(&a, &id));
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)], &[]);
    // À publier : un état qui attendait n'avait rien dans le coffre.
    assert_eq!(b.doc_pushes().unwrap().len(), 3);
}

// ---------------------------------------------------------------------------------------------
// Tableau qui attendait déjà au moment de l'export

/// B a reçu la page d'un tableau tenu par A, et une partie seulement de ses journaux. Ce qu'il
/// exporte : les états arrivés, pas ceux qu'il attend. Le tableau importé est dans la même
/// situation que chez lui, et en sort de la même façon.
#[test]
fn a_board_that_was_awaiting_when_exported_awaits_the_same_parts_once_imported() {
    let (a, id) = held();
    let (near, far) = (format!("{id}@0,0"), format!("{id}@2,-2"));
    let journal = |state: &str| -> Vec<u8> { a.read_doc_state(state).unwrap().unwrap().state };

    // 1. L'enveloppe attend, une région est arrivée.
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    // Tant qu'aucun journal n'est arrivé, tout attend : aucun état à exporter, version 1.
    let nothing = read_manifest(Cursor::new(exported(&b))).unwrap();
    assert_eq!((nothing.version, nothing.states), (FIRST_VERSION, 0));
    b.apply_remote_doc(&near, &journal(&near)).unwrap();
    assert_eq!(
        state_names(&b, &id),
        [
            (id.clone(), Some(true)),
            (near.clone(), Some(false)),
            (far.clone(), Some(true))
        ]
    );
    let archive = exported(&b);
    let manifest = read_manifest(Cursor::new(archive.clone())).unwrap();
    assert_eq!((manifest.version, manifest.states), (STATES_VERSION, 1));
    let listed: Vec<String> = index(&archive).into_iter().map(|entry| entry.id).collect();
    assert_eq!(
        listed,
        std::slice::from_ref(&near),
        "un état attendu est vide : il n'est pas exporté"
    );
    let c = SqliteStore::open_in_memory().unwrap();
    let report = imported(&c, &archive);
    assert_eq!((report.whiteboards_held, report.whiteboards_awaiting), (0, 1));
    assert_eq!(report.states_rejected, []);
    assert_eq!(state_names(&c, &id), state_names(&b, &id));
    assert_eq!(content(&c, &id), content(&b, &id));
    assert!(c.awaits_journal(&id).unwrap() && refused(&c, &id, 150.0, 150.0));
    // Les journaux arrivent : il rejoint A, et s'écrit.
    write(&a, &id, vec![stroke("sa", 320.0, 320.0)], &["s1"]);
    send(&a, &c);
    assert!(!c.awaits_journal(&id).unwrap());
    assert_eq!(content(&c, &id), content(&a, &id));
    write(&c, &id, vec![stroke("sc", 170.0, 170.0)], &[]);

    // 2. L'enveloppe est là, une région attend : le tableau s'écrit, sauf les tracés de celle-ci.
    let (a, id) = held();
    let (near, far) = (format!("{id}@0,0"), format!("{id}@2,-2"));
    let journal = |state: &str| -> Vec<u8> { a.read_doc_state(state).unwrap().unwrap().state };
    let b = SqliteStore::open_in_memory().unwrap();
    b.import_whiteboard_received(&a.get_page(&id).unwrap()).unwrap();
    b.apply_remote_doc(&id, &journal(&id)).unwrap();
    b.apply_remote_doc(&near, &journal(&near)).unwrap();
    let archive = exported(&b);
    let listed: Vec<String> = index(&archive).into_iter().map(|entry| entry.id).collect();
    assert_eq!(listed, [id.clone(), near.clone()]);
    let c = SqliteStore::open_in_memory().unwrap();
    let report = imported(&c, &archive);
    assert_eq!((report.whiteboards_held, report.whiteboards_awaiting), (1, 0));
    assert_eq!(report.whiteboards_realigned, 0);
    assert_eq!(
        state_names(&c, &id),
        [
            (id.clone(), Some(false)),
            (near, Some(false)),
            (far.clone(), Some(true))
        ]
    );
    assert_eq!(content(&c, &id), content(&b, &id));
    assert!(c.awaits_journal(&id).unwrap(), "une région attend encore");
    assert!(
        refused(&c, &id, 5200.0, -2950.0),
        "aucun tracé dans la région qui attend"
    );
    write(
        &c,
        &id,
        vec![stroke("sc", 170.0, 170.0), note("nc", 5200.0, -2950.0, "Ici")],
        &[],
    );
    c.apply_remote_doc(&far, &journal(&far)).unwrap();
    assert!(!c.awaits_journal(&id).unwrap());
    assert!(!refused(&c, &id, 5200.0, -2950.0));
    assert_eq!(named(&c, &id, "s2"), 1);

    // 3. Aucun état (venu lui-même d'une archive sans états) : rien à exporter, version 1.
    let d = SqliteStore::open_in_memory().unwrap();
    imported(&d, &without_states(&archive));
    let again = exported(&d);
    assert_eq!(
        read_manifest(Cursor::new(again.clone())).unwrap().version,
        FIRST_VERSION
    );
    let e = SqliteStore::open_in_memory().unwrap();
    assert_eq!(imported(&e, &again).whiteboards_awaiting, 1);
    assert!(states(&e, &id).is_empty() && e.awaits_journal(&id).unwrap());
}

// ---------------------------------------------------------------------------------------------
// États qui ne se reposent pas

/// Un état illisible, tronqué ou qui ne va pas avec sa page ne fait ni échouer l'import ni
/// annuler celui des autres pages ; il n'est jamais reposé, et le bilan le nomme. Le tableau garde
/// ce qui a pu être reposé : la partie sans état est celle de `pages.json`, et attend.
#[test]
fn a_state_that_cannot_be_restored_is_named_and_never_cancels_the_import() {
    let (a, id) = held();
    let doc = document(&a, "Ordre du jour");
    let archive = exported(&a);
    let before = content(&a, &id);
    let (near, far) = (format!("{id}@0,0"), format!("{id}@2,-2"));
    let state = |name: &str| -> Vec<u8> {
        let entry = index(&archive).into_iter().find(|entry| entry.id == name).unwrap();
        file(&archive, &entry.file).unwrap()
    };
    let rename = |from: &str, to: &str| {
        let (from, to) = (from.to_owned(), to.to_owned());
        with_json(&archive, STATES_INDEX, move |index| {
            for row in index.as_array_mut().unwrap() {
                if row["id"] == from.as_str() {
                    row["id"] = json!(to);
                }
            }
        })
    };
    let half = |name: &str| -> Vec<u8> {
        let data = state(name);
        data[..data.len() / 2].to_vec()
    };
    let document_state = ydoc::seed(&content(&a, &doc), 7);
    let envelope_shaped = ywhiteboard::seed_envelope(
        json!({ "background": "grid" }).as_object().unwrap(),
        &[note("intrus", 0.0, 0.0, "Pas d'ici")],
        7,
    );
    use StateRejection::{Mismatched, Unreadable};
    let cases: Vec<Case> = vec![
        (
            "région tronquée, l'index dit l'ancienne taille",
            with_state(&archive, &far, &half(&far), false),
            vec![(far.clone(), Unreadable)],
            true,
        ),
        (
            "région tronquée, l'index dit la nouvelle taille",
            with_state(&archive, &far, &half(&far), true),
            vec![(far.clone(), Unreadable)],
            true,
        ),
        (
            "région suivie d'octets en trop, l'index dit l'ancienne taille",
            with_state(&archive, &far, &[state(&far), vec![0; 64]].concat(), false),
            vec![(far.clone(), Unreadable)],
            true,
        ),
        (
            "région faite d'octets quelconques",
            with_state(&archive, &far, &vec![0xA5; state(&far).len()], false),
            vec![(far.clone(), Unreadable)],
            true,
        ),
        (
            "fichier de la région absent de l'archive",
            {
                let entry = index(&archive).into_iter().find(|entry| entry.id == far).unwrap();
                rewritten(&archive, |name, data| (name != entry.file).then_some(data))
            },
            vec![(far.clone(), Unreadable)],
            true,
        ),
        (
            "enveloppe tronquée",
            with_state(&archive, &id, &half(&id), true),
            vec![(id.clone(), Unreadable)],
            false,
        ),
        (
            "état d'un document sous l'identifiant du tableau",
            with_state(&archive, &id, &document_state, true),
            vec![(id.clone(), Mismatched)],
            false,
        ),
        (
            "état d'une enveloppe sous l'identifiant d'une région",
            with_state(&archive, &far, &envelope_shaped, true),
            vec![(far.clone(), Mismatched)],
            true,
        ),
        (
            "partie que cette version ne connaît pas",
            rename(&far, &format!("{id}@plus-tard")),
            vec![(format!("{id}@plus-tard"), Mismatched)],
            true,
        ),
        (
            "page de carnet sous l'identifiant du tableau",
            rename(&far, &format!("{id}#p1")),
            vec![(format!("{id}#p1"), Mismatched)],
            true,
        ),
        (
            "index illisible",
            rewritten(&archive, |name, data| {
                Some(if name == STATES_INDEX {
                    b"[{ \"id\": ".to_vec()
                } else {
                    data
                })
            }),
            vec![(STATES_INDEX.to_owned(), Unreadable)],
            false,
        ),
        (
            "index absent d'une archive à la version 2",
            rewritten(&archive, |name, data| (name != STATES_INDEX).then_some(data)),
            vec![],
            false,
        ),
    ];
    for (case, archive, expected, envelope) in cases {
        let b = SqliteStore::open_in_memory().unwrap();
        let report = imported(&b, &archive);
        // Les autres pages arrivent, le tableau aussi, avec le contenu de l'archive.
        assert_eq!((report.pages, report.skipped), (2, 0), "{case}");
        assert_eq!(content(&b, &doc), content(&a, &doc), "{case}");
        assert_eq!(content(&b, &id), before, "{case}");
        assert_eq!(report.whiteboards_realigned, 0, "{case}");
        let told: Vec<(String, StateRejection)> = rejected(&report)
            .into_iter()
            .map(|(state, page, reason)| {
                assert_eq!(page.is_some(), state != STATES_INDEX, "{case}");
                (state, reason)
            })
            .collect();
        assert_eq!(told, expected, "{case}");
        assert_eq!(
            (report.whiteboards_held, report.whiteboards_awaiting),
            if envelope { (1, 0) } else { (0, 1) },
            "{case}"
        );
        assert!(b.awaits_journal(&id).unwrap(), "{case} : une partie attend");
        if case.starts_with("index") {
            assert!(states(&b, &id).is_empty(), "{case} : comme une archive sans états");
            assert!(refused(&b, &id, 150.0, 150.0), "{case}");
            continue;
        }
        // Ce qui est reposé est tenu ; ce qui ne l'est pas attend, par une ligne d'attente.
        let waiting: Vec<String> = state_names(&b, &id)
            .into_iter()
            .filter(|(_, awaiting)| *awaiting == Some(true))
            .map(|(state, _)| state)
            .collect();
        assert_eq!(waiting, [if envelope { far.clone() } else { id.clone() }], "{case}");
        assert_eq!(refused(&b, &id, 150.0, 150.0), !envelope, "{case}");
        assert!(refused(&b, &id, 5200.0, -2950.0), "{case}");
        // Le journal de la partie qui manque lève l'attente, sans rien doubler.
        for (state, _, journal) in states(&a, &id) {
            b.apply_remote_doc(&state, &journal).unwrap();
        }
        assert!(!b.awaits_journal(&id).unwrap(), "{case}");
        assert_eq!(content(&b, &id), before, "{case}");
    }
    // Aucun de ces états n'a été reposé nulle part : l'état de la région `near`, lui, l'est.
    assert_eq!(state(&near).len() as u64, index(&archive)[1].size);
}

/// Un fichier d'état abîmé dans l'archive elle-même (somme de contrôle fausse) est écarté de
/// même, comme un état dont la page n'est pas un tableau, ou n'est pas dans l'archive.
#[test]
fn a_damaged_file_and_a_state_without_its_board_are_set_aside() {
    let (a, id) = held();
    let doc = document(&a, "Ordre du jour");
    let archive = exported(&a);
    let far = format!("{id}@2,-2");
    // Une archive dont les états sont rangés sans compression, pour y abîmer un octet.
    let stored = {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        let plain = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, data) in files(&archive) {
            zip.start_file(name, plain).unwrap();
            zip.write_all(&data).unwrap();
        }
        zip.finish().unwrap().into_inner()
    };
    let entry = index(&archive).into_iter().find(|entry| entry.id == far).unwrap();
    let data = file(&archive, &entry.file).unwrap();
    let at = stored
        .windows(data.len())
        .position(|window| window == data.as_slice())
        .expect("l'état, tel quel dans l'archive");
    let mut damaged = stored.clone();
    damaged[at + data.len() / 2] ^= 0xFF;
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &damaged);
    assert_eq!(report.pages, 2);
    assert_eq!(
        rejected(&report),
        [(far.clone(), Some(id.clone()), StateRejection::Unreadable)]
    );
    assert_eq!(content(&b, &id), content(&a, &id));
    assert_eq!(b.doc_awaiting(&far).unwrap(), Some(true));
    assert_eq!(report.whiteboards_held, 1);

    // Un état dit pour une page qui n'est pas un tableau, ou qui n'est pas dans l'archive.
    let strays = with_json(&archive, STATES_INDEX, |index| {
        let rows = index.as_array_mut().unwrap();
        rows[1]["id"] = json!(doc);
        rows[2]["id"] = json!("absente@0,0");
    });
    let c = SqliteStore::open_in_memory().unwrap();
    let report = imported(&c, &strays);
    assert_eq!(
        rejected(&report),
        [
            (doc.clone(), Some(doc.clone()), StateRejection::NoWhiteboard),
            (
                "absente@0,0".to_owned(),
                Some("absente".to_owned()),
                StateRejection::NoWhiteboard
            ),
        ]
    );
    assert_eq!(report.whiteboards_held, 1);
    assert_eq!(c.doc_awaiting(&doc).unwrap(), None, "rien n'est reposé sur le document");
    assert!(!c
        .doc_state_ids()
        .unwrap()
        .iter()
        .any(|state| state.starts_with("absente")));
    assert_eq!(content(&c, &doc), content(&a, &doc));
}

/// `pages.json` et les états ne disent pas la même chose (archive retouchée à la main) :
/// **l'état fait foi**. Ce que les états tiennent est rangé d'après eux ; ce qu'aucun état ne
/// tient vient de `pages.json` et attend ; le bilan dit que le tableau n'est pas celui du fichier.
#[test]
fn the_states_win_over_pages_json_and_the_report_says_so() {
    let (a, id) = held();
    let archive = exported(&a);
    let edited = with_json(&archive, "pages.json", |pages| {
        let items = pages[0]["content"]["items"].as_array_mut().unwrap();
        for item in items.iter_mut() {
            if item["id"] == "n1" {
                item["text"] = json!("Retouché à la main");
            }
        }
        items.retain(|item| item["id"] != "s1");
        // Un tracé ajouté dans une région qui a un état, un autre dans une région qui n'en a pas.
        items.push(stroke("ajout", 160.0, 160.0));
        items.push(stroke("ailleurs", -3000.0, 100.0));
        pages[0]["content"]["background"] = json!("grid");
    });
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &edited);
    assert_eq!((report.whiteboards_held, report.whiteboards_realigned), (1, 1));
    assert_eq!(report.states_rejected, []);
    assert_eq!(item(&b, &id, "n1").unwrap()["text"], "Idée lumineuse");
    assert!(item(&b, &id, "s1").is_some(), "le tracé de l'état est gardé");
    assert_eq!(item(&b, &id, "ajout"), None, "une région suit son état");
    assert_eq!(content(&b, &id)["background"], "dots");
    // La région sans état : ses tracés sont ceux du fichier, et elle attend son journal.
    assert!(item(&b, &id, "ailleurs").is_some());
    assert_eq!(b.doc_awaiting(&format!("{id}@-2,0")).unwrap(), Some(true));
    assert!(refused(&b, &id, -3000.0, 150.0));
    // Ce que disait le fichier reste dans une version de la page (#647).
    let versions = versions(&b, &id);
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].0, VersionOrigin::FromArchive);
    assert_eq!(versions[0].1["background"], "grid");
    // Les états n'ont pas bougé : rien de retouché ne part vers les autres appareils.
    let kept: Vec<_> = states(&b, &id)
        .into_iter()
        .filter(|(_, awaiting, _)| *awaiting == Some(false))
        .collect();
    assert_eq!(kept, states(&a, &id));

    // Tableau jamais écrit dans `pages.json`, alors que ses états portent des objets : ils sont
    // rangés, sans quoi la première écriture les retirerait des états.
    let emptied = with_json(&archive, "pages.json", |pages| pages[0]["content"] = Value::Null);
    let c = SqliteStore::open_in_memory().unwrap();
    let report = imported(&c, &emptied);
    assert_eq!((report.whiteboards_held, report.whiteboards_realigned), (1, 1));
    assert_eq!(content(&c, &id), content(&a, &id));
    assert!(!c.awaits_journal(&id).unwrap());
    write(&c, &id, vec![stroke("sc", 170.0, 170.0)], &[]);
    assert_eq!(named(&c, &id, "s1"), 1);
}

/// Tableau d'un schéma que cette version ne sait pas écrire : gardé tel quel, comme avant, et
/// ses états ne sont pas reposés (elle ne saurait pas ranger ce qu'ils portent). C'est dit.
#[test]
fn a_board_of_a_newer_schema_keeps_its_page_and_takes_no_state() {
    let (a, id) = held();
    let archive = with_json(&exported(&a), "pages.json", |pages| {
        pages[0]["schema"] = json!(2);
        pages[0]["content"]["schema"] = json!(2);
    });
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &archive);
    assert_eq!(
        (report.pages, report.whiteboards_held, report.whiteboards_awaiting),
        (1, 0, 1)
    );
    assert_eq!(
        rejected(&report)
            .into_iter()
            .map(|(_, _, reason)| reason)
            .collect::<Vec<_>>(),
        [StateRejection::NewerSchema; 3]
    );
    assert!(states(&b, &id).is_empty());
    assert_eq!(b.get_page(&id).unwrap().schema, 2);
    assert!(matches!(
        try_write(&b, &id, vec![stroke("sb", 1.0, 1.0)], &[]),
        Err(CoreError::ReadOnlyContent(_) | CoreError::AwaitingJournal(_))
    ));
}

// ---------------------------------------------------------------------------------------------
// Archive partagée avec l'interface et avec le code d'avant

/// `tests/fixtures/archive-avec-etats.zip` : une archive au format 2, écrite ici
/// (`INKOI_BLESS=1 cargo test -p inkoi-core --lib -- the_archive_shared_with_the_interface`).
/// L'interface la lit (`src/lib/archive.test.ts`), et la sonde du code d'avant la refuse. Les
/// clients Yjs sont tirés au hasard : elle n'est pas comparée octet pour octet, mais importée.
#[test]
fn the_archive_shared_with_the_interface_is_imported_held() {
    if std::env::var_os("INKOI_BLESS").is_some() {
        let (a, _) = held();
        document(&a, "Ordre du jour");
        std::fs::write(WITH_STATES, exported(&a)).unwrap();
    }
    let archive = std::fs::read(WITH_STATES).expect("INKOI_BLESS=1 pour l'écrire");
    let manifest = read_manifest(Cursor::new(archive.clone())).unwrap();
    assert_eq!(
        (manifest.version, manifest.pages, manifest.states),
        (STATES_VERSION, 2, 3)
    );
    let b = SqliteStore::open_in_memory().unwrap();
    let report = imported(&b, &archive);
    assert_eq!(
        (report.pages, report.whiteboards_held, report.whiteboards_realigned),
        (2, 1, 0)
    );
    assert_eq!(report.states_rejected, []);
    let id = b
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|page| page.kind == PageKind::Whiteboard)
        .unwrap()
        .id;
    assert!(!b.awaits_journal(&id).unwrap());
    write(&b, &id, vec![stroke("sb", 160.0, 160.0)], &[]);
}
