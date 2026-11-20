//! Réglages du connecteur : identifiant client OAuth de l'utilisateur, compte connecté,
//! agendas affichés et adresses iCal secrètes.
//!
//! Les champs secrets s'appellent `secret` ou `token` : l'application les range au trousseau
//! du système (`connector:google-calendar:client/secret`, `…:account/token`,
//! `…:feeds/<id>/secret`) et l'interface ne reçoit que `hasSecret` / `hasToken`.

use reqwest::Url;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{invalid_input, Result};

/// Identifiant client OAuth (projet Google Cloud de l'utilisateur, type « Application de bureau »).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthClient {
    #[serde(default)]
    pub id: String,
    /// Code secret du client. Google le donne aussi aux applications de bureau, qui ne peuvent
    /// pas le garder vraiment secret (d'où PKCE) ; il reste au trousseau.
    #[serde(default)]
    pub secret: String,
}

/// Compte Google connecté : seul le jeton d'actualisation est gardé (au trousseau). Le jeton
/// d'accès, valable une heure, ne vit qu'en mémoire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// Adresse du compte, lue dans l'identifiant de l'agenda principal.
    #[serde(default)]
    pub email: Option<String>,
    /// Jeton d'actualisation.
    #[serde(default)]
    pub token: String,
}

/// Agenda du compte (`calendarList`), affiché ou non.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarChoice {
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// Couleur de l'agenda dans Google Agenda (`#rrggbb`), donnée du contenu.
    #[serde(default)]
    pub color: Option<String>,
    #[serde(default)]
    pub selected: bool,
    #[serde(default)]
    pub primary: bool,
}

/// Agenda lu par son adresse iCal secrète, sans OAuth (lecture seule).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Feed {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    /// Adresse secrète (`https://calendar.google.com/calendar/ical/…/basic.ics`) : quiconque la
    /// connaît lit l'agenda, elle est donc traitée comme un mot de passe.
    #[serde(default)]
    pub secret: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleCalendarConfig {
    #[serde(default)]
    pub client: OAuthClient,
    #[serde(default)]
    pub account: Option<Account>,
    #[serde(default)]
    pub calendars: Vec<CalendarChoice>,
    #[serde(default)]
    pub feeds: Vec<Feed>,
}

/// Ce que l'interface peut envoyer : le compte et la liste des agendas viennent de Google.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    #[serde(default)]
    client: OAuthClient,
    #[serde(default)]
    calendars: Vec<SelectionInput>,
    #[serde(default)]
    feeds: Vec<Feed>,
}

#[derive(Debug, Deserialize)]
struct SelectionInput {
    id: String,
    #[serde(default)]
    selected: bool,
}

impl GoogleCalendarConfig {
    pub fn connected(&self) -> bool {
        self.account.as_ref().is_some_and(|a| !a.token.is_empty())
    }

    pub fn selected_calendars(&self) -> impl Iterator<Item = &CalendarChoice> {
        self.calendars.iter().filter(|c| c.selected)
    }

    /// Version pour l'interface : aucun secret, seulement des booléens.
    pub fn redacted(&self) -> Value {
        let mut value = serde_json::to_value(self).unwrap_or_default();
        value["client"]["secret"] = Value::String(String::new());
        value["client"]["hasSecret"] = Value::Bool(!self.client.secret.is_empty());
        if let Some(account) = &self.account {
            value["account"] = serde_json::json!({
                "email": account.email,
                "token": "",
                "hasToken": !account.token.is_empty(),
            });
        }
        if let Some(feeds) = value["feeds"].as_array_mut() {
            for (feed, original) in feeds.iter_mut().zip(&self.feeds) {
                feed["secret"] = Value::String(String::new());
                feed["hasSecret"] = Value::Bool(!original.secret.is_empty());
            }
        }
        value["connected"] = Value::Bool(self.connected());
        value
    }

