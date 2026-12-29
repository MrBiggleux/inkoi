use super::*;

const REPO: &str = "MrBiggleux/inkoi";

fn file(name: &str) -> Asset {
    Asset {
        name: name.into(),
        size: 10,
        digest: Some("sha256:00".into()),
    }
}

/// Release `v<version>` avec, pour chaque nom, l'installateur et sa signature.
fn release(version: &str, names: &[&str]) -> Release {
    Release {
        tag_name: format!("v{version}"),
        draft: false,
        prerelease: version.contains('-'),
        published_at: None,
        body: None,
        assets: names
            .iter()
            .flat_map(|n| [file(n), file(&format!("{n}.sig"))])
            .collect(),
    }
}

fn updater(current: &str) -> Updater {
    Updater::new(UpdaterConfig::new("inkoi", REPO, current).public_key(Some(KEY)))
}

/// Clé de test et signature produites par `tauri signer` (minisign), sur « gitsune » (reprises
/// des tests de Gitsune) ; le fichier signé s'appelait `data.txt`.
const KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDAyNDI2RDk2M0NFOUIyNzQKUldSMHN1azhsbTFDQXRSbHJsbkplSHUvUmJWV0JPSGc3ejB1WllXRU5JbFBhSkRrWm5KSXdJVlQK";
const SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSMHN1azhsbTFDQW1wVnJIWWVzc2h3VzY3cnFLdXdqd0kxemRLZmt5NXg4eFp4Y1FKVytweTdxd0RoSTE3YUFXU2ZQWXQ3bXRHWE1Sd21pTTk0S3VaQ2JGYW1vQ1NYaVFZPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzkzMTI2NTYxCWZpbGU6ZGF0YS50eHQKZms2bjU3NDBjYVBpTHM5VnEyS2NDdWZrenZzMWsydGtoeVZ0QlpUd2Y5NTJKS3k4QzM0em1ERkhMUEpjMlFBNkplSnhPeUtVekJrRlUvK1RGMmdZQkE9PQo=";

#[test]
fn versions_plus_recentes() {
    let found = |releases: &[Release], current: &str, prerelease: bool| {
        let current = semver::Version::parse(current).unwrap();
        newer(releases, &current, prerelease)
            .iter()
            .map(|(v, _)| v.to_string())
            .collect::<Vec<_>>()
    };
    let r = |version: &str| release(version, &[]);
    let releases = [r("0.4.0"), r("0.6.0-beta.1"), r("0.5.0"), r("pas une version")];
    assert_eq!(found(&releases, "0.4.0", false), ["0.5.0"]);
    assert_eq!(found(&releases, "0.4.0", true), ["0.6.0-beta.1", "0.5.0"]);
    assert!(found(&releases, "0.6.0", true).is_empty());
    // Préversion installée : les suivantes de la même version (beta.10 après beta.9), puis la
    // version finale.
    let betas = [r("0.6.0-beta.9"), r("0.6.0-beta.10"), r("0.7.0-beta.1"), r("0.5.0")];
    assert_eq!(found(&betas, "0.6.0-beta.1", false), ["0.6.0-beta.10", "0.6.0-beta.9"]);
    assert_eq!(
        found(&[r("0.6.0-beta.2"), r("0.6.0")], "0.6.0-beta.2", false),
        ["0.6.0"]
    );
    // Un brouillon n'est jamais proposé ; une version marquée préversion, seulement sur demande.
    let draft = Release {
        draft: true,
        ..r("0.5.0")
    };
    let marked = Release {
        prerelease: true,
        ..r("0.5.0")
    };
    assert!(found(&[draft], "0.4.0", true).is_empty());
    assert!(found(std::slice::from_ref(&marked), "0.4.0", false).is_empty());
    assert_eq!(found(&[marked], "0.4.0", true), ["0.5.0"]);
}

