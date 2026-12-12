//! Fichiers du coffre que le client de synchronisation n'a pas téléchargés sur cet appareil (#659).
//!
//! Un client réglé « à la demande » (ou pour économiser la place) crée chaque fichier à sa taille
//! sans en télécharger le contenu : il ne contient que des zéros, et une lecture par un programme
//! ne déclenche pas toujours le téléchargement. Ailleurs, le système dit qu'un fichier est sans
//! données et refuse de le lire. Un tel fichier n'est ni abîmé ni une copie en cours comme les
//! autres : son contenu est ailleurs, intact, et arrivera quand le client le téléchargera.
//!
//! La règle de lecture ne change pas : un fichier non téléchargé est refusé comme un fichier
//! illisible, relu au passage suivant, et aucun curseur ne le dépasse. Seul son compte est à part
//! (`SyncReport::not_downloaded`), pour le dire à l'utilisateur.
//!
//! **Coût** : rien n'est lu de plus. Un fichier sain commence par l'en-tête des fichiers scellés
//! (`NTY1`, [`crate::crypto`]) et se déchiffre ; ces fonctions ne sont appelées que sur un fichier
//! déjà refusé, avec les octets déjà lus (ou, si la lecture a échoué, les seules métadonnées du
//! fichier).

use std::path::Path;

/// Les octets lus sont-ils ceux d'un fichier réservé sans contenu : une taille non nulle, rien
/// que des zéros ? Un fichier vide (taille nulle) n'en est pas un : c'est une écriture
/// interrompue ou un fichier tronqué, compté comme illisible.
pub(crate) fn zeros(data: &[u8]) -> bool {
    !data.is_empty() && data.iter().all(|&b| b == 0)
}

/// Le système dit-il que ce fichier, qui n'a pas pu être lu, est sans données sur cet appareil ?
/// macOS : drapeau `SF_DATALESS` (fichier d'un fournisseur de fichiers, iCloud, OneDrive…).
/// Windows : attributs « hors ligne » et « rappel à l'accès » des fichiers à la demande. Ailleurs
/// (Linux), le système ne le dit pas : seuls les zéros le disent ([`zeros`]).
pub(crate) fn dataless(path: &Path) -> bool {
    // `symlink_metadata` : un lien n'est pas suivi, il ne se lit pas comme un fichier du coffre.
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    meta.len() > 0 && system_says_dataless(&meta)
}

#[cfg(target_os = "macos")]
fn system_says_dataless(meta: &std::fs::Metadata) -> bool {
    use std::os::macos::fs::MetadataExt;
    /// `SF_DATALESS` de `<sys/stat.h>`.
    const SF_DATALESS: u32 = 0x4000_0000;
    meta.st_flags() & SF_DATALESS != 0
}

#[cfg(windows)]
fn system_says_dataless(meta: &std::fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
    const FILE_ATTRIBUTE_RECALL_ON_OPEN: u32 = 0x0004_0000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    meta.file_attributes()
        & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_OPEN | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS)
        != 0
}

#[cfg(not(any(target_os = "macos", windows)))]
fn system_says_dataless(_meta: &std::fs::Metadata) -> bool {
    false
}

/// Un fichier du coffre refusé (lecture en échec, ou octets lus qui ne se déchiffrent pas) est-il
/// un fichier non téléchargé ? À n'appeler qu'après le refus : `read` est la lecture déjà faite.
pub(crate) fn not_downloaded(path: &Path, read: &std::io::Result<Vec<u8>>) -> bool {
    match read {
        Ok(data) => zeros(data),
        // Fichier absent : un trou, pas un fichier non téléchargé.
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(_) => dataless(path),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seuls_des_zeros_de_taille_non_nulle_font_un_fichier_non_telecharge() {
        assert!(zeros(&[0; 1]));
        assert!(zeros(&[0; 4096]));
        // Taille nulle : écriture interrompue, pas une place réservée.
        assert!(!zeros(&[]));
        // Un seul octet non nul suffit : abîmé, ou téléchargé en partie.
        let mut data = vec![0; 4096];
        data[4095] = 1;
        assert!(!zeros(&data));
        assert!(!zeros(b"NTY1"));
    }

    #[test]
    fn un_fichier_absent_ou_qui_ne_dit_rien_n_est_pas_non_telecharge() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("absent.enc");
        let read = std::fs::read(&missing);
        assert!(!not_downloaded(&missing, &read));
        // Une erreur de lecture d'un fichier que le système ne dit pas sans données (ici, un
        // dossier lu comme un fichier) reste illisible.
        let read = std::fs::read(dir.path());
        assert!(read.is_err());
        assert!(!not_downloaded(dir.path(), &read));
        let zeros_file = dir.path().join("zeros.enc");
        std::fs::write(&zeros_file, [0u8; 64]).unwrap();
        assert!(not_downloaded(&zeros_file, &std::fs::read(&zeros_file)));
    }
}
