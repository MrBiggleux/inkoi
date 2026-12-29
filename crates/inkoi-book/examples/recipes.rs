//! Mesure du livre de recettes en PDF (D7.8, cible : 100 recettes avec photos en moins de 10 s).
//!
//! Compose un livre de `n` fiches (100 par défaut), chacune avec sa photo (JPEG ou PNG) : un
//! dossier de photos, prises tour à tour (des photos différentes, comme dans un vrai livre : une
//! même image n'est intégrée qu'une fois au PDF), ou une seule photo. Cinq catégories, les trois
//! formats ; écrit un PDF par format (`<sortie>-A4.pdf`…).
//! Usage : `cargo run --release -p inkoi-book --example recipes -- <photo ou dossier> [<sortie.pdf>] [<n>]`

use std::time::Instant;

use base64::Engine;
use inkoi_book::compose::{compose, Output};
use inkoi_book::recipes::{assemble_recipes, RecipeBook, RecipeEntry, RecipeFormat, RecipeSection};
use serde_json::json;

fn item(text: &str) -> serde_json::Value {
    json!({ "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
}

fn recipe(n: usize, photo: &str) -> RecipeEntry {
    let ingredients: Vec<_> = [
        "250 g de farine",
        "3 œufs",
        "50 cl de lait",
        "30 g de beurre fondu",
        "1 pincée de sel",
        "2 cuillères à soupe de sucre",
        "1 citron, zesté",
    ]
    .iter()
    .map(|t| item(t))
    .collect();
    let steps: Vec<_> = [
        "Verser la farine dans un saladier, creuser un puits et y casser les œufs.",
        "Délayer peu à peu avec le lait, sans faire de grumeaux, puis ajouter le beurre fondu.",
        "Parfumer avec le zeste de citron et laisser reposer la pâte 1 h à température ambiante.",
        "Cuire les crêpes dans une poêle chaude et légèrement beurrée, 1 min de chaque côté.",
        "Servir aussitôt, avec du sucre, de la confiture ou du chocolat fondu.",
    ]
    .iter()
    .map(|t| item(t))
    .collect();
    RecipeEntry {
        id: format!("r{n}"),
        title: format!("Recette n° {}", n + 1),
        photo: Some(photo.to_owned()),
        details: Some("Personnes : 4 · Préparation : 15 · Cuisson : 20 · Facile".into()),
        content: json!({ "type": "doc", "content": [
            { "type": "columns", "attrs": { "widths": [1, 1.4] }, "content": [
                { "type": "column", "content": [
                    { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Ingrédients" }] },
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Pour 4 personnes", "marks": [{ "type": "italic" }] }] },
                    { "type": "bulletList", "content": ingredients }
                ]},
                { "type": "column", "content": [
                    { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Étapes" }] },
                    { "type": "orderedList", "content": steps }
                ]}
            ]},
            { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Notes et variantes" }] },
            { "type": "paragraph", "content": [{ "type": "text", "text": "Pour des crêpes plus légères, remplacer un quart du lait par de l'eau gazeuse." }] }
        ]}),
    }
}

fn main() {
    let mut args = std::env::args().skip(1);
    let photo_path = args
        .next()
        .expect("usage : recipes <photo ou dossier> [<sortie.pdf>] [<n>]");
    let output = args.next();
    let count: usize = args.next().and_then(|n| n.parse().ok()).unwrap_or(100);
    let mut paths: Vec<_> = match std::fs::read_dir(&photo_path) {
        Ok(dir) => dir.flatten().map(|e| e.path()).collect(),
        Err(_) => vec![std::path::PathBuf::from(&photo_path)],
    };
    paths.sort();
    let photos: Vec<String> = paths
        .iter()
        .map(|path| {
            let bytes = std::fs::read(path).expect("photo lisible");
            let mime = if bytes.starts_with(&[0x89, b'P']) {
                "image/png"
            } else {
                "image/jpeg"
            };
            format!(
                "data:{mime};base64,{}",
                base64::engine::general_purpose::STANDARD.encode(&bytes)
            )
        })
        .collect();
    let megabytes = paths
        .iter()
        .filter_map(|p| p.metadata().ok())
        .map(|m| m.len())
        .sum::<u64>() as f64
        / 1e6;
    println!("{} photo(s), {megabytes:.1} Mo", photos.len());
    let photo = photos[0].clone();
    let categories = ["Entrées", "Plats", "Desserts", "Boissons", "Apéritifs"];
    let sections: Vec<RecipeSection> = categories
        .iter()
        .enumerate()
        .map(|(c, title)| RecipeSection {
            title: Some((*title).into()),
            recipes: (0..count)
                .filter(|n| n % categories.len() == c)
                .map(|n| recipe(n, &photos[n % photos.len()]))
                .collect(),
        })
        .collect();
    for format in [RecipeFormat::A4, RecipeFormat::A5, RecipeFormat::A4TwoUp] {
        let request = RecipeBook {
            title: "Mes recettes".into(),
            subtitle: Some("Cent recettes de la famille".into()),
            language: "fr".into(),
            format,
            cover: Some(photo.clone()),
            sections: sections.clone(),
            contents_label: "Sommaire".into(),
            texts: Default::default(),
        };
        let start = Instant::now();
        let (book, assets) = assemble_recipes(&request, &|_| None);
        let assembled = start.elapsed();
        let composed = compose(&book, assets, Output::Pdf, "recettes").expect("composition");
        let total = start.elapsed();
        println!(
            "{format:?} : {count} recettes, {} pages, assemblage {:.0} ms, total {:.2} s, {:.1} Mo",
            composed.pages,
            assembled.as_secs_f64() * 1000.0,
            total.as_secs_f64(),
            composed.pdf.as_ref().map_or(0, Vec::len) as f64 / 1e6,
        );
        if let (Some(path), Some(pdf)) = (&output, composed.pdf) {
            let path = path.replace(".pdf", &format!("-{format:?}.pdf"));
            std::fs::write(&path, pdf).expect("écriture du PDF");
            println!("PDF écrit : {path}");
        }
    }
}
