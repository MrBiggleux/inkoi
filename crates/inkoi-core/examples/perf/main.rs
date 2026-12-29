//! Mesures de référence (ADR 0007, #93).
//!
//! ```text
//! cargo run --release -p inkoi-core --example perf -- --generate <dossier>
//! cargo run --release -p inkoi-core --example perf -- --run <dossier>
//! ```
//!
//! `--generate` crée `<dossier>/notylus.db`, base synthétique déterministe (5 000 pages, document
//! de 2 000 blocs, carnet de 50 000 tracés, base de 20 000 lignes, 30 000 liens, 2 000 tâches).
//! `--run` mesure chaque opération deux fois, à froid puis à chaud, sur une copie de la base (la
//! référence ne change pas), et affiche un tableau Markdown à reporter dans `docs/PERFORMANCE.md`.
//! Les opérations que le cœur ne fait pas encore (rétroliens, recherche, agenda) sont mesurées
//! par la méthode actuelle de l'application : lire toutes les pages concernées.

mod generate;

use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc};
use std::time::Instant;

use inkoi_core::database::RowQuery;
use inkoi_core::storage::CompactOptions;
use inkoi_core::{Database, NewPage, PageKind, PagePatch, SqliteStore};
use serde_json::{json, Value};
use uuid::Uuid;

use generate::Landmarks;

const DB: &str = "notylus.db";
const LANDMARKS: &str = "perf-landmarks.json";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let dir = |flag: &str| {
        args.iter()
            .position(|a| a == flag)
            .and_then(|i| args.get(i + 1))
            .map(PathBuf::from)
    };
    let (generate_dir, run_dir) = (dir("--generate"), dir("--run"));
    if generate_dir.is_none() && run_dir.is_none() {
        eprintln!("Usage : perf --generate <dossier> | --run <dossier>");
        std::process::exit(2);
    }
    if let Some(dir) = generate_dir {
        generate_into(&dir);
    }
    if let Some(dir) = run_dir {
        run(&dir);
    }
}

fn generate_into(dir: &Path) {
    std::fs::create_dir_all(dir).expect("dossier");
    let path = dir.join(DB);
    if path.exists() {
        std::fs::remove_file(&path).expect("ancienne base");
    }
    let start = Instant::now();
    let store = SqliteStore::open(&path).expect("base");
    let landmarks = generate::generate(&store).expect("génération");
    // Trois espaces (E1.3, ADR 0017) : les branches racines réparties tour à tour.
    let mut spaces = vec![inkoi_core::PERSONAL_SPACE.to_owned()];
    for name in ["Travail", "Livre"] {
        let space = store
            .create_space(inkoi_core::NewSpace {
                name: name.into(),
                ..Default::default()
            })
            .expect("espace");
        spaces.push(space.id);
    }
    let roots: Vec<String> = store
        .list_pages()
        .expect("pages")
        .into_iter()
        .filter(|p| p.parent_id.is_none())
        .map(|p| p.id)
        .collect();
    for (index, id) in roots.iter().enumerate() {
        store
            .move_page_to_space(id, &spaces[index % spaces.len()])
            .expect("espace de la branche");
    }
    let landmarks = serde_json::json!({
        "heavyDocument": landmarks.heavy_document,
        "heavyNotebook": landmarks.heavy_notebook,
        "heavyDatabase": landmarks.heavy_database,
        "mostLinked": landmarks.most_linked,
        "heavyWhiteboard": landmarks.heavy_whiteboard,
    });
    std::fs::write(dir.join(LANDMARKS), landmarks.to_string()).expect("repères");
    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    println!(
        "Base générée : {} ({} pages et un tableau blanc, {:.0} Mo) en {:.1} s",
        path.display(),
        generate::TOTAL,
        size as f64 / 1e6,
        start.elapsed().as_secs_f64()
    );
}

fn landmarks(dir: &Path) -> Landmarks {
    let raw: Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join(LANDMARKS)).expect("repères : lancer --generate d'abord"),
    )
    .expect("repères lisibles");
    let get = |k: &str| raw[k].as_str().expect("repère").to_owned();
    Landmarks {
        heavy_document: get("heavyDocument"),
        heavy_notebook: get("heavyNotebook"),
        heavy_database: get("heavyDatabase"),
        most_linked: get("mostLinked"),
        // Absent d'une base générée avant l'ADR 0023 : ses mesures sont alors passées.
        heavy_whiteboard: raw["heavyWhiteboard"].as_str().map(str::to_owned),
    }
}

/// Une ligne du tableau : opération, froid, chaud, cible.
struct Row {
    name: &'static str,
    cold: f64,
    warm: f64,
    target: Option<f64>,
    note: &'static str,
}

/// Mesure `f` deux fois (froid, puis chaud), en millisecondes.
fn twice<T>(mut f: impl FnMut() -> T) -> (f64, f64, T) {
    let start = Instant::now();
    let _ = f();
    let cold = start.elapsed().as_secs_f64() * 1e3;
    let start = Instant::now();
    let value = f();
    (cold, start.elapsed().as_secs_f64() * 1e3, value)
}

/// Deux opérations différentes à la suite (par exemple insérer puis retirer) : leurs durées.
fn twice_steps(mut first: impl FnMut(), mut second: impl FnMut()) -> (f64, f64, ()) {
    let start = Instant::now();
    first();
    let a = start.elapsed().as_secs_f64() * 1e3;
    let start = Instant::now();
    second();
    (a, start.elapsed().as_secs_f64() * 1e3, ())
}

/// Parcourt un contenu JSON : appelle `f` sur chaque objet.
fn walk(value: &Value, f: &mut impl FnMut(&serde_json::Map<String, Value>)) {
    match value {
        Value::Object(map) => {
            f(map);
            for v in map.values() {
                walk(v, f);
            }
        }
        Value::Array(items) => items.iter().for_each(|v| walk(v, f)),
        _ => {}
    }
}

/// Deux saisies faites dans l'éditeur sur un document tenu en Yjs : pour chacune, la mise à jour
/// Yjs d'un caractère tapé dans le premier paragraphe, et le JSON du document qui en résulte.
fn editor_edits(state: &[u8], letters: [&str; 2]) -> Vec<(Vec<u8>, Value)> {
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, ReadTxn, Text, Transact, Update, XmlFragment, XmlOut};
    let doc = Doc::new();
    doc.transact_mut()
        .apply_update(Update::decode_v1(state).expect("état"))
        .expect("état");
    let fragment = doc.get_or_insert_xml_fragment(inkoi_core::ydoc::FRAGMENT);
    let text = {
        let txn = doc.transact();
        fragment
            .children(&txn)
            .find_map(|node| match node {
                XmlOut::Element(el) if el.tag().as_ref() == "paragraph" => match el.get(&txn, 0) {
                    Some(XmlOut::Text(text)) => Some(text),
                    _ => None,
                },
                _ => None,
            })
            .expect("paragraphe")
    };
    letters
        .into_iter()
        .map(|letter| {
            let before = doc.transact().state_vector();
            text.insert(&mut doc.transact_mut(), 0, letter);
            let update = doc.transact().encode_state_as_update_v1(&before);
            let full = doc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
            (update, inkoi_core::ydoc::to_json(&full).expect("JSON"))
        })
        .collect()
}

/// Registre des déplacements (#592) : ce que deux sortes d'écritures hors de l'éditeur y laissent
/// dans le document de 2 000 blocs, et ce que coûte ensuite la fusion d'une frappe venue d'un
/// autre appareil. Premier et dernier blocs changés : rien ne change de place, le registre reste
/// vide. Document retourné : tous les blocs changent de place, 6 645 entrées par écriture (blocs,
/// descendants et textes). Entre les deux, le registre seul : 16 000 entrées reçues d'un autre
/// appareil sans qu'aucun bloc ne change. Sur des copies de la base : les autres mesures n'en
/// voient rien.
fn registry_section(dir: &Path, heavy: &str) {
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, Map, Transact, Update};
    let work = tempfile::tempdir().expect("dossier temporaire");
    let path = work.path().join(DB);
    std::fs::copy(dir.join(DB), &path).expect("copie de la base");
    let store = SqliteStore::open(&path).expect("base");
    let entries = |state: &[u8]| {
        let doc = Doc::new();
        let moves = doc.get_or_insert_map("moves");
        doc.transact_mut()
            .apply_update(Update::decode_v1(state).expect("état"))
            .expect("état");
        let len = moves.len(&doc.transact());
        len
    };
    // Une lettre ajoutée au premier texte d'un bloc.
    fn retouch(node: &mut Value, letter: &str) -> bool {
        if let Some(text) = node.get("text").and_then(Value::as_str) {
            node["text"] = Value::String(format!("{text}{letter}"));
            return true;
        }
        match node.get_mut("content").and_then(Value::as_array_mut) {
            Some(children) => children.iter_mut().any(|child| retouch(child, letter)),
            None => false,
        }
    }
    let ms = |start: Instant| start.elapsed().as_secs_f64() * 1e3;
    println!("### Registre des déplacements (#592)\n");
    println!("| Écritures hors de l'éditeur | Entrées au registre | État (ko) | Dernière écriture (ms) | Fusion d'une frappe (ms) |");
    println!("| --- | ---: | ---: | ---: | ---: |");
    // Fusion d'une lettre tapée ailleurs, sur l'état publié : ce que la suite fait grossir ou non.
    let merge = |store: &SqliteStore, letters: [&str; 2]| {
        for push in store.doc_pushes().expect("modifications à publier") {
            if push.page_id == heavy {
                store.doc_published(&push).expect("publication");
            }
        }
        let state = store.doc_state(heavy).expect("état Yjs").state;
        let (typed, _) = editor_edits(&state, letters).swap_remove(0);
        let start = Instant::now();
        store.apply_remote_doc(heavy, &typed).expect("fusion");
        (ms(start), state)
    };
    let (merged, state) = merge(&store, ["g", "h"]);
    println!(
        "| aucune | {} | {:.0} | — | {merged:.1} |",
        entries(&state),
        state.len() as f64 / 1e3
    );
    // Le registre seul : 16 000 entrées venues d'un autre appareil, sans qu'aucun bloc ne change,
    // sur une autre copie de la base.
    {
        use yrs::{Any, ReadTxn};
        let path = work.path().join("registre.db");
        std::fs::copy(dir.join(DB), &path).expect("copie de la base");
        let store = SqliteStore::open(&path).expect("base");
        let state = store.doc_state(heavy).expect("état Yjs").state;
        let doc = Doc::with_client_id(778);
        let moves = doc.get_or_insert_map("moves");
        doc.transact_mut()
            .apply_update(Update::decode_v1(&state).expect("état"))
            .expect("état");
        let before = doc.transact().state_vector();
        let int = |n: i64| Any::Number(yrs::Number::Int(n));
        let map = |pairs: Vec<(&str, Any)>| {
            let pairs: std::collections::HashMap<String, Any> =
                pairs.into_iter().map(|(key, value)| (key.to_owned(), value)).collect();
            Any::Map(pairs.into())
        };
        {
            let mut txn = doc.transact_mut();
            let known = map(vec![("777", int(16_000)), ("778", int(0))]);
            moves.insert(&mut txn, "@778:0", map(vec![("known", known)]));
            let by = Any::Array(vec![int(778), int(0), int(16_001)].into());
            for i in 0..16_000_i64 {
                let mut entry = vec![("to", Any::String(format!("779:{i}").into())), ("by", by.clone())];
                // Un type sur deux est un texte, avec la provenance de ses caractères.
                if i % 2 == 1 {
                    let src = vec![int(779), int(i), int(777), int(i), int(40)];
                    entry.push(("src", Any::Array(src.into())));
                }
                moves.insert(&mut txn, format!("777:{i}/778:0"), map(entry));
            }
        }
        let update = doc.transact().encode_state_as_update_v1(&before);
        let start = Instant::now();
        store.apply_remote_doc(heavy, &update).expect("fusion du registre");
        let written = ms(start);
        let (merged, state) = merge(&store, ["g", "h"]);
        println!(
            "| aucune, 16 000 entrées reçues d'un autre appareil | {} | {:.0} | {written:.1} (leur fusion) | {merged:.1} |",
            entries(&state),
            state.len() as f64 / 1e3,
        );
    }
    // 10 000 entrées sur une même source, écrites par des appareils qui s'ignorent tous : le pire
    // cas des entrées qu'aucune ne suit (`heads_of`), relues à chaque déplacement de cette source.
    // Puis une entrée de plus, sur une autre copie de la base.
    {
        use yrs::{Any, ReadTxn};
        let path = work.path().join("source.db");
        std::fs::copy(dir.join(DB), &path).expect("copie de la base");
        let store = SqliteStore::open(&path).expect("base");
        let state = store.doc_state(heavy).expect("état Yjs").state;
        let int = |n: i64| Any::Number(yrs::Number::Int(n));
        let map = |pairs: Vec<(&str, Any)>| {
            let pairs: std::collections::HashMap<String, Any> =
                pairs.into_iter().map(|(key, value)| (key.to_owned(), value)).collect();
            Any::Map(pairs.into())
        };
        let entries_from = |state: &[u8], clients: std::ops::Range<i64>| {
            let doc = Doc::with_client_id(776);
            let moves = doc.get_or_insert_map("moves");
            doc.transact_mut()
                .apply_update(Update::decode_v1(state).expect("état"))
                .expect("état");
            let before = doc.transact().state_vector();
            {
                let mut txn = doc.transact_mut();
                for client in clients {
                    let entry = vec![
                        ("to", Any::String(format!("{client}:0").into())),
                        ("by", Any::Array(vec![int(client), int(0), int(1)].into())),
                        ("known", map(vec![])),
                    ];
                    moves.insert(&mut txn, format!("777:5/{client}:0"), map(entry));
                }
            }
            let update = doc.transact().encode_state_as_update_v1(&before);
            update
        };
        let update = entries_from(&state, 10_000..20_000);
        let start = Instant::now();
        store.apply_remote_doc(heavy, &update).expect("fusion des entrées");
        let written = ms(start);
        let state = store.doc_state(heavy).expect("état Yjs").state;
        let one = entries_from(&state, 20_000..20_001);
        let start = Instant::now();
        store.apply_remote_doc(heavy, &one).expect("fusion d'une entrée");
        let next = ms(start);
        let (merged, state) = merge(&store, ["g", "h"]);
        println!(
            "| aucune, 10 000 entrées reçues sur une même source, puis une de plus | {} | {:.0} | {written:.1} (leur fusion), {next:.1} (une de plus) | {merged:.1} |",
            entries(&state),
            state.len() as f64 / 1e3,
        );
    }
    type Change = fn(&mut Vec<Value>, usize);
    let series: [(&str, Change); 2] = [
        ("premier et dernier blocs changés", |blocks, round| {
            let last = blocks.len() - 1;
            let letter = ["k", "l", "m", "n"][round % 4];
            assert!(retouch(&mut blocks[0], letter) && retouch(&mut blocks[last], letter));
        }),
        ("document retourné", |blocks, _| blocks.reverse()),
    ];
    for (label, change) in series {
        for round in 0..4 {
            let mut content = store.get_page(heavy).expect("document").content;
            change(content["content"].as_array_mut().expect("blocs"), round);
            let start = Instant::now();
            store
                .update_page(
                    heavy,
                    PagePatch {
                        content: Some(content),
                        ..Default::default()
                    },
                )
                .expect("écriture hors de l'éditeur");
            let written = ms(start);
            if round == 2 {
                continue;
            }
            let (merged, state) = merge(&store, ["o", "p"]);
            println!(
                "| {label}, {} fois | {} | {:.0} | {written:.1} | {merged:.1} |",
                round + 1,
                entries(&state),
                state.len() as f64 / 1e3,
            );
        }
    }
    println!();
}

