//! Jeu de données de référence (ADR 0007) : une base synthétique **déterministe** (graine fixe,
//! identifiants et dates dérivés de la graine), ouverte telle quelle par l'application.

use chrono::{DateTime, Duration, TimeZone, Utc};
use inkoi_core::{NewPage, Page, PageKind, PageMeta, PagePatch, SqliteStore};
use serde_json::{json, Value};

/// Générateur pseudo-aléatoire (xorshift64*) : la même graine donne toujours la même base.
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }
    pub fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        self.0 = x;
        x.wrapping_mul(0x2545_F491_4F6C_DD1D)
    }
    /// Entier dans `0..n`.
    pub fn below(&mut self, n: usize) -> usize {
        (self.next() % n as u64) as usize
    }
    pub fn float(&mut self) -> f64 {
        (self.next() >> 11) as f64 / (1u64 << 53) as f64
    }
    pub fn pick<'a, T>(&mut self, items: &'a [T]) -> &'a T {
        &items[self.below(items.len())]
    }
    /// Identifiant au format UUID, tiré de la graine.
    pub fn id(&mut self) -> String {
        let bytes: [u8; 16] = [self.next().to_le_bytes(), self.next().to_le_bytes()]
            .concat()
            .try_into()
            .expect("16 octets");
        uuid::Builder::from_random_bytes(bytes).into_uuid().to_string()
    }
}

pub const SEED: u64 = 0x0014_EC01;

/// Volumes de l'ADR 0007. Les projets et les tableaux de bord n'ont pas encore de type de page :
/// ils comptent ici comme bases (projets) et tableurs (tableaux de bord), le total reste 5 000.
pub const DOCUMENTS: usize = 3_500;
pub const NOTEBOOKS: usize = 500;
pub const DATABASES: usize = 300 + 50;
pub const SPREADSHEETS: usize = 200 + 50;
pub const FOLDERS: usize = 300;
pub const DIAGRAMS: usize = 100;
pub const TOTAL: usize = DOCUMENTS + NOTEBOOKS + DATABASES + SPREADSHEETS + FOLDERS + DIAGRAMS;

pub const HEAVY_BLOCKS: usize = 2_000;
pub const HEAVY_MENTIONS: usize = 300;
pub const HEAVY_NOTEBOOK_PAGES: usize = 200;
pub const HEAVY_STROKES: usize = 50_000;
pub const HEAVY_ROWS: usize = 20_000;
pub const LINKS: usize = 30_000;
pub const TASKS: usize = 2_000;

/// Tableau blanc de référence (ADR 0023 §7), une page de plus que les 5 000 : 20 000 tracés et
/// 2 000 objets (1 000 post-its, 400 formes, 300 textes, 100 images, 50 cadres, 150 connecteurs)
/// sur une grille de 20 × 15 régions.
pub const BOARD_STROKES: usize = 20_000;
pub const BOARD_NOTES: usize = 1_000;
pub const BOARD_SHAPES: usize = 400;
pub const BOARD_TEXTS: usize = 300;
pub const BOARD_IMAGES: usize = 100;
pub const BOARD_FRAMES: usize = 50;
pub const BOARD_CONNECTORS: usize = 150;
const BOARD_COLUMNS: usize = 20;
const BOARD_ROWS: usize = 15;

/// Pages remarquables, retrouvées par la mesure.
pub struct Landmarks {
    pub heavy_document: String,
    pub heavy_notebook: String,
    pub heavy_database: String,
    /// Page la plus citée (rétroliens).
    pub most_linked: String,
    /// Tableau blanc de référence (ADR 0023) ; absent d'une base générée avant lui.
    pub heavy_whiteboard: Option<String>,
}

