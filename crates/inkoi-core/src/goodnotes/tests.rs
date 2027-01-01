//! Essais de l'import GoodNotes (#559), sur des sauvegardes fabriquées par
//! `inkoi_goodnotes::fabrique` : aucun carnet réel n'entre dans le dépôt.

use std::cell::Cell;
use std::path::{Path, PathBuf};

use inkoi_goodnotes::fabrique::{
    fake_pdf, uuid as gn_uuid, zip_entries, FakeBackup, FakeElement, FakeNotebook, FakePage,
};
use serde_json::{json, Value};

use super::*;
use crate::{Database, PagePatch, SIZED_PAGE_SCHEMA};

const A4: (f32, f32) = (1091.3466, 1543.4645);
/// A4 en paysage, en unités de GoodNotes (842 × 595 points).
const LANDSCAPE: (f32, f32) = (1543.4645, 1091.3466);

struct Bench {
    _dir: tempfile::TempDir,
    root: PathBuf,
    db: Database,
}

impl Bench {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().to_owned();
        Bench {
            _dir: dir,
            root,
            db: Database::open_in_memory().unwrap(),
        }
    }

    fn attachments(&self) -> PathBuf {
        self.root.join("attachments")
    }

    fn work(&self) -> PathBuf {
        self.root.join("work")
    }

    fn save(&self, backup: &FakeBackup, name: &str) -> PathBuf {
        let path = self.root.join(name);
        std::fs::write(&path, backup.to_zip()).unwrap();
        path
    }

    fn run_with(
        &self,
        path: &Path,
        reimport: Option<Reimport>,
        cancelled: &dyn Fn() -> bool,
        progress: &dyn Fn(&Progress),
    ) -> std::result::Result<GoodnotesReport, GoodnotesError> {
        let (attachments, work) = (self.attachments(), self.work());
        import_backup(
            &self.db,
            path,
            ImportDirs {
                attachments: &attachments,
                work: &work,
            },
            ImportOptions {
                folder_title: "Importé de GoodNotes — 1er janvier 2027",
                folder_icon: "✍️",
                untitled: "Sans titre",
                space: None,
                reimport,
                limits: gn::Limits::default(),
            },
            progress,
            cancelled,
        )
    }

    fn run(&self, path: &Path, reimport: Option<Reimport>) -> GoodnotesReport {
        self.run_with(path, reimport, &|| false, &|_| {}).unwrap()
    }

    fn store<T>(&self, f: impl FnOnce(&SqliteStore) -> T) -> T {
        let store = self.db.writer().lock().unwrap();
        f(&store)
    }

    fn files(&self) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(self.attachments())
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        names.sort();
        names
    }

    fn leftovers(&self) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(self.work())
            .map(|rd| {
                rd.flatten()
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect()
            })
            .unwrap_or_default();
        out.extend(self.files().into_iter().filter(|f| f.starts_with('.')));
        out
    }

    /// Pages du carnet (tracés compris), dans l'ordre.
    fn pages(&self, id: &str) -> Vec<Value> {
        self.store(|s| s.get_page(id).unwrap().content["pages"].as_array().unwrap().clone())
    }

    fn set_pages(&self, id: &str, pages: Vec<Value>) {
        self.store(|s| {
            let mut content = s.get_page(id).unwrap().content;
            content["pages"] = Value::Array(pages);
            s.update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        });
    }
}

/// Carnet de `n` pages, toutes sur les pages successives d'un même PDF de fond (`pdf`), de
/// taille `size`. `seed` distingue les carnets (identifiant GoodNotes) ; un tracé sur la
/// première page.
fn notebook(seed: u64, title: &str, n: usize, pdf: Option<Vec<u8>>, size: (f32, f32)) -> FakeNotebook {
    let mut nb = FakeNotebook::new(title);
    nb.id = gn_uuid(0x10 + seed);
    nb.pages = (0..n)
        .map(|i| {
            let mut p = FakePage::new(seed * 10_000 + i as u64, &format!("k{i:05}"));
            p.size = size;
            p
        })
        .collect();
    if let Some(first) = nb.pages.first_mut() {
        first.elements.push(FakeElement::stroke(
            0x2000,
            vec![(100.0, 100.0, 1.0), (150.0, 120.0, 1.5)],
        ));
    }
    if let Some(pdf) = pdf {
        let att = gn_uuid(0x9000 + seed);
        nb.attachments.push((att.clone(), pdf));
        for (i, page) in nb.pages.iter_mut().enumerate() {
            page.background = Some((att.clone(), i as u64 + 1));
        }
    }
    nb
}

fn line<'a>(report: &'a GoodnotesReport, title: &str) -> &'a NotebookLine {
    report
        .lines
        .iter()
        .find(|l| l.title == title)
        .unwrap_or_else(|| panic!("pas de ligne {title} : {:?}", report.lines))
}

fn notebook_id(nb: &FakeNotebook) -> String {
    notebook_page_id(&nb.id)
}

// ── Dossiers, carnets, fonds ────────────────────────────────────────────────────────────────

