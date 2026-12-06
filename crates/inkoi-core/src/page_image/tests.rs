//! Déplacement d'une image entre le contenu d'une page ordinaire et sa couverture.

use std::io::Cursor;
use std::path::Path;

use base64::Engine;

use super::*;
use crate::model::{NewPage, PageMetaPatch};

const PHOTO: &str = "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg";
const WEB: &str = "https://exemple.org/ancienne.jpg";

fn p(text: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
}
fn image(attachment: &str, caption: &str) -> Value {
    json!({ "type": "image", "attrs": { "attachment": attachment, "caption": caption } })
}
fn embedded(src: &str, alt: &str) -> Value {
    json!({ "type": "image", "attrs": { "src": src, "alt": alt } })
}
fn doc(blocks: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": blocks })
}
fn cover(value: &str) -> Value {
    json!({ "type": "image", "value": value, "y": 50 })
}

/// Petite image PNG, différente pour chaque `seed`, et sa forme `data:`.
fn png(seed: u8) -> Vec<u8> {
    let picture = image::RgbImage::from_fn(24, 16, |x, y| image::Rgb([seed, (x * 9) as u8 ^ seed, (y * 13) as u8]));
    let mut out = Cursor::new(Vec::new());
    picture.write_to(&mut out, image::ImageFormat::Png).unwrap();
    out.into_inner()
}
fn data(bytes: &[u8]) -> String {
    format!(
        "data:image/png;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(bytes)
    )
}

/// Document enregistré avec ce contenu ; `opened` : tenu en Yjs, comme après une ouverture.
fn page(store: &SqliteStore, content: Value, cover: Option<Value>, opened: bool) -> String {
    let page = store
        .create_page(NewPage {
            parent_id: None,
            title: "Page".into(),
            kind: PageKind::Document,
            icon: None,
        })
        .unwrap();
    store
        .update_page(
            &page.id,
            PagePatch {
                content: Some(content),
                cover: cover.map(Some),
                ..PagePatch::default()
            },
        )
        .unwrap();
    if opened {
        assert!(store.seed_document(&page.id).unwrap());
    }
    page.id
}

/// Contenu de la page, et celui que donne son état Yjs : les deux doivent toujours dire la même chose.
fn contents(store: &SqliteStore, id: &str) -> Value {
    let stored = store.get_page(id).unwrap().content;
    let state = store.read_doc_state(id).unwrap().expect("document tenu en Yjs");
    assert_eq!(
        ydoc::normalize(&ydoc::to_json(&state.state).unwrap()),
        ydoc::normalize(&stored)
    );
    ydoc::normalize(&stored)
}
fn cover_of(store: &SqliteStore, id: &str) -> Option<Value> {
    store.get_page(id).unwrap().cover
}
fn files(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

fn to_cover(value: &str, path: Vec<usize>, expect: Value, after: Value, put: Option<Value>) -> PageImageMove {
    PageImageMove {
        expect: vec![expect],
        take: Some(PlacedImage {
            value: value.into(),
            path: path.clone(),
            optional: false,
        }),
        put: put.map(|node| PutImage { node, path, twins: 0 }),
        cover: Some(after),
    }
}
fn to_content(node: Value, expect: Value, path: Vec<usize>) -> PageImageMove {
    PageImageMove {
        expect: vec![expect],
        take: None,
        put: Some(PutImage { node, path, twins: 0 }),
        cover: None,
    }
}

#[test]
fn an_image_goes_to_the_cover_and_comes_back() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let before = doc(vec![p("Avant"), image(PHOTO, "Quais"), p("Après")]);
    let id = page(&store, before.clone(), None, true);

    // Vers la couverture, sans couverture déjà là : l'image quitte le contenu.
    let look = json!({ "type": "image", "value": PHOTO, "image": { "caption": "Quais" } });
    let moved = store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![1], Value::Null, look.clone(), None),
            dir.path(),
        )
        .unwrap();
    assert_eq!(moved.cover, Some(look.clone()));
    assert_eq!(cover_of(&store, &id), Some(look.clone()));
    assert_eq!(
        contents(&store, &id),
        ydoc::normalize(&doc(vec![p("Avant"), p("Après")]))
    );
    // Le schéma ne redescend pas (ADR 0020 §7), et aucun fichier n'est créé : seule la référence bouge.
    assert_eq!(store.get_page(&id).unwrap().schema, 2);
    assert!(files(dir.path()).is_empty());

    // Vers le contenu : la couverture y revient, à la place demandée ; la page n'a plus de couverture.
    let back = to_content(image(PHOTO, "Quais"), look, vec![1]);
    let moved = store.move_page_image(&id, &back, dir.path()).unwrap();
    assert_eq!(moved.cover, None);
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(contents(&store, &id), ydoc::normalize(&before));
}

