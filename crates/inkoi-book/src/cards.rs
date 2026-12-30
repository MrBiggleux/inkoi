//! Éléments dont le contenu est dans leurs **attributs** (#718) : date mentionnée, recette,
//! transcription, fichier, lien, suivi, carte Jira, GitHub ou Confluence. Ils n'ont pas de texte à
//! eux dans le document : sans ce module, le livre les perdrait en silence.
//!
//! Tout vient du document enregistré, jamais du réseau. Les mots que le livre ajoute (« Total »,
//! noms des mois…) viennent de l'interface, dans la langue du livre ([`Texts`]). Une adresse est
//! écrite en toutes lettres : un livre s'imprime. Le contenu peut venir d'une version plus ancienne
//! ou d'un autre appareil : un attribut absent ou d'une autre forme est ignoré.
//!
//! `tests/fixtures/editor_blocks.json` donne un exemple de chaque élément de l'éditeur ; l'interface
//! y vérifie qu'aucun ne manque (`src/features/book/bookTexts.test.ts`).

use chrono::{Datelike, NaiveDate};
use serde::Deserialize;
use serde_json::Value;

use crate::convert::{attr, attr_str, kind, safe_link};
use crate::model::{Align, Block, Inline};

/// Mots et formats du livre, dans sa langue (`bookTexts`, `src/features/book/bookTexts.ts`).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Texts {
    /// « {weekday} {day} {month} {year} ».
    pub full_date: String,
    /// La même sans le jour de la semaine.
    pub short_date: String,
    /// « {month} {year} ».
    pub month_year: String,
    /// « {day} à {time} ».
    pub date_time: String,
    /// Janvier d'abord.
    pub months: Vec<String>,
    /// Lundi d'abord.
    pub weekdays: Vec<String>,
    pub decimal: String,
    /// Séparateur des milliers.
    pub group: String,
    /// Octets, kilo, méga, giga.
    pub sizes: Vec<String>,
    /// « Personnes : {count} ».
    pub servings: String,
    /// Fichier sans nom, page sans titre.
    pub file: String,
    pub page: String,
    pub tracker: TrackerTexts,
    pub jira: JiraTexts,
    pub github: GitHubTexts,
    pub confluence: ConfluenceTexts,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackerTexts {
    pub habit: String,
    pub mood: String,
    pub reading: String,
    pub days: String,
    pub total: String,
    pub average: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JiraTexts {
    pub board: String,
    pub mine: String,
    pub filter: String,
    /// « Jira : {jql} ».
    pub query: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitHubTexts {
    pub open: String,
    pub closed: String,
    pub not_planned: String,
    pub review: String,
    pub authored: String,
    pub assigned: String,
    pub watched: String,
}

#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConfluenceTexts {
    pub favorites: String,
    pub watched: String,
}

fn styled(text: impl Into<String>, bold: bool, italic: bool) -> Inline {
    let mut out = Inline::text(text);
    if let Inline::Text { bold: b, italic: i, .. } = &mut out {
        (*b, *i) = (bold, italic);
    }
    out
}

/// Expression ou code dans une phrase.
pub(crate) fn code(text: &str) -> Inline {
    let mut out = Inline::text(text);
    if let Inline::Text { code, .. } = &mut out {
        *code = true;
    }
    out
}

pub(crate) fn bold(text: impl Into<String>) -> Inline {
    styled(text, true, false)
}

fn linked(mut inline: Inline, href: &str) -> Inline {
    if let Inline::Text { link, .. } = &mut inline {
        *link = safe_link(href);
    }
    inline
}

/// Paragraphe aligné à gauche : une adresse justifiée s'étalerait sur toute la ligne.
fn left(inlines: Vec<Inline>) -> Block {
    Block::Paragraph {
        inlines,
        align: Some(Align::Left),
        indent: 0,
    }
}

fn cell(text: impl Into<String>) -> Vec<Block> {
    vec![left(vec![Inline::text(text)])]
}

/// Texte non vide de `value[key]`.
fn text<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|t| !t.is_empty())
}

/// Texte non vide d'un attribut.
fn own<'a>(node: &'a Value, key: &str) -> Option<&'a str> {
    attr_str(node, key).map(str::trim).filter(|t| !t.is_empty())
}

/// Éléments d'un tableau rangé dans `value[key]`.
fn items<'a>(value: Option<&'a Value>, key: &str) -> &'a [Value] {
    value
        .and_then(|v| v.get(key))
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
}

fn join(parts: impl IntoIterator<Item = Option<String>>) -> String {
    parts.into_iter().flatten().collect::<Vec<_>>().join(" · ")
}

// --- Dates et nombres ---------------------------------------------------------------------------

fn parse_date(date: &str) -> Option<NaiveDate> {
    NaiveDate::parse_from_str(date.get(..10)?, "%Y-%m-%d").ok()
}

fn fill(pattern: &str, date: NaiveDate, texts: &Texts) -> Option<String> {
    let month = texts.months.get(date.month0() as usize)?;
    let weekday = texts.weekdays.get(date.weekday().num_days_from_monday() as usize)?;
    (!pattern.is_empty()).then(|| {
        pattern
            .replace("{weekday}", weekday)
            .replace("{day}", &date.day().to_string())
            .replace("{month}", month)
            .replace("{year}", &date.year().to_string())
    })
}

