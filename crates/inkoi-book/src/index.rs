//! Index du livre (L1.7, ADR 0016 §4) : termes marqués par l'auteur (marque `indexTerm` des
//! documents), regroupés et triés selon la langue du livre.
//!
//! `convert` laisse dans le texte une ancre `Inline::IndexMark` à chaque terme marqué ; `build`
//! les numérote dans l'ordre de lecture et en tire les entrées. Le PDF (Typst) retrouve la page de
//! chaque ancre ; l'EPUB y renvoie par un lien.

use std::cmp::Ordering;
use std::collections::HashMap;

use serde::Serialize;
use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

use crate::model::{Block, Inline, Part};

/// Une occurrence d'un terme : ancre `idx-<id>` dans la partie `part` (rang dans `Book::parts`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct IndexRef {
    pub id: usize,
    pub part: usize,
}

/// Sous-entrée (« tempête › en mer »).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct IndexSub {
    pub term: String,
    pub refs: Vec<IndexRef>,
}

/// Entrée de l'index, avec ses occurrences propres et ses sous-entrées.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct IndexEntry {
    pub term: String,
    /// Lettre du groupe (« E » pour « Écume »), « # » pour un chiffre ou un signe.
    pub group: String,
    pub refs: Vec<IndexRef>,
    pub subs: Vec<IndexSub>,
}

/// Visite toutes les suites d'éléments en ligne d'une liste de blocs (notes comprises).
fn each_inlines(blocks: &mut [Block], f: &mut dyn FnMut(&mut Vec<Inline>)) {
    fn inlines(list: &mut Vec<Inline>, f: &mut dyn FnMut(&mut Vec<Inline>)) {
        f(list);
        for inline in list.iter_mut() {
            if let Inline::Note { inlines: note } = inline {
                inlines(note, f);
            }
        }
    }
    for block in blocks {
        match block {
            Block::Paragraph { inlines: list, .. } | Block::Heading { inlines: list, .. } => inlines(list, f),
            Block::Image { caption, .. } => inlines(caption, f),
            Block::List { items, .. } => items.iter_mut().for_each(|item| each_inlines(item, f)),
            Block::Quote { blocks } => each_inlines(blocks, f),
            Block::Table { rows, .. } => rows.iter_mut().flatten().for_each(|cell| each_inlines(cell, f)),
            Block::Columns { columns, .. } => columns.iter_mut().for_each(|c| each_inlines(c, f)),
            Block::Code { .. } | Block::Rule | Block::PageBreak => {}
        }
    }
}

/// Clé de regroupement d'un terme : espaces réduits, casse ignorée (« Phare » = « phare »).
fn key(term: &str) -> String {
    term.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// Rang des lettres propres à une langue, placées après leur lettre de base (serbe latin :
/// c < č < ć, d < đ, s < š, z < ž). Ailleurs, l'accent ne départage qu'à égalité.
fn letter_rank(language: &str, c: char) -> Option<(char, u8)> {
    if language != "sr" {
        return None;
    }
    Some(match c {
        'č' => ('c', 1),
        'ć' => ('c', 2),
        'đ' => ('d', 1),
        'š' => ('s', 1),
        'ž' => ('z', 1),
        _ => return None,
    })
}

/// Clé de tri primaire : lettres sans accents ni casse (ligatures dépliées), signes ignorés,
/// lettres propres à la langue à leur rang.
fn primary(term: &str, language: &str) -> Vec<(char, u8)> {
    let mut out = Vec::with_capacity(term.len());
    for c in term.chars().flat_map(char::to_lowercase) {
        if let Some(rank) = letter_rank(language, c) {
            out.push(rank);
            continue;
        }
        match c {
            'œ' => out.extend([('o', 0), ('e', 0)]),
            'æ' => out.extend([('a', 0), ('e', 0)]),
            'ß' => out.extend([('s', 0), ('s', 0)]),
            'đ' => out.push(('d', 0)),
            'ø' => out.push(('o', 0)),
            'ł' => out.push(('l', 0)),
            c if c.is_alphanumeric() => {
                out.extend(c.to_string().nfd().filter(|d| !is_combining_mark(*d)).map(|d| (d, 0)));
            }
            ' ' => out.push((' ', 0)),
            _ => {}
        }
    }
    out
}

/// Ordre de l'index dans la langue du livre : lettres de base, puis accents, puis casse.
pub fn compare(a: &str, b: &str, language: &str) -> Ordering {
    primary(a, language)
        .cmp(&primary(b, language))
        .then_with(|| a.to_lowercase().cmp(&b.to_lowercase()))
        .then_with(|| a.cmp(b))
}

/// Lettre de groupe d'un terme.
fn group(term: &str, language: &str) -> String {
    match primary(term, language).into_iter().find(|(c, _)| *c != ' ') {
        Some((c, 0)) if c.is_alphabetic() => c.to_uppercase().collect(),
        // Lettre propre à la langue : elle forme son propre groupe (« Š »).
        Some((c, rank)) if rank > 0 => {
            let letter = term
                .chars()
                .flat_map(char::to_lowercase)
                .find(|l| letter_rank(language, *l) == Some((c, rank)))
                .unwrap_or(c);
            letter.to_uppercase().collect()
        }
        _ => "#".to_owned(),
    }
}

/// Numérote les ancres d'index des parties (ordre de lecture) et construit l'index trié.
pub fn build(parts: &mut [Part], language: &str) -> Vec<IndexEntry> {
    struct Draft {
        term: String,
        refs: Vec<IndexRef>,
        subs: Vec<(String, Vec<IndexRef>)>,
        sub_keys: HashMap<String, usize>,
    }
    let mut drafts: Vec<Draft> = Vec::new();
    let mut by_key: HashMap<String, usize> = HashMap::new();
    let mut next = 0;
    for (part_index, part) in parts.iter_mut().enumerate() {
        each_inlines(&mut part.blocks, &mut |list| {
            for inline in list.iter_mut() {
                let Inline::IndexMark { id, entry, sub } = inline else {
                    continue;
                };
                next += 1;
                *id = next;
                let reference = IndexRef {
                    id: next,
                    part: part_index,
                };
                let slot = *by_key.entry(key(entry)).or_insert_with(|| {
                    drafts.push(Draft {
                        term: entry.split_whitespace().collect::<Vec<_>>().join(" "),
                        refs: Vec::new(),
                        subs: Vec::new(),
                        sub_keys: HashMap::new(),
                    });
                    drafts.len() - 1
                });
                let draft = &mut drafts[slot];
                match sub.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                    None => draft.refs.push(reference),
                    Some(sub) => {
                        let at = *draft.sub_keys.entry(key(sub)).or_insert_with(|| {
                            draft
                                .subs
                                .push((sub.split_whitespace().collect::<Vec<_>>().join(" "), Vec::new()));
                            draft.subs.len() - 1
                        });
                        draft.subs[at].1.push(reference);
                    }
                }
            }
        });
    }
    let mut entries: Vec<IndexEntry> = drafts
        .into_iter()
        .map(|draft| {
            let mut subs: Vec<IndexSub> = draft
                .subs
                .into_iter()
                .map(|(term, refs)| IndexSub { term, refs })
                .collect();
            subs.sort_by(|a, b| compare(&a.term, &b.term, language));
            IndexEntry {
                group: group(&draft.term, language),
                term: draft.term,
                refs: draft.refs,
                subs,
            }
        })
        .collect();
    entries.sort_by(|a, b| {
        // Les signes et chiffres en tête, comme dans la plupart des index.
        (a.group != "#")
            .cmp(&(b.group != "#"))
            .then_with(|| compare(&a.term, &b.term, language))
    });
    entries
}

