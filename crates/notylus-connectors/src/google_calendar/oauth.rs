//! OAuth 2.0 pour les applications de bureau (« installed app ») : navigateur du système,
//! retour sur `http://127.0.0.1:<port>` (port éphémère choisi par le système) et PKCE (S256).
//!
//! Référence : <https://developers.google.com/identity/protocols/oauth2/native-app>.

use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use reqwest::Url;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use super::config::OAuthClient;
use crate::{ConnectorError, Result};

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

fn failed(message: impl Into<String>) -> ConnectorError {
    ConnectorError::Failed(message.into())
}

/// Aléa de 244 bits (deux UUID v4), en hexadécimal : admis tel quel comme `code_verifier`.
fn random() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

/// Paire PKCE : le vérificateur reste ici, seule son empreinte part dans le navigateur.
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Pkce {
    pub fn new() -> Self {
        Self::from_verifier(random())
    }

    pub fn from_verifier(verifier: String) -> Self {
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Self { verifier, challenge }
    }
}

/// Adresse de la page de consentement, ouverte dans le navigateur du système.
pub fn authorization_url(endpoints: &Endpoints, client_id: &str, redirect: &str, pkce: &Pkce, state: &str) -> String {
    let mut url = Url::parse(&endpoints.auth).expect("adresse d'autorisation valide");
    url.query_pairs_mut()
        .append_pair("client_id", client_id)
        .append_pair("redirect_uri", redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", SCOPE)
        .append_pair("code_challenge", &pkce.challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("state", state)
        // Jeton d'actualisation à chaque connexion, même si l'accès a déjà été accordé.
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent");
    url.into()
}

/// Écoute du retour de Google sur la boucle locale.
pub struct Loopback {
    listener: TcpListener,
    pub state: String,
}

impl Loopback {
    pub async fn bind() -> Result<Self> {
        // 127.0.0.1 plutôt que `localhost`, comme le recommande Google (pare-feux).
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| failed(format!("écoute locale impossible : {e}")))?;
        Ok(Self {
            listener,
            state: random(),
        })
    }

    pub fn redirect_uri(&self) -> Result<String> {
        let port = self.listener.local_addr().map_err(|e| failed(e.to_string()))?.port();
        Ok(format!("http://127.0.0.1:{port}"))
    }

    /// Attend le retour du navigateur et renvoie le code d'autorisation. Les autres requêtes
    /// (icône de l'onglet…) reçoivent une 404 ; un `state` différent est refusé.
    pub async fn code(&self, timeout: Duration) -> Result<String> {
        tokio::time::timeout(timeout, async {
            loop {
                let (socket, _) = self.listener.accept().await.map_err(|e| failed(e.to_string()))?;
                if let Some(result) = self.answer(socket).await {
                    return result;
                }
            }
        })
        .await
        .map_err(|_| failed("connexion à Google expirée : recommencez"))?
    }

    async fn answer(&self, mut socket: TcpStream) -> Option<Result<String>> {
        let mut buffer = vec![0; 8 * 1024];
        let read = socket.read(&mut buffer).await.ok()?;
        let request = String::from_utf8_lossy(&buffer[..read]);
        let target = request.split_whitespace().nth(1).unwrap_or_default();
        let url = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
        if url.path() != "/" {
            let _ = socket
                .write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await;
            return None;
        }
        let param = |name: &str| url.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned());
        let result = if param("state").as_deref() != Some(self.state.as_str()) {
            Err(failed("réponse de Google inattendue (state) : recommencez"))
        } else if let Some(code) = param("code") {
            Ok(code)
        } else {
            Err(failed(match param("error").as_deref() {
                Some("access_denied") => "accès refusé dans Google".to_owned(),
                Some(other) => format!("Google refuse la connexion ({other})"),
                None => "réponse de Google sans code".to_owned(),
            }))
        };
        let (title, text) = match &result {
            Ok(_) => (
                "Notylus est connecté à Google Agenda",
                "Vous pouvez fermer cet onglet et revenir à Notylus.",
            ),
            Err(_) => (
                "Connexion à Google Agenda interrompue",
                "Revenez à Notylus pour recommencer.",
            ),
        };
        let body = format!(
            "<!doctype html><html lang=\"fr\"><meta charset=\"utf-8\"><title>{title}</title>\
             <body style=\"font-family:system-ui,sans-serif;margin:15vh auto;max-width:32em;text-align:center\">\
             <h1>{title}</h1><p>{text}</p></body></html>"
        );
        let response = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        let _ = socket.write_all(response.as_bytes()).await;
        Some(result)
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
    Other(ConnectorError),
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
    fn pkce_s256() {
        // Exemple de la RFC 7636, annexe B.
        let pkce = Pkce::from_verifier("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk".into());
        assert_eq!(pkce.challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        let random = Pkce::new();
        assert!(random.verifier.len() >= 43 && random.verifier.len() <= 128);
    }

    #[test]
    fn adresse_de_consentement() {
        let pkce = Pkce::from_verifier("v".repeat(43));
        let url = authorization_url(
            &Endpoints::default(),
            "1-a.apps.googleusercontent.com",
            "http://127.0.0.1:4242",
            &pkce,
            "etat",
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
    }
}
