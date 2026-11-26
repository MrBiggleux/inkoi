//! Tests du connecteur Craft : lecture des réponses, faux espace en mémoire pour l'import, faux
//! serveur local pour les en-têtes, le jeton et la reprise sur `429`. Données fictives.

use std::sync::atomic::AtomicUsize;
use std::sync::Mutex as StdMutex;

use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

use super::*;

#[test]
fn adresse_de_l_api_verifiee() {
    assert_eq!(
        parse_link(" https://connect.craft.do/links/AbC123/api/v1/ ").unwrap(),
        "https://connect.craft.do/links/AbC123/api/v1"
    );
    for bad in [
        "http://connect.craft.do/links/x/api/v1",
        "https://exemple.com/api",
        "https://connect.craft.do.exemple.com/x",
        "https://connect.craft.do/x?jeton=1",
        "pas une adresse",
    ] {
        assert!(parse_link(bad).is_err(), "{bad}");
    }
}

#[test]
fn liste_des_documents_tolerante() {
    let body = json!({ "items": [
        { "id": "d1", "rootBlockId": "R1", "title": "Projet", "lastModifiedAt": "2026-11-20T10:00:00Z" },
        { "rootBlockId": "R2", "title": { "markdown": "Notes" } },
        { "rootBlockId": "R3", "title": "Supprimé", "isDeleted": true },
        { "rootBlockId": "R4", "title": "Corbeille", "deletionStatus": "deleted" },
        { "title": "Sans identifiant" },
    ]});
    let docs = documents_of(&body);
    assert_eq!(docs.iter().map(|d| d.id.as_str()).collect::<Vec<_>>(), ["R1", "R2"]);
    assert_eq!(docs[0].title, "Projet");
    assert_eq!(docs[0].last_modified.as_deref(), Some("2026-11-20T10:00:00Z"));
    assert_eq!(docs[1].title, "Notes");
    assert_eq!(docs[0].page_id, inkoi_core::craft::connect_page_id("R1"));
    // Liste nue.
    assert_eq!(documents_of(&json!([{ "id": "X", "title": "A" }])).len(), 1);
    assert!(documents_of(&json!({ "autre": 1 })).is_empty());
}

