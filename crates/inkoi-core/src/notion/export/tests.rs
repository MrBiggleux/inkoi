use std::io::{Cursor, Write};
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde_json::Value;
use zip::write::SimpleFileOptions;

use super::*;
use crate::import::images::check;
use crate::notion::IssueCode;

const ESPACE: &str = "11111111-1111-1111-1111-111111111111";
const REUNION: &str = "22222222-2222-2222-2222-222222222222";
const TACHES: &str = "33333333-3333-3333-3333-333333333333";
const DEMO: &str = "44444444-4444-4444-4444-444444444444";
const NOTES: &str = "66666666-6666-6666-6666-666666666666";
const ANCIEN: &str = "77777777-7777-7777-7777-777777777777";

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/notion-export")
}

fn files_of(dir: &Path, prefix: &str, out: &mut Vec<(String, Vec<u8>)>) {
    let mut entries: Vec<_> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap()).collect();
    entries.sort_by_key(|e| e.file_name());
    for entry in entries {
        let name = format!("{prefix}{}", entry.file_name().to_string_lossy());
        if entry.file_type().unwrap().is_dir() {
            files_of(&entry.path(), &format!("{name}/"), out);
        } else {
            out.push((name, std::fs::read(entry.path()).unwrap()));
        }
    }
}

