//! Essais du tableau blanc dans le cœur (ADR 0023 §3 et §9) : rangement par régions, empilement,
//! bornes du plan, corbeille, versions, recherche, tableau gardé entier par une version d'avant.
//! Les fusions entre appareils sont dans `ywhiteboard.rs` et dans `crates/inkoi-sync/tests`.

use serde_json::{json, Value};

use super::*;
use crate::db_rows::RowsBackup;
use crate::model::{NewPage, PagePatch};
use crate::versions::VersionOrigin;

pub(crate) fn board(store: &SqliteStore) -> String {
    store
        .create_page(NewPage {
            parent_id: None,
            title: "Atelier".into(),
            icon: None,
            kind: PageKind::Whiteboard,
        })
        .unwrap()
        .id
}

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

fn place(id: &str, at: WhiteboardPlaceAt, item: Option<&str>) -> WhiteboardPlace {
    WhiteboardPlace {
        id: id.into(),
        at,
        item: item.map(str::to_owned),
    }
}

pub(crate) fn stroke(id: &str, x: f64, y: f64) -> Value {
    json!({ "id": id, "type": "stroke", "tool": "pen", "color": "currentColor", "size": 4,
            "points": [{ "x": x, "y": y, "p": 0.5 }, { "x": x + 10.0, "y": y + 10.0, "p": 0.6 }] })
}

pub(crate) fn note(id: &str, x: f64, y: f64, text: &str) -> Value {
    json!({ "id": id, "type": "note", "x": x, "y": y, "width": 200, "height": 200, "rotate": 0,
            "hue": "yellow", "text": text, "fontSize": 20, "bold": false })
}

fn frame(id: &str, title: &str) -> Value {
    json!({ "id": id, "type": "frame", "x": -40, "y": -40, "width": 1600, "height": 900, "title": title,
            "hue": null })
}

fn connector(id: &str, from: &str, to: &str, label: &str) -> Value {
    json!({ "id": id, "type": "connector",
            "from": { "item": from, "side": "right", "point": { "x": 200, "y": 100 } },
            "to": { "item": to, "point": { "x": 5000, "y": -2900 } },
            "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": label })
}

/// Un tableau de trois régions, avec un cadre, un connecteur, un objet inconnu et un champ
/// inconnu dans l'enveloppe.
pub(crate) fn sample() -> Value {
    let z = |mut item: Value, z: &str| {
        item["z"] = json!(z);
        item
    };
    json!({
        "schema": 1,
        "background": "dots",
        "futur": { "gardé": true },
        "items": [
            z(frame("c1", "Atelier du lundi"), "a0"),
            z(connector("k1", "n1", "n2", "mène à"), "a1"),
            z(stroke("s1", 120.0, 80.0), "a2"),
            z(note("n1", 0.0, 0.0, "Idée lumineuse"), "a3"),
            z(json!({ "id": "f1", "type": "shape", "shape": "rounded", "x": 300, "y": 0, "width": 160,
                      "height": 90, "rotate": 0, "hue": "blue", "fill": true, "text": "Étape", "bold": false }), "a4"),
            z(json!({ "id": "i1", "type": "image", "ref": "0b0b0b0b-0000-4000-8000-000000000001.jpg",
                      "x": 640, "y": 120, "width": 400, "ratio": 0.75, "rotate": 0 }), "a5"),
            z(json!({ "id": "t1", "type": "text", "x": -10, "y": 260, "width": 420, "text": "Titre libre",
                      "fontSize": 24, "font": "inter", "hue": null, "rotate": 0, "bold": false }), "a6"),
            z(note("n2", 5000.0, -3000.0, "Plus loin"), "a7"),
            z(json!({ "id": "x1", "type": "hologramme", "x": 4100, "y": 10, "width": 10, "height": 10,
                      "intensité": 3 }), "a8"),
        ]
    })
}

fn ids(items: &Value) -> Vec<String> {
    let mut ids: Vec<String> = items
        .as_array()
        .unwrap()
        .iter()
        .map(|item| item["id"].as_str().unwrap().to_owned())
        .collect();
    ids.sort();
    ids
}

/// Objets d'un contenu, par identifiant : l'ordre de la liste ne compte pas.
fn by_id(content: &Value) -> std::collections::BTreeMap<String, Value> {
    content["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|item| (item["id"].as_str().unwrap().to_owned(), item.clone()))
        .collect()
}

fn region_rows(store: &SqliteStore, id: &str) -> Vec<(i32, i32, u32, Vec<String>)> {
    let mut stmt = store
        .conn
        .prepare("SELECT rx, ry, item_count, items FROM whiteboard_regions WHERE board_id = ?1 ORDER BY rx, ry")
        .unwrap();
    let rows = stmt
        .query_map([id], |r| {
            Ok((
                r.get::<_, i32>(0)?,
                r.get::<_, i32>(1)?,
                r.get::<_, u32>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .unwrap();
    rows.map(|row| {
        let (rx, ry, count, items) = row.unwrap();
        (rx, ry, count, ids(&serde_json::from_str(&items).unwrap()))
    })
    .collect()
}

fn index_rows(store: &SqliteStore, id: &str) -> Vec<(String, i32, i32)> {
    let mut stmt = store
        .conn
        .prepare("SELECT item_id, rx, ry FROM whiteboard_items WHERE board_id = ?1 ORDER BY item_id, rx, ry")
        .unwrap();
    let rows = stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).unwrap();
    rows.map(|row| row.unwrap()).collect()
}

fn stored_content(store: &SqliteStore, id: &str) -> Value {
    let raw: String = store
        .conn
        .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))
        .unwrap();
    serde_json::from_str(&raw).unwrap()
}

fn found(store: &SqliteStore, query: &str) -> Vec<String> {
    let mut blocks: Vec<String> = store.search(query, 50).unwrap().into_iter().map(|h| h.block).collect();
    blocks.sort();
    blocks
}

fn key(rx: i32, ry: i32) -> RegionKey {
    RegionKey { rx, ry }
}

fn close(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-6
}

// ---------------------------------------------------------------------------------------------
// Le type et son format

#[test]
fn the_kind_is_known_at_schema_1_and_reads_as_a_typed_content() {
    assert_eq!(PageKind::parse("whiteboard"), PageKind::Whiteboard);
    assert_eq!(PageKind::Whiteboard.as_str(), "whiteboard");
    assert!(PageKind::KNOWN.contains(&PageKind::Whiteboard));
    assert_eq!(content::current_schema(&PageKind::Whiteboard), Some(1));
    assert!(content::is_writable(&PageKind::Whiteboard, 1));
    assert!(!content::is_writable(&PageKind::Whiteboard, 2));
    let read = content::PageContent::read(&PageKind::Whiteboard, 1, &sample()).unwrap();
    let content::PageContent::Whiteboard(typed) = &read else {
        panic!("contenu typé attendu");
    };
    assert_eq!(typed.background.as_deref(), Some("dots"));
    assert_eq!(typed.items.len(), 9);
    assert_eq!(typed.rest["futur"], json!({ "gardé": true }));
    // Relu puis réécrit : rien de perdu, ni l'objet inconnu ni le champ inconnu.
    assert_eq!(read.to_value(), sample());
}

#[test]
fn an_item_without_an_id_is_refused_and_nothing_is_written() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let before = store.get_page(&id).unwrap().content;
    for bad in [
        json!({ "type": "note", "x": 0 }),
        json!({ "id": "", "type": "note" }),
        json!("texte"),
    ] {
        let mut content = sample();
        content["items"].as_array_mut().unwrap().push(bad.clone());
        let refused = store.update_page(
            &id,
            PagePatch {
                content: Some(content),
                ..PagePatch::default()
            },
        );
        assert!(matches!(refused, Err(CoreError::InvalidContent { .. })), "{bad}");
        let refused = store.whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![bad.clone()],
                ..WhiteboardWrite::default()
            },
        );
        assert!(matches!(refused, Err(CoreError::InvalidContent { .. })), "{bad}");
    }
    // Deux fois le même objet dans une écriture : laquelle garder ne se devine pas.
    let twice = store.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![note("n9", 0.0, 0.0, "a"), note("n9", 10.0, 0.0, "b")],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(twice, Err(CoreError::InvalidContent { .. })));
    assert_eq!(store.get_page(&id).unwrap().content, before);
}

#[test]
fn only_a_board_takes_board_writes_and_a_newer_schema_is_read_only() {
    let store = SqliteStore::open_in_memory().unwrap();
    let document = store
        .create_page(NewPage {
            parent_id: None,
            title: "Note".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    let refused = store.whiteboard_write(
        &document,
        WhiteboardWrite {
            items: vec![stroke("s1", 0.0, 0.0)],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::InvalidContent { .. })));
    let id = board(&store);
    write(&store, &id, vec![stroke("s1", 0.0, 0.0)]);
    store
        .conn
        .execute("UPDATE pages SET content_schema = 2 WHERE id = ?1", [&id])
        .unwrap();
    let refused = store.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![stroke("s2", 0.0, 0.0)],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::ReadOnlyContent(_))));
    assert_eq!(region_rows(&store, &id), vec![(0, 0, 1, vec!["s1".to_owned()])]);
}

// ---------------------------------------------------------------------------------------------
// La règle de rangement

