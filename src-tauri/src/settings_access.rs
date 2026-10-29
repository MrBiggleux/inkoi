//! Réglages accessibles à l'interface par `settings_get` / `settings_set`.
//!
//! Seules les clés listées ici sont lisibles et modifiables. Les autres (réglages des
//! connecteurs et leurs jetons, connecteurs activés, état de la synchronisation) passent par
//! leurs commandes dédiées, qui valident et masquent les secrets.
//! La configuration de l'IA est lisible, mais sans sa clé : l'interface reçoit `hasKey`.

use serde_json::{Map, Value};

use crate::error::Result;

pub const AI_PROVIDER_KEY: &str = "ai.provider";

/// Réglages de l'interface, sans secret.
const UI_KEYS: &[&str] = &[
    "ui.theme",
    "ui.followSystem",
    "ui.lastPage",
    "ui.systemContrast",
    "templates.user",
    "reminders.fired",
    // Suivi Jira : fréquence et notifications, puis tickets déjà vus et tâches masquées
    // (clés et titres, aucun identifiant de compte).
    "jira.watch",
    "jira.watch.state",
];

/// Vérifie qu'une clé de réglage peut être lue ou modifiée depuis l'interface.
pub fn check_key(key: &str) -> Result<()> {
    if key == AI_PROVIDER_KEY || UI_KEYS.contains(&key) {
        Ok(())
    } else {
        bail!(SettingNotAllowed, key)
    }
}

/// Configuration de l'IA telle que l'interface la voit : la clé est remplacée par `hasKey`.
pub fn redact_ai(value: Value) -> Value {
    let Value::Object(mut config) = value else {
        return value;
    };
    let has_key = matches!(config.remove("apiKey"), Some(Value::String(key)) if !key.is_empty());
    config.insert("hasKey".into(), Value::Bool(has_key));
    Value::Object(config)
}

/// Configuration de l'IA à enregistrer, à partir de celle envoyée par l'interface :
/// - `apiKey` absente ou `null` : la clé déjà enregistrée est gardée, si le fournisseur est le même ;
/// - `apiKey` vide : la clé est effacée ;
/// - `hasKey` (champ d'affichage) n'est jamais enregistré.
pub fn merge_ai(incoming: Value, stored: Option<&Value>) -> Value {
    let Value::Object(mut config) = incoming else {
        return incoming;
    };
    config.remove("hasKey");
    let provider = config.get("provider").cloned();
    match config.get("apiKey") {
        Some(Value::String(key)) if key.is_empty() => {
            // Claude exige le champ ; les API compatibles OpenAI l'acceptent absent.
            let empty = if provider.as_ref().and_then(Value::as_str) == Some("anthropic") {
                Value::String(String::new())
            } else {
                Value::Null
            };
            config.insert("apiKey".into(), empty);
        }
        Some(Value::String(_)) => {}
        _ => {
            config.remove("apiKey");
            if let Some(key) = stored_key(stored, provider.as_ref()) {
                config.insert("apiKey".into(), key);
            }
        }
    }
    Value::Object(config)
}

/// Clé enregistrée, seulement pour le même fournisseur (une clé Claude ne part pas vers un autre service).
fn stored_key(stored: Option<&Value>, provider: Option<&Value>) -> Option<Value> {
    let stored: &Map<String, Value> = stored?.as_object()?;
    if stored.get("provider") != provider {
        return None;
    }
    stored.get("apiKey").filter(|key| key.is_string()).cloned()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn seules_les_cles_de_l_interface_sont_accessibles() {
        assert!(check_key("ui.theme").is_ok());
        assert!(check_key(AI_PROVIDER_KEY).is_ok());
        assert!(check_key("jira.watch").is_ok());
        for key in [
            "connectors.config.jira",
            "connectors.enabled",
            "sync.config",
            "sync.counter",
            "inconnue",
        ] {
            assert!(check_key(key).is_err(), "{key}");
        }
    }

    #[test]
    fn la_cle_d_ia_n_est_jamais_renvoyee() {
        let shown = redact_ai(json!({ "provider": "anthropic", "apiKey": "sk-ant-secret", "model": "m" }));
        assert_eq!(shown, json!({ "provider": "anthropic", "model": "m", "hasKey": true }));
        let shown = redact_ai(json!({ "provider": "openAiCompatible", "baseUrl": "u", "model": "m", "apiKey": null }));
        assert_eq!(shown["hasKey"], json!(false));
        assert!(!shown.to_string().contains("apiKey"));
    }

    #[test]
    fn une_cle_absente_garde_celle_du_meme_fournisseur() {
        let stored = json!({ "provider": "anthropic", "apiKey": "sk-ant-secret", "model": "a" });
        let merged = merge_ai(
            json!({ "provider": "anthropic", "model": "b", "hasKey": true }),
            Some(&stored),
        );
        assert_eq!(
            merged,
            json!({ "provider": "anthropic", "model": "b", "apiKey": "sk-ant-secret" })
        );
    }

    #[test]
    fn une_cle_n_est_pas_reprise_pour_un_autre_fournisseur() {
        let stored = json!({ "provider": "anthropic", "apiKey": "sk-ant-secret" });
        let merged = merge_ai(
            json!({ "provider": "openAiCompatible", "baseUrl": "u", "model": "m" }),
            Some(&stored),
        );
        assert!(merged.get("apiKey").is_none());
    }

    #[test]
    fn une_cle_vide_efface_et_une_nouvelle_remplace() {
        let stored = json!({ "provider": "anthropic", "apiKey": "ancienne" });
        assert_eq!(
            merge_ai(json!({ "provider": "anthropic", "apiKey": "" }), Some(&stored))["apiKey"],
            json!("")
        );
        assert_eq!(
            merge_ai(json!({ "provider": "anthropic", "apiKey": "nouvelle" }), Some(&stored))["apiKey"],
            json!("nouvelle")
        );
        let stored = json!({ "provider": "openAiCompatible", "apiKey": "ancienne" });
        let merged = merge_ai(json!({ "provider": "openAiCompatible", "apiKey": "" }), Some(&stored));
        assert_eq!(merged["apiKey"], Value::Null);
    }

    #[test]
    fn ia_desactivee() {
        assert_eq!(
            merge_ai(Value::Null, Some(&json!({ "provider": "anthropic", "apiKey": "x" }))),
            Value::Null
        );
        assert_eq!(redact_ai(Value::Null), Value::Null);
    }
}
