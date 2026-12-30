//! Relations indexées entre pages (#96, ADR 0003) : table `links`, remplie à l'écriture.
//!
//! Chaque enregistrement d'un document remplace ses lignes, dans la même transaction que le
//! contenu : les rétroliens d'une page se lisent alors par l'index `links_target`, sans relire un
//! seul document. Une page supprimée emporte ses liens (`ON DELETE CASCADE`) ; les liens qui la
//! visent restent, pour revenir avec elle si elle est restaurée.
//!
//! Lignes de base (ADR 0021 §5) : une mention ou un bloc « page » peut viser une ligne
//! (`attrs.rowId`), et un lien écrit dans le contenu d'une ligne garde cette ligne pour source.
//! Deux tables, remplies ensemble par la même extraction :
//! - `links`, inchangée : « la page `source` cite la page `target` ». Une base y cite, comme
//!   avant, les pages que citent ses lignes. Une mention qui vise une ligne n'y entre pas : elle
//!   cite la ligne, pas sa base.
//! - `row_links` (migration n° 23) : la précision par ligne, pour tout lien dont la source ou la
//!   cible est une ligne. `source_row` et `target_row` valent `''` pour « la page elle-même ».
//!
//! Les rétroliens d'une ligne se lisent dans `row_links` ; ceux d'une page dans `links`, et
//! `row_links` y nomme la ligne qui la cite.

use std::collections::BTreeSet;

use rusqlite::params;
use serde::Serialize;
use serde_json::Value;

use crate::error::Result;
use crate::model::PageKind;
use crate::store::SqliteStore;

/// Nœuds d'un document qui citent une page : mention en ligne (`[[`), bloc « page », citation
/// de bloc ou bloc synchronisé (`blockRef`, #21 : la page citée affiche alors ses rétroliens), et
/// bloc « Tableau blanc » (`whiteboardView`, ADR 0023 § 8, lot W1.7) : il ne porte que la page du
/// tableau et le cadre montré (`attrs.frameId`), jamais ses objets. Le cadre n'entre pas dans
/// l'index : deux cadres du même tableau cités par un document font un seul lien.
pub const LINK_NODES: [&str; 4] = ["pageMention", "pageLink", "blockRef", "whiteboardView"];

/// Nœuds qui peuvent viser une ligne de base par `attrs.rowId` (ADR 0021 §5) : la mention et le
/// bloc « page ». Une citation de bloc vise un bloc d'un document, jamais une ligne.
const ROW_TARGET_NODES: [&str; 2] = ["pageMention", "pageLink"];

/// Un lien, à la précision de la ligne (ADR 0021 §5).
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct RowLink {
    /// Ligne de la base source dont le contenu porte le lien ; vide : la page elle-même.
    pub source_row: String,
    pub target: String,
    /// Ligne citée dans la base cible ; vide : la page elle-même.
    pub target_row: String,
    pub kind: &'static str,
}

/// Liens de page à page d'un contenu : (page citée, type de nœud), sans doublon. Les documents
/// en ont, les bases dans le contenu riche de leurs lignes (#163) : la base cite alors la page,
/// et les projets par leurs pages rattachées. Un lien qui vise une ligne n'en est pas un : voir
/// [`extract_rows`].
pub fn extract(kind: &PageKind, content: &Value) -> BTreeSet<(String, &'static str)> {
    page_links(&extract_rows(kind, content))
}

/// Les liens de page à page parmi `links` : ceux qui visent la page elle-même.
fn page_links(links: &BTreeSet<RowLink>) -> BTreeSet<(String, &'static str)> {
    links
        .iter()
        .filter(|link| link.target_row.is_empty())
        .map(|link| (link.target.clone(), link.kind))
        .collect()
}

/// Tous les liens d'un contenu, avec la ligne qui les porte et la ligne qu'ils visent.
pub fn extract_rows(kind: &PageKind, content: &Value) -> BTreeSet<RowLink> {
    let mut links = BTreeSet::new();
    match kind {
        PageKind::Document => visit(content, "", &mut links, ISSUE_LINK),
        PageKind::Database => {
            // Relations (#128) : la base cite chaque base liée (une seule ligne par base).
            for property in content
                .get("properties")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                if property.get("type").and_then(Value::as_str) != Some("relation") {
                    continue;
                }
                let target = property
                    .get("relation")
                    .and_then(|r| r.get("databaseId"))
                    .and_then(Value::as_str);
                if let Some(target) = target.filter(|t| !t.is_empty()) {
                    links.insert(RowLink {
                        source_row: String::new(),
                        target: target.to_owned(),
                        target_row: String::new(),
                        kind: RELATION_LINK,
                    });
                }
            }
            for row in content.get("rows").and_then(Value::as_array).into_iter().flatten() {
                if let Some(row_content) = row.get("content") {
                    // Une ligne sans identifiant (inhabituelle) : le lien reste celui de la base.
                    let source_row = row.get("id").and_then(Value::as_str).unwrap_or_default();
                    visit(row_content, source_row, &mut links, ROADMAP_LINK);
                }
            }
        }
        // Projet (C2.1) : chaque page rattachée est citée, et le projet apparaît dans ses rétroliens.
        PageKind::Project => {
            for link in content.get("links").and_then(Value::as_array).into_iter().flatten() {
                if let Some(target) = link.get("pageId").and_then(Value::as_str) {
                    links.insert(RowLink {
                        source_row: String::new(),
                        target: target.to_owned(),
                        target_row: String::new(),
                        kind: PROJECT_LINK,
                    });
                }
            }
        }
        // Tableau blanc (#703) : chaque page que cite le texte d'un post-it, d'une forme ou d'un texte.
        PageKind::Whiteboard => {
            let items = content.get("items").and_then(Value::as_array).into_iter().flatten();
            for target in items.flat_map(board_item_pages) {
                links.insert(RowLink {
                    source_row: String::new(),
                    target: target.to_owned(),
                    target_row: String::new(),
                    kind: BOARD_LINK,
                });
            }
        }
        _ => {}
    }
    links
}

/// Genre de lien d'un tableau blanc vers une page citée dans le texte d'un objet (#703).
pub const BOARD_LINK: &str = "whiteboardLink";

/// Pages citées par le texte riche d'un objet de tableau blanc : `rich[].runs[].link.page`
/// (`docs/formats/whiteboard.md`, « Texte riche »).
pub(crate) fn board_item_pages(item: &Value) -> impl Iterator<Item = &str> {
    fn list(value: Option<&Value>) -> impl Iterator<Item = &Value> {
        value.and_then(Value::as_array).into_iter().flatten()
    }
    matches!(crate::whiteboard::item_type(item), "note" | "shape" | "text")
        .then(|| list(item.get("rich")))
        .into_iter()
        .flatten()
        .flat_map(|line| list(line.get("runs")))
        .filter_map(|run| run.get("link")?.get("page")?.as_str())
        .filter(|page| !page.is_empty())
}

/// Genre de lien d'une base vers une base liée par une propriété Relation (`links.kind`, #128).
pub const RELATION_LINK: &str = "relation";

/// Genre de lien d'une page rattachée à un projet (`links.kind`).
pub const PROJECT_LINK: &str = "projectLink";

/// Genre de lien d'un document vers une issue GitHub (bloc `githubIssue`, C3.6).
pub const ISSUE_LINK: &str = "issue";

/// Genre de lien d'un élément de roadmap (ligne d'une base, dans son contenu) vers une issue.
pub const ROADMAP_LINK: &str = "roadmap-item";

/// Cible d'une issue dans `links` : `github:owner/repo#n`, en minuscules (GitHub ne distingue pas
/// la casse des propriétaires ni des dépôts). `None` si la référence n'a pas cette forme.
pub fn issue_target(reference: &str) -> Option<String> {
    let (repo, number) = reference.trim().rsplit_once('#')?;
    let (owner, name) = repo.split_once('/')?;
    let valid = |part: &str| {
        !part.is_empty()
            && part
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    };
    if !valid(owner) || !valid(name) || number.is_empty() || !number.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let number: u64 = number.parse().ok().filter(|n| *n > 0)?;
    Some(format!(
        "github:{}/{}#{number}",
        owner.to_lowercase(),
        name.to_lowercase()
    ))
}

