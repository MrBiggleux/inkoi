//! Tâches matérialisées (#98) : table `tasks`, remplie à l'écriture des bases et des documents.
//!
//! Une tâche est une date d'une ligne de base, ou une date écrite dans un document (avec un
//! rappel, ou dans une case à cocher). Même extraction que l'interface (`agendaItems`,
//! `documentAgendaItems`), vérifiée par la suite de cas partagée `tests/fixtures/tasks_cases.json`.
//! L'agenda lit la table au lieu d'ouvrir toutes les pages, et les rappels se calculent ici, pour
//! sonner même fenêtre fermée (`src-tauri/src/reminders.rs`).

use chrono::{Duration, NaiveDate, NaiveDateTime};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::database::js_string;
use crate::error::Result;
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Une échéance (`AgendaItem` de l'interface, sans les tâches Jira). Titre vide : l'interface
/// affiche un titre par défaut traduit.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub page_id: String,
    /// Ligne de la base, ou identifiant de la date dans le document.
    pub row_id: String,
    /// Propriété date de la base, ou `mention` pour un document.
    pub property_id: String,
    pub title: String,
    /// `YYYY-MM-DD` ou `YYYY-MM-DDTHH:mm`, heure locale.
    pub date: String,
    /// `none`, minutes avant l'échéance (`0`, `5`, `15`, `60`, `1440`) ou `at:YYYY-MM-DDTHH:mm`.
    pub reminder: String,
    pub done: bool,
    /// Échéance d'une case à cocher (`task`) : priorité (`low`, `medium`, `high`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub priority: Option<String>,
    /// Indicateur posé sur la tâche.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub flagged: bool,
    /// Répétition (`daily`, `weekdays`, `weekly`, `monthly`, `yearly`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub repeat: Option<String>,
    /// Tâche écrite dans le contenu d'une ligne de base (ADR 0021 §5) : la ligne qui la porte.
    /// `row_id` est alors l'identifiant de la tâche dans ce contenu, comme dans un document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_row: Option<String>,
}

impl Task {
    /// Clé d'un rappel envoyé : change si la date ou le délai change (il sonne de nouveau). Une
    /// tâche du contenu d'une ligne y met sa ligne, devant son identifiant : deux lignes au
    /// contenu copié (ligne dupliquée) ont des tâches de mêmes identifiants, chacune son rappel.
    /// Les autres tâches gardent leur clé d'avant (`reminderKey` de l'interface, la même).
    pub fn reminder_key(&self) -> String {
        let row = match &self.source_row {
            Some(source) => format!("{source}/{}", self.row_id),
            None => self.row_id.clone(),
        };
        format!(
            "{}:{}:{}:{}:{}",
            self.page_id, row, self.property_id, self.date, self.reminder
        )
    }

    /// Moment local du rappel, `None` sans rappel.
    pub fn reminder_at(&self) -> Option<NaiveDateTime> {
        reminder_at(&self.date, &self.reminder)
    }
}

/// Heure du rappel d'une date sans heure.
const DEFAULT_HOUR: u32 = 9;

/// Moment local d'un rappel : date sans heure → 9 h, puis le délai en minutes avant.
pub fn reminder_at(date: &str, reminder: &str) -> Option<NaiveDateTime> {
    if reminder == "none" {
        return None;
    }
    // Moment choisi (« dans 1 heure », « personnalisé ») plutôt qu'un délai avant l'échéance.
    if let Some(at) = reminder.strip_prefix("at:") {
        return NaiveDateTime::parse_from_str(at, "%Y-%m-%dT%H:%M").ok();
    }
    let minutes: i64 = reminder.parse().ok()?;
    let at = if date.len() == 10 {
        NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .ok()?
            .and_hms_opt(DEFAULT_HOUR, 0, 0)?
    } else {
        NaiveDateTime::parse_from_str(date, "%Y-%m-%dT%H:%M")
            .or_else(|_| NaiveDateTime::parse_from_str(date, "%Y-%m-%dT%H:%M:%S"))
            .ok()?
    };
    Some(at - Duration::minutes(minutes))
}

/// Tâches d'une page, dans l'ordre de l'interface.
pub fn extract(page_id: &str, kind: &PageKind, content: &Value) -> Vec<Task> {
    extract_in(page_id, kind, content, None)
}

/// Tâches d'une page ; `day` est le jour d'un registre quotidien du bullet journal (#114), dont
/// les puces de tâches sans date prennent le jour (#116).
pub fn extract_in(page_id: &str, kind: &PageKind, content: &Value, day: Option<&str>) -> Vec<Task> {
    match kind {
        PageKind::Database => database_tasks(page_id, content),
        PageKind::Document => document_tasks(page_id, content, day),
        _ => Vec::new(),
    }
}

/// `isBulletTask` : puce de tâche à faire ou faite (ni migrée, ni planifiée, ni abandonnée).
fn is_bullet_task(node: &Value) -> bool {
    if str_of(node, "type") != Some("bulletEntry") {
        return false;
    }
    let attrs = node.get("attrs");
    let attr = |key: &str, default: &'static str| {
        attrs
            .and_then(|a| a.get(key))
            .and_then(Value::as_str)
            .unwrap_or(default)
            .to_owned()
    };
    attr("kind", "task") == "task" && matches!(attr("state", "open").as_str(), "open" | "done")
}

/// Une date renseignée dans le nœud ou ses descendants.
fn has_date(node: &Value) -> bool {
    (str_of(node, "type") == Some("dateMention")
        && node
            .get("attrs")
            .and_then(|a| str_of(a, "date"))
            .is_some_and(|d| !d.is_empty()))
        || children(node).iter().any(has_date)
}

