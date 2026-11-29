//! OAuth 2.0 de Google pour les applications de bureau (« installed app ») : PKCE et retour sur
//! la boucle locale viennent de `crate::oauth`, communs aux connecteurs.
//!
//! Référence : <https://developers.google.com/identity/protocols/oauth2/native-app>.

use reqwest::Url;
use serde::Deserialize;

use super::config::OAuthClient;
use crate::oauth::Service;
use crate::{Error, Result};

/// Lecture seule des agendas : rien ne peut partir vers Google.
pub const SCOPE: &str = "https://www.googleapis.com/auth/calendar.readonly";

/// Adresses des services de Google, remplacées par un faux serveur dans les tests.
#[derive(Debug, Clone)]
pub struct Endpoints {
    pub auth: String,
    pub token: String,
    pub revoke: String,
    /// Racine de l'API Google Agenda v3.
    pub api: String,
    /// Origine des adresses iCal secrètes.
    pub ical: String,
}

impl Default for Endpoints {
    fn default() -> Self {
        Self {
            auth: "https://accounts.google.com/o/oauth2/v2/auth".into(),
            token: "https://oauth2.googleapis.com/token".into(),
            revoke: "https://oauth2.googleapis.com/revoke".into(),
            api: "https://www.googleapis.com/calendar/v3".into(),
            ical: "https://calendar.google.com".into(),
        }
    }
}

fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

pub use crate::oauth::Pkce;

const GOOGLE: Service = Service {
    provider: "Google",
    name: "Google Agenda",
};

/// Adresse de la page de consentement, ouverte dans le navigateur du système.
///
/// `login_hint` : adresse d'un compte à reconnecter, que Google propose d'emblée. Sans elle,
/// Google fait choisir le compte (`select_account`) : c'est ce qui permet d'en ajouter un autre
/// que celui de la session du navigateur.
pub fn authorization_url(
    endpoints: &Endpoints,
    client_id: &str,
    redirect: &str,
    pkce: &Pkce,
    state: &str,
    login_hint: Option<&str>,
) -> String {
    let mut url = Url::parse(&endpoints.auth).expect("adresse d'autorisation valide");
    {
        let mut query = url.query_pairs_mut();
        query
            .append_pair("client_id", client_id)
            .append_pair("redirect_uri", redirect)
            .append_pair("response_type", "code")
            .append_pair("scope", SCOPE)
            .append_pair("code_challenge", &pkce.challenge)
            .append_pair("code_challenge_method", "S256")
            .append_pair("state", state)
            // Jeton d'actualisation à chaque connexion (`consent`), même si l'accès a déjà été
            // accordé.
            .append_pair("access_type", "offline");
        match login_hint {
            Some(email) => query.append_pair("prompt", "consent").append_pair("login_hint", email),
            None => query.append_pair("prompt", "select_account consent"),
        };
    }
    url.into()
}

/// Écoute du retour de Google sur la boucle locale (`crate::oauth::Loopback`).
pub struct Loopback;

impl Loopback {
    pub async fn bind() -> Result<crate::oauth::Loopback> {
        crate::oauth::Loopback::bind(GOOGLE).await
    }
}

#[derive(Debug, Deserialize)]
pub struct Tokens {
    pub access_token: String,
    #[serde(default)]
    pub expires_in: Option<u64>,
    #[serde(default)]
    pub refresh_token: Option<String>,
}

/// Échec du renouvellement : jeton révoqué ou expiré (il faut se reconnecter), ou autre.
#[derive(Debug)]
pub enum RefreshError {
    Revoked,
    Other(Error),
}

#[derive(Debug, Default, Deserialize)]
struct TokenError {
    #[serde(default)]
    error: String,
    #[serde(default)]
    error_description: Option<String>,
}

/// `client_secret` est facultatif pour Google (client public), envoyé seulement s'il est connu.
fn with_client<'a>(client: &'a OAuthClient, mut form: Vec<(&'a str, &'a str)>) -> Vec<(&'a str, &'a str)> {
    form.push(("client_id", &client.id));
    if !client.secret.is_empty() {
        form.push(("client_secret", &client.secret));
    }
    form
}