    /// Valide les réglages reçus de l'interface et complète ce qu'elle ne connaît pas : secrets
    /// laissés vides (gardés), compte connecté et liste des agendas (venus de Google).
    pub fn from_input(input: Value, previous: &GoogleCalendarConfig) -> Result<GoogleCalendarConfig> {
        let input: Input =
            serde_json::from_value(input).map_err(|e| invalid_input(format!("configuration Google Agenda : {e}")))?;

        let client_id = input.client.id.trim().to_owned();
        if !client_id.is_empty() && !client_id.ends_with(".apps.googleusercontent.com") {
            return Err(invalid_input(
                "identifiant client inattendu : il se termine par « .apps.googleusercontent.com »",
            ));
        }
        let same_client = client_id == previous.client.id;
        let secret = match input.client.secret.trim() {
            "" if same_client => previous.client.secret.clone(),
            other => other.to_owned(),
        };
        // Un jeton n'est valable que pour le client qui l'a obtenu : changer de client déconnecte.
        let account = previous.account.clone().filter(|_| same_client);

        let mut calendars = if account.is_some() {
            previous.calendars.clone()
        } else {
            Vec::new()
        };
        for choice in &input.calendars {
            if let Some(calendar) = calendars.iter_mut().find(|c| c.id == choice.id) {
                calendar.selected = choice.selected;
            }
        }

        let mut feeds = Vec::with_capacity(input.feeds.len());
        for (index, mut feed) in input.feeds.into_iter().enumerate() {
            let old = previous.feeds.iter().find(|f| !feed.id.is_empty() && f.id == feed.id);
            feed.secret = match feed.secret.trim() {
                "" => old
                    .map(|f| f.secret.clone())
                    .ok_or_else(|| invalid_input("adresse iCal manquante"))?,
                url => normalize_feed_url(url)?,
            };
            if feed.id.trim().is_empty() {
                feed.id = free_feed_id(&previous.feeds, &feeds, index);
            }
            feed.name = match feed.name.trim() {
                "" => "Agenda iCal".to_owned(),
                name => name.to_owned(),
            };
            feeds.push(feed);
        }

        Ok(GoogleCalendarConfig {
            client: OAuthClient { id: client_id, secret },
            account,
            calendars,
            feeds,
        })
    }

    /// Relit des réglages **enregistrés par l'application** (`take_updates` ou `configure`,
    /// secrets remis depuis le trousseau), au lancement seulement : contrairement à
    /// [`Self::from_input`], le compte connecté et la liste des agendas sont repris. Les mêmes
    /// contrôles s'appliquent ensuite (identifiant client, adresses iCal).
    pub fn restore(saved: Value) -> Result<GoogleCalendarConfig> {
        let stored: GoogleCalendarConfig = serde_json::from_value(saved.clone())
            .map_err(|e| invalid_input(format!("configuration Google Agenda : {e}")))?;
        // Rejouée comme une saisie dont la configuration précédente serait celle enregistrée :
        // même client, donc le compte et ses agendas restent.
        Self::from_input(saved, &stored)
    }
}

/// Identifiant libre pour une nouvelle adresse iCal (`feed-1`, `feed-2`…).
fn free_feed_id(previous: &[Feed], current: &[Feed], index: usize) -> String {
    (index + 1..)
        .map(|n| format!("feed-{n}"))
        .find(|id| !previous.iter().chain(current).any(|f| f.id == *id))
        .unwrap_or_default()
}

