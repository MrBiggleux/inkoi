//! Commandes appelées depuis le frontend avec `invoke("nom", { ... })`, seulement par
//! `src/lib/backend/tauri.ts`. Chaque commande est aussi déclarée dans `build.rs` et autorisée
//! dans `capabilities/default.json`.
//!
//! Les erreurs sont structurées (`error.rs`) : côté TypeScript, la promesse est rejetée avec
//! `{ code, subject?, detail? }`.

use inkoi_connectors::{credentials, ConnectorInfo, ConnectorUpdates};
use inkoi_core::awaiting_copy::AwaitingCopy;
use inkoi_core::decor_library::{LibraryChange, LibraryChanged};
use inkoi_core::lighten::{LightenPlan, LightenedPage, PageWeight};
use inkoi_core::whiteboard::{RegionKey, WhiteboardRegion, WhiteboardWrite, WhiteboardWritten};
use inkoi_core::whiteboard_beside::NewWhiteboard;
use inkoi_core::{
    JournalStatus, NewPage, NewSpace, Page, PageMeta, PageMetaPatch, PagePatch, PageSummary, Space, SpacePatch,
    SqliteStore, TrashEntry,
};
use inkoi_links::LinkPreview;
use inkoi_sync::is_attachment_id;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::error::Result as CmdResult;
use crate::settings_access::{self, AI_PROVIDER_KEY};
use crate::{db, save_targets, secrets, AppState};

const ENABLED_CONNECTORS_KEY: &str = "connectors.enabled";
/// Cache local d'un connecteur (évènements lisibles hors ligne…), sans secret.
pub const CONNECTOR_CACHE_PREFIX: &str = "connectors.cache.";

/// Écriture sur l'écrivain, avec une fonction du cœur (erreurs du cœur converties).
async fn write<T: Send + 'static>(
    state: &AppState,
    f: impl FnOnce(&SqliteStore) -> inkoi_core::Result<T> + Send + 'static,
) -> CmdResult<T> {
    db::write(state, move |s| Ok(f(s)?)).await
}

pub fn enabled_connectors(store: &SqliteStore) -> Vec<String> {
    store
        .get_setting(ENABLED_CONNECTORS_KEY)
        .ok()
        .flatten()
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default()
}

#[tauri::command]
pub async fn pages_list(state: State<'_, AppState>) -> CmdResult<Vec<PageSummary>> {
    db::read(&state, |s| s.list_pages()).await
}

/// Page telle que l'interface l'ouvre (`get_page_light`) : le contenu riche des lignes d'une base
/// reste dans le cœur, un aperçu le remplace (#163) ; un carnet arrive sans les tracés de ses pages
/// (sauf la première), lus à leur affichage (`notebook_pages_get`, #2).
#[tauri::command]
pub async fn pages_get(state: State<'_, AppState>, id: String) -> CmdResult<Page> {
    db::read(&state, move |s| s.get_page_light(&id)).await
}

/// Page renvoyée après une écriture : la même forme légère que `pages_get`.
fn light(mut page: Page) -> Page {
    match page.kind {
        inkoi_core::PageKind::Database => inkoi_core::db_rows::light_rows(&mut page.content),
        inkoi_core::PageKind::Notebook => inkoi_core::notebook_pages::light_notebook(&mut page.content),
        _ => {}
    }
    page
}

/// Tracés des pages d'un carnet (#2), lus quand elles s'affichent : identifiant → tracés.
#[tauri::command]
pub async fn notebook_pages_get(
    state: State<'_, AppState>,
    page_id: String,
    ids: Vec<String>,
) -> CmdResult<std::collections::HashMap<String, serde_json::Value>> {
    db::read(&state, move |s| s.notebook_pages(&page_id, &ids)).await
}

/// Objets des régions d'un tableau blanc (ADR 0023 §3), lus quand elles approchent de l'écran.
/// Une région sans objet est omise.
#[tauri::command]
pub async fn whiteboards_regions(
    state: State<'_, AppState>,
    page_id: String,
    regions: Vec<RegionKey>,
) -> CmdResult<Vec<WhiteboardRegion>> {
    db::read(&state, move |s| s.whiteboard_regions(&page_id, &regions)).await
}

/// Écrit des objets dans un tableau blanc : le cœur les range par régions, calcule l'empilement
/// et ne réécrit que les régions touchées. Renvoie où chaque objet est rangé et les bornes des
/// régions réécrites.
#[tauri::command]
pub async fn whiteboards_write(
    state: State<'_, AppState>,
    page_id: String,
    write: WhiteboardWrite,
) -> CmdResult<WhiteboardWritten> {
    self::write(&state, move |s| s.whiteboard_write(&page_id, write)).await
}