#[cfg(test)]
mod tests {
    use super::*;
    use inkoi_core::book::BookRole;

    fn mark(entry: &str, sub: Option<&str>) -> Inline {
        Inline::IndexMark {
            id: 0,
            entry: entry.into(),
            sub: sub.map(str::to_owned),
        }
    }

    fn part(title: &str, inlines: Vec<Inline>) -> Part {
        Part {
            id: title.into(),
            role: BookRole::Chapter,
            title: title.into(),
            depth: 0,
            blocks: vec![Block::Paragraph {
                inlines,
                align: None,
                indent: 0,
            }],
        }
    }

    #[test]
    fn a_term_marked_in_three_chapters_lists_its_three_places() {
        let mut parts = vec![
            part("Un", vec![mark("phare", None), Inline::text("phare")]),
            part("Deux", vec![mark("Phare", None), mark("Écume", None)]),
            part(
                "Trois",
                vec![Inline::Note {
                    inlines: vec![mark("phare ", None), mark("phare", Some("gardien"))],
                }],
            ),
        ];
        let index = build(&mut parts, "fr");
        assert_eq!(index.len(), 2);
        let phare = &index[1];
        assert_eq!(phare.term, "phare");
        assert_eq!(phare.group, "P");
        assert_eq!(
            phare.refs.iter().map(|r| r.part).collect::<Vec<_>>(),
            vec![0, 1, 2],
            "une occurrence par chapitre, note comprise"
        );
        assert_eq!(phare.subs[0].term, "gardien");
        assert_eq!(index[0].term, "Écume");
        assert_eq!(index[0].group, "E");
        // Ancres numérotées dans l'ordre de lecture.
        let Block::Paragraph { inlines, .. } = &parts[1].blocks[0] else {
            unreachable!()
        };
        assert!(matches!(inlines[1], Inline::IndexMark { id: 3, .. }));
    }

    #[test]
    fn terms_sort_by_the_language_of_the_book() {
        let mut words = vec![
            "zèbre", "Écume", "eau", "œuvre", "Orage", "2024", "cœur", "côte", "cote",
        ];
        words.sort_by(|a, b| compare(a, b, "fr"));
        assert_eq!(
            words,
            ["2024", "cœur", "cote", "côte", "eau", "Écume", "œuvre", "Orage", "zèbre"]
        );
        let mut words = vec!["čaj", "cvet", "ćup", "dan", "đak", "šuma", "sunce", "zima", "žena"];
        words.sort_by(|a, b| compare(a, b, "sr"));
        assert_eq!(
            words,
            ["cvet", "čaj", "ćup", "dan", "đak", "sunce", "šuma", "zima", "žena"]
        );
        assert_eq!(group("šuma", "sr"), "Š");
        assert_eq!(group("šuma", "fr"), "S");
        assert_eq!(group("« Orage »", "fr"), "O");
        assert_eq!(group("1789", "fr"), "#");
    }
}
