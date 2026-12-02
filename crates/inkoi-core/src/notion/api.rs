//! Blocs et bases de l'API Notion (`/v1/blocks/{id}/children`, `/v1/data_sources/{id}/query`)
//! → blocs et bases d'Inkoi.
//!
//! Même sortie que l'import de l'export Markdown (mêmes fonctions de [`blocks`](super::blocks),
//! même rapport) : une page importée par l'API ou par le ZIP est identique. Les blocs arrivent
//! avec leurs enfants déjà lus, sous la clé `children` (ajoutée par le connecteur).

use std::collections::BTreeMap;

use serde_json::{json, Map, Value};

use super::blocks::{self as b, Assets, Mark, PageRef};
use super::database::uid;
use super::IssueCode;

/// Couleur Notion (`blue`, `blue_background`, `default`…) → teinte des étiquettes et encadrés.
pub fn color(notion: &str) -> &'static str {
    match notion.trim_end_matches("_background") {
        "brown" => "brown",
        "orange" => "orange",
        "yellow" => "yellow",
        "green" => "green",
        "blue" => "blue",
        "purple" => "purple",
        "pink" => "pink",
        "red" => "red",
        _ => "gray",
    }
}

/// Teintes des encadrés de l'éditeur (`CALLOUT_TONES`) : pas de marron.
fn callout_color(notion: &str) -> &'static str {
    match color(notion) {
        "brown" => "orange",
        other => other,
    }
}

/// Texte brut d'un texte enrichi Notion.
pub fn plain(rich: &Value) -> String {
    rich.as_array()
        .map(|parts| parts.iter().filter_map(|p| p["plain_text"].as_str()).collect())
        .unwrap_or_default()
}

/// Emoji d'une icône Notion (`{ type: "emoji", emoji }`), pour un affichage en texte (arbre du choix).
pub fn emoji_icon(value: &Value) -> Option<String> {
    (value["type"] == "emoji")
        .then(|| value["emoji"].as_str().map(str::to_owned))
        .flatten()
}

/// Icône d'une page Notion : son emoji, ou l'adresse de son image (externe, hébergée par Notion
/// ou emoji personnalisé de l'espace). Une image hébergée par Notion expire : le connecteur la
/// télécharge et la remplace par une image `data:` avant l'écriture.
pub fn icon(value: &Value) -> Option<String> {
    let url = match value["type"].as_str()? {
        "emoji" => return value["emoji"].as_str().map(str::to_owned),
        "external" => value["external"]["url"].as_str(),
        "file" => value["file"]["url"].as_str(),
        "custom_emoji" => value["custom_emoji"]["url"].as_str(),
        _ => None,
    }?;
    absolute_url(url)
}

/// Adresse `https:` d'une image Notion ; les images de la galerie de Notion sont relatives.
fn absolute_url(url: &str) -> Option<String> {
    if url.starts_with("https://") {
        Some(url.to_owned())
    } else if url.starts_with('/') {
        Some(format!("https://www.notion.so{url}"))
    } else {
        None
    }
}

/// Couverture d'une page Notion : `{ type: "image", value, y: 50 }`. Une image hébergée par
/// Notion expire au bout d'une heure : le connecteur la télécharge et en fait une image `data:`.
pub fn cover(value: &Value) -> Option<Value> {
    let url = match value["type"].as_str()? {
        "external" => value["external"]["url"].as_str(),
        "file" => value["file"]["url"].as_str(),
        _ => None,
    }?;
    absolute_url(url).map(|url| json!({ "type": "image", "value": url, "y": 50 }))
}

/// Titre d'une page : sa propriété de type `title`.
pub fn page_title(page: &Value) -> String {
    page["properties"]
        .as_object()
        .and_then(|props| props.values().find(|p| p["type"] == "title"))
        .map(|p| plain(&p["title"]))
        .unwrap_or_default()
}

/// Texte enrichi → contenu en ligne de l'éditeur.
pub fn rich_text(rich: &Value, assets: &mut dyn Assets) -> Vec<Value> {
    let mut out = Vec::new();
    for part in rich.as_array().into_iter().flatten() {
        let text = part["plain_text"].as_str().unwrap_or_default();
        let a = &part["annotations"];
        let mut marks = Vec::new();
        for (flag, mark) in [
            ("bold", Mark::Bold),
            ("italic", Mark::Italic),
            ("strikethrough", Mark::Strike),
            ("underline", Mark::Underline),
            ("code", Mark::Code),
        ] {
            if a[flag] == true {
                marks.push(mark);
            }
        }
        // Couleurs de Notion : les mêmes teintes que l'éditeur (`red`, `blue_background`…).
        if let Some(notion) = a["color"].as_str().filter(|c| *c != "default") {
            let mark = match notion.strip_suffix("_background") {
                Some(name) => b::highlight_color(color(name)).map(Mark::Highlight),
                None => b::text_color(color(notion)).map(|hex| Mark::Color(hex.to_owned())),
            };
            marks.extend(mark);
        }
        match part["type"].as_str() {
            Some("equation") => {
                out.push(b::math_inline(part["equation"]["expression"].as_str().unwrap_or(text)));
            }
            Some("mention") => {
                let mention = &part["mention"];
                let target = match mention["type"].as_str() {
                    Some("page") => mention["page"]["id"].as_str(),
                    Some("database") => mention["database"]["id"].as_str(),
                    _ => None,
                };
                match target.and_then(|id| assets.page(id)) {
                    Some(page) => out.push(b::page_mention(&page)),
                    None => {
                        // Date, personne, page non partagée… : le texte affiché par Notion.
                        if let Some(href) = part["href"].as_str() {
                            marks.push(Mark::Link(href.to_owned()));
                        }
                        out.push(b::text(text, &marks));
                    }
                }
            }
            _ => {
                let href = part["text"]["link"]["url"].as_str().or(part["href"].as_str());
                match href.and_then(|h| assets.page(h)) {
                    // Lien vers une page importée : une mention (titre lu en direct).
                    Some(page) => out.push(b::page_mention(&page)),
                    None => {
                        if let Some(href) = href {
                            let href = if href.starts_with('/') {
                                format!("https://www.notion.so{href}")
                            } else {
                                href.to_owned()
                            };
                            marks.push(Mark::Link(href));
                        }
                        // Retours à la ligne dans un bloc : sauts de ligne de l'éditeur.
                        for (index, line) in text.split('\n').enumerate() {
                            if index > 0 {
                                out.push(b::hard_break());
                            }
                            out.push(b::text(line, &marks));
                        }
                    }
                }
            }
        }
    }
    b::merge_text(out)
}

