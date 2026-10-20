//! oEmbed : API standard par laquelle un site décrit ses contenus (vidéos, musique…).

use reqwest::{Client, Url};
use serde::Deserialize;

use crate::parse::display_host;
use crate::{LinkError, LinkPreview, Result};

/// Fournisseurs reconnus : (hôtes, adresse de l'API oEmbed).
const PROVIDERS: &[(&[&str], &str)] = &[
    (
        &["youtube.com", "youtu.be", "m.youtube.com"],
        "https://www.youtube.com/oembed?format=json",
    ),
    (&["vimeo.com", "player.vimeo.com"], "https://vimeo.com/api/oembed.json"),
    (
        &["dailymotion.com", "dai.ly"],
        "https://www.dailymotion.com/services/oembed?format=json",
    ),
    (&["open.spotify.com"], "https://open.spotify.com/oembed"),
    (&["soundcloud.com"], "https://soundcloud.com/oembed?format=json"),
];

#[derive(Debug, Deserialize)]
struct OEmbed {
    title: Option<String>,
    author_name: Option<String>,
    provider_name: Option<String>,
    thumbnail_url: Option<String>,
    #[serde(rename = "type")]
    kind: Option<String>,
}

/// Adresse de l'API oEmbed pour cette page, si le site est reconnu.
pub fn endpoint(url: &Url) -> Option<Url> {
    let host = display_host(url.host_str()?);
    let (_, api) = PROVIDERS.iter().find(|(hosts, _)| hosts.contains(&host.as_str()))?;
    let mut endpoint = Url::parse(api).ok()?;
    endpoint.query_pairs_mut().append_pair("url", url.as_str());
    Some(endpoint)
}

pub async fn fetch(client: &Client, endpoint: &Url, page: &Url) -> Result<LinkPreview> {
    let response = client.get(endpoint.clone()).send().await?;
    if !response.status().is_success() {
        return Err(LinkError::Status(response.status().as_u16()));
    }
    Ok(to_preview(page, response.json().await?))
}

fn to_preview(page: &Url, data: OEmbed) -> LinkPreview {
    let thumbnail = data
        .thumbnail_url
        .filter(|t| t.starts_with("https://") || t.starts_with("http://"));
    LinkPreview {
        url: page.to_string(),
        title: data.title.filter(|t| !t.trim().is_empty()),
        description: data.author_name.map(|a| format!("par {a}")),
        image: thumbnail,
        site_name: data.provider_name.or_else(|| page.host_str().map(display_host)),
        favicon: page.join("/favicon.ico").ok().map(|u| u.to_string()),
        kind: data.kind,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_providers() {
        let url = Url::parse("https://youtu.be/dQw4w9WgXcQ").unwrap();
        let endpoint = endpoint(&url).unwrap();
        assert_eq!(endpoint.host_str(), Some("www.youtube.com"));
        assert!(endpoint
            .query()
            .unwrap()
            .contains("url=https%3A%2F%2Fyoutu.be%2FdQw4w9WgXcQ"));
        assert!(super::endpoint(&Url::parse("https://www.lemonde.fr/").unwrap()).is_none());
    }

    #[test]
    fn converts_oembed_answers() {
        let data: OEmbed = serde_json::from_str(
            r#"{"title":"Clip","author_name":"Rick","provider_name":"YouTube","thumbnail_url":"https://i.ytimg.com/a.jpg","type":"video"}"#,
        )
        .unwrap();
        let preview = to_preview(&Url::parse("https://www.youtube.com/watch?v=x").unwrap(), data);
        assert_eq!(preview.title.as_deref(), Some("Clip"));
        assert_eq!(preview.description.as_deref(), Some("par Rick"));
        assert_eq!(preview.image.as_deref(), Some("https://i.ytimg.com/a.jpg"));
        assert_eq!(preview.kind.as_deref(), Some("video"));
    }
}
