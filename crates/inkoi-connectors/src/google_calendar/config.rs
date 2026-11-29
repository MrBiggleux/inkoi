//! Réglages du connecteur : identifiant client OAuth de l'utilisateur, comptes connectés,
//! agendas affichés de chacun et adresses iCal secrètes.
//!
//! Les champs secrets s'appellent `secret` ou `token` : l'application les range au trousseau
//! du système (`connector:google-calendar:client/secret`, `…:accounts/<id>/token`,
//! `…:feeds/<id>/secret`) et l'interface ne reçoit que `hasSecret` / `hasToken`.
//!
//! Les versions à un seul compte gardaient `account` et `calendars` à la racine, et le jeton
//! sous `…:account/token` : [`migrate_legacy`] en fait le premier compte de la liste
//! ([`LEGACY_ACCOUNT_ID`]), et l'application déplace le jeton (`src-tauri/src/secrets.rs`).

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

/// Identifiant donné au compte unique des versions à un seul compte : celui du premier compte
/// d'une liste vide, pour que le jeton et le cache déjà enregistrés lui reviennent.
pub const LEGACY_ACCOUNT_ID: &str = "account-1";

/// Compte Google connecté : seul le jeton d'actualisation est gardé (au trousseau). Le jeton
/// d'accès, valable une heure, ne vit qu'en mémoire.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    /// Identifiant stable (`account-1`, `account-2`…) : il nomme le jeton au trousseau et le
    /// compte dans les actions. Il ne change pas quand le compte est reconnecté.
    #[serde(default)]
    pub id: String,
    /// Adresse du compte, lue dans l'identifiant de l'agenda principal.
    #[serde(default)]
    pub email: Option<String>,
    /// Jeton d'actualisation. Vide : le compte est à reconnecter (accès retiré chez Google,
    /// ou trousseau indisponible au lancement) ; ses agendas cochés restent.
    #[serde(default)]
    pub token: String,
    /// Agendas du compte (`calendarList`), cochés ou non.
    #[serde(default)]
    pub calendars: Vec<CalendarChoice>,
}

impl Account {
    pub fn connected(&self) -> bool {
        !self.token.is_empty()
    }

    /// Nom du compte dans les messages : son adresse, sinon son identifiant.
    pub fn label(&self) -> &str {
        self.email.as_deref().unwrap_or(&self.id)
    }

    pub fn selected_calendars(&self) -> impl Iterator<Item = &CalendarChoice> {
        self.calendars.iter().filter(|c| c.selected)
    }

    /// Remplace la liste des agendas par celle de Google en gardant les cases de l'utilisateur.
    pub fn set_calendars(&mut self, fetched: Vec<CalendarChoice>) {
        let previous = std::mem::take(&mut self.calendars);
        self.calendars = fetched
            .into_iter()
            .map(|mut calendar| {
                if let Some(old) = previous.iter().find(|c| c.id == calendar.id) {
                    calendar.selected = old.selected;
                }
                calendar
            })
            .collect();
    }
}

/// Agenda d'un compte (`calendarList`), affiché ou non.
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
    /// Comptes connectés, tous avec le même client OAuth.
    #[serde(default)]
    pub accounts: Vec<Account>,
    #[serde(default)]
    pub feeds: Vec<Feed>,
}

/// Ce que l'interface peut envoyer : les comptes et leurs agendas viennent de Google, elle ne
/// choisit que les agendas affichés.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Input {
    #[serde(default)]
    client: OAuthClient,
    #[serde(default)]
    accounts: Vec<AccountInput>,
    #[serde(default)]
    feeds: Vec<Feed>,
}

#[derive(Debug, Deserialize)]
struct AccountInput {
    #[serde(default)]
    id: String,
    #[serde(default)]
    calendars: Vec<SelectionInput>,
}

#[derive(Debug, Deserialize)]
struct SelectionInput {
    id: String,
    #[serde(default)]
    selected: bool,
}

impl GoogleCalendarConfig {
    /// Au moins un compte a son jeton.
    pub fn connected(&self) -> bool {
        self.accounts.iter().any(Account::connected)
    }

    pub fn account(&self, id: &str) -> Option<&Account> {
        self.accounts.iter().find(|a| a.id == id)
    }

