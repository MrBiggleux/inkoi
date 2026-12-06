//! Blocs déplacés et synchronisation (#592, complément de l'ADR 0005) : la moitié du cœur.
//!
//! Yjs ne sait pas déplacer : un bloc déplacé est supprimé puis réécrit ailleurs, dans un nouvel
//! élément. Ce qu'un autre appareil tape au même moment dans l'ancien élément y reste, et
//! disparaissait à la fusion. La règle est celle de l'éditeur (`src/features/editor/blockMoves.ts`),
//! et les deux moitiés lisent le même registre (cas partagés : `tests/fixtures/ymove_cases.json`,
//! rejoués d'un coup, en file une mise à jour à la fois, et fusion par fusion pour trois appareils) :
//!
//! - **registre** : la carte `moves` du `Y.Doc`, une entrée par déplacement. Clé :
//!   `<source>/<client>:<début>`, le type (`client:horloge`) dont le contenu part, puis l'écriture
//!   qui le déplace ; deux déplacements du même type ne s'écrasent jamais. Valeur : `to` (le type
//!   qui le remplace), `by` (l'écriture : client, horloges de début et de fin), `known` (par client
//!   Yjs, l'horloge connue de l'auteur au moment du déplacement) et, pour un texte, `src` (d'où
//!   vient chaque caractère de la copie, par suites de cinq nombres). Le cœur, qui note plusieurs
//!   blocs d'un coup, range `known` une fois sous la clé `@client:début`. Une version d'avant
//!   ignore cette carte et la garde ;
//! - **écriture** ([`record`]) : un contenu écrit hors de l'éditeur (page fermée, import, version
//!   restaurée) ne réécrit que les blocs qui changent vraiment de place ; ceux-là sont notés ;
//! - **report** ([`apply_remote`]) : à la fusion d'une mise à jour qui apporte des entrées au
//!   registre, ce que cet appareil a écrit dans un élément déplacé ailleurs, et que l'auteur du
//!   déplacement ne connaissait pas, est reporté dans le nouvel élément. Seul l'appareil qui a
//!   écrit le fait : deux appareils qui reporteraient la même frappe la doubleraient ;
//! - **doublon** : le même bloc déplacé par deux appareils qui s'ignoraient laisse deux entrées
//!   qu'aucune ne suit. Tout appareil qui les voit désigne le même exemplaire gagnant et règle le
//!   doublon à la fusion même : chacun reporte dans le gagnant ce qu'il a écrit dans l'autre,
//!   puis l'autre est retiré (un retrait fait deux fois ne retire qu'une fois). Dans le doute
//!   (exemplaire déplacé ou réécrit depuis, contenus différents, provenance illisible), les deux
//!   exemplaires restent ;
//! - **un retrait ne laisse jamais un autre appareil sans report** : celui qui retire écrit avec
//!   le retrait un témoin (`!source/client:horloge`), pour qu'il n'arrive jamais sans rien au
//!   registre. Celui qui avait gardé l'exemplaire dans le doute revoit alors le doublon : ce que
//!   l'exemplaire retiré portait de lui rejoint le gagnant (frappe dans un texte seul en double)
//!   ou est reposé avec l'exemplaire, à sa place ([`restore`]), et noté au registre comme un
//!   déplacement de celui-ci. Le doublon revient, rien n'est perdu ;
//! - **conteneur remplacé ou retiré** : ce qu'un appareil écrit dans un conteneur que l'autre
//!   remplace ou retire au même moment suit le contenu. Une liste supprimée dont les enfants sont
//!   partis dans une liste neuve du même type et de la même écriture (ou, sans enfant pour les
//!   relier, celle que cette écriture a posée tout contre elle, [`beside_of`]) est lue comme
//!   déplacée vers celle-ci ; une source dont la destination a été posée dans un conteneur déjà
//!   supprimé ici est reposée avec ce que cet appareil y avait écrit ; l'enveloppe retirée avec un
//!   exemplaire perdant est reposée, sans lui, par l'appareil qui y avait posé autre chose ; une
//!   frappe partie avec un autre déplacement d'un texte resté en place n'a jamais été reportée, sa
//!   copie n'est pas retirée. Rien n'est reposé dans un conteneur que son auteur a supprimé.
//!
//! Le registre est une donnée reçue : une entrée se lit par la même règle que dans l'éditeur
//! ([`entry_of`], table partagée `tests/fixtures/ymove_entries.json`), sans calcul qui puisse
//! déborder (le profil de publication s'arrête sur une panique).
//!
//! Une fusion qui n'apporte aucune entrée ne lit pas le registre, quelle que soit sa taille.
//!
//! Non reportés (sans perte de texte) : une suppression ou une mise en forme faite dans l'ancien
//! élément, un attribut changé (case cochée).

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::rc::Rc;
use std::sync::{Arc, Mutex};

use serde_json::Value;
use yrs::branch::{Branch, BranchPtr};
use yrs::types::text::YChange;
use yrs::types::{Attrs, EntryChange, TypeRef};
use yrs::updates::decoder::Decode;
use yrs::{
    Any, Assoc, BranchID, ClientID, Doc, IdSet, Map as _, MapRef, Observable as _, OffsetKind, Options, Out, ReadTxn,
    Snapshot, StateVector, StickyIndex, Text, Transact, TransactionMut, Update, Xml, XmlElementPrelim, XmlElementRef,
    XmlFragment, XmlFragmentRef, XmlOut, XmlTextPrelim, XmlTextRef, ID,
};

use crate::error::Result;
use crate::ydoc::{invalid, node_to_json, write_children_at};

/// Nom de la carte du registre dans le `Y.Doc`.
pub const MOVES: &str = "moves";

/// Écriture qui a fait une copie : client Yjs, horloges de début et de fin.
type By = (u64, u32, u32);

/// Provenance d'une suite de caractères recopiés : le premier de la copie, celui qu'il recopie,
/// et leur nombre (unités UTF-16, comme les horloges de Yjs).
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Run {
    to: ID,
    from: ID,
    len: u32,
}

#[derive(Clone, Debug, PartialEq)]
struct Entry {
    /// Rang dans le registre lu : deux entrées se comparent par lui.
    at: usize,
    /// Type dont le contenu est parti.
    source: ID,
    /// Type qui le remplace.
    to: ID,
    known: HashMap<u64, u32>,
    by: By,
    /// Pour un texte : d'où vient chaque caractère de la copie.
    src: Option<Vec<Run>>,
    /// Vrai si l'entrée portait une provenance illisible : elle est lue sans, et ne règle rien.
    damaged: bool,
}

/// Valeurs brutes du registre, par clé.
type Raw = HashMap<String, Any>;

fn key_of(id: &ID) -> String {
    format!("{}:{}", id.client.get(), id.clock)
}

/// Clé d'une entrée : le type dont le contenu part, puis l'écriture qui le déplace.
fn entry_key(source: &ID, client: u64, from: u32) -> String {
    format!("{}/{client}:{from}", key_of(source))
}

/// Nombre écrit en chiffres, sans zéro de tête, sinon rien. L'éditeur lit les mêmes textes par la
/// même règle (`decimal`), pour que les deux moitiés lisent le même registre.
fn digits<T: std::str::FromStr>(text: &str) -> Option<T> {
    let canonical = text == "0" || (!text.is_empty() && !text.starts_with('0'));
    (canonical && text.bytes().all(|b| b.is_ascii_digit()))
        .then(|| text.parse().ok())
        .flatten()
}

/// Un client Yjs tient sur 53 bits (nombre JavaScript).
const MAX_CLIENT: u64 = (1 << 53) - 1;

fn parse_id(key: &str) -> Option<ID> {
    let (client, clock) = key.split_once(':')?;
    let client: u64 = digits(client)?;
    let clock: u32 = digits(clock)?;
    (client <= MAX_CLIENT).then(|| ID::new(ClientID::new(client), clock))
}

/// Source et écriture (client, horloge de début) d'une clé d'entrée.
fn parse_key(key: &str) -> Option<(ID, u64, u32)> {
    let (source, write) = key.split_once('/')?;
    let write = parse_id(write)?;
    Some((parse_id(source)?, write.client.get(), write.clock))
}

fn number(any: &Any) -> Option<f64> {
    match any {
        Any::Number(yrs::Number::Int(n)) => Some(*n as f64),
        Any::Number(yrs::Number::Float(n)) => Some(*n),
        _ => None,
    }
}

/// Entier positif exact (ce que JavaScript appelle un entier sûr), sinon rien.
fn safe_int(any: &Any) -> Option<u64> {
    let n = number(any)?;
    (n >= 0.0 && n.fract() == 0.0 && n <= MAX_CLIENT as f64).then_some(n as u64)
}

fn int(value: i64) -> Any {
    Any::Number(yrs::Number::Int(value))
}

fn shared_key(by: By) -> String {
    format!("@{}:{}", by.0, by.1)
}

/// Témoin de retrait : la clé qu'un appareil écrit, avec le retrait, quand il retire l'exemplaire
/// perdant d'une source (`!source/client:horloge`). Un retrait n'arrive ainsi jamais seul :
/// l'appareil qui avait gardé l'exemplaire dans le doute revoit le doublon en le recevant.
fn note_key(source: &ID, client: u64, clock: u32) -> String {
    format!("!{}", entry_key(source, client, clock))
}

/// Source d'un témoin de retrait, si la clé en est un.
fn noted_source(key: &str) -> Option<ID> {
    parse_key(key.strip_prefix('!')?).map(|(source, ..)| source)
}

/// Ce que l'auteur connaissait, par client. Un client ou une horloge illisible (client de plus de
/// 53 bits ou écrit autrement qu'en chiffres, horloge qui n'est pas un entier de 32 bits) est lu
/// comme inconnu de l'auteur.
fn known_of(any: Option<&Any>) -> Option<HashMap<u64, u32>> {
    let Any::Map(map) = any? else {
        return None;
    };
    Some(
        map.iter()
            .filter_map(|(client, clock)| {
                let client: u64 = digits(client).filter(|client| *client <= MAX_CLIENT)?;
                Some((client, u32::try_from(safe_int(clock)?).ok()?))
            })
            .collect(),
    )
}

/// Provenance lue : des suites de cinq entiers, sinon rien (l'entrée reste lisible sans elle).
fn runs_of(any: Option<&Any>) -> Option<Vec<Run>> {
    let Any::Array(list) = any? else {
        return None;
    };
    if list.len() % 5 != 0 {
        return None;
    }
    let numbers: Vec<u64> = list.iter().map(safe_int).collect::<Option<_>>()?;
    numbers
        .chunks(5)
        .map(|run| {
            let clock = |n: u64| u32::try_from(n).ok();
            let run = Run {
                to: ID::new(ClientID::new(run[0]), clock(run[1])?),
                from: ID::new(ClientID::new(run[2]), clock(run[3])?),
                len: clock(run[4])?,
            };
            // Une suite qui sortirait des horloges de Yjs est refusée dès la lecture.
            run.to.clock.checked_add(run.len)?;
            run.from.clock.checked_add(run.len)?;
            Some(run)
        })
        .collect()
}

/// Lit une entrée, par la même règle que l'éditeur (`readEntry`). Une entrée abîmée est ignorée :
/// clé ou `to` qui ne sont pas des identifiants (client d'au plus 53 bits, horloge d'au plus 32,
/// en chiffres sans zéro de tête), `by` illisible ou contraire à sa clé (une écriture inconnue
/// passerait pour connue de toutes les autres). Une provenance illisible est écartée, et l'entrée
/// le dit.
fn entry_of(raw: &Raw, key: &str, at: usize) -> Option<Entry> {
    let (source, client, from) = parse_key(key)?;
    let Any::Map(map) = raw.get(key)? else {
        return None;
    };
    let Any::String(to) = map.get("to")? else {
        return None;
    };
    let to = parse_id(to)?;
    let Some(Any::Array(by)) = map.get("by") else {
        return None;
    };
    if by.len() != 3 {
        return None;
    }
    let (by_client, by_from, by_until) = (safe_int(&by[0])?, safe_int(&by[1])?, safe_int(&by[2])?);
    let until = u32::try_from(by_until).ok()?;
    if by_client != client || by_from != u64::from(from) || until < from {
        return None;
    }
    let by = (client, from, until);
    let known = known_of(map.get("known")).or_else(|| match raw.get(&shared_key(by)) {
        Some(Any::Map(shared)) => known_of(shared.get("known")),
        _ => None,
    });
    // `undefined`, que JavaScript peut écrire, vaut l'absence : comme pour l'éditeur.
    let written = map.get("src").filter(|src| !matches!(src, Any::Undefined));
    let src = runs_of(written);
    Some(Entry {
        at,
        source,
        to,
        known: known.unwrap_or_default(),
        by,
        damaged: written.is_some() && src.is_none(),
        src,
    })
}

fn read_raw<T: ReadTxn>(moves: &MapRef, txn: &T) -> Raw {
    moves
        .iter(txn)
        .filter_map(|(key, value)| match value {
            Out::Any(any) => Some((key.to_owned(), any)),
            _ => None,
        })
        .collect()
}

#[cfg(test)]
thread_local! {
    /// Nombre de lectures du registre faites par ce fil (essais).
    static READS: std::cell::Cell<u32> = const { std::cell::Cell::new(0) };
}

/// Le registre lu, rangé par source et par écriture. Il n'est lu que si la mise à jour reçue lui
/// apporte une entrée.
struct Registry {
    entries: Vec<Entry>,
    by_key: HashMap<String, usize>,
    by_source: HashMap<ID, Vec<usize>>,
    by_write: HashMap<(u64, u32), Vec<usize>>,
    /// Écritures de déplacement de chaque client : leurs horloges de début et de fin.
    ranges: HashMap<u64, Vec<(u32, u32)>>,
}

impl Registry {
    fn read(raw: &Raw) -> Self {
        #[cfg(test)]
        READS.with(|reads| reads.set(reads.get() + 1));
        // Clés triées : rien ne dépend de l'ordre d'une table de hachage.
        let mut keys: Vec<&String> = raw.keys().filter(|key| !key.starts_with(['@', '!'])).collect();
        keys.sort();
        let mut registry = Registry {
            entries: Vec::new(),
            by_key: HashMap::new(),
            by_source: HashMap::new(),
            by_write: HashMap::new(),
            ranges: HashMap::new(),
        };
        for key in keys {
            let at = registry.entries.len();
            let Some(entry) = entry_of(raw, key, at) else {
                continue;
            };
            registry.by_key.insert(key.clone(), at);
            registry.by_source.entry(entry.source).or_default().push(at);
            let write = registry.by_write.entry((entry.by.0, entry.by.1)).or_default();
            if write.is_empty() {
                registry
                    .ranges
                    .entry(entry.by.0)
                    .or_default()
                    .push((entry.by.1, entry.by.2));
            }
            write.push(at);
            registry.entries.push(entry);
        }
        registry
    }

    fn entry(&self, key: &str) -> Option<&Entry> {
        self.by_key.get(key).map(|&at| &self.entries[at])
    }

    fn list(&self, at: Option<&Vec<usize>>) -> Vec<&Entry> {
        at.into_iter().flatten().map(|&at| &self.entries[at]).collect()
    }