#[test]
fn a_cover_already_there_takes_the_place_of_the_image_or_is_replaced() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    // Une image de couverture déjà là : elle prend la place de l'image dans le contenu.
    let id = page(
        &store,
        doc(vec![p("Avant"), image(PHOTO, "Quais")]),
        Some(cover(WEB)),
        true,
    );
    let old = json!({ "type": "image", "attrs": { "src": WEB } });
    let swap = to_cover(PHOTO, vec![1], cover(WEB), cover(PHOTO), Some(old.clone()));
    store.move_page_image(&id, &swap, dir.path()).unwrap();
    assert_eq!(cover_of(&store, &id), Some(cover(PHOTO)));
    assert_eq!(
        contents(&store, &id),
        ydoc::normalize(&doc(vec![p("Avant"), old.clone()]))
    );
    // Sans la remettre dans le contenu, l'ancienne couverture disparaîtrait : refusé, rien n'est écrit.
    let lose = to_cover(WEB, vec![1], cover(PHOTO), cover(WEB), None);
    assert!(matches!(
        store.move_page_image(&id, &lose, dir.path()),
        Err(CoreError::RowImageLost(_))
    ));
    assert_eq!(cover_of(&store, &id), Some(cover(PHOTO)));
    assert_eq!(contents(&store, &id), ydoc::normalize(&doc(vec![p("Avant"), old])));

    // Un dégradé n'est pas une image : il est remplacé, et rien n'est perdu.
    let gradient = json!({ "type": "gradient", "value": "aurore", "height": "small" });
    let id = page(&store, doc(vec![image(PHOTO, "")]), Some(gradient.clone()), true);
    let after = json!({ "type": "image", "value": PHOTO, "height": "small" });
    store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![0], gradient, after.clone(), None),
            dir.path(),
        )
        .unwrap();
    assert_eq!(cover_of(&store, &id), Some(after));
    // Le document ne reste pas sans bloc : un paragraphe vide.
    assert_eq!(
        contents(&store, &id),
        ydoc::normalize(&doc(vec![json!({ "type": "paragraph" })]))
    );
}

#[test]
fn a_stale_gesture_is_refused_and_writes_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let content = doc(vec![p("Avant"), image(PHOTO, "Quais")]);
    let id = page(&store, content.clone(), Some(cover(WEB)), true);
    let state = store.read_doc_state(&id).unwrap().unwrap().state;
    let unchanged = |store: &SqliteStore| {
        assert_eq!(cover_of(store, &id), Some(cover(WEB)));
        assert_eq!(contents(store, &id), ydoc::normalize(&content));
        assert_eq!(store.read_doc_state(&id).unwrap().unwrap().state, state);
    };
    // La couverture n'est plus celle que l'interface a vue (posée entre-temps ailleurs).
    let stale = to_cover(PHOTO, vec![1], Value::Null, cover(PHOTO), None);
    assert!(matches!(
        store.move_page_image(&id, &stale, dir.path()),
        Err(CoreError::RowImageChanged(_))
    ));
    unchanged(&store);
    // Son cadrage a changé : refusé aussi, il n'est pas écrasé.
    let framed = json!({ "type": "image", "value": WEB, "y": 20 });
    let stale = to_cover(PHOTO, vec![1], framed, cover(PHOTO), None);
    assert!(matches!(
        store.move_page_image(&id, &stale, dir.path()),
        Err(CoreError::RowImageChanged(_))
    ));
    unchanged(&store);
    // L'image à retirer n'est plus dans le contenu.
    let other = "9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png";
    let gone = to_cover(other, vec![1], cover(WEB), cover(other), None);
    assert!(matches!(
        store.move_page_image(&id, &gone, dir.path()),
        Err(CoreError::RowImageChanged(_))
    ));
    unchanged(&store);
}

