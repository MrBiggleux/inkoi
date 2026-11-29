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
/// Réponse du faux serveur : statut, corps, en-têtes.
type Reply = (u16, String, Vec<(&'static str, String)>);
type Handler = Arc<dyn Fn(&Seen) -> Reply + Send + Sync>;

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
        access_role: Some(AccessRole::Owner),
    }
}

/// Le même agenda, vu avec un autre niveau d'accès.
fn with_role(mut calendar: CalendarChoice, role: AccessRole) -> CalendarChoice {
    calendar.access_role = Some(role);
    calendar
}

fn camille() -> Account {
    Account {
        id: "account-1".into(),
        email: Some("camille@gmail.com".into()),
        token: "1//refresh".into(),
        access_lost: false,
        calendars: vec![choice("camille@gmail.com", "Camille", true)],
    }
}

/// Second compte : son agenda, et l'agenda « Famille » que Camille voit aussi.
fn noah() -> Account {
    Account {
        id: "account-2".into(),
        email: Some("noah@gmail.com".into()),
        token: "1//noah".into(),
        access_lost: false,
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
        // Comme après autant de connexions : le compteur d'identifiants suit.
        config.account_seq = accounts.len() as u32;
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
    // Trois agendas, trois requêtes, chacun avec son propre jeton d'accès. « Famille » n'est lu
    // qu'une fois : les deux comptes y ont le même accès et aucun n'en tient encore le cache,
    // c'est donc le premier de la liste (voir `le_compte_qui_voit_le_mieux_un_agenda_le_lit`
    // quand les accès diffèrent).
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
    assert_eq!(
        stored["accounts"][0]["accessLost"], true,
        "refusé par Google, pas illisible"
    );
    assert_eq!(stored["accounts"][0]["calendars"][0]["selected"], true);
    assert_eq!(stored["accounts"][1]["token"], "1//noah");
    assert!(stored["accounts"][1].get("accessLost").is_none());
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

/// L'adresse iCal est un secret : elle ne doit pas ressortir dans une erreur, que Google soit
/// injoignable ou qu'il réponde autre chose qu'un agenda.
#[tokio::test]
async fn une_erreur_ne_montre_jamais_l_adresse_ical() {
    let feed = "https://calendar.google.com/calendar/ical/famille%40gmail.com/private-abc/basic.ics";
    let config = json!({ "client": { "id": "" }, "feeds": [{ "name": "Famille", "secret": feed }] });
    // Port fermé : la requête n'aboutit pas.
    let google = connector("http://127.0.0.1:9");
    google.configure(config.clone()).unwrap();
    let report = google.sync(Utc::now()).await.unwrap();
    let text = report.to_string();
    assert_eq!(report["errors"].as_array().unwrap().len(), 1, "{report}");
    assert!(report["errors"][0]["message"].as_str().unwrap().contains("injoignable"));
    for secret in ["private-abc", "famille%40gmail.com", "basic.ics"] {
        assert!(!text.contains(secret), "{secret} dans {text}");
    }

    // Réponse coupée en route : même règle pour l'erreur de lecture du corps.
    let (base, _) = serve(Arc::new(|_: &Seen| (500, String::new(), vec![]))).await;
    let google = connector(&base);
    google.configure(config).unwrap();
    let text = google.sync(Utc::now()).await.unwrap().to_string();
    assert!(!text.contains("private-abc"), "{text}");
}

/// Agenda professionnel de Noah, que Camille ne voit qu'en « disponibilités ».
const WORK: &str = "equipe@entreprise.example";

/// Camille (compte repris d'une version à un seul compte) affiche l'agenda professionnel, dont
/// elle n'a que les disponibilités ; Noah, ajouté ensuite, en est le propriétaire.
fn free_busy_and_owner(base: &str) -> GoogleCalendarConnector {
    let mut personal = camille();
    personal.calendars.push(with_role(
        choice(WORK, "Travail (disponibilités)", false),
        AccessRole::FreeBusyReader,
    ));
    let mut professional = noah();
    professional.calendars = vec![choice("noah@gmail.com", "Noah", true), choice(WORK, "Travail", false)];
    with_accounts(base, vec![personal, professional])
}

/// Cache laissé par Camille pour l'agenda professionnel : un créneau occupé, sans détail.
fn busy_cache() -> Value {
    json!({ "calendars": { WORK: {
        "account": "account-1", "syncToken": "s-ya29.refresh", "defaultReminders": [],
        "events": [{ "id": "r1", "title": "(Sans titre)", "start": "2026-11-02T09:00:00+01:00", "end": "2026-11-02T10:00:00+01:00" }]
    } } })
}

/// L'agenda professionnel selon qui le lit : occupé sans titre pour Camille, le détail pour
/// Noah ; `down` : jetons d'accès auxquels Google répond `500` pour cet agenda.
fn work_api(down: &'static [&'static str]) -> Handler {
    Arc::new(move |r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        let Some((calendar, token)) = events_request(r) else {
            return (404, String::new(), vec![]);
        };
        if calendar != WORK {
            return page(&format!("s-{token}"), json!([]));
        }
        if down.contains(&token.as_str()) {
            return (500, String::new(), vec![]);
        }
        let mine = format!("s-{token}");
        match param(&r.target, "syncToken") {
            Some(sent) if sent == mine => page(&mine, json!([])),
            Some(_) => (410, String::new(), vec![]),
            None if token == "ya29.noah" => page(
                &mine,
                json!([event("r1", "2026-11-02T09:00:00+01:00", "Comité de direction")]),
            ),
            None => page(
                &mine,
                json!([{ "id": "r1", "status": "confirmed",
                         "start": { "dateTime": "2026-11-02T09:00:00+01:00" }, "end": { "dateTime": "2026-11-02T10:00:00+01:00" } }]),
            ),
        }
    })
}

