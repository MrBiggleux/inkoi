//! Mises à jour d'une application de la suite depuis le site du Bestiaire.
//!
//! Repris de Gitsune `src-tauri/src/updater.rs` (mise à jour du 2 novembre 2026). Écarts :
//!
//! - **sans Tauri** et paramétré par l'application ([`UpdaterConfig`] : clé du manifeste,
//!   version, clé publique), au lieu de constantes en dur (ADR 0001 d'Inkoi) ;
//! - état gardé dans [`Updater`] plutôt que dans des statiques ;
//! - erreurs propres au crate ([`Error`]), converties par l'application ;
//! - l'installation renvoie ce que l'application doit faire ensuite ([`Installed`]) : se
//!   fermer, ou ouvrir le fichier avec le système.
//!
//! Le manifeste des téléchargements (`telechargements/manifeste.json`) donne les versions
//! publiées, leurs notes et leurs fichiers (taille, SHA-256, signature `<installateur>.sig`).
//! L'updater y cherche une version plus récente, télécharge l'installateur de ce système, en
//! vérifie la taille, l'empreinte et, si une clé publique est compilée, la signature minisign
//! (`tauri signer sign`). L'installation ne lance que le fichier ainsi vérifié, gardé ici :
//! l'interface ne donne jamais de chemin.

use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use bestiaire_net::HttpClient;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

/// Site des téléchargements de la suite (HTTPS seulement).
pub const SITE: &str = "https://bestiaire-apps.runasp.net";
/// Taille maximale d'un installateur (protection contre un manifeste aberrant).
const MAX_SIZE: u64 = 1024 * 1024 * 1024;

/// Erreurs des mises à jour, sans texte traduit : l'application les convertit en codes.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    /// Requête refusée ou échouée (réseau, statut HTTP).
    #[error(transparent)]
    Net(#[from] bestiaire_net::Error),
    /// Manifeste illisible, version inconnue, installation impossible ; le détail.
    #[error("mise à jour impossible : {0}")]
    Failed(String),
    /// Taille ou empreinte SHA-256 différente du manifeste ; le nom du fichier.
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
    /// Clé de l'application dans le manifeste et premier segment des chemins (`notylus`).
    pub app: String,
    /// Version installée (`CARGO_PKG_VERSION`).
    pub current: String,
    /// Clé publique minisign (contenu de `<clé>.pub` de `tauri signer generate`, en base64).
    /// Avec elle, toute mise à jour non signée ou mal signée est refusée ; sans elle, seule
    /// l'empreinte SHA-256 du manifeste est vérifiée.
    pub public_key: Option<String>,
    /// Adresse du site (par défaut [`SITE`]).
    pub site: String,
    /// Dossier des téléchargements (par défaut `<temp>/<app>-update`), un sous-dossier par version.
    pub download_dir: PathBuf,
}

