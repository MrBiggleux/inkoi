//! Tableau blanc infini (ADR 0023 §3) : un plan sans pages, rangé par **régions**.
//!
//! Le contenu d'un tableau (`WhiteboardContent`, `docs/formats/whiteboard.md`) est une enveloppe
//! (`background`, champs inconnus) et une liste d'objets (`items`). C'est la forme d'échange :
//! celle de `get_page`, de l'archive, de la corbeille, des versions et de la synchronisation.
//! En base, il est découpé pour qu'enregistrer un tracé ne relise qu'un morceau :
//!
//! - `pages.content` garde l'**enveloppe**, avec dans `items` les cadres et les connecteurs
//!   (peu nombreux, lus à l'ouverture) ;
//! - la table `whiteboard_regions` garde les autres objets, par carré de [`REGION_SIZE`] unités,
//!   avec leur nombre, leurs bornes et les clés d'empilement extrêmes de la région ;
//! - la table `whiteboard_items` dit dans quelle région est un objet, pour le modifier ou le
//!   retirer sans lire les autres régions.
//!
//! **Le cœur range** ([`place`]) : la région d'un objet se calcule sur ses champs enregistrés,
//! sans rien mesurer (ADR 0006 : ce n'est pas de la géométrie d'affichage). **Le cœur tient
//! l'empilement** ([`zkey`]) : l'interface demande une place, il écrit la clé `z`.
//!
//! Ouvrir un tableau lit l'enveloppe et les bornes des régions ([`SqliteStore::get_page_light`],
//! champ `regions`) ; les objets se lisent région par région ([`SqliteStore::whiteboard_regions`])
//! et s'écrivent objet par objet ([`SqliteStore::whiteboard_write`]). Un contenu écrit en entier
//! (`update_page` : version restaurée, import, synchronisation) est rangé de la même façon ; s'il
//! porte `regions`, c'est la page légère, et seule son enveloppe est écrite : les objets des
//! régions restent ceux de la table.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;

use chrono::{DateTime, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::content;
use crate::error::{CoreError, Result};
use crate::links::board_item_pages;
use crate::model::{Page, PageKind};
use crate::store::SqliteStore;
use crate::ywhiteboard::EnvelopeChange;

pub mod zkey;

#[cfg(test)]
pub(crate) mod tests;

/// Côté d'une région, en unités du tableau (un pixel CSS au zoom 100 %).
pub const REGION_SIZE: f64 = 2048.0;

/// Bornes du plan sur chaque axe : au-delà, une écriture de l'interface est refusée.
pub const PLANE_LIMIT: f64 = 1_000_000.0;

/// Champ de la page légère : les régions du tableau, sans leurs objets. Un contenu écrit avec ce
/// champ ne touche pas aux objets des régions.
pub const LIGHT_KEY: &str = "regions";

/// Second champ de la page légère : les objets visés par un bout de connecteur que le tableau n'a
/// plus ([`SqliteStore::lost_ends`]). Calculé à la lecture, jamais enregistré : une page légère
/// écrite le perd avec `regions`.
pub const LOST_ENDS_KEY: &str = "lostEnds";

/// Hauteur d'une ligne de texte, en proportion de la taille de la police : les bornes d'un texte
/// sont approchées à une ligne (sa hauteur réelle se mesure à l'affichage).
const LINE_HEIGHT: f64 = 1.3;

/// Taille de police d'un texte qui n'en dit rien.
const DEFAULT_FONT_SIZE: f64 = 16.0;

/// Étiquette de la sauvegarde qui précède le rangement des tableaux à l'ouverture
/// ([`SqliteStore::settle_inline_whiteboards`]).
pub(crate) const WHITEBOARDS_BACKUP_TAG: &str = "before-whiteboard-regions";

/// Table des régions et index des objets (migration d'ajout seul). `items` vient en dernier :
/// lire le nombre d'objets et les bornes (page légère) ne parcourt pas les objets.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE whiteboard_regions (
        board_id   TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        rx         INTEGER NOT NULL,
        ry         INTEGER NOT NULL,
        item_count INTEGER NOT NULL,
        min_x      REAL,
        min_y      REAL,
        max_x      REAL,
        max_y      REAL,
        z_min      TEXT,
        z_max      TEXT,
        items      TEXT NOT NULL,
        PRIMARY KEY (board_id, rx, ry)
    );
    CREATE TABLE whiteboard_items (
        board_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        item_id  TEXT NOT NULL,
        rx       INTEGER NOT NULL,
        ry       INTEGER NOT NULL,
        PRIMARY KEY (board_id, item_id, rx, ry)
    ) WITHOUT ROWID;
"#;

/// Région d'un tableau : le carré `[rx × 2048, (rx + 1) × 2048[` sur chaque axe.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RegionKey {
    pub rx: i32,
    pub ry: i32,
}

impl RegionKey {
    /// Région qui contient le point, la clé bornée au plan : un objet reçu au-delà des bornes se
    /// range dans la région du bord (seule la clé est bornée, pas la donnée).
    pub fn of(x: f64, y: f64) -> Self {
        let axis = |v: f64| (v.clamp(-PLANE_LIMIT, PLANE_LIMIT) / REGION_SIZE).floor() as i32;
        Self {
            rx: axis(x),
            ry: axis(y),
        }
    }

    /// `<rx>,<ry>` : la fin de l'identifiant de l'état Yjs d'une région (`<tableau>@<rx>,<ry>`).
    pub fn label(self) -> String {
        format!("{},{}", self.rx, self.ry)
    }

    pub fn parse(label: &str) -> Option<Self> {
        let (rx, ry) = label.split_once(',')?;
        let key = Self {
            rx: rx.parse().ok()?,
            ry: ry.parse().ok()?,
        };
        // Forme canonique seulement : `+1,02` n'est pas l'identifiant d'une région.
        (key.label() == label).then_some(key)
    }
}

/// Bornes d'un objet ou d'une région.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Bounds {
    pub min_x: f64,
    pub min_y: f64,
    pub max_x: f64,
    pub max_y: f64,
}

impl Bounds {
    fn around(cx: f64, cy: f64, half_width: f64, half_height: f64) -> Self {
        Self {
            min_x: cx - half_width,
            min_y: cy - half_height,
            max_x: cx + half_width,
            max_y: cy + half_height,
        }
    }

    fn union(self, other: Self) -> Self {
        Self {
            min_x: self.min_x.min(other.min_x),
            min_y: self.min_y.min(other.min_y),
            max_x: self.max_x.max(other.max_x),
            max_y: self.max_y.max(other.max_y),
        }
    }

    fn center(self) -> (f64, f64) {
        ((self.min_x + self.max_x) / 2.0, (self.min_y + self.max_y) / 2.0)
    }

    fn outside_plane(self) -> bool {
        self.min_x < -PLANE_LIMIT || self.min_y < -PLANE_LIMIT || self.max_x > PLANE_LIMIT || self.max_y > PLANE_LIMIT
    }

    /// Des nombres finis sur les quatre côtés : `x` et `width` reçus peuvent l'être chacun sans
    /// que leur somme le soit.
    fn is_finite(&self) -> bool {
        [self.min_x, self.min_y, self.max_x, self.max_y]
            .iter()
            .all(|side| side.is_finite())
    }
}

/// Où se range un objet, et ce qu'il ajoute aux bornes de sa région.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Placed {
    /// `None` : dans l'enveloppe (cadre, connecteur).
    pub region: Option<RegionKey>,
    pub bounds: Option<Bounds>,
}

fn number(item: &Value, key: &str) -> Option<f64> {
    item.get(key).and_then(Value::as_f64).filter(|n| n.is_finite())
}

/// Type d'un objet ; vide s'il n'en dit pas.
pub(crate) fn item_type(item: &Value) -> &str {
    item.get("type").and_then(Value::as_str).unwrap_or_default()
}

pub(crate) fn item_id(item: &Value) -> Option<&str> {
    item.get("id").and_then(Value::as_str).filter(|id| !id.is_empty())
}

/// Clé d'empilement d'un objet, si elle en a la forme.
pub(crate) fn item_z(item: &Value) -> Option<&str> {
    item.get("z").and_then(Value::as_str).filter(|z| zkey::is_valid(z))
}

/// Cadres et connecteurs restent dans l'enveloppe ; ce qui n'est pas un objet JSON aussi, faute
/// de pouvoir le ranger.
pub(crate) fn in_envelope(item: &Value) -> bool {
    !item.is_object() || matches!(item_type(item), "frame" | "connector")
}

/// Un tracé. En Yjs, il vit dans l'état de sa région ; tout autre objet (post-it, forme, texte,
/// image, cadre, connecteur, objet inconnu) vit dans l'état de l'enveloppe, où changer de région
/// n'est qu'un changement de ses champs de position (ADR 0023 §4, amendement du 8 décembre 2026).
pub(crate) fn is_stroke(item: &Value) -> bool {
    item.is_object() && item_type(item) == "stroke"
}