#[tokio::test]
async fn le_compte_qui_voit_le_mieux_un_agenda_le_lit() {
    let (base, log) = serve(work_api(&[])).await;
    let google = free_busy_and_owner(&base);
    google.restore_cache(busy_cache());
    let (now, from, to) = window();
    let work = |google: &GoogleCalendarConnector| {
        google
            .events(from, to)
            .into_iter()
            .find(|e| e.calendar_id == WORK)
            .unwrap()
    };
    // Avant : le cache de Camille, sans détail.
    assert_eq!(work(&google).title, "(Sans titre)");
    assert_eq!(work(&google).account_id.as_deref(), Some("account-1"));

    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    // Le propriétaire lit son agenda, en entier : tenir le cache ne suffit pas à le lire quand
    // un autre compte le voit mieux.
    let requests: Vec<_> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|r| events_request(r).is_some_and(|(calendar, _)| calendar == WORK))
        .cloned()
        .collect();
    assert_eq!(requests.len(), 1, "{requests:?}");
    assert_eq!(events_request(&requests[0]).unwrap().1, "ya29.noah");
    assert_eq!(param(&requests[0].target, "syncToken"), None);
    let event = work(&google);
    assert_eq!(event.title, "Comité de direction");
    assert_eq!(
        event.id,
        format!("google:{WORK}:r1"),
        "même identifiant, quel que soit le lecteur"
    );
    assert_eq!(event.account_id.as_deref(), Some("account-2"));
    assert_eq!(event.calendar_name, "Travail");
    assert_eq!(google.cache.read().unwrap().calendars[WORK].account, "account-2");

    // Ensuite : il garde l'agenda, en incrémental.
    let before = log.lock().unwrap().len();
    google.sync(now).await.unwrap();
    let again: Vec<_> = log.lock().unwrap()[before..]
        .iter()
        .filter(|r| events_request(r).is_some_and(|(calendar, _)| calendar == WORK))
        .cloned()
        .collect();
    assert_eq!(again.len(), 1);
    assert_eq!(events_request(&again[0]).unwrap().1, "ya29.noah");
    assert_eq!(param(&again[0].target, "syncToken").as_deref(), Some("s-ya29.noah"));

    // Décoché chez le propriétaire : il ne reste que les disponibilités de Camille.
    let mut shown = google.config().unwrap();
    shown["accounts"][1]["calendars"][1]["selected"] = json!(false);
    google.configure(shown).unwrap();
    google.sync(now).await.unwrap();
    assert_eq!(work(&google).title, "(Sans titre)");
    assert_eq!(work(&google).account_id.as_deref(), Some("account-1"));
}