/// Crée un tableau blanc juste après une page, avec son contenu, en une transaction (ADR 0023
/// §5, lot W1.6) : la copie que « Convertir en tableau blanc » tire d'un diagramme en mode
/// `board`, converti par l'interface. Le cœur range les objets et écrit leurs clés `z` dans
/// l'ordre de la liste ; un refus ne laisse aucune page. Rend la page légère du tableau.
#[tauri::command]
pub async fn whiteboards_create_beside(
    state: State<'_, AppState>,
    page_id: String,
    board: NewWhiteboard,
) -> CmdResult<Page> {
    write(&state, move |s| s.create_whiteboard_beside(&page_id, board)).await
}

#[tauri::command]
pub async fn pages_create(
    state: State<'_, AppState>,
    input: NewPage,
    space_id: Option<String>,
) -> CmdResult<CreatedPage> {
    // À la racine, dans l'espace demandé (E1.3) ; une sous-page prend celui de son parent.
    write(&state, move |s| {
        let page = s.create_page_in_space(input, space_id.as_deref())?;
        let space_id = s.page_space(&page.id)?;
        Ok(CreatedPage { page, space_id })
    })
    .await
}

/// Page créée et son espace (E1.3) : l'interface l'ajoute à l'arbre sans relire la liste.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatedPage {
    #[serde(flatten)]
    page: Page,
    space_id: String,
}

/* Espaces (E1.3, ADR 0017) : plusieurs arborescences dans la même base. */

#[tauri::command]
pub async fn spaces_list(state: State<'_, AppState>) -> CmdResult<Vec<Space>> {
    db::read(&state, |s| s.list_spaces()).await
}

#[tauri::command]
pub async fn spaces_create(state: State<'_, AppState>, input: NewSpace) -> CmdResult<Space> {
    write(&state, move |s| s.create_space(input)).await
}

#[tauri::command]
pub async fn spaces_update(state: State<'_, AppState>, id: String, patch: SpacePatch) -> CmdResult<Space> {
    write(&state, move |s| s.update_space(&id, patch)).await
}

/// Range les espaces dans l'ordre donné ; ceux qui manquent suivent.
#[tauri::command]
pub async fn spaces_reorder(state: State<'_, AppState>, ids: Vec<String>) -> CmdResult<Vec<Space>> {
    write(&state, move |s| s.reorder_spaces(&ids)).await
}

/// Supprime un espace vide (jamais le dernier).
#[tauri::command]
pub async fn spaces_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    write(&state, move |s| s.delete_space(&id)).await
}

/// Range une page et sa branche à la racine d'un espace.
#[tauri::command]
pub async fn pages_move_to_space(state: State<'_, AppState>, id: String, space_id: String) -> CmdResult<PageSummary> {
    write(&state, move |s| s.move_page_to_space(&id, &space_id)).await
}

#[tauri::command]
pub async fn pages_update(state: State<'_, AppState>, id: String, patch: PagePatch) -> CmdResult<Page> {
    write(&state, move |s| {
        let page = s.update_page(&id, patch)?;
        // Un tableau blanc rangé par régions se relit léger : `light` n'a pas les bornes de
        // ses régions, tenues en base.
        if page.kind == inkoi_core::PageKind::Whiteboard {
            return s.get_page_light(&id);
        }
        Ok(light(page))
    })
    .await
}

/// Titre, icône, couverture, parent ou position, sans le contenu : ni lu, ni renvoyé (une base
/// de 20 000 lignes se renomme sans relire ses lignes).
#[tauri::command]
pub async fn pages_update_fields(state: State<'_, AppState>, id: String, patch: PagePatch) -> CmdResult<PageSummary> {
    write(&state, move |s| s.update_page_fields(&id, patch)).await
}

/// Contenu riche d'une ligne de base (#163), lu à l'ouverture de sa fiche.
#[tauri::command]
pub async fn rows_content_get(
    state: State<'_, AppState>,
    page_id: String,
    row_id: String,
) -> CmdResult<Option<serde_json::Value>> {
    db::read(&state, move |s| s.row_content(&page_id, &row_id)).await
}

/// Enregistre le contenu riche d'une ligne (`null` : l'efface) ; renvoie l'aperçu de sa carte.
#[tauri::command]
pub async fn rows_content_set(
    state: State<'_, AppState>,
    page_id: String,
    row_id: String,
    content: Option<serde_json::Value>,
) -> CmdResult<Option<serde_json::Value>> {
    write(&state, move |s| s.set_row_content(&page_id, &row_id, content)).await
}

/// Déplace une image entre le contenu d'une ligne et sa couverture, en une transaction du cœur
/// (`inkoi_core::row_image`) : rend la ligne, son contenu et l'aperçu de sa carte tels qu'écrits.
/// Refusé sans rien écrire si la couverture a changé entre-temps ou si une image disparaissait.
/// Une image intégrée (`data:`) sort d'abord en pièce jointe, dans la même opération.
#[tauri::command]
pub async fn rows_image_move(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    page_id: String,
    row_id: String,
    request: inkoi_core::row_image::RowImageMove,
) -> CmdResult<inkoi_core::row_image::RowImageMoved> {
    let files = attachments_dir(&app)?;
    write(&state, move |s| s.move_row_image(&page_id, &row_id, &request, &files)).await
}

