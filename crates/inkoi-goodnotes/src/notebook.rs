//! Structure d'un carnet, rejouée depuis son journal d'évènements (`index.events.pb`).
//!
//! Chaque enregistrement : 1 identifiant visé, puis un seul champ dont le numéro est le type de
//! l'évènement. Types compris :
//! - 30 création du carnet (titre, langue), 31 nouveau titre ;
//! - 6 pièce jointe (identifiant de l'enregistrement → identifiant du fichier, taille) ;
//! - 2 « papier » d'une page : fond (pièce jointe et page du PDF), taille, modèle ;
//! - 54 page du carnet : papier visé, clé de tri ; 3 change le papier d'une page.
//!
//! Types reconnus sans rien à reprendre : 10 (état de l'affichage), 33 (couverture, supposé),
//! 62 (étiquettes des pages d'un planificateur, supposé), 102 (page modifiée, supposé),
//! 106 (liste des éléments d'une page et de leurs versions, redondante avec la page).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek};

use crate::error::{Error, Result};
use crate::page::stamp;
use crate::wire::{self, Msg, Value};
use crate::{Attachment, AttachmentKind, Background, Notebook, NotebookReader, Page, Stamp};

const KNOWN_IGNORED: &[u32] = &[10, 33, 62, 102, 106];

#[derive(Default)]
struct Paper {
    attachment_record: Option<String>,
    pdf_page: u64,
    width: f32,
    height: f32,
    template: Option<String>,
}

#[derive(Default)]
struct NoteState {
    paper: Option<(Stamp, String)>,
    key: Option<(Stamp, String)>,
    created_ms: Option<f64>,
}

/// Identifiant du fichier de contenu d'une page : celui de la page, dernier octet plus un
/// (modulo 256). Prouvé sur les 3 129 pages de la sauvegarde étudiée.
pub(crate) fn content_id(note: &str) -> Option<String> {
    let last = u8::from_str_radix(note.get(34..36)?, 16).ok()?;
    Some(format!("{}{:02X}", &note[..34], last.wrapping_add(1)))
}