/// `YYYY-MM-DD` valide (`isDay`).
fn is_day(value: &str) -> bool {
    NaiveDate::parse_from_str(value, "%Y-%m-%d").is_ok() && value.len() == 10
}

/// Jour d'un registre quotidien (`page_meta.appearance.bujo`, #114), comme `logDay`.
pub fn log_day(appearance: &Value) -> Option<String> {
    let bujo = appearance.get("bujo")?;
    if str_of(bujo, "kind") != Some("daily") {
        return None;
    }
    let period = str_of(bujo, "period")?;
    let valid = period.len() == 10 && NaiveDate::parse_from_str(period, "%Y-%m-%d").is_ok();
    valid.then(|| period.to_owned())
}

fn str_of<'a>(value: &'a Value, key: &str) -> Option<&'a str> {
    value.get(key).and_then(Value::as_str)
}

/// `agendaItems` : une tâche par date renseignée de chaque ligne, puis les tâches du contenu de
/// chaque ligne (ADR 0021 §5), avec la ligne pour source. Une ligne sans identifiant n'en donne
/// pas : rien ne pourrait l'ouvrir ni la cocher.
fn database_tasks(page_id: &str, content: &Value) -> Vec<Task> {
    let mut tasks = cell_tasks(page_id, content);
    let rows = content
        .get("rows")
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice);
    for row in rows {
        let (Some(id), Some(content)) = (str_of(row, "id"), row.get("content").filter(|c| c.is_object())) else {
            continue;
        };
        tasks.extend(row_content_tasks(page_id, id, content));
    }
    tasks
}

/// Tâches du contenu d'une ligne : celles d'un document (sans registre du jour), avec leur ligne.
pub(crate) fn row_content_tasks(page_id: &str, row_id: &str, content: &Value) -> Vec<Task> {
    let mut tasks = document_tasks(page_id, content, None);
    for task in &mut tasks {
        task.source_row = Some(row_id.to_owned());
    }
    tasks
}

/// Une tâche par date renseignée de chaque ligne (cellules).
fn cell_tasks(page_id: &str, content: &Value) -> Vec<Task> {
    let empty = Vec::new();
    let properties = content.get("properties").and_then(Value::as_array).unwrap_or(&empty);
    let rows = content.get("rows").and_then(Value::as_array).unwrap_or(&empty);
    let title = properties
        .iter()
        .find(|p| str_of(p, "type") == Some("title"))
        .or_else(|| properties.first())
        .and_then(|p| str_of(p, "id"));
    let dates: Vec<&Value> = properties
        .iter()
        .filter(|p| str_of(p, "type") == Some("date"))
        .collect();
    let mut tasks = Vec::new();
    for row in rows {
        let cells = row.get("cells");
        let cell = |id: &str| cells.and_then(|c| c.get(id)).filter(|v| !v.is_null());
        for property in &dates {
            let Some(id) = str_of(property, "id") else { continue };
            let Some(date) = cell(id).and_then(Value::as_str).filter(|d| !d.is_empty()) else {
                continue;
            };
            tasks.push(Task {
                page_id: page_id.to_owned(),
                row_id: str_of(row, "id").unwrap_or_default().to_owned(),
                property_id: id.to_owned(),
                title: title.and_then(cell).map(js_string).unwrap_or_default(),
                date: date.to_owned(),
                reminder: str_of(property, "reminder").unwrap_or("none").to_owned(),
                done: row_done(properties, cells),
                ..Task::default()
            });
        }
    }
    tasks
}

/// `isRowDone` : une case cochée, ou une option « terminé » choisie.
fn row_done(properties: &[Value], cells: Option<&Value>) -> bool {
    properties.iter().any(|p| {
        let Some(value) = str_of(p, "id").and_then(|id| cells.and_then(|c| c.get(id))) else {
            return false;
        };
        match str_of(p, "type") {
            Some("checkbox") => *value == Value::Bool(true),
            Some("select") => p
                .get("options")
                .and_then(Value::as_array)
                .and_then(|options| options.iter().find(|o| o.get("id") == Some(value)))
                .is_some_and(|o| o.get("done") == Some(&Value::Bool(true))),
            _ => false,
        }
    })
}

/// `blockText` : texte d'un bloc sans ses dates.
fn block_text(node: &Value) -> String {
    match str_of(node, "type") {
        Some("text") => str_of(node, "text").unwrap_or_default().to_owned(),
        Some("dateMention") => String::new(),
        Some("pageMention") => node
            .get("attrs")
            .and_then(|a| a.get("title"))
            .filter(|v| !v.is_null())
            .map(js_string)
            .unwrap_or_default(),
        Some("personMention") => format!(
            "@{}",
            node.get("attrs")
                .and_then(|a| a.get("name"))
                .filter(|v| !v.is_null())
                .map(js_string)
                .unwrap_or_default()
        ),
        _ => children(node).iter().map(block_text).collect(),
    }
}

/// Blocs « carte » et, dans l'ordre, leurs attributs qui peuvent nommer la tâche qui ne contient
/// qu'eux (`CARD_TITLES` de `src/lib/tasks.ts`) : un lien affiché en aperçu dans une tâche laisse
/// sa première ligne vide au-dessus de la carte.
const CARD_TITLES: &[(&str, &[&str])] = &[
    ("linkPreview", &["title", "siteTitle", "url"]),
    ("pageLink", &["title"]),
    ("jiraIssue", &["reference"]),
    ("githubIssue", &["title"]),
    ("confluencePage", &["title", "reference"]),
];