/// Déplace une image entre le contenu d'une page ordinaire (un document) et sa couverture, en une
/// transaction du cœur (`inkoi_core::page_image`) : l'état Yjs du document, le contenu de la page
/// et sa couverture sont écrits ensemble, ou pas du tout. Rend la couverture écrite. Refusé sans
/// rien écrire si la couverture a changé entre-temps ou si une image disparaissait. Une image
/// intégrée (`data:`) sort d'abord en pièce jointe, sauf dans une entrée du journal.
#[tauri::command]
pub async fn pages_image_move(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    id: String,
    request: inkoi_core::page_image::PageImageMove,
) -> CmdResult<inkoi_core::page_image::PageImageMoved> {
    let files = attachments_dir(&app)?;
    write(&state, move |s| s.move_page_image(&id, &request, &files)).await
}

/// Ligne d'une base, désignée par sa base et son identifiant (ADR 0021 §1).
#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowRef {
    page_id: String,
    row_id: String,
}

/// Titre et icône de lignes citées (mention, bloc « page », rétrolien : ADR 0021 §5), dans
/// l'ordre demandé ; `null` pour une ligne qui n'existe plus. Un appel pour toutes les lignes
/// d'un document, sans charger leurs bases.
#[tauri::command]
pub async fn rows_labels(
    state: State<'_, AppState>,
    rows: Vec<RowRef>,
) -> CmdResult<Vec<Option<inkoi_core::search::SearchRow>>> {
    db::read(&state, move |s| {
        let rows: Vec<(String, String)> = rows.iter().map(|r| (r.page_id.clone(), r.row_id.clone())).collect();
        s.row_labels(&rows)
    })
    .await
}

/// Lignes de base à citer (« [[ », ADR 0021 §5) : celles dont le texte contient les mots, les
/// mieux classées d'abord, plusieurs par base. Lues dans l'index de recherche.
#[tauri::command]
pub async fn rows_search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
) -> CmdResult<Vec<inkoi_core::search::RowHit>> {
    let limit = limit.unwrap_or(20).clamp(1, 100);
    db::read(&state, move |s| s.search_rows(&query, limit)).await
}

/// Contenu riche de toutes les lignes d'une base qui en ont (exports, #163).
#[tauri::command]
pub async fn rows_contents(
    state: State<'_, AppState>,
    page_id: String,
) -> CmdResult<std::collections::HashMap<String, serde_json::Value>> {
    db::read(&state, move |s| s.row_contents(&page_id)).await
}

/// Range la page sous `parent_id` (racine si absent), juste avant la sœur `before_id`, ou à la
/// fin. Le cœur calcule la position et refuse un cycle (ADR 0006).
#[tauri::command]
pub async fn pages_move(
    state: State<'_, AppState>,
    id: String,
    parent_id: Option<String>,
    before_id: Option<String>,
) -> CmdResult<PageSummary> {
    write(&state, move |s| {
        s.move_page(&id, parent_id.as_deref(), before_id.as_deref())
    })
    .await
}

/// Range plusieurs pages sous `parent_id`, dans l'ordre donné, avant `before_id` ou à la fin, en
/// une transaction (regrouper des chapitres dans une partie). Une page qui suit son ancêtre déplacé
/// reste sous lui.
#[tauri::command]
pub async fn pages_move_many(
    state: State<'_, AppState>,
    ids: Vec<String>,
    parent_id: Option<String>,
    before_id: Option<String>,
) -> CmdResult<Vec<PageSummary>> {
    write(&state, move |s| {
        s.move_pages(&ids, parent_id.as_deref(), before_id.as_deref())
    })
    .await
}

/// Met la page et ses sous-pages à la corbeille (restaurables avec `trash_restore`).
#[tauri::command]
pub async fn pages_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    write(&state, move |s| s.trash_page(&id).map(|_| ())).await
}

#[tauri::command]
pub async fn pages_meta_get(state: State<'_, AppState>, id: String) -> CmdResult<PageMeta> {
    db::read(&state, move |s| s.page_meta(&id)).await
}

#[tauri::command]
pub async fn pages_meta_list(state: State<'_, AppState>) -> CmdResult<Vec<PageMeta>> {
    db::read(&state, |s| s.all_page_meta()).await
}

#[tauri::command]
pub async fn pages_meta_update(state: State<'_, AppState>, id: String, patch: PageMetaPatch) -> CmdResult<PageMeta> {
    write(&state, move |s| s.update_page_meta(&id, patch)).await
}

