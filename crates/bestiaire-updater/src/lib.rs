//! Mises à jour d'une application de la suite depuis les releases de son dépôt GitHub (ADR 0024
//! d'Inkoi).
//!
//! Repris de Gitsune `src-tauri/src/updater.rs`, puis de Baku `src-tauri/src/updater.rs` pour la
//! lecture des releases (son ADR 0025). Écarts :
//!
//! - **sans Tauri** et paramétré par l'application ([`UpdaterConfig`] : dépôt, version, clé
//!   publique), au lieu de constantes en dur (ADR 0001 d'Inkoi) ;
//! - état gardé dans [`Updater`] plutôt que dans des statiques ;
//! - erreurs propres au crate ([`Error`]), converties par l'application ;
//! - l'installation renvoie ce que l'application doit faire ensuite ([`Installed`]) : se
//!   fermer, ou ouvrir le fichier avec le système ;
//! - une version n'est annoncée que si elle a l'installateur de ce système : les trois systèmes
//!   ne sont pas joints à la release au même moment.
//!
//! L'API publique de GitHub donne les versions publiées, leurs notes et leurs fichiers (taille,
//! SHA-256), sans compte ni jeton. L'updater y cherche une version plus récente, télécharge
//! l'installateur de ce système, en vérifie la taille, l'empreinte et la signature minisign
//! (`<installateur>.sig`, `tauri signer sign`) avec la clé publique compilée. Sans cette clé, rien
//! n'est téléchargé : la version est annoncée et sa page s'ouvre. Les adresses sont bâties ici,
//! jamais lues dans la réponse, et l'installation ne lance que le fichier ainsi vérifié, gardé
//! ici : l'interface ne donne jamais de chemin.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use bestiaire_net::HttpClient;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Pages et fichiers des releases (HTTPS seulement).
const WEB: &str = "https://github.com";
/// API publique de GitHub.
const API: &str = "https://api.github.com";
/// Délai de la liste des releases et d'une signature.
const SHORT: Duration = Duration::from_secs(30);
/// Délai d'un installateur : un par requête, sinon celui du client (30 s) couperait le
/// téléchargement sur une connexion lente.
const LONG: Duration = Duration::from_secs(2 * 3600);
/// Taille maximale d'un installateur (protection contre une réponse aberrante).
const MAX_SIZE: u64 = 1024 * 1024 * 1024;

