//! Tests du connecteur contre un faux serveur Jira local.

use std::sync::{Arc, Mutex};

use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

type Seen = Arc<Mutex<Vec<String>>>;

/// Serveur HTTP minimal : répond selon le début du chemin et note chaque requête
/// (« chemin | en-tête Authorization »). Une route `début*extrait` exige aussi l'extrait
/// plus loin dans l'adresse (paramètre de pagination, par exemple).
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
                .find(|(route, _, _)| match route.split_once('*') {
                    Some((start, needle)) => path.starts_with(start) && path.contains(needle),
                    None => path.starts_with(route),
                })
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

#[tokio::test]
async fn page_tickets_are_fetched_in_one_request() {
    let results = json!({ "issues": [issue_json("PAY-2"), issue_json("PAY-1")] });
    let (cloud, cloud_seen) = serve(vec![("/rest/api/3/search/jql", 200, results.clone())]).await;
    let (server, server_seen) = serve(vec![("/rest/api/2/search", 200, results)]).await;
    let jira = connector(json!([
        { "id": "cloud", "baseUrl": cloud, "deployment": "cloud", "auth": { "type": "none" } },
        { "id": "srv", "baseUrl": server, "deployment": "server", "auth": { "type": "none" } }
    ]));

    let found = jira
        .invoke(
            "get_issues",
            json!({ "keys": ["pay-1", "PAY-2", "PAY-1", "pas une clé"] }),
        )
        .await
        .unwrap();
    // Dans l'ordre demandé, quel que soit l'ordre de Jira.
    let keys: Vec<_> = found.as_array().unwrap().iter().map(|i| i["key"].clone()).collect();
    assert_eq!(keys, vec![json!("PAY-1"), json!("PAY-2")]);
    let seen = cloud_seen.lock().unwrap().clone();
    assert_eq!(seen.len(), 1);
    assert!(
        seen[0].starts_with("/rest/api/3/search/jql?jql=key+in+%28PAY-1%2C+PAY-2%29"),
        "{}",
        seen[0]
    );
    assert!(seen[0].contains("maxResults=2"), "{}", seen[0]);

    jira.invoke("get_issues", json!({ "keys": ["PAY-1"], "siteId": "srv" }))
        .await
        .unwrap();
    let request = server_seen.lock().unwrap()[0].clone();
    assert!(request.starts_with("/rest/api/2/search?jql=key+in"), "{request}");
    assert!(request.contains("validateQuery=warn"), "{request}");

    // Aucune clé valide : aucune requête.
    assert_eq!(
        jira.invoke("get_issues", json!({ "keys": [] })).await.unwrap(),
        json!([])
    );
    assert_eq!(cloud_seen.lock().unwrap().len(), 1);
}

#[tokio::test]
async fn missing_keys_are_dropped_and_the_batch_retried() {
    let (base, seen) = serve(vec![
        // Première requête (avec PAY-404) : refusée comme le fait Jira Cloud.
        (
            "/rest/api/3/search/jql?jql=key+in+%28PAY-1%2C+PAY-404%29",
            400,
            json!({ "errorMessages": ["An issue with key 'PAY-404' does not exist for field 'key'."] }),
        ),
        (
            "/rest/api/3/search/jql?jql=key+in+%28PAY-1%29",
            200,
            json!({ "issues": [issue_json("PAY-1")] }),
        ),
    ])
    .await;
    let jira = connector(json!([{ "id": "a", "baseUrl": base, "deployment": "cloud", "auth": { "type": "none" } }]));
    let found = jira
        .invoke("get_issues", json!({ "keys": ["PAY-1", "PAY-404"] }))
        .await
        .unwrap();
    assert_eq!(found.as_array().unwrap().len(), 1);
    assert_eq!(seen.lock().unwrap().len(), 2);

    // Une autre erreur reste une erreur.
    let (base, _) = serve(vec![("/rest/api/3/search/jql", 401, json!({}))]).await;
    let jira = connector(
        json!([{ "id": "a", "baseUrl": base, "deployment": "cloud", "auth": { "type": "basic", "username": "a", "token": "b" } }]),
    );
    let error = jira
        .invoke("get_issues", json!({ "keys": ["PAY-1"] }))
        .await
        .unwrap_err();
    assert!(error.to_string().contains("jeton d'API"), "{error}");
}

/// Ticket tel que le renvoie une recherche, avec l'identifiant de son statut.
fn listed(key: &str, status_id: &str) -> Value {
    json!({
        "key": key,
        "fields": {
            "summary": format!("Ticket {key}"),
            "status": { "id": status_id, "name": "Statut", "statusCategory": { "key": "new" } },
            "duedate": "2026-11-03"
        }
    })
}

fn page(from: usize, count: usize) -> Vec<Value> {
    (from..from + count).map(|n| listed(&format!("PAY-{n}"), "1")).collect()
}