#[test]
fn a_failure_in_the_middle_loses_nothing() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let source = data(&png(7));
    let content = doc(vec![p("Avant"), embedded(&source, "Phare"), p("Après")]);
    let id = page(&store, content.clone(), Some(cover(WEB)), true);
    let state = store.read_doc_state(&id).unwrap().unwrap().state;
    let old = json!({ "type": "image", "attrs": { "src": WEB } });
    let after = json!({ "type": "image", "value": source });
    let gesture = to_cover(&source, vec![1], cover(WEB), after, Some(old));

    // L'état Yjs est écrit, puis la page : l'écriture de la page échoue au milieu de la transaction.
    store
        .conn
        .execute_batch(
            "CREATE TEMP TRIGGER refuse_page BEFORE UPDATE OF updated_at ON pages
             BEGIN SELECT RAISE(ABORT, 'disque plein'); END;",
        )
        .unwrap();
    assert!(store.move_page_image(&id, &gesture, dir.path()).is_err());
    // Rien n'a bougé : ni la couverture, ni le contenu, ni l'état Yjs ; le fichier créé pour
    // l'image intégrée est retiré.
    assert_eq!(cover_of(&store, &id), Some(cover(WEB)));
    assert_eq!(contents(&store, &id), ydoc::normalize(&content));
    assert_eq!(store.read_doc_state(&id).unwrap().unwrap().state, state);
    assert!(files(dir.path()).is_empty());
    store.conn.execute_batch("DROP TRIGGER refuse_page;").unwrap();

    // Le même geste aboutit ensuite, et les deux images sont toujours là.
    let moved = store.move_page_image(&id, &gesture, dir.path()).unwrap();
    let attached = cover_image(moved.cover.as_ref()).unwrap();
    assert_eq!(files(dir.path()), vec![attached]);
    assert!(contents(&store, &id).to_string().contains(WEB));
}

#[test]
fn an_embedded_image_leaves_as_an_attachment_in_the_same_operation() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let source = data(&png(3));
    let id = page(&store, doc(vec![p("Avant"), embedded(&source, "Phare")]), None, true);
    // Vers la couverture : la `data:` sort en pièce jointe, et c'est elle que cite la couverture.
    let asked = json!({ "type": "image", "value": source, "image": { "alt": "Phare" } });
    let moved = store
        .move_page_image(&id, &to_cover(&source, vec![1], Value::Null, asked, None), dir.path())
        .unwrap();
    let attached = cover_image(moved.cover.as_ref()).unwrap();
    assert!(
        crate::is_attachment_id(&attached) && attached.ends_with(".png"),
        "{attached}"
    );
    assert_eq!(files(dir.path()), vec![attached.clone()]);
    assert_eq!(std::fs::read(dir.path().join(&attached)).unwrap(), png(3));
    assert_eq!(moved.cover.as_ref().unwrap()["image"], json!({ "alt": "Phare" }));
    assert_eq!(cover_of(&store, &id), moved.cover);
    assert_eq!(contents(&store, &id), ydoc::normalize(&doc(vec![p("Avant")])));
    // Plus aucune `data:` dans la page.
    assert!(!store.get_page(&id).unwrap().content.to_string().contains("data:"));

    // Une couverture intégrée (image importée pour la couverture) vers le contenu : pièce jointe aussi.
    let uploaded = data(&png(9));
    let id = page(&store, doc(vec![p("Texte")]), Some(cover(&uploaded)), true);
    let back = to_content(embedded(&uploaded, "Photo"), cover(&uploaded), vec![0]);
    store.move_page_image(&id, &back, dir.path()).unwrap();
    let content = contents(&store, &id);
    let node = &content["content"][0];
    assert_eq!(node["type"], "image");
    assert!(node["attrs"].get("src").is_none());
    let second = node["attrs"]["attachment"].as_str().unwrap().to_owned();
    assert_eq!(node["attrs"]["alt"], "Photo");
    assert_eq!(std::fs::read(dir.path().join(&second)).unwrap(), png(9));
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(store.get_page(&id).unwrap().schema, 2);

    // Une `data:` qui ne se lit pas ne devient pas une couverture : refusé, rien n'est écrit.
    let broken = "data:image/png;base64,@@@";
    let content = doc(vec![embedded(broken, "Abîmée"), p("Texte")]);
    let id = page(&store, content.clone(), None, true);
    let asked = json!({ "type": "image", "value": broken });
    assert!(matches!(
        store.move_page_image(&id, &to_cover(broken, vec![0], Value::Null, asked, None), dir.path()),
        Err(CoreError::ImageNotAttachable(_))
    ));
    assert_eq!(contents(&store, &id), ydoc::normalize(&content));
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(files(dir.path()).len(), 2);
}