/// Noms des fichiers de la release v0.2.0-beta.18.
#[test]
fn installateur_du_systeme() {
    let r = release(
        "0.2.0-beta.18",
        &[
            "Inkoi_0.2.0-beta.18_aarch64.dmg",
            "Inkoi_0.2.0-beta.18_amd64.AppImage",
            "Inkoi_0.2.0-beta.18_amd64.deb",
            "Inkoi_0.2.0-beta.18_x64-setup.exe",
            "Inkoi_0.2.0-beta.18_x64_en-US.msi",
            "Inkoi_aarch64.app.tar.gz",
        ],
    );
    let picked = |os: &str, arch: &str, in_appimage: bool| {
        pick_file(&r.assets, os, arch, in_appimage).map(|(f, sig)| {
            assert_eq!(sig.unwrap().name, format!("{}.sig", f.name));
            f.name
        })
    };
    assert_eq!(
        picked("windows", "x64", false).unwrap(),
        "Inkoi_0.2.0-beta.18_x64-setup.exe"
    );
    assert_eq!(
        picked("macos", "arm64", false).unwrap(),
        "Inkoi_0.2.0-beta.18_aarch64.dmg"
    );
    // Linux : le paquet, sauf depuis une AppImage, qui se remplace sur place.
    assert_eq!(picked("linux", "x64", false).unwrap(), "Inkoi_0.2.0-beta.18_amd64.deb");
    assert_eq!(
        picked("linux", "x64", true).unwrap(),
        "Inkoi_0.2.0-beta.18_amd64.AppImage"
    );
    assert!(picked("windows", "arm64", false).is_none());
    assert!(picked("macos", "x64", false).is_none());

    assert_eq!(installer("Inkoi-0.5.0-portable.exe"), None);
    assert_eq!(installer("Inkoi_0.5.0_amd64.deb.sig"), None);
    assert!(!arch_matches("Inkoi_0.5.0_x86-setup.exe", "x64"));
    assert!(arch_matches("Inkoi_0.5.0.dmg", "arm64"));
}

#[test]
fn seul_un_fichier_verifiable_est_propose() {
    let name = "Inkoi_0.5.0_x64-setup.exe";
    let sig = || Some(file(&format!("{name}.sig")));
    assert!(installable(file(name), sig(), "v0.5.0", "0.5.0").is_some());
    assert!(installable(file(name), None, "v0.5.0", "0.5.0").is_none());
    // Un ancien installateur annoncé comme une version plus récente.
    assert!(installable(file(name), sig(), "v0.6.0", "0.6.0").is_none());
    for digest in [None, Some("md5:00".to_string())] {
        let unknown = Asset { digest, ..file(name) };
        assert!(installable(unknown, sig(), "v0.5.0", "0.5.0").is_none());
    }
}

/// Une release falsifiée qui porte un ancien installateur, avec sa vraie signature : son nom ne
/// porte pas exactement la version annoncée.
#[test]
fn ancien_installateur_signe_refuse() {
    for (installed, announced, old) in [
        ("0.2.0-beta.19", "0.2.0", "0.2.0-beta.18"),
        ("0.3.0-beta.5", "0.3.0", "0.3.0-beta.1"),
        ("1.2.0-rc.3", "1.2.0", "1.2.0-rc.1"),
        ("0.2.0-beta.1", "0.2.0-beta.2", "0.2.0-beta.20"),
        ("0.2.0", "0.2.1", "0.2.10"),
    ] {
        for (os, arch, in_appimage, end) in [
            ("windows", "x64", false, "x64-setup.exe"),
            ("windows", "x64", false, "x64_en-US.msi"),
            ("macos", "arm64", false, "aarch64.dmg"),
            ("linux", "x64", false, "amd64.deb"),
            ("linux", "x64", true, "amd64.AppImage"),
        ] {
            let offered = |version: &str| {
                let forged = release(announced, &[&format!("Inkoi_{version}_{end}")]);
                let (info, candidate) = updater(installed)
                    .select(&[forged], false, (os, arch), in_appimage)
                    .expect("version annoncée");
                assert_eq!(info.file.is_some(), candidate.is_some());
                candidate.is_some()
            };
            assert!(!offered(old), "{installed} → {announced} : {old} ({end})");
            assert!(offered(announced), "{installed} → {announced} ({end})");
        }
    }
}

#[test]
fn version_exacte_dans_le_nom() {
    assert!(names_version("Inkoi-0.5.0-1.x86_64.rpm", "0.5.0"));
    assert!(names_version("Inkoi-0.5.0-beta.1-1.x86_64.rpm", "0.5.0-beta.1"));
    for (name, version) in [
        ("Inkoi-0.5.0-beta.1-1.x86_64.rpm", "0.5.0"),
        ("Inkoi-0.5.0-1-1.x86_64.rpm", "0.5.0"),
        ("Inkoi-0.5.0-1.2-1.x86_64.rpm", "0.5.0"),
        ("Inkoi-0.5.0-beta.10-1.x86_64.rpm", "0.5.0-beta.1"),
        ("Inkoi-0.5.10-1.x86_64.rpm", "0.5.1"),
        ("Inkoi-0.5.0.rpm", "0.5.0"),
        // La version ailleurs qu'à sa place, ou pas de version.
        ("Inkoi_0.4.0_0.5.0_x64-setup.exe", "0.5.0"),
        ("Inkoi_10.5.0_x64-setup.exe", "0.5.0"),
        ("Inkoi-setup.exe", "0.5.0"),
    ] {
        assert!(!names_version(name, version), "{name} / {version}");
    }
}

