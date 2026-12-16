//! Déplacement du coffre sur la base de référence (ADR 0007, M2.5, #662).
//!
//! ```text
//! cargo run --release -p inkoi-core --example perf -- --generate <dossier>
//! cargo run --release -p inkoi-sync --example relocate -- --prepare <dossier> <travail>
//! cp -a <travail> <essai>
//! cargo run --release -p inkoi-sync --example relocate -- --run <essai> [deplacement|retard]
//! ```
//!
//! `--prepare` publie la base de référence dans un coffre neuf (`<travail>/coffre`), en garde une
//! copie (`<travail>/ancienne`), puis modifie cinquante pages et les publie : la copie est en
//! retard d'un passage. `--run` mesure, sur une copie du dossier de travail (`cp -a` garde les
//! dates ; il retire le coffre) :
//! - `deplacement` : la copie contrôlée, le contrôle d'avant retrait, la complétion d'une copie à
//!   jour, un passage dans le nouveau dossier, puis le retrait de l'ancien ;
//! - `retard` : le contrôle d'avant retrait et la complétion de la copie en retard.
//!
//! Pour compter les lectures (un coffre sain ne doit pas être lu davantage, #662), lancer `--run`
//! sous `strace -f -c -e trace=openat,read,statx,fstat` : les comptes se comparent d'une version
//! à l'autre sur des copies du même dossier de travail.

use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use inkoi_core::SqliteStore;
use inkoi_sync::relocate::{complete_vault, copy_vault, remove_vault, uncovered_files, CopyHooks};
use inkoi_sync::{create_vault, read_header, sync, SyncOptions, Vault};

const PASSPHRASE: &str = "phrase de mesure";
const DEVICE: &str = "0123456789abcdef0123456789abcdef";
/// Pages modifiées après la copie gardée : autant de versions que la complétion remplace.
const EDITED: usize = 50;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["--prepare", base, work] => prepare(Path::new(base), Path::new(work)),
        ["--run", work] => run(Path::new(work), true, true),
        ["--run", work, "deplacement"] => run(Path::new(work), true, false),
        ["--run", work, "retard"] => run(Path::new(work), false, true),
        _ => panic!("Usage : relocate --prepare <dossier de la base> <travail> | --run <travail> [deplacement|retard]"),
    }
}

fn prepare(base: &Path, work: &Path) {
    std::fs::create_dir_all(work).expect("dossier de travail");
    let db = work.join("notylus.db");
    std::fs::copy(base.join("notylus.db"), &db).expect("copie de la base");
    let root = work.join("coffre");
    std::fs::create_dir_all(&root).expect("coffre");
    let attachments = work.join("pieces-jointes");
    std::fs::create_dir_all(&attachments).expect("pièces jointes");
    // Quelques pièces jointes : le contrôle d'avant retrait les déchiffre une à une.
    for n in 0..20u8 {
        let name = format!("{:032x}.png", u128::from(n) + 1);
        std::fs::write(attachments.join(name), vec![n + 1; 64 * 1024]).expect("pièce jointe");
    }
    // Coffre « léger » (dérivation de clé rapide) : seul le déplacement est mesuré.
    let vault = create_vault(&root, PASSPHRASE, true).expect("coffre");
    let store = Mutex::new(SqliteStore::open(&db).expect("base"));
    let options = SyncOptions {
        root: &root,
        vault: &vault,
        device: DEVICE,
        device_name: "Mesure",
        attachments: Some(&attachments),
    };
    sync(&store, &options).expect("premier passage");
    // Documents tenus en Yjs : leurs journaux font partie du coffre déplacé.
    let ids = store.lock().expect("base").unseeded_documents().expect("documents");
    for id in &ids {
        store.lock().expect("base").seed_document(id).expect("amorce");
    }
    sync(&store, &options).expect("passage des documents");
    copy_vault(&root, &work.join("ancienne"), &vault, &CopyHooks::default()).expect("copie gardée");
    // La copie gardée prend du retard : des pages modifiées, publiées dans le coffre seulement.
    let pages: Vec<String> = {
        let store = store.lock().expect("base");
        let docs = store.doc_state_ids().expect("documents");
        let mut ids: Vec<String> = store
            .list_pages()
            .expect("pages")
            .into_iter()
            .filter(|page| !docs.contains(&page.id))
            .map(|page| page.id)
            .collect();
        ids.sort();
        ids.truncate(EDITED);
        ids
    };
    // Une seconde plus tard : les dates des fichiers réécrits se lisent nettement plus récentes.
    std::thread::sleep(std::time::Duration::from_millis(2_500));
    for id in &pages {
        let store = store.lock().expect("base");
        let title = format!("{} (mesure)", store.get_page(id).expect("page").title);
        let patch = inkoi_core::PagePatch {
            title: Some(title),
            ..Default::default()
        };
        store.update_page(id, patch).expect("modification");
    }
    let report = sync(&store, &options).expect("passage des modifications");
    println!(
        "Coffre prêt : {} fichiers, copie gardée en retard de {} versions de pages.",
        count(&root),
        report.sent
    );
}