/// Date d'une carte, sans le jour de la semaine ; telle quelle si elle est illisible.
fn short_date(date: &str, texts: &Texts) -> String {
    parse_date(date)
        .and_then(|d| fill(&texts.short_date, d, texts))
        .unwrap_or_else(|| date.to_owned())
}

/// Date mentionnée dans une phrase (`dateMention`), avec son heure. Le rappel n'est pas écrit.
pub(crate) fn date(node: &Value, texts: &Texts) -> String {
    let Some(date) = own(node, "date") else {
        return String::new();
    };
    let day = parse_date(date)
        .and_then(|d| fill(&texts.full_date, d, texts))
        .unwrap_or_else(|| date.to_owned());
    at(day, own(node, "time"), texts)
}

/// Jour écrit, avec son heure s'il en a une.
fn at(day: String, time: Option<&str>, texts: &Texts) -> String {
    match time {
        Some(time) if texts.date_time.is_empty() => format!("{day} {time}"),
        Some(time) => texts.date_time.replace("{day}", &day).replace("{time}", time),
        None => day,
    }
}

/// Échéance d'une tâche (`taskItem`, #729), entre parenthèses : « (jeudi 12 mars 2026 à 09:30) ».
/// `None` sans échéance lisible. Le rappel, la répétition, la priorité et l'indicateur ne servent que
/// dans l'application. Même règle dans l'export d'un document (`withDue`,
/// `src/features/export/prosemirror.ts` ; cas communs dans la fixture).
pub(crate) fn task_due(task: &Value, texts: &Texts) -> Option<String> {
    let due = attr_str(task, "due").filter(|d| d.len() == 10)?;
    let day = fill(&texts.full_date, parse_date(due)?, texts).unwrap_or_else(|| due.to_owned());
    let time = attr_str(task, "time").filter(|t| {
        let t = t.as_bytes();
        t.len() == 5 && t[2] == b':' && [0, 1, 3, 4].iter().all(|&i| t[i].is_ascii_digit())
    });
    Some(format!("({})", at(day, time, texts)))
}

/// Nombre à `decimals` décimales au plus, écrit dans la langue du livre.
fn number(value: f64, decimals: i32, texts: &Texts) -> String {
    let scale = 10f64.powi(decimals);
    let fixed = format!("{:.*}", decimals as usize, (value * scale).round() / scale);
    let (whole, part) = fixed.split_once('.').unwrap_or((&fixed, ""));
    let mut out = String::new();
    for (i, digit) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            out.push_str(&texts.group);
        }
        out.push(digit);
    }
    let part = part.trim_end_matches('0');
    if !part.is_empty() {
        out.push_str(if texts.decimal.is_empty() { "." } else { &texts.decimal });
        out.push_str(part);
    }
    out
}

const METRIC: [&str; 8] = ["g", "gr", "kg", "mg", "l", "cl", "ml", "dl"];
/// ⅓ et ⅔ n'existent dans aucune police du livre : ils s'écrivent « 1/3 » et « 2/3 ».
const FRACTIONS: [(&str, f64); 5] = [
    ("½", 0.5),
    ("1/3", 1.0 / 3.0),
    ("2/3", 2.0 / 3.0),
    ("¼", 0.25),
    ("¾", 0.75),
];

/// Quantité d'un ingrédient, écrite comme dans la page (`formatQuantity`,
/// `src/features/recipes/ingredients.ts` ; cas communs dans la fixture).
fn quantity(value: f64, unit: &str, texts: &Texts) -> String {
    if value >= 10.0 {
        return number(value, 0, texts);
    }
    let decimal = || number(value, if value < 1.0 { 2 } else { 1 }, texts);
    if METRIC.contains(&unit.to_lowercase().as_str()) {
        return decimal();
    }
    let whole = value.floor();
    let part = value - whole;
    if part < 0.04 {
        return format!("{whole}");
    }
    if part > 0.96 {
        return format!("{}", whole + 1.0);
    }
    match FRACTIONS.iter().find(|(_, v)| (part - v).abs() < 0.04) {
        None => decimal(),
        Some((glyph, _)) if whole == 0.0 => (*glyph).to_owned(),
        Some((glyph, _)) => format!("{whole} {glyph}"),
    }
}

/// Taille d'un fichier (`formatSize`, `src/lib/attachments.ts`).
fn size(bytes: f64, texts: &Texts) -> Option<String> {
    let (mut value, mut unit) = (bytes, 0);
    while value >= 1024.0 && unit + 1 < texts.sizes.len() {
        value /= 1024.0;
        unit += 1;
    }
    let decimals = i32::from(unit > 0 && value < 10.0);
    (bytes > 0.0 && bytes.is_finite())
        .then(|| texts.sizes.get(unit))
        .flatten()
        .map(|name| format!("{} {name}", number(value, decimals, texts)))
}

