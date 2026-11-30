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
/// Ligne « Relire le plan », sans corps.
const RELIRE: &str = "55555555-5555-5555-5555-555555555555";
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

/// Texte de toutes les pages, et du contenu des lignes de chaque base (lot R1.5 : le corps d'une
/// ligne y est).
fn texts(store: &SqliteStore) -> String {
    let mut texts = Vec::new();
    for page in store.all_pages().unwrap() {
        texts.push(format!("{}\n{}", page.title, b::plain_text(&page.content)));
        if page.kind == PageKind::Database {
            let mut rows: Vec<_> = store.row_contents(&page.id).unwrap().into_iter().collect();
            rows.sort_by(|a, b| a.0.cmp(&b.0));
            texts.extend(rows.into_iter().map(|(_, content)| b::plain_text(&content)));
        }
    }
    texts.join("\n")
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
        // Trois pièces jointes : deux fichiers, et l'image de la réunion (ADR 0020). Six pages : le
        // corps d'une ligne va dans sa ligne (lot R1.5), plus dans un document à part.
        (6, 1, 4, 3, 0),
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
    // Les deux lignes citées : chaque mention mène à la ligne, dans sa base (lot R1.5).
    let mentions: Vec<&Value> = find(&reunion.content, "pageMention");
    assert_eq!(
        (&mentions[0]["attrs"]["pageId"], &mentions[0]["attrs"]["rowId"]),
        (&Value::from(TACHES), &Value::from(DEMO))
    );
    assert_eq!(
        (&mentions[1]["attrs"]["pageId"], &mentions[1]["attrs"]["rowId"]),
        (&Value::from(TACHES), &Value::from(RELIRE))
    );
    let tasks = find(&reunion.content, "taskItem");
    assert_eq!(tasks.len(), 2);
    assert_eq!(tasks[0]["attrs"]["checked"], true);

    // Base : lignes de `_all.csv`, colonnes typées ; le corps d'une ligne est son contenu, et elle
    // prend l'identifiant Notion de son fichier (lot R1.5, ADR 0021 §6).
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
    assert!(store.get_page(DEMO).is_err(), "plus de document à part pour la ligne");
    let demo = store.row_content(TACHES, DEMO).unwrap().expect("corps de la ligne");
    let demo_text = b::plain_text(&demo);
    assert!(demo_text.starts_with("Penser à répéter"), "{demo_text}");
    assert!(!demo_text.contains("Statut"));
    // Ligne sans corps : retrouvée elle aussi, sans contenu ni page.
    assert_eq!(store.row_content(TACHES, RELIRE).unwrap(), None);
    assert!(store.get_page(RELIRE).is_err());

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
    // Cinq pages gardées (le dossier n'en est pas une) ; la ligne et son corps restent dans la base.
    assert_eq!((again.pages, again.skipped, again.attachments), (0, 5, 0), "{again:#?}");
    assert!(store.get_page(DEMO).is_err());
    assert_eq!(again.folder_id, None);
    assert_eq!(store.list_pages().unwrap().len(), count);
    std::fs::remove_dir_all(files).unwrap();
}

/// Lot R1.5 (ADR 0021 §6), réimport (C10.3) : le document qu'un import d'avant avait fait du corps
/// d'une ligne n'est ni déplacé ni supprimé, et les liens vers la ligne y mènent toujours. La
/// base, nouvelle, a ses lignes ; celle-ci prend l'identifiant du document, sans son corps.
#[test]
fn un_document_de_ligne_d_un_import_d_avant_reste_ou_il_est() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let old = ImportedPage {
        id: DEMO.into(),
        parent_id: None,
        title: "Préparer la démo".into(),
        icon: None,
        cover: None,
        kind: PageKind::Document,
        content: b::doc(vec![b::paragraph(vec![b::text("Corps d'avant", &[])])]),
        schema: crate::content::FIRST_SCHEMA,
        position: 1.0,
        created_at: None,
        updated_at: None,
    };
    let folder = import::ImportFolder {
        title: "Import d'avant",
        icon: "📥",
        space: None,
    };
    import::write_pages(&store, vec![old], folder).unwrap();
    let before = store.get_page(DEMO).unwrap();

    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(export_zip())).unwrap();
    // Le document est gardé tel quel, à sa place ; il compte parmi les pages déjà là.
    let after = store.get_page(DEMO).unwrap();
    assert_eq!(
        (after.parent_id, after.content, after.title),
        (before.parent_id, before.content, before.title)
    );
    assert_eq!(report.skipped, 1);
    // La ligne a l'identifiant Notion, sans le corps resté dans le document.
    let rows = store.get_page(TACHES).unwrap().content["rows"].clone();
    assert!(rows.as_array().unwrap().iter().any(|r| r["id"] == DEMO));
    assert_eq!(store.row_content(TACHES, DEMO).unwrap(), None);
    // La réunion cite toujours le document.
    let reunion = store.get_page(REUNION).unwrap();
    assert_eq!(find(&reunion.content, "pageMention")[0]["attrs"]["pageId"], DEMO);
    assert!(find(&reunion.content, "pageMention")[0]["attrs"].get("rowId").is_none());
    std::fs::remove_dir_all(files).unwrap();
}