fn zip_of(files: &[(String, Vec<u8>)]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    for (name, data) in files {
        zip.start_file(name.as_str(), SimpleFileOptions::default()).unwrap();
        zip.write_all(data).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

/// L'export fictif en un seul ZIP.
fn export_zip() -> Vec<u8> {
    let mut files = Vec::new();
    files_of(&fixture(), "", &mut files);
    zip_of(&files)
}

/// Le même, découpé en deux parties imbriquées, comme un gros export Notion.
fn split_export_zip() -> Vec<u8> {
    let mut files = Vec::new();
    files_of(&fixture(), "", &mut files);
    let (first, second): (Vec<_>, Vec<_>) = files.into_iter().partition(|(name, _)| name.starts_with("Espace"));
    zip_of(&[
        ("Export-abc-Part-1.zip".into(), zip_of(&first)),
        ("Export-abc-Part-2.zip".into(), zip_of(&second)),
    ])
}

fn temp_dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("notylus-notion-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn texts(store: &SqliteStore) -> String {
    store
        .all_pages()
        .unwrap()
        .iter()
        .map(|p| format!("{}\n{}", p.title, b::plain_text(&p.content)))
        .collect::<Vec<_>>()
        .join("\n")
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

fn check_fixture(store: &SqliteStore, files: &Path, report: &NotionReport) {
    assert_eq!(
        (
            report.pages,
            report.databases,
            report.rows,
            report.attachments,
            report.skipped
        ),
        // Trois pièces jointes : deux fichiers, et l'image de la réunion (ADR 0020).
        (7, 1, 4, 3, 0),
        "{report:#?}"
    );
    let folder = report.folder_id.clone().unwrap();
    let mut codes: Vec<(IssueCode, &str)> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    codes.sort_by_key(|(code, _)| format!("{code:?}"));
    assert_eq!(
        codes,
        [
            (IssueCode::HtmlKept, "<video src=\"demo.mp4\">"),
            (IssueCode::OrphanFile, "annexe.txt"),
            (
                IssueCode::UnresolvedLink,
                "Page disparue 88888888888888888888888888888888.md"
            ),
        ]
    );

    // Arborescence : dossier d'import > Espace (icône tirée du titre) et Archives.
    let espace = store.get_page(ESPACE).unwrap();
    assert_eq!(
        (espace.title.as_str(), espace.icon.as_deref()),
        ("Espace de travail", Some("🚀"))
    );
    assert_eq!(espace.parent_id.as_deref(), Some(folder.as_str()));
    let pages = store.list_pages().unwrap();
    let mut children: Vec<_> = pages
        .iter()
        .filter(|p| p.parent_id.as_deref() == Some(ESPACE))
        .collect();
    children.sort_by(|a, b| a.position.total_cmp(&b.position));
    // Rangées comme les liens de la page Notion.
    assert_eq!(
        children.iter().map(|p| p.title.as_str()).collect::<Vec<_>>(),
        ["Réunion d'équipe", "Tâches", "Notes techniques"]
    );
    let archives = pages.iter().find(|p| p.title == "Archives").unwrap();
    assert_eq!(archives.kind, PageKind::Folder);
    assert_eq!(archives.parent_id.as_deref(), Some(folder.as_str()));
    assert_eq!(
        store.get_page(ANCIEN).unwrap().parent_id.as_deref(),
        Some(archives.id.as_str())
    );

    // Liens réécrits vers les pages importées.
    let links = find(&espace.content, "pageLink");
    assert_eq!(links.len(), 2);
    assert_eq!(links[0]["attrs"]["pageId"], REUNION);
    assert_eq!(find(&espace.content, "databaseView")[0]["attrs"]["pageId"], TACHES);
    assert_eq!(find(&espace.content, "pageMention")[0]["attrs"]["pageId"], ANCIEN);
    let ancien = store.get_page(ANCIEN).unwrap();
    assert_eq!(find(&ancien.content, "pageMention")[0]["attrs"]["pageId"], ESPACE);

    // Réunion : image en pièce jointe citée par son nœud, fichiers copiés, ligne sans page → sa base.
    let reunion = store.get_page(REUNION).unwrap();
    let image = find(&reunion.content, "image")[0];
    let id = check::attached(image);
    assert!(id.ends_with(".png") && files.join(id).exists(), "{id}");
    assert!(!reunion.content.to_string().contains("data:"), "{}", reunion.content);
    check::schema_2(store, REUNION);
    assert_eq!(image["attrs"]["caption"], "Tableau blanc de la réunion");
    let attachments = find(&reunion.content, "attachment");
    assert_eq!(attachments.len(), 2);
    for attachment in &attachments {
        let id = attachment["attrs"]["id"].as_str().unwrap();
        assert!(files.join(id).exists(), "{id}");
    }
    assert_eq!(attachments[0]["attrs"]["name"], "compte-rendu.pdf");
    assert_eq!(attachments[1]["attrs"]["name"], "annexe.txt");
    let mentions: Vec<&Value> = find(&reunion.content, "pageMention");
    assert_eq!(mentions[0]["attrs"]["pageId"], DEMO);
    assert_eq!(mentions[1]["attrs"]["pageId"], TACHES);
    let tasks = find(&reunion.content, "taskItem");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0]["attrs"]["checked"], true);

    // Base : lignes de `_all.csv`, colonnes typées ; la ligne avec du contenu a sa page.
    let base = store.get_page(TACHES).unwrap();
    assert_eq!(base.kind, PageKind::Database);
    let types: Vec<&str> = base.content["properties"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["type"].as_str().unwrap())
        .collect();
    assert_eq!(types, ["title", "select", "multiSelect", "date", "checkbox", "number"]);
    assert_eq!(base.content["rows"].as_array().unwrap().len(), 4);
    let demo = store.get_page(DEMO).unwrap();
    assert_eq!(demo.parent_id.as_deref(), Some(TACHES));
    let demo_text = b::plain_text(&demo.content);
    assert!(demo_text.starts_with("Penser à répéter"), "{demo_text}");
    assert!(!demo_text.contains("Statut"));
    assert!(store.get_page("55555555-5555-5555-5555-555555555555").is_err());

    // Notes : encadré, dépliant, code, équation, tableau.
    let notes = store.get_page(NOTES).unwrap();
    for kind in [
        "callout",
        "details",
        "codeBlock",
        "mathBlock",
        "table",
        "horizontalRule",
    ] {
        assert_eq!(find(&notes.content, kind).len(), 1, "{kind}");
    }

    // Aucune perte de texte.
    let all = texts(store);
    for phrase in [
        "Rien ici n'est réel",
        "salle Ganymède",
        "Questions diverses",
        "avec l'équipe qualité",
        "Prochaine réunion dans deux semaines.",
        "Importer l'export fictif",
        "Les identifiants Notion sont gardés",
        "Détails de l'algorithme",
        "parents d'abord",
        "println!(\"Bonjour\");",
        "Pris en charge",
        "<video src=\"demo.mp4\"></video>",
        "Page disparue",
        "Fin des notes.",
        "Un projet terminé.",
    ] {
        assert!(all.contains(phrase), "texte perdu : {phrase}");
    }
}

#[test]
fn export_fictif_importe_sans_perte() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(export_zip())).unwrap();
    check_fixture(&store, &files, &report);

    // Second import : rien n'est dupliqué ni écrasé, aucun dossier vide.
    let count = store.list_pages().unwrap().len();
    let again = import_export(&store, &files, "Importé de Notion", Cursor::new(export_zip())).unwrap();
    assert_eq!((again.pages, again.skipped, again.attachments), (0, 6, 0), "{again:#?}");
    assert_eq!(again.folder_id, None);
    assert_eq!(store.list_pages().unwrap().len(), count);
    std::fs::remove_dir_all(files).unwrap();
}

#[test]
fn export_decoupe_en_zip_imbriques() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(split_export_zip())).unwrap();
    check_fixture(&store, &files, &report);
    std::fs::remove_dir_all(files).unwrap();
}

#[test]
fn fichiers_refuses() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let not_zip = Cursor::new(b"pas un zip".to_vec());
    assert!(matches!(
        import_export(&store, &files, "x", not_zip),
        Err(NotionError::NotAnExport)
    ));
    let only_image = Cursor::new(zip_of(&[("photo.png".into(), vec![1, 2, 3])]));
    assert!(matches!(
        import_export(&store, &files, "x", only_image),
        Err(NotionError::NotAnExport)
    ));
    assert!(store.list_pages().unwrap().is_empty());
    std::fs::remove_dir_all(files).unwrap();
}

