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
    /// Google a refusé le jeton (`invalid_grant` : accès retiré ou expiré). Sans cette marque,
    /// un compte sans jeton est un compte dont le jeton n'a pas pu être lu au trousseau : il
    /// existe peut-être encore chez Google, et la déconnexion ne peut alors rien révoquer.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub access_lost: bool,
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

/// Niveau d'accès d'un compte à un agenda (`accessRole` de `calendarList`), avec les valeurs
/// de l'API : <https://developers.google.com/workspace/calendar/api/v3/reference/calendarList>.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AccessRole {
    /// Disponibilités seulement : les évènements arrivent sans titre ni détail.
    FreeBusyReader,
    /// Lecture ; le détail des évènements privés reste caché.
    Reader,
    /// Écriture, sans le détail des évènements privés.
    WriterWithoutPrivateAccess,
    /// Lecture et écriture, évènements privés compris.
    Writer,
    Owner,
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
    /// Ce que ce compte voit de l'agenda. `None` : liste lue par une version qui ne le gardait
    /// pas (ou valeur inconnue de l'API) ; la synchronisation relit alors la liste.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub access_role: Option<AccessRole>,
}

impl CalendarChoice {
    /// Qualité de lecture de l'agenda par ce compte, pour choisir qui le lit quand plusieurs
    /// comptes l'affichent : plus c'est grand, plus le compte en voit.
    pub fn access_rank(&self) -> u8 {
        match self.access_role {
            Some(AccessRole::Owner) => 5,
            Some(AccessRole::Writer) => 4,
            Some(AccessRole::WriterWithoutPrivateAccess) => 3,
            Some(AccessRole::Reader) => 2,
            Some(AccessRole::FreeBusyReader) => 0,
            // Niveau pas encore connu : l'agenda principal est celui du compte ; les autres
            // valent une lecture, le temps que la liste soit relue.
            None if self.primary => 5,
            None => 2,
        }
    }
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
    /// Numéro du dernier identifiant de compte attribué (`account-<n>`), comptes retirés
    /// compris : un identifiant ne resert jamais, sinon un autre compte Google hériterait du
    /// jeton, du cache ou du `syncToken` rangés sous l'identifiant d'un compte déconnecté.
    #[serde(default)]
    pub account_seq: u32,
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

    /// Plus grand numéro porté par un compte de la liste (`account-<n>`).
    fn highest_account_number(&self) -> u32 {
        self.accounts
            .iter()
            .filter_map(|a| a.id.strip_prefix("account-")?.parse().ok())
            .max()
            .unwrap_or(0)
    }

    /// Identifiant d'un nouveau compte (`account-1`, `account-2`…) : toujours un numéro jamais
    /// attribué, même si les comptes qui le portaient ont été déconnectés depuis.
    pub fn next_account_id(&mut self) -> String {
        self.account_seq = self.account_seq.max(self.highest_account_number()) + 1;
        format!("account-{}", self.account_seq)
    }

