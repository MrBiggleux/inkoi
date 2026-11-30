//! Tests du connecteur Notion : un faux espace en mémoire pour l'import, un faux serveur local
//! pour le débit et les reprises. Données fictives.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;
use inkoi_core::notion::IssueCode;

const PAGE: &str = "11111111-1111-1111-1111-111111111111";
const CHILD: &str = "22222222-2222-2222-2222-222222222222";
const DATABASE: &str = "33333333-3333-3333-3333-333333333333";
const SOURCE: &str = "44444444-4444-4444-4444-444444444444";
const ROW_WITH_CONTENT: &str = "55555555-5555-5555-5555-555555555555";
const ROW_EMPTY: &str = "66666666-6666-6666-6666-666666666666";
const FILE_URL: &str = "https://prod-files-secure.s3.us-west-2.amazonaws.com/w/x/rapport.pdf?X-Amz-Signature=1";
const IMAGE_URL: &str = "https://prod-files-secure.s3.us-west-2.amazonaws.com/w/y/schema.png?X-Amz-Signature=2";
/// Icône image de la ligne vide, hébergée par Notion (lot R1.5) : une autre image que `IMAGE_URL`.
const ICON_URL: &str = "https://prod-files-secure.s3.us-west-2.amazonaws.com/w/z/icone.png?X-Amz-Signature=3";
const ICON_PNG: &[u8] = include_bytes!("../../../inkoi-core/tests/fixtures/image_metadata/palette-gps.png");
/// Ce qu'il doit en rester : les mêmes octets que la sortie attendue de la suite partagée.
const ICON_CLEAN: &[u8] = include_bytes!("../../../inkoi-core/tests/fixtures/image_metadata/attendu/palette-gps.png");
/// Image dont les métadonnées ne savent pas être retirées (relecture de la PR 523).
const ICON_HEIC: &[u8] = include_bytes!("../../../inkoi-core/tests/fixtures/image_metadata/photo-gps.heic");

fn rt(text: &str) -> Value {
    json!([{ "type": "text", "text": { "content": text, "link": null }, "plain_text": text, "href": null, "annotations": {} }])
}

fn block(id: &str, kind: &str, data: Value, has_children: bool) -> Value {
    let mut block = json!({ "object": "block", "id": id, "type": kind, "has_children": has_children });
    block[kind] = data;
    block
}

fn page(id: &str, title: &str, parent: Value) -> Value {
    json!({ "object": "page", "id": id, "parent": parent, "in_trash": false,
            "icon": { "type": "emoji", "emoji": "📘" },
            "created_time": "2026-10-01T08:00:00.000Z", "last_edited_time": "2026-10-02T08:00:00.000Z",
            "properties": { "Nom": { "type": "title", "title": rt(title) } } })
}

fn list(results: Vec<Value>) -> Value {
    json!({ "object": "list", "results": results, "has_more": false, "next_cursor": null })
}

/// Espace fictif : une page avec une sous-page, une base incorporée, un fichier, une image.
struct FakeNotion {
    calls: Mutex<Vec<String>>,
    downloads: AtomicUsize,
    cancel_after: Option<usize>,
    cancel: Arc<AtomicBool>,
    /// Octets de l'icône image de la ligne vide.
    icon: &'static [u8],
}

impl FakeNotion {
    fn new() -> Self {
        Self {
            calls: Mutex::default(),
            downloads: AtomicUsize::new(0),
            cancel_after: None,
            cancel: Arc::default(),
            icon: ICON_PNG,
        }
    }