/// Renomme une étiquette partout (ou la retire, `to` absent), en une transaction.
#[tauri::command]
pub async fn pages_meta_rename_tag(
    state: State<'_, AppState>,
    from: String,
    to: Option<String>,
) -> CmdResult<Vec<PageMeta>> {
    write(&state, move |s| s.rename_tag(&from, to.as_deref())).await
}

/* Journal verrouillable (#111, ADR 0012) : la clé ne quitte jamais le processus Rust ; l'interface
 * ne reçoit que l'état, et la clé de secours une seule fois, à l'activation, pour la montrer. */

#[tauri::command]
pub async fn journal_status(state: State<'_, AppState>) -> CmdResult<JournalStatus> {
    write(&state, |s| s.journal_status()).await
}

/// Active le verrouillage ; renvoie la clé de secours (24 mots) à montrer une seule fois.
#[tauri::command]
pub async fn journal_enable(state: State<'_, AppState>, passphrase: String, language: String) -> CmdResult<String> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    write(&state, move |s| {
        s.journal_enable(&passphrase, &language).map(|w| w.to_string())
    })
    .await
}

#[tauri::command]
pub async fn journal_unlock(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    passphrase: String,
) -> CmdResult<JournalStatus> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    let status = write(&state, move |s| {
        s.journal_unlock(&passphrase)?;
        s.journal_status()
    })
    .await?;
    // Journal ouvert : un retrait de pièces jointes qui attendait de pouvoir tout lire se fait.
    crate::storage::spawn_attachments_purge(app);
    Ok(status)
}

#[tauri::command]
pub async fn journal_unlock_recovery(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    words: String,
) -> CmdResult<JournalStatus> {
    let words = zeroize::Zeroizing::new(words);
    let status = write(&state, move |s| {
        s.journal_unlock_with_recovery(&words)?;
        s.journal_status()
    })
    .await?;
    crate::storage::spawn_attachments_purge(app);
    Ok(status)
}

#[tauri::command]
pub async fn journal_lock(state: State<'_, AppState>) -> CmdResult<JournalStatus> {
    write(&state, |s| {
        s.journal_lock()?;
        s.journal_status()
    })
    .await
}

#[tauri::command]
pub async fn journal_change_passphrase(state: State<'_, AppState>, passphrase: String) -> CmdResult<()> {
    let passphrase = zeroize::Zeroizing::new(passphrase);
    write(&state, move |s| s.journal_change_passphrase(&passphrase)).await
}

/// Retire le verrouillage : toutes les entrées redeviennent lisibles en clair.
#[tauri::command]
pub async fn journal_disable(state: State<'_, AppState>) -> CmdResult<JournalStatus> {
    write(&state, |s| {
        s.journal_disable()?;
        s.journal_status()
    })
    .await
}

/// Contenu de la corbeille ; les entrées trop anciennes partent d'abord.
#[tauri::command]
pub async fn trash_list(state: State<'_, AppState>) -> CmdResult<Vec<TrashEntry>> {
    write(&state, |s| {
        s.trash_purge_expired(chrono::Utc::now())?;
        s.trash_list()
    })
    .await
}

#[tauri::command]
pub async fn trash_restore(
    state: State<'_, AppState>,
    id: String,
    fallback_space_id: Option<String>,
) -> CmdResult<String> {
    // Espace d'origine disparu : la branche revient dans l'espace courant de l'interface (E1.3).
    write(&state, move |s| s.trash_restore(&id, fallback_space_id.as_deref())).await
}

#[tauri::command]
pub async fn trash_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    write(&state, move |s| s.trash_delete(&id)).await
}

#[tauri::command]
pub async fn trash_empty(state: State<'_, AppState>) -> CmdResult<usize> {
    write(&state, |s| s.trash_empty()).await
}

/// Lit un réglage de l'interface (liste dans `settings_access`). La clé d'IA n'en sort pas :
/// l'interface reçoit `hasKey`.
#[tauri::command]
pub async fn settings_get(state: State<'_, AppState>, key: String) -> CmdResult<Option<Value>> {
    settings_access::check_key(&key)?;
    let value = {
        let key = key.clone();
        db::read(&state, move |s| s.get_setting(&key)).await?
    };
    Ok(if key == AI_PROVIDER_KEY {
        value.map(|v| secrets::ai_for_ui(v, &state.ai))
    } else {
        value
    })
}

/// Enregistre un réglage de l'interface. Pour l'IA, la clé va au trousseau du système (une
/// clé absente garde celle du fournisseur) ; la base ne garde que le reste.
#[tauri::command]
pub async fn settings_set(state: State<'_, AppState>, key: String, value: Value) -> CmdResult<()> {
    settings_access::check_key(&key)?;
    let value = if key == AI_PROVIDER_KEY {
        secrets::save_ai(value, &state.ai)?
    } else {
        value
    };
    write(&state, move |s| s.set_setting(&key, &value)).await
}

