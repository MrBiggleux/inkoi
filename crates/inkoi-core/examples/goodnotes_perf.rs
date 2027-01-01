//! Mesure de l'import d'une sauvegarde GoodNotes (#559) sur une sauvegarde **fabriquée** aux
//! dimensions de celle de l'auteur (docs/formats/goodnotes.md) : 16 carnets, 4 dossiers,
//! 3 129 pages, toutes sur un fond PDF, dont un carnet de 1 871 pages sur un PDF de 120 Mo.
//! Aucun carnet réel n'est lu.
//!
//! ```text
//! cargo run --release -p inkoi-core --example goodnotes_perf -- --generate <dossier>
//! /usr/bin/time -l cargo run --release -p inkoi-core --example goodnotes_perf -- --run <dossier>
//! ```
//!
//! `--run` importe la sauvegarde dans une base neuve (`<dossier>/base.db`, pièces jointes dans
//! `<dossier>/attachments`) pendant qu'un autre fil écrit et relit une page toutes les 20 ms,
//! comme l'interface : il donne la durée de l'import, le temps le plus long d'une écriture et
//! d'une lecture faites pendant ce temps, un second import (rien à refaire), puis l'export de
//! l'archive « toutes mes données ». Le pic de mémoire se lit avec `/usr/bin/time -l`.
//! `inkoi-sync --example goodnotes_vault -- <dossier>` mesure ensuite le coffre.
//!
//! **Essai sur une vraie sauvegarde**, en local, dans une base jetable, sans rien afficher d'autre
//! que des comptes (ni titre, ni nom de dossier, ni chemin) :
//!
//! ```text
//! /usr/bin/time -l target/release/examples/goodnotes_perf --import <sauvegarde.zip> <dossier jetable vide>
//! ```

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use inkoi_core::goodnotes::{import_backup, ImportDirs, ImportOptions};
use inkoi_core::{Database, NewPage, PageKind, PagePatch};
use inkoi_goodnotes::fabrique::{fake_pdf, uuid, FakeBackup, FakeElement, FakeNotebook, FakePage};

const A4: (f32, f32) = (1091.3466, 1543.4645);
const LANDSCAPE: (f32, f32) = (1543.4645, 1091.3466);

/// Carnet de `pages` pages sur un PDF de `pdf_size` octets (une page du PDF par page, en
/// boucle sur `pdf_pages`), un tracé sur deux pages sur trois (les éléments sont lus et comptés).
fn notebook(seed: u64, pages: usize, pdf: Vec<u8>, pdf_pages: u64, size: (f32, f32)) -> FakeNotebook {
    let mut nb = FakeNotebook::new(&format!("Carnet {seed}"));
    nb.id = uuid(0x100 + seed);
    let att = uuid(0x9000 + seed);
    nb.attachments = vec![(att.clone(), pdf)];
    nb.pages = (0..pages)
        .map(|i| {
            let mut p = FakePage::new(seed * 100_000 + i as u64, &format!("k{i:06}"));
            p.size = size;
            p.background = Some((att.clone(), i as u64 % pdf_pages + 1));
            if i % 3 != 2 {
                p.elements.push(FakeElement::stroke(
                    0x2000 + i as u64,
                    vec![
                        (100.0, 100.0, 1.0),
                        (150.0, 120.0, 1.5),
                        (200.0, 100.0, 1.0),
                        (260.0, 140.0, 1.2),
                    ],
                ));
            }
            p
        })
        .collect();
    nb
}

