//! Filtres et tris des bases de données côté cœur (#97).
//!
//! Même sens que `visibleRows` de l'interface (`src/features/database/ops.ts`), vérifié par une
//! suite de cas partagée (`tests/fixtures/database_queries.json`) lue des deux côtés. SQLite ne
//! sort de `db_rows` que l'identifiant et les cellules utiles de chaque ligne (`data -> chemin`) :
//! le JSON entier de la base n'est jamais relu ni recopié.
//!
//! Ce que le cœur ne sait pas reproduire à l'identique est refusé (`UnsupportedQuery`) plutôt
//! qu'approché : formules (moteur de l'interface), texte affiché des nombres et des dates (formaté
//! selon la langue), comparaison numérique d'un texte.

use std::cmp::Ordering;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use unicode_normalization::{char::is_combining_mark, UnicodeNormalization};

use crate::error::{CoreError, Result};
use crate::fold::{fold, is_only_separators};
use crate::model::PageKind;
use crate::store::SqliteStore;

mod summary;
pub use summary::{
    Aggregate, AggregateOp, Bucket, GroupBy, RowSummary, RowsSpec, Summary, SummaryColumn, SummaryGroup, SummaryRow,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterOperator {
    Contains,
    NotContains,
    Equals,
    NotEquals,
    Greater,
    Less,
    /// Nombres : au moins, au plus (bornes comprises).
    AtLeast,
    AtMost,
    IsEmpty,
    IsNotEmpty,
    IsChecked,
    IsNotChecked,
    /// Dates (jour) : à partir de, jusqu'à, le même jour que la valeur (date ou date relative).
    OnOrAfter,
    OnOrBefore,
    SameDay,
    /// Dates : dans une période autour d'aujourd'hui (`pastWeek`, `nextMonth`, `thisWeek`…).
    Within,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Filter {
    pub property_id: String,
    pub operator: FilterOperator,
    #[serde(default)]
    pub value: Option<String>,
}

/// Combinaison des filtres d'une vue ou d'un groupe : tous (« et ») ou au moins un (« ou »).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FilterMode {
    #[default]
    And,
    Or,
}

/// Groupe de filtres (imbriqué comme dans Notion), combinés selon `mode`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilterGroup {
    pub mode: FilterMode,
    #[serde(default)]
    pub filters: Vec<FilterItem>,
}

/// Filtre simple ou groupe.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum FilterItem {
    Group(FilterGroup),
    Filter(Filter),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Direction {
    Asc,
    Desc,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sort {
    pub property_id: String,
    pub direction: Direction,
}

/// Filtres (combinés selon `filter_mode`, « et » par défaut) et tris (dans l'ordre) d'une vue.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowQuery {
    #[serde(default)]
    pub filters: Vec<FilterItem>,
    #[serde(default)]
    pub filter_mode: FilterMode,
    #[serde(default)]
    pub sorts: Vec<Sort>,
    /// Jour de référence des dates relatives (`AAAA-MM-JJ`) ; sans lui, le jour local.
    #[serde(default)]
    pub today: Option<String>,
}