/// Un ZIP joint par l'utilisateur (sans page dedans) reste une pièce jointe.
#[test]
fn zip_joint_garde_tel_quel() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let inner = zip_of(&[("photo.png".into(), vec![1, 2, 3])]);
    let export = zip_of(&[
        (
            "Page 0123456789abcdef0123456789abcdef.md".into(),
            b"# Page\n\n[sources.zip](Page%200123456789abcdef0123456789abcdef/sources.zip)\n".to_vec(),
        ),
        ("Page 0123456789abcdef0123456789abcdef/sources.zip".into(), inner),
    ]);
    let report = import_export(&store, &files, "x", Cursor::new(export)).unwrap();
    assert_eq!((report.pages, report.attachments), (1, 1));
    let page = store.get_page("01234567-89ab-cdef-0123-456789abcdef").unwrap();
    assert_eq!(find(&page.content, "attachment")[0]["attrs"]["mime"], "application/zip");
    std::fs::remove_dir_all(files).unwrap();
}

/// Image écrite dans le Markdown d'un export, en `data:` : une pièce jointe citée par son nœud.
#[test]
fn image_ecrite_dans_le_markdown_en_piece_jointe() {
    use base64::Engine;
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    // Vraie capture portant une position GPS : jointe sans ses métadonnées (ADR 0020 §2).
    let png = check::GPS_PNG;
    let data = base64::engine::general_purpose::STANDARD.encode(png);
    let export = zip_of(&[(
        "Page 0123456789abcdef0123456789abcdef.md".into(),
        format!("# Page\n\n![Schéma](data:image/png;base64,{data})\n").into_bytes(),
    )]);
    let report = import_export(&store, &files, "x", Cursor::new(export)).unwrap();
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    let id = "01234567-89ab-cdef-0123-456789abcdef";
    let page = store.get_page(id).unwrap();
    let image = check::attached(find(&page.content, "image")[0]);
    check::cleaned(&files, image, check::CLEAN_PNG);
    check::schema_2(&store, id);
    std::fs::remove_dir_all(files).unwrap();
}

/// Export synthétique de 1 000 pages (critère de #200 : moins de 10 s). Mesure :
/// `cargo test --release -p inkoi-core mille_pages -- --nocapture`.
#[test]
fn mille_pages() {
    let mut files = Vec::new();
    for n in 0..1000u32 {
        let id = format!("{n:032x}");
        // Lien vers la page précédente du même dossier.
        let previous = match n % 100 {
            0 => "https://exemple.org".to_owned(),
            _ => format!("Page%20{}%20{:032x}.md", n - 1, n - 1),
        };
        let body = format!(
            "# Page {n}\n\nIntroduction de la page **{n}**, avec un [lien]({previous}).\n\n## Liste\n\n- un\n- deux\n- [ ] tâche\n\n| A | B |\n| --- | --- |\n| {n} | x |\n\n```js\nconsole.log({n});\n```\n"
        );
        let dir = format!("Dossier {} {:032x}", n / 100, 100_000 + n / 100);
        files.push((format!("{dir}/Page {n} {id}.md"), body.into_bytes()));
    }
    let export = zip_of(&files);
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = temp_dir();
    let start = Instant::now();
    let report = import_export(&store, &dir, "Importé de Notion", Cursor::new(export)).unwrap();
    let elapsed = start.elapsed();
    println!("1 000 pages importées en {elapsed:?}");
    assert_eq!(report.pages, 1010);
    assert!(
        report.issues.is_empty(),
        "{:?}",
        &report.issues[..3.min(report.issues.len())]
    );
    let limit = if cfg!(debug_assertions) { 60 } else { 10 };
    assert!(elapsed.as_secs() < limit, "{elapsed:?}");
    std::fs::remove_dir_all(dir).unwrap();
}

/// Noms de fichiers en UTF-8 sans l'indicateur qui le dit (Info-ZIP, certains exports Notion) :
/// lus en UTF-8 quand ils en sont, pas en CP437.
#[test]
fn noms_utf8_sans_indicateur() {
    let page = "# Page\n\n[Réunion](R%C3%A9union%200123456789abcdef0123456789abcdee.md)\n"
        .as_bytes()
        .to_vec();
    let mut export = zip_of(&[
        ("Page 0123456789abcdef0123456789abcdef.md".into(), page),
        (
            "RQQunion 0123456789abcdef0123456789abcdee.md".into(),
            b"# R\xc3\xa9union\n".to_vec(),
        ),
    ]);
    // Même longueur en octets : seul le nom change, l'indicateur UTF-8 reste absent.
    let (from, to) = (b"RQQunion".as_slice(), "Réunion".as_bytes());
    let mut index = 0;
    while let Some(found) = export[index..].windows(from.len()).position(|w| w == from) {
        export[index + found..index + found + from.len()].copy_from_slice(to);
        index += found + from.len();
    }
    let store = SqliteStore::open_in_memory().unwrap();
    let dir = temp_dir();
    let report = import_export(&store, &dir, "x", Cursor::new(export)).unwrap();
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    let page = store.get_page("01234567-89ab-cdef-0123-456789abcdef").unwrap();
    assert_eq!(find(&page.content, "pageLink")[0]["attrs"]["title"], "Réunion");
    std::fs::remove_dir_all(dir).unwrap();
}