/// Boîte `x`, `y`, `width`, `height` (coin haut gauche).
fn corner_box(item: &Value) -> Option<Bounds> {
    let (x, y) = (number(item, "x")?, number(item, "y")?);
    let (width, height) = (number(item, "width")?, number(item, "height")?);
    Some(Bounds {
        min_x: x,
        min_y: y,
        max_x: x + width,
        max_y: y + height,
    })
}

/// Bornes d'une boîte tournée autour de son centre (`rotate`, en degrés).
fn rotated(bounds: Bounds, item: &Value) -> Bounds {
    let angle = number(item, "rotate").unwrap_or(0.0).to_radians();
    if angle == 0.0 {
        return bounds;
    }
    let (cx, cy) = bounds.center();
    let (half_width, half_height) = ((bounds.max_x - bounds.min_x) / 2.0, (bounds.max_y - bounds.min_y) / 2.0);
    let (sin, cos) = (angle.sin().abs(), angle.cos().abs());
    Bounds::around(
        cx,
        cy,
        half_width * cos + half_height * sin,
        half_width * sin + half_height * cos,
    )
}

/// Boîte des points d'un tracé, épaisseur comprise.
fn stroke_box(item: &Value) -> Option<Bounds> {
    let half = number(item, "size").unwrap_or(0.0).abs() / 2.0;
    let mut bounds: Option<Bounds> = None;
    for point in item.get("points").and_then(Value::as_array)? {
        let (Some(x), Some(y)) = (number(point, "x"), number(point, "y")) else {
            continue;
        };
        let around = Bounds::around(x, y, half, half);
        bounds = Some(bounds.map_or(around, |b| b.union(around)));
    }
    bounds
}

/// Règle de rangement d'un objet (ADR 0023 §3), sur ses seuls champs enregistrés :
///
/// | Objet             | Région de…                                           | Bornes                         |
/// | ----------------- | ---------------------------------------------------- | ------------------------------ |
/// | Tracé             | centre de la boîte de ses points, épaisseur comprise | exactes                        |
/// | Post-it, forme    | centre de sa boîte                                   | exactes, rotation comprise     |
/// | Décoration        | centre de sa boîte                                   | exactes, rotation comprise     |
/// | Image             | son centre (`x`, `y`), hauteur `width × ratio`       | exactes, rotation comprise     |
/// | Texte             | son coin haut gauche                                 | approchées : une ligne de haut |
/// | Cadre, connecteur | aucune : dans l'enveloppe                            | celles du cadre ; aucune       |
/// | Objet inconnu     | centre de sa boîte, sinon la région `(0, 0)`         | sa boîte s'il en a une         |
///
/// Un objet d'un type connu auquel il manque un champ de sa boîte se range comme un objet inconnu.
/// Une boîte dont un côté n'est pas un nombre fini (des champs reçus démesurés) ne compte pas :
/// l'objet se range comme s'il n'en avait pas, et rien d'infini n'entre dans les bornes d'une
/// région.
pub fn place(item: &Value) -> Placed {
    let bounds = item_box(item).filter(Bounds::is_finite);
    if in_envelope(item) {
        return Placed { region: None, bounds };
    }
    let anchor = match (item_type(item), bounds) {
        ("text", Some(b)) => (b.min_x, b.min_y),
        (_, Some(b)) => b.center(),
        (_, None) => (0.0, 0.0),
    };
    Placed {
        region: Some(RegionKey::of(anchor.0, anchor.1)),
        bounds,
    }
}

/// Boîte d'un objet d'après ses champs enregistrés, telle quelle (voir [`place`]).
fn item_box(item: &Value) -> Option<Bounds> {
    if !item.is_object() {
        return None;
    }
    let kind = item_type(item);
    match kind {
        "connector" => None,
        "frame" => corner_box(item),
        "stroke" => stroke_box(item),
        "note" | "shape" | "decoration" => corner_box(item).map(|b| rotated(b, item)),
        "image" => (|| {
            let (x, y, width) = (number(item, "x")?, number(item, "y")?, number(item, "width")?);
            let height = width * number(item, "ratio")?;
            Some(rotated(Bounds::around(x, y, width / 2.0, height / 2.0), item))
        })(),
        "text" => (|| {
            let (x, y) = (number(item, "x")?, number(item, "y")?);
            let width = number(item, "width").unwrap_or(0.0);
            let line = number(item, "fontSize").unwrap_or(DEFAULT_FONT_SIZE) * LINE_HEIGHT;
            Some(Bounds {
                min_x: x,
                min_y: y,
                max_x: x + width,
                max_y: y + line,
            })
        })(),
        _ => corner_box(item),
    }
    // Un type connu à la boîte incomplète : sa boîte d'objet inconnu, s'il en a une.
    .or_else(|| {
        (!matches!(kind, "connector" | "frame"))
            .then(|| corner_box(item))
            .flatten()
    })
}

/// Deux boîtes identiques, côté par côté : une boîte infinie est égale à elle-même, jamais à
/// une autre.
fn same_box(a: Option<Bounds>, b: Option<Bounds>) -> bool {
    let sides = |b: Bounds| [b.min_x, b.min_y, b.max_x, b.max_y];
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => sides(a).iter().zip(sides(b)).all(|(a, b)| a.total_cmp(&b).is_eq()),
        _ => false,
    }
}

/// L'objet est-il resté où il était ? Sa boîte et, pour un connecteur, ses bouts.
fn unmoved(old: &Value, item: &Value) -> bool {
    same_box(item_box(old), item_box(item)) && old.get("from") == item.get("from") && old.get("to") == item.get("to")
}

/// Page légère écrite par l'interface (`regions` présent) : un cadre ou un connecteur posé ou
/// déplacé au-delà des bornes du plan est refusé, comme par [`SqliteStore::whiteboard_write`].
/// `stored` : le contenu en base. Un contenu entier (version restaurée, import) n'est pas
/// contrôlé : ce qu'il porte au-delà des bornes a été reçu, et se garde.
pub(crate) fn check_light_bounds(board: &str, stored: &Value, content: &Value) -> Result<()> {
    if content.get(LIGHT_KEY).is_none() {
        return Ok(());
    }
    let items = |value: &Value| {
        value
            .get("items")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default()
    };
    let before = items(stored);
    for item in items(content).iter().filter(|item| outside_plane(item)) {
        let id = item_id(item).unwrap_or_default();
        let kept = before.iter().any(|old| item_id(old) == Some(id) && unmoved(old, item));
        if !kept {
            return Err(CoreError::WhiteboardOutOfBounds(format!("{board}/{id}")));
        }
    }
    Ok(())
}

/// L'objet dépasse-t-il les bornes du plan ? Un connecteur : par le dernier point connu de ses
/// bouts.
fn outside_plane(item: &Value) -> bool {
    if item_type(item) == "connector" {
        return ["from", "to"].iter().any(|end| {
            let point = item.get(*end).and_then(|e| e.get("point"));
            ["x", "y"].iter().any(|axis| {
                point
                    .and_then(|p| number(p, axis))
                    .is_some_and(|v| v.abs() > PLANE_LIMIT)
            })
        });
    }
    item_box(item).is_some_and(|bounds| !bounds.is_finite() || bounds.outside_plane())
}

/// Objets que vise un connecteur : `from.item` et `to.item`, quand ce sont des textes non vides.
fn connector_ends(item: &Value) -> impl Iterator<Item = &str> {
    let linked = item_type(item) == "connector";
    ["from", "to"].into_iter().filter_map(move |end| {
        linked
            .then(|| item.get(end)?.get("item")?.as_str())
            .flatten()
            .filter(|id| !id.is_empty())
    })
}

/// Ordre canonique des objets d'un conteneur : par clé d'empilement, puis par identifiant. Deux
/// appareils qui tiennent les mêmes objets enregistrent le même texte.
pub(crate) fn sort_items(items: &mut [Value]) {
    let z = |item: &Value| item.get("z").and_then(Value::as_str).unwrap_or_default().to_owned();
    items.sort_by(|a, b| (z(a), item_id(a).unwrap_or_default()).cmp(&(z(b), item_id(b).unwrap_or_default())));
}

/// Identifiant donné au second objet d'un doublon, d'après sa région : deux appareils qui
/// départagent le même doublon lui donnent le même.
fn duplicate_id(id: &str, key: Option<RegionKey>, n: usize) -> String {
    match key {
        Some(key) => format!("{id}~{}~{n}", key.label()),
        None => format!("{id}~{n}"),
    }
}

/// Contenu d'un tableau découpé comme il est rangé.
pub(crate) struct Split {
    /// Champs de l'enveloppe, sans `items` ni `regions`.
    pub fields: Map<String, Value>,
    /// Cadres, connecteurs et ce qui ne se range pas.
    pub envelope: Vec<Value>,
    pub regions: BTreeMap<RegionKey, Vec<Value>>,
    /// Page légère (`regions` présent) : les régions ne sont pas dans ce contenu.
    pub light: bool,
}

impl Split {
    /// Texte de l'enveloppe gardée dans `pages.content`.
    pub fn stored_envelope(&self) -> String {
        let mut fields = self.fields.clone();
        fields.insert("items".into(), Value::Array(self.envelope.clone()));
        Value::Object(fields).to_string()
    }
}