#[tokio::test]
async fn l_ancien_cache_reste_tant_que_le_meilleur_lecteur_n_a_pas_lu() {
    // Google répond `500` au propriétaire pour cet agenda : la relecture échoue.
    let (base, log) = serve(work_api(&["ya29.noah"])).await;
    let google = free_busy_and_owner(&base);
    google.restore_cache(busy_cache());
    let (now, from, to) = window();
    let report = google.sync(now).await.unwrap();
    let errors = report["errors"].as_array().unwrap();
    assert_eq!(errors.len(), 1, "{report}");
    assert_eq!(errors[0]["accountId"], "account-2");
    // Le cache de Camille n'a pas été remplacé ni vidé, et Camille n'a pas été relancée à la
    // place du propriétaire pour une panne passagère.
    let entry = google.cache.read().unwrap().calendars[WORK].clone();
    assert_eq!(entry.account, "account-1");
    assert_eq!(entry.sync_token.as_deref(), Some("s-ya29.refresh"));
    let event = google
        .events(from, to)
        .into_iter()
        .find(|e| e.calendar_id == WORK)
        .unwrap();
    assert_eq!(event.title, "(Sans titre)");
    assert!(events_requests(&log)
        .iter()
        .all(|(calendar, token)| calendar != WORK || token == "ya29.noah"));
}

/// Réglages enregistrés avant que le niveau d'accès soit gardé : la première synchronisation
/// relit la liste de chaque compte, une fois, pour le connaître.
#[tokio::test]
async fn les_niveaux_d_acces_inconnus_sont_relus_une_fois() {
    let lists = |r: &Seen| -> Option<Reply> {
        if !r.target.starts_with("/calendar/v3/users/me/calendarList") {
            return None;
        }
        Some(if r.headers.contains("authorization: bearer ya29.noah") {
            ok(json!({ "items": [
                { "id": "noah@gmail.com", "summary": "Noah", "primary": true, "selected": true, "accessRole": "owner" },
                { "id": WORK, "summary": "Travail", "selected": true, "accessRole": "owner" }
            ]}))
        } else {
            ok(json!({ "items": [
                { "id": "camille@gmail.com", "summary": "Camille", "primary": true, "selected": true, "accessRole": "owner" },
                { "id": WORK, "summary": "Travail", "selected": true, "accessRole": "freeBusyReader" },
                // Apparu chez Google depuis : la synchronisation ne l'ajoute pas d'elle-même.
                { "id": "nouveau", "summary": "Nouveau", "selected": true, "accessRole": "owner" }
            ]}))
        })
    };
    let inner = work_api(&[]);
    let (base, log) = serve(Arc::new(move |r: &Seen| lists(r).unwrap_or_else(|| inner(r)))).await;
    let google = free_busy_and_owner(&base);
    // Comme enregistré par la version précédente : aucun niveau d'accès, une case décochée.
    {
        let mut config = google.config.write().unwrap();
        for calendar in config.accounts.iter_mut().flat_map(|a| &mut a.calendars) {
            calendar.access_role = None;
        }
        config.accounts[0].calendars.push(CalendarChoice {
            selected: false,
            access_role: None,
            ..choice("ancien", "Ancien", false)
        });
    }
    google.restore_cache(busy_cache());
    let (now, _, _) = window();
    let list_requests = |log: &Log| {
        log.lock()
            .unwrap()
            .iter()
            .filter(|r| r.target.contains("calendarList"))
            .count()
    };

    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    assert_eq!(list_requests(&log), 2, "une requête par compte");
    let config = google.config_snapshot();
    assert_eq!(
        config.accounts[0].calendars[1].access_role,
        Some(AccessRole::FreeBusyReader)
    );
    assert_eq!(config.accounts[1].calendars[1].access_role, Some(AccessRole::Owner));
    // Ni agenda ajouté, ni agenda retiré, ni case changée.
    let ids: Vec<_> = config.accounts[0].calendars.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, ["camille@gmail.com", WORK, "ancien"]);
    assert!(!config.accounts[0].calendars[2].selected);
    // Les niveaux connus dans la même synchronisation : le propriétaire a lu son agenda.
    assert_eq!(google.cache.read().unwrap().calendars[WORK].account, "account-2");
    // Enregistrés, donc plus jamais relus pour cela.
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["accounts"][0]["calendars"][1]["accessRole"], "freeBusyReader");
    google.sync(now).await.unwrap();
    assert_eq!(list_requests(&log), 2);
}

