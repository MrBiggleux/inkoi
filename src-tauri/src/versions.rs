//! Entretien des versions des pages en tâche de fond (V1.2, ADR 0018 §3) : éclaircissement page
//! par page, puis budget de place, au démarrage et toutes les six heures. Chaque page passe par
//! une écriture courte sur l'écrivain : la saisie n'attend jamais la fin de l'entretien.
//!
//! Même rythme pour le retrait des pièces jointes mises de côté (M2.3, ADR 0020) : sans échéance
//! passée, rien n'est calculé ; sinon l'inventaire est refait une fois, sur l'écrivain.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use inkoi_core::Database;

/// Intervalle entre deux entretiens.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// Premier entretien, un peu après le démarrage (l'ouverture passe d'abord).
const FIRST: Duration = Duration::from_secs(30);
/// Versions retirées au plus par écriture quand le budget est dépassé.
const TRIM_STEP: usize = 20;

/// Lance l'entretien périodique.
pub fn spawn_maintenance(db: Arc<Database>, attachments: PathBuf) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        loop {
            let db = db.clone();
            let attachments = attachments.clone();
            let _ = tauri::async_runtime::spawn_blocking(move || {
                if let Err(e) = maintain(&db) {
                    eprintln!("entretien des versions reporté : {e}");
                }
                // Après les versions : une version retirée peut libérer un fichier, qui attendra
                // de toute façon sa mise de côté.
                if let Err(e) = db.write(|s| s.attachments_purge_due(&attachments)) {
                    eprintln!("retrait des pièces jointes reporté : {e}");
                }
            })
            .await;
            tokio::time::sleep(EVERY).await;
        }
    });
}

fn maintain(db: &Database) -> inkoi_core::Result<()> {
    let now = chrono::Utc::now();
    for page in db.read(|s| s.pages_with_versions())? {
        db.write(|s| s.thin_versions(&page, now))?;
    }
    loop {
        let report = db.write(|s| s.trim_versions_to_budget(now, TRIM_STEP))?;
        if report.removed < TRIM_STEP || report.over_budget {
            return Ok(());
        }
    }
}
