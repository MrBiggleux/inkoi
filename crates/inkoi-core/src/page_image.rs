//! Image déplacée entre le contenu d'une page ordinaire et sa couverture (« Mettre en
//! couverture », « Déplacer dans le contenu », demande du 1er décembre 2026) : le geste des lignes
//! d'une base ([`crate::row_image`]), étendu aux documents.
//!
//! La couverture est un champ de la page (`pages.cover`, objet `{ type, value, y, height, title }`) ;
//! le contenu, un document tenu en Yjs (`doc_states`, [`crate::ydoc`]) dont la page garde le JSON.
//! Le déplacement les change ensemble, dans **une transaction** ([`SqliteStore::move_page_image`]) :
//! l'état Yjs, le JSON de la page et sa couverture sont écrits tous les trois, ou aucun.
//!
//! - **Mêmes règles que pour une ligne** : la couverture enregistrée doit être celle que
//!   l'interface a vue ([`CoreError::RowImageChanged`]), le bloc à retirer doit être là, une image
//!   remise ne va que dans un bloc qui l'accepte, et **aucune image ne disparaît**
//!   ([`CoreError::RowImageLost`]) : [`row_image::move_in_content`] et [`row_image::ensure_kept`]
//!   sont les fonctions du geste des lignes.
//! - **Le contenu part de l'état Yjs**, celui que l'éditeur affiche et que les autres appareils
//!   fusionnent (comme « Alléger les pages », [`crate::lighten`]). Seuls les blocs du geste y
//!   changent ([`ydoc::edit_blocks_update`]) : une saisie faite ailleurs en même temps est gardée à
//!   la fusion. Le JSON écrit dans la page est celui de l'état changé, comparé à celui que le
//!   geste devait donner : s'ils diffèrent, rien n'est écrit. Un document jamais ouvert part de son
//!   amorce, la même sur tous les appareils.
//! - **Image intégrée** (`data:`) : elle sort d'abord en pièce jointe, par la règle d'« Alléger les
//!   pages » ([`row_image::lighten_gesture`]), dans la même opération. Sauf dans une **entrée du
//!   journal**, dont les images restent dans ce qu'elle scelle (ADR 0020 §2) : la `data:` y passe
//!   telle quelle du contenu à la couverture, et inversement.
//! - **Entrée scellée du journal** : elle n'a pas d'état Yjs. Le geste s'applique à son contenu
//!   ouvert, rescellé avec sa couverture ; journal verrouillé, il est refusé.
//! - **Version d'avant** : une version de la page est prise avant chaque geste si les versions
//!   automatiques sont actives, et toujours quand le geste sort une image intégrée en pièce jointe
//!   (une conversion, ADR 0020 §4). Sur un appareil, la transaction garantit que l'image est toujours
//!   à un endroit au moins. Entre deux appareils, la couverture voyage avec la page et le contenu
//!   avec le journal Yjs : une modification concurrente de la page ailleurs peut l'emporter sur la
//!   couverture d'ici, alors que le retrait du bloc, lui, fusionne. La version d'avant et le
//!   fichier, jamais retiré par le geste, restent alors pour retrouver l'image.

use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::content;
use crate::error::{CoreError, Result};
use crate::model::{PageKind, PagePatch};
use crate::row_image::{self, ContentEdit, PlacedImage, PutImage};
use crate::store::SqliteStore;
use crate::versions::VersionOrigin;
use crate::ydoc;

/// Le déplacement voulu, décrit par son résultat (comme [`row_image::RowImageMove`]).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageImageMove {
    /// Couvertures acceptées avant le geste, telles qu'enregistrées (`null` : aucune) : une autre,
    /// posée entre-temps, refuse le geste au lieu d'être écrasée.
    pub expect: Vec<Value>,
    /// Bloc image qui quitte le contenu.
    #[serde(default)]
    pub take: Option<PlacedImage>,
    /// Bloc image qui entre dans le contenu, s'il n'y est pas déjà.
    #[serde(default)]
    pub put: Option<PutImage>,
    /// Couverture après le geste ; absente ou `null` : la page n'en a plus.
    #[serde(default)]
    pub cover: Option<Value>,
}

/// Ce que le geste a écrit : la couverture de la page, et la référence du bloc image **réellement
/// entré** dans son contenu (`None` : aucun, même si le geste en demandait un, quand le contenu a
/// déjà un bloc de la même image qui porte tout ce qu'il porterait). Une image intégrée y porte
/// l'identifiant de sa pièce jointe.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageImageMoved {
    pub cover: Option<Value>,
    pub put: Option<String>,
    /// Blocs du contenu écrit identiques à celui que remettrait « Annuler » : l'image de la
    /// couverture écrite, avec ce qu'elle garde ([`row_image::undo_twins`]). L'annulation le
    /// renvoie tel quel dans [`PutImage::twins`] ; zéro sans image en couverture.
    pub twins: usize,
}