    fn respond(&self, path: &str) -> Value {
        match path {
            p if p == format!("/v1/pages/{PAGE}") => {
                page(PAGE, "Projet Lune", json!({ "type": "workspace", "workspace": true }))
            }
            p if p == format!("/v1/pages/{ROW_WITH_CONTENT}") => Self::row(ROW_WITH_CONTENT, "Écrire", false),
            p if p == format!("/v1/pages/{ROW_EMPTY}") => Self::row(ROW_EMPTY, "Relire", true),
            p if p == format!("/v1/pages/{CHILD}") => {
                page(CHILD, "Réunion", json!({ "type": "page_id", "page_id": PAGE }))
            }
            // Pagination des enfants : deux pages de résultats.
            p if p == format!("/v1/blocks/{PAGE}/children?page_size=100") => json!({
                "object": "list", "has_more": true, "next_cursor": "c2",
                "results": [
                    block("b1", "heading_1", json!({ "rich_text": rt("Présentation"), "is_toggleable": false }), false),
                    block("b2", "paragraph", json!({ "rich_text": [
                        { "type": "text", "text": { "content": "Voir ", "link": null }, "plain_text": "Voir ", "href": null, "annotations": {} },
                        { "type": "mention", "mention": { "type": "page", "page": { "id": CHILD } }, "plain_text": "Réunion", "href": null, "annotations": {} }
                    ] }), false),
                    block(CHILD, "child_page", json!({ "title": "Réunion" }), true),
                ]
            }),
            p if p == format!("/v1/blocks/{PAGE}/children?page_size=100&start_cursor=c2") => list(vec![
                block("b3", "toggle", json!({ "rich_text": rt("Détails") }), true),
                block(DATABASE, "child_database", json!({ "title": "Tâches" }), false),
                block(
                    "b4",
                    "file",
                    json!({ "type": "file", "name": "maquette.png", "caption": [], "file": { "url": FILE_URL, "expiry_time": "2026-10-30T15:00:00.000Z" } }),
                    false,
                ),
                block(
                    "b5",
                    "image",
                    json!({ "type": "file", "caption": rt("Schéma"), "file": { "url": IMAGE_URL, "expiry_time": "2026-10-30T15:00:00.000Z" } }),
                    false,
                ),
            ]),
            "/v1/blocks/b3/children?page_size=100" => list(vec![block(
                "b6",
                "paragraph",
                json!({ "rich_text": rt("Contenu replié") }),
                false,
            )]),
            p if p == format!("/v1/blocks/{CHILD}/children?page_size=100") => list(vec![
                block(
                    "c1",
                    "to_do",
                    json!({ "rich_text": rt("Préparer la démo"), "checked": false }),
                    false,
                ),
                block(
                    "c2",
                    "paragraph",
                    json!({ "rich_text": [
                    { "type": "mention", "mention": { "type": "page", "page": { "id": ROW_EMPTY } }, "plain_text": "Relire", "href": null, "annotations": {} }
                ] }),
                    false,
                ),
            ]),
            p if p == format!("/v1/databases/{DATABASE}") => json!({
                "object": "database", "id": DATABASE, "title": rt("Tâches"), "icon": null, "in_trash": false,
                "parent": { "type": "page_id", "page_id": PAGE },
                "data_sources": [{ "id": SOURCE, "name": "Tâches" }]
            }),
            p if p == format!("/v1/data_sources/{SOURCE}") => json!({
                "object": "data_source", "id": SOURCE, "parent": { "type": "database_id", "database_id": DATABASE },
                "properties": {
                    "Nom": { "id": "title", "type": "title", "title": {} },
                    "Fait": { "id": "f", "type": "checkbox", "checkbox": {} }
                }
            }),
            p if p == format!("/v1/blocks/{ROW_WITH_CONTENT}/children?page_size=100") => list(vec![block(
                "r1",
                "paragraph",
                json!({ "rich_text": rt("Notes de la tâche") }),
                false,
            )]),
            p if p == format!("/v1/blocks/{ROW_EMPTY}/children?page_size=100") => list(vec![]),
            // Vues de la base : une galerie filtrée et triée, un formulaire (sans équivalent).
            p if p == format!("/v1/views?database_id={DATABASE}&page_size=100") => list(vec![
                json!({ "object": "view", "id": "v-gallery" }),
                json!({ "object": "view", "id": "v-form" }),
            ]),
            "/v1/views/v-gallery" => json!({
                "object": "view", "id": "v-gallery", "name": "À faire", "type": "gallery", "data_source_id": SOURCE,
                "filter": { "and": [
                    { "property": "Fait", "checkbox": { "equals": false } },
                    { "or": [
                        { "property": "Nom", "title": { "contains": "a" } },
                        { "property": "Nom", "title": { "contains": "b" } }
                    ] }
                ] },
                "sorts": [{ "property": "Nom", "direction": "descending" }],
                "configuration": { "type": "gallery", "cover": { "type": "page_content" }, "cover_size": "large",
                    "properties": [{ "property_id": "f", "visible": false }] }
            }),
            "/v1/views/v-form" => json!({ "object": "view", "id": "v-form", "name": "Saisie", "type": "form" }),
            other => panic!("requête inattendue : {other}"),
        }
    }