/// Change « Mes images » (#665) par une opération, appliquée par le cœur à la bibliothèque du
/// moment : un passage de synchronisation entre deux écritures de l'interface n'efface rien, et
/// un retrait est daté pour ne pas revenir d'un autre appareil.
#[tauri::command]
pub async fn decor_library_change(state: State<'_, AppState>, change: LibraryChange) -> CmdResult<LibraryChanged> {
    write(&state, move |s| s.decor_library_change(&change, chrono::Utc::now())).await
}

#[tauri::command]
pub async fn connectors_list(state: State<'_, AppState>) -> CmdResult<Vec<ConnectorInfo>> {
    Ok(state.connectors.read().await.list())
}

#[tauri::command]
pub async fn connectors_set_enabled(state: State<'_, AppState>, id: String, enabled: bool) -> CmdResult<()> {
    let mut registry = state.connectors.write().await;
    registry.set_enabled(&id, enabled)?;
    let ids = serde_json::json!(registry.enabled_ids());
    write(&state, move |s| s.set_setting(ENABLED_CONNECTORS_KEY, &ids)).await
}

/// Réglages d'un connecteur pour l'interface : les secrets n'en sortent pas.
#[tauri::command]
pub async fn connectors_get_config(state: State<'_, AppState>, id: String) -> CmdResult<Option<Value>> {
    let connector = state.connectors.read().await.get(&id)?;
    Ok(connector.config())
}

/// Valide et applique des réglages, les enregistre (secrets au trousseau, le reste en base),
/// puis renvoie leur version sans secrets.
#[tauri::command]
pub async fn connectors_set_config(state: State<'_, AppState>, id: String, config: Value) -> CmdResult<Option<Value>> {
    let mut config = config;
    let (connector, lender) = {
        let registry = state.connectors.read().await;
        let connector = registry.get(&id)?;
        // Connecteur qui peut prêter le jeton d'un de ses sites (manifeste : Confluence ← Jira).
        let lender = connector.manifest().credentials_from.clone().map(|source| {
            let config = registry.get(&source).ok().and_then(|c| c.config());
            (source, config)
        });
        (connector, lender)
    };
    if let Some((source, source_config)) = &lender {
        credentials::borrow_tokens(&mut config, source, source_config.as_ref(), state.secrets.as_ref())?;
    }
    let stored = connector.configure(config)?;
    let secrets = state.secrets.clone();
    let unsaved = state.unsaved_connector_configs.clone();
    db::write(&state, move |s| {
        // Par la réserve : ces réglages remplacent ceux qui attendaient, et attendent à leur
        // tour si le trousseau les refuse (`connector_updates.rs`).
        let updates = ConnectorUpdates {
            config: Some(stored.clone()),
            cache: None,
        };
        unsaved.save(s, &id, updates, secrets.as_ref())?;
        // Comptes GitHub retirés : leurs réponses gardées (C3.2) sont oubliées.
        if id == crate::github::GITHUB {
            crate::github::forget_removed_accounts(s, &stored)?;
        }
        Ok(())
    })
    .await?;
    Ok(connector.config())
}

#[tauri::command]
pub async fn connectors_invoke(
    state: State<'_, AppState>,
    id: String,
    action: String,
    input: Value,
) -> CmdResult<Value> {
    invoke_connector(&state, id, action, input).await
}

/// Appel d'une action d'un connecteur activé (aussi par les outils de l'IA, `ai_tools.rs`).
pub(crate) async fn invoke_connector(state: &AppState, id: String, action: String, input: Value) -> CmdResult<Value> {
    let connector = state.connectors.read().await.get_enabled(&id)?;
    let result = connector.invoke(&action, input).await;
    // Ce que l'action a changé d'elle-même (compte connecté ou révoqué, cache) est enregistré,
    // même si elle a échoué ensuite : un accès révoqué doit être oublié. Des réglages que le
    // trousseau refuse restent en réserve pour l'enregistrement suivant (`connector_updates.rs`) :
    // un compte tout juste connecté ne vit pas qu'en mémoire.
    let updates = connector.take_updates();
    if updates.config.is_some() || updates.cache.is_some() {
        let secrets = state.secrets.clone();
        let unsaved = state.unsaved_connector_configs.clone();
        db::write(state, move |store| unsaved.save(store, &id, updates, secrets.as_ref())).await?;
    }
    Ok(result?)
}

/// Écrit un fichier exporté à l'emplacement choisi dans la boîte de dialogue « Enregistrer ».
///
/// Le contenu arrive en binaire brut (pas de sérialisation JSON d'un tableau d'octets).
/// L'emplacement n'est jamais donné par l'interface : l'en-tête `x-token` porte le jeton à
/// usage unique obtenu par `files_choose_save_path`, après le choix de l'utilisateur.
#[tauri::command]
pub async fn files_write(app: tauri::AppHandle, request: Request<'_>) -> CmdResult<()> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let token = request
        .headers()
        .get("x-token")
        .and_then(|v| v.to_str().ok())
        .ok_or(err!(PathNotAllowed))?
        .to_owned();
    // Fichier écrit hors du fil de l'interface (#95) : un PDF ou une archive peut être gros.
    let data = data.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use tauri::Manager;
        app.state::<AppState>().save_targets.write(&token, &data)
    })
    .await
    .map_err(|e| err!(Internal).detail(e))?
}