/// Erreurs des mises à jour, sans texte traduit : l'application les convertit en codes.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// Requête refusée ou échouée (réseau, statut HTTP).
    #[error(transparent)]
    Net(#[from] bestiaire_net::Error),
    /// Réponse illisible, version inconnue, installation impossible ; le détail.
    #[error("mise à jour impossible : {0}")]
    Failed(String),
    /// Taille ou empreinte SHA-256 différente de celle de la release ; le nom du fichier.
    #[error("empreinte différente : {0}")]
    Checksum(String),
    /// Signature absente, illisible ou invalide ; le détail.
    #[error("signature refusée : {0}")]
    Signature(String),
    #[error(transparent)]
    Io(#[from] std::io::Error),
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

/// Identité de l'application qui se met à jour.
#[derive(Debug, Clone)]
pub struct UpdaterConfig {
    /// Nom court de l'application, pour le dossier des téléchargements (`inkoi`).
    pub app: String,
    /// Dépôt des releases (`propriétaire/dépôt`), public.
    pub repository: String,
    /// Version installée (`CARGO_PKG_VERSION`).
    pub current: String,
    /// Clé publique minisign (contenu de `<clé>.pub` de `tauri signer generate`, en base64).
    /// Sans elle, aucun installateur n'est téléchargé.
    pub public_key: Option<String>,
    /// Dossier des téléchargements (par défaut `<temp>/<app>-update`), un sous-dossier par version.
    pub download_dir: PathBuf,
    /// Adresses de GitHub, remplacées par un serveur local dans les tests.
    api: String,
    web: String,
}

impl UpdaterConfig {
    pub fn new(app: impl Into<String>, repository: impl Into<String>, current: impl Into<String>) -> Self {
        let app = app.into();
        Self {
            download_dir: std::env::temp_dir().join(format!("{app}-update")),
            app,
            repository: repository.into(),
            current: current.into(),
            public_key: None,
            api: API.to_string(),
            web: WEB.to_string(),
        }
    }

    /// Clé publique des mises à jour ; une chaîne vide est ignorée.
    pub fn public_key(mut self, key: Option<&str>) -> Self {
        self.public_key = key.map(str::trim).filter(|k| !k.is_empty()).map(str::to_string);
        self
    }
}

/// Version plus récente disponible, telle que l'interface l'affiche.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current: String,
    pub version: String,
    pub date: Option<String>,
    /// Notes de version (Markdown).
    pub notes: String,
    pub prerelease: bool,
    /// Installateur pour ce système, signé ; `None` : rien de vérifiable à télécharger (page de la
    /// version sur GitHub).
    pub file: Option<UpdateFile>,
    /// Installation sur place (Windows, AppImage) ; sinon le fichier est ouvert.
    pub installs: bool,
    pub page_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UpdateFile {
    pub name: String,
    pub size: u64,
}

/// Suite de l'installation, à faire par l'application.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Installed {
    /// L'installateur est lancé : l'application se ferme (elle sera relancée).
    Restart,
    /// Image disque ou paquet : à ouvrir avec le système, l'utilisateur installe à la main.
    Open(PathBuf),
}

/* ── Releases ────────────────────────────────────────────────────────────────── */

/// Release de l'API (`GET /repos/{dépôt}/releases`, champs inconnus ignorés).
#[derive(Debug, Clone, Deserialize)]
struct Release {
    tag_name: String,
    #[serde(default)]
    draft: bool,
    #[serde(default)]
    prerelease: bool,
    published_at: Option<String>,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Asset>,
}

#[derive(Debug, Clone, Deserialize)]
struct Asset {
    name: String,
    #[serde(default)]
    size: u64,
    /// `sha256:<hexadécimal>`, calculée par GitHub à l'envoi du fichier.
    digest: Option<String>,
}

impl Asset {
    fn sha256(&self) -> Option<&str> {
        self.digest.as_deref()?.strip_prefix("sha256:")
    }
}

/// Version retenue par la dernière recherche, avec le tag et les fichiers de sa release.
#[derive(Debug, Clone)]
struct Candidate {
    version: String,
    tag: String,
    file: Asset,
    signature: Asset,
}

/// La version écrite dans le nom d'un installateur est exactement `version`. La signature couvre
/// ce nom : c'est ce qui empêche de servir un ancien installateur, bien que signé, comme une
/// version plus récente. « Contient » ne suffit pas : `0.2.0-beta.18` contient `0.2.0`, et
/// `0.2.10` contient `0.2.1`. Noms donnés par Tauri :
///
/// - `<Produit>_<version>_<arch>…` (NSIS, MSI, image disque, AppImage, deb) ;
/// - `<Produit>-<version>-<révision>.<arch>.rpm`, révision en chiffres.
///
/// Un nom écrit autrement est refusé : la page de la version est alors montrée.
fn names_version(name: &str, version: &str) -> bool {
    if !name.to_ascii_lowercase().ends_with(".rpm") {
        return name.split('_').nth(1) == Some(version);
    }
    name.split_once('-')
        .and_then(|(_, rest)| rest.strip_prefix(version)?.strip_prefix('-')?.split_once('.'))
        .is_some_and(|(revision, arch)| {
            !revision.is_empty() && revision.bytes().all(|b| b.is_ascii_digit()) && !arch.contains('-')
        })
}

/// Ce qui peut être téléchargé et vérifié : un fichier avec son empreinte et sa signature, dont
/// le nom porte la version annoncée ([`names_version`], [`verify_signature`]).
fn installable(file: Asset, signature: Option<Asset>, tag: &str, version: &str) -> Option<Candidate> {
    let signature = signature?;
    let named = names_version(&file.name, version);
    (named && file.sha256().is_some()).then(|| Candidate {
        version: version.to_string(),
        tag: tag.to_string(),
        file,
        signature,
    })
}

/// Mises à jour d'une application : recherche, téléchargement vérifié, installation.
#[derive(Debug)]
pub struct Updater {
    config: UpdaterConfig,
    current: semver::Version,
    candidate: Mutex<Option<Candidate>>,
    /// Installateur téléchargé et vérifié, prêt à être lancé.
    ready: Mutex<Option<(String, PathBuf)>>,
}

impl Updater {
    pub fn new(config: UpdaterConfig) -> Self {
        let current =
            semver::Version::parse(config.current.trim_start_matches('v')).unwrap_or(semver::Version::new(0, 0, 0));
        Self {
            config,
            current,
            candidate: Mutex::default(),
            ready: Mutex::default(),
        }
    }

    /// Cherche une version plus récente ; `None` : l'application est à jour.
    pub async fn check(&self, client: &HttpClient, prerelease: bool) -> Result<Option<UpdateInfo>> {
        let request = client
            .get(format!(
                "{}/repos/{}/releases?per_page=30",
                self.config.api, self.config.repository
            ))
            .header("Accept", "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .timeout(SHORT);
        let releases: Vec<Release> = client
            .send(request)
            .await?
            .json()
            .await
            .map_err(|e| Error::Failed(format!("réponse illisible : {e}")))?;
        let Some((info, picked)) = self.select(&releases, prerelease, platform(), appimage().is_some()) else {
            return Ok(None);
        };
        *lock(&self.candidate)? = picked;
        Ok(Some(info))
    }

    /// Choix parmi les releases (sans réseau, testé) : la plus récente dont l'installateur de ce
    /// système est vérifiable ; à défaut, la plus récente qui en a un, pour montrer sa page.
    fn select(
        &self,
        releases: &[Release],
        prerelease: bool,
        (os, arch): (&str, &str),
        in_appimage: bool,
    ) -> Option<(UpdateInfo, Option<Candidate>)> {
        let mut found: Vec<_> = newer(releases, &self.current, prerelease)
            .into_iter()
            .filter_map(|(version, release)| {
                let (file, signature) = pick_file(&release.assets, os, arch, in_appimage)?;
                let candidate = self
                    .config
                    .public_key
                    .as_ref()
                    .and_then(|_| installable(file, signature, &release.tag_name, &version.to_string()));
                Some((version, release, candidate))
            })
            .collect();
        let best = found
            .iter()
            .position(|(.., candidate)| candidate.is_some())
            .unwrap_or(0);
        if found.is_empty() {
            return None;
        }
        let (version, release, candidate) = found.swap_remove(best);
        let info = UpdateInfo {
            current: self.current.to_string(),
            version: version.to_string(),
            // Le jour de `2026-12-23T10:09:56Z`.
            date: release
                .published_at
                .as_deref()
                .and_then(|d| d.split('T').next())
                .map(str::to_string),
            notes: release.body.clone().unwrap_or_default(),
            prerelease: release.prerelease || !version.pre.is_empty(),
            file: candidate.as_ref().map(|c| UpdateFile {
                name: c.file.name.clone(),
                size: c.file.size,
            }),
            installs: (os == "windows" || in_appimage) && candidate.is_some(),
            page_url: self.url(&["releases", "tag", &release.tag_name]),
        };
        Some((info, candidate))
    }

    /// Télécharge l'installateur de `version` (celle de la dernière recherche), en vérifie la
    /// taille, l'empreinte et la signature, et le garde prêt pour [`Updater::install`].
    /// `progress(reçu, total)` suit le téléchargement.
    pub async fn download(&self, client: &HttpClient, version: &str, progress: impl Fn(u64, u64)) -> Result<()> {
        let found = lock(&self.candidate)?
            .clone()
            .filter(|c| c.version == version)
            .ok_or_else(|| Error::Failed("version inconnue : relancer la recherche".into()))?;
        let expected_size = found.file.size;
        if expected_size > MAX_SIZE {
            return Err(Error::Failed("taille".into()));
        }
        let Some(public_key) = &self.config.public_key else {
            return Err(Error::Signature("aucune clé publique dans cette version".into()));
        };
        let request = client
            .get(self.file_url(&found.tag, &found.signature.name))
            .timeout(SHORT);
        let signature = client
            .send(request)
            .await?
            .text()
            .await
            .map_err(bestiaire_net::net_error)?;

        let dir = self.config.download_dir.join(version);
        std::fs::create_dir_all(&dir)?;
        let target = dir.join(sanitize(&found.file.name, &self.config.app));
        let partial = target.with_extension("part");
        let request = client.get(self.file_url(&found.tag, &found.file.name)).timeout(LONG);
        let mut response = client.send(request).await?;
        let total = response.content_length().unwrap_or(expected_size);
        let mut out = std::fs::File::create(&partial)?;
        let mut hasher = Sha256::new();
        let mut received: u64 = 0;
        while let Some(chunk) = response.chunk().await.map_err(bestiaire_net::net_error)? {
            received += chunk.len() as u64;
            if received > MAX_SIZE {
                drop(out);
                let _ = std::fs::remove_file(&partial);
                return Err(Error::Failed("taille".into()));
            }
            hasher.update(&chunk);
            out.write_all(&chunk)?;
            progress(received, total);
        }
        out.flush()?;
        drop(out);
        let digest = hex(&hasher.finalize());
        let checked = check_file(&found.file, received, &digest).and_then(|()| {
            let data = std::fs::read(&partial)?;
            verify_signature(&data, &signature, public_key, &found.file.name)
        });
        if let Err(e) = checked {
            let _ = std::fs::remove_file(&partial);
            return Err(e);
        }
        std::fs::rename(&partial, &target)?;
        *lock(&self.ready)? = Some((version.to_string(), target));
        Ok(())
    }

    /// Lance l'installateur téléchargé. Windows : installateur NSIS en mode passif (`/P`,
    /// barre de progression seule) qui relance l'application (`/R`), ou MSI avec
    /// `msiexec /passive`. AppImage : remplacée sur place puis relancée. Dans ces cas,
    /// l'application doit se fermer ([`Installed::Restart`]). Image disque (macOS) ou paquet
    /// (Linux) : à ouvrir par le système ([`Installed::Open`]).
    pub fn install(&self) -> Result<Installed> {
        let (_, path) = lock(&self.ready)?
            .clone()
            .ok_or_else(|| Error::Failed("aucune mise à jour téléchargée".into()))?;
        let extension = path
            .extension()
            .map(|e| e.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        match extension.as_str() {
            "exe" => {
                spawn_detached(std::process::Command::new(&path).args(["/P", "/R"]))?;
                Ok(Installed::Restart)
            }
            "msi" => {
                spawn_detached(
                    std::process::Command::new("msiexec")
                        .arg("/i")
                        .arg(&path)
                        .arg("/passive"),
                )?;
                Ok(Installed::Restart)
            }
            "appimage" => {
                let current = appimage().ok_or_else(|| Error::Failed("AppImage".into()))?;
                replace_appimage(&path, &current)?;
                spawn_detached(&mut std::process::Command::new(&current))?;
                Ok(Installed::Restart)
            }
            _ => Ok(Installed::Open(path)),
        }
    }

    /// Adresse d'un fichier d'une release.
    fn file_url(&self, tag: &str, name: &str) -> String {
        self.url(&["releases", "download", tag, name])
    }

    /// Adresse sous le dépôt, segments encodés : rien de ce que dit une réponse n'en sort.
    fn url(&self, segments: &[&str]) -> String {
        let encoded: Vec<String> = segments
            .iter()
            .map(|s| percent_encoding::utf8_percent_encode(s, SEGMENT).to_string())
            .collect();
        format!("{}/{}/{}", self.config.web, self.config.repository, encoded.join("/"))
    }
}

/// Caractères encodés dans un segment d'adresse (ceux d'`encodeURIComponent`).
const SEGMENT: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'!')
    .remove(b'~')
    .remove(b'*')
    .remove(b'\'')
    .remove(b'(')
    .remove(b')');

fn lock<T>(mutex: &Mutex<T>) -> Result<std::sync::MutexGuard<'_, T>> {
    mutex.lock().map_err(|e| Error::Failed(e.to_string()))
}

/// Système et architecture en cours.
fn platform() -> (&'static str, &'static str) {
    let os = match std::env::consts::OS {
        "windows" => "windows",
        "macos" => "macos",
        _ => "linux",
    };
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        _ => "x64",
    };
    (os, arch)
}