fn generate(dir: &Path) {
    std::fs::create_dir_all(dir).expect("dossier");
    let start = Instant::now();
    let mut backup = FakeBackup::new().with_folders(&[
        ("Planificateurs", Some("calendar"), Some("orange")),
        ("Cours", Some("graduationcap"), Some("blue")),
        ("Cours/2026", None, Some("green")),
        ("Notes", Some("star"), None),
    ]);
    // Le gros carnet : 1 871 pages en paysage sur un PDF de 120 Mo (366 pages, comme un agenda).
    backup = backup.with_notebook(
        "Planificateurs/Agenda.goodnotes",
        &notebook(1, 1_871, fake_pdf(120 << 20, 1), 366, LANDSCAPE),
    );
    // Quinze autres carnets, 1 258 pages en tout ; deux d'entre eux partagent le même PDF.
    let shared = fake_pdf(3 << 20, 99);
    let folders = ["Planificateurs", "Cours", "Cours/2026", "Notes", ""];
    let mut left = 1_258usize;
    for n in 0..15u64 {
        let pages = if n == 14 { left } else { 84 };
        left -= pages;
        let (pdf, size) = match n {
            0 | 1 => (shared.clone(), A4),
            n if n % 4 == 0 => (fake_pdf(4 << 20, n + 10), LANDSCAPE),
            n => (fake_pdf(((n % 5) as usize + 1) << 20, n + 10), A4),
        };
        let folder = folders[n as usize % folders.len()];
        let path = if folder.is_empty() {
            format!("Carnet {n}.goodnotes")
        } else {
            format!("{folder}/Carnet {n}.goodnotes")
        };
        backup = backup.with_notebook(&path, &notebook(n + 2, pages, pdf, 40, size));
    }
    let file = std::fs::File::create(dir.join("goodnotes.zip")).expect("sauvegarde");
    backup.write_to(std::io::BufWriter::new(file)).expect("écriture");
    let bytes = std::fs::metadata(dir.join("goodnotes.zip")).expect("taille").len();
    println!(
        "Sauvegarde fabriquée : 16 carnets, 3 129 pages, {:.1} Mo, en {:.1} s",
        bytes as f64 / 1e6,
        start.elapsed().as_secs_f64()
    );
}

fn dir_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().filter_map(|e| e.metadata().ok()).map(|m| m.len()).sum())
        .unwrap_or(0)
}

