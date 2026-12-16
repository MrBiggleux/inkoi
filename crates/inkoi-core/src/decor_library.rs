//! Bibliothèque des décors (« Mes images ») synchronisée entre appareils (#665).
//!
//! L'interface lit toujours le réglage `decor.library` (#663) : une liste d'images, chacune une
//! pièce jointe. Ce réglage n'est plus que la **vue** d'un registre tenu ici, par le cœur, seul
//! à l'écrire :
//!
//! - **une entrée par image**, sous une clé : `h:<empreinte>` pour une image importée avec
//!   l'empreinte de son fichier d'origine (`hash`, #663), `i:<identifiant>` pour une image d'avant
//!   #663, qui n'en a pas. Deux appareils qui ont importé le même zip ont donc la même clé pour
//!   la même image, alors que leurs pièces jointes ont des identifiants différents ;
//! - chaque entrée porte trois registres datés, fusionnés chacun au plus récent : le dernier
//!   **ajout** (avec la pièce jointe qu'il a apportée), les **champs** (nom, collection,
//!   étiquettes, origine) et le dernier **retrait**. Elle est présente si son dernier ajout est
//!   plus récent que son dernier retrait. Une image retirée ne revient donc pas depuis un appareil
//!   qui l'avait encore ; réimportée après son retrait, elle revient ;
//! - la **fusion** prend, registre par registre, le plus récent, puis, à date égale, le plus grand
//!   contenu : elle est commutative, associative et idempotente, et le résultat ne dépend pas de
//!   l'ordre des passages ni du nombre d'appareils ;
//! - une **date** est en millisecondes, suivie d'un rang (l'ordre des images d'un import). Une
//!   date posée ici est toujours postérieure à toutes celles que le registre connaît (`clock`) :
//!   une image réimportée ici après un retrait reçu revient, même si l'horloge de l'autre appareil
//!   avance. Les images rangées avant cette version reçoivent la date 0 (l'origine des temps) :
//!   tout retrait daté l'emporte sur elles, et deux bibliothèques d'avant se réunissent.
//!
//! La vue est la liste des entrées présentes, dans l'ordre de leur dernier ajout. Rien n'y est
//! coupé : la réunion de deux bibliothèques peut dépasser [`MAX_IMAGES`], qui ne borne que ce qui
//! s'ajoute ici. Elle est citée comme tout réglage (`citations.rs`) ; le registre ne l'est pas :
//! une image retirée ou écartée comme double devient orpheline, comme avant.
//!
//! Même image importée sur deux appareils : la réunion retient une seule pièce jointe, la même
//! partout. Si elle n'est pas encore arrivée ici, la copie d'ici qu'elle remplace reste citée
//! ([`STANDINS_KEY`]) : le nettoyage ne retire pas la seule image utilisable en attendant.
//!
//! Écritures : l'interface ne réécrit plus la liste, elle demande une opération
//! ([`LibraryChange`]), appliquée au registre tel qu'il est (synchronisation comprise) sous le
//! verrou de l'écrivain. Une liste écrite autrement dans le réglage (archive reprise, code
//! d'avant) n'en retire rien : ses images nouvelles ou changées sont reprises, celles qui y
//! manquent sont remises.

use std::collections::{BTreeMap, HashSet};

use chrono::{DateTime, Utc};
use rusqlite::OptionalExtension;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::error::Result;
use crate::model::is_attachment_id;
use crate::store::SqliteStore;

/// Réglage lu par l'interface : la vue du registre.
pub const LIBRARY_KEY: &str = "decor.library";
/// Registre (jamais exporté, jamais lu par l'interface, pas cité : il garde les retraits).
pub const STATE_KEY: &str = "decor.libraryState";
/// Repères du registre : empreintes de la vue et du registre, dernière publication, appareils
/// dont la bibliothèque ne se lit pas encore. Petit, lu à chaque passage.
pub const MARK_KEY: &str = "decor.libraryMark";
/// Copies d'ici écartées comme doubles alors que la pièce jointe retenue n'est pas encore arrivée
/// (`{ retenue: [copies] }`) : citées tant qu'elle manque, puis oubliées. Propre à cet appareil :
/// jamais publiée, exportée ni lue par l'interface ; absente quand il n'y en a pas.
pub const STANDINS_KEY: &str = "decor.libraryStandins";
/// Images que l'on peut ajouter ici, au plus (`MAX_LIBRARY_IMAGES` de l'interface).
pub const MAX_IMAGES: usize = 5000;
/// Format du registre et du fichier publié dans le coffre.
pub const LIBRARY_FORMAT: u16 = 1;
/// Entrées d'un registre reçu, au plus : au-delà, il est tenu pour abîmé.
pub const MAX_ENTRIES: usize = 100_000;