fn children(block: &Value, assets: &mut dyn Assets) -> Vec<Value> {
    block["children"]
        .as_array()
        .map(|c| convert_blocks(c, assets))
        .unwrap_or_default()
}

/// URL et nom d'un fichier de bloc (`image`, `file`, `pdf`, `video`, `audio`).
fn file_of(data: &Value) -> (Option<&str>, bool) {
    match data["type"].as_str() {
        Some("file") => (data["file"]["url"].as_str(), true),
        Some("external") => (data["external"]["url"].as_str(), false),
        _ => (None, false),
    }
}

fn link_paragraph(label: &str, url: &str) -> Value {
    let label = if label.trim().is_empty() { url } else { label };
    b::paragraph(vec![b::text(label, &[Mark::Link(url.to_owned())])])
}

/// Blocs de l'API → blocs de l'éditeur. Les éléments de liste voisins forment une liste.
pub fn convert_blocks(blocks: &[Value], assets: &mut dyn Assets) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    let mut list: Option<(&str, Vec<Value>)> = None;
    let flush = |list: &mut Option<(&str, Vec<Value>)>, out: &mut Vec<Value>| {
        if let Some((kind, items)) = list.take() {
            out.push(match kind {
                "numbered_list_item" => b::ordered_list(1, items),
                "to_do" => b::task_list(items),
                _ => b::bullet_list(items),
            });
        }
    };
    for block in blocks {
        let kind = block["type"].as_str().unwrap_or_default();
        let data = &block[kind];
        if matches!(kind, "bulleted_list_item" | "numbered_list_item" | "to_do") {
            if list.as_ref().is_some_and(|(k, _)| *k != kind) {
                flush(&mut list, &mut out);
            }
            let mut content = vec![b::paragraph(rich_text(&data["rich_text"], assets))];
            content.extend(children(block, assets));
            let item = if kind == "to_do" {
                b::task_item(data["checked"] == true, content)
            } else {
                b::list_item(content)
            };
            let kind = match kind {
                "numbered_list_item" => "numbered_list_item",
                "to_do" => "to_do",
                _ => "bulleted_list_item",
            };
            list.get_or_insert((kind, Vec::new())).1.push(item);
            continue;
        }
        flush(&mut list, &mut out);
        out.extend(convert_block(kind, data, block, assets));
    }
    flush(&mut list, &mut out);
    out
}

