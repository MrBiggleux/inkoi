//! Réponses de Microsoft Graph enregistrées (données fictives) : arbre des carnets, pages d'une
//! section avec sous-pages, contenu HTML avec encre (`multipart/related`), ressources.

use std::collections::HashSet;
use std::path::Path;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use async_trait::async_trait;
use serde_json::{json, Value};

use super::*;

const PAGE_HTML: &str = r#"<html><head><title>Lancement</title></head><body>
<div style="position:absolute;left:48px;top:120px"><p>Bonjour <b>Zoé</b></p>
<img alt="schéma" src="https://graph.microsoft.com/v1.0/me/onenote/resources/r1/$value"/></div></body></html>"#;

const INK: &str = r#"<inkml:ink xmlns:inkml="http://www.w3.org/2003/InkML"><inkml:definitions><inkml:context><inkml:inkSource><inkml:traceFormat><inkml:channel name="X"/><inkml:channel name="Y"/></inkml:traceFormat></inkml:inkSource></inkml:context></inkml:definitions><inkml:trace>0 0, 2540 0</inkml:trace></inkml:ink>"#;

#[derive(Default)]
struct FakeGraph {
    calls: Mutex<Vec<String>>,
}

#[async_trait]
impl GraphApi for FakeGraph {
    async fn list(&self, path: &str) -> crate::Result<Vec<Value>> {
        self.calls.lock().unwrap().push(format!("list {path}"));
        let path = path.split('?').next().unwrap_or_default();
        Ok(match path {
            "/me/onenote/notebooks" => vec![json!({ "id": "nb1", "displayName": "Travail" })],
            "/me/onenote/sectionGroups" => vec![json!({
                "id": "sg1", "displayName": "Projets", "parentNotebook": { "id": "nb1" }, "parentSectionGroup": null
            })],
            "/me/onenote/sections" => vec![
                json!({ "id": "s1", "displayName": "Atlas", "parentNotebook": { "id": "nb1" }, "parentSectionGroup": { "id": "sg1" } }),
                json!({ "id": "s2", "displayName": "Réunions", "parentNotebook": { "id": "nb1" }, "parentSectionGroup": null }),
            ],
            "/me/onenote/sections/s1/pages" => vec![
                // Désordre volontaire : l'ordre vient de `order`.
                json!({ "id": "p3", "title": "Détails", "level": 1, "order": 1, "createdDateTime": "2026-11-18T09:30:00Z" }),
                json!({ "id": "p1", "title": "Lancement", "level": 0, "order": 0, "createdDateTime": "2026-11-18T09:00:00Z" }),
                json!({ "id": "p4", "title": "Budget", "level": 0, "order": 2 }),
                json!({ "id": "p5", "title": "Annexe", "level": 1, "order": 3 }),
            ],
            other => panic!("liste inattendue : {other}"),
        })
    }

    async fn content(&self, page_id: &str) -> crate::Result<(String, String)> {
        self.calls.lock().unwrap().push(format!("content {page_id}"));
        Ok(if page_id == "p1" {
            let body = format!(
                "--Part\r\nContent-Type: text/html\r\n\r\n{PAGE_HTML}\r\n--Part\r\nContent-Type: application/inkml+xml\r\n\r\n{INK}\r\n--Part--\r\n"
            );
            ("multipart/related; boundary=Part".into(), body)
        } else {
            (
                "text/html".into(),
                format!("<html><head><title>{page_id}</title></head><body><p>Texte de {page_id}</p></body></html>"),
            )
        })
    }

    async fn download(&self, url: &str, dest: &Path) -> crate::Result<u64> {
        self.calls.lock().unwrap().push(format!("download {url}"));
        // Vraie capture portant une position GPS (suite partagée du nettoyage des métadonnées).
        std::fs::write(dest, crate::import_check::GPS_PNG).unwrap();
        Ok(crate::import_check::GPS_PNG.len() as u64)
    }
}

#[tokio::test]
async fn arbre_des_carnets() {
    let nodes = tree(&FakeGraph::default()).await.unwrap();
    let summary: Vec<_> = nodes
        .iter()
        .map(|n| (n.id.as_str(), n.kind, n.parent_id.as_deref()))
        .collect();
    assert_eq!(
        summary,
        [
            ("nb1", NodeKind::Notebook, None),
            ("sg1", NodeKind::SectionGroup, Some("nb1")),
            // Dans un groupe : son parent est le groupe, pas le carnet.
            ("s1", NodeKind::Section, Some("sg1")),
            ("s2", NodeKind::Section, Some("nb1")),
        ]
    );
}

