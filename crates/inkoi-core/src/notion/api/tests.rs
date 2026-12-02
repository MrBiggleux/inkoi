//! Blocs écrits comme l'API Notion les renvoie (version `2026-03-11`), données fictives.

use serde_json::json;

use super::*;
use crate::notion::blocks::FileBlock;

fn rt(text: &str) -> Value {
    json!([{ "type": "text", "text": { "content": text, "link": null }, "plain_text": text, "href": null,
             "annotations": { "bold": false, "italic": false, "strikethrough": false, "underline": false, "code": false, "color": "default" } }])
}

fn block(kind: &str, data: Value) -> Value {
    let mut block = json!({ "object": "block", "id": "b", "type": kind, "has_children": false });
    block[kind] = data;
    block
}

fn assets() -> KnownAssets {
    let mut assets = KnownAssets::default();
    assets.pages.insert(
        "11111111-1111-1111-1111-111111111111".into(),
        PageRef {
            id: "11111111-1111-1111-1111-111111111111".into(),
            title: "Sous-page".into(),
            database: false,
            row: None,
        },
    );
    assets.pages.insert(
        "33333333-3333-3333-3333-333333333333".into(),
        PageRef {
            id: "33333333-3333-3333-3333-333333333333".into(),
            title: "Tâches".into(),
            database: true,
            row: None,
        },
    );
    assets.files.insert(
        "https://prod-files-secure.s3.us-west-2.amazonaws.com/x/schema.png?X-Amz=1".into(),
        FileBlock::Image {
            src: "data:image/png;base64,AA==".into(),
        },
    );
    assets
}

fn types(blocks: &[Value]) -> Vec<&str> {
    blocks.iter().map(|b| b["type"].as_str().unwrap()).collect()
}

#[test]
fn blocs_courants() {
    let mut a = assets();
    let mut child_page = block("child_page", json!({ "title": "Sous-page" }));
    child_page["id"] = "11111111-1111-1111-1111-111111111111".into();
    let mut child_db = block("child_database", json!({ "title": "Tâches" }));
    child_db["id"] = "33333333-3333-3333-3333-333333333333".into();
    let mut toggle = block("toggle", json!({ "rich_text": rt("Plus"), "color": "default" }));
    toggle["children"] = json!([block("paragraph", json!({ "rich_text": rt("Caché") }))]);
    let mut table = block(
        "table",
        json!({ "table_width": 2, "has_column_header": true, "has_row_header": false }),
    );
    table["children"] = json!([
        block("table_row", json!({ "cells": [rt("A"), rt("B")] })),
        block("table_row", json!({ "cells": [rt("1"), rt("2")] })),
    ]);
    let blocks = vec![
        block(
            "heading_1",
            json!({ "rich_text": rt("Titre"), "is_toggleable": false, "color": "default" }),
        ),
        block(
            "heading_4",
            json!({ "rich_text": rt("Petit titre"), "is_toggleable": false }),
        ),
        block("bulleted_list_item", json!({ "rich_text": rt("un") })),
        block("bulleted_list_item", json!({ "rich_text": rt("deux") })),
        block("to_do", json!({ "rich_text": rt("fait"), "checked": true })),
        block("numbered_list_item", json!({ "rich_text": rt("premier") })),
        toggle,
        block(
            "callout",
            json!({ "rich_text": rt("Note"), "icon": { "type": "emoji", "emoji": "⚠️" }, "color": "brown_background" }),
        ),
        block(
            "code",
            json!({ "rich_text": rt("fn main() {}"), "language": "rust", "caption": [] }),
        ),
        block("equation", json!({ "expression": "E = mc^2" })),
        block("divider", json!({})),
        block(
            "image",
            json!({ "type": "file", "caption": rt("Schéma"),
            "file": { "url": "https://prod-files-secure.s3.us-west-2.amazonaws.com/x/schema.png?X-Amz=1", "expiry_time": "2026-10-30T15:00:00.000Z" } }),
        ),
        block(
            "image",
            json!({ "type": "external", "caption": [], "external": { "url": "https://exemple.org/photo.jpg" } }),
        ),
        block("bookmark", json!({ "url": "https://exemple.org", "caption": [] })),
        table,
        child_page,
        child_db,
        block("breadcrumb", json!({})),
        block("meeting_notes", json!({ "title": rt("Réunion") })),
    ];
    let out = convert_blocks(&blocks, &mut a);
    assert_eq!(
        types(&out),
        [
            "heading",
            "heading",
            "bulletList",
            "taskList",
            "orderedList",
            "details",
            "callout",
            "codeBlock",
            "mathBlock",
            "horizontalRule",
            "image",
            "image",
            "linkPreview",
            "table",
            "pageLink",
            "databaseView"
        ]
    );
    assert_eq!(out[1]["attrs"]["level"], 4);
    assert_eq!(out[2]["content"].as_array().unwrap().len(), 2);
    assert_eq!(out[3]["content"][0]["attrs"]["checked"], true);
    assert_eq!(out[5]["content"][1]["content"][0]["content"][0]["text"], "Caché");
    assert_eq!(out[6]["attrs"], json!({ "emoji": "⚠️", "color": "orange" }));
    assert_eq!(out[7]["attrs"]["language"], "rust");
    assert_eq!(out[10]["attrs"]["src"], "data:image/png;base64,AA==");
    assert_eq!(out[10]["attrs"]["caption"], "Schéma");
    assert_eq!(out[11]["attrs"]["src"], "https://exemple.org/photo.jpg");
    assert_eq!(out[12]["attrs"]["url"], "https://exemple.org");
    assert_eq!(out[13]["content"][0]["content"][0]["type"], "tableHeader");
    assert_eq!(a.issues, vec![(IssueCode::UnsupportedBlock, "meeting_notes".into())]);
}