/// `source_row` : ligne dont on lit le contenu (vide pour un document) ; `issue_kind` : genre des
/// liens vers une issue (document ou ligne de base).
fn visit(value: &Value, source_row: &str, links: &mut BTreeSet<RowLink>, issue_kind: &'static str) {
    match value {
        Value::Object(node) => {
            let kind = node
                .get("type")
                .and_then(Value::as_str)
                .and_then(|t| LINK_NODES.iter().find(|k| **k == t));
            if let Some(kind) = kind {
                let attrs = node.get("attrs");
                if let Some(target) = attrs.and_then(|a| a.get("pageId")).and_then(Value::as_str) {
                    // Ligne visée (ADR 0021 §5) : seulement par une mention ou un bloc « page ».
                    let target_row = attrs
                        .and_then(|a| a.get("rowId"))
                        .and_then(Value::as_str)
                        .filter(|_| ROW_TARGET_NODES.contains(kind))
                        .unwrap_or_default();
                    links.insert(RowLink {
                        source_row: source_row.to_owned(),
                        target: target.to_owned(),
                        target_row: target_row.to_owned(),
                        kind,
                    });
                }
            }
            // Bloc d'issue GitHub (C3.4) : la page, ou l'élément de roadmap, cite l'issue.
            if node.get("type").and_then(Value::as_str) == Some("githubIssue") {
                let reference = node
                    .get("attrs")
                    .and_then(|a| a.get("reference"))
                    .and_then(Value::as_str);
                if let Some(target) = reference.and_then(issue_target) {
                    links.insert(RowLink {
                        source_row: source_row.to_owned(),
                        target,
                        target_row: String::new(),
                        kind: issue_kind,
                    });
                }
            }
            // Une mention ne contient rien d'autre ; seul `content` porte des enfants.
            if let Some(children) = node.get("content") {
                visit(children, source_row, links, issue_kind);
            }
            // Note de bas de page (L1.1) : ses mentions sont dans son attribut `content`.
            if node.get("type").and_then(Value::as_str) == Some("footnote") {
                if let Some(content) = node.get("attrs").and_then(|a| a.get("content")) {
                    visit(content, source_row, links, issue_kind);
                }
            }
        }
        Value::Array(items) => items.iter().for_each(|item| visit(item, source_row, links, issue_kind)),
        _ => {}
    }
}

/// Rattrapage de la migration n° 7 : les mêmes liens que [`extract`], calculés par SQLite pour les
/// documents existants (seulement ceux qui contiennent une mention ou un bloc « page »).
macro_rules! backfill_sql {
    () => {
        r#"
    INSERT OR IGNORE INTO links (source, target, kind)
    SELECT p.id, json_extract(j.value, '$.attrs.pageId'), json_extract(j.value, '$.type')
    FROM pages p, json_tree(p.content) j
    WHERE p.kind = 'document'
      AND (instr(p.content, '"pageMention"') > 0 OR instr(p.content, '"pageLink"') > 0)
      AND json_valid(p.content)
      AND j.type = 'object'
      AND json_extract(j.value, '$.type') IN ('pageMention', 'pageLink')
      AND json_type(j.value, '$.attrs.pageId') = 'text';
"#
    };
}

#[cfg(test)]
const BACKFILL: &str = backfill_sql!();

/// Migration n° 7 : la table, son index par cible, puis le rattrapage des documents existants.
pub(crate) const MIGRATION: &str = concat!(
    r#"
    CREATE TABLE links (
        source  TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        target  TEXT NOT NULL,
        kind    TEXT NOT NULL,
        PRIMARY KEY (source, target, kind)
    ) WITHOUT ROWID;
    CREATE INDEX links_target ON links(target);
"#,
    backfill_sql!()
);

/// Migration n° 23 (ADR 0021 §5) : les liens à la précision de la ligne. Ajout seulement : la
/// table `links` et ce qu'elle contient ne changent pas. `row_links` est remplie pour les bases
/// existantes au premier lancement ([`SqliteStore::reindex_row_links_if_needed`]), à partir du
/// contenu de leurs lignes.
pub(crate) const MIGRATION_ROWS: &str = r#"
    CREATE TABLE row_links (
        source      TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
        source_row  TEXT NOT NULL,
        target      TEXT NOT NULL,
        target_row  TEXT NOT NULL,
        kind        TEXT NOT NULL,
        PRIMARY KEY (source, source_row, target, target_row, kind)
    ) WITHOUT ROWID;
    CREATE INDEX row_links_target ON row_links(target, target_row);
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.rowLinks', 'true');
"#;

pub(crate) const ROW_LINKS_KEY: &str = "core.rowLinks";

/// Migration n° 25 (relecture de la PR 508) : une réparation, une fois, de ce que le rattrapage
/// de la n° 23 laissait ([`SqliteStore::repair_row_links_if_needed`]). Aucune table ne change.
pub(crate) const MIGRATION_ROWS_REPAIR: &str = r#"
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.rowLinksRepair', 'true');
"#;

pub(crate) const ROW_LINKS_REPAIR_KEY: &str = "core.rowLinksRepair";

/// Migration n° 33 (#703) : les pages citées par les tableaux blancs déjà là. Une version d'avant
/// range le texte riche reçu d'un autre appareil sans lire ses liens, et rien ne réécrit ensuite
/// ces objets : ils sont relus une fois ([`SqliteStore::reindex_board_links_if_needed`]).
pub(crate) const MIGRATION_BOARDS: &str = r#"
    INSERT OR REPLACE INTO settings (key, value) VALUES ('core.boardLinks', 'true');
"#;

pub(crate) const BOARD_LINKS_KEY: &str = "core.boardLinks";

/// Une source de rétrolien : la page qui cite, et la ligne de cette base qui porte le lien.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Backlink {
    pub page_id: String,
    /// Ligne de la base `page_id` dont le contenu cite la cible ; absente : la page elle-même.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub row_id: Option<String>,
}

type PageLinkRow = (String, String);
type RowLinkRow = (String, String, String, String);

impl SqliteStore {
    /// Remplace les liens de `source` par ceux de son contenu. À appeler dans la transaction qui
    /// écrit ce contenu.
    pub(crate) fn index_links(&self, source: &str, kind: &PageKind, content: &Value) -> Result<()> {
        let wanted = extract_rows(kind, content);
        self.replace_page_links(
            source,
            page_links(&wanted)
                .into_iter()
                .map(|(target, kind)| (target, kind.to_owned()))
                .collect(),
        )?;
        let rows = wanted
            .into_iter()
            .filter(|link| !link.source_row.is_empty() || !link.target_row.is_empty())
            .map(|link| (link.source_row, link.target, link.target_row, link.kind.to_owned()))
            .collect();
        self.replace_row_links(source, None, rows)?;
        Ok(())
    }

