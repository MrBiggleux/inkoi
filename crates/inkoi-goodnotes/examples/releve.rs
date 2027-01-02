//! Relevé d'une sauvegarde GoodNotes : passe le lecteur sur chaque carnet et chaque page, et
//! donne les comptes, les erreurs et le temps, sans aucun contenu (ni titre, ni nom de carnet,
//! ni texte). Les carnets sont numérotés dans l'ordre de leur chemin.
//!
//! ```text
//! cargo run --release -p inkoi-goodnotes --example releve -- <dossier décompressé>
//! cargo run --release -p inkoi-goodnotes --example releve -- <sauvegarde.zip>
//! cargo run --release -p inkoi-goodnotes --example releve -- <dossier> --page <n° carnet> <n° page> <sortie.json>
//! ```
//!
//! `--page` écrit une page décodée en JSON (tracés, contours, images, fond) hors du dépôt, pour
//! la comparer à son export PDF par GoodNotes (critère de superposition de #558).

use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufReader, Cursor, Read, Seek};
use std::path::{Path, PathBuf};
use std::time::Instant;

use inkoi_goodnotes::{backup_entries, parse_meta, BackupEntryKind, NotebookReader};

fn notebooks(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            notebooks(&p, out);
        } else if p.extension().is_some_and(|e| e == "goodnotes") {
            out.push(p);
        }
    }
}

#[derive(Default)]
struct Acc {
    total: BTreeMap<&'static str, usize>,
    schemas: BTreeMap<u64, usize>,
    tools: BTreeMap<String, usize>,
    att_kinds: BTreeMap<String, usize>,
    unknown_reasons: BTreeMap<String, usize>,
    unknown_events: BTreeMap<u32, usize>,
    points: usize,
    outlines_missing: usize,
}

fn survey<R: Read + Seek>(reader: R, acc: &mut Acc) -> inkoi_goodnotes::Result<String> {
    let mut r = NotebookReader::open(reader)?;
    *acc.schemas.entry(r.schema()).or_default() += 1;
    let nb = r.notebook()?;
    let mut c: BTreeMap<&'static str, usize> = BTreeMap::new();
    for a in &nb.attachments {
        *acc.att_kinds.entry(format!("{:?}", a.kind)).or_default() += 1;
    }
    for (k, n) in &nb.unknown_events {
        *acc.unknown_events.entry(*k).or_default() += n;
    }
    *c.entry("pages").or_default() += nb.pages.len();
    *c.entry("anomalies").or_default() += nb.anomalies.len();
    *c.entry("fonds").or_default() += nb.pages.iter().filter(|p| p.background.is_some()).count();
    for page in &nb.pages {
        match r.page_content(page) {
            Ok(pc) => {
                let shapes = pc.strokes.iter().filter(|s| s.shape.is_some()).count();
                *c.entry("tracés").or_default() += pc.strokes.len() - shapes;
                *c.entry("formes").or_default() += shapes;
                *c.entry("textes").or_default() += pc.texts.len();
                *c.entry("images").or_default() += pc.images.len();
                *c.entry("supprimés").or_default() += pc.deleted;
                *c.entry("remplacés").or_default() += pc.superseded;
                *c.entry("inconnus").or_default() += pc.unknown.len();
                *c.entry("erreurs d'élément").or_default() += pc.errors.len();
                *c.entry("pages incomplètes").or_default() += usize::from(!pc.is_complete());
                for s in &pc.strokes {
                    *acc.tools.entry(format!("{:?}", s.tool)).or_default() += 1;
                    acc.points += s.parts.iter().map(|p| 1 + p.curves.len()).sum::<usize>();
                    acc.outlines_missing += usize::from(s.outline.is_none() && s.shape.is_none());
                }
                for u in &pc.unknown {
                    *acc.unknown_reasons.entry(u.reason.clone()).or_default() += 1;
                }
                for e in &pc.errors {
                    *acc.unknown_reasons.entry(format!("erreur {}", e.code)).or_default() += 1;
                }
            }
            Err(e) => {
                *c.entry("pages en erreur").or_default() += 1;
                *acc.unknown_reasons.entry(format!("page : {}", e.code())).or_default() += 1;
            }
        }
    }
    for (k, v) in &c {
        *acc.total.entry(k).or_default() += v;
    }
    Ok(c.iter().map(|(k, v)| format!("{k} {v}")).collect::<Vec<_>>().join(", "))
}

fn report(i: usize, size: u64, ms: f64, result: inkoi_goodnotes::Result<String>, acc: &mut Acc) {
    match result {
        Ok(s) => println!("carnet {:2} ({:>9} o, {:7.1} ms) : {s}", i + 1, size, ms),
        Err(e) => {
            *acc.total.entry("carnets en erreur").or_default() += 1;
            println!("carnet {:2} ({:>9} o) : ERREUR {} ({})", i + 1, size, e.code(), e);
        }
    }
}