#[test]
fn icone_d_un_encadre() {
    let callout = |icon: Value| {
        let out = convert_blocks(
            &[block(
                "callout",
                json!({ "rich_text": rt("Note"), "icon": icon, "color": "default" }),
            )],
            &mut assets(),
        );
        out[0]["attrs"]["emoji"].as_str().unwrap().to_owned()
    };
    assert_eq!(callout(json!({ "type": "emoji", "emoji": "👇" })), "👇");
    // Image gardée : l'encadré la montre comme l'icône d'une page.
    let external = "https://exemple.org/icone.png";
    assert_eq!(
        callout(json!({ "type": "external", "external": { "url": external } })),
        external
    );
    let custom = "https://s3.us-west-2.amazonaws.com/public.notion-static.com/e.png";
    assert_eq!(
        callout(json!({ "type": "custom_emoji", "custom_emoji": { "url": custom } })),
        custom
    );
    // Hébergée par Notion, l'adresse expire : l'icône par défaut.
    let hosted = json!({ "type": "file", "file": { "url": "https://prod-files-secure.s3.us-west-2.amazonaws.com/i.png?X-Amz=1" } });
    assert_eq!(callout(hosted), "💡");
    assert_eq!(callout(Value::Null), "💡");
}

#[test]
fn texte_enrichi_et_mentions() {
    let mut a = assets();
    let rich = json!([
        { "type": "text", "text": { "content": "gras", "link": null }, "plain_text": "gras", "href": null,
          "annotations": { "bold": true, "italic": false, "strikethrough": false, "underline": false, "code": false, "color": "red" } },
        { "type": "text", "text": { "content": " lien", "link": { "url": "https://exemple.org" } }, "plain_text": " lien", "href": "https://exemple.org",
          "annotations": { "bold": false, "italic": false, "strikethrough": false, "underline": false, "code": false, "color": "default" } },
        { "type": "mention", "mention": { "type": "page", "page": { "id": "11111111-1111-1111-1111-111111111111" } }, "plain_text": "Sous-page", "href": "https://www.notion.so/11111111111111111111111111111111",
          "annotations": {} },
        { "type": "mention", "mention": { "type": "page", "page": { "id": "99999999-9999-9999-9999-999999999999" } }, "plain_text": "Non partagée", "href": "https://www.notion.so/99999999999999999999999999999999",
          "annotations": {} },
        { "type": "mention", "mention": { "type": "date", "date": { "start": "2026-10-30" } }, "plain_text": "30 octobre 2026", "href": null, "annotations": {} },
        { "type": "equation", "equation": { "expression": "a+b" }, "plain_text": "a+b", "href": null, "annotations": {} },
        { "type": "text", "text": { "content": "ligne 1\nligne 2", "link": null }, "plain_text": "ligne 1\nligne 2", "href": null, "annotations": {} }
    ]);
    let out = rich_text(&rich, &mut a);
    assert_eq!(
        out[0],
        json!({ "type": "text", "text": "gras", "marks": [{ "type": "bold" }, { "type": "textStyle", "attrs": { "color": "#cf5548" } }] })
    );
    assert_eq!(out[1]["marks"][0]["attrs"]["href"], "https://exemple.org");
    assert_eq!(out[2]["type"], "pageMention");
    assert_eq!(out[3]["text"], "Non partagée");
    assert_eq!(
        out[3]["marks"][0]["attrs"]["href"],
        "https://www.notion.so/99999999999999999999999999999999"
    );
    assert_eq!(out[4]["text"], "30 octobre 2026");
    assert_eq!(out[5]["type"], "mathInline");
    assert_eq!(out[7]["type"], "hardBreak");
}

