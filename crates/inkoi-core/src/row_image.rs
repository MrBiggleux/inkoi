//! Image déplacée entre le contenu d'une ligne de base et sa couverture (« Mettre en couverture »,
//! « Déplacer dans le contenu », demande du 30 novembre 2026).
//!
//! La couverture est un champ du JSON de la ligne (`cover`, `coverLook`, ADR 0021 §2) ; le contenu,
//! un document ProseMirror rangé dans la même ligne de `db_rows` (#163). Le déplacement les change
//! ensemble, dans une transaction ([`SqliteStore::move_row_image`](crate::store::SqliteStore)), et
//! tient une règle : **une image ne disparaît jamais**. Toute référence d'image présente avant
//! (couverture, blocs image du contenu) l'est encore après, sinon rien n'est écrit
//! ([`CoreError::RowImageLost`]). Seule la référence bouge : aucun fichier n'est retiré, et aucun
//! n'est créé, sauf pour une image intégrée (`data:`), que le geste sort d'abord en pièce jointe
//! ([`lighten_gesture`], la règle d'« Alléger les pages »).
//!
//! Les mêmes règles valent pour une page ordinaire ([`crate::page_image`]), dont le contenu est un
//! document tenu en Yjs : [`move_in_content`] et [`ensure_kept`] sont communs aux deux.
//!
//! L'interface décrit le résultat voulu ([`RowImageMove`]) ; le cœur l'applique sur ce qui est
//! enregistré, au moment de l'écrire. Le geste est **idempotent** : le rejouer sur son propre
//! résultat ne change rien, et le rejouer après qu'une fiche ouverte a remis l'ancien contenu le
//! refait. Une couverture qui n'est plus celle que l'interface a vue est refusée
//! ([`CoreError::RowImageChanged`]) : un autre appareil ou une autre vue l'a changée entre-temps.

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use crate::error::CoreError;
use crate::model::is_attachment_id;

/// Un bloc image du contenu, désigné par sa référence (pièce jointe ou adresse) et sa place
/// probable : chemin d'indices depuis la racine du document. Le texte a pu bouger depuis que
/// l'interface l'a désigné : sa place n'est qu'une indication, la référence fait foi.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlacedImage {
    pub value: String,
    #[serde(default)]
    pub path: Vec<usize>,
    /// Le bloc peut manquer (reprise du geste : déjà retiré). Sinon, son absence refuse le geste.
    #[serde(default)]
    pub optional: bool,
}

/// Bloc image à mettre dans le contenu, et sa place : celle du bloc retiré s'il y en a un, sinon
/// `path` s'il désigne une place entre deux blocs, sinon la tête du document.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PutImage {
    pub node: Value,
    #[serde(default)]
    pub path: Vec<usize>,
    /// Blocs de la même image qui portent déjà tout ce que porte celui-ci et que le contenu avait
    /// **juste après le geste qu'une annulation défait** (la même photo insérée deux fois). Le bloc
    /// n'entre que si le contenu n'en a pas davantage ([`covering`]) : une annulation le remet même
    /// à côté de son double, une seconde annulation ou une reprise qui le trouve déjà remis ne le
    /// remet pas, et une reprise sur le contenu d'avant l'annulation (`over`) le remet. Absent :
    /// zéro, le bloc n'entre que si aucun bloc ne porte déjà tout (un geste ordinaire, rejouable).
    /// Le cœur le compte lui-même avec le geste ([`undo_twins`], `RowImageMoved::twins`,
    /// `PageImageMoved::twins`) : l'interface le renvoie sans le recalculer (ADR 0006).
    #[serde(default)]
    pub twins: usize,
}