/// Ouvre la boîte de dialogue « Enregistrer sous » et renvoie un jeton à usage unique pour
/// l'emplacement choisi (`None` si l'utilisateur annule). Voir `save_targets`.
#[tauri::command]
pub async fn files_choose_save_path(
    window: WebviewWindow,
    state: State<'_, AppState>,
    file_name: String,
    extension: String,
) -> CmdResult<Option<String>> {
    let extension = save_targets::clean_extension(&extension);
    let mut dialog = window.dialog().file().set_parent(&window).set_file_name(file_name);
    if !extension.is_empty() {
        dialog = dialog.add_filter(extension.to_uppercase(), &[extension.as_str()]);
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    dialog.save_file(move |path| {
        let _ = sender.send(path);
    });
    let Some(path) = receiver.await.map_err(|_| err!(Interrupted))? else {
        return Ok(None);
    };
    let path = path.into_path().map_err(|e| err!(Io).detail(e))?;
    Ok(Some(state.save_targets.grant(path)))
}

/// Nom de fichier d'une pièce jointe : identifiant unique + extension d'origine (assainie).
fn attachment_file_name(original: &str) -> String {
    inkoi_core::import::new_attachment_id(original)
}

pub(crate) fn attachments_dir(app: &tauri::AppHandle) -> CmdResult<std::path::PathBuf> {
    use tauri::Manager;
    let dir = app.path().app_data_dir()?.join("attachments");
    std::fs::create_dir_all(&dir)?;
    Ok(dir)
}

/// Enregistre une pièce jointe (PDF, audio, vidéo…) dans le dossier de l'application.
///
/// Le contenu arrive en binaire brut, son nom d'origine (encodé) dans l'en-tête `x-name` ;
/// renvoie l'identifiant du fichier, à garder dans le document.
#[tauri::command]
pub async fn attachments_save(app: tauri::AppHandle, request: Request<'_>) -> CmdResult<String> {
    let InvokeBody::Raw(data) = request.body() else {
        bail!(InvalidInput);
    };
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(|v| percent_decode_str(v).decode_utf8_lossy().into_owned())
        .unwrap_or_default();
    let id = attachment_file_name(&name);
    let path = attachments_dir(&app)?.join(&id);
    // Écriture hors du fil de l'interface (#95) : une vidéo peut peser des centaines de Mo.
    let data = data.clone();
    tauri::async_runtime::spawn_blocking(move || std::fs::write(path, data))
        .await
        .map_err(|e| err!(Internal).detail(e))??;
    Ok(id)
}

/// Chemin d'une pièce jointe, pour la lire (protocole `asset:`) ou l'ouvrir avec l'application du système.
#[tauri::command]
pub fn attachments_path(app: tauri::AppHandle, id: String) -> CmdResult<String> {
    if !is_attachment_id(&id) {
        bail!(InvalidAttachment, id);
    }
    Ok(attachments_dir(&app)?.join(id).to_string_lossy().into_owned())
}

/// Recherche plein texte (#5) : pages qui contiennent tous les mots, les plus pertinentes
/// d'abord, avec le meilleur passage de chacune et son extrait.
#[tauri::command]
pub async fn pages_search(
    state: State<'_, AppState>,
    query: String,
    limit: Option<usize>,
    space_id: Option<String>,
) -> CmdResult<Vec<inkoi_core::search::SearchHit>> {
    let limit = limit.unwrap_or(50).clamp(1, 200);
    // `space_id` : seulement cet espace (E1.3) ; sans lui, tous.
    db::read(&state, move |s| s.search_in(&query, limit, space_id.as_deref())).await
}

/// Tableau de bord (C6.1) : résultat de la requête de chaque widget affiché (pas forcément encore
/// enregistré), calculé par le cœur ; les lignes de chaque base sont lues une seule fois.
#[tauri::command]
pub async fn dashboard_run(
    state: State<'_, AppState>,
    widgets: Vec<serde_json::Value>,
    today: Option<String>,
) -> CmdResult<Vec<inkoi_core::dashboard::WidgetResult>> {
    db::read(&state, move |s| s.run_widgets(&widgets, today.as_deref())).await
}

/// Versions d'une page (V1.1, ADR 0018), la plus récente d'abord, sans leur contenu.
#[tauri::command]
pub async fn versions_list(
    state: State<'_, AppState>,
    page_id: String,
) -> CmdResult<Vec<inkoi_core::versions::VersionSummary>> {
    db::read(&state, move |s| s.list_versions(&page_id)).await
}

/// Une version complète, contenu réassemblé ; entrée du journal : journal déverrouillé.
#[tauri::command]
pub async fn versions_get(state: State<'_, AppState>, id: String) -> CmdResult<inkoi_core::versions::PageVersion> {
    db::read(&state, move |s| s.get_version(&id)).await
}

/// Enregistre l'état actuel d'une page ; rend la dernière version si rien n'a changé. Un nom
/// l'épingle (jamais purgée seule).
#[tauri::command]
pub async fn versions_create(
    state: State<'_, AppState>,
    page_id: String,
    origin: Option<inkoi_core::versions::VersionOrigin>,
    label: Option<String>,
) -> CmdResult<inkoi_core::versions::VersionSummary> {
    let origin = origin.unwrap_or(inkoi_core::versions::VersionOrigin::Manual);
    write(&state, move |s| s.create_version(&page_id, origin, label.as_deref())).await
}

/// Nomme une version (et l'épingle), ou retire son nom.
#[tauri::command]
pub async fn versions_label(
    state: State<'_, AppState>,
    id: String,
    label: Option<String>,
) -> CmdResult<inkoi_core::versions::VersionSummary> {
    write(&state, move |s| s.label_version(&id, label.as_deref())).await
}

/// Place prise par les versions, réglage de conservation et dernier dépassement du budget.
#[tauri::command]
pub async fn versions_usage(state: State<'_, AppState>) -> CmdResult<inkoi_core::versions::VersionsUsage> {
    db::read(&state, |s| s.versions_usage()).await
}

/// Supprime une version et ses morceaux qu'aucune autre n'utilise.
#[tauri::command]
pub async fn versions_delete(state: State<'_, AppState>, id: String) -> CmdResult<()> {
    write(&state, move |s| s.delete_version(&id)).await
}

/// Restaure une version (V1.4, ADR 0018 §4) : l'état courant est gardé d'abord (`before-restore`),
/// puis la version est écrite comme une modification ordinaire.
#[tauri::command]
pub async fn versions_restore(state: State<'_, AppState>, id: String) -> CmdResult<Page> {
    write(&state, move |s| s.restore_version(&id)).await
}

/// Crée une nouvelle page avec le contenu d'une version, juste après l'originale.
#[tauri::command]
pub async fn versions_restore_copy(state: State<'_, AppState>, id: String, title: Option<String>) -> CmdResult<Page> {
    write(&state, move |s| s.restore_version_as_copy(&id, title.as_deref())).await
}

/// État Yjs d'un document pour l'éditeur (#101), en base64. Amorcé depuis le contenu de la page
/// la première fois (écriture : passe par l'écrivain).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DocStatePayload {
    state: String,
    awaiting: bool,
}

