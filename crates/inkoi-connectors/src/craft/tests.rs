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

    async fn image(&self, _url: &str) -> Result<Option<(Vec<u8>, String)>> {
        Ok(None)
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
    let dir = tempfile::tempdir().unwrap();
    let docs = fetch(&fake, &chosen, dir.path(), &all_images, &|p: Progress| {
        steps.lock().unwrap().push((p.done, p.pending))
    })
    .await
    .unwrap()
    .documents;
    assert_eq!(docs.len(), 2);
    assert_eq!(docs[1].markdown, "Contenu de R2");
    assert_eq!(*steps.lock().unwrap(), [(0, 2), (1, 1), (2, 0)]);

    let fake = FakeCraft {
        reads: StdMutex::default(),
        cancel: Arc::default(),
        cancel_after: Some(1),
    };
    let error = fetch(&fake, &chosen, dir.path(), &all_images, &|_| {})
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Cancelled);
}

/// Adresses d'image des documents lus, comme l'appelant les demanderait pour des pages neuves.
fn all_images(documents: &[ConnectDocument]) -> Vec<String> {
    documents.iter().flat_map(|doc| image_urls(&doc.markdown)).collect()
}

/// Espace fictif dont un document cite des images : celles de Craft sont servies (sauf une).
struct CraftWithImages {
    asked: StdMutex<Vec<String>>,
    cancel_on: Option<&'static str>,
}

const PICTURE: &[u8] = crate::import_check::GPS_PNG;

#[async_trait]
impl CraftApi for CraftWithImages {
    async fn documents(&self) -> Result<Vec<DocumentItem>> {
        Ok(Vec::new())
    }

    async fn markdown(&self, id: &str) -> Result<String> {
        Ok(match id {
            "R1" => "![Le port](https://res.craft.do/a/port.png)\n\n\
                     ![Encore](https://res.craft.do/a/port.png)\n\n\
                     ![Copie](https://res.craft.do/b/copie.png?v=2)\n\n\
                     ![Perdue](https://res.craft.do/a/perdue.png)\n\n\
                     ![Ailleurs](https://exemple.org/ailleurs.png) et ![En clair](http://res.craft.do/c.png)\n"
                .into(),
            _ => "![Seconde](https://res.craft.do/a/seconde.jpg)\n".into(),
        })
    }

    async fn image(&self, url: &str) -> Result<Option<(Vec<u8>, String)>> {
        self.asked.lock().unwrap().push(url.to_owned());
        if self.cancel_on.is_some_and(|stop| url.contains(stop)) {
            return Err(Error::new(ErrorCode::Cancelled));
        }
        Ok(match url {
            url if url.contains("perdue") => None,
            url if url.contains("seconde") => {
                Some((b"pas vraiment un jpeg".to_vec(), "application/octet-stream".into()))
            }
            _ => Some((PICTURE.to_vec(), "image/png".into())),
        })
    }
}