fn run(dir: &Path) {
    let _ = std::fs::remove_file(dir.join("base.db"));
    let _ = std::fs::remove_dir_all(dir.join("attachments"));
    let db = Arc::new(Database::open(dir.join("base.db"), 2).expect("base"));
    let page = db
        .write(|s| {
            s.create_page(NewPage {
                parent_id: None,
                title: "Pendant l'import".into(),
                icon: None,
                kind: PageKind::Document,
            })
        })
        .expect("page");
    let done = Arc::new(AtomicBool::new(false));
    let (attachments, work) = (dir.join("attachments"), dir.join("work"));
    let importer = {
        let (db, done, backup, attachments, work) = (
            db.clone(),
            done.clone(),
            dir.join("goodnotes.zip"),
            attachments.clone(),
            work.clone(),
        );
        std::thread::spawn(move || {
            let import = |reimport| {
                let start = Instant::now();
                let report = import_backup(
                    &db,
                    &backup,
                    ImportDirs {
                        attachments: &attachments,
                        work: &work,
                    },
                    ImportOptions {
                        folder_title: "Importé de Goodnotes — mesure",
                        folder_icon: "✍️",
                        untitled: "Sans titre",
                        space: None,
                        reimport,
                        limits: Default::default(),
                    },
                    &|_| {},
                    &|| false,
                )
                .expect("import");
                (report, start.elapsed())
            };
            let first = import(None);
            done.store(true, Ordering::SeqCst);
            let second = import(None);
            (first, second)
        })
    };
    let (mut writes, mut reads) = (Vec::new(), Vec::new());
    // Plus longue attente de l'écrivain : sondé toutes les millisecondes entre deux écritures.
    let mut longest_hold = Duration::ZERO;
    let mut n = 0;
    while !done.load(Ordering::SeqCst) {
        let probe = Instant::now();
        while probe.elapsed() < Duration::from_millis(20) {
            let waited = Instant::now();
            loop {
                match db.writer().try_lock() {
                    Ok(_) => break,
                    Err(_) => std::thread::sleep(Duration::from_millis(1)),
                }
            }
            longest_hold = longest_hold.max(waited.elapsed());
            std::thread::sleep(Duration::from_millis(1));
        }
        let t = Instant::now();
        db.write(|s| {
            s.update_page(
                &page.id,
                PagePatch {
                    title: Some(format!("Pendant l'import {n}")),
                    ..Default::default()
                },
            )
        })
        .expect("écriture");
        writes.push(t.elapsed());
        let t = Instant::now();
        db.read(|s| s.get_page(&page.id)).expect("lecture");
        reads.push(t.elapsed());
        n += 1;
    }
    let ((report, elapsed), (again, again_elapsed)) = importer.join().expect("import");
    let pct = |v: &mut Vec<Duration>, p: f64| {
        v.sort();
        v.get(((v.len() as f64 - 1.0) * p).round() as usize)
            .copied()
            .unwrap_or_default()
            .as_secs_f64()
            * 1e3
    };
    println!("| Mesure | Valeur |");
    println!("| --- | ---: |");
    println!("| Import (16 carnets, 3 129 pages) | {:.1} s |", elapsed.as_secs_f64());
    println!(
        "| Carnets, dossiers, pages de carnet, fonds nouveaux / réutilisés | {}, {}, {}, {} / {} |",
        report.notebooks, report.folders, report.notebook_pages, report.attachments, report.attachments_reused
    );
    println!("| Pas repris (tracés comptés) | {} |", report.not_taken.strokes);
    println!(
        "| Pendant l'import : {} écritures et lectures d'une page, médiane / plus lente | {:.1} / {:.1} ms, {:.1} / {:.1} ms |",
        writes.len(),
        pct(&mut writes.clone(), 0.5),
        pct(&mut writes, 1.0),
        pct(&mut reads.clone(), 0.5),
        pct(&mut reads, 1.0)
    );
    println!(
        "| Plus longue attente de l'écrivain pendant l'import (écriture d'un carnet) | {:.1} ms |",
        longest_hold.as_secs_f64() * 1e3
    );
    println!(
        "| Second import (même sauvegarde) : carnets laissés, durée | {}, {:.2} s |",
        again.skipped,
        again_elapsed.as_secs_f64()
    );
    println!(
        "| Pièces jointes sur le disque | {:.1} Mo |",
        dir_size(&attachments) as f64 / 1e6
    );
    println!(
        "| Base (sans le journal WAL) | {:.1} Mo |",
        std::fs::metadata(dir.join("base.db")).map(|m| m.len()).unwrap_or(0) as f64 / 1e6
    );
    println!(
        "| Fichiers laissés dans le dossier de travail | {} |",
        std::fs::read_dir(&work).map(|d| d.count()).unwrap_or(0)
    );
    // Écriture seule du plus gros carnet (ce que l'import fait sous l'écrivain), dans une base neuve.
    let big = db
        .read(|s| {
            let id = s
                .list_pages()?
                .into_iter()
                .find(|p| p.title == "Carnet 1")
                .map(|p| p.id)
                .expect("gros carnet");
            s.get_page(&id)
        })
        .expect("carnet");
    let fresh = Database::open_in_memory().expect("base");
    let start = Instant::now();
    fresh
        .write(|s| {
            s.transaction(|s| {
                s.import_page(&inkoi_core::Page {
                    parent_id: None,
                    ..big.clone()
                })
            })
        })
        .expect("écriture");
    println!(
        "| Écriture seule du carnet de 1 871 pages (une transaction, base neuve) | {:.1} ms |",
        start.elapsed().as_secs_f64() * 1e3
    );
    let start = Instant::now();
    let archive = dir.join("archive.zip");
    inkoi_core::archive::export_to_file(&db, &[], &attachments, "mesure", &archive).expect("archive");
    println!(
        "| Archive « toutes mes données » : durée, poids | {:.1} s, {:.1} Mo |",
        start.elapsed().as_secs_f64(),
        std::fs::metadata(&archive).map(|m| m.len()).unwrap_or(0) as f64 / 1e6
    );
    let _ = std::fs::remove_file(&archive);
}