#[test]
fn importe_dossiers_carnets_et_fonds() {
    let b = Bench::new();
    let planner = notebook(1, "Agenda", 4, Some(fake_pdf(40_000, 1)), LANDSCAPE);
    let notes = notebook(2, "Notes", 3, Some(fake_pdf(30_000, 2)), A4);
    let loose = notebook(3, "Vrac", 1, Some(fake_pdf(20_000, 3)), A4);
    let backup = FakeBackup::new()
        .with_folders(&[
            ("Travail", Some("briefcase"), Some("blue")),
            ("Travail/2026", None, Some("green")),
            ("Perso", Some("heart"), None),
        ])
        .with_notebook("Travail/2026/Agenda.goodnotes", &planner)
        .with_notebook("Perso/Notes.goodnotes", &notes)
        .with_notebook("Vrac.goodnotes", &loose);
    let path = b.save(&backup, "sauvegarde.zip");
    let report = b.run(&path, None);

    assert_eq!(
        (report.notebooks, report.folders, report.notebook_pages),
        (3, 3, 8),
        "{report:?}"
    );
    assert_eq!(report.pages, 3 + 3 + 1, "carnets, dossiers et dossier de l'import");
    assert_eq!((report.attachments, report.skipped), (3, 0));
    assert!(report.issues.is_empty(), "{:?}", report.issues);
    assert!(!report.cancelled && report.remaining.is_empty());
    // Tracés comptés, pas repris.
    assert_eq!(report.not_taken.strokes, 3);
    assert_eq!(line(&report, "Agenda").not_taken.strokes, 1);

    let root = report.folder_id.clone().unwrap();
    b.store(|s| {
        let root_page = s.get_page(&root).unwrap();
        assert_eq!(root_page.title, "Importé de GoodNotes — 1er janvier 2027");
        assert_eq!(root_page.kind, PageKind::Folder);
        let agenda = s.get_page(&notebook_id(&planner)).unwrap();
        let year = s.get_page(agenda.parent_id.as_deref().unwrap()).unwrap();
        let work = s.get_page(year.parent_id.as_deref().unwrap()).unwrap();
        assert_eq!((year.title.as_str(), year.icon.as_deref()), ("2026", Some("🟩")));
        assert_eq!((work.title.as_str(), work.icon.as_deref()), ("Travail", Some("💼")));
        assert_eq!(work.parent_id.as_deref(), Some(root.as_str()));
        assert_eq!(agenda.kind, PageKind::Notebook);
        // Paysage : chaque page porte sa taille, le carnet passe au schéma 3 (ADR 0022).
        assert_eq!(agenda.schema, SIZED_PAGE_SCHEMA);
        let vrac = s.get_page(&notebook_id(&loose)).unwrap();
        assert_eq!(vrac.parent_id.as_deref(), Some(root.as_str()));
        // A4 portrait : pas de taille propre, schéma 2.
        assert_eq!(vrac.schema, NOTEBOOK_SCHEMA);
    });
    let pages = b.pages(&notebook_id(&planner));
    assert_eq!(pages.len(), 4);
    for (i, page) in pages.iter().enumerate() {
        assert_eq!(page["pdf"]["page"], json!(i + 1));
        assert_eq!(
            (page["pdf"]["width"].as_f64(), page["pdf"]["height"].as_f64()),
            (Some(841.89), Some(595.28))
        );
        assert_eq!(page["size"], json!({ "width": 841.89, "height": 595.28 }));
        assert_eq!(page["strokes"], json!([]));
        assert_eq!(page["paper"], json!("blank"));
    }
    let a4 = b.pages(&notebook_id(&notes));
    assert!(a4
        .iter()
        .all(|p| p.get("size").is_none() && p["pdf"]["width"] == json!(595.28)));
    // Les identifiants des pages sont ceux que #560 et #561 recalculent.
    assert_eq!(pages[0]["id"], json!(page_id(&planner.id, &planner.pages[0].id)));
    assert!(b.leftovers().is_empty(), "{:?}", b.leftovers());
}

#[test]
fn pages_dans_l_ordre_du_journal() {
    let b = Bench::new();
    let mut nb = notebook(1, "Ordre", 5, Some(fake_pdf(5_000, 1)), A4);
    // Clés de tri dans l'ordre inverse de l'écriture du journal et de l'index.
    let keys = ["e", "d", "c", "b", "a"];
    for (page, key) in nb.pages.iter_mut().zip(keys) {
        page.sort_key = key.into();
    }
    let path = b.save(&FakeBackup::new().with_notebook("Ordre.goodnotes", &nb), "s.zip");
    b.run(&path, None);
    let pages = b.pages(&notebook_id(&nb));
    let pdf_pages: Vec<u64> = pages.iter().map(|p| p["pdf"]["page"].as_u64().unwrap()).collect();
    assert_eq!(pdf_pages, vec![5, 4, 3, 2, 1]);
}

#[test]
fn un_fond_partage_est_garde_une_fois() {
    let b = Bench::new();
    let pdf = fake_pdf(50_000, 7);
    // Deux carnets, même PDF (même contenu, identifiants différents), 30 pages chacun.
    let one = notebook(1, "Un", 30, Some(pdf.clone()), A4);
    let two = notebook(2, "Deux", 30, Some(pdf), A4);
    let path = b.save(
        &FakeBackup::new()
            .with_notebook("Un.goodnotes", &one)
            .with_notebook("Deux.goodnotes", &two),
        "s.zip",
    );
    let report = b.run(&path, None);
    assert_eq!((report.attachments, report.attachments_reused), (1, 1));
    assert_eq!(b.files().len(), 1, "{:?}", b.files());
    let file = b.files()[0].clone();
    assert!(file.ends_with(".pdf") && crate::is_attachment_id(&file));
    for nb in [&one, &two] {
        assert!(b.pages(&notebook_id(nb)).iter().all(|p| p["pdf"]["ref"] == json!(file)));
    }
    // L'identité repose sur le contenu : le même fichier d'une autre sauvegarde, même nom.
    let b2 = Bench::new();
    let path = b2.save(&FakeBackup::new().with_notebook("Deux.goodnotes", &two), "s.zip");
    b2.run(&path, None);
    assert_eq!(b2.files(), vec![file]);
}

#[test]
fn page_sans_fond_prend_la_taille_de_goodnotes() {
    let b = Bench::new();
    let mut nb = notebook(1, "Sans fond", 3, None, A4);
    nb.pages[1].size = LANDSCAPE;
    nb.pages[2].size = (0.0, 0.0);
    let path = b.save(&FakeBackup::new().with_notebook("S.goodnotes", &nb), "s.zip");
    let report = b.run(&path, None);
    assert_eq!(line(&report, "Sans fond").backgrounds_missing, 0);
    let pages = b.pages(&notebook_id(&nb));
    assert!(pages.iter().all(|p| p.get("pdf").is_none()));
    assert!(pages[0].get("size").is_none());
    assert_eq!(pages[1]["size"], json!({ "width": 841.89, "height": 595.28 }));
    assert!(pages[2].get("size").is_none(), "taille illisible : un A4");
}

#[test]
fn fond_absent_ou_pas_un_pdf_donne_une_page_sans_fond() {
    let b = Bench::new();
    let mut nb = notebook(1, "Fonds", 3, Some(fake_pdf(5_000, 1)), A4);
    // Page 2 : une image PNG en fond ; page 3 : une pièce jointe absente de l'archive.
    let png = gn_uuid(0x9100);
    nb.attachments.push((png.clone(), b"\x89PNG\r\n\x1a\nxxxx".to_vec()));
    nb.pages[1].background = Some((png, 1));
    nb.pages[2].background = Some((gn_uuid(0x9200), 1));
    let path = b.save(&FakeBackup::new().with_notebook("F.goodnotes", &nb), "s.zip");
    let report = b.run(&path, None);
    let l = line(&report, "Fonds");
    assert_eq!((l.status, l.backgrounds_missing), (LineStatus::Created, 2));
    assert!(report
        .issues
        .iter()
        .any(|i| i.code == IssueCode::BackgroundMissing && i.detail == "2"));
    let pages = b.pages(&notebook_id(&nb));
    assert!(pages[0].get("pdf").is_some());
    assert!(pages[1].get("pdf").is_none() && pages[2].get("pdf").is_none());
    assert_eq!(b.files().len(), 1);
}

#[test]
fn un_carnet_vide_est_cree_sans_page() {
    let b = Bench::new();
    let nb = notebook(1, "Vide", 0, None, A4);
    let path = b.save(&FakeBackup::new().with_notebook("V.goodnotes", &nb), "s.zip");
    let report = b.run(&path, None);
    assert_eq!((report.notebooks, report.notebook_pages), (1, 0));
    assert!(b.pages(&notebook_id(&nb)).is_empty());
}

// ── Noms et dossiers ────────────────────────────────────────────────────────────────────────