    /// Liens de page à page de `source` : ne réécrit que l'écart. Le plus souvent (saisie de
    /// texte), les liens ne changent pas et rien n'est écrit.
    fn replace_page_links(&self, source: &str, wanted: BTreeSet<PageLinkRow>) -> Result<()> {
        let current: BTreeSet<PageLinkRow> = {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT target, kind FROM links WHERE source = ?1")?;
            let rows = stmt.query_map([source], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        if current == wanted {
            return Ok(());
        }
        let mut delete = self
            .conn
            .prepare_cached("DELETE FROM links WHERE source = ?1 AND target = ?2 AND kind = ?3")?;
        for (target, kind) in current.difference(&wanted) {
            delete.execute(params![source, target, kind])?;
        }
        let mut insert = self
            .conn
            .prepare_cached("INSERT OR IGNORE INTO links (source, target, kind) VALUES (?1, ?2, ?3)")?;
        for (target, kind) in wanted.difference(&current) {
            insert.execute(params![source, target, kind])?;
        }
        Ok(())
    }

    /// Liens par ligne de `source` (`row_links`) : ceux de toute la page, ou d'une seule de ses
    /// lignes (`only`). Ne réécrit que l'écart ; rend vrai si quelque chose a changé.
    fn replace_row_links(&self, source: &str, only: Option<&str>, wanted: BTreeSet<RowLinkRow>) -> Result<bool> {
        let current: BTreeSet<RowLinkRow> = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT source_row, target, target_row, kind FROM row_links
                 WHERE source = ?1 AND (?2 IS NULL OR source_row = ?2)",
            )?;
            let rows = stmt.query_map(params![source, only], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        if current == wanted {
            return Ok(false);
        }
        let mut delete = self.conn.prepare_cached(
            "DELETE FROM row_links
             WHERE source = ?1 AND source_row = ?2 AND target = ?3 AND target_row = ?4 AND kind = ?5",
        )?;
        for (source_row, target, target_row, kind) in current.difference(&wanted) {
            delete.execute(params![source, source_row, target, target_row, kind])?;
        }
        let mut insert = self.conn.prepare_cached(
            "INSERT OR IGNORE INTO row_links (source, source_row, target, target_row, kind)
             VALUES (?1, ?2, ?3, ?4, ?5)",
        )?;
        for (source_row, target, target_row, kind) in wanted.difference(&current) {
            insert.execute(params![source, source_row, target, target_row, kind])?;
        }
        Ok(true)
    }

    /// Remplace les liens du contenu d'une seule ligne (`set_row_content`), sans relire celui des
    /// autres : `row_links` dit déjà ce que citent les autres lignes de la base. Les liens de la
    /// base qui ne viennent pas de ses lignes (propriétés Relation) restent tels quels.
    pub(crate) fn index_row_links(&self, page_id: &str, row_id: &str, content: Option<&Value>) -> Result<()> {
        let mut wanted = BTreeSet::new();
        if let Some(content) = content {
            visit(content, row_id, &mut wanted, ROADMAP_LINK);
        }
        let rows = wanted
            .into_iter()
            .map(|link| (link.source_row, link.target, link.target_row, link.kind.to_owned()))
            .collect();
        if !self.replace_row_links(page_id, Some(row_id), rows)? {
            return Ok(());
        }
        // Liens de la base elle-même : ceux de ses propriétés, plus ce que citent ses lignes.
        let pages: BTreeSet<PageLinkRow> = {
            let mut stmt = self.conn.prepare_cached(
                "SELECT target, kind FROM links WHERE source = ?1 AND kind = ?2
                 UNION
                 SELECT target, kind FROM row_links WHERE source = ?1 AND source_row <> '' AND target_row = ''",
            )?;
            let rows = stmt.query_map(params![page_id, RELATION_LINK], |r| Ok((r.get(0)?, r.get(1)?)))?;
            rows.collect::<std::result::Result<_, _>>()?
        };
        self.replace_page_links(page_id, pages)
    }

    /// Liens d'un tableau blanc dont quelques objets viennent de changer (`written`, entiers ;
    /// `before`, ce que ces objets citaient avant). À appeler une fois les régions écrites.
    ///
    /// Le tableau n'est pas relu : une page ajoutée entre dans l'index, et une page que ces objets
    /// ne citent plus n'en sort que si aucune région ne la nomme encore. Un tracé, ou un post-it
    /// sans lien, ne coûte rien.
    pub(crate) fn index_board_links(
        &self,
        board: &str,
        written: &[Value],
        before: impl IntoIterator<Item = String>,
    ) -> Result<()> {
        let now: BTreeSet<&str> = written.iter().flat_map(board_item_pages).collect();
        for target in &now {
            self.conn
                .prepare_cached("INSERT OR IGNORE INTO links (source, target, kind) VALUES (?1, ?2, ?3)")?
                .execute(params![board, target, BOARD_LINK])?;
        }
        let gone: BTreeSet<String> = before.into_iter().filter(|page| !now.contains(page.as_str())).collect();
        for target in gone {
            if !self.board_cites(board, &target)? {
                self.conn
                    .prepare_cached("DELETE FROM links WHERE source = ?1 AND target = ?2 AND kind = ?3")?
                    .execute(params![board, target, BOARD_LINK])?;
            }
        }
        Ok(())
    }

    /// Un objet du tableau cite-t-il encore cette page ? Seules les régions qui la nomment sont lues.
    fn board_cites(&self, board: &str, target: &str) -> Result<bool> {
        let needle = format!("\"page\":{}", Value::from(target));
        let mut stmt = self
            .conn
            .prepare_cached("SELECT items FROM whiteboard_regions WHERE board_id = ?1 AND instr(items, ?2) > 0")?;
        let mut rows = stmt.query(params![board, needle])?;
        while let Some(row) = rows.next()? {
            let items: Vec<Value> = serde_json::from_str(&row.get::<_, String>(0)?)?;
            if items.iter().flat_map(board_item_pages).any(|page| page == target) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Recalcule les liens d'une page à partir de son contenu enregistré (restauration). Un contenu
    /// illisible n'a pas de liens.
    pub(crate) fn reindex_links(&self, source: &str) -> Result<()> {
        let (kind, raw): (String, String) =
            self.conn
                .query_row("SELECT kind, content FROM pages WHERE id = ?1", [source], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
        let kind = PageKind::parse(&kind);
        // Base : ses lignes (et leur contenu riche, #163) sont dans `db_rows` ; tableau blanc : ses
        // objets, dans `whiteboard_regions`.
        let content = match kind {
            PageKind::Database | PageKind::Whiteboard => {
                self.get_page(source).map(|p| p.content).unwrap_or(Value::Null)
            }
            _ => serde_json::from_str(&raw).unwrap_or(Value::Null),
        };
        self.index_links(source, &kind, &content)
    }

    /// Après la migration n° 23 : `row_links` des bases dont une ligne cite déjà quelque chose,
    /// une fois, en une transaction. Les bases sont trouvées par `links` (celles qui y ont un lien
    /// venu d'une ligne), pas par un parcours des pages ; les documents n'ont rien à rattraper,
    /// aucune mention d'avant ne vise une ligne.
    pub(crate) fn reindex_row_links_if_needed(&self) -> Result<()> {
        if self.get_setting(ROW_LINKS_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s.conn.prepare(
                    "SELECT DISTINCT l.source FROM links l JOIN pages p ON p.id = l.source
                     WHERE p.kind = 'database' AND l.kind <> ?1",
                )?;
                let rows = stmt.query_map([RELATION_LINK], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                s.reindex_links(&id)?;
            }
            s.conn.execute("DELETE FROM settings WHERE key = ?1", [ROW_LINKS_KEY])?;
            Ok(())
        })
    }

    /// Après la migration n° 33 : les liens des tableaux blancs dont une région nomme une page, une
    /// fois, en une transaction. Les autres tableaux ne sont pas relus.
    pub(crate) fn reindex_board_links_if_needed(&self) -> Result<()> {
        if self.get_setting(BOARD_LINKS_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let ids: Vec<String> = {
                let mut stmt = s.conn.prepare(
                    "SELECT DISTINCT board_id FROM whiteboard_regions WHERE instr(items, '\"page\":\"') > 0",
                )?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in ids {
                s.reindex_links(&id)?;
            }
            s.conn
                .execute("DELETE FROM settings WHERE key = ?1", [BOARD_LINKS_KEY])?;
            Ok(())
        })
    }

    /// Après la migration n° 25 : ce que le rattrapage de la n° 23 laissait, une fois, en une
    /// transaction. Ni contenu ni ligne n'est réécrit, seulement l'index des liens.
    ///
    /// - **Documents qui citent une ligne** : écrits ou reçus par un appareil d'avant le lot, ils
    ///   étaient indexés comme citant la base. Trouvés par le texte de leur contenu (`"rowId":"`,
    ///   un passage sur les documents, cette fois seulement) et relus.
    /// - **Relations des bases** : `set_row_content` d'avant le lot les effaçait de `links`,
    ///   jusqu'au prochain enregistrement de la base. Remises d'après les propriétés de chaque base
    ///   qui en a une, sans lire ses lignes ; une relation déjà là ne change pas.
    pub(crate) fn repair_row_links_if_needed(&self) -> Result<()> {
        if self.get_setting(ROW_LINKS_REPAIR_KEY)?.is_none() {
            return Ok(());
        }
        self.transaction(|s| {
            let documents: Vec<String> = {
                let mut stmt = s
                    .conn
                    .prepare("SELECT id FROM pages WHERE kind = 'document' AND instr(content, '\"rowId\":\"') > 0")?;
                let rows = stmt.query_map([], |r| r.get(0))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            for id in documents {
                s.reindex_links(&id)?;
            }
            let bases: Vec<(String, String)> = {
                let mut stmt = s.conn.prepare(
                    "SELECT id, content FROM pages
                     WHERE kind = 'database' AND instr(content, '\"type\":\"relation\"') > 0",
                )?;
                let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
                rows.collect::<std::result::Result<_, _>>()?
            };
            let mut insert = s
                .conn
                .prepare("INSERT OR IGNORE INTO links (source, target, kind) VALUES (?1, ?2, ?3)")?;
            for (id, raw) in bases {
                // Les propriétés seules : les lignes, rangées à part, n'ont rien à y ajouter.
                let content: Value = serde_json::from_str(&raw).unwrap_or(Value::Null);
                let properties = serde_json::json!({ "properties": content.get("properties") });
                for link in extract_rows(&PageKind::Database, &properties) {
                    if link.kind == RELATION_LINK {
                        insert.execute(params![id, link.target, RELATION_LINK])?;
                    }
                }
            }
            s.conn
                .execute("DELETE FROM settings WHERE key = ?1", [ROW_LINKS_REPAIR_KEY])?;
            Ok(())
        })
    }

    /// Pages qui citent `target` (mention ou bloc « page »), elle-même exclue, dans l'ordre de
    /// l'arborescence. Lu par l'index : ne dépend pas du nombre de pages.
    pub fn backlinks(&self, target: &str) -> Result<Vec<String>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT p.id FROM pages p
             WHERE p.id IN (SELECT source FROM links WHERE target = ?1) AND p.id <> ?1
             ORDER BY p.position, p.id",
        )?;
        let rows = stmt.query_map([target], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Ce qui cite une page, ou l'une de ses lignes (`target_row`, ADR 0021 §5), dans l'ordre de
    /// l'arborescence. Une base dont une ligne porte le lien est nommée par cette ligne.
    ///
    /// - Ligne : les pages et les lignes qui la visent, elle-même exclue.
    /// - Page : les mêmes pages que [`backlinks`](Self::backlinks). Une base qui ne la cite que par
    ///   ses lignes est remplacée par ces lignes ; elle reste en son nom si elle la cite aussi
    ///   elle-même (propriété Relation), ou si la ligne n'est pas connue.
    pub fn backlinks_of(&self, target: &str, target_row: Option<&str>) -> Result<Vec<Backlink>> {
        let read = |r: &rusqlite::Row<'_>| {
            let row: String = r.get(1)?;
            Ok(Backlink {
                page_id: r.get(0)?,
                row_id: Some(row).filter(|row| !row.is_empty()),
            })
        };
        let Some(target_row) = target_row else {
            let mut stmt = self.conn.prepare_cached(
                "SELECT p.id AS source, '' AS source_row, p.position AS position
                 FROM pages p
                 WHERE p.id <> ?1
                   AND p.id IN (SELECT source FROM links WHERE target = ?1)
                   AND (
                     NOT EXISTS (SELECT 1 FROM row_links r
                                 WHERE r.source = p.id AND r.target = ?1
                                   AND r.target_row = '' AND r.source_row <> '')
                     OR EXISTS (SELECT 1 FROM links l
                                WHERE l.source = p.id AND l.target = ?1 AND l.kind = ?2)
                   )
                 UNION ALL
                 SELECT r.source, r.source_row, p.position
                 FROM row_links r JOIN pages p ON p.id = r.source
                 WHERE r.target = ?1 AND r.target_row = '' AND r.source_row <> '' AND r.source <> ?1
                 GROUP BY r.source, r.source_row
                 ORDER BY position, source, source_row",
            )?;
            let rows = stmt.query_map(params![target, RELATION_LINK], read)?;
            return Ok(rows.collect::<std::result::Result<_, _>>()?);
        };
        let mut stmt = self.conn.prepare_cached(
            "SELECT l.source, l.source_row FROM row_links l JOIN pages p ON p.id = l.source
             WHERE l.target = ?1 AND l.target_row = ?2
               AND NOT (l.source = ?1 AND l.source_row = ?2)
             GROUP BY l.source, l.source_row
             ORDER BY p.position, p.id, l.source_row",
        )?;
        let rows = stmt.query_map(params![target, target_row], read)?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }

    /// Pages citées par `source` (tests, diagnostic).
    pub fn outgoing_links(&self, source: &str) -> Result<Vec<String>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT DISTINCT target FROM links WHERE source = ?1 ORDER BY target")?;
        let rows = stmt.query_map([source], |r| r.get(0))?;
        Ok(rows.collect::<std::result::Result<_, _>>()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PagePatch};
    use serde_json::json;

    fn mention(id: &str) -> Value {
        json!({ "type": "pageMention", "attrs": { "pageId": id, "title": "x" } })
    }

    fn doc(nodes: Vec<Value>) -> Value {
        json!({ "type": "doc", "content": [{ "type": "paragraph", "content": nodes }] })
    }

    fn page(store: &SqliteStore, title: &str) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap()
            .id
    }

    fn write(store: &SqliteStore, id: &str, content: Value) {
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    #[test]
    fn extract_finds_mentions_and_page_blocks_once() {
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [mention("a"), mention("a"), { "type": "text", "text": "b" }] },
            { "type": "pageLink", "attrs": { "pageId": "b" } },
            { "type": "columns", "content": [{ "type": "column", "content": [
                { "type": "paragraph", "content": [mention("c")] }
            ]}]},
            { "type": "pageMention", "attrs": { "pageId": 3 } },
        ]});
        let links: Vec<_> = extract(&PageKind::Document, &content).into_iter().collect();
        assert_eq!(
            links,
            [
                ("a".to_owned(), "pageMention"),
                ("b".to_owned(), "pageLink"),
                ("c".to_owned(), "pageMention")
            ]
        );
        assert!(extract(&PageKind::Notebook, &content).is_empty());
    }

