//! Connecteurs propres à Inkoi, et registre de l'application.
//!
//! Le contrat (`Connector`, manifeste, registre, erreurs codées) et les connecteurs communs à
//! la suite (Jira, Confluence, webhooks) viennent du kit du Bestiaire (`bestiaire-connectors`,
//! sous-module `vendor/bestiaire`, docs/ARCHITECTURE.md). Restent ici ceux qui ne servent qu'à
//! Inkoi : l'import depuis **Notion** et **OneNote** (ils écrivent des pages, donc dépendent de
//! `inkoi-core`) et
//! **Google Agenda** (connexion OAuth, cache des évènements pour l'agenda d'Inkoi). **GitHub**
//! est celui du kit, réglé pour Inkoi (portées, connexion par code) dans [`github`].

pub mod ai_tools;
pub mod craft;
pub mod github;
pub mod github_offline;
pub mod google_calendar;
pub mod mcp;
pub mod notion;
pub mod oauth;
pub mod onenote;

use std::fmt;
use std::sync::Arc;

pub use bestiaire_connectors::*;
use bestiaire_net::ClientConfig;

pub use github::InkoiGitHub;
pub use google_calendar::GoogleCalendarConnector;
pub use notion::NotionConnector;
pub use onenote::OneNoteConnector;

/// Paramètre invalide, avec un message destiné au journal (Notion, Google Agenda).
pub(crate) fn invalid_input(detail: impl fmt::Display) -> Error {
    Error::new(ErrorCode::InvalidInput).detail(detail)
}

/// Registre d'Inkoi : connecteurs du kit (webhook, Jira, Confluence, GitHub) et ceux d'Inkoi
/// (Google Agenda, Notion), tous désactivés. `client` : identité de l'application (user agent)
/// et délais des connecteurs du kit.
pub fn registry(client: &ClientConfig) -> ConnectorRegistry {
    let mut registry = ConnectorRegistry::default();
    registry.register(Arc::new(WebhookConnector::new(client.clone())));
    registry.register(Arc::new(JiraConnector::new(client.clone())));
    registry.register(Arc::new(ConfluenceConnector::new(client.clone())));
    registry.register(Arc::new(InkoiGitHub::new(client.clone())));
    registry.register(Arc::new(GoogleCalendarConnector::new()));
    registry.register(Arc::new(NotionConnector::new()));
    registry.register(Arc::new(mcp::McpConnector::new()));
    registry
}

/// Réglages enregistrés avant le kit du Bestiaire : un site Jira ou Confluence était joint sur
/// n'importe quel réseau, **Cloud compris** (derrière un proxy d'entreprise comme Zscaler,
/// l'adresse publique du site se résout en adresse privée). Il garde cet accès
/// (`localNetwork: true`) tant que l'utilisateur ne l'a pas retiré ; un site ajouté ensuite le
/// déclare lui-même. Les réglages enregistrés depuis portent toujours `localNetwork` et ne
/// changent pas.
pub fn migrate_config(id: &str, config: &mut serde_json::Value) {
    if !matches!(id, "jira" | "confluence") {
        return;
    }
    let Some(sites) = config.get_mut("sites").and_then(serde_json::Value::as_array_mut) else {
        return;
    };
    for site in sites.iter_mut().filter_map(serde_json::Value::as_object_mut) {
        if !site.contains_key("localNetwork") {
            site.insert("localNetwork".into(), true.into());
        }
    }
}

/// Vérification commune aux tests des imports par l'API.
#[cfg(test)]
pub(crate) mod import_check {
    use inkoi_core::import::{write_pages, ImportFolder, ImportedPage};
    use inkoi_core::store::SqliteStore;
    use inkoi_core::{ydoc, ATTACHMENT_IMAGE_SCHEMA};

    /// Vraie capture portant une position GPS, un appareil, un auteur (suite partagée du nettoyage
    /// des métadonnées, `inkoi-core/tests/fixtures/image_metadata/`), et ce qu'il doit en rester.
    pub(crate) const GPS_PNG: &[u8] = include_bytes!("../../inkoi-core/tests/fixtures/image_metadata/capture-gps.png");
    const CLEAN_PNG: &[u8] = include_bytes!("../../inkoi-core/tests/fixtures/image_metadata/attendu/capture-gps.png");