/// Lancée depuis une AppImage (Linux) : elle peut être remplacée sur place.
fn appimage() -> Option<PathBuf> {
    std::env::var_os("APPIMAGE").map(PathBuf::from).filter(|p| p.is_file())
}

/// Formats acceptés pour ce système, par ordre de préférence.
fn formats(os: &str, in_appimage: bool) -> &'static [&'static str] {
    match os {
        "windows" => &["exe", "msi"],
        "macos" => &["dmg"],
        _ if in_appimage => &["appimage"],
        _ => &["deb", "rpm", "appimage"],
    }
}

/// Système et format d'un installateur, d'après son nom ; `None` : autre fichier (signature…).
fn installer(name: &str) -> Option<(&'static str, &'static str)> {
    let name = name.to_ascii_lowercase();
    [
        // L'installateur NSIS seulement : les arguments de `install` sont les siens.
        ("-setup.exe", "windows", "exe"),
        (".msi", "windows", "msi"),
        (".dmg", "macos", "dmg"),
        (".appimage", "linux", "appimage"),
        (".deb", "linux", "deb"),
        (".rpm", "linux", "rpm"),
    ]
    .into_iter()
    .find(|(end, ..)| name.ends_with(end))
    .map(|(_, os, format)| (os, format))
}

/// L'architecture écrite dans un nom de fichier (chaque empaqueteur a son mot) est `arch` ; un
/// nom qui n'en porte aucune vaut pour toutes.
fn arch_matches(name: &str, arch: &str) -> bool {
    let name = name.to_ascii_lowercase();
    let has = |words: &[&str]| words.iter().any(|w| name.contains(w));
    if has(&["aarch64", "arm64"]) {
        arch == "arm64"
    } else if has(&["x86_64", "amd64", "x64"]) {
        arch == "x64"
    } else {
        !has(&["x86", "i386", "i686", "armv7", "armhf"])
    }
}