#[test]
fn markdown_en_texte_ou_en_json() {
    assert_eq!(
        markdown_of("text/markdown; charset=utf-8", "# A".into()).unwrap(),
        "# A"
    );
    assert_eq!(
        markdown_of("application/json", r##"{"markdown":"# B"}"##.into()).unwrap(),
        "# B"
    );
    assert_eq!(markdown_of("application/json", r#""texte""#.into()).unwrap(), "texte");
    assert!(markdown_of("application/json", r#"{"type":"page"}"#.into()).is_err());
}

#[test]
fn reglages_rangent_l_adresse_et_le_jeton() {
    let connector = CraftConnector::new();
    assert_eq!(
        connector.config().unwrap(),
        json!({ "hasLink": false, "hasToken": false })
    );
    assert!(connector.configure(json!({ "secret": "https://exemple.com" })).is_err());
    let saved = connector
        .configure(json!({ "secret": "https://connect.craft.do/links/x/api/v1", "token": "abc" }))
        .unwrap();
    assert_eq!(
        saved,
        json!({ "secret": "https://connect.craft.do/links/x/api/v1", "token": "abc" })
    );
    // Vide : gardé ; `null` : jeton retiré.
    connector.configure(json!({ "secret": "", "token": "" })).unwrap();
    assert_eq!(
        connector.config().unwrap(),
        json!({ "hasLink": true, "hasToken": true })
    );
    connector.configure(json!({ "token": null })).unwrap();
    assert_eq!(
        connector.config().unwrap(),
        json!({ "hasLink": true, "hasToken": false })
    );
    connector.configure(json!({ "forget": true })).unwrap();
    assert_eq!(
        connector.config().unwrap(),
        json!({ "hasLink": false, "hasToken": false })
    );
}

/// Espace fictif : deux documents ; `cancel_after` annule pendant la lecture.
struct FakeCraft {
    reads: StdMutex<Vec<String>>,
    cancel: Arc<AtomicBool>,
    cancel_after: Option<usize>,
}

#[async_trait]
impl CraftApi for FakeCraft {
    async fn documents(&self) -> Result<Vec<DocumentItem>> {
        Ok(documents_of(&json!({ "items": [
            { "rootBlockId": "R1", "title": "Projet" },
            { "rootBlockId": "R2", "title": "Notes" },
        ]})))
    }

    async fn markdown(&self, id: &str) -> Result<String> {
        let mut reads = self.reads.lock().unwrap();
        reads.push(id.to_owned());
        if self.cancel_after.is_some_and(|n| reads.len() > n) {
            self.cancel.store(true, Ordering::Relaxed);
        }
        if self.cancel.load(Ordering::Relaxed) {
            return Err(Error::new(ErrorCode::Cancelled));
        }
        Ok(format!("Contenu de {id}"))
    }
}

#[tokio::test]
async fn import_lit_chaque_document_et_s_interrompt() {
    let fake = FakeCraft {
        reads: StdMutex::default(),
        cancel: Arc::default(),
        cancel_after: None,
    };
    let chosen = vec![
        Chosen {
            id: "R1".into(),
            title: "Projet".into(),
        },
        Chosen {
            id: "R2".into(),
            title: "Notes".into(),
        },
    ];
    let steps = StdMutex::new(Vec::new());
    let docs = fetch(&fake, &chosen, &|p| steps.lock().unwrap().push((p.done, p.pending)))
        .await
        .unwrap();
    assert_eq!(docs.len(), 2);
    assert_eq!(docs[1].markdown, "Contenu de R2");
    assert_eq!(*steps.lock().unwrap(), [(0, 2), (1, 1), (2, 0)]);

    let fake = FakeCraft {
        reads: StdMutex::default(),
        cancel: Arc::default(),
        cancel_after: Some(1),
    };
    let error = fetch(&fake, &chosen, &|_| {}).await.unwrap_err();
    assert_eq!(error.code, ErrorCode::Cancelled);
}

/// Serveur local : `429` (Retry-After: 0) à la première requête, puis le Markdown ; garde les
/// requêtes reçues.
async fn serve(requests: Arc<StdMutex<Vec<String>>>, count: Arc<AtomicUsize>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let mut buffer = vec![0u8; 4096];
            let n = socket.read(&mut buffer).await.unwrap_or(0);
            requests
                .lock()
                .unwrap()
                .push(String::from_utf8_lossy(&buffer[..n]).into_owned());
            let response = if count.fetch_add(1, Ordering::SeqCst) == 0 {
                "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    .to_owned()
            } else {
                let body = "# Projet\n\nTexte";
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/markdown\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                )
            };
            let _ = socket.write_all(response.as_bytes()).await;
            let _ = socket.shutdown().await;
        }
    });
    format!("http://{addr}")
}

#[tokio::test]
async fn client_reprend_apres_429_avec_le_jeton() {
    let requests = Arc::new(StdMutex::new(Vec::new()));
    let base = serve(requests.clone(), Arc::default()).await;
    let mut client = CraftClient::new(
        reqwest::Client::new(),
        base,
        Some("secret-jeton".into()),
        Arc::default(),
    );
    client.interval = Duration::from_millis(1);
    let markdown = client.markdown("R 1/é").await.unwrap();
    assert_eq!(markdown, "# Projet\n\nTexte");
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    let last = requests[1].to_ascii_lowercase();
    assert!(last.starts_with("get /blocks?id=r%201%2f%c3%a9 "), "{last}");
    assert!(last.contains("accept: text/markdown"), "{last}");
    assert!(last.contains("authorization: bearer secret-jeton"), "{last}");
}

#[tokio::test]
async fn sans_connexion_le_connecteur_le_dit() {
    let connector = CraftConnector::new();
    let error = connector.invoke("documents", json!({})).await.unwrap_err();
    assert!(error.to_string().contains("Réglages"), "{error}");
}
