//! Tests du connecteur contre un faux serveur Google local (OAuth, API, iCal) : les réponses
//! JSON sont écrites à la main d'après la documentation de Google.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

/// Requête reçue par le faux serveur.
#[derive(Debug, Clone)]
struct Seen {
    method: String,
    target: String,
    headers: String,
    body: String,
}

type Log = Arc<Mutex<Vec<Seen>>>;
type Handler = Arc<dyn Fn(&Seen) -> (u16, String, Vec<(&'static str, String)>) + Send + Sync>;

/// Serveur HTTP minimal : `handler` répond à chaque requête (statut, corps, en-têtes).
async fn serve(handler: Handler) -> (String, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let log: Log = Arc::default();
    let seen = log.clone();
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let handler = handler.clone();
            let seen = seen.clone();
            tokio::spawn(async move {
                let mut data = Vec::new();
                let mut buffer = vec![0; 16 * 1024];
                // En-têtes, puis le corps annoncé par Content-Length.
                let (head, body) = loop {
                    let read = socket.read(&mut buffer).await.unwrap_or(0);
                    data.extend_from_slice(&buffer[..read]);
                    let text = String::from_utf8_lossy(&data).to_string();
                    if let Some((head, body)) = text.split_once("\r\n\r\n") {
                        let length = head
                            .lines()
                            .find_map(|l| {
                                l.to_ascii_lowercase()
                                    .strip_prefix("content-length: ")
                                    .map(str::to_owned)
                            })
                            .and_then(|l| l.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if body.len() >= length || read == 0 {
                            break (head.to_owned(), body.to_owned());
                        }
                    } else if read == 0 {
                        break (text, String::new());
                    }
                };
                let mut words = head.split_whitespace();
                let request = Seen {
                    method: words.next().unwrap_or_default().to_owned(),
                    target: words.next().unwrap_or_default().to_owned(),
                    headers: head.to_ascii_lowercase(),
                    body,
                };
                seen.lock().unwrap().push(request.clone());
                // Hors des fils du moteur asynchrone : une réponse peut se faire attendre
                // (`les_comptes_ne_s_attendent_pas`) sans retenir les autres connexions.
                let (status, body, headers) = tokio::task::spawn_blocking(move || handler(&request)).await.unwrap();
                let extra: String = headers.iter().map(|(k, v)| format!("{k}: {v}\r\n")).collect();
                let response = format!(
                    "HTTP/1.1 {status} X\r\nContent-Length: {}\r\n{extra}Connection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    (format!("http://{address}"), log)
}

fn ok(body: Value) -> (u16, String, Vec<(&'static str, String)>) {
    (200, body.to_string(), vec![("Content-Type", "application/json".into())])
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().no_proxy().build().unwrap()
}

/// Connecteur branché sur le faux serveur, avec un identifiant client.
fn connector(base: &str) -> GoogleCalendarConnector {
    let mut google = GoogleCalendarConnector::new();
    google.http = client();
    google.endpoints = Endpoints {
        auth: format!("{base}/o/oauth2/v2/auth"),
        token: format!("{base}/token"),
        revoke: format!("{base}/revoke"),
        api: format!("{base}/calendar/v3"),
        ical: base.to_owned(),
    };
    google
        .configure(json!({ "client": { "id": "42-test.apps.googleusercontent.com", "secret": "GOCSPX-test" } }))
        .unwrap();
    google
}

const FAMILY: &str = "famille@group.calendar.google.com";

fn choice(id: &str, name: &str, primary: bool) -> CalendarChoice {
    CalendarChoice {
        id: id.into(),
        name: name.into(),
        color: Some("#9fe1e7".into()),
        selected: true,
        primary,
    }
}

fn camille() -> Account {
    Account {
        id: "account-1".into(),
        email: Some("camille@gmail.com".into()),
        token: "1//refresh".into(),
        calendars: vec![choice("camille@gmail.com", "Camille", true)],
    }
}

/// Second compte : son agenda, et l'agenda « Famille » que Camille voit aussi.
fn noah() -> Account {
    Account {
        id: "account-2".into(),
        email: Some("noah@gmail.com".into()),
        token: "1//noah".into(),
        calendars: vec![choice("noah@gmail.com", "Noah", true), choice(FAMILY, "Famille", false)],
    }
}

/// Connecteur déjà connecté (jeton d'actualisation relu au lancement).
fn connected(base: &str) -> GoogleCalendarConnector {
    with_accounts(base, vec![camille()])
}

/// Deux comptes connectés, qui affichent tous deux l'agenda « Famille ».
fn two_accounts(base: &str) -> GoogleCalendarConnector {
    let mut first = camille();
    first.calendars.push(choice(FAMILY, "Famille (Camille)", false));
    with_accounts(base, vec![first, noah()])
}

fn with_accounts(base: &str, accounts: Vec<Account>) -> GoogleCalendarConnector {
    let google = connector(base);
    if let Ok(mut config) = google.config.write() {
        config.accounts = accounts;
    }
    google
}

/// Jeton d'accès que le faux serveur donne à chaque compte, d'après son jeton d'actualisation.
fn access_of(refresh: &str) -> String {
    format!("ya29.{}", refresh.trim_start_matches("1//"))
}

/// Faux `/token` : renouvelle le jeton de chaque compte, sauf ceux de `revoked`.
fn token_endpoint(r: &Seen, revoked: &[&str]) -> (u16, String, Vec<(&'static str, String)>) {
    let refresh = form(&r.body, "refresh_token").unwrap_or_default();
    if revoked.contains(&refresh.as_str()) {
        return (
            400,
            json!({ "error": "invalid_grant", "error_description": "Token has been expired or revoked." }).to_string(),
            vec![],
        );
    }
    ok(json!({ "access_token": access_of(&refresh), "expires_in": 3599 }))
}

/// Agenda demandé par une requête `events.list`, et jeton d'accès présenté.
fn events_request(r: &Seen) -> Option<(String, String)> {
    let path = r.target.split('?').next()?;
    let calendar = path.strip_prefix("/calendar/v3/calendars/")?.strip_suffix("/events")?;
    let token = r
        .headers
        .lines()
        .find_map(|l| l.strip_prefix("authorization: bearer "))?
        .trim();
    Some((calendar.replace("%40", "@"), token.to_owned()))
}

/// Requêtes `events.list` reçues : (agenda, jeton d'accès).
fn events_requests(log: &Log) -> Vec<(String, String)> {
    log.lock().unwrap().iter().filter_map(events_request).collect()
}

/// Une page d'évènements avec son jeton de synchronisation.
fn page(token: &str, items: Value) -> (u16, String, Vec<(&'static str, String)>) {
    ok(json!({ "defaultReminders": [], "nextSyncToken": token, "items": items }))
}

/// Au lancement, l'application relit ce qu'elle a enregistré (`take_updates`, jetons remis
/// depuis le trousseau) dans un connecteur neuf : le compte et ses agendas doivent revenir.
#[test]
fn le_compte_connecte_survit_au_redemarrage() {
    let before = connected("http://127.0.0.1:9");
    let saved = serde_json::to_value(before.config_snapshot()).unwrap();

    // `configure` traite ce qu'il reçoit comme une saisie de l'interface : pas de compte.
    let typed = GoogleCalendarConnector::new();
    typed.configure(saved.clone()).unwrap();
    assert_eq!(typed.config().unwrap()["connected"], false);

    let relaunched = GoogleCalendarConnector::new();
    let config = relaunched.restore(saved).unwrap();
    assert_eq!(config["connected"], true);
    assert_eq!(config["accounts"][0]["email"], "camille@gmail.com");
    assert_eq!(config["accounts"][0]["calendars"][0]["selected"], true);
    assert_eq!(relaunched.config_snapshot(), before.config_snapshot());
    // Rien de neuf à réenregistrer.
    assert!(relaunched.take_updates().config.is_none());
}

/// Installation d'une version à un seul compte : réglages et cache relus tels quels. Le compte
/// reste connecté, ses agendas cochés aussi, et la synchronisation reprend où elle en était
/// (même `syncToken`, mêmes identifiants d'évènements : aucun rappel ne ressonne).
#[tokio::test]
async fn une_installation_a_un_seul_compte_reprend_sans_reconnexion() {
    let (base, log) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        match events_request(r) {
            Some(_) if param(&r.target, "syncToken").as_deref() == Some("s1") => ok(json!({
                "defaultReminders": [{ "method": "popup", "minutes": 10 }], "nextSyncToken": "s2", "items": []
            })),
            _ => (400, String::new(), vec![]),
        }
    }))
    .await;
    let google = connector(&base);
    let config = google
        .restore(json!({
            "client": { "id": "42-test.apps.googleusercontent.com", "secret": "GOCSPX-test" },
            "account": { "email": "camille@gmail.com", "token": "1//refresh" },
            "calendars": [
                { "id": "camille@gmail.com", "name": "Camille", "color": "#9fe1e7", "selected": true, "primary": true },
                { "id": "fr.french#holiday@group.v.calendar.google.com", "name": "Jours fériés", "selected": false }
            ],
            "feeds": []
        }))
        .unwrap();
    assert_eq!(config["connected"], true);
    assert_eq!(config["accounts"][0]["id"], LEGACY_ACCOUNT_ID);
    assert_eq!(config["accounts"][0]["hasToken"], true);
    assert_eq!(config["accounts"][0]["calendars"][1]["selected"], false);
    // Cache de l'ancienne version : il ne dit pas quel compte l'a lu.
    google.restore_cache(json!({ "calendars": { "camille@gmail.com": {
        "syncToken": "s1", "defaultReminders": [10],
        "events": [{ "id": "a", "title": "Revue de sprint", "start": "2026-11-02T09:00:00+01:00",
                     "end": "2026-11-02T10:00:00+01:00", "allDay": false, "tentative": false }]
    } }, "feeds": {}, "lastSync": "2026-10-29T08:00:00+00:00" }));
    let from: DateTime<Utc> = "2026-11-01T00:00:00Z".parse().unwrap();
    let before = google.events(from, from + chrono::Duration::days(7));
    assert_eq!(before[0].id, "google:camille@gmail.com:a");
    assert_eq!(before[0].account_id.as_deref(), Some(LEGACY_ACCOUNT_ID));

    let report = google.sync("2026-10-30T12:00:00Z".parse().unwrap()).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    // Une requête, incrémentale : le cache n'est pas relu en entier.
    let requests: Vec<_> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|r| events_request(r).is_some())
        .cloned()
        .collect();
    assert_eq!(requests.len(), 1, "{requests:?}");
    assert_eq!(param(&requests[0].target, "syncToken").as_deref(), Some("s1"));
    assert_eq!(google.events(from, from + chrono::Duration::days(7)), before);
}

/// « Navigateur » des tests : suit la redirection de Google avec le code demandé.
struct Browser {
    code: Option<&'static str>,
    opened: Mutex<Vec<String>>,
}

impl Host for Browser {
    fn open_url(&self, url: &str) -> std::result::Result<(), String> {
        self.opened.lock().unwrap().push(url.to_owned());
        let Some(code) = self.code else {
            return Ok(());
        };
        let url = Url::parse(url).unwrap();
        let param = |name: &str| url.query_pairs().find(|(k, _)| k == name).unwrap().1.into_owned();
        let back = format!(
            "{}/?state={}&code={code}&scope={SCOPE}",
            param("redirect_uri"),
            param("state")
        );
        tokio::spawn(async move {
            let _ = client().get(back).send().await;
        });
        Ok(())
    }
}

fn param(target: &str, name: &str) -> Option<String> {
    Url::parse(&format!("http://x{target}"))
        .unwrap()
        .query_pairs()
        .find(|(k, _)| k == name)
        .map(|(_, v)| v.into_owned())
}

fn form(body: &str, name: &str) -> Option<String> {
    param(&format!("/?{body}"), name)
}

fn calendar_list() -> Value {
    json!({ "items": [
        { "id": "fr.french#holiday@group.v.calendar.google.com", "summary": "Jours fériés", "backgroundColor": "#16a765", "selected": false },
        { "id": "camille@gmail.com", "summary": "camille@gmail.com", "summaryOverride": "Camille", "backgroundColor": "#9fe1e7", "primary": true, "selected": true }
    ]})
}

fn event(id: &str, start: &str, title: &str) -> Value {
    json!({ "id": id, "status": "confirmed", "summary": title, "htmlLink": format!("https://www.google.com/calendar/event?eid={id}"),
            "start": { "dateTime": start }, "end": { "dateTime": start.replace("T09", "T10") } })
}

#[tokio::test]
async fn connexion_oauth_pkce_sur_la_boucle_locale() {
    let (base, log) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            return ok(json!({ "access_token": "ya29.acces", "expires_in": 3599, "refresh_token": "1//refresh", "token_type": "Bearer" }));
        }
        if r.target.starts_with("/calendar/v3/users/me/calendarList") {
            return ok(calendar_list());
        }
        (404, String::new(), vec![])
    }))
    .await;
    let google = connector(&base);
    let browser = Arc::new(Browser {
        code: Some("4/code-autorisation"),
        opened: Mutex::default(),
    });
    google.attach_host(browser.clone());

    let config = google.invoke("connect", json!({})).await.unwrap();
    assert_eq!(config["connected"], true);
    assert_eq!(config["connectedAccountId"], "account-1");
    let account = &config["accounts"][0];
    assert_eq!(account["id"], "account-1");
    assert_eq!(account["email"], "camille@gmail.com");
    assert_eq!(account["calendars"][0]["name"], "Camille", "{config}");
    assert_eq!(account["calendars"][0]["selected"], true);
    assert_eq!(account["calendars"][1]["selected"], false);
    // L'interface ne voit aucun jeton.
    for secret in ["ya29", "1//refresh", "GOCSPX"] {
        assert!(!config.to_string().contains(secret), "{secret}");
    }

    // Le navigateur a reçu la page de consentement, avec l'empreinte PKCE et un port éphémère.
    let opened = browser.opened.lock().unwrap()[0].clone();
    let challenge = param(&opened[base.len()..], "code_challenge").unwrap();
    let redirect = param(&opened[base.len()..], "redirect_uri").unwrap();
    assert!(redirect.starts_with("http://127.0.0.1:"), "{redirect}");
    assert_eq!(param(&opened[base.len()..], "scope").as_deref(), Some(SCOPE));
    // Google fait choisir le compte : c'est ce qui permet d'en ajouter un second.
    assert_eq!(
        param(&opened[base.len()..], "prompt").as_deref(),
        Some("select_account consent")
    );

    // Échange du code : vérificateur PKCE dont l'empreinte est celle envoyée, même adresse de retour.
    let log = log.lock().unwrap().clone();
    let token = log.iter().find(|r| r.target == "/token").unwrap();
    assert_eq!(form(&token.body, "grant_type").as_deref(), Some("authorization_code"));
    assert_eq!(form(&token.body, "code").as_deref(), Some("4/code-autorisation"));
    assert_eq!(form(&token.body, "redirect_uri"), Some(redirect));
    let verifier = form(&token.body, "code_verifier").unwrap();
    assert_eq!(oauth::Pkce::from_verifier(verifier).challenge, challenge);
    assert!(log
        .iter()
        .any(|r| r.target.contains("calendarList") && r.headers.contains("authorization: bearer ya29.acces")));

    // À enregistrer par l'application : le jeton d'actualisation (au trousseau), pas le jeton d'accès.
    let updates = google.take_updates();
    let stored = updates.config.unwrap();
    assert_eq!(stored["accounts"][0]["token"], "1//refresh");
    assert!(!stored.to_string().contains("ya29"));
    assert_eq!(google.take_updates(), ConnectorUpdates::default());
}

/// Faux Google à plusieurs comptes : le code d'autorisation dit lequel s'est connecté.
fn accounts_api(r: &Seen) -> (u16, String, Vec<(&'static str, String)>) {
    if r.target == "/token" {
        let who = match form(&r.body, "code").as_deref() {
            Some("4/camille") => "camille",
            Some("4/camille-bis") => "camille-bis",
            Some("4/noah") => "noah",
            _ => return token_endpoint(r, &[]),
        };
        return ok(json!({ "access_token": format!("ya29.{who}"), "expires_in": 3599,
                          "refresh_token": format!("1//{who}"), "token_type": "Bearer" }));
    }
    if r.target.starts_with("/calendar/v3/users/me/calendarList") {
        let family = json!({ "id": FAMILY, "summary": "Famille", "backgroundColor": "#16a765", "selected": true });
        if r.headers.contains("authorization: bearer ya29.noah") {
            return ok(json!({ "items": [
                { "id": "noah@gmail.com", "summary": "Noah", "primary": true, "selected": true }, family
            ]}));
        }
        // Google rend l'adresse du compte telle qu'il l'écrit, majuscules comprises.
        return ok(json!({ "items": [
            { "id": "Camille@gmail.com", "summary": "Camille", "primary": true, "selected": true }, family,
            { "id": "anniversaires", "summary": "Anniversaires", "selected": false }
        ]}));
    }
    (404, String::new(), vec![])
}

fn browser(code: &'static str) -> Arc<Browser> {
    Arc::new(Browser {
        code: Some(code),
        opened: Mutex::default(),
    })
}

#[tokio::test]
async fn un_second_compte_s_ajoute_et_une_adresse_deja_connue_est_remplacee() {
    let (base, _) = serve(Arc::new(accounts_api)).await;
    let google = connector(&base);
    google.attach_host(browser("4/camille"));
    google.invoke("connect", json!({})).await.unwrap();
    // L'utilisateur décoche « Famille » chez Camille et coche ses anniversaires.
    let mut shown = google.config().unwrap();
    assert_eq!(shown["accounts"][0]["calendars"][1]["id"], "anniversaires");
    shown["accounts"][0]["calendars"][1]["selected"] = json!(true);
    shown["accounts"][0]["calendars"][2]["selected"] = json!(false);
    google.configure(shown).unwrap();
    google.take_updates();

    // Un autre compte : il s'ajoute, le premier ne bouge pas.
    google.attach_host(browser("4/noah"));
    let config = google.invoke("connect", json!({})).await.unwrap();
    assert_eq!(config["connectedAccountId"], "account-2");
    let accounts = config["accounts"].as_array().unwrap();
    assert_eq!(accounts.len(), 2);
    assert_eq!(accounts[0]["email"], "Camille@gmail.com");
    assert_eq!(accounts[0]["hasToken"], true);
    assert_eq!(accounts[1]["email"], "noah@gmail.com");
    assert_eq!(accounts[1]["calendars"][0]["name"], "Noah");
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["accounts"][0]["token"], "1//camille", "jeton du premier intact");
    assert_eq!(stored["accounts"][1]["token"], "1//noah");
    assert_eq!(stored["accounts"][1]["id"], "account-2");

    // Camille se reconnecte (demandé pour son compte : Google le propose d'emblée) : pas de
    // doublon, son identifiant et ses cases restent, seul le jeton change.
    let again = browser("4/camille-bis");
    google.attach_host(again.clone());
    let config = google
        .invoke("connect", json!({ "accountId": "account-1" }))
        .await
        .unwrap();
    assert_eq!(config["connectedAccountId"], "account-1");
    assert_eq!(config["accounts"].as_array().unwrap().len(), 2);
    let opened = again.opened.lock().unwrap()[0].clone();
    assert_eq!(
        param(&opened[base.len()..], "login_hint").as_deref(),
        Some("Camille@gmail.com")
    );
    assert_eq!(param(&opened[base.len()..], "prompt").as_deref(), Some("consent"));
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["accounts"][0]["id"], "account-1");
    assert_eq!(stored["accounts"][0]["token"], "1//camille-bis");
    assert_eq!(stored["accounts"][0]["calendars"][1]["selected"], true, "{stored}");
    assert_eq!(stored["accounts"][0]["calendars"][2]["selected"], false);
    assert_eq!(stored["accounts"][1]["token"], "1//noah");

    // Un compte inconnu n'ouvre rien.
    let error = google
        .invoke("connect", json!({ "accountId": "account-9" }))
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
}