#[test]
fn a_journal_entry_keeps_its_images_in_what_it_seals() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let source = data(&png(5));
    let content = doc(vec![p("Cher journal"), embedded(&source, "Photo")]);
    let id = page(&store, content.clone(), None, true);
    let journal = PageMetaPatch {
        appearance: Some(Some(json!({ "journal": { "date": "2026-12-01" } }))),
        ..PageMetaPatch::default()
    };
    store.update_page_meta(&id, journal).unwrap();
    // Verrouillage non activé : la `data:` passe telle quelle en couverture, aucun fichier.
    let after = json!({ "type": "image", "value": source });
    store
        .move_page_image(
            &id,
            &to_cover(&source, vec![1], Value::Null, after.clone(), None),
            dir.path(),
        )
        .unwrap();
    assert_eq!(cover_of(&store, &id), Some(after.clone()));
    assert_eq!(contents(&store, &id), ydoc::normalize(&doc(vec![p("Cher journal")])));
    assert!(files(dir.path()).is_empty());

    // Verrouillage activé : l'entrée est scellée, sans état Yjs. Le geste s'applique à son
    // contenu ouvert, rescellé avec sa couverture.
    store.journal_enable("une phrase longue et secrète", "fr").unwrap();
    let back = to_content(embedded(&source, "Photo"), after.clone(), vec![1]);
    store.move_page_image(&id, &back, dir.path()).unwrap();
    let opened = store.get_page(&id).unwrap();
    assert_eq!(opened.cover, None);
    assert_eq!(ydoc::normalize(&opened.content), ydoc::normalize(&content));
    assert!(files(dir.path()).is_empty());
    // Rien de l'image n'est en clair dans la base.
    let raw: String = store
        .conn
        .query_row(
            "SELECT content || coalesce(cover, '') FROM pages WHERE id = ?1",
            [&id],
            |r| r.get(0),
        )
        .unwrap();
    assert!(!raw.contains("data:image"));

    // Journal verrouillé : l'entrée ne se lit pas, le geste est refusé.
    store.journal_lock().unwrap();
    let again = to_cover(&source, vec![1], Value::Null, after, None);
    assert!(matches!(
        store.move_page_image(&id, &again, dir.path()),
        Err(CoreError::JournalLocked(_))
    ));
}

#[test]
fn a_document_never_opened_starts_from_its_seed() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let content = doc(vec![p("Avant"), image(PHOTO, "Quais")]);
    let id = page(&store, content.clone(), None, false);
    assert!(store.read_doc_state(&id).unwrap().is_none());
    let seed = ydoc::seed_state(&id, &content).unwrap();
    store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![1], Value::Null, cover(PHOTO), None),
            dir.path(),
        )
        .unwrap();
    // La page est maintenant tenue en Yjs, son état parti de l'amorce commune à tous les appareils :
    // un appareil qui l'ouvre au contenu d'avant fusionne sans rien dupliquer.
    assert_eq!(contents(&store, &id), ydoc::normalize(&doc(vec![p("Avant")])));
    let state = store.read_doc_state(&id).unwrap().unwrap().state;
    let merged = ydoc::apply(&state, &[&seed]).unwrap();
    assert_eq!(
        ydoc::normalize(&ydoc::to_json(&merged).unwrap()),
        ydoc::normalize(&doc(vec![p("Avant")]))
    );
}

/// Le geste écrit dans l'état Yjs sous un client neuf : il est retenu comme ceux de l'éditeur,
/// sans quoi l'image reposée dans un conteneur déplacé ailleurs au même moment ne le suivrait
/// pas (#592).
#[test]
fn the_client_of_the_gesture_is_noted_as_one_of_this_device() {
    use yrs::updates::decoder::Decode;
    use yrs::{ReadTxn, Transact};
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let look = json!({ "type": "image", "value": PHOTO, "image": { "caption": "Quais" } });
    let id = page(&store, doc(vec![p("Avant"), p("Après")]), Some(look.clone()), true);
    let before = store.doc_clients();
    // La couverture revient dans le contenu : le geste y écrit un bloc.
    let back = to_content(image(PHOTO, "Quais"), look, vec![1]);
    store.move_page_image(&id, &back, dir.path()).unwrap();
    let noted: Vec<u64> = store
        .doc_clients()
        .into_iter()
        .filter(|client| !before.contains(client))
        .collect();
    assert_eq!(noted.len(), 1, "le client du geste est retenu");
    // C'est bien celui qui a écrit dans l'état.
    let state = store.read_doc_state(&id).unwrap().unwrap().state;
    let merged = yrs::Doc::new();
    merged
        .transact_mut()
        .apply_update(yrs::Update::decode_v1(&state).unwrap())
        .unwrap();
    assert!(
        merged
            .transact()
            .state_vector()
            .get(&yrs::block::ClientID::new(noted[0]))
            > 0
    );
}

