//! Tests du connecteur contre un faux serveur Jira local.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

type Seen = Arc<Mutex<Vec<String>>>;

/// Serveur HTTP minimal : répond selon le début du chemin et note chaque requête
/// (« chemin | en-tête Authorization »).
async fn serve(routes: Vec<(&'static str, u16, Value)>) -> (String, Seen) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let seen: Seen = Arc::default();
    let log = seen.clone();
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut buffer = vec![0; 16 * 1024];
            let read = socket.read(&mut buffer).await.unwrap();
            let request = String::from_utf8_lossy(&buffer[..read]).to_string();
            let path = request.split_whitespace().nth(1).unwrap_or_default().to_owned();
            let auth = request
                .lines()
                .find_map(|l| {
                    l.strip_prefix("authorization: ")
                        .or_else(|| l.strip_prefix("Authorization: "))
                })
                .unwrap_or("-")
                .to_owned();
            log.lock().unwrap().push(format!("{path} | {auth}"));
            let (status, body) = routes
                .iter()
                .find(|(prefix, _, _)| path.starts_with(prefix))
                .map(|(_, status, body)| (*status, body.clone()))
                .unwrap_or((404, json!({ "errorMessages": ["Issue does not exist"] })));
            let body = body.to_string();
            let response = format!(
                "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    (format!("http://{address}"), seen)
}

/// Connecteur sans proxy système (le faux serveur est local).
fn connector(sites: Value) -> JiraConnector {
    let mut jira = JiraConnector::new();
    jira.client = reqwest::Client::builder().no_proxy().build().unwrap();
    jira.configure(json!({ "sites": sites })).unwrap();
    jira
}

fn issue_json(key: &str) -> Value {
    json!({
        "key": key,
        "fields": {
            "summary": "Bouton « Payer » inactif",
            "status": { "name": "En cours", "statusCategory": { "key": "indeterminate" } },
            "issuetype": { "name": "Bug" },
            "assignee": { "displayName": "Camille Martin" }
        }
    })
}

#[tokio::test]
async fn cloud_uses_email_and_api_token() {
    let (base, seen) = serve(vec![("/rest/api/2/issue/PAY-42", 200, issue_json("PAY-42"))]).await;
    let jira = connector(json!([{
        "id": "acme", "baseUrl": base, "deployment": "cloud",
        "auth": { "type": "basic", "username": "moi@acme.fr", "token": "jeton" }
    }]));
    let issue = jira.invoke("get_issue", json!({ "key": "pay-42" })).await.unwrap();
    assert_eq!(issue["summary"], "Bouton « Payer » inactif");
    assert_eq!(issue["status"]["category"], "indeterminate");
    assert_eq!(issue["url"], format!("{base}/browse/PAY-42"));
    let request = &seen.lock().unwrap()[0];
    assert!(
        request.starts_with("/rest/api/2/issue/PAY-42?fields=summary%2Cstatus"),
        "{request}"
    );
    assert!(request.ends_with("| Basic bW9pQGFjbWUuZnI6amV0b24="), "{request}");
}

#[tokio::test]
async fn server_uses_personal_access_token() {
    let (base, seen) = serve(vec![("/jira/rest/api/2/issue/OPS-7", 200, issue_json("OPS-7"))]).await;
    let jira = connector(json!([{
        "id": "interne", "baseUrl": format!("{base}/jira"), "deployment": "server",
        "auth": { "type": "bearer", "token": "pat" }
    }]));
    jira.invoke("get_issue", json!({ "key": "OPS-7" })).await.unwrap();
    assert!(seen.lock().unwrap()[0].ends_with("| Bearer pat"));
}

#[tokio::test]
async fn an_address_picks_its_own_site() {
    let (cloud, _) = serve(vec![]).await;
    let (server, seen) = serve(vec![("/jira/rest/api/2/issue/OPS-7", 200, issue_json("OPS-7"))]).await;
    let jira = connector(json!([
        { "id": "cloud", "baseUrl": cloud, "auth": { "type": "none" } },
        { "id": "interne", "baseUrl": format!("{server}/jira"), "deployment": "server", "auth": { "type": "none" } }
    ]));
    let issue = jira
        .invoke(
            "resolve",
            json!({ "reference": format!("{server}/jira/browse/OPS-7?focusedCommentId=1") }),
        )
        .await
        .unwrap();
    assert_eq!(issue["siteId"], "interne");
    assert_eq!(seen.lock().unwrap().len(), 1);

    let unknown = jira
        .invoke(
            "resolve",
            json!({ "reference": "https://autre.atlassian.net/browse/X-1" }),
        )
        .await;
    assert!(unknown
        .unwrap_err()
        .to_string()
        .contains("autre.atlassian.net n'est pas configuré"));
}

#[tokio::test]
async fn search_uses_the_right_api() {
    let results = json!({ "issues": [issue_json("PAY-1"), issue_json("PAY-2")] });
    let (cloud, cloud_seen) = serve(vec![("/rest/api/3/search/jql", 200, results.clone())]).await;
    let (server, server_seen) = serve(vec![("/rest/api/2/search", 200, results)]).await;
    let jira = connector(json!([
        { "id": "cloud", "baseUrl": cloud, "deployment": "cloud", "auth": { "type": "basic", "username": "a", "token": "b" } },
        { "id": "srv", "baseUrl": server, "deployment": "server", "defaultProject": "pay", "auth": { "type": "none" } }
    ]));

    let found = jira
        .invoke("search", json!({ "query": "paiement \"carte\"" }))
        .await
        .unwrap();
    assert_eq!(found.as_array().unwrap().len(), 2);
    let request = cloud_seen.lock().unwrap()[0].clone();
    assert!(
        request.contains("jql=text+%7E+%22paiement+%5C%22carte%5C%22%22+ORDER+BY+updated+DESC"),
        "{request}"
    );

    jira.invoke("search", json!({ "query": "", "siteId": "srv" }))
        .await
        .unwrap();
    let request = server_seen.lock().unwrap()[0].clone();
    assert!(
        request.starts_with("/rest/api/2/search?jql=project+%3D+%22PAY%22+AND+updated+%3E%3D+-30d"),
        "{request}"
    );
}

#[tokio::test]
async fn errors_are_explained() {
    let (base, _) = serve(vec![("/rest/api/2/issue/PAY-1", 401, json!({}))]).await;
    let jira =
        connector(json!([{ "id": "a", "baseUrl": base, "auth": { "type": "basic", "username": "a", "token": "b" } }]));
    let error = jira.invoke("get_issue", json!({ "key": "PAY-1" })).await.unwrap_err();
    assert!(error.to_string().contains("jeton d'API"), "{error}");

    let missing = jira.invoke("get_issue", json!({ "key": "PAY-404" })).await.unwrap_err();
    assert!(missing.to_string().contains("ticket PAY-404 introuvable"), "{missing}");
    // Une clé inexistante ne fait pas échouer la recherche : simplement aucun résultat.
    assert_eq!(
        jira.invoke("search", json!({ "query": "PAY-404" })).await.unwrap(),
        json!([])
    );

    let none = connector(json!([]));
    let error = none.invoke("get_issue", json!({ "key": "PAY-1" })).await.unwrap_err();
    assert!(error.to_string().contains("aucun site Jira configuré"));
}

#[tokio::test]
async fn connection_test_checks_credentials() {
    let (base, seen) = serve(vec![
        (
            "/rest/api/2/serverInfo",
            200,
            json!({ "serverTitle": "Jira Acme", "deploymentType": "Cloud" }),
        ),
        ("/rest/api/2/myself", 200, json!({ "displayName": "Camille Martin" })),
    ])
    .await;
    let jira =
        connector(json!([{ "id": "a", "baseUrl": base, "auth": { "type": "basic", "username": "a", "token": "b" } }]));
    let result = jira.invoke("test", json!({})).await.unwrap();
    assert_eq!(result["user"], "Camille Martin");
    assert_eq!(result["serverTitle"], "Jira Acme");
    assert_eq!(seen.lock().unwrap().len(), 2);
}

#[test]
fn config_is_returned_without_secrets() {
    let jira = connector(
        json!([{ "id": "a", "baseUrl": "acme.atlassian.net", "auth": { "type": "bearer", "token": "très-secret" } }]),
    );
    let config = jira.config().unwrap();
    assert!(!config.to_string().contains("très-secret"));
    assert_eq!(config["sites"][0]["auth"]["hasToken"], true);
}