/// Installateur de ce système dans une release, et sa signature si elle est publiée.
fn pick_file(files: &[Asset], os: &str, arch: &str, in_appimage: bool) -> Option<(Asset, Option<Asset>)> {
    let chosen = formats(os, in_appimage).iter().find_map(|wanted| {
        files
            .iter()
            .find(|f| installer(&f.name) == Some((os, wanted)) && arch_matches(&f.name, arch))
    })?;
    let signature = files.iter().find(|f| f.name == format!("{}.sig", chosen.name)).cloned();
    Some((chosen.clone(), signature))
}

/// Versions publiées au-delà de `current`, la plus récente d'abord : préversions si demandé, et
/// toujours celles de la version en cours de test (`0.5.0-beta.1` reçoit `0.5.0-beta.2`).
fn newer<'a>(
    releases: &'a [Release],
    current: &semver::Version,
    prerelease: bool,
) -> Vec<(semver::Version, &'a Release)> {
    let mut found: Vec<_> = releases
        .iter()
        .filter(|r| !r.draft)
        .filter_map(|r| Some((semver::Version::parse(r.tag_name.trim_start_matches('v')).ok()?, r)))
        .filter(|(parsed, r)| {
            let same_core = (parsed.major, parsed.minor, parsed.patch) == (current.major, current.minor, current.patch);
            prerelease || (parsed.pre.is_empty() && !r.prerelease) || (!current.pre.is_empty() && same_core)
        })
        .filter(|(parsed, _)| parsed > current)
        .collect();
    found.sort_by(|(a, _), (b, _)| b.cmp(a));
    found
}