pub(crate) fn read<R: Read + Seek>(r: &mut NotebookReader<R>) -> Result<Notebook> {
    let limit = r.limits().max_index_size;
    let events = r.read_entry("index.events.pb", limit)?;
    let mut doc_id: Option<String> = None;
    let mut title: Option<(Stamp, String)> = None;
    let mut locale = None;
    let mut created_ms = None;
    let mut modified_ms: Option<f64> = None;
    let mut attachment_records: HashMap<String, String> = HashMap::new();
    let mut papers: HashMap<String, Paper> = HashMap::new();
    let mut notes: HashMap<String, NoteState> = HashMap::new();
    let mut unknown_events = BTreeMap::new();
    let c = "index.events.pb";

    let mut anomalies = Vec::new();
    for rec in wire::records(&events, c)? {
        let m = Msg::parse(rec, c)?;
        let evs: Vec<_> = m.fields.iter().filter(|f| f.num != 1).collect();
        if evs.is_empty() {
            return Err(Error::malformed(c, "évènement vide"));
        }
        // Un enregistrement porte un seul évènement (prouvé sur 7 818). S'il en porte plusieurs,
        // tous sont lus, et l'anomalie est dite.
        if evs.len() > 1 {
            let kinds: Vec<String> = evs.iter().map(|f| f.num.to_string()).collect();
            anomalies.push(format!(
                "enregistrement du journal à plusieurs évènements ({})",
                kinds.join(", ")
            ));
        }
        for ev in evs {
            let Value::Bytes(body) = ev.value else {
                return Err(Error::malformed(c, "évènement : message attendu"));
            };
            let e = Msg::parse(body, c)?;
            if let Some(t) = e.f64(10, c)? {
                if t.is_finite() {
                    modified_ms = Some(modified_ms.map_or(t, |m| m.max(t)));
                }
            }
            let id_of = |n: u32| -> Result<Option<String>> { e.bytes(n, c)?.map(|b| wire::uuid(b, c)).transpose() };
            match ev.num {
                30 | 31 => {
                    if ev.num == 30 {
                        doc_id = id_of(1)?;
                        locale = e.string(9, c)?;
                        created_ms = e.f64(10, c)?;
                    }
                    if let Some(t) = e.msg(2, c)? {
                        let s = stamp(t.msg(2, c)?.as_ref())?;
                        let text = t.string(1, c)?.unwrap_or_default();
                        if title.as_ref().is_none_or(|(old, _)| s >= *old) {
                            title = Some((s, text));
                        }
                    }
                }
                6 => {
                    if let (Some(rec_id), Some(file)) = (id_of(1)?, id_of(2)?) {
                        attachment_records.insert(rec_id, file);
                    }
                }
                2 => {
                    let Some(id) = id_of(2)? else {
                        return Err(Error::malformed(c, "papier sans identifiant"));
                    };
                    let size = e.msg(8, c)?;
                    let (w, h) = match &size {
                        Some(s) => (s.f32(1, c)?.unwrap_or(0.0), s.f32(2, c)?.unwrap_or(0.0)),
                        None => (0.0, 0.0),
                    };
                    papers.insert(
                        id,
                        Paper {
                            attachment_record: id_of(4)?,
                            pdf_page: e.varint(5, c)?.unwrap_or(0),
                            width: w,
                            height: h,
                            template: e.string(9, c)?,
                        },
                    );
                }
                54 | 3 => {
                    let Some(id) = id_of(2)? else {
                        return Err(Error::malformed(c, "page sans identifiant"));
                    };
                    let note = notes.entry(id).or_default();
                    if ev.num == 54 {
                        note.created_ms = e.f64(10, c)?;
                    }
                    if let Some(p) = e.msg(3, c)? {
                        let s = stamp(p.msg(2, c)?.as_ref())?;
                        if let Some(b) = p.bytes(1, c)? {
                            let target = wire::uuid(b, c)?;
                            if note.paper.as_ref().is_none_or(|(old, _)| s >= *old) {
                                note.paper = Some((s, target));
                            }
                        }
                    }
                    if let Some(k) = e.msg(4, c)? {
                        let s = stamp(k.msg(2, c)?.as_ref())?;
                        let key = k.string(1, c)?.unwrap_or_default();
                        if note.key.as_ref().is_none_or(|(old, _)| s >= *old) {
                            note.key = Some((s, key));
                        }
                    }
                }
                n if KNOWN_IGNORED.contains(&n) => {}
                n => *unknown_events.entry(n).or_insert(0) += 1,
            }
        }
    }

    let id = doc_id.ok_or_else(|| Error::malformed(c, "évènement de création absent"))?;

    // Index des pages et des pièces jointes : identifiant → entrée de l'archive.
    let index_notes = read_index(r, "index.notes.pb", "notes/")?;
    let index_atts = read_index(r, "index.attachments.pb", "attachments/")?;

    let mut attachments = Vec::new();
    for (att_id, entry) in &index_atts {
        if !r.has_entry(entry) {
            anomalies.push(format!("pièce jointe de l'index absente de l'archive ({att_id})"));
            continue;
        }
        let size = r.entry_size(entry)?;
        let head = r.entry_head(entry, 16)?;
        attachments.push(Attachment {
            id: att_id.clone(),
            entry: entry.clone(),
            size,
            kind: AttachmentKind::sniff(&head),
        });
    }
    let known_atts: HashSet<&str> = attachments.iter().map(|a| a.id.as_str()).collect();
    // Pièce jointe par chemin : une table, pas une recherche par page (carnets de 2 000 pages).
    let by_entry: HashMap<&str, &str> = attachments.iter().map(|a| (a.entry.as_str(), a.id.as_str())).collect();

    let index_set: HashSet<&str> = index_notes.iter().map(|(i, _)| i.as_str()).collect();
    let mut used = HashSet::new();
    let mut pages = Vec::new();
    for (note_id, state) in &notes {
        let content = content_id(note_id).ok_or_else(|| Error::malformed(c, "identifiant"))?;
        if !index_set.contains(content.as_str()) {
            anomalies.push(format!("page sans contenu dans l'index ({note_id})"));
        }
        used.insert(content.clone());
        let paper = state.paper.as_ref().and_then(|(_, p)| papers.get(p));
        if state.paper.is_some() && paper.is_none() {
            anomalies.push(format!("papier inconnu pour la page {note_id}"));
        }
        // Fond : l'enregistrement de pièce jointe visé est une clé de l'index ; sinon, le fichier
        // qu'il nomme (évènement 6) est cherché parmi les chemins de l'index.
        // Fond nommé par le papier mais introuvable dans l'archive : dit à la page (un import le
        // compte), en plus de l'anomalie du carnet.
        let mut background_missing = false;
        let background = paper.and_then(|p| {
            let rec = p.attachment_record.as_ref()?;
            let attachment = if known_atts.contains(rec.as_str()) {
                Some(rec.clone())
            } else {
                attachment_records.get(rec).and_then(|file| {
                    if known_atts.contains(file.as_str()) {
                        return Some(file.clone());
                    }
                    by_entry
                        .get(format!("attachments/{file}").as_str())
                        .map(|id| (*id).to_owned())
                })
            };
            if attachment.is_none() {
                background_missing = true;
                anomalies.push(format!("fond absent de l'archive pour la page {note_id}"));
            }
            Some(Background {
                attachment: attachment?,
                pdf_page: p.pdf_page,
            })
        });
        pages.push(Page {
            id: note_id.clone(),
            content_entry: format!("notes/{content}"),
            sort_key: state.key.as_ref().map(|(_, k)| k.clone()).unwrap_or_default(),
            width: paper.map_or(0.0, |p| p.width),
            height: paper.map_or(0.0, |p| p.height),
            background,
            paper: paper.and_then(|p| p.template.clone()),
            created_ms: state.created_ms,
            background_missing,
        });
    }
    for (content, _) in &index_notes {
        if !used.contains(content) {
            anomalies.push(format!("contenu de page sans page ({content})"));
        }
    }
    pages.sort_by(|a, b| {
        a.sort_key
            .as_bytes()
            .cmp(b.sort_key.as_bytes())
            .then_with(|| a.id.cmp(&b.id))
    });

    Ok(Notebook {
        id,
        title: title.map(|(_, t)| t),
        schema: r.schema(),
        locale,
        created_ms,
        modified_ms,
        pages,
        attachments,
        unknown_events,
        anomalies,
    })
}