/// Image d'une couverture de page ; `None` sans image (dégradé, couleur, rien).
pub fn cover_image(cover: Option<&Value>) -> Option<String> {
    row_image::cover_ref(&json!({ "cover": cover.filter(|c| c.is_object()) }))
}

/// Références d'une page : sa couverture, puis les blocs image de son contenu.
fn refs(cover: Option<&Value>, doc: &Value) -> Vec<String> {
    let mut all: Vec<String> = cover_image(cover).into_iter().collect();
    row_image::content_refs(doc, &mut all);
    all
}

/// Ce que le geste donne, avant toute écriture.
#[derive(Debug, Clone, PartialEq)]
pub struct Applied {
    /// Couverture d'après ; `None` : la page n'en a plus.
    pub cover: Option<Value>,
    /// Changements faits au contenu, à reporter dans l'état Yjs.
    pub edits: Vec<ContentEdit>,
    /// Référence du bloc image réellement entré dans le contenu (`None` : aucun).
    pub put: Option<String>,
    /// Blocs du contenu d'après identiques à celui que remettrait « Annuler » ([`PageImageMoved::twins`]).
    pub twins: usize,
}

/// Applique le geste à la couverture d'une page et au contenu de son document (`doc`, modifié en
/// place), sans rien écrire. Refuse si la couverture n'est pas celle attendue, si le bloc à
/// retirer n'est plus là, ou si une image disparaissait. `aliases` : les images intégrées sorties
/// en pièces jointes pour ce geste ([`row_image::lighten_gesture`]).
///
/// Le moteur de démonstration en a une copie (`demoRowImage.ts`, `applyPageImageMove`), tenue
/// d'accord par une suite de cas partagée (`tests/fixtures/page_image_cases.json`).
pub fn apply(
    cover: Option<&Value>,
    doc: &mut Value,
    mv: &PageImageMove,
    aliases: &[(String, String)],
    subject: &str,
) -> std::result::Result<Applied, CoreError> {
    let changed = || CoreError::RowImageChanged(subject.to_owned());
    let cover = cover.filter(|c| !c.is_null());
    if !mv.expect.iter().any(|e| Some(e).filter(|e| !e.is_null()) == cover) {
        return Err(changed());
    }
    let before = refs(cover, doc);
    let moved = row_image::move_in_content(doc, mv.take.as_ref(), mv.put.as_ref(), &changed)?;
    // Le cœur vérifie la forme de ce qu'il écrit, comme pour toute écriture d'un document.
    content::validate(&PageKind::Document, doc).map_err(|e| CoreError::InvalidContent {
        page: subject.to_owned(),
        reason: e.0,
    })?;
    let after = mv.cover.clone().filter(Value::is_object);
    row_image::ensure_kept(&before, &refs(after.as_ref(), doc), aliases, subject)?;
    let keep = after.as_ref().and_then(|cover| cover.get("image"));
    let twins = row_image::undo_twins(Some(doc), cover_image(after.as_ref()).as_deref(), keep);
    Ok(Applied {
        cover: after,
        edits: moved.edits,
        put: moved.put,
        twins,
    })
}

impl SqliteStore {
    /// Déplace une image entre le contenu d'un document et la couverture de sa page, en une
    /// transaction (voir le module). Refusé, sans rien écrire, si la page n'est pas un document
    /// modifiable ici, si sa couverture n'est plus celle attendue, si l'image à retirer n'est plus
    /// là, ou si une image disparaissait.
    ///
    /// Une image intégrée que le geste écrirait sort d'abord en pièce jointe, dans
    /// `attachments_dir` : le fichier est retiré si la transaction n'aboutit pas.
    pub fn move_page_image(&self, id: &str, mv: &PageImageMove, attachments_dir: &Path) -> Result<PageImageMoved> {
        let mut created = Vec::new();
        let written = self.transaction(|s| {
            // La seule vérification de la cible : dans la transaction, avant d'écrire un fichier.
            s.ensure_page_image_target(id)?;
            let mut mv = mv.clone();
            let mut aliases = Vec::new();
            // Les images d'une entrée du journal restent dans ce qu'elle scelle (ADR 0020 §2) : une
            // image intégrée y passe telle quelle en couverture, à condition que le bandeau sache
            // l'afficher. Règle du cœur (ADR 0006) ; l'interface éteint l'entrée de la même façon.
            if s.is_journal_entry(id)? {
                if cover_image(mv.cover.as_ref()).is_some_and(|image| !row_image::shows_as_cover(&image)) {
                    return Err(CoreError::CoverNotShown(id.to_owned()));
                }
            } else {
                let mut image = cover_image(mv.cover.as_ref());
                aliases = row_image::lighten_gesture(&mut image, &mut mv.put, attachments_dir, id, &mut created)?;
                if let (Some(image), Some(cover)) = (image, mv.cover.as_mut().and_then(Value::as_object_mut)) {
                    if cover.get("type").and_then(Value::as_str) == Some("image") {
                        cover.insert("value".into(), Value::String(image));
                    }
                }
            }
            s.write_page_image(id, &mv, &aliases)
        });
        if written.is_err() {
            crate::lighten::remove_created(&created);
        }
        written
    }

