//! Réimport : mettre à jour les pages déjà importées sans rien perdre.
//!
//! Un import donne à chaque page un identifiant stable (le même document, la même page). Un
//! second import ne la réécrit pas, sauf si l'utilisateur le demande ([`Reimport`]) :
//!
//! - page **identique** à la nouvelle conversion : ni réécrite, ni versionnée ;
//! - page **non modifiée dans Inkoi depuis son import** : remplacée (titre et contenu) après une
//!   version « avant un import » (ADR 0018) ; son identifiant, sa place, ses étiquettes, son
//!   apparence et les liens qui pointent vers elle ne changent pas ;
//! - page **modifiée dans Inkoi** : gardée telle quelle et nommée au rapport, que la source ait
//!   changé ou non ; remplacée, version gardée, avec [`Reimport::Replace`] ;
//! - sous-page disparue de la source, pièce jointe que la page ne cite plus : jamais supprimées,
//!   signalées.
//!
//! **Modifiée depuis l'import ?** L'import enregistre l'**empreinte** de ce qu'il écrit (table
//! `page_imports`) : la page est intacte tant que son empreinte actuelle est celle-là.
//! L'empreinte porte sur le titre et le contenu, dans une forme qui efface ce que l'éditeur ajoute
//! de lui-même en enregistrant une page que l'on a seulement ouverte ([`canonical`]). Une page
//! importée avant ce suivi n'a pas d'empreinte : elle n'est tenue pour intacte que si rien ne l'a
//! réécrite depuis sa création (`updated_at` = `created_at`) ; dans le doute, elle est modifiée.
//!
//! Tout se fait par identifiants : aucune lecture de toutes les pages.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::Deserialize;
use serde_json::{Map, Value};

use super::{write_pages_inner, ImportFolder, ImportedPage, Written};
use crate::versions::VersionOrigin;
use crate::{content, CoreError, PageKind, PagePatch, Result, SqliteStore};

/// Migration : ce que l'import a écrit, page par page. Pas de clé étrangère vers `pages` : une
/// page mise à la corbeille en sort mais garde sa ligne, qu'elle retrouve si elle est restaurée.
///
/// - `hash` : empreinte du titre et du contenu importés ; `NULL` pour une page d'avant ce suivi
///   dont on ne sait pas ce que l'import avait écrit ;
/// - `source_parent` : page parente **dans la source** (pas dans Inkoi, où la page a pu être
///   déplacée) : sert à dire qu'une sous-page n'est plus dans la source.
pub(crate) const MIGRATION: &str = r#"
    CREATE TABLE page_imports (
        page_id        TEXT PRIMARY KEY,
        hash           BLOB,
        source_parent  TEXT,
        imported_at    TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE INDEX page_imports_parent ON page_imports(source_parent) WHERE source_parent IS NOT NULL;
"#;

/// Ce qu'un import fait des pages qu'il a déjà importées. Sans lui : rien (elles sont ignorées).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Reimport {
    /// Met à jour les pages non modifiées dans Inkoi ; les autres sont gardées.
    Update,
    /// Remplace aussi les pages modifiées dans Inkoi (leur version d'avant est gardée).
    Replace,
}

/// Empreinte d'une page importée (BLAKE3 de sa forme canonique).
pub type Fingerprint = [u8; 32];

/* ── Forme canonique ─────────────────────────────────────────────────────── */

/// Attributs que l'éditeur ajoute à un nœud ou à une marque avec leur valeur par défaut
/// (`editor_defaults.json`, tenu identique au schéma de l'éditeur par
/// `src/features/editor/editorDefaults.test.ts`).
struct Defaults {
    nodes: Map<String, Value>,
    marks: Map<String, Value>,
}

fn defaults() -> &'static Defaults {
    static DEFAULTS: OnceLock<Defaults> = OnceLock::new();
    DEFAULTS.get_or_init(|| {
        let table: Value = serde_json::from_str(include_str!("editor_defaults.json")).unwrap_or_default();
        let part = |name: &str| table[name].as_object().cloned().unwrap_or_default();
        Defaults {
            nodes: part("nodes"),
            marks: part("marks"),
        }
    })
}