fn summary(acc: &Acc, n: usize, ms: f64) {
    println!("\nTOTAL : {n} carnets en {ms:.0} ms");
    for (k, v) in &acc.total {
        println!("  {k} : {v}");
    }
    println!("  points de ligne médiane : {}", acc.points);
    println!("  tracés sans contour lisible : {}", acc.outlines_missing);
    println!("  versions du format : {:?}", acc.schemas);
    println!("  outils : {:?}", acc.tools);
    println!("  pièces jointes : {:?}", acc.att_kinds);
    println!("  évènements inconnus : {:?}", acc.unknown_events);
    println!("  éléments inconnus ou en erreur : {:?}", acc.unknown_reasons);
}

/// `.goodnotesmeta` : nombre de dossiers, puis les noms de symboles et de couleurs employés
/// (le vocabulaire de GoodNotes, jamais un nom de dossier), pour compléter la table des icônes
/// de l'import (`inkoi_core::goodnotes::icons`, #559).
fn meta(bytes: &[u8]) {
    match parse_meta(bytes) {
        Ok(m) => {
            println!(
                ".goodnotesmeta : {} dossiers, version {}",
                m.items.len(),
                m.compatibility_version
            );
            let mut symbols: BTreeMap<String, usize> = BTreeMap::new();
            let mut colors: BTreeMap<String, usize> = BTreeMap::new();
            for item in &m.items {
                if let Some(s) = &item.symbol {
                    *symbols.entry(s.clone()).or_default() += 1;
                }
                if let Some(c) = &item.color {
                    *colors.entry(c.clone()).or_default() += 1;
                }
            }
            let list = |m: &BTreeMap<String, usize>| {
                m.iter()
                    .map(|(k, n)| format!("{k} ({n})"))
                    .collect::<Vec<_>>()
                    .join(", ")
            };
            println!("  symboles : {}", list(&symbols));
            println!("  couleurs : {}", list(&colors));
        }
        Err(e) => println!(".goodnotesmeta : erreur {}", e.code()),
    }
}

/// Sauvegarde encore en ZIP : chaque carnet est une entrée, lue en mémoire (bornée) puis ouverte.
fn from_zip(path: &Path) {
    let start_all = Instant::now();
    let mut zip = zip::ZipArchive::new(BufReader::new(File::open(path).expect("archive"))).expect("archive ZIP");
    let entries = backup_entries(&mut zip).expect("entrées");
    let mut acc = Acc::default();
    let mut notebooks: Vec<_> = entries.iter().filter(|e| e.kind == BackupEntryKind::Notebook).collect();
    notebooks.sort_by(|a, b| a.path.cmp(&b.path));
    let folders: std::collections::BTreeSet<_> = notebooks.iter().filter_map(|e| e.folder.as_deref()).collect();
    println!("{} carnets, {} dossiers", notebooks.len(), folders.len());
    for e in entries.iter().filter(|e| e.kind == BackupEntryKind::Meta) {
        let mut bytes = Vec::new();
        zip.by_index(e.index)
            .expect("entrée")
            .take(1 << 20)
            .read_to_end(&mut bytes)
            .expect("lecture");
        meta(&bytes);
    }
    for (i, e) in notebooks.iter().enumerate() {
        let start = Instant::now();
        // Réservation plafonnée : la taille déclarée par l'archive peut mentir.
        let mut bytes = Vec::with_capacity(e.size.min(16 << 20) as usize);
        zip.by_index(e.index)
            .expect("entrée")
            .take(1 << 30)
            .read_to_end(&mut bytes)
            .expect("lecture");
        let result = survey(Cursor::new(bytes), &mut acc);
        report(i, e.size, start.elapsed().as_secs_f64() * 1000.0, result, &mut acc);
    }
    summary(&acc, notebooks.len(), start_all.elapsed().as_secs_f64() * 1000.0);
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let root = PathBuf::from(args.get(1).expect("dossier ou archive de la sauvegarde"));
    if root.is_file() {
        return from_zip(&root);
    }
    let mut list = Vec::new();
    notebooks(&root, &mut list);

    if args.get(2).map(String::as_str) == Some("--page") {
        let n: usize = args[3].parse().expect("numéro de carnet");
        let p: usize = args[4].parse().expect("numéro de page");
        let mut r = NotebookReader::open(BufReader::new(File::open(&list[n - 1]).expect("carnet"))).expect("ouverture");
        let nb = r.notebook().expect("carnet");
        let page = &nb.pages[p - 1];
        let content = r.page_content(page).expect("page");
        let json = serde_json::json!({ "page": page, "content": content, "pdfAttachments": nb.attachments });
        std::fs::write(&args[5], serde_json::to_vec(&json).unwrap()).expect("écriture");
        eprintln!("page écrite : {}", args[5]);
        return;
    }

    if let Ok(bytes) = std::fs::read(root.join(".goodnotesmeta")) {
        meta(&bytes);
    }
    let start_all = Instant::now();
    let mut acc = Acc::default();
    for (i, path) in list.iter().enumerate() {
        let start = Instant::now();
        let size = std::fs::metadata(path).map(|m| m.len()).unwrap_or(0);
        let result = File::open(path)
            .map_err(|e| inkoi_goodnotes::Error::Io(e.to_string()))
            .and_then(|f| survey(BufReader::new(f), &mut acc));
        report(i, size, start.elapsed().as_secs_f64() * 1000.0, result, &mut acc);
    }
    summary(&acc, list.len(), start_all.elapsed().as_secs_f64() * 1000.0);
}
