//! Chiffrement du coffre : clé dérivée de la phrase secrète (Argon2id), fichiers scellés avec
//! XChaCha20-Poly1305 (confidentialité et intégrité), noms de fichiers opaques (HMAC-SHA256).
//!
//! Le service de stockage (OneDrive, Google Drive, NAS…) ne voit que des fichiers illisibles
//! aux noms aléatoires : ni titres, ni contenu, ni types de pièces jointes.

use argon2::{Algorithm, Argon2, Params, Version};
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use zeroize::{Zeroize, Zeroizing};

use crate::error::{Result, SyncError};

/// En-tête des fichiers scellés (format 1).
const MAGIC: &[u8; 4] = b"NTY1";
const NONCE_LEN: usize = 24;
/// Nature du texte de contrôle d'un coffre au format 1.
const CHECK_LABEL: &str = "coffre";
/// Nature du texte de contrôle à partir du format 2 (#102). Une version d'avant ne sait pas le
/// vérifier : elle croit la phrase changée, puis, à la nouvelle saisie, voit un coffre « créé par
/// une version plus récente d'Inkoi » (`unlock` refuse tout format autre que 1) et n'écrit plus rien.
const CHECK_LABEL_V2: &str = "coffre-v2";

/// Format des coffres que cette version crée et sait synchroniser : 2 depuis les documents en Yjs
/// (ADR 0005, #102). Un coffre au format 1 est migré au premier passage.
pub const VAULT_FORMAT: u32 = 2;

fn check_label(format: u32) -> &'static str {
    if format >= 2 {
        CHECK_LABEL_V2
    } else {
        CHECK_LABEL
    }
}
const CHECK_TEXT: &[u8] = b"notylus";

/// Paramètres de dérivation, enregistrés en clair dans l'en-tête du coffre pour pouvoir évoluer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub algorithm: String,
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
    /// Sel aléatoire, en hexadécimal.
    pub salt: String,
}

impl KdfParams {
    /// Argon2id, 64 Mio, 3 passes : environ une demi-seconde, une seule fois par appareil.
    fn recommended() -> Result<Self> {
        Self::new(64 * 1024, 3)
    }

    fn new(memory_kib: u32, iterations: u32) -> Result<Self> {
        Ok(Self {
            algorithm: "argon2id".into(),
            memory_kib,
            iterations,
            parallelism: 1,
            salt: hex::encode(random::<16>()?),
        })
    }
}

/// `inkoi-sync.json` : le seul fichier en clair du coffre. Il ne contient aucun secret.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VaultHeader {
    pub format: u32,
    /// Identifiant du coffre (entrée du trousseau, détection d'un changement de dossier).
    pub vault: String,
    pub kdf: KdfParams,
    /// Texte connu scellé avec la clé : vérifie la phrase secrète.
    pub check: String,
}

/// Clés du coffre, effacées de la mémoire à la fin de leur utilisation.
pub struct Vault {
    master: Zeroizing<[u8; 32]>,
    cipher: XChaCha20Poly1305,
    names: Zeroizing<[u8; 32]>,
    id: String,
}

impl Vault {
    /// Nouveau coffre protégé par `passphrase`.
    pub fn create(passphrase: &str) -> Result<(Self, VaultHeader)> {
        Self::create_with(passphrase, KdfParams::recommended()?)
    }

    /// Variante aux paramètres choisis (tests : une dérivation légère suffit).
    pub fn create_light(passphrase: &str) -> Result<(Self, VaultHeader)> {
        Self::create_with(passphrase, KdfParams::new(64, 1)?)
    }

    fn create_with(passphrase: &str, kdf: KdfParams) -> Result<(Self, VaultHeader)> {
        let master = derive(passphrase, &kdf)?;
        let vault = uuid::Uuid::new_v4().simple().to_string();
        let keys = Self::from_master(master, vault.clone());
        let check = hex::encode(keys.seal(check_label(VAULT_FORMAT), CHECK_TEXT)?);
        let header = VaultHeader {
            format: VAULT_FORMAT,
            vault,
            kdf,
            check,
        };
        Ok((keys, header))
    }