fn convert_block(kind: &str, data: &Value, block: &Value, assets: &mut dyn Assets) -> Vec<Value> {
    let rich = |assets: &mut dyn Assets| rich_text(&data["rich_text"], assets);
    match kind {
        "paragraph" => {
            let mut out = vec![b::paragraph(rich(assets))];
            // Enfants d'un paragraphe (retrait dans Notion) : à la suite.
            out.extend(children(block, assets));
            out
        }
        "heading_1" | "heading_2" | "heading_3" | "heading_4" => {
            let level = kind[8..].parse::<u8>().unwrap_or(1);
            if data["is_toggleable"] == true {
                let summary = rich(assets);
                vec![b::details_heading(Some(level.min(3)), summary, children(block, assets))]
            } else {
                vec![b::heading(level, rich(assets))]
            }
        }
        "toggle" => {
            let summary = rich(assets);
            vec![b::details(summary, children(block, assets))]
        }
        "quote" => {
            let mut content = vec![b::paragraph(rich(assets))];
            content.extend(children(block, assets));
            vec![b::blockquote(content)]
        }
        "callout" => {
            // Icône de l'encadré : un emoji, ou une image (`external`, `custom_emoji`) que
            // l'encadré montre comme l'icône d'une page. Une image hébergée par Notion (`file`)
            // est une adresse signée qui expire au bout d'une heure : l'icône par défaut plutôt
            // qu'une image qui disparaîtrait.
            let hosted = data["icon"]["type"] == "file";
            let emoji = icon(&data["icon"]).filter(|_| !hosted).unwrap_or_else(|| "💡".into());
            let mut content = vec![b::paragraph(rich(assets))];
            content.extend(children(block, assets));
            vec![b::callout(
                &emoji,
                callout_color(data["color"].as_str().unwrap_or_default()),
                content,
            )]
        }
        "code" => {
            let code = plain(&data["rich_text"]);
            let language = data["language"].as_str().filter(|l| *l != "plain text");
            let mut out = vec![if language == Some("mermaid") {
                json!({ "type": "mermaid", "attrs": { "code": code } })
            } else {
                b::code_block(language, &code)
            }];
            let caption = rich_text(&data["caption"], assets);
            if !caption.is_empty() {
                out.push(b::paragraph(caption));
            }
            out
        }
        "equation" => vec![b::math_block(data["expression"].as_str().unwrap_or_default())],
        "divider" => vec![b::horizontal_rule()],
        "table_of_contents" => vec![b::table_of_contents()],
        // Fil d'Ariane : calculé par Notion, rien à garder.
        "breadcrumb" => vec![],
        "image" | "file" | "pdf" | "video" | "audio" => {
            let caption = plain(&data["caption"]);
            let (url, hosted) = file_of(data);
            let Some(url) = url.filter(|url| !url.trim().is_empty()) else {
                // Encart vide (« Charger ou intégrer un fichier ») : gardé vide, prêt à recevoir
                // une image ou des fichiers (#295).
                return vec![if kind == "image" {
                    json!({ "type": "image", "attrs": { "src": null, "alt": "", "title": null, "caption": null, "width": null } })
                } else {
                    json!({ "type": "fileBox", "attrs": { "title": null } })
                }];
            };
            let name = data["name"]
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| super::markdown::file_name(url.split('?').next().unwrap_or(url)));
            if !hosted {
                // Fichier externe : jamais téléchargé (aucun accès réseau hors de Notion).
                return vec![if kind == "image" {
                    b::image(url, &caption, (!caption.is_empty()).then_some(caption.as_str()))
                } else {
                    link_paragraph(&name, url)
                }];
            }
            // Bloc image : la règle des images. Bloc Fichier, PDF, vidéo, son : un fichier joint,
            // même s'il contient une image.
            let found = if kind == "image" {
                assets.image(url, &name)
            } else {
                assets.file(url, &name)
            };
            match found {
                Some(file) => {
                    let caption = (!caption.is_empty()).then_some(caption.as_str());
                    let mut out = vec![b::file_block(&file, &name, caption)];
                    if kind != "image" {
                        if let Some(caption) = caption {
                            out.push(b::paragraph(vec![b::text(caption, &[])]));
                        }
                    }
                    out
                }
                // Image de Notion qui n'a pas pu être téléchargée : son adresse est gardée (elle
                // expire au bout d'une heure) et le rapport la nomme.
                None if kind == "image" => {
                    assets.issue(IssueCode::RemoteImage, name.clone());
                    vec![b::image(
                        url,
                        &caption,
                        (!caption.is_empty()).then_some(caption.as_str()),
                    )]
                }
                None => {
                    assets.issue(IssueCode::MissingFile, name.clone());
                    vec![b::paragraph(vec![b::text(&format!("[{name}]"), &[])])]
                }
            }
        }
        "bookmark" | "embed" | "link_preview" => {
            let url = data["url"].as_str().unwrap_or_default().trim();
            if url.is_empty() {
                // Encart de lien vide : la saisie d'une adresse reste proposée (#295).
                return vec![if kind == "embed" {
                    json!({ "type": "embed", "attrs": { "url": "", "height": null } })
                } else {
                    json!({ "type": "linkPreview", "attrs": { "url": "" } })
                }];
            }
            if !url.starts_with("https://") && !url.starts_with("http://") {
                return vec![];
            }
            // Aperçu de lien de l'éditeur : chargé (titre, image) à l'ouverture de la page.
            let mut out = vec![json!({ "type": "linkPreview", "attrs": { "url": url, "status": "loading" } })];
            let caption = plain(&data["caption"]);
            if !caption.is_empty() {
                out.push(b::paragraph(vec![b::text(&caption, &[])]));
            }
            out
        }
        "table" => {
            let rows: Vec<Vec<Vec<Value>>> = block["children"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|row| {
                    row["table_row"]["cells"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .map(|cell| vec![b::paragraph(rich_text(cell, assets))])
                        .collect()
                })
                .collect();
            vec![b::table(rows, data["has_column_header"] == true)]
        }
        "column_list" => {
            let columns: Vec<Vec<Value>> = block["children"]
                .as_array()
                .into_iter()
                .flatten()
                .map(|column| children(column, assets))
                .collect();
            b::columns(columns)
        }
        "child_page" | "child_database" => {
            let id = block["id"].as_str().unwrap_or_default();
            match assets.page(id) {
                Some(page) => vec![b::page_link(&page)],
                None => vec![b::paragraph(vec![b::text(
                    data["title"].as_str().unwrap_or_default(),
                    &[],
                )])],
            }
        }
        "link_to_page" => {
            let id = data["page_id"]
                .as_str()
                .or(data["database_id"].as_str())
                .unwrap_or_default();
            match assets.page(id) {
                Some(page) => vec![b::page_link(&page)],
                None => vec![link_paragraph(
                    "",
                    &format!("https://www.notion.so/{}", id.replace('-', "")),
                )],
            }
        }
        // Conteneurs sans rendu propre : leur contenu, à la suite.
        "synced_block" | "column" | "template" | "tab" => children(block, assets),
        _ => {
            // Bloc inconnu ou non pris en charge par l'API : son texte, s'il en a, et le rapport.
            assets.issue(IssueCode::UnsupportedBlock, kind.into());
            let text = plain(&data["rich_text"]);
            let mut out = Vec::new();
            if !text.is_empty() {
                out.push(b::paragraph(vec![b::text(&text, &[])]));
            }
            out.extend(children(block, assets));
            out
        }
    }
}