const MAX_NAME: usize = 60;
const MAX_LABEL: usize = 40;
const MAX_TAGS: usize = 6;

/// Date d'un registre : millisecondes depuis 1970, puis rang dans l'opération.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub struct Stamp {
    pub at: i64,
    #[serde(default)]
    pub seq: u32,
}

/// Champs d'une image, datés ensemble.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Fields {
    pub at: i64,
    #[serde(default)]
    pub seq: u32,
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
    /// Champs qu'une version plus récente aurait ajoutés : gardés et republiés tels quels.
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Fields {
    fn stamp(&self) -> Stamp {
        Stamp {
            at: self.at,
            seq: self.seq,
        }
    }
}

/// Une image du registre.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub key: String,
    /// Dernier ajout, et la pièce jointe qu'il a apportée.
    pub added: Stamp,
    pub id: String,
    pub kind: String,
    pub fields: Fields,
    /// Dernier retrait.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub removed: Option<Stamp>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Entry {
    /// Présente : ajoutée après son dernier retrait (à date égale, le retrait l'emporte).
    pub fn live(&self) -> bool {
        self.removed.is_none_or(|removed| self.added > removed)
    }

    fn max_at(&self) -> i64 {
        self.added
            .at
            .max(self.fields.at)
            .max(self.removed.map_or(i64::MIN, |r| r.at))
    }

    /// Réunit `other` (même clé) : chaque registre au plus récent, puis au plus grand contenu.
    fn merge(&mut self, other: &Entry) {
        let added = |e: &Entry| (e.added, canonical(&serde_json::json!([e.id, e.kind])));
        if added(other) > added(self) {
            self.added = other.added;
            self.id = other.id.clone();
            self.kind = other.kind.clone();
        }
        let fields = |f: &Fields| (f.stamp(), canonical(&serde_json::to_value(f).unwrap_or_default()));
        if fields(&other.fields) > fields(&self.fields) {
            self.fields = other.fields.clone();
        }
        self.removed = self.removed.max(other.removed);
        for (name, value) in &other.extra {
            if self.extra.get(name).is_none_or(|own| canonical(value) > canonical(own)) {
                self.extra.insert(name.clone(), value.clone());
            }
        }
    }
}

/// Le registre entier : ce qu'un appareil publie dans le coffre.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LibraryState {
    pub entries: BTreeMap<String, Entry>,
}

impl Serialize for LibraryState {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> std::result::Result<S::Ok, S::Error> {
        // Les entrées empruntées, pas copiées : 5 000 images, 1,2 Mo de JSON.
        #[derive(Serialize)]
        struct Out<'a> {
            format: u16,
            entries: Vec<&'a Entry>,
        }
        Out {
            format: LIBRARY_FORMAT,
            entries: self.entries.values().collect(),
        }
        .serialize(serializer)
    }
}

/// Ce qui ne se lit pas dans un registre reçu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Écrit par une version plus récente : laissé de côté jusqu'à la mise à jour.
    Newer,
    /// Abîmé : relu au passage suivant.
    Damaged,
}

impl LibraryState {
    /// Lit un registre publié. Une entrée mal formée est écartée (le reste se lit) ; un format plus
    /// récent, ou plus de [`MAX_ENTRIES`] entrées, refuse tout le fichier.
    pub fn read(value: &Value) -> std::result::Result<Self, Refusal> {
        Self::read_owned(value.clone())
    }

