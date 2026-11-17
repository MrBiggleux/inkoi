use super::*;

fn file(nom: &str, os: &str, arch: Option<&str>, nature: &str) -> ManifestFile {
    ManifestFile {
        nom: nom.into(),
        chemin: format!("notylus/0.5.0/{nom}"),
        os: Some(os.into()),
        arch: arch.map(str::to_string),
        format: Some(nom.rsplit('.').next().unwrap().to_ascii_lowercase()),
        nature: Some(nature.into()),
        taille: Some(10),
        sha256: None,
    }
}

fn version(version: &str) -> ManifestVersion {
    ManifestVersion {
        version: version.into(),
        date: None,
        notes: None,
        fichiers: Vec::new(),
    }
}

/// Clé de test et signature produites par `tauri signer` (minisign), sur « gitsune » (reprises
/// des tests de Gitsune).
const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDAyNDI2RDk2M0NFOUIyNzQKUldSMHN1azhsbTFDQXRSbHJsbkplSHUvUmJWV0JPSGc3ejB1WllXRU5JbFBhSkRrWm5KSXdJVlQK";
const SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSMHN1azhsbTFDQW1wVnJIWWVzc2h3VzY3cnFLdXdqd0kxemRLZmt5NXg4eFp4Y1FKVytweTdxd0RoSTE3YUFXU2ZQWXQ3bXRHWE1Sd21pTTk0S3VaQ2JGYW1vQ1NYaVFZPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzkzMTI2NTYxCWZpbGU6ZGF0YS50eHQKZms2bjU3NDBjYVBpTHM5VnEyS2NDdWZrenZzMWsydGtoeVZ0QlpUd2Y5NTJKS3k4QzM0em1ERkhMUEpjMlFBNkplSnhPeUtVekJrRlUvK1RGMmdZQkE9PQo=";

#[test]
fn version_la_plus_recente() {
    let versions = [
        version("0.4.0"),
        version("0.6.0-beta.1"),
        version("0.5.0"),
        version("pas une version"),
    ];
    let current = semver::Version::parse("0.4.0").unwrap();
    assert_eq!(newest(&versions, &current, false).unwrap().0.to_string(), "0.5.0");
    assert_eq!(newest(&versions, &current, true).unwrap().0.to_string(), "0.6.0-beta.1");
    let latest = semver::Version::parse("0.6.0").unwrap();
    assert!(newest(&versions, &latest, true).is_none());
    // Préversion installée : les suivantes de la même version, puis la version finale.
    let beta = semver::Version::parse("0.6.0-beta.1").unwrap();
    let betas = [version("0.6.0-beta.2"), version("0.7.0-beta.1"), version("0.5.0")];
    assert_eq!(newest(&betas, &beta, false).unwrap().0.to_string(), "0.6.0-beta.2");
    let finale = [version("0.6.0-beta.2"), version("0.6.0")];
    assert_eq!(newest(&finale, &beta, false).unwrap().0.to_string(), "0.6.0");
}

#[test]
fn installateur_du_systeme() {
    let files = [
        file("Inkoi_0.5.0_x64-setup.exe", "windows", Some("x64"), "installateur"),
        file("Inkoi_0.5.0_x64-setup.exe.sig", "windows", Some("x64"), "signature"),
        file("Inkoi-0.5.0-portable.zip", "windows", None, "portable"),
        file("Inkoi_0.5.0_aarch64.dmg", "macos", Some("aarch64"), "installateur"),
        file("Inkoi_0.5.0_amd64.deb", "linux", Some("amd64"), "installateur"),
        file("Inkoi_0.5.0_amd64.AppImage", "linux", Some("amd64"), "installateur"),
    ];
    let (exe, sig) = pick_file(&files, "windows", "x64", false).unwrap();
    assert_eq!(exe.nom, "Inkoi_0.5.0_x64-setup.exe");
    assert_eq!(sig.unwrap().nom, "Inkoi_0.5.0_x64-setup.exe.sig");
    assert!(pick_file(&files, "windows", "arm64", false).is_none());
    let (dmg, none) = pick_file(&files, "macos", "arm64", false).unwrap();
    assert_eq!(dmg.nom, "Inkoi_0.5.0_aarch64.dmg");
    assert!(none.is_none());
    // Linux : le paquet, sauf depuis une AppImage, qui se remplace sur place.
    assert_eq!(
        pick_file(&files, "linux", "x64", false).unwrap().0.nom,
        "Inkoi_0.5.0_amd64.deb"
    );
    assert_eq!(
        pick_file(&files, "linux", "x64", true).unwrap().0.nom,
        "Inkoi_0.5.0_amd64.AppImage"
    );
}