/// Lot R1.5 (ADR 0021 §5) : un lien vers une ligne de base mène à la ligne. Mention, lien dans le
/// texte et bloc « lien vers une page » : une mention ou un bloc « page » avec `rowId`, jamais une
/// vue de toute la base.
#[test]
fn un_lien_vers_une_ligne_mene_a_la_ligne() {
    let mut a = assets();
    a.pages.insert(
        "55555555-5555-5555-5555-555555555555".into(),
        PageRef {
            id: "33333333-3333-3333-3333-333333333333".into(),
            title: "Préparer la démo".into(),
            database: false,
            row: Some("55555555-5555-5555-5555-555555555555".into()),
        },
    );
    let rich = json!([
        { "type": "mention", "mention": { "type": "page", "page": { "id": "55555555-5555-5555-5555-555555555555" } }, "plain_text": "Préparer la démo", "href": "https://www.notion.so/55555555555555555555555555555555", "annotations": {} },
        { "type": "text", "text": { "content": "là", "link": { "url": "/55555555555555555555555555555555" } }, "plain_text": "là", "href": "https://www.notion.so/55555555555555555555555555555555", "annotations": {} }
    ]);
    let wanted = json!({
        "pageId": "33333333-3333-3333-3333-333333333333",
        "rowId": "55555555-5555-5555-5555-555555555555",
        "title": "Préparer la démo"
    });
    let out = rich_text(&rich, &mut a);
    assert_eq!((&out[0]["type"], &out[0]["attrs"]), (&json!("pageMention"), &wanted));
    assert_eq!((&out[1]["type"], &out[1]["attrs"]), (&json!("pageMention"), &wanted));
    let blocks = convert_blocks(
        &[block(
            "link_to_page",
            json!({ "type": "page_id", "page_id": "55555555-5555-5555-5555-555555555555" }),
        )],
        &mut a,
    );
    assert_eq!(blocks, [json!({ "type": "pageLink", "attrs": wanted })]);
}