/// Instant d'une transcription (`1:05`, `1:02:09`), en millisecondes.
fn timestamp(ms: f64) -> String {
    let total = (ms / 1000.0).max(0.0) as u64;
    let (h, m, s) = (total / 3600, total % 3600 / 60, total % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}

// --- Blocs ----------------------------------------------------------------------------------------

fn ingredients(node: &Value, texts: &Texts) -> Vec<Block> {
    let mut out = Vec::new();
    let servings = attr(node, "servings").and_then(Value::as_f64).filter(|n| *n > 0.0);
    if let Some(servings) = servings.filter(|_| !texts.servings.is_empty()) {
        let line = texts.servings.replace("{count}", &number(servings, 1, texts));
        out.push(left(vec![styled(line, false, true)]));
    }
    let lines: Vec<Vec<Block>> = items(node.get("attrs"), "items")
        .iter()
        .filter_map(|item| {
            let rest = text(item, "text").unwrap_or_default();
            if item.get("section") == Some(&Value::Bool(true)) {
                return (!rest.is_empty()).then(|| vec![left(vec![bold(rest)])]);
            }
            let unit = text(item, "unit").unwrap_or_default();
            let number = |key: &str| item.get(key).and_then(Value::as_f64).map(|v| quantity(v, unit, texts));
            let line = match (number("qty"), number("qtyMax")) {
                (Some(qty), Some(max)) => format!("{qty}–{max} {unit} {rest}"),
                (Some(qty), None) => format!("{qty} {unit} {rest}"),
                (None, _) => rest.to_owned(),
            };
            // Sans unité ou sans texte : pas d'espace en trop.
            let line = line.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
            (!line.is_empty()).then(|| cell(line))
        })
        .collect();
    if !lines.is_empty() {
        out.push(Block::List {
            ordered: false,
            start: None,
            items: lines,
        });
    }
    out
}

fn steps(node: &Value) -> Vec<Block> {
    let steps: Vec<Vec<Block>> = items(node.get("attrs"), "items")
        .iter()
        .filter_map(|step| text(step, "text"))
        .map(|step| vec![Block::paragraph(step)])
        .collect();
    if steps.is_empty() {
        return Vec::new();
    }
    vec![Block::List {
        ordered: true,
        start: None,
        items: steps,
    }]
}

fn transcript(node: &Value) -> Vec<Block> {
    items(node.get("attrs"), "segments")
        .iter()
        .filter_map(|segment| {
            let said = text(segment, "text")?;
            let start = segment.get("start").and_then(Value::as_f64).unwrap_or(0.0);
            Some(left(vec![bold(format!("[{}] ", timestamp(start))), Inline::text(said)]))
        })
        .collect()
}

fn attachment(node: &Value, texts: &Texts) -> Vec<Block> {
    let name = own(node, "name").unwrap_or(&texts.file);
    let size = attr(node, "size").and_then(Value::as_f64).and_then(|b| size(b, texts));
    let line = match size {
        Some(size) => format!("{name} ({size})"),
        None => name.to_owned(),
    };
    if line.is_empty() {
        return Vec::new();
    }
    vec![left(vec![Inline::text(line)])]
}

/// Carte d'un lien : titre en gras, détails, puis l'adresse en toutes lettres. Un paragraphe par
/// ligne : elles gardent ainsi toutes le même retrait.
fn card(title: &str, details: &str, address: &str) -> Vec<Block> {
    let title = Some(title).filter(|t| !t.is_empty() && *t != address);
    [
        title.map(|t| linked(bold(t), address)),
        (!details.is_empty()).then(|| Inline::text(details)),
        (!address.is_empty()).then(|| linked(Inline::text(address), address)),
    ]
    .into_iter()
    .flatten()
    .map(|line| left(vec![line]))
    .collect()
}

/// Référence saisie d'une carte dont le contenu n'a jamais été lu : une adresse, ou un nom.
fn reference(node: &Value) -> Vec<Block> {
    let reference = own(node, "reference").unwrap_or_default();
    match safe_link(reference) {
        Some(address) => card("", "", &address),
        None => card(reference, "", ""),
    }
}

/// Aperçu de lien : mêmes textes que la page (`shownTexts`, `src/lib/linkLayout.ts`), ceux du bloc
/// ou à défaut ceux du site ; une ligne et un lecteur n'ont pas de description.
fn link_preview(node: &Value) -> Vec<Block> {
    let address = own(node, "url").unwrap_or_default();
    let title = own(node, "title").or_else(|| own(node, "siteTitle"));
    let description = match attr_str(node, "layout") {
        Some("row" | "player") => None,
        _ => own(node, "description").or_else(|| own(node, "siteDescription")),
    };
    if address.is_empty() {
        return Vec::new();
    }
    card(title.unwrap_or_default(), description.unwrap_or_default(), address)
}

fn name_of(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|v| text(v, "name")).map(str::to_owned)
}

fn jira_title(issue: &Value) -> String {
    [text(issue, "key"), text(issue, "summary")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" — ")
}

fn jira_issue(node: &Value) -> Vec<Block> {
    let Some(issue) = attr(node, "issue") else {
        return reference(node);
    };
    let details = join(["status", "issueType", "assignee", "priority"].map(|key| name_of(issue, key)));
    card(&jira_title(issue), &details, text(issue, "url").unwrap_or_default())
}

