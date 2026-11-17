use std::collections::HashMap;

use reqwest::Url;
use scraper::{Html, Selector};

use crate::LinkPreview;

const MAX_TITLE: usize = 200;
const MAX_DESCRIPTION: usize = 320;

/// Extrait l'aperçu d'une page HTML. `base` sert à résoudre les adresses relatives.
pub fn parse_preview(base: &Url, html: &str) -> LinkPreview {
    let document = Html::parse_document(html);
    let meta = meta_tags(&document);
    let first = |keys: &[&str]| keys.iter().find_map(|k| meta.get(*k).cloned());

    let title = first(&["og:title", "twitter:title"])
        .or_else(|| select_text(&document, "title"))
        .and_then(|t| clean(&t, MAX_TITLE));
    let description =
        first(&["og:description", "twitter:description", "description"]).and_then(|d| clean(&d, MAX_DESCRIPTION));
    let image = first(&[
        "og:image:secure_url",
        "og:image",
        "og:image:url",
        "twitter:image",
        "twitter:image:src",
    ])
    .or_else(|| select_attr(&document, r#"link[rel="image_src"]"#, "href"))
    .and_then(|src| resolve(base, &src));
    let site_name = first(&["og:site_name", "application-name"])
        .and_then(|s| clean(&s, 80))
        .or_else(|| base.host_str().map(display_host));

    LinkPreview {
        url: first(&["og:url"])
            .and_then(|u| resolve(base, &u))
            .unwrap_or_else(|| base.to_string()),
        title,
        description,
        image,
        site_name,
        favicon: favicon(&document, base),
        kind: first(&["og:type"]).and_then(|k| clean(&k, 40)),
    }
}

/// `<meta property|name|itemprop="…" content="…">`, clés en minuscules, première occurrence.
fn meta_tags(document: &Html) -> HashMap<String, String> {
    let selector = Selector::parse("meta[content]").expect("sélecteur valide");
    let mut tags = HashMap::new();
    for element in document.select(&selector) {
        let value = element.value();
        let Some(content) = value.attr("content") else { continue };
        for key in ["property", "name", "itemprop"].iter().filter_map(|a| value.attr(a)) {
            tags.entry(key.trim().to_ascii_lowercase())
                .or_insert_with(|| content.to_owned());
        }
    }
    tags
}

fn select_text(document: &Html, css: &str) -> Option<String> {
    let selector = Selector::parse(css).ok()?;
    document.select(&selector).next().map(|e| e.text().collect::<String>())
}

fn select_attr(document: &Html, css: &str, attr: &str) -> Option<String> {
    let selector = Selector::parse(css).ok()?;
    document
        .select(&selector)
        .find_map(|e| e.value().attr(attr).map(str::to_owned))
}

/// Icône la plus adaptée : une icône d'au moins 32 px, sinon la première déclarée,
/// sinon l'icône Apple, sinon `/favicon.ico`.
fn favicon(document: &Html, base: &Url) -> Option<String> {
    let selector = Selector::parse("link[rel][href]").expect("sélecteur valide");
    let mut icons: Vec<(String, u32, bool)> = Vec::new();
    for element in document.select(&selector) {
        let value = element.value();
        let rel = value.attr("rel").unwrap_or("").to_ascii_lowercase();
        let rels: Vec<&str> = rel.split_whitespace().collect();
        let apple = rels.iter().any(|r| r.starts_with("apple-touch-icon"));
        if !rels.contains(&"icon") && !apple {
            continue;
        }
        let size = value
            .attr("sizes")
            .and_then(|s| s.split(['x', 'X']).next())
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);
        icons.push((value.attr("href").unwrap_or("").to_owned(), size, apple));
    }
    let chosen = icons
        .iter()
        .filter(|(_, _, apple)| !apple)
        .find(|(_, size, _)| *size >= 32)
        .or_else(|| icons.iter().find(|(_, _, apple)| !apple))
        .or_else(|| icons.first())
        .map(|(href, _, _)| href.clone())
        .unwrap_or_else(|| "/favicon.ico".to_owned());
    resolve(base, &chosen)
}

/// Résout une adresse relative ; seules les adresses web sont gardées.
fn resolve(base: &Url, href: &str) -> Option<String> {
    let url = base.join(href.trim()).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

/// Espaces normalisés, longueur bornée (avec « … »), chaîne vide → aucun.
fn clean(text: &str, max: usize) -> Option<String> {
    let collapsed = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        return None;
    }
    if collapsed.chars().count() <= max {
        return Some(collapsed);
    }
    let mut cut: String = collapsed.chars().take(max - 1).collect();
    cut = cut.trim_end().to_owned();
    cut.push('…');
    Some(cut)
}

/// Nom d'hôte affiché, sans « www. ».
pub(crate) fn display_host(host: &str) -> String {
    host.strip_prefix("www.").unwrap_or(host).to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> Url {
        Url::parse("https://www.exemple.fr/articles/42").unwrap()
    }

    #[test]
    fn reads_open_graph() {
        let html = r#"<html><head>
            <title>Titre HTML</title>
            <meta property="og:title" content="  Un   article &amp; ses idées ">
            <meta property="og:description" content="Résumé de l'article.">
            <meta property="og:image" content="/img/couverture.jpg">
            <meta property="og:site_name" content="Le Journal">
            <meta property="og:type" content="article">
            <link rel="icon" href="/favicon-16.png" sizes="16x16">
            <link rel="icon" href="/favicon-64.png" sizes="64x64">
        </head><body></body></html>"#;
        let preview = parse_preview(&base(), html);
        assert_eq!(preview.title.as_deref(), Some("Un article & ses idées"));
        assert_eq!(preview.description.as_deref(), Some("Résumé de l'article."));
        assert_eq!(
            preview.image.as_deref(),
            Some("https://www.exemple.fr/img/couverture.jpg")
        );
        assert_eq!(preview.site_name.as_deref(), Some("Le Journal"));
        assert_eq!(
            preview.favicon.as_deref(),
            Some("https://www.exemple.fr/favicon-64.png")
        );
        assert_eq!(preview.kind.as_deref(), Some("article"));
        assert_eq!(preview.url, "https://www.exemple.fr/articles/42");
    }

    #[test]
    fn falls_back_to_twitter_title_and_host() {
        let html = r#"<head>
            <meta name="twitter:title" content="Titre Twitter">
            <meta name="description" content="Description classique">
            <meta name="twitter:image" content="https://cdn.exemple.fr/x.png">
        </head>"#;
        let preview = parse_preview(&base(), html);
        assert_eq!(preview.title.as_deref(), Some("Titre Twitter"));
        assert_eq!(preview.description.as_deref(), Some("Description classique"));
        assert_eq!(preview.image.as_deref(), Some("https://cdn.exemple.fr/x.png"));
        assert_eq!(preview.site_name.as_deref(), Some("exemple.fr"));
        assert_eq!(preview.favicon.as_deref(), Some("https://www.exemple.fr/favicon.ico"));
    }

    #[test]
    fn uses_html_title_and_ignores_unsafe_urls() {
        let html = r#"<head><title>
            Page   simple
        </title><meta property="og:image" content="javascript:alert(1)"></head>"#;
        let preview = parse_preview(&base(), html);
        assert_eq!(preview.title.as_deref(), Some("Page simple"));
        assert_eq!(preview.image, None);
    }

    #[test]
    fn truncates_long_texts() {
        let long = "mot ".repeat(200);
        let html = format!(r#"<head><meta property="og:description" content="{long}"></head>"#);
        let description = parse_preview(&base(), &html).description.unwrap();
        assert!(description.chars().count() <= MAX_DESCRIPTION);
        assert!(description.ends_with('…'));
    }

    #[test]
    fn prefers_regular_icon_over_apple_icon() {
        let html = r#"<head>
            <link rel="apple-touch-icon" href="/apple.png">
            <link rel="shortcut icon" href="/court.ico">
        </head>"#;
        assert_eq!(
            parse_preview(&base(), html).favicon.as_deref(),
            Some("https://www.exemple.fr/court.ico")
        );
    }

    #[test]
    fn handles_empty_documents() {
        let preview = parse_preview(&base(), "");
        assert_eq!(preview.title, None);
        assert_eq!(preview.site_name.as_deref(), Some("exemple.fr"));
    }
}