const WORDS: &[&str] = &[
    "carnet",
    "projet",
    "réunion",
    "idée",
    "voyage",
    "budget",
    "lecture",
    "jardin",
    "recette",
    "semaine",
    "équipe",
    "client",
    "rapport",
    "notes",
    "plan",
    "atelier",
    "cours",
    "musique",
    "photo",
    "santé",
    "maison",
    "travail",
    "famille",
    "livre",
    "objectif",
    "tâche",
    "agenda",
    "liste",
    "brouillon",
    "archive",
    "Kyoto",
    "Lisbonne",
    "été",
    "hiver",
    "printemps",
    "automne",
];

fn sentence(rng: &mut Rng, words: usize) -> String {
    let mut s = String::new();
    for i in 0..words {
        if i > 0 {
            s.push(' ');
        }
        s.push_str(rng.pick(WORDS));
    }
    let mut chars = s.chars();
    let first = chars
        .next()
        .map(|c| c.to_uppercase().collect::<String>())
        .unwrap_or_default();
    format!("{first}{}.", chars.as_str())
}

fn text(t: &str) -> Value {
    json!({ "type": "text", "text": t })
}

fn mention(page_id: &str, title: &str) -> Value {
    json!({ "type": "pageMention", "attrs": { "pageId": page_id, "title": title } })
}

fn paragraph(content: Vec<Value>) -> Value {
    json!({ "type": "paragraph", "content": content })
}

/// Paragraphe avec `mentions` mentions de pages tirées dans `targets`.
fn linked_paragraph(rng: &mut Rng, targets: &[(String, String)], mentions: usize) -> Value {
    let mut content = vec![text(&format!("{} ", sentence(rng, 8)))];
    for _ in 0..mentions {
        let (id, title) = rng.pick(targets);
        content.push(mention(id, title));
        content.push(text(" "));
    }
    content.push(text(&sentence(rng, 5)));
    paragraph(content)
}

/// Tâche datée d'un document (case à cocher + date), lue par l'agenda.
fn dated_task(rng: &mut Rng, day: DateTime<Utc>) -> Value {
    json!({
        "type": "taskList",
        "content": [{
            "type": "taskItem",
            "attrs": { "checked": rng.below(4) == 0 },
            "content": [paragraph(vec![
                text(&format!("{} ", sentence(rng, 4))),
                json!({ "type": "dateMention", "attrs": {
                    "id": rng.id(), "date": day.format("%Y-%m-%d").to_string(), "reminder": "none"
                }}),
            ])],
        }],
    })
}

fn doc(content: Vec<Value>) -> Value {
    json!({ "type": "doc", "content": content })
}

/// Document de 2 000 blocs : titres, paragraphes, listes, tableaux, images, 300 mentions.
fn heavy_document_content(rng: &mut Rng, targets: &[(String, String)]) -> Value {
    let mut blocks = Vec::with_capacity(HEAVY_BLOCKS);
    let mut mentions = HEAVY_MENTIONS;
    for i in 0..HEAVY_BLOCKS {
        let block = match i % 20 {
            0 => json!({ "type": "heading", "attrs": { "level": 2 }, "content": [text(&sentence(rng, 4))] }),
            5 => json!({
                "type": "bulletList",
                "content": (0..3).map(|_| json!({
                    "type": "listItem", "content": [paragraph(vec![text(&sentence(rng, 6))])]
                })).collect::<Vec<_>>(),
            }),
            10 if i % 100 == 10 => json!({
                "type": "table",
                "content": (0..5).map(|_| json!({
                    "type": "tableRow",
                    "content": (0..4).map(|_| json!({
                        "type": "tableCell", "content": [paragraph(vec![text(&sentence(rng, 2))])]
                    })).collect::<Vec<_>>(),
                })).collect::<Vec<_>>(),
            }),
            15 if i % 60 == 15 => json!({
                "type": "image",
                "attrs": { "src": format!("https://exemple.invalid/photo-{i}.jpg"), "alt": sentence(rng, 3) },
            }),
            _ if mentions > 0 && i % 6 == 1 => {
                mentions -= 1;
                linked_paragraph(rng, targets, 1)
            }
            _ => paragraph(vec![text(&sentence(rng, 18))]),
        };
        blocks.push(block);
    }
    doc(blocks)
}