/// Liste d'une carte : son nom en gras, puis une puce par élément (titre lié, détails).
fn listing(title: String, entries: Vec<(String, String, Option<&str>)>) -> Vec<Block> {
    let mut out = Vec::new();
    if !title.is_empty() {
        out.push(left(vec![bold(title)]));
    }
    let items: Vec<Vec<Block>> = entries
        .into_iter()
        .filter(|(name, ..)| !name.is_empty())
        .map(|(name, details, address)| {
            let mut inlines = vec![linked(Inline::text(name), address.unwrap_or_default())];
            if !details.is_empty() {
                inlines.push(Inline::text(format!(" ({details})")));
            }
            vec![left(inlines)]
        })
        .collect();
    if !items.is_empty() {
        out.push(Block::List {
            ordered: false,
            start: None,
            items,
        });
    }
    out
}

fn jira_entry<'a>(issue: &'a Value, column: Option<&str>, texts: &Texts) -> (String, String, Option<&'a str>) {
    let status = name_of(issue, "status");
    let details = join([
        // La colonne d'un tableau porte souvent le nom du statut : une fois suffit.
        column.map(str::to_owned).filter(|c| Some(c) != status.as_ref()),
        status,
        name_of(issue, "assignee"),
        name_of(issue, "priority"),
        text(issue, "dueDate").map(|due| short_date(due, texts)),
    ]);
    (jira_title(issue), details, text(issue, "url"))
}

fn jira_list(node: &Value, texts: &Texts) -> Vec<Block> {
    let source = attr(node, "source").unwrap_or(&Value::Null);
    let title = match text(source, "kind") {
        Some("mine") => texts.jira.mine.clone(),
        Some("filter") => text(source, "name").unwrap_or(&texts.jira.filter).to_owned(),
        _ => match text(source, "jql") {
            Some(jql) => texts.jira.query.replace("{jql}", jql),
            None => String::new(),
        },
    };
    let entries = items(attr(node, "result"), "issues")
        .iter()
        .map(|issue| jira_entry(issue, None, texts))
        .collect();
    listing(title, entries)
}

fn jira_board(node: &Value, texts: &Texts) -> Vec<Block> {
    let board = attr(node, "result").and_then(|r| r.get("board"));
    let title = board
        .and_then(|b| text(b, "name"))
        .or_else(|| own(node, "boardName"))
        .unwrap_or(&texts.jira.board);
    let entries = items(board, "columns")
        .iter()
        .flat_map(|column| {
            items(Some(column), "issues")
                .iter()
                .map(move |issue| jira_entry(issue, text(column, "name"), texts))
        })
        .collect();
    listing(title.to_owned(), entries)
}

fn github_issue(node: &Value, texts: &Texts) -> Vec<Block> {
    let Some(issue) = attr(node, "issue") else {
        return reference(node);
    };
    let state = match (text(issue, "state"), text(issue, "stateReason")) {
        (Some("open"), _) => &texts.github.open,
        (_, Some("not-planned")) => &texts.github.not_planned,
        _ => &texts.github.closed,
    };
    let names = |key: &str, of: &str, before: &str| -> Vec<Option<String>> {
        items(Some(issue), key)
            .iter()
            .map(|v| text(v, of).map(|n| format!("{before}{n}")))
            .collect()
    };
    let details = join(
        [Some(state.clone()).filter(|s| !s.is_empty())]
            .into_iter()
            .chain(names("labels", "name", ""))
            .chain(names("assignees", "login", "@")),
    );
    let title = [own(node, "reference"), text(issue, "title")]
        .into_iter()
        .flatten()
        .collect::<Vec<_>>()
        .join(" — ");
    card(&title, &details, text(issue, "url").unwrap_or_default())
}

fn github_pulls(node: &Value, texts: &Texts) -> Vec<Block> {
    let list = match own(node, "list") {
        Some("authored") => &texts.github.authored,
        Some("assigned") => &texts.github.assigned,
        Some("watched") => &texts.github.watched,
        _ => &texts.github.review,
    };
    let entries = items(attr(node, "result"), "items")
        .iter()
        .map(|pull| {
            let number = pull.get("number").and_then(Value::as_u64);
            let place = text(pull, "repo").zip(number).map(|(repo, n)| format!("{repo}#{n}"));
            let title = [place, text(pull, "title").map(str::to_owned)]
                .into_iter()
                .flatten()
                .collect::<Vec<_>>()
                .join(" — ");
            let author = text(pull, "author").map(|a| format!("@{a}")).unwrap_or_default();
            (title, author, text(pull, "url"))
        })
        .collect();
    listing(format!("GitHub · {list}"), entries)
}

fn confluence_details(page: &Value, texts: &Texts) -> String {
    let space = page
        .get("space")
        .and_then(|s| text(s, "name").or_else(|| text(s, "key")));
    join([
        space.map(str::to_owned),
        text(page, "author").map(str::to_owned),
        text(page, "modified").map(|date| short_date(date, texts)),
    ])
}

fn confluence_page(node: &Value, texts: &Texts) -> Vec<Block> {
    match attr(node, "page") {
        Some(page) => card(
            text(page, "title").unwrap_or_default(),
            &confluence_details(page, texts),
            text(page, "url").unwrap_or_default(),
        ),
        None => reference(node),
    }
}