/// Le déplacement voulu, décrit par son résultat.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowImageMove {
    /// Couvertures acceptées avant le geste, image **et** allure (cadrage, hauteur, dégradé) :
    /// une autre, posée entre-temps par une autre vue ou un autre appareil, refuse le geste au lieu
    /// d'être écrasée. Celle d'après y figure pour une reprise.
    pub expect: Vec<CoverState>,
    /// Bloc image qui quitte le contenu.
    #[serde(default)]
    pub take: Option<PlacedImage>,
    /// Bloc image qui entre dans le contenu, s'il n'y est pas déjà.
    #[serde(default)]
    pub put: Option<PutImage>,
    /// Couverture après le geste : l'image (`cover`) et son allure (`coverLook`) ; absentes, la
    /// ligne n'en porte pas la clé.
    #[serde(default)]
    pub cover: Option<String>,
    #[serde(default)]
    pub cover_look: Option<Value>,
    /// Contenu sur lequel appliquer le geste, à la place de celui enregistré : celui qu'une fiche
    /// ouverte enregistrait pendant le geste (retenu par le gel des éditeurs). Il est écrit changé,
    /// en une seule écriture : l'ancien contenu n'est jamais enregistré seul.
    #[serde(default)]
    pub over: Option<Over>,
}

/// Couverture d'une ligne telle qu'enregistrée : ses deux champs (`null` : absent).
#[derive(Debug, Clone, Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoverState {
    #[serde(default)]
    pub cover: Value,
    #[serde(default)]
    pub cover_look: Value,
}

impl CoverState {
    /// La couverture d'une ligne enregistrée.
    pub fn of(row: &Value) -> Self {
        let field = |key: &str| row.get(key).cloned().unwrap_or(Value::Null);
        Self {
            cover: field("cover"),
            cover_look: field("coverLook"),
        }
    }
}

/// Contenu donné par l'interface ; `null` : la fiche était vide.
#[derive(Debug, Clone, Deserialize)]
pub struct Over {
    pub content: Value,
}

/// Ce que le geste a écrit : la ligne (sans son contenu), son contenu et l'aperçu de sa carte.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RowImageMoved {
    pub row: Value,
    pub content: Option<Value>,
    pub preview: Option<Value>,
    /// Référence du bloc image entré dans le contenu, telle qu'écrite : une image intégrée y
    /// porte l'identifiant de sa pièce jointe ([`lighten_gesture`]).
    pub put: Option<String>,
    /// Blocs du contenu écrit identiques à celui que remettrait « Annuler » ([`undo_twins`]) :
    /// l'annulation le renvoie tel quel dans [`PutImage::twins`].
    pub twins: usize,
}

/// Référence d'un bloc image : sa pièce jointe si elle en a la forme, sinon son adresse (`https:`,
/// `http:`, `data:`). Même ordre que l'affichage (`imageSource.ts`).
pub fn image_ref(node: &Value) -> Option<String> {
    if node.get("type").and_then(Value::as_str) != Some("image") {
        return None;
    }
    let attrs = node.get("attrs")?;
    let text = |key: &str| attrs.get(key).and_then(Value::as_str).filter(|v| !v.is_empty());
    if let Some(id) = text("attachment").filter(|id| is_attachment_id(id)) {
        return Some(id.to_owned());
    }
    text("src").map(str::to_owned)
}

/// Image de couverture d'une ligne : la chaîne `cover`, ou une couverture de page rangée là
/// (`{ type: "image", value }`, lue par `rowCover`). `None` sans image (dégradé, couleur, rien).
pub fn cover_ref(row: &Value) -> Option<String> {
    match row.get("cover")? {
        Value::String(value) if !value.is_empty() => Some(value.clone()),
        Value::Object(cover) if cover.get("type").and_then(Value::as_str) == Some("image") => cover
            .get("value")
            .and_then(Value::as_str)
            .filter(|v| !v.is_empty())
            .map(str::to_owned),
        _ => None,
    }
}

/// Toutes les références d'image d'un contenu, dans l'ordre du document.
pub(crate) fn content_refs(node: &Value, out: &mut Vec<String>) {
    if let Some(value) = image_ref(node) {
        out.push(value);
    }
    for child in node.get("content").and_then(Value::as_array).into_iter().flatten() {
        content_refs(child, out);
    }
}