impl UpdaterConfig {
    pub fn new(app: impl Into<String>, current: impl Into<String>) -> Self {
        let app = app.into();
        Self {
            download_dir: std::env::temp_dir().join(format!("{app}-update")),
            app,
            current: current.into(),
            public_key: None,
            site: SITE.to_string(),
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
    /// Installateur pour ce système ; `None` : rien à télécharger ici (page du site).
    pub file: Option<UpdateFile>,
    /// L'installateur sera vérifié par signature (clé compilée et `.sig` publié).
    pub signed: bool,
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

/* ── Manifeste ───────────────────────────────────────────────────────────────── */

#[derive(Debug, Deserialize)]
struct Manifest {
    #[serde(default)]
    applications: HashMap<String, ManifestApp>,
}

#[derive(Debug, Deserialize)]
struct ManifestApp {
    #[serde(default)]
    versions: Vec<ManifestVersion>,
}

#[derive(Debug, Clone, Deserialize)]
struct ManifestVersion {
    version: String,
    date: Option<String>,
    #[serde(default)]
    notes: Option<String>,
    #[serde(default)]
    fichiers: Vec<ManifestFile>,
}

#[derive(Debug, Clone, Deserialize)]
struct ManifestFile {
    nom: String,
    chemin: String,
    os: Option<String>,
    arch: Option<String>,
    format: Option<String>,
    nature: Option<String>,
    taille: Option<u64>,
    sha256: Option<String>,
}

/// Version retenue par la dernière recherche, avec ses chemins sur le site.
#[derive(Debug, Clone)]
struct Candidate {
    version: String,
    file: ManifestFile,
    signature: Option<ManifestFile>,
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

    /// Une clé publique est compilée : les signatures sont exigées.
    pub fn verifies_signatures(&self) -> bool {
        self.config.public_key.is_some()
    }

    /// Cherche une version plus récente ; `None` : l'application est à jour (ou absente du
    /// manifeste).
    pub async fn check(&self, client: &HttpClient, prerelease: bool) -> Result<Option<UpdateInfo>> {
        let request = client
            .get(format!("{}/telechargements/manifeste.json", self.config.site))
            .header(reqwest::header::CACHE_CONTROL, "no-cache")
            .timeout(Duration::from_secs(20));
        let response = client.send(request).await?;
        let manifest: Manifest = response
            .json()
            .await
            .map_err(|e| Error::Failed(format!("manifeste illisible : {e}")))?;
        let info = self.select(&manifest, prerelease, platform(), appimage().is_some());
        let (info, picked) = match info {
            Some(found) => found,
            None => return Ok(None),
        };
        *lock(&self.candidate)? = picked;
        Ok(Some(info))
    }

    /// Choix dans le manifeste (sans réseau, testé) : version, installateur et signature.
    fn select(
        &self,
        manifest: &Manifest,
        prerelease: bool,
        (os, arch): (&str, &str),
        in_appimage: bool,
    ) -> Option<(UpdateInfo, Option<Candidate>)> {
        let versions = manifest
            .applications
            .get(&self.config.app)
            .map(|a| a.versions.as_slice())
            .unwrap_or_default();
        let (parsed, version) = newest(versions, &self.current, prerelease)?;
        let picked =
            pick_file(&version.fichiers, os, arch, in_appimage).filter(|(f, _)| safe_path(&self.config.app, &f.chemin));
        let installs = os == "windows" || in_appimage;
        let info = UpdateInfo {
            current: self.current.to_string(),
            version: parsed.to_string(),
            date: version.date.clone(),
            notes: version.notes.clone().unwrap_or_default(),
            prerelease: !parsed.pre.is_empty(),
            file: picked.as_ref().map(|(f, _)| UpdateFile {
                name: f.nom.clone(),
                size: f.taille.unwrap_or(0),
            }),
            signed: self.verifies_signatures() && picked.as_ref().is_some_and(|(_, s)| s.is_some()),
            installs: installs && picked.is_some(),
            page_url: format!("{}/#/{}", self.config.site, self.config.app),
        };
        let candidate = picked.map(|(file, signature)| Candidate {
            version: info.version.clone(),
            file,
            signature: signature.filter(|s| safe_path(&self.config.app, &s.chemin)),
        });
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
        let expected_size = found.file.taille.unwrap_or(0);
        if expected_size > MAX_SIZE {
            return Err(Error::Failed("taille".into()));
        }
        // Signature exigée dès qu'une clé est compilée : un fichier non signé est refusé,
        // avant même d'être téléchargé.
        let signature = match (&self.config.public_key, &found.signature) {
            (Some(_), Some(sig)) => {
                let request = client.get(self.file_url(&sig.chemin)).timeout(Duration::from_secs(30));
                let text = client
                    .send(request)
                    .await?
                    .text()
                    .await
                    .map_err(bestiaire_net::net_error)?;
                Some(text)
            }
            (Some(_), None) => return Err(Error::Signature("signature absente".into())),
            (None, _) => None,
        };

        let dir = self.config.download_dir.join(version);
        std::fs::create_dir_all(&dir)?;
        let target = dir.join(sanitize(&found.file.nom, &self.config.app));
        let partial = target.with_extension("part");
        let mut response = client.send(client.get(self.file_url(&found.file.chemin))).await?;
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
        let digest = format!("{:x}", hasher.finalize());
        if let Err(e) = check_file(&found.file, received, &digest) {
            let _ = std::fs::remove_file(&partial);
            return Err(e);
        }
        if let (Some(key), Some(sig)) = (&self.config.public_key, signature) {
            let data = std::fs::read(&partial)?;
            if let Err(e) = verify_signature(&data, &sig, key) {
                let _ = std::fs::remove_file(&partial);
                return Err(e);
            }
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

    /// Adresse d'un fichier du site (segments encodés, comme le fait le site).
    fn file_url(&self, chemin: &str) -> String {
        let encoded: Vec<String> = chemin
            .split('/')
            .map(|s| percent_encoding::utf8_percent_encode(s, SEGMENT).to_string())
            .collect();
        format!("{}/telechargements/{}", self.config.site, encoded.join("/"))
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

/// Système et architecture en cours, avec les noms du manifeste.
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

/// Architecture d'un fichier (`x86_64`, `amd64`, `aarch64` : noms usuels ramenés à ceux du
/// manifeste) ; absente : valable pour toutes.
fn arch_matches(file: &ManifestFile, arch: &str) -> bool {
    match file.arch.as_deref().map(str::to_ascii_lowercase).as_deref() {
        None | Some("") | Some("universal") => true,
        Some("x64" | "x86_64" | "amd64") => arch == "x64",
        Some("arm64" | "aarch64") => arch == "arm64",
        Some(_) => false,
    }
}

/// Installateur de ce système dans une version, et sa signature si elle est publiée.
fn pick_file(
    files: &[ManifestFile],
    os: &str,
    arch: &str,
    in_appimage: bool,
) -> Option<(ManifestFile, Option<ManifestFile>)> {
    let format_of = |f: &ManifestFile| {
        f.format
            .clone()
            .unwrap_or_else(|| f.nom.rsplit('.').next().unwrap_or_default().to_string())
            .to_ascii_lowercase()
    };
    let chosen = formats(os, in_appimage).iter().find_map(|wanted| {
        files.iter().find(|f| {
            f.os.as_deref() == Some(os)
                && f.nature.as_deref().unwrap_or("installateur") == "installateur"
                && format_of(f) == *wanted
                && arch_matches(f, arch)
        })
    })?;
    let signature = files.iter().find(|f| f.nom == format!("{}.sig", chosen.nom)).cloned();
    Some((chosen.clone(), signature))
}

/// Chemin du manifeste sûr : relatif, sous le dossier de l'application, sans `..`.
fn safe_path(app: &str, chemin: &str) -> bool {
    !chemin.starts_with('/')
        && !chemin.contains('\\')
        && chemin.starts_with(&format!("{app}/"))
        && chemin.split('/').all(|s| !s.is_empty() && s != "." && s != "..")
}

/// Version la plus récente au-delà de `current` : préversions si demandé, et toujours celles
/// de la version en cours de test (`0.5.0-beta.1` reçoit `0.5.0-beta.2`).
fn newest(
    versions: &[ManifestVersion],
    current: &semver::Version,
    prerelease: bool,
) -> Option<(semver::Version, ManifestVersion)> {
    versions
        .iter()
        .filter_map(|v| Some((semver::Version::parse(v.version.trim_start_matches('v')).ok()?, v)))
        .filter(|(parsed, _)| {
            let same_core = (parsed.major, parsed.minor, parsed.patch) == (current.major, current.minor, current.patch);
            prerelease || parsed.pre.is_empty() || (!current.pre.is_empty() && same_core)
        })
        .filter(|(parsed, _)| parsed > current)
        .max_by(|(a, _), (b, _)| a.cmp(b))
        .map(|(parsed, v)| (parsed, v.clone()))
}

/// Taille et empreinte du fichier reçu, comparées au manifeste.
fn check_file(file: &ManifestFile, received: u64, digest: &str) -> Result<()> {
    let expected = file.taille.unwrap_or(0);
    let size_ok = expected == 0 || received == expected;
    let hash_ok = file.sha256.as_deref().is_none_or(|h| h.eq_ignore_ascii_case(digest));
    if size_ok && hash_ok {
        Ok(())
    } else {
        Err(Error::Checksum(file.nom.clone()))
    }
}

/// Vérifie la signature minisign (`.sig` de `tauri signer sign` : fichier de signature encodé
/// en base64) avec la clé publique (`.pub`, encodée en base64 elle aussi).
pub fn verify_signature(data: &[u8], signature_b64: &str, public_key_b64: &str) -> Result<()> {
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
        .map_err(|e| Error::Signature(e.to_string()))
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