fn count(dir: &Path) -> usize {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => count(&entry.path()),
            _ => 1,
        })
        .sum()
}

fn run(work: &Path, moving: bool, stale_copy: bool) {
    let root = work.join("coffre");
    let header = read_header(&root).expect("en-tête").expect("coffre");
    let vault = Vault::unlock(&header, PASSPHRASE).expect("phrase");
    let hooks = CopyHooks::default();
    let files = count(&root);
    println!("| Déplacement du coffre ({files} fichiers) | Durée (ms) | Remarque |");
    println!("| --- | ---: | --- |");
    let timed = |label: &str, action: &mut dyn FnMut() -> String| {
        let start = Instant::now();
        let note = action();
        println!("| {label} | {:.1} | {note} |", start.elapsed().as_secs_f64() * 1e3);
    };
    let dest = work.join("nouveau");
    let stale = work.join("ancienne");
    if stale_copy {
        timed("Contrôle d'avant retrait, copie en retard", &mut || {
            let uncovered = uncovered_files(&root, &stale, &vault).expect("contrôle");
            format!("{} fichiers à garder", uncovered.total)
        });
        timed("Complétion d'une copie en retard", &mut || {
            let done = complete_vault(&root, &stale, &vault, &hooks).expect("complétion");
            format!("{} fichiers recopiés", done.files)
        });
    }
    if !moving {
        return;
    }
    timed("Copie contrôlée vers un dossier libre", &mut || {
        let report = copy_vault(&root, &dest, &vault, &hooks).expect("copie");
        format!("{} fichiers, {} octets", report.files, report.bytes)
    });
    timed("Contrôle d'avant retrait, copie à jour", &mut || {
        let uncovered = uncovered_files(&root, &dest, &vault).expect("contrôle");
        format!("{} fichiers à garder", uncovered.total)
    });
    timed("Complétion d'une copie à jour", &mut || {
        let done = complete_vault(&root, &dest, &vault, &hooks).expect("complétion");
        format!("{} fichiers recopiés", done.files)
    });
    // L'appareil relié au nouveau dossier y synchronise : sa fiche y est réécrite, plus récente
    // que celle de l'ancien dossier.
    let store = Mutex::new(SqliteStore::open(work.join("notylus.db")).expect("base"));
    let attachments = work.join("pieces-jointes");
    timed("Passage sans changement dans le nouveau dossier", &mut || {
        let options = SyncOptions {
            root: &dest,
            vault: &vault,
            device: DEVICE,
            device_name: "Mesure",
            attachments: Some(&attachments),
        };
        let report = sync(&store, &options).expect("passage");
        format!("{} pages envoyées", report.sent)
    });
    timed("Retrait de l'ancien dossier", &mut || {
        let removed = remove_vault(&root, &dest, &vault, &hooks).expect("retrait");
        format!("{} fichiers retirés", removed.files)
    });
}