#[tokio::test]
async fn connexion_refusee_ou_annulee() {
    let (base, _) = serve(Arc::new(|_: &Seen| (404, String::new(), vec![]))).await;
    let google = Arc::new(connector(&base));
    // Sans navigateur : erreur claire.
    assert!(google.invoke("connect", json!({})).await.is_err());

    // Le navigateur s'ouvre, l'utilisateur ne revient pas : « Annuler » interrompt l'attente.
    google.attach_host(Arc::new(Browser {
        code: None,
        opened: Mutex::default(),
    }));
    let running = {
        let google = google.clone();
        tokio::spawn(async move { google.invoke("connect", json!({})).await })
    };
    tokio::time::sleep(Duration::from_millis(100)).await;
    google.invoke("cancel_connect", json!({})).await.unwrap();
    let error = running.await.unwrap().unwrap_err().to_string();
    assert!(error.contains("annulée"), "{error}");
    assert!(!google.config_snapshot().connected());

    // Sans identifiant client, rien ne s'ouvre.
    let empty = GoogleCalendarConnector::new();
    let error = empty.invoke("connect", json!({})).await.unwrap_err().to_string();
    assert!(error.contains("identifiant client"), "{error}");
}

#[tokio::test]
async fn retour_du_navigateur_controle() {
    let loopback = oauth::Loopback::bind().await.unwrap();
    let redirect = loopback.redirect_uri().unwrap();
    tokio::spawn(async move {
        // L'icône de l'onglet, puis un retour forgé (mauvais `state`) : refusé.
        let _ = client().get(format!("{redirect}/favicon.ico")).send().await;
        let _ = client().get(format!("{redirect}/?state=autre&code=x")).send().await;
    });
    let error = loopback.code(Duration::from_secs(5)).await.unwrap_err().to_string();
    assert!(error.contains("state"), "{error}");

    let loopback = oauth::Loopback::bind().await.unwrap();
    let redirect = loopback.redirect_uri().unwrap();
    let state = loopback.state.clone();
    tokio::spawn(async move {
        let _ = client()
            .get(format!("{redirect}/?state={state}&error=access_denied"))
            .send()
            .await;
    });
    let error = loopback.code(Duration::from_secs(5)).await.unwrap_err().to_string();
    assert!(error.contains("refusé"), "{error}");
}