    fn row(id: &str, title: &str, done: bool) -> Value {
        let mut row = page(
            id,
            title,
            json!({ "type": "data_source_id", "data_source_id": SOURCE, "database_id": DATABASE }),
        );
        row["properties"]["Fait"] = json!({ "type": "checkbox", "checkbox": done });
        if id == ROW_EMPTY {
            row["icon"] =
                json!({ "type": "file", "file": { "url": ICON_URL, "expiry_time": "2026-10-30T15:00:00.000Z" } });
        }
        row
    }

    fn calls(&self) -> Vec<String> {
        self.calls.lock().unwrap().clone()
    }
}

#[async_trait]
impl NotionApi for FakeNotion {
    async fn get(&self, path: &str) -> crate::Result<Value> {
        let count = {
            let mut calls = self.calls.lock().unwrap();
            calls.push(format!("GET {path}"));
            calls.len()
        };
        if self.cancel_after.is_some_and(|n| count > n) || self.cancel.load(Ordering::Relaxed) {
            return Err(Error::new(ErrorCode::Cancelled));
        }
        Ok(self.respond(path))
    }

    async fn post(&self, path: &str, body: Value) -> crate::Result<Value> {
        self.calls.lock().unwrap().push(format!("POST {path}"));
        assert_eq!(path, format!("/v1/data_sources/{SOURCE}/query"));
        // Deux pages de lignes.
        Ok(match body["start_cursor"].as_str() {
            None => {
                json!({ "object": "list", "results": [Self::row(ROW_WITH_CONTENT, "Écrire", false)], "has_more": true, "next_cursor": "r2" })
            }
            Some(_) => list(vec![Self::row(ROW_EMPTY, "Relire", true)]),
        })
    }

    async fn download(&self, url: &str, dest: &Path) -> crate::Result<u64> {
        self.downloads.fetch_add(1, Ordering::Relaxed);
        if self.cancel_after == Some(usize::MAX) {
            // Annulé pendant un téléchargement : le fichier entamé reste à effacer.
            std::fs::write(dest, b"entame").unwrap();
            return Err(Error::new(ErrorCode::Cancelled));
        }
        let data: &[u8] = match url {
            IMAGE_URL => crate::import_check::GPS_PNG,
            ICON_URL => self.icon,
            _ => b"%PDF-1.7 rapport",
        };
        std::fs::write(dest, data).unwrap();
        Ok(data.len() as u64)
    }
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir()
        .join(format!("notylus-notion-api-{}", std::process::id()))
        .join(format!("{:?}", Instant::now()).replace(['.', ' '], ""));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn request(existing: &[&str], update: &[&str]) -> ImportRequest {
    ImportRequest {
        roots: vec![Root {
            id: PAGE.into(),
            object: "page".into(),
        }],
        existing: existing.iter().map(|s| s.to_string()).collect(),
        update: update.iter().map(|s| s.to_string()).collect(),
    }
}

fn find<'a>(node: &'a Value, kind: &str) -> Vec<&'a Value> {
    let mut found = Vec::new();
    let mut stack = vec![node];
    while let Some(n) = stack.pop() {
        if n["type"] == kind {
            found.push(n);
        }
        if let Some(children) = n["content"].as_array() {
            stack.extend(children.iter().rev());
        }
    }
    found
}

