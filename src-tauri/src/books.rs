//! Export des livres (L1.5, ADR 0016) : assemblage depuis la base puis composition par Typst
//! (`inkoi_book`), hors du fil de l'interface.
//!
//! L'avancement part vers l'interface par l'événement `inkoi://book-progress` ; une demande
//! annulée (`books_cancel`) s'arrête entre deux parties, ou rend `cancelled` dès la fin de la
//! composition, qui ne s'interrompt pas. Le PDF et l'EPUB (L1.6) sont rendus en binaire brut :
//! l'interface les enregistre ensuite à l'emplacement choisi dans « Enregistrer sous »
//! (`files_write`).

use std::collections::HashSet;
use std::sync::Mutex;

use inkoi_book::cards::Texts;
use inkoi_book::compose::{compose, Output};
use inkoi_book::convert::Assets;
use inkoi_book::figures::{BookFigure, Rendered};
use inkoi_book::model::{Book, Labels};
use inkoi_book::{assemble, AssembleOptions, BookError};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::error::{Error, Result as CmdResult};
use crate::{db, AppState};

/// Demandes d'export annulées, en attente d'être vues par leur fil.
#[derive(Default)]
pub struct Books {
    cancelled: Mutex<HashSet<String>>,
}

impl Books {
    fn cancel(&self, op_id: &str) {
        self.cancelled
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(op_id.to_owned());
    }
    fn is_cancelled(&self, op_id: &str) -> bool {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).contains(op_id)
    }
    fn finish(&self, op_id: &str) {
        self.cancelled.lock().unwrap_or_else(|e| e.into_inner()).remove(op_id);
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BookRequest {
    op_id: String,
    book_id: String,
    /// Langue de l'interface, si le livre n'en déclare pas.
    language: String,
    /// « Table des matières » dans la langue de l'interface.
    contents_label: String,
    /// « Sans titre » : source d'une citation dont la page n'a pas de nom.
    #[serde(default)]
    untitled_label: String,
    /// Mots et formats des dates et des cartes, dans la langue du livre (#718).
    texts: Texts,
    /// Tableaux blancs, diagrammes et dessins du livre, rendus par l'interface d'après `books_figures`.
    #[serde(default)]
    figures: Option<Rendered>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressEvent<'a> {
    op_id: &'a str,
    /// `assemble` (parties lues), `compose`, puis `done`.
    step: &'a str,
    done: usize,
    total: usize,
}

fn book_error(e: BookError) -> Error {
    match e {
        BookError::Core(e) => e.into(),
        BookError::NotABook(id) => err!(InvalidInput).detail(format!("{id} : pas un livre")),
        BookError::FiguresChanged => err!(BookFiguresChanged),
        BookError::Cancelled => err!(Cancelled),
        BookError::Compose(detail) => err!(BookCompose).detail(detail),
    }
}

/// Lecteur de pièces jointes des livres : octets du fichier `id` du dossier des pièces jointes,
/// `None` s'il est absent. L'identifiant est vérifié : jamais un chemin hors de ce dossier.
fn attachment_reader(app: &AppHandle) -> CmdResult<impl Fn(&str) -> Option<Vec<u8>> + Send + 'static> {
    let attachments = crate::commands::attachments_dir(app)?;
    Ok(move |id: &str| {
        inkoi_core::is_attachment_id(id)
            .then(|| std::fs::read(attachments.join(id)).ok())
            .flatten()
    })
}

/// Assemble le livre puis le rend par `render` (composition Typst ou EPUB), hors du fil de
/// l'interface, avec l'avancement et l'annulation de `op_id`. Les images des documents rangées en
/// pièces jointes (ADR 0020) sont lues sur le disque pendant l'assemblage.
async fn run<T: Send + 'static>(
    app: AppHandle,
    state: &AppState,
    request: BookRequest,
    render: impl FnOnce(Book, Assets, &str) -> Result<T, BookError> + Send + 'static,
) -> CmdResult<T> {
    let BookRequest {
        op_id,
        book_id,
        language,
        contents_label,
        untitled_label,
        texts,
        figures,
    } = request;
    let options = AssembleOptions {
        fallback_language: language,
        labels: Labels {
            contents: contents_label,
        },
        untitled: untitled_label,
        texts,
        figures,
    };
    let emit = {
        let app = app.clone();
        let op_id = op_id.clone();
        move |step: &str, done: usize, total: usize| {
            let _ = app.emit(
                "inkoi://book-progress",
                ProgressEvent {
                    op_id: &op_id,
                    step,
                    done,
                    total,
                },
            );
        }
    };
    let read_attachment = attachment_reader(&app)?;
    let assembled = {
        let (app, op_id, book_id, emit) = (app.clone(), op_id.clone(), book_id.clone(), emit.clone());
        db::read(state, move |store| {
            let cancelled = || app.state::<AppState>().books.is_cancelled(&op_id);
            Ok(assemble(
                store,
                &book_id,
                &options,
                &read_attachment,
                &|done, total| emit("assemble", done, total),
                &cancelled,
            ))
        })
        .await?
    };
    let (book, assets) = assembled.map_err(book_error)?;
    emit("compose", 0, 1);
    let rendered = db::blocking(app, move |_| render(book, assets, &book_id).map_err(book_error)).await?;
    if state.books.is_cancelled(&op_id) {
        return Err(err!(Cancelled));
    }
    emit("done", 1, 1);
    Ok(rendered)
}