#[test]
fn base_de_l_api() {
    let schema = json!({
        "Nom": { "id": "title", "name": "Nom", "type": "title", "title": {} },
        "Statut": { "id": "s", "type": "status", "status": {
            "options": [{ "id": "o1", "name": "À faire", "color": "default" }, { "id": "o2", "name": "Fait", "color": "green" }],
            "groups": [{ "name": "To-do", "option_ids": ["o1"] }, { "name": "Complete", "option_ids": ["o2"] }] } },
        "Étiquettes": { "id": "t", "type": "multi_select", "multi_select": { "options": [{ "name": "doc", "color": "blue" }] } },
        "Échéance": { "id": "d", "type": "date", "date": {} },
        "Période": { "id": "p", "type": "date", "date": {} },
        "Prix": { "id": "n", "type": "number", "number": { "format": "euro" } },
        "Responsable": { "id": "u", "type": "people", "people": {} }
    });
    let row = json!({ "object": "page", "id": "r1", "created_time": "2026-10-01T08:00:00.000Z", "last_edited_time": "2026-10-02T08:00:00.000Z",
        "properties": {
            "Nom": { "type": "title", "title": rt("Écrire") },
            "Statut": { "type": "status", "status": { "name": "Fait" } },
            "Étiquettes": { "type": "multi_select", "multi_select": [{ "name": "doc" }] },
            "Échéance": { "type": "date", "date": { "start": "2026-11-04T09:30:00.000+01:00", "end": null } },
            "Période": { "type": "date", "date": { "start": "2026-11-01", "end": "2026-11-03" } },
            "Prix": { "type": "number", "number": 12.5 },
            "Responsable": { "type": "people", "people": [{ "name": "Ada" }] }
        } });
    let db = database_content(&schema, &[row], "2026-10-30T00:00:00Z");
    let props = db["properties"].as_array().unwrap();
    let kind = |name: &str| {
        props.iter().find(|p| p["name"] == name).unwrap()["type"]
            .as_str()
            .unwrap()
    };
    assert_eq!(props[0]["name"], "Nom");
    assert_eq!(kind("Statut"), "select");
    assert_eq!(kind("Étiquettes"), "multiSelect");
    assert_eq!(kind("Échéance"), "date");
    assert_eq!(kind("Période"), "text");
    assert_eq!(kind("Prix"), "number");
    let prix = props.iter().find(|p| p["name"] == "Prix").unwrap();
    assert_eq!(prix["numberFormat"], "currency");
    assert_eq!(prix["currency"], "EUR");
    assert_eq!(kind("Responsable"), "text");
    let id = |name: &str| {
        props.iter().find(|p| p["name"] == name).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let cells = &db["rows"][0]["cells"];
    let status = props.iter().find(|p| p["name"] == "Statut").unwrap();
    assert_eq!(status["options"][1]["done"], true);
    assert_eq!(cells[id("Statut")], status["options"][1]["id"]);
    assert_eq!(cells[id("Échéance")], "2026-11-04T09:30");
    assert_eq!(cells[id("Période")], "2026-11-01 → 2026-11-03");
    assert_eq!(cells[id("Responsable")], "Ada");
    assert_eq!(db["rows"][0]["createdAt"], "2026-10-01T08:00:00.000Z");
    assert_eq!(db["views"].as_array().unwrap().len(), 3);
}

#[test]
fn couverture_et_surlignage() {
    let external = json!({ "type": "external", "external": { "url": "https://exemple.org/c.jpg" } });
    assert_eq!(
        cover(&external),
        Some(json!({ "type": "image", "value": "https://exemple.org/c.jpg", "y": 50 }))
    );
    let hosted = json!({ "type": "file", "file": { "url": "https://prod-files-secure.s3.amazonaws.com/c.jpg" } });
    // Hébergée par Notion : gardée, le connecteur la télécharge avant qu'elle expire.
    assert_eq!(
        cover(&hosted).unwrap()["value"],
        "https://prod-files-secure.s3.amazonaws.com/c.jpg"
    );
    let gallery = json!({ "type": "external", "external": { "url": "/images/page-cover/gradients_8.png" } });
    assert_eq!(
        cover(&gallery).unwrap()["value"],
        "https://www.notion.so/images/page-cover/gradients_8.png"
    );
    assert_eq!(icon(&json!({ "type": "emoji", "emoji": "📘" })).as_deref(), Some("📘"));
    assert_eq!(
        icon(&json!({ "type": "custom_emoji", "custom_emoji": { "url": "https://s3.us-west-2.amazonaws.com/e.png" } }))
            .as_deref(),
        Some("https://s3.us-west-2.amazonaws.com/e.png")
    );
    assert_eq!(
        emoji_icon(&json!({ "type": "external", "external": { "url": "https://a.fr/i.png" } })),
        None
    );
    let rich = json!([{ "type": "text", "plain_text": "fluo", "text": { "content": "fluo" }, "annotations": { "color": "yellow_background" } }]);
    let out = rich_text(&rich, &mut KnownAssets::default());
    assert_eq!(
        out[0]["marks"][0],
        json!({ "type": "highlight", "attrs": { "color": "rgba(168, 132, 31, 0.28)" } })
    );
}

#[test]
fn identifiants_d_adresses() {
    assert_eq!(
        notion_id_of("https://www.notion.so/acme/Page-11111111111111111111111111111111?pvs=4").as_deref(),
        Some("11111111-1111-1111-1111-111111111111")
    );
    assert_eq!(
        notion_id_of("11111111-1111-1111-1111-111111111111").as_deref(),
        Some("11111111-1111-1111-1111-111111111111")
    );
    assert_eq!(notion_id_of("https://exemple.org"), None);
}

#[test]
fn encarts_vides_gardes() {
    let mut a = assets();
    let blocks = [
        block(
            "file",
            json!({ "caption": [], "type": "external", "external": { "url": "" } }),
        ),
        block("pdf", json!({ "caption": [] })),
        block("image", json!({ "caption": [] })),
        block("bookmark", json!({ "url": "", "caption": [] })),
        block("embed", json!({ "url": "", "caption": [] })),
    ];
    let out = convert_blocks(&blocks, &mut a);
    assert_eq!(types(&out), ["fileBox", "fileBox", "image", "linkPreview", "embed"]);
    assert_eq!(out[0]["attrs"]["title"], Value::Null);
    assert_eq!(out[2]["attrs"]["src"], Value::Null);
    assert_eq!(out[3]["attrs"]["url"], "");
    // Un encart vide n'est pas un fichier manquant.
    assert!(a.issues.is_empty());
}

#[test]
fn kanban_avec_sous_groupes() {
    let schema = json!({
        "Note": { "id": "n%3D", "type": "select" },
        "Type": { "id": "t%3D", "type": "select" }
    });
    let columns: Vec<Column<'_>> = vec![
        ("Note", "note".into(), "select", BTreeMap::new()),
        ("Type", "type".into(), "select", BTreeMap::new()),
    ];
    let view = |sub: &str| {
        json!({ "name": "Envies", "type": "board", "configuration": {
            "type": "board",
            "group_by": { "type": "select", "property_id": "n%3D" },
            "sub_group_by": { "type": "select", "property_id": sub }
        } })
    };
    let (views, issues) = notion_views(&[view("t%3D"), view("n%3D")], schema.as_object().unwrap(), &columns);
    assert!(issues.is_empty());
    assert_eq!(views[0]["groupBy"], "note");
    assert_eq!(views[0]["subGroupBy"], "type");
    // Le même regroupement deux fois : pas de sections.
    assert!(views[1].get("subGroupBy").is_none());
}