#[test]
fn each_item_goes_to_the_region_the_adr_gives_it() {
    // Tracé : centre de la boîte de ses points, épaisseur comprise dans les bornes.
    let placed = super::place(&stroke("s", 2040.0, 2040.0));
    assert_eq!(placed.region, Some(key(0, 0)), "centre (2045, 2045)");
    let bounds = placed.bounds.unwrap();
    assert_eq!(
        (bounds.min_x, bounds.min_y, bounds.max_x, bounds.max_y),
        (2038.0, 2038.0, 2052.0, 2052.0)
    );
    assert_eq!(super::place(&stroke("s", 2044.0, 0.0)).region, Some(key(1, 0)));
    // Post-it et forme : centre de la boîte.
    assert_eq!(super::place(&note("n", 1900.0, -150.0, "")).region, Some(key(0, -1)));
    assert_eq!(super::place(&note("n", 1949.0, -100.0, "")).region, Some(key(1, 0)));
    // … bornes exactes, rotation comprise : une boîte 200 × 100 tournée d'un quart de tour.
    let turned = json!({ "id": "f", "type": "shape", "x": 0, "y": 0, "width": 200, "height": 100, "rotate": 90 });
    let bounds = super::place(&turned).bounds.unwrap();
    assert!(close(bounds.min_x, 50.0) && close(bounds.max_x, 150.0), "{bounds:?}");
    assert!(close(bounds.min_y, -50.0) && close(bounds.max_y, 150.0), "{bounds:?}");
    // Image : `x`, `y` sont son centre, sa hauteur `width × ratio`.
    let image = json!({ "id": "i", "type": "image", "ref": "a.jpg", "x": 2000, "y": 100, "width": 400, "ratio": 0.5 });
    let placed = super::place(&image);
    assert_eq!(placed.region, Some(key(0, 0)));
    let bounds = placed.bounds.unwrap();
    assert_eq!(
        (bounds.min_x, bounds.min_y, bounds.max_x, bounds.max_y),
        (1800.0, 0.0, 2200.0, 200.0)
    );
    // Texte : son coin haut gauche, et une ligne de haut (`fontSize × 1,3`).
    let text = json!({ "id": "t", "type": "text", "x": 2040, "y": -1, "width": 420, "text": "…", "fontSize": 20 });
    let placed = super::place(&text);
    assert_eq!(placed.region, Some(key(0, -1)), "le coin, pas le centre");
    let bounds = placed.bounds.unwrap();
    assert_eq!((bounds.min_x, bounds.max_x), (2040.0, 2460.0));
    assert!(close(bounds.max_y - bounds.min_y, 26.0), "{bounds:?}");
    // Cadre et connecteur : dans l'enveloppe ; le cadre a ses bornes, le connecteur aucune.
    let placed = super::place(&frame("c", "Titre"));
    assert_eq!(placed.region, None);
    assert_eq!(placed.bounds.unwrap().max_x, 1560.0);
    assert_eq!(
        super::place(&connector("k", "a", "b", "")),
        Placed {
            region: None,
            bounds: None
        }
    );
    // Objet inconnu : centre de sa boîte s'il en a une, sinon la région (0, 0).
    let unknown = json!({ "id": "x", "type": "hologramme", "x": 4100, "y": 10, "width": 10, "height": 10 });
    assert_eq!(super::place(&unknown).region, Some(key(2, 0)));
    let bare = json!({ "id": "y", "type": "hologramme", "rayon": 4 });
    assert_eq!(
        super::place(&bare),
        Placed {
            region: Some(key(0, 0)),
            bounds: None
        }
    );
    // Un type connu auquel il manque un champ se range comme un objet inconnu.
    let incomplete = json!({ "id": "i", "type": "image", "x": 5000, "y": 5000 });
    assert_eq!(super::place(&incomplete).region, Some(key(0, 0)));
}

#[test]
fn region_keys_are_bounded_to_the_plane_and_canonical() {
    assert_eq!(RegionKey::of(0.0, 0.0), key(0, 0));
    assert_eq!(RegionKey::of(-0.5, 2047.9), key(-1, 0));
    assert_eq!(RegionKey::of(2048.0, -2048.0), key(1, -1));
    // Au-delà des bornes : la région du bord, seule la clé est bornée.
    assert_eq!(RegionKey::of(3_000_000.0, -3_000_000.0), key(488, -489));
    assert_eq!(RegionKey::of(PLANE_LIMIT, -PLANE_LIMIT), key(488, -489));
    for label in ["0,0", "-1,2", "488,-489"] {
        assert_eq!(RegionKey::parse(label).unwrap().label(), label);
    }
    for bad in ["", "1", "1,", "+1,2", "01,2", "1,2,3", "a,b", "1, 2"] {
        assert_eq!(RegionKey::parse(bad), None, "{bad}");
    }
}

// ---------------------------------------------------------------------------------------------
// Rangement en base, lecture

#[test]
fn a_board_is_stored_by_regions_and_read_back_whole() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    // L'enveloppe garde les champs, le cadre et le connecteur ; le reste est dans les régions.
    let envelope = stored_content(&store, &id);
    assert_eq!(ids(&envelope["items"]), ["c1", "k1"]);
    assert_eq!(envelope["background"], "dots");
    assert_eq!(envelope["futur"], json!({ "gardé": true }));
    assert_eq!(envelope["schema"], 1);
    let names = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
    assert_eq!(
        region_rows(&store, &id),
        vec![
            (-1, 0, 1, names(&["t1"])),
            (0, 0, 4, names(&["f1", "i1", "n1", "s1"])),
            (2, -2, 1, names(&["n2"])),
            (2, 0, 1, names(&["x1"])),
        ]
    );
    assert_eq!(
        index_rows(&store, &id),
        vec![
            ("f1".to_owned(), 0, 0),
            ("i1".to_owned(), 0, 0),
            ("n1".to_owned(), 0, 0),
            ("n2".to_owned(), 2, -2),
            ("s1".to_owned(), 0, 0),
            ("t1".to_owned(), -1, 0),
            ("x1".to_owned(), 2, 0),
        ]
    );
    // Relu en entier : les mêmes objets, les mêmes champs, l'objet inconnu compris.
    let read = store.get_page(&id).unwrap().content;
    assert_eq!(by_id(&read), by_id(&sample()));
    let mut fields = read.clone();
    fields.as_object_mut().unwrap().remove("items");
    assert_eq!(
        fields,
        json!({ "schema": 1, "background": "dots", "futur": { "gardé": true } })
    );
    // Écrire le contenu relu ne touche à aucune région.
    assert_eq!(
        store
            .store_whiteboard(&id, &PageKind::Whiteboard, 1, &read)
            .unwrap()
            .unwrap()
            .len(),
        0
    );
    // Un contenu sans un objet : sa région est réécrite, vidée elle disparaît.
    let mut fewer = sample();
    fewer["items"]
        .as_array_mut()
        .unwrap()
        .retain(|item| item["id"] != "n2" && item["id"] != "s1");
    set(&store, &id, fewer.clone());
    assert_eq!(by_id(&store.get_page(&id).unwrap().content), by_id(&fewer));
    let rows = region_rows(&store, &id);
    assert_eq!(rows.len(), 3);
    assert_eq!(rows[1], (0, 0, 3, names(&["f1", "i1", "n1"])));
    assert!(!index_rows(&store, &id)
        .iter()
        .any(|(item, ..)| item == "n2" || item == "s1"));
}

#[test]
fn opening_a_board_reads_bounds_not_items() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let light = store.get_page_light(&id).unwrap().content;
    assert_eq!(ids(&light["items"]), ["c1", "k1"], "cadres et connecteurs seulement");
    let regions: Vec<WhiteboardRegionSummary> = serde_json::from_value(light["regions"].clone()).unwrap();
    assert_eq!(
        regions.iter().map(|r| (r.rx, r.ry, r.count)).collect::<Vec<_>>(),
        vec![(-1, 0, 1), (0, 0, 4), (2, -2, 1), (2, 0, 1)]
    );
    // Bornes de la région (0, 0) : le post-it (0..200), la forme (300..460), l'image (440..840 ×
    // -30..270) et le tracé.
    let bounds = regions[1].bounds.unwrap();
    assert_eq!(
        (bounds.min_x, bounds.min_y, bounds.max_x, bounds.max_y),
        (0.0, -30.0, 840.0, 270.0)
    );
    // Les objets se lisent région par région ; une région sans objet est omise, une région
    // demandée deux fois n'est rendue qu'une fois.
    let read = store
        .whiteboard_regions(&id, &[key(2, -2), key(7, 7), key(2, -2), key(-1, 0)])
        .unwrap();
    assert_eq!(
        read.iter()
            .map(|r| (r.rx, r.ry, ids(&json!(r.items))))
            .collect::<Vec<_>>(),
        vec![(2, -2, vec!["n2".to_owned()]), (-1, 0, vec!["t1".to_owned()])]
    );
    // Un tableau neuf : pas de contenu, pas de régions.
    let empty = board(&store);
    assert_eq!(store.get_page_light(&empty).unwrap().content, Value::Null);
}

#[test]
fn a_light_page_written_back_keeps_the_regions() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let rows = region_rows(&store, &id);
    // L'interface renvoie la page légère : fond changé, cadre renommé, connecteur retiré.
    let mut light = store.get_page_light(&id).unwrap().content;
    light["background"] = json!("grid");
    light["items"] = json!([{ "id": "c1", "type": "frame", "z": "a0", "x": -40, "y": -40, "width": 1600,
                              "height": 900, "title": "Atelier du mardi", "hue": null }]);
    set(&store, &id, light.clone());
    assert_eq!(region_rows(&store, &id), rows, "aucune région touchée");
    let read = store.get_page(&id).unwrap().content;
    assert_eq!(read["background"], "grid");
    assert_eq!(read.get("regions"), None, "`regions` n'est pas un champ du tableau");
    assert_eq!(ids(&read["items"]), ["c1", "f1", "i1", "n1", "n2", "s1", "t1", "x1"]);
    // Le texte cherché des régions reste, celui de l'enveloppe suit.
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
    assert_eq!(found(&store, "mardi"), ["w:c1"]);
    assert!(found(&store, "lundi").is_empty());
    assert!(found(&store, "mène").is_empty(), "connecteur retiré");
    // Un post-it glissé dans une page légère serait perdu sans bruit : refusé.
    light["items"]
        .as_array_mut()
        .unwrap()
        .push(note("n9", 0.0, 0.0, "Égaré"));
    let refused = store.update_page(
        &id,
        PagePatch {
            content: Some(light),
            ..PagePatch::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::InvalidContent { .. })));
    assert_eq!(region_rows(&store, &id), rows);
}

// ---------------------------------------------------------------------------------------------
// Écriture par objets

#[test]
fn a_new_board_gets_its_envelope_at_the_first_write() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    assert_eq!(store.get_page(&id).unwrap().content, Value::Null);
    let written = write(&store, &id, vec![stroke("s1", 10.0, 10.0)]);
    assert_eq!(
        written.items,
        vec![WhiteboardItemWritten {
            id: "s1".into(),
            z: "a0".into(),
            region: Some(key(0, 0))
        }]
    );
    assert_eq!(stored_content(&store, &id), json!({ "schema": 1, "items": [] }));
    let read = store.get_page(&id).unwrap();
    assert_eq!(ids(&read.content["items"]), ["s1"]);
    assert_eq!(read.updated_at, written.updated_at);
    // Le fond s'écrit avec le reste.
    store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                background: Some("grid".into()),
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(stored_content(&store, &id)["background"], "grid");
}

