//! Icône d'un dossier GoodNotes (`.goodnotesmeta` : `symbol` et `color`, docs/formats/goodnotes.md
//! § 1) dans Inkoi, où l'icône d'une page est un emoji.
//!
//! **Noms vus** sur une sauvegarde réelle (relevé `releve` de la relecture de la PR 751) : les
//! symboles `briefcase`, `compass`, `paint` et `smile`, les couleurs `black`, `orange`, `pink` et
//! `purple`. Le vocabulaire est celui de GoodNotes, pas toujours celui des SF Symbols d'Apple
//! (`paint`, `smile`). **Les autres noms sont supposés** : les symboles les plus courants d'Apple
//! (« star », « heart »…) et les noms anglais des couleurs. Un nom absent de la table donne
//! l'icône par défaut, et le bilan de l'import le dit (`folderIconUnknown`) : le relevé d'une
//! autre sauvegarde liste les noms rencontrés, pour compléter la table.
//!
//! Règle : le symbole s'il est connu ; sinon la couleur, en carré de couleur ; sinon un dossier.

/// Icône d'un dossier sans symbole ni couleur connus.
pub const DEFAULT_FOLDER_ICON: &str = "📁";

/// Symboles connus : nom (sans variante `.fill`, casse ignorée) et emoji.
pub const SYMBOLS: &[(&str, &str)] = &[
    ("folder", "📁"),
    ("star", "⭐"),
    ("heart", "❤️"),
    ("bookmark", "🔖"),
    ("book", "📖"),
    ("books.vertical", "📚"),
    ("text.book.closed", "📕"),
    ("graduationcap", "🎓"),
    ("briefcase", "💼"),
    ("house", "🏠"),
    ("building.2", "🏢"),
    ("calendar", "📅"),
    ("clock", "🕒"),
    ("pencil", "✏️"),
    ("paintbrush", "🖌️"),
    ("paintpalette", "🎨"),
    ("lightbulb", "💡"),
    ("flag", "🚩"),
    ("tag", "🏷️"),
    ("person", "👤"),
    ("person.2", "👥"),
    ("music.note", "🎵"),
    ("camera", "📷"),
    ("photo", "🖼️"),
    ("airplane", "✈️"),
    ("car", "🚗"),
    ("cart", "🛒"),
    ("gift", "🎁"),
    ("leaf", "🍃"),
    ("pawprint", "🐾"),
    ("sun.max", "☀️"),
    ("moon", "🌙"),
    ("cloud", "☁️"),
    ("flame", "🔥"),
    ("bolt", "⚡"),
    ("globe", "🌐"),
    ("map", "🗺️"),
    ("lock", "🔒"),
    ("key", "🔑"),
    ("trash", "🗑️"),
    ("tray", "📥"),
    ("archivebox", "🗃️"),
    ("doc", "📄"),
    ("doc.text", "📝"),
    ("list.bullet", "📋"),
    ("checkmark", "✅"),
    ("checkmark.circle", "✅"),
    ("exclamationmark.triangle", "⚠️"),
    ("cross", "➕"),
    ("stethoscope", "🩺"),
    ("dumbbell", "🏋️"),
    ("fork.knife", "🍴"),
    ("cup.and.saucer", "☕"),
    ("gamecontroller", "🎮"),
    ("sparkles", "✨"),
    ("crown", "👑"),
    ("dollarsign.circle", "💲"),
    ("creditcard", "💳"),
    ("hammer", "🔨"),
    ("wrench", "🔧"),
    ("brain", "🧠"),
    ("atom", "⚛️"),
    ("function", "🧮"),
    // Vus sur une sauvegarde réelle (vocabulaire de GoodNotes).
    ("compass", "🧭"),
    ("paint", "🎨"),
    ("smile", "🙂"),
];

/// Couleurs connues (noms anglais, casse ignorée), en carré de couleur.
pub const COLORS: &[(&str, &str)] = &[
    ("red", "🟥"),
    ("orange", "🟧"),
    ("yellow", "🟨"),
    ("green", "🟩"),
    ("mint", "🟩"),
    ("teal", "🟦"),
    ("cyan", "🟦"),
    ("blue", "🟦"),
    ("indigo", "🟪"),
    ("purple", "🟪"),
    ("pink", "🟪"),
    ("brown", "🟫"),
    ("black", "⬛"),
    ("gray", "⬜"),
    ("grey", "⬜"),
    ("white", "⬜"),
];

fn lookup(table: &[(&str, &'static str)], name: &str) -> Option<&'static str> {
    let name = name.trim().to_ascii_lowercase();
    let name = name.strip_suffix(".fill").unwrap_or(&name);
    table.iter().find(|(key, _)| *key == name).map(|(_, icon)| *icon)
}

/// Icône d'un dossier, et vrai si un nom donné (symbole ou couleur) n'a pas été reconnu.
pub fn folder_icon(symbol: Option<&str>, color: Option<&str>) -> (&'static str, bool) {
    let symbol = symbol.filter(|s| !s.trim().is_empty());
    let color = color.filter(|c| !c.trim().is_empty());
    let from_symbol = symbol.and_then(|s| lookup(SYMBOLS, s));
    let from_color = color.and_then(|c| lookup(COLORS, c));
    let unknown = (symbol.is_some() && from_symbol.is_none())
        || (from_symbol.is_none() && color.is_some() && from_color.is_none());
    (from_symbol.or(from_color).unwrap_or(DEFAULT_FOLDER_ICON), unknown)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn symbole_puis_couleur_puis_defaut() {
        assert_eq!(folder_icon(Some("star"), Some("green")), ("⭐", false));
        assert_eq!(folder_icon(Some("Star.fill"), None), ("⭐", false));
        assert_eq!(folder_icon(None, Some("Green")), ("🟩", false));
        assert_eq!(folder_icon(Some("inconnu"), Some("green")), ("🟩", true));
        assert_eq!(folder_icon(Some("inconnu"), None), (DEFAULT_FOLDER_ICON, true));
        assert_eq!(folder_icon(None, Some("chartreuse")), (DEFAULT_FOLDER_ICON, true));
        assert_eq!(folder_icon(None, None), (DEFAULT_FOLDER_ICON, false));
        assert_eq!(folder_icon(Some(" "), Some("")), (DEFAULT_FOLDER_ICON, false));
        // Noms vus sur une sauvegarde réelle : tous reconnus.
        for symbol in ["briefcase", "compass", "paint", "smile"] {
            assert!(!folder_icon(Some(symbol), None).1, "{symbol}");
        }
        for color in ["black", "orange", "pink", "purple"] {
            assert!(!folder_icon(None, Some(color)).1, "{color}");
        }
    }

    #[test]
    fn table_sans_doublon() {
        for table in [SYMBOLS, COLORS] {
            let mut names: Vec<&str> = table.iter().map(|(n, _)| *n).collect();
            names.sort();
            let before = names.len();
            names.dedup();
            assert_eq!(before, names.len());
        }
    }
}
