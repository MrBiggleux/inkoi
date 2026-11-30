//! Pages OneNote fictives, au format de Microsoft Graph (`tests/fixtures/onenote/`).

use serde_json::Value;

use super::html::{convert, resources};
use super::inkml::drawing;
use crate::notion::blocks::{Assets, FileBlock, PageRef};
use crate::notion::IssueCode;

const PAGE: &str = include_str!("../../tests/fixtures/onenote/page.html");
const INK: &str = include_str!("../../tests/fixtures/onenote/ink.xml");

#[derive(Default)]
struct Files {
    issues: Vec<(IssueCode, String)>,
}

impl Assets for Files {
    fn page(&mut self, _: &str) -> Option<PageRef> {
        None
    }
    fn file(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        if href.contains("!1-2") {
            return Some(FileBlock::Image {
                src: "data:image/png;base64,AA==".into(),
            });
        }
        href.contains("!1-3").then(|| FileBlock::Attachment {
            id: "a1".into(),
            name: label.into(),
            mime: "application/vnd.ms-excel".into(),
            size: 2048,
        })
    }
    fn issue(&mut self, code: IssueCode, detail: String) {
        self.issues.push((code, detail));
    }
}

fn types(blocks: &[Value]) -> Vec<&str> {
    blocks.iter().map(|b| b["type"].as_str().unwrap()).collect()
}

fn plain(node: &Value) -> String {
    node["text"].as_str().unwrap_or_default().to_owned()
        + &node["content"]
            .as_array()
            .into_iter()
            .flatten()
            .map(plain)
            .collect::<String>()
}

#[test]
fn ressources_de_la_page() {
    let found = resources(PAGE);
    assert_eq!(found.len(), 2);
    // Pleine résolution plutôt que l'aperçu.
    assert!(found[0].url.ends_with("!1-2/$value"));
    assert!(found[0].image);
    assert_eq!(found[0].name, "Schéma de l'architecture");
    assert_eq!(found[1].name, "budget.xlsx");
    assert!(!found[1].image);
}

#[test]
fn page_ramenee_au_flux() {
    let mut files = Files::default();
    let page = convert(PAGE, &mut files);
    assert_eq!(page.title, "Réunion de lancement");
    assert_eq!(page.created.as_deref(), Some("2026-11-18T09:30:00.0000000"));
    // Conteneur du haut d'abord, puis celui de droite (même hauteur), puis celui du bas.
    assert_eq!(
        types(&page.blocks),
        [
            "heading",
            "paragraph",
            "paragraph",
            "bulletList",
            "orderedList",
            "image",
            "attachment",
            "linkPreview",
            "paragraph",
            "heading",
            "taskList",
            "table"
        ]
    );
    let b = &page.blocks;
    assert_eq!(b[0]["attrs"]["level"], 1);
    assert_eq!(plain(&b[1]), "Lancement du projet Atlas, voir le site.");
    let link = b[1]["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["text"] == "le site")
        .unwrap();
    assert_eq!(link["marks"][0]["attrs"]["href"], "https://exemple.org/atlas");
    assert_eq!(plain(&b[2]), "⭐ Budget à valider");
    // Sous-liste dans le second élément, surlignage gardé.
    let second = &b[3]["content"][1];
    assert_eq!(second["content"][1]["type"], "bulletList");
    assert_eq!(second["content"][0]["content"][0]["marks"][0]["type"], "highlight");
    assert_eq!(b[5]["attrs"]["src"], "data:image/png;base64,AA==");
    assert_eq!(b[6]["attrs"]["name"], "budget.xlsx");
    assert_eq!(b[7]["attrs"]["url"], "https://www.youtube.com/watch?v=abc123");
    assert_eq!(plain(&b[8]), "Note en marge");
    let tasks = b[10]["content"].as_array().unwrap();
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0]["attrs"]["checked"], false);
    assert_eq!(tasks[1]["attrs"]["checked"], true);
    assert_eq!(tasks[0]["content"][0]["content"][1]["marks"][0]["type"], "bold");
    let rows = b[11]["content"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(plain(&rows[1]["content"][1]), "Lundi");
    assert!(files.issues.is_empty(), "{:?}", files.issues);
}

#[test]
fn image_introuvable_au_rapport() {
    // Image distante que l'import n'a pas pu enregistrer : elle garde son adresse (aucune perte,
    // ADR 0020 §2) et le rapport la nomme.
    let html = r#"<html><body><div><img alt="photo" src="https://graph.microsoft.com/x/resources/9/$value"/></div></body></html>"#;
    let mut files = Files::default();
    let page = convert(html, &mut files);
    assert_eq!(page.blocks.len(), 1);
    assert_eq!(page.blocks[0]["type"], "image");
    assert_eq!(
        page.blocks[0]["attrs"]["src"],
        "https://graph.microsoft.com/x/resources/9/$value"
    );
    assert_eq!(page.blocks[0]["attrs"]["alt"], "photo");
    assert_eq!(files.issues, [(IssueCode::RemoteImage, "photo".into())]);

    // Image incorporée dans le HTML : gardée telle quelle. Sans source lisible : signalée.
    let html = r#"<html><body><div><img alt="a" src="data:image/png;base64,iVBORw0KGgo="/><img alt="b" src="fichier-local.png"/></div></body></html>"#;
    let mut files = Files::default();
    let page = convert(html, &mut files);
    assert_eq!(page.blocks.len(), 1);
    assert_eq!(page.blocks[0]["attrs"]["src"], "data:image/png;base64,iVBORw0KGgo=");
    assert_eq!(files.issues, [(IssueCode::MissingFile, "b".into())]);
}

#[test]
fn encre_en_dessin() {
    let block = drawing(INK).expect("des traits");
    assert_eq!(block["type"], "drawing");
    let strokes = block["attrs"]["strokes"].as_array().unwrap();
    assert_eq!(strokes.len(), 2);
    // Noir : couleur automatique ; 2 540 himétriques = 96 px, à partir de la marge.
    assert_eq!(strokes[0]["color"], "currentColor");
    assert_eq!(strokes[0]["tool"], "pen");
    assert_eq!(strokes[0]["points"][0]["x"], 16.0);
    assert_eq!(strokes[0]["points"][1]["x"], 112.0);
    assert_eq!(strokes[0]["points"][1]["p"], 1.0);
    assert_eq!(strokes[0]["points"][0]["p"], 0.5);
    assert_eq!(strokes[1]["tool"], "highlighter");
    assert_eq!(strokes[1]["color"], "#ffff00");
    assert!(block["attrs"]["height"].as_f64().unwrap() >= 120.0);
}

#[test]
fn encre_absente_ou_illisible() {
    assert!(drawing("<inkml:ink xmlns:inkml=\"x\"></inkml:ink>").is_none());
    assert!(drawing("pas du XML <<<").is_none());
}

#[test]
fn chevron_dans_un_attribut() {
    let html = r#"<html><body><div><p title="a > b">Texte</p><object data-attachment="x>y.pdf" data="https://graph.microsoft.com/r/0-a!1-3/$value" /><p>Après</p></div></body></html>"#;
    let mut files = Files::default();
    let page = convert(html, &mut files);
    assert_eq!(types(&page.blocks), ["paragraph", "attachment", "paragraph"]);
    assert_eq!(page.blocks[1]["attrs"]["name"], "x>y.pdf");
}