/// Lot R1.5 : l'emoji en tête du titre d'une ligne devient son icône (fichier ou cellule) ; deux
/// lignes de même titre prennent chacune le corps de son fichier, dans l'ordre.
#[test]
fn icone_et_corps_des_lignes_par_leur_titre() {
    let base = "Lectures aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    let file = |name: &str, text: &str| (format!("{base}/{name}.md"), text.as_bytes().to_vec());
    let zip = zip_of(&[
        (
            format!("{base}.csv"),
            "Nom,Lu\n🎤 Répétition,Yes\nPlan,No\nPlan,Yes\n".as_bytes().to_vec(),
        ),
        file(
            "Répétition bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
            "# 🎤 Répétition\n\nLu: Yes\n\nScène deux.\n\n![Décor](R%C3%A9p%C3%A9tition%20bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/decor.png)\n\n[plan.pdf](R%C3%A9p%C3%A9tition%20bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/plan.pdf)\n",
        ),
        (
            format!("{base}/Répétition bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/decor.png"),
            check::GPS_PNG.to_vec(),
        ),
        // Relecture de la PR 523, point 4 : un PDF lié dans le corps, un fichier que rien ne cite
        // dans le dossier de la ligne. Les deux vont avec la ligne.
        (
            format!("{base}/Répétition bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/plan.pdf"),
            b"%PDF-1.7 plan".to_vec(),
        ),
        (
            format!("{base}/Répétition bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/annexe.txt"),
            b"annexe".to_vec(),
        ),
        file("Plan cccccccccccccccccccccccccccccccc", "# Plan\n\nLu: No\n\nPremier plan.\n"),
        file("Plan dddddddddddddddddddddddddddddddd", "# Plan\n\nLu: Yes\n\nSecond plan.\n"),
    ]);
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(zip)).unwrap();
    // Une page (la base) ; l'image, le PDF lié et le fichier que rien ne cite, du dossier d'une
    // ligne, sont gardés en pièces jointes de la ligne.
    assert_eq!(
        (report.pages, report.rows, report.attachments),
        (1, 3, 3),
        "{report:#?}"
    );
    let id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let content = store.get_page(id).unwrap().content;
    let title = content["properties"][0]["id"].as_str().unwrap().to_owned();
    let rows: Vec<(String, String, Value)> = content["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            let id = r["id"].as_str().unwrap().to_owned();
            (r["cells"][&title].as_str().unwrap().to_owned(), id, r["icon"].clone())
        })
        .collect();
    assert_eq!(
        rows,
        [
            (
                "Répétition".into(),
                "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb".into(),
                Value::from("🎤")
            ),
            (
                "Plan".into(),
                "cccccccc-cccc-cccc-cccc-cccccccccccc".into(),
                Value::Null
            ),
            (
                "Plan".into(),
                "dddddddd-dddd-dddd-dddd-dddddddddddd".into(),
                Value::Null
            ),
        ]
    );
    let body = |row: &str| b::plain_text(&store.row_content(id, row).unwrap().unwrap());
    assert!(body("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb").starts_with("Scène deux."));
    let scene = store
        .row_content(id, "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb")
        .unwrap()
        .unwrap();
    let image = check::attached(find(&scene, "image")[0]);
    assert!(files.join(image).exists(), "{image}");
    let joined: Vec<&str> = find(&scene, "attachment")
        .iter()
        .map(|a| {
            assert!(files.join(a["attrs"]["id"].as_str().unwrap()).exists(), "{a}");
            a["attrs"]["name"].as_str().unwrap()
        })
        .collect();
    assert_eq!(joined, ["plan.pdf", "annexe.txt"]);
    assert_eq!(body("cccccccc-cccc-cccc-cccc-cccccccccccc"), "Premier plan.");
    assert_eq!(body("dddddddd-dddd-dddd-dddd-dddddddddddd"), "Second plan.");
    std::fs::remove_dir_all(files).unwrap();
}