    /// Le registre gardé ici, tel que ce code l'a écrit : lu d'un coup, sans passer par une
    /// valeur JSON. Sinon (entrée d'une version plus récente, texte abîmé), relu entrée par entrée
    /// comme un fichier reçu ; `None` s'il ne se lit pas du tout.
    fn read_local(raw: &str) -> Option<Self> {
        #[derive(Deserialize)]
        struct Local {
            format: u16,
            entries: Vec<Entry>,
        }
        if let Ok(local) = serde_json::from_str::<Local>(raw) {
            if local.format <= LIBRARY_FORMAT
                && local.entries.len() <= MAX_ENTRIES
                && local.entries.iter().all(valid_entry)
            {
                let mut state = LibraryState::default();
                for entry in local.entries {
                    match state.entries.get_mut(&entry.key) {
                        Some(own) => own.merge(&entry),
                        None => {
                            state.entries.insert(entry.key.clone(), entry);
                        }
                    }
                }
                return Some(state);
            }
        }
        Self::read_owned(serde_json::from_str(raw).ok()?).ok()
    }

    /// [`Self::read`], sur une valeur que l'on n'a plus à garder (aucune entrée copiée).
    pub fn read_owned(mut value: Value) -> std::result::Result<Self, Refusal> {
        let format = value.get("format").and_then(Value::as_u64).ok_or(Refusal::Damaged)?;
        if format > u64::from(LIBRARY_FORMAT) {
            return Err(Refusal::Newer);
        }
        let Some(Value::Array(entries)) = value.get_mut("entries").map(Value::take) else {
            return Err(Refusal::Damaged);
        };
        if entries.len() > MAX_ENTRIES {
            return Err(Refusal::Damaged);
        }
        let mut state = LibraryState::default();
        for entry in entries {
            let Ok(entry) = serde_json::from_value::<Entry>(entry) else {
                continue;
            };
            if !valid_entry(&entry) {
                continue;
            }
            match state.entries.get_mut(&entry.key) {
                Some(own) => own.merge(&entry),
                None => {
                    state.entries.insert(entry.key.clone(), entry);
                }
            }
        }
        Ok(state)
    }

    /// Réunit une entrée ; vrai si elle a changé quelque chose ici.
    fn absorb_entry(&mut self, entry: &Entry) -> bool {
        match self.entries.get_mut(&entry.key) {
            Some(own) if own == entry => false,
            Some(own) => {
                let before = own.clone();
                own.merge(entry);
                *own != before
            }
            None => {
                self.entries.insert(entry.key.clone(), entry.clone());
                true
            }
        }
    }

    /// Réunit un registre reçu. Rend vrai si quelque chose a changé ici.
    pub fn merge(&mut self, other: &LibraryState) -> bool {
        let mut changed = false;
        for entry in other.entries.values() {
            changed |= self.absorb_entry(entry);
        }
        changed
    }

    /// Date d'une écriture faite ici : après toutes celles que le registre connaît.
    fn clock(&self, now: DateTime<Utc>) -> i64 {
        let known = self.entries.values().map(Entry::max_at).max().unwrap_or(i64::MIN);
        now.timestamp_millis().max(known.saturating_add(1))
    }

    /// Images présentes, dans l'ordre de leur dernier ajout ; une pièce jointe n'y est qu'une fois.
    pub fn view(&self) -> Vec<LibraryImage> {
        let mut live: Vec<&Entry> = self.entries.values().filter(|e| e.live()).collect();
        live.sort_by(|a, b| a.added.cmp(&b.added).then_with(|| a.key.cmp(&b.key)));
        let mut seen = HashSet::new();
        live.into_iter()
            .filter(|e| seen.insert(e.id.as_str()))
            .map(|e| LibraryImage {
                id: e.id.clone(),
                name: e.fields.name.clone(),
                kind: e.kind.clone(),
                collection: e.fields.collection.clone(),
                tags: e.fields.tags.clone(),
                hash: e.key.strip_prefix("h:").map(str::to_owned),
                origin: e.fields.origin.clone(),
            })
            .collect()
    }

    /// Pièces jointes des images présentes.
    fn live_ids(&self) -> HashSet<String> {
        self.entries
            .values()
            .filter(|e| e.live())
            .map(|e| e.id.clone())
            .collect()
    }