#[test]
fn saving_a_stroke_rereads_a_single_region() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    // Soixante-quatre régions de vingt tracés.
    let mut items = Vec::new();
    for rx in 0..8 {
        for ry in 0..8 {
            for n in 0..20 {
                let (x, y) = (
                    f64::from(rx) * 2048.0 + 100.0,
                    f64::from(ry) * 2048.0 + 100.0 + f64::from(n),
                );
                items.push(stroke(&format!("s{rx}-{ry}-{n}"), x, y));
            }
        }
    }
    write(&store, &id, items);
    assert_eq!(region_rows(&store, &id).len(), 64);
    let others: Vec<String> = store
        .conn
        .prepare("SELECT items FROM whiteboard_regions WHERE board_id = ?1 AND NOT (rx = 3 AND ry = 5)")
        .unwrap()
        .query_map([&id], |r| r.get(0))
        .unwrap()
        .map(|row| row.unwrap())
        .collect();
    // Un tracé de plus.
    let (written, read) = store
        .whiteboard_write_counted(
            &id,
            WhiteboardWrite {
                items: vec![stroke("nouveau", 3.0 * 2048.0 + 500.0, 5.0 * 2048.0 + 500.0)],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(read, 1, "une seule région relue");
    assert_eq!(
        written
            .regions
            .iter()
            .map(|r| (r.rx, r.ry, r.count))
            .collect::<Vec<_>>(),
        vec![(3, 5, 21)]
    );
    // Un tracé modifié (le même identifiant, d'autres points) : sa région, retrouvée par l'index.
    let (_, read) = store
        .whiteboard_write_counted(
            &id,
            WhiteboardWrite {
                items: vec![stroke("s6-1-4", 6.0 * 2048.0 + 300.0, 2048.0 + 300.0)],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(read, 1);
    // Un tracé effacé.
    let (_, read) = store
        .whiteboard_write_counted(
            &id,
            WhiteboardWrite {
                removed: vec!["s0-0-0".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(read, 1);
    // Les autres régions n'ont pas été réécrites.
    let after: Vec<String> = store
        .conn
        .prepare(
            "SELECT items FROM whiteboard_regions WHERE board_id = ?1
             AND NOT (rx = 3 AND ry = 5) AND NOT (rx = 6 AND ry = 1) AND NOT (rx = 0 AND ry = 0)",
        )
        .unwrap()
        .query_map([&id], |r| r.get(0))
        .unwrap()
        .map(|row| row.unwrap())
        .collect();
    assert_eq!(after.len(), 61);
    assert!(after.iter().all(|items| others.contains(items)));
}

#[test]
fn the_core_computes_the_stacking_keys() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    let z_of = |item: &str| -> String {
        by_id(&store.get_page(&id).unwrap().content)[item]["z"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    // Sans place demandée, un objet nouveau va tout devant, dans l'ordre de l'écriture ; le cadre
    // (enveloppe) et les objets des régions partagent le même empilement.
    let written = write(
        &store,
        &id,
        vec![
            stroke("s1", 0.0, 0.0),
            frame("c1", "Cadre"),
            note("n1", 5000.0, 0.0, "loin"),
        ],
    );
    assert_eq!(
        written
            .items
            .iter()
            .map(|w| (w.id.as_str(), w.z.as_str(), w.region))
            .collect::<Vec<_>>(),
        vec![
            ("s1", "a0", Some(key(0, 0))),
            ("c1", "a1", None),
            ("n1", "a2", Some(key(2, 0)))
        ]
    );
    // Tout derrière, puis juste au-dessus d'un objet d'une autre région.
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![stroke("s2", 0.0, 0.0), note("n2", 9000.0, 0.0, "entre")],
                places: vec![
                    place("s2", WhiteboardPlaceAt::Back, None),
                    place("n2", WhiteboardPlaceAt::Above, Some("s1")),
                ],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(
        (written.items[0].z.as_str(), written.items[1].z.as_str()),
        ("Zz", "a0V")
    );
    assert!(z_of("s2") < z_of("s1") && z_of("s1") < z_of("n2") && z_of("n2") < z_of("c1"));
    // Un objet déjà là, ramené devant : seule sa clé change.
    let before = by_id(&store.get_page(&id).unwrap().content)["s1"].clone();
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                places: vec![place("s1", WhiteboardPlaceAt::Front, None)],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(
        written.items,
        vec![WhiteboardItemWritten {
            id: "s1".into(),
            z: "a3".into(),
            region: Some(key(0, 0))
        }]
    );
    let mut after = by_id(&store.get_page(&id).unwrap().content)["s1"].clone();
    after["z"] = before["z"].clone();
    assert_eq!(after, before);
    // Un objet réécrit sans clé garde la sienne ; une clé qui n'en a pas la forme est remplacée ;
    // une clé bien formée donnée par l'appelant (collage, version restaurée) est gardée.
    let mut odd = note("n3", 0.0, 500.0, "clé étrange");
    odd["z"] = json!("pas une clé");
    let mut kept = note("n4", 0.0, 800.0, "clé gardée");
    kept["z"] = json!("b00");
    let written = write(&store, &id, vec![note("n1", 5000.0, 0.0, "loin, relu"), odd, kept]);
    assert_eq!(
        written.items.iter().map(|w| w.z.as_str()).collect::<Vec<_>>(),
        vec!["a2", "a4", "b00"]
    );
    // Au-dessus d'un objet disparu : tout devant.
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![stroke("s5", 0.0, 0.0)],
                places: vec![place("s5", WhiteboardPlaceAt::Above, Some("fantôme"))],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(written.items[0].z, "b01");
}

#[test]
fn an_item_that_moves_changes_region_in_the_same_write() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    write(
        &store,
        &id,
        vec![note("n1", 0.0, 0.0, "Voyageur"), stroke("s1", 10.0, 10.0)],
    );
    let written = write(&store, &id, vec![note("n1", 5000.0, 0.0, "Voyageur")]);
    assert_eq!(written.items[0].region, Some(key(2, 0)));
    assert_eq!(written.items[0].z, "a0", "la clé d'empilement suit l'objet");
    // Les deux régions sont rendues, avec leur nombre et leurs bornes d'après l'écriture.
    assert_eq!(
        written
            .regions
            .iter()
            .map(|r| (r.rx, r.ry, r.count))
            .collect::<Vec<_>>(),
        vec![(0, 0, 1), (2, 0, 1)]
    );
    let stroke_only = written.regions[0].bounds.unwrap();
    assert_eq!((stroke_only.min_x, stroke_only.max_x), (8.0, 22.0));
    assert_eq!(
        region_rows(&store, &id),
        vec![(0, 0, 1, vec!["s1".to_owned()]), (2, 0, 1, vec!["n1".to_owned()])]
    );
    assert_eq!(
        index_rows(&store, &id),
        vec![("n1".to_owned(), 2, 0), ("s1".to_owned(), 0, 0)]
    );
    assert_eq!(found(&store, "voyageur"), ["w:n1"]);
    // Le dernier objet d'une région parti : la région disparaît, son résumé dit zéro.
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                removed: vec!["s1".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(
        written.regions,
        vec![WhiteboardRegionSummary {
            rx: 0,
            ry: 0,
            count: 0,
            bounds: None
        }]
    );
    assert_eq!(region_rows(&store, &id), vec![(2, 0, 1, vec!["n1".to_owned()])]);
    assert_eq!(index_rows(&store, &id), vec![("n1".to_owned(), 2, 0)]);
}

#[test]
fn a_write_beyond_the_plane_is_refused_and_a_received_item_is_kept() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    write(&store, &id, vec![note("n1", 0.0, 0.0, "Au centre")]);
    let before = store.get_page(&id).unwrap();
    // Le bord du post-it dépasse la borne : refusé, rien n'est écrit, pas même le tracé qui
    // l'accompagnait.
    let refused = store.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![stroke("s1", 0.0, 0.0), note("n1", 999_900.0, 0.0, "Au bord")],
            ..WhiteboardWrite::default()
        },
    );
    match refused {
        Err(CoreError::WhiteboardOutOfBounds(subject)) => assert_eq!(subject, format!("{id}/n1")),
        other => panic!("refus attendu : {other:?}"),
    }
    let after = store.get_page(&id).unwrap();
    assert_eq!((after.content, after.updated_at), (before.content, before.updated_at));
    // Juste dedans : accepté.
    write(&store, &id, vec![note("n1", 999_800.0, -1_000_000.0, "Au bord")]);
    // Un tracé, un connecteur (par le dernier point connu d'un bout).
    for item in [
        stroke("s2", -1_000_005.0, 0.0),
        json!({ "id": "k9", "type": "connector", "from": { "item": "n1", "point": { "x": 0, "y": 0 } },
                "to": { "item": "n1", "point": { "x": 0, "y": 1_000_001 } } }),
    ] {
        let refused = store.whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![item],
                ..WhiteboardWrite::default()
            },
        );
        assert!(matches!(refused, Err(CoreError::WhiteboardOutOfBounds(_))));
    }
    // Une page légère de l'interface ne pose pas non plus un cadre au-delà du plan.
    let light_with = |frame: Value| {
        let mut light = store.get_page_light(&id).unwrap().content;
        light["items"] = json!([frame]);
        store.update_page(
            &id,
            PagePatch {
                content: Some(light),
                ..PagePatch::default()
            },
        )
    };
    let frame = |x: f64, title: &str| json!({ "id": "c9", "type": "frame", "z": "a0", "x": x, "y": 0, "width": 2000, "height": 100, "title": title });
    match light_with(frame(999_000.0, "Dehors")) {
        Err(CoreError::WhiteboardOutOfBounds(subject)) => assert_eq!(subject, format!("{id}/c9")),
        other => panic!("refus attendu : {other:?}"),
    }
    light_with(frame(0.0, "Dedans")).unwrap();
    // Un cadre reçu au-delà (contenu entier) se renomme dans une page légère, sans bouger.
    let mut content = store.get_page(&id).unwrap().content;
    content["items"]
        .as_array_mut()
        .unwrap()
        .push(frame(2_000_000.0, "Reçu"));
    content["items"]
        .as_array_mut()
        .unwrap()
        .retain(|item| item["title"] != "Dedans");
    set(&store, &id, content);
    light_with(frame(2_000_000.0, "Reçu, renommé")).unwrap();
    assert!(matches!(
        light_with(frame(2_000_001.0, "Reçu, déplacé")),
        Err(CoreError::WhiteboardOutOfBounds(_))
    ));
    // Un objet reçu au-delà (version restaurée, archive, synchronisation) est gardé tel quel,
    // rangé dans la région du bord.
    let far = json!({ "id": "loin", "type": "note", "x": 3_000_000, "y": 0, "width": 200, "height": 200,
                      "hue": "yellow", "text": "Très loin", "z": "a5" });
    let mut content = store.get_page(&id).unwrap().content;
    content["items"].as_array_mut().unwrap().push(far.clone());
    set(&store, &id, content);
    assert_eq!(by_id(&store.get_page(&id).unwrap().content)["loin"], far);
    assert!(region_rows(&store, &id).contains(&(488, 0, 1, vec!["loin".to_owned()])));
    // Changer sa teinte sans le déplacer : accepté, il n'est pas ramené dans le plan.
    let mut tinted = far.clone();
    tinted["hue"] = json!("blue");
    write(&store, &id, vec![tinted.clone()]);
    assert_eq!(by_id(&store.get_page(&id).unwrap().content)["loin"], tinted);
    // Le déplacer encore au-delà : refusé.
    let mut moved = tinted;
    moved["x"] = json!(3_000_100);
    let refused = store.whiteboard_write(
        &id,
        WhiteboardWrite {
            items: vec![moved],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::WhiteboardOutOfBounds(_))));
}

#[test]
fn unknown_items_and_fields_survive_every_path() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let unknown = by_id(&sample())["x1"].clone();
    // Une écriture par objets dans sa région ne le touche pas.
    write(&store, &id, vec![stroke("s9", 4200.0, 50.0)]);
    let read = store.get_page(&id).unwrap().content;
    assert_eq!(by_id(&read)["x1"], unknown);
    assert_eq!(read["futur"], json!({ "gardé": true }));
    // Un champ inconnu d'un objet connu est réécrit tel que l'appelant le donne.
    let mut tagged = note("n1", 0.0, 0.0, "Idée lumineuse");
    tagged["plus tard"] = json!([1, 2, 3]);
    write(&store, &id, vec![tagged.clone()]);
    tagged["z"] = json!("a3");
    assert_eq!(by_id(&store.get_page(&id).unwrap().content)["n1"], tagged);
    // Une version, puis la corbeille : toujours là.
    let version = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
    let kept = store.get_version(&version.id).unwrap().page.content;
    assert_eq!(by_id(&kept)["x1"], unknown);
    assert_eq!(kept["futur"], json!({ "gardé": true }));
    store.trash_page(&id).unwrap();
    store.trash_restore(&id, None).unwrap();
    let back = store.get_page(&id).unwrap().content;
    assert_eq!(by_id(&back)["x1"], unknown);
    assert_eq!(by_id(&back)["n1"], tagged);
}