/// Agenda simulé : synchronisation complète sur deux pages (`s1`), puis incrémentale (`s2`),
/// puis jeton périmé (`410 Gone`).
fn events_api(r: &Seen) -> (u16, String, Vec<(&'static str, String)>) {
    if r.target == "/token" {
        return token_endpoint(r, &[]);
    }
    if !r.target.starts_with("/calendar/v3/calendars/camille@gmail.com/events") {
        return (404, String::new(), vec![]);
    }
    let reminders = json!([{ "method": "popup", "minutes": 10 }, { "method": "email", "minutes": 60 }]);
    match (
        param(&r.target, "syncToken").as_deref(),
        param(&r.target, "pageToken").as_deref(),
    ) {
        (None, None) => ok(json!({
            "defaultReminders": reminders, "nextPageToken": "p2",
            "items": [event("a", "2026-11-02T09:00:00+01:00", "Revue de sprint")]
        })),
        (None, Some("p2")) => {
            let mut own = event("b", "2026-11-03T09:00:00+01:00", "Dentiste");
            own["reminders"] = json!({ "useDefault": false, "overrides": [{ "method": "popup", "minutes": 60 }] });
            ok(json!({ "defaultReminders": reminders, "nextSyncToken": "s1", "items": [own] }))
        }
        (Some("s1"), _) => ok(json!({
            "defaultReminders": reminders, "nextSyncToken": "s2",
            "items": [{ "id": "a", "status": "cancelled" }, event("c", "2026-11-04T09:00:00+01:00", "Atelier")]
        })),
        (Some("s2"), _) => (
            410,
            json!({ "error": { "code": 410, "message": "Sync token is no longer valid" } }).to_string(),
            vec![],
        ),
        _ => (400, String::new(), vec![]),
    }
}

#[tokio::test]
async fn synchronisation_incrementale_et_cache() {
    let (base, log) = serve(Arc::new(events_api)).await;
    let google = connected(&base);
    let now: DateTime<Utc> = "2026-10-30T12:00:00Z".parse().unwrap();
    let from: DateTime<Utc> = "2026-11-01T00:00:00Z".parse().unwrap();
    let to: DateTime<Utc> = "2026-11-08T00:00:00Z".parse().unwrap();
    let titles =
        |google: &GoogleCalendarConnector| google.events(from, to).into_iter().map(|e| e.title).collect::<Vec<_>>();

    // 1. Complète : le jeton d'accès est renouvelé à partir du jeton d'actualisation.
    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    assert_eq!(titles(&google), ["Revue de sprint", "Dentiste"]);
    let events = google.events(from, to);
    assert_eq!(events[0].reminders, vec![10], "rappels de l'agenda (popup seulement)");
    assert_eq!(events[1].reminders, vec![60], "rappels propres à l'évènement");
    assert_eq!(events[0].color.as_deref(), Some("#9fe1e7"));
    assert_eq!(events[0].id, "google:camille@gmail.com:a");
    assert_eq!(events[0].account_id.as_deref(), Some("account-1"));
    assert_eq!(events[0].account_email.as_deref(), Some("camille@gmail.com"));
    {
        let log = log.lock().unwrap();
        let refresh = log.iter().find(|r| r.target == "/token").unwrap();
        assert_eq!(form(&refresh.body, "grant_type").as_deref(), Some("refresh_token"));
        assert_eq!(form(&refresh.body, "refresh_token").as_deref(), Some("1//refresh"));
        let first = log.iter().find(|r| r.target.contains("/events")).unwrap();
        assert_eq!(param(&first.target, "singleEvents").as_deref(), Some("true"));
        assert_eq!(
            param(&first.target, "timeMin").as_deref(),
            Some("2026-09-30T12:00:00+00:00")
        );
    }
    let cache = google.take_updates().cache.unwrap();
    assert_eq!(cache["calendars"]["camille@gmail.com"]["syncToken"], "s1");
    assert_eq!(cache["calendars"]["camille@gmail.com"]["account"], "account-1");

    // 2. Incrémentale : une requête, sans fenêtre (incompatible avec `syncToken`).
    let before = log.lock().unwrap().len();
    google.sync(now).await.unwrap();
    let requests: Vec<_> = log.lock().unwrap()[before..].to_vec();
    assert_eq!(requests.len(), 1, "une requête par agenda : {requests:?}");
    assert_eq!(param(&requests[0].target, "syncToken").as_deref(), Some("s1"));
    assert_eq!(param(&requests[0].target, "timeMin"), None);
    assert_eq!(titles(&google), ["Dentiste", "Atelier"]);

    // 3. Hors ligne, au lancement suivant : le cache suffit.
    let cache = google.take_updates().cache.unwrap();
    let offline = connected("http://127.0.0.1:9");
    offline.restore_cache(cache);
    assert_eq!(titles(&offline), ["Dentiste", "Atelier"]);
    assert_eq!(
        offline
            .invoke("events", json!({ "from": from, "to": to }))
            .await
            .unwrap()["events"][1]["title"],
        "Atelier"
    );
    let report = offline.sync(now).await.unwrap();
    assert_eq!(report["errors"].as_array().unwrap().len(), 1);
    assert_eq!(
        titles(&offline),
        ["Dentiste", "Atelier"],
        "un échec ne vide pas le cache"
    );

    // 4. Jeton périmé (`410 Gone`) : synchronisation complète, depuis un cache vide.
    google.sync(now).await.unwrap();
    assert_eq!(titles(&google), ["Revue de sprint", "Dentiste"]);
    assert_eq!(
        google.cache.read().unwrap().calendars["camille@gmail.com"]
            .sync_token
            .as_deref(),
        Some("s1")
    );
}

/// Deux comptes et l'agenda « Famille » qu'ils affichent tous deux : chaque agenda renvoie un
/// évènement à son nom ; `revoked` : jetons d'actualisation refusés ; `lost` : agendas qu'un
/// jeton d'accès ne voit plus (`404`).
fn shared_api(revoked: &'static [&'static str], lost: &'static [(&'static str, &'static str)]) -> Handler {
    Arc::new(move |r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, revoked);
        }
        if r.target == "/revoke" {
            return ok(json!({}));
        }
        let Some((calendar, token)) = events_request(r) else {
            return (404, String::new(), vec![]);
        };
        if lost.contains(&(calendar.as_str(), token.as_str())) {
            return (
                404,
                json!({ "error": { "code": 404, "message": "Not Found" } }).to_string(),
                vec![],
            );
        }
        // Le jeton de synchronisation dit qui a lu : un autre compte ne peut pas le rejouer.
        let mine = format!("s-{token}");
        match param(&r.target, "syncToken") {
            None => page(
                &mine,
                json!([event(
                    &format!("e-{}", calendar.split('@').next().unwrap()),
                    "2026-11-02T09:00:00+01:00",
                    &format!("Chez {calendar}")
                )]),
            ),
            Some(sent) if sent == mine => page(&mine, json!([])),
            Some(_) => (
                410,
                json!({ "error": { "code": 410, "message": "Sync token is no longer valid" } }).to_string(),
                vec![],
            ),
        }
    })
}