    /// Ajoute une image (rang `seq` de l'opération) ; faux si elle est déjà là (même clé, ou même
    /// pièce jointe parmi `live`, les pièces jointes présentes, tenues à jour).
    fn add(&mut self, image: &LibraryImage, at: i64, seq: u32, live: &mut HashSet<String>) -> bool {
        let key = image.key();
        if self.entries.get(&key).is_some_and(Entry::live) || live.contains(&image.id) {
            return false;
        }
        live.insert(image.id.clone());
        let stamp = Stamp { at, seq };
        let fields = Fields {
            at,
            seq,
            name: image.name.clone(),
            collection: image.collection.clone(),
            tags: image.tags.clone(),
            origin: image.origin.clone(),
            extra: Map::new(),
        };
        match self.entries.get_mut(&key) {
            // Retirée : elle revient, avec la pièce jointe de cet ajout.
            Some(entry) => {
                entry.added = stamp;
                entry.id = image.id.clone();
                entry.kind = image.kind.clone();
                entry.fields = Fields {
                    extra: std::mem::take(&mut entry.fields.extra),
                    ..fields
                };
            }
            None => {
                self.entries.insert(
                    key.clone(),
                    Entry {
                        key,
                        added: stamp,
                        id: image.id.clone(),
                        kind: image.kind.clone(),
                        fields,
                        removed: None,
                        extra: Map::new(),
                    },
                );
            }
        }
        true
    }

    /// Applique une opération de l'interface. Rend le nombre d'images ajoutées.
    pub fn apply(&mut self, change: &LibraryChange, now: DateTime<Utc>) -> usize {
        let at = self.clock(now);
        match change {
            LibraryChange::Add { images } => {
                let mut live = self.live_ids();
                let mut added = 0;
                for (seq, image) in images.iter().filter_map(LibraryImage::cleaned).enumerate() {
                    if live.len() >= MAX_IMAGES {
                        break;
                    }
                    if self.add(&image, at, seq as u32, &mut live) {
                        added += 1;
                    }
                }
                added
            }
            LibraryChange::Remove { ids } => {
                let ids: HashSet<&str> = ids.iter().map(String::as_str).collect();
                self.remove_where(at, |e| ids.contains(e.id.as_str()));
                0
            }
            LibraryChange::RemoveCollection { name } => {
                self.remove_where(at, |e| e.fields.collection.as_deref() == Some(name.as_str()));
                0
            }
            LibraryChange::RenameCollection { from, to } => {
                let to = clean_text(to, MAX_NAME);
                if to.is_empty() || to == *from {
                    return 0;
                }
                for entry in self.entries.values_mut().filter(|e| e.live()) {
                    if entry.fields.collection.as_deref() == Some(from.as_str()) {
                        entry.fields.at = at;
                        entry.fields.seq = 0;
                        entry.fields.collection = Some(to.clone());
                    }
                }
                0
            }
        }
    }

    fn remove_where(&mut self, at: i64, wanted: impl Fn(&Entry) -> bool) {
        for entry in self.entries.values_mut() {
            if entry.live() && wanted(entry) {
                entry.removed = Some(Stamp { at, seq: 0 });
            }
        }
    }

    /// Reprend une liste écrite dans le réglage sans passer par le registre : ses images
    /// nouvelles ou changées sont ajoutées ou mises à jour ; aucune n'est retirée.
    fn absorb_view(&mut self, images: &[LibraryImage], now: DateTime<Utc>) -> bool {
        let at = self.clock(now);
        let mut live = self.live_ids();
        let mut changed = false;
        for (seq, image) in images.iter().enumerate() {
            let seq = seq as u32;
            let key = image.key();
            match self.entries.get_mut(&key) {
                Some(entry) if entry.live() => {
                    // Même image, autre pièce jointe (double) : celle du registre est gardée.
                    if entry.id != image.id {
                        continue;
                    }
                    let same = entry.fields.name == image.name
                        && entry.fields.collection == image.collection
                        && entry.fields.tags == image.tags
                        && entry.fields.origin == image.origin;
                    if !same {
                        entry.fields = Fields {
                            at,
                            seq,
                            name: image.name.clone(),
                            collection: image.collection.clone(),
                            tags: image.tags.clone(),
                            origin: image.origin.clone(),
                            extra: std::mem::take(&mut entry.fields.extra),
                        };
                        changed = true;
                    }
                }
                _ => changed |= self.add(image, at, seq, &mut live),
            }
        }
        changed
    }

