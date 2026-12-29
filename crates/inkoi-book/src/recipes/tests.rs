use serde_json::json;

use super::*;
use crate::compose::{compose, Output};

/// PNG de 2 × 2 pixels, incorporé comme les photos des fiches d'exemple.
const PNG: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGM8UWHDwMDAxMDAwMDAAAAShgGAk/JDYAAAAABJRU5ErkJggg==";

fn recipe(id: &str, title: &str, photo: Option<&str>) -> RecipeEntry {
    RecipeEntry {
        id: id.into(),
        title: title.into(),
        photo: photo.map(str::to_owned),
        details: Some("Personnes : 4 · Cuisson : 35".into()),
        content: json!({ "type": "doc", "content": [
            { "type": "columns", "attrs": { "widths": [1, 1.4] }, "content": [
                { "type": "column", "content": [
                    { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Ingrédients" }] },
                    { "type": "bulletList", "content": [
                        { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "3 œufs" }] }] },
                        { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "200 g de farine" }] }] }
                    ]}
                ]},
                { "type": "column", "content": [
                    { "type": "heading", "attrs": { "level": 3 }, "content": [{ "type": "text", "text": "Étapes" }] },
                    { "type": "orderedList", "content": [
                        { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Mélanger." }] }] },
                        { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Cuire 35 min." }] }] }
                    ]}
                ]}
            ]},
            { "type": "paragraph", "content": [{ "type": "text", "text": "Une note." }] }
        ]}),
    }
}

fn request(format: RecipeFormat) -> RecipeBook {
    RecipeBook {
        title: "Mes recettes".into(),
        subtitle: Some("De la famille".into()),
        language: "fr".into(),
        format,
        cover: Some(PNG.into()),
        sections: vec![
            RecipeSection {
                title: Some("Desserts".into()),
                recipes: vec![
                    recipe("a", "Crêpes", Some(PNG)),
                    recipe("b", "Gâteau", Some("photo.jpg")),
                ],
            },
            RecipeSection {
                title: None,
                recipes: vec![recipe("c", "Soupe", None)],
            },
        ],
        contents_label: "Sommaire".into(),
        texts: crate::cards::tests::texts("fr"),
    }
}

#[test]
fn assemblage_par_categorie() {
    let read = |id: &str| (id == "photo.jpg").then(|| vec![0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10]);
    let (book, assets) = assemble_recipes(&request(RecipeFormat::A4), &read);
    let roles: Vec<_> = book.parts.iter().map(|p| (p.role, p.depth, p.title.as_str())).collect();
    assert_eq!(
        roles,
        [
            (BookRole::Cover, 0, ""),
            (BookRole::TitlePage, 0, "Mes recettes"),
            (BookRole::Toc, 0, "Sommaire"),
            (BookRole::Part, 0, "Desserts"),
            (BookRole::Chapter, 1, "Crêpes"),
            (BookRole::Chapter, 1, "Gâteau"),
            (BookRole::Chapter, 0, "Soupe"),
        ]
    );
    // Couverture, photo incorporée et pièce jointe : trois images ; la soupe n'en a pas.
    assert_eq!(assets.files.len(), 3);
    assert!(assets.files[2].0.ends_with(".jpg"));
    let crepes = &book.parts[4].blocks;
    assert!(matches!(&crepes[0], Block::Image { max_height: Some(h), .. } if *h > 0.0));
    assert!(matches!(&crepes[1], Block::Paragraph { .. }));
    assert!(matches!(&crepes[2], Block::Columns { widths, columns } if widths == &[1.0, 1.4] && columns.len() == 2));
    assert!(matches!(book.parts[6].blocks[0], Block::Paragraph { .. }));
    assert_eq!(book.layout.style, LayoutStyle::Recipes);
}

/// Une date ou un lien d'une fiche est écrit, comme dans un livre (#718).
#[test]
fn dates_et_liens_d_une_fiche() {
    let mut request = request(RecipeFormat::A4);
    request.sections[1].recipes[0].content = json!({ "type": "doc", "content": [
        { "type": "paragraph", "content": [{ "type": "dateMention", "attrs": { "date": "2026-03-12" } }] },
        { "type": "embed", "attrs": { "url": "https://exemple.org/soupe" } }
    ]});
    let (book, _) = assemble_recipes(&request, &|_| None);
    let sheet = serde_json::to_string(&book.parts.last().unwrap().blocks).unwrap();
    assert!(
        sheet.contains("jeudi 12 mars 2026") && sheet.contains("https://exemple.org/soupe"),
        "{sheet}"
    );
}

#[test]
fn adresses_reseau_jamais_telechargees() {
    let mut req = request(RecipeFormat::A5);
    req.cover = Some("https://exemple.org/couverture.jpg".into());
    let called = std::cell::Cell::new(0);
    let read = |_: &str| {
        called.set(called.get() + 1);
        None
    };
    let (book, _) = assemble_recipes(&req, &read);
    assert_ne!(book.parts[0].role, BookRole::Cover, "couverture dessinée");
    // Seule la pièce jointe « photo.jpg » est demandée (illisible ici : pas de photo).
    assert_eq!(called.get(), 1);
}

#[test]
fn composition_dans_les_trois_formats() {
    for format in [RecipeFormat::A4, RecipeFormat::A5, RecipeFormat::A4TwoUp] {
        let (book, assets) = assemble_recipes(&request(format), &|_| None);
        let composed = compose(&book, assets, Output::Pdf, "recettes").unwrap_or_else(|e| panic!("{format:?} : {e}"));
        assert!(composed.pdf.as_ref().is_some_and(|pdf| pdf.starts_with(b"%PDF")));
        // Couverture, titre, sommaire, catégorie, puis trois fiches (une par page) ; en deux par
        // page, les trois fiches tiennent sur deux pages.
        let expected = match format {
            RecipeFormat::A4TwoUp => 5,
            _ => 7,
        };
        assert_eq!(composed.pages, expected, "{format:?}");
    }
}
