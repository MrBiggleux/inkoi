//! Réglages accessibles à l'interface par `settings_get` / `settings_set`.
//!
//! Seules les clés listées ici sont lisibles et modifiables. Les autres (réglages des
//! connecteurs et leurs jetons, connecteurs activés, état de la synchronisation) passent par
//! leurs commandes dédiées, qui valident et masquent les secrets.
//! La configuration de l'IA est lisible, mais sans sa clé, rangée au trousseau du système
//! (`secrets.rs`) : l'interface reçoit `hasKey`.

use crate::error::Result;

pub const AI_PROVIDER_KEY: &str = "ai.provider";

/// Réglages de l'interface, sans secret.
const UI_KEYS: &[&str] = &[
    "ui.theme",
    "ui.followSystem",
    "ui.lastPage",
    "ui.systemContrast",
    // Coque immersive (ADR 0019) : « l'interface suit la page » et barre de mise en forme. Lus
    // avec le thème (`src/store/theme.ts`) : une clé refusée ici ferait échouer cette lecture.
    "ui.followPage",
    "ui.formatBar",
    "ui.language",
    // Palette de commandes : identifiants des dernières commandes lancées (#73).
    "ui.recentCommands",
    // Aide (#74) : dernière version dont les nouveautés ont été vues, et leur affichage.
    "ui.onboarding",
    // Mises à jour (#72) : recherche automatique, préversions et version ignorée.
    "ui.updates",
    // Sons discrets de l'interface (#83), désactivés par défaut.
    "ui.sounds",
    // Accueil personnel (#88) : widgets affichés, leur ordre, accueil au démarrage.
    "ui.home",
    // Thèmes personnels, styles de page enregistrés et images de décoration (#92).
    "ui.themes",
    "ui.looks",
    "decor.library",
    "templates.user",
    // Dossiers intelligents (#99) : filtres enregistrés (étiquettes, types, date, texte).
    "ui.smartFolders",
    // Actions personnelles de l'IA (#7) : nom et consigne enregistrés par l'utilisateur.
    "ai.actions",
    // Personnes déjà mentionnées dans les pages (`@`, `features/editor/mentions.tsx`) : noms
    // seuls, les plus récents d'abord, 200 au plus. Repris d'une archive, comme les pages qui les
    // citent.
    "mentions.people",
    // Icônes de page importées par l'utilisateur (#290) : images `data:` réduites.
    "ui.icons",
    "ui.tabs",
    "ui.quickNote",
    // Pièces jointes du brouillon de la note rapide (M2.2) : ses enregistrements, écrits avant la
    // note, que le calcul des citations doit connaître. Jamais repris d'une archive
    // (`data::importable`) : un brouillon est celui de cet appareil.
    inkoi_core::citations::QUICK_NOTE_DRAFT_KEY,
    // Invitation à l'IA (#303) : déjà montrée une fois.
    "ui.aiInvite",
    // Espaces (E1.4) : espace où naît la page du jour du journal.
    "ui.journalSpace",
    "reminders.fired",
    // Suivi Jira : fréquence et notifications, puis tickets déjà vus et tâches masquées
    // (clés et titres, aucun identifiant de compte).
    "jira.watch",
    "jira.watch.state",
    // Suivi Confluence : fréquence et notifications, puis pages suivies (identifiant, titre,
    // adresse, dernière version vue ; aucun identifiant de compte).
    "confluence.watch",
    "confluence.watch.state",
    // Google Agenda : synchronisation en arrière-plan et sa fréquence.
    "googleCalendar.watch",
    // Corbeille : délai de conservation en jours (0 : jamais vidée automatiquement).
    "trash.retentionDays",
    // Orthographe (#103) : activée, langues vérifiées et dictionnaire personnel (mots seuls).
    "editor.spell",
    // Blocs de commande (#318) : activés, shell, empreintes des commandes déjà confirmées.
    // Jamais repris d'une archive (`data::importable`). Les dossiers de travail
    // (`commands.dirs`) ne sont pas ici : seul le sélecteur du système les fixe.
    "commands.blocks",
    // Import de recettes depuis une page web (D7.7), désactivé par défaut. Jamais repris d'une
    // archive (`data::importable`) : la lecture de pages web se permet sur chaque appareil.
    "recipes.webImport",
    // Versions des pages (V1.2) : durée de conservation et budget de place, par appareil.
    "versions.retention",
];

/// Réglages de l'interface et de l'IA (sans clé : elle est au trousseau), pour l'archive
/// « toutes mes données ».
pub fn exportable_keys() -> impl Iterator<Item = &'static str> {
    UI_KEYS.iter().copied().chain(std::iter::once(AI_PROVIDER_KEY))
}

/// Vérifie qu'une clé de réglage peut être lue ou modifiée depuis l'interface.
pub fn check_key(key: &str) -> Result<()> {
    if key == AI_PROVIDER_KEY || UI_KEYS.contains(&key) {
        Ok(())
    } else {
        bail!(SettingNotAllowed, key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seules_les_cles_de_l_interface_sont_accessibles() {
        assert!(check_key("ui.theme").is_ok());
        // Tout ce que le thème lit au démarrage (`src/store/theme.ts`) : une seule clé refusée et
        // le thème du profil n'est plus lu (`src/lib/backend/settingKeys.test.ts` tient la liste
        // complète de l'interface).
        for key in [
            "ui.themes",
            "ui.followSystem",
            "ui.systemContrast",
            "ui.followPage",
            "ui.formatBar",
            "ui.lastPage",
            // Menu `@` de l'éditeur (`features/editor/mentions.tsx`).
            "mentions.people",
        ] {
            assert!(check_key(key).is_ok(), "{key}");
        }
        assert!(check_key("ui.language").is_ok());
        assert!(check_key("ui.recentCommands").is_ok());
        assert!(check_key("ui.onboarding").is_ok());
        assert!(check_key("ui.updates").is_ok());
        assert!(check_key("ui.sounds").is_ok());
        assert!(check_key(AI_PROVIDER_KEY).is_ok());
        assert!(check_key("jira.watch").is_ok());
        assert!(check_key("ai.actions").is_ok());
        assert!(check_key("confluence.watch.state").is_ok());
        assert!(check_key("editor.spell").is_ok());
        for key in [
            "connectors.config.jira",
            "connectors.config.confluence",
            "connectors.config.google-calendar",
            "connectors.cache.google-calendar",
            "connectors.enabled",
            "sync.config",
            "sync.counter",
            "inconnue",
        ] {
            assert!(check_key(key).is_err(), "{key}");
        }
    }
}