    /// Registre des images rangées avant cette version : datées de l'origine des temps.
    fn seeded(images: &[LibraryImage]) -> Self {
        let mut state = LibraryState::default();
        let mut live = HashSet::new();
        for (seq, image) in images.iter().enumerate() {
            state.add(image, 0, seq as u32, &mut live);
        }
        state
    }
}

/// Une image telle que l'interface la lit (`LibraryImage` de `features/decor/collections.ts`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryImage {
    pub id: String,
    pub name: String,
    pub kind: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hash: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin: Option<String>,
}

impl LibraryImage {
    fn key(&self) -> String {
        match &self.hash {
            Some(hash) => format!("h:{hash}"),
            None => format!("i:{}", self.id),
        }
    }

    /// L'image bornée comme la lit l'interface (`readLibrary`), ou `None` si elle n'en est pas une.
    pub fn cleaned(&self) -> Option<LibraryImage> {
        if !is_attachment_id(&self.id) || !matches!(self.kind.as_str(), "svg" | "png") {
            return None;
        }
        let collection = Some(clean_text(self.collection.as_deref().unwrap_or(""), MAX_NAME)).filter(|c| !c.is_empty());
        let tags = self
            .tags
            .iter()
            .map(|tag| clean_text(tag, MAX_LABEL))
            .filter(|tag| !tag.is_empty())
            .take(MAX_TAGS)
            .collect();
        Some(LibraryImage {
            id: self.id.clone(),
            name: self.name.clone(),
            kind: self.kind.clone(),
            collection,
            tags,
            hash: self.hash.clone().filter(|h| is_hash(h)),
            origin: self.origin.clone().filter(|o| o == "files"),
        })
    }
}

/// Opération demandée par l'interface (`decor_library_change`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum LibraryChange {
    /// Ajoute des images ; celles déjà là (même empreinte, ou même pièce jointe) sont écartées, et
    /// rien n'est ajouté au-delà de [`MAX_IMAGES`].
    Add { images: Vec<LibraryImage> },
    /// Retire des images (les décorations déjà posées restent).
    Remove { ids: Vec<String> },
    /// Renomme une collection ; vers un nom déjà pris, les deux n'en font plus qu'une.
    RenameCollection { from: String, to: String },
    /// Retire une collection entière.
    RemoveCollection { name: String },
}

/// Ce que rend une opération : la bibliothèque telle qu'elle est maintenant.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryChanged {
    pub images: Vec<LibraryImage>,
    /// Images ajoutées par l'opération.
    pub added: u32,
}

/// Copies écartées tenues ici : pièce jointe retenue → copies d'ici qu'elle remplace.
pub type Standins = BTreeMap<String, Vec<String>>;

/// Repères du registre (réglage [`MARK_KEY`]).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryMark {
    /// Empreinte du réglage `decor.library` tel que le cœur l'a écrit.
    #[serde(default)]
    pub view: String,
    /// Empreinte du registre.
    #[serde(default)]
    pub state: String,
    /// Empreinte du registre que dit le fichier d'ici ([`LibraryMark::file`]), écrit ou relu en
    /// dernier.
    #[serde(default)]
    pub published: String,
    /// Le fichier d'ici tel qu'il a été écrit ou relu en dernier : `<coffre>|<date et taille>`.
    /// Un autre (base restaurée d'une sauvegarde, autre dossier du coffre, fichier recopié), il
    /// est relu et réuni avant tout.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub file: String,
    /// Appareils dont la bibliothèque est dans le coffre mais ne se lit pas encore (non
    /// téléchargée, copie en cours, abîmée) : tant qu'il y en a, rien n'est dit orphelin.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub unread: Vec<String>,
}

