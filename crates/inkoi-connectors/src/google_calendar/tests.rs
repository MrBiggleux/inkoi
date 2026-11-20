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
                let (status, body, headers) = handler(&request);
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

/// Connecteur déjà connecté (jeton d'actualisation relu au lancement).
fn connected(base: &str) -> GoogleCalendarConnector {
    let google = connector(base);
    if let Ok(mut config) = google.config.write() {
        config.account = Some(Account {
            email: Some("camille@gmail.com".into()),
            token: "1//refresh".into(),
        });
        config.calendars = vec![CalendarChoice {
            id: "camille@gmail.com".into(),
            name: "Camille".into(),
            color: Some("#9fe1e7".into()),
            selected: true,
            primary: true,
        }];
    }
    google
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
    assert_eq!(config["account"]["email"], "camille@gmail.com");
    assert_eq!(config["calendars"][0]["selected"], true);
    assert_eq!(relaunched.config_snapshot(), before.config_snapshot());
    // Rien de neuf à réenregistrer.
    assert!(relaunched.take_updates().config.is_none());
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
    assert_eq!(config["account"]["email"], "camille@gmail.com");
    assert_eq!(config["calendars"][0]["name"], "Camille", "{config}");
    assert_eq!(config["calendars"][0]["selected"], true);
    assert_eq!(config["calendars"][1]["selected"], false);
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
    assert_eq!(stored["account"]["token"], "1//refresh");
    assert!(!stored.to_string().contains("ya29"));
    assert_eq!(google.take_updates(), ConnectorUpdates::default());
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
        return ok(json!({ "access_token": "ya29.renouvele", "expires_in": 3599 }));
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

#[tokio::test]
async fn acces_revoque_et_deconnexion() {
    let (base, log) = serve(Arc::new(|r: &Seen| match r.target.as_str() {
        "/token" => (
            400,
            json!({ "error": "invalid_grant", "error_description": "Token has been expired or revoked." }).to_string(),
            vec![],
        ),
        "/revoke" => ok(json!({})),
        _ => (404, String::new(), vec![]),
    }))
    .await;
    // Accès retiré dans le compte Google : la synchronisation déconnecte proprement.
    let google = connected(&base);
    let report = google.sync(Utc::now()).await.unwrap();
    assert_eq!(report["connected"], false);
    assert!(report["errors"][0]["message"].as_str().unwrap().contains("reconnectez"));
    let stored = google.take_updates().config.unwrap();
    assert_eq!(stored["account"], Value::Null);

    // Déconnexion : le jeton d'actualisation est révoqué chez Google.
    let google = connected(&base);
    let config = google.invoke("disconnect", json!({})).await.unwrap();
    assert_eq!(
        (config["connected"].as_bool(), config["revoked"].as_bool()),
        (Some(false), Some(true))
    );
    let log = log.lock().unwrap();
    let revoke = log.iter().find(|r| r.target == "/revoke").unwrap();
    assert_eq!(revoke.method, "POST");
    assert_eq!(form(&revoke.body, "token").as_deref(), Some("1//refresh"));
    assert_eq!(google.take_updates().config.unwrap()["account"], Value::Null);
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