#[tokio::test]
async fn un_identifiant_et_un_cache_ne_passent_pas_a_un_autre_compte() {
    // Léa : un autre compte Google, qui voit aussi « Famille ».
    let inner = shared_api(&[], &[]);
    let (base, log) = serve(Arc::new(move |r: &Seen| {
        if r.target == "/token" && form(&r.body, "code").is_some() {
            return ok(json!({ "access_token": "ya29.lea", "expires_in": 3599, "refresh_token": "1//lea" }));
        }
        if r.target.starts_with("/calendar/v3/users/me/calendarList") {
            return ok(json!({ "items": [
                { "id": "lea@gmail.com", "summary": "Léa", "primary": true, "selected": true, "accessRole": "owner" },
                { "id": FAMILY, "summary": "Famille", "selected": true, "accessRole": "owner" }
            ]}));
        }
        inner(r)
    }))
    .await;
    let google = two_accounts(&base);
    let (now, from, to) = window();
    google.sync(now).await.unwrap();
    assert_eq!(google.cache.read().unwrap().calendars[FAMILY].account, "account-1");

    // Camille (`account-1`) est déconnectée : « Famille », que Noah affiche encore, reste
    // lisible, mais ce cache n'a plus de lecteur ni de jeton de synchronisation.
    google
        .invoke("disconnect", json!({ "accountId": "account-1" }))
        .await
        .unwrap();
    {
        let cache = google.cache.read().unwrap();
        assert_eq!(cache.calendars[FAMILY].account, "");
        assert_eq!(cache.calendars[FAMILY].sync_token, None);
        assert_eq!(cache.calendars[FAMILY].events.len(), 1);
    }
    assert_eq!(google.events(from, to).len(), 2);

    // Un autre compte Google se connecte : il ne reprend pas l'identifiant libéré.
    google.attach_host(browser("4/lea"));
    let config = google.invoke("connect", json!({})).await.unwrap();
    assert_eq!(config["connectedAccountId"], "account-3");
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["accountSeq"], 3);
    let ids: Vec<_> = stored["accounts"]
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["id"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(ids, ["account-2", "account-3"]);

    // « Famille » est relue en entier : le jeton de synchronisation de Camille n'est rejoué
    // par personne.
    let before = log.lock().unwrap().len();
    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"], json!([]));
    let family: Vec<_> = log.lock().unwrap()[before..]
        .iter()
        .filter(|r| events_request(r).is_some_and(|(calendar, _)| calendar == FAMILY))
        .cloned()
        .collect();
    assert_eq!(family.len(), 1, "{family:?}");
    assert_eq!(param(&family[0].target, "syncToken"), None);
    assert_ne!(google.cache.read().unwrap().calendars[FAMILY].account, "account-1");

    // Autre client OAuth : les comptes partent, leur cache aussi (à enregistrer), et les
    // numéros déjà donnés ne reviennent pas.
    google.take_updates();
    google
        .configure(json!({ "client": { "id": "43-autre.apps.googleusercontent.com", "secret": "GOCSPX-autre" } }))
        .unwrap();
    assert!(google.config_snapshot().accounts.is_empty());
    assert!(google.cache.read().unwrap().calendars.is_empty());
    assert_eq!(google.take_updates().cache.unwrap()["calendars"], json!({}));
    google.attach_host(browser("4/lea"));
    let config = google.invoke("connect", json!({})).await.unwrap();
    assert_eq!(config["connectedAccountId"], "account-4");
}