#[tauri::command]
pub async fn pages_doc_state(state: State<'_, AppState>, id: String) -> CmdResult<DocStatePayload> {
    write(&state, move |s| {
        let doc = s.doc_state(&id)?;
        Ok(DocStatePayload {
            state: inkoi_core::ydoc::to_base64(&doc.state),
            awaiting: doc.awaiting,
        })
    })
    .await
}

/// Vrai si la page, ou une page de son carnet, attend son journal Yjs (#646) : l'éditeur de
/// carnet ou de diagramme la montre en lecture seule jusqu'à son arrivée.
#[tauri::command]
pub async fn pages_awaiting(state: State<'_, AppState>, id: String) -> CmdResult<bool> {
    db::read(&state, move |s| s.awaits_journal(&id)).await
}

/// Copie modifiable d'une page qui attend son journal Yjs (#649) : page sœur neuve juste après
/// elle, avec le contenu présent ici ; l'original continue d'attendre. Refusée (`notAwaitingJournal`)
/// pour une page qui n'attend pas.
#[tauri::command]
pub async fn pages_copy_awaiting(
    state: State<'_, AppState>,
    id: String,
    title: Option<String>,
) -> CmdResult<AwaitingCopy> {
    write(&state, move |s| s.copy_awaiting_page(&id, title.as_deref())).await
}

/// Modification de l'éditeur (#101) : mise à jour Yjs (base64) et JSON du document.
#[tauri::command]
pub async fn pages_save_doc(
    state: State<'_, AppState>,
    id: String,
    update: String,
    content: serde_json::Value,
) -> CmdResult<PageSummary> {
    // Seul le résumé repart : l'éditeur a déjà le contenu (un document de 2 000 blocs pèse ~0,5 Mo).
    write(&state, move |s| {
        let update = inkoi_core::ydoc::from_base64(&update)?;
        s.save_doc(&id, &update, content)?;
        s.page_summary(&id)
    })
    .await
}