/// Adresse iCal secrète de Google Agenda : `webcal://` devient `https://`, et seul l'hôte
/// `calendar.google.com` est admis (le connecteur ne parle qu'à Google).
pub fn normalize_feed_url(input: &str) -> Result<String> {
    let trimmed = input.trim();
    let with_scheme = match trimmed.strip_prefix("webcal://") {
        Some(rest) => format!("https://{rest}"),
        None => trimmed.to_owned(),
    };
    let invalid = || {
        invalid_input(
            "adresse iCal inattendue : copiez « Adresse secrète au format iCal » dans les paramètres de l'agenda",
        )
    };
    let url = Url::parse(&with_scheme).map_err(|_| invalid())?;
    if url.scheme() != "https"
        || url.host_str() != Some("calendar.google.com")
        || !url.path().starts_with("/calendar/ical/")
    {
        return Err(invalid());
    }
    Ok(url.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const CLIENT: &str = "123-abc.apps.googleusercontent.com";
    const FEED: &str = "https://calendar.google.com/calendar/ical/moi%40gmail.com/private-abc/basic.ics";

    fn connected() -> GoogleCalendarConfig {
        GoogleCalendarConfig {
            client: OAuthClient {
                id: CLIENT.into(),
                secret: "GOCSPX-secret".into(),
            },
            account: Some(Account {
                email: Some("moi@gmail.com".into()),
                token: "1//refresh".into(),
            }),
            calendars: vec![CalendarChoice {
                id: "moi@gmail.com".into(),
                name: "Moi".into(),
                color: Some("#9fe1e7".into()),
                selected: true,
                primary: true,
            }],
            feeds: vec![Feed {
                id: "feed-1".into(),
                name: "Famille".into(),
                secret: FEED.into(),
            }],
        }
    }

    #[test]
    fn l_interface_ne_voit_aucun_secret() {
        let redacted = connected().redacted();
        let text = redacted.to_string();
        for secret in ["GOCSPX-secret", "1//refresh", "private-abc"] {
            assert!(!text.contains(secret), "{secret}");
        }
        assert_eq!(redacted["connected"], true);
        assert_eq!(redacted["client"]["hasSecret"], true);
        assert_eq!(redacted["account"]["hasToken"], true);
        assert_eq!(redacted["account"]["email"], "moi@gmail.com");
        assert_eq!(redacted["feeds"][0]["hasSecret"], true);
    }

    #[test]
    fn la_version_masquee_renvoyee_garde_tout() {
        let config = connected();
        let mut back = config.redacted();
        back["calendars"][0]["selected"] = json!(false);
        let again = GoogleCalendarConfig::from_input(back, &config).unwrap();
        assert_eq!(again.client, config.client);
        assert_eq!(again.account, config.account);
        assert_eq!(again.feeds, config.feeds);
        assert!(!again.calendars[0].selected);
    }

    #[test]
    fn l_interface_ne_peut_ni_inventer_un_compte_ni_un_agenda() {
        let input = json!({
            "client": { "id": CLIENT },
            "account": { "email": "pirate@x", "token": "vole" },
            "calendars": [{ "id": "autre", "selected": true }],
        });
        let config = GoogleCalendarConfig::from_input(input, &GoogleCalendarConfig::default()).unwrap();
        assert!(config.account.is_none());
        assert!(config.calendars.is_empty());
    }

    #[test]
    fn la_relecture_au_lancement_garde_le_compte_et_ses_agendas() {
        let config = connected();
        let saved = serde_json::to_value(&config).unwrap();
        assert_eq!(GoogleCalendarConfig::restore(saved.clone()).unwrap(), config);
        // `from_input` n'en fait pas autant : l'interface ne peut pas inventer un compte.
        let typed = GoogleCalendarConfig::from_input(saved.clone(), &GoogleCalendarConfig::default()).unwrap();
        assert!(!typed.connected());
        assert!(typed.calendars.is_empty());

        // Trousseau indisponible : le compte revient sans jeton, donc déconnecté.
        let mut no_token = saved.clone();
        no_token["account"]["token"] = json!("");
        assert!(!GoogleCalendarConfig::restore(no_token).unwrap().connected());
        // Les contrôles de la saisie s'appliquent toujours.
        let mut bad = saved;
        bad["client"]["id"] = json!("pas-google");
        assert!(GoogleCalendarConfig::restore(bad).is_err());
        assert!(GoogleCalendarConfig::restore(json!("illisible")).is_err());
    }

    #[test]
    fn changer_de_client_deconnecte() {
        let input = json!({ "client": { "id": "999-autre.apps.googleusercontent.com", "secret": "x" } });
        let config = GoogleCalendarConfig::from_input(input, &connected()).unwrap();
        assert!(!config.connected());
        assert!(config.calendars.is_empty());
        assert!(GoogleCalendarConfig::from_input(json!({ "client": { "id": "pas-google" } }), &connected()).is_err());
    }

    #[test]
    fn adresses_ical() {
        assert_eq!(
            normalize_feed_url(&FEED.replace("https://", "webcal://")).unwrap(),
            FEED
        );
        for bad in [
            "https://evil.example/calendar/ical/x/basic.ics",
            "http://calendar.google.com/calendar/ical/x/basic.ics",
            "https://calendar.google.com/calendar/u/0/r",
            "file:///etc/passwd",
        ] {
            assert!(normalize_feed_url(bad).is_err(), "{bad}");
        }
        let input = json!({ "feeds": [{ "name": "", "secret": FEED }, { "name": "B", "secret": FEED }] });
        let config = GoogleCalendarConfig::from_input(input, &GoogleCalendarConfig::default()).unwrap();
        assert_eq!(config.feeds[0].id, "feed-1");
        assert_eq!(config.feeds[0].name, "Agenda iCal");
        assert_eq!(config.feeds[1].id, "feed-2");
        // Une nouvelle adresse sans URL est refusée.
        assert!(GoogleCalendarConfig::from_input(
            json!({ "feeds": [{ "name": "x" }] }),
            &GoogleCalendarConfig::default()
        )
        .is_err());
    }
}