/// Texte gardé : sans caractère de contrôle, espaces réduites, borné (`text` de l'interface).
fn clean_text(value: &str, max: usize) -> String {
    let mut out = String::new();
    let mut space = false;
    for c in value.chars() {
        if c.is_control() || c.is_whitespace() {
            space = true;
            continue;
        }
        if space && !out.is_empty() {
            out.push(' ');
        }
        space = false;
        out.push(c);
    }
    out.chars().take(max).collect::<String>().trim_end().to_owned()
}

fn is_hash(text: &str) -> bool {
    (8..=64).contains(&text.len()) && text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Une entrée reçue tient-elle debout ? Sa clé dit sa pièce jointe ou son empreinte.
fn valid_entry(entry: &Entry) -> bool {
    let key_ok = match entry.key.split_once(':') {
        Some(("h", hash)) => is_hash(hash),
        Some(("i", id)) => id == entry.id,
        _ => false,
    };
    key_ok && is_attachment_id(&entry.id) && matches!(entry.kind.as_str(), "svg" | "png")
}

/// JSON aux clés triées : le même contenu donne le même texte sur chaque appareil, quelle que
/// soit la façon dont `serde_json` range ses objets.
fn canonical(value: &Value) -> String {
    fn write(value: &Value, out: &mut String) {
        match value {
            Value::Object(map) => {
                let mut keys: Vec<&String> = map.keys().collect();
                keys.sort();
                out.push('{');
                for (i, key) in keys.into_iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    out.push_str(&Value::String(key.clone()).to_string());
                    out.push(':');
                    write(&map[key], out);
                }
                out.push('}');
            }
            Value::Array(items) => {
                out.push('[');
                for (i, item) in items.iter().enumerate() {
                    if i > 0 {
                        out.push(',');
                    }
                    write(item, out);
                }
                out.push(']');
            }
            other => out.push_str(&other.to_string()),
        }
    }
    let mut out = String::new();
    write(value, &mut out);
    out
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Empreinte d'un registre, celle qui décide s'il faut le republier.
pub fn state_digest(state: &LibraryState) -> String {
    digest(&serde_json::to_string(state).unwrap_or_default())
}

/// Ce qu'une réunion de registres reçus a fait ([`SqliteStore::decor_library_merge`]).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LibraryMerge {
    /// La bibliothèque vue par l'interface a changé : à relire.
    pub changed: bool,
}

/// Le registre chargé, avec ce qu'il faut pour le réécrire.
struct Loaded {
    state: LibraryState,
    mark: LibraryMark,
    /// Le réglage `decor.library` tel qu'il est en base.
    raw_view: Option<String>,
}