    /// Retire un compte ; son numéro reste pris.
    pub fn remove_account(&mut self, id: &str) {
        self.account_seq = self.account_seq.max(self.highest_account_number());
        self.accounts.retain(|a| a.id != id);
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
        // Compteur interne : l'interface n'en fait rien.
        if let Some(map) = value.as_object_mut() {
            map.remove("accountSeq");
        }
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
            // Le compteur ne vient jamais de l'interface, et il survit aux comptes retirés
            // (changement de client compris).
            account_seq: previous.account_seq.max(previous.highest_account_number()),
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
                stored.accounts[index].id = stored.next_account_id();
            }
        }
        // Réglages enregistrés avant le compteur : il repart du plus grand numéro présent.
        stored.account_seq = stored.account_seq.max(stored.highest_account_number());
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
            access_role: Some(AccessRole::Owner),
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
                    access_lost: false,
                    calendars: vec![
                        calendar("moi@gmail.com", "Moi", true),
                        calendar("famille@group.calendar.google.com", "Famille", true),
                    ],
                },
                Account {
                    id: "account-2".into(),
                    email: Some("travail@gmail.com".into()),
                    token: "1//travail".into(),
                    access_lost: false,
                    calendars: vec![
                        calendar("travail@gmail.com", "Travail", true),
                        calendar("famille@group.calendar.google.com", "Famille", false),
                    ],
                },
            ],
            account_seq: 2,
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
    fn un_identifiant_de_compte_ne_resert_jamais() {
        let mut config = connected();
        assert_eq!(config.next_account_id(), "account-3");
        assert_eq!(GoogleCalendarConfig::default().next_account_id(), LEGACY_ACCOUNT_ID);
        // Le premier compte déconnecté : son numéro reste pris, comme celui du dernier.
        let mut config = connected();
        config.remove_account("account-1");
        assert_eq!(config.next_account_id(), "account-3");
        let mut config = connected();
        config.remove_account("account-2");
        assert_eq!(config.accounts.len(), 1);
        assert_eq!(
            config.next_account_id(),
            "account-3",
            "pas `account-2` une seconde fois"
        );
        config.remove_account("account-1");
        assert_eq!(config.next_account_id(), "account-4");

        // Le compteur est enregistré avec les réglages, pas montré à l'interface, et elle ne
        // peut pas le changer.
        let config = connected();
        assert_eq!(serde_json::to_value(&config).unwrap()["accountSeq"], 2);
        assert!(config.redacted().get("accountSeq").is_none());
        let mut sent = config.redacted();
        sent["accountSeq"] = json!(0);
        assert_eq!(GoogleCalendarConfig::from_input(sent, &config).unwrap().account_seq, 2);

        // Changer de client retire les comptes, pas leurs numéros.
        let other = json!({ "client": { "id": "999-autre.apps.googleusercontent.com", "secret": "x" } });
        let mut emptied = GoogleCalendarConfig::from_input(other, &config).unwrap();
        assert!(emptied.accounts.is_empty());
        assert_eq!(emptied.next_account_id(), "account-3");

        // Réglages enregistrés avant le compteur : il repart du plus grand numéro présent.
        let mut saved = serde_json::to_value(&config).unwrap();
        saved.as_object_mut().unwrap().remove("accountSeq");
        saved["accounts"].as_array_mut().unwrap().remove(0);
        let mut restored = GoogleCalendarConfig::restore(saved).unwrap();
        assert_eq!(restored.account_seq, 2);
        assert_eq!(restored.next_account_id(), "account-3");
        // Une installation à un seul compte : `account-1` est pris par le compte repris.
        let mut legacy = GoogleCalendarConfig::restore(legacy()).unwrap();
        assert_eq!(legacy.next_account_id(), "account-2");
    }

    #[test]
    fn adresses_et_agendas_des_comptes() {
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
    fn niveaux_d_acces_de_l_api() {
        // Les valeurs de `accessRole`, telles que l'API les écrit.
        let roles: Vec<AccessRole> = serde_json::from_value(json!([
            "freeBusyReader",
            "reader",
            "writerWithoutPrivateAccess",
            "writer",
            "owner"
        ]))
        .unwrap();
        let ranks: Vec<u8> = roles
            .iter()
            .map(|role| CalendarChoice {
                access_role: Some(*role),
                ..calendar("x", "X", true)
            })
            .map(|c| c.access_rank())
            .collect();
        assert!(
            ranks.windows(2).all(|pair| pair[0] < pair[1]),
            "du moins bon au meilleur : {ranks:?}"
        );
        assert_eq!(serde_json::to_value(&roles).unwrap()[2], "writerWithoutPrivateAccess");
        assert!(serde_json::from_value::<AccessRole>(json!("none")).is_err());

        // Niveau inconnu (liste lue par une version précédente) : l'agenda principal est celui
        // du compte ; un autre vaut une lecture, donc mieux que les seules disponibilités.
        let unknown = |primary| CalendarChoice {
            access_role: None,
            primary,
            ..calendar("x", "X", true)
        };
        assert_eq!(unknown(true).access_rank(), ranks[4]);
        assert_eq!(unknown(false).access_rank(), ranks[1]);
        // Il n'est pas écrit tant qu'il est inconnu, et se relit sans lui.
        let saved = serde_json::to_value(unknown(false)).unwrap();
        assert!(saved.get("accessRole").is_none());
        assert_eq!(
            serde_json::from_value::<CalendarChoice>(saved).unwrap().access_role,
            None
        );
        // La marque « accès refusé par Google » n'est écrite que posée.
        let mut account = connected().accounts.remove(0);
        assert!(serde_json::to_value(&account).unwrap().get("accessLost").is_none());
        account.access_lost = true;
        assert_eq!(serde_json::to_value(&account).unwrap()["accessLost"], true);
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