fn window() -> (DateTime<Utc>, DateTime<Utc>, DateTime<Utc>) {
    (
        "2026-10-30T12:00:00Z".parse().unwrap(),
        "2026-11-01T00:00:00Z".parse().unwrap(),
        "2026-11-08T00:00:00Z".parse().unwrap(),
    )
}

#[tokio::test]
async fn un_agenda_vu_de_deux_comptes_n_est_lu_et_affiche_qu_une_fois() {
    let (base, log) = serve(shared_api(&[], &[])).await;
    let google = two_accounts(&base);
    let (now, from, to) = window();

    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    assert_eq!(report["reconnect"], json!([]));
    // Trois agendas, trois requêtes : « Famille » n'est lu que par le premier compte, chacun
    // avec son propre jeton d'accès.
    let mut requests = events_requests(&log);
    requests.sort();
    assert_eq!(
        requests,
        [
            ("camille@gmail.com".to_owned(), "ya29.refresh".to_owned()),
            (FAMILY.to_owned(), "ya29.refresh".to_owned()),
            ("noah@gmail.com".to_owned(), "ya29.noah".to_owned()),
        ]
    );
    let events = google.events(from, to);
    let ids: Vec<_> = events.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(
        ids,
        [
            "google:camille@gmail.com:e-camille",
            "google:famille@group.calendar.google.com:e-famille",
            "google:noah@gmail.com:e-noah",
        ],
        "l'identifiant ne dépend pas du compte"
    );
    // Chaque évènement dit quel compte l'affiche ; l'agenda partagé porte le nom que lui donne
    // le compte qui l'a lu.
    assert_eq!(events[1].account_email.as_deref(), Some("camille@gmail.com"));
    assert_eq!(events[1].calendar_name, "Famille (Camille)");
    assert_eq!(events[2].account_id.as_deref(), Some("account-2"));
    let cache = google.take_updates().cache.unwrap();
    assert_eq!(cache["calendars"][FAMILY]["account"], "account-1");

    // Synchronisation suivante : incrémentale partout, toujours trois requêtes.
    let before = log.lock().unwrap().len();
    google.sync(now).await.unwrap();
    let again: Vec<_> = log.lock().unwrap()[before..].to_vec();
    assert_eq!(again.len(), 3, "{again:?}");
    assert!(again.iter().all(|r| param(&r.target, "syncToken").is_some()));
    assert_eq!(google.events(from, to), events);

    // Décoché chez Camille : Noah l'affiche encore, il le relit en entier à son nom.
    let mut shown = google.config().unwrap();
    shown["accounts"][0]["calendars"][1]["selected"] = json!(false);
    google.configure(shown).unwrap();
    let before = log.lock().unwrap().len();
    google.sync(now).await.unwrap();
    let family: Vec<_> = log.lock().unwrap()[before..]
        .iter()
        .filter(|r| events_request(r).is_some_and(|(calendar, _)| calendar == FAMILY))
        .cloned()
        .collect();
    assert_eq!(family.len(), 1);
    assert_eq!(
        events_request(&family[0]).unwrap().1,
        "ya29.noah",
        "relu par l'autre compte"
    );
    assert_eq!(param(&family[0].target, "syncToken"), None, "en entier");
    let events = google.events(from, to);
    assert_eq!(events.len(), 3);
    assert_eq!(events[1].id, "google:famille@group.calendar.google.com:e-famille");
    assert_eq!(events[1].account_id.as_deref(), Some("account-2"));
    assert_eq!(events[1].calendar_name, "Famille");
}

