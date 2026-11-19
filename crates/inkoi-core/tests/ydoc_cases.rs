//! Documents en Yjs (#101) : suite de cas partagée avec l'éditeur
//! (`src/features/editor/ydoc.test.ts`). Le cœur lit les `Y.Doc` écrits par `y-tiptap` et en
//! dérive le JSON de l'éditeur ; ses amorces (`rustSeed`) sont relues par l'éditeur.
//!
//! `INKOI_BLESS=1 cargo test -p inkoi-core --test ydoc_cases` réécrit les amorces.

use base64::Engine as _;
use inkoi_core::ydoc::{normalize, seed, seed_client, to_json};
use inkoi_core::{links, search, tasks, PageKind};
use serde_json::Value;

const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/ydoc_cases.json");

fn b64() -> base64::engine::GeneralPurpose {
    base64::engine::general_purpose::STANDARD
}

#[test]
fn shared_cases() {
    let mut fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
    let bless = std::env::var_os("INKOI_BLESS").is_some();
    let cases = fixture["cases"].as_array_mut().unwrap();
    assert!(cases.len() >= 4);
    for case in cases.iter_mut() {
        let name = case["name"].as_str().unwrap().to_owned();
        let content = case["content"].clone();
        // Ce que l'éditeur a écrit.
        let yjs = b64().decode(case["yjs"].as_str().unwrap()).unwrap();
        let derived = to_json(&yjs).unwrap();
        assert_eq!(normalize(&derived), normalize(&content), "{name} : dérivé de y-tiptap");
        // Index, relations et tâches : les mêmes depuis le JSON dérivé et depuis celui de l'éditeur.
        let kind = PageKind::Document;
        assert_eq!(
            links::extract(&kind, &derived),
            links::extract(&kind, &content),
            "{name} : liens"
        );
        assert_eq!(
            tasks::extract("p", &kind, &derived),
            tasks::extract("p", &kind, &content),
            "{name} : tâches"
        );
        assert_eq!(
            search::extract(&kind, &derived),
            search::extract(&kind, &content),
            "{name} : recherche"
        );
        // Amorce du cœur, relue par le cœur.
        let state = seed(&content, seed_client(&name, &content));
        assert_eq!(
            normalize(&to_json(&state).unwrap()),
            normalize(&content),
            "{name} : amorce"
        );
        if bless {
            case["rustSeed"] = Value::String(b64().encode(&state));
        } else {
            // Amorce gardée dans la suite : toujours lisible et toujours la même.
            let kept = b64()
                .decode(case["rustSeed"].as_str().expect("amorce absente : INKOI_BLESS=1"))
                .unwrap();
            assert_eq!(
                normalize(&to_json(&kept).unwrap()),
                normalize(&content),
                "{name} : amorce gardée"
            );
            assert_eq!(
                yrs::encode_state_vector_from_update_v1(&kept).unwrap(),
                yrs::encode_state_vector_from_update_v1(&state).unwrap(),
                "{name} : mêmes identifiants"
            );
        }
    }
    if bless {
        std::fs::write(FIXTURE, serde_json::to_string_pretty(&fixture).unwrap() + "\n").unwrap();
    }
}