/// Les trois systèmes compilent en parallèle et joignent leurs fichiers l'un après l'autre.
#[test]
fn release_incomplete() {
    let windows = |v: &str| format!("Inkoi_{v}_x64-setup.exe");
    let mac = |v: &str| format!("Inkoi_{v}_aarch64.dmg");
    let releases = [
        release("0.7.0", &[]),
        release("0.6.0", &[&windows("0.6.0")]),
        release("0.5.0", &[&windows("0.5.0"), &mac("0.5.0")]),
    ];
    let chosen = |updater: &Updater, releases: &[Release], platform: (&str, &str)| {
        updater
            .select(releases, false, platform, false)
            .map(|(info, candidate)| (info.version, info.file.is_some(), candidate.is_some()))
    };
    let current = updater("0.4.0");
    let offered = |version: &str| Some((version.to_string(), true, true));
    assert_eq!(chosen(&current, &releases, ("windows", "x64")), offered("0.6.0"));
    assert_eq!(chosen(&current, &releases, ("macos", "arm64")), offered("0.5.0"));
    assert_eq!(chosen(&current, &releases, ("linux", "x64")), None);
    assert_eq!(chosen(&updater("0.6.0"), &releases, ("windows", "x64")), None);

    // Signature absente, ou version compilée sans clé : annoncée, sa page est montrée.
    let mut unsigned = release("0.6.0", &[&windows("0.6.0")]);
    unsigned.assets.pop();
    let shown = Some(("0.6.0".to_string(), false, false));
    assert_eq!(
        chosen(&current, std::slice::from_ref(&unsigned), ("windows", "x64")),
        shown
    );
    let keyless = Updater::new(UpdaterConfig::new("inkoi", REPO, "0.4.0").public_key(Some(" ")));
    assert_eq!(chosen(&keyless, &releases, ("windows", "x64")), shown);
}

#[test]
fn adresses_et_noms() {
    let updater = updater("0.1.0");
    assert_eq!(
        updater.file_url("v0.5.0", "Inkoi 0.5.0.exe"),
        "https://github.com/MrBiggleux/inkoi/releases/download/v0.5.0/Inkoi%200.5.0.exe"
    );
    // Rien de ce que dit une réponse ne sort du dossier de la release.
    assert_eq!(
        updater.file_url("v0.5.0", "../../evil.exe"),
        "https://github.com/MrBiggleux/inkoi/releases/download/v0.5.0/..%2F..%2Fevil.exe"
    );
    assert_eq!(sanitize("../../evil.exe", "inkoi"), "evil.exe");
    assert_eq!(sanitize("..", "inkoi"), "inkoi-update");
}

#[test]
fn signature_minisign() {
    assert!(verify_signature(b"gitsune", SIG, KEY, "data.txt").is_ok());
    let refused = [
        // Contenu modifié d'un octet.
        verify_signature(b"gitsunf", SIG, KEY, "data.txt"),
        // La même signature, sous le nom d'une autre version.
        verify_signature(b"gitsune", SIG, KEY, "data-2.txt"),
        verify_signature(b"x", "pas du base64 !", "pas une clé", "x"),
    ];
    for result in refused {
        assert!(matches!(result, Err(Error::Signature(_))), "{result:?}");
    }
}

#[test]
fn empreinte_et_taille() {
    let f = Asset {
        size: 7,
        digest: Some("sha256:ABC".into()),
        ..file("a.exe")
    };
    assert!(check_file(&f, 7, "abc").is_ok());
    assert!(matches!(check_file(&f, 8, "abc"), Err(Error::Checksum(_))));
    assert!(matches!(check_file(&f, 7, "abd"), Err(Error::Checksum(_))));
    let unknown = Asset { digest: None, ..f };
    assert!(matches!(check_file(&unknown, 7, "abc"), Err(Error::Checksum(_))));
}