/// Importe une vraie sauvegarde dans une base neuve de `dir` (dossier jetable, vide) et n'affiche
/// que des comptes.
fn import_real(backup: &Path, dir: &Path) {
    assert!(
        !dir.exists() || std::fs::read_dir(dir).map(|mut d| d.next().is_none()).unwrap_or(false),
        "le dossier jetable doit être vide ou absent"
    );
    std::fs::create_dir_all(dir).expect("dossier");
    let db = Database::open(dir.join("base.db"), 2).expect("base");
    let (attachments, work) = (dir.join("attachments"), dir.join("work"));
    let start = Instant::now();
    let report = import_backup(
        &db,
        backup,
        ImportDirs {
            attachments: &attachments,
            work: &work,
        },
        ImportOptions {
            folder_title: "Importé de Goodnotes — essai",
            folder_icon: "✍️",
            untitled: "Sans titre",
            space: None,
            reimport: None,
            limits: Default::default(),
        },
        &|_| {},
        &|| false,
    );
    let elapsed = start.elapsed();
    let report = match report {
        Ok(report) => report,
        Err(e) => {
            println!(
                "Sauvegarde refusée : {}",
                match &e {
                    inkoi_core::goodnotes::GoodnotesError::Reader(r) => r.code().to_owned(),
                    other => format!("{other:?}").chars().take(40).collect(),
                }
            );
            return;
        }
    };
    let mut statuses = std::collections::BTreeMap::new();
    let mut errors = std::collections::BTreeMap::new();
    for line in &report.lines {
        *statuses.entry(format!("{:?}", line.status)).or_insert(0usize) += 1;
        if let Some(code) = &line.error {
            *errors.entry(code.clone()).or_insert(0usize) += 1;
        }
    }
    let mut issues = std::collections::BTreeMap::new();
    for issue in &report.issues {
        *issues.entry(format!("{:?}", issue.code)).or_insert(0usize) += 1;
    }
    let (pages_in_base, notebooks_in_base, notebook_pages) = db
        .read(|s| {
            let pages = s.list_pages()?;
            let mut count = 0;
            for p in pages.iter().filter(|p| p.kind == PageKind::Notebook) {
                count += s.get_page_light(&p.id)?.content["pages"].as_array().map_or(0, Vec::len);
            }
            Ok((
                pages.len(),
                pages.iter().filter(|p| p.kind == PageKind::Notebook).count(),
                count,
            ))
        })
        .expect("base");
    println!("Durée : {:.1} s", elapsed.as_secs_f64());
    println!(
        "Carnets créés {}, dossiers {}, pages de carnet {}, fonds nouveaux {} / réutilisés {}",
        report.notebooks, report.folders, report.notebook_pages, report.attachments, report.attachments_reused
    );
    println!("Lignes du bilan : {statuses:?} ; erreurs : {errors:?}");
    println!(
        "Remarques (nombre par code) : {issues:?}, omises {}",
        report.issues_omitted
    );
    println!(
        "Pas repris : {} tracés, {} zones de texte, {} images, {} inconnus, {} pages illisibles",
        report.not_taken.strokes,
        report.not_taken.texts,
        report.not_taken.images,
        report.not_taken.unknown,
        report.not_taken.unreadable_pages
    );
    println!(
        "Pages sans fond : {}",
        report.lines.iter().map(|l| l.backgrounds_missing).sum::<usize>()
    );
    println!(
        "Base : {pages_in_base} pages dont {notebooks_in_base} carnets, {notebook_pages} pages de carnet ; pièces jointes : {:.1} Mo",
        dir_size(&attachments) as f64 / 1e6
    );
    println!(
        "Dossier de travail : {} fichier(s) laissé(s) ; annulé {}, arrêté {:?}, restants {}",
        std::fs::read_dir(&work).map(|d| d.count()).unwrap_or(0),
        report.cancelled,
        report.stopped,
        report.remaining.len()
    );
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    match args.get(1).map(String::as_str) {
        Some("--generate") => generate(Path::new(args.get(2).expect("dossier"))),
        Some("--run") => run(Path::new(args.get(2).expect("dossier"))),
        Some("--import") => import_real(
            Path::new(args.get(2).expect("sauvegarde")),
            Path::new(args.get(3).expect("dossier jetable")),
        ),
        _ => eprintln!("Usage : goodnotes_perf --generate <dossier> | --run <dossier> | --import <sauvegarde.zip> <dossier jetable>"),
    }
}