#[tokio::test]
async fn images_de_craft_enregistrees_dans_les_limites_du_connecteur() {
    // Seules les adresses `https` du domaine de Craft sont lues.
    assert!(is_craft_image("https://res.craft.do/user/full/a.png"));
    assert!(!is_craft_image("http://res.craft.do/a.png"));
    assert!(!is_craft_image("https://exemple.org/a.png"));
    assert!(!is_craft_image("https://craft.do.exemple.org/a.png"));
    // Lues comme le convertisseur les lira : chevrons et parenthèses compris, une fois chacune.
    assert_eq!(
        image_urls(
            "![a](https://x.y/1.png) texte ![b](<https://x.y/2 .png>)\n![c](https://x.y/1.png)![d](relatif.png)\n\n![e](https://x.y/f(1).png \"titre\")"
        ),
        ["https://x.y/1.png", "https://x.y/2 .png", "https://x.y/f(1).png"]
    );

    let api = CraftWithImages {
        asked: StdMutex::default(),
        cancel_on: None,
    };
    let chosen = |id: &str| Chosen {
        id: id.into(),
        title: id.into(),
    };
    let dir = tempfile::tempdir().unwrap();
    let fetched = fetch(&api, &[chosen("R1"), chosen("R2")], dir.path(), &all_images, &|_| {})
        .await
        .unwrap();
    // Une requête par adresse de Craft, jamais deux fois la même, aucune ailleurs.
    assert_eq!(
        *api.asked.lock().unwrap(),
        [
            "https://res.craft.do/a/port.png",
            "https://res.craft.do/b/copie.png?v=2",
            "https://res.craft.do/a/perdue.png",
            "https://res.craft.do/a/seconde.jpg",
        ]
    );
    // Deux adresses, la même image : une seule pièce jointe, sous l'identifiant de son contenu.
    let port = &fetched.images.stored["https://res.craft.do/a/port.png"];
    assert_eq!(port, &fetched.images.stored["https://res.craft.do/b/copie.png?v=2"]);
    assert!(
        port.0.ends_with(".png") && inkoi_core::is_attachment_id(&port.0),
        "{}",
        port.0
    );
    // Enregistrée sans ses métadonnées (position GPS, appareil, auteur) : rien à signaler.
    crate::import_check::cleaned(dir.path(), &port.0);
    // La seconde n'est pas une image que l'on sait lire : gardée telle quelle, à dire au rapport.
    assert_eq!(
        fetched.images.unclean.iter().collect::<Vec<_>>(),
        ["https://res.craft.do/a/seconde.jpg"]
    );
    // Type annoncé inutilisable : celui de l'extension.
    let seconde = &fetched.images.stored["https://res.craft.do/a/seconde.jpg"];
    assert!(seconde.0.ends_with(".jpg"), "{}", seconde.0);
    assert_eq!(fetched.written.len(), 2);
    assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 2);
    // Injoignable : notée, pour que le rapport la nomme.
    assert_eq!(
        fetched.images.failed.iter().collect::<Vec<_>>(),
        ["https://res.craft.do/a/perdue.png"]
    );

    // Seules les adresses demandées sont téléchargées : l'appelant les tire des pages qui seront
    // écrites (une page déjà là ne redemande pas ses images). Les documents, eux, sont tous lus.
    let known = CraftWithImages {
        asked: StdMutex::default(),
        cancel_on: None,
    };
    let already = tempfile::tempdir().unwrap();
    let only = |_: &[ConnectDocument]| vec!["https://res.craft.do/a/seconde.jpg".to_owned()];
    let partial = fetch(&known, &[chosen("R1"), chosen("R2")], already.path(), &only, &|_| {})
        .await
        .unwrap();
    assert_eq!(partial.documents.len(), 2);
    assert_eq!(*known.asked.lock().unwrap(), ["https://res.craft.do/a/seconde.jpg"]);
    assert_eq!(partial.images.stored.len(), 1);

    // Limite de tentatives : au-delà, l'adresse est notée en échec (le rapport la nommera), sans
    // qu'aucune requête parte.
    let capped = CraftWithImages {
        asked: StdMutex::default(),
        cancel_on: None,
    };
    let urls: Vec<String> = ["port.png", "perdue.png", "seconde.jpg", "autre.png"]
        .iter()
        .map(|name| format!("https://res.craft.do/a/{name}"))
        .collect();
    let mut limited = Fetched::default();
    let folder = tempfile::tempdir().unwrap();
    super::fetch_images(&capped, &urls, folder.path(), 2, &mut limited)
        .await
        .unwrap();
    assert_eq!(capped.asked.lock().unwrap().len(), 2);
    assert_eq!(limited.images.stored.len() + limited.images.failed.len(), 4);
    assert!(limited.images.failed.contains("https://res.craft.do/a/autre.png"));

    // Interrompu pendant une image : rien n'est renvoyé, et ce qui était enregistré est retiré.
    let api = CraftWithImages {
        asked: StdMutex::default(),
        cancel_on: Some("seconde"),
    };
    let other = tempfile::tempdir().unwrap();
    let error = fetch(&api, &[chosen("R1"), chosen("R2")], other.path(), &all_images, &|_| {})
        .await
        .unwrap_err();
    assert_eq!(error.code, ErrorCode::Cancelled);
    assert_eq!(std::fs::read_dir(other.path()).unwrap().count(), 0);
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