#[test]
fn what_is_typed_elsewhere_during_the_gesture_is_kept() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    // L'image est dans une colonne : seul ce bloc change, pas la colonne entière.
    let columns = |left: Vec<Value>| {
        json!({ "type": "columns", "content": [
            { "type": "column", "content": left },
            { "type": "column", "content": [p("Droite")] },
        ] })
    };
    let id = page(
        &store,
        doc(vec![p("Avant"), columns(vec![image(PHOTO, "Quais")]), p("Après")]),
        None,
        true,
    );
    let opened = store.read_doc_state(&id).unwrap().unwrap().state;
    // Un éditeur resté à l'état d'avant tape dans l'autre colonne pendant le geste.
    let typed = {
        use yrs::updates::decoder::Decode;
        use yrs::{GetString, ReadTxn, Text, Transact, XmlFragment};
        let editor = yrs::Doc::with_options(yrs::Options {
            client_id: yrs::block::ClientID::new(77),
            offset_kind: yrs::OffsetKind::Utf16,
            ..yrs::Options::default()
        });
        editor
            .transact_mut()
            .apply_update(yrs::Update::decode_v1(&opened).unwrap())
            .unwrap();
        let fragment = editor.get_or_insert_xml_fragment("default");
        let before = editor.transact().state_vector();
        {
            let mut txn = editor.transact_mut();
            let element = |node: Option<yrs::XmlOut>| match node {
                Some(yrs::XmlOut::Element(element)) => element,
                _ => panic!("bloc attendu"),
            };
            let right = element(element(fragment.get(&txn, 1)).get(&txn, 1));
            let paragraph = element(right.get(&txn, 0));
            assert_eq!(paragraph.tag().as_ref(), "paragraph");
            let Some(yrs::XmlOut::Text(text)) = paragraph.get(&txn, 0) else {
                panic!("texte attendu");
            };
            let end = text.get_string(&txn).encode_utf16().count() as u32;
            text.insert(&mut txn, end, " retouchée");
        }
        let update = editor.transact().encode_diff_v1(&before);
        update
    };
    store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![1, 0, 0], Value::Null, cover(PHOTO), None),
            dir.path(),
        )
        .unwrap();
    // La colonne vidée garde un paragraphe vide.
    let emptied = doc(vec![
        p("Avant"),
        columns(vec![json!({ "type": "paragraph" })]),
        p("Après"),
    ]);
    assert_eq!(contents(&store, &id), ydoc::normalize(&emptied));
    // La saisie de l'éditeur dépassé fusionne : elle est gardée, et l'image ne revient pas.
    store.merge_doc_update(&id, &typed).unwrap();
    let merged = contents(&store, &id).to_string();
    assert!(merged.contains("Droite retouchée"), "{merged}");
    assert!(!merged.contains(PHOTO));
    assert_eq!(cover_of(&store, &id), Some(cover(PHOTO)));
}

#[test]
fn only_a_writable_document_takes_the_gesture() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let gesture = to_cover(PHOTO, vec![0], Value::Null, cover(PHOTO), None);
    let base = store
        .create_page(NewPage {
            parent_id: None,
            title: "Base".into(),
            kind: PageKind::Database,
            icon: None,
        })
        .unwrap();
    assert!(matches!(
        store.move_page_image(&base.id, &gesture, dir.path()),
        Err(CoreError::ReadOnlyContent(_))
    ));
    // Page reçue avant son journal : en lecture seule jusqu'à son arrivée.
    let id = page(&store, doc(vec![image(PHOTO, "")]), None, false);
    store.await_doc_state(&id).unwrap();
    assert!(matches!(
        store.move_page_image(&id, &gesture, dir.path()),
        Err(CoreError::ReadOnlyContent(_))
    ));
    assert!(matches!(
        store.move_page_image("absente", &gesture, dir.path()),
        Err(CoreError::PageNotFound(_))
    ));
}