#[test]
fn the_second_of_a_duplicate_gets_a_new_id_at_its_next_write() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    // Après une fusion : le même tracé dans deux régions (déplacé ici, retouché ailleurs). Chaque
    // région a son état Yjs : les deux s'y rangent sous le même identifiant.
    let mut here = stroke("s1", 120.0, 80.0);
    here["z"] = json!("a0");
    let mut there = stroke("s1", 5000.0, 80.0);
    there["z"] = json!("a0");
    set(
        &store,
        &id,
        json!({ "schema": 1, "items": [here.clone(), there.clone()] }),
    );
    assert_eq!(
        index_rows(&store, &id),
        vec![("s1".to_owned(), 0, 0), ("s1".to_owned(), 2, 0)]
    );
    // Lu : les deux sont là, rien de perdu.
    assert_eq!(store.get_page(&id).unwrap().content["items"], json!([here, there]));
    // À la prochaine écriture qui le nomme : le premier (la plus petite région) garde
    // l'identifiant et reçoit l'écriture, le second en reçoit un, dérivé de sa région.
    let mut tinted = here.clone();
    tinted["color"] = json!("red");
    let written = write(&store, &id, vec![tinted.clone()]);
    assert_eq!(
        written.renamed,
        vec![WhiteboardRenamed {
            from: "s1".into(),
            to: "s1~2,0~2".into(),
            region: key(2, 0)
        }]
    );
    there["id"] = json!("s1~2,0~2");
    assert_eq!(store.get_page(&id).unwrap().content["items"], json!([tinted, there]));
    assert_eq!(
        index_rows(&store, &id),
        vec![("s1".to_owned(), 0, 0), ("s1~2,0~2".to_owned(), 2, 0)]
    );
}

/// Tout ce qui n'est pas un tracé partage un seul état Yjs, celui de l'enveloppe, qui range les
/// objets par identifiant : le second d'un doublon y disparaîtrait. Il est renommé dès que le
/// contenu est rangé, où que soient les deux objets.
#[test]
fn an_object_id_serves_once_on_the_whole_board_and_a_stroke_id_once_per_region() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    let content = json!({ "schema": 1, "items": [
        note("n1", 0.0, 0.0, "Ici"),
        note("n1", 5000.0, 0.0, "Là-bas"),
        note("n1", 50.0, 0.0, "Tout près"),
        // Un tracé du même identifiant qu'un post-it de sa région : la région non plus ne range
        // pas deux objets sous un identifiant.
        stroke("n1", 120.0, 80.0),
        // Deux tracés dans deux régions : gardés, c'est ce qu'une fusion peut laisser.
        stroke("s1", 120.0, 80.0),
        stroke("s1", 5000.0, 80.0),
        // Un cadre du même identifiant qu'un post-it : même état, renommé.
        { "id": "n1", "type": "frame", "x": 0, "y": 0, "width": 10, "height": 10, "title": "Cadre", "hue": null },
    ] });
    set(&store, &id, content);
    assert_eq!(
        ids(&store.get_page(&id).unwrap().content["items"]),
        ["n1", "n1~0,0~3", "n1~0,0~4", "n1~2,0~2", "n1~5", "s1", "s1"]
    );
    assert_eq!(
        index_rows(&store, &id),
        vec![
            ("n1".to_owned(), 0, 0),
            ("n1~0,0~3".to_owned(), 0, 0),
            ("n1~0,0~4".to_owned(), 0, 0),
            ("n1~2,0~2".to_owned(), 2, 0),
            ("s1".to_owned(), 0, 0),
            ("s1".to_owned(), 2, 0),
        ]
    );
    // Les textes se cherchent, chacun sous son identifiant.
    assert_eq!(found(&store, "ici"), ["w:n1"]);
    assert_eq!(found(&store, "bas"), ["w:n1~2,0~2"]);
    assert_eq!(found(&store, "près"), ["w:n1~0,0~3"]);
    assert_eq!(found(&store, "cadre"), ["w:n1~5"]);
    // Rangé une seconde fois, le contenu lu ne change plus.
    let read = store.get_page(&id).unwrap().content;
    set(&store, &id, read.clone());
    assert_eq!(store.get_page(&id).unwrap().content, read);
}

// ---------------------------------------------------------------------------------------------
// Corbeille, versions, recherche

#[test]
fn trash_then_restore_gives_back_the_same_board() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    write(&store, &id, vec![stroke("s2", 9000.0, 9000.0)]);
    let before = store.get_page(&id).unwrap();
    let (rows, index) = (region_rows(&store, &id), index_rows(&store, &id));
    let light = store.get_page_light(&id).unwrap().content;
    store.trash_page(&id).unwrap();
    assert!(region_rows(&store, &id).is_empty() && index_rows(&store, &id).is_empty());
    assert!(found(&store, "lumineuse").is_empty());
    store.trash_restore(&id, None).unwrap();
    let after = store.get_page(&id).unwrap();
    assert_eq!(after.content, before.content);
    assert_eq!(
        (after.kind, after.schema, after.title),
        (before.kind, before.schema, before.title)
    );
    assert_eq!((region_rows(&store, &id), index_rows(&store, &id)), (rows, index));
    assert_eq!(store.get_page_light(&id).unwrap().content, light);
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
    // Et l'écriture par objets retrouve ses régions.
    let (_, read) = store
        .whiteboard_write_counted(
            &id,
            WhiteboardWrite {
                removed: vec!["s2".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(read, 1);
}

fn chunks(store: &SqliteStore, page_id: &str) -> usize {
    store
        .conn
        .query_row(
            "SELECT count(*) FROM version_chunks WHERE page_id = ?1",
            [page_id],
            |r| r.get::<_, i64>(0),
        )
        .unwrap() as usize
}

/// Archive `.notylus` : le tableau en sort entier et y revient rangé par régions, à l'identique.
#[test]
fn an_archive_round_trip_gives_back_the_same_board() {
    let source = SqliteStore::open_in_memory().unwrap();
    let id = board(&source);
    set(&source, &id, sample());
    write(&source, &id, vec![stroke("s2", 9000.0, 9000.0)]);
    let page = source.get_page(&id).unwrap();
    let files = tempfile::tempdir().unwrap();
    let mut archive = std::io::Cursor::new(Vec::new());
    crate::archive::export(&source, &[], files.path(), "Inkoi test", &mut archive).unwrap();
    // L'archive porte le contenu entier, pas la page allégée.
    let target = SqliteStore::open_in_memory().unwrap();
    let target_files = tempfile::tempdir().unwrap();
    archive.set_position(0);
    let report = crate::archive::import(&target, target_files.path(), &|_| true, "Importé", None, archive).unwrap();
    assert_eq!((report.pages, report.skipped), (1, 0));
    let imported = target.get_page(&id).unwrap();
    assert_eq!(imported.kind, PageKind::Whiteboard);
    assert_eq!(imported.schema, 1);
    assert_eq!(
        imported.content, page.content,
        "contenu identique, objets inconnus compris"
    );
    assert_eq!(imported.title, page.title);
    assert_eq!(imported.created_at, page.created_at);
    // Rangé par régions, comme à la source : mêmes lignes, même index, même recherche.
    assert_eq!(region_rows(&target, &id), region_rows(&source, &id));
    assert_eq!(index_rows(&target, &id), index_rows(&source, &id));
    assert_eq!(stored_content(&target, &id), stored_content(&source, &id));
    assert_eq!(found(&target, "lumineuse"), found(&source, "lumineuse"));
    // Une seconde archive, depuis la cible, est la même page.
    let mut again = std::io::Cursor::new(Vec::new());
    crate::archive::export(&target, &[], target_files.path(), "Inkoi test", &mut again).unwrap();
    let back = SqliteStore::open_in_memory().unwrap();
    again.set_position(0);
    crate::archive::import(&back, files.path(), &|_| true, "Importé", None, again).unwrap();
    assert_eq!(back.get_page(&id).unwrap().content, page.content);
}

#[test]
fn a_version_stores_one_chunk_per_region() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let first_content = store.get_page(&id).unwrap().content;
    let first = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
    // L'enveloppe et quatre régions.
    assert_eq!((first.parts, chunks(&store, &id)), (4, 5));
    // La liste des versions compte les mêmes morceaux, lus dans le manifeste sans le décoder.
    assert_eq!(store.list_versions(&id).unwrap()[0].parts, 4);
    assert_eq!(store.get_version(&first.id).unwrap().page.content, first_content);
    // Un tracé de plus : une seule région de plus est gardée.
    write(&store, &id, vec![stroke("s2", 5100.0, -2900.0)]);
    let second_content = store.get_page(&id).unwrap().content;
    let second = store.create_version(&id, VersionOrigin::Manual, None).unwrap();
    assert_eq!((second.parts, chunks(&store, &id)), (4, 6));
    assert_eq!(store.get_version(&second.id).unwrap().page.content, second_content);
    assert_eq!(store.get_version(&first.id).unwrap().page.content, first_content);
    // Restaurer la première : le tableau revient, région par région.
    let restored = store.restore_version(&first.id).unwrap();
    assert_eq!(restored.content, first_content);
    assert_eq!(store.get_page(&id).unwrap().content, first_content);
    assert_eq!(region_rows(&store, &id).len(), 4);
    assert!(!index_rows(&store, &id).iter().any(|(item, ..)| item == "s2"));
    // Un tableau sans région (un cadre seul) est gardé entier.
    let bare = board(&store);
    set(&store, &bare, json!({ "schema": 1, "items": [frame("c1", "Seul")] }));
    assert_eq!(
        store.create_version(&bare, VersionOrigin::Manual, None).unwrap().parts,
        0
    );
}

/// Une écriture par objets garde d'abord l'état d'avant, comme `update_page` (V1.2).
#[test]
fn a_write_keeps_an_automatic_version_of_the_board_before_it() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let before = store.get_page(&id).unwrap().content;
    store.set_auto_versions(true);
    write(&store, &id, vec![stroke("s2", 0.0, 0.0)]);
    let versions = store.list_versions(&id).unwrap();
    assert_eq!(versions.len(), 1);
    assert_eq!(versions[0].origin, VersionOrigin::Auto);
    assert_eq!(store.get_version(&versions[0].id).unwrap().page.content, before);
    // Pas une par tracé : la suivante attend dix minutes.
    write(&store, &id, vec![stroke("s3", 10.0, 0.0)]);
    assert_eq!(store.list_versions(&id).unwrap().len(), 1);
}