/// `taskTitle` : titre d'une case à cocher, sa ligne, sinon le titre (ou l'adresse) de sa première
/// carte.
fn task_title(node: &Value) -> String {
    let line = children(node).iter().find(|c| str_of(c, "type") == Some("paragraph"));
    let text = collapse_spaces(&line.map(block_text).unwrap_or_default());
    if !text.is_empty() {
        return text;
    }
    for child in children(node) {
        let attrs = CARD_TITLES
            .iter()
            .find(|(kind, _)| str_of(child, "type") == Some(kind))
            .map_or(&[][..], |(_, attrs)| attrs);
        for attr in attrs {
            let value = child.get("attrs").and_then(|a| str_of(a, attr)).map(collapse_spaces);
            if let Some(value) = value.filter(|v| !v.is_empty()) {
                return value;
            }
        }
    }
    String::new()
}

fn children(node: &Value) -> &[Value] {
    node.get("content").and_then(Value::as_array).map_or(&[], Vec::as_slice)
}

/// `.replace(/\s+/g, ' ').trim()`.
fn collapse_spaces(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `documentAgendaItems` : dates avec rappel, et dates écrites dans une tâche (case à cocher ou
/// puce de tâche du bullet journal, faite = cochée). Dans le registre d'un jour, une puce de tâche
/// sans date prend ce jour (`bullet:<rang>`, #116).
fn document_tasks(page_id: &str, content: &Value, day: Option<&str>) -> Vec<Task> {
    struct Walk<'a> {
        page_id: &'a str,
        day: Option<&'a str>,
        bullets: usize,
        out: Vec<Task>,
    }
    fn visit(node: &Value, task: Option<&Value>, block: Option<&Value>, w: &mut Walk) {
        if !node.is_object() {
            return;
        }
        let bullet = is_bullet_task(node);
        let in_task = if str_of(node, "type") == Some("taskItem") || bullet {
            Some(node)
        } else {
            task
        };
        let text_block = if children(node)
            .iter()
            .any(|c| matches!(str_of(c, "type"), Some("text" | "dateMention")))
        {
            Some(node)
        } else {
            block
        };
        if bullet {
            let rank = w.bullets;
            w.bullets += 1;
            let line = children(node).iter().find(|c| str_of(c, "type") == Some("paragraph"));
            let title = collapse_spaces(&line.map(block_text).unwrap_or_default());
            let day = w.day.filter(|_| !title.is_empty() && !line.is_some_and(has_date));
            if let Some(day) = day {
                w.out.push(Task {
                    page_id: w.page_id.to_owned(),
                    row_id: format!("bullet:{rank}"),
                    property_id: "bullet".into(),
                    title,
                    date: day.to_owned(),
                    reminder: "none".into(),
                    done: str_of(node.get("attrs").unwrap_or(&Value::Null), "state") == Some("done"),
                    ..Task::default()
                });
            }
        }
        // Échéance posée sur la case à cocher (attributs du bloc, détails de la tâche).
        if str_of(node, "type") == Some("taskItem") {
            let attrs = node.get("attrs").cloned().unwrap_or(Value::Null);
            let due = str_of(&attrs, "due").filter(|d| is_day(d));
            let id = attrs
                .get("id")
                .filter(|v| !v.is_null())
                .map(js_string)
                .unwrap_or_default();
            if let (Some(due), false) = (due, id.is_empty()) {
                let time = str_of(&attrs, "time")
                    .filter(|t| t.len() == 5 && t.as_bytes()[2] == b':')
                    .map(|t| format!("T{t}"))
                    .unwrap_or_default();
                let one_of = |key: &str, allowed: &[&str]| {
                    str_of(&attrs, key).filter(|v| allowed.contains(v)).map(str::to_owned)
                };
                w.out.push(Task {
                    page_id: w.page_id.to_owned(),
                    row_id: id,
                    property_id: "task".into(),
                    title: task_title(node),
                    date: format!("{due}{time}"),
                    reminder: str_of(&attrs, "reminder").unwrap_or("none").to_owned(),
                    done: attrs.get("checked") == Some(&Value::Bool(true)),
                    priority: one_of("priority", &["low", "medium", "high"]),
                    flagged: attrs.get("flagged") == Some(&Value::Bool(true)),
                    repeat: one_of("repeat", &["daily", "weekdays", "weekly", "monthly", "yearly"]),
                    ..Task::default()
                });
            }
        }
        if str_of(node, "type") == Some("dateMention") {
            let attrs = node.get("attrs").cloned().unwrap_or(Value::Null);
            if let Some(date) = str_of(&attrs, "date").filter(|d| !d.is_empty()) {
                let reminder = str_of(&attrs, "reminder").unwrap_or("none");
                if reminder != "none" || in_task.is_some() {
                    let time = str_of(&attrs, "time")
                        .filter(|t| !t.is_empty())
                        .map(|t| format!("T{t}"))
                        .unwrap_or_default();
                    let done = match in_task {
                        Some(task) if str_of(task, "type") == Some("taskItem") => {
                            task.get("attrs").and_then(|a| a.get("checked")) == Some(&Value::Bool(true))
                        }
                        Some(task) => str_of(task.get("attrs").unwrap_or(&Value::Null), "state") == Some("done"),
                        None => attrs.get("done") == Some(&Value::Bool(true)),
                    };
                    w.out.push(Task {
                        page_id: w.page_id.to_owned(),
                        row_id: attrs
                            .get("id")
                            .filter(|v| !v.is_null())
                            .map(js_string)
                            .unwrap_or_default(),
                        property_id: "mention".into(),
                        title: collapse_spaces(&block.map(block_text).unwrap_or_default()),
                        date: format!("{date}{time}"),
                        reminder: reminder.to_owned(),
                        done,
                        ..Task::default()
                    });
                }
            }
        }
        for child in children(node) {
            visit(child, in_task, text_block, w);
        }
    }
    let mut walk = Walk {
        page_id,
        day,
        bullets: 0,
        out: Vec::new(),
    };
    visit(content, None, None, &mut walk);
    walk.out.retain(|t| !t.row_id.is_empty());
    walk.out
}

/// Migration n° 9 : tâches, rappels envoyés (repris de la liste de l'interface, pour ne pas
/// sonner deux fois), et le recalcul des tâches des pages existantes à l'ouverture.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE tasks (
        page_id      TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        seq          INTEGER NOT NULL,
        row_id       TEXT NOT NULL,
        property_id  TEXT NOT NULL,
        title        TEXT NOT NULL,
        date         TEXT NOT NULL,
        reminder     TEXT NOT NULL,
        done         INTEGER NOT NULL,
        PRIMARY KEY (page_id, seq)
    ) WITHOUT ROWID;
    CREATE INDEX tasks_date ON tasks(date);
    CREATE TABLE reminders_fired (
        key       TEXT PRIMARY KEY,
        fired_at  TEXT NOT NULL
    ) WITHOUT ROWID;
    INSERT OR IGNORE INTO reminders_fired (key, fired_at)
        SELECT j.value, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        FROM settings s, json_each(s.value) j
        WHERE s.key = 'reminders.fired' AND json_valid(s.value) AND j.type = 'text';
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.tasksReindex', 'true');
"#;

