//! Documents lus par l'API Craft Connect (#326), rangés comme un export Craft.
//!
//! `GET /blocks?id=…` (en-tête `Accept: text/markdown`) rend un document entier en Markdown ; ses
//! sous-pages y sont imbriquées :
//!
//! ```text
//! <page id="…"><pageTitle>Titre</pageTitle><content>
//! …
//! </content></page>
//! ```
//!
//! (`<card>` est l'abrégé de `<page textStyle="card">`). Chaque sous-page devient ici un fichier à
//! part, `X/<id>.md` à côté de `X.md`, et sa place dans la page parente un lien vers ce fichier :
//! la disposition d'un export Craft, que [`super::plan_with`] sait déjà lire (sous-pages, ordre
//! des liens, encadrés, surlignage). Les identifiants de Craft font les chemins : le même document,
//! les mêmes pages à chaque import.

use std::collections::HashSet;

/// Un document de l'espace, lu par l'API.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConnectDocument {
    /// Identifiant Craft du document (son bloc racine).
    pub id: String,
    pub title: String,
    pub markdown: String,
}

/// Sous-pages imbriquées au plus (une page de Craft dans une page…).
const MAX_DEPTH: usize = 32;

/// Partie sûre d'un identifiant Craft pour un nom de fichier ; vide : à remplacer.
pub(crate) fn safe_id(id: &str) -> String {
    id.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(80)
        .collect()
}

/// Identifiant d'une sous-page sans `id` (ou illisible) : tiré de sa place, stable d'un import à
/// l'autre tant que le document ne change pas.
fn fallback_id(parent: &str, index: usize) -> String {
    let key = format!("craft-connect:{parent}:{index}");
    uuid::Uuid::new_v5(&uuid::Uuid::NAMESPACE_URL, key.as_bytes())
        .simple()
        .to_string()
}

/// Fichiers d'un export équivalent : `(chemin, texte)`, le document d'abord.
pub fn files_of(documents: &[ConnectDocument]) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut used = HashSet::new();
    for (index, doc) in documents.iter().enumerate() {
        let mut id = safe_id(&doc.id);
        if id.is_empty() || !used.insert(id.clone()) {
            id = fallback_id("", index);
            used.insert(id.clone());
        }
        let title = if doc.title.trim().is_empty() {
            None
        } else {
            Some(doc.title.trim())
        };
        write_page(&id, "", title, &doc.markdown, 0, &mut used, &mut out);
    }
    out
}

/// Écrit une page (`dir/id.md`) et, à part, ses sous-pages (`dir/id/…`).
fn write_page(
    id: &str,
    dir: &str,
    title: Option<&str>,
    markdown: &str,
    depth: usize,
    used: &mut HashSet<String>,
    out: &mut Vec<(String, String)>,
) {
    let path = format!("{dir}{id}.md");
    let (body, children) = if depth < MAX_DEPTH {
        split_pages(markdown, id)
    } else {
        (markdown.to_owned(), Vec::new())
    };
    let body = body.trim_matches('\n');
    // Titre de la page en tête (titre de niveau 1), sauf s'il y est déjà.
    let text = match title {
        Some(title) if !body.trim_start().starts_with("# ") => format!("# {title}\n\n{body}\n"),
        _ => format!("{body}\n"),
    };
    out.push((path, text));
    let child_dir = format!("{dir}{id}/");
    for child in children {
        let mut child_id = child.id;
        if !used.insert(child_id.clone()) {
            child_id = fallback_id(id, out.len());
            used.insert(child_id.clone());
        }
        let title = (!child.title.is_empty()).then_some(child.title.as_str());
        write_page(&child_id, &child_dir, title, &child.content, depth + 1, used, out);
    }
}

/// Sous-page trouvée dans un texte.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Child {
    id: String,
    title: String,
    content: String,
}