/// Tracé d'encre : une courbe de `points` points.
fn stroke(rng: &mut Rng, y: f64) -> Value {
    let (mut x, mut yy) = (40.0 + rng.float() * 800.0, y + rng.float() * 40.0);
    let points: Vec<Value> = (0..20)
        .map(|_| {
            x += rng.float() * 8.0;
            yy += rng.float() * 4.0 - 2.0;
            json!({ "x": (x * 10.0).round() / 10.0, "y": (yy * 10.0).round() / 10.0, "p": 0.5 })
        })
        .collect();
    json!({ "id": rng.id(), "tool": "pen", "color": "#1f2937", "size": 2, "points": points })
}

/// Carnet de `pages` pages (#2, schéma 2) qui se partagent `strokes` tracés : le carnet de
/// 200 pages et 50 000 tracés de l'ADR 0007.
fn notebook(rng: &mut Rng, strokes: usize, pages: usize) -> Value {
    let per_page = strokes.div_ceil(pages);
    let pages: Vec<Value> = (0..pages)
        .map(|p| {
            let count = per_page.min(strokes.saturating_sub(p * per_page));
            let strokes: Vec<Value> = (0..count).map(|i| stroke(rng, 30.0 + (i % 60) as f64 * 22.0)).collect();
            json!({ "id": format!("page-{p}"), "strokes": strokes })
        })
        .collect();
    json!({ "paper": "lined", "paperColor": "cream", "pages": pages })
}

/// Base de `rows` lignes et 15 propriétés, dont 2 formules ; `dated` lignes datées (tâches).
fn database(rng: &mut Rng, rows: usize, dated: usize, now: DateTime<Utc>) -> Value {
    let props = json!([
        { "id": "title", "name": "Nom", "type": "title" },
        { "id": "notes", "name": "Notes", "type": "text" },
        { "id": "client", "name": "Client", "type": "text" },
        { "id": "lieu", "name": "Lieu", "type": "text" },
        { "id": "prix", "name": "Prix", "type": "number", "numberFormat": "currency" },
        { "id": "qte", "name": "Quantité", "type": "number" },
        { "id": "score", "name": "Note", "type": "number" },
        { "id": "statut", "name": "Statut", "type": "select", "options": [
            { "id": "todo", "name": "À faire", "color": "gray" },
            { "id": "doing", "name": "En cours", "color": "blue" },
            { "id": "done", "name": "Terminé", "color": "green" } ] },
        { "id": "prio", "name": "Priorité", "type": "select", "options": [
            { "id": "p1", "name": "Haute", "color": "red" },
            { "id": "p2", "name": "Normale", "color": "yellow" } ] },
        { "id": "tags", "name": "Étiquettes", "type": "multiSelect", "options": [
            { "id": "a", "name": "Perso", "color": "purple" },
            { "id": "b", "name": "Travail", "color": "orange" } ] },
        { "id": "date", "name": "Échéance", "type": "date" },
        { "id": "fait", "name": "Fait", "type": "checkbox" },
        { "id": "lien", "name": "Lien", "type": "url" },
        { "id": "total", "name": "Total", "type": "formula", "formula": "prop(\"Prix\") * prop(\"Quantité\")" },
        { "id": "ratio", "name": "Ratio", "type": "formula", "formula": "prop(\"Note\") / 10" }
    ]);
    let stamp = now.to_rfc3339();
    let rows: Vec<Value> = (0..rows)
        .map(|i| {
            let date = (i < dated).then(|| {
                (now + Duration::days(rng.below(60) as i64 - 30))
                    .format("%Y-%m-%d")
                    .to_string()
            });
            json!({
                "id": rng.id(),
                "cells": {
                    "title": sentence(rng, 3),
                    "notes": sentence(rng, 10),
                    "client": rng.pick(WORDS),
                    "lieu": rng.pick(WORDS),
                    "prix": rng.below(10_000) as f64 / 10.0,
                    "qte": rng.below(50),
                    "score": rng.below(10),
                    "statut": rng.pick(&["todo", "doing", "done"]),
                    "prio": rng.pick(&["p1", "p2"]),
                    "tags": [rng.pick(&["a", "b"])],
                    "date": date,
                    "fait": rng.below(3) == 0,
                    "lien": format!("https://exemple.invalid/{i}"),
                },
                "createdAt": stamp,
                "updatedAt": stamp,
            })
        })
        .collect();
    json!({
        "properties": props,
        "rows": rows,
        "views": [
            { "id": "table", "name": "Tableau", "type": "table" },
            { "id": "board", "name": "Kanban", "type": "board", "groupBy": "statut" },
            { "id": "agenda", "name": "Calendrier", "type": "calendar", "dateProperty": "date" }
        ],
        "activeViewId": "table",
    })
}