#[tokio::test]
async fn import_recursif_pagine_avec_fichiers() {
    let api = FakeNotion::new();
    let dir = temp_dir();
    let progress = Mutex::new(Vec::new());
    let fetched = fetch(&api, &request(&[], &[]), &dir, &|p: Progress| {
        progress.lock().unwrap().push(p.title)
    })
    .await
    .unwrap();

    // Page, sous-page, base : les lignes sont dans la base, avec leur contenu.
    let ids: Vec<&str> = fetched.pages.iter().map(|p| p.id.as_str()).collect();
    assert_eq!(ids, [PAGE, CHILD, DATABASE]);
    assert!(fetched.updates.is_empty());
    let report = &fetched.report;
    // Trois pièces jointes : le fichier, l'image de la page (ADR 0020) et l'icône d'une ligne.
    assert_eq!((report.databases, report.rows, report.attachments), (1, 2, 3));
    // Le filtre « et » / « ou » de la galerie et le formulaire sont repris sans perte.
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    assert_eq!(
        progress.lock().unwrap().first().map(String::as_str),
        Some("Projet Lune")
    );

    let root = &fetched.pages[0];
    assert_eq!(
        (root.title.as_str(), root.icon.as_deref(), root.parent_id.as_deref()),
        ("Projet Lune", Some("📘"), None)
    );
    // Titre, mention (découverte avant la sous-page), sous-page, dépliant et son contenu, base.
    assert_eq!(find(&root.content, "pageMention")[0]["attrs"]["pageId"], CHILD);
    assert_eq!(find(&root.content, "pageLink")[0]["attrs"]["pageId"], CHILD);
    assert_eq!(find(&root.content, "databaseView")[0]["attrs"]["pageId"], DATABASE);
    assert_eq!(find(&root.content, "details").len(), 1);
    // Fichier téléchargé avant expiration et copié.
    let attachment = find(&root.content, "attachment")[0];
    let id = attachment["attrs"]["id"].as_str().unwrap();
    assert_eq!(std::fs::read(dir.join(id)).unwrap(), b"%PDF-1.7 rapport");
    // Bloc Fichier qui contient une image (`maquette.png`) : un fichier joint, tel que téléchargé,
    // pas un nœud image réduit dont l'original serait effacé.
    assert_eq!(
        (
            attachment["attrs"]["name"].as_str(),
            attachment["attrs"]["mime"].as_str()
        ),
        (Some("maquette.png"), Some("image/png"))
    );
    assert_eq!(find(&root.content, "image").len(), 1);
    // Image : une pièce jointe citée par son nœud (ADR 0020), sous l'identifiant de son contenu ;
    // le fichier téléchargé sous un nom provisoire n'est pas resté.
    let image = find(&root.content, "image")[0];
    let picture = image["attrs"]["attachment"].as_str().unwrap();
    assert!(
        picture.ends_with(".png") && inkoi_core::is_attachment_id(picture),
        "{picture}"
    );
    assert!(image["attrs"].get("src").is_none(), "{image}");
    // Enregistrée sans ses métadonnées (position GPS, appareil, auteur).
    crate::import_check::cleaned(&dir, picture);
    assert_eq!(image["attrs"]["caption"], "Schéma");
    // Icône image de la ligne vide (lot R1.5) : une pièce jointe, préparée comme une image de bloc.
    let base = &fetched.pages[2];
    let icon = base.content["rows"][1]["icon"].as_str().unwrap();
    assert!(icon.ends_with(".png") && inkoi_core::is_attachment_id(icon), "{icon}");
    // Sans ses métadonnées : les octets de la sortie attendue (relecture de la PR 523).
    assert!(std::fs::read(dir.join(icon)).unwrap() == ICON_CLEAN, "{icon}");
    let mut kept = fetched.files.clone();
    kept.sort();
    let mut expected = vec![dir.join(id), dir.join(picture), dir.join(icon)];
    expected.sort();
    assert_eq!(kept, expected);
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 3);

    // La sous-page cite la ligne vide : la mention mène à la ligne, dans sa base (lot R1.5).
    let child = &fetched.pages[1];
    assert_eq!(child.parent_id.as_deref(), Some(PAGE));
    assert_eq!(
        find(&child.content, "pageMention")[0]["attrs"],
        json!({ "pageId": DATABASE, "rowId": ROW_EMPTY, "title": "Relire" })
    );
    assert_eq!(base.parent_id.as_deref(), Some(PAGE));
    let rows = base.content["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    // Identifiant de la page Notion de la ligne ; son contenu devient celui de la ligne.
    assert_eq!(rows[0]["id"], ROW_WITH_CONTENT);
    assert_eq!(find(&rows[0]["content"], "text")[0]["text"], "Notes de la tâche");
    assert!(rows[1].get("content").is_none());
    // Icône emoji de la ligne gardée telle quelle.
    assert_eq!(rows[0]["icon"], "📘");
    // Vue galerie reprise : filtre « et » avec son groupe « ou », tri, image du contenu, grande
    // taille ; puis le formulaire.
    let views = base.content["views"].as_array().unwrap();
    assert_eq!(views.len(), 2);
    assert_eq!(views[1]["type"], "form");
    let gallery = &views[0];
    assert_eq!(
        (gallery["name"].as_str(), gallery["type"].as_str()),
        (Some("À faire"), Some("gallery"))
    );
    assert_eq!(gallery["filters"][0]["operator"], "isNotChecked");
    assert_eq!(gallery["filters"][1]["mode"], "or");
    assert_eq!(gallery["filters"][1]["filters"].as_array().unwrap().len(), 2);
    assert_eq!(gallery["sorts"][0]["direction"], "desc");
    assert_eq!(gallery["card"], json!({ "image": "content", "size": "large" }));
    assert_eq!(gallery["hidden"].as_array().unwrap().len(), 1);
    // Positions : la sous-page avant la base, comme dans les blocs de la page.
    assert!(fetched.pages[1].position < base.position);

    // Lecture seule : uniquement des lectures (la recherche dans une base est un POST de lecture).
    assert!(api
        .calls()
        .iter()
        .all(|c| c.starts_with("GET ") || c.ends_with("/query")));
    std::fs::remove_dir_all(dir).unwrap();
    // Écrite comme par la commande : schéma 2 et journal au format 2, posés par le cœur.
    crate::import_check::schema_2(fetched.pages, PAGE);
}