/// Identifiant sous lequel chaque objet de `items` est rangé, dans l'ordre : le sien, ou un
/// identifiant dérivé pour le second d'un doublon (`None` : l'objet n'en a pas).
///
/// Dans un même état Yjs, comme dans une même région de la table, un identifiant ne sert qu'une
/// fois : l'état range les objets par identifiant, et le second d'un doublon y disparaîtrait. Il
/// reçoit un identifiant dérivé, ici comme sur tout autre appareil. Les tracés d'une région
/// partagent l'état de cette région ; tous les autres objets du tableau, celui de l'enveloppe :
/// deux post-its du même identifiant dans deux régions sont un doublon, deux tracés non (une
/// fusion peut en laisser un dans chacune, voir [`SqliteStore::whiteboard_write`]).
pub(crate) fn stored_ids(items: &[Value]) -> Vec<Option<String>> {
    // Par identifiant : combien de fois il est déjà passé, dans quels conteneurs de la table, et
    // s'il est déjà celui d'un objet de l'état de l'enveloppe.
    let mut count: HashMap<&str, usize> = HashMap::new();
    let mut stored: HashSet<(Option<RegionKey>, &str)> = HashSet::new();
    let mut objects: HashSet<&str> = HashSet::new();
    items
        .iter()
        .map(|item| {
            let id = item_id(item)?;
            let region = place(item).region;
            let n = count.entry(id).or_insert(0);
            *n += 1;
            let twice = !stored.insert((region, id)) | (!is_stroke(item) && !objects.insert(id));
            Some(if twice {
                duplicate_id(id, region, *n)
            } else {
                id.to_owned()
            })
        })
        .collect()
}

/// Découpe un contenu de tableau comme il est rangé, chaque objet sous l'identifiant que lui
/// donne [`stored_ids`].
pub(crate) fn split(content: &Value) -> Option<Split> {
    let object = content.as_object()?;
    let mut fields = object.clone();
    let light = fields.remove(LIGHT_KEY).is_some();
    if light {
        // Calculé à la lecture de la page légère : ce n'est pas un champ du tableau.
        fields.remove(LOST_ENDS_KEY);
    }
    let items = match fields.remove("items") {
        Some(Value::Array(items)) => items,
        _ => Vec::new(),
    };
    let ids = stored_ids(&items);
    let mut envelope = Vec::new();
    let mut regions: BTreeMap<RegionKey, Vec<Value>> = BTreeMap::new();
    for (mut item, id) in items.into_iter().zip(ids) {
        if let Some(id) = id.filter(|id| item_id(&item) != Some(id)) {
            item["id"] = Value::String(id);
        }
        match place(&item).region {
            None => envelope.push(item),
            Some(key) => regions.entry(key).or_default().push(item),
        }
    }
    sort_items(&mut envelope);
    regions.values_mut().for_each(|items| sort_items(items));
    Some(Split {
        fields,
        envelope,
        regions,
        light,
    })
}

/// Enveloppe sous laquelle se lit un tableau créé et jamais écrit ici dont une région a reçu des
/// objets : celle que sa première écriture poserait ([`SqliteStore::whiteboard_write`]).
fn unwritten_envelope(schema: u16) -> Value {
    serde_json::json!({ "schema": schema, "items": [] })
}

/// Le contenu (tel qu'il est en base) garde-t-il des objets qui se rangent dans une région ?
/// C'est l'état d'un tableau reçu par une version d'Inkoi qui ne connaissait pas ce type.
fn holds_inline_items(content: &Value) -> bool {
    content
        .get("items")
        .and_then(Value::as_array)
        .is_some_and(|items| items.iter().any(|item| !in_envelope(item)))
}

/// Page légère (`regions` présent) : elle n'écrit que l'enveloppe. Un objet qui se range dans une
/// région y serait perdu sans bruit : il est refusé, il s'écrit par [`SqliteStore::whiteboard_write`].
pub(crate) fn validate_light(content: &Value) -> std::result::Result<(), content::ContentShapeError> {
    if content.get(LIGHT_KEY).is_some() && holds_inline_items(content) {
        return Err(content::ContentShapeError(
            "page légère d'un tableau : seuls les cadres et les connecteurs s'écrivent avec l'enveloppe".into(),
        ));
    }
    Ok(())
}

/// Contenu à garder dans `pages.content` pour un tableau : son enveloppe.
pub(crate) fn content_to_store(kind: &PageKind, schema: u16, content: &Value) -> Option<String> {
    if *kind != PageKind::Whiteboard || !content::is_writable(kind, schema) {
        return None;
    }
    Some(split(content)?.stored_envelope())
}

/// Résumé d'une région, sans ses objets (page légère).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardRegionSummary {
    pub rx: i32,
    pub ry: i32,
    /// Nombre d'objets ; 0 : la région vient d'être vidée.
    pub count: u32,
    /// Bornes de ce qu'elle contient ; absentes si aucun de ses objets n'a de boîte.
    pub bounds: Option<Bounds>,
}

/// Une région et ses objets.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardRegion {
    pub rx: i32,
    pub ry: i32,
    #[cfg_attr(test, ts(type = "unknown[]"))]
    pub items: Vec<Value>,
}

/// Place demandée dans l'empilement.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub enum WhiteboardPlaceAt {
    /// Tout devant.
    Front,
    /// Tout derrière.
    Back,
    /// Juste au-dessus de l'objet `item`.
    Above,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardPlace {
    /// L'objet à placer : un de ceux de `items`, ou un objet déjà dans le tableau.
    pub id: String,
    pub at: WhiteboardPlaceAt,
    /// Pour `above` : l'objet de référence.
    #[serde(default)]
    pub item: Option<String>,
}

/// Une écriture de l'interface : objets ajoutés ou changés (entiers), identifiants retirés,
/// places demandées dans l'empilement. Un objet nouveau sans place demandée va tout devant.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardWrite {
    #[serde(default)]
    #[cfg_attr(test, ts(type = "unknown[]"))]
    pub items: Vec<Value>,
    #[serde(default)]
    pub removed: Vec<String>,
    #[serde(default)]
    pub places: Vec<WhiteboardPlace>,
    /// Fond du tableau (`none`, `dots`, `grid`, `lines`) ; absent : inchangé.
    #[serde(default)]
    pub background: Option<String>,
}

/// Ce que le cœur a fait d'un objet écrit.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardItemWritten {
    pub id: String,
    /// Clé d'empilement écrite.
    pub z: String,
    /// Région où il est rangé ; absente : dans l'enveloppe (cadre, connecteur).
    pub region: Option<RegionKey>,
}

/// Objet visé par un bout de connecteur, et s'il est dans le tableau une fois l'écriture faite.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardEnd {
    pub item: String,
    /// Faux : le bout a disparu (ADR 0023 §3), le connecteur va jusqu'à son dernier point connu.
    pub present: bool,
}

/// Objet d'un doublon (même identifiant dans deux régions après une fusion) qui a reçu un nouvel
/// identifiant.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardRenamed {
    pub from: String,
    pub to: String,
    pub region: RegionKey,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WhiteboardWritten {
    pub items: Vec<WhiteboardItemWritten>,
    /// Régions réécrites, avec leur nombre d'objets et leurs bornes d'après l'écriture.
    pub regions: Vec<WhiteboardRegionSummary>,
    pub renamed: Vec<WhiteboardRenamed>,
    /// Bouts de connecteur que cette écriture a pu faire disparaître ou revenir : les objets
    /// qu'elle écrit ou retire et qu'un connecteur vise, et ceux que visent les connecteurs
    /// qu'elle écrit. Les autres bouts du tableau n'ont pas changé d'état.
    #[serde(default)]
    pub ends: Vec<WhiteboardEnd>,
    #[cfg_attr(test, ts(type = "string"))]
    pub updated_at: DateTime<Utc>,
}

/// Régions d'un tableau telles qu'elles sont en base (corbeille).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RawRegion {
    pub rx: i32,
    pub ry: i32,
    pub items: String,
}

/// Ce qu'une région résume de ses objets.
struct Stats {
    count: u32,
    bounds: Option<Bounds>,
    z_min: Option<String>,
    z_max: Option<String>,
}

fn stats(items: &[Value]) -> Stats {
    let mut out = Stats {
        count: items.len() as u32,
        bounds: None,
        z_min: None,
        z_max: None,
    };
    for item in items {
        if let Some(bounds) = place(item).bounds {
            out.bounds = Some(out.bounds.map_or(bounds, |b| b.union(bounds)));
        }
        if let Some(z) = item_z(item) {
            if out.z_min.as_deref().is_none_or(|min| z < min) {
                out.z_min = Some(z.to_owned());
            }
            if out.z_max.as_deref().is_none_or(|max| z > max) {
                out.z_max = Some(z.to_owned());
            }
        }
    }
    out
}

fn ids_of(items: &[Value]) -> HashSet<&str> {
    items.iter().filter_map(item_id).collect()
}

/// Régions touchées par une écriture, comme `update_page` les rend : `<rx>,<ry>`, et le texte
/// vide pour l'enveloppe.
pub(crate) fn touched_regions(touched: &HashSet<String>) -> impl Iterator<Item = RegionKey> + '_ {
    touched.iter().filter_map(|label| RegionKey::parse(label))
}