#[test]
fn regles_des_noms() {
    assert_eq!(clean_name("  Cours\u{0}  de\tmaths \n", "Sans titre"), "Cours de maths");
    assert_eq!(clean_name("abc\u{202E}gpj.exe", "x"), "abc gpj.exe");
    assert_eq!(clean_name(" \u{200F} ", "Sans titre"), "Sans titre");
    let long = "é".repeat(500);
    let cut = clean_name(&long, "x");
    assert_eq!(cut.chars().count(), MAX_NAME_CHARS);
    assert!(cut.ends_with('…'));
    assert_eq!(
        path_segments("A/B/C.goodnotes"),
        (vec!["A".into(), "B".into(), "C.goodnotes".into()], false)
    );
    assert_eq!(
        path_segments("../A/./C.goodnotes"),
        (vec!["A".into(), "C.goodnotes".into()], true)
    );
    assert_eq!(
        path_segments("/A//C.goodnotes"),
        (vec!["A".into(), "C.goodnotes".into()], true)
    );
}

#[test]
fn dossiers_vides_noms_en_double_longs_et_pieges() {
    let b = Bench::new();
    let long = "Dossier ".repeat(40);
    let backup = FakeBackup {
        meta: None,
        notebooks: Vec::new(),
        extra: Vec::new(),
    }
    .with_folders(&[
        ("Vide", Some("star"), None),
        ("Cours", Some("symbole-inconnu"), Some("chartreuse")),
        ("cours", None, None),
    ])
    .with_notebook("Cours/A.goodnotes", &notebook(1, "A", 1, None, A4))
    .with_notebook("cours/A.goodnotes", &notebook(2, "A", 1, None, A4))
    .with_notebook(&format!("{long}/Long.goodnotes"), &notebook(3, "", 1, None, A4))
    .with_notebook("../Evasion/B.goodnotes", &notebook(4, "B", 1, None, A4));
    let mut backup = backup;
    backup.extra.push((".DS_Store".into(), b"\0\0\0\x01Bud1".to_vec()));
    // Entrée en double : même chemin, le lecteur ZIP garde la dernière. Le ZIP n'en écrit pas ; le nom d'une
    // autre entrée, de même longueur, est réécrit dans l'archive (en-têtes local et central).
    backup
        .notebooks
        .push(("Cours/Z.goodnotes".into(), notebook(5, "Doublon", 1, None, A4).to_zip()));
    let mut bytes = backup.to_zip();
    let (from, to) = (b"Cours/Z.goodnotes", b"Cours/A.goodnotes");
    let mut at = 0;
    while let Some(i) = bytes[at..].windows(from.len()).position(|w| w == from) {
        bytes[at + i..at + i + from.len()].copy_from_slice(to);
        at += i + from.len();
    }
    let path = b.root.join("s.zip");
    std::fs::write(&path, bytes).unwrap();
    let report = b.run(&path, None);

    let codes: Vec<(IssueCode, &str)> = report.issues.iter().map(|i| (i.code, i.detail.as_str())).collect();
    assert!(codes.contains(&(IssueCode::EmptyFolder, "Vide")), "{codes:?}");
    assert!(
        codes.contains(&(IssueCode::SuspiciousPath, "../Evasion/B.goodnotes")),
        "{codes:?}"
    );
    assert!(
        codes.contains(&(IssueCode::FolderIconUnknown, "symbole-inconnu · chartreuse")),
        "{codes:?}"
    );
    // Quatre carnets (des deux entrées « Cours/A », la dernière), rangés dans Cours, cours, le
    // dossier long et Evasion.
    assert_eq!(report.notebooks, 4, "{:?}", report.lines);
    assert_eq!(report.lines.iter().filter(|l| l.path == "Cours/A.goodnotes").count(), 1);
    assert!(report.lines.iter().any(|l| l.title == "Doublon"));
    b.store(|s| {
        let root = report.folder_id.clone().unwrap();
        let children: Vec<crate::PageSummary> = s
            .list_pages()
            .unwrap()
            .into_iter()
            .filter(|p| p.parent_id.as_deref() == Some(root.as_str()))
            .collect();
        let mut names: Vec<String> = children.iter().map(|p| p.title.clone()).collect();
        names.sort();
        let cut = clean_name(&long, "x");
        assert_eq!(
            names,
            vec!["Cours".to_owned(), cut, "Evasion".into(), "cours".into()],
            "aucun dossier « Vide », casse gardée"
        );
        assert!(children.iter().all(|p| p.title != "Vide"));
        let cours = children.iter().find(|p| p.title == "Cours").unwrap();
        assert_eq!(cours.icon.as_deref(), Some(DEFAULT_FOLDER_ICON));
    });
    // Carnet sans titre dans son journal : le nom de son fichier.
    assert!(report.lines.iter().any(|l| l.title == "Long"));
}