/* ── Bases ───────────────────────────────────────────────────────────────── */

/// Valeur d'une propriété Notion en texte (types sans équivalent, formules, relations…).
pub fn property_text(property: &Value) -> String {
    let kind = property["type"].as_str().unwrap_or_default();
    let value = &property[kind];
    match kind {
        "title" | "rich_text" => plain(value),
        "number" => value.as_f64().map(|n| n.to_string()).unwrap_or_default(),
        "select" | "status" => value["name"].as_str().unwrap_or_default().to_owned(),
        "multi_select" => value
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|o| o["name"].as_str())
            .collect::<Vec<_>>()
            .join(", "),
        "date" => match (value["start"].as_str(), value["end"].as_str()) {
            (Some(start), Some(end)) => format!("{start} → {end}"),
            (Some(start), None) => start.to_owned(),
            _ => String::new(),
        },
        "checkbox" => if value == true { "Oui" } else { "Non" }.to_owned(),
        "url" | "email" | "phone_number" | "created_time" | "last_edited_time" => {
            value.as_str().unwrap_or_default().to_owned()
        }
        "people" => value
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| p["name"].as_str())
            .collect::<Vec<_>>()
            .join(", "),
        "created_by" | "last_edited_by" => value["name"].as_str().unwrap_or_default().to_owned(),
        "files" => value
            .as_array()
            .into_iter()
            .flatten()
            .map(|f| f["name"].as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>()
            .join(", "),
        "relation" => value
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|r| r["id"].as_str())
            .collect::<Vec<_>>()
            .join(", "),
        "formula" => match value["type"].as_str() {
            Some(inner) => property_text(&typed(inner, &value[inner])),
            None => String::new(),
        },
        // Résultats de formules et de cumuls.
        "string" => value.as_str().unwrap_or_default().to_owned(),
        "boolean" => if value == true { "Oui" } else { "Non" }.to_owned(),
        "unique_id" => match value["prefix"].as_str() {
            Some(prefix) => format!("{prefix}-{}", value["number"]),
            None => value["number"].to_string(),
        },
        "rollup" => match value["type"].as_str() {
            Some("array") => value["array"]
                .as_array()
                .into_iter()
                .flatten()
                .map(property_text)
                .collect::<Vec<_>>()
                .join(", "),
            Some(inner) => property_text(&typed(inner, &value[inner])),
            None => String::new(),
        },
        _ => String::new(),
    }
}

/// Propriété `{ type, <type>: valeur }` (résultat d'une formule ou d'un cumul).
fn typed(kind: &str, value: &Value) -> Value {
    let mut map = Map::new();
    map.insert("type".into(), kind.into());
    map.insert(kind.into(), value.clone());
    Value::Object(map)
}

/// Téléchargement d'un fichier de Notion : adresse et nom → `{ ref, name, mime }`.
pub type FileFetch<'a> = &'a dyn Fn(&str, &str) -> Option<Value>;

/// Ce que la base reprend de Notion en plus du schéma et des lignes.
#[derive(Default)]
pub struct DatabaseExtras<'a> {
    /// Vues de la base (`/v1/views/{id}`), dans leur ordre.
    pub views: &'a [Value],
    /// Fichier hébergé par Notion d'une propriété Fichiers, téléchargé : adresse et nom →
    /// `{ ref, name, mime }` (pièce jointe), `None` s'il n'a pas pu l'être.
    pub file: Option<FileFetch<'a>>,
}

/// Schéma d'une source de données (`properties`) et ses lignes (pages) → contenu d'une base.
/// Les types sans équivalent (personnes, relations, formules…) deviennent du texte, intact.
pub fn database_content(schema: &Value, rows: &[Value], now: &str) -> Value {
    database_content_with(schema, rows, &DatabaseExtras::default(), now).0
}