/// Tableaux blancs, diagrammes et dessins du livre (#700, #709), que l'interface rend en images
/// avant un aperçu ou un export, et citations dont le bloc manque.
#[tauri::command]
pub async fn books_figures(state: State<'_, AppState>, book_id: String) -> CmdResult<Vec<BookFigure>> {
    db::read(&state, move |store| Ok(inkoi_book::figures::figures(store, &book_id)))
        .await?
        .map_err(book_error)
}

/// Composition Typst (PDF ou aperçu).
fn typst(output: Output) -> impl FnOnce(Book, Assets, &str) -> Result<inkoi_book::Composed, BookError> + Send {
    move |book, assets, id| compose(&book, assets, output, id)
}

/// PDF du livre, en binaire brut.
#[tauri::command]
pub async fn books_export_pdf(
    app: AppHandle,
    state: State<'_, AppState>,
    request: BookRequest,
) -> CmdResult<tauri::ipc::Response> {
    let op_id = request.op_id.clone();
    let result = run(app, &state, request, typst(Output::Pdf)).await;
    state.books.finish(&op_id);
    let pdf = result?.pdf.ok_or(err!(Internal))?;
    Ok(tauri::ipc::Response::new(pdf))
}

/// EPUB 3 du livre (L1.6), en binaire brut : même assemblage que le PDF, aucune composition.
#[tauri::command]
pub async fn books_export_epub(
    app: AppHandle,
    state: State<'_, AppState>,
    request: BookRequest,
) -> CmdResult<tauri::ipc::Response> {
    let op_id = request.op_id.clone();
    let result = run(app, &state, request, |book, assets, id| {
        inkoi_book::epub::epub(&book, assets, id, chrono::Utc::now())
    })
    .await;
    state.books.finish(&op_id);
    Ok(tauri::ipc::Response::new(result?))
}

/// Aperçu : les premières pages du livre en SVG, et le nombre total de pages.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BookPreview {
    pages: usize,
    svg: Vec<String>,
}

#[tauri::command]
pub async fn books_preview(
    app: AppHandle,
    state: State<'_, AppState>,
    request: BookRequest,
    count: usize,
) -> CmdResult<BookPreview> {
    let op_id = request.op_id.clone();
    let result = run(app, &state, request, typst(Output::Preview(count.clamp(1, 12)))).await;
    state.books.finish(&op_id);
    let composed = result?;
    Ok(BookPreview {
        pages: composed.pages,
        svg: composed.previews,
    })
}

/// Livre de recettes en PDF (D7.8), en binaire brut : fiches préparées par l'interface, photos
/// incorporées ou lues dans les pièces jointes, composition Typst hors du fil de l'interface.
#[tauri::command]
pub async fn books_export_recipes(
    app: AppHandle,
    request: inkoi_book::recipes::RecipeBook,
) -> CmdResult<tauri::ipc::Response> {
    let read = attachment_reader(&app)?;
    let pdf = db::blocking(app, move |_| {
        let (book, assets) = inkoi_book::recipes::assemble_recipes(&request, &read);
        let composed = compose(&book, assets, Output::Pdf, "recettes").map_err(book_error)?;
        composed.pdf.ok_or(err!(Internal))
    })
    .await?;
    Ok(tauri::ipc::Response::new(pdf))
}

/// Interrompt un export ou un aperçu en cours.
#[tauri::command]
pub async fn books_cancel(state: State<'_, AppState>, op_id: String) -> CmdResult<()> {
    state.books.cancel(&op_id);
    Ok(())
}