/// Serveur local d'images : répond selon le chemin, et garde les requêtes reçues.
async fn serve_images(requests: Arc<StdMutex<Vec<String>>>, elsewhere: String) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let (requests, elsewhere) = (requests.clone(), elsewhere.clone());
            tokio::spawn(async move {
                let mut buffer = vec![0u8; 4096];
                let n = socket.read(&mut buffer).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..n]).into_owned();
                let path = request.split(' ').nth(1).unwrap_or_default().to_owned();
                requests.lock().unwrap().push(request);
                let redirect = |to: String| {
                    format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                };
                let head = match path.as_str() {
                    "/craft/ailleurs.png" => redirect(format!("{elsewhere}/secret.png")),
                    "/craft/detour.png" => redirect(format!("http://{addr}/craft/ok.png")),
                    "/craft/boucle.png" => redirect(format!("http://{addr}/craft/boucle.png")),
                    "/craft/gros.png" => "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: 40000000\r\nConnection: close\r\n\r\n".to_owned(),
                    "/craft/lent.png" => {
                        tokio::time::sleep(Duration::from_millis(1500)).await;
                        String::new()
                    }
                    _ => format!("HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", PICTURE.len()),
                };
                let _ = socket.write_all(head.as_bytes()).await;
                if head.contains("200 OK") && !head.contains("40000000") {
                    let _ = socket.write_all(PICTURE).await;
                }
                let _ = socket.shutdown().await;
            });
        }
    });
    format!("http://{addr}")
}

/// Le vrai téléchargement d'une image, contre un serveur local : règle d'hôte au départ et à
/// chaque redirection (un saut vers un autre hôte n'est pas suivi : aucune requête n'y part),
/// taille annoncée et délai bornés, pas de jeton.
#[tokio::test]
async fn image_telechargee_dans_les_limites_du_connecteur() {
    fn local(url: &str) -> bool {
        url.starts_with("http://127.0.0.1:") && url.contains("/craft/")
    }
    let (here, there) = (Arc::new(StdMutex::new(Vec::new())), Arc::new(StdMutex::new(Vec::new())));
    let elsewhere = serve_images(there.clone(), String::new()).await;
    let base = serve_images(here.clone(), elsewhere.clone()).await;
    let client = CraftClient::new(
        reqwest::Client::new(),
        base.clone(),
        Some("secret-jeton".into()),
        Arc::default(),
    )
    .with_image_rule(local, Duration::from_millis(400));
    // Image servie : ses octets et son type.
    let image = client.image(&format!("{base}/craft/ok.png")).await.unwrap();
    assert_eq!(image, Some((PICTURE.to_vec(), "image/png".to_owned())));
    // Redirection vers un hôte permis : suivie.
    let image = client.image(&format!("{base}/craft/detour.png")).await.unwrap();
    assert_eq!(image.map(|(data, _)| data.len()), Some(PICTURE.len()));
    // Redirection vers un autre hôte : refusée avant d'être suivie.
    assert_eq!(client.image(&format!("{base}/craft/ailleurs.png")).await.unwrap(), None);
    assert!(
        there.lock().unwrap().is_empty(),
        "une requête est partie vers l'autre hôte"
    );
    // Adresse hors de la règle : aucune requête. Taille annoncée trop grande, serveur muet : rien.
    assert_eq!(client.image(&format!("{elsewhere}/secret.png")).await.unwrap(), None);
    assert!(there.lock().unwrap().is_empty());
    // Redirections sans fin, même vers un hôte permis : abandonnées après quelques sauts.
    assert_eq!(client.image(&format!("{base}/craft/boucle.png")).await.unwrap(), None);
    let loops = here
        .lock()
        .unwrap()
        .iter()
        .filter(|r| r.contains("/craft/boucle.png"))
        .count();
    assert!((2..=8).contains(&loops), "{loops} requêtes");
    assert_eq!(client.image(&format!("{base}/craft/gros.png")).await.unwrap(), None);
    assert_eq!(client.image(&format!("{base}/craft/lent.png")).await.unwrap(), None);
    // La règle du connecteur : `https` et hôte de Craft seulement.
    let strict = CraftClient::new(reqwest::Client::new(), base.clone(), None, Arc::default());
    assert_eq!(strict.image(&format!("{base}/craft/ok.png")).await.unwrap(), None);
    // Jamais le jeton du lien : une image n'en demande pas.
    let requests = here.lock().unwrap();
    assert!(requests.len() >= 5, "{}", requests.len());
    assert!(
        requests
            .iter()
            .all(|r| !r.to_ascii_lowercase().contains("secret-jeton")),
        "{requests:?}"
    );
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
