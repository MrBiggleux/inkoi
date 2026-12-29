//! Livre de recettes en PDF (D7.8) : les fiches d'un livre de recettes, choisies par
//! l'utilisateur, deviennent un livre au modèle neutre, composé par le même gabarit que les
//! livres (ADR 0016) dans son allure « recettes » :
//!
//! - couverture (photo) si l'utilisateur en veut une, puis page de titre et sommaire ;
//! - une partie par catégorie (le sommaire est classé par catégorie), une fiche par recette ;
//! - une fiche par page (A4 ou A5), ou deux par page en A4 paysage ;
//! - fiche : photo recadrée, pastilles (personnes, temps…), puis le contenu de la recette, ses
//!   colonnes (ingrédients et étapes) gardées côte à côte.
//!
//! L'interface prépare chaque fiche (pastilles calculées, blocs Ingrédients et Étapes déjà mis en
//! listes) ; ici, rien n'est lu dans la base. Les photos, comme les images du contenu des fiches
//! (ADR 0020), sont des images incorporées (`data:`) ou des pièces jointes, lues par
//! `read_attachment`.

use inkoi_core::book::BookRole;
use serde::Deserialize;
use serde_json::Value;

use crate::assemble::families;
use crate::cards::Texts;
use crate::convert::{self, Assets, ReadAttachment};
use crate::model::{Block, Book, Inline, Labels, Layout, LayoutStyle, Part};

/// Format des pages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecipeFormat {
    /// A4, une fiche par page.
    A4,
    /// A5, une fiche par page.
    A5,
    /// A4 paysage, deux fiches par page.
    A4TwoUp,
}

/// Une fiche, préparée par l'interface.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeEntry {
    pub id: String,
    pub title: String,
    /// Photo : image incorporée (`data:`) ou identifiant de pièce jointe.
    #[serde(default)]
    pub photo: Option<String>,
    /// Pastilles en une ligne (« Personnes : 4 · Cuisson : 35 »).
    #[serde(default)]
    pub details: Option<String>,
    /// Contenu de la fiche (ProseMirror JSON).
    #[serde(default)]
    pub content: Value,
}

/// Une catégorie et ses fiches ; sans titre, les fiches viennent sans partie.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeSection {
    #[serde(default)]
    pub title: Option<String>,
    pub recipes: Vec<RecipeEntry>,
}

/// Demande de l'interface.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeBook {
    pub title: String,
    #[serde(default)]
    pub subtitle: Option<String>,
    /// Code de langue (`fr`, `en`, `sr`) : césure.
    pub language: String,
    pub format: RecipeFormat,
    /// Photo de couverture (`data:` ou pièce jointe) ; sans elle, la couverture est dessinée.
    #[serde(default)]
    pub cover: Option<String>,
    pub sections: Vec<RecipeSection>,
    /// « Sommaire » dans la langue de l'interface.
    pub contents_label: String,
    /// Mots et formats des fiches (dates, fichiers, liens…), dans la même langue (#718).
    #[serde(default)]
    pub texts: Texts,
}

/// Hauteur de la photo d'une fiche, en millimètres.
fn photo_height(format: RecipeFormat) -> f64 {
    match format {
        RecipeFormat::A4 => 95.0,
        RecipeFormat::A5 => 48.0,
        RecipeFormat::A4TwoUp => 42.0,
    }
}

fn layout(format: RecipeFormat) -> Layout {
    let (width, height, margin, size) = match format {
        RecipeFormat::A4 => (210.0, 297.0, 18.0, 11.0),
        RecipeFormat::A5 => (148.0, 210.0, 13.0, 9.5),
        RecipeFormat::A4TwoUp => (297.0, 210.0, 12.0, 9.0),
    };
    Layout {
        width,
        height,
        inner: margin,
        outer: margin,
        top: margin,
        bottom: margin + 4.0,
        body_fonts: families("serif"),
        heading_fonts: families("fraunces"),
        mono_fonts: families("mono"),
        size,
        line_height: 1.45,
        notes_per_chapter: true,
        chapters_on_recto: false,
        running_heads: false,
        page_numbers: true,
        style: LayoutStyle::Recipes,
        two_up: format == RecipeFormat::A4TwoUp,
    }
}

