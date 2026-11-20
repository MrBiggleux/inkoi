//! OAuth 2.0 de Microsoft (plateforme d'identité, point de terminaison `common` : comptes
//! personnels et professionnels) pour une application de bureau : client public (sans secret),
//! PKCE et retour sur la boucle locale (`crate::oauth`).
//!
//! Référence : <https://learn.microsoft.com/entra/identity-platform/v2-oauth2-auth-code-flow>.

use reqwest::Url;
use serde::Deserialize;

use crate::oauth::{failed, Pkce, Service};
use crate::Result;

/// Lecture seule des carnets (`Notes.Read`), nom du compte (`User.Read`) et jeton
/// d'actualisation (`offline_access`) : rien ne peut partir vers OneNote.
pub const SCOPE: &str = "Notes.Read User.Read offline_access";

pub const MICROSOFT: Service = Service {
    provider: "Microsoft",
    name: "OneNote",
};

/// Adresses de Microsoft, remplacées par un faux serveur dans les tests.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub auth: String,
    pub token: String,
    /// Racine de Microsoft Graph (v1.0).
    pub graph: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            auth: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize".into(),
            token: "https://login.microsoftonline.com/common/oauth2/v2.0/token".into(),
            graph: "https://graph.microsoft.com/v1.0".into(),
        }
    }
}

/// Adresse de la page de connexion, ouverte dans le navigateur du système.
pub fn authorization_url(endpoints: &Endpoints, client_id: &str, redirect: &str, pkce: &Pkce, state: &str) -> String {
    let mut url = Url::parse(&endpoints.auth).expect("adresse d'autorisation valide");
    url.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("response_type", "code")
        .append_pair("response_mode", "query")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &pkce.challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        // Choix du compte à chaque connexion (personnel ou professionnel).
        .append_pair("prompt", "select_account");
    url.into()
}

#[derive(Debug, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    #[serde(default)]
    pub expires_in: Option<u64>,
    /// Microsoft en donne un nouveau à chaque renouvellement : l'ancien ne doit plus servir.
    #[serde(default)]
    pub refresh_token: Option<String>,
}

/// Échec du renouvellement : accès retiré ou expiré (il faut se reconnecter), ou autre.
#[derive(Debug)]
pub enum RefreshError {
    Revoked,
    Other(crate::Error),
}

#[derive(Debug, Default, Deserialize)]
struct TokenError {
    #[serde(default)]
    error: String,
    #[serde(default)]
    error_description: Option<String>,
}

async fn token_request(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    form: &[(&str, &str)],
) -> std::result::Result<Tokens, TokenError> {
    let response = http
        .post(&endpoints.token)
        .form(form)
        .send()
        .await
        .map_err(|e| TokenError {
            error: "unreachable".into(),
            error_description: Some(e.to_string()),
        })?;
    if response.status().is_success() {
        return response.json::<Tokens>().await.map_err(|e| TokenError {
            error: "invalid_response".into(),
            error_description: Some(e.to_string()),
        });
    }
    Err(response.json::<TokenError>().await.unwrap_or_default())
}

fn describe(error: &TokenError) -> String {
    // Description de Microsoft : « AADSTS700016: Application with identifier … », première ligne.
    let detail = error
        .error_description
        .as_deref()
        .and_then(|d| d.lines().next())
        .unwrap_or_default();
    match error.error.as_str() {
        "unreachable" => "Microsoft injoignable : vérifiez la connexion".into(),
        "invalid_client" | "unauthorized_client" => {
            format!("Microsoft refuse l'identifiant d'application : vérifiez-le ({detail})")
        }
        other if detail.is_empty() => format!("Microsoft refuse la connexion ({other})"),
        other => format!("Microsoft refuse la connexion ({other} : {detail})"),
    }
}

/// Échange le code d'autorisation (avec le vérificateur PKCE) contre les jetons.
pub async fn exchange_code(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    client_id: &str,
    code: &str,
    verifier: &str,
    redirect: &str,
) -> Result<Tokens> {
    let form = [
        ("client_id", client_id),
        ("grant_type", "authorization_code"),
        ("scope", SCOPE),
        ("code", code),
        ("code_verifier", verifier),
        ("redirect_uri", redirect),
    ];
    token_request(http, endpoints, &form)
        .await
        .map_err(|error| failed(describe(&error)))
}

/// Nouveau jeton d'accès (et nouveau jeton d'actualisation) à partir du jeton d'actualisation.
pub async fn refresh(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    client_id: &str,
    refresh_token: &str,
) -> std::result::Result<Tokens, RefreshError> {
    let form = [
        ("client_id", client_id),
        ("grant_type", "refresh_token"),
        ("scope", SCOPE),
        ("refresh_token", refresh_token),
    ];
    token_request(http, endpoints, &form)
        .await
        .map_err(|error| match error.error.as_str() {
            // Accès retiré dans le compte, jeton expiré (90 jours sans usage)…
            "invalid_grant" | "interaction_required" => RefreshError::Revoked,
            _ => RefreshError::Other(failed(describe(&error))),
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_de_connexion() {
        let pkce = Pkce::from_verifier("v".repeat(43));
        let url = authorization_url(
            &Endpoints::default(),
            "00000000-0000-0000-0000-000000000001",
            "http://127.0.0.1:4242",
            &pkce,
            "etat",
        );
        let url = Url::parse(&url).unwrap();
        assert_eq!(url.host_str(), Some("login.microsoftonline.com"));
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs["redirect_uri"], "http://127.0.0.1:4242");
        assert_eq!(pairs["scope"], SCOPE);
        assert!(pairs["scope"].contains("Notes.Read") && !pairs["scope"].contains("ReadWrite"));
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert!(!url.as_str().contains(&pkce.verifier));
    }
}