/// Balise ouvrante `<page …>` ou `<card …>` à `at` : son nom, ses attributs et sa fin.
fn opening(text: &str, at: usize) -> Option<(&'static str, &str, usize)> {
    let rest = &text[at..];
    let name = ["page", "card"].into_iter().find(|n| {
        rest[1..].starts_with(n) && matches!(rest.as_bytes().get(1 + n.len()), Some(b'>' | b' ' | b'\t' | b'\n'))
    })?;
    let end = rest.find('>')?;
    let attrs = &rest[1 + name.len()..end];
    Some((name, attrs, at + end + 1))
}

/// Valeur de l'attribut `name="…"`.
fn attribute<'a>(attrs: &'a str, name: &str) -> Option<&'a str> {
    let start = attrs.find(&format!("{name}=\""))? + name.len() + 2;
    let len = attrs[start..].find('"')?;
    Some(&attrs[start..start + len])
}

/// Fin (après la balise fermante) de l'élément ouvert juste avant `from`, en comptant les
/// éléments `page` / `card` imbriqués. `None` : balise jamais fermée.
fn closing(text: &str, from: usize) -> Option<(usize, usize)> {
    let mut depth = 1;
    let mut at = from;
    while let Some(found) = text[at..].find('<') {
        let pos = at + found;
        let rest = &text[pos..];
        if rest.starts_with("</page>") || rest.starts_with("</card>") {
            depth -= 1;
            if depth == 0 {
                return Some((pos, pos + 7));
            }
            at = pos + 7;
        } else if let Some((_, _, end)) = opening(text, pos) {
            depth += 1;
            at = end;
        } else {
            at = pos + 1;
        }
    }
    None
}

/// Texte entre `<tag>` et `</tag>`, et le reste après la balise fermante. `last` : la dernière
/// fermante (`<content>`, qui contient les sous-pages et leurs propres `<content>`), sinon la
/// première (`<pageTitle>`).
fn element<'a>(text: &'a str, tag: &str, last: bool) -> Option<(&'a str, &'a str)> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = text.find(&open)? + open.len();
    let len = if last {
        text[start..].rfind(&close)?
    } else {
        text[start..].find(&close)?
    };
    Some((&text[start..start + len], &text[start + len + close.len()..]))
}

/// Retire le retrait commun des lignes (le contenu d'une sous-page peut être décalé).
fn dedent(text: &str) -> String {
    let indent = text
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| l.len() - l.trim_start().len())
        .min()
        .unwrap_or(0);
    text.lines()
        .map(|l| l.get(indent..).unwrap_or_else(|| l.trim_start()))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Échappe ce que le titre d'un lien Markdown ne peut contenir tel quel.
fn link_text(title: &str) -> String {
    title.replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]")
}