#[tokio::test]
async fn un_acces_retire_ne_touche_que_son_compte() {
    // Accès de Camille retiré dans son compte Google ; Noah n'est pas concerné.
    let (base, log) = serve(shared_api(&["1//refresh"], &[])).await;
    let google = two_accounts(&base);
    let (now, from, to) = window();
    // Cache déjà rempli par Camille, à la session précédente.
    google.restore_cache(json!({ "calendars": {
        "camille@gmail.com": { "account": "account-1", "syncToken": "s-ya29.refresh", "events": [
            { "id": "vieux", "title": "Déjà en cache", "start": "2026-11-03T09:00:00+01:00", "end": "2026-11-03T10:00:00+01:00" }
        ] },
        FAMILY: { "account": "account-1", "syncToken": "s-ya29.refresh", "events": [] }
    } }));

    let report = google.sync(now).await.unwrap();
    // Une ligne pour le compte, qui dit lequel reconnecter ; pas une par agenda.
    let errors = report["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1, "{report}");
    assert_eq!(errors[0]["calendar"], "camille@gmail.com");
    assert_eq!(errors[0]["accountId"], "account-1");
    assert!(errors[0]["message"].as_str().unwrap().contains("reconnectez ce compte"));
    assert_eq!(report["reconnect"], json!(["account-1"]));
    assert_eq!(report["connected"], true, "Noah reste connecté");

    // Le compte reste dans la liste, sans jeton, avec ses agendas cochés.
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["accounts"][0]["id"], "account-1");
    assert_eq!(stored["accounts"][0]["token"], "");
    assert_eq!(stored["accounts"][0]["calendars"][0]["selected"], true);
    assert_eq!(stored["accounts"][1]["token"], "1//noah");
    let shown = google.config().unwrap();
    assert_eq!(shown["accounts"][0]["hasToken"], false);
    assert_eq!(shown["accounts"][1]["hasToken"], true);

    // Noah a été lu, et il a repris « Famille » dans la même synchronisation.
    let requests = events_requests(&log);
    assert!(requests.contains(&("noah@gmail.com".to_owned(), "ya29.noah".to_owned())));
    assert!(requests.contains(&(FAMILY.to_owned(), "ya29.noah".to_owned())));
    let titles: Vec<_> = google.events(from, to).into_iter().map(|e| e.title).collect();
    assert_eq!(
        titles,
        [
            "Chez famille@group.calendar.google.com",
            "Chez noah@gmail.com",
            "Déjà en cache"
        ],
        "le cache du compte à reconnecter reste lisible"
    );
    assert_eq!(google.cache.read().unwrap().calendars[FAMILY].account, "account-2");

    // Synchronisations suivantes : le compte sans jeton n'est plus interrogé, et ce n'est plus
    // une erreur ; la liste des comptes à reconnecter le dit toujours.
    let before = log.lock().unwrap().len();
    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    assert_eq!(report["reconnect"], json!(["account-1"]));
    assert!(report["lastSync"].is_string());
    assert!(log.lock().unwrap()[before..].iter().all(|r| r.target != "/token"));
    assert!(google.take_updates().config.is_none(), "rien à réenregistrer");
}

