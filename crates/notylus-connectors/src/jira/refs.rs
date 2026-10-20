//! Reconnaissance des références de tickets : clé (`PROJ-123`) ou adresse web.

use reqwest::Url;

/// Clé de ticket normalisée en majuscules, ou `None` si `input` n'en est pas une.
///
/// Une clé est un code projet (lettre puis lettres, chiffres ou `_`) suivi
/// d'un tiret et d'un numéro : `HHH-1`, `ABC2-42`, `MY_PROJ-7`.
pub fn parse_key(input: &str) -> Option<String> {
    let key = input.trim().to_ascii_uppercase();
    let (project, number) = key.split_once('-')?;
    let mut chars = project.chars();
    let valid_project = chars.next().is_some_and(|c| c.is_ascii_uppercase())
        && chars.all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_');
    let valid_number = !number.is_empty() && number.chars().all(|c| c.is_ascii_digit());
    (valid_project && valid_number).then_some(key)
}

/// Clé du ticket désigné par une adresse Jira :
/// `/browse/KEY`, `…?selectedIssue=KEY` (tableaux), `/issues/KEY` (vues récentes).
pub fn key_from_url(url: &Url) -> Option<String> {
    if let Some((_, value)) = url.query_pairs().find(|(name, _)| name == "selectedIssue") {
        if let Some(key) = parse_key(&value) {
            return Some(key);
        }
    }
    let segments: Vec<_> = url.path_segments()?.collect();
    segments
        .windows(2)
        .find(|pair| matches!(pair[0], "browse" | "issues" | "issue"))
        .and_then(|pair| parse_key(pair[1]))
}

/// Une adresse est rattachée à un site si elle partage son hôte et commence par son chemin
/// (`https://exemple.org/jira` couvre `https://exemple.org/jira/browse/X-1`).
pub fn url_belongs_to(url: &Url, base_url: &str) -> bool {
    let Ok(base) = Url::parse(base_url) else {
        return false;
    };
    let same_host = url.host_str().map(str::to_ascii_lowercase) == base.host_str().map(str::to_ascii_lowercase);
    let base_path = base.path().trim_end_matches('/');
    same_host && url.port_or_known_default() == base.port_or_known_default() && url.path().starts_with(base_path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys() {
        assert_eq!(parse_key(" hhh-1 "), Some("HHH-1".into()));
        assert_eq!(parse_key("ABC2-42"), Some("ABC2-42".into()));
        assert_eq!(parse_key("MY_PROJ-7"), Some("MY_PROJ-7".into()));
        for invalid in ["", "HHH", "HHH-", "-1", "1A-2", "HHH-1a", "HH H-1", "über-1"] {
            assert_eq!(parse_key(invalid), None, "{invalid}");
        }
    }

    #[test]
    fn urls() {
        let key = |u: &str| key_from_url(&Url::parse(u).unwrap());
        assert_eq!(key("https://acme.atlassian.net/browse/PROJ-12"), Some("PROJ-12".into()));
        assert_eq!(
            key("https://issues.apache.org/jira/browse/hadoop-1?focusedCommentId=3"),
            Some("HADOOP-1".into())
        );
        assert_eq!(
            key("https://acme.atlassian.net/jira/software/projects/PROJ/boards/1?selectedIssue=PROJ-7"),
            Some("PROJ-7".into())
        );
        assert_eq!(
            key("https://acme.atlassian.net/jira/software/c/projects/PROJ/issues/PROJ-9"),
            Some("PROJ-9".into())
        );
        assert_eq!(key("https://acme.atlassian.net/jira/your-work"), None);
    }

    #[test]
    fn site_matching() {
        let url = Url::parse("https://issues.apache.org/jira/browse/HADOOP-1").unwrap();
        assert!(url_belongs_to(&url, "https://issues.apache.org/jira"));
        assert!(url_belongs_to(&url, "https://ISSUES.apache.org/jira/"));
        assert!(!url_belongs_to(&url, "https://issues.apache.org/other"));
        assert!(!url_belongs_to(&url, "https://acme.atlassian.net"));
        assert!(!url_belongs_to(&url, "https://issues.apache.org:8443/jira"));
    }
}