fn confluence_list(node: &Value, texts: &Texts) -> Vec<Block> {
    let title = match own(node, "kind") {
        Some("watched") => &texts.confluence.watched,
        _ => &texts.confluence.favorites,
    };
    let entries = items(attr(node, "result"), "pages")
        .iter()
        .map(|page| {
            let title = text(page, "title").unwrap_or_default().to_owned();
            (title, confluence_details(page, texts), text(page, "url"))
        })
        .collect();
    listing(title.clone(), entries)
}

/// Lignes d'une grille de suivi, comme dans l'éditeur (`MAX_ROWS`, `trackers.ts`).
const MAX_ROWS: usize = 20;
const MOOD_MAX: u64 = 5;

/// Jours en clair : « 1–3, 5 ».
fn day_list(days: &[u32]) -> String {
    let mut runs: Vec<(u32, u32)> = Vec::new();
    for &day in days {
        match runs.last_mut() {
            Some((_, end)) if *end + 1 == day => *end = day,
            _ => runs.push((day, day)),
        }
    }
    runs.iter()
        .map(|(a, b)| if a == b { a.to_string() } else { format!("{a}–{b}") })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Grille de suivi (#115) : titre et mois, puis un tableau. Les jours y sont **écrits** (« 1–3, 5 »)
/// au lieu d'avoir chacun leur colonne : trente colonnes ne tiennent pas sur une page de livre.
fn tracker(node: &Value, texts: &Texts) -> Vec<Block> {
    let mood = own(node, "kind") == Some("mood");
    let name = match own(node, "kind") {
        Some("mood") => &texts.tracker.mood,
        Some("reading") => &texts.tracker.reading,
        _ => &texts.tracker.habit,
    };
    let month = own(node, "month").and_then(|m| parse_date(&format!("{m}-01")));
    let length = month
        .and_then(|m| m.checked_add_months(chrono::Months::new(1)))
        .and_then(|next| next.pred_opt())
        .map_or(0, |last| last.day());
    // Jours remplis d'une ligne dans le mois affiché, dans l'ordre.
    let marks = |row: &str| -> Vec<(u32, u64)> {
        let mut days: Vec<(u32, u64)> = attr(node, "marks")
            .and_then(|m| m.get(row))
            .and_then(Value::as_object)
            .into_iter()
            .flatten()
            .filter_map(|(day, value)| {
                let day = parse_date(day)?;
                let value = value.as_u64().filter(|v| (1..=MOOD_MAX).contains(v))?;
                (Some(day.with_day(1)?) == month).then_some((day.day(), value))
            })
            .collect();
        days.sort_unstable();
        days
    };
    let month_name = month.and_then(|m| fill(&texts.month_year, m, texts));
    let title = own(node, "title").unwrap_or(name).to_owned();
    let mut out = vec![left(vec![bold(join([Some(title), month_name]))])];
    let mut rows: Vec<Vec<Vec<Block>>> = Vec::new();
    if mood {
        let row = items(node.get("attrs"), "rows").iter().find_map(|r| text(r, "id"));
        let days = marks(row.unwrap_or("mood"));
        for level in (1..=MOOD_MAX).rev() {
            let at: Vec<u32> = days.iter().filter(|(_, v)| *v == level).map(|(d, _)| *d).collect();
            if !at.is_empty() {
                rows.push(vec![cell(format!("{level}/{MOOD_MAX}")), cell(day_list(&at))]);
            }
        }
        if !rows.is_empty() {
            let average = days.iter().map(|(_, v)| *v as f64).sum::<f64>() / days.len() as f64;
            rows.push(vec![cell(&texts.tracker.average), cell(number(average, 1, texts))]);
            rows.insert(0, vec![cell(name), cell(&texts.tracker.days)]);
        }
    } else {
        for row in items(node.get("attrs"), "rows").iter().take(MAX_ROWS) {
            let days: Vec<u32> = marks(text(row, "id").unwrap_or_default())
                .into_iter()
                .map(|(d, _)| d)
                .collect();
            // Ligne ni nommée ni cochée : rien n'y a été écrit.
            let label = match text(row, "label") {
                Some(label) => label,
                None if days.is_empty() => continue,
                None => "—",
            };
            rows.push(vec![
                cell(label),
                cell(day_list(&days)),
                cell(format!("{}/{length}", days.len())),
            ]);
        }
        if !rows.is_empty() {
            rows.insert(
                0,
                vec![cell(name), cell(&texts.tracker.days), cell(&texts.tracker.total)],
            );
        }
    }
    if !rows.is_empty() {
        out.push(Block::Table { header: true, rows });
    }
    out
}

/// Titre d'un encart de fichiers (#295) ; ses fichiers le suivent.
pub(crate) fn file_box_title(node: &Value) -> Option<Block> {
    own(node, "title").map(|title| left(vec![bold(title)]))
}

/// Expression d'un calcul ; son résultat, que seule l'interface sait calculer, vient des figures.
pub(crate) fn expression(node: &Value) -> Option<Inline> {
    own(node, "expr").map(code)
}

/// Blocs du livre pour un élément dont le contenu est dans ses attributs ; `None` : autre élément.
pub(crate) fn blocks(node: &Value, texts: &Texts) -> Option<Vec<Block>> {
    Some(match kind(node) {
        "ingredients" => ingredients(node, texts),
        "steps" => steps(node),
        "transcript" => transcript(node),
        "attachment" => attachment(node, texts),
        "pageLink" => card(own(node, "title").unwrap_or(&texts.page), "", ""),
        "embed" => card("", "", own(node, "url").unwrap_or_default()),
        "linkPreview" => link_preview(node),
        "calc" => expression(node).map(|e| left(vec![e])).into_iter().collect(),
        "tracker" => tracker(node, texts),
        "jiraIssue" => jira_issue(node),
        "jiraList" => jira_list(node, texts),
        "jiraBoard" => jira_board(node, texts),
        "githubIssue" => github_issue(node, texts),
        "githubPullRequests" => github_pulls(node, texts),
        "confluencePage" => confluence_page(node, texts),
        "confluenceList" => confluence_list(node, texts),
        _ => return None,
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::assemble::tests::{options, page};
    use crate::assemble::{assemble, AssembleOptions};
    use crate::compose::{compose, Output};
    use crate::convert::{document, Assets};
    use crate::figures::{figures, is_figure, Rendered, RenderedFigure};
    use inkoi_core::model::PageKind;
    use inkoi_core::SqliteStore;
    use serde_json::json;

    fn fixture() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/editor_blocks.json")).unwrap()
    }

    /// Textes que l'interface envoie pour un livre dans cette langue.
    pub(crate) fn texts(language: &str) -> Texts {
        serde_json::from_value(fixture()["texts"][language].clone()).unwrap()
    }

    fn said(inlines: &[Inline]) -> String {
        inlines
            .iter()
            .map(|i| match i {
                Inline::Text { text, .. } => text.clone(),
                Inline::Break => "\n".into(),
                Inline::Note { inlines } => said(inlines),
                Inline::IndexMark { .. } => String::new(),
            })
            .collect()
    }

    /// Ce qui se lit d'une suite de blocs, une ligne par bloc.
    fn read(blocks: &[Block]) -> String {
        blocks
            .iter()
            .map(|b| match b {
                Block::Paragraph { inlines, .. } | Block::Heading { inlines, .. } => said(inlines),
                Block::List { items, .. } => items.iter().map(|i| read(i)).collect::<Vec<_>>().join("\n"),
                Block::Quote { blocks } => read(blocks),
                Block::Code { text, title, caption } => [title, text, caption]
                    .into_iter()
                    .filter(|t| !t.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
                    .join("\n"),
                Block::Image { caption, alt, .. } => format!("{alt}\n{}", said(caption)),
                Block::Table { rows, .. } => {
                    let cells: Vec<String> = rows.iter().flatten().map(|c| read(c)).collect();
                    cells.join("\n")
                }
                Block::Columns { .. } | Block::Rule | Block::PageBreak => String::new(),
            })
            .collect::<Vec<_>>()
            .join("\n")
    }

    fn converted(node: &Value, language: &str) -> Vec<Block> {
        let mut assets = Assets::new(texts(language));
        document(&json!({ "type": "doc", "content": [node] }), &mut assets, &|_| None)
    }

    #[test]
    fn every_element_of_the_editor_is_written_drawn_or_left_out_on_purpose() {
        let fixture = fixture();
        let nodes = fixture["nodes"].as_object().unwrap();
        assert!(nodes.len() > 50);
        for (name, case) in nodes {
            let node = &case["node"];
            let written = read(&converted(node, "fr"));
            assert_eq!(written, case["book"].as_str().unwrap_or_default(), "{name}");
            assert_eq!(is_figure(node), case["figure"] == true, "{name}");
        }
    }

    #[test]
    fn a_task_ends_with_its_due_date() {
        for case in fixture()["tasks"].as_array().unwrap() {
            let node = json!({ "type": "taskList", "content": [
                { "type": "taskItem", "attrs": case["attrs"], "content": case["content"] }
            ] });
            for language in ["fr", "en", "sr"] {
                let written = read(&converted(&node, language));
                let expected = format!("☐ {}", case[language].as_str().unwrap());
                assert_eq!(written, expected.trim_end(), "{}", case["attrs"]);
            }
        }
    }

    #[test]
    fn dates_follow_the_language_of_the_book() {
        for case in fixture()["dates"].as_array().unwrap() {
            let node = json!({ "type": "paragraph", "content": [{ "type": "dateMention", "attrs": case["attrs"] }] });
            for language in ["fr", "en", "sr"] {
                assert_eq!(read(&converted(&node, language)), case[language].as_str().unwrap());
            }
        }
        // Illisible : telle qu'elle est écrite. Absente : rien.
        let date = |date: Value| {
            read(&converted(
                &json!({ "type": "dateMention", "attrs": { "date": date } }),
                "fr",
            ))
        };
        assert_eq!(date(json!("2026-13-45")), "2026-13-45");
        assert_eq!(date(json!("été 2026")), "été 2026");
        assert_eq!(date(Value::Null), "");
    }

    #[test]
    fn a_date_keeps_the_marks_of_its_sentence() {
        let date = json!({ "type": "dateMention", "attrs": { "date": "2026-03-12" },
            "marks": [{ "type": "bold" }, { "type": "italic" }] });
        let blocks = converted(
            &json!({ "type": "heading", "attrs": { "level": 1 }, "content": [date] }),
            "fr",
        );
        let Block::Heading { inlines, .. } = &blocks[0] else {
            panic!("{blocks:?}")
        };
        assert_eq!(inlines, &[styled("jeudi 12 mars 2026", true, true)]);
    }

    #[test]
    fn quantities_are_written_as_in_the_page() {
        let texts = texts("fr");
        for case in fixture()["quantities"].as_array().unwrap() {
            let (value, unit) = (case[0].as_f64().unwrap(), case[1].as_str().unwrap());
            assert_eq!(quantity(value, unit, &texts), case[2].as_str().unwrap(), "{case}");
        }
        assert_eq!(number(1_234_567.0, 0, &Texts::default()), "1234567");
        assert_eq!(number(1_234_567.25, 1, &super::tests::texts("en")), "1,234,567.3");
    }

    #[test]
    fn file_sizes_change_unit_as_in_the_page() {
        let texts = texts("fr");
        let size = |bytes: f64| size(bytes, &texts).unwrap_or_default();
        assert_eq!(size(0.0), "");
        assert_eq!(size(512.0), "512 o");
        assert_eq!(size(20_480.0), "20 Ko");
        assert_eq!(size(1_572_864.0), "1,5 Mo");
        // Au-delà des gigaoctets : pas d'unité inventée.
        assert_eq!(size(2048.0 * 1024.0 * 1024.0 * 1024.0), "2\u{a0}048 Go");
    }

    #[test]
    fn a_mood_grid_lists_the_days_of_each_level() {
        let mood = |month: &str| {
            json!({ "type": "tracker", "attrs": { "kind": "mood", "title": "", "month": month, "rows": [],
                "marks": { "mood": { "2026-02-01": 5, "2026-02-02": 5, "2026-02-04": 2, "2026-02-05": 9, "2026-03-01": 1 } } } })
        };
        assert_eq!(
            read(&converted(&mood("2026-02"), "fr")),
            "Humeur · février 2026\nHumeur\nJours\n5/5\n1–2\n2/5\n4\nMoy.\n4"
        );
        assert_eq!(read(&converted(&mood("2026-05"), "fr")), "Humeur · mai 2026");
    }

    #[test]
    fn a_card_never_read_keeps_its_reference() {
        for kind in ["jiraIssue", "githubIssue", "confluencePage"] {
            let card = |reference: &str| converted(&json!({ "type": kind, "attrs": { "reference": reference } }), "fr");
            assert_eq!(read(&card("PAY-1")), "PAY-1");
            assert_eq!(read(&card("https://acme.example/1")), "https://acme.example/1");
            assert!(card("").is_empty());
        }
    }

    #[test]
    fn a_link_shows_the_texts_the_page_shows() {
        let link = |layout: Value| {
            read(&converted(
                &json!({ "type": "linkPreview", "attrs": { "url": "https://exemple.org", "title": "Le mien",
                    "siteTitle": "Du site", "siteDescription": "Résumé", "layout": layout } }),
                "fr",
            ))
        };
        assert_eq!(link(Value::Null), "Le mien\nRésumé\nhttps://exemple.org");
        for layout in ["row", "player"] {
            assert_eq!(link(json!(layout)), "Le mien\nhttps://exemple.org");
        }
    }

    #[test]
    fn only_a_safe_address_is_a_link() {
        let link = |url: &str| match &converted(&json!({ "type": "embed", "attrs": { "url": url } }), "fr")[0] {
            Block::Paragraph { inlines, .. } => match &inlines[0] {
                Inline::Text { link, .. } => link.clone(),
                other => panic!("{other:?}"),
            },
            other => panic!("{other:?}"),
        };
        assert_eq!(link("https://exemple.org/a").as_deref(), Some("https://exemple.org/a"));
        assert_eq!(link("javascript:alert(1)"), None);
    }

    #[test]
    fn damaged_attributes_do_not_stop_the_book() {
        let kinds = [
            "ingredients",
            "steps",
            "transcript",
            "attachment",
            "fileBox",
            "pageLink",
            "embed",
            "linkPreview",
            "calc",
            "tracker",
            "jiraIssue",
            "jiraList",
            "jiraBoard",
            "githubIssue",
            "githubPullRequests",
            "confluencePage",
            "confluenceList",
            "dateMention",
        ];
        let odd = [
            json!(null),
            json!("x"),
            json!(-3),
            json!(1e300),
            json!([null, 4, {}]),
            json!({ "a": 1 }),
        ];
        let keys = [
            "items",
            "servings",
            "segments",
            "size",
            "name",
            "title",
            "url",
            "expr",
            "month",
            "rows",
            "marks",
            "issue",
            "result",
            "source",
            "page",
            "date",
            "time",
            "reference",
        ];
        for kind in kinds {
            converted(&json!({ "type": kind }), "fr");
            for value in &odd {
                let attrs: serde_json::Map<String, Value> =
                    keys.iter().map(|k| (k.to_string(), value.clone())).collect();
                converted(&json!({ "type": kind, "attrs": attrs }), "fr");
            }
        }
        // Sans les textes de l'interface non plus.
        for case in fixture()["nodes"].as_object().unwrap().values() {
            let doc = json!({ "type": "doc", "content": [case["node"]] });
            document(&doc, &mut Assets::default(), &|_| None);
        }
    }

    /// Tous les éléments, dans des colonnes, un bloc dépliant, une liste et une citation de bloc.
    #[test]
    fn the_book_holds_them_everywhere_and_composes() {
        let fixture = fixture();
        let nodes = fixture["nodes"].as_object().unwrap();
        let own = |name: &str| nodes[name]["node"].clone();
        let store = SqliteStore::open_in_memory().unwrap();
        let mut cited = own("steps");
        cited["attrs"]["blockId"] = json!("c");
        let mut code = own("codeBlock");
        code["attrs"]["blockId"] = json!("code");
        let mut task = own("taskItem");
        task["content"][0]["attrs"]["blockId"] = json!("tache");
        let source = page(
            &store,
            PageKind::Document,
            None,
            "Source",
            json!({ "type": "doc", "content": [cited, code, task] }),
        );
        let book = page(&store, PageKind::Book, None, "Livre", json!({ "language": "fr" }));
        let list = json!({ "type": "bulletList", "content": [{ "type": "listItem", "content": [own("calc"), own("tracker"), own("codeBlock"), own("taskList")] }] });
        let content = json!({ "type": "doc", "content": [
            { "type": "columns", "content": [
                { "type": "column", "content": [own("ingredients"), own("codeBlock")] },
                { "type": "column", "content": [own("dateMention"), own("databaseView")] },
            ]},
            { "type": "details", "content": [
                { "type": "detailsSummary", "content": [{ "type": "text", "text": "Plus" }] },
                { "type": "detailsContent", "content": [own("fileBox"), own("linkPreview"), own("codeBlock")] },
            ]},
            list,
            { "type": "blockRef", "attrs": { "pageId": source, "blockId": "c", "mode": "synced" } },
            { "type": "blockRef", "attrs": { "pageId": source, "blockId": "code", "mode": "synced" } },
            { "type": "blockRef", "attrs": { "pageId": source, "blockId": "tache", "mode": "synced" } },
            own("jiraList"), own("portfolioView"), { "type": "databaseView", "attrs": { "pageId": null } },
        ]});
        page(&store, PageKind::Document, Some(&book), "Un", content);

        let found = figures(&store, &book).unwrap();
        let kinds: Vec<&str> = found.iter().map(|f| kind(&f.block)).collect();
        assert_eq!(kinds, ["databaseView", "calc", "portfolioView"]);
        assert_eq!(found[1].block, json!({ "type": "calc", "attrs": { "expr": "2+3" } }));
        let rendered: Rendered = found
            .iter()
            .map(|f| {
                let figure = match kind(&f.block) {
                    "calc" => RenderedFigure {
                        result: "5".into(),
                        ..Default::default()
                    },
                    other => RenderedFigure {
                        text: format!("Phrase de {other}."),
                        ..Default::default()
                    },
                };
                (f.key.clone(), figure)
            })
            .collect();
        let options = AssembleOptions {
            figures: Some(rendered),
            ..options()
        };
        let (made, assets) = assemble(&store, &book, &options, &|_| None, &|_, _| {}, &|| false).unwrap();
        let written = read(&made.parts.iter().find(|p| p.title == "Un").unwrap().blocks);
        let code = nodes["codeBlock"]["book"].as_str().unwrap();
        let expected = [
            nodes["ingredients"]["book"].as_str().unwrap(),
            code,
            nodes["dateMention"]["book"].as_str().unwrap(),
            "Phrase de databaseView.",
            "Plus",
            nodes["fileBox"]["book"].as_str().unwrap(),
            nodes["linkPreview"]["book"].as_str().unwrap(),
            code,
            "2+3 = 5",
            nodes["tracker"]["book"].as_str().unwrap(),
            code,
            nodes["taskList"]["book"].as_str().unwrap(),
            nodes["steps"]["book"].as_str().unwrap(),
            code,
            nodes["taskItem"]["book"].as_str().unwrap(),
            nodes["jiraList"]["book"].as_str().unwrap(),
            "Phrase de portfolioView.",
        ];
        assert_eq!(written, expected.join("\n"));
        assert!(compose(&made, assets, Output::Pdf, "x").unwrap().pdf.is_some());
        crate::epub::epub(&made, Assets::default(), "x", chrono::Utc::now()).unwrap();
    }

    #[test]
    fn a_calculation_without_its_result_keeps_its_expression() {
        let node = json!({ "type": "calc", "attrs": { "expr": "2+3" } });
        assert_eq!(read(&converted(&node, "fr")), "2+3");
        let mut assets = Assets::default();
        let layout = crate::assemble::layout(&Default::default());
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(&store, PageKind::Book, None, "Livre", json!({}));
        page(
            &store,
            PageKind::Document,
            Some(&book),
            "Un",
            json!({ "type": "doc", "content": [node] }),
        );
        let key = figures(&store, &book).unwrap()[0].key.clone();
        let rendered = Rendered::from([(key, RenderedFigure::default())]);
        let mut figures = crate::figures::Figures::new(&rendered, &mut assets, &layout);
        assert_eq!(read(&figures.block(&node).into_iter().collect::<Vec<_>>()), "2+3");
    }
}