    /// La page peut-elle recevoir le geste : un document, d'un schéma connu, dont l'état n'est
    /// pas attendu d'un autre appareil.
    fn ensure_page_image_target(&self, id: &str) -> Result<()> {
        let (kind, schema) = self.kind_and_schema(id)?;
        if kind != PageKind::Document || !content::is_writable(&kind, schema) || self.doc_awaiting(id)? == Some(true) {
            return Err(CoreError::ReadOnlyContent(id.to_owned()));
        }
        Ok(())
    }

    /// L'écriture de [`move_page_image`](Self::move_page_image), dans sa transaction, images
    /// intégrées déjà sorties (`aliases`).
    fn write_page_image(&self, id: &str, mv: &PageImageMove, aliases: &[(String, String)]) -> Result<PageImageMoved> {
        let changed = || CoreError::RowImageChanged(id.to_owned());
        // Entrée scellée du journal : son contenu et sa couverture ne se lisent qu'ouverts.
        let sealed = self.journal_is_sealed_id(id)?;
        let page = if sealed { Some(self.get_page(id)?) } else { None };
        let cover: Option<Value> = match &page {
            Some(page) => page.cover.clone(),
            None => {
                let raw: Option<String> = self
                    .conn
                    .query_row("SELECT cover FROM pages WHERE id = ?1", [id], |r| r.get(0))?;
                // Une couverture illisible n'est pas celle que l'interface a vue : le geste ne
                // l'écrase pas.
                raw.map(|c| serde_json::from_str(&c))
                    .transpose()
                    .map_err(|_| changed())?
            }
        };
        let cover = cover.filter(|c| !c.is_null());
        // Le contenu : celui de l'état Yjs (amorcé pour un document jamais ouvert), ou le contenu
        // ouvert d'une entrée scellée, qui n'a pas d'état.
        let state: Option<(Vec<u8>, bool)> = match &page {
            Some(_) => None,
            None => Some(match self.read_doc_state(id)? {
                Some(state) => (state.state, true),
                None => (ydoc::seed_state(id, &self.get_page(id)?.content)?, false),
            }),
        };
        let mut doc = match (&page, &state) {
            (Some(page), _) => page.content.clone(),
            (None, Some((state, _))) => ydoc::to_json(state)?,
            (None, None) => unreachable!("un document en clair a un état, gardé ou amorcé"),
        };
        // Une image intégrée de la page enregistrée sort en pièce jointe : c'est une conversion. Un
        // geste rejoué, dont la page a déjà la pièce jointe, n'en est pas une.
        let stored = refs(cover.as_ref(), &doc);
        let converts = aliases.iter().any(|(from, _)| stored.contains(from));
        let applied = apply(cover.as_ref(), &mut doc, mv, aliases, id)?;

        // Version d'avant le geste (voir le module). Une conversion en laisse toujours une,
        // versions automatiques actives ou non (ADR 0020 §4), comme « Alléger les pages ».
        if converts {
            self.create_version(id, VersionOrigin::BeforeConvert, None)?;
        } else if self.auto_versions_on() {
            self.create_version(id, VersionOrigin::Auto, None)?;
        }
        let content = match state {
            // Rien ne change dans le contenu (geste rejoué, bloc qui y est déjà avec tout ce qu'il
            // porte) : seule la couverture est écrite.
            _ if applied.edits.is_empty() => None,
            None => Some(doc),
            Some((state, held)) => {
                let client = ydoc::random_client();
                let (state, written) = ydoc::edit_blocks_update(&state, client, &applied.edits)?;
                // Le JSON de l'état changé est celui que le geste devait donner, ou rien n'est écrit.
                if ydoc::normalize(&written) != ydoc::normalize(&doc) {
                    return Err(CoreError::InvalidContent {
                        page: id.to_owned(),
                        reason: "le contenu du document ne suit pas son état Yjs".into(),
                    });
                }
                // Écriture de cet appareil : son client Yjs est retenu comme les autres (#592).
                self.note_doc_clients(&[client])?;
                if held {
                    self.write_doc_state(id, &state)?;
                } else {
                    self.insert_doc_state(id, &state)?;
                }
                Some(written)
            }
        };
        self.update_page_from_doc(
            id,
            PagePatch {
                content,
                cover: Some(applied.cover.clone()),
                ..PagePatch::default()
            },
        )?;
        Ok(PageImageMoved {
            cover: applied.cover,
            put: applied.put,
            twins: applied.twins,
        })
    }
}

#[cfg(test)]
mod tests;