impl SqliteStore {
    fn raw_setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .conn
            .query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| r.get(0))
            .optional()?)
    }

    fn put_raw_setting(&self, key: &str, text: &str) -> Result<()> {
        self.conn.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [key, text],
        )?;
        Ok(())
    }

    fn delete_raw_setting(&self, key: &str) -> Result<()> {
        self.conn.execute("DELETE FROM settings WHERE key = ?1", [key])?;
        Ok(())
    }

    /// Copies écartées tenues ici ([`STANDINS_KEY`]) ; `None` s'il n'y en a pas (rien à lire).
    fn standins(&self) -> Result<Option<Standins>> {
        Ok(self
            .raw_setting(STANDINS_KEY)?
            .map(|raw| serde_json::from_str(&raw).unwrap_or_default()))
    }

    fn put_standins(&self, standins: &Standins) -> Result<()> {
        if standins.is_empty() {
            self.delete_raw_setting(STANDINS_KEY)
        } else {
            self.put_raw_setting(STANDINS_KEY, &serde_json::to_string(standins)?)
        }
    }

    /// Tient les copies écartées : `moved` (ancienne pièce jointe, nouvelle) les ajoute ; celles
    /// dont la pièce jointe retenue n'est plus dans la vue (image retirée, autre double retenu)
    /// sont oubliées. Sans copie tenue ni déplacement : une seule lecture, d'une ligne absente.
    fn settle_standins(&self, view: &[LibraryImage], moved: &[(String, String)]) -> Result<()> {
        let stored = self.standins()?;
        if stored.is_none() && moved.is_empty() {
            return Ok(());
        }
        let before = stored.unwrap_or_default();
        let mut standins = before.clone();
        for (old, new) in moved {
            // La copie remplacée, et celles qu'elle tenait elle-même si elle n'était pas arrivée.
            let mut copies = standins.remove(old).unwrap_or_default();
            copies.push(old.clone());
            let slot = standins.entry(new.clone()).or_default();
            for copy in copies {
                if copy != *new && !slot.contains(&copy) {
                    slot.push(copy);
                }
            }
        }
        let shown: HashSet<&str> = view.iter().map(|image| image.id.as_str()).collect();
        standins.retain(|kept, copies| shown.contains(kept.as_str()) && !copies.is_empty());
        if standins != before {
            self.put_standins(&standins)?;
        }
        Ok(())
    }

    /// Oublie les copies écartées dont la pièce jointe retenue est arrivée ici (`arrived`) : elles
    /// redeviennent ce qu'elles sont, des doubles. Sans copie tenue : une seule lecture.
    pub fn decor_library_arrived(&self, arrived: impl Fn(&str) -> bool) -> Result<()> {
        let Some(mut standins) = self.standins()? else {
            return Ok(());
        };
        let before = standins.len();
        standins.retain(|kept, _| !arrived(kept));
        if standins.len() != before || standins.is_empty() {
            self.put_standins(&standins)?;
        }
        Ok(())
    }

    /// Repères du registre ; absents ou illisibles : les valeurs par défaut (tout est relu).
    pub fn decor_library_mark(&self) -> Result<LibraryMark> {
        Ok(self
            .get_setting(MARK_KEY)?
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default())
    }

    fn put_mark(&self, mark: &LibraryMark) -> Result<()> {
        self.set_setting(MARK_KEY, &serde_json::to_value(mark)?)
    }

    /// Images de la vue telles qu'elles sont en base (celles qui n'en sont pas sont passées).
    fn view_images(raw: Option<&str>) -> Vec<LibraryImage> {
        let value: Value = raw.and_then(|raw| serde_json::from_str(raw).ok()).unwrap_or_default();
        value
            .as_array()
            .map(|items| {
                items
                    .iter()
                    .filter_map(|item| serde_json::from_value::<LibraryImage>(item.clone()).ok())
                    .filter_map(|image| image.cleaned())
                    .collect()
            })
            .unwrap_or_default()
    }

    /// Le registre, avec la vue d'abord reprise si elle a été écrite sans lui. Sans registre
    /// (première fois), il naît de la vue, daté de l'origine des temps. `None` : la vue est celle
    /// que le registre a écrite, et `want_state` ne demande pas de le lire.
    fn load_library(&self, now: DateTime<Utc>, want_state: bool) -> Result<Option<(Loaded, bool)>> {
        let mark = self.decor_library_mark()?;
        let raw_view = self.raw_setting(LIBRARY_KEY)?;
        let view_digest = raw_view.as_deref().map(digest).unwrap_or_default();
        let foreign = view_digest != mark.view;
        if !foreign && !want_state {
            return Ok(None);
        }
        let stored = self
            .raw_setting(STATE_KEY)?
            .and_then(|raw| LibraryState::read_local(&raw));
        let mut changed = false;
        let state = match stored {
            Some(mut state) => {
                if foreign {
                    changed |= state.absorb_view(&Self::view_images(raw_view.as_deref()), now);
                }
                state
            }
            None => {
                changed = true;
                LibraryState::seeded(&Self::view_images(raw_view.as_deref()))
            }
        };
        Ok(Some((Loaded { state, mark, raw_view }, changed || foreign)))
    }

    /// Réécrit le registre (s'il a changé), la vue (si elle diffère de ce qui est en base) et les
    /// repères. Rend vrai si la vue a changé.
    fn save_library(
        &self,
        loaded: Loaded,
        state_changed: bool,
        view: &[LibraryImage],
        moved: &[(String, String)],
    ) -> Result<bool> {
        let Loaded {
            state,
            mut mark,
            raw_view,
        } = loaded;
        // Chaque texte est écrit une fois, et son empreinte prise dessus : à 5 000 images, la vue
        // fait 0,9 Mo et le registre 1,2 Mo.
        let text = serde_json::to_string(view)?;
        let view_changed = raw_view.as_deref() != Some(text.as_str());
        if view_changed {
            self.put_raw_setting(LIBRARY_KEY, &text)?;
        }
        let state_text = serde_json::to_string(&state)?;
        let state_print = digest(&state_text);
        if state_changed || state_print != mark.state {
            self.put_raw_setting(STATE_KEY, &state_text)?;
        }
        let new_mark = LibraryMark {
            view: digest(&text),
            state: state_print,
            ..mark.clone()
        };
        if new_mark != mark {
            mark = new_mark;
            self.put_mark(&mark)?;
        }
        self.settle_standins(view, moved)?;
        Ok(view_changed)
    }

    /// Applique une opération de l'interface et rend la bibliothèque telle qu'elle est.
    pub fn decor_library_change(&self, change: &LibraryChange, now: DateTime<Utc>) -> Result<LibraryChanged> {
        self.transaction(|store| {
            let (mut loaded, changed) = store.load_library(now, true)?.expect("registre demandé");
            let before = loaded.state.clone();
            let added = loaded.state.apply(change, now);
            let state_changed = changed || loaded.state != before;
            let images = loaded.state.view();
            store.save_library(loaded, state_changed, &images, &[])?;
            Ok(LibraryChanged {
                images,
                added: added as u32,
            })
        })
    }

    /// Réunit les registres reçus des autres appareils (et reprend une vue écrite sans le
    /// registre). Sans registre reçu ni vue changée, rien n'est lu au-delà des repères et de la
    /// vue, rien n'est écrit.
    pub fn decor_library_merge(&self, received: &[LibraryState], now: DateTime<Utc>) -> Result<LibraryMerge> {
        self.transaction(|store| {
            let Some((mut loaded, mut changed)) = store.load_library(now, !received.is_empty())? else {
                return Ok(LibraryMerge::default());
            };
            // Pièce jointe de chaque image présente avant la réunion : celle qu'un double reçu
            // remplace ici est tenue tant qu'il n'est pas arrivé.
            let before: std::collections::HashMap<String, String> = if received.is_empty() {
                Default::default()
            } else {
                loaded
                    .state
                    .entries
                    .values()
                    .filter(|e| e.live())
                    .map(|e| (e.key.clone(), e.id.clone()))
                    .collect()
            };
            for other in received {
                changed |= loaded.state.merge(other);
            }
            let moved: Vec<(String, String)> = loaded
                .state
                .entries
                .values()
                .filter(|e| e.live())
                .filter_map(|e| {
                    before
                        .get(&e.key)
                        .filter(|old| **old != e.id)
                        .map(|old| (old.clone(), e.id.clone()))
                })
                .collect();
            let view = loaded.state.view();
            Ok(LibraryMerge {
                changed: store.save_library(loaded, changed, &view, &moved)?,
            })
        })
    }

    /// Le registre à publier, et son empreinte. La vue est reprise d'abord si elle a été écrite
    /// sans lui.
    pub fn decor_library_state(&self, now: DateTime<Utc>) -> Result<(LibraryState, String)> {
        self.transaction(|store| {
            let (loaded, changed) = store.load_library(now, true)?.expect("registre demandé");
            let state = loaded.state.clone();
            let view = state.view();
            store.save_library(loaded, changed, &view, &[])?;
            let print = state_digest(&state);
            Ok((state, print))
        })
    }

    /// Note le fichier d'ici (`file` : `<coffre>|<date et taille>`) et l'empreinte du registre
    /// qu'il dit (`print`), après l'avoir écrit ou relu.
    pub fn decor_library_published(&self, print: &str, file: &str) -> Result<()> {
        let mut mark = self.decor_library_mark()?;
        if mark.published != print || mark.file != file {
            mark.published = print.to_owned();
            mark.file = file.to_owned();
            self.put_mark(&mark)?;
        }
        Ok(())
    }

    /// Note les appareils dont la bibliothèque ne se lit pas encore (triés).
    pub fn decor_library_unread(&self, mut devices: Vec<String>) -> Result<()> {
        devices.sort();
        devices.dedup();
        let mut mark = self.decor_library_mark()?;
        if mark.unread != devices {
            mark.unread = devices;
            self.put_mark(&mark)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