    #[test]
    fn extract_counts_block_quotes_as_links() {
        let content = json!({ "type": "doc", "content": [
            { "type": "blockRef", "attrs": { "pageId": "a", "blockId": "x1y2z3", "mode": "quote" } },
            { "type": "blockRef", "attrs": { "pageId": "a", "blockId": "q9w8e7", "mode": "synced" } },
            // Citation pas encore choisie : aucune page.
            { "type": "blockRef", "attrs": { "pageId": null, "blockId": null } },
        ]});
        let links: Vec<_> = extract(&PageKind::Document, &content).into_iter().collect();
        assert_eq!(links, [("a".to_owned(), "blockRef")]);
    }

    /// Bloc « Tableau blanc » (ADR 0023 § 8, lot W1.7) : il cite la page du tableau, une fois
    /// quel que soit le nombre de cadres montrés, et jamais une ligne.
    #[test]
    fn extract_counts_whiteboard_blocks_as_links() {
        let block = |page: Value, frame: Value| json!({ "type": "whiteboardView", "attrs": { "pageId": page, "frameId": frame } });
        let content = json!({ "type": "doc", "content": [
            block(json!("tableau"), json!("c1")),
            block(json!("tableau"), json!("c2")),
            // Tableau entier (« tout afficher ») : pas de cadre.
            block(json!("tableau"), Value::Null),
            // Dans une colonne, un bloc dépliant : trouvé à toute profondeur.
            { "type": "columns", "content": [{ "type": "column", "content": [
                { "type": "details", "content": [{ "type": "detailsContent", "content": [
                    block(json!("autre"), json!("c1"))
                ] }] }
            ] }] },
            // Tableau pas encore choisi, identifiant illisible : aucune page.
            block(Value::Null, Value::Null),
            block(json!(12), json!("c1")),
            // Un attribut `rowId` venu d'ailleurs ne fait pas viser une ligne.
            { "type": "whiteboardView", "attrs": { "pageId": "tableau", "frameId": "c1", "rowId": "r1" } },
        ]});
        assert_eq!(
            extract(&PageKind::Document, &content),
            BTreeSet::from([
                ("autre".to_owned(), "whiteboardView"),
                ("tableau".to_owned(), "whiteboardView"),
            ])
        );
        assert!(extract_rows(&PageKind::Document, &content)
            .iter()
            .all(|link| link.target_row.is_empty() && link.source_row.is_empty()));
        // Un tableau blanc ne cite rien, quoi que portent ses objets : aucune boucle n'est possible
        // (un document cite un tableau, un tableau ne contient pas de document).
        let board = json!({ "schema": 1, "background": "none", "items": [
            { "id": "x", "type": "whiteboardView", "attrs": { "pageId": "tableau" } },
            { "id": "n", "type": "note", "text": "[[tableau]]", "content": [block(json!("tableau"), Value::Null)] },
        ] });
        assert!(extract(&PageKind::Whiteboard, &board).is_empty());
    }