    /// Entrées dont `source` est le type de départ.
    fn of(&self, source: &ID) -> Vec<&Entry> {
        self.list(self.by_source.get(source))
    }

    /// Entrées de l'écriture `by`.
    fn written_by(&self, by: By) -> Vec<&Entry> {
        self.list(self.by_write.get(&(by.0, by.1)))
    }

    /// Destinations des déplacements faits ailleurs d'une source dont cet appareil a retiré un
    /// exemplaire perdant (son témoin, lu par sa seule clé comme à l'arrivée, est dans `keys`) : là
    /// où il a laissé le bloc au gagnant.
    fn won_over<'k>(&self, keys: impl Iterator<Item = &'k str>, is_local: &dyn Fn(u64) -> bool) -> HashSet<ID> {
        let mut out = HashSet::new();
        for (source, client, _) in keys.filter_map(|key| parse_key(key.strip_prefix('!')?)) {
            if !is_local(client) {
                continue;
            }
            out.extend(
                self.of(&source)
                    .into_iter()
                    .filter(|entry| !is_local(entry.by.0))
                    .map(|entry| entry.to),
            );
        }
        out
    }
}

fn contains(entries: &[&Entry], entry: &Entry) -> bool {
    entries.iter().any(|other| other.at == entry.at)
}

fn known(entry: &Entry, client: ClientID) -> u32 {
    entry.known.get(&client.get()).copied().unwrap_or(0)
}

/// Vrai si l'auteur de l'entrée connaissait toute l'écriture `by` : son déplacement la suit.
fn later(entry: &Entry, by: By) -> bool {
    entry.known.get(&by.0).copied().unwrap_or(0) >= by.2
}

fn in_range(id: &ID, by: By) -> bool {
    id.client.get() == by.0 && id.clock >= by.1 && id.clock < by.2
}

/// Vrai si le déplacement a écrit un type neuf ; faux s'il a réécrit sur place un texte resté là.
fn is_fresh(entry: &Entry) -> bool {
    in_range(&entry.to, entry.by)
}

/// Parmi des entrées qui s'ignorent, la même partout : le plus grand client, puis la plus tardive.
fn winner_of<'a>(entries: &[&'a Entry]) -> Option<&'a Entry> {
    entries.iter().copied().max_by_key(|entry| (entry.by.0, entry.by.1))
}

/// Par client, les deux meilleures valeurs d'une liste d'entrées et l'entrée de la meilleure : la
/// meilleure des autres entrées se lit sans les comparer deux à deux (une source peut en porter
/// des milliers, ADR 0007).
struct Best {
    top: HashMap<u64, (u32, usize, Option<u32>)>,
    better: fn(u32, u32) -> bool,
}

impl Best {
    fn new(better: fn(u32, u32) -> bool) -> Self {
        Self {
            top: HashMap::new(),
            better,
        }
    }

    fn add(&mut self, client: u64, value: u32, at: usize) {
        let better = self.better;
        match self.top.get_mut(&client) {
            None => {
                self.top.insert(client, (value, at, None));
            }
            Some(seen) if better(value, seen.0) => *seen = (value, at, Some(seen.0)),
            Some(seen) => {
                if seen.2.is_none_or(|second| better(value, second)) {
                    seen.2 = Some(value);
                }
            }
        }
    }

    /// La meilleure valeur du client parmi les entrées autres que `at`.
    fn except(&self, client: u64, at: usize) -> Option<u32> {
        self.top
            .get(&client)
            .and_then(|&(value, best, second)| if best == at { second } else { Some(value) })
    }
}

/// Entrées qu'aucune autre ne suit : plusieurs, ce sont des déplacements faits sans se connaître.
/// Une autre suit l'entrée si elle connaissait toute son écriture : la plus grande horloge que les
/// autres connaissent de son client suffit (une entrée qui ne le cite pas en connaît 0).
fn heads_of<'a>(entries: &[&'a Entry]) -> Vec<&'a Entry> {
    if entries.len() < 2 {
        return entries.to_vec();
    }
    let mut most = Best::new(|a, b| a > b);
    for (at, entry) in entries.iter().enumerate() {
        for (&client, &clock) in &entry.known {
            most.add(client, clock, at);
        }
    }
    entries
        .iter()
        .enumerate()
        .filter(|(at, entry)| most.except(entry.by.0, *at).unwrap_or(0) < entry.by.2)
        .map(|(_, entry)| *entry)
        .collect()
}

/// La première dans l'ordre des écritures (celle qui n'en suit aucune autre de la liste). Elle en
/// suit une autre si elle connaissait toute son écriture : la fin la plus proche des autres, pour
/// chaque client qu'elle cite, suffit ; pour un client qu'elle ne cite pas, elle n'en suit qu'une
/// écriture vide.
fn earliest_of<'a>(entries: &[&'a Entry]) -> Option<&'a Entry> {
    let mut first = Best::new(|a, b| a < b);
    let mut empty = 0usize;
    for (at, entry) in entries.iter().enumerate() {
        first.add(entry.by.0, entry.by.2, at);
        if entry.by.2 == 0 {
            empty += 1;
        }
    }
    let firsts: Vec<&Entry> = entries
        .iter()
        .enumerate()
        .filter(|&(at, entry)| {
            if empty - usize::from(entry.by.2 == 0) > 0 {
                return false;
            }
            !entry
                .known
                .iter()
                .any(|(&client, &clock)| first.except(client, at).is_some_and(|end| clock >= end))
        })
        .map(|(_, entry)| *entry)
        .collect();
    winner_of(&firsts)
}

/// Vrai si ce caractère a été écrit par un déplacement dans un texte qui existait avant lui : un
/// texte réécrit sur place. C'est la copie d'un autre bloc, pas une frappe.
fn in_place(registry: &Registry, id: &ID, own: Option<&ID>) -> bool {
    let Some(ranges) = registry.ranges.get(&id.client.get()) else {
        return false;
    };
    for &(from, until) in ranges {
        if id.clock >= from && id.clock < until {
            return !own.is_some_and(|own| own.client == id.client && own.clock >= from && own.clock < until);
        }
    }
    false
}

/// Vrai si le déplacement a recopié ce caractère de sa source (il est dans sa provenance).
fn recopies(entry: &Entry, id: &ID) -> bool {
    entry.src.iter().flatten().any(|run| {
        run.from.client == id.client
            && id
                .clock
                .checked_sub(run.from.clock)
                .is_some_and(|offset| offset < run.len)
    })
}

/// Suites de provenance triées par caractère de la copie, pour y chercher.
fn sorted_runs<'a>(lists: impl IntoIterator<Item = &'a Vec<Run>>) -> Vec<Run> {
    let mut runs: Vec<Run> = lists.into_iter().flatten().copied().collect();
    // Par leurs cinq nombres, comme l'éditeur : deux suites abîmées qui commencent au même
    // caractère se rangent de la même façon des deux côtés.
    runs.sort_by_key(|run| {
        (
            run.to.client.get(),
            run.to.clock,
            run.from.client.get(),
            run.from.clock,
            run.len,
        )
    });
    runs
}

/// Pour un caractère recopié, celui qu'il recopie.
fn origin_in(runs: &[Run], id: &ID) -> Option<ID> {
    let client = id.client.get();
    let after = runs.partition_point(|run| (run.to.client.get(), run.to.clock) <= (client, id.clock));
    let run = runs.get(after.checked_sub(1)?)?;
    // Arithmétique vérifiée : le coffre est une donnée reçue, et le profil de publication s'arrête
    // sur une panique. Jamais avant le début de la suite, jamais au-delà des horloges de Yjs.
    let offset = id.clock.checked_sub(run.to.clock)?;
    if run.to.client != id.client || offset >= run.len {
        return None;
    }
    Some(ID::new(run.from.client, run.from.clock.checked_add(offset)?))
}

/// D'où vient ce qu'une écriture a recopié : pour un élément ou un caractère de ses copies,
/// l'identifiant de celui qu'il recopie (rien : un élément créé pour l'occasion).
struct Provenance {
    nodes: HashMap<ID, ID>,
    runs: Vec<Run>,
}

impl Provenance {
    fn read(registry: &Registry, by: By) -> Self {
        let written = registry.written_by(by);
        Provenance {
            nodes: written.iter().map(|entry| (entry.to, entry.source)).collect(),
            runs: sorted_runs(written.iter().filter_map(|entry| entry.src.as_ref())),
        }
    }

    fn of(&self, id: &ID) -> Option<ID> {
        origin_in(&self.runs, id).or_else(|| self.nodes.get(id).copied())
    }
}

/// Vrai si deux déplacements de la même source ont déplacé le même contenu. Un texte réécrit sur
/// place change de contenu sans changer d'identifiant : si un seul des deux connaissait la
/// réécriture (de la source ou d'un de ses descendants), ce sont deux blocs différents, qui ne se
/// disputent rien.
fn same_content(registry: &Registry, lost: &Entry, top: &Entry) -> bool {
    let theirs: HashMap<ID, &Entry> = registry
        .written_by(top.by)
        .into_iter()
        .map(|entry| (entry.source, entry))
        .collect();
    for entry in registry.written_by(lost.by) {
        let Some(other) = theirs.get(&entry.source) else {
            continue;
        };
        for kept in registry.of(&entry.source) {
            if kept.at != entry.at
                && kept.at != other.at
                && !is_fresh(kept)
                && later(entry, kept.by) != later(other, kept.by)
            {
                return false;
            }
        }
    }
    true
}

// ---------------------------------------------------------------------------------------------
// Types Yjs.

#[derive(Clone)]
enum Node {
    Text(XmlTextRef),
    El(XmlElementRef),
}

fn nested_id(branch: &Branch) -> Option<ID> {
    match branch.id() {
        BranchID::Nested(id) => Some(id),
        BranchID::Root(_) => None,
    }
}

fn text_id(text: &XmlTextRef) -> Option<ID> {
    nested_id(AsRef::<Branch>::as_ref(text))
}

fn element_id(element: &XmlElementRef) -> Option<ID> {
    nested_id(AsRef::<Branch>::as_ref(element))
}

impl Node {
    fn id(&self) -> Option<ID> {
        match self {
            Node::Text(text) => text_id(text),
            Node::El(element) => element_id(element),
        }
    }

    fn same_kind(&self, other: &Node) -> bool {
        matches!(
            (self, other),
            (Node::Text(_), Node::Text(_)) | (Node::El(_), Node::El(_))
        )
    }

    fn parent(&self) -> Option<XmlOut> {
        match self {
            Node::Text(text) => text.parent(),
            Node::El(element) => element.parent(),
        }
    }
}

enum Found {
    Alive(Node),
    /// Supprimé (son contenu peut déjà être effacé).
    Dead,
    /// Pas encore dans ce document.
    Missing,
}

fn find<T: ReadTxn>(txn: &T, sv: &StateVector, id: &ID) -> Found {
    let Some(ptr) = BranchID::get_nested(txn, id) else {
        return if sv.get(&id.client) > id.clock {
            Found::Dead
        } else {
            Found::Missing
        };
    };
    if ptr.is_deleted() {
        return Found::Dead;
    }
    match ptr.type_ref() {
        TypeRef::XmlText => Found::Alive(Node::Text(XmlTextRef::from(ptr))),
        TypeRef::XmlElement(_) => Found::Alive(Node::El(XmlElementRef::from(ptr))),
        _ => Found::Missing,
    }
}

fn alive<T: ReadTxn>(txn: &T, sv: &StateVector, id: &ID) -> Option<Node> {
    match find(txn, sv, id) {
        Found::Alive(node) => Some(node),
        _ => None,
    }
}

/// Vrai si un des parents du type est dans l'ensemble.
fn inside(node: &Node, set: &HashSet<ID>) -> bool {
    let mut parent = node.parent();
    while let Some(XmlOut::Element(element)) = parent {
        if element_id(&element).is_some_and(|id| set.contains(&id)) {
            return true;
        }
        parent = element.parent();
    }
    false
}

struct Arrival<'a> {
    /// Dernier type vivant de la suite des déplacements.
    node: Node,
    /// Entrée du dernier déplacement, celui qui a écrit ce type.
    entry: &'a Entry,
}

/// Où mène une entrée du registre : le dernier type vivant de la suite des déplacements. Un texte
/// encore là mais réécrit sur place ensuite (son contenu est reparti ailleurs) est suivi lui aussi.
fn successor<'a, T: ReadTxn>(
    txn: &T,
    sv: &StateVector,
    registry: &'a Registry,
    first: &'a Entry,
) -> Option<Arrival<'a>> {
    let mut entry = first;
    for _ in 0..1000 {
        // Un type supprimé n'est plus lisible une fois nettoyé par Yjs : la suite se lit au registre.
        let node = match find(txn, sv, &entry.to) {
            Found::Missing => return None,
            Found::Alive(node) => Some(node),
            Found::Dead => None,
        };
        // Le contenu arrivé là est reparti avec le premier déplacement qui connaissait celui-ci. Un
        // déplacement qui l'ignorait a emporté ce que le type portait avant.
        let by = entry.by;
        let followers: Vec<&Entry> = registry
            .of(&entry.to)
            .into_iter()
            .filter(|next| later(next, by))
            .collect();
        let after = earliest_of(&followers);
        match node {
            Some(node) if !matches!(node, Node::Text(_)) || after.is_none() => return Some(Arrival { node, entry }),
            _ => entry = after?,
        }
    }
    None
}

// ---------------------------------------------------------------------------------------------
// Lecture d'un type : ses caractères et ses éléments, à plat sur un niveau.

#[derive(Clone)]
enum What {
    /// Un caractère entier : une paire UTF-16 n'est jamais coupée.
    Char {
        ch: char,
        attrs: Option<Arc<Attrs>>,
        /// Texte Yjs du caractère et sa position dans ce texte (unités UTF-16).
        text: XmlTextRef,
        offset: u32,
    },
    Node {
        node: XmlElementRef,
        /// Texte brut de l'élément et de ses descendants.
        plain: String,
    },
}

#[derive(Clone)]
struct Unit {
    what: What,
    /// Identifiant Yjs de l'unité (lu seulement pour une source).
    id: Option<ID>,
    /// Type que le registre peut suivre : le texte du caractère, ou l'élément lui-même.
    owner: Option<ID>,
    /// Rang parmi les enfants du parent.
    index: u32,
}

fn chars(txn: &mut TransactionMut, hi: Option<&Snapshot>, text: &XmlTextRef, index: u32, out: &mut Vec<Unit>) {
    let owner = text_id(text);
    let mut offset = 0u32;
    let mut push = |chunk: &str, attrs: Option<&Attrs>, first: Option<ID>| {
        let attrs = attrs.filter(|a| !a.is_empty()).map(|a| Arc::new(a.clone()));
        let mut within = 0u32;
        for ch in chunk.chars() {
            out.push(Unit {
                what: What::Char {
                    ch,
                    attrs: attrs.clone(),
                    text: text.clone(),
                    offset,
                },
                id: first.map(|id| ID::new(id.client, id.clock + within)),
                owner,
                index,
            });
            within += ch.len_utf16() as u32;
            offset += ch.len_utf16() as u32;
        }
    };
    match hi {
        // Avec les identifiants : lu « depuis rien », chaque élément Yjs vient seul, avec le sien.
        Some(hi) => {
            let lo = Snapshot::new(StateVector::default(), IdSet::default());
            for chunk in text.diff_range(txn, Some(hi), Some(&lo), |change: YChange| change.id) {
                if let Out::Any(Any::String(s)) = &chunk.insert {
                    push(s, chunk.attributes.as_deref(), chunk.ychange);
                }
            }
        }
        None => {
            for chunk in text.diff(txn, YChange::identity) {
                if let Out::Any(Any::String(s)) = &chunk.insert {
                    push(s, chunk.attributes.as_deref(), None);
                }
            }
        }
    }
}