#[test]
fn every_gesture_leaves_a_version_from_before() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    store.set_auto_versions(true);
    let id = page(&store, doc(vec![p("Avant"), image(PHOTO, "Quais")]), None, true);
    let before = store.list_versions(&id).unwrap().len();
    store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![1], Value::Null, cover(PHOTO), None),
            dir.path(),
        )
        .unwrap();
    store
        .move_page_image(
            &id,
            &to_content(image(PHOTO, "Quais"), cover(PHOTO), vec![0]),
            dir.path(),
        )
        .unwrap();
    // Une version par geste, même à quelques instants d'écart (pas la règle des 10 minutes).
    assert_eq!(store.list_versions(&id).unwrap().len(), before + 2);
    // Un geste refusé n'en laisse pas.
    let stale = to_cover(PHOTO, vec![0], cover(WEB), cover(PHOTO), None);
    assert!(store.move_page_image(&id, &stale, dir.path()).is_err());
    assert_eq!(store.list_versions(&id).unwrap().len(), before + 2);
}

/// Suite partagée avec le moteur de démonstration (`demoRowImage.test.ts`, `applyPageImageMove`) :
/// mêmes couvertures, mêmes contenus, mêmes changements de blocs, mêmes refus. Chaque changement
/// est aussi appliqué à l'état Yjs du document, qui doit donner le même contenu.
#[test]
fn shared_cases() {
    let cases: Value = serde_json::from_str(include_str!("../../tests/fixtures/page_image_cases.json")).unwrap();
    for case in cases["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let cover = Some(&case["cover"]).filter(|c| !c.is_null());
        let mut doc = case["content"].clone();
        let mv: PageImageMove = serde_json::from_value(case["move"].clone()).unwrap();
        let aliases: Vec<(String, String)> =
            serde_json::from_value(case.get("aliases").cloned().unwrap_or_else(|| json!([]))).unwrap();
        match (apply(cover, &mut doc, &mv, &aliases, "page"), case["error"].as_str()) {
            (Ok(applied), None) => {
                assert_eq!(applied.cover.unwrap_or(Value::Null), case["cover_after"], "{name}");
                assert_eq!(doc, case["content_after"], "{name}");
                assert_eq!(serde_json::to_value(&applied.edits).unwrap(), case["edits"], "{name}");
                // Le bloc annoncé comme entré est celui qui l'est vraiment.
                let put = applied.put.map_or(Value::Null, Value::String);
                assert_eq!(put, case.get("put").cloned().unwrap_or(Value::Null), "{name}");
                // Doubles du bloc qu'« Annuler » remettrait, comptés sur le contenu écrit.
                assert_eq!(
                    json!(applied.twins),
                    case.get("twins").cloned().unwrap_or(json!(0)),
                    "{name}"
                );
                let state = ydoc::seed_state("page", &case["content"]).unwrap();
                let (_, written) = ydoc::edit_blocks_update(&state, 7, &applied.edits).unwrap();
                assert_eq!(ydoc::normalize(&written), ydoc::normalize(&doc), "{name}");
            }
            (Err(CoreError::RowImageLost(_)), Some("rowImageLost")) => {}
            (Err(CoreError::RowImageChanged(_)), Some("rowImageChanged")) => {}
            (result, expected) => panic!("{name} : {result:?}, attendu {expected:?}"),
        }
    }
}

/// Relecture de la PR 551 (D1) : « Déplacer dans le contenu » quand le contenu cite déjà l'image
/// de la couverture. Aucun bloc n'entre, et le cœur le dit : « Annuler » n'a donc rien à retirer du
/// contenu, et le bloc qui y était n'est jamais touché.
#[test]
fn a_block_is_reported_as_entered_only_when_it_is() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let content = doc(vec![p("Avant"), image(PHOTO, "Le bloc à moi"), p("Après")]);
    let id = page(&store, content.clone(), Some(cover(PHOTO)), true);
    let moved = store
        .move_page_image(&id, &to_content(image(PHOTO, ""), cover(PHOTO), vec![0]), dir.path())
        .unwrap();
    assert_eq!(contents(&store, &id), ydoc::normalize(&content));
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(moved.put, None, "le cœur annonce un bloc entré alors qu'aucun ne l'est");
    // L'annulation : la couverture seule revient, le contenu reste celui d'avant.
    let back = PageImageMove {
        expect: vec![Value::Null],
        take: None,
        put: None,
        cover: Some(cover(PHOTO)),
    };
    store.move_page_image(&id, &back, dir.path()).unwrap();
    assert_eq!(contents(&store, &id), ydoc::normalize(&content));
    assert_eq!(cover_of(&store, &id), Some(cover(PHOTO)));

    // Un bloc vraiment entré est annoncé, sous la référence écrite.
    let id = page(&store, doc(vec![p("Texte")]), Some(cover(PHOTO)), true);
    let moved = store
        .move_page_image(&id, &to_content(image(PHOTO, ""), cover(PHOTO), vec![0]), dir.path())
        .unwrap();
    assert_eq!(moved.put.as_deref(), Some(PHOTO));
}

