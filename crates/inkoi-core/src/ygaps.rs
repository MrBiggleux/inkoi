//! Pages touchées par #635 : réparation unique des écritures perdues à l'ouverture (#638).
//!
//! Avant #637, la première écriture de chaque ouverture d'une page par l'éditeur (le paragraphe
//! vide ajouté en fin de document, horloge 0 d'un nouveau client Yjs) n'était jamais enregistrée ;
//! les suivantes du même client l'étaient. Il en reste, dans l'état gardé (`doc_states`, mises à
//! jour en attente comprises) et dans le coffre, des clients dont l'horloge 0 manque : le trou
//! `[0, 1)`. Yjs (l'éditeur) exige la continuité des horloges d'un client et laisse en attente
//! tout ce qu'il a écrit ; yrs (le cœur) en intègre une partie par-dessus le trou (`Skip`) ; le
//! contenu JSON de la page porte tout. Trois vues, qui ne disent pas la même chose.
//!
//! **Réparation (décision de l'auteur, 8 décembre 2026, complément de l'ADR 0005)** : combler
//! l'horloge 0 de chaque client touché par une structure effacée (GC) de longueur 1
//! ([`fill_update`]). Ses octets ne dépendent que du client : tout appareil qui répare le même
//! client écrit les mêmes, et Yjs comme yrs les fusionnent sans divergence. Une fois le trou
//! comblé, tout ce qui attendait s'intègre, dans les deux moteurs.
//!
//! - **Repérer** ([`SqliteStore::doc_gaps_pending`]) : une fois, au premier passage de
//!   synchronisation qui ne trouve pas le marqueur [`SCANNED_KEY`] (écrit ensuite). L'état et les mises à
//!   jour en attente de chaque document sont décodés sans être intégrés ([`ydoc::Held`]). Seul le
//!   trou exact `[0, 1)` est la signature de #635 : une page qui a un autre trou est laissée telle
//!   quelle, et comptée. Les documents à la corbeille sont repérés aussi, et jugés à leur retour.
//!   Les pages repérées sont rangées dans `doc_gaps` : les lancements suivants ne parcourent plus
//!   rien.
//! - **Juger** : ne sont comblés que les clients de cet appareil. Un client l'est s'il est dans
//!   `doc_clients` (ses éditeurs depuis #592), ou si aucun journal d'un autre appareil n'en porte
//!   de structure pour ce document : l'écriture qui attend n'est jamais arrivée par le coffre.
//!   C'est la synchronisation qui lit les journaux (`others`, coffre ouvert) ; sans verdict pour
//!   une page, elle attend le passage suivant. Une page dont un client touché n'est pas de cet
//!   appareil est laissée telle quelle, et comptée. Limite : un appareil qui tient le même trou
//!   republie tout le client à chaque envoi (le vecteur d'état d'un état troué ne le compte pas) ;
//!   une page où un autre appareil a écrit depuis est donc laissée partout.
//! - **Ce que le comblement effacerait** : une structure qui dépend du paragraphe perdu (texte
//!   tapé dedans, bloc posé contre lui) a pour parent ou pour voisin un GC une fois le trou
//!   comblé ; Yjs et yrs l'effacent. Avant le comblement, yrs la garde en attente (seules les
//!   structures qui en dépendent y attendent). Une page où yrs garde quelque chose en attente est
//!   donc laissée telle quelle, et comptée : rien n'est jamais effacé en silence.
//! - **Combler** ([`SqliteStore::repair_doc_gaps`]) : en une transaction, après une sauvegarde
//!   de la base (`before-gaps`), elle-même précédée d'un essai à blanc (une réparation qui
//!   échouerait à chaque passage ne doit pas faire une sauvegarde à chaque passage). Pour chaque
//!   page : une version (« Avant une réparation »), l'état comblé (à publier), puis le contenu
//!   JSON relu de l'état par le chemin d'une fusion reçue (index, tâches, relations, aperçus).

use std::collections::{HashMap, HashSet};

use rusqlite::{params, OptionalExtension};
use yrs::{ReadTxn, Transact};

use crate::error::{CoreError, Result};
use crate::model::PageKind;
use crate::store::SqliteStore;
use crate::versions::VersionOrigin;
use crate::ydoc::{self, Held};

/// Migration n° 31 (#638) : la table des pages repérées. Elle n'écrit rien d'autre : une base
/// ouverte sans passage de synchronisation garde ses données telles quelles.
///
/// `clients` : clients Yjs dont l'horloge 0 manque (tableau JSON de nombres) ; `outcome` : ce qui
/// en a été décidé ([`Outcome`]).
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE doc_gaps (
        page_id  TEXT PRIMARY KEY,
        clients  TEXT NOT NULL,
        outcome  TEXT NOT NULL
    ) WITHOUT ROWID;
"#;

/// Marqueur du repérage (réglage local) : `true` une fois les documents passés en revue. Absent
/// (base d'avant #638, ou neuve) ou autre valeur : le repérage est à faire.
pub const SCANNED_KEY: &str = "core.docGapsScanned";

/// Étiquette de la sauvegarde qui précède une réparation : `notylus-<date>-<n°>-before-gaps.db`.
pub(crate) const BACKUP_TAG: &str = "before-gaps";

/// Mise à jour Yjs (encodage v1) qui comble l'horloge 0 de `client` par une structure effacée
/// (GC) de longueur 1 : un client, une structure, horloge 0, GC, longueur 1, aucune suppression
/// (`01 01 <client> 00 00 01 00`). Les mêmes octets sur tout appareil.
pub fn fill_update(client: u64) -> Vec<u8> {
    let mut out = vec![1, 1];
    let mut rest = client;
    while rest > 0x7f {
        out.push((rest & 0x7f) as u8 | 0x80);
        rest >>= 7;
    }
    out.push(rest as u8);
    out.extend_from_slice(&[0, 0, 1, 0]);
    out
}