/// Migration des détails d'une tâche : priorité, indicateur, répétition (cases à cocher), index
/// des rappels (ceux à un moment choisi, `at:…`, s'y lisent par intervalle), et recalcul des tâches à l'ouverture.
pub(crate) const MIGRATION_DETAILS: &str = r#"
    ALTER TABLE tasks ADD COLUMN priority TEXT;
    ALTER TABLE tasks ADD COLUMN flagged INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE tasks ADD COLUMN repeat TEXT;
    CREATE INDEX tasks_reminder ON tasks(reminder);
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.tasksReindex', 'true');
"#;

pub(crate) const REINDEX_KEY: &str = "core.tasksReindex";

/// Migration n° 26 (ADR 0021 §5, lot R1.4) : les tâches du contenu des lignes. Ajout seulement :
/// la ligne qui porte une tâche (`source_row`, vide pour les autres), un index pour réécrire les
/// tâches d'une seule ligne, et le calcul de celles des bases existantes au premier lancement
/// ([`SqliteStore::reindex_row_tasks_if_needed`]).
pub(crate) const MIGRATION_ROWS: &str = r#"
    ALTER TABLE tasks ADD COLUMN source_row TEXT;
    CREATE INDEX tasks_source_row ON tasks(page_id, source_row) WHERE source_row IS NOT NULL;
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.rowTasks', 'true');
"#;

pub(crate) const ROW_TASKS_KEY: &str = "core.rowTasks";

/// Un rappel à envoyer, avec sa clé à marquer ensuite (`mark_reminders_fired`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DueReminder {
    #[serde(flatten)]
    pub task: Task,
    pub key: String,
    /// Titre de la page (corps de la notification).
    pub page_title: String,
}

impl SqliteStore {
    /// Remplace les tâches d'une page par celles de son contenu (dans la transaction qui l'écrit).
    pub(crate) fn index_tasks(&self, page_id: &str, kind: &PageKind, content: &Value) -> Result<()> {
        self.conn.execute("DELETE FROM tasks WHERE page_id = ?1", [page_id])?;
        // Registre d'un jour (#114) : ses puces sans date en prennent le jour (#116).
        let day = if *kind == PageKind::Document {
            self.log_day_of(page_id)?
        } else {
            None
        };
        self.insert_tasks(page_id, 0, &extract_in(page_id, kind, content, day.as_deref()))
    }