fn plain<T: ReadTxn>(node: &XmlOut, txn: &T, out: &mut String) {
    match node {
        XmlOut::Text(text) => {
            for chunk in text.diff(txn, YChange::identity) {
                if let Out::Any(Any::String(s)) = &chunk.insert {
                    out.push_str(s);
                }
            }
        }
        XmlOut::Element(element) => {
            out.push('\u{fffc}');
            for child in element.children(txn) {
                plain(&child, txn, out);
            }
            out.push('\u{fffc}');
        }
        XmlOut::Fragment(_) => {}
    }
}

/// Unités d'un type. `hi` : avec leurs identifiants ; `resolve` : où lire un de ses textes.
fn units(
    txn: &mut TransactionMut,
    hi: Option<&Snapshot>,
    node: &Node,
    resolve: &dyn Fn(&TransactionMut, &XmlTextRef) -> XmlTextRef,
) -> Vec<Unit> {
    let mut out = Vec::new();
    let element = match node {
        Node::Text(text) => {
            chars(txn, hi, text, 0, &mut out);
            return out;
        }
        Node::El(element) => element,
    };
    let children: Vec<XmlOut> = element.children(txn).collect();
    for (index, child) in children.iter().enumerate() {
        match child {
            XmlOut::Text(text) => {
                let text = resolve(txn, text);
                chars(txn, hi, &text, index as u32, &mut out);
            }
            XmlOut::Element(inner) => {
                let mut text = String::new();
                for grandchild in inner.children(txn) {
                    plain(&grandchild, txn, &mut text);
                }
                out.push(Unit {
                    what: What::Node {
                        node: inner.clone(),
                        plain: text,
                    },
                    id: element_id(inner),
                    owner: element_id(inner),
                    index: index as u32,
                });
            }
            XmlOut::Fragment(_) => {}
        }
    }
    out
}

fn same_text(_: &TransactionMut, text: &XmlTextRef) -> XmlTextRef {
    text.clone()
}

/// Document d'avant la fusion, où se lit l'ancien type.
struct Source<'a, 'd> {
    before: &'a mut TransactionMut<'d>,
    hi: &'a Snapshot,
}

impl Source<'_, '_> {
    fn units(&mut self, node: &Node) -> Vec<Unit> {
        units(self.before, Some(self.hi), node, &same_text)
    }

    /// Copie d'un élément, en JSON de l'éditeur.
    fn json(&self, element: &XmlElementRef) -> Option<Value> {
        let mut out = Vec::new();
        node_to_json(&XmlOut::Element(element.clone()), &*self.before, &mut out);
        out.into_iter().next()
    }
}

// ---------------------------------------------------------------------------------------------
// Report.

#[derive(Clone, Copy, PartialEq)]
enum State {
    /// Le nouveau type la porte déjà.
    Known,
    /// À reporter.
    Lost,
    /// Ni l'un ni l'autre : la frappe d'un autre appareil, qu'il reportera.
    Other,
}

struct Reading<'a> {
    /// Ce qu'une unité de l'ancien type devient.
    state: &'a dyn Fn(&Unit) -> State,
    /// Types que le registre suit par ailleurs : reportés pour leur compte, ignorés ici.
    moved: &'a HashSet<ID>,
    /// Où lire un texte du nouveau type (réécrit sur place depuis).
    resolve: &'a dyn Fn(&TransactionMut, &XmlTextRef) -> XmlTextRef,
    /// Unités du nouveau type à ne pas lire (la copie perdante, quand elle partage son texte).
    exclude: Option<&'a dyn Fn(&ID) -> bool>,
}