    pub fn account_mut(&mut self, id: &str) -> Option<&mut Account> {
        self.accounts.iter_mut().find(|a| a.id == id)
    }

    /// Compte de cette adresse (la casse ne compte pas) : reconnecter le remplace.
    pub fn account_by_email(&self, email: &str) -> Option<&Account> {
        self.accounts
            .iter()
            .find(|a| a.email.as_deref().is_some_and(|e| e.eq_ignore_ascii_case(email)))
    }

    /// Identifiant libre pour un nouveau compte (`account-1`, `account-2`…).
    pub fn free_account_id(&self) -> String {
        (1..)
            .map(|n| format!("account-{n}"))
            .find(|id| self.account(id).is_none())
            .unwrap_or_default()
    }

    /// L'agenda est coché dans au moins un compte, connecté ou à reconnecter.
    pub fn shows_calendar(&self, calendar_id: &str) -> bool {
        self.accounts
            .iter()
            .any(|a| a.selected_calendars().any(|c| c.id == calendar_id))
    }

    /// Version pour l'interface : aucun secret, seulement des booléens.
    pub fn redacted(&self) -> Value {
        let mut value = serde_json::to_value(self).unwrap_or_default();
        value["client"]["secret"] = Value::String(String::new());
        value["client"]["hasSecret"] = Value::Bool(!self.client.secret.is_empty());
        if let Some(accounts) = value["accounts"].as_array_mut() {
            for (account, original) in accounts.iter_mut().zip(&self.accounts) {
                account["token"] = Value::String(String::new());
                account["hasToken"] = Value::Bool(original.connected());
            }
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
    /// laissés vides (gardés), comptes connectés et listes des agendas (venus de Google).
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
        // Un jeton n'est valable que pour le client qui l'a obtenu : changer de client
        // déconnecte tous les comptes.
        let mut accounts = if same_client {
            previous.accounts.clone()
        } else {
            Vec::new()
        };
        // L'interface ne change que les cases : un compte ou un agenda inconnu est ignoré, un
        // compte qu'elle n'envoie pas reste tel quel.
        for sent in &input.accounts {
            let Some(account) = accounts.iter_mut().find(|a| a.id == sent.id) else {
                continue;
            };
            for choice in &sent.calendars {
                if let Some(calendar) = account.calendars.iter_mut().find(|c| c.id == choice.id) {
                    calendar.selected = choice.selected;
                }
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
            accounts,
            feeds,
        })
    }

    /// Relit des réglages **enregistrés par l'application** (`take_updates` ou `configure`,
    /// secrets remis depuis le trousseau), au lancement seulement : contrairement à
    /// [`Self::from_input`], les comptes connectés et leurs agendas sont repris. Les mêmes
    /// contrôles s'appliquent ensuite (identifiant client, adresses iCal). Des réglages d'une
    /// version à un seul compte sont lus aussi ([`migrate_legacy`]).
    pub fn restore(saved: Value) -> Result<GoogleCalendarConfig> {
        let mut saved = saved;
        migrate_legacy(&mut saved);
        let mut stored: GoogleCalendarConfig = serde_json::from_value(saved.clone())
            .map_err(|e| invalid_input(format!("configuration Google Agenda : {e}")))?;
        // Un compte sans identifiant n'aurait pas de clé à lui au trousseau : il en reçoit un.
        for index in 0..stored.accounts.len() {
            if stored.accounts[index].id.trim().is_empty() {
                stored.accounts[index].id = stored.free_account_id();
            }
        }
        // Rejouée comme une saisie dont la configuration précédente serait celle enregistrée :
        // même client, donc les comptes et leurs agendas restent.
        Self::from_input(saved, &stored)
    }
}

/// Réglages enregistrés par une version à un seul compte : `account` et `calendars`, à la
/// racine, deviennent le premier compte de `accounts` ([`LEGACY_ACCOUNT_ID`]), agendas cochés
/// compris. Rien n'est lu au trousseau ni perdu : le champ `token` suit tel quel. Renvoie
/// `true` si les réglages ont changé ; des réglages déjà à plusieurs comptes ne changent pas.
pub fn migrate_legacy(config: &mut Value) -> bool {
    let Some(map) = config.as_object_mut() else {
        return false;
    };
    if !map.contains_key("account") && !map.contains_key("calendars") {
        return false;
    }
    let account = map.remove("account");
    let calendars = map
        .remove("calendars")
        .filter(Value::is_array)
        .unwrap_or_else(|| Value::Array(Vec::new()));
    let accounts = map.entry("accounts").or_insert_with(|| Value::Array(Vec::new()));
    if !accounts.is_array() {
        *accounts = Value::Array(Vec::new());
    }
    if let (Some(Value::Object(mut account)), Some(accounts)) = (account, accounts.as_array_mut()) {
        // Bascule déjà faite à moitié (les deux formes présentes) : le compte n'est pas doublé.
        if !accounts.iter().any(|a| a["id"] == LEGACY_ACCOUNT_ID) {
            account.insert("id".into(), LEGACY_ACCOUNT_ID.into());
            account.insert("calendars".into(), calendars);
            accounts.insert(0, Value::Object(account));
        }
    }
    true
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

    fn calendar(id: &str, name: &str, selected: bool) -> CalendarChoice {
        CalendarChoice {
            id: id.into(),
            name: name.into(),
            color: Some("#9fe1e7".into()),
            selected,
            primary: id.ends_with("@gmail.com"),
        }
    }

    /// Deux comptes : le second voit aussi l'agenda partagé « Famille ».
    fn connected() -> GoogleCalendarConfig {
        GoogleCalendarConfig {
            client: OAuthClient {
                id: CLIENT.into(),
                secret: "GOCSPX-secret".into(),
            },
            accounts: vec![
                Account {
                    id: "account-1".into(),
                    email: Some("moi@gmail.com".into()),
                    token: "1//refresh".into(),
                    calendars: vec![
                        calendar("moi@gmail.com", "Moi", true),
                        calendar("famille@group.calendar.google.com", "Famille", true),
                    ],
                },
                Account {
                    id: "account-2".into(),
                    email: Some("travail@gmail.com".into()),
                    token: "1//travail".into(),
                    calendars: vec![
                        calendar("travail@gmail.com", "Travail", true),
                        calendar("famille@group.calendar.google.com", "Famille", false),
                    ],
                },
            ],
            feeds: vec![Feed {
                id: "feed-1".into(),
                name: "Famille".into(),
                secret: FEED.into(),
            }],
        }
    }

    /// Réglages tels qu'une version à un seul compte les enregistrait (jeton remis du trousseau).
    fn legacy() -> Value {
        json!({
            "client": { "id": CLIENT, "secret": "GOCSPX-secret" },
            "account": { "email": "moi@gmail.com", "token": "1//refresh" },
            "calendars": [
                { "id": "moi@gmail.com", "name": "Moi", "color": "#9fe1e7", "selected": true, "primary": true },
                { "id": "famille@group.calendar.google.com", "name": "Famille", "color": null, "selected": false, "primary": false }
            ],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": FEED }]
        })
    }

    #[test]
    fn l_interface_ne_voit_aucun_secret() {
        let redacted = connected().redacted();
        let text = redacted.to_string();
        for secret in ["GOCSPX-secret", "1//refresh", "1//travail", "private-abc"] {
            assert!(!text.contains(secret), "{secret}");
        }
        assert_eq!(redacted["connected"], true);
        assert_eq!(redacted["client"]["hasSecret"], true);
        assert_eq!(redacted["accounts"][0]["id"], "account-1");
        assert_eq!(redacted["accounts"][0]["hasToken"], true);
        assert_eq!(redacted["accounts"][0]["email"], "moi@gmail.com");
        assert_eq!(redacted["accounts"][1]["hasToken"], true);
        assert_eq!(redacted["accounts"][1]["calendars"][0]["name"], "Travail");
        assert_eq!(redacted["feeds"][0]["hasSecret"], true);

        // Un compte à reconnecter le dit, sans déconnecter les autres.
        let mut config = connected();
        config.accounts[1].token.clear();
        let redacted = config.redacted();
        assert_eq!(redacted["accounts"][1]["hasToken"], false);
        assert_eq!(redacted["connected"], true);
        config.accounts[0].token.clear();
        assert_eq!(config.redacted()["connected"], false);
    }

    #[test]
    fn la_version_masquee_renvoyee_garde_tout() {
        let config = connected();
        let mut back = config.redacted();
        back["accounts"][0]["calendars"][0]["selected"] = json!(false);
        back["accounts"][1]["calendars"][1]["selected"] = json!(true);
        let again = GoogleCalendarConfig::from_input(back, &config).unwrap();
        assert_eq!(again.client, config.client);
        assert_eq!(again.feeds, config.feeds);
        for (now, before) in again.accounts.iter().zip(&config.accounts) {
            assert_eq!(
                (&now.id, &now.email, &now.token),
                (&before.id, &before.email, &before.token)
            );
        }
        assert!(!again.accounts[0].calendars[0].selected);
        assert!(again.accounts[0].calendars[1].selected, "case non touchée");
        assert!(again.accounts[1].calendars[1].selected);

        // Un compte que l'interface n'envoie pas reste tel quel.
        let partial = json!({ "client": { "id": CLIENT }, "accounts": [
            { "id": "account-2", "calendars": [{ "id": "travail@gmail.com", "selected": false }] }
        ], "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "" }] });
        let again = GoogleCalendarConfig::from_input(partial, &config).unwrap();
        assert_eq!(again.accounts[0], config.accounts[0]);
        assert!(!again.accounts[1].calendars[0].selected);
    }

    #[test]
    fn l_interface_ne_peut_ni_inventer_un_compte_ni_un_agenda() {
        let input = json!({
            "client": { "id": CLIENT },
            "accounts": [{ "id": "account-9", "email": "pirate@x", "token": "vole",
                           "calendars": [{ "id": "autre", "selected": true }] }],
        });
        let config = GoogleCalendarConfig::from_input(input, &GoogleCalendarConfig::default()).unwrap();
        assert!(config.accounts.is_empty());

        // Ni changer l'adresse ou le jeton d'un compte connu, ni lui ajouter un agenda.
        let input = json!({
            "client": { "id": CLIENT },
            "accounts": [{ "id": "account-1", "email": "pirate@x", "token": "vole",
                           "calendars": [{ "id": "autre", "selected": true }] }],
            "feeds": [{ "id": "feed-1", "name": "Famille", "secret": "" }],
        });
        assert_eq!(
            GoogleCalendarConfig::from_input(input, &connected()).unwrap(),
            connected()
        );
    }

    #[test]
    fn la_relecture_au_lancement_garde_les_comptes_et_leurs_agendas() {
        let config = connected();
        let saved = serde_json::to_value(&config).unwrap();
        assert_eq!(GoogleCalendarConfig::restore(saved.clone()).unwrap(), config);
        // `from_input` n'en fait pas autant : l'interface ne peut pas inventer un compte.
        let typed = GoogleCalendarConfig::from_input(saved.clone(), &GoogleCalendarConfig::default()).unwrap();
        assert!(!typed.connected());
        assert!(typed.accounts.is_empty());

        // Trousseau indisponible : les comptes reviennent sans jeton, à reconnecter, avec
        // leurs agendas cochés.
        let mut no_token = saved.clone();
        no_token["accounts"][0]["token"] = json!("");
        no_token["accounts"][1]["token"] = json!("");
        let restored = GoogleCalendarConfig::restore(no_token).unwrap();
        assert!(!restored.connected());
        assert_eq!(restored.accounts.len(), 2);
        assert_eq!(restored.accounts[0].calendars, config.accounts[0].calendars);
        // Les contrôles de la saisie s'appliquent toujours.
        let mut bad = saved;
        bad["client"]["id"] = json!("pas-google");
        assert!(GoogleCalendarConfig::restore(bad).is_err());
        assert!(GoogleCalendarConfig::restore(json!("illisible")).is_err());
    }

    #[test]
    fn les_reglages_a_un_seul_compte_deviennent_le_premier_compte() {
        let mut saved = legacy();
        assert!(migrate_legacy(&mut saved));
        assert!(saved.get("account").is_none() && saved.get("calendars").is_none());
        assert_eq!(saved["accounts"].as_array().unwrap().len(), 1);
        let account = &saved["accounts"][0];
        assert_eq!(account["id"], LEGACY_ACCOUNT_ID);
        assert_eq!(account["email"], "moi@gmail.com");
        assert_eq!(account["token"], "1//refresh", "le jeton suit le compte");
        assert_eq!(account["calendars"][0]["selected"], true);
        assert_eq!(account["calendars"][1]["selected"], false, "cases gardées");
        // Le client et les adresses iCal ne bougent pas.
        assert_eq!(saved["client"], legacy()["client"]);
        assert_eq!(saved["feeds"], legacy()["feeds"]);
        // Déjà à plusieurs comptes : rien ne change, autant de fois qu'on veut.
        let migrated = saved.clone();
        assert!(!migrate_legacy(&mut saved));
        assert_eq!(saved, migrated);

        // `restore` lit les deux formes : le compte reste connecté, sans rien redemander.
        let restored = GoogleCalendarConfig::restore(legacy()).unwrap();
        assert!(restored.connected());
        assert_eq!(restored, GoogleCalendarConfig::restore(migrated).unwrap());
        assert_eq!(restored.accounts[0].id, "account-1");
        assert_eq!(restored.accounts[0].token, "1//refresh");
        assert_eq!(restored.accounts[0].calendars.len(), 2);
    }

    #[test]
    fn reglages_a_un_seul_compte_sans_compte() {
        // Jamais connecté, ou déconnecté : aucune liste de comptes à inventer.
        let mut never = json!({ "client": { "id": CLIENT, "secret": "" }, "account": null, "calendars": [],
                                "feeds": [{ "id": "feed-1", "name": "Famille", "secret": FEED }] });
        assert!(migrate_legacy(&mut never));
        assert_eq!(never["accounts"], json!([]));
        assert!(never.get("account").is_none() && never.get("calendars").is_none());
        let restored = GoogleCalendarConfig::restore(never).unwrap();
        assert!(restored.accounts.is_empty());
        assert_eq!(restored.feeds.len(), 1);

        // Trousseau indisponible au lancement : le compte arrive sans jeton, il n'est pas perdu.
        let mut locked = legacy();
        locked["account"]["token"] = json!("");
        let restored = GoogleCalendarConfig::restore(locked).unwrap();
        assert_eq!(restored.accounts[0].id, LEGACY_ACCOUNT_ID);
        assert!(!restored.accounts[0].connected());
        assert_eq!(restored.accounts[0].calendars.len(), 2);

        // Les deux formes à la fois (bascule interrompue) : le compte n'est pas doublé.
        let mut both = legacy();
        both["accounts"] = json!([{ "id": LEGACY_ACCOUNT_ID, "email": "moi@gmail.com", "token": "", "calendars": [] }]);
        assert!(migrate_legacy(&mut both));
        assert_eq!(both["accounts"].as_array().unwrap().len(), 1);

        // Rien d'autre n'est touché.
        for mut other in [json!(null), json!("x"), json!({ "sites": [] })] {
            let before = other.clone();
            assert!(!migrate_legacy(&mut other));
            assert_eq!(other, before);
        }
    }

    #[test]
    fn identifiants_des_comptes() {
        let mut config = connected();
        assert_eq!(config.free_account_id(), "account-3");
        config.accounts.remove(0);
        assert_eq!(config.free_account_id(), "account-1");
        assert_eq!(GoogleCalendarConfig::default().free_account_id(), LEGACY_ACCOUNT_ID);
        // Une adresse se reconnaît sans tenir compte de la casse.
        assert_eq!(
            connected().account_by_email("Travail@Gmail.com").map(|a| a.id.as_str()),
            Some("account-2")
        );
        assert!(connected().account_by_email("autre@gmail.com").is_none());
        // Un agenda coché dans un compte au moins est affiché.
        assert!(connected().shows_calendar("famille@group.calendar.google.com"));
        assert!(!connected().shows_calendar("inconnu"));
    }

    #[test]
    fn changer_de_client_deconnecte_tous_les_comptes() {
        let input = json!({ "client": { "id": "999-autre.apps.googleusercontent.com", "secret": "x" } });
        let config = GoogleCalendarConfig::from_input(input, &connected()).unwrap();
        assert!(!config.connected());
        assert!(config.accounts.is_empty());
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