/// Photo de synthèse en JPEG, `data:` comprise : 1 200 × 900 px avec du grain, pour peser ce que
/// pèse une photo importée (≈ 0,35 Mo). `n` change le grain : cinquante photos, cinquante fichiers.
/// Pages touchées par #635 (#638) : le repérage, fait une fois, sur une copie de la base où
/// **chaque** document est tenu en Yjs (amorcé ici : le pire cas, la base de référence n'en amorce
/// qu'une partie), puis ce que coûte un passage ordinaire une fois le repérage fait, puis la
/// réparation du document de 2 000 blocs, touché (sauvegarde de la base et essai à blanc compris).
fn gaps_section(dir: &Path, heavy: &str) {
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, Options, Text, Transact, Update, XmlElementPrelim, XmlFragment, XmlOut};
    let work = tempfile::tempdir().expect("dossier temporaire");
    let path = work.path().join(DB);
    std::fs::copy(dir.join(DB), &path).expect("copie de la base");
    let store = SqliteStore::open(&path).expect("base");
    let documents: Vec<String> = store
        .list_pages()
        .expect("pages")
        .into_iter()
        .filter(|p| p.kind == PageKind::Document)
        .map(|p| p.id)
        .collect();
    for id in &documents {
        let _ = store.doc_state(id);
    }
    // Le document de 2 000 blocs touché : le paragraphe ajouté à l'ouverture perdu, une lettre
    // tapée dans le premier texte gardée (reçue sans contrôle, comme l'écrivait #635).
    let state = store.doc_state(heavy).expect("état Yjs").state;
    let doc = Doc::with_options(Options {
        client_id: yrs::block::ClientID::new(635),
        offset_kind: yrs::OffsetKind::Utf16,
        ..Options::default()
    });
    doc.transact_mut()
        .apply_update(Update::decode_v1(&state).expect("état"))
        .expect("état");
    let fragment = doc.get_or_insert_xml_fragment("default");
    {
        let mut txn = doc.transact_mut();
        let len = fragment.len(&txn);
        fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
    }
    let typed = {
        let mut txn = doc.transact_mut();
        let text = (0..fragment.len(&txn))
            .find_map(|i| match fragment.get(&txn, i) {
                Some(XmlOut::Element(block)) => match block.get(&txn, 0) {
                    Some(XmlOut::Text(text)) => Some(text),
                    _ => None,
                },
                _ => None,
            })
            .expect("texte");
        text.insert(&mut txn, 0, "x");
        txn.encode_update_v1()
    };
    store.apply_remote_doc(heavy, &typed).expect("page touchée");
    store
        .set_setting(inkoi_core::ygaps::SCANNED_KEY, &json!(false))
        .expect("marqueur");
    let ms = |start: Instant| start.elapsed().as_secs_f64() * 1e3;
    let start = Instant::now();
    let found = store.doc_gaps_pending().expect("repérage");
    let scan = ms(start);
    assert_eq!(found.pages, [heavy.to_owned()]);
    let start = Instant::now();
    store.doc_gaps_pending().expect("repérage");
    let again = ms(start);
    let others = found
        .pages
        .iter()
        .map(|id| (id.clone(), std::collections::HashSet::new()))
        .collect();
    let start = Instant::now();
    let done = store.repair_doc_gaps(&others).expect("réparation");
    let repair = ms(start);
    assert_eq!(done.repaired.len(), 1);
    let start = Instant::now();
    store.repair_doc_gaps(&others).expect("réparation");
    let replay = ms(start);
    println!("### Pages touchées par #635 (#638)\n");
    println!("| Opération | Durée (ms) |");
    println!("| --- | ---: |");
    println!(
        "| Repérage, une fois, sur les {} documents tenus en Yjs | {scan:.1} |",
        documents.len()
    );
    println!("| Passage ordinaire ensuite (rien à juger) | {again:.2} |");
    println!("| Réparation du document de 2 000 blocs (sauvegarde de la base comprise) | {repair:.1} |");
    println!("| Réparation relancée (rien à faire) | {replay:.2} |\n");
}

fn embedded_photo(n: u32) -> String {
    use base64::Engine;
    let mut seed = 0x9e37_79b9_u32.wrapping_mul(n + 1) | 1;
    let photo = image::RgbImage::from_fn(1200, 900, |x, y| {
        seed ^= seed << 13;
        seed ^= seed >> 17;
        seed ^= seed << 5;
        let grain = (seed >> 27) as u8;
        image::Rgb([
            (x / 5) as u8 ^ grain,
            (y / 4) as u8 ^ grain,
            ((x + y) / 9) as u8 ^ grain,
        ])
    });
    let mut jpeg = std::io::Cursor::new(Vec::new());
    photo
        .write_with_encoder(image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 85))
        .expect("JPEG");
    format!(
        "data:image/jpeg;base64,{}",
        base64::engine::general_purpose::STANDARD.encode(jpeg.into_inner())
    )
}