#[tokio::test]
async fn un_agenda_perdu_par_un_compte_est_relu_par_l_autre() {
    // « Famille » n'est plus partagé avec Camille (`404`), qui tenait son cache.
    let (base, log) = serve(shared_api(&[], &[(FAMILY, "ya29.refresh")])).await;
    let google = two_accounts(&base);
    let (now, from, to) = window();
    let report = google.sync(now).await.unwrap();
    assert_eq!(
        report["errors"],
        json!([]),
        "repris par l'autre compte : pas une erreur"
    );
    let family: Vec<_> = events_requests(&log)
        .into_iter()
        .filter(|(calendar, _)| calendar == FAMILY)
        .map(|(_, token)| token)
        .collect();
    assert_eq!(family, ["ya29.refresh", "ya29.noah"]);
    let events = google.events(from, to);
    assert_eq!(events.len(), 3);
    assert_eq!(google.cache.read().unwrap().calendars[FAMILY].account, "account-2");

    // Perdu par le seul compte qui l'affiche : l'erreur nomme l'agenda, le reste est lu.
    let (base, _) = serve(shared_api(&[], &[("camille@gmail.com", "ya29.refresh")])).await;
    let google = two_accounts(&base);
    let report = google.sync(now).await.unwrap();
    let errors = report["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1, "{report}");
    assert_eq!(errors[0]["calendar"], "Camille");
    assert!(errors[0]["message"].as_str().unwrap().contains("introuvable"));
    assert_eq!(google.events(from, to).len(), 2);
}

#[tokio::test]
async fn deconnecter_un_compte_garde_les_autres() {
    let (base, log) = serve(shared_api(&[], &[])).await;
    let google = two_accounts(&base);
    let (now, from, to) = window();
    google.sync(now).await.unwrap();
    google.take_updates();

    // Sans compte désigné, ou avec un compte inconnu : rien n'est déconnecté.
    for input in [json!({}), json!({ "accountId": "account-9" })] {
        let error = google.invoke("disconnect", input).await.unwrap_err();
        assert_eq!(error.code, ErrorCode::InvalidInput);
    }
    assert_eq!(google.config_snapshot().accounts.len(), 2);

    let config = google
        .invoke("disconnect", json!({ "accountId": "account-1" }))
        .await
        .unwrap();
    assert_eq!(
        (config["connected"].as_bool(), config["revoked"].as_bool()),
        (Some(true), Some(true))
    );
    // Seul le jeton de ce compte est révoqué chez Google.
    {
        let log = log.lock().unwrap();
        let revokes: Vec<_> = log.iter().filter(|r| r.target == "/revoke").collect();
        assert_eq!(revokes.len(), 1);
        assert_eq!(revokes[0].method, "POST");
        assert_eq!(form(&revokes[0].body, "token").as_deref(), Some("1//refresh"));
    }
    let updates = google.take_updates();
    let stored = updates.config.unwrap();
    assert_eq!(stored["accounts"].as_array().unwrap().len(), 1);
    assert_eq!(stored["accounts"][0]["id"], "account-2");
    assert_eq!(stored["accounts"][0]["token"], "1//noah");
    // Le cache de l'agenda que lui seul affichait part aussitôt ; « Famille », que Noah affiche
    // aussi, reste lisible en attendant d'être relu.
    let cache = updates.cache.unwrap();
    assert!(cache["calendars"].get("camille@gmail.com").is_none());
    assert!(cache["calendars"].get(FAMILY).is_some());
    let events = google.events(from, to);
    assert_eq!(events.len(), 2);
    assert!(events.iter().all(|e| e.account_id.as_deref() == Some("account-2")));

    // Synchronisation suivante : Noah relit « Famille » en entier, à son nom.
    let before = log.lock().unwrap().len();
    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    let family: Vec<_> = log.lock().unwrap()[before..]
        .iter()
        .filter(|r| events_request(r).is_some_and(|(calendar, _)| calendar == FAMILY))
        .cloned()
        .collect();
    assert_eq!(family.len(), 1);
    assert_eq!(events_request(&family[0]).unwrap().1, "ya29.noah");
    assert_eq!(param(&family[0].target, "syncToken"), None);
    assert_eq!(google.cache.read().unwrap().calendars[FAMILY].account, "account-2");
    assert_eq!(google.events(from, to).len(), 2);

    // Dernier compte : plus rien de connecté, plus de cache d'agenda.
    let config = google
        .invoke("disconnect", json!({ "accountId": "account-2" }))
        .await
        .unwrap();
    assert_eq!(config["connected"], false);
    assert_eq!(config["accounts"], json!([]));
    assert!(google.cache.read().unwrap().calendars.is_empty());
}

#[tokio::test]
async fn relire_les_agendas_d_un_compte_ou_de_tous() {
    let (base, log) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        if !r.target.starts_with("/calendar/v3/users/me/calendarList") {
            return (404, String::new(), vec![]);
        }
        if r.headers.contains("authorization: bearer ya29.noah") {
            // « Famille » n'est plus partagé avec Noah ; un nouvel agenda est apparu.
            return ok(json!({ "items": [
                { "id": "noah@gmail.com", "summary": "Noah", "primary": true, "selected": true },
                { "id": "sport", "summary": "Sport", "selected": true }
            ]}));
        }
        ok(json!({ "items": [
            { "id": "camille@gmail.com", "summary": "Camille", "primary": true, "selected": false }
        ]}))
    }))
    .await;
    let google = two_accounts(&base);
    let lists = |log: &Log| {
        log.lock()
            .unwrap()
            .iter()
            .filter(|r| r.target.contains("calendarList"))
            .count()
    };

    // Un compte : lui seul est relu, les cases déjà choisies sont gardées.
    let config = google
        .invoke("calendars", json!({ "accountId": "account-2" }))
        .await
        .unwrap();
    assert_eq!(lists(&log), 1);
    let noah = config["accounts"][1]["calendars"].as_array().unwrap();
    assert_eq!(
        noah.iter().map(|c| c["id"].as_str().unwrap()).collect::<Vec<_>>(),
        ["noah@gmail.com", "sport"]
    );
    assert_eq!(
        config["accounts"][0]["calendars"].as_array().unwrap().len(),
        2,
        "Camille intacte"
    );

    // Sans compte (l'outil de l'IA) : tous les comptes connectés. Une adresse encore inconnue
    // (connexion interrompue d'une ancienne version) est lue dans la liste.
    google.config.write().unwrap().accounts[0].email = None;
    let config = google.invoke("calendars", json!({})).await.unwrap();
    assert_eq!(lists(&log), 3);
    assert_eq!(config["accounts"][0]["email"], "camille@gmail.com");
    let camille = config["accounts"][0]["calendars"].as_array().unwrap();
    assert_eq!(camille.len(), 1);
    assert_eq!(
        camille[0]["selected"], true,
        "la case de l'utilisateur prime sur Google"
    );
    // L'interface ne voit toujours aucun jeton.
    for secret in ["ya29", "1//"] {
        assert!(!config.to_string().contains(secret), "{secret}");
    }
    let error = google
        .invoke("calendars", json!({ "accountId": "account-9" }))
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::InvalidInput);
}