    /// L'image téléchargée est enregistrée sans ses métadonnées (ADR 0020 §2) : mêmes octets que
    /// la sortie attendue, plus aucune trace de l'appareil ni de l'auteur.
    pub(crate) fn cleaned(dir: &std::path::Path, id: &str) {
        let written = std::fs::read(dir.join(id)).unwrap();
        assert!(written == CLEAN_PNG, "{id} : octets différents de la sortie attendue");
        let text = String::from_utf8_lossy(&written);
        assert!(!text.contains("Fairphone") && !text.contains("Camille"), "{id}");
    }

    /// Écrit les pages comme le fait la commande de l'import, puis vérifie que `id`, qui cite une
    /// image en pièce jointe, a pris le schéma 2 et que son journal part au format 2. Les deux sont
    /// posés par le cœur à l'écriture (ADR 0020 §2) : l'importeur ne les règle pas lui-même.
    pub(crate) fn schema_2(pages: Vec<ImportedPage>, id: &str) {
        let store = SqliteStore::open_in_memory().unwrap();
        let folder = ImportFolder {
            title: "Import",
            icon: "📥",
            space: None,
        };
        store.transaction(|s| write_pages(s, pages, folder)).unwrap();
        let page = store.get_page(id).unwrap();
        assert_eq!(page.schema, ATTACHMENT_IMAGE_SCHEMA, "{}", page.title);
        store.doc_state(id).unwrap();
        let push = store
            .doc_pushes()
            .unwrap()
            .into_iter()
            .find(|push| push.page_id == id)
            .expect("différence à publier");
        assert_eq!(push.format, ydoc::ATTACHMENT_IMAGE_UPDATE_FORMAT, "{}", page.title);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bestiaire_net::AppIdentity;

    /// Outils de l'IA (C4b.1) : chaque lecture listée existe chez son connecteur (une faute de
    /// frappe ferait d'une lecture une écriture, ou l'inverse) ; tout le reste demande confirmation.
    #[test]
    fn lectures_des_outils_ia_connues_des_manifestes() {
        let mut registry = registry(&ClientConfig::new(AppIdentity::new("Inkoi", "0.1.0")));
        for id in registry.list().into_iter().map(|c| c.manifest.id).collect::<Vec<_>>() {
            registry.set_enabled(&id, true).unwrap();
        }
        let list = registry.list();
        for (connector, actions) in ai_tools::READS {
            let manifest = &list.iter().find(|c| c.manifest.id == *connector).unwrap().manifest;
            for action in *actions {
                assert!(
                    manifest.actions.iter().any(|a| a.id == *action),
                    "{connector}::{action} absente du manifeste"
                );
            }
        }
        let tools = ai_tools::catalog(&list);
        assert!(tools.iter().any(|t| t.name == "jira__transition" && t.write));
        assert!(tools.iter().any(|t| t.name == "github__issues" && !t.write));
        assert!(tools.iter().all(|t| !ai_tools::HIDDEN.contains(&t.action.as_str())));
    }

    #[test]
    fn connecteurs_d_inkoi_et_du_kit() {
        let mut registry = registry(&ClientConfig::new(AppIdentity::new("Inkoi", "0.1.0")));
        let ids: Vec<_> = registry.list().into_iter().map(|c| c.manifest.id).collect();
        assert_eq!(
            ids,
            [
                "confluence",
                "github",
                "google-calendar",
                "jira",
                "mcp",
                "notion",
                "webhook"
            ]
        );
        // Tous désactivés par défaut.
        assert!(registry.list().iter().all(|c| !c.enabled));
        assert_eq!(
            registry.set_enabled("nope", true).unwrap_err().code,
            ErrorCode::UnknownConnector
        );
    }

    #[test]
    fn les_sites_d_avant_le_kit_gardent_le_reseau_local_cloud_compris() {
        let mut old = serde_json::json!({ "sites": [
            { "id": "dc", "baseUrl": "https://jira.interne", "deployment": "server", "auth": { "type": "none" } },
            { "id": "cloud", "baseUrl": "https://acme.atlassian.net", "auth": { "type": "none" } },
            { "id": "neuf", "baseUrl": "https://jira2.interne", "deployment": "server", "localNetwork": false,
              "auth": { "type": "none" } }
        ] });
        migrate_config("jira", &mut old);
        let flags: Vec<_> = old["sites"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["localNetwork"].clone())
            .collect();
        // Cloud compris (Zscaler) ; un site enregistré depuis le kit garde son choix.
        assert_eq!(flags, [true, true, false]);
        let mut other = serde_json::json!({ "sites": [{ "deployment": "server" }] });
        migrate_config("google-calendar", &mut other);
        assert!(other["sites"][0].get("localNetwork").is_none());
    }
}