#[tokio::test]
async fn import_d_une_section() {
    let graph = FakeGraph::default();
    let nodes = tree(&graph).await.unwrap();
    let dir = tempfile::tempdir().unwrap();
    let existing: HashSet<String> = [page_id("p4")].into();
    let seen = Mutex::new(Vec::new());
    let fetched = fetch(
        &graph,
        &ImportRequest {
            nodes,
            sections: vec!["s1".into()],
            existing,
        },
        dir.path(),
        &|p: Progress| seen.lock().unwrap().push((p.done, p.title)),
    )
    .await
    .unwrap();
    let by_id = |onenote: &str| fetched.pages.iter().find(|p| p.id == page_id(onenote)).unwrap();

    // Carnet → dossier, groupe → page parente, section → page parente qui liste ses pages.
    assert_eq!(by_id("nb1").kind, inkoi_core::PageKind::Folder);
    assert_eq!(by_id("nb1").parent_id, None);
    assert_eq!(by_id("sg1").parent_id.as_deref(), Some(page_id("nb1").as_str()));
    assert_eq!(by_id("sg1").content["content"][0]["attrs"]["title"], "Atlas");
    let section = by_id("s1");
    assert_eq!(section.parent_id.as_deref(), Some(page_id("sg1").as_str()));
    let links: Vec<_> = section.content["content"]
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["attrs"]["title"].as_str().unwrap())
        .collect();
    assert_eq!(links, ["Lancement", "Budget"]);
    // Sous-pages sous la page de niveau inférieur qui les précède.
    assert_eq!(by_id("p3").parent_id.as_deref(), Some(page_id("p1").as_str()));
    assert_eq!(by_id("p5").parent_id.as_deref(), Some(page_id("p4").as_str()));
    // Déjà importée : pas réécrite, mais ses sous-pages nouvelles la retrouvent.
    assert!(!fetched.pages.iter().any(|p| p.id == page_id("p4")));
    assert_eq!(fetched.report.skipped, 1);

    // Contenu : texte, image en pièce jointe citée par son nœud (ADR 0020), encre en dessin.
    let page = by_id("p1");
    let blocks = page.content["content"].as_array().unwrap();
    let types: Vec<_> = blocks.iter().map(|b| b["type"].as_str().unwrap()).collect();
    assert_eq!(types, ["paragraph", "image", "drawing"]);
    let picture = blocks[1]["attrs"]["attachment"].as_str().unwrap();
    assert!(
        picture.ends_with(".png") && inkoi_core::is_attachment_id(picture),
        "{picture}"
    );
    assert!(blocks[1]["attrs"].get("src").is_none(), "{}", blocks[1]);
    assert_eq!(page.created_at.unwrap().to_rfc3339(), "2026-11-18T09:00:00+00:00");
    // Un seul fichier : l'image, sous l'identifiant de son contenu ; le téléchargement provisoire
    // est effacé.
    // Enregistrée sans ses métadonnées (position GPS, appareil, auteur).
    crate::import_check::cleaned(dir.path(), picture);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    assert_eq!(fetched.report.attachments, 1);
    assert_eq!(seen.lock().unwrap().len(), 4);
    assert!(fetched.report.issues.is_empty(), "{:?}", fetched.report.issues);
    // Écrite comme par la commande : schéma 2 et journal au format 2, posés par le cœur.
    crate::import_check::schema_2(fetched.pages, &page_id("p1"));
}

#[test]
fn identifiants_stables() {
    assert_eq!(page_id("0-abc!1-2"), page_id("0-abc!1-2"));
    assert_ne!(page_id("0-abc!1-2"), page_id("0-abc!1-3"));
    assert_eq!(page_id("x").len(), 36);
}

#[test]
fn parties_d_une_reponse_multipart() {
    let parts = multipart(
        "multipart/related; boundary=\"b\"",
        "--b\r\nContent-Type: text/html\r\n\r\n<p>x</p>\r\n--b\r\nContent-Type: application/inkml+xml\r\n\r\n<ink/>\r\n--b--",
    );
    assert_eq!(
        parts,
        [
            ("text/html".into(), "<p>x</p>".into()),
            ("application/inkml+xml".into(), "<ink/>".into())
        ]
    );
    // Sans `boundary` : la réponse entière.
    assert_eq!(multipart("text/html", "<p>x</p>").len(), 1);
}

#[test]
fn reglages_sans_jeton_pour_l_interface() {
    let connector = OneNoteConnector::new();
    assert!(connector.configure(json!({ "clientId": "pas-un-guid" })).is_err());
    let id = "1b2c3d4e-0000-4000-8000-00000000abcd";
    connector.configure(json!({ "clientId": id.to_uppercase() })).unwrap();
    // L'interface ne peut pas apporter de compte.
    connector
        .configure(json!({ "clientId": id, "account": { "name": "pirate", "token": "vole" } }))
        .unwrap();
    assert_eq!(connector.config().unwrap()["connected"], false);

    // Au lancement : le compte enregistré (jeton relu du trousseau) revient.
    connector.restore(json!({ "clientId": id, "account": { "name": "zoe@exemple.fr", "token": "M.R3_secret" } }));
    let shown = connector.config().unwrap();
    assert_eq!(shown["connected"], true);
    assert_eq!(shown["account"]["hasToken"], true);
    assert!(!shown.to_string().contains("M.R3_secret"));
    // Changer d'application déconnecte.
    connector
        .configure(json!({ "clientId": "1b2c3d4e-0000-4000-8000-00000000ffff" }))
        .unwrap();
    assert_eq!(connector.config().unwrap()["connected"], false);
}

struct NoToken;

#[async_trait]
impl TokenSource for NoToken {
    async fn token(&self, _: bool) -> crate::Result<String> {
        Ok("jeton".into())
    }
}

#[tokio::test]
async fn le_jeton_ne_quitte_pas_graph() {
    let client = GraphClient::new(
        reqwest::Client::new(),
        Arc::new(NoToken),
        "https://graph.microsoft.com/v1.0",
        Arc::new(AtomicBool::new(false)),
    )
    .with_interval(std::time::Duration::ZERO);
    let dir = tempfile::tempdir().unwrap();
    let error = client
        .download("https://pirate.example/resources/1/$value", &dir.path().join("x"))
        .await
        .unwrap_err()
        .to_string();
    assert!(error.contains("hors de Microsoft Graph"), "{error}");
}

#[tokio::test]
async fn import_annule() {
    let cancel = Arc::new(AtomicBool::new(true));
    let client = GraphClient::new(
        reqwest::Client::new(),
        Arc::new(NoToken),
        "https://graph.microsoft.com/v1.0",
        cancel,
    );
    let error = client.list("/me/onenote/notebooks").await.unwrap_err();
    assert!(error.is(ErrorCode::Cancelled));
}