/// Extrait de la vraie réponse de GitHub pour la v0.2.0-beta.18 (champs inconnus ignorés), avec
/// la signature que les versions suivantes auront.
#[test]
fn reponse_de_github() {
    let releases: Vec<Release> = serde_json::from_str(
        r##"[{
          "html_url": "https://github.com/MrBiggleux/inkoi/releases/tag/v0.2.0-beta.18",
          "tag_name": "v0.2.0-beta.18", "name": "v0.2.0-beta.18", "draft": false, "prerelease": true,
          "published_at": "2026-12-17T22:43:15Z", "body": "Nouveautés",
          "assets": [{
            "name": "Inkoi_0.2.0-beta.18_x64-setup.exe", "state": "uploaded", "size": 23997891,
            "digest": "sha256:528161c478f2cfdc2342ddf41f050689d431dfe3710a97e069bf426dec32dc13"
          }, {
            "name": "Inkoi_0.2.0-beta.18_x64-setup.exe.sig", "state": "uploaded", "size": 420,
            "digest": "sha256:7aaf01d0d8667"
          }]
        }]"##,
    )
    .unwrap();
    let (info, candidate) = updater("0.2.0-beta.17")
        .select(&releases, false, ("windows", "x64"), false)
        .unwrap();
    assert_eq!(info.version, "0.2.0-beta.18");
    assert_eq!(info.date.as_deref(), Some("2026-12-17"));
    assert_eq!(info.notes, "Nouveautés");
    assert_eq!(info.file.unwrap().size, 23997891);
    assert!(info.prerelease && info.installs);
    assert_eq!(
        info.page_url,
        "https://github.com/MrBiggleux/inkoi/releases/tag/v0.2.0-beta.18"
    );
    assert_eq!(
        candidate.unwrap().signature.name,
        "Inkoi_0.2.0-beta.18_x64-setup.exe.sig"
    );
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

/// Clé et signatures de test : un fichier `gitsune` par système, signé sous le nom de son
/// installateur par `tauri signer sign` (clé jetable, détruite ensuite).
const LOCAL_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDU3RkQ5NDc1N0E5QzZEQTMKUldTamJaeDZkWlQ5VjJYcWt1MTNER0FRVHZPZ2NhTUc3WmtNQXkrclRQazJFUkdidkcwWDZVRkMK";
const SIG_EXE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTamJaeDZkWlQ5VjdENUJPQkV5cmJpTkpLVXhFQ2dDMTJubTJvTTBETG1Nb2FYMnVtazhGS0VlcHhVdm5rM2VDdTlXdjVybHRjWFlZUjhJMi9yQ0FwZ0wwVDhsV0RFNFFJPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NTY0NDgxCWZpbGU6SW5rb2lfOS4wLjBfYWxsLXNldHVwLmV4ZQptWFBhR0pmVEI1UnR5VElmWUcvVFlNMU13VEljbW5KNHFLRkd6R0cwSnVZQjRvMTBMaSs0NjFxUnIwK3ByS3NaQnpEcUZ2Sjh4M09kOUtIR0ovR2JBUT09Cg==";
const SIG_DMG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTamJaeDZkWlQ5VjNWMU55a2M1QS9ickplRExDRis3aEVNVEg5aXpGbDd1NHRTMnR1bE9oUTNWVXQycnl5dXlkRGptZVlGT2F2RGptZHQrUFBJaVZyU2VLclUvQ1hPbnc4PQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NTY0NDgxCWZpbGU6SW5rb2lfOS4wLjBfYWxsLmRtZwp5N0hNaUZMK2VNaThZbndYZUpScDNLZ25ZRzliKzJ3STJ0dllwRWo2NkpJa2U0cFFyalNaQkE4QnRsRTM1c2lKRXF5ZEZFV2dlTnUyNzk3aDZtb3RCQT09Cg==";
const SIG_DEB: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTamJaeDZkWlQ5Vi9ndFV2dVpWc0hwVnBvTTNib0plMGUvVlVGb1JrNHZZNUlIZGkzKzhWcS91emtBa2ZwbGRZdWpiUzFwV0YrdVlPd0UyK2tMRkdaS2E1Y3pIVFUzRlFRPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4NTY0NDgxCWZpbGU6SW5rb2lfOS4wLjBfYWxsLmRlYgpEOHNWeWEzbXRkUXhwaG1XNHl3WE4vclJBVnMvRmNDSkxqbzZOU0dMRjE0Znk4L1FmSUVhWFhDNHpHQ2ZGeXJpM3dyLzlqUHVlV1IraitYeno4V3hDdz09Cg==";

fn local_sig() -> &'static str {
    signed_installer(platform().0).1
}

