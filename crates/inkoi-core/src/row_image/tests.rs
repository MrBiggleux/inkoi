//! Règles du déplacement d'une image entre le contenu d'une ligne et sa couverture.

use super::*;

const PHOTO: &str = "3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.jpg";
const OLD: &str = "9b1c2d3e-4f50-4a61-8b72-c3d4e5f60718.png";
const DATA: &str = "data:image/png;base64,iVBORw0KGgo=";

fn p(text: &str) -> Value {
    json!({ "type": "paragraph", "content": [{ "type": "text", "text": text }] })
}
fn image(attachment: &str, caption: &str) -> Value {
    json!({ "type": "image", "attrs": { "attachment": attachment, "caption": caption } })
}
fn doc(blocks: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": blocks })
}
fn row(cover: Option<&str>) -> Value {
    let mut row = json!({ "id": "r1", "cells": { "t": "Club" } });
    if let Some(cover) = cover {
        row["cover"] = json!(cover);
    }
    row
}
/// Couverture attendue : cette image, sans allure.
fn state(cover: Option<&str>) -> CoverState {
    CoverState {
        cover: cover.map_or(Value::Null, |c| json!(c)),
        cover_look: Value::Null,
    }
}
fn to_cover(value: &str, path: Vec<usize>, expect: Option<&str>, put: Option<Value>) -> RowImageMove {
    RowImageMove {
        expect: vec![state(expect)],
        take: Some(PlacedImage {
            value: value.into(),
            path,
            optional: false,
        }),
        put: put.map(|node| PutImage {
            node,
            path: Vec::new(),
            twins: 0,
        }),
        cover: Some(value.into()),
        cover_look: None,
        over: None,
    }
}
fn to_content(node: Value, expect: &str) -> RowImageMove {
    RowImageMove {
        expect: vec![state(Some(expect))],
        take: None,
        put: Some(PutImage {
            node,
            path: vec![0],
            twins: 0,
        }),
        cover: None,
        cover_look: None,
        over: None,
    }
}

#[test]
fn image_moves_to_the_cover_and_leaves_the_content() {
    let mut r = row(None);
    let mut content = Some(doc(vec![p("Avant"), image(PHOTO, "Quais"), p("Après")]));
    apply(&mut r, &mut content, &to_cover(PHOTO, vec![1], None, None), "b/r1").unwrap();
    assert_eq!(r["cover"], json!(PHOTO));
    assert_eq!(content, Some(doc(vec![p("Avant"), p("Après")])));
}

#[test]
fn an_image_cover_takes_the_place_of_the_image() {
    for old in [OLD, DATA, "http://exemple.org/a.jpg"] {
        let mut r = row(Some(old));
        let mut content = Some(doc(vec![p("Avant"), image(PHOTO, "Quais"), p("Après")]));
        let swapped = if old == OLD {
            json!({ "type": "image", "attrs": { "attachment": OLD } })
        } else {
            json!({ "type": "image", "attrs": { "src": old } })
        };
        apply(
            &mut r,
            &mut content,
            &to_cover(PHOTO, vec![1], Some(old), Some(swapped.clone())),
            "b/r1",
        )
        .unwrap();
        assert_eq!(r["cover"], json!(PHOTO));
        assert_eq!(content.unwrap()["content"][1], swapped, "{old}");
    }
}

#[test]
fn an_image_cover_replaced_without_a_place_for_it_is_refused() {
    // Une couverture `data:` qu'on remplacerait sans la mettre dans le contenu : perdue, refusé.
    let mut r = row(Some(DATA));
    let mut content = Some(doc(vec![image(PHOTO, "")]));
    let refused = apply(
        &mut r,
        &mut content,
        &to_cover(PHOTO, vec![0], Some(DATA), None),
        "b/r1",
    );
    assert!(matches!(refused, Err(CoreError::RowImageLost(_))));
}

#[test]
fn the_cover_moves_to_the_top_of_the_content() {
    let mut r = row(Some(OLD));
    r["coverLook"] = json!({ "y": 30, "height": "large" });
    let mut content = Some(doc(vec![p("Texte")]));
    let node = json!({ "type": "image", "attrs": { "attachment": OLD, "caption": "Gardée" } });
    let mut mv = to_content(node.clone(), OLD);
    mv.expect = vec![CoverState::of(&r)];
    apply(&mut r, &mut content, &mv, "b/r1").unwrap();
    assert!(r.get("cover").is_none() && r.get("coverLook").is_none());
    assert_eq!(content, Some(doc(vec![node, p("Texte")])));
    // Une ligne sans contenu en reçoit un.
    let mut r = row(Some(OLD));
    let mut none = None;
    let node = json!({ "type": "image", "attrs": { "attachment": OLD } });
    apply(&mut r, &mut none, &to_content(node.clone(), OLD), "b/r1").unwrap();
    assert_eq!(none, Some(doc(vec![node])));
}

