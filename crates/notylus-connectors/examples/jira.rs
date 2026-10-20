//! Essai du connecteur Jira sur un site réel, en lecture anonyme ou avec un jeton.
//!
//! ```sh
//! cargo run -p notylus-connectors --example jira -- https://issues.apache.org/jira HADOOP-1
//! cargo run -p notylus-connectors --example jira -- https://hibernate.atlassian.net "lazy loading"
//! JIRA_EMAIL=moi@acme.fr JIRA_TOKEN=… cargo run -p notylus-connectors --example jira -- https://acme.atlassian.net PROJ-1
//! ```
//! Le second argument est une clé, une adresse de ticket ou un texte à rechercher.

use notylus_connectors::jira::{guess_deployment, normalize_base_url, parse_key};
use notylus_connectors::{Connector, JiraConnector};
use serde_json::json;

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [site, reference] = args.as_slice() else {
        eprintln!("usage : jira <adresse du site> <clé, adresse ou recherche>");
        std::process::exit(2);
    };
    let base_url = normalize_base_url(site).expect("adresse du site");
    let auth = match (std::env::var("JIRA_EMAIL"), std::env::var("JIRA_TOKEN")) {
        (Ok(username), Ok(token)) => json!({ "type": "basic", "username": username, "token": token }),
        (Err(_), Ok(token)) => json!({ "type": "bearer", "token": token }),
        _ => json!({ "type": "none" }),
    };
    let jira = JiraConnector::new();
    jira.configure(
        json!({ "sites": [{ "baseUrl": base_url, "deployment": guess_deployment(&base_url), "auth": auth }] }),
    )
    .expect("configuration");

    let test = jira.invoke("test", json!({})).await;
    println!(
        "connexion : {}",
        serde_json::to_string(&test.map_err(|e| e.to_string())).unwrap()
    );
    let is_reference = parse_key(reference).is_some() || reference.starts_with("http");
    let result = if is_reference {
        jira.invoke("resolve", json!({ "reference": reference })).await
    } else {
        jira.invoke("search", json!({ "query": reference, "limit": 3 })).await
    };
    match result {
        Ok(value) => println!("{}", serde_json::to_string_pretty(&value).unwrap()),
        Err(error) => eprintln!("erreur : {error}"),
    }
}
