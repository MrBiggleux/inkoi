//! Blocs de l'éditeur (JSON ProseMirror de `DocumentEditor.tsx`), construits par la conversion
//! du Markdown exporté par Notion et, plus tard, des blocs de son API : les deux passent par ces
//! mêmes fonctions, pour un même résultat.

use serde_json::{json, Map, Value};

/// Ce que la conversion demande à l'import : où mène un lien, où ranger un fichier, et ce qui
/// doit figurer au rapport.
pub trait Assets {
    /// Page importée visée par un lien (chemin relatif de l'export ou adresse notion.so).
    fn page(&mut self, href: &str) -> Option<PageRef>;
    /// Fichier visé par un lien, ou bloc Fichier : un **fichier joint**, recopié octet pour octet,
    /// même si c'est une image ; `None` s'il est introuvable (le lien est gardé).
    fn file(&mut self, href: &str, label: &str) -> Option<FileBlock>;
    /// Image incorporée (`![…](…)`, `<img>`, bloc image) : elle suit la règle des images de
    /// l'ADR 0020 (pièce jointe citée par un nœud image, réduite si elle est lourde, sans ses
    /// métadonnées). Ce qui est un fichier dans la source reste un fichier : seule une image
    /// montrée comme telle passe par ici.
    fn image(&mut self, href: &str, label: &str) -> Option<FileBlock> {
        self.file(href, label)
    }
    /// Image distante (`https:`) que l'import a enregistrée en pièce jointe (import par l'API,
    /// ADR 0020 §2) ; `None` : elle garde son adresse. Un import de fichiers ne télécharge rien.
    fn remote(&mut self, _url: &str, _label: &str) -> Option<FileBlock> {
        None
    }
    fn issue(&mut self, code: super::IssueCode, detail: String);
}

#[derive(Debug, Clone, PartialEq)]
pub struct PageRef {
    pub id: String,
    pub title: String,
    /// La page visée est une base : incorporée en vue plutôt qu'en lien.
    pub database: bool,
    /// Ligne de la base `id` visée (ADR 0021 §5, lot R1.5) : le lien mène à la ligne, et `title`
    /// est le sien.
    pub row: Option<String>,
}

#[derive(Debug, Clone, PartialEq)]
pub enum FileBlock {
    /// Image distante (`https:`), ou gardée incorporée (`data:`) faute d'avoir pu être enregistrée.
    Image { src: String },
    /// Image enregistrée en pièce jointe (ADR 0020) : le nœud `image` la cite par son identifiant.
    AttachedImage { id: String, ratio: Option<f64> },
    /// Pièce jointe copiée dans le dossier de l'application.
    Attachment {
        id: String,
        name: String,
        mime: String,
        size: u64,
    },
}

pub fn doc(content: Vec<Value>) -> Value {
    // ProseMirror veut au moins un bloc.
    let content = if content.is_empty() {
        vec![paragraph(vec![])]
    } else {
        content
    };
    json!({ "type": "doc", "content": content })
}

fn node(kind: &str, attrs: Option<Value>, content: Vec<Value>) -> Value {
    let mut map = Map::new();
    map.insert("type".into(), kind.into());
    if let Some(attrs) = attrs {
        map.insert("attrs".into(), attrs);
    }
    if !content.is_empty() {
        map.insert("content".into(), Value::Array(content));
    }
    Value::Object(map)
}

pub fn paragraph(inlines: Vec<Value>) -> Value {
    node("paragraph", None, merge_text(inlines))
}

pub fn heading(level: u8, inlines: Vec<Value>) -> Value {
    node(
        "heading",
        Some(json!({ "level": level.clamp(1, 6) })),
        merge_text(inlines),
    )
}

pub fn blockquote(blocks: Vec<Value>) -> Value {
    node("blockquote", None, non_empty(blocks))
}

pub fn code_block(language: Option<&str>, code: &str) -> Value {
    let language = language.map(str::trim).filter(|l| !l.is_empty()).map(str::to_lowercase);
    let content = if code.is_empty() { vec![] } else { vec![text(code, &[])] };
    node("codeBlock", Some(json!({ "language": language })), content)
}

pub fn horizontal_rule() -> Value {
    node("horizontalRule", None, vec![])
}

pub fn bullet_list(items: Vec<Value>) -> Value {
    node("bulletList", None, items)
}

pub fn ordered_list(start: u64, items: Vec<Value>) -> Value {
    node("orderedList", Some(json!({ "start": start })), items)
}

pub fn task_list(items: Vec<Value>) -> Value {
    node("taskList", None, items)
}

/// Élément de liste : ProseMirror veut un paragraphe en tête (`paragraph block*`).
pub fn list_item(blocks: Vec<Value>) -> Value {
    node("listItem", None, paragraph_first(blocks))
}

