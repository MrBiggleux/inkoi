//! Compteur de mots et objectifs d'écriture (L1.8, ADR 0016 §5).
//!
//! Les mots d'une page viennent du texte déjà extrait pour la recherche (`search_text`, sans le
//! titre) : aucun document n'est relu. À chaque enregistrement par l'éditeur (`save_doc`), la
//! table `writing_days` garde, pour la page et le jour local, ses mots avant la première écriture
//! du jour (`start`) et après la dernière (`words`) : les mots écrits ce jour-là sont la
//! différence, jamais négative (une page raccourcie compte pour zéro). Un import, une
//! synchronisation ou une archive ne passent pas par là : ils ne comptent pas comme écrits.
//!
//! La table ne se synchronise pas (chaque appareil compte ce qu'on y écrit). Une entrée scellée
//! du journal (ADR 0012) n'y entre jamais.

use std::collections::HashMap;

use chrono::{Days, NaiveDate};
use rusqlite::{params, OptionalExtension};
use serde::Serialize;

use crate::book::count_words;
use crate::error::Result;
use crate::store::SqliteStore;

pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE writing_days (
        page_id TEXT NOT NULL,
        day     TEXT NOT NULL,
        start   INTEGER NOT NULL,
        words   INTEGER NOT NULL,
        PRIMARY KEY (page_id, day)
    ) WITHOUT ROWID;
    CREATE INDEX writing_days_day ON writing_days(day);
"#;

/// Mots écrits un jour donné (`AAAA-MM-JJ`, jour local de l'appareil).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WritingDay {
    pub day: String,
    #[cfg_attr(test, ts(type = "number"))]
    pub words: u64,
}

/// Avancement de l'écriture d'un livre (ou de tout l'espace) : mots écrits aujourd'hui, jours
/// récents (le plus ancien d'abord, jours sans écriture compris) et série de jours d'écriture.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct WritingStats {
    #[cfg_attr(test, ts(type = "number"))]
    pub today: u64,
    pub days: Vec<WritingDay>,
    /// Jours consécutifs avec des mots écrits, jusqu'à aujourd'hui (ou hier, si rien encore
    /// aujourd'hui : la série n'est pas perdue avant la fin de la journée).
    pub streak: u32,
    /// Meilleure journée de la période.
    #[cfg_attr(test, ts(type = "number"))]
    pub best: u64,
}

/// Jour local de l'appareil.
pub fn today_local() -> NaiveDate {
    chrono::Local::now().date_naive()
}

const DAY_FORMAT: &str = "%Y-%m-%d";

