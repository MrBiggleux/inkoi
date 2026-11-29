//! Journal Yjs du coffre v2 sur le document de référence (ADR 0005 et 0007, #100).
//!
//! ```text
//! cargo run --release -p inkoi-sync --example journal
//! ```
//!
//! Un document de 2 000 paragraphes (forme de `y-prosemirror`) publié d'un bloc, puis
//! 10 000 modifications d'un caractère, chacune ajoutée au journal avec le compactage par défaut.
//! Mesures : ajout, compactage, lecture complète par un nouvel appareil, lecture d'une
//! modification par un appareil à jour.

use std::path::Path;
use std::time::Instant;

use inkoi_sync::{create_vault, CompactPolicy, Cursors, Journal};
use yrs::updates::decoder::Decode;
use yrs::{Doc, GetString, Text, Transact, Update, XmlElementPrelim, XmlFragment, XmlOut, XmlTextPrelim};

const BLOCKS: u32 = 2_000;
const EDITS: u32 = 10_000;
const DOC: &str = "document-de-reference";
const WRITER: &str = "0123456789abcdef0123456789abcdef";
const READER: &str = "fedcba9876543210fedcba9876543210";

fn ms(start: Instant) -> f64 {
    start.elapsed().as_secs_f64() * 1e3
}

fn percentile(values: &mut [f64], p: f64) -> f64 {
    values.sort_by(f64::total_cmp);
    values[((values.len() - 1) as f64 * p).round() as usize]
}

fn size_of(dir: &Path) -> (usize, u64) {
    let mut files = 0;
    let mut bytes = 0;
    for entry in walk(dir) {
        files += 1;
        bytes += entry.metadata().map(|m| m.len()).unwrap_or(0);
    }
    (files, bytes)
}

fn walk(dir: &Path) -> Vec<std::fs::DirEntry> {
    let mut out = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.path().is_dir() {
            out.extend(walk(&entry.path()));
        } else {
            out.push(entry);
        }
    }
    out
}

/// Texte du paragraphe `index` (premier enfant texte de l'élément).
fn paragraph_text(doc: &Doc, index: u32) -> yrs::XmlTextRef {
    let fragment = doc.get_or_insert_xml_fragment("prosemirror");
    let txn = doc.transact();
    let Some(XmlOut::Element(paragraph)) = fragment.get(&txn, index) else {
        panic!("paragraphe {index}");
    };
    let Some(XmlOut::Text(text)) = paragraph.get(&txn, 0) else {
        panic!("texte du paragraphe {index}");
    };
    text
}

fn main() {
    let work = tempfile::tempdir().expect("dossier temporaire");
    let root = work.path();
    // Coffre « léger » (dérivation de clé rapide) : seul le journal est mesuré.
    let vault = create_vault(root, "phrase de mesure", true).expect("coffre");
    let writer = Journal::new(root, &vault, WRITER);
    let policy = CompactPolicy::default();

    // Document initial, publié en une mise à jour.
    let doc = Doc::new();
    let fragment = doc.get_or_insert_xml_fragment("prosemirror");
    let initial = {
        let mut txn = doc.transact_mut();
        for i in 0..BLOCKS {
            let paragraph = fragment.push_back(&mut txn, XmlElementPrelim::empty("paragraph"));
            paragraph.push_back(
                &mut txn,
                XmlTextPrelim::new(format!(
                    "Paragraphe {i} : texte de référence pour la mesure du journal."
                )),
            );
        }
        txn.encode_update_v1()
    };
    let start = Instant::now();
    writer.append(DOC, &initial, 1).expect("mise à jour initiale");
    let initial_ms = ms(start);

    // 10 000 modifications d'un caractère, réparties sur le document.
    let texts: Vec<_> = (0..BLOCKS).map(|i| paragraph_text(&doc, i)).collect();
    let mut appends = Vec::with_capacity(EDITS as usize);
    let mut compactions = Vec::new();
    for i in 0..EDITS {
        let update = {
            let text = &texts[(i * 7919 % BLOCKS) as usize];
            let mut txn = doc.transact_mut();
            text.insert(&mut txn, 0, "x");
            txn.encode_update_v1()
        };
        let start = Instant::now();
        writer.append(DOC, &update, 1).expect("ajout");
        appends.push(ms(start));
        let start = Instant::now();
        if writer.compact(DOC, policy, 1).expect("compactage").is_some() {
            compactions.push(ms(start));
        }
    }
    let (files, bytes) = size_of(&root.join("devices"));

    // Un nouvel appareil lit tout.
    let reader = Journal::new(root, &vault, READER);
    let mut cursors = Cursors::default();
    let start = Instant::now();
    let read = reader.read_remote(&mut cursors).expect("lecture");
    let full_read = ms(start);
    let copy = Doc::new();
    let start = Instant::now();
    copy.transact_mut()
        .apply_update(Update::decode_v1(&read.docs[0].update).expect("décodage"))
        .expect("application");
    let full_apply = ms(start);

    // Puis une modification de plus.
    {
        let mut txn = doc.transact_mut();
        texts[0].insert(&mut txn, 0, "y");
        let update = txn.encode_update_v1();
        drop(txn);
        writer.append(DOC, &update, 1).expect("ajout");
    }
    let start = Instant::now();
    let one = reader.read_remote(&mut cursors).expect("lecture");
    let incremental = ms(start);
    let start = Instant::now();
    let idle = reader.read_remote(&mut cursors).expect("lecture");
    let idle_ms = ms(start);
    assert_eq!(one.files_read, 1);
    assert_eq!(idle.files_read, 0);
    copy.transact_mut()
        .apply_update(Update::decode_v1(&one.docs[0].update).expect("décodage"))
        .expect("application");
    let same = paragraph_text(&copy, 0).get_string(&copy.transact()) == texts[0].get_string(&doc.transact());

    let compaction_count = compactions.len();
    println!("| Journal (2 000 blocs, 10 000 mises à jour) | Durée (ms) | Remarque |");
    println!("| --- | ---: | --- |");
    println!("| Publication du document initial | {initial_ms:.1} | une mise à jour |");
    println!(
        "| Ajout d'une mise à jour (médiane / p99) | {:.2} / {:.2} | |",
        percentile(&mut appends, 0.5),
        percentile(&mut appends, 0.99)
    );
    println!(
        "| Compactage (médiane / max) | {:.1} / {:.1} | {compaction_count} compactages |",
        percentile(&mut compactions, 0.5),
        percentile(&mut compactions, 1.0)
    );
    println!(
        "| Lecture complète par un nouvel appareil | {full_read:.1} | {} fichiers lus, {files} fichiers, {:.0} Ko dans le coffre |",
        read.files_read,
        bytes as f64 / 1024.0
    );
    println!("| Application au document Yjs | {full_apply:.1} | |");
    println!("| Lecture d'une modification | {incremental:.2} | 1 fichier |");
    println!("| Lecture sans changement | {idle_ms:.2} | aucun fichier déchiffré |");
    println!(
        "\nDocuments identiques après lecture : {}",
        if same { "✅" } else { "❌" }
    );
    let p99 = percentile(&mut appends, 0.99);
    println!(
        "Cibles : ajout p99 ≤ 16 ms → {} ; lecture complète ≤ 1 000 ms → {}",
        if p99 <= 16.0 { "✅" } else { "❌" },
        if full_read <= 1000.0 { "✅" } else { "❌" }
    );
}