/// Cache relu au lancement après des réglages où un compte a disparu (déconnecté, ou client
/// changé juste avant la fermeture) : il est écarté avant de servir.
#[test]
fn le_cache_d_un_compte_disparu_est_ecarte_au_lancement() {
    let google = with_accounts("http://127.0.0.1:9", vec![noah()]);
    google.restore_cache(json!({ "calendars": {
        "camille@gmail.com": { "account": "account-1", "syncToken": "s1", "events": [] },
        FAMILY: { "account": "account-1", "syncToken": "s2", "events": [
            { "id": "a", "title": "Repas", "start": "2026-11-02T09:00:00+01:00", "end": "2026-11-02T10:00:00+01:00" }
        ] },
        "noah@gmail.com": { "account": "account-2", "syncToken": "s3", "events": [] }
    } }));
    let cache = google.cache.read().unwrap();
    assert!(
        !cache.calendars.contains_key("camille@gmail.com"),
        "plus affiché par personne"
    );
    // Encore affiché par Noah : lisible, mais à relire en entier.
    assert_eq!(cache.calendars[FAMILY].account, "");
    assert_eq!(cache.calendars[FAMILY].sync_token, None);
    assert_eq!(cache.calendars[FAMILY].events.len(), 1);
    // Le cache d'un compte présent n'est pas touché.
    assert_eq!(cache.calendars["noah@gmail.com"].sync_token.as_deref(), Some("s3"));
    drop(cache);
    assert!(
        google.take_updates().cache.is_none(),
        "rien à réenregistrer pour autant"
    );
}

#[tokio::test]
async fn un_jeton_de_synchronisation_refuse_relance_une_lecture_complete() {
    // Google répond `400` au jeton enregistré, sans le dire périmé (`410`).
    let (base, log) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        match (events_request(r), param(&r.target, "syncToken")) {
            (Some(_), Some(_)) => (
                400,
                json!({ "error": { "code": 400, "message": "Invalid sync token value." } }).to_string(),
                vec![],
            ),
            (Some(_), None) => page("s-neuf", json!([event("a", "2026-11-02T09:00:00+01:00", "Revue")])),
            _ => (404, String::new(), vec![]),
        }
    }))
    .await;
    let google = connected(&base);
    google.restore_cache(json!({ "calendars": { "camille@gmail.com": {
        "account": "account-1", "syncToken": "refusé", "events": []
    } } }));
    let (now, from, to) = window();
    let report = google.sync(now).await.unwrap();
    assert_eq!(
        report["errors"],
        json!([]),
        "relu en entier au lieu de rester en erreur"
    );
    let requests: Vec<_> = log
        .lock()
        .unwrap()
        .iter()
        .filter(|r| events_request(r).is_some())
        .cloned()
        .collect();
    assert_eq!(requests.len(), 2);
    assert_eq!(param(&requests[0].target, "syncToken").as_deref(), Some("refusé"));
    assert_eq!(param(&requests[1].target, "syncToken"), None);
    assert_eq!(google.events(from, to).len(), 1);
    assert_eq!(
        google.cache.read().unwrap().calendars["camille@gmail.com"]
            .sync_token
            .as_deref(),
        Some("s-neuf")
    );

    // Un `400` sans jeton de synchronisation reste une erreur, sans boucle.
    let (base, log) = serve(Arc::new(|r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        (
            400,
            json!({ "error": { "code": 400, "message": "Bad Request" } }).to_string(),
            vec![],
        )
    }))
    .await;
    let google = connected(&base);
    let report = google.sync(now).await.unwrap();
    assert_eq!(report["errors"].as_array().unwrap().len(), 1, "{report}");
    assert_eq!(events_requests(&log).len(), 1);
}

