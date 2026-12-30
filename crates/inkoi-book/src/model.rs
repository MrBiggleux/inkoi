//! Modèle neutre du livre (ADR 0016 §3) : ce que le PDF (Typst) et l'EPUB (L1.6, `epub`)
//! savent rendre, et rien de plus. Construit depuis les documents (`convert`) et la mise en page
//! (`assemble`), puis passé **en JSON** au gabarit Typst : le texte de l'auteur n'est jamais lu
//! comme du code.

use inkoi_core::book::BookRole;
use serde::Serialize;

use crate::index::IndexEntry;

/// Le livre à composer : informations de l'œuvre, mise en page effective et parties.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Book {
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publisher: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub isbn: Option<String>,
    /// Code BCP 47 réduit à la langue (`fr`, `en`, `sr`) : césure et guillemets.
    pub language: String,
    pub layout: Layout,
    pub parts: Vec<Part>,
    /// Index des termes marqués (L1.7), trié selon la langue ; rendu par la partie « index ».
    pub index: Vec<IndexEntry>,
    /// Libellés générés (table des matières, notes), dans la langue du livre.
    pub labels: Labels,
}

/// Mise en page effective, en unités du gabarit (millimètres, points).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Layout {
    pub width: f64,
    pub height: f64,
    pub inner: f64,
    pub outer: f64,
    pub top: f64,
    pub bottom: f64,
    /// Familles de polices, dans l'ordre de préférence (repli de Typst sur la suivante).
    pub body_fonts: Vec<String>,
    pub heading_fonts: Vec<String>,
    pub mono_fonts: Vec<String>,
    /// Corps du texte en points.
    pub size: f64,
    /// Interligne (hauteur de ligne / corps), comme en CSS.
    pub line_height: f64,
    /// Notes numérotées par chapitre (`true`) ou sur tout le livre.
    pub notes_per_chapter: bool,
    pub chapters_on_recto: bool,
    pub running_heads: bool,
    pub page_numbers: bool,
    /// Allure du gabarit : livre (romans, essais) ou livre de recettes (D7.8).
    pub style: LayoutStyle,
    /// Livre de recettes : deux fiches par page (A4 paysage, deux colonnes).
    #[serde(skip_serializing_if = "is_false")]
    pub two_up: bool,
}

/// Allure du gabarit.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LayoutStyle {
    /// Chapitres sur leur propre page, titres centrés, texte justifié.
    #[default]
    Book,
    /// Une fiche par page (ou par colonne), titres à gauche, texte aligné à gauche (D7.8).
    Recipes,
}

/// Textes que le gabarit écrit lui-même.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Labels {
    pub contents: String,
}

/// Une partie du livre, dans l'ordre de l'arbre.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub id: String,
    pub role: BookRole,
    pub title: String,
    /// 0 pour un enfant direct du livre ; les chapitres d'une partie (`part`) ont 1.
    pub depth: u32,
    pub blocks: Vec<Block>,
}

/// Alignement d'un paragraphe ou d'un titre (`None` : celui du gabarit, justifié pour le texte).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Align {
    Left,
    Center,
    Right,
    Justify,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Block {
    Paragraph {
        inlines: Vec<Inline>,
        #[serde(skip_serializing_if = "Option::is_none")]
        align: Option<Align>,
        /// Retrait en crans (0 à 4), comme dans l'éditeur (#317).
        #[serde(skip_serializing_if = "is_zero")]
        indent: u8,
    },
    Heading {
        /// 1 à 3 dans le texte d'un chapitre (le titre du chapitre est celui de la page).
        level: u8,
        inlines: Vec<Inline>,
        #[serde(skip_serializing_if = "Option::is_none")]
        align: Option<Align>,
    },
    List {
        ordered: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        start: Option<u32>,
        items: Vec<Vec<Block>>,
    },
    Quote {
        blocks: Vec<Block>,
    },
    Code {
        text: String,
        /// Titre (nom de fichier) au-dessus, légende au-dessous ; vides sans eux.
        #[serde(skip_serializing_if = "String::is_empty")]
        title: String,
        #[serde(skip_serializing_if = "String::is_empty")]
        caption: String,
    },
    Rule,
    PageBreak,
    Image {
        /// Fichier virtuel du `World` (`/images/3.png`), `None` pour une image hors du livre
        /// (adresse réseau : rien n'est téléchargé à l'export).
        #[serde(skip_serializing_if = "Option::is_none")]
        path: Option<String>,
        /// Largeur en fraction de la colonne de texte (0,1 à 1).
        width: f64,
        #[serde(skip_serializing_if = "Vec::is_empty")]
        caption: Vec<Inline>,
        #[serde(skip_serializing_if = "String::is_empty")]
        alt: String,
        /// Hauteur maximale en millimètres : l'image est recadrée (photo d'une recette, D7.8).
        #[serde(skip_serializing_if = "Option::is_none")]
        max_height: Option<f64>,
    },
    Table {
        /// Première ligne en en-tête.
        header: bool,
        rows: Vec<Vec<Vec<Block>>>,
    },
    /// Colonnes côte à côte (largeurs relatives) : ingrédients et étapes d'une recette (D7.8).
    /// Le livre ordinaire les met à la suite ; l'EPUB aussi.
    Columns {
        widths: Vec<f64>,
        columns: Vec<Vec<Block>>,
    },
}

fn is_zero(n: &u8) -> bool {
    *n == 0
}

fn is_false(b: &bool) -> bool {
    !*b
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Inline {
    Text {
        text: String,
        #[serde(skip_serializing_if = "is_false")]
        bold: bool,
        #[serde(skip_serializing_if = "is_false")]
        italic: bool,
        #[serde(skip_serializing_if = "is_false")]
        underline: bool,
        #[serde(skip_serializing_if = "is_false")]
        strike: bool,
        #[serde(skip_serializing_if = "is_false")]
        code: bool,
        #[serde(skip_serializing_if = "is_false")]
        sup: bool,
        #[serde(skip_serializing_if = "is_false")]
        sub: bool,
        /// Lien externe (`http`, `https`, `mailto`) : cliquable dans le PDF.
        #[serde(skip_serializing_if = "Option::is_none")]
        link: Option<String>,
    },
    /// Retour à la ligne dans un paragraphe.
    Break,
    /// Note de bas de page (L1.1) : son numéro est calculé à la composition.
    Note { inlines: Vec<Inline> },
    /// Ancre d'un terme de l'index (L1.7), juste avant le terme marqué ; `id` est attribué par
    /// `index::build` dans l'ordre de lecture (`idx-<id>`).
    IndexMark {
        id: usize,
        entry: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        sub: Option<String>,
    },
}

impl Inline {
    /// Texte simple, sans mise en forme.
    pub fn text(text: impl Into<String>) -> Inline {
        Inline::Text {
            text: text.into(),
            bold: false,
            italic: false,
            underline: false,
            strike: false,
            code: false,
            sup: false,
            sub: false,
            link: None,
        }
    }
}

impl Block {
    /// Paragraphe d'un seul texte (repli des blocs que le livre ne sait pas rendre).
    pub fn paragraph(text: impl Into<String>) -> Block {
        Block::Paragraph {
            inlines: vec![Inline::text(text)],
            align: None,
            indent: 0,
        }
    }

    /// Code sans titre ni légende.
    pub fn code(text: impl Into<String>) -> Block {
        Block::Code {
            text: text.into(),
            title: String::new(),
            caption: String::new(),
        }
    }
}