#[test]
fn meta_illisible_les_dossiers_restent() {
    let b = Bench::new();
    let mut backup = FakeBackup::new().with_notebook("D/A.goodnotes", &notebook(1, "A", 1, None, A4));
    backup.meta = Some(br#"{"items":[{"path":"D","symbol":"star"}],"compatibilityVersion":2}"#.to_vec());
    let path = b.save(&backup, "s.zip");
    let report = b.run(&path, None);
    assert!(report
        .issues
        .iter()
        .any(|i| i.code == IssueCode::MetaUnreadable && i.detail == "goodnotes.unsupportedVersion"));
    assert_eq!((report.notebooks, report.folders), (1, 1));
}

// ── Réimport ────────────────────────────────────────────────────────────────────────────────

#[test]
fn reimporter_la_meme_sauvegarde_ne_cree_pas_de_doublon() {
    let b = Bench::new();
    let nb = notebook(1, "Agenda", 5, Some(fake_pdf(10_000, 1)), LANDSCAPE);
    let path = b.save(
        &FakeBackup::new()
            .with_folders(&[("F", None, None)])
            .with_notebook("F/Agenda.goodnotes", &nb),
        "s.zip",
    );
    let first = b.run(&path, None);
    let count = b.store(|s| s.list_pages().unwrap().len());
    for mode in [None, Some(Reimport::Update), Some(Reimport::Replace)] {
        let again = b.run(&path, mode);
        assert_eq!(
            (again.notebooks, again.pages, again.folder_id.clone()),
            (0, 0, None),
            "{mode:?}"
        );
        assert_eq!(b.store(|s| s.list_pages().unwrap().len()), count, "{mode:?}");
        let status = line(&again, "Agenda").status;
        match mode {
            None => {
                assert_eq!((status, again.skipped), (LineStatus::AlreadyThere, 1));
                // Laissé sans être lu : ni ses pages ni ses fonds ne sont relus.
                assert!(line(&again, "Agenda").not_taken.is_empty());
            }
            Some(_) => assert_eq!((status, again.unchanged), (LineStatus::Unchanged, 1)),
        }
    }
    assert_eq!(b.files().len(), 1);
    assert!(first.folder_id.is_some());
    // Même carnet sous un autre nom de fichier et dans un autre dossier : le même carnet.
    let moved = b.save(
        &FakeBackup::new().with_notebook("Ailleurs/Renommé.goodnotes", &nb),
        "m.zip",
    );
    let report = b.run(&moved, None);
    assert_eq!((report.skipped, report.notebooks), (1, 0));
    assert_eq!(b.store(|s| s.list_pages().unwrap().len()), count);
}

/// Sauvegarde plus récente du même carnet : fond changé sur les pages 0 et 1, page 2 disparue de
/// GoodNotes, page nouvelle après la page 0 ; dans Inkoi, un tracé sur la page 0, la page 3
/// supprimée.
fn newer(nb: &FakeNotebook) -> FakeNotebook {
    let mut next = nb.clone();
    let other = gn_uuid(0x9999);
    next.attachments.push((other.clone(), fake_pdf(9_000, 99)));
    next.pages[0].background = Some((other.clone(), 1));
    next.pages[1].background = Some((other, 2));
    next.pages.remove(2);
    let mut added = FakePage::new(77_777, "k00000a");
    added.size = A4;
    next.pages.insert(1, added);
    next
}

fn annotate_and_delete(b: &Bench, id: &str) -> (String, String) {
    let mut pages = b.pages(id);
    pages[0]["strokes"] = json!([{ "id": "t1", "points": [[1, 2, 0.5]], "color": "#000", "size": 2 }]);
    let deleted = pages.remove(3);
    let annotated = pages[0]["id"].as_str().unwrap().to_owned();
    b.set_pages(id, pages);
    (annotated, deleted["id"].as_str().unwrap().to_owned())
}

#[test]
fn reimport_met_a_jour_les_pages_intactes_et_garde_les_modifiees() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 5, Some(fake_pdf(8_000, 1)), A4);
    let id = notebook_id(&nb);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip"),
        None,
    );
    let (annotated, deleted) = annotate_and_delete(&b, &id);
    b.store(|s| s.set_auto_versions(true));
    let before = b.pages(&id);
    let next = newer(&nb);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &next), "b.zip");

    // Sans option : rien ne bouge.
    let report = b.run(&path, None);
    assert_eq!(line(&report, "Carnet").status, LineStatus::AlreadyThere);
    assert_eq!(b.pages(&id), before);

    let report = b.run(&path, Some(Reimport::Update));
    let l = line(&report, "Carnet");
    assert_eq!(l.status, LineStatus::Updated, "{l:?}");
    assert_eq!(
        (
            l.pages_added,
            l.pages_updated,
            l.pages_kept,
            l.pages_deleted,
            l.pages_missing
        ),
        (1, 1, 1, 1, 1),
        "{l:?}"
    );
    assert_eq!(report.updated_ids, vec![id.clone()]);
    let pages = b.pages(&id);
    let ids: Vec<&str> = pages.iter().map(|p| p["id"].as_str().unwrap()).collect();
    let expect = |i: usize| page_id(&nb.id, &next.pages[i].id);
    // Ordre : page annotée (gardée), page nouvelle, page 1 (mise à jour), page 2 (absente de la
    // sauvegarde, gardée), page 4 ; la page 3 supprimée dans Inkoi ne revient pas.
    assert_eq!(
        ids,
        vec![
            annotated.as_str(),
            expect(1).as_str(),
            expect(2).as_str(),
            before[2]["id"].as_str().unwrap(),
            expect(4).as_str()
        ]
    );
    assert!(!ids.contains(&deleted.as_str()));
    // Page annotée : gardée, son fond d'avant et son tracé.
    assert_eq!(pages[0]["pdf"], before[0]["pdf"]);
    assert_eq!(pages[0]["strokes"].as_array().unwrap().len(), 1);
    // Page intacte : le nouveau fond.
    assert_ne!(pages[2]["pdf"]["ref"], before[1]["pdf"]["ref"]);
    // Version « avant un import » gardée.
    b.store(|s| {
        let versions = s.list_versions(&id).unwrap();
        assert!(
            versions.iter().any(|v| v.origin == VersionOrigin::BeforeImport),
            "{versions:?}"
        );
    });
    // Un second réimport ne change plus rien.
    let again = b.run(&path, Some(Reimport::Update));
    let l = line(&again, "Carnet");
    assert_eq!(
        (l.status, l.pages_kept, l.pages_deleted),
        (LineStatus::Kept, 1, 1),
        "{l:?}"
    );
    assert_eq!(b.pages(&id), pages);
}

#[test]
fn remplacer_met_a_jour_les_pages_modifiees_sans_perdre_les_traces() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 5, Some(fake_pdf(8_000, 1)), A4);
    let id = notebook_id(&nb);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip"),
        None,
    );
    let (annotated, deleted) = annotate_and_delete(&b, &id);
    let next = newer(&nb);
    let report = b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &next), "b.zip"),
        Some(Reimport::Replace),
    );
    let l = line(&report, "Carnet");
    assert_eq!(
        (l.pages_added, l.pages_updated, l.pages_kept, l.pages_deleted),
        (2, 2, 0, 0),
        "{l:?}"
    );
    let pages = b.pages(&id);
    let annotated_page = pages.iter().find(|p| p["id"] == json!(annotated)).unwrap();
    assert_eq!(annotated_page["strokes"].as_array().unwrap().len(), 1, "le tracé reste");
    assert_eq!(
        annotated_page["pdf"]["ref"],
        pages
            .iter()
            .find(|p| p["id"] == json!(page_id(&nb.id, &next.pages[2].id)))
            .unwrap()["pdf"]["ref"]
    );
    assert!(
        pages.iter().any(|p| p["id"] == json!(deleted)),
        "« remplacer » remet la page supprimée"
    );
}

#[test]
fn nouveau_titre_de_goodnotes_sauf_si_renomme_dans_inkoi() {
    let b = Bench::new();
    let nb = notebook(1, "Avant", 2, None, A4);
    let id = notebook_id(&nb);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip"),
        None,
    );
    let mut renamed = nb.clone();
    renamed.rename("Après", 2);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &renamed), "b.zip");
    b.run(&path, Some(Reimport::Update));
    assert_eq!(b.store(|s| s.get_page(&id).unwrap().title), "Après");
    b.store(|s| {
        s.update_page(
            &id,
            PagePatch {
                title: Some("Mon titre".into()),
                ..Default::default()
            },
        )
        .unwrap();
    });
    let mut again = renamed.clone();
    again.rename("Encore", 3);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &again), "c.zip"),
        Some(Reimport::Update),
    );
    assert_eq!(b.store(|s| s.get_page(&id).unwrap().title), "Mon titre");
}