#[test]
fn chemins_et_noms_surs() {
    assert!(safe_path("notylus", "notylus/0.5.0/Inkoi setup.exe"));
    assert!(!safe_path("notylus", "notylus/../gitsune/x.exe"));
    assert!(!safe_path("notylus", "/notylus/x.exe"));
    assert!(!safe_path("notylus", "gitsune/0.1.0/x.exe"));
    assert!(!safe_path("notylus", "notylus\\x.exe"));
    let updater = Updater::new(UpdaterConfig::new("notylus", "0.1.0"));
    assert_eq!(
        updater.file_url("notylus/0.5.0/Inkoi 0.5.0.exe"),
        "https://bestiaire-apps.runasp.net/telechargements/notylus/0.5.0/Inkoi%200.5.0.exe"
    );
    assert_eq!(sanitize("../../evil.exe", "notylus"), "evil.exe");
    assert_eq!(sanitize("..", "notylus"), "notylus-update");
}

#[test]
fn signature_minisign() {
    assert!(verify_signature(b"gitsune", SIG, KEY).is_ok());
    // Signature invalide (contenu modifié d'un octet) : refusée.
    assert!(matches!(
        verify_signature(b"gitsunf", SIG, KEY),
        Err(Error::Signature(_))
    ));
    assert!(matches!(
        verify_signature(b"x", "pas du base64 !", "pas une clé"),
        Err(Error::Signature(_))
    ));
}

#[test]
fn empreinte_et_taille() {
    let mut f = file("a.exe", "windows", None, "installateur");
    f.taille = Some(7);
    f.sha256 = Some("ABC".into());
    assert!(check_file(&f, 7, "abc").is_ok());
    assert!(matches!(check_file(&f, 8, "abc"), Err(Error::Checksum(_))));
    assert!(matches!(check_file(&f, 7, "abd"), Err(Error::Checksum(_))));
}

/// Extrait du vrai manifeste du site (champs inconnus ignorés, `historique` compris).
#[test]
fn manifeste_du_site() {
    let manifest: Manifest = serde_json::from_str(
        r##"{
          "genere": "2026-10-27T18:30:21.505Z",
          "applications": {
            "gitsune": { "versions": [{ "version": "9.0.0", "fichiers": [] }] },
            "notylus": {
              "versions": [{
                "version": "0.4.0", "date": "2026-10-26", "notes": "Nouveautés",
                "fichiers": [{
                  "nom": "Inkoi_0.4.0_x64-setup.exe",
                  "chemin": "notylus/0.4.0/Inkoi_0.4.0_x64-setup.exe",
                  "os": "windows", "arch": "x64", "format": "exe", "nature": "installateur",
                  "taille": 42553042, "modifie": 1793124941919,
                  "sha256": "7724a0cc51298470adfa444a5459f4d72db4c5f231a95d87b003cdc3cbd37875"
                }, {
                  "nom": "Inkoi_0.4.0_x64-setup.exe.sig",
                  "chemin": "notylus/0.4.0/Inkoi_0.4.0_x64-setup.exe.sig",
                  "os": "windows", "arch": "x64", "format": "sig", "nature": "signature",
                  "taille": 420
                }]
              }],
              "historique": [{ "version": "0.4.0", "prerelease": false }]
            }
          }
        }"##,
    )
    .unwrap();
    let updater = Updater::new(UpdaterConfig::new("notylus", "0.3.0").public_key(Some(KEY)));
    let (info, candidate) = updater.select(&manifest, false, ("windows", "x64"), false).unwrap();
    assert_eq!(info.version, "0.4.0");
    assert_eq!(info.notes, "Nouveautés");
    assert_eq!(info.file.as_ref().unwrap().size, 42553042);
    assert!(info.signed && info.installs);
    assert_eq!(info.page_url, "https://bestiaire-apps.runasp.net/#/notylus");
    assert!(candidate.unwrap().signature.is_some());
    // Version installée la plus récente : rien. Application absente du manifeste : rien.
    let latest = Updater::new(UpdaterConfig::new("notylus", "0.4.0"));
    assert!(latest.select(&manifest, false, ("windows", "x64"), false).is_none());
    let other = Updater::new(UpdaterConfig::new("inkoi", "0.1.0"));
    assert!(other.select(&manifest, false, ("windows", "x64"), false).is_none());
    // macOS : pas d'installateur publié, la page du site est proposée.
    let (mac, none) = updater.select(&manifest, false, ("macos", "arm64"), false).unwrap();
    assert!(mac.file.is_none() && !mac.signed && !mac.installs && none.is_none());
}

/* ── Téléchargement de bout en bout, sur un petit serveur local ──────────────────── */