    /// Ouvre un coffre existant ; une mauvaise phrase est refusée.
    pub fn unlock(header: &VaultHeader, passphrase: &str) -> Result<Self> {
        Self::supported(header)?;
        Self::from_key(header, &*derive(passphrase, &header.kdf)?)
    }

    /// Format et dérivation que cette version sait lire.
    fn supported(header: &VaultHeader) -> Result<()> {
        if header.format == 0 || header.format > VAULT_FORMAT || header.kdf.algorithm != "argon2id" {
            return Err(SyncError::UnsupportedVault);
        }
        Ok(())
    }

    /// Ouvre un coffre avec une clé déjà dérivée (gardée dans le trousseau du système).
    pub fn from_key(header: &VaultHeader, key: &[u8; 32]) -> Result<Self> {
        Self::supported(header)?;
        let keys = Self::from_master(Zeroizing::new(*key), header.vault.clone());
        let check = hex::decode(&header.check).map_err(|_| SyncError::NotAVault)?;
        match keys.open(check_label(header.format), &check) {
            Ok(text) if text == CHECK_TEXT => Ok(keys),
            _ => Err(SyncError::WrongPassphrase),
        }
    }

    fn from_master(master: Zeroizing<[u8; 32]>, id: String) -> Self {
        let encryption = subkey(&master, "chiffrement");
        let names = subkey(&master, "noms");
        Self {
            cipher: XChaCha20Poly1305::new((&*encryption).into()),
            names,
            master,
            id,
        }
    }

    /// En-tête au format courant pour ce coffre (même clé, même identifiant) : texte de contrôle
    /// scellé de nouveau sous la nature du format 2.
    pub fn upgraded_header(&self, header: &VaultHeader) -> Result<VaultHeader> {
        Ok(VaultHeader {
            format: VAULT_FORMAT,
            check: hex::encode(self.seal(check_label(VAULT_FORMAT), CHECK_TEXT)?),
            ..header.clone()
        })
    }

    /// Clé maîtresse, à confier au trousseau du système (jamais écrite dans le dossier).
    pub fn master_key(&self) -> Zeroizing<[u8; 32]> {
        self.master.clone()
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    /// Chiffre `plain` ; `label` (nature du fichier) est authentifié mais pas chiffré.
    pub fn seal(&self, label: &str, plain: &[u8]) -> Result<Vec<u8>> {
        let nonce = random::<NONCE_LEN>()?;
        let sealed = self
            .cipher
            .encrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: plain,
                    aad: label.as_bytes(),
                },
            )
            .map_err(|_| SyncError::Crypto)?;
        let mut out = Vec::with_capacity(MAGIC.len() + NONCE_LEN + sealed.len());
        out.extend_from_slice(MAGIC);
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    /// Déchiffre et vérifie : un fichier tronqué (copie en cours), modifié ou d'un autre coffre est refusé.
    pub fn open(&self, label: &str, data: &[u8]) -> Result<Vec<u8>> {
        let rest = data.strip_prefix(MAGIC).ok_or(SyncError::Crypto)?;
        if rest.len() < NONCE_LEN {
            return Err(SyncError::Crypto);
        }
        let (nonce, sealed) = rest.split_at(NONCE_LEN);
        let nonce = XNonce::try_from(nonce).map_err(|_| SyncError::Crypto)?;
        self.cipher
            .decrypt(
                &nonce,
                Payload {
                    msg: sealed,
                    aad: label.as_bytes(),
                },
            )
            .map_err(|_| SyncError::Crypto)
    }

    /// Nom de fichier opaque et stable pour un objet (`page`, `attachment`) : sans la clé,
    /// impossible de relier un fichier à une page ou à une pièce jointe.
    pub fn file_name(&self, kind: &str, id: &str) -> String {
        let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(&*self.names).expect("clé HMAC de 32 octets");
        mac.update(kind.as_bytes());
        mac.update(b":");
        mac.update(id.as_bytes());
        hex::encode(&mac.finalize().into_bytes()[..16])
    }
}