#[tokio::test]
async fn cloud_lists_are_paginated_by_token() {
    let (base, seen) = serve(vec![
        (
            "/rest/api/3/search/jql*nextPageToken=p3",
            200,
            json!({ "issues": page(200, 50), "isLast": true }),
        ),
        (
            "/rest/api/3/search/jql*nextPageToken=p2",
            200,
            json!({ "issues": page(100, 100), "nextPageToken": "p3" }),
        ),
        (
            "/rest/api/3/search/jql",
            200,
            json!({ "issues": page(0, 100), "nextPageToken": "p2" }),
        ),
    ])
    .await;
    let jira = connector(json!([{ "id": "a", "baseUrl": base, "deployment": "cloud", "auth": { "type": "none" } }]));
    let list = jira
        .invoke("query", json!({ "jql": "project = PAY ORDER BY rank" }))
        .await
        .unwrap();
    assert_eq!(list["issues"].as_array().unwrap().len(), 250);
    assert_eq!(list["truncated"], false);
    assert_eq!(list["issues"][0]["dueDate"], "2026-11-03");
    let requests = seen.lock().unwrap().clone();
    assert_eq!(requests.len(), 3);
    assert!(requests[0].contains("maxResults=100"), "{}", requests[0]);
    assert!(requests[0].contains("fields=summary%2Cstatus"), "{}", requests[0]);

    // Plafond atteint : la dernière page est réduite et la liste marquée tronquée.
    seen.lock().unwrap().clear();
    let list = jira
        .invoke("query", json!({ "jql": "project = PAY", "limit": 150 }))
        .await
        .unwrap();
    assert_eq!(list["issues"].as_array().unwrap().len(), 150);
    assert_eq!(list["truncated"], true);
    assert!(seen.lock().unwrap()[1].contains("maxResults=50"));
}

#[tokio::test]
async fn server_lists_are_paginated_by_offset_and_filters_become_jql() {
    let (base, seen) = serve(vec![
        (
            "/rest/api/2/search*startAt=100",
            200,
            json!({ "issues": page(100, 20), "total": 120 }),
        ),
        (
            "/rest/api/2/search",
            200,
            json!({ "issues": page(0, 100), "total": 120 }),
        ),
    ])
    .await;
    let jira = connector(json!([{ "id": "s", "baseUrl": base, "deployment": "server", "auth": { "type": "none" } }]));
    let list = jira.invoke("query", json!({ "filterId": "10042" })).await.unwrap();
    assert_eq!(list["issues"].as_array().unwrap().len(), 120);
    let requests = seen.lock().unwrap().clone();
    assert_eq!(requests.len(), 2);
    assert!(
        requests[0].starts_with("/rest/api/2/search?jql=filter+%3D+10042"),
        "{}",
        requests[0]
    );

    let invalid = jira.invoke("query", json!({ "filterId": "1 OR x" })).await.unwrap_err();
    assert!(invalid.to_string().contains("filtre invalide"), "{invalid}");
    let empty = jira.invoke("query", json!({ "jql": "  " })).await.unwrap_err();
    assert!(empty.to_string().contains("requête JQL"), "{empty}");
}

#[tokio::test]
async fn favourite_and_saved_filters_are_merged() {
    let (base, _) = serve(vec![
        (
            "/rest/api/3/filter/favourite",
            200,
            json!([{ "id": "10", "name": "Mes bugs", "jql": "type = Bug", "owner": { "displayName": "Moi" } }]),
        ),
        (
            "/rest/api/3/filter/search",
            200,
            json!({ "values": [
                { "id": 10, "name": "Mes bugs", "favourite": true },
                { "id": 11, "name": "Sprint", "jql": "sprint in openSprints()", "favourite": false }
            ] }),
        ),
    ])
    .await;
    let jira = connector(
        json!([{ "id": "a", "baseUrl": base, "deployment": "cloud", "auth": { "type": "basic", "username": "a", "token": "b" } }]),
    );
    let filters = jira.invoke("filters", json!({})).await.unwrap();
    assert_eq!(
        filters,
        json!([
            { "id": "10", "name": "Mes bugs", "jql": "type = Bug", "favourite": true, "owner": "Moi" },
            { "id": "11", "name": "Sprint", "jql": "sprint in openSprints()", "favourite": false, "owner": null }
        ])
    );
}

fn board_config() -> Value {
    json!({ "columnConfig": { "columns": [
        { "name": "À faire", "statuses": [{ "id": "1" }] },
        { "name": "En cours", "statuses": [{ "id": "3" }, { "id": "4" }] },
        { "name": "Terminé", "statuses": [{ "id": "5" }] }
    ] } })
}