/// Références d'une ligne et de son contenu.
pub(crate) fn refs(row: &Value, content: Option<&Value>) -> Vec<String> {
    let mut all: Vec<String> = cover_ref(row).into_iter().collect();
    if let Some(content) = content {
        content_refs(content, &mut all);
    }
    all
}

/// Bloc au bout d'un chemin.
fn at<'a>(root: &'a Value, path: &[usize]) -> Option<&'a Value> {
    path.iter()
        .try_fold(root, |node, &i| node.get("content")?.as_array()?.get(i))
}

/// Enfants du bloc au bout d'un chemin, à modifier.
fn children_mut<'a>(root: &'a mut Value, path: &[usize]) -> Option<&'a mut Vec<Value>> {
    let mut node = root;
    for &i in path {
        node = node.get_mut("content")?.as_array_mut()?.get_mut(i)?;
    }
    node.get_mut("content")?.as_array_mut()
}

/// Chemin du bloc image de cette référence : à `hint` s'il y est, sinon le plus proche de `hint`
/// dans l'ordre du document (le premier à égalité).
fn find(root: &Value, value: &str, hint: &[usize]) -> Option<Vec<usize>> {
    if !hint.is_empty() && at(root, hint).and_then(image_ref).as_deref() == Some(value) {
        return Some(hint.to_vec());
    }
    fn walk(node: &Value, path: &mut Vec<usize>, value: &str, found: &mut Vec<Vec<usize>>) {
        for (i, child) in node
            .get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .enumerate()
        {
            path.push(i);
            if image_ref(child).as_deref() == Some(value) {
                found.push(path.clone());
            } else {
                walk(child, path, value, found);
            }
            path.pop();
        }
    }
    let mut found = Vec::new();
    walk(root, &mut Vec::new(), value, &mut found);
    // Le plus proche de l'indication : le plus long préfixe commun, puis l'écart au dernier niveau.
    found.into_iter().min_by_key(|path| {
        let common = path.iter().zip(hint).take_while(|(a, b)| a == b).count();
        let gap = match (path.get(common), hint.get(common)) {
            (Some(a), Some(b)) => a.abs_diff(*b),
            _ => 0,
        };
        (usize::MAX - common, gap)
    })
}

/// Blocs du schéma des documents où une image peut entrer, et la première place qu'elle peut y
/// prendre : un élément de liste commence toujours par un paragraphe. Tirée du schéma de l'éditeur
/// et tenue d'accord avec lui par la suite partagée (`row_image_cases.json`, `image_parents`) : un
/// essai de l'interface la compare au schéma, un essai du cœur à cette liste.
pub const IMAGE_PARENTS: &[(&str, usize)] = &[
    ("doc", 0),
    ("blockquote", 0),
    ("listItem", 1),
    ("taskItem", 1),
    ("bulletEntry", 1),
    ("detailsContent", 0),
    ("callout", 0),
    ("column", 0),
    ("tableCell", 0),
    ("tableHeader", 0),
];

/// Une image peut-elle entrer dans ce bloc, à cette place ? Un tableau, une rangée, un bloc de
/// colonnes ou une liste n'en acceptent pas : l'éditeur la jetterait à la relecture.
fn accepts_image(holder: &Value, index: usize) -> bool {
    let len = holder.get("content").and_then(Value::as_array).map_or(0, Vec::len);
    let kind = holder.get("type").and_then(Value::as_str);
    IMAGE_PARENTS
        .iter()
        .any(|(name, first)| kind == Some(name) && index >= *first && index <= len)
}

/// Paragraphe vide, ce que garde un conteneur dont on retire le dernier bloc.
fn empty_paragraph() -> Value {
    json!({ "type": "paragraph" })
}

/// Document sans contenu : rien, ou un seul paragraphe vide. La ligne n'a alors pas de contenu.
fn is_empty(doc: &Value) -> bool {
    let blocks = doc.get("content").and_then(Value::as_array);
    match blocks.map(Vec::as_slice) {
        None | Some([]) => true,
        Some([only]) => {
            only.get("type").and_then(Value::as_str) == Some("paragraph")
                && only.get("content").and_then(Value::as_array).is_none_or(Vec::is_empty)
        }
        _ => false,
    }
}