#[test]
fn filtres_ou_groupes_et_dates_relatives() {
    let schema = json!({
        "Médias": { "id": "m%3D", "type": "multi_select" },
        "Vu le": { "id": "d%3D", "type": "date" },
        "Note": { "id": "n%3D", "type": "number" }
    });
    let columns: Vec<Column<'_>> = vec![
        ("Médias", "medias".into(), "multiSelect", BTreeMap::new()),
        ("Vu le", "vu".into(), "date", BTreeMap::new()),
        ("Note", "note".into(), "number", BTreeMap::new()),
    ];
    let schema = schema.as_object().unwrap();
    // « Film + Série TV » : un « ou » de premier niveau.
    let film_serie = json!({ "name": "Film + Série TV", "type": "table", "filter": { "or": [
        { "property": "Médias", "multi_select": { "contains": "Film" } },
        { "property": "Médias", "multi_select": { "contains": "Série TV" } }
    ] } });
    // Un « et » avec un groupe « ou », une date relative et une période.
    let recent = json!({ "name": "Récents", "type": "table", "filter": { "and": [
        { "property": "Vu le", "date": { "on_or_after": "one_month_ago" } },
        { "or": [
            { "property": "Médias", "multi_select": { "does_not_contain": "Livre" } },
            { "property": "Vu le", "date": { "this_week": {} } }
        ] }
    ] } });
    let (views, issues) = notion_views(&[film_serie, recent], schema, &columns);
    assert!(issues.is_empty(), "{issues:?}");
    assert_eq!(views[0]["filterMode"], "or");
    let ops = |v: &Value| -> Vec<(String, String)> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|f| {
                (
                    f["operator"].as_str().unwrap_or("groupe").to_owned(),
                    f["value"].as_str().or(f["mode"].as_str()).unwrap_or("").to_owned(),
                )
            })
            .collect()
    };
    assert_eq!(
        ops(&views[0]["filters"]),
        [
            ("contains".into(), "Film".into()),
            ("contains".into(), "Série TV".into())
        ]
    );
    assert!(views[1].get("filterMode").is_none());
    assert_eq!(
        ops(&views[1]["filters"]),
        [
            ("onOrAfter".into(), "oneMonthAgo".into()),
            ("groupe".into(), "or".into())
        ]
    );
    assert_eq!(
        ops(&views[1]["filters"][1]["filters"]),
        [
            ("notContains".into(), "Livre".into()),
            ("within".into(), "thisWeek".into())
        ]
    );

    // Une condition sans équivalent dans un « ou » : le groupe est laissé de côté et signalé
    // (l'élargir montrerait des lignes que Notion cache) ; dans un « et », seule la condition.
    let partial = json!({ "name": "Partiel", "type": "table", "filter": { "and": [
        { "property": "Note", "number": { "greater_than": 3 } },
        { "property": "Note", "number": { "greater_than_or_equal_to": 5 } },
        { "or": [
            { "property": "Note", "number": { "equals": 4.5 } },
            { "timestamp": "created_time", "created_time": { "past_week": {} } }
        ] }
    ] } });
    let (views, issues) = notion_views(&[partial], schema, &columns);
    assert_eq!(issues, ["Partiel (filtre)"]);
    assert_eq!(
        ops(&views[0]["filters"]),
        [("greater".into(), "3".into()), ("atLeast".into(), "5".into())]
    );
}