#[test]
fn a_cover_that_changed_in_the_meantime_is_refused() {
    let mut r = row(Some(OLD));
    let mut content = Some(doc(vec![image(PHOTO, "")]));
    let refused = apply(&mut r, &mut content, &to_cover(PHOTO, vec![0], None, None), "b/r1");
    assert!(matches!(refused, Err(CoreError::RowImageChanged(_))));
    // Image à retirer qui n'est plus là.
    let mut r = row(None);
    let mut content = Some(doc(vec![p("Plus d'image")]));
    let refused = apply(&mut r, &mut content, &to_cover(PHOTO, vec![0], None, None), "b/r1");
    assert!(matches!(refused, Err(CoreError::RowImageChanged(_))));
}

#[test]
fn replaying_the_move_changes_nothing_and_redoes_it_over_old_content() {
    let node = json!({ "type": "image", "attrs": { "attachment": OLD } });
    let mut replay = to_content(node.clone(), OLD);
    replay.expect.push(state(None));
    let mut r = row(Some(OLD));
    let mut content = Some(doc(vec![p("Texte")]));
    apply(&mut r, &mut content, &replay, "b/r1").unwrap();
    let done = (r.clone(), content.clone());
    // Rejoué sur son résultat (double clic) : une seule image.
    apply(&mut r, &mut content, &replay, "b/r1").unwrap();
    assert_eq!((r.clone(), content.clone()), done);
    // Une fiche ouverte a remis l'ancien contenu (sans l'image) par-dessus : rejoué, il la remet.
    let mut stale = Some(doc(vec![p("Texte"), p("frappe")]));
    apply(&mut r, &mut stale, &replay, "b/r1").unwrap();
    assert_eq!(stale, Some(doc(vec![node, p("Texte"), p("frappe")])));

    // Vers la couverture, avec échange : rejoué sur l'ancien contenu, l'ancienne couverture revient
    // à la place de l'image, qui ne reste qu'en couverture.
    let swapped = json!({ "type": "image", "attrs": { "attachment": OLD } });
    let mut mv = to_cover(PHOTO, vec![0], Some(OLD), Some(swapped.clone()));
    mv.expect.push(state(Some(PHOTO)));
    let mut r = row(Some(OLD));
    let mut content = Some(doc(vec![image(PHOTO, "Quais"), p("Texte")]));
    apply(&mut r, &mut content, &mv, "b/r1").unwrap();
    let mut stale = Some(doc(vec![image(PHOTO, "Quais"), p("Texte"), p("frappe")]));
    apply(&mut r, &mut stale, &mv, "b/r1").unwrap();
    assert_eq!(r["cover"], json!(PHOTO));
    assert_eq!(stale, Some(doc(vec![swapped, p("Texte"), p("frappe")])));
}

#[test]
fn an_emptied_container_keeps_a_paragraph_and_nested_images_are_found() {
    let columns = |left: Vec<Value>| {
        doc(vec![json!({ "type": "columns", "content": [
            { "type": "column", "content": left },
            { "type": "column", "content": [p("Droite")] },
        ] })])
    };
    let mut r = row(None);
    let mut content = Some(columns(vec![image(PHOTO, "")]));
    // Indication fausse (le texte a bougé) : l'image est retrouvée par sa référence.
    apply(&mut r, &mut content, &to_cover(PHOTO, vec![3], None, None), "b/r1").unwrap();
    assert_eq!(content, Some(columns(vec![json!({ "type": "paragraph" })])));

    // Seule dans le document : la ligne n'a plus de contenu.
    let mut r = row(None);
    let mut content = Some(doc(vec![image(PHOTO, "")]));
    apply(&mut r, &mut content, &to_cover(PHOTO, vec![0], None, None), "b/r1").unwrap();
    assert_eq!(content, None);
}