/// Rapproche deux suites dans l'ordre (plus longue sous-suite commune, pondérée) : pour chaque
/// rang de la première, le rang de la seconde qui lui répond, ou -1.
fn align(n: usize, m: usize, score: impl Fn(usize, usize) -> i32) -> Vec<i32> {
    let mut matched = vec![-1i32; n];
    let mut start = 0;
    while start < n && start < m && score(start, start) > 0 {
        matched[start] = start as i32;
        start += 1;
    }
    let (mut end_from, mut end_to) = (n, m);
    while end_from > start && end_to > start && score(end_from - 1, end_to - 1) > 0 {
        end_from -= 1;
        end_to -= 1;
        matched[end_from] = end_to as i32;
    }
    let (rows, cols) = (end_from - start, end_to - start);
    // Milieu trop grand pour être comparé : laissé sans rapprochement (rien n'est perdu pour autant).
    if rows == 0 || cols == 0 || rows * cols > 4_000_000 {
        return matched;
    }
    let width = cols + 1;
    let mut best = vec![0i32; (rows + 1) * width];
    for i in (0..rows).rev() {
        for j in (0..cols).rev() {
            let s = score(start + i, start + j);
            let skip = best[(i + 1) * width + j].max(best[i * width + j + 1]);
            best[i * width + j] = if s > 0 {
                skip.max(best[(i + 1) * width + j + 1] + s)
            } else {
                skip
            };
        }
    }
    let (mut i, mut j) = (0, 0);
    while i < rows && j < cols {
        let s = score(start + i, start + j);
        if s > 0 && best[i * width + j] == best[(i + 1) * width + j + 1] + s {
            matched[start + i] = (start + j) as i32;
            i += 1;
            j += 1;
        } else if best[(i + 1) * width + j] >= best[i * width + j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    matched
}

/// Ce que vaut un rapprochement : 2 pour un bloc au même texte, 1 pour le même caractère ou type.
fn score(a: &Unit, b: &Unit) -> i32 {
    match (&a.what, &b.what) {
        (What::Char { ch: x, .. }, What::Char { ch: y, .. }) => i32::from(x == y),
        (What::Node { node: x, plain: p }, What::Node { node: y, plain: q }) if x.tag() == y.tag() => {
            if p == q {
                2
            } else {
                1
            }
        }
        _ => 0,
    }
}

fn write_chars(q: &mut TransactionMut, text: &XmlTextRef, mut offset: u32, run: &[&Unit]) {
    let mut i = 0;
    while i < run.len() {
        let What::Char { attrs: first, .. } = &run[i].what else {
            i += 1;
            continue;
        };
        let mut chunk = String::new();
        while let Some(What::Char { ch, attrs, .. }) = run.get(i).map(|unit| &unit.what) {
            if attrs != first {
                break;
            }
            chunk.push(*ch);
            i += 1;
        }
        // Mise en forme donnée en entier : rien n'est hérité du texte voisin.
        let attrs = first.as_deref().cloned().unwrap_or_default();
        text.insert_with_attributes(q, offset, &chunk, attrs);
        offset += chunk.encode_utf16().count() as u32;
    }
}

/// Pose une suite d'unités dans `to`, avant son unité de rang `at` (lue avant toute pose).
fn insert_units(src: &Source, q: &mut TransactionMut, to: &Node, target: &[Unit], at: usize, run: &[&Unit]) {
    let prev = at.checked_sub(1).and_then(|i| target.get(i));
    let next = target.get(at);
    if run.iter().all(|unit| matches!(unit.what, What::Char { .. })) {
        // Du texte : dans le texte voisin, sinon dans un texte neuf.
        let spot = match (prev.map(|unit| &unit.what), next.map(|unit| &unit.what)) {
            (Some(What::Char { text, offset, ch, .. }), _) => Some((text.clone(), offset + ch.len_utf16() as u32)),
            (_, Some(What::Char { text, offset, .. })) => Some((text.clone(), *offset)),
            _ => match to {
                Node::Text(text) => Some((text.clone(), 0)),
                Node::El(_) => None,
            },
        };
        if let Some((text, offset)) = spot {
            write_chars(q, &text, offset, run);
            return;
        }
    }
    let Node::El(parent) = to else {
        return;
    };
    // Des blocs (ou du texte sans texte voisin) : entre deux enfants, après celui d'avant.
    let mut index = prev.map_or(0, |unit| unit.index + 1);
    let mut i = 0;
    while i < run.len() {
        match &run[i].what {
            What::Node { node, .. } => {
                if let Some(json) = src.json(node) {
                    write_children_at(parent, q, index, std::slice::from_ref(&json));
                    index += 1;
                }
                i += 1;
            }
            What::Char { .. } => {
                // Deux textes Yjs voisins restent deux textes dans la copie.
                let owner = run[i].owner;
                let start = i;
                while i < run.len() && matches!(run[i].what, What::Char { .. }) && run[i].owner == owner {
                    i += 1;
                }
                let text = parent.insert(q, index, XmlTextPrelim::new(""));
                write_chars(q, &text, 0, &run[start..i]);
                index += 1;
            }
        }
    }
}

fn state_of(unit: &Unit, reading: &Reading) -> State {
    match unit.owner {
        Some(owner) if reading.moved.contains(&owner) => State::Other,
        _ if unit.id.is_some() => (reading.state)(unit),
        _ => State::Other,
    }
}

/// Reporte dans `to` ce que `from` a de plus : les unités à reporter sont posées après celle,
/// connue des deux, qui les précède ; les éléments connus des deux sont parcourus à leur tour.
fn forward(src: &mut Source, q: &mut TransactionMut, from: &Node, to: &Node, reading: &Reading) {
    let source = src.units(from);
    let target = match reading.exclude {
        // La copie perdante partage ce texte : elle n'est pas lue.
        Some(exclude) => {
            let hi = q.snapshot();
            let mut all = units(q, Some(&hi), to, reading.resolve);
            all.retain(|unit| !unit.id.is_some_and(|id| exclude(&id)));
            all
        }
        None => units(q, None, to, reading.resolve),
    };
    let mut states: Vec<State> = source.iter().map(|unit| state_of(unit, reading)).collect();
    // Élément d'un autre appareil, inconnu de l'auteur du déplacement, qui porte une unité de cet
    // appareil (une frappe, un report déjà fait) : son auteur le reportera peut-être sans elle, s'il
    // ne l'a pas encore reçue. Cet appareil le reporte aussi, en entier : le bloc peut rester en
    // double, rien n'est perdu.
    for (i, unit) in source.iter().enumerate() {
        if states[i] != State::Other || unit.owner.is_some_and(|owner| reading.moved.contains(&owner)) {
            continue;
        }
        if let What::Node { node, .. } = &unit.what {
            if holds_lost(src, &Node::El(node.clone()), reading) {
                states[i] = State::Lost;
            }
        }
    }
    let known: Vec<usize> = (0..source.len()).filter(|&i| states[i] == State::Known).collect();
    let matched = align(known.len(), target.len(), |i, j| score(&source[known[i]], &target[j]));
    // Suites à reporter, chacune après l'unité rapprochée qui la précède (rang dans `known`).
    let mut runs: Vec<(i32, Vec<&Unit>)> = Vec::new();
    let mut seen = -1i32;
    let mut rank = 0usize;
    for (i, unit) in source.iter().enumerate() {
        match states[i] {
            State::Lost => match runs.last_mut() {
                Some((after, run)) if *after == seen => run.push(unit),
                _ => runs.push((seen, vec![unit])),
            },
            State::Known => {
                if matched[rank] >= 0 {
                    seen = rank as i32;
                }
                rank += 1;
            }
            State::Other => {}
        }
    }
    // Éléments connus des deux : même travail un niveau plus bas.
    for (i, &at) in known.iter().enumerate() {
        if matched[i] < 0 {
            continue;
        }
        if let (What::Node { node: a, .. }, What::Node { node: b, .. }) =
            (&source[at].what, &target[matched[i] as usize].what)
        {
            forward(src, q, &Node::El(a.clone()), &Node::El(b.clone()), reading);
        }
    }
    // Rien de rapproché avant une suite : devant la première unité rapprochée, sinon à la fin.
    let first = matched
        .iter()
        .find(|&&to| to >= 0)
        .map_or(target.len(), |&to| to as usize);
    let place = |after: i32| {
        if after >= 0 {
            matched[after as usize] as usize + 1
        } else {
            first
        }
    };
    // De la fin vers le début : une pose ne décale pas les rangs de celles qui restent. Les suites
    // posées au même endroit le sont en une fois, dans l'ordre.
    let mut end = runs.len();
    while end > 0 {
        let at = place(runs[end - 1].0);
        let mut start = end - 1;
        while start > 0 && place(runs[start - 1].0) == at {
            start -= 1;
        }
        let run: Vec<&Unit> = runs[start..end]
            .iter()
            .flat_map(|(_, units)| units.iter().copied())
            .collect();
        insert_units(src, q, to, &target, at, &run);
        end = start;
    }
}

/// Vrai si le type porte une unité à reporter.
fn holds_lost(src: &mut Source, node: &Node, reading: &Reading) -> bool {
    for unit in src.units(node) {
        if unit.owner.is_some_and(|owner| reading.moved.contains(&owner)) {
            continue;
        }
        if state_of(&unit, reading) == State::Lost {
            return true;
        }
        if let What::Node { node, .. } = &unit.what {
            if holds_lost(src, &Node::El(node.clone()), reading) {
                return true;
            }
        }
    }
    false
}

const ITEMS: [&str; 3] = ["listItem", "taskItem", "bulletEntry"];
const LISTS: [&str; 4] = ["bulletList", "orderedList", "taskList", "bulletLog"];

fn position<T: ReadTxn, F: XmlFragment>(txn: &T, parent: &F, id: &ID) -> (Option<u32>, u32) {
    let mut at = None;
    let mut count = 0u32;
    for child in parent.children(txn) {
        let child_id = match &child {
            XmlOut::Element(element) => element_id(element),
            XmlOut::Text(text) => text_id(text),
            XmlOut::Fragment(_) => None,
        };
        if child_id.as_ref() == Some(id) {
            at = Some(count);
        }
        count += 1;
    }
    (at, count)
}

/// Retire un type de son parent. Ce qui ne peut pas rester vide ne le reste pas : l'élément de
/// liste, la liste ou l'enveloppe écrite par le même déplacement (`by`) partent avec lui ; dans un
/// autre conteneur (un encadré d'avant), il laisse un paragraphe vide. Rend vrai si quelque chose
/// a été retiré.
fn remove(q: &mut TransactionMut, node: &Node, by: Option<By>) -> bool {
    let Some(id) = node.id() else {
        return false;
    };
    match node.parent() {
        Some(XmlOut::Element(parent)) => {
            let (Some(at), count) = position(q, &parent, &id) else {
                return false;
            };
            if count > 1 {
                parent.remove_range(q, at, 1);
                return true;
            }
            let tag = parent.tag().as_ref();
            let wrapper = ITEMS.contains(&tag)
                || LISTS.contains(&tag)
                || by.is_some_and(|by| element_id(&parent).is_some_and(|parent| in_range(&parent, by)));
            match node {
                _ if wrapper => remove(q, &Node::El(parent), by),
                Node::El(element) if element.tag().as_ref() == "paragraph" => {
                    // Déjà vidé : rien n'est retiré (un second passage n'écrit rien).
                    let len = element.len(q);
                    element.remove_range(q, 0, len);
                    len > 0
                }
                _ => {
                    parent.insert(q, at, XmlElementPrelim::empty("paragraph"));
                    parent.remove_range(q, at + 1, 1);
                    true
                }
            }
        }
        Some(XmlOut::Fragment(parent)) => match position(q, &parent, &id) {
            (Some(at), _) => {
                parent.remove_range(q, at, 1);
                true
            }
            _ => false,
        },
        _ => false,
    }
}

/// Retire d'un texte encore là ses caractères choisis (les suites, de la fin vers le début).
fn purge(q: &mut TransactionMut, text: &XmlTextRef, gone: &dyn Fn(&ID) -> bool) {
    let hi = q.snapshot();
    let mut all = Vec::new();
    chars(q, Some(&hi), text, 0, &mut all);
    let span = |unit: &Unit| match &unit.what {
        What::Char { offset, ch, .. } => (*offset, ch.len_utf16() as u32),
        What::Node { .. } => (0, 0),
    };
    let is_gone = |unit: &Unit| unit.id.is_some_and(|id| gone(&id));
    let mut end = all.len();
    while end > 0 {
        if !is_gone(&all[end - 1]) {
            end -= 1;
            continue;
        }
        let mut start = end - 1;
        while start > 0 && is_gone(&all[start - 1]) {
            start -= 1;
        }
        let (from, _) = span(&all[start]);
        let (last, width) = span(&all[end - 1]);
        text.remove_range(q, from, last + width - from);
        end = start;
    }
}

/// Dans un exemplaire perdant que cet appareil ne règle pas (le doute), ce que la fusion a retiré
/// et qui porte une unité à reporter : pour chacun, le type à reposer (lui, ou l'enveloppe retirée
/// avec lui). `node` se lit dans le document d'avant la fusion, `q` est celui que l'on écrit.
/// `with` : l'écriture qui l'a retiré, les types partis avec lui (sources du même déplacement),
/// qui reviennent avec lui, et vrai s'il est reposé en entier, qu'il porte ou non une unité à
/// reporter.
fn lost_roots(
    src: &mut Source,
    q: &TransactionMut,
    sv: &StateVector,
    node: &Node,
    reading: &Reading,
    with: (By, &HashSet<ID>, bool),
    out: &mut Vec<Node>,
) {
    let (by, along, whole) = with;
    let Some(id) = node.id() else {
        return;
    };
    if reading.moved.contains(&id) {
        return;
    }
    let gone = |id: &ID| matches!(find(q, sv, id), Found::Dead);
    if !gone(&id) {
        // Encore là (un paragraphe vidé) : ses enfants retirés.
        if let Node::El(element) = node {
            let children: Vec<XmlOut> = element.children(&*src.before).collect();
            for child in children {
                match child {
                    XmlOut::Text(text) => lost_roots(src, q, sv, &Node::Text(text), reading, with, out),
                    XmlOut::Element(inner) => lost_roots(src, q, sv, &Node::El(inner), reading, with, out),
                    XmlOut::Fragment(_) => {}
                }
            }
        }
        return;
    }
    if !whole && !holds_lost(src, node, reading) {
        return;
    }
    // L'enveloppe retirée avec lui (élément de liste, liste, bloc écrit par le même déplacement)
    // revient avec lui. Retiré avec un autre conteneur, c'est une suppression voulue : elle
    // l'emporte.
    let mut root = node.clone();
    while let Some(XmlOut::Element(parent)) = root.parent() {
        let Some(parent_id) = element_id(&parent).filter(gone) else {
            break;
        };
        let tag = parent.tag().as_ref();
        let wrapper =
            ITEMS.contains(&tag) || LISTS.contains(&tag) || in_range(&parent_id, by) || along.contains(&parent_id);
        if !wrapper {
            return;
        }
        root = Node::El(parent);
    }
    out.push(root);
}

/// Le conteneur de même type que l'écriture `by` a posé à côté d'un conteneur supprimé : entre eux,
/// rien que cette écriture n'ait écrit ou qui ne soit supprimé. Le plus proche, à gauche d'abord.
fn beside_of(q: &TransactionMut, dead: &ID, tag: &str, by: By) -> Option<XmlElementRef> {
    // Sa place parmi les enfants encore là : ceux d'avant lui sont à sa gauche.
    let spot = StickyIndex::from_id(*dead, Assoc::After).get_offset(q)?;
    let parent = XmlFragmentRef::from(spot.branch);
    // L'enfant de ce rang s'il est de cette écriture, et s'il est le conteneur cherché.
    let written = |index: u32| -> Option<Option<XmlElementRef>> {
        let child = parent.get(q, index)?;
        let id = match &child {
            XmlOut::Element(element) => element_id(element),
            XmlOut::Text(text) => text_id(text),
            XmlOut::Fragment(_) => None,
        };
        if !id.is_some_and(|id| in_range(&id, by)) {
            return None;
        }
        Some(match child {
            XmlOut::Element(element) if element.tag().as_ref() == tag => Some(element),
            _ => None,
        })
    };
    let mut left = spot.index;
    while left > 0 {
        match written(left - 1) {
            Some(Some(found)) => return Some(found),
            Some(None) => left -= 1,
            None => break,
        }
    }
    let mut right = spot.index;
    loop {
        match written(right)? {
            Some(found) => return Some(found),
            None => right += 1,
        }
    }
}

/// Enveloppe la plus haute que la fusion a retirée avec un exemplaire perdant : l'élément de liste,
/// la liste ou le bloc écrit par le même déplacement, que le retrait aurait laissés vides. `p` : le
/// document d'avant la fusion, où l'exemplaire a encore son parent.
fn husk_of(p: &TransactionMut, q: &TransactionMut, sv: &StateVector, copy: &ID, by: By) -> Option<XmlElementRef> {
    let mut parent = StickyIndex::from_id(*copy, Assoc::After).get_offset(p)?.branch;
    let mut root = None;
    while matches!(parent.type_ref(), TypeRef::XmlElement(_)) && !parent.is_deleted() {
        let element = XmlElementRef::from(parent);
        let Some(id) = element_id(&element) else {
            break;
        };
        let tag = element.tag().as_ref();
        let wrapper = ITEMS.contains(&tag) || LISTS.contains(&tag) || in_range(&id, by);
        if !wrapper || !matches!(find(q, sv, &id), Found::Dead) {
            break;
        }
        let Some(XmlOut::Element(up)) = element.parent() else {
            root = Some(element);
            break;
        };
        root = Some(element);
        parent = BranchPtr::from(AsRef::<Branch>::as_ref(&up));
    }
    root
}

/// Copie d'un élément du document d'avant la fusion sans certains de ses descendants : son JSON de
/// l'éditeur, et ses types dans l'ordre ([`subtree`]).
fn copy_without(
    p: &TransactionMut,
    element: &XmlElementRef,
    skip: &HashSet<ID>,
    parts: &mut Vec<Part>,
) -> Option<Value> {
    let mut whole = Vec::new();
    node_to_json(&XmlOut::Element(element.clone()), p, &mut whole);
    let mut json = whole.into_iter().next()?;
    parts.push(Part {
        id: element_id(element)?,
        chars: None,
    });
    let mut content = Vec::new();
    for child in element.children(p) {
        match &child {
            XmlOut::Element(inner) => {
                if !element_id(inner).is_some_and(|id| skip.contains(&id)) {
                    content.extend(copy_without(p, inner, skip, parts));
                }
            }
            XmlOut::Text(text) => {
                if !text_id(text).is_some_and(|id| skip.contains(&id)) {
                    node_to_json(&child, p, &mut content);
                    subtree(p, &child, parts);
                }
            }
            XmlOut::Fragment(_) => {}
        }
    }
    let map = json.as_object_mut()?;
    if content.is_empty() {
        map.remove("content");
    } else {
        map.insert("content".to_owned(), Value::Array(content));
    }
    Some(json)
}

/// Repose à sa place un type que la fusion a retiré, tel qu'il était avant elle, et le note au
/// registre comme un déplacement : ce qu'un autre appareil y a écrit entre-temps le suit.
/// `known` : l'état d'avant la fusion ; `skip` : descendants qui ne reviennent pas avec lui.
fn restore(
    src: &mut Source,
    q: &mut TransactionMut,
    moves: &MapRef,
    client: u64,
    known: &StateVector,
    root: &Node,
    skip: &HashSet<ID>,
) {
    let Some(id) = root.id() else {
        return;
    };
    // Son parent, et son rang parmi les enfants encore là.
    let Some(spot) = StickyIndex::from_id(id, Assoc::After).get_offset(q) else {
        return;
    };
    if spot.branch.is_deleted() {
        return;
    }
    let parent = XmlFragmentRef::from(spot.branch);
    let mut old = Vec::new();
    let from = q.state_vector().get(&ClientID::new(client));
    match root {
        Node::El(element) => {
            let Some(json) = copy_without(&*src.before, element, skip, &mut old) else {
                return;
            };
            write_children_at(&parent, q, spot.index, std::slice::from_ref(&json));
        }
        Node::Text(text) => {
            let units = src.units(root);
            if units.is_empty() {
                return;
            }
            subtree(&*src.before, &XmlOut::Text(text.clone()), &mut old);
            let copy = parent.insert(q, spot.index, XmlTextPrelim::new(""));
            write_chars(q, &copy, 0, &units.iter().collect::<Vec<_>>());
        }
    }
    let mut new = Vec::new();
    if let Some(copy) = parent.get(q, spot.index) {
        subtree(q, &copy, &mut new);
    }
    record_from(q, moves, client, known, from, &pairs_of(&old, &new));
}

fn apply_to(doc: &Doc, update: &[u8]) -> Result<()> {
    let decoded = Update::decode_v1(update).map_err(|_| invalid("mise à jour Yjs illisible"))?;
    doc.transact_mut()
        .apply_update(decoded)
        .map_err(|e| invalid(format!("mise à jour Yjs : {e}")))
}

/// Ce que donne la fusion d'une mise à jour reçue.
pub(crate) struct Remote {
    /// Nouvel état complet, reports compris.
    pub state: Vec<u8>,
    /// Vrai si cet appareil a écrit un report : il est à publier.
    pub rescued: bool,
}

/// Applique à `state` une mise à jour reçue d'un autre appareil, puis reporte dans les blocs
/// qu'elle déplace ce que cet appareil y avait écrit et règle les doublons (voir le module).
/// `client` : client Yjs au nom duquel écrire ; `is_local(client)` : ce client Yjs est de cet
/// appareil.
///
/// Quand la mise à jour n'apporte aucune entrée au registre, c'est [`crate::ydoc::apply`] : le
/// registre n'est pas lu, quelle que soit sa taille, et l'état n'est lu qu'une fois.
pub(crate) fn apply_remote(state: &[u8], update: &[u8], client: u64, is_local: &dyn Fn(u64) -> bool) -> Result<Remote> {
    let doc = Doc::with_options(Options {
        client_id: ClientID::new(client),
        offset_kind: OffsetKind::Utf16,
        ..Options::default()
    });
    let moves = doc.get_or_insert_map(MOVES);
    apply_to(&doc, state)?;
    // Clés du registre que la mise à jour apporte (l'état, lui, est chargé sans être écouté).
    let arrived = Arc::new(Mutex::new(Vec::<String>::new()));
    let sink = Arc::clone(&arrived);
    moves.observe(MOVES, move |txn, event| {
        let mut keys = sink.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        for (key, change) in event.keys(txn) {
            if !matches!(change, EntryChange::Removed(_)) {
                keys.push(key.to_string());
            }
        }
    });
    let applied = apply_to(&doc, update);
    moves.unobserve(MOVES);
    applied?;
    let keys = std::mem::take(&mut *arrived.lock().unwrap_or_else(|poisoned| poisoned.into_inner()));
    let rescued = !keys.is_empty() && rescue(&doc, &moves, state, update, &keys, is_local)?;
    let state = doc.transact().encode_state_as_update_v1(&StateVector::default());
    Ok(Remote { state, rescued })
}

/// Travail remis à plus tard : tous les reports d'abord (ils lisent le document d'avant la
/// fusion), puis les retraits. Reçoit le document d'avant, puis celui que l'on écrit.
type Job<'a> = Box<dyn FnOnce(&mut TransactionMut, &mut TransactionMut) + 'a>;

type StateOf<'a> = Rc<dyn Fn(&Unit) -> State + 'a>;
type Resolve<'a> = Rc<dyn Fn(&TransactionMut, &XmlTextRef) -> XmlTextRef + 'a>;

fn rescue(
    doc: &Doc,
    moves: &MapRef,
    old_state: &[u8],
    update: &[u8],
    keys: &[String],
    is_local: &dyn Fn(u64) -> bool,
) -> Result<bool> {
    // Le fragment est déclaré : un bloc de premier niveau y trouve son parent.
    doc.get_or_insert_xml_fragment(crate::ydoc::FRAGMENT);
    let mut q = doc.transact_mut();
    let sv = q.state_vector();
    let registry = Registry::read(&read_raw(moves, &q));
    // Entrées arrivées avec cette mise à jour, par source (triées : l'ordre est le même partout).
    let mut by_source: HashMap<ID, Vec<&Entry>> = HashMap::new();
    // Sources dont un autre appareil vient de retirer un exemplaire perdant (témoin de retrait).
    let mut noted: HashSet<ID> = HashSet::new();
    for key in keys {
        if let Some(source) = noted_source(key) {
            noted.insert(source);
            by_source.entry(source).or_default();
        } else if let Some(entry) = registry.entry(key) {
            by_source.entry(entry.source).or_default().push(entry);
        }
    }
    if by_source.is_empty() {
        return Ok(false);
    }
    let mut arrived: Vec<(ID, Vec<&Entry>)> = by_source.into_iter().collect();
    arrived.sort_by_key(|(source, _)| (source.client.get(), source.clock));
    for (_, entries) in &mut arrived {
        entries.sort_by_key(|entry| entry.at);
    }
    // Document d'avant la fusion : les anciens éléments s'y lisent encore.
    let before = Doc::new();
    apply_to(&before, old_state)?;
    let mut p = before.transact_mut();
    let p_sv = p.state_vector();
    let hi = p.snapshot();
    let (registry, sv, p_sv, hi) = (&registry, &sv, &p_sv, &hi);
    let existed = move |id: &ID| id.clock < p_sv.get(&id.client);
    // Entrées déduites pour les conteneurs recréés (plus bas), une par conteneur, après celles du
    // registre. Déclarées ici : elles doivent vivre plus longtemps que les travaux remis à plus tard,
    // qui les empruntent (clippy propose de les déclarer à leur calcul, l'emprunt ne passe plus).
    #[allow(clippy::needless_late_init)]
    let implicit: Vec<Entry>;
    // Sources dont cet appareil retire vraiment un exemplaire (rempli par les retraits ; triées :
    // rien ne dépend de l'ordre d'une table de hachage).
    let removed: RefCell<BTreeSet<ID>> = RefCell::new(BTreeSet::new());
    let removed = &removed;
    let mut forwards: Vec<Job> = Vec::new();
    let mut cleanups: Vec<Job> = Vec::new();

    // Sources que cette mise à jour déplace : un type qu'elle supprime, ou un texte resté en place
    // (réécrit sur place) dont l'entrée vient d'arriver.
    struct Typed<'a> {
        id: ID,
        from: Node,
        entry: &'a Entry,
        kept: Option<XmlTextRef>,
    }
    let mut sources: Vec<Typed> = Vec::new();
    for (source, entries) in &arrived {
        let Some(from) = alive(&p, p_sv, source) else {
            continue;
        };
        let kept = match find(&q, sv, source) {
            Found::Alive(Node::Text(text)) => Some(text),
            Found::Alive(Node::El(_)) => continue,
            _ => None,
        };
        // Plusieurs déplacements arrivés ensemble : le contenu d'ici est parti avec le premier, ou
        // avec le gagnant de ceux qui s'ignorent.
        let Some(entry) = earliest_of(entries) else {
            continue;
        };
        // Texte déjà réécrit sur place par un déplacement que celui-ci ignorait : ce qu'il porte
        // aujourd'hui n'est pas ce que celui-ci a déplacé.
        let ignored = registry
            .of(source)
            .into_iter()
            .any(|other| !contains(entries, other) && !later(entry, other.by));
        if kept.is_some() && ignored {
            continue;
        }
        sources.push(Typed {
            id: *source,
            from,
            entry,
            kept,
        });
    }
    let mut moved: HashSet<ID> = sources.iter().map(|source| source.id).collect();
    // Conteneur recréé : pour y poser un élément, l'éditeur réécrit parfois une liste entière. Le
    // registre suit ses enfants, pas elle (elle n'a plus le même contenu). Ce que cet appareil y
    // avait écrit suit ses enfants dans le conteneur neuf de même type, comme pour un déplacement.
    let mut recreated: Vec<(ID, Node, (ID, &Entry))> = Vec::new();
    for Typed { from, entry, kept, .. } in &sources {
        if kept.is_some() {
            continue;
        }
        let Some(now) = alive(&q, sv, &entry.to) else {
            continue;
        };
        if let (Some(XmlOut::Element(gone)), Some(XmlOut::Element(born))) = (from.parent(), now.parent()) {
            let (Some(gone_id), Some(born_id)) = (element_id(&gone), element_id(&born)) else {
                continue;
            };
            if gone.tag() != born.tag() || moved.contains(&gone_id) {
                continue;
            }
            if !matches!(find(&q, sv, &gone_id), Found::Dead) || !in_range(&born_id, entry.by) {
                continue;
            }
            match recreated.iter_mut().find(|(id, ..)| *id == gone_id) {
                None => recreated.push((gone_id, Node::El(gone.clone()), (born_id, *entry))),
                // Ses enfants partis dans plusieurs conteneurs neufs : le premier que cette
                // écriture a posé.
                Some((_, _, pair)) => {
                    if (born_id.client.get(), born_id.clock) < (pair.0.client.get(), pair.0.clock) {
                        *pair = (born_id, *entry);
                    }
                }
            }
        }
    }
    // Recréé à côté de l'ancien sans qu'aucun enfant n'y parte : le seul bloc d'un encadré en sort,
    // et l'éditeur réécrit l'encadré autour d'un paragraphe vide.
    for Typed { from, entry, kept, .. } in &sources {
        if kept.is_some() {
            continue;
        }
        let Some(XmlOut::Element(gone)) = from.parent() else {
            continue;
        };
        let Some(gone_id) = element_id(&gone) else {
            continue;
        };
        if moved.contains(&gone_id) || recreated.iter().any(|(id, ..)| *id == gone_id) {
            continue;
        }
        if !matches!(find(&q, sv, &gone_id), Found::Dead) {
            continue;
        }
        let born = beside_of(&q, &gone_id, gone.tag().as_ref(), entry.by);
        if let Some(born_id) = born.as_ref().and_then(element_id) {
            recreated.push((gone_id, Node::El(gone.clone()), (born_id, *entry)));
        }
    }
    recreated.sort_by_key(|(id, ..)| (id.client.get(), id.clock));
    implicit = recreated
        .iter()
        .enumerate()
        .map(|(rank, (gone, _, (born, entry)))| Entry {
            at: usize::MAX - rank,
            source: *gone,
            to: *born,
            known: entry.known.clone(),
            by: entry.by,
            src: None,
            damaged: false,
        })
        .collect();
    for (entry, (gone, node, _)) in implicit.iter().zip(&recreated) {
        sources.push(Typed {
            id: *gone,
            from: node.clone(),
            entry,
            kept: None,
        });
        moved.insert(*gone);
    }
    // Le document tel que la mise à jour l'a laissé, avant tout nettoyage : ce qui y est arrivé
    // dans un conteneur déjà effacé n'y a pas été gardé. Il part de l'état d'avant tel que yrs le
    // relit (nettoyé) : un état encodé sans nettoyage (celui d'un éditeur ouvert, dont
    // l'historique garde les conteneurs supprimés) donne la même réponse. Construit au besoin.
    let seen: RefCell<Option<Doc>> = RefCell::new(None);
    let kept_on_arrival = |id: &ID| -> bool {
        let mut slot = seen.borrow_mut();
        if slot.is_none() {
            let raw = Doc::with_options(Options {
                skip_gc: true,
                ..Options::default()
            });
            let reread = Doc::new();
            let clean = apply_to(&reread, old_state)
                .map(|()| reread.transact().encode_state_as_update_v1(&StateVector::default()));
            if clean
                .and_then(|clean| apply_to(&raw, &clean))
                .and_then(|()| apply_to(&raw, update))
                .is_err()
            {
                return true;
            }
            *slot = Some(raw);
        }
        slot.as_ref()
            .is_none_or(|raw| BranchID::get_nested(&raw.transact(), id).is_some())
    };
    // Vrai si ce qu'une entrée déplace est arrivé mort : son dernier type connu, écrit par cette
    // mise à jour, a été posé dans un conteneur que cet appareil avait déjà supprimé. Son auteur le
    // croyait là : ce n'est pas une suppression voulue (un type supprimé ensuite par son auteur
    // est gardé jusqu'au nettoyage).
    let dead_on_arrival = |first: &Entry| -> bool {
        let mut entry = first;
        for _ in 0..1000 {
            let followers: Vec<&Entry> = registry
                .of(&entry.to)
                .into_iter()
                .filter(|next| later(next, entry.by))
                .collect();
            match earliest_of(&followers) {
                Some(after) => entry = after,
                None => break,
            }
        }
        matches!(find(&q, sv, &entry.to), Found::Dead) && !kept_on_arrival(&entry.to)
    };
    // Sources dont le contenu est arrivé mort : cet appareil y repose ce qu'il y avait écrit.
    struct Stranded<'a> {
        from: Node,
        by: By,
        state: StateOf<'a>,
        others: HashSet<ID>,
    }
    let mut stranded: Vec<Stranded> = Vec::new();
    for Typed { id, from, entry, kept } in &sources {
        let (id, entry) = (*id, *entry);
        // Ce qu'un déplacement d'ici a recopié dans un texte resté en place n'est pas une frappe :
        // ce contenu est suivi par sa propre entrée.
        let typed = move |unit: &ID, text: Option<&ID>| {
            if unit.clock < known(entry, unit.client) {
                State::Known
            } else if is_local(unit.client.get()) && !text.is_some_and(|text| in_place(registry, unit, Some(text))) {
                State::Lost
            } else {
                State::Other
            }
        };
        let state: StateOf = Rc::new(move |unit: &Unit| match (unit.id, &unit.what) {
            (Some(id), What::Char { .. }) => typed(&id, unit.owner.as_ref()),
            (Some(id), What::Node { .. }) => typed(&id, None),
            _ => State::Other,
        });
        let mut others = moved.clone();
        others.remove(&id);
        let Some(arrival) = successor(&q, sv, registry, entry) else {
            // Arrivé mort : ce que cet appareil avait écrit dans la source n'a nulle part où
            // aller, la source est reposée avec, plus bas.
            if dead_on_arrival(entry) {
                stranded.push(Stranded {
                    from: from.clone(),
                    by: entry.by,
                    state,
                    others,
                });
            }
            continue;
        };
        let to = arrival.node;
        if to.id() == Some(id) || !from.same_kind(&to) {
            continue;
        }
        let last = arrival.entry.by;
        let resolve: Resolve = Rc::new(move |txn: &TransactionMut, text: &XmlTextRef| {
            let followers: Vec<&Entry> = text_id(text)
                .map(|id| registry.of(&id))
                .unwrap_or_default()
                .into_iter()
                .filter(|each| later(each, last))
                .collect();
            match earliest_of(&followers).and_then(|next| successor(txn, sv, registry, next)) {
                Some(Arrival {
                    node: Node::Text(moved),
                    ..
                }) => moved,
                _ => text.clone(),
            }
        });
        // Copies posées dans le même texte par un déplacement rival (le même bloc déplacé ailleurs,
        // arrivé avec celui-ci) : la dispute réglée plus bas les retire, elles ne servent pas de
        // repère.
        let heads = heads_of(&registry.of(&id));
        let top = winner_of(&heads).filter(|_| heads.len() > 1);
        let rivals: Vec<By> = heads
            .iter()
            .filter(|head| top.is_some_and(|top| head.at != top.at) && !is_fresh(head))
            .map(|head| head.by)
            .collect();
        let rival = move |unit: &ID| rivals.iter().any(|by| in_range(unit, *by));
        {
            let reading = Reading {
                state: &*state,
                moved: &others,
                resolve: &*resolve,
                exclude: Some(&rival),
            };
            if !holds_lost(&mut Source { before: &mut p, hi }, from, &reading) {
                continue;
            }
        }
        {
            let (from, to, state, resolve) = (from.clone(), to.clone(), Rc::clone(&state), Rc::clone(&resolve));
            forwards.push(Box::new(move |p, q| {
                let reading = Reading {
                    state: &*state,
                    moved: &others,
                    resolve: &*resolve,
                    exclude: Some(&rival),
                };
                forward(&mut Source { before: p, hi }, q, &from, &to, &reading);
            }));
        }
        if !matches!(from, Node::Text(_)) {
            continue;
        }
        let reported = Rc::new(move |unit: &ID| typed(unit, Some(&id)) == State::Lost && existed(unit));
        // Texte resté en place : ce qui vient d'être reporté le quitte.
        if let Some(kept) = kept.clone() {
            let reported = Rc::clone(&reported);
            cleanups.push(Box::new(move |_, q| purge(q, &kept, &*reported)));
        }
        // Resté en place, il a pu être recopié ensuite avec la frappe arrivée entre-temps : elle
        // quitte aussi cette copie.
        for next in registry.of(&id) {
            let Some(src) = next
                .src
                .as_ref()
                .filter(|_| next.at != entry.at && later(next, entry.by))
            else {
                continue;
            };
            let Some(Node::Text(text)) = alive(&q, sv, &next.to) else {
                continue;
            };
            if to.id() == Some(next.to) {
                continue;
            }
            let (runs, reported) = (sorted_runs([src]), Rc::clone(&reported));
            cleanups.push(Box::new(move |_, q| {
                purge(q, &text, &|unit| {
                    origin_in(&runs, unit).is_some_and(|origin| reported(&origin))
                });
            }));
        }
    }

    // Frappe d'ici déjà reportée à l'arrivée d'un premier déplacement (elle a quitté le texte resté
    // en place), puis recopiée avec ce texte par un déplacement suivant, fait là où elle était
    // arrivée entre-temps : la copie part.
    for (source, entries) in &arrived {
        let all = registry.of(source);
        let owner = *source;
        for next in entries {
            let Some(src) = next.src.as_ref() else {
                continue;
            };
            let firsts: Vec<&Entry> = all
                .iter()
                .copied()
                .filter(|first| first.at != next.at && later(next, first.by))
                .collect();
            if firsts.is_empty() {
                continue;
            }
            let Some(Node::Text(text)) = alive(&q, sv, &next.to) else {
                continue;
            };
            let runs = sorted_runs([src]);
            let all = all.clone();
            cleanups.push(Box::new(move |_, q| {
                purge(q, &text, &|unit| {
                    let Some(typed) = origin_in(&runs, unit) else {
                        return false;
                    };
                    if !is_local(typed.client.get()) || !existed(&typed) {
                        return false;
                    }
                    // Encore là avant cette fusion : le report fait plus haut s'en charge.
                    if !hi.delete_set.contains(&typed) || in_place(registry, &typed, Some(&owner)) {
                        return false;
                    }
                    // Partie avec un autre déplacement de ce texte, qui l'a recopiée : elle n'a
                    // jamais été reportée, cette copie est peut-être la seule qui reste.
                    if all.iter().any(|other| other.at != next.at && recopies(other, &typed)) {
                        return false;
                    }
                    firsts.iter().any(|first| typed.clock >= known(first, typed.client))
                });
            }));
        }
    }

    // Même bloc déplacé par des appareils qui s'ignoraient : plusieurs entrées qu'aucune ne suit.
    struct Loser<'a> {
        /// La source que les deux déplacements se disputent.
        source: ID,
        /// L'exemplaire perdant dans le document que l'on écrit, s'il y est encore.
        now: Option<Node>,
        /// Le même dans le document d'avant la fusion, s'il y était.
        was: Option<Node>,
        to: Node,
        lost: &'a Entry,
        top: &'a Entry,
        fresh: bool,
        /// Dans le doute, cet appareil ne retire pas l'exemplaire.
        doubt: bool,
    }
    // Vrai si ce qu'un déplacement a écrit dans `node` (lui ou un de ses descendants) a été déplacé
    // de nouveau depuis : `node` ne porte plus, ou plus seulement, le contenu de ce déplacement.
    let moved_on = |p: &TransactionMut, q: &TransactionMut, entry: &Entry, node: ID| {
        let within = HashSet::from([node]);
        registry.written_by(entry.by).into_iter().any(|each| {
            if !registry.of(&each.to).into_iter().any(|next| later(next, each.by)) {
                return false;
            }
            alive(q, sv, &each.to)
                .or_else(|| alive(p, p_sv, &each.to))
                .is_some_and(|part| each.to == node || inside(&part, &within))
        })
    };
    let mut losers: Vec<Loser> = Vec::new();
    // Enveloppes retirées par un autre appareil avec un exemplaire perdant, et ces exemplaires.
    let mut husks: Vec<(ID, XmlElementRef, HashSet<ID>)> = Vec::new();
    for (source, entries) in &arrived {
        let heads = heads_of(&registry.of(source));
        if heads.len() < 2 {
            continue;
        }
        let Some(top) = winner_of(&heads) else {
            continue;
        };
        let Some(target) = successor(&q, sv, registry, top) else {
            continue;
        };
        let Some(target_id) = target.node.id() else {
            continue;
        };
        for lost in &heads {
            // Déjà réglé à l'arrivée de la seconde entrée : rien à refaire quand une autre arrive,
            // sauf si un autre appareil vient de retirer un exemplaire que celui-ci avait gardé.
            let revisit = noted.contains(source) || contains(entries, lost) || contains(entries, top);
            if lost.at == top.at || !revisit {
                continue;
            }
            // Retiré par un autre appareil avec son enveloppe (élément de liste, liste) : elle a pu
            // porter ce que cet appareil y avait posé entre-temps.
            if noted.contains(source) {
                if let Some(husk) = husk_of(&p, &q, sv, &lost.to, lost.by) {
                    if let Some(id) = element_id(&husk) {
                        match husks.iter_mut().find(|(known, ..)| *known == id) {
                            Some((_, _, gone)) => {
                                gone.insert(lost.to);
                            }
                            None => husks.push((id, husk, HashSet::from([lost.to]))),
                        }
                    }
                }
            }
            let now = match find(&q, sv, &lost.to) {
                Found::Missing => continue,
                Found::Alive(node) => Some(node),
                Found::Dead => None,
            };
            let was = alive(&p, p_sv, &lost.to);
            // Exemplaire déjà parti avant cette fusion (déplacé de nouveau, supprimé) : rien n'est
            // retiré.
            let Some(copy) = now.as_ref().or(was.as_ref()) else {
                continue;
            };
            // Exemplaire écrit par ce déplacement, ou copie posée dans un texte resté en place.
            let fresh = is_fresh(lost);
            // Provenance illisible : rien ne dit ce que la copie perdante a recopié.
            let damaged = registry.written_by(lost.by).iter().any(|entry| entry.damaged);
            let mut doubt = damaged || !same_content(registry, lost, top) || !copy.same_kind(&target.node);
            if fresh {
                if lost.to == target_id {
                    continue;
                }
                // Exemplaire dont un texte a été réécrit sur place depuis : il porte un autre bloc.
                doubt = doubt || moved_on(&p, &q, lost, lost.to) || moved_on(&p, &q, target.entry, target_id);
            } else if doubt
                || lost.to != target_id
                || target.entry.at != top.at
                || now.is_none()
                || !matches!(copy, Node::Text(_))
            {
                // Sur place : seulement deux copies posées dans le même texte (les deux mêmes
                // voisins échangés des deux côtés). Toute autre rencontre garde ses deux exemplaires.
                continue;
            }
            losers.push(Loser {
                source: *source,
                now,
                was,
                to: target.node.clone(),
                lost,
                top,
                fresh,
                doubt,
            });
        }
    }
    let copies: HashSet<ID> = losers
        .iter()
        .filter(|loser| loser.fresh && !loser.doubt)
        .map(|loser| loser.lost.to)
        .collect();
    // Reports et retraits d'un exemplaire perdant, remis à plus tard : ils sont abandonnés si
    // l'exemplaire est reposé en entier (plus bas).
    struct Settled<'a> {
        copy: Node,
        forward: Option<Job<'a>>,
        cleanup: Option<Job<'a>>,
    }
    let mut settled: Vec<Settled> = Vec::new();
    // Exemplaires perdants dans le doute : cet appareil n'y touche pas, mais un autre, qui en
    // savait moins, a pu les retirer.
    struct Orphan<'a> {
        was: Node,
        by: By,
        state: StateOf<'a>,
    }
    let mut orphans: Vec<Orphan> = Vec::new();
    for Loser {
        source,
        now,
        was,
        to,
        lost,
        top,
        fresh,
        doubt,
    } in losers
    {
        let Some(copy) = now.clone().or_else(|| was.clone()) else {
            continue;
        };
        let nested = inside(&copy, &copies);
        let source_of = Provenance::read(registry, lost.by);
        // Ce que la copie perdante a recopié et que le gagnant ne connaissait pas est reporté par
        // celui qui l'avait écrit, et par lui seul ; ce qui s'y est écrit ensuite, par son auteur.
        // Seul un exemplaire qui était déjà là se lit : celui qui arrive avec cette fusion n'a rien
        // que cet appareil n'ait déjà reporté depuis la source.
        let state: StateOf = Rc::new(move |unit: &Unit| {
            let Some(id) = unit.id else {
                return State::Other;
            };
            if let Some(origin) = source_of.of(&id) {
                return if origin.clock < known(top, origin.client) {
                    State::Known
                } else if is_local(origin.client.get()) {
                    State::Lost
                } else {
                    State::Other
                };
            }
            if in_range(&id, lost.by) || !fresh {
                State::Known
            } else if is_local(id.client.get()) {
                State::Lost
            } else {
                State::Other
            }
        });
        let mut others = copies.clone();
        others.remove(&lost.to);
        let by = lost.by;
        if !fresh {
            let Some(Node::Text(text)) = now else {
                continue;
            };
            // Deux copies dans le même texte : celle qui a perdu en sort.
            if let Some(from) = was {
                forwards.push(Box::new(move |p, q| {
                    let reading = Reading {
                        state: &*state,
                        moved: &others,
                        resolve: &same_text,
                        exclude: Some(&|unit| in_range(unit, by)),
                    };
                    forward(&mut Source { before: p, hi }, q, &from, &to, &reading);
                }));
            }
            cleanups.push(Box::new(move |_, q| purge(q, &text, &|unit| in_range(unit, by))));
            continue;
        }
        if doubt {
            if let Some(was) = was {
                orphans.push(Orphan { was, by, state });
            }
            continue;
        }
        // Texte seul en double, dans un bloc qui ne l'est pas (transformé d'un côté) : retirer ce
        // texte viderait le bloc, les deux exemplaires restent. Mais si un autre appareil a retiré
        // le bloc, ce que cet appareil y avait tapé rejoint le gagnant.
        let alone = matches!(copy, Node::Text(_)) && !nested;
        if alone && !(was.is_some() && now.is_none()) {
            continue;
        }
        // Lu comme avant cette fusion : un autre appareil a pu retirer l'exemplaire entre-temps.
        let forward: Option<Job> = was.map(|from| -> Job {
            Box::new(move |p, q| {
                let reading = Reading {
                    state: &*state,
                    moved: &others,
                    resolve: &same_text,
                    exclude: None,
                };
                forward(&mut Source { before: p, hi }, q, &from, &to, &reading);
            })
        });
        let cleanup: Option<Job> = match now {
            Some(copy) if !nested && !alone => Some(Box::new(move |_, q| {
                // Sa source reçoit un témoin de retrait.
                if remove(q, &copy, Some(by)) {
                    removed.borrow_mut().insert(source);
                }
            })),
            _ => None,
        };
        settled.push(Settled { copy, forward, cleanup });
    }

    // Le doute d'un appareil n'annule pas le retrait fait par un autre, qui en savait moins : ce
    // que l'exemplaire retiré portait de cet appareil, et que personne d'autre ne reportera (une
    // frappe, le contenu d'un autre bloc arrivé par une réécriture sur place), est reposé avec lui,
    // à sa place. Le doublon revient, rien n'est perdu.
    let mut roots: Vec<Node> = Vec::new();
    for Orphan { was, by, state } in &orphans {
        let reading = Reading {
            state: &**state,
            moved: &copies,
            resolve: &same_text,
            exclude: None,
        };
        lost_roots(
            &mut Source { before: &mut p, hi },
            &q,
            sv,
            was,
            &reading,
            (*by, &HashSet::new(), false),
            &mut roots,
        );
    }
    let mut seen = HashSet::new();
    roots.retain(|root| root.id().is_some_and(|id| seen.insert(id)));
    // Déjà reposé par un autre appareil (un déplacement de lui est au registre) : ce qui s'y est
    // écrit ici le suit par le report ordinaire, le reposer encore le doublerait.
    roots.retain(|root| root.id().is_some_and(|id| !registry.of(&id).into_iter().any(is_fresh)));
    // Source dont le contenu est arrivé mort : reposée de même, avec ce que cet appareil y avait
    // écrit. Et reposée en entier si elle est l'exemplaire gagnant d'un bloc dont cet appareil a
    // retiré le sien : sans elle, le bloc n'aurait plus d'exemplaire nulle part.
    let adrift: HashSet<ID> = stranded.iter().filter_map(|each| each.from.id()).collect();
    let won = if stranded.is_empty() {
        HashSet::new()
    } else {
        registry.won_over(moves.keys(&q), is_local)
    };
    for Stranded {
        from,
        by,
        state,
        others,
    } in &stranded
    {
        let reading = Reading {
            state: &**state,
            moved: others,
            resolve: &same_text,
            exclude: None,
        };
        lost_roots(
            &mut Source { before: &mut p, hi },
            &q,
            sv,
            from,
            &reading,
            (*by, &adrift, from.id().is_some_and(|id| won.contains(&id))),
            &mut roots,
        );
    }
    let mut seen_roots = HashSet::new();
    roots.retain(|root| root.id().is_some_and(|id| seen_roots.insert(id)));
    let kept: HashSet<ID> = roots.iter().filter_map(Node::id).collect();
    // Enveloppe qu'un autre appareil a retirée avec l'exemplaire perdant parce qu'il la voyait
    // vide : ce que cet appareil y avait posé entre-temps est reposé avec elle, sans l'exemplaire.
    let husk_ids: HashSet<ID> = husks.iter().map(|(id, ..)| *id).collect();
    let mut emptied: Vec<(Node, HashSet<ID>)> = Vec::new();
    for (id, husk, mut gone) in husks {
        let node = Node::El(husk);
        if kept.contains(&id) || inside(&node, &kept) || inside(&node, &husk_ids) {
            continue;
        }
        // Ce qui ne portait que l'exemplaire (son élément de liste) ne revient pas non plus.
        for copy in gone.clone() {
            let mut at = StickyIndex::from_id(copy, Assoc::After)
                .get_offset(&p)
                .map(|spot| spot.branch);
            while let Some(parent) = at.filter(|parent| matches!(parent.type_ref(), TypeRef::XmlElement(_))) {
                let element = XmlElementRef::from(parent);
                let Some(own) = element_id(&element).filter(|own| *own != id) else {
                    break;
                };
                let only = element.children(&p).all(|child| match child {
                    XmlOut::Element(inner) => element_id(&inner).is_some_and(|kid| gone.contains(&kid)),
                    XmlOut::Text(text) => text_id(&text).is_some_and(|kid| gone.contains(&kid)),
                    XmlOut::Fragment(_) => true,
                });
                if !only {
                    break;
                }
                gone.insert(own);
                at = match element.parent() {
                    Some(XmlOut::Element(up)) => Some(BranchPtr::from(AsRef::<Branch>::as_ref(&up))),
                    _ => None,
                };
            }
        }
        let mut skip = moved.clone();
        skip.extend(gone.iter().copied());
        let mine = |unit: &Unit| match unit.id {
            Some(id) if is_local(id.client.get()) => State::Lost,
            _ => State::Other,
        };
        let reading = Reading {
            state: &mine,
            moved: &skip,
            resolve: &same_text,
            exclude: None,
        };
        if holds_lost(&mut Source { before: &mut p, hi }, &node, &reading) {
            emptied.push((node, gone));
        }
    }
    for Settled { copy, forward, cleanup } in settled {
        // Reposé avec son conteneur : il y garde ce qu'il portait.
        if copy.id().is_some_and(|id| kept.contains(&id)) || inside(&copy, &kept) {
            continue;
        }
        forwards.extend(forward);
        cleanups.extend(cleanup);
    }
    let writer = doc.client_id().get();
    let restores = roots
        .into_iter()
        .map(|root| (root, HashSet::new()))
        .chain(emptied)
        .map(|(root, skip)| -> Job {
            Box::new(move |p, q| restore(&mut Source { before: p, hi }, q, moves, writer, p_sv, &root, &skip))
        });
    // Tous les reports d'abord, puis ce qui est reposé, puis les retraits.
    for job in forwards.into_iter().chain(restores).chain(cleanups) {
        job(&mut p, &mut q);
    }
    // Avec les retraits, dans le même état : aucune mise à jour ne les porte sans leur témoin.
    let at = q.state_vector().get(&ClientID::new(writer));
    for source in removed.borrow().iter() {
        moves.insert(&mut q, note_key(source, writer, at), int(1));
    }
    // Rien d'écrit ni de retiré : il n'y a rien à publier.
    Ok(q.state_vector() != *sv || !q.delete_set().is_empty())
}