/// Petit export d'une base « Animes » : son CSV et les fichiers de ses lignes.
const ANIMES: &str = "Animes aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const ANIMES_ID: &str = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

fn animes(csv: &str, files: &[(&str, &str)]) -> Vec<u8> {
    let mut entries = vec![(format!("{ANIMES}.csv"), csv.as_bytes().to_vec())];
    entries.extend(
        files
            .iter()
            .map(|(name, text)| (format!("{ANIMES}/{name}.md"), text.as_bytes().to_vec())),
    );
    zip_of(&entries)
}

/// (titre, identifiant, icône, texte du contenu) de chaque ligne de la base « Animes ».
fn animes_rows(store: &SqliteStore) -> Vec<(String, String, Value, String)> {
    let content = store.get_page(ANIMES_ID).unwrap().content;
    let title = content["properties"][0]["id"].as_str().unwrap().to_owned();
    content["rows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| {
            let id = r["id"].as_str().unwrap().to_owned();
            let body = store
                .row_content(ANIMES_ID, &id)
                .unwrap()
                .map(|c| b::plain_text(&c))
                .unwrap_or_default();
            (
                r["cells"][&title].as_str().unwrap_or_default().to_owned(),
                id,
                r["icon"].clone(),
                body,
            )
        })
        .collect()
}

/// Relecture de la PR 523, point 1 : un export plus récent d'une base déjà importée. La ligne
/// ajoutée depuis, et celle qui était vide et a reçu un corps depuis, gardent leur corps : une
/// page sous la base, comme avant le lot, et le rapport le dit. La ligne déjà importée avec son
/// corps n'est pas dupliquée.
#[test]
fn export_plus_recent_le_corps_des_lignes_nouvelles_est_garde() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let first = animes(
        "Nom,Note\nAkira,5\nMonster,3\n",
        &[
            (
                "Akira bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                "# Akira\n\nNote: 5\n\nCorps Akira.\n",
            ),
            ("Monster dddddddddddddddddddddddddddddddd", "# Monster\n\nNote: 3\n"),
        ],
    );
    import_export(&store, &files, "Importé de Notion", Cursor::new(first)).unwrap();
    let second = zip_of(&[
        (
            format!("{ANIMES}.csv"),
            b"Nom,Note\nAkira,5\nMonster,3\nBerserk,4\n".to_vec(),
        ),
        (
            format!("{ANIMES}/Akira bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.md"),
            b"# Akira\n\nNote: 5\n\nCorps Akira.\n".to_vec(),
        ),
        (
            format!("{ANIMES}/Monster dddddddddddddddddddddddddddddddd.md"),
            "# Monster\n\nNote: 3\n\nCorps écrit depuis.\n".as_bytes().to_vec(),
        ),
        (
            format!("{ANIMES}/Berserk cccccccccccccccccccccccccccccccc.md"),
            b"# Berserk\n\nNote: 4\n\nCorps Berserk.\n\n![x](Berserk%20cccccccccccccccccccccccccccccccc/x.png)\n"
                .to_vec(),
        ),
        (
            format!("{ANIMES}/Berserk cccccccccccccccccccccccccccccccc/x.png"),
            check::GPS_PNG.to_vec(),
        ),
    ]);
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(second)).unwrap();
    let berserk = store.get_page("cccccccc-cccc-cccc-cccc-cccccccccccc").unwrap();
    assert_eq!(berserk.parent_id.as_deref(), Some(ANIMES_ID));
    assert!(b::plain_text(&berserk.content).contains("Corps Berserk"));
    assert!(files.join(check::attached(find(&berserk.content, "image")[0])).exists());
    let monster = store.get_page("dddddddd-dddd-dddd-dddd-dddddddddddd").unwrap();
    assert!(b::plain_text(&monster.content).contains("Corps écrit depuis"));
    assert!(
        store.get_page("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb").is_err(),
        "Akira, déjà dans sa ligne"
    );
    let mut said: Vec<(IssueCode, &str)> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    said.sort_by_key(|(_, d)| d.to_string());
    assert_eq!(
        said,
        [(IssueCode::RowAsPage, "Berserk"), (IssueCode::RowAsPage, "Monster")]
    );
    std::fs::remove_dir_all(files).unwrap();
}