#[test]
fn a_named_version_of_a_board_travels_as_format_2_and_the_others_as_format_1() {
    let (a, b) = (
        SqliteStore::open_in_memory().unwrap(),
        SqliteStore::open_in_memory().unwrap(),
    );
    let id = board(&a);
    set(&a, &id, sample());
    b.import_page(&a.get_page(&id).unwrap()).unwrap();
    let named = a
        .create_version(&id, VersionOrigin::Manual, Some("Avant l'atelier"))
        .unwrap();
    let record = a.version_record(&named.id).unwrap();
    // Le découpage par régions est inconnu d'une version d'avant : au format 2, elle le laisse
    // de côté comme « plus récent » au lieu de le compter illisible à chaque passage.
    assert_eq!(record.format, 2);
    assert_eq!(crate::versions::VERSION_RECORD_FORMAT, 2);
    assert!(b.import_version_record(&record).unwrap());
    assert_eq!(
        b.get_version(&named.id).unwrap().page.content,
        a.get_page(&id).unwrap().content
    );
    // Un document garde le format 1, que les versions d'avant lisent.
    let document = a
        .create_page(NewPage {
            parent_id: None,
            title: "Note".into(),
            icon: None,
            kind: PageKind::Document,
        })
        .unwrap()
        .id;
    set(
        &a,
        &document,
        json!({ "type": "doc", "content": [{ "type": "paragraph" }, { "type": "paragraph" }] }),
    );
    let named = a
        .create_version(&document, VersionOrigin::Manual, Some("Relu"))
        .unwrap();
    assert_eq!(a.version_record(&named.id).unwrap().format, 1);
    // Un tableau sans région (gardé entier) aussi.
    let bare = board(&a);
    set(&a, &bare, json!({ "schema": 1, "items": [frame("c1", "Seul")] }));
    let named = a.create_version(&bare, VersionOrigin::Manual, Some("Vide")).unwrap();
    assert_eq!(a.version_record(&named.id).unwrap().format, 1);
}

#[test]
fn the_search_finds_the_texts_of_a_board_never_its_ink() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    // Post-it, forme, texte, titre du cadre, étiquette du connecteur.
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
    assert_eq!(found(&store, "étape"), ["w:f1"]);
    assert_eq!(found(&store, "libre"), ["w:t1"]);
    assert_eq!(found(&store, "lundi"), ["w:c1"]);
    assert_eq!(found(&store, "mène"), ["w:k1"]);
    // Ni l'encre, ni un objet inconnu, ni les noms des champs.
    for absent in ["pen", "currentColor", "hologramme", "yellow", "rounded", "inter"] {
        assert!(found(&store, absent).is_empty(), "{absent}");
    }
    let indexed = |store: &SqliteStore| -> i64 {
        store
            .conn
            .query_row(
                "SELECT count(*) FROM search_text WHERE page_id = ?1 AND block <> ''",
                [&id],
                |r| r.get(0),
            )
            .unwrap()
    };
    assert_eq!(indexed(&store), 6);
    // Une écriture par objets : le texte changé suit, celui d'un objet retiré part, un tracé
    // n'ajoute rien.
    store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![note("n1", 0.0, 0.0, "Idée éteinte"), stroke("s7", 0.0, 0.0)],
                removed: vec!["t1".into(), "k1".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert!(found(&store, "lumineuse").is_empty());
    assert_eq!(found(&store, "éteinte"), ["w:n1"]);
    assert!(found(&store, "libre").is_empty());
    assert!(found(&store, "mène").is_empty());
    assert_eq!(indexed(&store), 4);
    // Un cadre renommé par la même commande.
    write(&store, &id, vec![frame("c1", "Atelier du jeudi")]);
    assert_eq!(found(&store, "jeudi"), ["w:c1"]);
    assert!(found(&store, "lundi").is_empty());
    // Un texte vidé n'est plus cherché.
    write(&store, &id, vec![note("n2", 5000.0, -3000.0, "  ")]);
    assert!(found(&store, "loin").is_empty());
    assert_eq!(indexed(&store), 3);
}

// ---------------------------------------------------------------------------------------------
// Connecteurs : bouts disparus (ADR 0023 §3, lot W1.4)

fn lost(store: &SqliteStore, id: &str) -> Vec<String> {
    serde_json::from_value(store.get_page_light(id).unwrap().content[LOST_ENDS_KEY].clone()).unwrap()
}

fn ends(written: &WhiteboardWritten) -> Vec<(&str, bool)> {
    written
        .ends
        .iter()
        .map(|end| (end.item.as_str(), end.present))
        .collect()
}

fn link(id: &str, from: Value, to: Value) -> Value {
    json!({ "id": id, "type": "connector", "from": from, "to": to, "path": "curve", "arrow": "end",
            "dashed": false, "hue": null, "label": "" })
}

#[test]
fn the_light_page_names_the_ends_that_are_gone() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    // `k1` relie n1 (région 0, 0) à n2 (région 2, -2) : les deux sont là, rien n'a disparu, et
    // aucune des deux régions n'a été lue pour le savoir.
    assert_eq!(lost(&store, &id), Vec::<String>::new());
    // Un bout vers un cadre (enveloppe), vers un objet inconnu, vers un tracé, vers lui-même, vers
    // rien, et deux bouts vers le même objet absent : seul l'absent est nommé, une fois.
    let point = json!({ "x": 0, "y": 0 });
    write(
        &store,
        &id,
        vec![
            link(
                "k2",
                json!({ "item": "c1", "point": point }),
                json!({ "item": "x1", "point": point }),
            ),
            link(
                "k3",
                json!({ "item": "s1", "point": point }),
                json!({ "item": "k3", "point": point }),
            ),
            link("k4", json!({ "point": point }), json!({ "item": "", "point": point })),
            link(
                "k5",
                json!({ "item": "parti", "point": point }),
                json!({ "item": "parti", "point": point }),
            ),
            link("k6", json!({ "item": 7 }), json!("abîmé")),
        ],
    );
    assert_eq!(lost(&store, &id), ["parti"]);
    // Calculé à la lecture, jamais enregistré : ni en base, ni dans la forme d'échange.
    let raw: String = store
        .conn
        .query_row("SELECT content FROM pages WHERE id = ?1", [&id], |r| r.get(0))
        .unwrap();
    assert!(!raw.contains(LOST_ENDS_KEY), "{raw}");
    assert_eq!(store.get_page(&id).unwrap().content.get(LOST_ENDS_KEY), None);
    // Une page légère renvoyée par l'interface ne l'écrit pas non plus.
    let light = store.get_page_light(&id).unwrap().content;
    assert_eq!(light[LOST_ENDS_KEY], json!(["parti"]));
    set(&store, &id, light);
    let raw: String = store
        .conn
        .query_row("SELECT content FROM pages WHERE id = ?1", [&id], |r| r.get(0))
        .unwrap();
    assert!(!raw.contains(LOST_ENDS_KEY), "{raw}");
    // Les connecteurs abîmés sont gardés tels quels.
    assert_eq!(by_id(&store.get_page(&id).unwrap().content)["k6"]["to"], json!("abîmé"));
    // Dans un contenu entier, ce nom reste un champ inconnu comme un autre : gardé.
    let other = board(&store);
    set(
        &store,
        &other,
        json!({ "schema": 1, "lostEnds": "d'une autre version", "items": [] }),
    );
    assert_eq!(
        store.get_page(&other).unwrap().content["lostEnds"],
        "d'une autre version"
    );
}