/// Attributs qui ne sont pas du contenu : le titre d'un lien de page (copie du titre de la page
/// visée, que l'éditeur rafraîchit seul), l'état ouvert ou replié d'un bloc dépliant, et ce qu'un
/// aperçu de lien lit sur le site quand il s'affiche (image, icône, nom, type, état du chargement,
/// titre et description du site, notés à part). L'éditeur n'écrit jamais le texte du site dans
/// `title` ni `description` (`withPreview`, `@/lib/linkLayout`) : une page importée de Craft dont
/// les cartes se sont chargées reste « non modifiée » pour un réimport, que le lien ait un titre
/// ou non.
fn is_view_state(kind: &str, attr: &str) -> bool {
    matches!(
        (kind, attr),
        ("pageLink", "title")
            | ("pageMention", "title")
            | ("details", "open")
            | (
                "linkPreview",
                "status" | "image" | "siteName" | "favicon" | "kind" | "siteTitle" | "siteDescription"
            )
    )
}

/// JSON aux clés triées et aux nombres dans leur forme la plus courte (`1`, jamais `1.0`) : deux
/// valeurs égales donnent le même texte.
fn write_canonical(value: &Value, out: &mut String) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push('{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                out.push_str(&Value::String(key.clone()).to_string());
                out.push(':');
                write_canonical(&map[key], out);
            }
            out.push('}');
        }
        Value::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_canonical(item, out);
            }
            out.push(']');
        }
        Value::Number(number) => match number.as_f64() {
            Some(float) if number.is_f64() && float.fract() == 0.0 && float.abs() < 9e15 => {
                out.push_str(&(float as i64).to_string());
            }
            _ => out.push_str(&number.to_string()),
        },
        other => out.push_str(&other.to_string()),
    }
}

fn canonical_text(value: &Value) -> String {
    let mut out = String::new();
    write_canonical(value, &mut out);
    out
}

fn strip_defaults(value: &mut Value, mark: bool) {
    let Value::Object(map) = value else { return };
    let kind = map.get("type").and_then(Value::as_str).map(str::to_owned);
    if let Some(kind) = kind {
        let table = if mark { &defaults().marks } else { &defaults().nodes };
        let known = table.get(&kind);
        let emptied = match map.get_mut("attrs") {
            Some(Value::Object(attrs)) => {
                attrs.retain(|name, attr| {
                    let default = known.and_then(|k| k.get(name.as_str()));
                    !is_view_state(&kind, name) && default.is_none_or(|d| canonical_text(d) != canonical_text(attr))
                });
                attrs.is_empty()
            }
            _ => false,
        };
        if emptied {
            map.remove("attrs");
        }
    }
    if let Some(Value::Array(marks)) = map.get_mut("marks") {
        for item in marks {
            strip_defaults(item, true);
        }
    }
    if let Some(Value::Array(children)) = map.get_mut("content") {
        for child in children {
            strip_defaults(child, false);
        }
    }
}

/// Forme comparable du contenu d'une page importée : celle de [`crate::ydoc::normalize`]
/// (attributs nuls retirés, marques triées, textes voisins réunis), sans les attributs que
/// l'éditeur ajoute avec leur valeur par défaut, sans l'état d'affichage, sans les paragraphes
/// vides de la fin (l'éditeur en garde toujours un pour continuer à écrire).
///
/// L'import écrit `{"type":"taskItem","attrs":{"checked":false}}` ; l'éditeur, dès qu'il
/// enregistre la page (un clic suffit quand elle ne finit pas par un paragraphe), écrit
/// `{"checked":false,"reminder":"none","flagged":false}` et ajoute un paragraphe : la même page.
pub fn canonical(content: &Value) -> Value {
    let mut value = crate::ydoc::normalize(content);
    strip_defaults(&mut value, false);
    if value["type"] == "doc" {
        if let Some(Value::Array(blocks)) = value.get_mut("content") {
            let empty =
                |block: &Value| block["type"] == "paragraph" && block.as_object().is_some_and(|map| map.len() == 1);
            while blocks.last().is_some_and(empty) {
                blocks.pop();
            }
        }
    }
    value
}