/// Octets en hexadécimal, comme GitHub écrit l'empreinte d'un fichier.
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

/// Taille et empreinte du fichier reçu, comparées à celles de la release.
fn check_file(file: &Asset, received: u64, digest: &str) -> Result<()> {
    let hash_ok = file.sha256().is_some_and(|h| h.eq_ignore_ascii_case(digest));
    if received == file.size && hash_ok {
        Ok(())
    } else {
        Err(Error::Checksum(file.name.clone()))
    }
}

/// Vérifie la signature minisign (`.sig` de `tauri signer sign` : fichier de signature encodé
/// en base64) avec la clé publique (`.pub`, encodée en base64 elle aussi). Le nom du fichier fait
/// partie de ce qui est signé (commentaire de confiance `file:<nom>`) : avec la version lue dans
/// ce nom avant le téléchargement, un ancien installateur, bien que signé, ne peut pas être servi
/// comme une version plus récente.
pub fn verify_signature(data: &[u8], signature_b64: &str, public_key_b64: &str, name: &str) -> Result<()> {
    let decode = |text: &str| {
        base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .ok()
            .and_then(|b| String::from_utf8(b).ok())
    };
    let key = decode(public_key_b64)
        .and_then(|k| minisign_verify::PublicKey::decode(&k).ok())
        .ok_or_else(|| Error::Signature("clé publique illisible".into()))?;
    let signature = decode(signature_b64)
        .and_then(|s| minisign_verify::Signature::decode(&s).ok())
        .ok_or_else(|| Error::Signature("signature illisible".into()))?;
    key.verify(data, &signature, false)
        .map_err(|e| Error::Signature(e.to_string()))?;
    let signed_name = signature
        .trusted_comment()
        .split('\t')
        .find_map(|part| part.strip_prefix("file:"));
    if signed_name != Some(name) {
        return Err(Error::Signature("signature d'un autre fichier".into()));
    }
    Ok(())
}

/// Nom de fichier sûr (dernier segment, sans séparateur).
fn sanitize(name: &str, app: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || c == ':' { '_' } else { c })
        .collect();
    if clean.is_empty() || clean == "." || clean == ".." {
        format!("{app}-update")
    } else {
        clean
    }
}

/// Remplace l'AppImage en cours (copie à côté, droits d'exécution, puis renommage).
fn replace_appimage(new: &Path, current: &Path) -> Result<()> {
    let staged = current.with_extension("new");
    std::fs::copy(new, &staged)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(0o755))?;
    }
    std::fs::rename(&staged, current)?;
    Ok(())
}

fn spawn_detached(command: &mut std::process::Command) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS : l'installateur survit à la fermeture de l'application.
        command.creation_flags(0x0000_0008);
    }
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| Error::Failed(e.to_string()))
}

#[cfg(test)]
mod tests;