/// Tableau blanc de référence (ADR 0023 §7). Les tracés sont des « mots » de 16 à 32 points,
/// comme ceux du prototype mesuré (lot W1.0) ; chaque objet est tiré dans une région de la
/// grille, puis placé dedans.
fn whiteboard(rng: &mut Rng) -> Value {
    const REGION: f64 = 2048.0;
    let (columns, rows) = (BOARD_COLUMNS as f64, BOARD_ROWS as f64);
    // Un point dans une région tirée au sort, à 300 unités au moins de son bord droit et bas :
    // un objet de taille courante y reste.
    let spot = |rng: &mut Rng| {
        let (column, row) = (rng.below(BOARD_COLUMNS) as f64, rng.below(BOARD_ROWS) as f64);
        let round = |v: f64| (v * 10.0).round() / 10.0;
        (
            round((column - columns / 2.0) * REGION + rng.float() * (REGION - 300.0)),
            round((row - rows / 2.0) * REGION + rng.float() * (REGION - 300.0)),
        )
    };
    let hues = ["yellow", "blue", "green", "pink", "orange", "purple"];
    let mut items: Vec<Value> = Vec::new();
    for _ in 0..BOARD_FRAMES {
        let (x, y) = spot(rng);
        items.push(
            json!({ "id": rng.id(), "type": "frame", "x": x, "y": y, "width": 1600, "height": 900,
                           "title": sentence(rng, 3), "hue": null }),
        );
    }
    let mut anchors: Vec<(String, f64, f64)> = Vec::new();
    for _ in 0..BOARD_NOTES {
        let (x, y) = spot(rng);
        let id = rng.id();
        anchors.push((id.clone(), x, y));
        items.push(
            json!({ "id": id, "type": "note", "x": x, "y": y, "width": 200, "height": 200, "rotate": 0,
                           "hue": *rng.pick(&hues), "text": sentence(rng, 8), "fontSize": 20, "bold": false }),
        );
    }
    for _ in 0..BOARD_SHAPES {
        let (x, y) = spot(rng);
        let id = rng.id();
        anchors.push((id.clone(), x, y));
        items.push(
            json!({ "id": id, "type": "shape", "shape": "rounded", "x": x, "y": y, "width": 160,
                           "height": 90, "rotate": 0, "hue": *rng.pick(&hues), "fill": true,
                           "text": sentence(rng, 3), "bold": false }),
        );
    }
    for _ in 0..BOARD_TEXTS {
        let (x, y) = spot(rng);
        items.push(
            json!({ "id": rng.id(), "type": "text", "x": x, "y": y, "width": 420, "text": sentence(rng, 12),
                           "fontSize": 24, "font": "inter", "hue": null, "rotate": 0, "bold": false }),
        );
    }
    for _ in 0..BOARD_IMAGES {
        let (x, y) = spot(rng);
        items.push(
            json!({ "id": rng.id(), "type": "image", "ref": format!("{}.jpg", rng.id()), "x": x, "y": y,
                           "width": 400, "ratio": 0.75, "rotate": 0 }),
        );
    }
    for _ in 0..BOARD_CONNECTORS {
        let (from, to) = (rng.pick(&anchors).clone(), rng.pick(&anchors).clone());
        items.push(json!({ "id": rng.id(), "type": "connector",
                           "from": { "item": from.0, "side": "right", "point": { "x": from.1 + 200.0, "y": from.2 + 100.0 } },
                           "to": { "item": to.0, "point": { "x": to.1, "y": to.2 + 45.0 } },
                           "path": "curve", "arrow": "end", "dashed": false, "hue": null, "label": sentence(rng, 2) }));
    }
    for _ in 0..BOARD_STROKES {
        let (mut x, mut y) = spot(rng);
        let points: Vec<Value> = (0..16 + rng.below(17))
            .map(|_| {
                x += rng.float() * 8.0;
                y += rng.float() * 4.0 - 2.0;
                json!({ "x": (x * 10.0).round() / 10.0, "y": (y * 10.0).round() / 10.0, "p": 0.5 })
            })
            .collect();
        items.push(
            json!({ "id": rng.id(), "type": "stroke", "tool": "pen", "color": "currentColor", "size": 3,
                           "points": points }),
        );
    }
    // Empilement : l'ordre de création, par des clés à partie entière fixe (`b00`, `b01`…,
    // `c000`…), valides pour le cœur.
    const DIGITS: &[u8] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
    for (n, item) in items.iter_mut().enumerate() {
        let digit = |power: u32| DIGITS[(n / 62usize.pow(power)) % 62] as char;
        item["z"] = json!(format!("c{}{}{}", digit(2), digit(1), digit(0)));
    }
    json!({ "schema": 1, "background": "dots", "items": items })
}

