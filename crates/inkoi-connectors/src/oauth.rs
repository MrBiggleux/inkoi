//! OAuth 2.0 des applications de bureau, commun aux connecteurs (Google Agenda, OneNote) :
//! PKCE (S256) et retour du navigateur du système sur `http://127.0.0.1:<port>` (port éphémère
//! choisi par le système). Le reste (adresses, portée, échange du code) est propre à chaque
//! fournisseur.

use std::time::Duration;

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use reqwest::Url;
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::{Error, Result};

/// Fournisseur et service, pour les messages et la page affichée dans le navigateur.
#[derive(Debug, Clone, Copy)]
pub struct Service {
    /// « Google », « Microsoft ».
    pub provider: &'static str,
    /// « Google Agenda », « OneNote ».
    pub name: &'static str,
}

pub(crate) fn failed(message: impl Into<String>) -> Error {
    Error::failed(message.into())
}

/// Aléa de 244 bits (deux UUID v4), en hexadécimal : admis tel quel comme `code_verifier`.
pub fn random() -> String {
    format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple())
}

/// Paire PKCE : le vérificateur reste ici, seule son empreinte part dans le navigateur.
pub struct Pkce {
    pub verifier: String,
    pub challenge: String,
}

impl Default for Pkce {
    fn default() -> Self {
        Self::new()
    }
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

/// Écoute du retour du fournisseur sur la boucle locale.
pub struct Loopback {
    listener: TcpListener,
    pub state: String,
    service: Service,
}

impl Loopback {
    pub async fn bind(service: Service) -> Result<Self> {
        // 127.0.0.1 plutôt que `localhost`, comme le recommandent Google et Microsoft.
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .map_err(|e| failed(format!("écoute locale impossible : {e}")))?;
        Ok(Self {
            listener,
            state: random(),
            service,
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
        .map_err(|_| failed(format!("connexion à {} expirée : recommencez", self.service.provider)))?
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
        let Service { provider, name } = self.service;
        let result = if param("state").as_deref() != Some(self.state.as_str()) {
            Err(failed(format!(
                "réponse de {provider} inattendue (state) : recommencez"
            )))
        } else if let Some(code) = param("code") {
            Ok(code)
        } else {
            Err(failed(match param("error").as_deref() {
                Some("access_denied") => format!("accès refusé dans {provider}"),
                Some(other) => format!("{provider} refuse la connexion ({other})"),
                None => format!("réponse de {provider} sans code"),
            }))
        };
        let (title, text) = match &result {
            Ok(_) => (
                format!("Inkoi est connecté à {name}"),
                "Vous pouvez fermer cet onglet et revenir à Inkoi.",
            ),
            Err(_) => (
                format!("Connexion à {name} interrompue"),
                "Revenez à Inkoi pour recommencer.",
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
}
