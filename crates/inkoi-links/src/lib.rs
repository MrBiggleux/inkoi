//! Aperçus enrichis des liens : titre, description, image, site et icône d'une page web.
//!
//! La récupération se fait côté Rust (pas de restriction CORS, contrairement au
//! navigateur) avec des garde-fous : http(s) uniquement, internet public seulement (ni
//! l'ordinateur, ni le réseau local : `bestiaire-net` du kit), délai court, taille lue limitée et arrêt
//! dès la fin de l'en-tête HTML, seul utile ici.

mod oembed;
mod parse;
pub mod recipe;

use std::time::Duration;

use bestiaire_net::ssrf::{check_url, Scope};
use bestiaire_net::{AppIdentity, ClientConfig, ErrorCode, RetryPolicy};
use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, CONTENT_TYPE};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use parse::parse_preview;

/// Taille maximale lue : l'en-tête d'une page tient presque toujours dans quelques dizaines de Ko.
const MAX_BYTES: usize = 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(8);
const USER_AGENT: &str = "Mozilla/5.0 (compatible; Inkoi/0.2; +https://github.com/MrBiggleux/inkoi)";

#[derive(Debug, Error)]
pub enum LinkError {
    #[error("adresse invalide : {0}")]
    InvalidUrl(String),
    /// Ordinateur local, réseau privé, adresse réservée : jamais d'aperçu (protection SSRF).
    #[error("adresse locale ou privée refusée")]
    NotPublic,
    #[error("la page a répondu {0}")]
    Status(u16),
    #[error("page inaccessible : {0}")]
    Http(#[from] reqwest::Error),
    /// Client HTTP impossible à construire (TLS…).
    #[error("{0}")]
    Net(bestiaire_net::Error),
    /// La page ne publie pas de recette structurée (schema.org `Recipe`, D7.7).
    #[error("aucune recette structurée dans la page")]
    NoRecipe,
    /// Le fichier attendu n'est pas une image.
    #[error("ce n'est pas une image")]
    NotAnImage,
    /// Fichier plus lourd que la limite.
    #[error("fichier trop lourd")]
    TooLarge,
}

pub type Result<T> = std::result::Result<T, LinkError>;

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkPreview {
    /// Adresse finale, après redirections.
    pub url: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    pub site_name: Option<String>,
    pub favicon: Option<String>,
    /// Type Open Graph (`article`, `video.other`…).
    pub kind: Option<String>,
}

/// Complète une adresse saisie à la main (`exemple.fr` → `https://exemple.fr/`)
/// et refuse tout ce qui n'est pas du web (`file:`, `javascript:`…).
pub fn normalize_url(input: &str) -> Result<Url> {
    let trimmed = input.trim();
    let candidate = if trimmed.contains("://") {
        trimmed.to_owned()
    } else {
        format!("https://{trimmed}")
    };
    let url = Url::parse(&candidate).map_err(|_| LinkError::InvalidUrl(trimmed.to_owned()))?;
    match (url.scheme(), url.host_str()) {
        ("http" | "https", Some(host)) if !host.is_empty() => Ok(url),
        _ => Err(LinkError::InvalidUrl(trimmed.to_owned())),
    }
}

/// Adresse saisie, complétée et réservée à l'internet public (protection SSRF).
pub(crate) fn public_url(input: &str) -> Result<Url> {
    let url = normalize_url(input)?;
    check_url(&url, Scope::Public).map_err(|e| match e.code {
        ErrorCode::Blocked => LinkError::NotPublic,
        _ => LinkError::InvalidUrl(input.trim().to_owned()),
    })?;
    Ok(url)
}

/// Client du kit, limité à l'internet public (résolution DNS et redirections vérifiées) ; une
/// lecture de page ne se répète pas : aucune reprise.
pub(crate) fn public_client(timeout: Duration) -> Result<bestiaire_net::HttpClient> {
    ClientConfig::new(AppIdentity::new("Inkoi", env!("CARGO_PKG_VERSION")))
        .timeout(timeout)
        .retry(RetryPolicy::NONE)
        .build_with(|builder| builder.user_agent(USER_AGENT))
        .map_err(LinkError::Net)
}

/// Télécharge le début de la page et en extrait l'aperçu.
pub async fn fetch_preview(input: &str) -> Result<LinkPreview> {
    let url = public_url(input)?;
    let client = public_client(TIMEOUT)?;
    let client = client.reqwest();

    // Vidéo, musique : l'API oEmbed du site est plus fiable que sa page (souvent protégée contre les robots).
    if let Some(endpoint) = oembed::endpoint(&url) {
        if let Ok(preview) = oembed::fetch(client, &endpoint, &url).await {
            return Ok(preview);
        }
    }

    let mut response = client
        .get(url)
        .header(ACCEPT, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5")
        .header(ACCEPT_LANGUAGE, "fr,en;q=0.8")
        .send()
        .await?;
    let final_url = response.url().clone();
    if !response.status().is_success() {
        return Err(LinkError::Status(response.status().as_u16()));
    }

    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_ascii_lowercase();
    if content_type.starts_with("image/") {
        return Ok(file_preview(&final_url, true));
    }
    if !content_type.is_empty() && !content_type.contains("html") {
        return Ok(file_preview(&final_url, false));
    }

    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        body.extend_from_slice(&chunk);
        if body.len() >= MAX_BYTES || contains_head_end(&body) {
            break;
        }
    }
    body.truncate(MAX_BYTES);
    Ok(parse_preview(&final_url, &decode(&body, &content_type)))
}

/// Aperçu d'un fichier (image, PDF…) : son nom sert de titre.
fn file_preview(url: &Url, is_image: bool) -> LinkPreview {
    let name = url
        .path_segments()
        .and_then(|mut s| s.next_back())
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    LinkPreview {
        url: url.to_string(),
        title: name,
        image: is_image.then(|| url.to_string()),
        site_name: url.host_str().map(parse::display_host),
        ..Default::default()
    }
}

fn contains_head_end(body: &[u8]) -> bool {
    body.windows(7).any(|w| w.eq_ignore_ascii_case(b"</head>"))
}

/// Décode en UTF-8, ou en Latin-1 / Windows-1252 si la page l'annonce.
pub(crate) fn decode(body: &[u8], content_type: &str) -> String {
    let head = String::from_utf8_lossy(&body[..body.len().min(2048)]).to_ascii_lowercase();
    let latin1 = ["iso-8859-1", "latin1", "windows-1252"].iter().any(|c| {
        content_type.contains(c) || head.contains(&format!("charset={c}")) || head.contains(&format!("charset=\"{c}\""))
    });
    if latin1 {
        body.iter().map(|&b| b as char).collect()
    } else {
        String::from_utf8_lossy(body).into_owned()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_filters_urls() {
        assert_eq!(normalize_url("exemple.fr").unwrap().as_str(), "https://exemple.fr/");
        assert_eq!(normalize_url(" http://a.b/c?d ").unwrap().as_str(), "http://a.b/c?d");
        assert!(normalize_url("file:///etc/passwd").is_err());
        assert!(normalize_url("javascript:alert(1)").is_err());
        assert!(normalize_url("").is_err());
    }

    #[test]
    fn decodes_latin1_pages() {
        let body = b"<meta charset=\"iso-8859-1\"><title>Caf\xe9</title>";
        assert!(decode(body, "text/html").contains("Café"));
        assert!(decode("<title>Café</title>".as_bytes(), "text/html; charset=utf-8").contains("Café"));
    }

    #[test]
    fn detects_end_of_head() {
        assert!(contains_head_end(b"<html><HEAD></Head><body>"));
        assert!(!contains_head_end(b"<html><head><title>x"));
    }

    #[test]
    fn previews_files() {
        let url = Url::parse("https://www.exemple.fr/photos/plage.jpg").unwrap();
        let preview = file_preview(&url, true);
        assert_eq!(preview.title.as_deref(), Some("plage.jpg"));
        assert_eq!(
            preview.image.as_deref(),
            Some("https://www.exemple.fr/photos/plage.jpg")
        );
        assert_eq!(preview.site_name.as_deref(), Some("exemple.fr"));
    }

    #[tokio::test]
    async fn refuses_local_and_private_addresses() {
        for url in [
            "http://127.0.0.1:8080/admin",
            "http://[::1]/",
            "http://10.0.0.1/",
            "169.254.169.254/latest/meta-data",
        ] {
            assert!(matches!(fetch_preview(url).await, Err(LinkError::NotPublic)), "{url}");
        }
    }
}