fn run(dir: &Path) {
    let marks = landmarks(dir);
    // Copie : les écritures mesurées ne touchent pas la base de référence.
    let work = tempfile::tempdir().expect("dossier temporaire");
    let path = work.path().join(DB);
    std::fs::copy(dir.join(DB), &path).expect("copie de la base");
    let mut rows = Vec::new();
    let mut add = |name, (cold, warm): (f64, f64), target, note| {
        rows.push(Row {
            name,
            cold,
            warm,
            target,
            note,
        });
    };

    // Démarrage côté cœur : ouvrir la base, lire l'arborescence et les métadonnées.
    let (cold, warm, (store, count)) = twice(|| {
        let store = SqliteStore::open(&path).expect("base");
        let pages = store.list_pages().expect("pages");
        let _ = store.all_page_meta().expect("métadonnées");
        (store, pages.len())
    });
    add(
        "Ouverture de la base, arborescence et métadonnées",
        (cold, warm),
        None,
        "part du démarrage (< 800 ms)",
    );

    let (cold, warm, page) = twice(|| store.get_page(&marks.heavy_document).expect("document"));
    add(
        "Ouverture du document de 2 000 blocs (lecture)",
        (cold, warm),
        Some(300.0),
        "hors rendu de l'éditeur",
    );

    let content = page.content.clone();
    let (cold, warm, _) = twice(|| {
        store
            .update_page(
                &marks.heavy_document,
                PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .expect("enregistrement")
    });
    add(
        "Enregistrement de ce document",
        (cold, warm),
        Some(30.0),
        "liens indexés à l'écriture (#96)",
    );

    // Documents en Yjs (#101). Une saisie : un caractère tapé dans un paragraphe existant, chaque
    // mesure faisant une vraie modification (une mesure sans changement ne coûte presque rien).
    let typing = |content: &Value, letter: &str| {
        let mut content = content.clone();
        let block = content["content"]
            .as_array_mut()
            .and_then(|blocks| {
                blocks
                    .iter_mut()
                    .find(|b| b["type"] == "paragraph" && b["content"][0]["text"].is_string())
            })
            .expect("paragraphe");
        let text = block["content"][0]["text"].as_str().unwrap_or("").to_owned();
        block["content"][0]["text"] = Value::String(format!("{letter}{text}"));
        content
    };
    let mut letters = ["a", "b"].into_iter();
    let (cold, warm, _) = twice(|| {
        let next = typing(&page.content, letters.next().expect("lettre"));
        store
            .update_page(
                &marks.heavy_document,
                PagePatch {
                    content: Some(next),
                    ..Default::default()
                },
            )
            .expect("enregistrement")
    });
    add(
        "Saisie dans ce document, JSON seul (chemin d'avant #101)",
        (cold, warm),
        Some(30.0),
        "référence pour les deux lignes suivantes",
    );
    let (seeded, read, state) = twice(|| store.doc_state(&marks.heavy_document).expect("état Yjs").state);
    add(
        "État Yjs de ce document : amorce, puis lecture",
        (seeded, read),
        Some(300.0),
        "première ouverture dans l'éditeur, puis les suivantes",
    );
    // Deux saisies dans l'éditeur : la mise à jour Yjs et le JSON du document.
    let edits = editor_edits(&state, ["c", "d"]);
    let mut edits_iter = edits.iter();
    let (cold, warm, _) = twice(|| {
        let (update, content) = edits_iter.next().expect("saisie");
        store
            .save_doc(&marks.heavy_document, update, content.clone())
            .expect("enregistrement Yjs")
    });
    add(
        "Saisie depuis l'éditeur (mise à jour Yjs et JSON)",
        (cold, warm),
        Some(30.0),
        "état Yjs mis à jour, puis index (#101)",
    );
    let current = edits.last().expect("saisie").1.clone();
    let mut letters = ["e", "f"].into_iter();
    let (cold, warm, _) = twice(|| {
        let next = typing(&current, letters.next().expect("lettre"));
        store
            .update_page(
                &marks.heavy_document,
                PagePatch {
                    content: Some(next),
                    ..Default::default()
                },
            )
            .expect("enregistrement")
    });
    add(
        "Écriture hors de l'éditeur d'un document en Yjs",
        (cold, warm),
        Some(30.0),
        "agenda, modèles : seuls les blocs changés rejoignent l'état",
    );

    // Ce qui vient d'un autre appareil (#592). Une frappe : aucun bloc déplacé, la fusion ne lit
    // rien de plus qu'avant. Un bloc déplacé là-bas pendant qu'on y tape ici : la frappe est
    // reportée dans le bloc déplacé, et l'état d'avant la fusion est relu pour la retrouver.
    let heavy = &marks.heavy_document;
    let publish = |store: &SqliteStore| {
        for push in store.doc_pushes().expect("modifications à publier") {
            if &push.page_id == heavy {
                store.doc_published(&push).expect("publication");
            }
        }
    };
    publish(&store);
    let base = store.doc_state(heavy).expect("état Yjs").state;
    let typed = editor_edits(&base, ["g", "h"]);
    let mut typed_iter = typed.iter();
    let (cold, warm, _) = twice(|| {
        let (update, _) = typed_iter.next().expect("frappe");
        store.apply_remote_doc(heavy, update).expect("fusion")
    });
    add(
        "Fusion d'une frappe venue d'un autre appareil (document de 2 000 blocs)",
        (cold, warm),
        None,
        "aucun bloc déplacé : rien de plus n'est lu (#592)",
    );
    let mut merges = [0.0, 0.0];
    for (client, merge) in (592u64..).zip(&mut merges) {
        let state = store.doc_state(heavy).expect("état Yjs").state;
        let content = store.get_page(heavy).expect("document").content;
        // Ici : une lettre tapée dans le premier paragraphe, pas encore publiée.
        let (update, typed) = editor_edits(&state, ["i", "j"]).swap_remove(0);
        store.save_doc(heavy, &update, typed).expect("enregistrement Yjs");
        // Là-bas, sans cette lettre et page fermée : ce paragraphe échangé avec le bloc suivant.
        let mut moved = content.clone();
        let blocks = moved["content"].as_array_mut().expect("blocs");
        let at = blocks
            .iter()
            .position(|b| b["type"] == "paragraph" && b["content"][0]["text"].is_string())
            .expect("paragraphe");
        blocks.swap(at, at + 1);
        let (remote, _) = inkoi_core::ydoc::replace_update(&[&state], &moved, Some(&content), client)
            .expect("écriture hors de l'éditeur")
            .expect("blocs déplacés");
        let start = Instant::now();
        let changed = store.apply_remote_doc(heavy, &remote).expect("fusion");
        *merge = start.elapsed().as_secs_f64() * 1e3;
        assert!(changed, "le déplacement est arrivé");
        publish(&store);
    }
    add(
        "Fusion d'un bloc déplacé ailleurs pendant qu'on y tape ici (document de 2 000 blocs)",
        (merges[0], merges[1]),
        None,
        "la frappe est reportée dans le bloc déplacé (#592)",
    );

    // Images (ADR 0020 §5) : enregistrer un document de 2 000 blocs et 50 images, d'abord avec ses
    // images dans son contenu (`data:`, comme après un import d'avant le lot M1.4), puis allégé.
    let illustrated = {
        let mut content = page.content.clone();
        let blocks = content["content"].as_array_mut().expect("blocs");
        let step = blocks.len() / 50;
        for n in 0..50u32 {
            let image = serde_json::json!({
                "type": "image",
                "attrs": { "src": embedded_photo(n), "alt": format!("Photo {n}"), "caption": format!("Légende {n}") },
            });
            blocks.insert(n as usize * (step + 1), image);
        }
        let id = store
            .create_page(inkoi_core::NewPage {
                parent_id: None,
                title: "Document illustré".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .expect("page")
            .id;
        let patch = PagePatch {
            content: Some(content),
            ..Default::default()
        };
        store.update_page(&id, patch).expect("document illustré");
        id
    };
    let heavy = store.page_weight(&illustrated).expect("poids").bytes;
    let state = store.doc_state(&illustrated).expect("état Yjs").state;
    let edits = editor_edits(&state, ["g", "h"]);
    let mut edits_iter = edits.iter();
    let (cold, warm, _) = twice(|| {
        let (update, content) = edits_iter.next().expect("saisie");
        store
            .save_doc(&illustrated, update, content.clone())
            .expect("enregistrement Yjs")
    });
    add(
        "Saisie dans un document de 2 000 blocs et 50 images incorporées",
        (cold, warm),
        Some(30.0),
        "images en `data:` dans le contenu : ce que « Alléger les pages » retire",
    );
    let files = work.path().join("attachments");
    let (cold, warm, done) = twice(|| store.lighten_page(&illustrated, &files).expect("allègement"));
    assert_eq!(done.images, 0, "second passage : plus rien à sortir");
    add(
        "Allègement de ce document : 50 images sorties, puis plus rien à faire",
        (cold, warm),
        None,
        "une transaction, version d'avant comprise ; l'écrivain est tenu pendant ce temps",
    );
    let light = store.page_weight(&illustrated).expect("poids").bytes;
    let state = store.doc_state(&illustrated).expect("état Yjs").state;
    let edits = editor_edits(&state, ["i", "j"]);
    let mut edits_iter = edits.iter();
    let (cold, warm, _) = twice(|| {
        let (update, content) = edits_iter.next().expect("saisie");
        store
            .save_doc(&illustrated, update, content.clone())
            .expect("enregistrement Yjs")
    });
    add(
        "Saisie dans ce document allégé (50 images en pièces jointes)",
        (cold, warm),
        Some(30.0),
        "le contenu ne porte plus que l'identifiant de chaque image",
    );
    eprintln!(
        "Document illustré : {:.1} Mo avec ses 50 images incorporées, {:.2} Mo allégé.",
        heavy as f64 / 1_048_576.0,
        light as f64 / 1_048_576.0
    );

    // Paragraphe ajouté puis retiré en tête : tous les blocs suivants changent de rang.
    let paragraph =
        serde_json::json!({"type": "paragraph", "content": [{"type": "text", "text": "Nouveau paragraphe en tête"}]});
    let (added, removed, _) = twice_steps(
        || {
            let mut with_block = current.clone();
            with_block["content"]
                .as_array_mut()
                .expect("blocs")
                .insert(0, paragraph.clone());
            store
                .update_page(
                    &marks.heavy_document,
                    PagePatch {
                        content: Some(with_block),
                        ..Default::default()
                    },
                )
                .expect("ajout");
        },
        || {
            store
                .update_page(
                    &marks.heavy_document,
                    PagePatch {
                        content: Some(current.clone()),
                        ..Default::default()
                    },
                )
                .expect("retrait");
        },
    );
    add(
        "Paragraphe ajouté puis retiré en tête de ce document",
        (added, removed),
        Some(100.0),
        "ajout / retrait (et non froid / chaud) ; index de recherche par bloc",
    );

    let summaries = store.list_pages().expect("pages");
    let documents: Vec<&str> = summaries
        .iter()
        .filter(|p| p.kind == PageKind::Document)
        .map(|p| p.id.as_str())
        .collect();
    let (cold, warm, sources) = twice(|| {
        let mut sources = 0;
        for id in &documents {
            let page = store.get_page(id).expect("document");
            let mut cites = false;
            walk(&page.content, &mut |node| {
                cites |= node.get("type").and_then(Value::as_str) == Some("pageMention")
                    && node.get("attrs").and_then(|a| a.get("pageId")).and_then(Value::as_str)
                        == Some(marks.most_linked.as_str());
            });
            sources += usize::from(cites);
        }
        sources
    });
    let full_scan = (cold, warm);
    let (cold, warm, indexed) = twice(|| store.backlinks(&marks.most_linked).expect("rétroliens"));
    assert_eq!(
        indexed.len(),
        sources,
        "l'index et la relecture doivent donner les mêmes pages"
    );
    add(
        "Rétroliens d'une page (index `links`)",
        (cold, warm),
        Some(5.0),
        "table remplie à l'écriture (#96)",
    );
    add(
        "Rétroliens en relisant tous les documents (avant #96)",
        full_scan,
        None,
        "pour comparaison",
    );

    let (cold, warm, _) = twice(|| {
        store
            .list_pages()
            .expect("pages")
            .into_iter()
            .filter(|p| p.title.to_lowercase().contains("jardin"))
            .take(50)
            .count()
    });
    add(
        "Recherche dans les titres (palette actuelle)",
        (cold, warm),
        Some(50.0),
        "",
    );

    let all_ids: Vec<&str> = summaries.iter().map(|p| p.id.as_str()).collect();
    let (cold, warm, hits) = twice(|| {
        let mut hits = 0;
        for id in &all_ids {
            if let Ok(page) = store.get_page(id) {
                hits += usize::from(page.content.to_string().contains("Lisbonne"));
            }
        }
        hits
    });
    let full_scan = (cold, warm);
    // Recherche plein texte (#5) : index FTS5, 50 résultats avec extrait.
    let (cold, warm, found) = twice(|| store.search("Lisbonne", 50).expect("recherche"));
    assert_eq!(
        found.len(),
        hits.min(50),
        "l'index et la relecture doivent trouver autant de pages"
    );
    add(
        "Recherche dans le contenu (FTS5, 50 résultats avec extrait)",
        (cold, warm),
        Some(50.0),
        "index par bloc, bm25 (#5)",
    );
    // Espaces (E1.3) : la même recherche, limitée à l'espace qui a le plus de pages.
    let space = store
        .list_spaces()
        .expect("espaces")
        .into_iter()
        .max_by_key(|s| s.pages)
        .expect("un espace");
    let (cold, warm, in_space) = twice(|| {
        store
            .search_in("Lisbonne", 50, Some(&space.id))
            .expect("recherche dans un espace")
    });
    assert!(in_space.iter().all(|hit| hit.space_id == space.id));
    add(
        "Recherche dans un espace (FTS5, filtre par l'index des pages)",
        (cold, warm),
        Some(50.0),
        "E1.3 : 5 000 pages réparties en trois espaces",
    );
    let (cold, warm, _) = twice(|| store.search("lisb", 50).expect("recherche"));
    add(
        "Recherche pendant la frappe (préfixe « lisb »)",
        (cold, warm),
        Some(50.0),
        "dernier mot en début de mot",
    );
    // Ligne d'une base (ADR 0021) : le résultat porte le titre et l'icône de sa ligne, lus dans
    // la base de 20 000 lignes. On cherche le titre de sa dernière ligne, la plus loin à lire.
    let last_title = store.get_page(&marks.heavy_database).expect("base").content["rows"]
        .as_array()
        .and_then(|rows| rows.last())
        .and_then(|row| row["cells"]["title"].as_str())
        .unwrap_or_default()
        .to_owned();
    let (cold, warm, found) = twice(|| store.search(&last_title, 50).expect("recherche"));
    assert!(
        found
            .iter()
            .any(|hit| hit.page_id == marks.heavy_database && hit.row.is_some()),
        "la ligne trouvée dans la base de référence porte son titre"
    );
    add(
        "Recherche d'une ligne de la base de 20 000 lignes (titre et icône de la ligne)",
        (cold, warm),
        Some(50.0),
        "ADR 0021 : une lecture par base trouvée, `instr` avant `json_extract`",
    );
    add(
        "Recherche en relisant toutes les pages (avant #5)",
        full_scan,
        None,
        "pour comparaison",
    );

    // Carnet de 200 pages (#2) : comme l'interface l'ouvre (pages sans leurs tracés, sauf la
    // première), puis les tracés des pages affichées, puis la lecture complète (synchronisation).
    let (cold, warm, light) = twice(|| store.get_page_light(&marks.heavy_notebook).expect("carnet"));
    add(
        "Ouverture du carnet de 200 pages (page légère)",
        (cold, warm),
        Some(400.0),
        "tracés des pages lus à leur affichage",
    );
    let shown: Vec<String> = light.content["pages"]
        .as_array()
        .map(|pages| {
            pages
                .iter()
                .skip(1)
                .take(3)
                .filter_map(|p| p["id"].as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let (cold, warm, _) = twice(|| store.notebook_pages(&marks.heavy_notebook, &shown).expect("pages"));
    add(
        "Tracés de 3 pages affichées du carnet",
        (cold, warm),
        None,
        "en défilant",
    );
    let (cold, warm, notebook) = twice(|| store.get_page(&marks.heavy_notebook).expect("carnet"));
    add(
        "Lecture complète du carnet (50 000 tracés)",
        (cold, warm),
        None,
        "synchronisation, export, corbeille",
    );

    // Un tracé enregistré sur une page du carnet, comme l'interface l'envoie (pages sans leurs
    // tracés, sauf celle qui change) : sans états Yjs, puis avec (#109, carnet synchronisé).
    let mut strokes_of_page = notebook.content["pages"][1]["strokes"].clone();
    let mut drawn = 0;
    let mut save_stroke = || {
        drawn += 1;
        let mut content = light.content.clone();
        strokes_of_page.as_array_mut().expect("tracés").push(serde_json::json!({
            "id": format!("perf-{drawn}"), "tool": "pen", "color": "#23324d", "size": 3,
            "points": [{ "x": 10, "y": 10, "p": 0.5 }, { "x": 80, "y": 40, "p": 0.5 }]
        }));
        content["pages"][1]["strokes"] = strokes_of_page.clone();
        store
            .update_page(
                &marks.heavy_notebook,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .expect("tracé");
    };
    let (cold, warm, _) = twice(&mut save_stroke);
    add(
        "Tracé enregistré dans le carnet, sans états Yjs",
        (cold, warm),
        None,
        "seule sa page est réécrite (#2), en différé hors du fil de l'interface",
    );
    // Page dupliquée (#666), comme l'interface l'enregistre : la copie juste après sa page, avec
    // ses tracés sous d'autres identifiants (`strokes`), ou sans aucun (« Dupliquer vierge ») ;
    // les autres pages partent sans les leurs. Les tracés de la page sont lus avant, comme pour
    // une page jamais affichée (hors mesure : c'est la ligne « Tracés de 3 pages affichées »).
    // La copie est retirée ensuite, hors mesure aussi : le carnet reste à 200 pages pour la suite.
    let copies = std::cell::Cell::new(0);
    let duplicate = |strokes: bool| {
        copies.set(copies.get() + 1);
        let n = copies.get();
        let mut content = light.content.clone();
        let mut copy = content["pages"][1].clone();
        let source = copy["id"].as_str().expect("page").to_owned();
        let mut list = Vec::new();
        if strokes {
            let read = store
                .notebook_pages(&marks.heavy_notebook, std::slice::from_ref(&source))
                .expect("tracés");
            list = read[&source].as_array().expect("tracés").clone();
            for (index, stroke) in list.iter_mut().enumerate() {
                stroke["id"] = serde_json::json!(format!("copie-{n}-{index}"));
            }
        }
        let page = copy.as_object_mut().expect("page");
        page.remove("strokeCount");
        page.insert("id".into(), serde_json::json!(format!("copie-{n}")));
        page.insert("strokes".into(), Value::Array(list));
        content["pages"].as_array_mut().expect("pages").insert(2, copy);
        let write = |content: Value| {
            let patch = PagePatch {
                content: Some(content),
                ..Default::default()
            };
            store.update_page(&marks.heavy_notebook, patch).expect("carnet");
        };
        let start = Instant::now();
        write(content);
        let elapsed = start.elapsed().as_secs_f64() * 1e3;
        write(light.content.clone());
        elapsed
    };
    let one = [light.content["pages"][1]["id"].as_str().expect("page").to_owned()];
    let (cold, warm, _) = twice(|| store.notebook_pages(&marks.heavy_notebook, &one).expect("page"));
    add(
        "Tracés d'une page jamais affichée, lus avant sa copie",
        (cold, warm),
        None,
        "250 tracés ; la copie n'est jamais faite sans eux (#666)",
    );
    add(
        "Page vierge dupliquée dans le carnet de 200 pages, sans états Yjs",
        (duplicate(false), duplicate(false)),
        None,
        "une ligne de plus, les 200 autres changent de rang (#666)",
    );
    add(
        "Page de 250 tracés dupliquée dans le carnet de 200 pages, sans états Yjs",
        (duplicate(true), duplicate(true)),
        None,
        "la copie part avec ses tracés, la page d'origine garde les siens",
    );
    // Retour de la corbeille : seule la restauration est mesurée. Sans états Yjs d'abord.
    // `received` : mise à jour d'un autre appareil, arrivée pendant que le carnet est à la corbeille.
    let restore = |received: Option<(String, Vec<u8>)>| {
        store.trash_page(&marks.heavy_notebook).expect("corbeille");
        if let Some((doc_id, update)) = received {
            store.apply_remote_doc(&doc_id, &update).expect("journal reçu");
        }
        let start = Instant::now();
        store.trash_restore(&marks.heavy_notebook, None).expect("restauration");
        start.elapsed().as_secs_f64() * 1e3
    };
    add(
        "Restauration du carnet de 200 pages depuis la corbeille, sans états Yjs",
        (restore(None), restore(None)),
        None,
        "pages rangées et index refaits",
    );
    let start = Instant::now();
    store.seed_notebook_states(&marks.heavy_notebook).expect("amorce");
    let seeded = start.elapsed().as_secs_f64() * 1e3;
    add(
        "Amorce des états Yjs du carnet (une fois, à la synchronisation)",
        (seeded, seeded),
        None,
        "200 pages, 50 000 tracés (#109)",
    );
    let (cold, warm, _) = twice(&mut save_stroke);
    add(
        "Tracé enregistré dans le carnet, avec états Yjs",
        (cold, warm),
        None,
        "seul l'état de sa page est relu et complété (#109)",
    );
    add(
        "Page vierge dupliquée dans le carnet de 200 pages, avec états Yjs",
        (duplicate(false), duplicate(false)),
        None,
        "l'ordre du carnet et l'état de la copie seulement (#666)",
    );
    add(
        "Page de 250 tracés dupliquée dans le carnet de 200 pages, avec états Yjs",
        (duplicate(true), duplicate(true)),
        None,
        "l'état de la copie est amorcé avec ses tracés",
    );
    // Carnet synchronisé : au retour, il rejoint ses états (ils ont pu avancer pendant la
    // corbeille). Rien reçu entre-temps, puis un tracé reçu d'un autre appareil sur une page.
    add(
        "Restauration du carnet depuis la corbeille, avec états Yjs, rien reçu entre-temps",
        (restore(None), restore(None)),
        None,
        "carnet et états relus une fois pour les comparer, rien n'est réécrit",
    );
    let mut received = 0;
    let mut stroke_from_elsewhere = || {
        received += 1;
        let state = store
            .doc_content(&marks.heavy_notebook)
            .expect("états")
            .expect("carnet tenu en Yjs");
        let mut page = state["pages"][2].clone();
        let doc_id = inkoi_core::ynotebook::page_doc_id(&marks.heavy_notebook, page["id"].as_str().expect("page"));
        page["strokes"].as_array_mut().expect("tracés").push(serde_json::json!({
            "id": format!("recu-{received}"), "tool": "pen", "color": "#23324d", "size": 3,
            "points": [{ "x": 10, "y": 10, "p": 0.5 }, { "x": 80, "y": 40, "p": 0.5 }]
        }));
        let (current, _) = store
            .doc_snapshot_source(&doc_id)
            .expect("état")
            .expect("page tenue en Yjs");
        let (update, _) = inkoi_core::ynotebook::reconcile_page(&[&current], &page, 9)
            .expect("mise à jour")
            .expect("un tracé de plus");
        Some((doc_id, update))
    };
    add(
        "Restauration du carnet depuis la corbeille, avec états Yjs, un tracé reçu entre-temps",
        (restore(stroke_from_elsewhere()), restore(stroke_from_elsewhere())),
        None,
        "le carnet rejoint ses états, par le chemin d'une mise à jour reçue",
    );

    // Comme l'interface l'ouvre (#163) : lignes réassemblées, contenu riche remplacé par un aperçu.
    let (cold, warm, database) = twice(|| {
        let mut page = store.get_page(&marks.heavy_database).expect("base");
        inkoi_core::db_rows::light_rows(&mut page.content);
        page
    });
    add(
        "Ouverture de la base de 20 000 lignes (lecture)",
        (cold, warm),
        None,
        "lignes dans `db_rows` (#97), contenu riche des fiches à part (#163)",
    );
    // Fiche d'une ligne (#163) : contenu lu à l'ouverture, puis enregistré.
    let row_id = database.content["rows"][10]["id"].as_str().expect("ligne").to_owned();
    let mut letters = ["a", "b"].into_iter();
    let (cold, warm, _) = twice(|| {
        let content = serde_json::json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [{ "type": "text", "text": format!("Compte rendu {}", letters.next().unwrap_or("c")) }] },
            { "type": "taskList", "content": [{ "type": "taskItem", "attrs": { "checked": true }, "content": [{ "type": "paragraph" }] }] }
        ]});
        store
            .set_row_content(&marks.heavy_database, &row_id, Some(content))
            .expect("contenu de la fiche")
    });
    add(
        "Fiche d'une ligne de cette base : enregistrement de son contenu",
        (cold, warm),
        Some(100.0),
        "une ligne réécrite et réindexée (#163)",
    );
    // Tâches du contenu d'une ligne (ADR 0021 §5, lot R1.4) : une case à cocher datée, cochée puis
    // décochée ; seules les tâches de cette ligne sont réécrites.
    let mut checked = [true, false].into_iter();
    let (cold, warm, _) = twice(|| {
        let content = serde_json::json!({ "type": "doc", "content": [
            { "type": "taskList", "content": [{
                "type": "taskItem",
                "attrs": { "id": "perf-tache", "due": "2026-12-10", "checked": checked.next().unwrap_or(true) },
                "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Relancer le fournisseur" }] }]
            }] }
        ]});
        store
            .set_row_content(&marks.heavy_database, &row_id, Some(content))
            .expect("contenu de la fiche")
    });
    add(
        "Fiche d'une ligne : enregistrement d'un contenu qui porte une tâche datée",
        (cold, warm),
        Some(100.0),
        "les tâches de cette ligne seulement (R1.4)",
    );
    // Mesurée aussi par le cœur d'avant le lot (sans la tâche de la fiche) : rien n'y est vérifié.
    let (cold, warm, _) = twice(|| store.list_tasks().expect("tâches"));
    add(
        "Vue Tâches : toutes les tâches, lues dans l'index",
        (cold, warm),
        Some(100.0),
        "dates des bases et des documents, tâches du contenu des lignes",
    );
    let (cold, warm, _) = twice(|| store.row_content(&marks.heavy_database, &row_id).expect("contenu"));
    add(
        "Fiche d'une ligne de cette base : lecture de son contenu",
        (cold, warm),
        Some(16.0),
        "à l'ouverture de la fiche (#163)",
    );

    // Liens à la précision de la ligne (ADR 0021 §5). D'abord 200 fiches de la grande base qui
    // citent la page la plus citée : c'est l'état d'une base dont on se sert comme d'un carnet.
    let row_ids: Vec<String> = database.content["rows"]
        .as_array()
        .expect("lignes")
        .iter()
        .filter_map(|row| row["id"].as_str().map(str::to_owned))
        .collect();
    let cites = |text: &str| {
        serde_json::json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [
            { "type": "text", "text": text },
            { "type": "pageMention", "attrs": { "pageId": marks.most_linked, "title": "x" } }
        ] }] })
    };
    for row in row_ids.iter().step_by(100) {
        store
            .set_row_content(&marks.heavy_database, row, Some(cites("Voir ")))
            .expect("fiche qui cite");
    }
    let linked_row = row_ids[150].clone();
    let mut words = ["Noté dans ", "Repris de "].into_iter();
    let (cold, warm, _) = twice(|| {
        store
            .set_row_content(
                &marks.heavy_database,
                &linked_row,
                Some(cites(words.next().unwrap_or("Voir "))),
            )
            .expect("fiche qui cite")
    });
    add(
        "Fiche d'une ligne : enregistrement d'un contenu qui cite une page (200 fiches en citent déjà une)",
        (cold, warm),
        Some(100.0),
        "les liens de cette ligne seulement (ADR 0021 §5)",
    );
    // --- R1.3, lectures nouvelles : début
    let (cold, warm, named) = twice(|| store.backlinks_of(&marks.most_linked, None).expect("sources"));
    assert!(
        named.iter().filter(|s| s.row_id.is_some()).count() >= 200,
        "les lignes qui citent la page sont nommées"
    );
    add(
        "Rétroliens d'une page, lignes nommées (index `links` et `row_links`)",
        (cold, warm),
        Some(5.0),
        "une base qui cite par ses lignes est remplacée par ces lignes",
    );
    let (cold, warm, _) = twice(|| {
        store
            .backlinks_of(&marks.heavy_database, Some(&linked_row))
            .expect("sources d'une ligne")
    });
    add(
        "Rétroliens d'une ligne (index `row_links`)",
        (cold, warm),
        Some(5.0),
        "index par cible et ligne",
    );
    let one = vec![(marks.heavy_database.clone(), row_ids[19_000].clone())];
    let (cold, warm, _) = twice(|| store.row_labels(&one).expect("libellé"));
    add(
        "Libellé d'une ligne citée, dans la base de 20 000 lignes",
        (cold, warm),
        Some(16.0),
        "une mention : la ligne est trouvée par `instr`",
    );
    let fifty: Vec<(String, String)> = row_ids
        .iter()
        .step_by(400)
        .map(|row| (marks.heavy_database.clone(), row.clone()))
        .collect();
    let (cold, warm, labels) = twice(|| store.row_labels(&fifty).expect("libellés"));
    assert!(labels.iter().all(Option::is_some), "chaque ligne citée a son libellé");
    add(
        "Libellés de 50 lignes citées de cette base, en un appel",
        (cold, warm),
        Some(100.0),
        "un passage sur ses lignes, seul l'identifiant est analysé",
    );
    // Ce que demande l'interface : cinq lignes, celles dont le titre porte ce qui est tapé.
    let (cold, warm, _) = twice(|| store.search_rows("carnet", 5).expect("lignes à citer"));
    add(
        "« [[ » : cinq lignes proposées, un mot entier",
        (cold, warm),
        Some(100.0),
        "à chaque frappe après « [[ », à partir de deux caractères",
    );
    // Deux lettres : le plus de lignes candidates, dont le titre est à lire.
    let (cold, warm, _) = twice(|| store.search_rows("ca", 5).expect("lignes à citer"));
    add(
        "« [[ » : cinq lignes proposées, deux lettres",
        (cold, warm),
        Some(100.0),
        "le début de la saisie, les candidates les plus nombreuses",
    );
    // Pire cas relevé à la relecture de la PR 510 : un mot porté par toutes les lignes d'une base
    // de 20 000 lignes (une option « Lecture »), et par un seul titre. Base faite ici, à part.
    let worst = store
        .create_page(NewPage {
            parent_id: None,
            title: "Lectures (perf)".into(),
            icon: None,
            kind: PageKind::Database,
        })
        .expect("base du pire cas")
        .id;
    let mut worst_rows: Vec<serde_json::Value> = (0..20_000)
        .map(|n| serde_json::json!({ "id": format!("w{n}"), "cells": { "t": format!("Note numéro {n}"), "c": "o1" } }))
        .collect();
    worst_rows.push(serde_json::json!({ "id": "ete", "cells": { "t": "Lectures d'été", "c": "o1" } }));
    store
        .update_page(
            &worst,
            PagePatch {
                content: Some(serde_json::json!({
                    "properties": [
                        { "id": "t", "name": "Nom", "type": "title" },
                        { "id": "c", "name": "Catégorie", "type": "select", "options": [{ "id": "o1", "name": "Lecture" }] },
                    ],
                    "rows": worst_rows,
                    "views": [],
                })),
                ..Default::default()
            },
        )
        .expect("lignes du pire cas");
    for (query, label) in [
        ("le", "« [[ » : « le », porté par 20 000 lignes, un seul titre"),
        ("lec", "« [[ » : « lec », porté par 20 000 lignes, un seul titre"),
    ] {
        // Le coût seulement : d'autres bases ont aussi des titres en « le… », mieux classés.
        let (cold, warm, _) = twice(|| store.search_rows(query, 5).expect("lignes à citer"));
        add(
            label,
            (cold, warm),
            Some(100.0),
            "le mot dans une option de chaque ligne, pas dans leur titre",
        );
    }
    // --- R1.3, lectures nouvelles : fin

    // Filtres et tris côté cœur (#97) : SQLite ne sort que les cellules utiles.
    let query = |filters: Value, sorts: Value| -> RowQuery {
        serde_json::from_value(serde_json::json!({ "filters": filters, "sorts": sorts })).expect("requête")
    };
    let contains = query(
        serde_json::json!([{ "propertyId": "title", "operator": "contains", "value": "e" }]),
        serde_json::json!([]),
    );
    let (cold, warm, kept) = twice(|| store.query_rows(&marks.heavy_database, &contains).expect("filtre"));
    add(
        "Base de 20 000 lignes : filtre « contient » (cœur)",
        (cold, warm),
        Some(100.0),
        "lecture des seules cellules utiles (#97)",
    );
    let sorted = query(
        serde_json::json!([{ "propertyId": "statut", "operator": "notEquals", "value": "Terminé" }]),
        serde_json::json!([{ "propertyId": "title", "direction": "asc" }, { "propertyId": "prix", "direction": "desc" }]),
    );
    let (cold, warm, ordered) = twice(|| store.query_rows(&marks.heavy_database, &sorted).expect("tri"));
    add(
        "Base de 20 000 lignes : filtre et deux tris (cœur)",
        (cold, warm),
        Some(100.0),
        "tri naturel, clés calculées une fois",
    );
    assert!(!kept.is_empty() && !ordered.is_empty(), "requêtes vides");

    // Tableau de bord (C6.1) : 6 widgets sur la base de 20 000 lignes, lignes lues une fois.
    let dashboard = store
        .create_page(inkoi_core::NewPage {
            parent_id: None,
            title: "Tableau de bord (perf)".into(),
            icon: None,
            kind: PageKind::Dashboard,
        })
        .expect("tableau de bord")
        .id;
    let widget = |id: &str, filters: Value| serde_json::json!({ "id": id, "query": { "source": "database", "pageId": marks.heavy_database, "filters": filters } });
    let widgets = serde_json::json!([
        widget("tout", serde_json::json!([])),
        widget(
            "e",
            serde_json::json!([{ "propertyId": "title", "operator": "contains", "value": "e" }])
        ),
        widget(
            "ouverts",
            serde_json::json!([{ "propertyId": "statut", "operator": "notEquals", "value": "done" }])
        ),
        widget(
            "chers",
            serde_json::json!([{ "propertyId": "prix", "operator": "greater", "value": "500" }])
        ),
        widget(
            "sans-notes",
            serde_json::json!([{ "propertyId": "notes", "operator": "isEmpty" }])
        ),
        widget(
            "lieu",
            serde_json::json!([{ "propertyId": "lieu", "operator": "contains", "value": "a" }])
        ),
    ]);
    store
        .update_page(
            &dashboard,
            PagePatch {
                content: Some(serde_json::json!({ "widgets": widgets })),
                ..PagePatch::default()
            },
        )
        .expect("widgets");
    let (cold, warm, results) = twice(|| store.dashboard_run(&dashboard, None).expect("tableau de bord"));
    add(
        "Tableau de bord : 6 widgets sur la base de 20 000 lignes (cœur)",
        (cold, warm),
        Some(200.0),
        "lignes lues une fois pour tous les widgets (C6.1)",
    );
    assert!(
        results.iter().all(|r| r.count.is_some()),
        "widgets en erreur : {results:?}"
    );

    // Widgets de C6.2 : agrégats, regroupements, liste et frise, toujours en une lecture.
    let summary = |id: &str, extra: Value| {
        let mut query = serde_json::json!({ "source": "database", "pageId": marks.heavy_database });
        query
            .as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        serde_json::json!({ "id": id, "query": query })
    };
    let rich = serde_json::json!([
        summary(
            "somme",
            serde_json::json!({ "aggregate": { "op": "sum", "propertyId": "prix" } })
        ),
        summary(
            "moyenne-statut",
            serde_json::json!({
            "aggregate": { "op": "avg", "propertyId": "score" }, "groupBy": { "propertyId": "statut" } })
        ),
        summary(
            "mois",
            serde_json::json!({ "groupBy": { "propertyId": "date", "bucket": "month", "limit": 12 } })
        ),
        summary(
            "lieux",
            serde_json::json!({ "groupBy": { "propertyId": "lieu", "limit": 8 } })
        ),
        summary(
            "liste",
            serde_json::json!({
            "sorts": [{ "propertyId": "prix", "direction": "desc" }],
            "rows": { "limit": 10, "propertyIds": ["prix", "statut", "date"] } })
        ),
        summary(
            "frise",
            serde_json::json!({
            "filters": [{ "propertyId": "date", "operator": "isNotEmpty" }],
            "sorts": [{ "propertyId": "date", "direction": "asc" }],
            "rows": { "limit": 30, "propertyIds": ["date"] } })
        ),
    ]);
    let rich = rich.as_array().unwrap().clone();
    let (cold, warm, results) = twice(|| store.run_widgets(&rich, None).expect("widgets C6.2"));
    add(
        "Tableau de bord : 6 widgets agrégés sur la base de 20 000 lignes (cœur)",
        (cold, warm),
        Some(200.0),
        "somme, moyenne par statut, mois, lieux, liste et frise en une lecture (C6.2)",
    );
    assert!(
        results.iter().all(|r| r.error.is_none() && r.count.is_some()),
        "widgets en erreur : {results:?}"
    );
    store.delete_page(&dashboard).expect("nettoyage");

    // Versions des pages (V1.1, ADR 0018) : première version, puis la suivante après une seule
    // modification (un seul morceau nouveau). Mesurées une fois chacune : la seconde dépend de la
    // première.
    let timed = |f: &mut dyn FnMut()| {
        let start = Instant::now();
        f();
        start.elapsed().as_secs_f64() * 1e3
    };
    use inkoi_core::versions::VersionOrigin;
    let mut doc_version = None;
    let first = timed(&mut || {
        doc_version = Some(
            store
                .create_version(&marks.heavy_document, VersionOrigin::Manual, None)
                .expect("version du document"),
        )
    });
    let mut doc = store.get_page(&marks.heavy_document).expect("document").content;
    doc["content"][1_000] =
        serde_json::json!({ "type": "paragraph", "content": [{ "type": "text", "text": "Bloc modifié" }] });
    store
        .update_page(
            &marks.heavy_document,
            PagePatch {
                content: Some(doc),
                ..Default::default()
            },
        )
        .expect("document modifié");
    let next = timed(&mut || {
        store
            .create_version(&marks.heavy_document, VersionOrigin::Auto, None)
            .expect("version suivante");
    });
    add(
        "Version d'un document de 2 000 blocs (cœur), puis la suivante",
        (first, next),
        Some(50.0),
        "froid : première version ; chaud : après un bloc modifié (V1.1)",
    );
    let doc_version = doc_version.expect("version");
    let (cold, warm, read) = twice(|| store.get_version(&doc_version.id).expect("aperçu"));
    add(
        "Aperçu d'une version d'un document de 2 000 blocs (cœur)",
        (cold, warm),
        Some(200.0),
        "contenu réassemblé depuis ses morceaux (V1.1)",
    );
    assert_eq!(read.page.content["content"].as_array().map(Vec::len), Some(2_000));
    let (cold, warm, list) = twice(|| store.list_versions(&marks.heavy_document).expect("liste"));
    add(
        "Liste des versions d'une page (cœur)",
        (cold, warm),
        Some(16.0),
        "sans contenu, index (page_id, created_at) (V1.1)",
    );
    assert_eq!(list.len(), 2);
    let first = timed(&mut || {
        store
            .create_version(&marks.heavy_database, VersionOrigin::Manual, None)
            .expect("version de la base");
    });
    let mut cell = database.content.clone();
    cell["rows"][5_000]["cells"]["title"] = Value::String("Cellule de la version".into());
    store
        .update_page(
            &marks.heavy_database,
            PagePatch {
                content: Some(cell),
                ..Default::default()
            },
        )
        .expect("base modifiée");
    let next = timed(&mut || {
        store
            .create_version(&marks.heavy_database, VersionOrigin::Auto, None)
            .expect("version suivante de la base");
    });
    add(
        "Version de la base de 20 000 lignes (cœur), puis la suivante",
        (first, next),
        Some(300.0),
        "froid : première (cible 300 ms) ; chaud : après une cellule (cible 30 ms) (V1.1)",
    );
    let size = store.versions_size().expect("place des versions");
    println!(
        "Versions : {:.1} Mo (compressés) pour le document et la base",
        size as f64 / 1e6
    );

    // Enregistrer une cellule : seule la ligne changée est réécrite (avant : tout le JSON).
    let mut edited = database.content.clone();
    let mut flip = false;
    let (cold, warm, _) = twice(|| {
        flip = !flip;
        edited["rows"][10_000]["cells"]["title"] = Value::String(format!("Cellule modifiée {flip}"));
        store
            .update_page(
                &marks.heavy_database,
                PagePatch {
                    content: Some(edited.clone()),
                    ..Default::default()
                },
            )
            .expect("enregistrement de la base")
    });
    add(
        "Enregistrement d'une cellule de la base de 20 000 lignes",
        (cold, warm),
        Some(100.0),
        "une ligne réécrite dans `db_rows` (#97)",
    );

    // Ligne ajoutée puis retirée au milieu de la base : les suivantes changent de position.
    let middle = edited["rows"][10_000].clone();
    let (inserted, removed, _) = twice_steps(
        || {
            let mut with_row = edited.clone();
            let mut row = middle.clone();
            row["id"] = Value::String("perf-inserted".into());
            with_row["rows"].as_array_mut().expect("lignes").insert(10_000, row);
            store
                .update_page(
                    &marks.heavy_database,
                    PagePatch {
                        content: Some(with_row),
                        ..Default::default()
                    },
                )
                .expect("insertion");
        },
        || {
            store
                .update_page(
                    &marks.heavy_database,
                    PagePatch {
                        content: Some(edited.clone()),
                        ..Default::default()
                    },
                )
                .expect("suppression");
        },
    );
    add(
        "Insertion puis suppression d'une ligne au milieu de cette base",
        (inserted, removed),
        Some(100.0),
        "insertion / suppression (et non froid / chaud)",
    );

    // Renommer, déplacer (lot 3 de l'audit) : avant, la base entière était relue et réassemblée
    // pour renvoyer la page à l'interface, qui n'en gardait que le résumé.
    let mut flip = false;
    let (cold, warm, _) = twice(|| {
        flip = !flip;
        store
            .update_page(
                &marks.heavy_database,
                PagePatch {
                    title: Some(format!("Base renommée {flip}")),
                    ..Default::default()
                },
            )
            .expect("renommage")
    });
    add(
        "Renommer la base de 20 000 lignes (chemin d'avant : page entière)",
        (cold, warm),
        None,
        "référence pour la ligne suivante",
    );
    let (cold, warm, _) = twice(|| {
        flip = !flip;
        store
            .update_page_fields(
                &marks.heavy_database,
                PagePatch {
                    title: Some(format!("Base renommée {flip}")),
                    ..Default::default()
                },
            )
            .expect("renommage")
    });
    add(
        "Renommer la base de 20 000 lignes (champs seuls)",
        (cold, warm),
        Some(16.0),
        "résumé seul, contenu ni lu ni renvoyé",
    );
    let (cold, warm, _) = twice(|| store.move_page(&marks.heavy_database, None, None).expect("déplacement"));
    add(
        "Déplacer la base de 20 000 lignes",
        (cold, warm),
        Some(16.0),
        "résumé seul",
    );

    let sources_ids: Vec<&str> = summaries
        .iter()
        .filter(|p| matches!(p.kind, PageKind::Document | PageKind::Database))
        .map(|p| p.id.as_str())
        .collect();
    let (cold, warm, tasks) = twice(|| {
        let mut tasks = 0;
        for id in &sources_ids {
            let page = store.get_page(id).expect("page");
            walk(&page.content, &mut |node| {
                let dated_mention = node.get("type").and_then(Value::as_str) == Some("dateMention");
                let dated_row = node
                    .get("cells")
                    .and_then(|c| c.get("date"))
                    .is_some_and(|d| d.is_string());
                tasks += usize::from(dated_mention || dated_row);
            });
        }
        tasks
    });
    add(
        "Agenda (méthode actuelle : lire bases et documents)",
        (cold, warm),
        None,
        "tâches matérialisées à venir (B2)",
    );

    // Pool (#95) : lire une page pendant qu'une écriture longue tient l'écrivain (synchronisation
    // qui applique ses pages, import…). Avant #95, une seule connexion : la lecture attendait.
    let db = Arc::new(Database::open(&path, 2).expect("pool"));
    let light = documents
        .iter()
        .find(|id| **id != marks.heavy_document)
        .expect("document léger")
        .to_string();
    let during_write = |on_writer: bool| -> f64 {
        let (started, ready) = mpsc::channel();
        let writer = {
            let (db, id, content) = (db.clone(), marks.heavy_document.clone(), content.clone());
            std::thread::spawn(move || {
                db.write(|s| {
                    s.transaction(|s| {
                        started.send(()).expect("signal");
                        // Huit enregistrements du document de 2 000 blocs : environ 100 ms.
                        for _ in 0..8 {
                            s.update_page(
                                &id,
                                PagePatch {
                                    content: Some(content.clone()),
                                    ..Default::default()
                                },
                            )?;
                        }
                        Ok(())
                    })
                })
                .expect("écriture longue")
            })
        };
        ready.recv().expect("écriture commencée");
        let start = Instant::now();
        let page = if on_writer {
            db.write(|s| s.get_page(&light))
        } else {
            db.read(|s| s.get_page(&light))
        };
        let elapsed = start.elapsed().as_secs_f64() * 1e3;
        page.expect("lecture");
        writer.join().expect("fil d'écriture");
        elapsed
    };
    let pooled = (during_write(false), during_write(false));
    let single = (during_write(true), during_write(true));
    add(
        "Lecture d'une page pendant un enregistrement long (lecteur du pool)",
        pooled,
        Some(16.0),
        "WAL : n'attend pas l'écrivain (#95)",
    );
    add(
        "Même lecture sur la connexion d'écriture (fonctionnement d'avant #95)",
        single,
        None,
        "attend la fin de l'écriture",
    );

    // Place sur le disque et compactage (M2.1). La base de travail a reçu toutes les écritures
    // des mesures, dont le document illustré, allégé : sa version d'avant garde ses 50 images.
    let mb = |bytes: u64| bytes as f64 / 1e6;
    let (cold, warm, _) = twice(|| db.storage_usage(&files).expect("place"));
    add(
        "Place sur le disque (base, versions, 50 pièces jointes)",
        (cold, warm),
        None,
        "tailles des fichiers, des versions et du dossier ; aucune page lue",
    );
    let compaction = |label: &str| {
        let start = Instant::now();
        let steps = std::cell::RefCell::new(Vec::new());
        let mark = |step: &'static str| steps.borrow_mut().push((step, start.elapsed()));
        let before_copy = |_: &mut rusqlite::Connection| mark("contrôle de la base, place, journal");
        let after_copy = |_: &Path| mark("copie reconstruite (`VACUUM INTO`)");
        let options = CompactOptions {
            before_copy: Some(&before_copy),
            after_copy: Some(&after_copy),
            ..CompactOptions::default()
        };
        let done = db.compact_with(&options).expect("compactage");
        let total = start.elapsed();
        let steps = steps.into_inner();
        let mut detail = Vec::new();
        let mut last = std::time::Duration::ZERO;
        for (step, at) in &steps {
            detail.push(format!("{step} {:.0} ms", (*at - last).as_secs_f64() * 1e3));
            last = *at;
        }
        detail.push(format!(
            "contrôle de la copie, recopie, point de contrôle, contrôle rapide {:.0} ms",
            (total - last).as_secs_f64() * 1e3
        ));
        println!(
            "- {label} : {:.1} Mo → {:.1} Mo en {:.0} ms ({})",
            mb(done.before),
            mb(done.after),
            total.as_secs_f64() * 1e3,
            detail.join(", ")
        );
        assert!(!done.pending);
        total.as_secs_f64() * 1e3
    };
    registry_section(dir, &marks.heavy_document);
    gaps_section(dir, &marks.heavy_document);
    println!("### Compactage (M2.1)\n");
    let first = compaction("Base de travail, après les mesures");
    let again = compaction("Même base, aussitôt recompactée");
    add(
        "Compactage de la base de travail, puis aussitôt de nouveau",
        (first, again),
        None,
        "deux contrôles d'intégrité compris ; l'écrivain est tenu, les lecteurs lisent",
    );
    // La version d'avant du document allégé retirée : le compactage rend ses 23 Mo.
    db.write(|s| {
        for version in s.list_versions(&illustrated)? {
            if version.origin == inkoi_core::versions::VersionOrigin::BeforeConvert {
                s.delete_version(&version.id)?;
            }
        }
        Ok(())
    })
    .expect("versions d'avant retirées");
    let after_lighten = compaction("Après le retrait de la version d'avant du document allégé");
    add(
        "Compactage après le retrait de la version d'avant (50 images)",
        (after_lighten, after_lighten),
        None,
        "une seule mesure, reportée dans les deux colonnes",
    );
    let usage = db.storage_usage(&files).expect("place");
    println!(
        "- Place à la fin : base {:.1} Mo, dont versions {:.1} Mo ; pièces jointes {:.1} Mo, {} fichiers ; toutes les pages se relisent : {}\n",
        mb(usage.database),
        mb(usage.versions),
        mb(usage.attachments),
        usage.attachment_files,
        db.read(|s| {
            for page in s.list_pages()? {
                s.get_page(&page.id)?;
            }
            Ok(true)
        })
        .expect("relecture")
    );

    // Pièces jointes et leurs citations (M2.2) : 2 000 fichiers de plus, cités par 1 200
    // documents, 400 lignes de la grande base, 200 versions seulement (l'image retirée de la page
    // ensuite) ; 200 orphelins. Calcul lancé par la vue, sur un lecteur du pool.
    println!("### Pièces jointes (M2.2)\n");
    let setup = Instant::now();
    let mut new_files = Vec::new();
    for n in 0..2_000u32 {
        let id = format!("{}.png", Uuid::new_v4());
        std::fs::write(files.join(&id), n.to_le_bytes().repeat(256)).expect("pièce jointe");
        new_files.push(id);
    }
    let image_block =
        |id: &str| json!({ "type": "image", "attrs": { "attachment": id, "alt": "Photo", "ratio": 1.5 } });
    db.write(|s| {
        for (index, page_id) in documents.iter().take(1_400).enumerate() {
            let page = s.get_page(page_id)?;
            let mut content = page.content.clone();
            if let Some(blocks) = content["content"].as_array_mut() {
                blocks.push(image_block(&new_files[index]));
            }
            let patch = PagePatch {
                content: Some(content),
                ..PagePatch::default()
            };
            s.update_page(page_id, patch)?;
            if index >= 1_200 {
                s.create_version(page_id, inkoi_core::versions::VersionOrigin::Manual, None)?;
                let patch = PagePatch {
                    content: Some(page.content),
                    ..PagePatch::default()
                };
                s.update_page(page_id, patch)?;
            }
        }
        let mut content = s.get_page(&marks.heavy_database)?.content;
        for (index, row) in content["rows"]
            .as_array_mut()
            .expect("lignes")
            .iter_mut()
            .take(400)
            .enumerate()
        {
            row["cells"]["fichiers"] =
                json!([{ "ref": new_files[1_400 + index], "name": format!("devis-{index}.pdf") }]);
        }
        let patch = PagePatch {
            content: Some(content),
            ..PagePatch::default()
        };
        s.update_page(&marks.heavy_database, patch)?;
        Ok(())
    })
    .expect("citations");
    println!(
        "- Préparation : 2 000 fichiers et leurs citations en {:.1} s",
        setup.elapsed().as_secs_f64()
    );
    // Daté après le délai : les 2 000 fichiers viennent d'être écrits, et seraient tous « récents ».
    let later = chrono::Utc::now() + chrono::Duration::days(inkoi_core::citations::ORPHAN_AFTER_DAYS + 1);
    let (inv_cold, inv_warm, inventory) = twice(|| {
        db.read(|s| s.attachment_inventory_at(&files, later))
            .expect("inventaire")
    });
    assert!(inventory.unreadable.is_empty() && inventory.foreign == 0);
    let of_status =
        |status: inkoi_core::citations::AttachmentStatus| inventory.files.iter().filter(|f| f.status == status).count();
    use inkoi_core::citations::AttachmentStatus as Status;
    let sent = serde_json::to_string(&inventory).expect("JSON").len();
    println!(
        "- Inventaire : {} fichiers, {} cités, {} gardés par une version seulement, {} orphelins ; {:.0} ko envoyés à l'interface\n",
        inventory.files.len(),
        of_status(Status::Cited),
        of_status(Status::Kept),
        of_status(Status::Orphan),
        sent as f64 / 1e3,
    );
    assert_eq!(
        of_status(Status::Orphan),
        200,
        "les 200 fichiers que rien ne cite, et eux seuls"
    );
    assert_eq!(of_status(Status::Kept), 200);
    // L'autre option : un index tenu à l'écriture repérerait les pièces jointes du contenu à chaque
    // enregistrement. Ce repérage seul (sans écrire l'index), sur le document de 2 000 blocs :
    let ids: Vec<&str> = inventory.files.iter().map(|f| f.id.as_str()).collect();
    let matcher = aho_corasick::AhoCorasick::new(&ids).expect("identifiants");
    let heavy_text = db
        .read(|s| s.get_page(&marks.heavy_document))
        .expect("document")
        .content
        .to_string();
    let (cold, warm, hits) = twice(|| matcher.find_overlapping_iter(&heavy_text).count());
    println!(
        "- Repérage des pièces jointes dans le document de 2 000 blocs ({:.1} Mo de JSON, {hits} trouvées) : {cold:.1} / {warm:.1} ms\n",
        heavy_text.len() as f64 / 1e6
    );
    add(
        "Repérage des pièces jointes dans le document de 2 000 blocs (ce qu'un index ajouterait à chaque enregistrement)",
        (cold, warm),
        None,
        "seul le repérage, sans écrire l'index ; à comparer à la cible de la saisie (30 ms)",
    );
    add(
        "Pièces jointes et leurs citations : 2 050 fichiers, toute la base lue",
        (inv_cold, inv_warm),
        None,
        "lancé par la vue (Réglages › Données), sur un lecteur du pool ; versions décompressées comprises",
    );

    // Nettoyage (M2.3) : les 200 orphelines mises de côté, puis retirées à l'échéance. Sur
    // l'écrivain, comme la commande et l'entretien de fond ; une seule mesure de chaque (le retrait
    // efface les fichiers).
    let orphans: Vec<String> = inventory
        .files
        .iter()
        .filter(|f| f.status == Status::Orphan)
        .map(|f| f.id.clone())
        .collect();
    let start = Instant::now();
    let aside = db
        .write(|s| s.attachments_set_aside_at(&files, &orphans, later))
        .expect("mise de côté");
    let aside_ms = start.elapsed().as_secs_f64() * 1e3;
    assert_eq!(aside.ids.len(), 200, "les 200 orphelines");
    let start = Instant::now();
    let idle = db
        .write(|s| s.attachments_purge_due_at(&files, later))
        .expect("retrait");
    let idle_ms = start.elapsed().as_secs_f64() * 1e3;
    assert!(idle.removed.is_empty(), "rien d'échu");
    let due = later + chrono::Duration::days(inkoi_core::citations::ASIDE_DAYS);
    let start = Instant::now();
    let purged = db.write(|s| s.attachments_purge_due_at(&files, due)).expect("retrait");
    let purge_ms = start.elapsed().as_secs_f64() * 1e3;
    assert_eq!(purged.removed.len(), 200, "les 200, et elles seules");
    println!(
        "- Nettoyage : 200 mises de côté en {aside_ms:.0} ms ; entretien sans échéance {idle_ms:.2} ms ; retrait de 200 en {purge_ms:.0} ms\n"
    );
    add(
        "Mise de côté de 200 orphelines (inventaire refait sur l'écrivain)",
        (aside_ms, aside_ms),
        None,
        "une mesure ; à la confirmation dans la vue",
    );
    add(
        "Entretien des pièces jointes sans échéance passée",
        (idle_ms, idle_ms),
        None,
        "une mesure ; au lancement puis toutes les 6 heures : aucun parcours",
    );
    add(
        "Retrait de 200 pièces jointes échues (inventaire refait, fichiers effacés)",
        (purge_ms, purge_ms),
        None,
        "une mesure ; entretien de fond, sur l'écrivain",
    );

    // Bibliothèque des décors (#663) : un seul réglage, `decor.library`, réécrit en entier à
    // chaque changement et lu par l'inventaire. Mesurée à 200 images (le plafond d'avant), à
    // 5 000 (le plafond) et à 20 000 (au-delà, pour dire ce qui limite). Les fichiers et le réglage
    // sont retirés ensuite : les lignes d'après se mesurent sur la même base qu'avant ce lot.
    {
        const COLORS: [&str; 10] = [
            "Bleu",
            "Jaune",
            "Rouge",
            "Vert",
            "Rose",
            "Violet",
            "Orange",
            "Gris",
            "Marron",
            "Turquoise",
        ];
        const KINDS: [&str; 5] = ["Formes", "Icônes", "Numéros", "Post-it", "Titres"];
        let note = |text: String| -> &'static str { Box::leak(text.into_boxed_str()) };
        let mut stickers: Vec<String> = Vec::new();
        for count in [200usize, 5_000, 20_000] {
            while stickers.len() < count {
                let id = format!("{}.png", Uuid::new_v4());
                std::fs::write(files.join(&id), b"image").expect("image de la bibliothèque");
                stickers.push(id);
            }
            let library = Value::Array(
                stickers
                    .iter()
                    .enumerate()
                    .map(|(i, id)| {
                        json!({
                            "id": id,
                            "name": format!("{} {} {i}", KINDS[i % 5], COLORS[i % 10]),
                            "kind": "png",
                            "collection": "Stickers pastel",
                            "tags": ["Stickers", COLORS[i % 10], KINDS[i % 5]],
                            "hash": format!("{:016x}", (i as u64).wrapping_mul(0x9e37_79b9_7f4a_7c15)),
                            "origin": "files",
                        })
                    })
                    .collect(),
            );
            let size = library.to_string().len();
            let (write_cold, write_warm, ()) = twice(|| {
                db.write(|s| s.set_setting("decor.library", &library))
                    .expect("bibliothèque écrite")
            });
            let (read_cold, read_warm, read) =
                twice(|| db.read(|s| s.get_setting("decor.library")).expect("bibliothèque lue"));
            assert_eq!(read.as_ref().and_then(Value::as_array).map(Vec::len), Some(count));
            let (inv_cold, inv_warm, inventory) = twice(|| {
                db.read(|s| s.attachment_inventory_at(&files, later))
                    .expect("inventaire")
            });
            // Aucune image de la bibliothèque n'est proposée au nettoyage : toutes sont citées.
            let cited = inventory
                .files
                .iter()
                .filter(|f| f.status == Status::Cited && f.citations.iter().any(|c| c.title == "decor.library"))
                .count();
            assert_eq!(cited, count, "toutes les images de la bibliothèque sont citées");
            assert_eq!(
                inventory.files.iter().filter(|f| f.status == Status::Orphan).count(),
                0,
                "aucune orpheline"
            );
            println!(
                "- Bibliothèque des décors, {count} images : réglage de {:.0} ko ; écriture {write_cold:.1} / {write_warm:.1} ms ; lecture {read_cold:.1} / {read_warm:.1} ms ; inventaire de {} fichiers {inv_cold:.0} / {inv_warm:.0} ms\n",
                size as f64 / 1e3,
                inventory.files.len(),
            );
            add(
                note(format!(
                    "Bibliothèque des décors de {count} images : écriture du réglage"
                )),
                (write_cold, write_warm),
                None,
                note(format!(
                    "{:.0} ko de JSON, réécrit en entier à chaque changement (import, retrait, renommage)",
                    size as f64 / 1e3
                )),
            );
            add(
                note(format!(
                    "Bibliothèque des décors de {count} images : lecture du réglage"
                )),
                (read_cold, read_warm),
                None,
                "à la première ouverture du sélecteur de décorations",
            );
            add(
                note(format!(
                    "Pièces jointes et leurs citations avec cette bibliothèque de {count} images"
                )),
                (inv_cold, inv_warm),
                None,
                note(format!(
                    "{} fichiers ; toutes les images de la bibliothèque sont citées, aucune orpheline",
                    inventory.files.len()
                )),
            );
        }
        db.write(|s| s.set_setting("decor.library", &json!([])))
            .expect("bibliothèque vidée");
        for id in &stickers {
            std::fs::remove_file(files.join(id)).expect("image retirée");
        }
    }

    // Tableau blanc de référence (ADR 0023 §7), en dernier : les lignes d'avant lui se mesurent
    // sur la même base qu'avant ce lot.
    let mut board_summary = String::new();
    if let Some(board) = marks.heavy_whiteboard.as_deref() {
        use inkoi_core::versions::VersionOrigin;
        use inkoi_core::whiteboard::{RegionKey, WhiteboardWrite};
        let note = |text: String| -> &'static str { Box::leak(text.into_boxed_str()) };
        // Un tableau neuf (#653) : sa page et l'état vide de son enveloppe, dans la même
        // transaction.
        let (cold, warm, _) = twice(|| {
            store
                .create_page(inkoi_core::NewPage {
                    parent_id: None,
                    title: "Tableau de mesure".into(),
                    icon: None,
                    kind: inkoi_core::PageKind::Whiteboard,
                })
                .expect("tableau créé")
        });
        add(
            "Création d'un tableau blanc",
            (cold, warm),
            Some(50.0),
            "la page et l'état Yjs vide de son enveloppe : tenu en Yjs dès sa création",
        );
        let (cold, warm, light) = twice(|| store.get_page_light(board).expect("tableau"));
        let regions = light.content["regions"].as_array().cloned().unwrap_or_default();
        add(
            "Ouverture du tableau blanc de référence (page légère)",
            (cold, warm),
            Some(400.0),
            note(format!(
                "enveloppe et bornes de {} régions, aucun objet de région lu ; la cible est celle de l'ouverture jusqu'au premier rendu",
                regions.len()
            )),
        );
        // L'écran et sa couronne : la région la plus chargée et ses huit voisines.
        let busiest = regions
            .iter()
            .max_by_key(|region| region["count"].as_u64())
            .expect("régions");
        let (rx, ry) = (
            busiest["rx"].as_i64().unwrap_or(0) as i32,
            busiest["ry"].as_i64().unwrap_or(0) as i32,
        );
        let shown: Vec<RegionKey> = (-1..=1)
            .flat_map(|dx| {
                (-1..=1).map(move |dy| RegionKey {
                    rx: rx + dx,
                    ry: ry + dy,
                })
            })
            .collect();
        let (cold, warm, read) = twice(|| store.whiteboard_regions(board, &shown).expect("régions"));
        let shown_items: usize = read.iter().map(|region| region.items.len()).sum();
        add(
            "Objets de 9 régions du tableau (l'écran et sa couronne)",
            (cold, warm),
            None,
            note(format!("{shown_items} objets")),
        );
        let (cold, warm, whole) = twice(|| store.get_page(board).expect("tableau"));
        add(
            "Lecture complète du tableau (forme d'échange)",
            (cold, warm),
            None,
            "synchronisation, archive, corbeille",
        );
        let items = whole.content["items"].as_array().cloned().unwrap_or_default();
        let strokes = items.iter().filter(|item| item["type"] == "stroke").count();
        let json_bytes = serde_json::to_string(&whole.content).map_or(0, |text| text.len());

        // Un tracé enregistré dans la région la plus chargée, comme la vue l'enverra : rend le
        // nombre de régions relues en base.
        let mut drawn = 0;
        let mut save_stroke = || {
            drawn += 1;
            let (x, y) = (
                f64::from(rx) * 2048.0 + 600.0,
                f64::from(ry) * 2048.0 + 600.0 + f64::from(drawn),
            );
            let points: Vec<Value> = (0..24)
                .map(|i| json!({ "x": x + f64::from(i) * 4.0, "y": y, "p": 0.5 }))
                .collect();
            let write = WhiteboardWrite {
                items: vec![json!({ "id": format!("perf-{drawn}"), "type": "stroke", "tool": "pen",
                                    "color": "currentColor", "size": 3, "points": points })],
                ..Default::default()
            };
            store.whiteboard_write_counted(board, write).expect("tracé").1
        };
        // Avec ses états Yjs, toujours (#653) : un tableau est tenu en Yjs dès sa création,
        // synchronisation configurée ou non. Avant ce lot, deux lignes : sans états, puis avec.
        let (cold, warm, reread) = twice(&mut save_stroke);
        add(
            "Tracé enregistré dans le tableau",
            (cold, warm),
            Some(50.0),
            note(format!(
                "{reread} région relue et réécrite, hors du fil de l'interface ; seul l'état de sa région est relu et complété"
            )),
        );
        // Version automatique d'avant l'écriture (ADR 0018) : l'application en prend une quand la
        // page n'en a pas depuis dix minutes. Elle relit tout le tableau, une fois ; les mesures
        // d'à côté sont faites sans elle, comme celles du carnet.
        store.set_auto_versions(true);
        let start = Instant::now();
        let reread = save_stroke();
        let with_version = start.elapsed().as_secs_f64() * 1e3;
        let (_, after_version, _) = twice(&mut save_stroke);
        store.set_auto_versions(false);
        add(
            "Tracé enregistré quand une version automatique est due, puis le suivant",
            (with_version, after_version),
            None,
            note(format!(
                "une fois toutes les dix minutes : tout le tableau relu pour la version, {reread} région pour l'écriture"
            )),
        );
        let mut state_sizes: Vec<(String, usize)> = store
            .doc_state_ids()
            .expect("états")
            .into_iter()
            .filter(|id| inkoi_core::ydoc::route_state(id).owner == board)
            .map(|id| {
                let size = store.doc_state(&id).expect("état").state.len();
                (id, size)
            })
            .collect();
        state_sizes.sort_by_key(|(_, size)| *size);
        let states_bytes: usize = state_sizes.iter().map(|(_, size)| size).sum();
        let envelope_bytes = state_sizes
            .iter()
            .find(|(id, _)| id == board)
            .map_or(0, |(_, size)| *size);
        // Régions seules : l'enveloppe, qui porte tous les objets, est dite à part.
        let region_sizes: Vec<usize> = state_sizes
            .iter()
            .filter(|(id, _)| id != board)
            .map(|(_, size)| *size)
            .collect();
        let heaviest = region_sizes.last().copied().unwrap_or(0);
        let median = region_sizes.get(region_sizes.len() / 2).copied().unwrap_or(0);
        // Un post-it de l'écran : une frappe dans son texte, puis un déplacement dans la région
        // voisine (deux régions et leurs deux états).
        let sticky = read
            .iter()
            .flat_map(|region| region.items.iter())
            .find(|item| item["type"] == "note")
            .cloned()
            .expect("un post-it à l'écran");
        let mut typed = sticky.clone();
        let mut letters = ["a", "b"].into_iter();
        let (cold, warm, reread) = twice(|| {
            let text = format!(
                "{} {}",
                typed["text"].as_str().unwrap_or_default(),
                letters.next().unwrap_or("c")
            );
            typed["text"] = json!(text);
            let write = WhiteboardWrite {
                items: vec![typed.clone()],
                ..Default::default()
            };
            store.whiteboard_write_counted(board, write).expect("frappe").1
        });
        add(
            "Frappe dans un post-it du tableau",
            (cold, warm),
            Some(50.0),
            note(format!(
                "{reread} région relue ; l'état de l'enveloppe complété, son texte est un `Y.Text`, le texte cherché suit"
            )),
        );
        // Quatre-vingts frappes de suite : l'état de l'enveloppe reçoit une mise à jour à chacune, et
        // se réécrit en entier de temps en temps.
        let mut series: Vec<f64> = (0..80)
            .map(|i| {
                typed["text"] = json!(format!("{} {i}", typed["text"].as_str().unwrap_or_default()));
                let write = WhiteboardWrite {
                    items: vec![typed.clone()],
                    ..Default::default()
                };
                let start = Instant::now();
                store.whiteboard_write_counted(board, write).expect("frappe");
                start.elapsed().as_secs_f64() * 1e3
            })
            .collect();
        series.sort_by(f64::total_cmp);
        add(
            "Quatre-vingts frappes de suite dans ce post-it : la médiane, la plus lente",
            (series[series.len() / 2], series[series.len() - 1]),
            Some(50.0),
            "la plus lente réécrit l'état de l'enveloppe en entier (ses mises à jour en attente fusionnées)",
        );
        let mut moved = typed.clone();
        let (cold, warm, reread) = twice(|| {
            let x = moved["x"].as_f64().unwrap_or(0.0);
            // Aller, puis retour : chaque mesure change vraiment de région.
            let step = if x == sticky["x"].as_f64().unwrap_or(0.0) {
                2048.0
            } else {
                -2048.0
            };
            moved["x"] = json!(x + step);
            let write = WhiteboardWrite {
                items: vec![moved.clone()],
                ..Default::default()
            };
            store.whiteboard_write_counted(board, write).expect("déplacement").1
        });
        add(
            "Post-it déplacé dans la région voisine",
            (cold, warm),
            Some(50.0),
            note(format!(
                "{reread} régions relues et réécrites dans la même transaction ; en Yjs, deux champs de position"
            )),
        );
        let start = Instant::now();
        store
            .create_version(board, VersionOrigin::Manual, Some("mesure"))
            .expect("version");
        let versioned = start.elapsed().as_secs_f64() * 1e3;
        add(
            "Version nommée du tableau",
            (versioned, versioned),
            None,
            "un morceau par région : après la version automatique, seuls ceux des régions changées sont écrits",
        );
        // Le même tableau reçu par un autre appareil (ADR 0023 §4) : ses journaux d'abord, comme
        // dans un passage, puis sa page ; puis la page reçue à nouveau (renommée ailleurs).
        let page = store.get_page(board).expect("tableau");
        let states: Vec<(String, Vec<u8>)> = state_sizes
            .iter()
            .map(|(id, _)| (id.clone(), store.doc_state(id).expect("état").state))
            .collect();
        let reception = tempfile::tempdir().expect("dossier temporaire");
        let receiver = SqliteStore::open(reception.path().join(DB)).expect("base de réception");
        let start = Instant::now();
        for (id, state) in &states {
            receiver.apply_remote_doc(id, state).expect("journal");
        }
        let journals = start.elapsed().as_secs_f64() * 1e3;
        add(
            "Tableau reçu : ses journaux lus avant sa page",
            (journals, journals),
            None,
            note(format!("{} états gardés, rien de rangé", states.len())),
        );
        let start = Instant::now();
        receiver.import_whiteboard_received(&page).expect("page reçue");
        let received = start.elapsed().as_secs_f64() * 1e3;
        add(
            "Tableau reçu : sa page rangée d'après ses états",
            (received, received),
            None,
            "une fois par appareil : tous les états lus, toutes les régions écrites",
        );
        let renamed = inkoi_core::Page {
            title: format!("{} (renommé)", page.title),
            ..page.clone()
        };
        let start = Instant::now();
        receiver
            .import_whiteboard_received(&renamed)
            .expect("page reçue à nouveau");
        let again = start.elapsed().as_secs_f64() * 1e3;
        add(
            "Page du tableau reçue à nouveau (renommée ailleurs)",
            (again, again),
            None,
            "le tableau rangé ici reste : seules ses métadonnées sont écrites, ni région ni état n'est relu",
        );
        // Ce que l'appareil d'origine écrit ensuite arrive ici par les journaux : un post-it
        // recoloré, puis une sélection de 200 objets déplacée (ADR 0023 §4, amendement du
        // 8 décembre 2026 : ces objets sont dans l'état de l'enveloppe).
        let publish = |store: &SqliteStore| {
            for push in store.doc_pushes().expect("journaux") {
                store.doc_published(&push).expect("publié");
            }
        };
        let receive = |store: &SqliteStore| {
            let pushes = store.doc_pushes().expect("journaux");
            let bytes: usize = pushes.iter().map(|push| push.update.len()).sum();
            let start = Instant::now();
            for push in &pushes {
                receiver.apply_remote_doc(&push.page_id, &push.update).expect("journal");
            }
            let elapsed = start.elapsed().as_secs_f64() * 1e3;
            for push in &pushes {
                store.doc_published(push).expect("publié");
            }
            (elapsed, pushes.len(), bytes)
        };
        publish(&store);
        let mut tinted = moved.clone();
        let mut hues = ["pink", "green", "blue"].into_iter();
        let mut tint = || {
            tinted["hue"] = json!(hues.next().unwrap_or("yellow"));
            let write = WhiteboardWrite {
                items: vec![tinted.clone()],
                ..Default::default()
            };
            store.whiteboard_write_counted(board, write).expect("teinte");
            receive(&store)
        };
        let (cold, sent, bytes) = tint();
        let (warm, ..) = tint();
        add(
            "Post-it modifié ailleurs, reçu ici",
            (cold, warm),
            None,
            note(format!(
                "{sent} journal de {bytes} octets ; seule la région du post-it est relue et réécrite"
            )),
        );
        // Les 200 objets (hors tracés) les plus proches du centre de l'écran : une sélection au
        // lasso, sur plusieurs régions.
        let center = (f64::from(rx) * 2048.0 + 1024.0, f64::from(ry) * 2048.0 + 1024.0);
        let distance = |item: &Value| {
            let (x, y) = (item["x"].as_f64().unwrap_or(0.0), item["y"].as_f64().unwrap_or(0.0));
            ((x - center.0).powi(2) + (y - center.1).powi(2)) as i64
        };
        let mut selection: Vec<Value> = store.get_page(board).expect("tableau").content["items"]
            .as_array()
            .cloned()
            .unwrap_or_default()
            .into_iter()
            .filter(|item| item["type"] != "stroke" && item["x"].is_number() && item["id"] != sticky["id"])
            .collect();
        selection.sort_by_key(distance);
        selection.truncate(200);
        let selected = selection.len();
        let mut dragged = selection;
        let mut drag = || {
            for item in &mut dragged {
                item["x"] = json!(item["x"].as_f64().unwrap_or(0.0) + 96.0);
            }
            let write = WhiteboardWrite {
                items: dragged.clone(),
                ..Default::default()
            };
            let start = Instant::now();
            let reread = store.whiteboard_write_counted(board, write).expect("sélection").1;
            (start.elapsed().as_secs_f64() * 1e3, reread, receive(&store))
        };
        let (cold, reread, (cold_received, sent, bytes)) = drag();
        let (warm, _, (warm_received, ..)) = drag();
        add(
            "Sélection de 200 objets déplacée",
            (cold, warm),
            Some(50.0),
            note(format!("{selected} objets, {reread} régions relues et réécrites")),
        );
        add(
            "Sélection de 200 objets déplacée ailleurs, reçue ici",
            (cold_received, warm_received),
            None,
            note(format!(
                "{sent} journaux, {bytes} octets ; seules les régions de ces objets sont relues et réécrites"
            )),
        );
        // Corbeille puis retour, sur l'appareil qui l'a reçu (états Yjs présents).
        let start = Instant::now();
        receiver.trash_page(board).expect("corbeille");
        let trashed = start.elapsed().as_secs_f64() * 1e3;
        let start = Instant::now();
        receiver.trash_restore(board, None).expect("retour de la corbeille");
        let restored = start.elapsed().as_secs_f64() * 1e3;
        add(
            "Tableau mis à la corbeille, puis restauré",
            (trashed, restored),
            None,
            "les régions reviennent, puis chaque partie suit son état : tous les états relus, rien de réécrit",
        );
        // Archive « toutes mes données » d'une base qui ne tient que ce tableau (#656) : son
        // poids, ce qu'y pèsent les états Yjs, l'export, puis l'import dans une base neuve.
        let archived = tempfile::tempdir().expect("dossier temporaire");
        let archive_path = archived.path().join("archive.zip");
        let no_files = archived.path().join("pieces-jointes");
        let (cold, warm, manifest) = twice(|| {
            let file = std::fs::File::create(&archive_path).expect("archive");
            inkoi_core::archive::export(&receiver, &[], &no_files, "Inkoi perf", std::io::BufWriter::new(file))
                .expect("archive exportée")
        });
        let weight = std::fs::metadata(&archive_path).map_or(0, |m| m.len());
        let (mut pages_weight, mut states_weight, mut states_raw, mut state_files) = (0, 0, 0, 0);
        {
            let file = std::fs::File::open(&archive_path).expect("archive");
            let mut zip = zip::ZipArchive::new(std::io::BufReader::new(file)).expect("archive relue");
            for index in 0..zip.len() {
                let entry = zip.by_index(index).expect("fichier de l'archive");
                let name = entry.name().expect("nom du fichier").into_owned();
                if name == "pages.json" {
                    pages_weight = entry.compressed_size();
                } else if name.starts_with("states/") {
                    states_weight += entry.compressed_size();
                    states_raw += entry.size();
                    state_files += 1;
                }
            }
        }
        add(
            "Export de l'archive d'une base qui ne tient que le tableau",
            (cold, warm),
            None,
            note(format!(
                "format {} ; {:.2} Mo en tout, dont `pages.json` {:.2} Mo et {state_files} états Yjs {:.2} Mo \
                 ({:.2} Mo avant compression)",
                manifest.version,
                weight as f64 / 1e6,
                pages_weight as f64 / 1e6,
                states_weight as f64 / 1e6,
                states_raw as f64 / 1e6,
            )),
        );
        let import = || {
            let dir = tempfile::tempdir().expect("dossier temporaire");
            let target = SqliteStore::open(dir.path().join(DB)).expect("base neuve");
            let file = std::fs::File::open(&archive_path).expect("archive");
            let start = Instant::now();
            inkoi_core::archive::import(
                &target,
                &dir.path().join("pieces-jointes"),
                &|_| true,
                "Données importées",
                None,
                std::io::BufReader::new(file),
            )
            .expect("archive importée");
            let elapsed = start.elapsed().as_secs_f64() * 1e3;
            let awaiting = target.awaits_journal(board).expect("attente");
            let same = target.get_page(board).expect("tableau importé").content
                == receiver.get_page(board).expect("tableau").content;
            (elapsed, awaiting, same)
        };
        let (cold, awaiting, same) = import();
        let (warm, ..) = import();
        add(
            "Import de cette archive dans une base neuve",
            (cold, warm),
            None,
            note(format!(
                "le tableau importé {} ; contenu {}",
                if awaiting {
                    "attend ses journaux, en lecture seule"
                } else {
                    "est tenu en Yjs et s'écrit"
                },
                if same { "identique" } else { "différent" },
            )),
        );
        // Lot W1.4 : un post-it relié à cinquante connecteurs, déplacé. Mesuré en dernier : les lignes
        // d'avant lui se mesurent sur le même tableau qu'avant ce lot. La vue écrit le post-it et
        // ses cinquante connecteurs (le dernier point connu de leurs bouts) en une écriture.
        let hub = json!({ "id": "mesure-moyeu", "type": "note", "x": 100.0, "y": 100.0, "width": 200,
                          "height": 200, "text": "Moyeu", "fontSize": 20 });
        let spokes: Vec<serde_json::Value> = (0..50)
            .map(|n| {
                json!({ "id": format!("mesure-rayon-{n}"), "type": "connector",
                        "from": { "item": "mesure-moyeu", "point": { "x": 300.0, "y": 200.0 } },
                        "to": { "item": format!("mesure-bout-{n}"), "point": { "x": 600.0, "y": 100.0 * n as f64 } },
                        "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": "" })
            })
            .collect();
        let ends: Vec<serde_json::Value> = (0..50)
            .map(|n| {
                json!({ "id": format!("mesure-bout-{n}"), "type": "note", "x": 600.0,
                        "y": 100.0 * n as f64, "width": 100, "height": 80, "text": "", "fontSize": 20 })
            })
            .collect();
        store
            .whiteboard_write(
                board,
                WhiteboardWrite {
                    items: [vec![hub.clone()], ends, spokes.clone()].concat(),
                    ..Default::default()
                },
            )
            .expect("moyeu");
        let mut step = 0.0;
        let (cold, warm, linked) = twice(|| {
            step += 40.0;
            let mut items = vec![hub.clone()];
            items[0]["y"] = json!(100.0 + step);
            for spoke in &spokes {
                let mut spoke = spoke.clone();
                spoke["from"]["point"]["y"] = json!(200.0 + step);
                items.push(spoke);
            }
            let written = store
                .whiteboard_write(
                    board,
                    WhiteboardWrite {
                        items,
                        ..Default::default()
                    },
                )
                .expect("déplacement relié");
            written.ends.len()
        });
        add(
            "Post-it relié à 50 connecteurs déplacé (51 objets écrits)",
            (cold, warm),
            Some(50.0),
            note(format!(
                "le post-it et ses connecteurs en une écriture, l'état de l'enveloppe amendé une fois ; {linked} bouts dits à la réponse"
            )),
        );
        let (cold, warm, lost) = twice(|| {
            store.get_page_light(board).expect("tableau").content["lostEnds"]
                .as_array()
                .map_or(0, Vec::len)
        });
        add(
            "Ouverture du tableau de référence, connecteurs du moyeu compris",
            (cold, warm),
            Some(400.0),
            note(format!(
                "page légère et bouts disparus ({lost}) de 200 connecteurs : l'index, aucune région"
            )),
        );
        board_summary = format!(
            "Tableau blanc de référence : {} objets dont {strokes} tracés, sur {} régions ; contenu JSON {:.1} Mo ; \
             états Yjs {:.1} Mo en {} états (enveloppe {:.0} ko, région médiane {:.0} ko, la plus lourde {:.0} ko).\n",
            items.len(),
            regions.len(),
            json_bytes as f64 / 1e6,
            states_bytes as f64 / 1e6,
            state_sizes.len(),
            envelope_bytes as f64 / 1e3,
            median as f64 / 1e3,
            heaviest as f64 / 1e3,
        );
    }

    // Volumes réels de la base mesurée.
    let mut links = 0;
    for id in &documents {
        walk(&store.get_page(id).expect("document").content, &mut |node| {
            links += usize::from(node.get("type").and_then(Value::as_str) == Some("pageMention"));
        });
    }
    let strokes: usize = notebook.content["pages"].as_array().map_or(0, |pages| {
        pages.iter().map(|p| p["strokes"].as_array().map_or(0, Vec::len)).sum()
    });
    let notebook_pages = notebook.content["pages"].as_array().map_or(0, Vec::len);
    let db_rows = database.content["rows"].as_array().map_or(0, Vec::len);
    let blocks = page.content["content"].as_array().map_or(0, Vec::len);

    println!("## Mesures (`cargo run --release -p inkoi-core --example perf -- --run`)\n");
    println!(
        "Base : {count} pages, document de {blocks} blocs, carnet de {notebook_pages} pages et {strokes} tracés, base de {db_rows} lignes, \
         {links} liens, {tasks} tâches datées ; {sources} pages citent la page la plus liée ; {hits} pages contiennent \
         le mot cherché.\n"
    );
    if !board_summary.is_empty() {
        println!("{board_summary}");
    }
    println!("| Opération | Froid (ms) | Chaud (ms) | Cible (ms) | Écart | Remarque |");
    println!("| --- | ---: | ---: | ---: | --- | --- |");
    for row in &rows {
        let target = row.target.map_or("—".to_owned(), |t| format!("{t:.0}"));
        // L'utilisateur subit d'abord la mesure à froid : elle seule vaut un ✅.
        let status = match row.target {
            Some(t) if row.cold <= t => "✅",
            Some(t) if row.warm <= t => "⚠️ à froid",
            Some(_) => "❌",
            None => "",
        };
        println!(
            "| {} | {:.1} | {:.1} | {} | {} | {} |",
            row.name, row.cold, row.warm, target, status, row.note
        );
    }
}
