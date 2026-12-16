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
//!
//! **Déplacement du coffre** (#662) : un fichier non téléchargé y est « pas lu », jamais « lu et
//! refusé », et un double fait de zéros ne couvre rien. Là aussi, il se reconnaît sur les octets
//! déjà lus ([`Zeros`] suit une lecture en flux). La seule lecture de plus est [`probe`], réservée
//! à un fichier que l'on s'apprête à remplacer ou à tenir pour couvert sans l'avoir lu, et à ceux
//! qui arrêtent déjà l'opération (pour dire pourquoi).

use std::io::Read;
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

/// Suit une lecture en flux pour dire, à la fin, si le fichier n'était fait que de zéros, sans
/// rien lire de plus : chaque morceau lu passe par [`Zeros::feed`]. Dès le premier octet non nul
/// (le premier octet d'un fichier sain), les morceaux suivants ne sont plus regardés.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Zeros {
    /// Aucun octet non nul jusqu'ici.
    blank: bool,
    /// Au moins un octet lu.
    any: bool,
}

impl Default for Zeros {
    fn default() -> Self {
        Self {
            blank: true,
            any: false,
        }
    }
}

impl Zeros {
    pub(crate) fn feed(&mut self, chunk: &[u8]) {
        if self.blank && !chunk.is_empty() {
            self.any = true;
            self.blank = chunk.iter().all(|&b| b == 0);
        }
    }

    /// Tout a été lu : taille non nulle, rien que des zéros ([`zeros`]).
    pub(crate) fn hollow(&self) -> bool {
        self.blank && self.any
    }
}

/// Le fichier est-il non téléchargé ? **Une lecture de plus** (voir l'en-tête du module) : il est
/// lu jusqu'à son premier octet non nul, donc en un seul morceau s'il est sain, en entier s'il
/// est fait de zéros. Absent : non. Illisible : ce que le système en dit ([`dataless`]).
pub(crate) fn probe(path: &Path) -> bool {
    let mut file = match std::fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return false,
        Err(_) => return dataless(path),
    };
    scan(&mut file).unwrap_or_else(|_| dataless(path))
}

/// Lit `reader` jusqu'à son premier octet non nul, ou jusqu'au bout : n'était-il fait que de zéros,
/// à une taille non nulle ? Rien n'est lu au-delà du morceau qui porte le premier octet non nul.
fn scan(reader: &mut impl Read) -> std::io::Result<bool> {
    let mut seen = Zeros::default();
    let mut buffer = vec![0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buffer)?;
        if read == 0 {
            return Ok(seen.hollow());
        }
        seen.feed(&buffer[..read]);
        if !seen.blank {
            return Ok(false);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn une_lecture_en_flux_reconnait_les_zeros_comme_une_lecture_entiere() {
        let cases: [&[u8]; 6] = [&[], &[0], &[0; 300], &[0, 0, 1], &[1, 0, 0], b"NTY1"];
        for data in cases {
            // Par morceaux de toutes tailles : le découpage ne change rien.
            for size in [1, 2, 7, 4096] {
                let mut seen = Zeros::default();
                data.chunks(size).for_each(|chunk| seen.feed(chunk));
                assert_eq!(seen.hollow(), zeros(data), "{data:?} par {size}");
            }
        }
    }

    /// Un fichier sain coûte une seule lecture à la sonde : elle s'arrête au morceau qui porte le
    /// premier octet non nul. Fait de zéros, il est lu jusqu'au bout.
    #[test]
    fn la_sonde_ne_lit_rien_apres_le_premier_octet_non_nul() {
        /// Rend ses morceaux un à un, puis la fin ; compte les lectures.
        struct Chunks(Vec<&'static [u8]>, usize);
        impl Read for Chunks {
            fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
                self.1 += 1;
                let Some(chunk) = self.0.first().copied() else {
                    return Ok(0);
                };
                self.0.remove(0);
                buffer[..chunk.len()].copy_from_slice(chunk);
                Ok(chunk.len())
            }
        }
        let mut healthy = Chunks(vec![b"NTY1", &[0; 8], &[0; 8]], 0);
        assert!(!scan(&mut healthy).unwrap());
        assert_eq!(healthy.1, 1, "lu au-delà du premier octet non nul");
        let mut late = Chunks(vec![&[0; 8], &[0, 1], &[0; 8]], 0);
        assert!(!scan(&mut late).unwrap());
        assert_eq!(late.1, 2);
        // Des zéros : lus jusqu'à la fin (trois morceaux, puis la fin).
        let mut hollow = Chunks(vec![&[0; 8], &[0; 8], &[0; 8]], 0);
        assert!(scan(&mut hollow).unwrap());
        assert_eq!(hollow.1, 4);
        assert!(!scan(&mut Chunks(Vec::new(), 0)).unwrap(), "vide");
    }

    #[test]
    fn la_sonde_lit_jusqu_au_premier_octet_non_nul() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("fichier.enc");
        assert!(!probe(&path), "absent");
        std::fs::write(&path, []).unwrap();
        assert!(!probe(&path), "vide");
        // Plus grand qu'un morceau : lu en entier.
        std::fs::write(&path, vec![0u8; 200 * 1024]).unwrap();
        assert!(probe(&path));
        let mut data = vec![0u8; 200 * 1024];
        data[199 * 1024] = 1;
        std::fs::write(&path, &data).unwrap();
        assert!(!probe(&path), "un octet non nul au-delà du premier morceau");
        std::fs::write(&path, b"NTY1").unwrap();
        assert!(!probe(&path));
        // Un dossier à la place du fichier : illisible, et le système ne le dit pas sans données.
        assert!(!probe(dir.path()));
    }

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