/// Le compte des doubles du bloc qu'« Annuler » remettrait est rendu avec le geste, calculé dans
/// la transaction sur le contenu écrit : l'interface ne relit pas la page pour le faire, et une
/// lecture en échec ou un second geste écrit entre-temps ne le fausse plus. Renvoyé tel quel,
/// il remet le bloc à côté de son double, une fois.
#[test]
fn the_twins_of_the_block_to_put_back_come_with_the_gesture() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let before = doc(vec![image(PHOTO, "Quais"), p("milieu"), image(PHOTO, "Quais")]);
    let id = page(&store, before.clone(), None, true);
    let written = json!({ "type": "image", "value": PHOTO, "image": { "caption": "Quais" } });
    let moved = store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![0], Value::Null, written.clone(), None),
            dir.path(),
        )
        .unwrap();
    assert_eq!(moved.twins, 1);
    // « Annuler », avec le compte rendu : le bloc revient à côté de son double.
    let undo = |twins| PageImageMove {
        expect: vec![written.clone()],
        take: None,
        put: Some(PutImage {
            node: image(PHOTO, "Quais"),
            path: vec![0],
            twins,
        }),
        cover: None,
    };
    let back = store.move_page_image(&id, &undo(moved.twins), dir.path()).unwrap();
    assert_eq!(back.put.as_deref(), Some(PHOTO));
    assert_eq!(back.twins, 0, "plus de couverture : aucun double à compter");
    assert_eq!(contents(&store, &id), ydoc::normalize(&before));
    // Un second « Annuler » (même compte) le trouve déjà remis : rien n'entre.
    let again = PageImageMove {
        expect: vec![Value::Null],
        ..undo(moved.twins)
    };
    assert_eq!(store.move_page_image(&id, &again, dir.path()).unwrap().put, None);
    assert_eq!(contents(&store, &id), ydoc::normalize(&before));
}

/// Relecture de la PR 551 (D7) : une image intégrée qui sort en pièce jointe est une conversion de
/// contenu. Elle laisse toujours une version d'avant, versions automatiques coupées ou non
/// (ADR 0020 §4), comme « Alléger les pages » ; un geste sans conversion suit le réglage.
#[test]
fn a_conversion_always_leaves_a_version_from_before() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    store.set_auto_versions(false);
    let source = data(&png(11));
    let id = page(&store, doc(vec![p("Avant"), embedded(&source, "Phare")]), None, true);
    assert!(store.list_versions(&id).unwrap().is_empty());
    let asked = json!({ "type": "image", "value": source });
    store
        .move_page_image(&id, &to_cover(&source, vec![1], Value::Null, asked, None), dir.path())
        .unwrap();
    assert_eq!(files(dir.path()).len(), 1);
    let versions = store.list_versions(&id).unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].origin, VersionOrigin::BeforeConvert);
    // La version d'avant porte encore l'image dans son contenu.
    let before = store.get_version(&versions[0].id).unwrap();
    assert!(before.page.content.to_string().contains("data:image/png"));

    // Sans conversion et sans versions automatiques : aucune version.
    let id = page(&store, doc(vec![image(PHOTO, "")]), None, true);
    store
        .move_page_image(
            &id,
            &to_cover(PHOTO, vec![0], Value::Null, cover(PHOTO), None),
            dir.path(),
        )
        .unwrap();
    assert!(store.list_versions(&id).unwrap().is_empty());
    // Un geste refusé qui aurait converti ne laisse ni version ni fichier.
    let other = data(&png(12));
    let id = page(&store, doc(vec![embedded(&other, "")]), None, true);
    let stale = to_cover(
        &other,
        vec![0],
        cover(WEB),
        json!({ "type": "image", "value": other }),
        None,
    );
    assert!(store.move_page_image(&id, &stale, dir.path()).is_err());
    assert!(store.list_versions(&id).unwrap().is_empty());
    assert_eq!(files(dir.path()).len(), 1);
}