/// Modification d'un éditeur dont la page a été réécrite hors de lui (« Alléger les pages ») : sa
/// mise à jour Yjs est fusionnée et le contenu relu de l'état, son JSON d'avant n'est pas écrit.
#[tauri::command]
pub async fn pages_merge_doc(state: State<'_, AppState>, id: String, update: String) -> CmdResult<PageSummary> {
    write(&state, move |s| {
        let update = inkoi_core::ydoc::from_base64(&update)?;
        s.merge_doc_update(&id, &update)?;
        s.page_summary(&id)
    })
    .await
}

/// Poids du contenu d'une page (ADR 0020 §5) : au-delà de 2 Mo elle avertit, avec « Alléger
/// cette page » quand elle porte des images à sortir de son contenu.
#[tauri::command]
pub async fn pages_weight(state: State<'_, AppState>, id: String) -> CmdResult<PageWeight> {
    db::read(&state, move |s| s.page_weight(&id)).await
}

/// Ce que « Alléger les pages » a devant elle : les pages données, ou toutes celles qui portent
/// encore des images dans leur contenu (hors entrées du journal ; un parcours de la base, lancé
/// par l'action seulement), le poids de leur contenu et la place qui reste dans le budget des
/// versions. L'action prévient avant de commencer si cette place manque (ADR 0018 §3).
#[tauri::command]
pub async fn pages_lighten_plan(state: State<'_, AppState>, ids: Option<Vec<String>>) -> CmdResult<LightenPlan> {
    db::read(&state, move |s| s.lighten_plan(ids.as_deref())).await
}

/// Allège une page (ADR 0020 §4 et §5) : ses images `data:` deviennent des pièces jointes, en une
/// transaction, après une version « avant une conversion ». Une page à la fois : l'interface
/// enchaîne les pages, gèle l'éditeur de celle en cours et s'arrête entre deux.
#[tauri::command]
pub async fn pages_lighten(app: tauri::AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<LightenedPage> {
    let files = attachments_dir(&app)?;
    write(&state, move |s| s.lighten_page(&id, &files)).await
}

/// Mots écrits par jour (L1.8) sur les `days` derniers jours, dans un livre (`scope_id`) ou dans
/// tout l'espace ; série de jours d'écriture. Jour local de l'appareil.
#[tauri::command]
pub async fn writing_stats(
    state: State<'_, AppState>,
    scope_id: Option<String>,
    days: u32,
) -> CmdResult<inkoi_core::writing::WritingStats> {
    db::read(&state, move |s| {
        s.writing_stats(scope_id.as_deref(), inkoi_core::writing::today_local(), days)
    })
    .await
}

/// Plan d'un livre (L1.2, ADR 0016) : parties dans l'ordre de l'arbre, rôles et mots, lus sans
/// relire les contenus.
#[tauri::command]
pub async fn books_outline(state: State<'_, AppState>, book_id: String) -> CmdResult<inkoi_core::book::BookOutline> {
    db::read(&state, move |s| s.book_outline(&book_id)).await
}

/// Pages qui citent `page_id` (mention ou bloc « page »), lues dans l'index `links` (#96).
#[tauri::command]
pub async fn links_backlinks(state: State<'_, AppState>, page_id: String) -> CmdResult<Vec<String>> {
    db::read(&state, move |s| s.backlinks(&page_id)).await
}

/// Ce qui cite une page, ou l'une de ses lignes (`row_id`, ADR 0021 §5) : chaque source est une
/// page, ou la ligne d'une base dont le contenu porte le lien. Lu dans les index `links` et
/// `row_links`.
#[tauri::command]
pub async fn links_sources(
    state: State<'_, AppState>,
    page_id: String,
    row_id: Option<String>,
) -> CmdResult<Vec<inkoi_core::links::Backlink>> {
    db::read(&state, move |s| s.backlinks_of(&page_id, row_id.as_deref())).await
}

/// Aperçu enrichi d'un lien (titre, description, image…), récupéré côté Rust : pas de CORS.
#[tauri::command]
pub async fn links_preview(url: String) -> CmdResult<LinkPreview> {
    Ok(inkoi_links::fetch_preview(&url).await?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_names_keep_a_safe_extension() {
        assert!(attachment_file_name("Compte rendu.PDF").ends_with(".pdf"));
        assert!(attachment_file_name("clip.mp4").ends_with(".mp4"));
        let odd = attachment_file_name("../../etc/passwd");
        assert!(is_attachment_id(&odd), "{odd}");
        assert!(!attachment_file_name("sans-extension").contains('.'));
    }

    #[test]
    fn attachment_ids_cannot_escape_the_folder() {
        for bad in ["", "../notylus.db", "a/b.pdf", "..", ".cache", "a\\b", "x..pdf"] {
            assert!(!is_attachment_id(bad), "{bad}");
        }
        assert!(is_attachment_id("3f2a6c1e-0b7d-4c55-9a51-2d2f0c9a6b11.pdf"));
    }
}