#[test]
fn a_write_tells_which_ends_it_lost_and_which_came_back() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    set(&store, &id, sample());
    let n2 = by_id(&store.get_page(&id).unwrap().content)["n2"].clone();
    let remove = |item: &str| {
        store
            .whiteboard_write_counted(
                &id,
                WhiteboardWrite {
                    removed: vec![item.to_owned()],
                    ..WhiteboardWrite::default()
                },
            )
            .unwrap()
    };
    // Ni un tracé, ni un objet que rien ne relie, ni un cadre renommé ne demandent de recherche.
    assert_eq!(ends(&write(&store, &id, vec![stroke("s9", 10.0, 10.0)])), []);
    assert_eq!(ends(&write(&store, &id, vec![note("n9", 900.0, 900.0, "Seul")])), []);
    assert_eq!(ends(&write(&store, &id, vec![frame("c1", "Renommé")])), []);
    assert_eq!(ends(&remove("s9").0), []);
    // Un objet relié est supprimé : son bout a disparu, le connecteur reste, tel quel. Seule la
    // région de l'objet a été relue, pas celle de l'autre bout.
    let k1 = by_id(&store.get_page(&id).unwrap().content)["k1"].clone();
    let (written, read) = remove("n2");
    assert_eq!(ends(&written), [("n2", false)]);
    assert_eq!(read, 1);
    assert_eq!(by_id(&store.get_page(&id).unwrap().content)["k1"], k1);
    assert_eq!(lost(&store, &id), ["n2"]);
    assert_eq!(found(&store, "mène"), ["w:k1"], "son étiquette se cherche toujours");
    // « Annuler » : l'objet revient, le bout aussi.
    assert_eq!(ends(&write(&store, &id, vec![n2.clone()])), [("n2", true)]);
    assert_eq!(lost(&store, &id), Vec::<String>::new());
    // Les deux bouts supprimés ensemble, puis l'objet et le connecteur ensemble.
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                removed: vec!["n1".into(), "n2".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(ends(&written), [("n1", false), ("n2", false)]);
    assert_eq!(lost(&store, &id), ["n1", "n2"]);
    assert!(by_id(&store.get_page(&id).unwrap().content).contains_key("k1"));
    write(&store, &id, vec![n2]);
    let written = store
        .whiteboard_write(
            &id,
            WhiteboardWrite {
                removed: vec!["n2".into(), "k1".into()],
                ..WhiteboardWrite::default()
            },
        )
        .unwrap();
    assert_eq!(ends(&written), [], "plus aucun connecteur ne vise n2");
    assert_eq!(lost(&store, &id), Vec::<String>::new());
    // Un connecteur écrit : l'état de ses deux bouts, présents ou non ; son étiquette se cherche.
    let point = json!({ "x": 1, "y": 2 });
    let mut k7 = link(
        "k7",
        json!({ "item": "f1", "point": point }),
        json!({ "item": "ailleurs", "point": point }),
    );
    k7["label"] = json!("dépend de");
    assert_eq!(ends(&write(&store, &id, vec![k7])), [("ailleurs", false), ("f1", true)]);
    assert_eq!(found(&store, "dépend"), ["w:k7"]);
    // Un objet d'un autre type écrit sous l'identifiant visé : le bout est là.
    assert_eq!(
        ends(&write(&store, &id, vec![stroke("ailleurs", 0.0, 0.0)])),
        [("ailleurs", true)]
    );
}

// ---------------------------------------------------------------------------------------------
// Tableau gardé entier par une version qui ne connaissait pas ce type

fn backups(dir: &std::path::Path) -> Vec<String> {
    let Ok(entries) = std::fs::read_dir(dir.join("backups")) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .collect();
    names.sort();
    names
}

/// Le tableau tel qu'une version d'avant le reçoit et le garde (essai sur le code d'avant,
/// `crates/inkoi-sync/tests/fixtures/sonde_tableau_avant.rs`) : un type qu'elle ne connaît pas,
/// tout le contenu dans le JSON de la page, aucun texte cherché.
fn received_by_an_older_version(id: &str) -> Page {
    let now = Utc::now();
    Page {
        id: id.into(),
        parent_id: None,
        title: "Atelier".into(),
        icon: None,
        cover: None,
        kind: PageKind::Unknown("whiteboard".into()),
        content: sample(),
        schema: 1,
        position: 1.0,
        created_at: now,
        updated_at: now,
    }
}

fn raw(store: &SqliteStore, id: &str) -> (String, String, String, u16) {
    store
        .conn
        .query_row(
            "SELECT kind, content, updated_at, content_schema FROM pages WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap()
}

/// Base laissée par la version d'avant, sans ce que fait l'ouverture d'Inkoi à jour.
fn file_with_a_board_kept_whole(dir: &std::path::Path) -> std::path::PathBuf {
    let path = dir.join("notylus.db");
    let store = SqliteStore::open(&path).unwrap();
    store.import_page(&received_by_an_older_version("tableau")).unwrap();
    let (kind, content, ..) = raw(&store, "tableau");
    assert_eq!(kind, "whiteboard");
    assert_eq!(serde_json::from_str::<Value>(&content).unwrap(), sample());
    assert!(region_rows(&store, "tableau").is_empty());
    assert!(found(&store, "lumineuse").is_empty());
    path
}

#[test]
fn a_board_kept_whole_by_an_older_version_is_stored_by_regions_once_updated() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_board_kept_whole(dir.path());
    assert!(backups(dir.path()).is_empty());
    let before = raw(&SqliteStore::open_reader(&path).unwrap(), "tableau");

    // Inkoi mis à jour, même base.
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(region_rows(&store, "tableau").len(), 4);
    assert_eq!(ids(&stored_content(&store, "tableau")["items"]), ["c1", "k1"]);
    // Une sauvegarde a précédé le rangement : la base d'avant, tableau entier dans son JSON.
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].ends_with("-before-whiteboard-regions.db"), "{saved:?}");
    let copy = rusqlite::Connection::open(dir.path().join("backups").join(&saved[0])).unwrap();
    let (content, regions): (String, i64) = copy
        .query_row(
            "SELECT content, (SELECT count(*) FROM whiteboard_regions) FROM pages WHERE id = 'tableau'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!((content, regions), (before.1.clone(), 0));
    // Ce qu'on lit du tableau ne change pas, ni sa date, ni son schéma : rien à synchroniser.
    let after = raw(&store, "tableau");
    assert_eq!((&after.2, after.3), (&before.2, before.3));
    let page = store.get_page("tableau").unwrap();
    assert_eq!(page.kind, PageKind::Whiteboard);
    assert_eq!(by_id(&page.content), by_id(&sample()));
    // Ce qui lit la table voit le tableau : page légère, objets à la demande, texte cherché.
    let light = store.get_page_light("tableau").unwrap().content;
    assert_eq!(light["regions"].as_array().unwrap().len(), 4);
    assert_eq!(
        store.whiteboard_regions("tableau", &[key(2, -2)]).unwrap()[0]
            .items
            .len(),
        1
    );
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
    // Une seconde ouverture ne réécrit rien et ne sauvegarde rien.
    drop(store);
    assert_eq!(raw(&SqliteStore::open(&path).unwrap(), "tableau"), after);
    assert_eq!(backups(dir.path()), saved);
}