#[test]
fn carnet_a_la_corbeille_ou_supprime_pour_de_bon() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 2, None, A4);
    let id = notebook_id(&nb);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip");
    b.run(&path, None);
    b.store(|s| s.trash_page(&id).unwrap());
    for mode in [None, Some(Reimport::Update), Some(Reimport::Replace)] {
        let report = b.run(&path, mode);
        assert_eq!(line(&report, "Carnet").status, LineStatus::InTrash, "{mode:?}");
        assert!(!b.store(|s| s.page_exists(&id).unwrap()));
    }
    b.store(|s| s.trash_delete(&id).unwrap());
    for mode in [None, Some(Reimport::Update)] {
        let report = b.run(&path, mode);
        assert_eq!(line(&report, "Carnet").status, LineStatus::DeletedInInkoi, "{mode:?}");
        assert!(!b.store(|s| s.page_exists(&id).unwrap()));
    }
    let report = b.run(&path, Some(Reimport::Replace));
    assert_eq!(line(&report, "Carnet").status, LineStatus::Created);
    assert!(b.store(|s| s.page_exists(&id).unwrap()));
}

#[test]
fn carnet_supprime_pendant_le_reimport_n_est_pas_recree() {
    // Supprimé pour de bon entre la lecture de la base et l'écriture (revue sous l'écrivain).
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 20, Some(fake_pdf(5_000, 1)), A4);
    let id = notebook_id(&nb);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip");
    b.run(&path, None);
    let done = Cell::new(false);
    let progress = |p: &Progress| {
        if p.pages > 0 && !done.get() {
            done.set(true);
            b.store(|s| {
                s.trash_page(&id).unwrap();
                s.trash_delete(&id).unwrap();
            });
        }
    };
    let report = b.run_with(&path, Some(Reimport::Update), &|| false, &progress).unwrap();
    assert!(done.get());
    assert_eq!(line(&report, "Carnet").status, LineStatus::DeletedInInkoi);
    assert!(!b.store(|s| s.page_exists(&id).unwrap()));
}

#[test]
fn carnet_duplique_dans_goodnotes() {
    let b = Bench::new();
    let nb = notebook(1, "Original", 2, None, A4);
    let mut copy = nb.clone();
    copy.title = "Copie".into();
    let path = b.save(
        &FakeBackup::new()
            .with_notebook("A.goodnotes", &nb)
            .with_notebook("B.goodnotes", &copy),
        "s.zip",
    );
    let report = b.run(&path, None);
    assert_eq!(report.notebooks, 2);
    assert!(report
        .issues
        .iter()
        .any(|i| i.code == IssueCode::DuplicateNotebook && i.detail == "B.goodnotes"));
    let ids: HashSet<String> = report.lines.iter().filter_map(|l| l.page_id.clone()).collect();
    assert_eq!(ids.len(), 2);
    // Réimport : les deux sont reconnus.
    let again = b.run(&path, None);
    assert_eq!((again.skipped, again.notebooks), (2, 0));
}

#[test]
fn carnet_importe_ailleurs_sans_suivi_ici() {
    // Carnet reçu d'un autre appareil (synchronisé) : présent, mais rien de retenu ici.
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 3, Some(fake_pdf(4_000, 1)), A4);
    let id = notebook_id(&nb);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip"),
        None,
    );
    b.store(|s| {
        s.conn
            .execute("DELETE FROM settings WHERE key LIKE 'imports.goodnotes.%'", [])
            .unwrap()
    });
    let mut next = nb.clone();
    let mut added = FakePage::new(55_555, "k99999");
    added.size = A4;
    next.pages.push(added);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &next), "b.zip");
    let report = b.run(&path, Some(Reimport::Update));
    let l = line(&report, "Carnet");
    assert_eq!(
        (l.status, l.pages_unknown, l.pages_added),
        (LineStatus::Kept, 1, 0),
        "{l:?}"
    );
    assert_eq!(b.pages(&id).len(), 3);
    let report = b.run(&path, Some(Reimport::Replace));
    assert_eq!(line(&report, "Carnet").pages_added, 1);
    assert_eq!(b.pages(&id).len(), 4);
}

// ── Interruption et robustesse ─────────────────────────────────────────────────────────────

#[test]
fn un_carnet_illisible_au_milieu_n_arrete_pas_l_import() {
    let b = Bench::new();
    let good = notebook(1, "Bon", 2, Some(fake_pdf(5_000, 1)), A4);
    let mut newer_schema = notebook(2, "Futur", 2, Some(fake_pdf(5_000, 2)), A4);
    newer_schema.schema = 27;
    let truncated = {
        let bytes = notebook(3, "Coupé", 2, Some(fake_pdf(5_000, 3)), A4).to_zip();
        bytes[..bytes.len() / 2].to_vec()
    };
    let mut backup = FakeBackup::new()
        .with_notebook("1.goodnotes", &good)
        .with_notebook("2.goodnotes", &newer_schema)
        .with_notebook("4.goodnotes", &notebook(4, "Dernier", 1, Some(fake_pdf(5_000, 4)), A4));
    backup.notebooks.push(("3.goodnotes".into(), truncated));
    backup.notebooks.push(("5.goodnotes".into(), b"pas un zip".to_vec()));
    let report = b.run(&b.save(&backup, "s.zip"), None);
    assert_eq!(report.notebooks, 2, "{:?}", report.lines);
    let failed: Vec<(&str, Option<&str>)> = report
        .lines
        .iter()
        .filter(|l| l.status == LineStatus::Failed)
        .map(|l| (l.path.as_str(), l.error.as_deref()))
        .collect();
    assert_eq!(
        failed,
        vec![
            ("2.goodnotes", Some("goodnotes.unsupportedVersion")),
            ("3.goodnotes", Some("goodnotes.zip")),
            ("5.goodnotes", Some("goodnotes.zip"))
        ]
    );
    // Aucune pièce jointe des carnets illisibles, aucun fichier temporaire.
    assert_eq!(b.files().len(), 2, "{:?}", b.files());
    assert!(b.leftovers().is_empty());
}

#[test]
fn annuler_entre_deux_carnets_puis_reprendre() {
    let b = Bench::new();
    let nbs: Vec<FakeNotebook> = (1..=3)
        .map(|i| notebook(i, &format!("N{i}"), 3, Some(fake_pdf(5_000, i)), A4))
        .collect();
    let mut backup = FakeBackup::new();
    for (i, nb) in nbs.iter().enumerate() {
        backup = backup.with_notebook(&format!("{i}.goodnotes"), nb);
    }
    let path = b.save(&backup, "s.zip");
    // Annulé dès que le premier carnet est écrit.
    let calls = Cell::new(0usize);
    let cancel = || b.store(|s| s.page_exists(&notebook_id(&nbs[0])).unwrap());
    let report = b
        .run_with(&path, None, &cancel, &|_| calls.set(calls.get() + 1))
        .unwrap();
    assert!(report.cancelled);
    assert_eq!(report.notebooks, 1);
    assert_eq!(report.remaining, vec!["1.goodnotes".to_owned(), "2.goodnotes".into()]);
    assert_eq!(b.pages(&notebook_id(&nbs[0])).len(), 3, "le carnet arrivé est complet");
    assert_eq!(b.files().len(), 1);
    assert!(b.leftovers().is_empty());
    assert!(calls.get() > 0);
    // Un second lancement reprend ce qui manque.
    let report = b.run(&path, None);
    assert_eq!((report.skipped, report.notebooks), (1, 2));
    assert_eq!(b.files().len(), 3);
}