#[tokio::test]
async fn la_deconnexion_dit_si_l_acces_a_ete_revoque() {
    // Google ne répond pas à la révocation.
    let (base, log) = serve(Arc::new(|_: &Seen| (500, String::new(), vec![]))).await;
    let revokes = |log: &Log| log.lock().unwrap().iter().filter(|r| r.target == "/revoke").count();
    let google = two_accounts(&base);
    let config = google
        .invoke("disconnect", json!({ "accountId": "account-1" }))
        .await
        .unwrap();
    assert_eq!(config["revoked"], false);
    assert_eq!(config["notRevoked"], "unreachable");
    assert_eq!(revokes(&log), 1);

    // Jeton illisible au trousseau pendant cette session (compte « à reconnecter » sans que
    // Google l'ait refusé) : il existe peut-être encore chez Google, et rien n'a été révoqué.
    let unreadable = Account {
        token: String::new(),
        ..noah()
    };
    let google = with_accounts(&base, vec![camille(), unreadable]);
    let config = google
        .invoke("disconnect", json!({ "accountId": "account-2" }))
        .await
        .unwrap();
    assert_eq!(config["revoked"], false);
    assert_eq!(config["notRevoked"], "noToken");
    assert_eq!(revokes(&log), 1, "aucune requête : il n'y a pas de jeton à présenter");
    assert_eq!(config["accounts"].as_array().unwrap().len(), 1);

    // Jeton déjà refusé par Google : plus rien à révoquer, et c'est vrai.
    let refused = Account {
        token: String::new(),
        access_lost: true,
        ..noah()
    };
    let google = with_accounts(&base, vec![camille(), refused]);
    let config = google
        .invoke("disconnect", json!({ "accountId": "account-2" }))
        .await
        .unwrap();
    assert_eq!(config["revoked"], true);
    assert!(config.get("notRevoked").is_none());
    assert_eq!(revokes(&log), 1);
}