// ---------------------------------------------------------------------------------------------
// Registre : une écriture du cœur.

/// Un type d'un bloc : son identifiant et, pour un texte, ses caractères (identifiant et longueur
/// en unités UTF-16).
pub(crate) struct Part {
    id: ID,
    chars: Option<Vec<(ID, u32)>>,
}

/// Identifiants des unités UTF-16 d'un texte, dans l'ordre. Lus un par un à leur rang, sans
/// instantané du document : une écriture qui déplace beaucoup de blocs en lit des milliers.
fn unit_ids<T: ReadTxn>(txn: &T, text: &XmlTextRef) -> Vec<(ID, u32)> {
    let branch = BranchPtr::from(AsRef::<Branch>::as_ref(text));
    (0..text.len(txn))
        .filter_map(|index| {
            let at = StickyIndex::at(txn, branch, index, Assoc::After)?;
            at.id().map(|id| (*id, 1))
        })
        .collect()
}

/// Un type et ses descendants, dans l'ordre du document.
fn subtree<T: ReadTxn>(txn: &T, node: &XmlOut, out: &mut Vec<Part>) {
    match node {
        XmlOut::Element(element) => {
            if let Some(id) = element_id(element) {
                out.push(Part { id, chars: None });
            }
            for child in element.children(txn) {
                subtree(txn, &child, out);
            }
        }
        XmlOut::Text(text) => {
            if let Some(id) = text_id(text) {
                out.push(Part {
                    id,
                    chars: Some(unit_ids(txn, text)),
                });
            }
        }
        XmlOut::Fragment(_) => {}
    }
}