#[test]
fn without_a_backup_nothing_is_stored_and_the_board_still_reads_whole() {
    let dir = tempfile::TempDir::new().unwrap();
    let path = file_with_a_board_kept_whole(dir.path());
    // Le dossier des sauvegardes ne peut pas être créé : un fichier porte son nom.
    std::fs::write(dir.path().join("backups"), b"").unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert!(region_rows(&store, "tableau").is_empty(), "rien de rangé");
    // Le tableau se lit quand même, en entier, par les deux lectures.
    assert_eq!(by_id(&store.get_page("tableau").unwrap().content), by_id(&sample()));
    let light = store.get_page_light("tableau").unwrap().content;
    assert_eq!(light.get("regions"), None);
    assert_eq!(by_id(&light), by_id(&sample()));
    // Sans état d'enveloppe, il n'a pas été créé ici : il attend son journal (#653). L'écriture
    // est refusée, et son refus ne range rien.
    let refused = store.whiteboard_write(
        "tableau",
        WhiteboardWrite {
            items: vec![stroke("s2", 0.0, 0.0)],
            ..WhiteboardWrite::default()
        },
    );
    assert!(matches!(refused, Err(CoreError::AwaitingJournal(_))));
    assert!(region_rows(&store, "tableau").is_empty());
    // Le premier journal reçu (ici celui de la région du tracé, un tracé de plus) le range,
    // dans sa transaction.
    let s1 = sample()["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|item| item["id"] == "s1")
        .cloned()
        .unwrap();
    let state = crate::ywhiteboard::seed_region(&[s1, stroke("s2", 0.0, 0.0)], 7);
    assert!(store.apply_remote_doc("tableau@0,0", &state).unwrap());
    assert_eq!(region_rows(&store, "tableau").len(), 4);
    assert_eq!(
        store.get_page("tableau").unwrap().content["items"]
            .as_array()
            .unwrap()
            .len(),
        10
    );
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
}

#[test]
fn the_opening_only_stores_boards_that_still_hold_their_items() {
    let store = SqliteStore::open_in_memory().unwrap();
    // Un tableau rangé, un tableau neuf, un tableau d'un schéma plus récent gardé entier, un
    // contenu illisible : aucun n'est à ranger.
    let stored = board(&store);
    set(&store, &stored, sample());
    board(&store);
    store.import_page(&received_by_an_older_version("plus-récent")).unwrap();
    store
        .conn
        .execute("UPDATE pages SET content_schema = 2 WHERE id = 'plus-récent'", [])
        .unwrap();
    store.import_page(&received_by_an_older_version("abîmé")).unwrap();
    store
        .conn
        .execute("UPDATE pages SET content = '{\"items\": [' WHERE id = 'abîmé'", [])
        .unwrap();
    assert!(store.notebooks_to_settle().unwrap().whiteboards.is_empty());
    // Et le rangement, appelé quand même pour un tableau déjà rangé, ne vide pas ses régions.
    let rows = region_rows(&store, &stored);
    assert!(!rows.is_empty());
    store
        .transaction(|s| s.store_inline_whiteboards(std::slice::from_ref(&stored)))
        .unwrap();
    assert_eq!(region_rows(&store, &stored), rows);
    assert_eq!(by_id(&store.get_page(&stored).unwrap().content), by_id(&sample()));
    // Celui-ci l'est.
    store.import_page(&received_by_an_older_version("tableau")).unwrap();
    assert_eq!(store.notebooks_to_settle().unwrap().whiteboards, ["tableau"]);
    // Sauvegarde impossible (un fichier porte le nom du dossier) : refus, rien de rangé.
    let dir = tempfile::TempDir::new().unwrap();
    let blocked = dir.path().join("backups");
    std::fs::write(&blocked, b"").unwrap();
    assert!(store
        .settle_inline_whiteboards(&["tableau".to_owned()], RowsBackup::Into(&blocked))
        .is_err());
    assert!(region_rows(&store, "tableau").is_empty());
    // Une sauvegarde faite plus tôt à cette ouverture couvre le rangement.
    let settled = store
        .settle_inline_whiteboards(&["tableau".to_owned()], RowsBackup::before_settling(None, true))
        .unwrap();
    assert_eq!(settled, None);
    assert_eq!(region_rows(&store, "tableau").len(), 4);
    assert!(store.notebooks_to_settle().unwrap().whiteboards.is_empty());
    // Le tableau d'un schéma plus récent reste entier, en lecture seule.
    assert!(region_rows(&store, "plus-récent").is_empty());
    assert_eq!(by_id(&store.get_page("plus-récent").unwrap().content), by_id(&sample()));
}

/// Le tableau était rangé ; une version d'avant le reçoit à nouveau et le garde entier, sans
/// toucher à des tables qu'elle ne connaît pas. Son JSON fait foi : les régions d'avant ne sont
/// ni lues à côté de lui, ni gardées quand il est rangé.
#[test]
fn a_board_kept_whole_beside_older_regions_reads_and_stores_its_json_alone() {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    let old = json!({ "schema": 1, "items": [note("vieux", 9000.0, 9000.0, "Périmé"), stroke("s1", 120.0, 80.0)] });
    set(&store, &id, old);
    assert_eq!(region_rows(&store, &id).len(), 2);
    store
        .conn
        .execute(
            "UPDATE pages SET content = ?2 WHERE id = ?1",
            rusqlite::params![id, sample().to_string()],
        )
        .unwrap();
    // Lu : le JSON seul, par les deux lectures.
    assert_eq!(by_id(&store.get_page(&id).unwrap().content), by_id(&sample()));
    assert_eq!(by_id(&store.get_page_light(&id).unwrap().content), by_id(&sample()));
    // Rangé : ses quatre régions, rien de la région d'avant ni de son index.
    store
        .transaction(|s| s.store_inline_whiteboards(std::slice::from_ref(&id)))
        .unwrap();
    let rows = region_rows(&store, &id);
    assert_eq!(rows.len(), 4);
    assert!(!rows.iter().any(|(rx, ry, ..)| (*rx, *ry) == (4, 4)));
    assert!(!index_rows(&store, &id).iter().any(|(item, ..)| item == "vieux"));
    assert_eq!(by_id(&store.get_page(&id).unwrap().content), by_id(&sample()));
    assert!(found(&store, "Périmé").is_empty());
}

#[test]
fn a_board_trashed_whole_by_an_older_version_comes_back_stored() {
    let store = SqliteStore::open_in_memory().unwrap();
    store.import_page(&received_by_an_older_version("tableau")).unwrap();
    store.trash_page("tableau").unwrap();
    store.trash_restore("tableau", None).unwrap();
    assert_eq!(region_rows(&store, "tableau").len(), 4);
    assert_eq!(ids(&stored_content(&store, "tableau")["items"]), ["c1", "k1"]);
    assert_eq!(by_id(&store.get_page("tableau").unwrap().content), by_id(&sample()));
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
}

// ---------------------------------------------------------------------------------------------
// La migration, sur la base réelle de la v0.1

const V0_1: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/v0.1.db");

fn copy_of_v0_1() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("notylus.db");
    std::fs::copy(V0_1, &path).unwrap();
    (dir, path)
}