/// Les comptes se synchronisent en parallèle : le faux serveur ne répond à l'agenda d'un compte
/// qu'une fois la requête de l'autre arrivée. Lus l'un après l'autre, ils s'attendraient en
/// vain et la synchronisation échouerait.
#[tokio::test]
async fn les_comptes_ne_s_attendent_pas() {
    let arrived = Arc::new((Mutex::new(Vec::<String>::new()), std::sync::Condvar::new()));
    let gate = arrived.clone();
    let (base, _) = serve(Arc::new(move |r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        let Some((calendar, token)) = events_request(r) else {
            return (404, String::new(), vec![]);
        };
        let (seen, signal) = &*gate;
        let mut seen = seen.lock().unwrap();
        seen.push(calendar.clone());
        signal.notify_all();
        let other = if calendar == "camille@gmail.com" {
            "noah@gmail.com"
        } else {
            "camille@gmail.com"
        };
        let (seen, timeout) = signal
            .wait_timeout_while(seen, Duration::from_secs(5), |seen| !seen.iter().any(|c| c == other))
            .unwrap();
        drop(seen);
        if timeout.timed_out() {
            return (500, String::new(), vec![]);
        }
        page(&format!("s-{token}"), json!([]))
    }))
    .await;
    let mut second = noah();
    second.calendars.truncate(1);
    let google = with_accounts(&base, vec![camille(), second]);
    let report = google.sync(Utc::now()).await.unwrap();
    assert_eq!(report["errors"], json!([]), "{report}");
    assert_eq!(arrived.0.lock().unwrap().len(), 2);
}