#[tokio::test]
async fn deux_comptes_a_reconnecter_une_ligne_chacun() {
    // Les deux accès sont retirés, et les deux comptes affichent « Famille ».
    let (base, log) = serve(shared_api(&["1//refresh", "1//noah"], &[])).await;
    let google = two_accounts(&base);
    let report = google.sync(Utc::now()).await.unwrap();
    let accounts: Vec<_> = report["errors"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["accountId"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(accounts.len(), 2, "une ligne par compte, sans doublon : {report}");
    assert!(accounts.contains(&"account-1".to_owned()) && accounts.contains(&"account-2".to_owned()));
    assert_eq!(report["reconnect"], json!(["account-1", "account-2"]));
    assert_eq!(report["connected"], false);
    // Chaque jeton n'a été présenté qu'une fois, et aucun agenda n'a été demandé.
    let tokens = log.lock().unwrap().iter().filter(|r| r.target == "/token").count();
    assert_eq!(tokens, 2);
    assert!(events_requests(&log).is_empty());
}

/// Les rappels sont propres à chaque compte : quand un agenda change de lecteur, un évènement
/// dont le rappel a déjà sonné ne doit pas en recevoir un autre, à d'autres minutes.
#[tokio::test]
async fn changer_de_lecteur_ne_fait_pas_ressonner_un_rappel() {
    let now: DateTime<Utc> = "2026-11-02T08:40:00Z".parse().unwrap();
    let timed = |id: &str, start: &str| {
        json!({ "id": id, "status": "confirmed", "summary": id,
                "start": { "dateTime": start }, "end": { "dateTime": start.replace("T09", "T10") } })
    };
    let (base, log) = serve(Arc::new(move |r: &Seen| {
        if r.target == "/token" {
            return token_endpoint(r, &[]);
        }
        let Some((calendar, token)) = events_request(r) else {
            return (404, String::new(), vec![]);
        };
        if calendar != WORK {
            return page(&format!("s-{token}"), json!([]));
        }
        // Synchronisation incrémentale : rien n'a changé chez Google.
        if param(&r.target, "syncToken").is_some() {
            return ok(json!({
                "defaultReminders": [{ "method": "popup", "minutes": 30 }], "nextSyncToken": "s-ya29.noah", "items": []
            }));
        }
        // Chez Noah, l'agenda rappelle 30 minutes avant ; un évènement a ses propres rappels.
        let mut own = timed("demain", "2026-11-03T09:00:00Z");
        own["reminders"] = json!({ "useDefault": false, "overrides": [{ "method": "popup", "minutes": 15 }] });
        ok(json!({
            "defaultReminders": [{ "method": "popup", "minutes": 30 }], "nextSyncToken": "s-ya29.noah",
            "items": [timed("bientot", "2026-11-02T09:00:00Z"), timed("jeudi", "2026-11-05T09:00:00Z"), own,
                      timed("nouveau", "2026-11-02T09:00:00Z")]
        }))
    }))
    .await;
    let google = free_busy_and_owner(&base);
    // Chez Camille, l'agenda rappelait une heure avant : pour « bientot » (dans 20 minutes),
    // le rappel a sonné il y a 40 minutes.
    google.restore_cache(json!({ "calendars": { WORK: {
        "account": "account-1", "syncToken": "s-ya29.refresh", "defaultReminders": [60],
        "events": [
            { "id": "bientot", "title": "bientot", "start": "2026-11-02T09:00:00Z", "end": "2026-11-02T10:00:00Z" },
            { "id": "jeudi", "title": "jeudi", "start": "2026-11-05T09:00:00Z", "end": "2026-11-05T10:00:00Z" },
            { "id": "demain", "title": "demain", "start": "2026-11-03T09:00:00Z", "end": "2026-11-03T10:00:00Z", "reminders": [10] }
        ]
    } } }));
    let reminders = |google: &GoogleCalendarConnector| -> Vec<(String, Vec<u32>)> {
        let mut found: Vec<_> = google
            .events(now - chrono::Duration::days(1), now + chrono::Duration::days(7))
            .into_iter()
            .filter(|e| e.calendar_id == WORK)
            .map(|e| (e.title, e.reminders))
            .collect();
        found.sort();
        found
    };
    assert_eq!(reminders(&google)[0], ("bientot".to_owned(), vec![60]));

    google.sync(now).await.unwrap();
    assert_eq!(google.cache.read().unwrap().calendars[WORK].account, "account-2");
    assert_eq!(
        reminders(&google),
        [
            // Déjà sonné : mêmes minutes qu'avant, donc même clé de rappel côté interface.
            ("bientot".to_owned(), vec![60]),
            // Rien d'échu : les rappels du nouveau lecteur, les siens ou ceux de l'agenda.
            ("demain".to_owned(), vec![15]),
            ("jeudi".to_owned(), vec![30]),
            // Inconnu de l'ancien lecteur : rien n'a pu sonner avant.
            ("nouveau".to_owned(), vec![30]),
        ]
    );
    // Relu aussi loin que le cache garde (60 jours), pas seulement depuis un mois.
    let request = log
        .lock()
        .unwrap()
        .iter()
        .find(|r| events_request(r).is_some_and(|(calendar, _)| calendar == WORK))
        .cloned()
        .unwrap();
    assert_eq!(
        param(&request.target, "timeMin").as_deref(),
        Some("2026-09-03T08:40:00+00:00")
    );
    // La synchronisation suivante, incrémentale, ne défait rien.
    google.sync(now).await.unwrap();
    assert_eq!(reminders(&google)[0], ("bientot".to_owned(), vec![60]));
}