    /// Le tableau cité par un bloc voit le document dans ses rétroliens, à travers tout ce qui
    /// arrive aux deux pages : corbeille et retour de l'une ou de l'autre, suppression définitive,
    /// bloc retiré.
    #[test]
    fn a_whiteboard_block_follows_both_pages() {
        let store = SqliteStore::open_in_memory().unwrap();
        let board = store
            .create_page(NewPage {
                parent_id: None,
                title: "Tableau".into(),
                icon: None,
                kind: PageKind::Whiteboard,
            })
            .unwrap()
            .id;
        let note = page(&store, "Compte rendu");
        let block = |frame: &str| json!({ "type": "whiteboardView", "attrs": { "pageId": board, "frameId": frame } });
        write(
            &store,
            &note,
            json!({ "type": "doc", "content": [block("c1"), block("c2")] }),
        );
        assert_eq!(store.backlinks(&board).unwrap(), std::slice::from_ref(&note));
        assert_eq!(store.outgoing_links(&note).unwrap(), std::slice::from_ref(&board));
        assert_eq!(
            rows(&store),
            [(note.clone(), board.clone(), "whiteboardView".to_owned())]
        );
        // Le tableau ne cite personne.
        assert!(store.outgoing_links(&board).unwrap().is_empty());
        assert!(store.backlinks(&note).unwrap().is_empty());

        // Tableau à la corbeille : le lien du document reste, pour revenir avec le tableau.
        store.trash_page(&board).unwrap();
        assert_eq!(store.outgoing_links(&note).unwrap(), std::slice::from_ref(&board));
        store.trash_restore(&board, None).unwrap();
        assert_eq!(store.backlinks(&board).unwrap(), std::slice::from_ref(&note));

        // Document à la corbeille : ses liens partent avec lui, et reviennent avec lui.
        store.trash_page(&note).unwrap();
        assert!(store.backlinks(&board).unwrap().is_empty());
        store.trash_restore(&note, None).unwrap();
        assert_eq!(store.backlinks(&board).unwrap(), std::slice::from_ref(&note));

        // Un cadre de moins : toujours un lien. Le dernier bloc retiré : plus de lien.
        write(&store, &note, json!({ "type": "doc", "content": [block("c2")] }));
        assert_eq!(store.backlinks(&board).unwrap(), std::slice::from_ref(&note));
        write(&store, &note, json!({ "type": "doc", "content": [] }));
        assert!(store.backlinks(&board).unwrap().is_empty());

        // Tableau supprimé pour de bon : le bloc garde sa référence, le lien reste dans l'index
        // (rien n'est réécrit dans le document), et personne ne le lit plus.
        write(&store, &note, json!({ "type": "doc", "content": [block("c1")] }));
        store.trash_page(&board).unwrap();
        store.trash_delete(&board).unwrap();
        assert_eq!(store.outgoing_links(&note).unwrap(), std::slice::from_ref(&board));
        assert_eq!(
            store.get_page(&note).unwrap().content["content"][0]["attrs"]["pageId"],
            json!(board)
        );
    }