/// `index.*.pb` : enregistrements { 1 identifiant, 2 chemin dans l'archive }.
pub(crate) fn read_index<R: Read + Seek>(
    r: &mut NotebookReader<R>,
    name: &'static str,
    prefix: &str,
) -> Result<Vec<(String, String)>> {
    let data = r.read_entry(name, r.limits().max_index_size)?;
    let mut out = Vec::new();
    for rec in wire::records(&data, name)? {
        let m = Msg::parse(rec, name)?;
        let id = wire::uuid(
            m.bytes(1, name)?
                .ok_or_else(|| Error::malformed(name, "identifiant absent"))?,
            name,
        )?;
        let path = m
            .string(2, name)?
            .ok_or_else(|| Error::malformed(name, "chemin absent"))?;
        // Le chemin nomme souvent le même identifiant ; pas toujours pour une pièce jointe dont
        // le fichier est partagé (35 sur 807 dans la sauvegarde étudiée).
        let ok = path
            .strip_prefix(prefix)
            .is_some_and(|rest| wire::uuid(rest.as_bytes(), name).is_ok());
        if !ok {
            return Err(Error::malformed(name, "chemin inattendu"));
        }
        out.push((id, path));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::content_id;

    #[test]
    fn identifiant_du_contenu() {
        assert_eq!(
            content_id("0F0E0D0C-0B0A-4000-8000-00000000ABC8").as_deref(),
            Some("0F0E0D0C-0B0A-4000-8000-00000000ABC9")
        );
        assert_eq!(
            content_id("0F0E0D0C-0B0A-4000-8000-00000000ABFF").as_deref(),
            Some("0F0E0D0C-0B0A-4000-8000-00000000AB00")
        );
    }
}