/// Un changement fait au contenu par le geste : dans le bloc au bout de `parent`, `remove` blocs
/// retirés à `index`, puis `insert` posés à cette place. Le contenu d'un document tenu en Yjs
/// reçoit les mêmes changements, bloc par bloc ([`crate::ydoc::edit_blocks_update`]) : rien
/// d'autre n'y est retiré ni réinséré.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ContentEdit {
    pub parent: Vec<usize>,
    pub index: usize,
    pub remove: usize,
    pub insert: Vec<Value>,
}

/// Ce que le geste a fait dans le contenu.
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct ContentMoved {
    /// Les changements faits, dans l'ordre.
    pub edits: Vec<ContentEdit>,
    /// Référence du bloc image **réellement entré** dans le contenu ; `None` si aucun ne l'est :
    /// rien à mettre, ou un bloc de la même image qui porte déjà tout ce que porte celui-ci (geste
    /// rejoué ; image à la fois en couverture et dans le contenu). Le cœur ne dit que ce qu'il a
    /// fait : « Annuler » ne retire du contenu que ce que le geste y a mis, jamais un bloc qui y
    /// était déjà.
    pub put: Option<String>,
}

/// Le geste dans le contenu seul : le bloc `take` le quitte, le bloc `put` y entre s'il n'y est pas
/// déjà (à la place de `take`, sinon à la sienne si elle accepte une image, sinon en tête). Un
/// conteneur qui n'aurait plus rien garde un paragraphe vide. Rend les changements faits, dans
/// l'ordre, et le bloc entré. `changed` : l'erreur d'un geste qui ne correspond plus au contenu.
pub(crate) fn move_in_content(
    doc: &mut Value,
    take: Option<&PlacedImage>,
    put: Option<&PutImage>,
    changed: &dyn Fn() -> CoreError,
) -> Result<ContentMoved, CoreError> {
    let mut edits = Vec::new();
    if doc.get("content").and_then(Value::as_array).is_none() {
        doc["content"] = json!([]);
    }
    // Déjà dans le contenu (reprise, double appel) : rien à mettre. Une référence n'est pas une
    // identité : seuls comptent les blocs de la même image qui portent déjà tout ce que porte
    // celui-ci (légende, texte de remplacement, repère…). Le bloc entre s'il n'y en a pas plus que
    // ceux qu'il doit trouver à côté de lui (`twins`, zéro sauf pour une annulation).
    let put = put.filter(|put| image_ref(&put.node).is_some() && covering(doc, &put.node) <= put.twins);
    let mut placed = false;
    if let Some(take) = take {
        match find(doc, &take.value, &take.path) {
            Some(path) => {
                let (index, parent) = path.split_last().map(|(i, p)| (*i, p)).ok_or_else(changed)?;
                let siblings = children_mut(doc, parent).ok_or_else(changed)?;
                let insert = if let Some(put) = put {
                    // L'image qui entre prend la place de celle qui sort (échange).
                    placed = true;
                    vec![put.node.clone()]
                } else if siblings.len() == 1 && !parent.is_empty() {
                    vec![empty_paragraph()]
                } else {
                    Vec::new()
                };
                siblings.splice(index..=index, insert.iter().cloned());
                edits.push(ContentEdit {
                    parent: parent.to_vec(),
                    index,
                    remove: 1,
                    insert,
                });
            }
            None if take.optional => {}
            None => return Err(changed()),
        }
    }
    if let (Some(put), false) = (put, placed) {
        // La place demandée si le bloc y accepte une image, sinon la tête du document.
        let target = put
            .path
            .split_last()
            .filter(|(index, parent)| at(doc, parent).is_some_and(|holder| accepts_image(holder, **index)))
            .map(|(index, parent)| (parent.to_vec(), *index));
        let (parent, index) = target.unwrap_or((Vec::new(), 0));
        let siblings = children_mut(doc, &parent).ok_or_else(changed)?;
        // Un paragraphe vide à cette place (laissé par un retrait) cède la sienne.
        let remove = usize::from(siblings.len() == 1 && siblings.get(index).is_some_and(is_empty_paragraph));
        siblings.splice(index..index + remove, [put.node.clone()]);
        edits.push(ContentEdit {
            parent,
            index,
            remove,
            insert: vec![put.node.clone()],
        });
    }
    let root = doc
        .get_mut("content")
        .and_then(Value::as_array_mut)
        .ok_or_else(changed)?;
    if root.is_empty() {
        root.push(empty_paragraph());
        edits.push(ContentEdit {
            parent: Vec::new(),
            index: 0,
            remove: 0,
            insert: vec![empty_paragraph()],
        });
    }
    Ok(ContentMoved {
        edits,
        put: put.and_then(|put| image_ref(&put.node)),
    })
}