impl SqliteStore {
    /// Mots du texte indexé d'une page (sans son titre).
    pub(crate) fn page_words(&self, page_id: &str) -> Result<u64> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT text FROM search_text WHERE page_id = ?1 AND block <> ''")?;
        let mut rows = stmt.query([page_id])?;
        let mut words = 0;
        while let Some(row) = rows.next()? {
            words += count_words(&row.get::<_, String>(0)?);
        }
        Ok(words)
    }

    /// Avant une écriture : les mots de la page si c'est sa première écriture du jour (`start`),
    /// sinon `None` (rien à relire, la ligne du jour existe déjà).
    pub(crate) fn writing_before(&self, page_id: &str, day: NaiveDate) -> Result<Option<u64>> {
        let day = day.format(DAY_FORMAT).to_string();
        let known: bool = self
            .conn
            .prepare_cached("SELECT 1 FROM writing_days WHERE page_id = ?1 AND day = ?2")?
            .query_row(params![page_id, day], |_| Ok(()))
            .optional()?
            .is_some();
        if known {
            return Ok(None);
        }
        self.page_words(page_id).map(Some)
    }

    /// Après une écriture : mots de la page à cet instant, pour le jour `day`.
    pub(crate) fn record_writing(&self, page_id: &str, day: NaiveDate, before: Option<u64>) -> Result<()> {
        let words = self.page_words(page_id)?;
        let day = day.format(DAY_FORMAT).to_string();
        self.conn
            .prepare_cached(
                "INSERT INTO writing_days (page_id, day, start, words) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (page_id, day) DO UPDATE SET words = excluded.words",
            )?
            .execute(params![page_id, day, before.unwrap_or(words) as i64, words as i64])?;
        Ok(())
    }

    /// Avancement de l'écriture sur les `days` derniers jours jusqu'à `today` : dans la branche
    /// de `scope` (un livre et ses parties), ou dans tout l'espace.
    pub fn writing_stats(&self, scope: Option<&str>, today: NaiveDate, days: u32) -> Result<WritingStats> {
        let days = days.clamp(1, 366);
        let from = today.checked_sub_days(Days::new(u64::from(days - 1))).unwrap_or(today);
        // Mots écrits par jour : somme, par page, de ce qui a été ajouté ce jour-là.
        let branch = "WITH RECURSIVE branch(id) AS (
                          SELECT id FROM pages WHERE id = ?1
                          UNION
                          SELECT p.id FROM pages p JOIN branch b ON p.parent_id = b.id
                      )";
        let filter = if scope.is_some() {
            "AND page_id IN (SELECT id FROM branch)"
        } else {
            "AND ?1 IS NULL"
        };
        let per_day = |since: Option<&str>, limit: i64| -> Result<Vec<(String, u64)>> {
            let sql = format!(
                "{prefix} SELECT day, SUM(MAX(words - start, 0)) AS written FROM writing_days
                 WHERE day >= ?2 {filter}
                 GROUP BY day HAVING written > 0 ORDER BY day DESC LIMIT ?3",
                prefix = if scope.is_some() { branch } else { "" },
            );
            let mut stmt = self.conn.prepare(&sql)?;
            let rows = stmt.query_map(params![scope, since.unwrap_or(""), limit], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?.max(0) as u64))
            })?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        };

        let recent: HashMap<String, u64> = per_day(Some(&from.format(DAY_FORMAT).to_string()), 400)?
            .into_iter()
            .collect();
        let mut list = Vec::with_capacity(days as usize);
        let mut day = from;
        while day <= today {
            let key = day.format(DAY_FORMAT).to_string();
            list.push(WritingDay {
                words: recent.get(&key).copied().unwrap_or(0),
                day: key,
            });
            day = match day.succ_opt() {
                Some(next) => next,
                None => break,
            };
        }

        // Série : jours d'écriture consécutifs, en remontant depuis aujourd'hui (ou hier).
        let written: Vec<NaiveDate> = per_day(None, 3660)?
            .into_iter()
            .filter_map(|(d, _)| NaiveDate::parse_from_str(&d, DAY_FORMAT).ok())
            .filter(|d| *d <= today)
            .collect();
        let mut streak = 0;
        let mut expected = if written.first() == Some(&today) {
            today
        } else {
            today.pred_opt().unwrap_or(today)
        };
        for d in written {
            if d != expected {
                break;
            }
            streak += 1;
            expected = match d.pred_opt() {
                Some(previous) => previous,
                None => break,
            };
        }

        Ok(WritingStats {
            today: list.last().map_or(0, |d| d.words),
            best: list.iter().map(|d| d.words).max().unwrap_or(0),
            days: list,
            streak,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{NewPage, PageKind, PagePatch};
    use serde_json::json;

    fn day(s: &str) -> NaiveDate {
        NaiveDate::parse_from_str(s, DAY_FORMAT).unwrap()
    }

    fn page(store: &SqliteStore, parent: Option<&str>, kind: PageKind) -> String {
        store
            .create_page(NewPage {
                parent_id: parent.map(Into::into),
                title: "Titre qui ne compte pas".into(),
                icon: None,
                kind,
            })
            .unwrap()
            .id
    }

    fn write(store: &SqliteStore, id: &str, text: &str, on: &str) {
        let before = store.writing_before(id, day(on)).unwrap();
        store
            .update_page(
                id,
                PagePatch {
                    content: Some(json!({ "type": "doc", "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": text }] }
                    ]})),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        store.record_writing(id, day(on), before).unwrap();
    }

    #[test]
    fn counts_words_written_each_day_in_a_book() {
        let store = SqliteStore::open_in_memory().unwrap();
        let book = page(&store, None, PageKind::Book);
        let one = page(&store, Some(&book), PageKind::Document);
        let two = page(&store, Some(&book), PageKind::Document);
        let elsewhere = page(&store, None, PageKind::Document);

        write(&store, &one, "un deux trois", "2026-11-20");
        write(&store, &one, "un deux trois quatre cinq", "2026-11-20");
        // Le lendemain : deux mots de plus ; le 22, quatre mots écrits puis trois effacés.
        write(&store, &one, "un deux trois quatre cinq six sept", "2026-11-21");
        write(&store, &two, "a b c d", "2026-11-22");
        write(&store, &two, "a", "2026-11-22");
        write(&store, &two, "a b c d e f", "2026-11-23");
        write(&store, &elsewhere, "hors du livre", "2026-11-23");

        let stats = store.writing_stats(Some(&book), day("2026-11-23"), 7).unwrap();
        let words: Vec<u64> = stats.days.iter().map(|d| d.words).collect();
        assert_eq!(words, [0, 0, 0, 5, 2, 1, 5]);
        assert_eq!(stats.days.first().unwrap().day, "2026-11-17");
        assert_eq!(stats.today, 5);
        assert_eq!(stats.best, 5);
        assert_eq!(stats.streak, 4);

        // Tout l'espace : la page hors du livre compte aussi.
        let all = store.writing_stats(None, day("2026-11-23"), 3).unwrap();
        assert_eq!(all.today, 8);
        assert_eq!(all.days.len(), 3);
    }

    #[test]
    fn a_streak_survives_until_the_end_of_today() {
        let store = SqliteStore::open_in_memory().unwrap();
        let doc = page(&store, None, PageKind::Document);
        write(&store, &doc, "un", "2026-11-20");
        write(&store, &doc, "un deux", "2026-11-21");
        write(&store, &doc, "un deux trois", "2026-11-22");
        // Rien encore le 23 : la série d'hier tient.
        let stats = store.writing_stats(None, day("2026-11-23"), 30).unwrap();
        assert_eq!((stats.today, stats.streak), (0, 3));
        // Le 25 sans avoir écrit le 24 : la série est perdue.
        assert_eq!(store.writing_stats(None, day("2026-11-25"), 30).unwrap().streak, 0);
    }
}