/// Serveur HTTP minimal : sert `files` (chemin → contenu) et répond 404 sinon.
async fn serve(files: Vec<(String, Vec<u8>)>) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            let files = files.clone();
            tokio::spawn(async move {
                let mut buffer = vec![0; 8192];
                let n = socket.read(&mut buffer).await.unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..n]);
                let path = request.split_whitespace().nth(1).unwrap_or("/").to_string();
                let found = files.iter().find(|(p, _)| *p == path).map(|(_, body)| body.clone());
                let (status, body) = match found {
                    Some(body) => ("200 OK", body),
                    None => ("404 Not Found", Vec::new()),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = socket.write_all(head.as_bytes()).await;
                let _ = socket.write_all(&body).await;
            });
        }
    });
    address
}

/// Site d'essai : un manifeste avec la version 9.0.0 pour ce système, son installateur
/// (`content`, empreinte `sha256`) et, si donnée, sa signature.
fn site_with(content: &[u8], signature: Option<&str>, sha256: &str) -> Vec<(String, Vec<u8>)> {
    let (os, arch) = platform();
    let format = formats(os, false)[0];
    let name = format!("Inkoi_9.0.0.{format}");
    let entry = |nom: &str, nature: &str, format: &str, extra: &str| {
        format!(
            r#"{{"nom":"{nom}","chemin":"notylus/9.0.0/{nom}","os":"{os}","arch":"{arch}","format":"{format}","nature":"{nature}"{extra}}}"#
        )
    };
    let mut entries = vec![entry(
        &name,
        "installateur",
        format,
        &format!(r#","taille":{},"sha256":"{sha256}""#, content.len()),
    )];
    if signature.is_some() {
        entries.push(entry(&format!("{name}.sig"), "signature", "sig", ""));
    }
    let manifest = format!(
        r#"{{"applications":{{"notylus":{{"versions":[{{"version":"9.0.0","fichiers":[{}]}}]}}}}}}"#,
        entries.join(",")
    );
    let mut files = vec![
        ("/telechargements/manifeste.json".to_string(), manifest.into_bytes()),
        (format!("/telechargements/notylus/9.0.0/{name}"), content.to_vec()),
    ];
    if let Some(signature) = signature {
        files.push((
            format!("/telechargements/notylus/9.0.0/{name}.sig"),
            signature.as_bytes().to_vec(),
        ));
    }
    files
}

fn sha(content: &[u8]) -> String {
    format!("{:x}", Sha256::digest(content))
}

async fn run(files: Vec<(String, Vec<u8>)>, key: Option<&str>, current: &str) -> Result<()> {
    let site = serve(files).await;
    let client = bestiaire_net::ClientConfig::new(bestiaire_net::AppIdentity::new("Test", "0"))
        .allow_local_network()
        .build()?;
    let mut config = UpdaterConfig::new("notylus", current).public_key(key);
    config.site = site;
    // Un dossier par essai : les tests tournent en parallèle sur la même version.
    config.download_dir = std::env::temp_dir().join(format!("bestiaire-updater-{current}-{}", std::process::id()));
    let updater = Updater::new(config);
    let info = updater.check(&client, false).await?.expect("version proposée");
    assert_eq!(info.version, "9.0.0");
    updater.download(&client, &info.version, |_, _| {}).await?;
    // Prêt : le fichier vérifié est gardé pour l'installation.
    assert!(lock(&updater.ready)?.is_some());
    Ok(())
}

#[tokio::test]
async fn telecharge_et_verifie() {
    // Signé avec la clé compilée : accepté.
    run(site_with(b"gitsune", Some(SIG), &sha(b"gitsune")), Some(KEY), "1.0.0")
        .await
        .unwrap();
    // Sans clé compilée : l'empreinte suffit.
    run(site_with(b"gitsune", None, &sha(b"gitsune")), None, "1.0.1")
        .await
        .unwrap();
}

#[tokio::test]
async fn signature_invalide_refusee() {
    // Le site sert un autre fichier, avec une empreinte cohérente mais l'ancienne signature.
    let refused = run(site_with(b"gitsunf", Some(SIG), &sha(b"gitsunf")), Some(KEY), "1.0.2").await;
    assert!(matches!(refused, Err(Error::Signature(_))), "{refused:?}");
    // Clé compilée mais aucune signature publiée : refusé avant le téléchargement.
    let unsigned = run(site_with(b"gitsune", None, &sha(b"gitsune")), Some(KEY), "1.0.3").await;
    assert!(matches!(unsigned, Err(Error::Signature(_))), "{unsigned:?}");
}

#[tokio::test]
async fn empreinte_differente_refusee() {
    let altered = run(site_with(b"gitsune", None, &sha(b"autre")), None, "1.0.4").await;
    assert!(matches!(altered, Err(Error::Checksum(_))), "{altered:?}");
}