/// Installateur 9.0.0 d'un système et sa signature, sans architecture : les essais tournent sur
/// toutes.
fn signed_installer(os: &str) -> (&'static str, &'static str) {
    match os {
        "windows" => ("Inkoi_9.0.0_all-setup.exe", SIG_EXE),
        "macos" => ("Inkoi_9.0.0_all.dmg", SIG_DMG),
        _ => ("Inkoi_9.0.0_all.deb", SIG_DEB),
    }
}

/// Les essais de téléchargement n'utilisent que l'installateur du système qui les lance : ceux des
/// trois systèmes sont contrôlés ici, partout.
#[test]
fn installateurs_d_essai_valables() {
    for os in ["windows", "macos", "linux"] {
        let (name, signature) = signed_installer(os);
        assert_eq!(installer(name).map(|(system, _)| system), Some(os), "{name}");
        verify_signature(b"gitsune", signature, LOCAL_KEY, name).unwrap();
        for arch in ["x64", "arm64"] {
            let published = release("9.0.0", &[name]);
            let (_, candidate) = updater("1.0.0").select(&[published], false, (os, arch), false).unwrap();
            assert!(candidate.is_some(), "{name} ({arch})");
        }
    }
}

/// Faux GitHub : la release 9.0.0, son installateur (`content`, empreinte `sha256`) et sa
/// signature.
fn github_with(content: &[u8], signature: &str, sha256: &str) -> Vec<(String, Vec<u8>)> {
    let name = signed_installer(platform().0).0;
    let releases = format!(
        r#"[{{"tag_name":"v9.0.0","assets":[
            {{"name":"{name}","size":{},"digest":"sha256:{sha256}"}},
            {{"name":"{name}.sig","size":1,"digest":null}}]}}]"#,
        content.len()
    );
    let folder = format!("/{REPO}/releases/download/v9.0.0");
    vec![
        (format!("/repos/{REPO}/releases?per_page=30"), releases.into_bytes()),
        (format!("{folder}/{name}"), content.to_vec()),
        (format!("{folder}/{name}.sig"), signature.as_bytes().to_vec()),
    ]
}

fn sha(content: &[u8]) -> String {
    format!("{:x}", Sha256::digest(content))
}

/// Recherche puis télécharge ; rend le fichier prêt à installer.
async fn run(files: Vec<(String, Vec<u8>)>, current: &str) -> Result<PathBuf> {
    let address = serve(files).await;
    let client = bestiaire_net::ClientConfig::new(bestiaire_net::AppIdentity::new("Test", "0"))
        .allow_local_network()
        .no_proxy()
        .build()?;
    let mut config = UpdaterConfig::new("inkoi", REPO, current).public_key(Some(LOCAL_KEY));
    config.api = address.clone();
    config.web = address;
    // Un dossier par essai : les tests tournent en parallèle sur la même version.
    config.download_dir = std::env::temp_dir().join(format!("bestiaire-updater-{current}-{}", std::process::id()));
    let folder = config.download_dir.join("9.0.0");
    let updater = Updater::new(config);
    let info = updater.check(&client, false).await?.expect("version proposée");
    assert_eq!(info.version, "9.0.0");
    let result = updater.download(&client, &info.version, |_, _| {}).await;
    let ready = lock(&updater.ready)?.clone();
    match result {
        Ok(()) => Ok(ready.expect("fichier prêt").1),
        Err(e) => {
            // Refusé : rien n'est prêt, et rien ne reste sur le disque.
            assert!(ready.is_none());
            assert_eq!(std::fs::read_dir(folder)?.count(), 0);
            Err(e)
        }
    }
}

#[tokio::test]
async fn telecharge_et_verifie() {
    let ready = run(github_with(b"gitsune", local_sig(), &sha(b"gitsune")), "1.0.0")
        .await
        .unwrap();
    assert_eq!(std::fs::read(ready).unwrap(), b"gitsune");
}

#[tokio::test]
async fn signature_invalide_refusee() {
    // Un autre fichier, avec une empreinte cohérente mais l'ancienne signature.
    let altered = run(github_with(b"gitsunf", local_sig(), &sha(b"gitsunf")), "1.0.1").await;
    assert!(matches!(altered, Err(Error::Signature(_))), "{altered:?}");
    // Une signature d'une autre clé.
    let other = run(github_with(b"gitsune", SIG, &sha(b"gitsune")), "1.0.2").await;
    assert!(matches!(other, Err(Error::Signature(_))), "{other:?}");
}

#[tokio::test]
async fn empreinte_differente_refusee() {
    let altered = run(github_with(b"gitsune", local_sig(), &sha(b"autre")), "1.0.3").await;
    assert!(matches!(altered, Err(Error::Checksum(_))), "{altered:?}");
}