#[test]
fn annuler_au_milieu_d_un_carnet_n_ecrit_rien() {
    let b = Bench::new();
    let nb = notebook(1, "Long", 40, Some(fake_pdf(200_000, 1)), A4);
    let path = b.save(&FakeBackup::new().with_notebook("L.goodnotes", &nb), "s.zip");
    let seen = Cell::new(0usize);
    let progress = |p: &Progress| {
        if p.pages_done > 0 {
            seen.set(p.pages_done);
        }
    };
    let cancel = || seen.get() >= 16;
    let report = b.run_with(&path, None, &cancel, &progress).unwrap();
    assert!(report.cancelled);
    // Arrêté entre deux pages, pas à la fin du carnet.
    assert!(seen.get() < 40, "{}", seen.get());
    assert_eq!(report.notebooks, 0);
    assert_eq!(report.remaining, vec!["L.goodnotes".to_owned()]);
    assert!(b.store(|s| s.list_pages().unwrap().is_empty()), "ni carnet ni dossier");
    assert!(b.files().is_empty(), "pièce jointe retirée : {:?}", b.files());
    assert!(b.leftovers().is_empty());
}

#[test]
fn une_ecriture_en_echec_ne_laisse_ni_dossier_ni_piece_jointe() {
    let b = Bench::new();
    b.store(|s| {
        s.conn
            .execute_batch(
                "CREATE TRIGGER essai_refus BEFORE INSERT ON pages WHEN NEW.kind = 'notebook'
                 BEGIN SELECT RAISE(ABORT, 'essai'); END;",
            )
            .unwrap();
    });
    let nb = notebook(1, "Refusé", 3, Some(fake_pdf(5_000, 1)), A4);
    let path = b.save(
        &FakeBackup::new()
            .with_folders(&[("D", None, None)])
            .with_notebook("D/R.goodnotes", &nb),
        "s.zip",
    );
    let report = b.run(&path, None);
    let l = line(&report, "Refusé");
    assert_eq!((l.status, l.error.as_deref()), (LineStatus::Failed, Some("database")));
    assert!(
        b.store(|s| s.list_pages().unwrap().is_empty()),
        "dossiers annulés avec le carnet"
    );
    assert!(b.files().is_empty());
    assert!(b.store(|s| s.goodnotes_record(&notebook_id(&nb)).unwrap()).is_none());
}

#[test]
fn ce_qu_un_import_interrompu_a_laisse_est_retire() {
    let b = Bench::new();
    std::fs::create_dir_all(b.work()).unwrap();
    std::fs::create_dir_all(b.attachments()).unwrap();
    std::fs::write(b.work().join("goodnotes-abc.tmp"), b"x").unwrap();
    std::fs::write(b.attachments().join(".goodnotes-abc.partiel"), b"x").unwrap();
    // Ce qui n'est pas à l'import n'est jamais touché.
    std::fs::write(b.attachments().join("autre.png"), b"x").unwrap();
    std::fs::write(b.work().join("autre.tmp"), b"x").unwrap();
    let path = b.save(
        &FakeBackup::new().with_notebook("A.goodnotes", &notebook(1, "A", 1, None, A4)),
        "s.zip",
    );
    b.run(&path, None);
    assert_eq!(b.files(), vec!["autre.png".to_owned()]);
    assert!(b.work().join("autre.tmp").exists());
    assert!(!b.work().join("goodnotes-abc.tmp").exists());
}

#[test]
fn une_application_quittee_avant_l_ecriture_du_carnet_ne_laisse_pas_d_orpheline() {
    let b = Bench::new();
    let nb = notebook(1, "Cité", 2, Some(fake_pdf(5_000, 1)), A4);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip");
    b.run(&path, None);
    let cited = b.files()[0].clone();
    // Arrêt simulé : un fond copié pour un carnet jamais écrit, et la liste des fichiers en cours
    // qui le nomme (avec celui d'un carnet arrivé juste avant l'arrêt, et une ligne piégée).
    let orphan = "11111111-2222-5333-8444-555555555555.pdf";
    std::fs::write(b.attachments().join(orphan), b"%PDF-1.7").unwrap();
    std::fs::create_dir_all(b.work()).unwrap();
    std::fs::write(b.work().join(PENDING), format!("{orphan}\n{cited}\n../base.db\n")).unwrap();
    // L'import suivant relit la liste : l'orpheline part, le fond cité reste.
    let other = b.save(
        &FakeBackup::new().with_notebook("D.goodnotes", &notebook(2, "D", 1, Some(fake_pdf(4_000, 2)), A4)),
        "b.zip",
    );
    b.run(&other, None);
    assert!(!b.attachments().join(orphan).exists());
    assert!(b.attachments().join(&cited).exists());
    assert_eq!(b.files().len(), 2);
    // Un import terminé ne laisse pas de liste ; sans liste, rien n'est lu ni retiré.
    assert!(!b.work().join(PENDING).exists());
    let (attachments, work) = (b.attachments(), b.work());
    let dirs = ImportDirs {
        attachments: &attachments,
        work: &work,
    };
    assert_eq!(recover_pending(&b.db, dirs).unwrap(), 0);
}

#[test]
fn sauvegardes_refusees() {
    let b = Bench::new();
    let not_zip = b.root.join("x.zip");
    std::fs::write(&not_zip, b"bonjour").unwrap();
    assert!(matches!(
        b.run_with(&not_zip, None, &|| false, &|_| {}),
        Err(GoodnotesError::NotABackup)
    ));
    let no_notebook = b.root.join("y.zip");
    std::fs::write(&no_notebook, zip_entries(&[("notes.txt".into(), b"x".to_vec())])).unwrap();
    assert!(matches!(
        b.run_with(&no_notebook, None, &|| false, &|_| {}),
        Err(GoodnotesError::NotABackup)
    ));
    assert!(matches!(survey_backup(&no_notebook), Err(GoodnotesError::NotABackup)));
    // Trop d'entrées : refusé avant de rien lire.
    let mut many = FakeBackup::new().with_notebook("A.goodnotes", &notebook(1, "A", 1, None, A4));
    many.extra = (0..50).map(|i| (format!("x{i}"), Vec::new())).collect();
    let path = b.save(&many, "many.zip");
    let (attachments, work) = (b.attachments(), b.work());
    let result = import_backup(
        &b.db,
        &path,
        ImportDirs {
            attachments: &attachments,
            work: &work,
        },
        ImportOptions {
            folder_title: "x",
            folder_icon: "x",
            untitled: "x",
            space: None,
            reimport: None,
            limits: gn::Limits {
                max_entries: 10,
                ..Default::default()
            },
        },
        &|_| {},
        &|| false,
    );
    assert!(matches!(
        result,
        Err(GoodnotesError::Reader(gn::Error::TooLarge { .. }))
    ));
}

