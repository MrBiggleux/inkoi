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

/// De l'éditeur au cœur (ADR 0020 §2 et §7, lot M1.3) : ce que l'éditeur enregistre quand on y
/// ajoute une image à la main, soit la mise à jour Yjs écrite par `y-tiptap` et son JSON, fait
/// passer la page au schéma 2 et son journal au format 2. Le nœud du cas « image en pièce jointe »
/// a la forme de celui que l'éditeur insère (`imageUpload.test.tsx` le vérifie).
#[test]
fn an_image_added_in_the_editor_raises_the_page_and_its_journal() {
    use inkoi_core::ydoc::{ATTACHMENT_IMAGE_UPDATE_FORMAT, FIRST_UPDATE_FORMAT};
    use inkoi_core::{NewPage, PagePatch, SqliteStore, ATTACHMENT_IMAGE_SCHEMA};

    let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
    let case = fixture["cases"]
        .as_array()
        .unwrap()
        .iter()
        .find(|case| case["name"] == "image en pièce jointe")
        .expect("cas de l'image en pièce jointe");
    let content = case["content"].clone();
    let yjs = b64().decode(case["yjs"].as_str().unwrap()).unwrap();
    let image = &content["content"][0];
    assert_eq!(image["type"], "image");
    assert!(image["attrs"]["attachment"].as_str().is_some_and(|id| !id.is_empty()));
    assert!(image["attrs"]["src"].is_null(), "aucune adresse avec la pièce jointe");

    let store = SqliteStore::open_in_memory().unwrap();
    let new_page = |kind: PageKind| {
        store
            .create_page(NewPage {
                parent_id: None,
                title: "Carnet".into(),
                icon: None,
                kind,
            })
            .unwrap()
    };
    // Document : l'éditeur ouvre la page vide, puis enregistre sa saisie.
    let page = new_page(PageKind::Document);
    assert_eq!(page.schema, 1);
    store.doc_state(&page.id).unwrap();
    let before = store.doc_pushes().unwrap();
    assert_eq!(before[0].format, FIRST_UPDATE_FORMAT);
    store.save_doc(&page.id, &yjs, content.clone()).unwrap();
    let saved = store.get_page(&page.id).unwrap();
    assert_eq!(saved.schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(saved.content, content);
    assert_eq!(
        normalize(&store.doc_content(&page.id).unwrap().unwrap()),
        normalize(&content),
        "l'état Yjs porte l'image et sa pièce jointe"
    );
    let push = store.doc_pushes().unwrap().remove(0);
    assert_eq!(push.format, ATTACHMENT_IMAGE_UPDATE_FORMAT);

    // Fiche d'une ligne de base : le même contenu, enregistré par l'éditeur de la fiche.
    let base = new_page(PageKind::Database);
    store
        .update_page(
            &base.id,
            PagePatch {
                content: Some(serde_json::json!({
                    "properties": [{ "id": "title", "name": "Nom", "type": "title" }],
                    "rows": [{ "id": "r1", "cells": { "title": "Recette" } }],
                    "views": [],
                })),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(store.get_page(&base.id).unwrap().schema, 1);
    store.set_row_content(&base.id, "r1", Some(content.clone())).unwrap();
    assert_eq!(store.get_page(&base.id).unwrap().schema, ATTACHMENT_IMAGE_SCHEMA);
    assert_eq!(store.row_content(&base.id, "r1").unwrap(), Some(content));
}