/// Trous d'horloges des clients d'un état et de ses mises à jour.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct Gaps {
    /// Clients dont seule l'horloge 0 manque : la signature de #635.
    pub(crate) exact: Vec<u64>,
    /// Un client a un autre trou (ailleurs qu'à l'horloge 0, ou plus long).
    pub(crate) other: bool,
}

impl Gaps {
    fn of(held: &Held) -> Self {
        let mut gaps = Gaps::default();
        for (client, ranges) in held.insertions.iter() {
            let mut ranges: Vec<std::ops::Range<u32>> = ranges.iter().cloned().collect();
            ranges.sort_by_key(|r| r.start);
            let mut next = 0;
            let mut holes = Vec::new();
            for range in ranges {
                if range.start > next {
                    holes.push(next..range.start);
                }
                next = next.max(range.end);
            }
            match holes.as_slice() {
                [] => {}
                [hole] if *hole == (0..1) => gaps.exact.push(client.get()),
                _ => gaps.other = true,
            }
        }
        gaps.exact.sort_unstable();
        gaps
    }

    fn is_empty(&self) -> bool {
        self.exact.is_empty() && !self.other
    }
}

/// Ce qui est décidé d'une page repérée (colonne `outcome`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    /// À juger, au prochain passage de synchronisation.
    Pending,
    /// Comblée ici.
    Repaired,
    /// Un trou qui n'est pas exactement `[0, 1)` : laissée telle quelle.
    OtherGap,
    /// Un client touché n'est pas de cet appareil : laissée telle quelle.
    Foreign,
    /// Le comblement effacerait ce qui dépend du paragraphe perdu : laissée telle quelle.
    Dependent,
    /// Plus de trou : comblée ailleurs (comblement reçu d'un autre appareil), rien à faire.
    Healed,
    /// Plus d'état Yjs, ou plus un document : rien à faire.
    Gone,
}

impl Outcome {
    fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Repaired => "repaired",
            Self::OtherGap => "other",
            Self::Foreign => "foreign",
            Self::Dependent => "dependent",
            Self::Healed => "healed",
            Self::Gone => "gone",
        }
    }

    fn parse(text: &str) -> Option<Self> {
        Some(match text {
            "pending" => Self::Pending,
            "repaired" => Self::Repaired,
            "other" => Self::OtherGap,
            "foreign" => Self::Foreign,
            "dependent" => Self::Dependent,
            "healed" => Self::Healed,
            "gone" => Self::Gone,
            _ => return None,
        })
    }

    /// Laissée telle quelle alors qu'elle garde un trou : à dire à l'utilisateur.
    fn left_aside(self) -> bool {
        matches!(self, Self::OtherGap | Self::Foreign | Self::Dependent)
    }
}

/// Pages repérées qui attendent d'être jugées ([`SqliteStore::doc_gaps_pending`]).
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct GapsPending {
    /// Pages à juger : la synchronisation dit, pour chacune, quels clients ses journaux portent.
    pub pages: Vec<String>,
    /// Pages laissées telles quelles dès le repérage (autre trou), à dire une fois.
    pub left_aside: usize,
}

/// Ce qu'a fait [`SqliteStore::repair_doc_gaps`].
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct GapRepair {
    /// Pages comblées : leur contenu a été relu de l'état (à recharger dans l'interface).
    pub repaired: Vec<String>,
    /// Pages laissées telles quelles, à dire une fois.
    pub left_aside: usize,
}

/// Ce que le jugement d'une page décide.
enum Plan {
    /// L'état comblé, à écrire.
    Fill(Vec<u8>),
    /// Rien à écrire : la décision, définitive.
    Decided(Outcome),
    /// Pas encore jugeable (page à la corbeille, état attendu d'un autre appareil) : plus tard.
    Wait,
}

/// Identifiants des documents à la corbeille (pages de chaque entrée, sous-pages comprises).
const TRASHED_DOCUMENTS_SQL: &str = "SELECT json_extract(t.value, '$.id') FROM trash,
     json_each(CASE WHEN json_valid(trash.payload) THEN trash.payload ELSE '{}' END, '$.pages') t
     WHERE json_extract(t.value, '$.kind') = 'document'";