async fn token_request(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    form: &[(&str, &str)],
) -> std::result::Result<Tokens, (reqwest::StatusCode, TokenError)> {
    let response = http.post(&endpoints.token).form(form).send().await.map_err(|e| {
        (
            reqwest::StatusCode::SERVICE_UNAVAILABLE,
            TokenError {
                error: "unreachable".into(),
                error_description: Some(e.to_string()),
            },
        )
    })?;
    let status = response.status();
    if status.is_success() {
        return response.json::<Tokens>().await.map_err(|e| {
            (
                status,
                TokenError {
                    error: "invalid_response".into(),
                    error_description: Some(e.to_string()),
                },
            )
        });
    }
    Err((status, response.json::<TokenError>().await.unwrap_or_default()))
}

fn describe(error: &TokenError) -> String {
    match error.error.as_str() {
        "unreachable" => "Google injoignable : vérifiez la connexion".into(),
        "invalid_client" => "Google refuse l'identifiant client : vérifiez l'identifiant et le code secret".into(),
        other => match &error.error_description {
            Some(description) => format!("Google refuse la connexion ({other} : {description})"),
            None => format!("Google refuse la connexion ({other})"),
        },
    }
}

/// Échange le code d'autorisation (avec le vérificateur PKCE) contre les jetons.
pub async fn exchange_code(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    client: &OAuthClient,
    code: &str,
    verifier: &str,
    redirect: &str,
) -> Result<Tokens> {
    let form = with_client(
        client,
        vec![
            ("grant_type", "authorization_code"),
            ("code", code),
            ("code_verifier", verifier),
            ("redirect_uri", redirect),
        ],
    );
    token_request(http, endpoints, &form)
        .await
        .map_err(|(_, error)| failed(describe(&error)))
}

/// Nouveau jeton d'accès à partir du jeton d'actualisation.
pub async fn refresh(
    http: &reqwest::Client,
    endpoints: &Endpoints,
    client: &OAuthClient,
    refresh_token: &str,
) -> std::result::Result<Tokens, RefreshError> {
    let form = with_client(
        client,
        vec![("grant_type", "refresh_token"), ("refresh_token", refresh_token)],
    );
    token_request(http, endpoints, &form)
        .await
        .map_err(|(_, error)| match error.error.as_str() {
            // Accès retiré dans le compte Google, jeton expiré (projet en mode « test » : 7 jours)…
            "invalid_grant" => RefreshError::Revoked,
            _ => RefreshError::Other(failed(describe(&error))),
        })
}

/// Révoque le jeton chez Google (déconnexion). Un jeton déjà invalide n'est pas une erreur.
pub async fn revoke(http: &reqwest::Client, endpoints: &Endpoints, token: &str) -> Result<()> {
    let response = http
        .post(&endpoints.revoke)
        .form(&[("token", token)])
        .send()
        .await
        .map_err(|e| failed(format!("Google injoignable : {e}")))?;
    let status = response.status();
    if status.is_success() || status == reqwest::StatusCode::BAD_REQUEST {
        Ok(())
    } else {
        Err(failed(format!("Google a répondu {status} à la révocation")))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adresse_de_consentement() {
        let pkce = Pkce::from_verifier("v".repeat(43));
        let url = authorization_url(
            &Endpoints::default(),
            "1-a.apps.googleusercontent.com",
            "http://127.0.0.1:4242",
            &pkce,
            "etat",
            None,
        );
        let url = Url::parse(&url).unwrap();
        assert_eq!(url.host_str(), Some("accounts.google.com"));
        let pairs: std::collections::HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(pairs["redirect_uri"], "http://127.0.0.1:4242");
        assert_eq!(pairs["scope"], SCOPE);
        assert_eq!(pairs["code_challenge_method"], "S256");
        assert_eq!(pairs["code_challenge"], pkce.challenge);
        assert_eq!(pairs["state"], "etat");
        assert!(!url.as_str().contains(&pkce.verifier));
        // Ajout d'un compte : Google fait choisir lequel, et redonne un jeton d'actualisation.
        assert_eq!(pairs["prompt"], "select_account consent");
        assert!(!pairs.contains_key("login_hint"));

        // Reconnexion d'un compte de la liste : il est proposé d'emblée.
        let url = authorization_url(
            &Endpoints::default(),
            "1-a.apps.googleusercontent.com",
            "http://127.0.0.1:4242",
            &pkce,
            "etat",
            Some("camille@gmail.com"),
        );
        let pairs: std::collections::HashMap<_, _> = Url::parse(&url).unwrap().query_pairs().into_owned().collect();
        assert_eq!(pairs["prompt"], "consent");
        assert_eq!(pairs["login_hint"], "camille@gmail.com");
    }
}