#[test]
fn copies_bornees() {
    // Bombe de décompression : une source sans fin s'arrête à la borne.
    let mut sink = Vec::new();
    let err = copy_bounded(&mut std::io::repeat(0).take(10_000), &mut sink, 4_096, |_| {}, &|| {
        false
    })
    .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidData);
    let err = copy_bounded(
        &mut std::io::repeat(0).take(10 << 20),
        &mut std::io::sink(),
        u64::MAX,
        |_| {},
        &|| true,
    )
    .unwrap_err();
    assert_eq!(err.kind(), std::io::ErrorKind::Interrupted);
    assert_eq!(
        copy_bounded(&mut &b"abc"[..], &mut sink, 3, |_| {}, &|| false).unwrap(),
        3
    );
}

#[test]
fn apercu_d_une_sauvegarde() {
    let b = Bench::new();
    let backup = FakeBackup::new()
        .with_folders(&[("A", None, None), ("Vide", None, None)])
        .with_notebook("A/B/1.goodnotes", &notebook(1, "1", 1, None, A4))
        .with_notebook("2.goodnotes", &notebook(2, "2", 1, None, A4));
    let path = b.save(&backup, "s.zip");
    let summary = survey_backup(&path).unwrap();
    assert_eq!((summary.notebooks, summary.folders), (2, 3));
    assert!(summary.bytes > 0);
}

#[test]
fn identifiants_stables() {
    let nb = "0F0E0D0C-0B0A-4000-8000-00000000ABC0";
    assert_eq!(notebook_page_id(nb), notebook_page_id(&nb.to_ascii_lowercase()));
    assert_eq!(page_id(nb, "X"), page_id(nb, "x"));
    assert_ne!(page_id(nb, "A"), page_id("autre", "A"));
    assert_ne!(notebook_page_id(nb), page_id(nb, nb));
    assert!(Uuid::parse_str(&notebook_page_id(nb)).is_ok());
}

#[test]
fn empreinte_insensible_a_ce_que_l_editeur_ajoute() {
    let meta = |v: Value| v.as_object().unwrap().clone();
    let a = meta(
        json!({ "id": "p", "paper": "blank", "pdf": { "ref": "a.pdf", "page": 1, "width": 600.0, "height": 400 } }),
    );
    let b = meta(
        json!({ "id": "q", "paper": "blank", "pdf": { "height": 400.0, "page": 1.0, "ref": "a.pdf", "width": 600 }, "images": [], "texts": null, "strokeCount": 0 }),
    );
    assert_eq!(signature(&a, 0), signature(&b, 0));
    assert_ne!(signature(&a, 0), signature(&a, 1), "un tracé de plus");
    let c =
        meta(json!({ "id": "p", "paper": "lined", "pdf": { "ref": "a.pdf", "page": 1, "width": 600, "height": 400 } }));
    assert_ne!(signature(&a, 0), signature(&c, 0));
}

// ── Pendant l'import, l'application reste utilisable ─────────────────────────────────────────

#[test]
fn l_application_reste_utilisable_pendant_l_import() {
    let dir = tempfile::tempdir().unwrap();
    let db = std::sync::Arc::new(Database::open(dir.path().join("base.db"), 2).unwrap());
    let mut backup = FakeBackup::new();
    for i in 1..=6 {
        backup = backup.with_notebook(
            &format!("{i}.goodnotes"),
            &notebook(i, &format!("N{i}"), 60, Some(fake_pdf(4 << 20, i)), LANDSCAPE),
        );
    }
    let path = dir.path().join("s.zip");
    std::fs::write(&path, backup.to_zip()).unwrap();
    let page = db
        .write(|s| {
            s.create_page(NewPage {
                parent_id: None,
                title: "Pendant".into(),
                icon: None,
                kind: PageKind::Document,
            })
        })
        .unwrap();
    let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
    let worker = {
        let (db, path, root, done) = (db.clone(), path.clone(), dir.path().to_owned(), done.clone());
        std::thread::spawn(move || {
            let (attachments, work) = (root.join("att"), root.join("work"));
            let started = std::time::Instant::now();
            let report = import_backup(
                &db,
                &path,
                ImportDirs {
                    attachments: &attachments,
                    work: &work,
                },
                ImportOptions {
                    folder_title: "Import",
                    folder_icon: "✍️",
                    untitled: "Sans titre",
                    space: None,
                    reimport: None,
                    limits: gn::Limits::default(),
                },
                &|_| {},
                &|| false,
            )
            .unwrap();
            done.store(true, std::sync::atomic::Ordering::SeqCst);
            (report, started.elapsed())
        })
    };
    let (mut worst_write, mut worst_read, mut rounds) = (std::time::Duration::ZERO, std::time::Duration::ZERO, 0);
    while !done.load(std::sync::atomic::Ordering::SeqCst) {
        let t = std::time::Instant::now();
        db.write(|s| {
            s.update_page(
                &page.id,
                PagePatch {
                    title: Some(format!("Pendant {rounds}")),
                    ..Default::default()
                },
            )
        })
        .unwrap();
        worst_write = worst_write.max(t.elapsed());
        let t = std::time::Instant::now();
        let read = db.read(|s| s.get_page(&page.id)).unwrap();
        worst_read = worst_read.max(t.elapsed());
        assert_eq!(read.title, format!("Pendant {rounds}"));
        rounds += 1;
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let (report, elapsed) = worker.join().unwrap();
    assert_eq!(report.notebooks, 6);
    eprintln!(
        "import de 360 pages en {elapsed:?} ; pendant ce temps {rounds} écritures et lectures, la plus lente : {worst_write:?} / {worst_read:?}"
    );
    assert!(rounds >= 3, "l'écrivain n'a pas été libéré pendant l'import");
    // L'écrivain n'est tenu que le temps d'écrire un carnet (60 pages), jamais pendant sa lecture.
    assert!(worst_write < std::time::Duration::from_millis(1500), "{worst_write:?}");
}

// ── Relecture de la PR 751 ──────────────────────────────────────────────────────────────────

/// Un fond déjà là n'est jamais retiré par un carnet annulé, même quand sa date n'a pas pu être
/// remise (fichier en lecture seule).
#[cfg(unix)]
#[test]
fn un_fond_deja_la_n_est_jamais_retire() {
    use std::os::unix::fs::PermissionsExt;
    let b = Bench::new();
    let pdf = fake_pdf(200_000, 7);
    let one = notebook(1, "Un", 2, Some(pdf.clone()), A4);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("Un.goodnotes", &one), "a.zip"),
        None,
    );
    let file = b.attachments().join(&b.files()[0]);
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o444)).unwrap();
    // Même PDF, 40 pages, annulé au milieu.
    let two = notebook(2, "Deux", 40, Some(pdf), A4);
    let path = b.save(&FakeBackup::new().with_notebook("Deux.goodnotes", &two), "b.zip");
    let seen = Cell::new(0usize);
    let progress = |p: &Progress| seen.set(seen.get().max(p.pages_done));
    let report = b.run_with(&path, None, &|| seen.get() >= 16, &progress).unwrap();
    assert!(report.cancelled);
    assert!(file.exists(), "le fond du premier carnet a été retiré");
    assert!(b.leftovers().is_empty(), "{:?}", b.leftovers());
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
}