/// Filtres prêts à appliquer : propriété disparue = toujours vrai (comme l'interface).
enum Compiled<'q> {
    Always,
    Filter(usize, &'q Filter),
    Group(FilterMode, Vec<Compiled<'q>>),
}

impl Compiled<'_> {
    fn test(&self, used: &[&Property], cells: &[Value], today: &Day) -> bool {
        match self {
            Compiled::Always => true,
            Compiled::Filter(i, f) => matches(used[*i], &cells[*i], f, today),
            Compiled::Group(FilterMode::And, items) => items.iter().all(|c| c.test(used, cells, today)),
            // Un « ou » vide ne retient rien de moins : vrai, comme un groupe vide de l'interface.
            Compiled::Group(FilterMode::Or, items) => {
                items.is_empty() || items.iter().any(|c| c.test(used, cells, today))
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct Property {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    options: Vec<SelectOption>,
}

#[derive(Debug, Clone, Deserialize)]
struct SelectOption {
    id: String,
    #[serde(default)]
    name: String,
}

const TEXT_TYPES: [&str; 5] = ["title", "text", "url", "email", "phone"];

fn unsupported(reason: impl Into<String>) -> CoreError {
    CoreError::UnsupportedQuery(reason.into())
}

/// Texte trié ou regroupé : décomposé, sans signes diacritiques, en minuscules (`sortText` de
/// l'interface). Ce qui cherche (filtres) passe par [`fold`], pas par ici.
pub fn normalize(text: &str) -> String {
    text.nfd()
        .filter(|c| !is_combining_mark(*c))
        .collect::<String>()
        .to_lowercase()
}

/// Comparaison « naturelle » de deux textes déjà normalisés : les suites de chiffres se comparent
/// comme des nombres (« réunion 9 » avant « réunion 10 »), le reste caractère par caractère.
/// Miroir exact de `compareNatural` (`src/features/database/values.ts`).
pub fn compare_natural(a: &str, b: &str) -> Ordering {
    // Unités UTF-16, comme `charCodeAt` : même ordre que l'interface, émojis compris.
    let (a, b): (Vec<u16>, Vec<u16>) = (a.encode_utf16().collect(), b.encode_utf16().collect());
    compare_units(&a, &b)
}

/// [`compare_natural`] sur des textes déjà en unités UTF-16 (clés de tri calculées une fois).
fn compare_units(a: &[u16], b: &[u16]) -> Ordering {
    let digit = |c: u16| (48..=57).contains(&c);
    let (mut i, mut j) = (0, 0);
    while i < a.len() && j < b.len() {
        if digit(a[i]) && digit(b[j]) {
            // Zéros de tête ignorés, puis la suite la plus longue est le plus grand nombre.
            while i < a.len() && a[i] == 48 {
                i += 1;
            }
            while j < b.len() && b[j] == 48 {
                j += 1;
            }
            let (si, sj) = (i, j);
            while i < a.len() && digit(a[i]) {
                i += 1;
            }
            while j < b.len() && digit(b[j]) {
                j += 1;
            }
            let order = (i - si).cmp(&(j - sj)).then_with(|| a[si..i].cmp(&b[sj..j]));
            if order != Ordering::Equal {
                return order;
            }
        } else {
            if a[i] != b[j] {
                return a[i].cmp(&b[j]);
            }
            i += 1;
            j += 1;
        }
    }
    (a.len() - i).cmp(&(b.len() - j))
}

/// `String(value)` de JavaScript, pour les valeurs d'une cellule texte.
pub(crate) fn js_string(value: &Value) -> String {
    match value {
        Value::Null => "null".into(),
        Value::String(s) => s.clone(),
        Value::Array(items) => items.iter().map(js_string).collect::<Vec<_>>().join(","),
        Value::Object(_) => "[object Object]".into(),
        // `String(12.0)` vaut « 12 » en JavaScript, « 12.0 » pour serde.
        Value::Number(n) => match n.as_f64() {
            Some(f) if f.fract() == 0.0 && f.abs() < 1e21 => format!("{}", f as i128),
            _ => n.to_string(),
        },
        other => other.to_string(),
    }
}

/// Nombre saisi à la française (« 3,5 », « 1 234,5 », « 12 % ») : `parseNumber` de l'interface.
fn parse_number(input: &str) -> Option<f64> {
    let mut s = input.trim();
    let mut percent = false;
    if let Some(rest) = s.strip_suffix('%') {
        percent = true;
        s = rest.trim_end();
    }
    let is_space = |c: char| c == ' ' || c == '\u{A0}' || c == '\u{202F}';
    let compact: String = s.chars().filter(|c| !is_space(*c)).collect();
    if compact.len() != s.len() {
        // Groupes de trois chiffres séparés par des espaces, avant la virgule.
        let (int, _) = s.split_once([',', '.']).unwrap_or((s, ""));
        let int = int.trim_start_matches(['+', '-']);
        let groups: Vec<&str> = int.split(is_space).collect();
        let valid = groups.len() > 1
            && (1..=3).contains(&groups[0].len())
            && groups[1..].iter().all(|g| g.len() == 3)
            && groups.iter().all(|g| g.chars().all(|c| c.is_ascii_digit()));
        if !valid {
            return None;
        }
    }
    let plain = compact.replacen(',', ".", 1);
    let body = plain.trim_start_matches(['+', '-']);
    let mantissa = body.split(['e', 'E']).next().unwrap_or("");
    let digits_ok = !mantissa.is_empty()
        && mantissa.chars().all(|c| c.is_ascii_digit() || c == '.')
        && mantissa.matches('.').count() <= 1
        && mantissa != ".";
    if !digits_ok {
        return None;
    }
    let n: f64 = plain.parse().ok()?;
    n.is_finite().then_some(if percent { n / 100.0 } else { n })
}

/// `toNumber(parseLiteral(texte))` de l'interface, pour la valeur d'un filtre.
fn literal_number(input: &str) -> Option<f64> {
    if let Some(text) = input.strip_prefix('\'') {
        return parse_number(text);
    }
    let s = input.trim();
    if s.is_empty() {
        return Some(0.0);
    }
    match s.to_uppercase().as_str() {
        "VRAI" | "TRUE" => Some(1.0),
        "FAUX" | "FALSE" => Some(0.0),
        _ => parse_number(s),
    }
}

/// `toNumber` d'une cellule.
fn cell_number(value: &Value) -> Option<f64> {
    match value {
        Value::Number(n) => n.as_f64(),
        Value::Bool(b) => Some(f64::from(u8::from(*b))),
        Value::Null => Some(0.0),
        Value::String(s) if s.trim().is_empty() => None,
        Value::String(s) => parse_number(s),
        _ => None,
    }
}

impl Property {
    fn option_name(&self, id: &str) -> &str {
        self.options.iter().find(|o| o.id == id).map_or("", |o| o.name.as_str())
    }

    /// Texte affiché d'une cellule (`cellText`) pour les types que le cœur sait reproduire.
    fn text(&self, value: &Value) -> String {
        if value.is_null() || value.as_str() == Some("") {
            return String::new();
        }
        match self.kind.as_str() {
            "select" => self.option_name(&js_string(value)).to_owned(),
            "multiSelect" => match value {
                Value::Array(ids) => ids
                    .iter()
                    .map(|id| self.option_name(&js_string(id)))
                    .filter(|n| !n.is_empty())
                    .collect::<Vec<_>>()
                    .join(", "),
                _ => String::new(),
            },
            "checkbox" => if value.as_bool().unwrap_or(true) { "✓" } else { "" }.to_owned(),
            // Fichiers et médias (#288) : leurs noms (`fileNames` de l'interface).
            "files" => match value {
                Value::Array(files) => files
                    .iter()
                    .filter_map(|f| match f {
                        Value::String(r) if !r.is_empty() => Some(r.clone()),
                        Value::Object(o) => {
                            let reference = o.get("ref").and_then(Value::as_str).filter(|r| !r.is_empty())?;
                            let name = o.get("name").map(js_string).unwrap_or_default();
                            Some(if name.is_empty() { reference.to_owned() } else { name })
                        }
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join(", "),
                _ => String::new(),
            },
            _ => js_string(value),
        }
    }
}

/// Une ligne lue : identifiant et cellules utiles (dans l'ordre des propriétés demandées).
struct Candidate {
    id: String,
    cells: Vec<Value>,
}

fn is_empty(value: &Value) -> bool {
    value.is_null() || value.as_str() == Some("") || value.as_array().is_some_and(Vec::is_empty)
}

/// Clé de tri d'une cellule, calculée une fois par ligne.
#[derive(Debug, Clone, PartialEq)]
enum Key {
    Empty,
    Index(i64),
    Number(f64),
    Bool(bool),
    /// Texte normalisé, en unités UTF-16 (`compare_units`).
    Text(Vec<u16>),
}

fn text_key(text: &str) -> Key {
    Key::Text(text.encode_utf16().collect())
}

fn compare_keys(a: &Key, b: &Key) -> Ordering {
    match (a, b) {
        (Key::Index(x), Key::Index(y)) => x.cmp(y),
        (Key::Number(x), Key::Number(y)) => x.partial_cmp(y).unwrap_or(Ordering::Equal),
        (Key::Bool(x), Key::Bool(y)) => x.cmp(y),
        (Key::Text(x), Key::Text(y)) => compare_units(x, y),
        _ => Ordering::Equal,
    }
}

impl SqliteStore {
    /// Identifiants des lignes d'une base qui passent les filtres, dans l'ordre des tris (à
    /// égalité, l'ordre des lignes). Une propriété disparue est ignorée, comme dans l'interface.
    pub fn query_rows(&self, page_id: &str, query: &RowQuery) -> Result<Vec<String>> {
        let properties = self.get_page_kind_and_properties(page_id)?;
        let find = |id: &str| properties.iter().find(|p| p.id == id);

        // Propriétés utiles, chacune lue une fois par ligne.
        let mut used: Vec<&Property> = Vec::new();
        let filter = Compiled::Group(query.filter_mode, compile(&query.filters, &find, &mut used)?);
        let today = reference_day(query)?;
        let mut sorts = Vec::new();
        for sort in &query.sorts {
            let Some(property) = find(&sort.property_id) else {
                continue;
            };
            if let Some(reason) = computed(property) {
                return Err(unsupported(format!("tri sur {reason}")));
            }
            let index = slot(property, &mut used);
            sorts.push((index, sort.direction));
        }

        let candidates = self.candidates(page_id, &used)?;
        let mut kept: Vec<Candidate> = candidates
            .into_iter()
            .filter(|row| filter.test(&used, &row.cells, &today))
            .collect();
        if !sorts.is_empty() {
            let cells: Vec<&[Value]> = kept.iter().map(|row| row.cells.as_slice()).collect();
            let order = sort_order(&used, &sorts, &cells);
            let mut slots: Vec<Option<Candidate>> = kept.into_iter().map(Some).collect();
            kept = order.into_iter().filter_map(|i| slots[i].take()).collect();
        }
        Ok(kept.into_iter().map(|row| row.id).collect())
    }

    /// Nombre de lignes de la base qui passent chaque requête (tris ignorés), dans l'ordre des
    /// requêtes. Les lignes sont lues une seule fois pour toutes (tableaux de bord, C6.1).
    pub fn count_rows(&self, page_id: &str, queries: &[RowQuery]) -> Result<Vec<usize>> {
        let properties = self.get_page_kind_and_properties(page_id)?;
        let find = |id: &str| properties.iter().find(|p| p.id == id);
        let mut used: Vec<&Property> = Vec::new();
        let mut filters = Vec::with_capacity(queries.len());
        for query in queries {
            filters.push((
                Compiled::Group(query.filter_mode, compile(&query.filters, &find, &mut used)?),
                reference_day(query)?,
            ));
        }
        if filters.is_empty() {
            return Ok(Vec::new());
        }
        let candidates = self.candidates(page_id, &used)?;
        Ok(filters
            .iter()
            .map(|(filter, today)| {
                candidates
                    .iter()
                    .filter(|row| filter.test(&used, &row.cells, today))
                    .count()
            })
            .collect())
    }

    fn get_page_kind_and_properties(&self, page_id: &str) -> Result<Vec<Property>> {
        use rusqlite::OptionalExtension;
        let (kind, properties): (String, Option<String>) = self
            .conn
            .query_row(
                "SELECT kind, CASE WHEN json_valid(content) THEN content -> '$.properties' END
                 FROM pages WHERE id = ?1",
                [page_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?
            .ok_or_else(|| CoreError::PageNotFound(page_id.to_owned()))?;
        if PageKind::parse(&kind) != PageKind::Database {
            return Err(unsupported("cette page n'est pas une base"));
        }
        Ok(properties
            .and_then(|p| serde_json::from_str(&p).ok())
            .unwrap_or_default())
    }

    /// Lignes de la base avec les cellules de `used` : lues dans `db_rows` par SQLite, ou dans le
    /// contenu pour une base dont les lignes n'y sont pas rangées.
    fn candidates(&self, page_id: &str, used: &[&Property]) -> Result<Vec<Candidate>> {
        for property in used {
            if !property
                .id
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
            {
                return Err(unsupported("identifiant de propriété inattendu"));
            }
        }
        let columns: String = used
            .iter()
            .map(|p| format!(", data -> '$.cells.\"{}\"'", p.id))
            .collect();
        let mut stmt = self.conn.prepare(&format!(
            "SELECT data ->> '$.id'{columns} FROM db_rows WHERE page_id = ?1 ORDER BY position"
        ))?;
        let mut rows = stmt.query([page_id])?;
        let mut candidates = Vec::new();
        while let Some(row) = rows.next()? {
            let id: Option<String> = row.get(0)?;
            let mut cells = Vec::with_capacity(used.len());
            for i in 0..used.len() {
                let raw: Option<String> = row.get(i + 1)?;
                cells.push(raw.and_then(|r| serde_json::from_str(&r).ok()).unwrap_or(Value::Null));
            }
            candidates.push(Candidate {
                id: id.unwrap_or_default(),
                cells,
            });
        }
        if !candidates.is_empty() {
            return Ok(candidates);
        }
        // Lignes restées dans le contenu (`db_rows.rs`).
        let page = self.get_page(page_id)?;
        Ok(page
            .content
            .get("rows")
            .and_then(Value::as_array)
            .map(|rows| {
                rows.iter()
                    .map(|row| Candidate {
                        id: row.get("id").and_then(Value::as_str).unwrap_or_default().to_owned(),
                        cells: used
                            .iter()
                            .map(|p| {
                                row.get("cells")
                                    .and_then(|c| c.get(&p.id))
                                    .cloned()
                                    .unwrap_or(Value::Null)
                            })
                            .collect(),
                    })
                    .collect()
            })
            .unwrap_or_default())
    }
}

/// Ordre des lignes selon les tris (`(rang dans used, sens)`), vides en dernier quel que soit le
/// sens ; à égalité, l'ordre des lignes. Rend les rangs des lignes dans le nouvel ordre.
fn sort_order(used: &[&Property], sorts: &[(usize, Direction)], cells: &[&[Value]]) -> Vec<usize> {
    let keys: Vec<Vec<Key>> = cells
        .iter()
        .map(|row| sorts.iter().map(|(i, _)| sort_key(used[*i], &row[*i])).collect())
        .collect();
    let mut order: Vec<usize> = (0..cells.len()).collect();
    order.sort_by(|&x, &y| {
        for (k, (_, direction)) in sorts.iter().enumerate() {
            let (a, b) = (&keys[x][k], &keys[y][k]);
            let result = match (a == &Key::Empty, b == &Key::Empty) {
                (true, true) => Ordering::Equal,
                (true, false) => Ordering::Greater,
                (false, true) => Ordering::Less,
                (false, false) => {
                    let o = compare_keys(a, b);
                    if *direction == Direction::Desc {
                        o.reverse()
                    } else {
                        o
                    }
                }
            };
            if result != Ordering::Equal {
                return result;
            }
        }
        Ordering::Equal
    });
    order
}

/// Rang de `property` parmi les propriétés lues (ajoutée au besoin).
/// Filtres prêts à appliquer ; chaque propriété utile est rangée une fois dans `used`.
fn compile<'q, 'p>(
    items: &'q [FilterItem],
    find: &dyn Fn(&str) -> Option<&'p Property>,
    used: &mut Vec<&'p Property>,
) -> Result<Vec<Compiled<'q>>> {
    items
        .iter()
        .map(|item| match item {
            FilterItem::Group(g) => Ok(Compiled::Group(g.mode, compile(&g.filters, find, used)?)),
            FilterItem::Filter(f) => match find(&f.property_id) {
                None => Ok(Compiled::Always),
                Some(property) => {
                    check_filter(property, f)?;
                    Ok(Compiled::Filter(slot(property, used), f))
                }
            },
        })
        .collect()
}

/// Jour de référence des dates relatives d'une requête : le sien, sinon le jour local.
fn reference_day(query: &RowQuery) -> Result<Day> {
    match query.today.as_deref() {
        Some(day) => Day::parse(day).ok_or_else(|| unsupported(format!("jour de référence « {day} »"))),
        None => Ok(Day::today()),
    }
}

fn slot<'a>(property: &'a Property, used: &mut Vec<&'a Property>) -> usize {
    used.iter().position(|u| u.id == property.id).unwrap_or_else(|| {
        used.push(property);
        used.len() - 1
    })
}

/// Propriétés dont la valeur se calcule dans l'interface : formules (moteur de l'interface),
/// relations (titres des lignes d'une autre base) et cumuls (#128).
fn computed(property: &Property) -> Option<&'static str> {
    match property.kind.as_str() {
        "formula" => Some("une formule"),
        "relation" => Some("une relation"),
        "rollup" => Some("un cumul"),
        _ => None,
    }
}

fn check_filter(property: &Property, filter: &Filter) -> Result<()> {
    use FilterOperator::*;
    let kind = property.kind.as_str();
    if let Some(reason) = computed(property) {
        return Err(unsupported(format!("filtre sur {reason}")));
    }
    match filter.operator {
        Contains | NotContains | Equals | NotEquals
            if !(TEXT_TYPES.contains(&kind) || matches!(kind, "select" | "multiSelect" | "checkbox" | "files")) =>
        {
            Err(unsupported(format!("texte affiché d'une propriété « {kind} »")))
        }
        AtLeast | AtMost if kind != "number" => {
            Err(unsupported(format!("comparaison numérique d'une propriété « {kind} »")))
        }
        Greater | Less if !matches!(kind, "number" | "date") => {
            Err(unsupported(format!("comparaison numérique d'une propriété « {kind} »")))
        }
        OnOrAfter | OnOrBefore | SameDay | Within if kind != "date" => {
            Err(unsupported(format!("filtre de date sur une propriété « {kind} »")))
        }
        Within if period(filter.value.as_deref().unwrap_or(""), &Day::EPOCH).is_none() => Err(unsupported(format!(
            "période « {} »",
            filter.value.as_deref().unwrap_or("")
        ))),
        _ => Ok(()),
    }
}

/// `matchesFilter` de l'interface.
fn matches(property: &Property, raw: &Value, filter: &Filter, today: &Day) -> bool {
    use FilterOperator::*;
    // Ce qui cherche passe par la règle commune du repli (issue 520 : « coeur » trouve « Cœur ») ;
    // le tri garde `normalize` (`sort_key`) : l'ordre affiché ne change pas.
    // Une valeur faite de séparateurs seuls (« - », une apostrophe, une espace) se compare telle
    // qu'elle est tapée : repliée, elle vaudrait une espace, que porte tout texte de deux mots.
    let texts = || {
        let (value, text) = (filter.value.as_deref().unwrap_or(""), property.text(raw));
        if is_only_separators(value) {
            (text, value.to_owned())
        } else {
            (fold(&text), fold(value))
        }
    };
    let empty = is_empty_for_filter(raw);
    // Jour d'une date (sans l'heure) et borne résolue (date ISO ou date relative).
    let day = || js_string(raw).chars().take(10).collect::<String>();
    let bound = || resolve_date(filter.value.as_deref().unwrap_or(""), today);
    match filter.operator {
        OnOrAfter | OnOrBefore | SameDay => {
            if empty {
                return false;
            }
            let (value, bound) = (day(), bound());
            match filter.operator {
                OnOrAfter => value >= bound,
                OnOrBefore => value <= bound,
                _ => value == bound,
            }
        }
        Within => {
            if empty {
                return false;
            }
            let value = day();
            period(filter.value.as_deref().unwrap_or(""), today)
                .is_some_and(|(from, to)| value >= from.iso() && value <= to.iso())
        }
        Contains | NotContains | Equals | NotEquals => {
            let (text, expected) = texts();
            match filter.operator {
                Contains => text.contains(&expected),
                NotContains => !text.contains(&expected),
                Equals => text == expected,
                _ => text != expected,
            }
        }
        AtLeast | AtMost => match (cell_number(raw), literal_number(filter.value.as_deref().unwrap_or(""))) {
            (Some(a), Some(b)) if !empty => {
                if filter.operator == AtLeast {
                    a >= b
                } else {
                    a <= b
                }
            }
            _ => false,
        },
        Greater | Less => {
            if empty {
                return false;
            }
            let greater = filter.operator == Greater;
            if property.kind == "date" {
                let (value, bound) = (js_string(raw), bound());
                return if greater { value > bound } else { value < bound };
            }
            match (cell_number(raw), literal_number(filter.value.as_deref().unwrap_or(""))) {
                (Some(a), Some(b)) => {
                    if greater {
                        a > b
                    } else {
                        a < b
                    }
                }
                _ => false,
            }
        }
        IsEmpty => empty,
        IsNotEmpty => !empty,
        IsChecked => *raw == Value::Bool(true),
        IsNotChecked => *raw != Value::Bool(true),
    }
}

/// Jour civil (calendrier grégorien), pour les dates relatives : même calcul que
/// `relativeDates.ts` de l'interface (suite de cas partagée).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
struct Day {
    year: i32,
    month: u32,
    day: u32,
}

impl Day {
    const EPOCH: Day = Day {
        year: 1970,
        month: 1,
        day: 1,
    };

    fn parse(iso: &str) -> Option<Day> {
        let date = chrono::NaiveDate::parse_from_str(iso.get(..10)?, "%Y-%m-%d").ok()?;
        Some(Day::from(date))
    }

    fn today() -> Day {
        Day::from(chrono::Local::now().date_naive())
    }

    fn date(self) -> chrono::NaiveDate {
        chrono::NaiveDate::from_ymd_opt(self.year, self.month, self.day).unwrap_or_default()
    }

    fn iso(self) -> String {
        format!("{:04}-{:02}-{:02}", self.year, self.month, self.day)
    }

    fn add_days(self, days: i64) -> Day {
        Day::from(self.date() + chrono::Duration::days(days))
    }

    /// Mois ajoutés, jour ramené au dernier du mois au besoin (31 janvier + 1 mois = 28 février).
    fn add_months(self, months: i32) -> Day {
        let index = self.year * 12 + self.month as i32 - 1 + months;
        let (year, month) = (index.div_euclid(12), index.rem_euclid(12) as u32 + 1);
        let last = (28..=31)
            .rev()
            .find(|d| chrono::NaiveDate::from_ymd_opt(year, month, *d).is_some())
            .unwrap_or(28);
        Day {
            year,
            month,
            day: self.day.min(last),
        }
    }
}

impl From<chrono::NaiveDate> for Day {
    fn from(date: chrono::NaiveDate) -> Self {
        use chrono::Datelike;
        Day {
            year: date.year(),
            month: date.month(),
            day: date.day(),
        }
    }
}

/// Valeur d'un filtre de date → jour ISO : date (`2026-03-05`) ou date relative (`today`,
/// `tomorrow`, `yesterday`, `oneWeekAgo`, `oneWeekFromNow`, `oneMonthAgo`, `oneMonthFromNow`).
fn resolve_date(value: &str, today: &Day) -> String {
    let day = match value {
        "today" => *today,
        "tomorrow" => today.add_days(1),
        "yesterday" => today.add_days(-1),
        "oneWeekAgo" => today.add_days(-7),
        "oneWeekFromNow" => today.add_days(7),
        "oneMonthAgo" => today.add_months(-1),
        "oneMonthFromNow" => today.add_months(1),
        other => return other.to_owned(),
    };
    day.iso()
}

/// Période d'un filtre `within`, bornes comprises (semaine du lundi au dimanche).
fn period(value: &str, today: &Day) -> Option<(Day, Day)> {
    use chrono::Datelike;
    Some(match value {
        "pastWeek" => (today.add_days(-7), *today),
        "pastMonth" => (today.add_months(-1), *today),
        "pastYear" => (today.add_months(-12), *today),
        "nextWeek" => (*today, today.add_days(7)),
        "nextMonth" => (*today, today.add_months(1)),
        "nextYear" => (*today, today.add_months(12)),
        "thisWeek" => {
            let monday = today.add_days(-(today.date().weekday().num_days_from_monday() as i64));
            (monday, monday.add_days(6))
        }
        _ => return None,
    })
}

fn is_empty_for_filter(raw: &Value) -> bool {
    is_empty(raw)
}

/// Clé de tri (`compareValues` de l'interface) : vides (`null`, `""`) à part ; options dans leur
/// ordre ; nombres, booléens ; dates par leur valeur ISO ; le reste par son texte affiché.
fn sort_key(property: &Property, raw: &Value) -> Key {
    if raw.is_null() || raw.as_str() == Some("") {
        return Key::Empty;
    }
    match (property.kind.as_str(), raw) {
        ("select", value) => {
            let id = js_string(value);
            Key::Index(
                property
                    .options
                    .iter()
                    .position(|o| o.id == id)
                    .map_or(-1, |i| i as i64),
            )
        }
        ("number", Value::Number(n)) => Key::Number(n.as_f64().unwrap_or(0.0)),
        ("number", _) => Key::Text(Vec::new()),
        ("date", Value::String(s)) => text_key(s),
        (_, Value::Number(n)) => Key::Number(n.as_f64().unwrap_or(0.0)),
        (_, Value::Bool(b)) => Key::Bool(*b),
        _ => text_key(&normalize(&property.text(raw))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    #[derive(Deserialize)]
    struct Suite {
        database: Value,
        cases: Vec<Case>,
        unsupported: Vec<Case>,
    }

    #[derive(Deserialize)]
    struct Case {
        name: String,
        #[serde(flatten)]
        query: RowQuery,
        #[serde(default)]
        expected: Vec<String>,
    }

    fn suite() -> Suite {
        serde_json::from_str(include_str!("../tests/fixtures/database_queries.json")).unwrap()
    }

    fn base(store: &SqliteStore, content: Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: "Base".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        id
    }

    #[test]
    fn shared_cases_give_the_same_rows_as_the_interface() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(&store, suite.database.clone());
        assert_eq!(store.stored_rows(&id).unwrap().len(), 6, "lignes rangées dans db_rows");
        for case in &suite.cases {
            assert_eq!(
                store.query_rows(&id, &case.query).unwrap(),
                case.expected,
                "{}",
                case.name
            );
        }
        for case in &suite.unsupported {
            let error = store.query_rows(&id, &case.query).unwrap_err();
            assert!(
                matches!(error, CoreError::UnsupportedQuery(_)),
                "{} : {error}",
                case.name
            );
        }
    }

    #[test]
    fn rows_kept_in_the_content_are_queried_too() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let mut content = suite.database.clone();
        // Une ligne inhabituelle garde toutes les lignes dans le contenu (`db_rows.rs`).
        content["rows"].as_array_mut().unwrap().push(Value::Null);
        let id = base(&store, content);
        assert!(store.stored_rows(&id).unwrap().is_empty());
        let case = &suite.cases[1];
        assert_eq!(store.query_rows(&id, &case.query).unwrap(), case.expected);
    }

    #[test]
    fn relations_and_rollups_are_left_to_the_interface() {
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(
            &store,
            serde_json::json!({
                "properties": [
                    { "id": "t", "name": "Nom", "type": "title" },
                    { "id": "r", "name": "Tâches", "type": "relation", "relation": { "databaseId": "x" } },
                    { "id": "c", "name": "Heures", "type": "rollup", "rollup": { "relationId": "r", "fn": "count" } },
                ],
                "rows": [{ "id": "a", "cells": { "t": "A", "r": ["x1"] }, "createdAt": "", "updatedAt": "" }],
                "views": [],
            }),
        );
        for property in ["r", "c"] {
            let filter: RowQuery = serde_json::from_value(serde_json::json!({
                "filters": [{ "propertyId": property, "operator": "isEmpty" }],
            }))
            .unwrap();
            assert!(matches!(
                store.query_rows(&id, &filter),
                Err(CoreError::UnsupportedQuery(_))
            ));
            let sort: RowQuery = serde_json::from_value(serde_json::json!({
                "sorts": [{ "propertyId": property, "direction": "asc" }],
            }))
            .unwrap();
            assert!(matches!(
                store.query_rows(&id, &sort),
                Err(CoreError::UnsupportedQuery(_))
            ));
        }
    }

    #[test]
    fn natural_order_and_numbers() {
        assert_eq!(compare_natural("reunion 9", "reunion 10"), Ordering::Less);
        assert_eq!(compare_natural("a02", "a2"), Ordering::Equal);
        assert_eq!(compare_natural("abc", "ab"), Ordering::Greater);
        assert_eq!(normalize("Écrire À ZOÉ"), "ecrire a zoe");
        assert_eq!(parse_number("1 234,5"), Some(1234.5));
        assert_eq!(parse_number("12 %"), Some(0.12));
        assert_eq!(parse_number("12 34"), None);
        assert_eq!(parse_number("abc"), None);
        assert_eq!(literal_number("vrai"), Some(1.0));
    }

    /// Suite partagée du repli (`fold_cases.json`, issue 520) : le filtre « contient » d'une base
    /// trouve ce que trouvent la recherche globale et « [[ », et « ne contient pas » l'inverse.
    #[test]
    fn fold_shared_finds_in_filters() {
        let suite: Value = serde_json::from_str(include_str!("../tests/fixtures/fold_cases.json")).unwrap();
        let cases = suite["finds"].as_array().unwrap();
        assert!(cases.len() >= 42);
        let store = SqliteStore::open_in_memory().unwrap();
        for case in cases {
            let id = base(
                &store,
                json!({
                    "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
                    "rows": [{ "id": "r", "cells": { "t": case["text"] } }],
                    "views": [],
                }),
            );
            let rows = |operator: &str| {
                let query: RowQuery = serde_json::from_value(json!({
                    "filters": [{ "propertyId": "t", "operator": operator, "value": case["query"] }],
                }))
                .unwrap();
                store.query_rows(&id, &query).unwrap()
            };
            let found = case["found"].as_bool().unwrap();
            assert_eq!(rows("contains") == ["r"], found, "contient : {}", case["name"]);
            assert_eq!(
                rows("notContains") == ["r"],
                !found,
                "ne contient pas : {}",
                case["name"]
            );
        }
    }

    /// Suite partagée du repli, filtres (`fold_cases.json`, `filters`) : une valeur faite de
    /// séparateurs seuls se compare telle qu'elle est tapée. Repliée, elle vaudrait une espace :
    /// « contient - » gardait toute ligne de deux mots, « est une espace » la ligne « - ».
    #[test]
    fn fold_shared_filters_take_separators_as_typed() {
        let suite: Value = serde_json::from_str(include_str!("../tests/fixtures/fold_cases.json")).unwrap();
        let titles: Vec<&str> = suite["filters"]["rows"]
            .as_array()
            .unwrap()
            .iter()
            .map(|title| title.as_str().unwrap())
            .collect();
        let rows: Vec<Value> = titles
            .iter()
            .enumerate()
            .map(|(n, title)| json!({ "id": format!("r{n}"), "cells": { "t": title } }))
            .collect();
        let store = SqliteStore::open_in_memory().unwrap();
        let id = base(
            &store,
            json!({
                "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
                "rows": rows,
                "views": [],
            }),
        );
        let cases = suite["filters"]["cases"].as_array().unwrap();
        assert!(cases.len() >= 17);
        for case in cases {
            let query: RowQuery = serde_json::from_value(json!({
                "filters": [{ "propertyId": "t", "operator": case["operator"], "value": case["value"] }],
            }))
            .unwrap();
            let kept: Vec<&str> = store
                .query_rows(&id, &query)
                .unwrap()
                .iter()
                .map(|row| titles[row[1..].parse::<usize>().unwrap()])
                .collect();
            let expected: Vec<&str> = case["expected"]
                .as_array()
                .unwrap()
                .iter()
                .map(|title| title.as_str().unwrap())
                .collect();
            assert_eq!(kept, expected, "{}", case["name"]);
        }
    }

    /// Le repli ne touche que ce qui cherche : « est » compare deux replis, et le tri garde son
    /// ordre d'avant (issue 520). Une lettre qui ne se décompose pas se range après « z », comme
    /// avant, et non à la place de son écriture simple.
    #[test]
    fn folding_changes_what_filters_find_not_the_sort_order() {
        let store = SqliteStore::open_in_memory().unwrap();
        let titles = [
            "Zèbre",
            "œuvre",
            "Cœur",
            "coeur",
            "Straße",
            "Strasse",
            "Đorđe",
            "dorde",
            "porte-monnaie",
            "porte monnaie",
            "Odeur",
        ];
        let rows: Vec<Value> = titles
            .iter()
            .enumerate()
            .map(|(n, title)| json!({ "id": format!("r{n}"), "cells": { "t": title } }))
            .collect();
        let id = base(
            &store,
            json!({ "properties": [{ "id": "t", "name": "Nom", "type": "title" }], "rows": rows, "views": [] }),
        );
        let ask = |query: Value| -> Vec<&str> {
            let query: RowQuery = serde_json::from_value(query).unwrap();
            store
                .query_rows(&id, &query)
                .unwrap()
                .iter()
                .map(|row| titles[row[1..].parse::<usize>().unwrap()])
                .collect()
        };
        let equals =
            |value: &str| ask(json!({ "filters": [{ "propertyId": "t", "operator": "equals", "value": value }] }));
        assert_eq!(equals("coeur"), ["Cœur", "coeur"]);
        assert_eq!(equals("STRASSE"), ["Straße", "Strasse"]);
        assert_eq!(equals("porte monnaie"), ["porte-monnaie", "porte monnaie"]);
        assert_eq!(
            ask(json!({ "filters": [{ "propertyId": "t", "operator": "notEquals", "value": "Đorđe" }] })).len(),
            titles.len() - 2
        );
        // Le tri : l'ordre d'avant l'issue 520, lettre pour lettre (`normalize`, pas `fold`).
        let sorted = ask(json!({ "sorts": [{ "propertyId": "t", "direction": "asc" }] }));
        assert_eq!(
            sorted,
            [
                "coeur",
                "Cœur",
                "dorde",
                "Odeur",
                "porte monnaie",
                "porte-monnaie",
                "Strasse",
                "Straße",
                "Zèbre",
                "Đorđe",
                "œuvre"
            ]
        );
        let mut by_normalize: Vec<&str> = titles.to_vec();
        by_normalize.sort_by(|a, b| compare_natural(&normalize(a), &normalize(b)));
        assert_eq!(sorted, by_normalize);
    }
}