    #[test]
    fn extract_reads_mentions_inside_footnotes() {
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Voir" },
                { "type": "footnote", "attrs": { "content": [{ "type": "text", "text": "Source " }, mention("annexe")] } }
            ] }
        ] });
        assert_eq!(
            extract(&PageKind::Document, &content),
            BTreeSet::from([("annexe".to_owned(), "pageMention")])
        );
    }

    #[test]
    fn database_relations_are_indexed() {
        let content = |targets: &[&str]| {
            json!({
                "properties": targets
                    .iter()
                    .map(|t| json!({ "id": t, "type": "relation", "relation": { "databaseId": t } }))
                    .chain([json!({ "id": "x", "type": "relation" }), json!({ "id": "n", "type": "number" })])
                    .collect::<Vec<_>>(),
                "rows": [],
                "views": [],
            })
        };
        assert_eq!(
            extract(&PageKind::Database, &content(&["taches", "taches", "equipe"])),
            BTreeSet::from([
                ("equipe".to_owned(), RELATION_LINK),
                ("taches".to_owned(), RELATION_LINK)
            ])
        );
        // Base enregistrée : la base liée la voit dans ses rétroliens, et plus quand la relation part.
        let store = SqliteStore::open_in_memory().unwrap();
        let new = |title: &str| {
            store
                .create_page(NewPage {
                    parent_id: None,
                    title: title.into(),
                    icon: None,
                    kind: PageKind::Database,
                })
                .unwrap()
                .id
        };
        let (projects, tasks) = (new("Projets"), new("Tâches"));
        write(&store, &projects, content(&[&tasks]));
        assert_eq!(store.backlinks(&tasks).unwrap(), std::slice::from_ref(&projects));
        write(&store, &projects, content(&[]));
        assert!(store.backlinks(&tasks).unwrap().is_empty());
    }

    #[test]
    fn github_issues_are_linked_from_documents_and_roadmap_items() {
        assert_eq!(
            issue_target(" Acme/API.rs#42 ").as_deref(),
            Some("github:acme/api.rs#42")
        );
        for bad in ["acme/api", "acme#4", "acme/api#0", "acme/api#x", "a b/c#1", "/api#1"] {
            assert_eq!(issue_target(bad), None, "{bad}");
        }
        let issue = |reference: &str| json!({ "type": "githubIssue", "attrs": { "reference": reference } });
        let document = json!({ "type": "doc", "content": [issue("acme/api#42"), issue("Acme/Api#42"), issue("")] });
        assert_eq!(
            extract(&PageKind::Document, &document),
            BTreeSet::from([("github:acme/api#42".to_owned(), ISSUE_LINK)])
        );
        let roadmap = json!({
            "properties": [],
            "rows": [
                { "id": "r1", "cells": {}, "content": { "type": "doc", "content": [issue("acme/api#7")] } },
                { "id": "r2", "cells": {} }
            ],
            "views": [],
        });
        assert_eq!(
            extract(&PageKind::Database, &roadmap),
            BTreeSet::from([("github:acme/api#7".to_owned(), ROADMAP_LINK)])
        );
        // Enregistrées : l'issue retrouve la page et la roadmap qui la citent, par l'index.
        let store = SqliteStore::open_in_memory().unwrap();
        let notes = page(&store, "Notes");
        write(
            &store,
            &notes,
            json!({ "type": "doc", "content": [issue("acme/api#7")] }),
        );
        let base = store
            .create_page(NewPage {
                parent_id: None,
                title: "Roadmap".into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id;
        write(&store, &base, roadmap);
        let mut found = store.backlinks("github:acme/api#7").unwrap();
        found.sort();
        let mut expected = vec![notes.clone(), base.clone()];
        expected.sort();
        assert_eq!(found, expected);
        write(&store, &notes, doc(vec![]));
        assert_eq!(store.backlinks("github:acme/api#7").unwrap(), vec![base]);
    }

    #[test]
    fn project_pages_are_linked_and_see_the_project() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (idea, plan) = (page(&store, "Idées"), page(&store, "Plan"));
        let project = store
            .create_page(NewPage {
                parent_id: None,
                title: "Projet".into(),
                icon: None,
                kind: PageKind::Project,
            })
            .unwrap()
            .id;
        let content = |ids: &[&str]| {
            json!({
                "status": "active",
                "milestones": [],
                "links": ids.iter().map(|id| json!({ "pageId": id, "role": "document" })).collect::<Vec<_>>(),
            })
        };
        write(&store, &project, content(&[&idea, &plan, &plan]));
        assert_eq!(
            extract(&PageKind::Project, &content(&[&idea])),
            BTreeSet::from([(idea.clone(), PROJECT_LINK)])
        );
        assert_eq!(store.backlinks(&idea).unwrap(), std::slice::from_ref(&project));
        assert_eq!(store.backlinks(&plan).unwrap(), std::slice::from_ref(&project));
        // Page détachée : le projet ne la cite plus.
        write(&store, &project, content(&[&plan]));
        assert!(store.backlinks(&idea).unwrap().is_empty());
        // Contenu mal formé : refusé, rien ne change.
        let bad = store.update_page(
            &project,
            PagePatch {
                content: Some(json!({ "links": "pas une liste" })),
                ..Default::default()
            },
        );
        assert!(bad.is_err());
        assert_eq!(store.backlinks(&plan).unwrap(), std::slice::from_ref(&project));
    }

    #[test]
    fn backlinks_follow_every_write() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let (a, b) = (page(&store, "A"), page(&store, "B"));
        write(&store, &a, doc(vec![mention(&target)]));
        write(&store, &b, doc(vec![mention(&target), mention(&b)]));
        assert_eq!(store.backlinks(&target).unwrap(), [a.clone(), b.clone()]);
        // Une page qui se cite elle-même n'est pas son propre rétrolien.
        assert!(store.backlinks(&b).unwrap().is_empty());

        // Mention retirée : le lien part avec elle.
        write(&store, &a, doc(vec![]));
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&b));

        // Corbeille : la source part avec ses liens, et revient avec eux.
        store.trash_page(&b).unwrap();
        assert!(store.backlinks(&target).unwrap().is_empty());
        store.trash_restore(&b, None).unwrap();
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&b));

        // Page reçue d'un autre appareil (synchronisation, archive) : indexée aussi.
        let mut copy = store.get_page(&a).unwrap();
        copy.id = "venue-d-ailleurs".into();
        copy.content = doc(vec![mention(&target)]);
        store.import_page(&copy).unwrap();
        let mut sources = store.backlinks(&target).unwrap();
        sources.sort();
        let mut expected = vec![b.clone(), copy.id.clone()];
        expected.sort();
        assert_eq!(sources, expected);

        // Renommer ou déplacer ne touche pas aux liens.
        store
            .update_page(
                &b,
                PagePatch {
                    title: Some("B renommée".into()),
                    ..Default::default()
                },
            )
            .unwrap();
        let mut expected = vec![b.clone(), target.clone()];
        expected.sort();
        assert_eq!(store.outgoing_links(&b).unwrap(), expected);
    }

    #[test]
    fn backfill_matches_extract() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let source = page(&store, "Source");
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [mention(&target), mention("disparue")] },
            { "type": "pageLink", "attrs": { "pageId": &target } },
            { "type": "pageMention", "attrs": { "pageId": null } },
        ]});
        write(&store, &source, content.clone());
        let indexed: Vec<(String, String, String)> = rows(&store);
        store.conn.execute("DELETE FROM links", []).unwrap();
        store.conn.execute_batch(BACKFILL).unwrap();
        assert_eq!(rows(&store), indexed);
        assert_eq!(indexed.len(), extract(&PageKind::Document, &content).len());
    }

    /// Base d'avant #96 (schéma 6) avec des mentions : la migration n° 7 remplit `links`.
    #[test]
    fn migration_backfills_existing_documents() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..6], None).unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, ?2, ?3, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(insert, params!["cible", "document", r#"{"type":"doc"}"#])
                .unwrap();
            let cites = doc(vec![mention("cible")]).to_string();
            conn.execute(insert, params!["source", "document", cites]).unwrap();
            // Un carnet ne cite rien ; un contenu illisible est ignoré sans bloquer la migration.
            conn.execute(insert, params!["carnet", "notebook", cites]).unwrap();
            conn.execute(insert, params!["abimee", "document", r#"{"type":"pageMention""#])
                .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks("cible").unwrap(), ["source"]);
        assert!(store.outgoing_links("carnet").unwrap().is_empty());
        assert!(dir.path().join("backups").exists());
    }

    // --- Lignes de base (ADR 0021 §5) -------------------------------------------------------

    fn row_mention(page: &str, row: &str) -> Value {
        json!({ "type": "pageMention", "attrs": { "pageId": page, "rowId": row, "title": "x" } })
    }

    fn database(store: &SqliteStore, title: &str) -> String {
        store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind: PageKind::Database,
            })
            .unwrap()
            .id
    }

    /// Base aux lignes `(id, contenu)`, reliée aux bases `relations` par une propriété Relation.
    fn base(rows: &[(&str, Option<Value>)], relations: &[&str]) -> Value {
        let mut properties = vec![json!({ "id": "t", "name": "Nom", "type": "title" })];
        properties.extend(
            relations
                .iter()
                .map(|r| json!({ "id": r, "type": "relation", "relation": { "databaseId": r } })),
        );
        json!({
            "properties": properties,
            "rows": rows.iter().map(|(id, content)| {
                let mut row = json!({ "id": id, "cells": { "t": id } });
                if let Some(content) = content {
                    row["content"] = content.clone();
                }
                row
            }).collect::<Vec<_>>(),
            "views": [],
        })
    }

    fn from_page(id: &str) -> Backlink {
        Backlink {
            page_id: id.into(),
            row_id: None,
        }
    }

    fn from_row(id: &str, row: &str) -> Backlink {
        Backlink {
            page_id: id.into(),
            row_id: Some(row.into()),
        }
    }

    fn row_rows(store: &SqliteStore) -> Vec<(String, String, String, String, String)> {
        let mut stmt = store
            .conn
            .prepare(
                "SELECT source, source_row, target, target_row, kind FROM row_links
                 ORDER BY source, source_row, target, target_row, kind",
            )
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap()
    }

    #[test]
    fn extract_rows_reads_the_row_a_link_targets() {
        let content = json!({ "type": "doc", "content": [
            { "type": "paragraph", "content": [row_mention("base", "r1"), mention("base"), row_mention("base", "r1")] },
            { "type": "pageLink", "attrs": { "pageId": "base", "rowId": "r2" } },
            // Ligne vide ou d'un autre type : la page elle-même.
            { "type": "pageLink", "attrs": { "pageId": "autre", "rowId": "" } },
            { "type": "pageMention", "attrs": { "pageId": "autre", "rowId": 3 } },
            // Une citation de bloc ne vise jamais une ligne.
            { "type": "blockRef", "attrs": { "pageId": "page", "blockId": "b", "rowId": "r9" } },
        ]});
        let link = |target: &str, target_row: &str, kind: &'static str| RowLink {
            source_row: String::new(),
            target: target.into(),
            target_row: target_row.into(),
            kind,
        };
        assert_eq!(
            extract_rows(&PageKind::Document, &content),
            BTreeSet::from([
                link("autre", "", "pageLink"),
                link("autre", "", "pageMention"),
                link("base", "", "pageMention"),
                link("base", "r1", "pageMention"),
                link("base", "r2", "pageLink"),
                link("page", "", "blockRef"),
            ])
        );
        // Lien de page à page : ce qui vise une ligne n'en est pas un.
        assert_eq!(
            extract(&PageKind::Document, &content),
            BTreeSet::from([
                ("autre".to_owned(), "pageLink"),
                ("autre".to_owned(), "pageMention"),
                ("base".to_owned(), "pageMention"),
                ("page".to_owned(), "blockRef"),
            ])
        );
    }

    #[test]
    fn a_link_in_a_row_keeps_its_row_as_source() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let other = page(&store, "Autre");
        let citing = page(&store, "Document");
        let books = database(&store, "Lectures");
        write(&store, &citing, doc(vec![mention(&target)]));
        write(
            &store,
            &books,
            base(
                &[
                    ("r1", Some(doc(vec![mention(&target)]))),
                    ("r2", Some(doc(vec![mention(&target), mention(&other)]))),
                    ("r3", None),
                ],
                &[],
            ),
        );
        // Comme avant : la base est citée parmi les pages.
        assert_eq!(store.backlinks(&target).unwrap(), [citing.clone(), books.clone()]);
        // Et chaque ligne qui porte le lien est nommée, à la place de sa base.
        assert_eq!(
            store.backlinks_of(&target, None).unwrap(),
            [from_page(&citing), from_row(&books, "r1"), from_row(&books, "r2")]
        );
        assert_eq!(store.backlinks_of(&other, None).unwrap(), [from_row(&books, "r2")]);

        // Ligne supprimée : ses liens partent avec elle. Lien retiré d'une ligne : lui seul.
        write(
            &store,
            &books,
            base(&[("r2", Some(doc(vec![mention(&other)]))), ("r3", None)], &[]),
        );
        assert_eq!(store.backlinks_of(&target, None).unwrap(), [from_page(&citing)]);
        assert_eq!(store.backlinks_of(&other, None).unwrap(), [from_row(&books, "r2")]);

        // Corbeille : la base part avec les liens de ses lignes, et revient avec eux.
        store.trash_page(&books).unwrap();
        assert!(store.backlinks_of(&other, None).unwrap().is_empty());
        assert!(row_rows(&store).is_empty());
        store.trash_restore(&books, None).unwrap();
        assert_eq!(store.backlinks_of(&other, None).unwrap(), [from_row(&books, "r2")]);
    }

    #[test]
    fn a_row_has_its_own_backlinks() {
        let store = SqliteStore::open_in_memory().unwrap();
        let books = database(&store, "Lectures");
        let citing = page(&store, "Document");
        let block = page(&store, "Bloc");
        write(
            &store,
            &books,
            base(
                &[
                    ("r1", None),
                    // Une ligne cite sa voisine, et se cite elle-même.
                    (
                        "r2",
                        Some(doc(vec![row_mention(&books, "r1"), row_mention(&books, "r2")])),
                    ),
                ],
                &[],
            ),
        );
        write(&store, &citing, doc(vec![row_mention(&books, "r1"), mention(&books)]));
        write(
            &store,
            &block,
            json!({ "type": "doc", "content": [{ "type": "pageLink", "attrs": { "pageId": books, "rowId": "r1" } }] }),
        );
        assert_eq!(
            store.backlinks_of(&books, Some("r1")).unwrap(),
            [from_row(&books, "r2"), from_page(&citing), from_page(&block)]
        );
        // Une ligne n'est pas son propre rétrolien ; une ligne inconnue n'en a pas.
        assert!(store.backlinks_of(&books, Some("r2")).unwrap().is_empty());
        assert!(store.backlinks_of(&books, Some("absente")).unwrap().is_empty());
        // Citer une ligne n'est pas citer sa base : seul le document qui cite la base y figure.
        assert_eq!(store.backlinks_of(&books, None).unwrap(), [from_page(&citing)]);
        assert_eq!(store.backlinks(&books).unwrap(), std::slice::from_ref(&citing));

        // La ligne visée est supprimée : rien n'échoue, les liens qui la visent restent pour son
        // retour (une ligne envoyée sans `content` garde le sien : `r2` la cite toujours).
        write(&store, &books, base(&[("r2", None)], &[]));
        assert_eq!(
            store.backlinks_of(&books, Some("r1")).unwrap(),
            [from_row(&books, "r2"), from_page(&citing), from_page(&block)]
        );
        // La mention retirée, le lien part.
        write(&store, &citing, doc(vec![]));
        assert_eq!(
            store.backlinks_of(&books, Some("r1")).unwrap(),
            [from_row(&books, "r2"), from_page(&block)]
        );
    }

    /// `set_row_content` (l'interface écrit le contenu d'une fiche seul) : les liens de cette
    /// ligne, sans toucher à ceux des autres lignes ni à ceux de la base. Avant le lot, il
    /// réécrivait les liens de la base d'après les seuls contenus : ses relations disparaissaient.
    #[test]
    fn writing_one_row_content_only_touches_its_links() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let other = page(&store, "Autre");
        let authors = database(&store, "Auteurs");
        let books = database(&store, "Lectures");
        write(
            &store,
            &books,
            base(&[("r1", Some(doc(vec![mention(&target)]))), ("r2", None)], &[&authors]),
        );
        assert_eq!(store.backlinks(&authors).unwrap(), std::slice::from_ref(&books));

        store
            .set_row_content(&books, "r2", Some(doc(vec![mention(&target), mention(&other)])))
            .unwrap();
        assert_eq!(
            store.backlinks_of(&target, None).unwrap(),
            [from_row(&books, "r1"), from_row(&books, "r2")]
        );
        assert_eq!(store.backlinks_of(&other, None).unwrap(), [from_row(&books, "r2")]);
        // La relation de la base est toujours là.
        assert_eq!(store.backlinks(&authors).unwrap(), std::slice::from_ref(&books));
        assert_eq!(store.backlinks_of(&authors, None).unwrap(), [from_page(&books)]);

        // Contenu effacé : la ligne ne cite plus rien, sa voisine cite toujours la cible.
        store.set_row_content(&books, "r2", None).unwrap();
        assert_eq!(store.backlinks_of(&target, None).unwrap(), [from_row(&books, "r1")]);
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&books));
        assert!(store.backlinks(&other).unwrap().is_empty());
        store.set_row_content(&books, "r1", None).unwrap();
        assert!(store.backlinks(&target).unwrap().is_empty());
        assert_eq!(store.backlinks(&authors).unwrap(), std::slice::from_ref(&books));

        // Même résultat que si la base était réindexée en entier.
        store
            .set_row_content(&books, "r1", Some(doc(vec![row_mention(&books, "r2")])))
            .unwrap();
        let (pages, by_row) = (rows(&store), row_rows(&store));
        store.reindex_links(&books).unwrap();
        assert_eq!((rows(&store), row_rows(&store)), (pages, by_row));
    }

    /// Relecture de la PR 508, point 4 : une ligne sans identifiant (inhabituelle) garde ses liens,
    /// au nom de la base, quand le contenu d'une autre ligne est écrit.
    #[test]
    fn a_row_without_id_keeps_its_links_when_another_row_is_written() {
        let store = SqliteStore::open_in_memory().unwrap();
        let target = page(&store, "Cible");
        let other = page(&store, "Autre");
        let books = database(&store, "Lectures");
        write(
            &store,
            &books,
            json!({
                "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
                "rows": [
                    { "cells": { "t": "sans identifiant" }, "content": doc(vec![mention(&target)]) },
                    { "id": "r2", "cells": { "t": "r2" } },
                ],
                "views": [],
            }),
        );
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&books));
        store
            .set_row_content(&books, "r2", Some(doc(vec![mention(&other)])))
            .unwrap();
        assert_eq!(store.backlinks(&target).unwrap(), std::slice::from_ref(&books));
        assert_eq!(store.backlinks_of(&target, None).unwrap(), [from_page(&books)]);
        assert_eq!(store.backlinks_of(&other, None).unwrap(), [from_row(&books, "r2")]);
        let (pages, by_row) = (rows(&store), row_rows(&store));
        store.reindex_links(&books).unwrap();
        assert_eq!((rows(&store), row_rows(&store)), (pages, by_row));
    }

    /// Point 4, suite : deux lignes au même identifiant. `set_row_content` n'écrit que la
    /// première ; les liens de la seconde restent.
    #[test]
    fn rows_sharing_an_id_keep_the_links_of_both() {
        let store = SqliteStore::open_in_memory().unwrap();
        let (a, b, c) = (page(&store, "A"), page(&store, "B"), page(&store, "C"));
        let books = database(&store, "Lectures");
        write(
            &store,
            &books,
            json!({
                "properties": [{ "id": "t", "name": "Nom", "type": "title" }],
                "rows": [
                    { "id": "r1", "cells": { "t": "un" }, "content": doc(vec![mention(&a)]) },
                    { "id": "r1", "cells": { "t": "deux" }, "content": doc(vec![mention(&b)]) },
                ],
                "views": [],
            }),
        );
        store
            .set_row_content(&books, "r1", Some(doc(vec![mention(&c)])))
            .unwrap();
        let rows_now = &store.get_page(&books).unwrap().content["rows"];
        assert_eq!(rows_now[0]["content"], doc(vec![mention(&c)]));
        assert_eq!(rows_now[1]["content"], doc(vec![mention(&b)]));
        assert!(store.backlinks(&a).unwrap().is_empty());
        assert_eq!(store.backlinks(&b).unwrap(), std::slice::from_ref(&books));
        assert_eq!(store.backlinks(&c).unwrap(), std::slice::from_ref(&books));
        let (pages, by_row) = (rows(&store), row_rows(&store));
        store.reindex_links(&books).unwrap();
        assert_eq!((rows(&store), row_rows(&store)), (pages, by_row));
    }

    /// Relecture de la PR 510, point 6 : une réparation qui échoue n'empêche pas d'ouvrir la base.
    /// Son drapeau reste, elle reprend au lancement suivant.
    #[test]
    fn a_failing_repair_does_not_block_opening() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, MIGRATIONS, None).unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, 'database', ?2, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(insert, params!["auteurs", r#"{"properties":[],"rows":[],"views":[]}"#])
                .unwrap();
            conn.execute(
                insert,
                params![
                    "base",
                    r#"{"properties":[{"id":"a","type":"relation","relation":{"databaseId":"auteurs"}}],"rows":[],"views":[]}"#
                ],
            )
            .unwrap();
            conn.execute(
                "INSERT OR REPLACE INTO settings (key, value) VALUES (?1, 'true')",
                [ROW_LINKS_REPAIR_KEY],
            )
            .unwrap();
            conn.execute_batch(
                "CREATE TRIGGER essai_echec BEFORE INSERT ON links BEGIN SELECT RAISE(ABORT, 'essai'); END;",
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert!(store.backlinks("auteurs").unwrap().is_empty());
        assert!(
            store.get_setting(ROW_LINKS_REPAIR_KEY).unwrap().is_some(),
            "drapeau gardé"
        );
        store.conn.execute_batch("DROP TRIGGER essai_echec;").unwrap();
        drop(store);
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks("auteurs").unwrap(), ["base"]);
        assert!(store.get_setting(ROW_LINKS_REPAIR_KEY).unwrap().is_none());
    }

    /// Relecture de la PR 508, points 3 et 5 : une base déjà passée au schéma 23 (son rattrapage
    /// fait) est réparée une fois à l'ouverture suivante. La base est amenée au schéma 23 par les
    /// 23 premières migrations : le test ne dépend pas de celles qui viennent après.
    #[test]
    fn a_base_already_at_schema_23_is_repaired_once() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let base_content = r#"{"properties":[{"id":"t","type":"title"},{"id":"a","type":"relation","relation":{"databaseId":"auteurs"}}],"rows":[],"views":[]}"#;
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..23], None).unwrap();
            // Le rattrapage de la n° 23 a eu lieu : son drapeau est consommé.
            conn.execute("DELETE FROM settings WHERE key = ?1", [ROW_LINKS_KEY])
                .unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, ?2, ?3, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(
                insert,
                params!["auteurs", "database", r#"{"properties":[],"rows":[],"views":[]}"#],
            )
            .unwrap();
            conn.execute(insert, params!["base", "database", base_content]).unwrap();
            conn.execute(
                "INSERT INTO db_rows (page_id, position, data) VALUES ('base', 0, ?1)",
                [r#"{"id":"r1","cells":{"t":"Un"}}"#],
            )
            .unwrap();
            // Un document reçu avant la mise à jour, indexé par le cœur d'avant comme citant la base.
            conn.execute(
                insert,
                params!["recu", "document", doc(vec![row_mention("base", "r1")]).to_string()],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO links (source, target, kind) VALUES ('recu', 'base', 'pageMention')",
                [],
            )
            .unwrap();
            // La relation de la base, effacée de `links` par l'ancien `set_row_content` : absente.
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks_of("base", Some("r1")).unwrap(), [from_page("recu")]);
        assert!(!store.backlinks("base").unwrap().contains(&"recu".to_owned()));
        assert_eq!(store.backlinks("auteurs").unwrap(), ["base"]);
        drop(store);

        // Une fois : un lien abîmé après coup n'est plus réparé à l'ouverture suivante.
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute("DELETE FROM links WHERE source = 'base'", [])
            .unwrap();
        let store = SqliteStore::open(&path).unwrap();
        assert!(store.backlinks("auteurs").unwrap().is_empty());
    }

    /// Relecture de la PR 511, point 9 : la même réparation sur une **vraie** base, celle d'avant
    /// le lot R1.3 (`avant-r1.3.db`, schéma 22), que le cœur amène au schéma 23 par ses 23
    /// premières migrations, rattrapage de la n° 23 compris. Ne dépend pas des migrations suivantes.
    #[test]
    fn a_real_base_left_at_schema_23_is_repaired_once() {
        use crate::store::MIGRATIONS;
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        std::fs::copy(
            concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/avant-r1.3.db"),
            &path,
        )
        .unwrap();
        let store = SqliteStore::open_with_migrations(&path, &MIGRATIONS[..23]).unwrap();
        assert_eq!(store.schema_version().unwrap(), 23);
        assert!(store.get_setting(ROW_LINKS_KEY).unwrap().is_none(), "rattrapage fait");
        // Ce qu'un appareil d'avant le lot a pu laisser ensuite : un document reçu qui cite une
        // ligne, indexé comme citant la base, et la relation de « Courses » effacée de `links` par
        // l'ancien `set_row_content` (le contenu de ses lignes ne cite plus rien).
        store
            .conn
            .execute(
                "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                 VALUES ('recu', NULL, 'Reçu', NULL, 'document', ?1, 99, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')",
                [doc(vec![row_mention("lectures", "r1")]).to_string()],
            )
            .unwrap();
        store
            .conn
            .execute_batch(
                "INSERT INTO links (source, target, kind) VALUES ('recu', 'lectures', 'pageMention');
                 DELETE FROM links WHERE source = 'courses';
                 DELETE FROM row_links WHERE source = 'courses';",
            )
            .unwrap();
        let text = doc(vec![
            serde_json::json!({ "type": "text", "text": "du texte seulement" }),
        ]);
        let changed = store
            .conn
            .execute(
                "UPDATE db_rows SET content = ?1 WHERE page_id = 'courses' AND content IS NOT NULL",
                [text.to_string()],
            )
            .unwrap();
        assert!(changed > 0);
        drop(store);

        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks_of("lectures", Some("r1")).unwrap(), [from_page("recu")]);
        assert_eq!(store.backlinks("auteurs").unwrap(), ["lectures", "courses"]);
        drop(store);

        // Une fois : un lien abîmé après coup n'est plus réparé à l'ouverture suivante.
        rusqlite::Connection::open(&path)
            .unwrap()
            .execute("DELETE FROM links WHERE source = 'courses'", [])
            .unwrap();
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(store.backlinks("auteurs").unwrap(), ["lectures"]);
    }

    /// Une base reliée à la page qu'une de ses lignes cite : la base en son nom, et la ligne.
    #[test]
    fn a_base_related_to_what_its_row_cites_is_listed_twice() {
        let store = SqliteStore::open_in_memory().unwrap();
        let authors = database(&store, "Auteurs");
        let books = database(&store, "Lectures");
        write(
            &store,
            &books,
            base(&[("r1", Some(doc(vec![mention(&authors)])))], &[&authors]),
        );
        assert_eq!(
            store.backlinks_of(&authors, None).unwrap(),
            [from_page(&books), from_row(&books, "r1")]
        );
    }

    /// Base d'avant le lot (schéma 22) : la migration n° 23 crée `row_links`, et le premier
    /// lancement la remplit pour les bases dont une ligne cite déjà quelque chose.
    #[test]
    fn migration_names_the_rows_of_existing_links() {
        use crate::store::{migrate, MIGRATIONS};
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        {
            let mut conn = rusqlite::Connection::open(&path).unwrap();
            migrate(&mut conn, &MIGRATIONS[..22], None).unwrap();
            let insert = "INSERT INTO pages (id, parent_id, title, icon, kind, content, position, created_at, updated_at)
                          VALUES (?1, NULL, ?1, NULL, ?2, ?3, 1, '2026-11-01T00:00:00+00:00', '2026-11-01T00:00:00+00:00')";
            conn.execute(insert, params!["cible", "document", r#"{"type":"doc"}"#])
                .unwrap();
            conn.execute(
                insert,
                params![
                    "base",
                    "database",
                    r#"{"properties":[{"id":"t","type":"title"}],"rows":[],"views":[]}"#
                ],
            )
            .unwrap();
            conn.execute(
                "INSERT INTO db_rows (page_id, position, data, content) VALUES ('base', 0, ?1, ?2)",
                params![
                    r#"{"id":"r1","cells":{"t":"Un"}}"#,
                    doc(vec![mention("cible")]).to_string()
                ],
            )
            .unwrap();
            // Tel que l'écrivait le cœur d'avant : la base cite la page, sans dire par quelle ligne.
            conn.execute(
                "INSERT INTO links (source, target, kind) VALUES ('base', 'cible', 'pageMention')",
                [],
            )
            .unwrap();
        }
        let store = SqliteStore::open(&path).unwrap();
        assert_eq!(
            rows(&store),
            [("base".to_owned(), "cible".to_owned(), "pageMention".to_owned())]
        );
        assert_eq!(store.backlinks_of("cible", None).unwrap(), [from_row("base", "r1")]);
        assert!(store.get_setting(ROW_LINKS_KEY).unwrap().is_none());
        assert!(dir.path().join("backups").exists());
    }

    /// Suite partagée avec le moteur de démonstration (`src/lib/pageLinks.test.ts`) : les mêmes
    /// pages donnent les mêmes rétroliens, de page et de ligne.
    #[test]
    fn shared_cases_match_the_demo_engine() {
        let suite: Value = serde_json::from_str(include_str!("../tests/fixtures/links_cases.json")).unwrap();
        let store = SqliteStore::open_in_memory().unwrap();
        for page in suite["pages"].as_array().unwrap() {
            let at = chrono::Utc::now();
            store
                .import_page(&crate::model::Page {
                    id: page["id"].as_str().unwrap().into(),
                    parent_id: None,
                    title: page["id"].as_str().unwrap().into(),
                    icon: None,
                    cover: None,
                    kind: PageKind::parse(page["kind"].as_str().unwrap()),
                    content: page["content"].clone(),
                    schema: 1,
                    position: page["position"].as_f64().unwrap(),
                    created_at: at,
                    updated_at: at,
                })
                .unwrap();
        }
        for case in suite["backlinks"].as_array().unwrap() {
            let target = case["target"].as_str().unwrap();
            assert_eq!(
                json!(store.backlinks(target).unwrap()),
                case["expected"],
                "pages qui citent {target}"
            );
        }
        for case in suite["sources"].as_array().unwrap() {
            let found = store
                .backlinks_of(case["target"].as_str().unwrap(), case["row"].as_str())
                .unwrap();
            assert_eq!(
                serde_json::to_value(found).unwrap(),
                case["expected"],
                "{}",
                case["name"]
            );
        }
    }

    fn rows(store: &SqliteStore) -> Vec<(String, String, String)> {
        let mut stmt = store
            .conn
            .prepare("SELECT source, target, kind FROM links ORDER BY source, target, kind")
            .unwrap();
        stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .unwrap()
            .collect::<std::result::Result<_, _>>()
            .unwrap()
    }
}