/// [`database_content`] avec les vues et les fichiers ; rend aussi ce que les vues n'ont pas pu
/// reprendre (filtres « ou », types de vues sans équivalent…), pour le rapport.
pub fn database_content_with(
    schema: &Value,
    rows: &[Value],
    extras: &DatabaseExtras<'_>,
    now: &str,
) -> (Value, Vec<String>) {
    let empty = Map::new();
    let schema = schema.as_object().unwrap_or(&empty);
    // Titre d'abord, puis l'ordre du schéma.
    let mut names: Vec<&String> = schema.keys().collect();
    names.sort_by_key(|name| schema[*name]["type"] != "title");
    let dates_with_end = |name: &str| rows.iter().any(|r| r["properties"][name]["date"]["end"].is_string());
    let mut properties = Vec::new();
    // Nom → (id, type d'Inkoi, options par nom)
    let mut columns: Vec<(&str, String, &'static str, BTreeMap<String, String>)> = Vec::new();
    for name in names {
        let definition = &schema[name.as_str()];
        let notion = definition["type"].as_str().unwrap_or_default();
        let id = uid();
        let mut property = json!({ "id": id, "name": name });
        let mut options = BTreeMap::new();
        let kind = match notion {
            "title" => "title",
            "number" => {
                let format = definition["number"]["format"].as_str().unwrap_or_default();
                if format == "percent" {
                    property["numberFormat"] = "percent".into();
                } else if let Some(code) = currency_code(format) {
                    property["numberFormat"] = "currency".into();
                    property["currency"] = code.into();
                } else {
                    property["numberFormat"] = "number".into();
                }
                "number"
            }
            "select" | "status" | "multi_select" => {
                let list: Vec<Value> = definition[notion]["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .map(|option| {
                        let option_id = uid();
                        let option_name = option["name"].as_str().unwrap_or_default();
                        options.insert(option_name.to_owned(), option_id.clone());
                        let mut out = json!({
                            "id": option_id,
                            "name": option_name,
                            "color": color(option["color"].as_str().unwrap_or_default()),
                        });
                        if notion == "status" && is_complete(definition, option) {
                            out["done"] = true.into();
                        }
                        out
                    })
                    .collect();
                property["options"] = list.into();
                if notion == "multi_select" {
                    "multiSelect"
                } else {
                    "select"
                }
            }
            // Une plage de dates garde ses deux bornes : en texte.
            "date" if !dates_with_end(name) => {
                property["reminder"] = "none".into();
                if rows.iter().any(|r| {
                    r["properties"][name.as_str()]["date"]["start"]
                        .as_str()
                        .is_some_and(|d| d.contains('T'))
                }) {
                    property["withTime"] = true.into();
                }
                "date"
            }
            "checkbox" => "checkbox",
            "files" => "files",
            "url" => "url",
            "email" => "email",
            "phone_number" => "phone",
            _ => "text",
        };
        property["type"] = kind.into();
        properties.push(property);
        columns.push((name.as_str(), id, kind, options));
    }
    let rows: Vec<Value> = rows
        .iter()
        .map(|row| {
            let mut cells = Map::new();
            for (name, id, kind, options) in &columns {
                let property = &row["properties"][*name];
                let notion = property["type"].as_str().unwrap_or_default();
                let value = &property[notion];
                let cell = match *kind {
                    "number" => value.as_f64().map(Value::from),
                    "checkbox" => value.as_bool().map(Value::from),
                    "select" => value["name"]
                        .as_str()
                        .and_then(|n| options.get(n))
                        .cloned()
                        .map(Value::from),
                    "multiSelect" => Some(
                        value
                            .as_array()
                            .into_iter()
                            .flatten()
                            .filter_map(|o| o["name"].as_str().and_then(|n| options.get(n)).cloned())
                            .collect::<Vec<_>>()
                            .into(),
                    ),
                    "date" => value["start"].as_str().map(local_date).map(Value::from),
                    "files" => Some(files_cell(value, extras)),
                    _ => Some(property_text(property)).filter(|t| !t.is_empty()).map(Value::from),
                };
                if let Some(cell) = cell {
                    cells.insert(id.clone(), cell);
                }
            }
            let created = row["created_time"].as_str().unwrap_or(now);
            let updated = row["last_edited_time"].as_str().unwrap_or(now);
            // Identifiant de la page Notion de la ligne : stable d'un import à l'autre.
            let id = row["id"].as_str().and_then(super::page_id).unwrap_or_else(uid);
            json!({ "id": id, "cells": cells, "createdAt": created, "updatedAt": updated })
        })
        .collect();
    let (views, issues) = notion_views(extras.views, schema, &columns);
    if !views.is_empty() {
        let active = views[0]["id"].clone();
        return (
            json!({ "properties": properties, "rows": rows, "views": views, "activeViewId": active }),
            issues,
        );
    }
    let mut views = vec![json!({ "id": uid(), "name": "Tableau", "type": "table" })];
    let board = columns
        .iter()
        .filter(|c| c.2 == "select")
        .max_by_key(|c| schema[c.0]["type"] == "status");
    if let Some((_, id, ..)) = board {
        views.push(json!({ "id": uid(), "name": "Kanban", "type": "board", "groupBy": id }));
    }
    if let Some((_, id, ..)) = columns.iter().find(|c| c.2 == "date") {
        views.push(json!({ "id": uid(), "name": "Calendrier", "type": "calendar", "dateProperty": id }));
    }
    let active = views[0]["id"].clone();
    (
        json!({ "properties": properties, "rows": rows, "views": views, "activeViewId": active }),
        issues,
    )
}

/// Fichiers d'une propriété Fichiers : adresses externes gardées, fichiers de Notion téléchargés.
fn files_cell(value: &Value, extras: &DatabaseExtras<'_>) -> Value {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|f| {
            let name = f["name"].as_str().unwrap_or_default();
            match f["type"].as_str() {
                Some("external") => {
                    let url = absolute_url(f["external"]["url"].as_str()?)?;
                    let name = if name.is_empty() { url.as_str() } else { name };
                    Some(json!({ "ref": url, "name": name }))
                }
                Some("file") => (extras.file?)(f["file"]["url"].as_str()?, name),
                _ => None,
            }
        })
        .collect::<Vec<_>>()
        .into()
}