/// La règle du geste : toute image d'avant est encore là, en couverture ou dans le contenu.
/// `aliases` : une image intégrée que le geste a sortie en pièce jointe ([`lighten_gesture`])
/// est la même image sous son nouveau nom.
pub(crate) fn ensure_kept(
    before: &[String],
    after: &[String],
    aliases: &[(String, String)],
    subject: &str,
) -> Result<(), CoreError> {
    let kept = |r: &String| after.contains(r) || aliases.iter().any(|(old, new)| old == r && after.contains(new));
    if before.iter().all(kept) {
        Ok(())
    } else {
        Err(CoreError::RowImageLost(subject.to_owned()))
    }
}

/// Applique le geste à une ligne et à son contenu, sans rien écrire. Refuse si la couverture
/// n'est pas celle attendue, si le bloc à retirer n'est plus là, ou si une image disparaissait.
pub fn apply(row: &mut Value, content: &mut Option<Value>, mv: &RowImageMove, subject: &str) -> Result<(), CoreError> {
    apply_with(row, content, mv, &[], subject).map(|_| ())
}

/// Ce que le geste a fait, pour sa réponse ([`RowImageMoved`]).
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct Applied {
    /// Référence du bloc image réellement entré dans le contenu ([`ContentMoved::put`]).
    pub put: Option<String>,
    /// Blocs du contenu écrit identiques à celui que remettrait « Annuler » ([`undo_twins`]).
    pub twins: usize,
}

/// [`apply`], où `aliases` nomme les images intégrées sorties en pièces jointes pour ce geste.
pub(crate) fn apply_with(
    row: &mut Value,
    content: &mut Option<Value>,
    mv: &RowImageMove,
    aliases: &[(String, String)],
    subject: &str,
) -> Result<Applied, CoreError> {
    let changed = || CoreError::RowImageChanged(subject.to_owned());
    if !mv.expect.contains(&CoverState::of(row)) {
        return Err(changed());
    }
    // Le contenu d'une fiche retenu pendant le geste, s'il est donné, à la place de l'enregistré.
    if let Some(over) = &mv.over {
        *content = Some(over.content.clone()).filter(|c| !c.is_null());
    }
    let before = refs(row, content.as_ref());

    let mut doc = content
        .take()
        .unwrap_or_else(|| json!({ "type": "doc", "content": [empty_paragraph()] }));
    let moved = move_in_content(&mut doc, mv.take.as_ref(), mv.put.as_ref(), &changed)?;
    // Le cœur vérifie la forme de ce qu'il écrit, comme pour une fiche (`set_row_content`).
    crate::content::validate(&crate::model::PageKind::Document, &doc).map_err(|e| CoreError::InvalidContent {
        page: subject.to_owned(),
        reason: e.0,
    })?;
    *content = (!is_empty(&doc)).then_some(doc);

    let object: &mut Map<String, Value> = row.as_object_mut().ok_or_else(changed)?;
    object.remove("cover");
    object.remove("coverLook");
    if let Some(cover) = mv.cover.as_ref().filter(|c| !c.is_empty()) {
        object.insert("cover".into(), Value::String(cover.clone()));
    }
    if let Some(look) = mv.cover_look.as_ref().filter(|l| l.is_object()) {
        object.insert("coverLook".into(), look.clone());
    }

    ensure_kept(&before, &refs(row, content.as_ref()), aliases, subject)?;
    let keep = row.get("coverLook").and_then(|look| look.get("image"));
    Ok(Applied {
        put: moved.put,
        twins: undo_twins(content.as_ref(), cover_ref(row).as_deref(), keep),
    })
}

