//! Recette lue dans une page web (D7.7) : la plupart des sites de cuisine publient leur recette au
//! format schema.org `Recipe` (JSON-LD, dans une balise `<script type="application/ld+json">`).
//! Elle se lit telle quelle, sans extraire le texte de la page : rien n'est deviné. Une page sans
//! recette structurée est refusée ([`LinkError::NoRecipe`]).
//!
//! Lu : titre, photo, personnes, temps (durées ISO 8601), ingrédients, étapes (texte, `HowToStep`,
//! `HowToSection`), catégorie et description. Ce qui manque est listé (`missing`), pour que
//! l'aperçu le dise.

use std::time::Duration;

use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE};
use reqwest::Url;
use scraper::{Html, Selector};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{decode, public_client, public_url, LinkError, Result};

/// Une page de recette est lue en entier (le JSON-LD est souvent en fin de page), jusqu'à cette taille.
const MAX_PAGE: usize = 4 * 1024 * 1024;
/// Photo de la recette : au-delà, elle n'est pas gardée.
pub const MAX_IMAGE: usize = 12 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(12);

/// Recette lue dans une page.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebRecipe {
    /// Adresse finale de la page, gardée comme source dans la fiche.
    pub url: String,
    pub title: String,
    pub description: Option<String>,
    /// Adresse absolue de la photo.
    pub image: Option<String>,
    /// Personnes (premier nombre de `recipeYield`).
    pub servings: Option<f64>,
    /// `recipeYield` tel qu'écrit (« 4 parts », « 12 biscuits »), quand il n'est pas qu'un nombre.
    pub yield_text: Option<String>,
    pub prep_minutes: Option<u32>,
    pub cook_minutes: Option<u32>,
    pub total_minutes: Option<u32>,
    pub category: Option<String>,
    pub ingredients: Vec<String>,
    pub steps: Vec<String>,
    /// Champs absents ou illisibles : `photo`, `servings`, `times`, `ingredients`, `steps`, `category`.
    pub missing: Vec<String>,
}

/// Recette de la page `html` (adresse `base`, pour les liens relatifs), ou `None`.
pub fn parse_recipe(base: &Url, html: &str) -> Option<WebRecipe> {
    let document = Html::parse_document(html);
    let scripts = Selector::parse("script").expect("sélecteur valide");
    document
        .select(&scripts)
        .filter(|s| {
            s.value()
                .attr("type")
                .is_some_and(|t| t.to_ascii_lowercase().contains("ld+json"))
        })
        .filter_map(|s| parse_json(&s.text().collect::<String>()))
        .find_map(|json| find_recipe(&json).map(|r| read_recipe(base, r)))
}

/// JSON-LD lu avec indulgence : commentaires HTML et point-virgule final tolérés.
fn parse_json(text: &str) -> Option<Value> {
    let trimmed = text
        .trim()
        .trim_start_matches("<!--")
        .trim_end_matches("-->")
        .trim()
        .trim_end_matches(';');
    serde_json::from_str(trimmed).ok()
}

fn is_recipe(node: &Value) -> bool {
    let is = |t: &Value| {
        t.as_str()
            .is_some_and(|t| t == "Recipe" || t.ends_with("/Recipe") || t.ends_with(":Recipe"))
    };
    match &node["@type"] {
        Value::Array(types) => types.iter().any(is),
        t => is(t),
    }
}

/// Premier objet `Recipe` : à la racine, dans un tableau, dans `@graph` ou plus bas.
fn find_recipe(node: &Value) -> Option<&Value> {
    match node {
        Value::Object(map) => {
            if is_recipe(node) {
                return Some(node);
            }
            map.values().find_map(find_recipe)
        }
        Value::Array(items) => items.iter().find_map(find_recipe),
        _ => None,
    }
}