#[test]
fn groupes_sur_etiquettes_et_cases() {
    let schema = json!({
        "Plateformes": { "id": "p%3D", "type": "multi_select" },
        "Possédé": { "id": "o%3D", "type": "checkbox" }
    });
    let columns: Vec<Column<'_>> = vec![
        ("Plateformes", "plateformes".into(), "multiSelect", BTreeMap::new()),
        ("Possédé", "possede".into(), "checkbox", BTreeMap::new()),
    ];
    let view = json!({ "name": "Jeux", "type": "board", "configuration": {
        "type": "board",
        "group_by": { "type": "multi_select", "property_id": "p%3D" },
        "sub_group_by": { "type": "checkbox", "property_id": "o%3D" }
    } });
    let (views, issues) = notion_views(&[view], schema.as_object().unwrap(), &columns);
    assert!(issues.is_empty());
    assert_eq!(views[0]["groupBy"], "plateformes");
    assert_eq!(views[0]["subGroupBy"], "possede");
}

/// Image hébergée par Notion que le connecteur n'a pas pu télécharger : elle garde son adresse
/// (aucune perte, ADR 0020 §2) et le rapport la nomme. Un autre fichier manquant reste signalé
/// comme tel.
#[test]
fn image_de_notion_injoignable_gardee_par_son_adresse() {
    let hosted = |kind: &str, url: &str| json!({ "type": kind, kind: { "type": "file", "file": { "url": url }, "caption": [] } });
    let blocks = json!([
        hosted("image", "https://prod-files.amazonaws.com/x/perdue.png?sig=1"),
        hosted("pdf", "https://prod-files.amazonaws.com/x/rapport.pdf?sig=1"),
    ]);
    let mut a = assets();
    let out = convert_blocks(blocks.as_array().unwrap(), &mut a);
    assert_eq!(out[0]["type"], "image");
    assert_eq!(
        out[0]["attrs"]["src"],
        "https://prod-files.amazonaws.com/x/perdue.png?sig=1"
    );
    assert_eq!(out[1]["type"], "paragraph");
    assert_eq!(
        a.issues,
        vec![
            (IssueCode::RemoteImage, "perdue.png".into()),
            (IssueCode::MissingFile, "rapport.pdf".into()),
        ]
    );
}