    /// Écrit `tasks` pour la page, numérotées à partir de `first`.
    fn insert_tasks(&self, page_id: &str, first: i64, tasks: &[Task]) -> Result<()> {
        let mut insert = self.conn.prepare_cached(
            "INSERT INTO tasks (page_id, seq, row_id, property_id, title, date, reminder, done,
                                priority, flagged, repeat, source_row)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
        )?;
        for (seq, task) in (first..).zip(tasks) {
            insert.execute(params![
                page_id,
                seq,
                task.row_id,
                task.property_id,
                task.title,
                task.date,
                task.reminder,
                task.done,
                task.priority,
                task.flagged,
                task.repeat,
                task.source_row
            ])?;
        }
        Ok(())
    }

    /// Remplace les tâches du contenu d'une seule ligne (`set_row_content`), sans relire le contenu
    /// des autres lignes ni les cellules de la base (ADR 0021 §5). Dans la transaction qui l'écrit.
    pub(crate) fn index_row_tasks(&self, page_id: &str, row_id: &str, content: Option<&Value>) -> Result<()> {
        self.conn.execute(
            "DELETE FROM tasks INDEXED BY tasks_source_row WHERE page_id = ?1 AND source_row = ?2",
            params![page_id, row_id],
        )?;
        let tasks = content
            .map(|c| row_content_tasks(page_id, row_id, c))
            .unwrap_or_default();
        if tasks.is_empty() {
            return Ok(());
        }
        let next: i64 = self.conn.query_row(
            "SELECT COALESCE(MAX(seq), -1) + 1 FROM tasks WHERE page_id = ?1",
            [page_id],
            |r| r.get(0),
        )?;
        self.insert_tasks(page_id, next, &tasks)
    }

    /// Après la migration n° 26 : les tâches des bases dont une ligne a un contenu, une fois, en
    /// une transaction. Trouvées par `db_rows` (et les bases gardées entières dans leur JSON), sans
    /// parcourir les autres pages.
    pub(crate) fn reindex_row_tasks_if_needed(&self) -> Result<()> {
        if self.get_setting(ROW_TASKS_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s.conn.prepare(
                    "SELECT DISTINCT page_id FROM db_rows WHERE content IS NOT NULL
                     UNION
                     SELECT id FROM pages
                     WHERE kind = 'database' AND instr(content, '\"content\"') > 0",
                )?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                s.reindex_tasks(&id)?;
            }
            s.conn.execute("DELETE FROM settings WHERE key = ?1", [ROW_TASKS_KEY])?;
            Ok(())
        })
    }

    /// Jour du registre quotidien d'une page (`log_day` de ses métadonnées), sinon `None`.
    pub(crate) fn log_day_of(&self, page_id: &str) -> Result<Option<String>> {
        let appearance: Option<String> = self
            .conn
            .query_row("SELECT appearance FROM page_meta WHERE page_id = ?1", [page_id], |r| {
                r.get(0)
            })
            .optional()?
            .flatten();
        Ok(appearance
            .and_then(|a| serde_json::from_str::<Value>(&a).ok())
            .and_then(|a| log_day(&a)))
    }

    /// Recalcule les tâches d'une page depuis son contenu enregistré (restauration). Un contenu
    /// illisible n'a pas de tâches.
    pub(crate) fn reindex_tasks(&self, page_id: &str) -> Result<()> {
        match self.get_page_stored(page_id) {
            Ok(page) => self.index_tasks(page_id, &page.kind, &page.content),
            Err(crate::CoreError::CorruptContent(_)) => {
                self.conn.execute("DELETE FROM tasks WHERE page_id = ?1", [page_id])?;
                Ok(())
            }
            Err(e) => Err(e),
        }
    }

    /// Après la migration n° 9 : tâches de toutes les bases et de tous les documents, une fois.
    pub(crate) fn reindex_tasks_if_needed(&self) -> Result<()> {
        if self.get_setting(REINDEX_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s
                    .conn
                    .prepare("SELECT id FROM pages WHERE kind IN ('database', 'document')")?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                s.reindex_tasks(&id)?;
            }
            s.conn.execute("DELETE FROM settings WHERE key = ?1", [REINDEX_KEY])?;
            Ok(())
        })
    }

    /// Toutes les tâches, par date (agenda, accueil, panneau Tâches).
    pub fn list_tasks(&self) -> Result<Vec<Task>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT page_id, row_id, property_id, title, date, reminder, done, priority, flagged, repeat,
                    source_row
             FROM tasks ORDER BY date, page_id, seq",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(Task {
                page_id: r.get(0)?,
                row_id: r.get(1)?,
                property_id: r.get(2)?,
                title: r.get(3)?,
                date: r.get(4)?,
                reminder: r.get(5)?,
                done: r.get(6)?,
                priority: r.get(7)?,
                flagged: r.get(8)?,
                repeat: r.get(9)?,
                source_row: r.get(10)?,
            })
        })?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Rappels à envoyer à l'heure locale `now` : échus depuis moins d'un jour, tâche non
    /// terminée, pas encore envoyés. Lus par l'index des dates, sur trois jours autour de `now`.
    pub fn due_reminders(&self, now: NaiveDateTime) -> Result<Vec<DueReminder>> {
        let from = (now - Duration::days(1)).format("%Y-%m-%d").to_string();
        let to = (now + Duration::days(2)).format("%Y-%m-%dT99").to_string();
        let mut stmt = self.conn.prepare_cached(
            // Rappels avant l'échéance (par l'index des dates), puis rappels à un moment choisi
            // (`at:…`, par l'index des rappels), dédoublonnés par leur clé plus bas.
            "SELECT * FROM (
                 SELECT t.page_id, t.row_id, t.property_id, t.title, t.date, t.reminder, p.title,
                        t.source_row
                 FROM tasks t JOIN pages p ON p.id = t.page_id
                 WHERE t.date >= ?1 AND t.date <= ?2 AND t.done = 0 AND t.reminder <> 'none'
                 UNION
                 SELECT t.page_id, t.row_id, t.property_id, t.title, t.date, t.reminder, p.title,
                        t.source_row
                 FROM tasks t JOIN pages p ON p.id = t.page_id
                 WHERE t.reminder >= 'at:' || ?1 AND t.reminder <= 'at:' || ?2 AND t.done = 0
             ) ORDER BY 5, 1",
        )?;
        let tasks = stmt.query_map(params![from, to], |r| {
            Ok((
                Task {
                    page_id: r.get(0)?,
                    row_id: r.get(1)?,
                    property_id: r.get(2)?,
                    title: r.get(3)?,
                    date: r.get(4)?,
                    reminder: r.get(5)?,
                    done: false,
                    source_row: r.get(7)?,
                    ..Task::default()
                },
                r.get::<_, String>(6)?,
            ))
        })?;
        let mut fired = self
            .conn
            .prepare_cached("SELECT 1 FROM reminders_fired WHERE key = ?1")?;
        let mut due = Vec::new();
        for row in tasks {
            let (task, page_title) = row?;
            let Some(at) = task.reminder_at() else { continue };
            if at > now || now - at >= Duration::hours(24) {
                continue;
            }
            let key = task.reminder_key();
            if fired.exists([&key])? {
                continue;
            }
            due.push(DueReminder { task, key, page_title });
        }
        Ok(due)
    }

    /// Note les rappels envoyés ; ceux de plus de 30 jours sont oubliés.
    pub fn mark_reminders_fired(&self, keys: &[String], now: chrono::DateTime<chrono::Utc>) -> Result<()> {
        self.transaction(|s| {
            let stamp = now.to_rfc3339();
            let mut insert = s
                .conn
                .prepare_cached("INSERT OR REPLACE INTO reminders_fired (key, fired_at) VALUES (?1, ?2)")?;
            for key in keys {
                insert.execute(params![key, stamp])?;
            }
            let limit = (now - Duration::days(30)).to_rfc3339();
            s.conn
                .execute("DELETE FROM reminders_fired WHERE fired_at < ?1", [limit])?;
            Ok(())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};

    fn suite() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/tasks_cases.json")).unwrap()
    }

    fn expected(case: &Value) -> Vec<Task> {
        serde_json::from_value(case["expected"].clone()).unwrap()
    }

    #[test]
    fn shared_cases_match_the_interface() {
        let suite = suite();
        for (name, kind) in [
            ("database", PageKind::Database),
            ("document", PageKind::Document),
            ("taskDetails", PageKind::Document),
            ("cardTasks", PageKind::Document),
        ] {
            let case = &suite[name];
            let page = case["pageId"].as_str().unwrap();
            assert_eq!(extract(page, &kind, &case["content"]), expected(case), "{name}");
        }
        // Puces du bullet journal (#116) : avec le jour du registre, puis sans.
        let case = &suite["bulletLog"];
        let page = case["pageId"].as_str().unwrap();
        let day = case["day"].as_str();
        assert_eq!(
            extract_in(page, &PageKind::Document, &case["content"], day),
            expected(case)
        );
        let without: Vec<Task> = serde_json::from_value(case["expectedWithoutDay"].clone()).unwrap();
        assert_eq!(extract(page, &PageKind::Document, &case["content"]), without);
        for case in suite["reminders"]["cases"].as_array().unwrap() {
            let at = reminder_at(case["date"].as_str().unwrap(), case["reminder"].as_str().unwrap());
            let expected = case["at"]
                .as_str()
                .map(|s| NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap());
            assert_eq!(at, expected, "{case}");
        }
    }

    fn page(store: &SqliteStore, kind: PageKind, content: &Value) -> String {
        let id = store
            .create_page(NewPage {
                parent_id: None,
                title: "Page".into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id;
        store
            .update_page(
                &id,
                PagePatch {
                    content: Some(content.clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        id
    }

    #[test]
    fn bullet_tasks_take_the_day_of_their_daily_log() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let log = page(&store, PageKind::Document, &suite["bulletLog"]["content"]);
        let rows = |store: &SqliteStore| -> Vec<String> {
            store.list_tasks().unwrap().into_iter().map(|t| t.row_id).collect()
        };
        // Page ordinaire : seules les puces datées sont des tâches.
        assert_eq!(rows(&store), ["m8", "m7"]);
        // Devenue registre du 23 novembre (#114) : ses puces sans date en prennent le jour.
        let mark = |day: Option<&str>| {
            store
                .update_page_meta(
                    &log,
                    crate::model::PageMetaPatch {
                        appearance: Some(day.map(|d| serde_json::json!({ "bujo": { "kind": "daily", "period": d } }))),
                        ..Default::default()
                    },
                )
                .unwrap();
        };
        mark(Some("2026-11-23"));
        assert_eq!(
            rows(&store),
            ["bullet:0", "bullet:1", "bullet:4", "bullet:5", "m8", "m7"]
        );
        // Une écriture du contenu garde le jour du registre.
        store
            .update_page(
                &log,
                PagePatch {
                    content: Some(suite["bulletLog"]["content"].clone()),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(store.list_tasks().unwrap().len(), 6);
        mark(None);
        assert_eq!(rows(&store), ["m8", "m7"]);
    }

    fn at(s: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M").unwrap()
    }

    #[test]
    fn tasks_follow_writes_and_reminders_fire_once() {
        let suite = suite();
        let store = SqliteStore::open_in_memory().unwrap();
        let base = page(&store, PageKind::Database, &suite["database"]["content"]);
        let doc = page(&store, PageKind::Document, &suite["document"]["content"]);
        let tasks = store.list_tasks().unwrap();
        // Base : quatre dates de cellules et trois tâches du contenu de ses lignes (ADR 0021 §5).
        assert_eq!(tasks.len(), 7 + 5);
        assert!(tasks.windows(2).all(|w| w[0].date <= w[1].date), "triées par date");

        // 20 novembre 2026, 9 h : rappel de la ligne « a » (8 h 45) et de « Appeler Lou »
        // (9 h 15 − 60 min = 8 h 15). Les tâches faites ne sonnent pas.
        let now = at("2026-11-20T09:00");
        let due = store.due_reminders(now).unwrap();
        let titles: Vec<_> = due.iter().map(|d| d.task.title.as_str()).collect();
        assert_eq!(titles, ["Rendre le devis", "Appeler Lou"]);
        store
            .mark_reminders_fired(
                &due.iter().map(|d| d.key.clone()).collect::<Vec<_>>(),
                chrono::Utc::now(),
            )
            .unwrap();
        assert!(store.due_reminders(now).unwrap().is_empty(), "déjà envoyés");
        // Plus d'un jour après : trop tard pour sonner.
        assert!(store
            .due_reminders(at("2026-11-21T09:00"))
            .unwrap()
            .iter()
            .all(|d| d.task.date != "2026-11-20"));

        // Corbeille : les tâches partent avec la page et reviennent avec elle.
        store.trash_page(&doc).unwrap();
        assert_eq!(store.list_tasks().unwrap().len(), 7);
        store.trash_restore(&doc, None).unwrap();
        assert_eq!(store.list_tasks().unwrap().len(), 12);
        // Une ligne cochée n'est plus à rappeler.
        let mut content = store.get_page(&base).unwrap().content;
        content["rows"][0]["cells"]["c"] = Value::Bool(true);
        store
            .update_page(
                &base,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        assert!(store
            .list_tasks()
            .unwrap()
            .iter()
            .filter(|t| t.row_id == "a")
            .all(|t| t.done));
    }

    // --- Tâches du contenu d'une ligne (ADR 0021 §5, lot R1.4) ---------------------------------

    fn checkbox(id: &str, due: &str, checked: bool, text: &str) -> Value {
        serde_json::json!({ "type": "taskList", "content": [{
            "type": "taskItem",
            "attrs": { "id": id, "due": due, "checked": checked },
            "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }],
        }] })
    }

    fn sheet(blocks: Vec<Value>) -> Value {
        serde_json::json!({ "type": "doc", "content": blocks })
    }

    fn rows_base() -> Value {
        serde_json::json!({
            "properties": [
                { "id": "t", "name": "Nom", "type": "title" },
                { "id": "d", "name": "Échéance", "type": "date" },
            ],
            "rows": [
                { "id": "r1", "cells": { "t": "Potager", "d": "2026-12-01" } },
                { "id": "r2", "cells": { "t": "Lectures" } },
            ],
            "views": [],
        })
    }

    /// Tâches de la base, par (ligne source, identifiant, fait).
    fn row_tasks(store: &SqliteStore, base: &str) -> Vec<(Option<String>, String, bool)> {
        let mut tasks: Vec<_> = store
            .list_tasks()
            .unwrap()
            .into_iter()
            .filter(|t| t.page_id == base)
            .map(|t| (t.source_row, t.row_id, t.done))
            .collect();
        tasks.sort();
        tasks
    }

    fn some(row: &str, id: &str, done: bool) -> (Option<String>, String, bool) {
        (Some(row.into()), id.into(), done)
    }

    /// Ajout, coche, suppression de la ligne, suppression de la base.
    #[test]
    fn a_row_content_brings_its_tasks_with_its_row() {
        let store = SqliteStore::open_in_memory().unwrap();
        let base = page(&store, PageKind::Database, &rows_base());
        let cell = (None, "r1".to_owned(), false);
        assert_eq!(row_tasks(&store, &base), std::slice::from_ref(&cell));

        // Ajout : une case à cocher datée dans la fiche de r2.
        store
            .set_row_content(
                &base,
                "r2",
                Some(sheet(vec![checkbox("t1", "2026-12-03", false, "Rendre")])),
            )
            .unwrap();
        assert_eq!(row_tasks(&store, &base), [cell.clone(), some("r2", "t1", false)]);
        let task = store
            .list_tasks()
            .unwrap()
            .into_iter()
            .find(|t| t.row_id == "t1")
            .unwrap();
        assert_eq!((task.title.as_str(), task.date.as_str()), ("Rendre", "2026-12-03"));

        // Coche : le contenu de la ligne réécrit, la tâche faite.
        store
            .set_row_content(
                &base,
                "r2",
                Some(sheet(vec![checkbox("t1", "2026-12-03", true, "Rendre")])),
            )
            .unwrap();
        assert_eq!(row_tasks(&store, &base), [cell.clone(), some("r2", "t1", true)]);

        // La base enregistrée par l'interface (lignes sans leur contenu) : la tâche reste.
        let mut light = rows_base();
        light["rows"][0]["cells"]["t"] = Value::from("Potager du nord");
        store
            .update_page(
                &base,
                PagePatch {
                    content: Some(light),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(row_tasks(&store, &base), [cell.clone(), some("r2", "t1", true)]);

        // Suppression de la ligne : sa tâche part avec elle.
        let mut without = rows_base();
        without["rows"].as_array_mut().unwrap().remove(1);
        store
            .update_page(
                &base,
                PagePatch {
                    content: Some(without),
                    ..Default::default()
                },
            )
            .unwrap();
        assert_eq!(row_tasks(&store, &base), [cell]);

        // Suppression de la base : plus aucune tâche, à la corbeille comme pour de bon.
        store
            .set_row_content(
                &base,
                "r1",
                Some(sheet(vec![checkbox("t2", "2026-12-04", false, "Semer")])),
            )
            .unwrap();
        assert_eq!(row_tasks(&store, &base).len(), 2);
        store.trash_page(&base).unwrap();
        assert!(row_tasks(&store, &base).is_empty());
        store.trash_restore(&base, None).unwrap();
        assert_eq!(row_tasks(&store, &base).len(), 2, "revenues avec la base");
        store.trash_page(&base).unwrap();
        store.trash_delete(&base).unwrap();
        assert!(row_tasks(&store, &base).is_empty());
    }

    /// Écrire le contenu d'une ligne ne touche que ses tâches : celles des autres lignes et des
    /// cellules restent, sans être recalculées. Même résultat que si la base était relue.
    #[test]
    fn writing_one_row_content_only_touches_its_tasks() {
        let store = SqliteStore::open_in_memory().unwrap();
        let base = page(&store, PageKind::Database, &rows_base());
        store
            .set_row_content(&base, "r1", Some(sheet(vec![checkbox("a", "2026-12-02", false, "Un")])))
            .unwrap();
        store
            .set_row_content(
                &base,
                "r2",
                Some(sheet(vec![checkbox("b", "2026-12-03", false, "Deux")])),
            )
            .unwrap();
        // Une tâche ajoutée à la main pour la base, hors de toute ligne : une écriture ciblée ne
        // la recalcule pas (une relecture de la base l'effacerait).
        store
            .conn
            .execute(
                "UPDATE tasks SET title = 'gardé tel quel' WHERE page_id = ?1 AND row_id = 'a'",
                [&base],
            )
            .unwrap();
        store
            .set_row_content(
                &base,
                "r2",
                Some(sheet(vec![checkbox("c", "2026-12-05", false, "Trois")])),
            )
            .unwrap();
        let tasks = store.list_tasks().unwrap();
        assert!(tasks.iter().any(|t| t.row_id == "a" && t.title == "gardé tel quel"));
        assert!(!tasks.iter().any(|t| t.row_id == "b"));
        assert_eq!(
            row_tasks(&store, &base),
            [
                (None, "r1".to_owned(), false),
                some("r1", "a", false),
                some("r2", "c", false)
            ]
        );
        // Contenu effacé : la ligne n'a plus de tâche.
        store.set_row_content(&base, "r2", None).unwrap();
        assert_eq!(row_tasks(&store, &base).len(), 2);
        // Relue en entier, la base donne les mêmes tâches (au titre près, remis par la relecture).
        let before = row_tasks(&store, &base);
        store.reindex_tasks(&base).unwrap();
        assert_eq!(row_tasks(&store, &base), before);
    }

    /// Lignes au même identifiant (inhabituelles) : la base est relue, rien ne se perd.
    #[test]
    fn rows_sharing_an_id_keep_the_tasks_of_both() {
        let store = SqliteStore::open_in_memory().unwrap();
        let mut content = rows_base();
        content["rows"] = serde_json::json!([
            { "id": "r1", "cells": { "t": "Un" }, "content": sheet(vec![checkbox("a", "2026-12-02", false, "A")]) },
            { "id": "r1", "cells": { "t": "Deux" }, "content": sheet(vec![checkbox("b", "2026-12-03", false, "B")]) },
        ]);
        let base = page(&store, PageKind::Database, &content);
        store
            .set_row_content(&base, "r1", Some(sheet(vec![checkbox("c", "2026-12-04", false, "C")])))
            .unwrap();
        assert_eq!(
            row_tasks(&store, &base),
            [some("r1", "b", false), some("r1", "c", false)]
        );
    }

    /// Relecture de la PR 511, point 7 : une ligne dupliquée porte des tâches de mêmes
    /// identifiants. Chacune a son rappel, qui dit sa ligne (`DueReminder`, puis `ReminderEvent`),
    /// et sonne une fois. Les tâches hors des fiches gardent leur clé d'avant.
    #[test]
    fn tasks_of_a_duplicated_row_each_have_their_reminder() {
        let store = SqliteStore::open_in_memory().unwrap();
        let base = page(&store, PageKind::Database, &rows_base());
        let mut task = checkbox("t1", "2026-12-03", false, "Rendre");
        task["content"][0]["attrs"]["reminder"] = Value::from("15");
        for row in ["r1", "r2"] {
            store
                .set_row_content(&base, row, Some(sheet(vec![task.clone()])))
                .unwrap();
        }
        let due = store.due_reminders(at("2026-12-03T08:50")).unwrap();
        let mut seen: Vec<_> = due.iter().map(|d| (d.task.source_row.clone(), d.key.clone())).collect();
        seen.sort();
        assert_eq!(
            seen,
            [
                (Some("r1".into()), format!("{base}:r1/t1:task:2026-12-03:15")),
                (Some("r2".into()), format!("{base}:r2/t1:task:2026-12-03:15")),
            ]
        );
        // Le rappel de r1 envoyé : celui de r2 sonne encore.
        store
            .mark_reminders_fired(&[seen[0].1.clone()], chrono::Utc::now())
            .unwrap();
        let left = store.due_reminders(at("2026-12-03T08:55")).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!(left[0].task.source_row.as_deref(), Some("r2"));
        // Hors des fiches : la clé d'avant (rappels déjà envoyés, interface de démonstration).
        let cell = Task {
            page_id: "p".into(),
            row_id: "r".into(),
            property_id: "d".into(),
            date: "2026-12-03".into(),
            reminder: "0".into(),
            ..Task::default()
        };
        assert_eq!(cell.reminder_key(), "p:r:d:2026-12-03:0");
    }

    /// Relecture de la PR 511, point 8 : après la migration n° 26, les tâches des fiches déjà
    /// écrites rejoignent l'index une fois, et le drapeau `core.rowTasks` est retiré.
    #[test]
    fn row_tasks_are_indexed_once_after_the_migration() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let base;
        {
            let store = SqliteStore::open(&path).unwrap();
            base = page(&store, PageKind::Database, &rows_base());
            store
                .set_row_content(
                    &base,
                    "r2",
                    Some(sheet(vec![checkbox("t1", "2026-12-03", false, "Rendre")])),
                )
                .unwrap();
            // Comme juste après la migration : aucune tâche de fiche dans l'index, drapeau posé.
            store
                .conn
                .execute("DELETE FROM tasks WHERE source_row IS NOT NULL", [])
                .unwrap();
            store
                .conn
                .execute("INSERT INTO settings (key, value) VALUES (?1, 'true')", [ROW_TASKS_KEY])
                .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(
            row_tasks(&store, &base),
            [(None, "r1".to_owned(), false), some("r2", "t1", false)]
        );
        assert!(store.get_setting(ROW_TASKS_KEY).unwrap().is_none());
        // Une fois : une tâche retirée de l'index après coup ne revient pas à l'ouverture suivante.
        store.conn.execute("DELETE FROM tasks WHERE row_id = 't1'", []).unwrap();
        drop(store);
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(row_tasks(&store, &base).len(), 1);
    }

    /// Base au schéma 8 : la migration n° 9 reprend les rappels déjà envoyés par l'interface
    /// et calcule les tâches existantes à l'ouverture.
    #[test]
    fn migration_indexes_existing_pages_and_keeps_fired_reminders() {
        use crate::store::{migrate, MIGRATIONS};
        let suite = suite();
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..8], None).unwrap();
            conn.execute(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                 VALUES ('doc', NULL, 'Doc', NULL, 'document', ?1, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                [suite["document"]["content"].to_string()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO settings (key, value) VALUES ('reminders.fired', ?1)",
                [r#"["doc:m1:mention:2026-11-20T09:15:60"]"#],
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.list_tasks().unwrap(), expected(&suite["document"]));
        assert!(store.get_setting(REINDEX_KEY).unwrap().is_none());
        // « Appeler Lou » avait déjà sonné dans l'interface : il ne sonne pas une seconde fois.
        assert!(store.due_reminders(at("2026-11-20T09:00")).unwrap().is_empty());
    }
}