/// Colonne d'Inkoi : nom Notion, identifiant, type, options (nom → identifiant).
type Column<'a> = (&'a str, String, &'static str, BTreeMap<String, String>);

/// Vues Notion (`/v1/views/{id}`) → vues d'Inkoi : type, filtres « et », tris, propriétés
/// masquées, regroupement, dates, image et taille des cartes.
fn notion_views(views: &[Value], schema: &Map<String, Value>, columns: &[Column<'_>]) -> (Vec<Value>, Vec<String>) {
    let mut issues = Vec::new();
    // Une propriété se désigne par son nom ou par son identifiant Notion.
    let column = |key: &str| {
        columns.iter().find(|c| {
            c.0 == key
                || schema
                    .get(c.0)
                    .and_then(|d| d["id"].as_str())
                    .is_some_and(|id| id == key || decode(id) == key)
        })
    };
    let mut out = Vec::new();
    for view in views {
        let name = view["name"].as_str().unwrap_or_default();
        let kind = match view["type"].as_str().unwrap_or_default() {
            kind @ ("table" | "board" | "calendar" | "timeline" | "gallery" | "list" | "form") => kind,
            other => {
                issues.push(format!("{name} ({other})"));
                continue;
            }
        };
        let mut v = json!({ "id": uid(), "name": if name.is_empty() { "Vue" } else { name }, "type": kind });
        let config = &view["configuration"];
        // Propriétés masquées.
        let hidden: Vec<Value> = config["properties"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|p| p["visible"] == false)
            .filter_map(|p| column(p["property_id"].as_str().or(p["property_name"].as_str())?))
            .filter(|c| c.2 != "title")
            .map(|c| c.1.clone().into())
            .collect();
        if !hidden.is_empty() {
            v["hidden"] = hidden.into();
        }
        // Regroupement (colonnes du kanban, groupes de la galerie et de la liste).
        let group = config["group_by"]["property_id"].as_str().and_then(column);
        // Groupes sur toute propriété que les vues d'Inkoi savent grouper (`groups.ts`).
        let groupable = |kind: &str| {
            matches!(
                kind,
                "select" | "multiSelect" | "checkbox" | "title" | "text" | "url" | "email" | "phone" | "number"
            )
        };
        if let Some(c) = group.filter(|c| groupable(c.2)) {
            v["groupBy"] = c.1.clone().into();
        } else if kind == "board" {
            if let Some(c) = columns.iter().find(|c| c.2 == "select") {
                v["groupBy"] = c.1.clone().into();
            }
        }
        // Sections du kanban (« sous-groupe » de Notion, #301) : une seconde sélection.
        if kind == "board" {
            let sub = config["sub_group_by"]["property_id"].as_str().and_then(column);
            if let Some(c) = sub.filter(|c| groupable(c.2) && v["groupBy"] != c.1.as_str()) {
                v["subGroupBy"] = c.1.clone().into();
            }
        }
        // Dates du calendrier et de la chronologie.
        if let Some(c) = config["date_property_id"]
            .as_str()
            .and_then(column)
            .filter(|c| c.2 == "date")
        {
            v["dateProperty"] = c.1.clone().into();
        }
        if let Some(c) = config["end_date_property_id"]
            .as_str()
            .and_then(column)
            .filter(|c| c.2 == "date")
        {
            v["endProperty"] = c.1.clone().into();
        }
        if kind == "timeline" {
            v["scale"] = "week".into();
        }
        // Image et taille des cartes.
        if matches!(kind, "gallery" | "board") {
            let mut card = Map::new();
            match config["cover"]["type"].as_str() {
                Some("page_cover") => {
                    card.insert("image".into(), "auto".into());
                }
                Some("page_content" | "page_content_first") => {
                    card.insert("image".into(), "content".into());
                }
                Some("property") => {
                    let property = config["cover"]["property_id"].as_str().and_then(column);
                    if let Some(c) = property.filter(|c| c.2 == "files") {
                        card.insert("image".into(), "property".into());
                        card.insert("imageProperty".into(), c.1.clone().into());
                    }
                }
                _ => {
                    card.insert("image".into(), "none".into());
                }
            }
            if let Some(size @ ("small" | "medium" | "large")) = config["cover_size"].as_str() {
                card.insert("size".into(), size.into());
            }
            if config["cover_aspect"] == "contain" {
                card.insert("fit".into(), "contain".into());
            }
            v["card"] = card.into();
        }
        // Tris.
        let sorts: Vec<Value> = view["sorts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| {
                let c = column(s["property"].as_str()?)?;
                let direction = if s["direction"] == "descending" { "desc" } else { "asc" };
                Some(json!({ "propertyId": c.1, "direction": direction }))
            })
            .collect();
        if !sorts.is_empty() {
            v["sorts"] = sorts.into();
        }
        // Filtres : conditions et groupes « et » / « ou » imbriqués, comme dans Notion.
        if !view["filter"].is_null() {
            let mut complete = true;
            let (mode, filters) = match view_filter(&view["filter"], &column, &mut complete) {
                Some(Converted::Group(mode, items)) => (mode, items),
                Some(Converted::Filter(f)) => ("and", vec![f]),
                None => ("and", Vec::new()),
            };
            if !complete {
                issues.push(format!("{name} (filtre)"));
            }
            if !filters.is_empty() {
                v["filters"] = filters.into();
                if mode == "or" {
                    v["filterMode"] = "or".into();
                }
            }
        }
        out.push(v);
    }
    (out, issues)
}