#[test]
fn put_back_in_place_or_at_the_top() {
    let node = json!({ "type": "image", "attrs": { "attachment": OLD } });
    let mut mv = to_content(node.clone(), OLD);
    // Une place entre deux blocs : gardée.
    mv.put.as_mut().unwrap().path = vec![1];
    let mut r = row(Some(OLD));
    let mut content = Some(doc(vec![p("Un"), p("Deux")]));
    apply(&mut r, &mut content, &mv, "b/r1").unwrap();
    assert_eq!(content, Some(doc(vec![p("Un"), node.clone(), p("Deux")])));
    // Une place dans un paragraphe (le texte a changé depuis) : en tête.
    mv.put.as_mut().unwrap().path = vec![0, 0];
    let mut r = row(Some(OLD));
    let mut content = Some(doc(vec![p("Un")]));
    apply(&mut r, &mut content, &mv, "b/r1").unwrap();
    assert_eq!(content, Some(doc(vec![node, p("Un")])));
}

#[test]
fn references_read_like_the_interface() {
    assert_eq!(image_ref(&image(PHOTO, "")), Some(PHOTO.into()));
    let both = json!({ "type": "image", "attrs": { "attachment": PHOTO, "src": "https://x.org/a.jpg" } });
    assert_eq!(image_ref(&both), Some(PHOTO.into()));
    let bad = json!({ "type": "image", "attrs": { "attachment": "../x", "src": DATA } });
    assert_eq!(image_ref(&bad), Some(DATA.into()));
    assert_eq!(image_ref(&p("x")), None);
    assert_eq!(
        cover_ref(&json!({ "cover": { "type": "image", "value": OLD } })),
        Some(OLD.into())
    );
    assert_eq!(
        cover_ref(&json!({ "coverLook": { "type": "gradient", "value": "aurore" } })),
        None
    );
}

/// Suite partagée avec le moteur de démonstration (`src/lib/backend/demoRowImage.test.ts`) : les
/// deux appliquent la même règle aux mêmes cas.
#[test]
fn shared_cases() {
    let cases: Value = serde_json::from_str(include_str!("../../tests/fixtures/row_image_cases.json")).unwrap();
    for case in cases["cases"].as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let mut row = case["row"].clone();
        let mut content = Some(case["content"].clone()).filter(|c| !c.is_null());
        let mv: RowImageMove = serde_json::from_value(case["move"].clone()).unwrap();
        let aliases: Vec<(String, String)> =
            serde_json::from_value(case.get("aliases").cloned().unwrap_or_else(|| json!([]))).unwrap();
        match (
            apply_with(&mut row, &mut content, &mv, &aliases, "b/r1"),
            case["error"].as_str(),
        ) {
            (Ok(applied), None) => {
                assert_eq!(row, case["row_after"], "{name}");
                assert_eq!(content.unwrap_or(Value::Null), case["content_after"], "{name}");
                // Le bloc annoncé comme entré est celui qui l'est vraiment.
                assert_eq!(applied.put.map_or(Value::Null, Value::String), case["put"], "{name}");
                // Doubles du bloc qu'« Annuler » remettrait, comptés sur le contenu écrit.
                assert_eq!(
                    json!(applied.twins),
                    case.get("twins").cloned().unwrap_or(json!(0)),
                    "{name}"
                );
            }
            (Err(CoreError::RowImageLost(_)), Some("rowImageLost")) => {}
            (Err(CoreError::RowImageChanged(_)), Some("rowImageChanged")) => {}
            (Err(CoreError::InvalidContent { .. }), Some("invalidContent")) => {}
            (result, expected) => panic!("{name} : {result:?}, attendu {expected:?}"),
        }
    }
}

/// Blocs où une image peut entrer : la liste du cœur est celle de la suite partagée, elle-même
/// comparée au schéma de l'éditeur par l'interface (`demoRowImage.test.ts`).
#[test]
fn image_parents_are_those_of_the_shared_cases() {
    let cases: Value = serde_json::from_str(include_str!("../../tests/fixtures/row_image_cases.json")).unwrap();
    let mut shared: Vec<(String, usize)> = cases["image_parents"]
        .as_object()
        .unwrap()
        .iter()
        .map(|(name, first)| (name.clone(), first.as_u64().unwrap() as usize))
        .collect();
    let mut ours: Vec<(String, usize)> = IMAGE_PARENTS.iter().map(|(n, f)| ((*n).to_owned(), *f)).collect();
    shared.sort();
    ours.sort();
    assert_eq!(ours, shared);
}

/// Mêmes identifiants de pièces jointes reconnus des deux côtés (`isAttachmentId`).
#[test]
fn attachment_ids_are_read_like_the_interface() {
    let cases: Value = serde_json::from_str(include_str!("../../tests/fixtures/row_image_cases.json")).unwrap();
    for pair in cases["attachment_ids"].as_array().unwrap() {
        let id = pair[0].as_str().unwrap();
        assert_eq!(is_attachment_id(id), pair[1].as_bool().unwrap(), "{id}");
    }
}