/// Empreinte d'une page : son titre et la forme canonique de son contenu.
pub fn fingerprint(title: &str, content: &Value) -> Fingerprint {
    let mut hasher = blake3::Hasher::new();
    hasher.update(title.as_bytes());
    hasher.update(&[0]);
    hasher.update(canonical_text(&canonical(content)).as_bytes());
    *hasher.finalize().as_bytes()
}

/* ── Suivi des pages importées ───────────────────────────────────────────── */

impl SqliteStore {
    /// Empreinte enregistrée à l'import d'une page ; `None` si elle n'en a pas (page créée dans
    /// Inkoi, ou importée avant ce suivi).
    pub fn import_fingerprint(&self, page_id: &str) -> Result<Option<Fingerprint>> {
        let hash: Option<Option<Vec<u8>>> = self
            .conn
            .query_row("SELECT hash FROM page_imports WHERE page_id = ?1", [page_id], |r| {
                r.get(0)
            })
            .optional()?;
        Ok(hash.flatten().and_then(|h| Fingerprint::try_from(h).ok()))
    }

    /// Note ce que l'import vient d'écrire. `hash` absent : l'empreinte déjà connue est gardée
    /// (page laissée telle quelle), seule sa place dans la source est notée.
    pub(crate) fn record_import(
        &self,
        page_id: &str,
        hash: Option<&Fingerprint>,
        source_parent: Option<&str>,
    ) -> Result<()> {
        self.conn.execute(
            "INSERT INTO page_imports (page_id, hash, source_parent, imported_at) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(page_id) DO UPDATE SET
                hash = coalesce(excluded.hash, hash),
                source_parent = excluded.source_parent,
                imported_at = excluded.imported_at",
            params![
                page_id,
                hash.map(|h| h.as_slice()),
                source_parent,
                Utc::now().to_rfc3339()
            ],
        )?;
        Ok(())
    }

