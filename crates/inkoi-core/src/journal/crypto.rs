//! Primitives du journal verrouillable (#111, ADR 0012) : mêmes choix que le coffre de
//! synchronisation (`inkoi-sync`) — Argon2id pour la phrase secrète, XChaCha20-Poly1305 pour
//! sceller, secrets effacés de la mémoire à leur libération (`Zeroizing`).

use argon2::{Algorithm, Argon2, Params, Version};
use base64::Engine as _;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

use crate::error::{CoreError, Result};

/// Clé de 32 octets (clé des données, clé dérivée de la phrase, clé de secours).
pub type Key = Zeroizing<[u8; 32]>;

/// Paramètres de dérivation, gardés avec l'enveloppe pour pouvoir évoluer.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
    /// Sel aléatoire, en base64.
    pub salt: String,
}

const MAX_MEMORY_KIB: u32 = 1024 * 1024;
const MAX_ITERATIONS: u32 = 10;
const MAX_PARALLELISM: u32 = 16;

impl KdfParams {
    /// Argon2id, 64 Mio, 3 passes (comme le coffre) : environ une demi-seconde au déverrouillage.
    /// Les tests prennent des paramètres légers.
    pub fn recommended() -> Result<Self> {
        let (memory_kib, iterations) = if cfg!(test) { (64, 1) } else { (64 * 1024, 3) };
        Ok(Self {
            memory_kib,
            iterations,
            parallelism: 1,
            salt: b64(&random::<16>()?),
        })
    }
}

/// Clé dérivée d'une phrase secrète. Des paramètres démesurés (enveloppe abîmée ou hostile) sont
/// refusés plutôt que d'épuiser la mémoire.
pub fn derive(passphrase: &str, kdf: &KdfParams) -> Result<Key> {
    if kdf.memory_kib > MAX_MEMORY_KIB || kdf.iterations > MAX_ITERATIONS || kdf.parallelism > MAX_PARALLELISM {
        return Err(CoreError::JournalCorrupt);
    }
    let params = Params::new(kdf.memory_kib, kdf.iterations, kdf.parallelism, Some(32))
        .map_err(|_| CoreError::JournalCorrupt)?;
    let salt = unb64(&kdf.salt)?;
    let mut key = Zeroizing::new([0u8; 32]);
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into(passphrase.as_bytes(), &salt, &mut *key)
        .map_err(|_| CoreError::JournalCorrupt)?;
    Ok(key)
}

/// Scelle `plain` : nonce aléatoire de 24 octets suivi du texte chiffré et authentifié. `aad`
/// lie le résultat à son usage (page, enveloppe) : il ne peut pas être déplacé ailleurs.
pub fn seal(key: &[u8; 32], aad: &[u8], plain: &[u8]) -> Result<Vec<u8>> {
    let nonce = random::<24>()?;
    let cipher = XChaCha20Poly1305::new(key.into());
    let sealed = cipher
        .encrypt(&XNonce::from(nonce), Payload { msg: plain, aad })
        .map_err(|_| CoreError::JournalCorrupt)?;
    let mut out = Vec::with_capacity(24 + sealed.len());
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}

/// Ouvre ce que [`seal`] a scellé ; `None` si la clé ou l'usage ne correspondent pas (ou si les
/// données ont été modifiées).
pub fn open(key: &[u8; 32], aad: &[u8], data: &[u8]) -> Option<Zeroizing<Vec<u8>>> {
    if data.len() < 24 + 16 {
        return None;
    }
    let (nonce, sealed) = data.split_at(24);
    let nonce = XNonce::try_from(nonce).ok()?;
    XChaCha20Poly1305::new(key.into())
        .decrypt(&nonce, Payload { msg: sealed, aad })
        .ok()
        .map(Zeroizing::new)
}

pub fn random<const N: usize>() -> Result<[u8; N]> {
    let mut bytes = [0u8; N];
    getrandom::fill(&mut bytes).map_err(|_| CoreError::JournalCorrupt)?;
    Ok(bytes)
}

pub fn random_key() -> Result<Key> {
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(&mut *key).map_err(|_| CoreError::JournalCorrupt)?;
    Ok(key)
}

pub fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD_NO_PAD.encode(bytes)
}

pub fn unb64(text: &str) -> Result<Vec<u8>> {
    base64::engine::general_purpose::STANDARD_NO_PAD
        .decode(text)
        .map_err(|_| CoreError::JournalCorrupt)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sealed_data_opens_only_with_its_key_and_usage() {
        let key = random_key().unwrap();
        let other = random_key().unwrap();
        let sealed = seal(&key, b"page:a", b"cher journal").unwrap();
        assert_eq!(&**open(&key, b"page:a", &sealed).unwrap(), b"cher journal");
        assert!(open(&other, b"page:a", &sealed).is_none());
        // Déplacé vers une autre page : refusé.
        assert!(open(&key, b"page:b", &sealed).is_none());
        let mut tampered = sealed.clone();
        *tampered.last_mut().unwrap() ^= 1;
        assert!(open(&key, b"page:a", &tampered).is_none());
        // Deux scellements du même texte diffèrent (nonce aléatoire).
        assert_ne!(
            seal(&key, b"page:a", b"x").unwrap(),
            seal(&key, b"page:a", b"x").unwrap()
        );
    }

    #[test]
    fn derivation_depends_on_passphrase_and_salt() {
        let kdf = KdfParams::recommended().unwrap();
        assert_eq!(*derive("phrase", &kdf).unwrap(), *derive("phrase", &kdf).unwrap());
        assert_ne!(*derive("phrase", &kdf).unwrap(), *derive("autre", &kdf).unwrap());
        let other = KdfParams::recommended().unwrap();
        assert_ne!(*derive("phrase", &kdf).unwrap(), *derive("phrase", &other).unwrap());
        let huge = KdfParams {
            memory_kib: u32::MAX,
            ..kdf
        };
        assert!(derive("phrase", &huge).is_err());
    }
}