pub fn task_item(checked: bool, blocks: Vec<Value>) -> Value {
    node("taskItem", Some(json!({ "checked": checked })), paragraph_first(blocks))
}

pub fn callout(emoji: &str, color: &str, blocks: Vec<Value>) -> Value {
    node(
        "callout",
        Some(json!({ "emoji": emoji, "color": color })),
        non_empty(blocks),
    )
}

/// Bloc dépliant : un résumé (texte seul) et un contenu.
pub fn details(summary: Vec<Value>, blocks: Vec<Value>) -> Value {
    details_heading(None, summary, blocks)
}

/// Bloc dépliant, en titre dépliant si `heading` (1 à 3).
pub fn details_heading(heading: Option<u8>, summary: Vec<Value>, blocks: Vec<Value>) -> Value {
    let summary: Vec<Value> = merge_text(summary)
        .into_iter()
        .filter(|n| n["type"] == "text")
        .collect();
    let attrs = heading.map(|level| json!({ "heading": level.clamp(1, 3) }));
    node(
        "details",
        attrs,
        vec![
            node("detailsSummary", None, summary),
            node("detailsContent", None, non_empty(blocks)),
        ],
    )
}

/// Colonnes (2 à 6, comme l'éditeur) ; sinon, les blocs à la suite.
pub fn columns(columns: Vec<Vec<Value>>) -> Vec<Value> {
    if !(2..=6).contains(&columns.len()) {
        return columns.into_iter().flatten().collect();
    }
    let columns = columns
        .into_iter()
        .map(|blocks| node("column", None, non_empty(blocks)))
        .collect();
    vec![node("columns", Some(json!({ "widths": null })), columns)]
}

pub fn table_of_contents() -> Value {
    node("tableOfContents", None, vec![])
}

pub fn image(src: &str, alt: &str, caption: Option<&str>) -> Value {
    node(
        "image",
        Some(json!({ "src": src, "alt": alt, "title": null, "caption": caption, "width": null })),
        vec![],
    )
}

/// Image en pièce jointe (ADR 0020) : citée par `attachment`, sans `src`. `ratio` : hauteur sur
/// largeur, pour que le bloc ait sa place avant que l'image ne soit chargée.
pub fn attached_image(id: &str, alt: &str, caption: Option<&str>, ratio: Option<f64>) -> Value {
    node(
        "image",
        Some(json!({
            "attachment": id, "alt": alt, "title": null, "caption": caption, "width": null, "ratio": ratio,
        })),
        vec![],
    )
}

pub fn attachment(id: &str, name: &str, mime: &str, size: u64) -> Value {
    node(
        "attachment",
        Some(json!({ "id": id, "name": name, "mime": mime, "size": size })),
        vec![],
    )
}

pub fn file_block(file: &FileBlock, alt: &str, caption: Option<&str>) -> Value {
    match file {
        FileBlock::Image { src } => image(src, alt, caption),
        FileBlock::AttachedImage { id, ratio } => attached_image(id, alt, caption, *ratio),
        FileBlock::Attachment { id, name, mime, size } => attachment(id, name, mime, *size),
    }
}

pub fn page_link(page: &PageRef) -> Value {
    // Une ligne visée : un bloc « page » qui l'ouvre, jamais une vue de toute sa base.
    if let Some(row) = &page.row {
        return node(
            "pageLink",
            Some(json!({ "pageId": page.id, "rowId": row, "title": page.title })),
            vec![],
        );
    }
    if page.database {
        node(
            "databaseView",
            Some(json!({ "pageId": page.id, "viewId": null, "prefer": null })),
            vec![],
        )
    } else {
        node(
            "pageLink",
            Some(json!({ "pageId": page.id, "title": page.title })),
            vec![],
        )
    }
}

pub fn page_mention(page: &PageRef) -> Value {
    let attrs = match &page.row {
        Some(row) => json!({ "pageId": page.id, "rowId": row, "title": page.title }),
        None => json!({ "pageId": page.id, "title": page.title }),
    };
    node("pageMention", Some(attrs), vec![])
}

pub fn math_block(latex: &str) -> Value {
    node("mathBlock", Some(json!({ "latex": latex.trim() })), vec![])
}

pub fn math_inline(latex: &str) -> Value {
    node("mathInline", Some(json!({ "latex": latex.trim() })), vec![])
}

pub fn hard_break() -> Value {
    node("hardBreak", None, vec![])
}