/// Le contenu écrit est celui de l'état Yjs changé, comparé à celui que le geste devait donner.
/// Un état dont les indices ne sont pas ceux de son JSON (un texte vide au premier niveau, qu'un
/// document valide n'a jamais) ferait retirer un autre bloc que l'image : rien n'est écrit.
#[test]
fn a_content_that_does_not_follow_its_yjs_state_writes_nothing() {
    use yrs::updates::decoder::Decode;
    use yrs::{ReadTxn, Transact, XmlFragment};
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let content = doc(vec![p("Avant"), image(PHOTO, "Quais")]);
    let id = page(&store, content.clone(), None, true);
    // Un texte vide inséré en tête du fragment : absent du JSON dérivé, présent dans l'état.
    let state = store.read_doc_state(&id).unwrap().unwrap().state;
    let odd = {
        let ydoc = yrs::Doc::with_options(yrs::Options {
            client_id: yrs::block::ClientID::new(99),
            offset_kind: yrs::OffsetKind::Utf16,
            ..yrs::Options::default()
        });
        ydoc.transact_mut()
            .apply_update(yrs::Update::decode_v1(&state).unwrap())
            .unwrap();
        let fragment = ydoc.get_or_insert_xml_fragment("default");
        fragment.insert(&mut ydoc.transact_mut(), 0, yrs::XmlTextPrelim::new(""));
        let update = ydoc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
        update
    };
    store.write_doc_state(&id, &odd).unwrap();
    assert_eq!(
        ydoc::normalize(&ydoc::to_json(&odd).unwrap()),
        ydoc::normalize(&content)
    );

    let gesture = to_cover(PHOTO, vec![1], Value::Null, cover(PHOTO), None);
    assert!(matches!(
        store.move_page_image(&id, &gesture, dir.path()),
        Err(CoreError::InvalidContent { .. })
    ));
    // Ni la couverture, ni le contenu, ni l'état : le paragraphe « Avant » est toujours là.
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(store.read_doc_state(&id).unwrap().unwrap().state, odd);
    assert_eq!(
        ydoc::normalize(&store.get_page(&id).unwrap().content),
        ydoc::normalize(&content)
    );
}

/// Relecture de la PR 570 : dans une entrée du journal, une image intégrée passe telle quelle en
/// couverture (ADR 0020 §2). Une `data:` que le bandeau n'affiche pas (SVG, BMP) n'y passe pas :
/// la règle est celle du cœur (ADR 0006), l'interface ne fait qu'éteindre l'entrée.
#[test]
fn a_journal_cover_must_be_an_image_the_banner_shows() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let svg = "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=";
    let bmp = "data:image/bmp;base64,Qk0eAAAAAAAAABoAAAAMAAAAAQABAAEAGAAAAP8A";
    let content = doc(vec![p("Cher journal"), embedded(svg, "Dessin"), embedded(bmp, "Carte")]);
    let id = page(&store, content.clone(), None, true);
    let journal = PageMetaPatch {
        appearance: Some(Some(json!({ "journal": { "date": "2026-12-02" } }))),
        ..PageMetaPatch::default()
    };
    store.update_page_meta(&id, journal).unwrap();
    for (value, path) in [(svg, 1), (bmp, 2)] {
        let asked = json!({ "type": "image", "value": value });
        assert!(matches!(
            store.move_page_image(&id, &to_cover(value, vec![path], Value::Null, asked, None), dir.path()),
            Err(CoreError::CoverNotShown(_))
        ));
    }
    // Rien n'a bougé, et aucun fichier n'est créé.
    assert_eq!(cover_of(&store, &id), None);
    assert_eq!(contents(&store, &id), ydoc::normalize(&content));
    assert!(files(dir.path()).is_empty());
    assert!(row_image::shows_as_cover(&data(&png(1))));
    assert!(row_image::shows_as_cover("DATA:IMAGE/JPEG;base64,AAAA"));
    assert!(row_image::shows_as_cover(PHOTO));
    assert!(!row_image::shows_as_cover(svg));

    // Hors du journal, la même image sort en pièce jointe et devient la couverture.
    let id = page(&store, doc(vec![embedded(svg, "Dessin")]), None, true);
    let asked = json!({ "type": "image", "value": svg });
    let moved = store
        .move_page_image(&id, &to_cover(svg, vec![0], Value::Null, asked, None), dir.path())
        .unwrap();
    let attached = cover_image(moved.cover.as_ref()).unwrap();
    assert!(attached.ends_with(".svg"), "{attached}");
}