/// Relecture de la PR 523, point 2 : « Foo » et « 🎬 Foo » dans la même base, mêmes propriétés.
/// Le titre entier, emoji compris, relie d'abord ; chaque ligne garde son corps, son identifiant
/// et son icône, sans rien d'ambigu au rapport.
#[test]
fn le_titre_entier_relie_avant_le_titre_sans_emoji() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    let zip = animes(
        "Nom,Note\n🎬 Foo,1\nFoo,1\n",
        &[
            (
                "🎬 Foo bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                "# 🎬 Foo\n\nNote: 1\n\nCorps emoji.\n",
            ),
            (
                "Foo cccccccccccccccccccccccccccccccc",
                "# Foo\n\nNote: 1\n\nCorps sans emoji.\n",
            ),
        ],
    );
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(zip)).unwrap();
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    assert_eq!(
        animes_rows(&store),
        [
            (
                "Foo".into(),
                "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb".into(),
                Value::from("🎬"),
                "Corps emoji.".into()
            ),
            (
                "Foo".into(),
                "cccccccc-cccc-cccc-cccc-cccccccccccc".into(),
                Value::Null,
                "Corps sans emoji.".into()
            ),
        ]
    );
    std::fs::remove_dir_all(files).unwrap();
}

/// Relecture de la PR 523, point 2 : deux lignes de même titre. Les propriétés en tête de chaque
/// fichier départagent, quel que soit l'ordre des fichiers ; quand rien ne départage, le rapport
/// le dit.
#[test]
fn deux_lignes_de_meme_titre_departagees_par_leurs_proprietes() {
    let store = SqliteStore::open_in_memory().unwrap();
    let files = temp_dir();
    // Le fichier « Plan » de la note 2 vient d'abord, la ligne de la note 2 en second.
    let zip = animes(
        "Nom,Note\nPlan,1\nPlan,2\n",
        &[
            (
                "Plan bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                "# Plan\n\nNote: 2\n\nCorps de la note 2.\n",
            ),
            (
                "Plan cccccccccccccccccccccccccccccccc",
                "# Plan\n\nNote: 1\n\nCorps de la note 1.\n",
            ),
        ],
    );
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(zip)).unwrap();
    let rows = animes_rows(&store);
    assert_eq!(
        (
            rows[0].1.as_str(),
            rows[0].3.as_str(),
            rows[1].1.as_str(),
            rows[1].3.as_str()
        ),
        (
            "cccccccc-cccc-cccc-cccc-cccccccccccc",
            "Corps de la note 1.",
            "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
            "Corps de la note 2."
        )
    );
    assert!(report.issues.is_empty(), "{:?}", report.issues);

    // Rien ne départage : attribuées dans l'ordre, et dit.
    let store = SqliteStore::open_in_memory().unwrap();
    let zip = animes(
        "Nom,Note\nPlan,1\nPlan,1\n",
        &[
            ("Plan bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "# Plan\n\nNote: 1\n\nUn.\n"),
            ("Plan cccccccccccccccccccccccccccccccc", "# Plan\n\nNote: 1\n\nDeux.\n"),
        ],
    );
    let report = import_export(&store, &files, "Importé de Notion", Cursor::new(zip)).unwrap();
    let said: Vec<(IssueCode, &str)> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert_eq!(said, [(IssueCode::RowAmbiguous, "Plan")]);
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