/// Un compte injoignable (ici, son jeton ne se renouvelle pas) n'empêche pas l'autre d'être lu,
/// et ne passe pas pour un compte à reconnecter.
#[tokio::test]
async fn un_compte_en_panne_ne_retient_pas_l_autre() {
    let (base, _) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            if form(&r.body, "refresh_token").as_deref() == Some("1//refresh") {
                return (503, json!({ "error": "backend_error" }).to_string(), vec![]);
            }
            return token_endpoint(r, &[]);
        }
        match events_request(r) {
            Some((calendar, token)) => page(
                &format!("s-{token}"),
                json!([event("e", "2026-11-02T09:00:00+01:00", &calendar)]),
            ),
            None => (404, String::new(), vec![]),
        }
    }))
    .await;
    let google = two_accounts(&base);
    let (now, from, to) = window();
    let report = google.sync(now).await.unwrap();
    let errors = report["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1, "une ligne pour le compte : {report}");
    assert_eq!(errors[0]["accountId"], "account-1");
    assert_eq!(report["reconnect"], json!([]), "panne passagère : le jeton est gardé");
    assert_eq!(google.config_snapshot().accounts[0].token, "1//refresh");
    assert!(google.take_updates().config.is_none());
    // Noah est lu ; « Famille », confié à Camille, attend son retour plutôt que de changer
    // de compte pour une panne passagère.
    let titles: Vec<_> = google.events(from, to).into_iter().map(|e| e.title).collect();
    assert_eq!(titles, ["noah@gmail.com"]);
    assert!(report["lastSync"].is_null(), "pas de synchronisation complète réussie");
}

#[tokio::test]
async fn adresse_ical_sans_compte() {
    let ics = "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x@google.com\r\nDTSTART:20261105T170000Z\r\n\
DTEND:20261105T180000Z\r\nSUMMARY:Chorale\r\nBEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT30M\r\nEND:VALARM\r\n\
END:VEVENT\r\nEND:VCALENDAR\r\n";
    let (base, log) = serve(Arc::new(move |r: &Seen| {
        if !r.target.starts_with("/calendar/ical/") {
            return (404, String::new(), vec![]);
        }
        if r.headers.contains("if-none-match: \"v1\"") {
            return (304, String::new(), vec![]);
        }
        (
            200,
            ics.to_owned(),
            vec![("ETag", "\"v1\"".into()), ("Content-Type", "text/calendar".into())],
        )
    }))
    .await;
    let google = connector(&base);
    let feed = "https://calendar.google.com/calendar/ical/famille%40gmail.com/private-abc/basic.ics";
    let stored = google
        .configure(json!({ "client": { "id": "" }, "feeds": [{ "name": "Famille", "secret": feed }] }))
        .unwrap();
    assert_eq!(stored["feeds"][0]["secret"], feed);
    assert!(!google.config().unwrap().to_string().contains("private-abc"));

    let now: DateTime<Utc> = "2026-10-30T12:00:00Z".parse().unwrap();
    google.sync(now).await.unwrap();
    let events = google.events(now, now + chrono::Duration::days(30));
    assert_eq!(events.len(), 1);
    assert_eq!((events[0].title.as_str(), events[0].source), ("Chorale", "ical"));
    assert_eq!(events[0].calendar_name, "Famille");
    assert_eq!(events[0].reminders, vec![30]);
    assert!(google.take_updates().cache.is_some());

    // Fichier inchangé (ETag) : rien n'est relu ni réécrit, hormis l'heure de synchronisation.
    google.sync(now).await.unwrap();
    assert_eq!(log.lock().unwrap().len(), 2);
    assert_eq!(google.events(now, now + chrono::Duration::days(30)), events);
}