/// Crée la base de référence dans `store` (vide) ; renvoie les pages remarquables.
pub fn generate(store: &SqliteStore) -> inkoi_core::Result<Landmarks> {
    let mut rng = Rng::new(SEED);
    // Date fixe : la même base d'une machine à l'autre ; tâches réparties autour d'elle.
    let now = Utc
        .with_ymd_and_hms(2026, 11, 2, 9, 0, 0)
        .single()
        .expect("date valide");

    // Identifiants et titres d'abord : les mentions visent n'importe quelle page.
    let kinds: Vec<PageKind> = std::iter::empty()
        .chain(std::iter::repeat_n(PageKind::Folder, FOLDERS))
        .chain(std::iter::repeat_n(PageKind::Document, DOCUMENTS))
        .chain(std::iter::repeat_n(PageKind::Notebook, NOTEBOOKS))
        .chain(std::iter::repeat_n(PageKind::Database, DATABASES))
        .chain(std::iter::repeat_n(PageKind::Spreadsheet, SPREADSHEETS))
        .chain(std::iter::repeat_n(PageKind::Diagram, DIAGRAMS))
        .collect();
    let pages: Vec<(String, String)> = kinds
        .iter()
        .map(|_| (rng.id(), sentence(&mut rng, 2).trim_end_matches('.').to_owned()))
        .collect();
    // Les rétroliens d'une page « carrefour » : une sur trente des mentions la vise.
    let hub = pages[FOLDERS + 1].clone();
    let targets: Vec<(String, String)> = pages
        .iter()
        .cloned()
        .chain(std::iter::repeat_n(hub.clone(), TOTAL / 30))
        .collect();

    let folder_of = |i: usize| -> Option<String> {
        // 30 dossiers à la racine, 9 sous-dossiers chacun ; les autres pages réparties dedans.
        if i < 30 {
            None
        } else if i < FOLDERS {
            Some(pages[(i - 30) / 9].0.clone())
        } else {
            Some(pages[30 + (i % (FOLDERS - 30))].0.clone())
        }
    };

    let heavy_document = pages[FOLDERS].0.clone();
    let heavy_notebook = pages[FOLDERS + DOCUMENTS].0.clone();
    let heavy_database = pages[FOLDERS + DOCUMENTS + NOTEBOOKS].0.clone();
    // Liens restants à répartir entre les autres documents, tâches datées : base lourde (1 000)
    // et documents (1 000).
    let mut links_left = LINKS - HEAVY_MENTIONS;
    let mut doc_tasks_left = TASKS / 2;

    store.transaction(|store| {
        for (i, kind) in kinds.iter().enumerate() {
            let (id, title) = &pages[i];
            let content = match kind {
                PageKind::Document if *id == heavy_document => heavy_document_content(&mut rng, &targets),
                PageKind::Document => {
                    let docs_left = (FOLDERS + DOCUMENTS - i).max(1);
                    let mentions = links_left.div_ceil(docs_left);
                    links_left -= mentions.min(links_left);
                    let mut blocks = vec![
                        json!({ "type": "heading", "attrs": { "level": 2 }, "content": [text(&sentence(&mut rng, 3))] }),
                        linked_paragraph(&mut rng, &targets, mentions),
                        paragraph(vec![text(&sentence(&mut rng, 30))]),
                        paragraph(vec![text(&sentence(&mut rng, 22))]),
                    ];
                    if doc_tasks_left > 0 && i % 3 == 0 {
                        doc_tasks_left -= 1;
                        let day = now + Duration::days(rng.below(30) as i64 - 10);
                        blocks.push(dated_task(&mut rng, day));
                    }
                    doc(blocks)
                }
                PageKind::Notebook if *id == heavy_notebook => {
                    notebook(&mut rng, HEAVY_STROKES, HEAVY_NOTEBOOK_PAGES)
                }
                PageKind::Notebook => notebook(&mut rng, 40, 1),
                PageKind::Database if *id == heavy_database => {
                    database(&mut rng, HEAVY_ROWS, TASKS / 2, now)
                }
                PageKind::Database => database(&mut rng, 30, 0, now),
                _ => Value::Null,
            };
            let page = Page {
                id: id.clone(),
                parent_id: folder_of(i),
                title: title.clone(),
                icon: None,
                cover: None,
                kind: kind.clone(),
                content,
                schema: inkoi_core::content::empty_schema(kind).unwrap_or(inkoi_core::FIRST_SCHEMA),
                position: i as f64,
                created_at: now - Duration::days(400) + Duration::minutes(i as i64),
                updated_at: now - Duration::minutes((TOTAL - i) as i64),
            };
            store.import_page(&page)?;
            // Une page sur cinquante épinglée (accueil, bibliothèque).
            if i % 50 == 7 {
                store.replace_page_meta(&PageMeta {
                    page_id: id.clone(),
                    pinned: true,
                    tags: vec![],
                    appearance: None,
                    description: None,
                })?;
            }
        }
        Ok(())
    })?;
    // Tableau blanc de référence (ADR 0023), après les 5 000 pages et d'une autre graine : le
    // reste de la base est le même, à l'octet près, qu'avant lui.
    //
    // Il est créé ici, comme l'application le crée (#653) : tenu en Yjs dès sa création, puis
    // rempli. Une page posée telle quelle (`import_page`) serait un tableau reçu sans ses états :
    // il attendrait ses journaux, en lecture seule, et aucune écriture ne s'y mesurerait.
    let mut rng = Rng::new(SEED ^ 0x0B0A_4D00);
    // Tirage gardé : le contenu du tableau reste celui d'avant, au tirage près de son identifiant.
    let _ = rng.id();
    let heavy_whiteboard = store
        .create_page(NewPage {
            parent_id: Some(pages[0].0.clone()),
            title: "Atelier de référence".into(),
            icon: None,
            kind: PageKind::Whiteboard,
        })?
        .id;
    store.update_page(
        &heavy_whiteboard,
        PagePatch {
            content: Some(whiteboard(&mut rng)),
            ..Default::default()
        },
    )?;
    Ok(Landmarks {
        heavy_document,
        heavy_notebook,
        heavy_database,
        most_linked: hub.0,
        heavy_whiteboard: Some(heavy_whiteboard),
    })
}