/// Image d'une photo : incorporée, ou pièce jointe lue sur le disque.
fn photo(src: &str, assets: &mut Assets, read_attachment: ReadAttachment<'_>) -> Option<String> {
    if src.starts_with("data:") {
        assets.add_data_url(src)
    } else if src.starts_with("http:") || src.starts_with("https:") {
        // Une adresse réseau n'est jamais téléchargée à l'export.
        None
    } else {
        assets.add_attachment(src, read_attachment)
    }
}

/// Contenu d'une fiche : les colonnes du premier niveau restent côte à côte.
fn recipe_blocks(content: &Value, assets: &mut Assets, read_attachment: ReadAttachment<'_>) -> Vec<Block> {
    let mut out = Vec::new();
    for node in convert::children(content) {
        if convert::kind(node) == "columns" {
            let columns: Vec<Vec<Block>> = convert::children(node)
                .iter()
                .map(|column| convert::blocks(convert::children(column), assets, read_attachment))
                .collect();
            let widths: Vec<f64> = convert::attr(node, "widths")
                .and_then(Value::as_array)
                .map(|w| w.iter().filter_map(Value::as_f64).filter(|w| *w > 0.0).collect())
                .filter(|w: &Vec<f64>| w.len() == columns.len())
                .unwrap_or_else(|| vec![1.0; columns.len()]);
            if !columns.is_empty() {
                out.push(Block::Columns { widths, columns });
            }
        } else {
            out.extend(convert::blocks(std::slice::from_ref(node), assets, read_attachment));
        }
    }
    out
}

/// Construit le livre de recettes. `read_attachment` lit une pièce jointe par son identifiant.
pub fn assemble_recipes(request: &RecipeBook, read_attachment: ReadAttachment<'_>) -> (Book, Assets) {
    let mut assets = Assets::new(request.texts.clone());
    let mut parts = Vec::new();
    let part = |role, title: &str, depth, blocks| Part {
        id: String::new(),
        role,
        title: title.to_owned(),
        depth,
        blocks,
    };
    if let Some(cover) = request
        .cover
        .as_deref()
        .and_then(|src| photo(src, &mut assets, read_attachment))
    {
        parts.push(part(
            BookRole::Cover,
            "",
            0,
            vec![Block::Image {
                path: Some(cover),
                width: 1.0,
                caption: Vec::new(),
                alt: String::new(),
                max_height: None,
            }],
        ));
    }
    parts.push(part(BookRole::TitlePage, &request.title, 0, Vec::new()));
    parts.push(part(BookRole::Toc, &request.contents_label, 0, Vec::new()));
    let height = photo_height(request.format);
    for section in &request.sections {
        let titled = section.title.as_deref().is_some_and(|t| !t.trim().is_empty());
        if titled {
            parts.push(part(
                BookRole::Part,
                section.title.as_deref().unwrap_or_default(),
                0,
                Vec::new(),
            ));
        }
        for recipe in &section.recipes {
            let mut blocks = Vec::new();
            if let Some(path) = recipe
                .photo
                .as_deref()
                .and_then(|src| photo(src, &mut assets, read_attachment))
            {
                blocks.push(Block::Image {
                    path: Some(path),
                    width: 1.0,
                    caption: Vec::new(),
                    alt: recipe.title.clone(),
                    max_height: Some(height),
                });
            }
            if let Some(details) = recipe.details.as_deref().filter(|d| !d.trim().is_empty()) {
                blocks.push(Block::Paragraph {
                    inlines: vec![Inline::Text {
                        text: details.to_owned(),
                        bold: false,
                        italic: true,
                        underline: false,
                        strike: false,
                        code: false,
                        sup: false,
                        sub: false,
                        link: None,
                    }],
                    align: None,
                    indent: 0,
                });
            }
            blocks.extend(recipe_blocks(&recipe.content, &mut assets, read_attachment));
            parts.push(Part {
                id: recipe.id.clone(),
                role: BookRole::Chapter,
                title: recipe.title.clone(),
                depth: u32::from(titled),
                blocks,
            });
        }
    }
    let book = Book {
        title: request.title.clone(),
        subtitle: request.subtitle.clone().filter(|s| !s.trim().is_empty()),
        author: None,
        publisher: None,
        isbn: None,
        language: request.language.clone(),
        layout: layout(request.format),
        parts,
        index: Vec::new(),
        labels: Labels {
            contents: request.contents_label.clone(),
        },
    };
    (book, assets)
}

#[cfg(test)]
mod tests;