/// Texte lisible : balises retirées, entités courantes décodées, espaces resserrés.
fn clean(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_tag = false;
    for c in text.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(c),
            _ => {}
        }
    }
    let decoded = decode_entities(&out);
    decoded.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn decode_entities(text: &str) -> String {
    if !text.contains('&') {
        return text.to_owned();
    }
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(start) = rest.find('&') {
        out.push_str(&rest[..start]);
        rest = &rest[start..];
        let Some(end) = rest[..rest.len().min(12)].find(';') else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..end];
        let decoded = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            "nbsp" => Some(' '),
            "eacute" => Some('é'),
            "egrave" => Some('è'),
            "agrave" => Some('à'),
            "ccedil" => Some('ç'),
            "deg" => Some('°'),
            "frac12" => Some('½'),
            "frac14" => Some('¼'),
            "frac34" => Some('¾'),
            _ => entity
                .strip_prefix("#x")
                .and_then(|h| u32::from_str_radix(h, 16).ok())
                .or_else(|| entity.strip_prefix('#').and_then(|d| d.parse().ok()))
                .and_then(char::from_u32),
        };
        match decoded {
            Some(c) => {
                out.push(c);
                rest = &rest[end + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Texte d'une valeur : chaîne, nombre, ou premier élément d'un tableau.
fn text_of(value: &Value) -> Option<String> {
    match value {
        Value::String(s) => Some(clean(s)).filter(|s| !s.is_empty()),
        Value::Number(n) => Some(n.to_string()),
        Value::Array(items) => items.iter().find_map(text_of),
        _ => None,
    }
}

/// Liste de textes (chaîne seule ou tableau), vides écartés.
fn texts_of(value: &Value) -> Vec<String> {
    match value {
        Value::Array(items) => items.iter().filter_map(text_of).collect(),
        other => text_of(other).into_iter().collect(),
    }
}

/// Adresse d'une image : chaîne, `ImageObject` (`url`, `contentUrl`) ou tableau ; rendue absolue.
fn image_of(base: &Url, value: &Value) -> Option<String> {
    let raw = match value {
        Value::String(s) => Some(s.trim().to_owned()),
        Value::Array(items) => return items.iter().find_map(|i| image_of(base, i)),
        Value::Object(_) => value["url"]
            .as_str()
            .or_else(|| value["contentUrl"].as_str())
            .map(|s| s.trim().to_owned()),
        _ => None,
    }?;
    let url = base.join(&decode_entities(&raw)).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.to_string())
}

/// Durée ISO 8601 (`PT1H30M`, `P0DT0H20M`, `PT90M`) en minutes ; `None` si illisible ou nulle.
pub fn iso_minutes(text: &str) -> Option<u32> {
    let s = text.trim().to_ascii_uppercase();
    let rest = s.strip_prefix('P')?;
    let mut minutes = 0f64;
    let mut number = String::new();
    let mut in_time = false;
    for c in rest.chars() {
        match c {
            'T' => in_time = true,
            '0'..='9' | '.' | ',' => number.push(if c == ',' { '.' } else { c }),
            unit => {
                let value: f64 = number.parse().ok()?;
                number.clear();
                minutes += match (unit, in_time) {
                    ('D', false) => value * 1440.0,
                    ('W', false) => value * 10080.0,
                    ('H', true) => value * 60.0,
                    ('M', true) => value,
                    ('S', true) => value / 60.0,
                    _ => return None,
                };
            }
        }
    }
    if !number.is_empty() {
        return None;
    }
    let rounded = minutes.round();
    (1.0..100_000.0).contains(&rounded).then_some(rounded as u32)
}

/// Étapes : texte (une par ligne), `HowToStep` (`text` ou `name`), `HowToSection`
/// (`itemListElement`), tableaux imbriqués.
fn steps_of(value: &Value, out: &mut Vec<String>) {
    match value {
        Value::String(s) => {
            // Un seul texte : une étape par ligne ou par paragraphe HTML.
            let split = s
                .replace("</p>", "\n")
                .replace("</li>", "\n")
                .replace("<br>", "\n")
                .replace("<br/>", "\n")
                .replace("<br />", "\n");
            out.extend(split.lines().map(clean).filter(|l| !l.is_empty()));
        }
        Value::Array(items) => items.iter().for_each(|i| steps_of(i, out)),
        Value::Object(map) => {
            if let Some(list) = map.get("itemListElement") {
                steps_of(list, out);
            } else if let Some(text) = map
                .get("text")
                .and_then(text_of)
                .or_else(|| map.get("name").and_then(text_of))
            {
                out.push(text);
            }
        }
        _ => {}
    }
}

fn first_number(text: &str) -> Option<f64> {
    let start = text.find(|c: char| c.is_ascii_digit())?;
    let digits: String = text[start..]
        .chars()
        .take_while(|c| c.is_ascii_digit() || *c == '.' || *c == ',')
        .map(|c| if c == ',' { '.' } else { c })
        .collect();
    digits
        .trim_end_matches('.')
        .parse()
        .ok()
        .filter(|n: &f64| *n > 0.0 && *n < 1000.0)
}

fn read_recipe(base: &Url, node: &Value) -> WebRecipe {
    let yields = texts_of(&node["recipeYield"]);
    let servings = yields.iter().find_map(|y| first_number(y));
    // Le texte n'est gardé que s'il dit plus qu'un nombre (« 12 biscuits »).
    let yield_text = yields.iter().find(|y| y.chars().any(char::is_alphabetic)).cloned();
    let ingredients = {
        let list = texts_of(&node["recipeIngredient"]);
        if list.is_empty() {
            texts_of(&node["ingredients"])
        } else {
            list
        }
    };
    let mut steps = Vec::new();
    steps_of(&node["recipeInstructions"], &mut steps);
    let minutes = |key: &str| node[key].as_str().and_then(iso_minutes);
    let mut recipe = WebRecipe {
        url: base.to_string(),
        title: text_of(&node["name"]).unwrap_or_default(),
        description: text_of(&node["description"]),
        image: image_of(base, &node["image"]),
        servings,
        yield_text,
        prep_minutes: minutes("prepTime"),
        cook_minutes: minutes("cookTime"),
        total_minutes: minutes("totalTime"),
        category: {
            let categories = texts_of(&node["recipeCategory"]);
            (!categories.is_empty()).then(|| categories.join(", "))
        },
        ingredients,
        steps,
        missing: Vec::new(),
    };
    let checks = [
        ("title", recipe.title.is_empty()),
        ("photo", recipe.image.is_none()),
        ("servings", recipe.servings.is_none()),
        (
            "times",
            recipe.prep_minutes.is_none() && recipe.cook_minutes.is_none() && recipe.total_minutes.is_none(),
        ),
        ("ingredients", recipe.ingredients.is_empty()),
        ("steps", recipe.steps.is_empty()),
        ("category", recipe.category.is_none()),
    ];
    recipe.missing = checks
        .into_iter()
        .filter(|(_, missing)| *missing)
        .map(|(name, _)| name.to_owned())
        .collect();
    recipe
}

/// Lit la page à l'adresse donnée (internet public seulement) et en extrait la recette.
pub async fn fetch_recipe(input: &str) -> Result<WebRecipe> {
    let url = public_url(input)?;
    let client = public_client(TIMEOUT)?;
    let mut response = client
        .reqwest()
        .get(url)
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
        .header(ACCEPT_LANGUAGE, "fr,en;q=0.8")
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(LinkError::Status(response.status().as_u16()));
    }
    let final_url = response.url().clone();
    let content_type = header(&response);
    if !content_type.is_empty() && !content_type.contains("html") {
        return Err(LinkError::NoRecipe);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        body.extend_from_slice(&chunk);
        if body.len() >= MAX_PAGE {
            break;
        }
    }
    body.truncate(MAX_PAGE);
    parse_recipe(&final_url, &decode(&body, &content_type)).ok_or(LinkError::NoRecipe)
}

/// Télécharge la photo d'une recette (internet public, image seulement, [`MAX_IMAGE`] au plus) :
/// ses octets et son type.
pub async fn fetch_image(input: &str) -> Result<(Vec<u8>, String)> {
    let url = public_url(input)?;
    let client = public_client(TIMEOUT)?;
    let mut response = client
        .reqwest()
        .get(url)
        .header(ACCEPT, "image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8")
        .send()
        .await?;
    if !response.status().is_success() {
        return Err(LinkError::Status(response.status().as_u16()));
    }
    let content_type = header(&response);
    if !content_type.starts_with("image/") || content_type.contains("svg") {
        return Err(LinkError::NotAnImage);
    }
    if response.content_length().is_some_and(|n| n as usize > MAX_IMAGE) {
        return Err(LinkError::TooLarge);
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_IMAGE {
            return Err(LinkError::TooLarge);
        }
    }
    let mime = content_type.split(';').next().unwrap_or("image/jpeg").trim().to_owned();
    Ok((body, mime))
}

fn header(response: &reqwest::Response) -> String {
    response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase()
}

#[cfg(test)]
mod tests;