    /// Pages encore présentes qu'un import avait rangées sous `parent` dans la source :
    /// identifiant et titre actuel.
    fn imported_children(&self, parent: &str) -> Result<Vec<(String, String)>> {
        let mut stmt = self.conn.prepare_cached(
            "SELECT p.id, p.title FROM page_imports i JOIN pages p ON p.id = i.page_id
             WHERE i.source_parent = ?1 ORDER BY p.position",
        )?;
        let rows = stmt.query_map([parent], |r| Ok((r.get(0)?, r.get(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Retire le suivi des pages supprimées pour de bon (ni dans `pages`, ni à la corbeille).
    pub(crate) fn drop_orphan_imports(&self) -> Result<usize> {
        Ok(self.conn.execute(
            "DELETE FROM page_imports
             WHERE page_id NOT IN (SELECT id FROM pages)
               AND page_id NOT IN (
                   SELECT json_extract(p.value, '$.id')
                   FROM trash, json_each(CASE WHEN json_valid(trash.payload) THEN trash.payload ELSE '{}' END, '$.pages') p
               )",
            [],
        )?)
    }
}

/* ── Décision ────────────────────────────────────────────────────────────── */

/// Ce qu'un réimport fait d'une page déjà présente.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    /// Déjà celle de la nouvelle conversion.
    Unchanged,
    /// Remplacée par la nouvelle conversion, version d'avant gardée.
    Update,
    /// Modifiée dans Inkoi et différente de la nouvelle conversion : gardée, nommée au rapport.
    Keep,
}

/// Pièces jointes citées par un contenu : identifiant et nom. Une image en pièce jointe (ADR
/// 0020) en fait partie ; elle n'a pas de nom de fichier, son texte de remplacement en tient lieu
/// (son identifiant, tiré de son contenu, à défaut).
fn attachments_of(content: &Value) -> Vec<(String, String)> {
    let mut found = Vec::new();
    let mut stack = vec![content];
    while let Some(node) = stack.pop() {
        if node["type"] == "attachment" {
            if let Some(id) = node["attrs"]["id"].as_str() {
                let name = node["attrs"]["name"].as_str().unwrap_or(id);
                found.push((id.to_owned(), name.to_owned()));
            }
        }
        if node["type"] == "image" {
            if let Some(id) = node["attrs"]["attachment"].as_str().filter(|id| !id.is_empty()) {
                let alt = node["attrs"]["alt"].as_str().filter(|alt| !alt.is_empty());
                found.push((id.to_owned(), alt.unwrap_or(id).to_owned()));
            }
        }
        stack.extend(node["content"].as_array().into_iter().flatten());
    }
    found
}

/// Page déjà présente, avec ce que le réimport en fera.
#[derive(Debug)]
struct Existing {
    page: ImportedPage,
    action: Action,
    /// Empreinte de la nouvelle conversion.
    incoming: Fingerprint,
    /// Titre actuel dans Inkoi (rapport).
    title: String,
    /// Pièces jointes que la page cite aujourd'hui et que la nouvelle conversion ne cite plus.
    dropped: Vec<String>,
}

/// Réimport décidé, pas encore écrit : [`Decided::attachments`] dit quels fichiers copier, puis
/// [`Decided::apply`] écrit tout dans une transaction.
#[derive(Debug)]
pub struct Decided {
    create: Vec<ImportedPage>,
    existing: Vec<Existing>,
    /// Dossiers déjà présents : jamais réécrits, leur place dans la source est notée.
    folders: Vec<ImportedPage>,
    /// Sous-pages qu'un import précédent avait écrites et que la source n'a plus : titre de la
    /// page parente, titre de la sous-page.
    gone: Vec<(String, String)>,
}

/// Bilan d'un réimport.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Reimported {
    /// Pages nouvelles (dossier d'accueil compris, s'il a fallu le créer).
    pub written: Written,
    /// Pages créées ou mises à jour : leurs remarques de conversion vont au rapport.
    pub touched: HashSet<String>,
    /// Pages mises à jour : l'interface recharge celles qui sont ouvertes.
    pub updated: Vec<String>,
    pub unchanged: usize,
    /// Titres des pages gardées parce que modifiées dans Inkoi.
    pub kept: Vec<String>,
    /// Sous-pages absentes de la source : titre de la page parente, titre de la sous-page.
    pub gone: Vec<(String, String)>,
    /// Pièces jointes qu'une page mise à jour ne cite plus : titre de la page, nom du fichier.
    pub dropped: Vec<(String, String)>,
}

/// Décision pour une page déjà présente : action, titre actuel, pièces jointes qu'elle ne citera
/// plus.
fn decide_page(store: &SqliteStore, page: &ImportedPage, incoming: &Fingerprint, mode: Reimport) -> Result<Existing> {
    let summary = store.page_summary(&page.id)?;
    let existing = |action, dropped| Existing {
        page: page.clone(),
        action,
        incoming: *incoming,
        title: summary.title.clone(),
        dropped,
    };
    // Entrée du journal (#111), page devenue d'un autre type, contenu illisible ou d'un schéma
    // inconnu, page reçue d'un autre appareil qui attend son journal (#646) : jamais touchée.
    if store.journal_is_sealed_id(&page.id)? || summary.kind != page.kind || store.doc_awaiting(&page.id)? == Some(true)
    {
        return Ok(existing(Action::Keep, Vec::new()));
    }
    let current = match store.get_page(&page.id) {
        Ok(current) => current,
        Err(CoreError::CorruptContent(_) | CoreError::JournalLocked(_)) => {
            return Ok(existing(Action::Keep, Vec::new()))
        }
        Err(e) => return Err(e),
    };
    if !content::is_writable(&current.kind, current.schema) {
        return Ok(existing(Action::Keep, Vec::new()));
    }
    let now = fingerprint(&current.title, &current.content);
    if now == *incoming {
        return Ok(existing(Action::Unchanged, Vec::new()));
    }
    let recorded = store.import_fingerprint(&page.id)?;
    let untouched = match recorded {
        Some(hash) => hash == now,
        // Importée avant ce suivi : intacte seulement si rien ne l'a réécrite depuis sa création.
        None => current.updated_at == current.created_at,
    };
    // Modifiée dans Inkoi : gardée et nommée, même si la source n'a rien de neuf pour elle.
    let action = if untouched || mode == Reimport::Replace {
        Action::Update
    } else {
        Action::Keep
    };
    let mut dropped = Vec::new();
    if action == Action::Update {
        let cited: HashSet<String> = attachments_of(&page.content)
            .into_iter()
            .map(|(_, name)| name)
            .collect();
        dropped = attachments_of(&current.content)
            .into_iter()
            .map(|(_, name)| name)
            .filter(|name| !cited.contains(name))
            .collect();
        dropped.sort();
        dropped.dedup();
    }
    Ok(existing(action, dropped))
}

/// Compare les pages converties à celles de la base (par identifiant) et décide de chacune, sans
/// rien écrire.
pub fn decide(store: &SqliteStore, pages: Vec<ImportedPage>, mode: Reimport) -> Result<Decided> {
    let in_source: HashSet<String> = pages.iter().map(|p| p.id.clone()).collect();
    let parents: HashMap<String, Option<String>> = pages.iter().map(|p| (p.id.clone(), p.parent_id.clone())).collect();
    let mut decided = Decided {
        create: Vec::new(),
        existing: Vec::new(),
        folders: Vec::new(),
        gone: Vec::new(),
    };
    let mut new_pages = Vec::new();
    for page in pages {
        if page.id.is_empty() {
            continue;
        }
        if !store.page_exists(&page.id)? {
            new_pages.push(page);
            continue;
        }
        // Sous-pages d'un import précédent que la source n'a plus.
        let children = store.imported_children(&page.id)?;
        if children.iter().any(|(id, _)| !in_source.contains(id)) {
            let parent = store.page_summary(&page.id)?.title;
            for (id, title) in children {
                if !in_source.contains(&id) {
                    decided.gone.push((parent.clone(), title));
                }
            }
        }
        if page.kind == PageKind::Folder {
            decided.folders.push(page);
            continue;
        }
        let incoming = fingerprint(&page.title, &page.content);
        decided.existing.push(decide_page(store, &page, &incoming, mode)?);
    }
    // Un dossier nouveau n'est créé que s'il reçoit une page nouvelle.
    let mut needed: HashSet<String> = HashSet::new();
    for page in new_pages.iter().filter(|p| p.kind != PageKind::Folder) {
        let mut parent = page.parent_id.clone();
        while let Some(id) = parent.filter(|id| needed.insert(id.clone())) {
            parent = parents.get(&id).cloned().flatten();
        }
    }
    decided.create = new_pages
        .into_iter()
        .filter(|p| p.kind != PageKind::Folder || needed.contains(&p.id))
        .collect();
    Ok(decided)
}

impl Decided {
    /// Pièces jointes des pages qui seront écrites (créées ou mises à jour).
    pub fn attachments(&self) -> HashSet<String> {
        let updated = self
            .existing
            .iter()
            .filter(|e| e.action == Action::Update)
            .map(|e| &e.page);
        self.create
            .iter()
            .chain(updated)
            .flat_map(|page| attachments_of(&page.content))
            .map(|(id, _)| id)
            .collect()
    }

    /// Écrit le réimport. À appeler dans [`SqliteStore::transaction`] : tout, ou rien.
    pub fn apply(self, store: &SqliteStore, folder: ImportFolder<'_>) -> Result<Reimported> {
        let mut out = Reimported {
            touched: self.create.iter().map(|p| p.id.clone()).collect(),
            gone: self.gone,
            ..Reimported::default()
        };
        out.written = write_pages_inner(store, self.create, folder, true)?;
        for folder in self.folders {
            store.record_import(&folder.id, None, folder.parent_id.as_deref())?;
        }
        for existing in self.existing {
            let Existing {
                page,
                action,
                incoming,
                title,
                dropped,
            } = existing;
            let source_parent = page.parent_id.as_deref();
            match action {
                Action::Unchanged => {
                    out.unchanged += 1;
                    // Déjà celle de la source : son empreinte est (ou devient) celle de la source.
                    store.record_import(&page.id, Some(&incoming), source_parent)?;
                }
                Action::Keep => {
                    out.kept.push(title);
                    store.record_import(&page.id, None, source_parent)?;
                }
                Action::Update => {
                    // Jamais de remplacement sans la version d'avant (ADR 0018 §2), même là où
                    // les versions automatiques sont coupées.
                    store.create_version(&page.id, VersionOrigin::BeforeImport, None)?;
                    store.update_page(
                        &page.id,
                        PagePatch {
                            title: Some(page.title.clone()),
                            // L'icône choisie dans Inkoi reste si la source n'en donne pas.
                            icon: page.icon.clone().map(Some),
                            content: Some(page.content.clone()),
                            ..Default::default()
                        },
                    )?;
                    store.record_import(&page.id, Some(&incoming), source_parent)?;
                    out.dropped
                        .extend(dropped.into_iter().map(|name| (page.title.clone(), name)));
                    out.touched.insert(page.id.clone());
                    out.updated.push(page.id);
                }
            }
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn la_forme_de_l_editeur_a_la_meme_empreinte_que_l_import() {
        // Ce que l'import écrit.
        let imported = json!({ "type": "doc", "content": [
            { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Titre" }] },
            { "type": "paragraph", "content": [
                { "type": "text", "text": "Un " },
                { "type": "text", "text": "lien", "marks": [
                    { "type": "link", "attrs": { "href": "https://exemple.fr", "target": null } },
                    { "type": "bold" },
                ] },
            ] },
            { "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": false }, "content": [{ "type": "paragraph" }] },
            ] },
            { "type": "pageLink", "attrs": { "pageId": "p", "title": "Ancien titre" } },
            { "type": "attachment", "attrs": { "id": "a.pdf", "name": "a.pdf", "mime": "application/pdf", "size": 8 } },
        ] });
        // La même page, enregistrée par l'éditeur après un clic : attributs par défaut, marques
        // dans son ordre, titre du lien rafraîchi, paragraphe de fin.
        let saved = json!({ "type": "doc", "content": [
            { "type": "heading", "attrs": { "level": 2, "textAlign": null, "blockId": null },
              "content": [{ "type": "text", "text": "Titre" }] },
            { "type": "paragraph", "attrs": { "textAlign": null }, "content": [
                { "type": "text", "text": "Un " },
                { "type": "text", "text": "lien", "marks": [
                    { "type": "bold" },
                    { "type": "link", "attrs": { "href": "https://exemple.fr", "target": null,
                      "rel": "noopener noreferrer", "class": null } },
                ] },
            ] },
            { "type": "taskList", "content": [
                { "type": "taskItem", "attrs": { "checked": false, "reminder": "none", "flagged": false, "due": null },
                  "content": [{ "type": "paragraph", "attrs": { "textAlign": null } }] },
            ] },
            { "type": "pageLink", "attrs": { "pageId": "p", "title": "Nouveau titre", "display": "link", "columns": 1.0 } },
            { "type": "attachment", "attrs": { "id": "a.pdf", "name": "a.pdf", "mime": "application/pdf", "size": 8,
              "record": false } },
            { "type": "paragraph", "attrs": { "textAlign": null } },
        ] });
        assert_eq!(fingerprint("Page", &imported), fingerprint("Page", &saved));
        assert_eq!(canonical(&imported), canonical(&saved));
    }

    #[test]
    fn apercu_de_lien_charge_reste_la_page_importee() {
        let page = |card: Value| json!({ "type": "doc", "content": [card] });
        let loaded = |mut attrs: Value| {
            // La carte vue une fois : l'aperçu du site chargé, noté à part (titre et description
            // du bloc inchangés).
            for (key, value) in [
                ("status", json!("ready")),
                ("siteTitle", json!("Titre du site")),
                ("siteDescription", json!("Du site")),
                ("image", json!("https://exemple.fr/i.jpg")),
                ("siteName", json!("Exemple")),
                ("favicon", Value::Null),
                ("kind", json!("website")),
                ("layout", Value::Null),
            ] {
                attrs[key] = value;
            }
            page(json!({ "type": "linkPreview", "attrs": attrs }))
        };
        // Ce que l'import Craft écrit : l'adresse et le texte du lien ; sans titre quand ce texte
        // n'est que l'adresse.
        let titled = json!({ "url": "https://exemple.fr", "status": "pending", "title": "Lien de Craft" });
        let bare = json!({ "url": "https://exemple.fr/x", "status": "pending" });
        for imported in [titled.clone(), bare] {
            let before = page(json!({ "type": "linkPreview", "attrs": imported }));
            assert_eq!(
                fingerprint("Page", &before),
                fingerprint("Page", &loaded(imported.clone())),
                "{imported}"
            );
        }
        // Ce que l'utilisateur choisit ou saisit, lui, est une modification.
        for (key, value) in [("layout", "card"), ("title", "Le mien"), ("description", "La mienne")] {
            let mut changed = loaded(titled.clone());
            changed["content"][0]["attrs"][key] = value.into();
            assert_ne!(
                fingerprint("Page", &page(titled.clone())),
                fingerprint("Page", &changed),
                "{key}"
            );
        }
    }

    #[test]
    fn toute_modification_change_l_empreinte() {
        let page = |text: &str, checked: bool, level: u8| {
            json!({ "type": "doc", "content": [
                { "type": "heading", "attrs": { "level": level }, "content": [{ "type": "text", "text": text }] },
                { "type": "taskList", "content": [
                    { "type": "taskItem", "attrs": { "checked": checked }, "content": [{ "type": "paragraph" }] },
                ] },
            ] })
        };
        let base = fingerprint("Page", &page("Texte", false, 1));
        assert_eq!(base, fingerprint("Page", &page("Texte", false, 1)));
        // Titre, texte, case cochée, niveau de titre, marque, bloc ajouté.
        assert_ne!(base, fingerprint("Autre", &page("Texte", false, 1)));
        assert_ne!(base, fingerprint("Page", &page("Texte.", false, 1)));
        assert_ne!(base, fingerprint("Page", &page("Texte", true, 1)));
        assert_ne!(base, fingerprint("Page", &page("Texte", false, 2)));
        let mut marked = page("Texte", false, 1);
        marked["content"][0]["content"][0]["marks"] = json!([{ "type": "bold" }]);
        assert_ne!(base, fingerprint("Page", &marked));
        let mut longer = page("Texte", false, 1);
        longer["content"]
            .as_array_mut()
            .unwrap()
            .push(json!({ "type": "paragraph", "content": [{ "type": "text", "text": "x" }] }));
        assert_ne!(base, fingerprint("Page", &longer));
        // Un attribut inconnu de la table n'est jamais ignoré : dans le doute, modifiée.
        let mut aligned = page("Texte", false, 1);
        aligned["content"][0]["attrs"]["textAlign"] = json!("center");
        assert_ne!(base, fingerprint("Page", &aligned));
    }

    #[test]
    fn le_suivi_d_une_page_supprimee_part_avec_elle() {
        let store = SqliteStore::open_in_memory().unwrap();
        let page = store
            .create_page(crate::NewPage {
                parent_id: None,
                title: "Page".into(),
                icon: None,
                kind: PageKind::Document,
            })
            .unwrap();
        let hash = fingerprint("Page", &Value::Null);
        store.record_import(&page.id, Some(&hash), Some("parent")).unwrap();
        // Gardée sans empreinte nouvelle : celle d'avant reste.
        store.record_import(&page.id, None, None).unwrap();
        assert_eq!(store.import_fingerprint(&page.id).unwrap(), Some(hash));
        // À la corbeille, la ligne reste ; supprimée pour de bon, elle part.
        store.trash_page(&page.id).unwrap();
        assert_eq!(store.import_fingerprint(&page.id).unwrap(), Some(hash));
        store.trash_empty().unwrap();
        assert_eq!(store.import_fingerprint(&page.id).unwrap(), None);
    }
}