impl SqliteStore {
    /// Pages repérées à juger maintenant. Au premier appel après la migration, passe en revue
    /// tous les documents tenus en Yjs, ceux de la corbeille compris (une seule fois : le
    /// marqueur [`SCANNED_KEY`] est écrit ensuite), en une transaction.
    ///
    /// Ne sont rendues que les pages présentes et dont l'état n'attend pas son journal : une page
    /// à la corbeille attend son retour sans qu'aucun journal soit relu pour elle à chaque
    /// passage ; supprimée pour de bon, elle n'a plus rien à réparer ([`Outcome::Gone`]).
    pub fn doc_gaps_pending(&self) -> Result<GapsPending> {
        let mut found = GapsPending::default();
        if self.get_setting(SCANNED_KEY)? != Some(serde_json::Value::Bool(true)) {
            found.left_aside = self.transaction(|s| s.scan_doc_gaps())?;
        }
        let mut stmt = self.conn.prepare_cached(&format!(
            "SELECT g.page_id,
                    EXISTS (SELECT 1 FROM pages p WHERE p.id = g.page_id),
                    g.page_id IN ({TRASHED_DOCUMENTS_SQL}),
                    coalesce((SELECT d.awaiting FROM doc_states d WHERE d.page_id = g.page_id), 0)
             FROM doc_gaps g WHERE g.outcome = 'pending' ORDER BY g.page_id"
        ))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))?
            .collect::<rusqlite::Result<Vec<(String, bool, bool, bool)>>>()?;
        drop(stmt);
        for (id, present, trashed, awaiting) in rows {
            match (present, trashed) {
                (true, _) if !awaiting => found.pages.push(id),
                (false, false) => self.set_gap_outcome(&id, Outcome::Gone)?,
                _ => {}
            }
        }
        Ok(found)
    }

    /// Repère les documents dont un client n'a pas son horloge 0, sans rien intégrer. Rend le
    /// nombre de pages laissées telles quelles (autre trou). À appeler dans une transaction.
    fn scan_doc_gaps(&self) -> Result<usize> {
        // Documents présents, et ceux de la corbeille : leur état reste, ils peuvent revenir.
        let mut stmt = self.conn.prepare(&format!(
            "SELECT d.page_id, d.state FROM doc_states d LEFT JOIN pages p ON p.id = d.page_id
             WHERE d.awaiting = 0 AND instr(d.page_id, '#') = 0
               AND (p.kind = 'document' OR (p.id IS NULL AND d.page_id IN ({TRASHED_DOCUMENTS_SQL})))"
        ))?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, Vec<u8>>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut left_aside = 0;
        for (id, state) in rows {
            let pending = self.pending_updates(&id)?;
            let parts: Vec<&[u8]> = std::iter::once(state.as_slice())
                .chain(pending.iter().map(Vec::as_slice))
                .collect();
            // Un état illisible n'est pas de ce ressort : il reste tel quel.
            let Ok(held) = Held::of(&parts) else {
                continue;
            };
            let gaps = Gaps::of(&held);
            if gaps.is_empty() {
                continue;
            }
            let outcome = if gaps.other {
                Outcome::OtherGap
            } else {
                Outcome::Pending
            };
            left_aside += usize::from(outcome.left_aside());
            self.conn.execute(
                "INSERT OR REPLACE INTO doc_gaps (page_id, clients, outcome) VALUES (?1, ?2, ?3)",
                params![id, serde_json::to_string(&gaps.exact)?, outcome.as_str()],
            )?;
        }
        self.set_setting(SCANNED_KEY, &serde_json::Value::Bool(true))?;
        Ok(left_aside)
    }

    /// Juge et comble les pages repérées. `others` : pour chaque page jugeable, les clients Yjs
    /// dont un journal d'un **autre** appareil porte des structures de ce document (lu d'un bout
    /// à l'autre) ; une page absente de `others` attend le passage suivant.
    ///
    /// Une page n'est comblée que si chacun de ses clients touchés est de cet appareil, que son
    /// seul trou est l'horloge 0 de ces clients, et que rien n'en dépend (rien n'attend dans yrs
    /// avant le comblement) ; après le comblement, plus rien ne doit attendre. Sinon elle est
    /// laissée telle quelle, et comptée.
    ///
    /// Hors de toute transaction : l'écriture est d'abord essayée à blanc, puis la base est
    /// sauvegardée (si elle a un fichier), puis tout est écrit en une transaction.
    pub fn repair_doc_gaps(&self, others: &HashMap<String, HashSet<u64>>) -> Result<GapRepair> {
        let pending = self.doc_gaps_pending()?;
        let mut fills: Vec<(String, Vec<u8>)> = Vec::new();
        let mut decided: Vec<(String, Outcome)> = Vec::new();
        for id in pending.pages {
            let Some(seen) = others.get(&id) else {
                continue;
            };
            match self.plan_gap_repair(&id, seen)? {
                Plan::Fill(state) => fills.push((id, state)),
                Plan::Decided(outcome) => decided.push((id, outcome)),
                Plan::Wait => {}
            }
        }
        let write = |s: &SqliteStore| -> Result<()> {
            for (id, state) in &fills {
                s.apply_gap_repair(id, state)?;
                s.set_gap_outcome(id, Outcome::Repaired)?;
            }
            for (id, outcome) in &decided {
                s.set_gap_outcome(id, *outcome)?;
            }
            Ok(())
        };
        if !fills.is_empty() {
            if !self.conn.is_autocommit() {
                return Err(CoreError::InvalidContent {
                    page: String::new(),
                    reason: "réparation des pages appelée dans une transaction".into(),
                });
            }
            {
                let dry = self.conn.unchecked_transaction()?;
                let tried = write(self);
                dry.rollback()?;
                tried?;
            }
            if let Some(dir) = &self.backups {
                self.backup(dir, BACKUP_TAG)?;
            }
        }
        if !fills.is_empty() || !decided.is_empty() {
            self.transaction(write)?;
        }
        Ok(GapRepair {
            left_aside: decided.iter().filter(|(_, o)| o.left_aside()).count() + pending.left_aside,
            repaired: fills.into_iter().map(|(id, _)| id).collect(),
        })
    }

    /// Juge une page repérée : l'état comblé, ou la décision de la laisser.
    fn plan_gap_repair(&self, id: &str, seen: &HashSet<u64>) -> Result<Plan> {
        let row: Option<(Vec<u8>, bool)> = self
            .conn
            .query_row("SELECT state, awaiting FROM doc_states WHERE page_id = ?1", [id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        let Some((state, awaiting)) = row else {
            return Ok(Plan::Decided(Outcome::Gone));
        };
        if awaiting {
            return Ok(Plan::Wait);
        }
        match self.kind_and_schema(id) {
            Ok((PageKind::Document, schema)) if crate::content::is_writable(&PageKind::Document, schema) => {}
            // Version d'un schéma plus récent : une version à jour d'Inkoi en jugera.
            Ok((PageKind::Document, _)) => return Ok(Plan::Wait),
            Ok(_) => return Ok(Plan::Decided(Outcome::Gone)),
            // Partie à la corbeille depuis la liste : jugée à son retour.
            Err(CoreError::PageNotFound(_)) => return Ok(Plan::Wait),
            Err(e) => return Err(e),
        }
        if self.journal_is_sealed_id(id)? {
            return Ok(Plan::Decided(Outcome::Gone));
        }
        let pending = self.pending_updates(id)?;
        let parts: Vec<&[u8]> = std::iter::once(state.as_slice())
            .chain(pending.iter().map(Vec::as_slice))
            .collect();
        let gaps = Gaps::of(&Held::of(&parts)?);
        if gaps.other {
            return Ok(Plan::Decided(Outcome::OtherGap));
        }
        if gaps.exact.is_empty() {
            return Ok(Plan::Decided(Outcome::Healed));
        }
        let ours = |client: u64| self.doc_client_is_local(client) || !seen.contains(&client);
        if !gaps.exact.iter().all(|&client| ours(client)) {
            return Ok(Plan::Decided(Outcome::Foreign));
        }
        // Ce que yrs garde en attente dépend d'une structure manquante, ici du paragraphe perdu :
        // le comblement l'effacerait.
        let before = ydoc::load(&ydoc::merge(&parts)?)?;
        if before.transact().store().pending_update().is_some() {
            return Ok(Plan::Decided(Outcome::Dependent));
        }
        let fills: Vec<Vec<u8>> = gaps.exact.iter().map(|&client| fill_update(client)).collect();
        let updates: Vec<&[u8]> = parts[1..]
            .iter()
            .copied()
            .chain(fills.iter().map(Vec::as_slice))
            .collect();
        let filled = ydoc::apply(&state, &updates)?;
        // Comblée, plus rien ne doit attendre ni manquer.
        let after = ydoc::load(&filled)?;
        if after.transact().has_missing_updates() || !Gaps::of(&Held::of(&[&filled])?).is_empty() {
            return Ok(Plan::Decided(Outcome::OtherGap));
        }
        Ok(Plan::Fill(filled))
    }

    /// Écrit l'état comblé d'une page : version d'avant, état (à publier), contenu relu de l'état.
    /// À appeler dans une transaction.
    fn apply_gap_repair(&self, id: &str, filled: &[u8]) -> Result<()> {
        #[cfg(test)]
        tests::fail_point(id)?;
        self.create_version(id, VersionOrigin::BeforeRepair, None)?;
        self.write_doc_state(id, filled)?;
        self.refresh_doc_content(id, filled, None)?;
        Ok(())
    }

    fn set_gap_outcome(&self, id: &str, outcome: Outcome) -> Result<()> {
        self.conn.execute(
            "UPDATE doc_gaps SET outcome = ?2 WHERE page_id = ?1",
            params![id, outcome.as_str()],
        )?;
        Ok(())
    }

    /// Décision prise pour une page repérée (`None` : jamais repérée).
    pub fn doc_gap_outcome(&self, id: &str) -> Result<Option<Outcome>> {
        let outcome: Option<String> = self
            .conn
            .query_row("SELECT outcome FROM doc_gaps WHERE page_id = ?1", [id], |r| r.get(0))
            .optional()?;
        Ok(outcome.as_deref().and_then(Outcome::parse))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::PagePatch;
    use crate::ydoc::tests::{ends_with_rule, json_of, store_with_doc, texts, waits};
    use crate::ydoc::{apply, merge, to_json, FRAGMENT};
    use serde_json::{json, Value};
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, Options, Text, Update, XmlElementPrelim, XmlFragment, XmlOut, XmlTextPrelim};

    /// Un éditeur d'avant #637 ouvert sur l'état de la page, client `client` : le paragraphe vide
    /// qu'il ajoute en s'ouvrant (horloge 0) n'est jamais enregistré.
    fn open_editor(store: &SqliteStore, id: &str, client: u64) -> Doc {
        let state = store.doc_state(id).unwrap().state;
        let doc = Doc::with_options(Options {
            client_id: yrs::block::ClientID::new(client),
            offset_kind: yrs::OffsetKind::Utf16,
            ..Options::default()
        });
        doc.transact_mut()
            .apply_update(Update::decode_v1(&state).unwrap())
            .unwrap();
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        let mut txn = doc.transact_mut();
        let len = fragment.len(&txn);
        fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
        drop(txn);
        doc
    }

    /// `text` ajouté à la fin du titre (premier bloc) : une écriture dans un bloc déjà là.
    fn edit_title(doc: &Doc, text: &str) -> Vec<u8> {
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        let mut txn = doc.transact_mut();
        let Some(XmlOut::Element(title)) = fragment.get(&txn, 0) else {
            panic!("titre")
        };
        let Some(XmlOut::Text(inner)) = title.get(&txn, 0) else {
            panic!("texte du titre")
        };
        let len = inner.len(&txn);
        inner.insert(&mut txn, len, text);
        txn.encode_update_v1()
    }

    /// `text` tapé dans le dernier bloc : le paragraphe ajouté à l'ouverture, donc perdu.
    fn type_in_trailing(doc: &Doc, text: &str) -> Vec<u8> {
        let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
        let mut txn = doc.transact_mut();
        let len = fragment.len(&txn);
        let Some(XmlOut::Element(p)) = fragment.get(&txn, len - 1) else {
            panic!("paragraphe")
        };
        p.insert(&mut txn, 0, XmlTextPrelim::new(text));
        txn.encode_update_v1()
    }

    /// Ce qu'enregistrait `save_doc` avant #637 : la mise à jour gardée sans contrôle, et le JSON
    /// de l'éditeur pour contenu.
    fn saved_before_637(store: &SqliteStore, id: &str, update: &[u8], doc: &Doc) {
        store.append_doc_update(id, update).unwrap();
        store
            .update_page_from_doc(
                id,
                PagePatch {
                    content: Some(json_of(doc)),
                    ..PagePatch::default()
                },
            )
            .unwrap();
    }

    /// Page touchée une fois : le titre complété par un éditeur dont l'horloge 0 s'est perdue.
    fn touched_once() -> (SqliteStore, String) {
        let (store, id) = store_with_doc(ends_with_rule());
        let doc = open_editor(&store, &id, 635);
        let update = edit_title(&doc, " changé");
        saved_before_637(&store, &id, &update, &doc);
        (store, id)
    }

    /// L'état et ses mises à jour en attente, tels que gardés.
    fn parts_of(store: &SqliteStore, id: &str) -> Vec<Vec<u8>> {
        let state: Vec<u8> = store
            .conn
            .query_row("SELECT state FROM doc_states WHERE page_id = ?1", [id], |r| r.get(0))
            .unwrap();
        std::iter::once(state)
            .chain(store.pending_updates(id).unwrap())
            .collect()
    }

    fn gaps_of(store: &SqliteStore, id: &str) -> Gaps {
        let parts = parts_of(store, id);
        let refs: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
        Gaps::of(&Held::of(&refs).unwrap())
    }

    /// Ce qu'une page garde : état, mises à jour en attente, contenu, date, versions.
    fn snapshot(store: &SqliteStore, id: &str) -> (Vec<Vec<u8>>, Value, String, usize) {
        let page = store.get_page(id).unwrap();
        (
            parts_of(store, id),
            page.content,
            page.updated_at.to_rfc3339(),
            store.list_versions(id).unwrap().len(),
        )
    }

    /// Jugement d'un appareil seul : aucun autre journal ne porte rien.
    fn alone(ids: &[&str]) -> HashMap<String, HashSet<u64>> {
        ids.iter().map(|id| ((*id).to_owned(), HashSet::new())).collect()
    }

    fn blocks(content: &Value) -> usize {
        content["content"].as_array().map_or(0, Vec::len)
    }

    #[test]
    fn the_fill_is_a_gc_of_length_one_at_clock_zero() {
        assert_eq!(fill_update(635), [1, 1, 0xfb, 0x04, 0, 0, 1, 0]);
        // Un client de 53 bits (Yjs) s'écrit sur huit octets.
        let client = (1u64 << 53) - 1;
        let update = Update::decode_v1(&fill_update(client)).unwrap();
        let insertions = update.insertions(true);
        let ranges = insertions.get(&yrs::block::ClientID::new(client)).unwrap();
        assert_eq!(
            ranges.iter().map(|r| (r.0.start, r.0.end)).collect::<Vec<_>>(),
            [(0, 1)]
        );
        assert!(update.insertions(false).is_empty(), "une structure effacée");
        assert!(update.delete_set().is_empty());
    }

    #[test]
    fn a_page_touched_once_is_filled_and_the_editor_change_comes_back() {
        let (store, id) = touched_once();
        assert_eq!(
            gaps_of(&store, &id),
            Gaps {
                exact: vec![635],
                other: false
            }
        );
        let before = snapshot(&store, &id);
        let yrs_view = to_json(&store.doc_state(&id).unwrap().state).unwrap();
        let pending = store.doc_gaps_pending().unwrap();
        assert_eq!(pending.pages, [id.as_str()]);
        assert_eq!(pending.left_aside, 0);

        let done = store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert_eq!(done.repaired, [id.as_str()]);
        assert_eq!(done.left_aside, 0);
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Repaired));

        // Plus de trou, plus rien en attente ; le titre porte la modification.
        assert!(gaps_of(&store, &id).is_empty());
        let state = store.doc_state(&id).unwrap().state;
        assert!(!waits(&state));
        assert_eq!(texts(&to_json(&state).unwrap()), ["Titre changé", ""]);
        // Le contenu est relu de l'état : même nombre de blocs que lui, aucun paragraphe ajouté.
        let content = store.get_page(&id).unwrap().content;
        assert_eq!(ydoc::normalize(&content), ydoc::normalize(&to_json(&state).unwrap()));
        assert_eq!(blocks(&content), blocks(&yrs_view));
        assert_eq!(content["content"][1]["type"], "horizontalRule");
        // Une version d'avant, qui garde le contenu d'avant.
        let versions = store.list_versions(&id).unwrap();
        assert_eq!(versions.len(), before.3 + 1);
        assert_eq!(versions[0].origin, VersionOrigin::BeforeRepair);
        // L'état comblé est à publier, comblement compris (horloge 0 du client 635).
        let push = store
            .doc_pushes()
            .unwrap()
            .into_iter()
            .find(|p| p.page_id == id)
            .unwrap();
        let published = Update::decode_v1(&push.update).unwrap().insertions(true);
        let client = published.get(&yrs::block::ClientID::new(635)).unwrap();
        assert!(client.iter().any(|r| r.0.start == 0));
        // Plus rien à juger.
        assert!(store.doc_gaps_pending().unwrap().pages.is_empty());
    }

    #[test]
    fn a_page_touched_several_times_has_every_client_filled() {
        let (store, id) = touched_once();
        let doc = open_editor(&store, &id, 636);
        let update = edit_title(&doc, " encore");
        saved_before_637(&store, &id, &update, &doc);
        assert_eq!(gaps_of(&store, &id).exact, [635, 636]);
        let done = store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert_eq!(done.repaired, [id.as_str()]);
        let state = store.doc_state(&id).unwrap().state;
        assert!(!waits(&state));
        assert!(gaps_of(&store, &id).is_empty());
        assert_eq!(texts(&to_json(&state).unwrap())[0], "Titre changé encore");
    }

    #[test]
    fn text_typed_in_the_lost_paragraph_keeps_the_page_untouched_and_is_told() {
        let (store, id) = store_with_doc(ends_with_rule());
        let doc = open_editor(&store, &id, 635);
        let typed = type_in_trailing(&doc, "tapé");
        saved_before_637(&store, &id, &typed, &doc);
        let title = edit_title(&doc, " changé");
        saved_before_637(&store, &id, &title, &doc);
        // Le texte n'est que dans le contenu : le comblement l'effacerait (son parent serait un GC).
        assert!(texts(&store.get_page(&id).unwrap().content).contains(&"tapé".to_owned()));
        let before = snapshot(&store, &id);
        let done = store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert!(done.repaired.is_empty());
        assert_eq!(done.left_aside, 1);
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Dependent));
        assert_eq!(snapshot(&store, &id), before, "rien n'est écrit");
        assert!(texts(&store.get_page(&id).unwrap().content).contains(&"tapé".to_owned()));
        // Dit une fois : le passage suivant n'en reparle pas.
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
    }

    #[test]
    fn the_fill_would_erase_what_depends_on_the_lost_paragraph() {
        // Ce que le comblement ferait, s'il était forcé : le texte tapé disparaîtrait. C'est ce que
        // la page laissée telle quelle évite.
        let (store, id) = store_with_doc(ends_with_rule());
        let doc = open_editor(&store, &id, 635);
        let typed = type_in_trailing(&doc, "tapé");
        store.append_doc_update(&id, &typed).unwrap();
        let state = store.doc_state(&id).unwrap().state;
        let forced = apply(&state, &[&fill_update(635)]).unwrap();
        assert!(!waits(&forced));
        assert!(!texts(&to_json(&forced).unwrap()).contains(&"tapé".to_owned()));
    }

    #[test]
    fn a_gap_other_than_the_first_clock_keeps_the_page_untouched_and_is_told() {
        let (store, id) = store_with_doc(ends_with_rule());
        // Deux écritures perdues (horloges 0 et 1), la troisième gardée : trou [0, 2).
        let doc = open_editor(&store, &id, 635);
        {
            let fragment = doc.get_or_insert_xml_fragment(FRAGMENT);
            let mut txn = doc.transact_mut();
            let len = fragment.len(&txn);
            fragment.insert(&mut txn, len, XmlElementPrelim::empty("paragraph"));
        }
        let title = edit_title(&doc, " changé");
        saved_before_637(&store, &id, &title, &doc);
        assert_eq!(
            gaps_of(&store, &id),
            Gaps {
                exact: vec![],
                other: true
            }
        );
        let before = snapshot(&store, &id);
        let pending = store.doc_gaps_pending().unwrap();
        assert!(pending.pages.is_empty());
        assert_eq!(pending.left_aside, 1, "dit au repérage");
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::OtherGap));
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
        assert_eq!(snapshot(&store, &id), before);
    }

    #[test]
    fn a_client_another_device_wrote_is_never_filled_unless_this_device_noted_it() {
        let (store, id) = touched_once();
        let before = snapshot(&store, &id);
        // Le journal d'un autre appareil porte des structures du client 635 : laissée.
        let seen: HashMap<String, HashSet<u64>> = [(id.clone(), HashSet::from([635]))].into();
        let done = store.repair_doc_gaps(&seen).unwrap();
        assert!(done.repaired.is_empty());
        assert_eq!(done.left_aside, 1);
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Foreign));
        assert_eq!(snapshot(&store, &id), before);

        // Le même client, retenu par cet appareil (`doc_clients`, #592) : il est d'ici.
        let (store, id) = touched_once();
        store.note_doc_clients(&[635]).unwrap();
        let seen: HashMap<String, HashSet<u64>> = [(id.clone(), HashSet::from([635]))].into();
        assert_eq!(store.repair_doc_gaps(&seen).unwrap().repaired, [id]);
    }

    #[test]
    fn a_page_without_a_verdict_waits_for_the_next_pass() {
        let (store, id) = touched_once();
        let before = snapshot(&store, &id);
        assert_eq!(store.repair_doc_gaps(&HashMap::new()).unwrap(), GapRepair::default());
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Pending));
        assert_eq!(snapshot(&store, &id), before);
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap().repaired, [id]);
    }

    #[test]
    fn a_repair_run_again_changes_nothing() {
        let (store, id) = touched_once();
        store.repair_doc_gaps(&alone(&[&id])).unwrap();
        let after = snapshot(&store, &id);
        let pushes = store.doc_pushes().unwrap();
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
        assert_eq!(snapshot(&store, &id), after);
        assert_eq!(store.doc_pushes().unwrap(), pushes);
        // Le repérage n'est pas refait : un trou apparu ensuite n'est plus cherché.
        assert_eq!(store.get_setting(SCANNED_KEY).unwrap(), Some(json!(true)));
    }

    #[test]
    fn a_page_with_nothing_waiting_is_never_modified() {
        let (store, touched) = touched_once();
        let (other, id) = (&store, {
            let page = store
                .create_page(crate::model::NewPage {
                    parent_id: None,
                    title: "Autre".into(),
                    kind: PageKind::Document,
                    icon: None,
                })
                .unwrap();
            store
                .update_page(
                    &page.id,
                    PagePatch {
                        content: Some(ends_with_rule()),
                        ..PagePatch::default()
                    },
                )
                .unwrap();
            page.id
        });
        // Ouverte et modifiée depuis #637 : tout est gardé, rien n'attend.
        let state = other.doc_state(&id).unwrap().state;
        let (doc, trailing, _) = crate::ydoc::tests::opened(&state, 700);
        other.save_doc(&id, &trailing, json_of(&doc)).unwrap();
        let before = snapshot(other, &id);
        let pending = store.doc_gaps_pending().unwrap();
        assert_eq!(pending.pages, [touched.as_str()]);
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), None);
        store.repair_doc_gaps(&alone(&[&touched, &id])).unwrap();
        assert_eq!(snapshot(other, &id), before);
    }

    #[test]
    fn a_fill_received_from_another_device_first_leaves_nothing_to_do() {
        let (store, id) = touched_once();
        store.doc_gaps_pending().unwrap();
        // L'autre appareil a réparé de son côté (mêmes octets), reçu avant le jugement.
        store.apply_remote_doc(&id, &fill_update(635)).unwrap();
        let before = snapshot(&store, &id);
        let done = store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert_eq!(done, GapRepair::default());
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Healed));
        assert_eq!(snapshot(&store, &id), before);
        assert_eq!(texts(&store.get_page(&id).unwrap().content)[0], "Titre changé");
    }

    thread_local! {
        /// Point d'échec des essais : la page dont l'écriture échoue, et à quel passage (le
        /// premier est l'essai à blanc, le second l'écriture réelle).
        static FAIL: std::cell::RefCell<Option<(String, usize)>> = const { std::cell::RefCell::new(None) };
    }

    pub(super) fn fail_point(id: &str) -> Result<()> {
        FAIL.with(|fail| {
            let mut fail = fail.borrow_mut();
            match fail.as_mut() {
                Some((page, left)) if page == id => {
                    *left -= 1;
                    if *left == 0 {
                        *fail = None;
                        return Err(CoreError::InvalidContent {
                            page: id.to_owned(),
                            reason: "échec d'essai".into(),
                        });
                    }
                    Ok(())
                }
                _ => Ok(()),
            }
        })
    }

    /// Deux pages touchées dans la même base.
    fn two_touched() -> (SqliteStore, String, String) {
        let (store, first) = touched_once();
        let page = store
            .create_page(crate::model::NewPage {
                parent_id: None,
                title: "Autre".into(),
                kind: PageKind::Document,
                icon: None,
            })
            .unwrap();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(ends_with_rule()),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        let doc = open_editor(&store, &page.id, 637);
        let update = edit_title(&doc, " aussi");
        saved_before_637(&store, &page.id, &update, &doc);
        (store, first, page.id)
    }

    #[test]
    fn a_failure_at_the_real_write_after_a_good_dry_run_leaves_no_page_written() {
        let (store, first, second) = two_touched();
        let before = (snapshot(&store, &first), snapshot(&store, &second));
        // L'essai à blanc passe ; l'écriture réelle échoue sur la seconde page, après la première.
        let (a, b) = if first < second {
            (&first, &second)
        } else {
            (&second, &first)
        };
        FAIL.with(|fail| *fail.borrow_mut() = Some((b.clone(), 2)));
        assert!(store.repair_doc_gaps(&alone(&[a, b])).is_err());
        assert!(FAIL.with(|fail| fail.borrow().is_none()), "échec à l'écriture réelle");
        assert_eq!((snapshot(&store, &first), snapshot(&store, &second)), before);
        for id in [&first, &second] {
            assert_eq!(store.doc_gap_outcome(id).unwrap(), Some(Outcome::Pending));
        }
        // Au passage suivant, les deux sont réparées.
        let mut done = store.repair_doc_gaps(&alone(&[a, b])).unwrap().repaired;
        done.sort();
        let mut both = vec![first, second];
        both.sort();
        assert_eq!(done, both);
    }

    #[test]
    fn a_page_in_the_trash_when_scanned_is_repaired_on_its_return() {
        let (store, id) = touched_once();
        store.trash_page(&id).unwrap();
        let pending = store.doc_gaps_pending().unwrap();
        // Repérée, mais pas à juger tant qu'elle est à la corbeille : aucun journal n'est relu.
        assert!(pending.pages.is_empty());
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Pending));
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.doc_gaps_pending().unwrap().pages, [id.as_str()]);
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap().repaired, [id.as_str()]);
        assert!(gaps_of(&store, &id).is_empty());
    }

    #[test]
    fn a_page_left_as_it_is_returns_from_the_trash_as_it_left() {
        let (store, id) = store_with_doc(ends_with_rule());
        let doc = open_editor(&store, &id, 635);
        let typed = type_in_trailing(&doc, "tapé");
        saved_before_637(&store, &id, &typed, &doc);
        let before = snapshot(&store, &id);
        store.trash_page(&id).unwrap();
        store.trash_restore(&id, None).unwrap();
        // Le texte n'est que dans le contenu : la page ne rejoint pas un état qui ne le montre pas.
        assert_eq!(snapshot(&store, &id), before);
        assert!(texts(&store.get_page(&id).unwrap().content).contains(&"tapé".to_owned()));
    }

    #[test]
    fn a_page_deleted_for_good_has_nothing_left_to_repair() {
        let (store, id) = touched_once();
        store.trash_page(&id).unwrap();
        store.doc_gaps_pending().unwrap();
        store.trash_delete(&id).unwrap();
        assert!(store.doc_gaps_pending().unwrap().pages.is_empty());
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Gone));
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
    }

    /// L'essai à blanc trouve l'échec : rien n'est écrit, et (base sur disque) aucune sauvegarde
    /// n'aurait été faite. L'échec à l'écriture réelle a son essai plus haut.
    #[test]
    fn a_failure_found_by_the_dry_run_writes_nothing() {
        let (store, id) = touched_once();
        let before = snapshot(&store, &id);
        store.doc_gaps_pending().unwrap();
        store
            .conn
            .execute_batch(
                "CREATE TEMP TRIGGER refuse BEFORE UPDATE ON doc_states
                 BEGIN SELECT RAISE(ABORT, 'refusé'); END;",
            )
            .unwrap();
        assert!(store.repair_doc_gaps(&alone(&[&id])).is_err());
        assert_eq!(snapshot(&store, &id), before);
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Pending));
        store.conn.execute_batch("DROP TRIGGER refuse;").unwrap();
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap().repaired, [id]);
    }

    /// Sauvegardes `before-gaps` du dossier.
    fn gap_backups(dir: &std::path::Path) -> usize {
        std::fs::read_dir(dir.join("backups"))
            .map(|entries| {
                entries
                    .flatten()
                    .filter(|e| e.file_name().to_string_lossy().ends_with("-before-gaps.db"))
                    .count()
            })
            .unwrap_or(0)
    }

    #[test]
    fn the_database_is_saved_before_a_repair_and_only_then() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("notylus.db");
        let id = {
            let (memory, id) = touched_once();
            memory.conn.execute("VACUUM INTO ?1", [path.to_str().unwrap()]).unwrap();
            id
        };
        let store = SqliteStore::open(&path).unwrap();
        // Rien à combler (verdict absent, puis client d'un autre appareil) : aucune sauvegarde.
        store.repair_doc_gaps(&HashMap::new()).unwrap();
        assert_eq!(gap_backups(dir.path()), 0);
        // Une réparation : une sauvegarde, faite avant, qui garde la page touchée.
        store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert_eq!(gap_backups(dir.path()), 1);
        let saved = std::fs::read_dir(dir.path().join("backups"))
            .unwrap()
            .flatten()
            .find(|e| e.file_name().to_string_lossy().ends_with("-before-gaps.db"))
            .unwrap()
            .path();
        let copy = SqliteStore::open(&saved).unwrap();
        assert_eq!(copy.doc_gap_outcome(&id).unwrap(), Some(Outcome::Pending));
        // Relancée : rien à faire, aucune autre sauvegarde.
        store.repair_doc_gaps(&alone(&[&id])).unwrap();
        assert_eq!(gap_backups(dir.path()), 1);
    }

    #[test]
    fn a_page_trashed_after_the_scan_waits_for_its_return() {
        let (store, id) = touched_once();
        store.doc_gaps_pending().unwrap();
        store.trash_page(&id).unwrap();
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap(), GapRepair::default());
        assert_eq!(store.doc_gap_outcome(&id).unwrap(), Some(Outcome::Pending));
        store.trash_restore(&id, None).unwrap();
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap().repaired, [id.as_str()]);
    }

    /// Suite partagée avec l'éditeur (`src/features/editor/gapRepair.test.tsx`) : une page touchée
    /// telle que le cœur la garde (`before`, état et mises à jour en attente fusionnés), le contenu
    /// qu'avait écrit l'éditeur (`content`), l'état que la réparation du cœur en fait (`after`) et
    /// le document que yrs en dérive (`json`). `INKOI_WRITE_FIXTURES=1` la réécrit.
    #[test]
    fn the_repair_shared_with_the_editor() {
        const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/ygaps_repair.json");
        use base64::Engine as _;
        let b64 = |bytes: &[u8]| base64::engine::general_purpose::STANDARD.encode(bytes);
        let unb64 = |text: &Value| {
            base64::engine::general_purpose::STANDARD
                .decode(text.as_str().unwrap())
                .unwrap()
        };
        let write = std::env::var_os("INKOI_WRITE_FIXTURES").is_some();
        let (before, content) = if write {
            let (store, id) = touched_once();
            let parts = parts_of(&store, &id);
            let refs: Vec<&[u8]> = parts.iter().map(Vec::as_slice).collect();
            (merge(&refs).unwrap(), store.get_page(&id).unwrap().content)
        } else {
            let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
            (unb64(&fixture["before"]), fixture["content"].clone())
        };
        // La page telle que gardée, réparée par le cœur.
        let (store, id) = store_with_doc(ends_with_rule());
        store.insert_doc_state(&id, &before).unwrap();
        store
            .update_page_from_doc(
                &id,
                PagePatch {
                    content: Some(content.clone()),
                    ..PagePatch::default()
                },
            )
            .unwrap();
        assert_eq!(store.doc_gaps_pending().unwrap().pages, [id.as_str()]);
        assert_eq!(store.repair_doc_gaps(&alone(&[&id])).unwrap().repaired, [id.as_str()]);
        let after = store.doc_state(&id).unwrap().state;
        let computed = json!({
            "client": 635,
            "fill": b64(&fill_update(635)),
            "before": b64(&before),
            "content": content,
            "after": b64(&after),
            "json": to_json(&after).unwrap(),
        });
        if write {
            std::fs::write(FIXTURE, serde_json::to_string_pretty(&computed).unwrap() + "\n").unwrap();
        }
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        assert_eq!(fixture, computed, "suite partagée à réécrire (INKOI_WRITE_FIXTURES=1)");
    }
}