fn invalid(page: &str, reason: impl Into<String>) -> CoreError {
    CoreError::InvalidContent {
        page: page.to_owned(),
        reason: reason.into(),
    }
}

/// Une région en cours d'écriture.
struct Draft {
    items: Vec<Value>,
    /// Identifiants rangés avant l'écriture.
    before: HashSet<String>,
    /// Le JSON rangé avant l'écriture (`None` : la région n'existait pas), pour reconnaître une
    /// écriture qui ne change rien.
    stored: Option<String>,
    dirty: bool,
    /// Un tracé y a été retiré, écrit ou replacé : l'état Yjs de la région est à compléter.
    strokes: bool,
}

/// Tableau en cours d'écriture ([`SqliteStore::whiteboard_write`]) : l'enveloppe, et les seules
/// régions que l'écriture touche.
struct Drafts<'a> {
    store: &'a SqliteStore,
    board: &'a str,
    envelope: Vec<Value>,
    envelope_dirty: bool,
    regions: BTreeMap<RegionKey, Draft>,
    /// Régions relues en base.
    read: usize,
    /// Tableau sans aucun objet que l'on remplit d'un coup ([`SqliteStore::whiteboard_fill`]) :
    /// aucun identifiant n'a de porteur à chercher, ni en base ni dans ce qui vient d'être rangé
    /// (un identifiant n'est écrit qu'une fois par écriture). Sans cela, chaque objet relit tous
    /// ceux déjà rangés : 6 s pour 9 500 objets, au lieu d'un temps qui suit leur nombre.
    blank: bool,
}

impl Drafts<'_> {
    fn region(&mut self, key: RegionKey) -> Result<&mut Draft> {
        if !self.regions.contains_key(&key) {
            let stored = self.store.region_text(self.board, key)?;
            let items: Vec<Value> = match &stored {
                Some(text) => serde_json::from_str(text)?,
                None => Vec::new(),
            };
            self.read += 1;
            let before = ids_of(&items).into_iter().map(str::to_owned).collect();
            self.regions.insert(
                key,
                Draft {
                    items,
                    before,
                    stored,
                    dirty: false,
                    strokes: false,
                },
            );
        }
        Ok(self.regions.get_mut(&key).expect("région chargée"))
    }

    /// Conteneurs qui tiennent l'objet `id` : l'enveloppe (`None`) et les régions, dans l'ordre.
    fn holders(&mut self, id: &str) -> Result<Vec<Option<RegionKey>>> {
        if self.blank {
            return Ok(Vec::new());
        }
        let mut holders: Vec<Option<RegionKey>> = Vec::new();
        if self.envelope.iter().any(|item| item_id(item) == Some(id)) {
            holders.push(None);
        }
        let mut keys: Vec<RegionKey> = self.store.item_regions(self.board, id)?;
        // Les régions déjà chargées font foi : l'écriture en cours a pu y ajouter l'objet ou l'en
        // retirer.
        keys.retain(|key| !self.regions.contains_key(key));
        for (key, draft) in &self.regions {
            if draft.items.iter().any(|item| item_id(item) == Some(id)) {
                keys.push(*key);
            }
        }
        keys.sort();
        holders.extend(keys.into_iter().map(Some));
        Ok(holders)
    }

    fn items_mut(&mut self, holder: Option<RegionKey>) -> Result<&mut Vec<Value>> {
        match holder {
            None => {
                self.envelope_dirty = true;
                Ok(&mut self.envelope)
            }
            Some(key) => {
                let draft = self.region(key)?;
                draft.dirty = true;
                Ok(&mut draft.items)
            }
        }
    }

    fn find(&mut self, holder: Option<RegionKey>, id: &str) -> Result<Option<Value>> {
        let items = match holder {
            None => &self.envelope,
            Some(key) => &self.region(key)?.items,
        };
        Ok(items.iter().find(|item| item_id(item) == Some(id)).cloned())
    }

    fn take(&mut self, holder: Option<RegionKey>, id: &str) -> Result<Option<Value>> {
        let items = self.items_mut(holder)?;
        let index = items.iter().position(|item| item_id(item) == Some(id));
        let taken = index.map(|i| items.remove(i));
        self.note_stroke(holder, taken.as_ref())?;
        Ok(taken)
    }

    /// Note qu'un tracé de cette région change (retiré, écrit, replacé, renommé).
    fn note_stroke(&mut self, holder: Option<RegionKey>, item: Option<&Value>) -> Result<()> {
        if let (Some(key), true) = (holder, item.is_some_and(is_stroke)) {
            self.region(key)?.strokes = true;
        }
        Ok(())
    }
}

impl SqliteStore {
    fn is_stored_whiteboard(page: &Page) -> bool {
        page.kind == PageKind::Whiteboard && content::is_writable(&page.kind, page.schema)
    }

    /// Le contenu en base est-il une enveloppe dont les objets sont dans les régions ? Vrai
    /// aussi pour `null` (tableau créé, pas encore écrit ici) ; faux pour un tableau resté
    /// entier dans son JSON.
    fn has_region_envelope(content: &Value) -> bool {
        content.is_null() || (content.is_object() && !holds_inline_items(content))
    }

    /// Objets d'une région tels qu'ils sont rangés (JSON), `None` si elle n'existe pas.
    fn region_text(&self, board: &str, key: RegionKey) -> Result<Option<String>> {
        Ok(self
            .conn
            .prepare_cached("SELECT items FROM whiteboard_regions WHERE board_id = ?1 AND rx = ?2 AND ry = ?3")?
            .query_row(params![board, key.rx, key.ry], |r| r.get(0))
            .optional()?)
    }

    /// Objets d'une région, `None` si elle n'existe pas.
    pub(crate) fn region_items(&self, board: &str, key: RegionKey) -> Result<Option<Vec<Value>>> {
        Ok(match self.region_text(board, key)? {
            Some(text) => Some(serde_json::from_str(&text)?),
            None => None,
        })
    }

    /// Régions qui tiennent l'objet `id` (plusieurs : un doublon né d'une fusion).
    /// Le tableau a-t-il au moins un objet rangé dans une région ?
    fn whiteboard_has_items(&self, board: &str) -> Result<bool> {
        Ok(self
            .conn
            .prepare_cached("SELECT 1 FROM whiteboard_items WHERE board_id = ?1 LIMIT 1")?
            .query_row([board], |_| Ok(()))
            .optional()?
            .is_some())
    }