/// Images intégrées (`data:`) que le geste écrirait, sorties d'abord en pièces jointes par la
/// règle d'« Alléger les pages » ([`crate::lighten::attach_embedded`], ADR 0020 §4) :
///
/// - celle qui devient la **couverture** (`cover`) : une ligne n'écrit pas de `data:` en
///   couverture (ADR 0021 §2). Si elle ne se convertit pas (illisible, type que tous les appareils
///   n'affichent pas), le geste est refusé ([`CoreError::ImageNotAttachable`]) ;
/// - celle qui **entre dans le contenu** (`put`, une ancienne couverture) : l'éditeur n'écrit plus
///   de `data:` (ADR 0020 §2). Si elle ne se convertit pas, elle y entre telle quelle : rien n'est
///   perdu, et elle s'affiche comme avant.
///
/// Rend ce que le geste a renommé (`data:` → pièce jointe). Les fichiers créés sont notés dans
/// `created` au fur et à mesure, même si la suite échoue : l'appelant les retire si l'écriture
/// n'aboutit pas. Le même contenu donne le même identifiant : rejoué, le geste ne crée rien.
pub(crate) fn lighten_gesture(
    cover: &mut Option<String>,
    put: &mut Option<PutImage>,
    dir: &std::path::Path,
    subject: &str,
    created: &mut Vec<std::path::PathBuf>,
) -> Result<Vec<(String, String)>, CoreError> {
    let mut aliases = Vec::new();
    if let Some(value) = cover.as_ref().filter(|c| crate::lighten::is_data_url(c)) {
        let attrs = Map::from_iter([("src".to_owned(), Value::String(value.clone()))]);
        let attached = crate::lighten::attach_embedded(dir, &attrs, created).map_err(CoreError::Attachment)?;
        let id = attached
            .and_then(|changes| {
                changes
                    .into_iter()
                    .find_map(|(key, id)| (key == "attachment").then_some(id).flatten())
            })
            .and_then(|id| id.as_str().map(str::to_owned))
            .ok_or_else(|| CoreError::ImageNotAttachable(subject.to_owned()))?;
        aliases.push((value.clone(), id.clone()));
        *cover = Some(id);
    }
    if let Some(put) = put {
        let old = image_ref(&put.node);
        if let Some(attrs) = put.node.get_mut("attrs").and_then(Value::as_object_mut) {
            let changes = crate::lighten::attach_embedded(dir, attrs, created).map_err(CoreError::Attachment)?;
            for (key, value) in changes.into_iter().flatten() {
                match value {
                    Some(value) => attrs.insert(key, value),
                    None => attrs.remove(&key),
                };
            }
        }
        if let (Some(old), Some(new)) = (old, image_ref(&put.node)) {
            if old != new {
                aliases.push((old, new));
            }
        }
    }
    Ok(aliases)
}

/// Nombre de blocs image du contenu qui portent déjà tout ce que porte `node` : la même image, et
/// chacun de ses attributs non nuls et non vides avec la même valeur.
fn covering(root: &Value, node: &Value) -> usize {
    let Some(value) = image_ref(node) else {
        return 0;
    };
    let wanted = node.get("attrs").and_then(Value::as_object);
    let carries = |block: &Value| {
        let attrs = block.get("attrs").and_then(Value::as_object);
        wanted.into_iter().flatten().all(|(key, v)| {
            // Un attribut nul ou vide n'apporte rien (comme `keptImageAttrs` de l'interface).
            v.is_null() || v.as_str() == Some("") || attrs.and_then(|a| a.get(key)) == Some(v)
        })
    };
    fn walk(node: &Value, value: &str, carries: &dyn Fn(&Value) -> bool) -> usize {
        node.get("content")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|child| {
                usize::from(image_ref(child).as_deref() == Some(value) && carries(child)) + walk(child, value, carries)
            })
            .sum()
    }
    walk(root, &value, &carries)
}