/// Paramètres de dérivation acceptés, au plus : l'en-tête du coffre est lu en clair, et une
/// valeur démesurée (mémoire de plusieurs Go) ferait échouer l'allocation au déverrouillage.
const MAX_KDF_MEMORY_KIB: u32 = 1024 * 1024;
const MAX_KDF_ITERATIONS: u32 = 10;
const MAX_KDF_PARALLELISM: u32 = 16;

fn derive(passphrase: &str, kdf: &KdfParams) -> Result<Zeroizing<[u8; 32]>> {
    if kdf.memory_kib > MAX_KDF_MEMORY_KIB
        || kdf.iterations > MAX_KDF_ITERATIONS
        || kdf.parallelism > MAX_KDF_PARALLELISM
    {
        return Err(SyncError::UnsupportedVault);
    }
    let params = Params::new(kdf.memory_kib, kdf.iterations, kdf.parallelism, Some(32))
        .map_err(|_| SyncError::UnsupportedVault)?;
    let salt = hex::decode(&kdf.salt).map_err(|_| SyncError::NotAVault)?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(passphrase.as_bytes(), &salt, &mut *key)
        .map_err(|_| SyncError::Crypto)?;
    Ok(key)
}

fn subkey(master: &[u8; 32], label: &str) -> Zeroizing<[u8; 32]> {
    let mut mac = <Hmac<Sha256> as KeyInit>::new_from_slice(master).expect("clé HMAC de 32 octets");
    mac.update(b"inkoi-sync/");
    mac.update(label.as_bytes());
    let mut bytes = mac.finalize().into_bytes();
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&bytes);
    bytes.zeroize();
    key
}

fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| SyncError::Crypto)?;
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn quick(passphrase: &str) -> (Vault, VaultHeader) {
        Vault::create_light(passphrase).unwrap()
    }

    #[test]
    fn oversized_kdf_header_is_refused() {
        let (_, mut header) = quick("cheval correct agrafe");
        header.kdf.memory_kib = 4_000_000_000;
        assert!(matches!(
            Vault::unlock(&header, "cheval correct agrafe"),
            Err(SyncError::UnsupportedVault)
        ));
    }

    #[test]
    fn passphrase_is_checked() {
        let (_, header) = quick("cheval correct agrafe");
        assert!(Vault::unlock(&header, "cheval correct agrafe").is_ok());
        assert!(matches!(
            Vault::unlock(&header, "mauvaise"),
            Err(SyncError::WrongPassphrase)
        ));
    }

    #[test]
    fn sealed_data_is_private_and_tamper_proof() {
        let (vault, header) = quick("phrase");
        let sealed = vault.seal("page", b"Budget 2027").unwrap();
        assert!(!sealed.windows(6).any(|w| w == b"Budget"));
        assert_eq!(vault.open("page", &sealed).unwrap(), b"Budget 2027");
        // Mauvaise nature, octet modifié, fichier tronqué : refusés.
        assert!(vault.open("attachment", &sealed).is_err());
        let mut altered = sealed.clone();
        *altered.last_mut().unwrap() ^= 1;
        assert!(vault.open("page", &altered).is_err());
        assert!(vault.open("page", &sealed[..sealed.len() - 3]).is_err());
        // Même clé retrouvée depuis le trousseau.
        let again = Vault::from_key(&header, &vault.master_key()).unwrap();
        assert_eq!(again.open("page", &sealed).unwrap(), b"Budget 2027");
    }

    #[test]
    fn file_names_are_stable_and_opaque() {
        let (vault, _) = quick("phrase");
        let (other, _) = quick("autre");
        let name = vault.file_name("page", "1234");
        assert_eq!(name, vault.file_name("page", "1234"));
        assert_ne!(name, vault.file_name("attachment", "1234"));
        assert_ne!(name, other.file_name("page", "1234"));
        assert_eq!(name.len(), 32);
    }
}