/// Tableau : la première ligne en en-tête si `header`. Chaque cellule reçoit ses blocs.
pub fn table(rows: Vec<Vec<Vec<Value>>>, header: bool) -> Value {
    let width = rows.iter().map(Vec::len).max().unwrap_or(0).max(1);
    let rows = rows
        .into_iter()
        .enumerate()
        .map(|(index, mut cells)| {
            // ProseMirror veut des lignes de même largeur.
            cells.resize_with(width, Vec::new);
            let kind = if header && index == 0 {
                "tableHeader"
            } else {
                "tableCell"
            };
            let cells = cells
                .into_iter()
                .map(|blocks| {
                    node(
                        kind,
                        Some(json!({ "colspan": 1, "rowspan": 1, "colwidth": null })),
                        non_empty(blocks),
                    )
                })
                .collect();
            node("tableRow", None, cells)
        })
        .collect();
    node("table", None, rows)
}

/// Couleurs du texte de l'éditeur, dans l'ordre de `TEXT_COLORS`
/// (`src/features/theme/contentColors.ts`, seule source des couleurs de contenu ; le test
/// `contentColors.test.ts` vérifie que cette copie lui reste identique).
pub const TEXT_COLORS: [(&str, &str); 9] = [
    ("gray", "#8a8580"),
    ("brown", "#a0714a"),
    ("orange", "#cc7438"),
    ("yellow", "#a8841f"),
    ("green", "#4f9a6a"),
    ("blue", "#4f7cba"),
    ("purple", "#8b6fc4"),
    ("pink", "#c75b93"),
    ("red", "#cf5548"),
];

/// Couleur de texte d'un nom de teinte (`red`…).
pub fn text_color(name: &str) -> Option<&'static str> {
    TEXT_COLORS.iter().find(|(n, _)| *n == name).map(|(_, hex)| *hex)
}

/// Surlignage d'une teinte : sa version translucide, comme `translucent()` de l'interface.
pub fn highlight_color(name: &str) -> Option<String> {
    let hex = u32::from_str_radix(text_color(name)?.trim_start_matches('#'), 16).ok()?;
    Some(format!(
        "rgba({}, {}, {}, 0.28)",
        hex >> 16,
        (hex >> 8) & 255,
        hex & 255
    ))
}

/// Marques de texte, dans l'ordre de l'éditeur.
#[derive(Debug, Clone, PartialEq)]
pub enum Mark {
    Bold,
    Italic,
    Strike,
    Underline,
    Code,
    /// Exposant et indice (`<sup>`, `<sub>`, `vertical-align`) : l'un exclut l'autre, voir [`add_mark`].
    Superscript,
    Subscript,
    Link(String),
    /// Couleur du texte (`textStyle`), tirée de [`TEXT_COLORS`].
    Color(String),
    /// Surlignage (`highlight`), version translucide d'une couleur de [`TEXT_COLORS`].
    Highlight(String),
}

impl Mark {
    fn to_json(&self) -> Value {
        match self {
            Mark::Bold => json!({ "type": "bold" }),
            Mark::Italic => json!({ "type": "italic" }),
            Mark::Strike => json!({ "type": "strike" }),
            Mark::Underline => json!({ "type": "underline" }),
            Mark::Code => json!({ "type": "code" }),
            Mark::Superscript => json!({ "type": "superscript" }),
            Mark::Subscript => json!({ "type": "subscript" }),
            Mark::Link(href) => json!({ "type": "link", "attrs": { "href": href, "target": null } }),
            Mark::Color(color) => json!({ "type": "textStyle", "attrs": { "color": color } }),
            Mark::Highlight(color) => json!({ "type": "highlight", "attrs": { "color": color } }),
        }
    }
}

/**
 * Ajoute `mark` sans doublon. L'exposant et l'indice s'excluent comme dans les commandes de
 * l'éditeur (le plus intérieur gagne) : un texte importé n'en porte qu'un. Le schéma tolère les
 * deux (fusion Yjs de deux appareils, `editor/textMarks.ts`), mais un import n'a pas à en créer.
 */
pub fn add_mark(marks: &mut Vec<Mark>, mark: Mark) {
    if matches!(mark, Mark::Superscript | Mark::Subscript) {
        marks.retain(|m| !matches!(m, Mark::Superscript | Mark::Subscript));
    }
    if !marks.contains(&mark) {
        marks.push(mark);
    }
}

pub fn text(value: &str, marks: &[Mark]) -> Value {
    let mut map = Map::new();
    map.insert("type".into(), "text".into());
    map.insert("text".into(), value.into());
    if !marks.is_empty() {
        map.insert("marks".into(), marks.iter().map(Mark::to_json).collect());
    }
    Value::Object(map)
}