/// Blocs de premier niveau aux rangs demandés : chacun avec ses descendants ([`subtree`]). Le
/// document doit compter en UTF-16 (`OffsetKind::Utf16`), comme les horloges de Yjs.
pub(crate) fn block_ids<T: ReadTxn, F: XmlFragment>(txn: &T, parent: &F, wanted: &[u32]) -> HashMap<u32, Vec<Part>> {
    let mut out = HashMap::with_capacity(wanted.len());
    if wanted.is_empty() {
        return out;
    }
    let wanted: HashSet<u32> = wanted.iter().copied().collect();
    for (index, child) in parent.children(txn).enumerate() {
        if wanted.contains(&(index as u32)) {
            let mut parts = Vec::new();
            subtree(txn, &child, &mut parts);
            out.insert(index as u32, parts);
        }
    }
    out
}

/// Un type réécrit à l'identique ailleurs : l'ancien, le nouveau et, pour un texte, la provenance
/// de ses caractères.
pub(crate) struct Pair {
    old: ID,
    new: ID,
    src: Vec<Run>,
}

/// Provenance d'un texte recopié : même contenu, donc caractère pour caractère.
fn runs_between(old: &[(ID, u32)], new: &[(ID, u32)]) -> Vec<Run> {
    let mut out: Vec<Run> = Vec::new();
    if old.len() != new.len() {
        return out;
    }
    for (&(from, _), &(to, len)) in old.iter().zip(new) {
        match out.last_mut() {
            Some(last)
                if last.to.client == to.client
                    && last.to.clock + last.len == to.clock
                    && last.from.client == from.client
                    && last.from.clock + last.len == from.clock =>
            {
                last.len += len;
            }
            _ => out.push(Run { to, from, len }),
        }
    }
    out
}