    fn item_regions(&self, board: &str, id: &str) -> Result<Vec<RegionKey>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT rx, ry FROM whiteboard_items WHERE board_id = ?1 AND item_id = ?2 ORDER BY rx, ry",
        )?;
        let rows = stmt.query_map(params![board, id], |r| {
            Ok(RegionKey {
                rx: r.get(0)?,
                ry: r.get(1)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Écrit une région (objets déjà dans l'ordre canonique) et tient l'index de ses objets ;
    /// vide, elle est retirée. Renvoie son résumé.
    fn write_region(
        &self,
        board: &str,
        key: RegionKey,
        items: &[Value],
        before: &HashSet<String>,
    ) -> Result<WhiteboardRegionSummary> {
        self.write_region_text(board, key, items, before, serde_json::to_string(items)?)
    }

    /// [`Self::write_region`] quand le JSON des objets est déjà fait.
    fn write_region_text(
        &self,
        board: &str,
        key: RegionKey,
        items: &[Value],
        before: &HashSet<String>,
        text: String,
    ) -> Result<WhiteboardRegionSummary> {
        let now = ids_of(items);
        let mut unindex = self.conn.prepare_cached(
            "DELETE FROM whiteboard_items WHERE board_id = ?1 AND item_id = ?2 AND rx = ?3 AND ry = ?4",
        )?;
        for id in before.iter().filter(|id| !now.contains(id.as_str())) {
            unindex.execute(params![board, id, key.rx, key.ry])?;
        }
        let mut index = self.conn.prepare_cached(
            "INSERT OR IGNORE INTO whiteboard_items (board_id, item_id, rx, ry) VALUES (?1, ?2, ?3, ?4)",
        )?;
        for id in now.iter().filter(|id| !before.contains(**id)) {
            index.execute(params![board, id, key.rx, key.ry])?;
        }
        if items.is_empty() {
            self.conn
                .prepare_cached("DELETE FROM whiteboard_regions WHERE board_id = ?1 AND rx = ?2 AND ry = ?3")?
                .execute(params![board, key.rx, key.ry])?;
            return Ok(WhiteboardRegionSummary {
                rx: key.rx,
                ry: key.ry,
                count: 0,
                bounds: None,
            });
        }
        let stats = stats(items);
        let b = stats.bounds;
        self.conn
            .prepare_cached(
                "INSERT INTO whiteboard_regions
                     (board_id, rx, ry, item_count, min_x, min_y, max_x, max_y, z_min, z_max, items)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
                 ON CONFLICT(board_id, rx, ry) DO UPDATE SET
                     item_count = excluded.item_count, min_x = excluded.min_x, min_y = excluded.min_y,
                     max_x = excluded.max_x, max_y = excluded.max_y, z_min = excluded.z_min,
                     z_max = excluded.z_max, items = excluded.items",
            )?
            .execute(params![
                board,
                key.rx,
                key.ry,
                stats.count,
                b.map(|b| b.min_x),
                b.map(|b| b.min_y),
                b.map(|b| b.max_x),
                b.map(|b| b.max_y),
                stats.z_min,
                stats.z_max,
                text,
            ])?;
        Ok(WhiteboardRegionSummary {
            rx: key.rx,
            ry: key.ry,
            count: stats.count,
            bounds: stats.bounds,
        })
    }

    /// Résumés des régions d'un tableau, sans lire leurs objets.
    pub(crate) fn whiteboard_region_summaries(&self, board: &str) -> Result<Vec<WhiteboardRegionSummary>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT rx, ry, item_count, min_x, min_y, max_x, max_y FROM whiteboard_regions
             WHERE board_id = ?1 ORDER BY rx, ry",
        )?;
        let rows = stmt.query_map([board], |r| {
            let corner = |i: usize| r.get::<_, Option<f64>>(i);
            let bounds = match (corner(3)?, corner(4)?, corner(5)?, corner(6)?) {
                (Some(min_x), Some(min_y), Some(max_x), Some(max_y)) => Some(Bounds {
                    min_x,
                    min_y,
                    max_x,
                    max_y,
                }),
                _ => None,
            };
            Ok(WhiteboardRegionSummary {
                rx: r.get(0)?,
                ry: r.get(1)?,
                count: r.get(2)?,
                bounds,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Régions d'un tableau telles qu'elles sont rangées, dans l'ordre (corbeille, assemblage,
    /// versions).
    pub(crate) fn stored_whiteboard_regions(&self, board: &str) -> Result<Vec<RawRegion>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT rx, ry, items FROM whiteboard_regions WHERE board_id = ?1 ORDER BY rx, ry")?;
        let rows = stmt.query_map([board], |r| {
            Ok(RawRegion {
                rx: r.get(0)?,
                ry: r.get(1)?,
                items: r.get(2)?,
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Remet les objets des régions dans le contenu d'un tableau lu : la forme d'échange. Un
    /// tableau resté entier dans son JSON (reçu par une version d'avant, pas encore rangé) est
    /// rendu tel quel : son JSON fait foi.
    ///
    /// Un tableau créé et jamais écrit ici (contenu `null`) peut avoir des régions : tenu en Yjs
    /// dès sa création (#653), il reçoit le journal d'un autre appareil avant d'avoir une
    /// enveloppe. Ses objets se lisent quand même, sous l'enveloppe que sa première écriture
    /// poserait.
    pub(crate) fn assemble_whiteboard(&self, page: &mut Page) -> Result<()> {
        if !Self::is_stored_whiteboard(page) || !Self::has_region_envelope(&page.content) {
            return Ok(());
        }
        let regions = self.stored_whiteboard_regions(&page.id)?;
        if regions.is_empty() {
            return Ok(());
        }
        if page.content.is_null() {
            page.content = unwritten_envelope(page.schema);
        }
        let mut items = match page.content.get_mut("items").map(Value::take) {
            Some(Value::Array(items)) => items,
            _ => Vec::new(),
        };
        for region in regions {
            items.extend(serde_json::from_str::<Vec<Value>>(&region.items)?);
        }
        page.content["items"] = Value::Array(items);
        Ok(())
    }

    /// Tableau tel que l'interface l'ouvre : son enveloppe, et dans `regions` le résumé de chaque
    /// région. `None` pour une autre page, ou pour un tableau resté entier dans son JSON (rendu
    /// avec tous ses objets, sans `regions` : les lire à la demande ne trouverait rien).
    ///
    /// Un tableau créé et jamais écrit ici (contenu `null`) qui a reçu des régions par un journal
    /// est rendu sous l'enveloppe que sa première écriture poserait ; sans région, il reste
    /// `null`.
    pub(crate) fn light_whiteboard(&self, page: &mut Page) -> Result<bool> {
        if !Self::is_stored_whiteboard(page) || !Self::has_region_envelope(&page.content) {
            return Ok(false);
        }
        let summaries = self.whiteboard_region_summaries(&page.id)?;
        if page.content.is_null() {
            if summaries.is_empty() {
                return Ok(false);
            }
            page.content = unwritten_envelope(page.schema);
        }
        let lost = match page.content.get("items").and_then(Value::as_array) {
            Some(envelope) => self.lost_ends(&page.id, envelope)?,
            None => Vec::new(),
        };
        page.content[LIGHT_KEY] = serde_json::to_value(summaries)?;
        page.content[LOST_ENDS_KEY] = serde_json::to_value(lost)?;
        Ok(true)
    }

    /// L'objet `id` est-il rangé dans une région du tableau ? Une recherche dans l'index des
    /// objets, sans lire aucune région.
    fn item_is_stored(&self, board: &str, id: &str) -> Result<bool> {
        Ok(self
            .conn
            .prepare_cached("SELECT 1 FROM whiteboard_items WHERE board_id = ?1 AND item_id = ?2 LIMIT 1")?
            .query_row(params![board, id], |_| Ok(()))
            .optional()?
            .is_some())
    }

    /// Objets visés par un bout de connecteur et absents du tableau, triés : le bout a **disparu**
    /// (ADR 0023 §3). La vue ne peut pas le savoir seule : elle ne lit que les régions de l'écran,
    /// et un objet qu'elle n'a pas lu peut aussi bien être plus loin.
    ///
    /// `envelope` : les objets de l'enveloppe, connecteurs compris (ils y sont tous). Chaque bout
    /// coûte une recherche dans l'enveloppe en mémoire, puis une dans l'index des objets : rien
    /// n'est lu des régions, et le nombre de recherches suit celui des connecteurs, pas la taille
    /// du tableau. Ce n'est pas enregistré : un objet qui revient (« Annuler », journal d'un autre
    /// appareil) sort de la liste à la lecture suivante.
    pub(crate) fn lost_ends(&self, board: &str, envelope: &[Value]) -> Result<Vec<String>> {
        let here = ids_of(envelope);
        let mut lost = Vec::new();
        let mut asked = HashSet::new();
        for id in envelope.iter().flat_map(connector_ends) {
            if !asked.insert(id) || here.contains(id) {
                continue;
            }
            if !self.item_is_stored(board, id)? {
                lost.push(id.to_owned());
            }
        }
        lost.sort();
        Ok(lost)
    }

    /// Objets des régions demandées (celles de l'écran et leur couronne). Une région sans objet
    /// est omise.
    pub fn whiteboard_regions(&self, board: &str, keys: &[RegionKey]) -> Result<Vec<WhiteboardRegion>> {
        let mut found = Vec::new();
        let mut asked = HashSet::new();
        for key in keys {
            if !asked.insert(*key) {
                continue;
            }
            if let Some(items) = self.region_items(board, *key)? {
                found.push(WhiteboardRegion {
                    rx: key.rx,
                    ry: key.ry,
                    items,
                });
            }
        }
        Ok(found)
    }

    /// Range les objets d'un tableau écrit en entier. Une page légère (`regions` présent) ne
    /// touche à aucune région. Sans effet pour un autre type.
    ///
    /// Renvoie les régions réécrites (`<rx>,<ry>`), pour que seuls leurs états Yjs soient
    /// complétés ; `None` pour une page qui n'est pas un tableau rangé.
    pub(crate) fn store_whiteboard(
        &self,
        board: &str,
        kind: &PageKind,
        schema: u16,
        content: &Value,
    ) -> Result<Option<HashSet<String>>> {
        if *kind != PageKind::Whiteboard || !content::is_writable(kind, schema) {
            return Ok(None);
        }
        let mut touched = HashSet::new();
        let Some(split) = split(content) else {
            // Contenu vide (`null`) : plus aucun objet.
            for region in self.stored_whiteboard_regions(board)? {
                let key = RegionKey {
                    rx: region.rx,
                    ry: region.ry,
                };
                let before = self.region_ids(&region.items)?;
                self.write_region(board, key, &[], &before)?;
                touched.insert(key.label());
            }
            return Ok(Some(touched));
        };
        if split.light {
            return Ok(Some(touched));
        }
        let mut stored: HashMap<RegionKey, String> = self
            .stored_whiteboard_regions(board)?
            .into_iter()
            .map(|r| (RegionKey { rx: r.rx, ry: r.ry }, r.items))
            .collect();
        for (key, items) in &split.regions {
            let previous = stored.remove(key);
            if previous.as_deref() == Some(serde_json::to_string(items)?.as_str()) {
                continue;
            }
            let before = match &previous {
                Some(text) => self.region_ids(text)?,
                None => HashSet::new(),
            };
            self.write_region(board, *key, items, &before)?;
            touched.insert(key.label());
        }
        // Régions que le contenu écrit n'a plus.
        for (key, text) in stored {
            let before = self.region_ids(&text)?;
            self.write_region(board, key, &[], &before)?;
            touched.insert(key.label());
        }
        Ok(Some(touched))
    }

    fn region_ids(&self, items: &str) -> Result<HashSet<String>> {
        let items: Vec<Value> = serde_json::from_str(items)?;
        Ok(ids_of(&items).into_iter().map(str::to_owned).collect())
    }

    /// Remet les régions d'un tableau telles qu'elles étaient (retour de la corbeille), index
    /// compris.
    pub(crate) fn restore_whiteboard_regions(&self, board: &str, regions: &[RawRegion]) -> Result<()> {
        for region in regions {
            let mut items: Vec<Value> = serde_json::from_str(&region.items)?;
            sort_items(&mut items);
            let key = RegionKey {
                rx: region.rx,
                ry: region.ry,
            };
            self.write_region(board, key, &items, &HashSet::new())?;
        }
        Ok(())
    }

    /// Remplace les objets d'une région, que l'appelant vient de lire (`previous`), par ceux que
    /// donnent ses états Yjs (fusion reçue d'un autre appareil) ; vrai si elle a changé. Le texte
    /// cherché de ses objets suit, et la date de la page.
    pub(crate) fn rewrite_whiteboard_region(
        &self,
        board: &str,
        key: RegionKey,
        previous: &[Value],
        items: Vec<Value>,
    ) -> Result<bool> {
        if previous == items {
            return Ok(false);
        }
        let before: HashSet<String> = ids_of(previous).into_iter().map(str::to_owned).collect();
        self.write_region(board, key, &items, &before)?;
        let old: HashMap<&str, &Value> = previous.iter().filter_map(|i| Some((item_id(i)?, i))).collect();
        let now = ids_of(&items);
        let changed: Vec<Value> = items
            .iter()
            .filter(|item| item_id(item).is_some_and(|id| old.get(id) != Some(item)))
            .cloned()
            .collect();
        let mut gone = Vec::new();
        for id in before.iter().filter(|id| !now.contains(id.as_str())) {
            // Parti dans une autre région (déplacé ailleurs) : son texte reste cherché.
            if self.item_regions(board, id)?.is_empty() {
                gone.push(id.clone());
            }
        }
        self.index_search_items(board, &changed, &gone)?;
        // Pages que cette région ne cite plus (#703).
        let mut cited: HashSet<&str> = previous.iter().flat_map(board_item_pages).collect();
        for page in items.iter().flat_map(board_item_pages) {
            cited.remove(page);
        }
        self.index_board_links(board, &changed, cited.into_iter().map(str::to_owned))?;
        self.conn
            .prepare_cached("UPDATE pages SET updated_at = ?2 WHERE id = ?1")?
            .execute(params![board, Utc::now().to_rfc3339()])?;
        Ok(true)
    }

    // -----------------------------------------------------------------------------------------
    // Tableaux restés entiers dans leur JSON

    /// Range les objets des tableaux qui les gardent dans leur JSON. C'est l'état d'un tableau
    /// reçu par une version d'Inkoi qui ne connaissait pas ce type (ADR 0023 §4, essai sur le
    /// code d'avant) : elle l'a gardé entier, en lecture seule. Une fois Inkoi à jour, l'interface
    /// lit les objets dans la table des régions, qui n'en a aucun.
    ///
    /// À l'ouverture de la base, avec les précautions du rangement des carnets
    /// ([`SqliteStore::settle_inline_notebooks`]) : essai à blanc, sauvegarde, puis rangement en
    /// une transaction ; sans sauvegarde réussie rien n'est rangé. Le JSON de la page fait foi.
    /// Ce qu'on lit du tableau ne change pas, ni sa date : rien n'est à synchroniser.
    pub(crate) fn settle_inline_whiteboards(
        &self,
        inline: &[String],
        backup: crate::db_rows::RowsBackup<'_>,
    ) -> Result<Option<PathBuf>> {
        if inline.is_empty() {
            return Ok(None);
        }
        {
            let dry = self.conn.unchecked_transaction()?;
            let tried = self.store_inline_whiteboards(inline);
            dry.rollback()?;
            tried?;
        }
        let saved = match backup {
            crate::db_rows::RowsBackup::Into(dir) => Some(self.backup(dir, WHITEBOARDS_BACKUP_TAG)?),
            crate::db_rows::RowsBackup::NotNeeded => None,
        };
        self.transaction(|s| s.store_inline_whiteboards(inline))?;
        Ok(saved)
    }

    /// Range les objets de ces tableaux. À appeler dans une transaction.
    pub(crate) fn store_inline_whiteboards(&self, boards: &[String]) -> Result<()> {
        for id in boards {
            let (kind, schema) = self.kind_and_schema(id)?;
            if kind != PageKind::Whiteboard || !content::is_writable(&kind, schema) {
                continue;
            }
            let raw: String = self
                .conn
                .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
            let content: Value = serde_json::from_str(&raw)?;
            // Rien à ranger : surtout ne pas vider la table.
            if !holds_inline_items(&content) {
                continue;
            }
            let Some(split) = split(&content) else {
                continue;
            };
            // Le JSON fait foi : les régions d'avant partent.
            self.conn
                .execute("DELETE FROM whiteboard_items WHERE board_id = ?1", [id])?;
            self.conn
                .execute("DELETE FROM whiteboard_regions WHERE board_id = ?1", [id])?;
            for (key, items) in &split.regions {
                self.write_region(id, *key, items, &HashSet::new())?;
            }
            self.conn.execute(
                "UPDATE pages SET content = ?2 WHERE id = ?1",
                params![id, split.stored_envelope()],
            )?;
            // La version d'avant n'indexait pas ce type : son texte devient cherchable.
            self.index_search(id, &kind, &content)?;
            self.index_links(id, &kind, &content)?;
        }
        Ok(())
    }

    /// Range les objets du tableau s'ils sont restés dans son JSON, avant une écriture demandée.
    /// À appeler dans la transaction de l'écriture ; sans effet pour toute autre page.
    pub(crate) fn settle_inline_whiteboard(&self, page: &Page) -> Result<()> {
        if Self::is_stored_whiteboard(page) && holds_inline_items(&page.content) {
            self.store_inline_whiteboards(std::slice::from_ref(&page.id))?;
        }
        Ok(())
    }

    /// [`Self::settle_inline_whiteboard`] pour la page `id` telle qu'elle est en base (retour
    /// d'une corbeille d'avant). Un contenu illisible reste tel quel.
    pub(crate) fn settle_inline_whiteboard_at(&self, id: &str) -> Result<()> {
        let (kind, schema) = self.kind_and_schema(id)?;
        if kind != PageKind::Whiteboard || !content::is_writable(&kind, schema) {
            return Ok(());
        }
        let raw: String = self
            .conn
            .query_row("SELECT content FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
        if serde_json::from_str::<Value>(&raw).is_ok_and(|content| holds_inline_items(&content)) {
            self.store_inline_whiteboards(&[id.to_owned()])?;
        }
        Ok(())
    }

    // -----------------------------------------------------------------------------------------
    // Écriture par objets

    /// Plus grande et plus petite clés d'empilement du tableau, sans lire les objets des régions.
    fn stacking_extremes(&self, board: &str, envelope: &[Value]) -> Result<(Option<String>, Option<String>)> {
        let (mut low, mut high): (Option<String>, Option<String>) = self
            .conn
            .prepare_cached("SELECT min(z_min), max(z_max) FROM whiteboard_regions WHERE board_id = ?1")?
            .query_row([board], |r| Ok((r.get(0)?, r.get(1)?)))?;
        for z in envelope.iter().filter_map(item_z) {
            if low.as_deref().is_none_or(|l| z < l) {
                low = Some(z.to_owned());
            }
            if high.as_deref().is_none_or(|h| z > h) {
                high = Some(z.to_owned());
            }
        }
        Ok((low, high))
    }

    /// Plus petite clé du tableau strictement au-dessus de `z`. Lit les régions dont l'étendue
    /// des clés dépasse `z` : une demande rare (« avancer d'un cran »), jamais celle d'un tracé.
    fn stacking_successor(&self, drafts: &mut Drafts, z: &str) -> Result<Option<String>> {
        let keys: Vec<RegionKey> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT rx, ry FROM whiteboard_regions WHERE board_id = ?1 AND z_max > ?2")?;
            let rows = stmt.query_map(params![drafts.board, z], |r| {
                Ok(RegionKey {
                    rx: r.get(0)?,
                    ry: r.get(1)?,
                })
            })?;
            rows.collect::<rusqlite::Result<_>>()?
        };
        for key in keys {
            drafts.region(key)?;
        }
        let above = drafts
            .regions
            .values()
            .flat_map(|draft| draft.items.iter())
            .chain(drafts.envelope.iter())
            .filter_map(item_z)
            .filter(|other| *other > z)
            .min();
        Ok(above.map(str::to_owned))
    }

    /// Écrit des objets dans un tableau (ADR 0023 §3) : ajoutés ou changés, retirés, replacés
    /// dans l'empilement. Le cœur range chaque objet dans sa région, calcule les clés `z`, ne
    /// réécrit que les régions touchées et tient leurs bornes ; un objet qui change de région en
    /// change dans la même transaction. Les états Yjs des régions touchées et le texte cherché
    /// suivent.
    ///
    /// Refusé : un objet sans identifiant, ou placé au-delà des bornes du plan
    /// ([`CoreError::WhiteboardOutOfBounds`]), sauf s'il y était déjà et n'a pas bougé (objet
    /// reçu d'un autre appareil, dont on change la teinte).
    pub fn whiteboard_write(&self, board: &str, write: WhiteboardWrite) -> Result<WhiteboardWritten> {
        self.transaction(|s| s.whiteboard_write_inner(board, write, None).map(|(written, _)| written))
    }

    /// Range dans `board`, un tableau qui vient d'être créé ici, tout ce que porte `content` (un
    /// tableau entier, tel qu'il se lit ici) : la copie modifiable d'un tableau qui attend son
    /// journal (#653). Par le chemin de [`Self::whiteboard_write`], pas par `update_page` : chaque
    /// objet est rangé dans sa région, reporté dans les états de la copie (les siens, posés à sa
    /// création) et dans le texte cherché, comme si la vue l'y avait écrit.
    ///
    /// Ce qui diffère d'une écriture de la vue, parce que ces objets existent déjà ici :
    /// - les champs de l'enveloppe sont repris tels quels (fond, champs inconnus) ;
    /// - le second objet d'un doublon reçoit l'identifiant dérivé sous lequel il est déjà rangé
    ///   ([`stored_ids`]), et un tracé qu'une fusion a laissé dans deux régions sous le même
    ///   identifiant, celui que la première écriture de la vue lui donnerait ; un objet sans
    ///   identifiant en reçoit un (aucun état ne le porterait) ;
    /// - un objet au-delà des bornes du plan est repris où il est, sans refus : il y était déjà.
    ///
    /// Une valeur de `items` qui n'est pas un objet JSON n'est pas reprise : rien ne la range.
    pub(crate) fn whiteboard_take(&self, board: &str, content: &Value) -> Result<()> {
        let Some(split) = split(content) else {
            return Ok(());
        };
        let mut items = split.envelope;
        items.extend(split.regions.into_values().flatten());
        items.retain(Value::is_object);
        let mut seen: HashMap<String, usize> = HashMap::new();
        for item in &mut items {
            let Some(id) = item_id(item).map(str::to_owned) else {
                item["id"] = Value::String(uuid::Uuid::new_v4().to_string());
                continue;
            };
            let n = seen.entry(id.clone()).or_insert(0);
            *n += 1;
            if *n > 1 {
                item["id"] = Value::String(duplicate_id(&id, place(item).region, *n));
            }
        }
        let write = WhiteboardWrite {
            items,
            ..WhiteboardWrite::default()
        };
        self.transaction(|s| s.whiteboard_write_inner(board, write, Some(&split.fields)).map(|_| ()))
    }

    /// Remplit `board`, un tableau qui vient d'être créé ici, d'un tableau entier donné par
    /// l'interface ([`Self::create_whiteboard_beside`], ADR 0023 §5) : `write.items` dans leur
    /// ordre, `fields` pour l'enveloppe (fond, champs inconnus). C'est une écriture de la vue
    /// (objet sans identifiant ou écrit deux fois refusé, clés `z` données dans l'ordre), à ceci
    /// près qu'un objet au-delà des bornes du plan est rangé où il est : il y était déjà dans la
    /// page d'où vient ce tableau.
    pub(crate) fn whiteboard_fill(
        &self,
        board: &str,
        write: WhiteboardWrite,
        fields: &Map<String, Value>,
    ) -> Result<()> {
        self.transaction(|s| s.whiteboard_write_inner(board, write, Some(fields)).map(|_| ()))
    }

    /// [`Self::whiteboard_write`], et le nombre de régions relues en base (mesures, essais).
    pub fn whiteboard_write_counted(&self, board: &str, write: WhiteboardWrite) -> Result<(WhiteboardWritten, usize)> {
        self.transaction(|s| s.whiteboard_write_inner(board, write, None))
    }

    /// `taken` : champs de l'enveloppe d'un tableau d'ici dont `write` reprend tous les objets
    /// ([`Self::whiteboard_take`]) ; `None` pour une écriture de la vue.
    fn whiteboard_write_inner(
        &self,
        board: &str,
        write: WhiteboardWrite,
        taken: Option<&Map<String, Value>>,
    ) -> Result<(WhiteboardWritten, usize)> {
        let stored = self.load_stored(board)?;
        let page = self.readable_without_assembly(stored)?;
        if page.kind != PageKind::Whiteboard {
            return Err(invalid(board, "cette page n'est pas un tableau blanc"));
        }
        if !content::is_writable(&page.kind, page.schema) {
            return Err(CoreError::ReadOnlyContent(board.to_owned()));
        }
        // Enveloppe reçue avant son journal : rien ne s'écrit, même règle que toute page (#646).
        // Sans état d'enveloppe du tout, le tableau n'a pas été créé ici (#653) : il attend de
        // même, et rien n'est amorcé à la place du journal d'un autre appareil.
        if self.doc_awaiting(board)? != Some(false) {
            return Err(CoreError::AwaitingJournal(board.to_owned()));
        }
        let mut written_ids = HashSet::new();
        for item in &write.items {
            let Some(id) = item.as_object().and_then(|_| item_id(item)) else {
                return Err(invalid(board, "objet du tableau sans identifiant"));
            };
            if !written_ids.insert(id) {
                return Err(invalid(board, format!("objet « {id} » écrit deux fois")));
            }
        }
        // Version automatique d'avant l'écriture (V1.2), comme `update_page`.
        self.auto_version(board)?;
        self.settle_inline_whiteboard(&page)?;
        let stored = self.load_stored(board)?.page.content;
        // Tableau neuf (contenu `null`) : la première écriture pose son enveloppe.
        let fresh = !stored.is_object();
        let mut fields = match stored {
            Value::Object(fields) => fields,
            _ => Map::from_iter([("schema".to_owned(), Value::from(page.schema))]),
        };
        if let Some(taken) = taken {
            // Le schéma reste celui de la page qui reçoit : il décrit ce qui est écrit ici.
            let kept = taken
                .iter()
                .filter(|(key, _)| !matches!(key.as_str(), "schema" | "items"));
            fields.extend(kept.map(|(key, value)| (key.clone(), value.clone())));
        }
        let envelope = match fields.remove("items") {
            Some(Value::Array(items)) => items,
            _ => Vec::new(),
        };
        let envelope_before = envelope.clone();
        let fields_before = fields.clone();
        // Tableau rempli à sa création, encore sans objet, par une écriture qui ne fait que poser :
        // personne ne porte encore d'identifiant.
        let blank = taken.is_some()
            && write.removed.is_empty()
            && write.places.is_empty()
            && envelope.is_empty()
            && !self.whiteboard_has_items(board)?;
        let mut drafts = Drafts {
            store: self,
            board,
            envelope,
            envelope_dirty: false,
            regions: BTreeMap::new(),
            read: 0,
            blank,
        };
        let places: HashMap<&str, &WhiteboardPlace> = write.places.iter().map(|p| (p.id.as_str(), p)).collect();

        // 1. Doublons (même identifiant dans deux conteneurs après une fusion) parmi les objets
        //    que cette écriture nomme : le premier garde l'identifiant, les autres en reçoivent
        //    un, dérivé de leur région. Rien n'est perdu, et l'écriture vise le premier.
        let mut renamed = Vec::new();
        let named: Vec<&str> = write
            .items
            .iter()
            .filter_map(item_id)
            .chain(write.removed.iter().map(String::as_str))
            .chain(write.places.iter().map(|p| p.id.as_str()))
            .collect();
        for id in named.iter().copied().collect::<HashSet<_>>() {
            let holders = drafts.holders(id)?;
            for (n, holder) in holders.into_iter().enumerate().skip(1) {
                let Some(key) = holder else { continue };
                let to = duplicate_id(id, Some(key), n + 1);
                let draft = drafts.region(key)?;
                for item in draft.items.iter_mut().filter(|item| item_id(item) == Some(id)) {
                    item["id"] = Value::String(to.clone());
                    draft.strokes |= is_stroke(item);
                }
                draft.dirty = true;
                renamed.push(WhiteboardRenamed {
                    from: id.to_owned(),
                    to,
                    region: key,
                });
            }
        }

        // 2. Retraits.
        //    Un objet retiré (tout sauf un tracé) l'est aussi de l'état de l'enveloppe.
        let mut objects_gone: Vec<String> = Vec::new();
        // Pages que citaient les objets retirés ou réécrits (#703).
        let mut cited: Vec<String> = Vec::new();
        for id in &write.removed {
            if let Some(holder) = drafts.holders(id)?.into_iter().next() {
                if let Some(old) = drafts.take(holder, id)?.filter(|old| !is_stroke(old)) {
                    objects_gone.push(id.clone());
                    cited.extend(board_item_pages(&old).map(str::to_owned));
                }
            }
        }

        // 3. Clés d'empilement : devant et derrière avancent à chaque clé donnée.
        let (mut back, mut front) = self.stacking_extremes(board, &drafts.envelope)?;
        let mut assign = |drafts: &mut Drafts, place: &WhiteboardPlace| -> Result<String> {
            Ok(match place.at {
                WhiteboardPlaceAt::Front => {
                    let key = zkey::between(front.as_deref(), None);
                    front = Some(key.clone());
                    key
                }
                WhiteboardPlaceAt::Back => {
                    let key = zkey::between(None, back.as_deref());
                    back = Some(key.clone());
                    key
                }
                WhiteboardPlaceAt::Above => {
                    let reference = place.item.as_deref().unwrap_or_default();
                    let holder = drafts.holders(reference)?.into_iter().next();
                    let below = match holder {
                        Some(holder) => drafts
                            .find(holder, reference)?
                            .and_then(|item| item_z(&item).map(str::to_owned)),
                        None => None,
                    };
                    match below {
                        Some(below) => {
                            let above = self.stacking_successor(drafts, &below)?;
                            let key = zkey::between(Some(&below), above.as_deref());
                            if front.as_deref().is_none_or(|f| key.as_str() > f) {
                                front = Some(key.clone());
                            }
                            key
                        }
                        // Objet de référence disparu, ou sans clé : tout devant.
                        None => {
                            let key = zkey::between(front.as_deref(), None);
                            front = Some(key.clone());
                            key
                        }
                    }
                }
            })
        };

        // 4. Objets ajoutés ou changés.
        let front_place = |id: &str| WhiteboardPlace {
            id: id.to_owned(),
            at: WhiteboardPlaceAt::Front,
            item: None,
        };
        let mut items_written = Vec::new();
        for item in &write.items {
            let id = item_id(item).expect("identifiant vérifié plus haut");
            let holder = drafts.holders(id)?.into_iter().next();
            let old = match holder {
                Some(holder) => drafts.take(holder, id)?,
                None => None,
            };
            cited.extend(old.iter().flat_map(board_item_pages).map(str::to_owned));
            let mut item = item.clone();
            let placed = place(&item);
            if taken.is_none() && outside_plane(&item) {
                let kept = old.as_ref().is_some_and(|old| unmoved(old, &item));
                if !kept {
                    return Err(CoreError::WhiteboardOutOfBounds(format!("{board}/{id}")));
                }
            }
            let z = match places.get(id) {
                Some(place) => assign(&mut drafts, place)?,
                None => match item_z(&item).or_else(|| old.as_ref().and_then(item_z)) {
                    Some(z) => z.to_owned(),
                    None => assign(&mut drafts, &front_place(id))?,
                },
            };
            item["z"] = Value::String(z.clone());
            // Devenu tracé : il quitte l'état de l'enveloppe pour celui de sa région.
            if is_stroke(&item) && old.as_ref().is_some_and(|old| !is_stroke(old)) {
                objects_gone.push(id.to_owned());
            }
            drafts.note_stroke(placed.region, Some(&item))?;
            drafts.items_mut(placed.region)?.push(item);
            items_written.push(WhiteboardItemWritten {
                id: id.to_owned(),
                z,
                region: placed.region,
            });
        }

        // 5. Objets déjà là, replacés dans l'empilement.
        for place_asked in &write.places {
            if written_ids.contains(place_asked.id.as_str()) {
                continue;
            }
            let Some(holder) = drafts.holders(&place_asked.id)?.into_iter().next() else {
                continue;
            };
            let z = assign(&mut drafts, place_asked)?;
            let items = drafts.items_mut(holder)?;
            let mut replaced = None;
            if let Some(item) = items.iter_mut().find(|item| item_id(item) == Some(&place_asked.id)) {
                item["z"] = Value::String(z.clone());
                replaced = Some(item.clone());
            }
            drafts.note_stroke(holder, replaced.as_ref())?;
            items_written.push(WhiteboardItemWritten {
                id: place_asked.id.clone(),
                z,
                region: holder,
            });
        }

        // 6. Fond.
        if let Some(background) = &write.background {
            fields.insert("background".into(), Value::String(background.clone()));
        }

        // 7. Régions touchées : rangées, résumées, reportées dans les états Yjs et dans le texte
        //    cherché. En Yjs, les tracés d'une région vont dans l'état de cette région ; les autres
        //    objets, où qu'ils soient rangés, dans l'état de l'enveloppe.
        let read = drafts.read;
        let Drafts {
            mut envelope,
            envelope_dirty,
            regions,
            ..
        } = drafts;
        let mut summaries = Vec::new();
        let mut touched = HashSet::new();
        let mut searched: Vec<Value> = Vec::new();
        // Le premier objet d'un doublon garde son identifiant, donc son texte cherché.
        let gone: HashSet<String> = write.removed.iter().cloned().collect();
        let named: HashSet<&str> = items_written
            .iter()
            .map(|w| w.id.as_str())
            .chain(renamed.iter().map(|r| r.to.as_str()))
            .collect();
        let is_named = |item: &&Value| item_id(item).is_some_and(|id| named.contains(id));
        // Objets de cette écriture à reporter dans l'état de l'enveloppe.
        let mut objects: Vec<Value> = Vec::new();
        for (key, mut draft) in regions {
            if !draft.dirty {
                continue;
            }
            sort_items(&mut draft.items);
            // Réécrite à l'identique (objet renvoyé tel quel) : rien à ranger ni à reporter.
            let text = serde_json::to_string(&draft.items)?;
            if draft.stored.as_deref().unwrap_or("[]") == text {
                continue;
            }
            summaries.push(self.write_region_text(board, key, &draft.items, &draft.before, text)?);
            touched.insert(key.label());
            searched.extend(draft.items.iter().filter(is_named).cloned());
            objects.extend(
                draft
                    .items
                    .iter()
                    .filter(is_named)
                    .filter(|item| !is_stroke(item))
                    .cloned(),
            );
            // Tracés d'une région qui attend encore son journal : rien ne s'y écrit (la
            // transaction annule ce qui vient d'être rangé), l'état reçu remplacerait l'écriture.
            if draft.strokes && !self.reconcile_whiteboard_region(board, key, &draft.items)? {
                return Err(CoreError::AwaitingJournal(board.to_owned()));
            }
        }
        sort_items(&mut envelope);
        let envelope_changed = envelope_dirty && envelope != envelope_before;
        let fields_changed = fresh || fields != fields_before;
        let content_changed = fields_changed || envelope_changed;
        // Une écriture sans effet (objet réécrit à l'identique, retrait d'un objet absent,
        // écriture vide) ne change pas la date : le passage suivant relirait le tableau entier
        // pour ne rien publier.
        let now = if content_changed || !touched.is_empty() {
            Utc::now()
        } else {
            page.updated_at
        };
        if envelope_changed {
            searched.extend(envelope.iter().filter(is_named).cloned());
            objects.extend(envelope.iter().filter(is_named).cloned());
        }
        // Bouts de connecteur dont l'état a pu changer : les objets nommés par l'écriture qu'un
        // connecteur vise, et ceux que visent les connecteurs écrits. Sans connecteur concerné
        // (un tracé, un post-it que rien ne relie), aucune recherche.
        let ends = {
            let touched_ids: HashSet<&str> = written_ids
                .iter()
                .copied()
                .chain(write.removed.iter().map(String::as_str))
                .collect();
            let here = ids_of(&envelope);
            let touched_ids = &touched_ids;
            let mut asked: Vec<&str> = envelope
                .iter()
                .flat_map(|item| {
                    let written = item_id(item).is_some_and(|id| written_ids.contains(id));
                    connector_ends(item).filter(move |end| written || touched_ids.contains(end))
                })
                .collect();
            asked.sort_unstable();
            asked.dedup();
            let mut ends = Vec::with_capacity(asked.len());
            for id in asked {
                ends.push(WhiteboardEnd {
                    item: id.to_owned(),
                    present: here.contains(id) || self.item_is_stored(board, id)?,
                });
            }
            ends
        };
        if content_changed {
            let mut content = fields.clone();
            content.insert("items".into(), Value::Array(envelope));
            self.conn
                .prepare_cached("UPDATE pages SET content = ?2, updated_at = ?3 WHERE id = ?1")?
                .execute(params![board, Value::Object(content).to_string(), now.to_rfc3339()])?;
        } else {
            self.conn
                .prepare_cached("UPDATE pages SET updated_at = ?2 WHERE id = ?1")?
                .execute(params![board, now.to_rfc3339()])?;
        }
        // L'état de l'enveloppe ne suit que ce que l'écriture change : il n'est relu que pour un
        // champ du tableau ou un objet, jamais pour un tracé.
        if fields_changed || !objects.is_empty() || !objects_gone.is_empty() {
            let change = EnvelopeChange::Objects {
                written: &objects,
                removed: &objects_gone,
            };
            self.amend_whiteboard_envelope(board, fields_changed.then_some(&fields), change)?;
        }
        // Un objet retiré puis réécrit dans la même écriture garde son texte.
        let kept: HashSet<&str> = searched.iter().filter_map(item_id).collect();
        let gone: Vec<String> = gone.into_iter().filter(|id| !kept.contains(id.as_str())).collect();
        self.index_search_items(board, &searched, &gone)?;
        self.index_board_links(board, &searched, cited)?;
        Ok((
            WhiteboardWritten {
                items: items_written,
                regions: summaries,
                renamed,
                ends,
                updated_at: now,
            },
            read,
        ))
    }
}
