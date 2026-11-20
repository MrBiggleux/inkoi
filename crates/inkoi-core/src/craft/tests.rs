//! Export Craft fictif : dossiers, document avec sous-pages et fichiers, surlignage, encadré,
//! lien vers un document hors de l'export.

use std::io::{Cursor, Write};

use serde_json::Value;
use zip::write::SimpleFileOptions;

use super::*;
use crate::SqliteStore;

/// Plus petit PNG valable (1 × 1).
const PNG: &[u8] = &[
    0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 0x0D, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 1, 0, 0, 0, 1, 8,
    6, 0, 0, 0, 0x1F, 0x15, 0xC4, 0x89,
];

const ATLAS: &str = "# Projet Atlas\n\n\
Voir [Lancement](Atlas/Lancement.md) puis [Budget](Atlas/Budget.md).\n\n\
![Schéma](Atlas.assets/sch%C3%A9ma.png)\n\n\
Un point ==important== et `a == b` reste du code.\n\n\
<callout>Attention aux délais</callout>\n\n\
Document [ailleurs](craftdocs://open?blockId=abc&spaceId=def).\n";

fn zip_of(files: &[(&str, &[u8])]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

fn export() -> Vec<u8> {
    zip_of(&[
        ("Mon espace/Projets/Atlas.md", ATLAS.as_bytes()),
        // Sous-pages : ordre des liens d'Atlas (Lancement avant Budget), pas l'alphabet.
        ("Mon espace/Projets/Atlas/Budget.md", b"# Budget\n\n- [ ] Devis\n"),
        (
            "Mon espace/Projets/Atlas/Lancement.md",
            b"# Lancement\n\nRetour vers [Atlas](../Atlas.md).\n",
        ),
        ("Mon espace/Projets/Atlas.assets/sch\u{e9}ma.png", PNG),
        ("Mon espace/Projets/Atlas.assets/devis.pdf", b"%PDF-1.4"),
        // Sans titre de niveau 1 : le nom du fichier.
        ("Mon espace/Notes rapides.md", b"Une note sans titre.\n"),
        ("__MACOSX/Mon espace/._Notes rapides.md", b"x"),
    ])
}

fn text_of(value: &Value) -> String {
    let mut out = String::new();
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        if let Some(text) = node["text"].as_str() {
            out.push_str(text);
        }
        if let Some(children) = node["content"].as_array() {
            stack.extend(children.iter().rev());
        }
    }
    out
}

fn find<'a>(value: &'a Value, kind: &str) -> Vec<&'a Value> {
    let mut found = Vec::new();
    let mut stack = vec![value];
    while let Some(node) = stack.pop() {
        if node["type"] == kind {
            found.push(node);
        }
        stack.extend(node["content"].as_array().into_iter().flatten().rev());
    }
    found
}

#[test]
fn surlignage_hors_du_code() {
    assert_eq!(highlights("a ==b== c"), "a <mark>b</mark> c");
    assert_eq!(highlights("`x ==y==` ==z=="), "`x ==y==` <mark>z</mark>");
    assert_eq!(
        highlights("```\n==non==\n```\n==oui==\n"),
        "```\n==non==\n```\n<mark>oui</mark>\n"
    );
    // Pas de surlignage vide ni d'égalité seule.
    assert_eq!(highlights("a ==== b, c == d"), "a ==== b, c == d");
}

#[test]
fn export_craft_importe_sans_perte() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan(Cursor::new(export()), &HashSet::new())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    let pages = store.list_pages().unwrap();
    let by_title = |title: &str| {
        let summary = pages
            .iter()
            .find(|p| p.title == title)
            .unwrap_or_else(|| panic!("{title} absent"));
        store.get_page(&summary.id).unwrap()
    };

    // Dossiers de l'export, document parent de ses sous-pages.
    let folder = report.folder_id.clone().unwrap();
    let espace = by_title("Mon espace");
    assert_eq!(espace.kind, PageKind::Folder);
    assert_eq!(espace.parent_id.as_deref(), Some(folder.as_str()));
    let projets = by_title("Projets");
    assert_eq!(projets.parent_id.as_deref(), Some(espace.id.as_str()));
    let atlas = by_title("Projet Atlas");
    assert_eq!(atlas.parent_id.as_deref(), Some(projets.id.as_str()));
    let (lancement, budget) = (by_title("Lancement"), by_title("Budget"));
    assert_eq!(lancement.parent_id.as_deref(), Some(atlas.id.as_str()));
    assert!(lancement.position < budget.position);
    assert_eq!(by_title("Notes rapides").parent_id.as_deref(), Some(espace.id.as_str()));

    // Contenu : liens de page, image incorporée, fichier non cité joint, surlignage, encadré.
    let mentions: Vec<_> = find(&atlas.content, "pageMention")
        .iter()
        .map(|m| m["attrs"]["pageId"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(mentions, [lancement.id.clone(), budget.id.clone()]);
    assert_eq!(
        find(&lancement.content, "pageMention")[0]["attrs"]["pageId"],
        atlas.id.as_str()
    );
    let images = find(&atlas.content, "image");
    assert!(images[0]["attrs"]["src"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));
    let attachments = find(&atlas.content, "attachment");
    assert_eq!(attachments.len(), 1);
    assert_eq!(attachments[0]["attrs"]["name"], "devis.pdf");
    assert_eq!(report.attachments, 1);
    let marked = atlas.content.to_string();
    assert!(marked.contains("highlight"), "surlignage perdu : {marked}");
    assert!(text_of(&atlas.content).contains("a == b"));
    assert!(!text_of(&atlas.content).contains("==important=="));
    assert_eq!(text_of(find(&atlas.content, "callout")[0]), "Attention aux délais");
    assert!(text_of(&atlas.content).contains("ailleurs"));

    // Rapport : lien hors de l'export et fichier non cité.
    let codes: Vec<_> = report.issues.iter().map(|i| i.code).collect();
    assert!(codes.contains(&IssueCode::UnresolvedLink), "{codes:?}");
    assert!(codes.contains(&IssueCode::OrphanFile), "{codes:?}");

    // Second import : rien n'est dupliqué.
    let count = store.list_pages().unwrap().len();
    let again = plan(Cursor::new(export()), &pages.iter().map(|p| p.id.clone()).collect())
        .unwrap()
        .commit(&store, dir.path(), "Importé de Craft")
        .unwrap();
    assert_eq!((again.pages, again.skipped, again.attachments), (0, 4, 0), "{again:#?}");
    assert_eq!(store.list_pages().unwrap().len(), count);
}

#[test]
fn document_markdown_seul() {
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let report = plan_markdown(
        "C:\\Exports\\Idées.md",
        "# Idées\n\n==Vite== !\n".as_bytes(),
        &HashSet::new(),
    )
    .unwrap()
    .commit(&store, dir.path(), "Importé de Craft")
    .unwrap();
    assert_eq!(report.pages, 1);
    let page = store
        .list_pages()
        .unwrap()
        .into_iter()
        .find(|p| p.title == "Idées")
        .unwrap();
    assert!(store
        .get_page(&page.id)
        .unwrap()
        .content
        .to_string()
        .contains("highlight"));
}

#[test]
fn fichiers_refuses() {
    let none = HashSet::new();
    assert!(matches!(
        plan(Cursor::new(b"pas un zip".to_vec()), &none),
        Err(NotionError::NotAnExport)
    ));
    // Un export Notion en CSV seul n'est pas un export Craft.
    let csv = zip_of(&[("Base.csv", b"Nom\nA\n")]);
    assert!(matches!(plan(Cursor::new(csv), &none), Err(NotionError::NotAnExport)));
}