/// Paires à noter pour un bloc réécrit à l'identique : le bloc, et ses descendants quand les deux
/// éléments ont la même forme (la suite des déplacements se lit alors à tout niveau).
pub(crate) fn pairs_of(old: &[Part], new: &[Part]) -> Vec<Pair> {
    let same_shape = old.len() == new.len() && old.iter().zip(new).all(|(a, b)| a.chars.is_some() == b.chars.is_some());
    let depth = if same_shape { old.len() } else { 1 };
    old.iter()
        .zip(new)
        .take(depth)
        .map(|(a, b)| Pair {
            old: a.id,
            new: b.id,
            src: match (&a.chars, &b.chars) {
                (Some(old), Some(new)) => runs_between(old, new),
                _ => Vec::new(),
            },
        })
        .collect()
}

/// Note dans le registre les blocs que l'écriture en cours a réécrits à l'identique ailleurs.
/// `before` : l'état connu avant cette écriture.
pub(crate) fn record(txn: &mut TransactionMut, moves: &MapRef, client: u64, before: &StateVector, pairs: &[Pair]) {
    record_from(txn, moves, client, before, before.get(&ClientID::new(client)), pairs);
}

/// Comme [`record`], pour une écriture commencée à l'horloge `from` (une fusion a pu écrire avant
/// elle) : `before` ne dit alors que ce que l'on connaissait.
fn record_from(txn: &mut TransactionMut, moves: &MapRef, client: u64, before: &StateVector, from: u32, pairs: &[Pair]) {
    if pairs.is_empty() {
        return;
    }
    let until = txn.state_vector().get(&ClientID::new(client));
    let by = Any::Array(vec![int(client as i64), int(i64::from(from)), int(i64::from(until))].into());
    // Ce que l'on connaissait : tout l'état d'avant, rangé une fois pour toutes les entrées.
    let known: HashMap<String, Any> = before
        .iter()
        .map(|(client, clock)| (client.get().to_string(), int(i64::from(*clock))))
        .collect();
    moves.insert(
        txn,
        shared_key((client, from, until)),
        Any::Map(Arc::new(HashMap::from([(
            "known".to_owned(),
            Any::Map(Arc::new(known)),
        )]))),
    );
    for pair in pairs {
        let mut entry = HashMap::from([
            ("to".to_owned(), Any::String(key_of(&pair.new).into())),
            ("by".to_owned(), by.clone()),
        ]);
        if !pair.src.is_empty() {
            let numbers: Vec<Any> = pair
                .src
                .iter()
                .flat_map(|run| {
                    [
                        run.to.client.get() as i64,
                        i64::from(run.to.clock),
                        run.from.client.get() as i64,
                        i64::from(run.from.clock),
                        i64::from(run.len),
                    ]
                })
                .map(int)
                .collect();
            entry.insert("src".to_owned(), Any::Array(numbers.into()));
        }
        moves.insert(txn, entry_key(&pair.old, client, from), Any::Map(Arc::new(entry)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ydoc::{apply, diff, normalize, to_json};
    use base64::Engine as _;

    const FIXTURE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/ymove_cases.json");

    fn bytes(value: &Value) -> Vec<u8> {
        base64::engine::general_purpose::STANDARD
            .decode(value.as_str().unwrap())
            .unwrap()
    }

    /// Un témoin se lit par sa seule clé, quelle que soit sa valeur, comme à son arrivée et comme
    /// dans l'éditeur (`wonOver`).
    #[test]
    fn a_witness_is_read_by_its_key_whatever_its_value() {
        let doc = Doc::new();
        let moves = doc.get_or_insert_map(MOVES);
        let mut txn = doc.transact_mut();
        let entry = HashMap::from([
            ("to".to_owned(), Any::String("9:0".into())),
            ("by".to_owned(), Any::Array(vec![int(9), int(0), int(1)].into())),
            ("known".to_owned(), Any::Map(Arc::new(HashMap::new()))),
        ]);
        moves.insert(&mut txn, "1:0/9:0", Any::Map(Arc::new(entry)));
        moves.insert(&mut txn, "!1:0/5:3", yrs::MapPrelim::from([("autre", 1)]));
        moves.insert(&mut txn, "!1:0/6:3", int(1));
        let registry = Registry::read(&read_raw(&moves, &txn));
        let mine = registry.won_over(moves.keys(&txn), &|client| client == 5);
        assert_eq!(mine, HashSet::from([ID::new(ClientID::new(9), 0)]));
        let theirs = registry.won_over(moves.keys(&txn), &|client| client == 7);
        assert!(theirs.is_empty());
    }

    /// Un appareil du cas : ce qu'il a écrit lui-même vient de ses clients Yjs.
    fn receive(state: &[u8], update: &[u8], writer: u64, own: &[u64]) -> Remote {
        apply_remote(state, update, writer, &|client| own.contains(&client)).unwrap()
    }

    /// Nombre d'entrées de déplacement au registre d'un état (ni témoin, ni `known` rangé).
    fn entries_of(state: &[u8]) -> usize {
        let doc = Doc::new();
        apply_to(&doc, state).unwrap();
        let moves = doc.get_or_insert_map(MOVES);
        let txn = doc.transact();
        moves
            .keys(&txn)
            .filter(|key| !key.starts_with('!') && !key.starts_with('@'))
            .count()
    }

    /// Nombre de témoins de retrait au registre d'un état.
    fn witnesses_of(state: &[u8]) -> usize {
        let doc = Doc::new();
        apply_to(&doc, state).unwrap();
        let moves = doc.get_or_insert_map(MOVES);
        let txn = doc.transact();
        moves.keys(&txn).filter(|key| key.starts_with('!')).count()
    }

    /// Suite partagée avec l'éditeur (`src/features/editor/blockMoves.cases.test.ts`) : les mêmes
    /// octets, le même document après la fusion, sur chaque appareil puis au repos.
    #[test]
    fn shared_cases() {
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        let cases = fixture["cases"].as_array().unwrap();
        assert!(cases.len() >= 81);
        assert!(cases.iter().filter(|case| case.get("late").is_some()).count() >= 8);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let (base, a, b) = (bytes(&case["base"]), bytes(&case["a"]), bytes(&case["b"]));
            let clients: Vec<u64> = case["clients"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c.as_u64().unwrap())
                .collect();
            // Chaque appareil a son état, puis reçoit ce que l'autre a écrit. Les reports sont
            // écrits au nom d'un autre client du même appareil, comme le fait le cœur.
            let (own_a, own_b) = ([clients[0], 9001], [clients[1], 9002]);
            let late = case.get("late").and_then(Value::as_bool).unwrap_or(false);
            let mut state_a = apply(&base, &[&a]).unwrap();
            // Quand le second appareil écrit encore ensuite (`then`), sa suite a été écrite après
            // les témoins de retrait que l'éditeur pose à son nom : le cœur les pose alors au même
            // nom, et la suite se rejoue telle quelle.
            let writer_b = if case.get("then").is_some() { clients[1] } else { 9002 };
            let on_b = receive(&apply(&base, &[&b]).unwrap(), &a, writer_b, &own_b);
            assert_eq!(
                normalize(&to_json(&on_b.state).unwrap()),
                normalize(&case["onB"]),
                "{name} : sur le second appareil"
            );
            let mut state_b = on_b.state;
            // Ce que le second appareil écrit encore après avoir reçu le premier.
            if let Some(then) = case.get("then") {
                state_b = apply(&state_b, &[&bytes(then)]).unwrap();
            }
            // Cas tardif rejoué en deux temps, plus bas : les états d'avant la réception.
            let mut split = None;
            if late {
                // Cas tardif : le premier appareil écrit encore sans rien savoir, puis reçoit d'un
                // coup tout ce que le second a écrit et réglé.
                if let Some(more) = case.get("more") {
                    state_a = apply(&state_a, &[&bytes(more)]).unwrap();
                }
                split = Some((state_a.clone(), state_b.clone()));
                state_a = receive(&state_a, &diff(&state_b, &state_a).unwrap(), 9001, &own_a).state;
            } else {
                state_a = receive(&state_a, &b, 9001, &own_a).state;
            }
            assert_eq!(
                normalize(&to_json(&state_a).unwrap()),
                normalize(&case["onA"]),
                "{name} : sur le premier appareil"
            );
            // Puis les reports s'échangent, jusqu'au repos.
            for _ in 0..3 {
                let (to_b, to_a) = (diff(&state_a, &state_b).unwrap(), diff(&state_b, &state_a).unwrap());
                state_a = receive(&state_a, &to_a, 9001, &own_a).state;
                state_b = receive(&state_b, &to_b, 9002, &own_b).state;
            }
            let merged = normalize(&case["merged"]);
            assert_eq!(normalize(&to_json(&state_a).unwrap()), merged, "{name} : au repos, ici");
            assert_eq!(
                witnesses_of(&state_a),
                case["witnesses"].as_u64().unwrap() as usize,
                "{name} : témoins de retrait"
            );
            assert_eq!(
                normalize(&to_json(&state_b).unwrap()),
                merged,
                "{name} : au repos, là-bas"
            );
            // Le même cas tardif en deux temps, comme le journal du coffre l'applique : le premier
            // appareil reçoit d'abord le déplacement du second, seul, puis son règlement (le
            // retrait et son témoin) dans une mise à jour à part. Rien de plus n'est perdu.
            let Some((mut state_a, mut state_b)) = split else {
                continue;
            };
            state_a = receive(&state_a, &b, 9001, &own_a).state;
            for _ in 0..4 {
                let (to_b, to_a) = (diff(&state_a, &state_b).unwrap(), diff(&state_b, &state_a).unwrap());
                state_a = receive(&state_a, &to_a, 9001, &own_a).state;
                state_b = receive(&state_b, &to_b, 9002, &own_b).state;
            }
            let (rest_a, rest_b) = (to_json(&state_a).unwrap(), to_json(&state_b).unwrap());
            assert_eq!(
                normalize(&rest_a),
                normalize(&rest_b),
                "{name} : en deux temps, même repos"
            );
            assert_eq!(
                normalize(&rest_a),
                normalize(case.get("split").unwrap_or(&case["merged"])),
                "{name} : en deux temps"
            );
        }
    }

    /// Rejeu des fusions qu'une recherche aléatoire de l'éditeur a relevées, hors dépôt : une par
    /// ligne, au format des `receptions` (`raw` en plus : l'état tel que l'éditeur ouvert
    /// l'encode). Chacune est rejouée depuis l'état relu (`state`) et depuis l'état brut ;
    /// document, témoins et entrées sont comparés à ceux de l'éditeur. Les écarts vont dans
    /// `<fichier>.ecarts`.
    ///
    /// `INKOI_RECEPTIONS=<fichier> cargo test -p inkoi-core --lib -- --ignored replay_receptions_file`
    #[test]
    #[ignore = "lit un fichier produit par la recherche aléatoire de l'éditeur"]
    fn replay_receptions_file() {
        let Ok(path) = std::env::var("INKOI_RECEPTIONS") else {
            return;
        };
        let text = std::fs::read_to_string(&path).unwrap();
        let (mut total, mut gaps, mut raw_gaps, mut errors) = (0usize, 0usize, 0usize, 0usize);
        let mut report = String::new();
        for line in text.lines().filter(|line| !line.trim().is_empty()) {
            let each: Value = serde_json::from_str(line).unwrap();
            total += 1;
            let name = each["name"].as_str().unwrap_or("?").to_owned();
            let own = each["own"].as_u64().unwrap();
            let run = |state: &[u8]| {
                let update = bytes(&each["update"]);
                std::panic::catch_unwind(|| {
                    apply_remote(state, &update, 9001, &|client| client == own || client == 9001)
                        .map(|remote| remote.state)
                })
            };
            let check = |state: &[u8]| -> Option<String> {
                match run(state) {
                    Err(_) => Some("panique".into()),
                    Ok(Err(error)) => Some(format!("erreur {error:?}")),
                    Ok(Ok(after)) => {
                        let mut what = Vec::new();
                        if normalize(&to_json(&after).unwrap()) != normalize(&each["after"]) {
                            what.push(format!("document {}", to_json(&after).unwrap()));
                        }
                        if witnesses_of(&after) != each["witnesses"].as_u64().unwrap() as usize {
                            what.push("témoins".into());
                        }
                        if entries_of(&after) != each["entries"].as_u64().unwrap() as usize {
                            what.push("entrées".into());
                        }
                        (!what.is_empty()).then(|| what.join(", "))
                    }
                }
            };
            if let Some(gap) = check(&bytes(&each["state"])) {
                if gap.starts_with("panique") || gap.starts_with("erreur") {
                    errors += 1;
                }
                gaps += 1;
                report.push_str(&format!("{name}\n  relu : {gap}\n  éditeur : {}\n", each["after"]));
            }
            if each.get("raw").is_some() {
                if let Some(gap) = check(&bytes(&each["raw"])) {
                    raw_gaps += 1;
                    report.push_str(&format!("{name}\n  brut : {gap}\n"));
                }
            }
        }
        std::fs::write(format!("{path}.ecarts"), &report).unwrap();
        println!(
            "RECEPTIONS {total} fusions, {gaps} écarts (état relu), {raw_gaps} écarts (état brut), {errors} erreurs"
        );
    }

    /// `heads_of` et `earliest_of` ne comparent plus les entrées deux à deux (une source peut en
    /// porter des milliers) : sur des listes tirées au hasard, horloges et fins nulles comprises,
    /// ils répondent comme la définition.
    #[test]
    fn heads_and_earliest_match_their_pairwise_definition() {
        let mut x: u64 = 0x2545_f491_4f6c_dd1d;
        let mut rnd = |n: u64| {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            x % n
        };
        for _ in 0..3000 {
            let count = 1 + rnd(7) as usize;
            let entries: Vec<Entry> = (0..count)
                .map(|at| {
                    let client = 1 + rnd(4);
                    let start = rnd(6) as u32;
                    let end = start + rnd(3) as u32;
                    let known = (0..rnd(4)).map(|_| (1 + rnd(4), rnd(9) as u32)).collect();
                    Entry {
                        at,
                        source: ID::new(ClientID::new(1), 0),
                        to: ID::new(ClientID::new(client), start),
                        known,
                        by: (client, start, end),
                        src: None,
                        damaged: false,
                    }
                })
                .collect();
            let all: Vec<&Entry> = entries.iter().collect();
            let heads: Vec<usize> = all
                .iter()
                .filter(|entry| !all.iter().any(|other| other.at != entry.at && later(other, entry.by)))
                .map(|entry| entry.at)
                .collect();
            let firsts: Vec<&Entry> = all
                .iter()
                .copied()
                .filter(|entry| !all.iter().any(|other| other.at != entry.at && later(entry, other.by)))
                .collect();
            assert_eq!(heads_of(&all).iter().map(|entry| entry.at).collect::<Vec<_>>(), heads);
            assert_eq!(
                earliest_of(&all).map(|entry| entry.at),
                winner_of(&firsts).map(|entry| entry.at)
            );
        }
    }

    /// Les fusions relevées sur les appareils d'une suite à trois (même suite) : chacune se rejoue
    /// seule, de l'état d'avant à celui d'après, avec les mêmes témoins et les mêmes entrées.
    #[test]
    fn shared_receptions() {
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        let receptions = fixture["receptions"].as_array().unwrap();
        assert!(receptions.len() >= 70);
        let mut raws = 0;
        for each in receptions {
            let name = each["name"].as_str().unwrap();
            let own = each["own"].as_u64().unwrap();
            let after = receive(&bytes(&each["state"]), &bytes(&each["update"]), 9001, &[own, 9001]).state;
            assert_eq!(
                normalize(&to_json(&after).unwrap()),
                normalize(&each["after"]),
                "{name}"
            );
            // L'état tel que l'éditeur ouvert l'encode (ses conteneurs supprimés gardés) : la
            // même fusion que depuis l'état relu.
            if each.get("raw").is_some() {
                raws += 1;
                let from_raw = receive(&bytes(&each["raw"]), &bytes(&each["update"]), 9001, &[own, 9001]).state;
                assert_eq!(
                    normalize(&to_json(&from_raw).unwrap()),
                    normalize(&each["after"]),
                    "{name} (état brut)"
                );
                assert_eq!(witnesses_of(&from_raw), witnesses_of(&after), "{name} (état brut)");
                assert_eq!(entries_of(&from_raw), entries_of(&after), "{name} (état brut)");
            }
            assert_eq!(
                witnesses_of(&after),
                each["witnesses"].as_u64().unwrap() as usize,
                "{name} : témoins de retrait"
            );
            assert_eq!(
                entries_of(&after),
                each["entries"].as_u64().unwrap() as usize,
                "{name} : entrées du registre"
            );
        }
        // Des états d'éditeur ouvert qui gardent des conteneurs supprimés sont bien éprouvés.
        assert!(raws >= 10, "{raws} états bruts");
    }

    /// Les cas « en file » de la même suite : chaque appareil reçoit ce que l'autre a écrit une
    /// mise à jour à la fois, dans l'ordre, comme `pull_docs` applique le journal du coffre.
    #[test]
    fn shared_queued_cases() {
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        let cases = fixture["queued"].as_array().unwrap();
        assert!(cases.len() >= 30);
        for case in cases {
            let name = case["name"].as_str().unwrap();
            let base = bytes(&case["base"]);
            let queue = |key: &str| -> Vec<Vec<u8>> { case[key].as_array().unwrap().iter().map(bytes).collect() };
            let (a, b) = (queue("a"), queue("b"));
            let clients: Vec<u64> = case["clients"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c.as_u64().unwrap())
                .collect();
            let (own_a, own_b) = ([clients[0], 9001], [clients[1], 9002]);
            let own = |queue: &[Vec<u8>]| apply(&base, &queue.iter().map(Vec::as_slice).collect::<Vec<_>>()).unwrap();
            let (mut state_a, mut state_b) = (own(&a), own(&b));
            for update in &a {
                state_b = receive(&state_b, update, 9002, &own_b).state;
            }
            assert_eq!(
                normalize(&to_json(&state_b).unwrap()),
                normalize(&case["onB"]),
                "{name} : sur le second appareil"
            );
            for update in &b {
                state_a = receive(&state_a, update, 9001, &own_a).state;
            }
            assert_eq!(
                normalize(&to_json(&state_a).unwrap()),
                normalize(&case["onA"]),
                "{name} : sur le premier appareil"
            );
            for _ in 0..4 {
                let (to_b, to_a) = (diff(&state_a, &state_b).unwrap(), diff(&state_b, &state_a).unwrap());
                state_a = receive(&state_a, &to_a, 9001, &own_a).state;
                state_b = receive(&state_b, &to_b, 9002, &own_b).state;
            }
            let merged = normalize(&case["merged"]);
            assert_eq!(normalize(&to_json(&state_a).unwrap()), merged, "{name} : au repos, ici");
            assert_eq!(
                witnesses_of(&state_a),
                case["witnesses"].as_u64().unwrap() as usize,
                "{name} : témoins de retrait"
            );
            assert_eq!(
                normalize(&to_json(&state_b).unwrap()),
                merged,
                "{name} : au repos, là-bas"
            );
        }
    }

    /// Une valeur JSON telle que le cœur la reçoit d'un `Y.Doc`. Un entier écrit par JavaScript
    /// arrive en entier s'il tient sur 31 bits, en flottant sinon ; écrit en BigInt, toujours en
    /// entier (`all_ints`).
    fn any_of(value: &Value, all_ints: bool) -> Any {
        match value {
            Value::Null => Any::Null,
            Value::Bool(flag) => Any::Bool(*flag),
            Value::Number(n) => match n.as_i64() {
                Some(int) if all_ints || int.unsigned_abs() < 1 << 31 => int.into(),
                // 2^53 + 1 n'existe pas en JavaScript : il y est lu 2^53, comme ici.
                _ => Any::Number(yrs::Number::Float(n.as_f64().unwrap())),
            },
            Value::String(text) => Any::String(text.as_str().into()),
            Value::Array(list) => Any::Array(list.iter().map(|each| any_of(each, all_ints)).collect()),
            Value::Object(map) => Any::Map(Arc::new(
                map.iter()
                    .map(|(key, each)| (key.clone(), any_of(each, all_ints)))
                    .collect(),
            )),
        }
    }

    /// Lecture d'une entrée : la même table que l'éditeur (`readEntry`), forme par forme.
    #[test]
    fn shared_entries() {
        const ENTRIES: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/ymove_entries.json");
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(ENTRIES).unwrap()).unwrap();
        let cases = fixture["cases"].as_array().unwrap();
        assert!(cases.len() >= 39);
        for (case, all_ints) in cases.iter().flat_map(|case| [(case, false), (case, true)]) {
            let name = case["name"].as_str().unwrap();
            let key = case["key"].as_str().unwrap();
            let mut raw = Raw::from([(key.to_owned(), any_of(&case["value"], all_ints))]);
            if let Some(others) = case.get("others").and_then(Value::as_object) {
                raw.extend(others.iter().map(|(key, each)| (key.clone(), any_of(each, all_ints))));
            }
            let read = entry_of(&raw, key, 0).map(|entry| {
                let known: serde_json::Map<String, Value> = entry
                    .known
                    .iter()
                    .map(|(client, clock)| (client.to_string(), Value::from(*clock)))
                    .collect();
                let mut read = serde_json::json!({
                    "to": key_of(&entry.to),
                    "by": [entry.by.0, entry.by.1, entry.by.2],
                    "known": known,
                    "damaged": entry.damaged,
                });
                if let Some(runs) = &entry.src {
                    let numbers: Vec<u64> = runs
                        .iter()
                        .flat_map(|run| {
                            [
                                run.to.client.get(),
                                run.to.clock.into(),
                                run.from.client.get(),
                                run.from.clock.into(),
                                run.len.into(),
                            ]
                        })
                        .collect();
                    read["src"] = Value::from(numbers);
                }
                read
            });
            assert_eq!(
                read.unwrap_or(Value::Null),
                case["read"],
                "{name} (entiers : {all_ints})"
            );
        }
        // Témoin de retrait : la même source lue que l'éditeur (`notedSource`).
        let notes = fixture["notes"].as_array().unwrap();
        assert!(notes.len() >= 14);
        for case in notes {
            let name = case["name"].as_str().unwrap();
            let source = noted_source(case["key"].as_str().unwrap()).map(|id| key_of(&id));
            assert_eq!(source.as_deref(), case["source"].as_str(), "témoin : {name}");
        }
        // D'où vient un caractère recopié : la même réponse que l'éditeur (`runsReader`).
        let origins = fixture["origins"].as_array().unwrap();
        assert!(origins.len() >= 4);
        for case in origins {
            let name = case["name"].as_str().unwrap();
            let lists: Vec<Vec<Run>> = case["lists"]
                .as_array()
                .unwrap()
                .iter()
                .map(|list| runs_of(Some(&any_of(list, false))).unwrap())
                .collect();
            let runs = sorted_runs(&lists);
            for ask in case["asks"].as_array().unwrap() {
                let id = |at: usize| Some(ID::new(ClientID::new(ask[at].as_u64()?), ask[at + 1].as_u64()? as u32));
                assert_eq!(origin_in(&runs, &id(0).unwrap()), id(2), "{name} : {ask}");
            }
        }
    }

    /// Seconde relecture de #592 : une suite de provenance ne déborde jamais des horloges de Yjs,
    /// même construite à la main (le profil de publication s'arrête sur une panique).
    #[test]
    fn a_run_past_the_last_clock_gives_no_origin() {
        let run = Run {
            to: parse_id("2:0").unwrap(),
            from: ID::new(ClientID::new(1), u32::MAX),
            len: 5,
        };
        assert_eq!(origin_in(&[run], &parse_id("2:1").unwrap()), None);
        assert_eq!(origin_in(&[run], &parse_id("2:0").unwrap()), Some(run.from));
        let end = Run {
            to: ID::new(ClientID::new(2), u32::MAX - 1),
            from: parse_id("1:0").unwrap(),
            len: 5,
        };
        assert_eq!(origin_in(&[end], &ID::new(ClientID::new(2), u32::MAX)), parse_id("1:1"));
    }

    /// `undefined`, que JavaScript peut écrire, vaut l'absence : la provenance n'est pas abîmée.
    #[test]
    fn an_undefined_provenance_is_no_provenance() {
        let Any::Map(map) = raw_entry("2:10", Some(by_of([2.0, 10.0, 14.0]))) else {
            unreachable!()
        };
        let mut map = (*map).clone();
        map.insert("src".to_owned(), Any::Undefined);
        let entry = read_one("1:7/2:10", Any::Map(Arc::new(map))).unwrap();
        assert!(!entry.damaged && entry.src.is_none());
    }

    fn raw_entry(to: &str, by: Option<Any>) -> Any {
        let mut map = HashMap::from([("to".to_owned(), Any::String(to.into()))]);
        if let Some(by) = by {
            map.insert("by".to_owned(), by);
        }
        Any::Map(Arc::new(map))
    }

    fn by_of(numbers: [f64; 3]) -> Any {
        Any::Array(
            numbers
                .iter()
                .map(|n| Any::Number(yrs::Number::Float(*n)))
                .collect::<Vec<_>>()
                .into(),
        )
    }

    fn read_one(key: &str, value: Any) -> Option<Entry> {
        entry_of(&Raw::from([(key.to_owned(), value)]), key, 0)
    }

    #[test]
    fn a_readable_entry_is_read() {
        let entry = read_one("1:7/2:10", raw_entry("2:10", Some(by_of([2.0, 10.0, 14.0])))).unwrap();
        assert_eq!(
            (entry.source, entry.to),
            (parse_id("1:7").unwrap(), parse_id("2:10").unwrap())
        );
        assert_eq!(entry.by, (2, 10, 14));
    }

    #[test]
    fn an_entry_whose_by_cannot_be_read_is_ignored() {
        // Sans `by`, ou avec un `by` qui n'est pas fait de trois entiers positifs.
        assert!(read_one("1:7/2:10", raw_entry("2:10", None)).is_none());
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(by_of([2.0, 10.5, 14.0])))).is_none());
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(by_of([2.0, -1.0, 14.0])))).is_none());
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(Any::String("2,10,14".into())))).is_none());
        // Un `by` qui contredit la clé, ou qui finit avant de commencer.
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(by_of([3.0, 10.0, 14.0])))).is_none());
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(by_of([2.0, 11.0, 14.0])))).is_none());
        assert!(read_one("1:7/2:10", raw_entry("2:10", Some(by_of([2.0, 10.0, 9.0])))).is_none());
        // Une clé d'un autre format (celui d'avant : la source seule).
        assert!(read_one("1:7", raw_entry("2:10", Some(by_of([2.0, 10.0, 14.0])))).is_none());
        assert!(read_one("1:7/+2:10", raw_entry("2:10", Some(by_of([2.0, 10.0, 14.0])))).is_none());
    }

    #[test]
    fn an_unreadable_provenance_is_dropped_and_the_entry_kept() {
        let with_src = |src: Any| {
            let Any::Map(map) = raw_entry("2:10", Some(by_of([2.0, 10.0, 14.0]))) else {
                unreachable!()
            };
            let mut map = (*map).clone();
            map.insert("src".to_owned(), src);
            read_one("1:7/2:10", Any::Map(Arc::new(map))).unwrap()
        };
        let numbers = |list: &[f64]| {
            Any::Array(
                list.iter()
                    .map(|n| Any::Number(yrs::Number::Float(*n)))
                    .collect::<Vec<_>>()
                    .into(),
            )
        };
        let read = with_src(numbers(&[2.0, 11.0, 1.0, 8.0, 3.0]));
        assert_eq!(
            read.src,
            Some(vec![Run {
                to: parse_id("2:11").unwrap(),
                from: parse_id("1:8").unwrap(),
                len: 3
            }])
        );
        assert_eq!(
            origin_in(read.src.as_ref().unwrap(), &parse_id("2:13").unwrap()),
            parse_id("1:10")
        );
        assert_eq!(origin_in(read.src.as_ref().unwrap(), &parse_id("2:14").unwrap()), None);
        assert!(!read.damaged);
        for unreadable in [
            numbers(&[2.0, 11.0, 1.0, 8.0]),
            numbers(&[2.0, 11.0, 1.0, 8.5, 3.0]),
            Any::String("2,11,1,8,3".into()),
        ] {
            let read = with_src(unreadable);
            assert!(read.src.is_none() && read.damaged);
        }
    }

    /// Défaut 2 de la relecture de #592 : une fusion qui n'apporte aucune entrée ne lit pas le
    /// registre ; celle qui en apporte une le lit une fois.
    #[test]
    fn the_registry_is_read_only_when_an_entry_arrives() {
        let fixture: Value = serde_json::from_str(&std::fs::read_to_string(FIXTURE).unwrap()).unwrap();
        let case = fixture["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|case| case["name"] == "Tab ici, frappe là-bas")
            .unwrap();
        let (base, a, b) = (bytes(&case["base"]), bytes(&case["a"]), bytes(&case["b"]));
        let reads = || READS.with(|reads| reads.get());
        // Le premier appareil déplace : son déplacement arrive, le registre est lu.
        let start = reads();
        let moved = receive(&base, &a, 9001, &[9001]);
        assert_eq!(reads() - start, 1, "un déplacement arrive");
        // Une frappe arrive ensuite, dans un document dont le registre n'est pas vide.
        let start = reads();
        let typed = receive(&moved.state, &b, 9001, &[9001]);
        assert_eq!(reads() - start, 0, "une frappe arrive");
        assert!(!typed.rescued);
    }
}