/// Identifiant de propriété Notion décodé (`%3DkYl` → `=kYl`).
fn decode(id: &str) -> String {
    let bytes = id.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or_default();
            if let Ok(b) = u8::from_str_radix(hex, 16) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| id.to_owned())
}

/// Filtre Notion converti : condition, ou groupe (`and` / `or`) de conditions et de groupes.
enum Converted {
    Filter(Value),
    Group(&'static str, Vec<Value>),
}

/// Date d'un filtre Notion : ISO (`2026-03-05`) ou relative (`one_week_ago` → `oneWeekAgo`).
fn filter_date(value: &Value) -> Option<String> {
    let text = value.as_str()?;
    Some(
        match text {
            "today" => "today",
            "tomorrow" => "tomorrow",
            "yesterday" => "yesterday",
            "one_week_ago" => "oneWeekAgo",
            "one_week_from_now" => "oneWeekFromNow",
            "one_month_ago" => "oneMonthAgo",
            "one_month_from_now" => "oneMonthFromNow",
            iso if iso.len() >= 10 && iso.as_bytes()[4] == b'-' => &iso[..10],
            _ => return None,
        }
        .to_owned(),
    )
}

/// Filtre Notion → filtre ou groupe d'Inkoi. `complete` passe à `false` si une condition n'a pas
/// d'équivalent (elle est alors laissée de côté, le reste est gardé).
fn view_filter<'a>(
    filter: &Value,
    column: &dyn Fn(&str) -> Option<&'a Column<'a>>,
    complete: &mut bool,
) -> Option<Converted> {
    for (key, mode) in [("and", "and"), ("or", "or")] {
        if let Some(items) = filter[key].as_array() {
            let converted: Vec<Value> = items
                .iter()
                .filter_map(|f| view_filter(f, column, complete))
                .map(|c| match c {
                    Converted::Filter(f) => f,
                    Converted::Group(mode, filters) => json!({ "id": uid(), "mode": mode, "filters": filters }),
                })
                .collect();
            // Une partie manquante d'un « ou » l'élargirait : le groupe entier est laissé de côté.
            if mode == "or" && converted.len() < items.len() {
                *complete = false;
                return None;
            }
            return Some(Converted::Group(mode, converted));
        }
    }
    match condition(filter, column) {
        Some(f) => Some(Converted::Filter(f)),
        None => {
            *complete = false;
            None
        }
    }
}

/// Condition Notion simple → filtre d'Inkoi, ou `None` sans équivalent.
fn condition<'a>(filter: &Value, column: &dyn Fn(&str) -> Option<&'a Column<'a>>) -> Option<Value> {
    let c = filter["property"].as_str().and_then(column)?;
    let condition = filter
        .as_object()?
        .iter()
        .find(|(k, v)| k.as_str() != "property" && k.as_str() != "type" && v.is_object())
        .map(|(_, v)| v)?;
    let (op, value) = condition.as_object().and_then(|o| o.iter().next())?;
    let text = |v: &Value| -> Option<String> {
        match v {
            Value::String(s) => Some(s.clone()),
            Value::Number(n) => Some(n.to_string()),
            Value::Array(items) if items.len() == 1 => items[0].as_str().map(str::to_owned),
            _ => None,
        }
    };
    let filter = |operator: &str, value: Option<String>| {
        let mut f = json!({ "id": uid(), "propertyId": c.1, "operator": operator });
        if let Some(value) = value {
            f["value"] = value.into();
        }
        f
    };
    let period = |p: &str| Some(filter("within", Some(p.to_owned())));
    match (op.as_str(), c.2) {
        ("is_empty", _) => Some(filter("isEmpty", None)),
        ("is_not_empty", _) => Some(filter("isNotEmpty", None)),
        ("equals", "checkbox") => Some(filter(if *value == true { "isChecked" } else { "isNotChecked" }, None)),
        ("does_not_equal", "checkbox") => Some(filter(if *value == true { "isNotChecked" } else { "isChecked" }, None)),
        ("equals", "date") => filter_date(value).map(|v| filter("sameDay", Some(v))),
        ("before", "date") => filter_date(value).map(|v| filter("less", Some(v))),
        ("after", "date") => filter_date(value).map(|v| filter("greater", Some(v))),
        ("on_or_after", "date") => filter_date(value).map(|v| filter("onOrAfter", Some(v))),
        ("on_or_before", "date") => filter_date(value).map(|v| filter("onOrBefore", Some(v))),
        ("this_week", "date") => period("thisWeek"),
        ("past_week", "date") => period("pastWeek"),
        ("past_month", "date") => period("pastMonth"),
        ("past_year", "date") => period("pastYear"),
        ("next_week", "date") => period("nextWeek"),
        ("next_month", "date") => period("nextMonth"),
        ("next_year", "date") => period("nextYear"),
        // Égalité d'un nombre : sa valeur, pas son texte affiché (« 3,5 » contre « 3.5 »).
        ("equals", "number") => text(value).map(|v| {
            let v = v.replace('.', ",");
            json!({ "id": uid(), "mode": "and", "filters": [
                filter("atLeast", Some(v.clone())), filter("atMost", Some(v))
            ] })
        }),
        ("does_not_equal", "number") => text(value).map(|v| {
            let v = v.replace('.', ",");
            json!({ "id": uid(), "mode": "or", "filters": [
                filter("less", Some(v.clone())), filter("greater", Some(v))
            ] })
        }),
        ("equals", _) => text(value).map(|v| filter("equals", Some(v))),
        ("does_not_equal", _) => text(value).map(|v| filter("notEquals", Some(v))),
        ("contains", _) => text(value).map(|v| filter("contains", Some(v))),
        ("does_not_contain", _) => text(value).map(|v| filter("notContains", Some(v))),
        ("greater_than", "number") => text(value).map(|v| filter("greater", Some(v.replace('.', ",")))),
        ("less_than", "number") => text(value).map(|v| filter("less", Some(v.replace('.', ",")))),
        ("greater_than_or_equal_to", "number") => text(value).map(|v| filter("atLeast", Some(v.replace('.', ",")))),
        ("less_than_or_equal_to", "number") => text(value).map(|v| filter("atMost", Some(v.replace('.', ",")))),
        _ => None,
    }
}