/// Ce qu'une image garde avec sa couverture et retrouve dans le contenu (`cover.image` d'une page,
/// `coverLook.image` d'une ligne), valeurs douteuses écartées : légende, texte de remplacement,
/// titre, repère de bloc et décoration non vides, largeur de 0 à 100 (exclu, inclus), proportions
/// positives. La règle de `keptImageAttrs` (`features/editor/imageMove.ts`), qui l'écrit.
fn kept_image_attrs(keep: Option<&Value>) -> Map<String, Value> {
    let mut kept = Map::new();
    let Some(keep) = keep.and_then(Value::as_object) else {
        return kept;
    };
    for key in ["alt", "title", "caption", "blockId", "decoration"] {
        if let Some(value) = keep.get(key).filter(|v| v.as_str().is_some_and(|v| !v.is_empty())) {
            kept.insert(key.to_owned(), value.clone());
        }
    }
    let number = |key: &str, ok: &dyn Fn(f64) -> bool| keep.get(key).filter(|v| v.as_f64().is_some_and(ok)).cloned();
    if let Some(width) = number("width", &|w| w.is_finite() && w > 0.0 && w <= 100.0) {
        kept.insert("width".to_owned(), width);
    }
    if let Some(ratio) = number("ratio", &|r| r.is_finite() && r > 0.0) {
        kept.insert("ratio".to_owned(), ratio);
    }
    kept
}

/// Bloc image que redevient une image de couverture, avec ce qu'elle garde : la pièce jointe
/// reste une pièce jointe, toute autre adresse va dans `src` (`imageAttrsOfCover` de l'interface,
/// qui construit le bloc que remet « Annuler »).
fn image_of_cover(value: &str, keep: Option<&Value>) -> Value {
    let key = if is_attachment_id(value) { "attachment" } else { "src" };
    let mut attrs = Map::from_iter([(key.to_owned(), Value::String(value.to_owned()))]);
    attrs.extend(kept_image_attrs(keep));
    json!({ "type": "image", "attrs": attrs })
}

/// Compte rendu avec le geste pour son « Annuler » ([`PutImage::twins`]) : les blocs du contenu
/// écrit (`content`) qui portent déjà tout ce que porterait le bloc que l'annulation remettrait,
/// soit l'image de la couverture écrite (`cover`) avec ce qu'elle garde (`keep`). Zéro sans image
/// en couverture. Calculé dans la transaction, sur ce qui est écrit : aucune lecture de plus, ni
/// d'écriture d'un autre geste entre les deux.
pub(crate) fn undo_twins(content: Option<&Value>, cover: Option<&str>, keep: Option<&Value>) -> usize {
    match (content, cover) {
        (Some(content), Some(cover)) => covering(content, &image_of_cover(cover, keep)),
        _ => 0,
    }
}

/// Une image intégrée qui s'afficherait en couverture : PNG, JPEG, GIF, WebP ou AVIF, les formats
/// que le bandeau accepte (`isSafeImage` de l'interface). Toute autre valeur (pièce jointe, adresse)
/// n'est pas une image intégrée : vrai.
pub(crate) fn shows_as_cover(value: &str) -> bool {
    if !crate::lighten::is_data_url(value) {
        return true;
    }
    let head = value.get(..20).unwrap_or(value).to_ascii_lowercase();
    ["png", "jpeg", "jpg", "gif", "webp", "avif"]
        .iter()
        .any(|kind| head.starts_with(&format!("data:image/{kind};")))
}

/// Paragraphe sans texte, attributs compris (ce qu'écrit l'éditeur).
fn is_empty_paragraph(block: &Value) -> bool {
    block.get("type").and_then(Value::as_str) == Some("paragraph")
        && block.get("content").and_then(Value::as_array).is_none_or(Vec::is_empty)
}

#[cfg(test)]
mod tests;