/// Tout ce que la base garde, table par table, lu sans passer par le cœur.
fn dump(path: &std::path::Path) -> std::collections::BTreeMap<String, Vec<String>> {
    let conn = rusqlite::Connection::open(path).unwrap();
    let tables: Vec<String> = conn
        .prepare(
            "SELECT name FROM sqlite_master
             WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name",
        )
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .map(|row| row.unwrap())
        .collect();
    let mut out = std::collections::BTreeMap::new();
    for table in tables {
        let columns: Vec<String> = conn
            .prepare(&format!("SELECT name FROM pragma_table_info('{table}')"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        let line = columns
            .iter()
            .map(|c| format!("quote(\"{c}\")"))
            .collect::<Vec<_>>()
            .join(" || '|' || ");
        let rows: Vec<String> = conn
            .prepare(&format!("SELECT {line} FROM \"{table}\" ORDER BY 1"))
            .unwrap()
            .query_map([], |r| r.get(0))
            .unwrap()
            .map(|row| row.unwrap())
            .collect();
        out.insert(table, rows);
    }
    out
}

fn user_version(path: &std::path::Path) -> i64 {
    rusqlite::Connection::open(path)
        .unwrap()
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .unwrap()
}

/// Migrations d'avant celle des tableaux blancs (n° 32).
const BEFORE_WHITEBOARDS: usize = 31;

/// La migration du lot : deux tables de plus, vides, et rien d'autre
/// ne change dans une base réelle de la v0.1. Elle est précédée d'une sauvegarde, qui est la base
/// d'avant. Le fichier de référence des essais n'est pas touché.
#[test]
fn the_migration_adds_two_empty_tables_to_a_real_v0_1_database_and_changes_nothing_else() {
    use crate::store::{MIGRATIONS, SCHEMA_VERSION};
    assert_eq!(MIGRATIONS[BEFORE_WHITEBOARDS], MIGRATION, "migration n° 32");
    let reference = std::fs::read(V0_1).unwrap();
    let (dir, path) = copy_of_v0_1();
    // La base v0.1 telle que la laisse la version d'avant ce lot.
    let before_this_lot = BEFORE_WHITEBOARDS;
    drop(SqliteStore::open_with_migrations(&path, &MIGRATIONS[..before_this_lot]).unwrap());
    assert_eq!(user_version(&path), before_this_lot as i64);
    let before = dump(&path);
    assert!(!before.contains_key("whiteboard_regions") && !before.contains_key("whiteboard_items"));
    assert!(backups(dir.path()).is_empty());

    // Inkoi mis à jour.
    let store = SqliteStore::open(&path).unwrap();
    assert_eq!(store.schema_version().unwrap(), SCHEMA_VERSION);
    drop(store);
    let mut after = dump(&path);
    assert_eq!(after.remove("whiteboard_regions"), Some(Vec::new()));
    assert_eq!(after.remove("whiteboard_items"), Some(Vec::new()));
    assert_eq!(after, before, "aucune autre table, aucune autre ligne ne change");
    // Une sauvegarde a précédé la migration : c'est la base d'avant, et la seule copie faite
    // (aucun tableau à ranger).
    let saved = backups(dir.path());
    assert_eq!(saved.len(), 1, "{saved:?}");
    assert!(saved[0].ends_with(&format!("-v{before_this_lot}.db")), "{saved:?}");
    let copy = dir.path().join("backups").join(&saved[0]);
    assert_eq!(user_version(&copy), before_this_lot as i64);
    assert_eq!(dump(&copy), before);
    // Rouvrir ne migre plus, ne sauvegarde plus, n'écrit plus.
    drop(SqliteStore::open(&path).unwrap());
    assert_eq!(backups(dir.path()), saved);
    let mut again = dump(&path);
    again.remove("whiteboard_regions");
    again.remove("whiteboard_items");
    assert_eq!(again, before);
    assert_eq!(
        std::fs::read(V0_1).unwrap(),
        reference,
        "la base de référence reste inchangée"
    );

    // Et la base migrée sait tenir un tableau, à côté des pages de la v0.1.
    let store = SqliteStore::open(&path).unwrap();
    let pages_before = store.list_pages().unwrap().len();
    let id = board(&store);
    set(&store, &id, sample());
    write(&store, &id, vec![stroke("s2", 0.0, 0.0)]);
    assert_eq!(region_rows(&store, &id).len(), 4);
    assert_eq!(found(&store, "lumineuse"), ["w:n1"]);
    store.trash_page(&id).unwrap();
    store.trash_restore(&id, None).unwrap();
    assert_eq!(
        store.get_page(&id).unwrap().content["items"].as_array().unwrap().len(),
        10
    );
    assert_eq!(store.list_pages().unwrap().len(), pages_before + 1);
}

/// La migration se fait en transaction : si elle échoue en cours de route, la base reste à la
/// version d'avant, sans la table déjà créée.
#[test]
fn a_migration_that_fails_halfway_leaves_the_v0_1_database_as_it_was() {
    use crate::store::MIGRATIONS;
    let (dir, path) = copy_of_v0_1();
    let before_this_lot = BEFORE_WHITEBOARDS;
    drop(SqliteStore::open_with_migrations(&path, &MIGRATIONS[..before_this_lot]).unwrap());
    // Un obstacle à la seconde table : la première est créée, puis tout est annulé.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("CREATE TABLE whiteboard_items (obstacle TEXT);")
        .unwrap();
    let before = dump(&path);
    assert!(SqliteStore::open(&path).is_err());
    assert_eq!(user_version(&path), before_this_lot as i64);
    assert_eq!(dump(&path), before);
    assert!(!before.contains_key("whiteboard_regions"));
    // La sauvegarde, elle, a bien été faite avant d'essayer.
    assert_eq!(backups(dir.path()).len(), 1);
    // L'obstacle levé, l'ouverture suivante migre.
    rusqlite::Connection::open(&path)
        .unwrap()
        .execute_batch("DROP TABLE whiteboard_items;")
        .unwrap();
    let store = SqliteStore::open(&path).unwrap();
    assert!(region_rows(&store, "aucun").is_empty());
}

/// Des champs reçus démesurés : `x` et `width` sont des nombres, leur somme n'en est plus un. La
/// boîte ne compte pas (rien d'infini dans les bornes d'une région, que JSON écrirait `null`),
/// et l'interface ne peut pas écrire un tel objet.
#[test]
fn a_box_that_is_not_finite_is_no_box_and_cannot_be_written() {
    let huge = json!({ "id": "n1", "type": "note", "x": 1e308, "y": 0, "width": 1e308, "height": 10 });
    let placed = super::place(&huge);
    assert_eq!((placed.region, placed.bounds), (Some(key(0, 0)), None));
    assert!(super::outside_plane(&huge));
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    // Reçu d'ailleurs : gardé, rangé, sans bornes.
    set(
        &store,
        &id,
        json!({ "schema": 1, "items": [huge.clone(), stroke("s1", 10.0, 10.0)] }),
    );
    let light = store.get_page_light(&id).unwrap().content;
    let summary = &light["regions"][0];
    assert_eq!(summary["count"], 2);
    assert_eq!(
        summary["bounds"],
        json!({ "minX": 8.0, "minY": 8.0, "maxX": 22.0, "maxY": 22.0 })
    );
    // Écrit par l'interface : refusé s'il bouge, accepté s'il ne change que de teinte.
    let mut moved = huge.clone();
    moved["y"] = json!(5);
    assert!(matches!(
        store.whiteboard_write(
            &id,
            WhiteboardWrite {
                items: vec![moved],
                ..Default::default()
            }
        ),
        Err(CoreError::WhiteboardOutOfBounds(_))
    ));
    let mut tinted = huge;
    tinted["hue"] = json!("pink");
    write(&store, &id, vec![tinted]);
}

// ---------------------------------------------------------------------------------------------
// Règles partagées avec le moteur de démonstration

/// Cas de rangement et d'empilement, avec ce que le cœur en fait
/// (`tests/fixtures/whiteboard_rules.json`) : le moteur de démonstration
/// (`src/lib/backend/demoWhiteboard.ts`) imite ces deux règles, et son essai lit le même fichier.
/// Une règle qui change ici change le fichier (`INKOI_BLESS=1`), et l'essai TypeScript échoue
/// tant que l'imitation ne suit pas.
fn shared_rules() -> Value {
    let rotated = |mut item: Value, angle: f64| {
        item["rotate"] = json!(angle);
        item
    };
    let items = vec![
        stroke("s", 120.0, 80.0),
        stroke("s-bord", 2047.0, -2049.0),
        json!({ "id": "s-vide", "type": "stroke", "size": 4, "points": [] }),
        json!({ "id": "s-épais", "type": "stroke", "size": 40, "points": [{ "x": -1, "y": -1 }, { "x": 1, "y": "?" }] }),
        note("n", 0.0, 0.0, "Idée"),
        note("n-neg", -2048.0, -0.5, "À cheval"),
        rotated(note("n-tourné", 1900.0, 1900.0, "Tourné"), 45.0),
        rotated(note("n-quart", 100.0, 100.0, "Quart"), -90.0),
        json!({ "id": "f", "type": "shape", "shape": "rounded", "x": 4000, "y": 10, "width": 160, "height": 90, "rotate": 30 }),
        json!({ "id": "f-sans-boîte", "type": "shape", "x": 4000, "y": 10 }),
        json!({ "id": "i", "type": "image", "ref": "a.jpg", "x": 640, "y": 120, "width": 400, "ratio": 0.75, "rotate": 0 }),
        json!({ "id": "i-tournée", "type": "image", "ref": "a.jpg", "x": -640, "y": 2048, "width": 400, "ratio": 2, "rotate": 10 }),
        json!({ "id": "i-sans-ratio", "type": "image", "ref": "a.jpg", "x": 640, "y": 120, "width": 400 }),
        json!({ "id": "i-avec-boîte", "type": "image", "ref": "a.jpg", "x": 640, "y": 120, "width": 400, "height": 10 }),
        json!({ "id": "d", "type": "decoration", "decor": "washi", "motif": "dots", "tone": "ok", "x": 1920, "y": -20,
                "width": 260, "height": 52, "rotate": -4 }),
        json!({ "id": "d-sans-boîte", "type": "decoration", "decor": "sticker", "motif": "star", "x": 10, "y": 10 }),
        json!({ "id": "i-décor", "type": "image", "ref": "a.png", "decor": true, "x": 100, "y": 100, "width": 220,
                "ratio": 1.5, "rotate": 90 }),
        json!({ "id": "t", "type": "text", "x": 2040, "y": 260, "width": 420, "text": "Titre", "fontSize": 24 }),
        json!({ "id": "t-défaut", "type": "text", "x": -1, "y": -1, "text": "Sans taille" }),
        json!({ "id": "t-sans-coin", "type": "text", "text": "Nulle part" }),
        frame("c", "Atelier"),
        json!({ "id": "c-loin", "type": "frame", "x": 999_990, "y": 0, "width": 20, "height": 20 }),
        connector("k", "n", "f", "mène à"),
        json!({ "id": "k-loin", "type": "connector", "from": { "item": "n", "point": { "x": 0, "y": -1_000_001 } },
                "to": { "item": "f", "point": { "x": 0, "y": 0 } } }),
        json!({ "id": "x", "type": "hologramme", "x": 4100, "y": 10, "width": 10, "height": 10 }),
        json!({ "id": "x-sans-boîte", "type": "hologramme", "intensité": 3 }),
        json!({ "id": "sans-type", "x": -5000, "y": 5000, "width": 2, "height": 2 }),
        note("bord", 999_800.0, 999_800.0, "Au bord"),
        note("dehors", 999_900.0, 0.0, "Dépasse"),
        note("très-dehors", 5_000_000.0, -5_000_000.0, "Très loin"),
        json!({ "id": "infini", "type": "note", "x": 1e308, "y": 0, "width": 1e308, "height": 10 }),
        json!("pas un objet"),
    ];
    let place: Vec<Value> = items
        .into_iter()
        .map(|item| {
            let placed = super::place(&item);
            json!({ "item": item, "region": placed.region, "bounds": placed.bounds,
                    "outsidePlane": super::outside_plane(&item) })
        })
        .collect();
    let pairs: [(Option<&str>, Option<&str>); 22] = [
        (None, None),
        (Some("a0"), None),
        (Some("az"), None),
        (Some("bzz"), None),
        (Some("Zz"), None),
        (Some("zzzzzzzzzzzzzzzzzzzzzzzzzzz"), None),
        (Some("a0V"), None),
        (None, Some("a0")),
        (None, Some("Zz")),
        (None, Some("b00")),
        (None, Some("a0V")),
        (None, Some("A00000000000000000000000000V")),
        (Some("a0"), Some("a1")),
        (Some("a0"), Some("a0V")),
        (Some("a0V"), Some("a1")),
        (Some("Zz"), Some("a0")),
        (Some("az"), Some("b00")),
        (Some("a0"), Some("c000")),
        (Some("Xzzz"), Some("a5V")),
        (Some("a1"), Some("a0")),
        (Some("pas une clé"), Some("a0")),
        (Some("a0"), Some("a0")),
    ];
    let between: Vec<Value> = pairs
        .into_iter()
        .map(|(below, above)| json!({ "below": below, "above": above, "key": zkey::between(below, above) }))
        .collect();
    let valid: Vec<Value> = [
        "",
        "0",
        "a",
        "b0",
        "a00",
        "a0-",
        "é1",
        "A00000000000000000000000000",
        "a0",
        "a0V",
        "Zz",
        "b00",
        "a01",
    ]
    .into_iter()
    .map(|key| json!({ "key": key, "valid": zkey::is_valid(key) }))
    .collect();
    json!({ "regionSize": REGION_SIZE, "planeLimit": PLANE_LIMIT, "place": place, "between": between, "valid": valid,
            "ends": shared_ends() })
}

/// Bouts de connecteur disparus (lot W1.4) : un tableau, une suite d'écritures, et pour chacune
/// ce que le cœur répond (`ends`) puis ce que dit la page légère (`lostEnds`). Le moteur de
/// démonstration rejoue la même suite.
fn shared_ends() -> Value {
    let store = SqliteStore::open_in_memory().unwrap();
    let id = board(&store);
    let z = |mut item: Value, z: &str| {
        item["z"] = json!(z);
        item
    };
    let point = json!({ "x": 0, "y": 0 });
    let content = json!({ "schema": 1, "items": [
        z(frame("c", "Atelier"), "a0"),
        z(note("n1", 0.0, 0.0, "Ici"), "a1"),
        z(note("n2", 5000.0, -3000.0, "Plus loin"), "a2"),
        z(connector("k1", "n1", "n2", "mène à"), "a3"),
        z(link("k2", json!({ "item": "c", "point": point }), json!({ "item": "parti", "point": point })), "a4"),
        z(stroke("s1", 120.0, 80.0), "a5"),
    ] });
    set(&store, &id, content.clone());
    let first = lost(&store, &id);
    let n2 = by_id(&store.get_page(&id).unwrap().content)["n2"].clone();
    let removing = |ids: &[&str]| WhiteboardWrite {
        removed: ids.iter().map(|id| (*id).to_owned()).collect(),
        ..WhiteboardWrite::default()
    };
    let writing = |items: Vec<Value>| WhiteboardWrite {
        items,
        ..WhiteboardWrite::default()
    };
    let writes = vec![
        writing(vec![stroke("s2", 10.0, 10.0)]),
        removing(&["n2"]),
        writing(vec![n2]),
        writing(vec![link(
            "k3",
            json!({ "item": "n1", "point": point }),
            json!({ "item": "ailleurs", "point": point }),
        )]),
        removing(&["n1", "k1"]),
        writing(vec![note("parti", 300.0, 300.0, "Revenu")]),
        removing(&["s1", "inconnu"]),
    ];
    let steps: Vec<Value> = writes
        .into_iter()
        .map(|write| {
            let written = store.whiteboard_write(&id, write.clone()).unwrap();
            json!({ "write": write, "ends": written.ends, "lost": lost(&store, &id) })
        })
        .collect();
    json!({ "content": content, "lost": first, "steps": steps })
}

#[test]
fn the_rules_shared_with_the_demo_engine_are_up_to_date() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/whiteboard_rules.json");
    let expected = format!("{}\n", serde_json::to_string_pretty(&shared_rules()).unwrap());
    if std::env::var_os("INKOI_BLESS").is_some() {
        std::fs::write(&path, &expected).unwrap();
    }
    let found = std::fs::read_to_string(&path).unwrap_or_default();
    assert!(
        found == expected,
        "règles du tableau blanc changées : relancer cet essai avec INKOI_BLESS=1, puis aligner \
         src/lib/backend/demoWhiteboard.ts"
    );
}
