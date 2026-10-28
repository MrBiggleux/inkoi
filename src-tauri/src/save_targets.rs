//! Emplacements choisis par l'utilisateur dans un dialogue natif ouvert par le cœur.
//!
//! L'interface ne fournit jamais de chemin. Elle demande un dialogue (`choose_save_path`,
//! `sync_choose_folder`), reçoit un jeton, puis l'envoie à la commande qui agit (`write_file`,
//! `sync_connect`). Un script injecté dans la page ne peut donc écrire qu'à un emplacement que
//! l'utilisateur vient de choisir.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;

/// Jetons en attente au plus (dialogues validés dont le fichier n'a pas encore été écrit).
const MAX_PENDING: usize = 16;

#[derive(Default)]
pub struct SaveTargets(Mutex<HashMap<String, PathBuf>>);

impl SaveTargets {
    /// Mémorise un chemin choisi par l'utilisateur et renvoie le jeton qui permet d'y écrire une fois.
    pub fn grant(&self, path: PathBuf) -> String {
        let mut pending = self.0.lock().unwrap_or_else(|e| e.into_inner());
        // Des jetons jamais utilisés (export abandonné en cours de route) ne s'accumulent pas.
        if pending.len() >= MAX_PENDING {
            pending.clear();
        }
        let token = uuid::Uuid::new_v4().to_string();
        pending.insert(token.clone(), path);
        token
    }

    /// Chemin associé au jeton, sans le consommer (nouvel essai après une phrase secrète erronée).
    pub fn get(&self, token: &str) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).get(token).cloned()
    }

    /// Chemin associé au jeton, qui est consommé : un second appel renvoie `None`.
    pub fn take(&self, token: &str) -> Option<PathBuf> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(token)
    }

    /// Écrit `data` à l'emplacement du jeton. Sans jeton valide, rien n'est écrit.
    pub fn write(&self, token: &str, data: &[u8]) -> Result<(), String> {
        let path = self
            .take(token)
            .ok_or("emplacement non autorisé : choisissez-le dans la boîte de dialogue")?;
        std::fs::write(path, data).map_err(|e| format!("écriture impossible : {e}"))
    }
}

/// Extension proposée dans le filtre du dialogue : lettres et chiffres seulement.
pub fn clean_extension(extension: &str) -> String {
    extension
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(8)
        .collect::<String>()
        .to_lowercase()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("notylus-save-{}-{name}", uuid::Uuid::new_v4()))
    }

    #[test]
    fn ecrit_seulement_a_l_emplacement_choisi() {
        let targets = SaveTargets::default();
        let path = temp_path("export.md");
        let token = targets.grant(path.clone());

        targets.write(&token, b"# Titre").unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"# Titre");
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn un_jeton_ne_sert_qu_une_fois() {
        let targets = SaveTargets::default();
        let path = temp_path("une-fois.txt");
        let token = targets.grant(path.clone());

        targets.write(&token, b"a").unwrap();
        assert!(targets.write(&token, b"b").is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"a");
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn un_chemin_ou_un_jeton_inconnu_est_refuse() {
        let targets = SaveTargets::default();
        let path = temp_path("jamais.txt");
        // Un chemin passé à la place d'un jeton (ancienne API) n'ouvre aucun droit.
        assert!(targets.write(path.to_str().unwrap(), b"x").is_err());
        assert!(targets.write("jeton-invente", b"x").is_err());
        assert!(!path.exists());
        // Même règle pour le dossier de synchronisation : un chemin n'est jamais un jeton.
        assert!(targets.get(path.to_str().unwrap()).is_none());
    }

    #[test]
    fn les_jetons_abandonnes_ne_s_accumulent_pas() {
        let targets = SaveTargets::default();
        let first = targets.grant(temp_path("1"));
        for i in 0..MAX_PENDING {
            targets.grant(temp_path(&i.to_string()));
        }
        assert!(targets.take(&first).is_none());
        assert!(targets.0.lock().unwrap().len() <= MAX_PENDING);
    }

    #[test]
    fn get_ne_consomme_pas_le_jeton() {
        let targets = SaveTargets::default();
        let path = temp_path("dossier");
        let token = targets.grant(path.clone());
        assert_eq!(targets.get(&token), Some(path.clone()));
        assert_eq!(targets.take(&token), Some(path));
        assert_eq!(targets.get(&token), None);
    }

    #[test]
    fn extension_assainie() {
        assert_eq!(clean_extension("PDF"), "pdf");
        assert_eq!(clean_extension("md\"; rm -rf"), "mdrmrf");
        assert_eq!(clean_extension(""), "");
    }
}