/// Un réimport recopie le fond d'une page inchangée s'il a disparu du disque, le garde et le
/// compte.
#[test]
fn un_reimport_recopie_un_fond_disparu() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 3, Some(fake_pdf(8_000, 1)), A4);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip");
    b.run(&path, None);
    let file = b.files()[0].clone();
    for mode in [Reimport::Update, Reimport::Replace] {
        std::fs::remove_file(b.attachments().join(&file)).unwrap();
        let report = b.run(&path, Some(mode));
        assert_eq!(line(&report, "Carnet").status, LineStatus::Unchanged, "{mode:?}");
        assert_eq!(b.files(), vec![file.clone()], "{mode:?}");
        assert_eq!((report.attachments, report.attachments_reused), (1, 0), "{mode:?}");
        assert!(b.leftovers().is_empty(), "{:?}", b.leftovers());
    }
    // Fond présent : rien de recopié, rien de compté comme nouveau.
    let report = b.run(&path, Some(Reimport::Update));
    assert_eq!(report.attachments, 0);
    assert_eq!(b.files(), vec![file]);
}

/// Un second import, ou le nettoyage du lancement, pendant un import : refusé ou sans effet ; le
/// premier arrive complet, avec ses fonds.
#[test]
fn deux_imports_en_meme_temps() {
    let b = Bench::new();
    let one = notebook(1, "Un", 20, Some(fake_pdf(50_000, 1)), A4);
    let two = notebook(2, "Deux", 2, Some(fake_pdf(40_000, 2)), A4);
    let first = b.save(&FakeBackup::new().with_notebook("Un.goodnotes", &one), "a.zip");
    let second = b.save(&FakeBackup::new().with_notebook("Deux.goodnotes", &two), "b.zip");
    let (attachments, work) = (b.attachments(), b.work());
    let dirs = ImportDirs {
        attachments: &attachments,
        work: &work,
    };
    let tried = Cell::new(false);
    let progress = |p: &Progress| {
        if p.pages_done > 0 && !tried.get() {
            tried.set(true);
            let again = b.run_with(&second, None, &|| false, &|_| {});
            assert!(matches!(again, Err(GoodnotesError::Busy)), "{again:?}");
            assert_eq!(recover_interrupted(&b.db, dirs).unwrap(), 0);
        }
    };
    let report = b.run_with(&first, None, &|| false, &progress).unwrap();
    assert!(tried.get());
    assert_eq!(line(&report, "Un").status, LineStatus::Created);
    let cited = b.pages(&notebook_id(&one))[0]["pdf"]["ref"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(b.attachments().join(&cited).exists(), "fond cité absent du disque");
    // Le premier terminé, le dossier de travail est rendu.
    assert_eq!(line(&b.run(&second, None), "Deux").status, LineStatus::Created);
    assert!(b.leftovers().is_empty(), "{:?}", b.leftovers());
}

/// Au lancement : les restes d'un import coupé par la fermeture de l'application sont retirés,
/// sans attendre un nouvel import.
#[test]
fn au_lancement_les_restes_d_un_import_coupe_sont_retires() {
    let b = Bench::new();
    let (attachments, work) = (b.attachments(), b.work());
    let dirs = ImportDirs {
        attachments: &attachments,
        work: &work,
    };
    // Rien à retirer : dossiers absents, la base n'est pas lue.
    assert_eq!(recover_interrupted(&b.db, dirs).unwrap(), 0);
    std::fs::create_dir_all(&work).unwrap();
    std::fs::create_dir_all(&attachments).unwrap();
    let orphan = "11111111-2222-5333-8444-555555555555.pdf";
    std::fs::write(attachments.join(orphan), b"%PDF-1.7").unwrap();
    std::fs::write(attachments.join(".goodnotes-abc.partiel"), b"x").unwrap();
    std::fs::write(work.join("goodnotes-abc.tmp"), vec![0u8; 4096]).unwrap();
    std::fs::write(work.join(PENDING), format!("{orphan}\n")).unwrap();
    std::fs::write(attachments.join("autre.png"), b"x").unwrap();
    assert_eq!(recover_interrupted(&b.db, dirs).unwrap(), 3);
    assert_eq!(b.files(), vec!["autre.png".to_owned()]);
    assert!(std::fs::read_dir(&work).unwrap().next().is_none());
}

/// Carnet mis à la corbeille entre la lecture de la base et l'écriture : laissé à la corbeille,
/// pas recréé, même avec « remplacer ».
#[test]
fn carnet_mis_a_la_corbeille_pendant_le_reimport_reste_a_la_corbeille() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 20, Some(fake_pdf(5_000, 1)), A4);
    let id = notebook_id(&nb);
    let path = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip");
    b.run(&path, None);
    let done = Cell::new(false);
    let progress = |p: &Progress| {
        if p.pages > 0 && !done.get() {
            done.set(true);
            b.store(|s| s.trash_page(&id).unwrap());
        }
    };
    let report = b
        .run_with(&path, Some(Reimport::Replace), &|| false, &progress)
        .unwrap();
    assert!(done.get());
    assert_eq!(line(&report, "Carnet").status, LineStatus::InTrash);
    assert!(!b.store(|s| s.page_exists(&id).unwrap()), "recréé hors de la corbeille");
    assert!(!b
        .store(|s| s.trashed_among(std::slice::from_ref(&id)).unwrap())
        .is_empty());
    assert_eq!(b.files().len(), 1);
}

/// Carnet reçu d'un autre appareil dont l'état n'est pas encore arrivé : laissé tel quel.
#[test]
fn carnet_en_attente_de_son_etat_est_garde() {
    let b = Bench::new();
    let nb = notebook(1, "Carnet", 5, Some(fake_pdf(8_000, 1)), A4);
    let id = notebook_id(&nb);
    b.run(
        &b.save(&FakeBackup::new().with_notebook("C.goodnotes", &nb), "a.zip"),
        None,
    );
    b.store(|s| s.await_doc_state(&id).unwrap());
    let before = b.pages(&id);
    let next = b.save(&FakeBackup::new().with_notebook("C.goodnotes", &newer(&nb)), "b.zip");
    for mode in [Reimport::Update, Reimport::Replace] {
        let report = b.run(&next, Some(mode));
        assert_eq!(line(&report, "Carnet").status, LineStatus::Kept, "{mode:?}");
        assert_eq!(b.pages(&id), before, "{mode:?}");
    }
    assert_eq!(
        b.files().len(),
        1,
        "fond de la sauvegarde plus récente retiré : {:?}",
        b.files()
    );
}