#[tokio::test]
async fn page_choisie_avec_son_parent_rangee_sous_lui() {
    let dir = temp_dir();
    // La sous-page est cochée avant sa page : elle reste rangée sous elle, à sa place.
    let request = ImportRequest {
        roots: vec![
            Root {
                id: CHILD.into(),
                object: "page".into(),
            },
            Root {
                id: PAGE.into(),
                object: "page".into(),
            },
        ],
        ..Default::default()
    };
    let fetched = fetch(&FakeNotion::new(), &request, &dir, &|_| {}).await.unwrap();
    let parent = |id: &str| fetched.pages.iter().find(|p| p.id == id).unwrap().parent_id.clone();
    assert_eq!(parent(CHILD).as_deref(), Some(PAGE));
    assert_eq!(parent(DATABASE).as_deref(), Some(PAGE));
    assert_eq!(parent(PAGE), None);
    let position = |id: &str| fetched.pages.iter().find(|p| p.id == id).unwrap().position;
    assert!(position(CHILD) < position(DATABASE));
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn tout_coche_sans_doublon_ni_ligne_perdue() {
    let dir = temp_dir();
    // « Tout sélectionner » : les lignes, la base, la sous-page et la page, lignes en tête.
    let root = |id: &str, object: &str| Root {
        id: id.into(),
        object: object.into(),
    };
    let request = ImportRequest {
        roots: vec![
            root(ROW_WITH_CONTENT, "page"),
            root(ROW_EMPTY, "page"),
            root(CHILD, "page"),
            root(SOURCE, "data_source"),
            root(PAGE, "page"),
        ],
        ..Default::default()
    };
    let progress = Mutex::new(Vec::new());
    let fetched = fetch(&FakeNotion::new(), &request, &dir, &|p: Progress| {
        progress.lock().unwrap().push((p.done, p.pending))
    })
    .await
    .unwrap();
    // Trois pages, chacune une fois ; les lignes restent des lignes de la base.
    let mut ids: Vec<_> = fetched.pages.iter().map(|p| p.id.as_str()).collect();
    ids.sort();
    assert_eq!(ids, [PAGE, CHILD, DATABASE]);
    let base = fetched.pages.iter().find(|p| p.id == DATABASE).unwrap();
    let rows = base.content["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(find(&rows[0]["content"], "text")[0]["text"], "Notes de la tâche");
    // Ligne cochée seule, lue d'abord comme une page : son icône image devient quand même une
    // pièce jointe de la ligne, jamais l'image `data:` d'une page (lot R1.5).
    let icon = rows[1]["icon"].as_str().unwrap();
    assert!(
        inkoi_core::is_attachment_id(icon) && fetched.files.contains(&dir.join(icon)),
        "{icon}"
    );
    // Avancement : chaque élément compté une fois, la file se vide.
    let progress = progress.lock().unwrap();
    let done: Vec<usize> = progress.iter().map(|p| p.0).collect();
    assert_eq!(done, [1, 2, 3, 4, 5, 5], "{progress:?}");
    assert_eq!(progress.last(), Some(&(5, 0)));
    std::fs::remove_dir_all(dir).unwrap();
}

/// Relecture de la PR 523, point 3 : une icône de ligne dont les métadonnées ne savent pas être
/// retirées est gardée telle quelle, et le rapport le dit, sous le titre de la ligne (ADR 0020 §2).
#[tokio::test]
async fn icone_de_ligne_gardee_avec_ses_metadonnees_dite_au_rapport() {
    let dir = temp_dir();
    let notion = FakeNotion {
        icon: ICON_HEIC,
        ..FakeNotion::new()
    };
    let fetched = fetch(&notion, &request(&[], &[]), &dir, &|_| {}).await.unwrap();
    let base = fetched.pages.iter().find(|p| p.id == DATABASE).unwrap();
    let icon = base.content["rows"][1]["icon"].as_str().unwrap();
    assert!(
        std::fs::read(dir.join(icon)).unwrap() == ICON_HEIC,
        "gardée telle quelle"
    );
    let said: Vec<(&str, IssueCode, &str)> = fetched
        .report
        .issues
        .iter()
        .map(|i| (i.page.as_str(), i.code, i.detail.as_str()))
        .collect();
    assert!(
        said.contains(&("Relire", IssueCode::MetadataKept, "icone.png")),
        "{said:?}"
    );
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn deja_importee_mise_a_jour_seulement_si_confirmee() {
    let dir = temp_dir();
    // Sans confirmation : la page existante est gardée, ses sous-pages nouvelles arrivent.
    let fetched = fetch(&FakeNotion::new(), &request(&[PAGE], &[]), &dir, &|_| {})
        .await
        .unwrap();
    assert_eq!(fetched.report.skipped, 1);
    assert!(fetched.pages.iter().all(|p| p.id != PAGE));
    assert_eq!(fetched.pages[0].parent_id.as_deref(), Some(PAGE));
    // Le fichier de la page gardée n'est pas téléchargé ; seule l'icône d'une ligne de la base,
    // nouvelle, l'est (lot R1.5).
    let icon = fetched.pages.iter().find(|p| p.id == DATABASE).unwrap().content["rows"][1]["icon"]
        .as_str()
        .unwrap()
        .to_owned();
    assert_eq!(fetched.files, [dir.join(icon)]);

    // Avec confirmation : la page est à mettre à jour.
    let fetched = fetch(&FakeNotion::new(), &request(&[PAGE], &[PAGE]), &dir, &|_| {})
        .await
        .unwrap();
    assert_eq!(fetched.updates.len(), 1);
    assert_eq!(fetched.updates[0].id, PAGE);
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn annulation_propre() {
    let dir = temp_dir();
    // Annulé en cours de lecture.
    let mut api = FakeNotion::new();
    api.cancel_after = Some(4);
    let result = fetch(&api, &request(&[], &[]), &dir, &|_| {}).await;
    assert!(matches!(result, Err(ref e) if e.is(ErrorCode::Cancelled)));
    // Annulé pendant un téléchargement : aucun fichier ne reste.
    let mut api = FakeNotion::new();
    api.cancel_after = Some(usize::MAX);
    let result = fetch(&api, &request(&[], &[]), &dir, &|_| {}).await;
    assert!(matches!(result, Err(ref e) if e.is(ErrorCode::Cancelled)));
    assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 0);
    std::fs::remove_dir_all(dir).unwrap();
}

/* ── Client HTTP contre un faux serveur ──────────────────────────────────── */

type Seen = Arc<Mutex<Vec<(Instant, String)>>>;

/// Serveur minimal : réponses dans l'ordre pour chaque requête, note l'heure et les en-têtes.
async fn serve(responses: Vec<(u16, &'static str, Value)>) -> (String, Seen) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let seen: Seen = Arc::default();
    let log = seen.clone();
    tokio::spawn(async move {
        for (status, headers, body) in responses {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0; 16 * 1024];
            let read = socket.read(&mut buffer).await.unwrap();
            log.lock()
                .unwrap()
                .push((Instant::now(), String::from_utf8_lossy(&buffer[..read]).to_string()));
            let body = body.to_string();
            let response = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    (format!("http://{address}"), seen)
}

fn client(base: &str) -> NotionClient {
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    NotionClient::new(http, "secret_fictif".into(), base, Arc::default())
}

#[tokio::test]
async fn debit_limite_a_trois_requetes_par_seconde() {
    let (base, seen) = serve((0..4).map(|_| (200, "", json!({ "ok": true }))).collect()).await;
    let client = client(&base);
    let start = Instant::now();
    for _ in 0..4 {
        client.get("/v1/users/me").await.unwrap();
    }
    // Quatre requêtes : au moins trois intervalles.
    assert!(start.elapsed() >= MIN_INTERVAL * 3, "{:?}", start.elapsed());
    let seen = seen.lock().unwrap();
    for pair in seen.windows(2) {
        assert!(pair[1].0 - pair[0].0 >= MIN_INTERVAL - Duration::from_millis(20));
    }
    let request = seen[0].1.to_lowercase();
    assert!(request.contains(&format!("notion-version: {VERSION}")));
    assert!(request.contains("authorization: bearer secret_fictif"));
}

#[tokio::test]
async fn reprise_apres_429_selon_retry_after() {
    let (base, seen) = serve(vec![
        (
            429,
            "Retry-After: 1\r\n",
            json!({ "object": "error", "code": "rate_limited", "message": "trop vite" }),
        ),
        (200, "", json!({ "name": "Intégration" })),
    ])
    .await;
    let client = client(&base).with_interval(Duration::from_millis(1));
    let start = Instant::now();
    let me = client.get("/v1/users/me").await.unwrap();
    assert_eq!(me["name"], "Intégration");
    assert!(start.elapsed() >= Duration::from_secs(1));
    assert_eq!(seen.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn erreurs_expliquees_et_annulation() {
    let (base, _) = serve(vec![
        (
            401,
            "",
            json!({ "code": "unauthorized", "message": "API token is invalid." }),
        ),
        (429, "", json!({ "code": "public_api_request_blocked" })),
    ])
    .await;
    let client = client(&base);
    let error = client.get("/v1/users/me").await.unwrap_err().to_string();
    assert!(error.contains("jeton refusé"), "{error}");
    // Blocage durable : pas de reprise.
    assert!(client.get("/v1/users/me").await.is_err());

    let cancel = Arc::new(AtomicBool::new(true));
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let cancelled = NotionClient::new(http, "x".into(), "http://127.0.0.1:9", cancel);
    assert!(matches!(
        cancelled.get("/v1/users/me").await,
        Err(ref e) if e.is(ErrorCode::Cancelled)
    ));
}

/// Ce qui est un fichier dans Notion reste un fichier : un bloc Fichier qui contient une image
/// n'est pas traité comme un bloc image (il serait réduit, et l'original effacé).
#[test]
fn un_bloc_fichier_reste_un_fichier_meme_s_il_contient_une_image() {
    let hosted = |kind: &str, name: &str| {
        json!({ "type": kind, kind: { "type": "file", "name": name,
            "file": { "url": format!("https://prod-files-secure.s3.us-west-2.amazonaws.com/w/{name}?X=1") } } })
    };
    let blocks = [
        hosted("image", "photo.png"),
        json!({ "type": "toggle", "children": [hosted("file", "maquette.png"), hosted("pdf", "devis.pdf")] }),
    ];
    let mut found = super::fetch::hosted_files(&blocks);
    found.sort();
    let kinds: Vec<_> = found.iter().map(|(_, name, image)| (name.as_str(), *image)).collect();
    assert_eq!(
        kinds,
        [("devis.pdf", false), ("maquette.png", false), ("photo.png", true)]
    );
}

#[test]
fn seuls_les_fichiers_de_notion_sont_telecharges() {
    assert!(is_notion_file(FILE_URL));
    assert!(is_notion_file("https://file.notion.so/f/x.png"));
    assert!(!is_notion_file("https://exemple.org/x.png"));
    assert!(!is_notion_file("http://prod-files-secure.s3.us-west-2.amazonaws.com/x"));
}

#[tokio::test]
async fn jeton_au_trousseau_jamais_rendu() {
    let notion = NotionConnector::new();
    assert_eq!(notion.config(), Some(json!({ "hasToken": false })));
    assert!(notion.invoke("search", json!({})).await.is_err());
    let stored = notion.configure(json!({ "token": "ntn_fictif" })).unwrap();
    // Version enregistrée (secrets au trousseau par l'application) ; l'interface ne voit qu'un booléen.
    assert_eq!(stored, json!({ "token": "ntn_fictif" }));
    assert_eq!(notion.config(), Some(json!({ "hasToken": true })));
    // Un jeton vide garde l'ancien ; `forget` l'oublie.
    notion.configure(json!({ "token": "" })).unwrap();
    assert_eq!(notion.config(), Some(json!({ "hasToken": true })));
    assert_eq!(
        notion.configure(json!({ "forget": true })).unwrap(),
        json!({ "token": "" })
    );
    assert_eq!(notion.config(), Some(json!({ "hasToken": false })));
}

#[tokio::test]
async fn recherche_pour_l_arbre() {
    let (base, _) = serve(vec![(
        200,
        "",
        json!({ "object": "list", "has_more": false, "next_cursor": null, "results": [
            page(PAGE, "Projet Lune", json!({ "type": "workspace", "workspace": true })),
            { "object": "data_source", "id": SOURCE, "title": rt("Tâches"), "icon": null,
              "parent": { "type": "database_id", "database_id": DATABASE }, "url": "https://www.notion.so/x" },
            { "object": "page", "id": CHILD, "in_trash": true, "parent": {}, "properties": {} }
        ] }),
    )])
    .await;
    let mut notion = NotionConnector::new();
    notion.http = reqwest::Client::builder().no_proxy().build().unwrap();
    notion.base = base;
    notion.configure(json!({ "token": "ntn_fictif" })).unwrap();
    let result = notion.invoke("search", json!({ "query": "" })).await.unwrap();
    let items = result["items"].as_array().unwrap();
    assert_eq!(items.len(), 2);
    assert_eq!(items[0]["pageId"], PAGE);
    assert_eq!(items[0]["parentId"], Value::Null);
    assert_eq!(items[1]["object"], "data_source");
    assert_eq!(items[1]["pageId"], DATABASE);
    assert_eq!(items[1]["title"], "Tâches");
}

#[tokio::test]
async fn arbre_bases_a_leur_place() {
    const COLUMN: &str = "77777777-7777-7777-7777-777777777777";
    const COLUMN_LIST: &str = "88888888-8888-8888-8888-888888888888";
    const OTHER: &str = "99999999-9999-9999-9999-999999999999";
    let source = |id: &str, title: &str, database: &str, placed: Value| {
        json!({ "object": "data_source", "id": id, "title": rt(title), "icon": null,
                "parent": { "type": "database_id", "database_id": database },
                "database_parent": placed, "url": null })
    };
    let (base, seen) = serve(vec![
        (
            200,
            "",
            list(vec![
                page(PAGE, "Projet Lune", json!({ "type": "workspace", "workspace": true })),
                // Base posée dans la page : sa place est `database_parent`, pas sa base.
                source(
                    SOURCE,
                    "Tâches",
                    DATABASE,
                    json!({ "type": "page_id", "page_id": PAGE }),
                ),
                // Deux bases dans une colonne : remontée colonne → liste de colonnes → page, une fois.
                source(OTHER, "Idées", CHILD, json!({ "type": "block_id", "block_id": COLUMN })),
                source(
                    ROW_EMPTY,
                    "Notes",
                    ROW_WITH_CONTENT,
                    json!({ "type": "block_id", "block_id": COLUMN }),
                ),
            ]),
        ),
        (
            200,
            "",
            json!({ "object": "block", "id": COLUMN, "parent": { "type": "block_id", "block_id": COLUMN_LIST } }),
        ),
        (
            200,
            "",
            json!({ "object": "block", "id": COLUMN_LIST, "parent": { "type": "page_id", "page_id": PAGE } }),
        ),
    ])
    .await;
    let mut notion = NotionConnector::new();
    notion.http = reqwest::Client::builder().no_proxy().build().unwrap();
    notion.base = base;
    notion.configure(json!({ "token": "ntn_fictif" })).unwrap();
    let result = notion.invoke("search", json!({ "query": "" })).await.unwrap();
    let items = result["items"].as_array().unwrap();
    let parent = |id: &str| items.iter().find(|i| i["id"] == id).unwrap()["parentId"].clone();
    assert_eq!(parent(PAGE), Value::Null);
    assert_eq!(parent(SOURCE), PAGE);
    assert_eq!(parent(OTHER), PAGE);
    assert_eq!(parent(ROW_EMPTY), PAGE);
    // Le type du parent ne part pas vers l'interface ; les blocs ne sont lus qu'une fois.
    assert!(items.iter().all(|i| i.get("parentType").is_none()));
    assert_eq!(seen.lock().unwrap().len(), 3);
}