/// Fusionne les textes voisins aux mêmes marques ; retire les textes vides (refusés par
/// ProseMirror).
pub fn merge_text(inlines: Vec<Value>) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::with_capacity(inlines.len());
    for inline in inlines {
        if inline["type"] == "text" {
            let Some(value) = inline["text"].as_str() else { continue };
            if value.is_empty() {
                continue;
            }
            if let Some(last) = out.last_mut() {
                if last["type"] == "text" && last.get("marks") == inline.get("marks") {
                    let joined = format!("{}{value}", last["text"].as_str().unwrap_or_default());
                    last["text"] = joined.into();
                    continue;
                }
            }
        }
        out.push(inline);
    }
    out
}

fn non_empty(blocks: Vec<Value>) -> Vec<Value> {
    if blocks.is_empty() {
        vec![paragraph(vec![])]
    } else {
        blocks
    }
}

fn paragraph_first(mut blocks: Vec<Value>) -> Vec<Value> {
    if !matches!(blocks.first(), Some(b) if b["type"] == "paragraph") {
        blocks.insert(0, paragraph(vec![]));
    }
    blocks
}

/// Texte brut d'un nœud (titres, comparaisons).
pub fn plain_text(node: &Value) -> String {
    let mut out = String::new();
    collect_text(node, &mut out);
    out
}

fn collect_text(node: &Value, out: &mut String) {
    if let Some(text) = node["text"].as_str() {
        out.push_str(text);
    }
    if let Some(children) = node["content"].as_array() {
        for child in children {
            collect_text(child, out);
        }
    }
}

fn is_emoji_part(c: char) -> bool {
    matches!(c as u32,
        0x1F000..=0x1FAFF   // pictogrammes, visages, drapeaux…
        | 0x2600..=0x27BF   // symboles divers, dingbats
        | 0x2300..=0x23FF   // ⌚ ⏰…
        | 0x2B00..=0x2BFF   // ⭐ ⬛…
        | 0x2190..=0x21FF   // flèches ↗️
        | 0x3030 | 0x303D | 0x3297 | 0x3299 | 0x00A9 | 0x00AE | 0x203C | 0x2049 | 0x2122 | 0x2139
        | 0xE0020..=0xE007F // étiquettes des drapeaux régionaux
    )
}

/// Emoji en tête d'un texte (icône d'encadré ou de page) et le reste du texte, sans l'espace qui
/// les sépare. `None` si le texte ne commence pas par un emoji suivi d'un espace (ou seul).
pub fn leading_emoji(value: &str) -> Option<(String, &str)> {
    let mut end = 0;
    let mut seen = false;
    for (index, c) in value.char_indices() {
        let joiner = matches!(c as u32, 0x200D | 0xFE0F | 0x20E3 | 0x1F3FB..=0x1F3FF);
        if is_emoji_part(c) || (seen && joiner) {
            seen |= is_emoji_part(c);
            end = index + c.len_utf8();
        } else {
            break;
        }
    }
    if !seen {
        return None;
    }
    let rest = &value[end..];
    if !rest.is_empty() && !rest.starts_with(char::is_whitespace) {
        return None;
    }
    Some((value[..end].to_owned(), rest.trim_start()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn textes_fusionnes_et_vides_retires() {
        let merged = merge_text(vec![
            text("Bon", &[]),
            text("jour", &[]),
            text("", &[Mark::Bold]),
            text(" !", &[Mark::Bold]),
        ]);
        assert_eq!(merged, vec![text("Bonjour", &[]), text(" !", &[Mark::Bold])]);
    }

    #[test]
    fn couleurs_de_contenu() {
        assert_eq!(text_color("red"), Some("#cf5548"));
        assert_eq!(highlight_color("blue").as_deref(), Some("rgba(79, 124, 186, 0.28)"));
        assert_eq!(text_color("default"), None);
    }

    #[test]
    fn emoji_en_tete() {
        assert_eq!(leading_emoji("💡 Astuce"), Some(("💡".into(), "Astuce")));
        assert_eq!(leading_emoji("⚠️ Attention"), Some(("⚠️".into(), "Attention")));
        assert_eq!(leading_emoji("👩‍💻 Code"), Some(("👩‍💻".into(), "Code")));
        assert_eq!(leading_emoji("🗂️"), Some(("🗂️".into(), "")));
        assert_eq!(leading_emoji("Texte 💡"), None);
        assert_eq!(leading_emoji("💡collé"), None);
    }

    #[test]
    fn element_de_liste_avec_paragraphe_en_tete() {
        let item = list_item(vec![bullet_list(vec![])]);
        assert_eq!(item["content"][0]["type"], "paragraph");
        let table = table(vec![vec![vec![paragraph(vec![text("a", &[])])], vec![]], vec![]], true);
        assert_eq!(table["content"][1]["content"].as_array().unwrap().len(), 2);
        assert_eq!(table["content"][0]["content"][0]["type"], "tableHeader");
    }
}