/// Sépare les sous-pages d'un texte : chacune remplacée par un lien vers son fichier
/// (`<page>/<id>.md`, relatif à la page), dans l'ordre du texte. Les balises en ligne de texte (au
/// milieu d'un paragraphe, dans du code) sont laissées telles quelles : seules comptent celles qui
/// ouvrent une ligne.
fn split_pages(markdown: &str, page: &str) -> (String, Vec<Child>) {
    let mut body = String::with_capacity(markdown.len());
    let mut children = Vec::new();
    let mut at = 0;
    let mut fence = false;
    while at < markdown.len() {
        let line_end = markdown[at..].find('\n').map_or(markdown.len(), |i| at + i + 1);
        let line = &markdown[at..line_end];
        let trimmed = line.trim_start();
        if trimmed.starts_with("```") {
            fence = !fence;
        }
        let start = at + (line.len() - trimmed.len());
        let found = (!fence && trimmed.starts_with('<'))
            .then(|| opening(markdown, start))
            .flatten();
        let Some((_, attrs, inner_start)) = found else {
            body.push_str(line);
            at = line_end;
            continue;
        };
        let Some((inner_end, end)) = closing(markdown, inner_start) else {
            // Jamais fermée : gardée en texte.
            body.push_str(line);
            at = line_end;
            continue;
        };
        let inner = &markdown[inner_start..inner_end];
        let (title, after_title) = element(inner, "pageTitle", false).unwrap_or(("", inner));
        let content = element(after_title, "content", true).map_or(after_title, |(c, _)| c);
        let id = attribute(attrs, "id").map(safe_id).filter(|s| !s.is_empty());
        let id = id.unwrap_or_else(|| fallback_id(page, children.len()));
        let title = title.split_whitespace().collect::<Vec<_>>().join(" ");
        let indent = &line[..line.len() - trimmed.len()];
        body.push_str(&format!(
            "{indent}[{}]({page}/{id}.md)\n",
            link_text(if title.is_empty() { "…" } else { &title })
        ));
        children.push(Child {
            id,
            title,
            content: dedent(content.trim_matches('\n')),
        });
        // Reste de la ligne après la balise fermante, s'il y en a.
        at = end;
        if markdown[at..].starts_with('\n') {
            at += 1;
        }
    }
    (body, children)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn doc(id: &str, title: &str, markdown: &str) -> ConnectDocument {
        ConnectDocument {
            id: id.into(),
            title: title.into(),
            markdown: markdown.into(),
        }
    }

    #[test]
    fn un_document_sans_sous_page_garde_son_titre() {
        let files = files_of(&[doc("A1", "Notes", "Bonjour\n\n- un\n- deux")]);
        assert_eq!(
            files,
            vec![("A1.md".into(), "# Notes\n\nBonjour\n\n- un\n- deux\n".into())]
        );
        // Titre déjà en tête : pas de doublon.
        let files = files_of(&[doc("A1", "Notes", "# Notes\n\nTexte")]);
        assert_eq!(files[0].1, "# Notes\n\nTexte\n");
    }

    #[test]
    fn les_sous_pages_deviennent_des_fichiers_relies() {
        let markdown = "Intro\n\n<page id=\"P-1\"><pageTitle>Réunion [lundi]</pageTitle><content>\n  Ordre du jour\n  <card id=\"C2\"><pageTitle>Annexe</pageTitle><content>Détail</content></card>\n</content></page>\n\nFin";
        let files = files_of(&[doc("D", "Projet", markdown)]);
        let paths: Vec<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(paths, ["D.md", "D/P-1.md", "D/P-1/C2.md"]);
        assert_eq!(
            files[0].1,
            "# Projet\n\nIntro\n\n[Réunion \\[lundi\\]](D/P-1.md)\n\nFin\n"
        );
        assert_eq!(files[1].1, "# Réunion [lundi]\n\nOrdre du jour\n[Annexe](P-1/C2.md)\n");
        assert_eq!(files[2].1, "# Annexe\n\nDétail\n");
    }

    #[test]
    fn balises_hors_ligne_ou_dans_le_code_gardees_en_texte() {
        let markdown = "Texte <page> au milieu\n```\n<page id=\"x\"><pageTitle>T</pageTitle></page>\n```\n<page id=\"y\">jamais fermée";
        let files = files_of(&[doc("D", "T", markdown)]);
        assert_eq!(files.len(), 1);
        assert!(files[0].1.contains("Texte <page> au milieu"));
        assert!(files[0].1.contains("<page id=\"x\">"));
        assert!(files[0].1.contains("jamais fermée"));
    }

    #[test]
    fn identifiants_stables_sans_id_ni_doublon() {
        let markdown =
            "<page><pageTitle>A</pageTitle><content>a</content></page>\n<page id=\"z\"><pageTitle>B</pageTitle></page>";
        let first = files_of(&[doc("D", "T", markdown)]);
        let second = files_of(&[doc("D", "T", markdown)]);
        assert_eq!(first, second);
        assert_eq!(first.len(), 3);
        assert_eq!(first[2].0, "D/z.md");
        // Document sans identifiant utilisable, ou en double.
        let files = files_of(&[doc("??", "Un", "a"), doc("X", "Deux", "b"), doc("X", "Trois", "c")]);
        let paths: HashSet<&str> = files.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(paths.len(), 3);
        assert!(paths.contains("X.md"));
    }
}
