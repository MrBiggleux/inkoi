//! Encre OneNote (InkML, `includeInkML=true`) → bloc dessin de l'éditeur.
//!
//! Les traits sont en himétriques (centièmes de millimètre) : ramenés en pixels CSS (96 ppp),
//! recadrés sur leur boîte englobante et réduits si la largeur dépasse celle d'un dessin
//! (`DRAWING_WIDTH` de l'interface). La pression (canal `F`) devient la pression du point ;
//! l'épaisseur et la couleur viennent du pinceau (`inkml:brush`), le surligneur de sa
//! transparence ou de sa pointe rectangulaire.
//!
//! Référence : <https://www.w3.org/TR/InkML/> et l'exemple de
//! <https://learn.microsoft.com/graph/onenote-get-content#ink-content>.

use std::collections::HashMap;

use quick_xml::events::Event;
use quick_xml::{Reader, XmlVersion};
use serde_json::{json, Value};

/// Largeur d'un bloc dessin (`DRAWING_WIDTH`, `src/features/ink/drawingSvg.ts`).
pub const DRAWING_WIDTH: f64 = 1000.0;
/// Himétriques → pixels CSS : 96 px pour 2 540 himétriques (un pouce).
const PX_PER_HIMETRIC: f64 = 96.0 / 2540.0;
/// Marge autour des traits, en pixels.
const MARGIN: f64 = 16.0;
/// Couleur « automatique » du dessin (suit le thème) : l'encre noire de OneNote.
const AUTO_COLOR: &str = "currentColor";

#[derive(Debug, Clone)]
struct Brush {
    color: String,
    /// Épaisseur en pixels.
    width: f64,
    highlighter: bool,
}

impl Default for Brush {
    fn default() -> Self {
        Self {
            color: AUTO_COLOR.into(),
            width: 2.0,
            highlighter: false,
        }
    }
}

struct Trace {
    brush: Option<String>,
    points: Vec<(f64, f64, f64)>,
}

/// Bloc dessin des traits d'un document InkML, `None` s'il n'en a aucun.
pub fn drawing(xml: &str) -> Option<Value> {
    let (brushes, traces) = read(xml);
    let traces: Vec<Trace> = traces.into_iter().filter(|t| !t.points.is_empty()).collect();
    if traces.is_empty() {
        return None;
    }
    let (mut min_x, mut min_y, mut max_x, mut max_y) = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
    for (x, y, _) in traces.iter().flat_map(|t| t.points.iter()) {
        min_x = min_x.min(*x);
        min_y = min_y.min(*y);
        max_x = max_x.max(*x);
        max_y = max_y.max(*y);
    }
    let width = (max_x - min_x) * PX_PER_HIMETRIC;
    // Réduit pour tenir dans la largeur du dessin, jamais agrandi.
    let scale = PX_PER_HIMETRIC * ((DRAWING_WIDTH - 2.0 * MARGIN) / width.max(1.0)).min(1.0);
    let round = |v: f64| (v * 10.0).round() / 10.0;
    let strokes: Vec<Value> = traces
        .iter()
        .enumerate()
        .map(|(index, trace)| {
            let brush = trace
                .brush
                .as_deref()
                .and_then(|id| brushes.get(id))
                .cloned()
                .unwrap_or_default();
            let points: Vec<Value> = trace
                .points
                .iter()
                .map(|(x, y, p)| {
                    json!({
                        "x": round(MARGIN + (x - min_x) * scale),
                        "y": round(MARGIN + (y - min_y) * scale),
                        "p": (p * 100.0).round() / 100.0,
                    })
                })
                .collect();
            json!({
                "id": format!("onenote-{index}"),
                "tool": if brush.highlighter { "highlighter" } else { "pen" },
                "color": brush.color,
                "size": round((brush.width * scale / PX_PER_HIMETRIC).clamp(1.0, 40.0)),
                "points": points,
            })
        })
        .collect();
    let height = round(((max_y - min_y) * scale + 2.0 * MARGIN).clamp(120.0, 4000.0));
    Some(json!({ "type": "drawing", "attrs": { "strokes": strokes, "height": height } }))
}