#[tokio::test]
async fn scrum_boards_show_the_active_sprint_in_jira_columns() {
    let (base, seen) = serve(vec![
        (
            "/rest/agile/1.0/board?",
            200,
            json!({ "values": [{ "id": 7, "name": "Équipe Paiement", "type": "scrum", "location": { "projectKey": "PAY" } }] }),
        ),
        ("/rest/agile/1.0/board/7/configuration", 200, board_config()),
        (
            "/rest/agile/1.0/board/7/sprint/42/issue",
            200,
            json!({ "total": 4, "issues": [listed("PAY-1", "4"), listed("PAY-2", "1"), listed("PAY-3", "9"), listed("PAY-4", "3")] }),
        ),
        (
            "/rest/agile/1.0/board/7/sprint",
            200,
            json!({ "values": [{ "id": 42, "name": "Sprint 42", "endDate": "2026-11-06T17:00:00.000Z" }] }),
        ),
        (
            "/rest/agile/1.0/board/7",
            200,
            json!({ "id": 7, "name": "Équipe Paiement", "type": "scrum" }),
        ),
    ])
    .await;
    let jira = connector(json!([{ "id": "a", "baseUrl": base, "auth": { "type": "none" } }]));

    let boards = jira.invoke("boards", json!({ "project": "PAY" })).await.unwrap();
    assert_eq!(boards[0]["kind"], "scrum");
    assert_eq!(boards[0]["project"], "PAY");
    assert!(seen.lock().unwrap()[0].contains("projectKeyOrId=PAY"));

    let board = jira.invoke("board", json!({ "boardId": 7 })).await.unwrap();
    assert_eq!(board["sprint"]["name"], "Sprint 42");
    let columns: Vec<_> = board["columns"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            let keys: Vec<_> = c["issues"]
                .as_array()
                .unwrap()
                .iter()
                .map(|i| i["key"].clone())
                .collect();
            (c["name"].clone(), keys)
        })
        .collect();
    // Ordre des colonnes et des tickets de Jira ; un statut sans colonne n'est pas affiché.
    assert_eq!(
        columns,
        vec![
            (json!("À faire"), vec![json!("PAY-2")]),
            (json!("En cours"), vec![json!("PAY-1"), json!("PAY-4")]),
            (json!("Terminé"), vec![]),
        ]
    );
}

#[tokio::test]
async fn kanban_boards_are_loaded_in_batches() {
    let (base, seen) = serve(vec![
        ("/rest/agile/1.0/board/3/configuration", 200, board_config()),
        (
            "/rest/agile/1.0/board/3/issue?startAt=50",
            200,
            json!({ "total": 60, "issues": page(50, 10) }),
        ),
        (
            "/rest/agile/1.0/board/3/issue",
            200,
            json!({ "total": 60, "issues": page(0, 50) }),
        ),
        (
            "/rest/agile/1.0/board/3",
            200,
            json!({ "id": 3, "name": "Support", "type": "kanban" }),
        ),
    ])
    .await;
    let jira = connector(json!([{ "id": "a", "baseUrl": base, "auth": { "type": "none" } }]));
    let board = jira.invoke("board", json!({ "boardId": 3 })).await.unwrap();
    assert_eq!(board["sprint"], Value::Null);
    assert_eq!(board["columns"][0]["issues"].as_array().unwrap().len(), 60);
    let requests = seen.lock().unwrap().clone();
    // Tableau, configuration, puis deux lots de tickets : jamais une requête par ticket.
    assert_eq!(requests.len(), 4, "{requests:?}");
    assert!(requests[2].contains("jql=statusCategory"), "{}", requests[2]);
}

#[tokio::test]
async fn only_tickets_that_mention_me_are_kept() {
    let mention = json!({ "type": "doc", "content": [{ "type": "mention", "attrs": { "id": "acc-1" } }] });
    let (base, seen) = serve(vec![
        (
            "/rest/api/2/myself",
            200,
            json!({ "accountId": "acc-1", "displayName": "Camille Martin" }),
        ),
        (
            "/rest/api/3/search/jql",
            200,
            json!({ "issues": [
                { "key": "PAY-1", "fields": { "summary": "Mentionné", "status": { "name": "En cours", "statusCategory": { "key": "indeterminate" } },
                  "comment": { "comments": [{ "body": mention }] } } },
                { "key": "PAY-2", "fields": { "summary": "Seulement observé", "status": { "name": "En cours", "statusCategory": { "key": "indeterminate" } },
                  "comment": { "comments": [] } } }
            ] }),
        ),
    ])
    .await;
    let jira = connector(
        json!([{ "id": "a", "baseUrl": base, "deployment": "cloud", "auth": { "type": "basic", "username": "a", "token": "b" } }]),
    );
    for _ in 0..2 {
        let found = jira.invoke("mentions", json!({})).await.unwrap();
        assert_eq!(found.as_array().unwrap().len(), 1);
        assert_eq!(found[0]["key"], "PAY-1");
    }
    let requests = seen.lock().unwrap().clone();
    // L'identité n'est lue qu'une fois ; ensuite, une requête par interrogation.
    assert_eq!(
        requests.iter().filter(|r| r.starts_with("/rest/api/2/myself")).count(),
        1
    );
    assert_eq!(requests.len(), 3);
    assert!(
        requests[1].contains("statusCategory+%3D+%22In+Progress%22"),
        "{}",
        requests[1]
    );
    assert!(requests[1].contains("comment"), "{}", requests[1]);

    let anonymous = connector(json!([{ "id": "a", "baseUrl": base, "auth": { "type": "none" } }]));
    assert!(anonymous.invoke("mentions", json!({})).await.is_err());
}