/// Format monétaire d'un nombre Notion (`euro`, `dollar`…) → code ISO 4217 de la devise.
fn currency_code(format: &str) -> Option<&'static str> {
    Some(match format {
        "dollar" => "USD",
        "canadian_dollar" => "CAD",
        "singapore_dollar" => "SGD",
        "hong_kong_dollar" => "HKD",
        "new_zealand_dollar" => "NZD",
        "australian_dollar" => "AUD",
        "new_taiwan_dollar" => "TWD",
        "euro" => "EUR",
        "pound" => "GBP",
        "yen" => "JPY",
        "ruble" => "RUB",
        "rupee" => "INR",
        "won" => "KRW",
        "yuan" => "CNY",
        "real" => "BRL",
        "lira" => "TRY",
        "rupiah" => "IDR",
        "franc" => "CHF",
        "krona" => "SEK",
        "norwegian_krone" => "NOK",
        "danish_krone" => "DKK",
        "mexican_peso" => "MXN",
        "chilean_peso" => "CLP",
        "philippine_peso" => "PHP",
        "colombian_peso" => "COP",
        "argentine_peso" => "ARS",
        "uruguayan_peso" => "UYU",
        "peruvian_sol" => "PEN",
        "rand" => "ZAR",
        "zloty" => "PLN",
        "baht" => "THB",
        "forint" => "HUF",
        "koruna" => "CZK",
        "shekel" => "ILS",
        "dirham" => "AED",
        "riyal" => "SAR",
        "ringgit" => "MYR",
        "leu" => "RON",
        "serbian_dinar" => "RSD",
        _ => return None,
    })
}

/// Option d'un statut rangée dans le groupe « Complete » (terminé).
fn is_complete(definition: &Value, option: &Value) -> bool {
    definition["status"]["groups"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|g| {
            g["option_ids"]
                .as_array()
                .is_some_and(|ids| ids.contains(&option["id"]))
        })
        .and_then(|g| g["name"].as_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("complete"))
}

/// Date ISO de Notion (`2026-10-30` ou `2026-10-30T09:30:00.000+02:00`) → `YYYY-MM-DD[THH:mm]`.
fn local_date(value: &str) -> String {
    if value.len() >= 16 && value.as_bytes()[10] == b'T' {
        value[..16].to_owned()
    } else {
        value.get(..10).unwrap_or(value).to_owned()
    }
}

/// Référence à une page importée à partir d'un identifiant Notion ou d'une adresse notion.so.
pub fn notion_id_of(href: &str) -> Option<String> {
    let path = href.split(['?', '#']).next().unwrap_or(href);
    let tail: String = path
        .chars()
        .rev()
        .take_while(|c| c.is_ascii_hexdigit() || *c == '-')
        .collect();
    let hex: String = tail.chars().rev().filter(|c| *c != '-').collect();
    (hex.len() >= 32)
        .then(|| super::page_id(&hex[hex.len() - 32..]))
        .flatten()
}

/// Assets de test et de démonstration : pages connues par identifiant, fichiers déjà prêts.
#[derive(Default)]
pub struct KnownAssets {
    pub pages: BTreeMap<String, PageRef>,
    pub files: BTreeMap<String, b::FileBlock>,
    pub issues: Vec<(IssueCode, String)>,
}

impl Assets for KnownAssets {
    fn page(&mut self, href: &str) -> Option<PageRef> {
        self.pages.get(&notion_id_of(href)?).cloned()
    }
    fn file(&mut self, href: &str, _label: &str) -> Option<b::FileBlock> {
        self.files.get(href).cloned()
    }
    fn issue(&mut self, code: IssueCode, detail: String) {
        self.issues.push((code, detail));
    }
}

#[cfg(test)]
mod tests;