/// Pinceaux (identifiant → pinceau) et traits du document.
fn read(xml: &str) -> (HashMap<String, Brush>, Vec<Trace>) {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);
    let mut brushes: HashMap<String, Brush> = HashMap::new();
    let mut traces = Vec::new();
    // Canaux du format des traits (X, Y, F…) et pression maximale.
    let mut channels: Vec<String> = Vec::new();
    let mut force_max = 32767.0;
    let mut brush: Option<(String, Brush)> = None;
    let mut trace: Option<Option<String>> = None;
    let mut text = String::new();
    // InkML mal formé : ce qui a été lu avant l'erreur reste.
    while let Ok(event) = reader.read_event() {
        match event {
            Event::Start(e) | Event::Empty(e) => {
                let name = local(e.name().as_ref());
                let attrs: HashMap<String, String> = e
                    .attributes()
                    .flatten()
                    .map(|a| {
                        (
                            local(a.key.as_ref()),
                            a.normalized_value(XmlVersion::Implicit1_0)
                                .map(|v| v.into_owned())
                                .unwrap_or_default(),
                        )
                    })
                    .collect();
                match name.as_str() {
                    "channel" => {
                        let channel = attrs.get("name").cloned().unwrap_or_default();
                        if channel == "F" {
                            if let Some(max) = attrs.get("max").and_then(|m| m.parse().ok()) {
                                force_max = max;
                            }
                        }
                        channels.push(channel);
                    }
                    "brush" => brush = Some((attrs.get("id").cloned().unwrap_or_default(), Brush::default())),
                    "brushProperty" => {
                        if let Some((_, current)) = brush.as_mut() {
                            apply_property(current, &attrs);
                        }
                    }
                    "trace" => {
                        trace = Some(attrs.get("brushRef").map(|r| r.trim_start_matches('#').to_owned()));
                        text.clear();
                    }
                    _ => {}
                }
            }
            Event::Text(t) => {
                if trace.is_some() {
                    text.push_str(&t);
                }
            }
            Event::End(e) => match local(e.name().as_ref()).as_str() {
                "brush" => {
                    if let Some((id, value)) = brush.take() {
                        brushes.insert(id, value);
                    }
                }
                "trace" => {
                    if let Some(brush) = trace.take() {
                        traces.push(Trace {
                            brush,
                            points: points(&text, &channels, force_max),
                        });
                    }
                }
                _ => {}
            },
            Event::Eof => break,
            _ => {}
        }
    }
    (brushes, traces)
}

/// Nom sans préfixe d'espace de noms (`inkml:trace` → `trace`, `xml:id` → `id`).
fn local(name: &str) -> String {
    name.rsplit(':').next().unwrap_or_default().to_owned()
}

fn apply_property(brush: &mut Brush, attrs: &HashMap<String, String>) {
    let value = attrs.get("value").map(String::as_str).unwrap_or_default();
    match attrs.get("name").map(String::as_str) {
        Some("color") => {
            let hex = value.trim();
            let valid = hex.len() == 7 && hex.starts_with('#') && hex[1..].chars().all(|c| c.is_ascii_hexdigit());
            // Le noir suit le thème (clair ou sombre), comme l'encre « automatique ».
            brush.color = if !valid || hex.eq_ignore_ascii_case("#000000") {
                AUTO_COLOR.into()
            } else {
                hex.to_ascii_lowercase()
            };
        }
        Some("width") => {
            if let Ok(width) = value.parse::<f64>() {
                let cm = match attrs.get("units").map(String::as_str) {
                    Some("mm") => width / 10.0,
                    Some("in") => width * 2.54,
                    Some("himetric") => width / 1000.0,
                    _ => width,
                };
                brush.width = cm / 2.54 * 96.0;
            }
        }
        Some("transparency") => {
            if value.parse::<f64>().is_ok_and(|t| t > 0.0) {
                brush.highlighter = true;
            }
        }
        Some("tip") if value == "rectangle" => brush.highlighter = true,
        _ => {}
    }
}

/// Points d'un trait (`x y f, x y f, …`) selon l'ordre des canaux ; la pression ramenée à 0..1.
fn points(text: &str, channels: &[String], force_max: f64) -> Vec<(f64, f64, f64)> {
    let index = |name: &str| channels.iter().position(|c| c == name);
    let (x, y, f) = (index("X").unwrap_or(0), index("Y").unwrap_or(1), index("F"));
    text.split(',')
        .filter_map(|point| {
            let values: Vec<f64> = point
                .split_whitespace()
                .map(|v| v.parse::<f64>())
                .collect::<Result<_, _>>()
                // Traits codés en différences (`'`, `"`) : non pris en charge, ignorés.
                .ok()?;
            let pressure = f
                .and_then(|i| values.get(i))
                .map(|p| (p / force_max).clamp(0.05, 1.0))
                .unwrap_or(0.5);
            Some((*values.get(x)?, *values.get(y)?, pressure))
        })
        .collect()
}
