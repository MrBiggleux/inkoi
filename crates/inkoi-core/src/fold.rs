//! Repli du texte cherché (#520) : la règle unique de tout ce qui cherche.
//!
//! Deux textes se trouvent quand leurs replis se trouvent. [`fold`] :
//!
//! 1. efface la casse ;
//! 2. efface les accents des lettres latines (« é », « č », « ź »). Les signes des autres
//!    écritures restent (devanagari, voyelles arabes, accents grecs, PR 517) : l'index plein texte
//!    les garde aussi, et un texte ne se trouve que par ce qu'il trouve ;
//! 3. écrit en lettres simples les lettres qui ne se décomposent pas ([`letter`] : « œ » → « oe »,
//!    « ß » → « ss », « đ » → « d », ligatures, digrammes, formes de pleine chasse) ;
//! 4. remplace chaque suite de séparateurs ([`is_separator`] : espaces, insécables comprises,
//!    apostrophes, traits d'union et tirets, guillemets) par une espace : « porte-monnaie » et
//!    « porte monnaie », « aujourd’hui » et « aujourd hui » ont le même repli.
//!
//! La même règle est écrite une fois dans l'interface (`src/lib/fold.ts`) ; la suite partagée
//! `tests/fixtures/fold_cases.json`, lue des deux côtés, les tient égales.
//!
//! **Index plein texte.** `unicode61 remove_diacritics 2` fait déjà les points 1, 2 et 4 (il coupe
//! les mots aux séparateurs), pas le 3. Le texte passe donc par la table des lettres avant d'être
//! indexé ([`fold_sql!`], dans les déclencheurs) et la saisie avant d'être cherchée
//! ([`index_fold`]). La table ne change que des lettres en lettres : l'index compte les mêmes mots
//! que le texte d'origine, et l'extrait surligné (`snippet`) tombe sur le bon mot, quelle que soit
//! sa longueur (« coeur » surligne « Cœur »).
//!
//! **Changer la table** demande une migration : les déclencheurs d'une base existante portent la
//! table de leur création, et ce qui est déjà indexé l'a été avec elle (voir
//! `search::MIGRATION_FOLD`, et l'essai `the_table_is_the_one_of_the_migration`).

use std::borrow::Cow;

use unicode_normalization::char::is_combining_mark;
use unicode_normalization::UnicodeNormalization;

/// La table des lettres, écrite une seule fois : `with_letters!(m!(…))` appelle `m!` avec ses
/// arguments puis deux listes `'lettre' => "repli"`. La première tient les lettres de Latin-1
/// (jusqu'à U+00FF), la seconde les autres : l'index ne passe par la seconde que pour un texte
/// qui sort de Latin-1 et de la ponctuation générale (voir [`fold_sql!`]).
///
/// Aucun repli ne contient une lettre de la table : les remplacements se font dans n'importe quel
/// ordre, un par un (SQL) ou tous à la fois (Rust), avec le même résultat.
macro_rules! with_letters {
    ($callback:ident ! ( $($args:tt)* )) => {
        $callback! {
            ($($args)*)
            [
                'ß' => "ss", 'æ' => "ae", 'Æ' => "ae", 'ø' => "o", 'Ø' => "o",
                'ð' => "d", 'Ð' => "d", 'þ' => "th", 'Þ' => "th"
            ]
            [
                'œ' => "oe", 'Œ' => "oe", 'ẞ' => "ss",
                'đ' => "d", 'Đ' => "d", 'ł' => "l", 'Ł' => "l", 'ħ' => "h", 'Ħ' => "h",
                'ŧ' => "t", 'Ŧ' => "t", 'ı' => "i", 'ſ' => "s", 'ĳ' => "ij", 'Ĳ' => "ij",
                // Lettres de la table accentuées, et « a » à deux signes : l'index ne leur
                // retire pas leurs signes (`remove_diacritics` ne connaît pas ces composés),
                // [`fold`] si. Ici pour que l'index les garde comme `fold` les replie.
                'Ǡ' => "a", 'ǡ' => "a", 'Ǣ' => "ae", 'ǣ' => "ae", 'Ǽ' => "ae", 'ǽ' => "ae",
                'Ǿ' => "o", 'ǿ' => "o",
                // L'index met « Ǯ » en minuscule sans lui retirer son signe (« ǯ », lui, le perd).
                'Ǯ' => "ʒ",
                // Digrammes du serbe et du croate latins.
                'ǆ' => "dz", 'ǅ' => "dz", 'Ǆ' => "dz", 'ǉ' => "lj", 'ǈ' => "lj", 'Ǉ' => "lj",
                'ǌ' => "nj", 'ǋ' => "nj", 'Ǌ' => "nj", 'ǳ' => "dz", 'ǲ' => "dz", 'Ǳ' => "dz",
                // Sigma final : une casse, qui ne doit pas dépendre de la place dans le mot.
                'ς' => "σ",
                // Ligatures.
                'ﬀ' => "ff", 'ﬁ' => "fi", 'ﬂ' => "fl", 'ﬃ' => "ffi", 'ﬄ' => "ffl", 'ﬅ' => "st", 'ﬆ' => "st",
                // Chiffres et lettres de pleine chasse.
                '０' => "0", '１' => "1", '２' => "2", '３' => "3", '４' => "4",
                '５' => "5", '６' => "6", '７' => "7", '８' => "8", '９' => "9",
                'Ａ' => "a", 'Ｂ' => "b", 'Ｃ' => "c", 'Ｄ' => "d", 'Ｅ' => "e", 'Ｆ' => "f", 'Ｇ' => "g",
                'Ｈ' => "h", 'Ｉ' => "i", 'Ｊ' => "j", 'Ｋ' => "k", 'Ｌ' => "l", 'Ｍ' => "m", 'Ｎ' => "n",
                'Ｏ' => "o", 'Ｐ' => "p", 'Ｑ' => "q", 'Ｒ' => "r", 'Ｓ' => "s", 'Ｔ' => "t", 'Ｕ' => "u",
                'Ｖ' => "v", 'Ｗ' => "w", 'Ｘ' => "x", 'Ｙ' => "y", 'Ｚ' => "z",
                'ａ' => "a", 'ｂ' => "b", 'ｃ' => "c", 'ｄ' => "d", 'ｅ' => "e", 'ｆ' => "f", 'ｇ' => "g",
                'ｈ' => "h", 'ｉ' => "i", 'ｊ' => "j", 'ｋ' => "k", 'ｌ' => "l", 'ｍ' => "m", 'ｎ' => "n",
                'ｏ' => "o", 'ｐ' => "p", 'ｑ' => "q", 'ｒ' => "r", 'ｓ' => "s", 'ｔ' => "t", 'ｕ' => "u",
                'ｖ' => "v", 'ｗ' => "w", 'ｘ' => "x", 'ｙ' => "y", 'ｚ' => "z"
            ]
        }
    };
}

macro_rules! letters_fn {
    (() [$($a:literal => $b:literal),*] [$($c:literal => $d:literal),*]) => {
        /// Repli d'une lettre qui ne se décompose pas (« œ » → « oe »), dans ses deux casses ;
        /// `None` pour tout autre caractère.
        pub fn letter(c: char) -> Option<&'static str> {
            match c {
                $($a => Some($b),)*
                $($c => Some($d),)*
                _ => None,
            }
        }

        /// La table entière (essais, suite partagée).
        #[cfg(test)]
        pub(crate) const LETTERS: &[(char, &str)] = &[$(($a, $b),)* $(($c, $d),)*];
    };
}
with_letters!(letters_fn!());

/// Un `replace(` par lettre de la table (voir [`fold_sql!`]).
macro_rules! fold_sql_open {
    ($letter:literal) => {
        "replace("
    };
}

macro_rules! fold_sql_with {
    (($x:literal) [$($a:literal => $b:literal),*] [$($c:literal => $d:literal),*]) => {
        concat!(
            $(fold_sql_open!($a),)*
            "CASE WHEN ", $x,
            " GLOB '*[^' || char(1) || '-ÿ' || char(8192) || '-' || char(8303) || ']*'",
            " OR instr(CAST(", $x, " AS BLOB), x'00') THEN ",
            $(fold_sql_open!($c),)* $x, $(", '", $c, "', '", $d, "')",)*
            " ELSE ", $x, " END",
            $(", '", $a, "', '", $b, "')",)*
        )
    };
}

/// Expression SQL du texte `$x` passé par la table des lettres, pour les déclencheurs de l'index
/// plein texte : des `replace` emboîtés, sans fonction à enregistrer. La base tient ainsi son
/// index elle-même, quelle que soit la connexion qui écrit (une version d'avant de l'application,
/// un outil).
///
/// Un texte fait seulement de Latin-1 (U+0001 à U+00FF) et de ponctuation générale (U+2000 à
/// U+206F : apostrophes courbes, tirets, points de suspension) ne passe que par les lettres de
/// Latin-1 : aucune autre lettre de la table n'est dans ces plages, et c'est presque tout le texte
/// en français ou en anglais. Tout autre texte (du serbe latin avec « č » ou « š », un emoji, le
/// signe « € ») passe par la table entière : une passe par lettre, quelques microsecondes pour un
/// bloc.
///
/// **Caractère NUL.** `GLOB` lit une chaîne C : il s'arrête au premier U+0000 et ne voit pas la
/// suite du texte. Un texte qui en porte un passe donc toujours par la table entière (`instr` sur
/// les octets, qui lit tout), sans quoi l'index recevrait un autre texte que celui d'
/// [`index_fold`] et le `delete` d'un déclencheur retirerait d'autres mots que ceux indexés
/// (essais `the_sql_expression_folds_like_index_fold` et, par l'API,
/// `a_text_with_a_nul_is_indexed_like_any_other` dans `search.rs`). `replace`, lui, lit le texte
/// entier.
///
/// **Coût à la préparation.** Une requête qui écrit dans `search_text` ou `row_titles`, ou qui
/// touche au titre d'une page (les déclencheurs de `pages` y écrivent), compile cette expression
/// avec ses déclencheurs : de 0,1 à 0,3 ms à chaque préparation. Ces requêtes passent donc par
/// `prepare_cached` (essai `writes_that_index_are_prepared_once` dans `search.rs`).
macro_rules! fold_sql {
    ($x:literal) => {
        with_letters!(fold_sql_with!($x))
    };
}

/// Lettre latine, dont les accents s'effacent ([`fold`]) comme dans l'index (`remove_diacritics`,
/// qui ne touche qu'à l'écriture latine). Mêmes plages que `isLatinLetter` (`src/lib/fold.ts`).
pub fn is_latin_letter(c: char) -> bool {
    matches!(
        c as u32,
        0x41..=0x5A
            | 0x61..=0x7A
            | 0xC0..=0xD6
            | 0xD8..=0xF6
            | 0xF8..=0x24F
            | 0x1E00..=0x1EFF
            | 0x2C60..=0x2C7F
            | 0xA720..=0xA7FF
            | 0xAB30..=0xAB6F
            | 0xFB00..=0xFB06
            | 0xFF21..=0xFF3A
            | 0xFF41..=0xFF5A
    )
}

/// Séparateur : espace (insécables comprises), apostrophe, trait d'union ou tiret, guillemet. Une
/// suite de séparateurs vaut une espace ([`fold`]). Aucun n'est une lettre ni un chiffre : l'index
/// plein texte coupe les mots aux mêmes endroits. Même liste que `SEPARATORS` (`src/lib/fold.ts`).
pub fn is_separator(c: char) -> bool {
    matches!(
        c as u32,
        // Espaces.
        0x09..=0x0D | 0x20 | 0x85 | 0xA0 | 0x1680 | 0x2000..=0x200A | 0x2028 | 0x2029 | 0x202F | 0x205F | 0x3000
            // Apostrophes : ' ` ´ ‘ ’ ‚ ‛ ′ ＇
            | 0x27 | 0x60 | 0xB4 | 0x2018..=0x201B | 0x2032 | 0xFF07
            // Guillemets : " « » “ ” „ ‟ ″ ‹ › ＂
            | 0x22 | 0xAB | 0xBB | 0x201C..=0x201F | 0x2033 | 0x2039 | 0x203A | 0xFF02
            // Traits d'union et tirets : - ‐ ‑ ‒ – — ― − ﹘ ﹣ －
            | 0x2D | 0x2010..=0x2015 | 0x2212 | 0xFE58 | 0xFE63 | 0xFF0D
    )
}

/// Repli en cours d'écriture : le texte replié, et si son dernier caractère est une espace (les
/// suites de séparateurs n'en font qu'une).
struct Folded {
    text: String,
    spaced: bool,
}

impl Folded {
    fn space(&mut self) {
        if !self.spaced {
            self.text.push(' ');
        }
        self.spaced = true;
    }

    /// Un octet ASCII : ni accent, ni lettre de la table.
    fn ascii(&mut self, byte: u8) {
        if is_separator(byte as char) {
            self.space();
        } else {
            self.text.push(byte.to_ascii_lowercase() as char);
            self.spaced = false;
        }
    }

    /// Un morceau qui sort de l'ASCII : accents des lettres latines effacés, les autres signes
    /// gardés ; puis recomposé comme l'index compare (« ελληνικα » n'est pas dans « ελληνικά »,
    /// dont le α porte son accent), mis en minuscules et passé par la table.
    fn wide(&mut self, piece: &str) {
        let mut latin = false;
        let bare = piece.nfd().filter(|&c| {
            if is_combining_mark(c) {
                return !latin;
            }
            latin = is_latin_letter(c);
            true
        });
        for c in bare.nfc().flat_map(char::to_lowercase) {
            match letter(c) {
                Some(plain) => {
                    self.text.push_str(plain);
                    self.spaced = false;
                }
                None if is_separator(c) => self.space(),
                None => {
                    self.text.push(c);
                    self.spaced = false;
                }
            }
        }
    }
}

/// Repli d'un texte : voir le module. Deux textes se trouvent quand leurs replis se trouvent.
///
/// Chemin chaud (le filtre d'une base replie chaque cellule de ses 20 000 lignes) : le texte est
/// lu par morceaux, sans copie intermédiaire. Une suite en ASCII s'écrit octet par octet ; seul ce
/// qui en sort passe par la décomposition, avec le caractère ASCII qui le précède (un signe
/// combinant peut s'y attacher). Couper devant un caractère ASCII ne change rien au résultat : il
/// ne se compose jamais avec ce qui le précède (essai `pieces_fold_like_the_whole_text`).
pub fn fold(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut folded = Folded {
        text: String::with_capacity(bytes.len()),
        spaced: false,
    };
    let mut at = 0;
    while at < bytes.len() {
        let wide = bytes[at..]
            .iter()
            .position(|b| !b.is_ascii())
            .map_or(bytes.len(), |n| at + n);
        // Le dernier caractère ASCII d'avant part avec le morceau qui suit.
        let plain = if wide < bytes.len() && wide > at {
            wide - 1
        } else {
            wide
        };
        bytes[at..plain].iter().for_each(|&byte| folded.ascii(byte));
        if wide == bytes.len() {
            break;
        }
        let end = bytes[wide..]
            .iter()
            .position(u8::is_ascii)
            .map_or(bytes.len(), |n| wide + n);
        folded.wide(&text[plain..end]);
        at = end;
    }
    folded.text
}

/// Le texte n'est-il fait que de séparateurs (« - », « ' », une espace) ? Son repli est alors une
/// espace seule, que porte tout texte de deux mots : une telle valeur ne se replie pas, elle se
/// compare telle qu'elle est tapée (filtres des bases, recherche dans la page).
///
/// Jugé sur le repli, comme `isOnlySeparators` (`src/lib/fold.ts`) : quelques signes ne
/// deviennent des séparateurs qu'une fois décomposés (U+1FFD, l'accent aigu grec).
pub fn is_only_separators(text: &str) -> bool {
    // Une lettre ou un chiffre ASCII en tête (presque toute valeur de filtre) : réponse immédiate,
    // sur le chemin de chaque ligne d'une base.
    !text.as_bytes().first().is_some_and(u8::is_ascii_alphanumeric) && fold(text) == " "
}

/// Texte passé par la seule table des lettres, tel que l'index plein texte le reçoit
/// ([`fold_sql!`]) : à appliquer à une saisie avant de la chercher dans l'index, qui fait le
/// reste (casse, accents, coupe des mots).
pub fn index_fold(text: &str) -> Cow<'_, str> {
    if !has_letter(text) {
        return Cow::Borrowed(text);
    }
    let mut folded = String::with_capacity(text.len());
    for c in text.chars() {
        match letter(c) {
            Some(plain) => folded.push_str(plain),
            None => folded.push(c),
        }
    }
    Cow::Owned(folded)
}

/// Le texte porte-t-il une lettre de la table ?
pub fn has_letter(text: &str) -> bool {
    !text.is_ascii() && text.chars().any(|c| letter(c).is_some())
}

/// Fonctions SQL de la migration qui replie l'index existant (`search::MIGRATION_FOLD`) :
/// `inkoi_has_fold_letter(texte)` ([`has_letter`]), pour ne reprendre que les textes que la table
/// change, et `inkoi_index_fold(texte)` ([`index_fold`]), leur texte à indexer. Les déclencheurs
/// ne s'en servent pas : ils portent la même table en SQL pur ([`fold_sql!`]).
pub(crate) fn register(conn: &rusqlite::Connection) -> rusqlite::Result<()> {
    use rusqlite::functions::FunctionFlags;
    let flags = FunctionFlags::SQLITE_UTF8 | FunctionFlags::SQLITE_DETERMINISTIC;
    conn.create_scalar_function("inkoi_has_fold_letter", 1, flags, |ctx| {
        Ok(ctx.get_raw(0).as_str().map(has_letter).unwrap_or(false))
    })?;
    conn.create_scalar_function("inkoi_index_fold", 1, flags, |ctx| {
        // Appelée pour les seuls textes que `inkoi_has_fold_letter` retient, donc lisibles ;
        // toute autre valeur (NULL, nombre) est rendue telle quelle, sans erreur.
        use rusqlite::types::{Value, ValueRef};
        Ok(match ctx.get_raw(0) {
            ValueRef::Text(bytes) => match std::str::from_utf8(bytes) {
                Ok(text) => Value::Text(index_fold(text).into_owned()),
                Err(_) => Value::Text(String::from_utf8_lossy(bytes).into_owned()),
            },
            ValueRef::Null => Value::Null,
            ValueRef::Integer(n) => Value::Integer(n),
            ValueRef::Real(x) => Value::Real(x),
            ValueRef::Blob(bytes) => Value::Blob(bytes.to_vec()),
        })
    })
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use serde_json::Value;

    use super::*;

    /// Suite partagée avec l'interface (`src/lib/fold.test.ts`).
    pub(crate) fn suite() -> Value {
        serde_json::from_str(include_str!("../tests/fixtures/fold_cases.json")).unwrap()
    }

    fn text<'a>(case: &'a Value, key: &str) -> &'a str {
        case[key].as_str().unwrap()
    }

    /// Le repli écrit sans découpage, d'un seul tenant : la référence de [`fold`], qui lit le
    /// texte par morceaux.
    fn fold_whole(text: &str) -> String {
        let mut bare = String::new();
        let mut latin = false;
        for c in text.nfd() {
            if is_combining_mark(c) {
                if !latin {
                    bare.push(c);
                }
                continue;
            }
            latin = is_latin_letter(c);
            bare.push(c);
        }
        let mut folded = String::new();
        for c in bare.nfc().collect::<String>().to_lowercase().chars() {
            match letter(c) {
                Some(plain) => folded.push_str(plain),
                None if is_separator(c) => {
                    if !folded.ends_with(' ') {
                        folded.push(' ');
                    }
                }
                None => folded.push(c),
            }
        }
        folded
    }

    /// Lire le texte par morceaux (ASCII d'un côté, le reste de l'autre) donne le repli du texte
    /// entier : textes tirés au hasard (graine fixe) d'un alphabet qui mêle tout ce que la règle
    /// traite, signes combinants en tête, entre deux lettres ASCII ou après une espace compris.
    #[test]
    fn pieces_fold_like_the_whole_text() {
        let alphabet: Vec<char> =
            "aZeE éÉœŒßẞ-’'« »ǆﬁＡ１ΣςσάΑ़िकَ\u{301}\u{308}\u{327}\u{1100}\u{1161}\u{11A8}한🎉İ\"\t._đĐłø"
                .chars()
                .collect();
        let mut seed: u64 = 520;
        let mut random = move |below: usize| {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            ((seed >> 33) as usize) % below
        };
        for _ in 0..20_000 {
            let length = 1 + random(14);
            let sample: String = (0..length).map(|_| alphabet[random(alphabet.len())]).collect();
            assert_eq!(fold(&sample), fold_whole(&sample), "{sample:?}");
        }
        for sample in [
            "",
            "a",
            "é",
            "e\u{301}",
            "\u{301}a",
            "a\u{301}\u{301} b",
            "Œ",
            "- -",
            "ΟΔΟΣ",
        ] {
            assert_eq!(fold(sample), fold_whole(sample), "{sample:?}");
        }
    }

    /// La table est celle de la suite partagée, donc celle de l'interface. C'est aussi celle des
    /// déclencheurs posés par `search::MIGRATION_FOLD` : la changer (ici et dans la suite) demande
    /// une nouvelle migration, qui refait les déclencheurs et reprend l'index des textes qui
    /// portent la lettre ajoutée ou retirée. Sans elle, une base existante garde l'ancienne table.
    #[test]
    fn the_table_is_the_one_of_the_migration() {
        let suite = suite();
        let shared: BTreeMap<&str, &str> = suite["letters"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| (text(entry, "from"), text(entry, "to")))
            .collect();
        let own: BTreeMap<String, &str> = LETTERS.iter().map(|(from, to)| (from.to_string(), *to)).collect();
        let own: BTreeMap<&str, &str> = own.iter().map(|(from, to)| (from.as_str(), *to)).collect();
        assert_eq!(own, shared);
        assert_eq!(LETTERS.len(), shared.len(), "une lettre en double dans la table");
        assert_eq!(LETTERS.len(), 115);
    }

    /// Ce que l'index plein texte exige de la table : une lettre devient des lettres (l'index
    /// compte les mêmes mots que le texte d'origine, et l'extrait surligne le bon), et aucun repli
    /// ne porte une lettre de la table (les `replace` du SQL, un par un, donnent le même résultat).
    #[test]
    fn letters_fold_to_letters_only() {
        for (from, to) in LETTERS {
            assert!(from.is_alphanumeric(), "{from}");
            assert!(!to.is_empty() && to.chars().all(char::is_alphanumeric), "{from} → {to}");
            assert!(to.chars().all(|c| letter(c).is_none()), "{from} → {to}");
            assert!(!is_separator(*from), "{from}");
            // Une lettre accentuée par un signe combinant perd son signe : la table la voit nue.
            assert!(is_latin_letter(*from) || *from == 'ς' || from.is_numeric(), "{from}");
        }
    }

    #[test]
    fn separators_are_the_shared_ones_and_never_letters() {
        let suite = suite();
        let shared: Vec<char> = suite["separators"]
            .as_array()
            .unwrap()
            .iter()
            .map(|code| char::from_u32(u32::from_str_radix(code.as_str().unwrap(), 16).unwrap()).unwrap())
            .collect();
        let own: Vec<char> = (0..=0x10FFFF)
            .filter_map(char::from_u32)
            .filter(|c| is_separator(*c))
            .collect();
        assert_eq!(own, shared);
        for c in own {
            assert!(!c.is_alphanumeric() && !is_combining_mark(c), "U+{:04X}", c as u32);
            assert_eq!(fold(&format!("a{c}b")), "a b", "U+{:04X}", c as u32);
        }
    }

    #[test]
    fn shared_folds() {
        let suite = suite();
        let cases = suite["folds"].as_array().unwrap();
        assert!(cases.len() >= 29);
        for case in cases {
            assert_eq!(fold(text(case, "text")), text(case, "folded"), "{}", case["name"]);
            // Replier un repli ne change plus rien.
            assert_eq!(fold(text(case, "folded")), text(case, "folded"), "{}", case["name"]);
        }
        for entry in suite["letters"].as_array().unwrap() {
            assert_eq!(fold(text(entry, "from")), text(entry, "to"), "{}", entry["from"]);
            assert_eq!(index_fold(text(entry, "from")), text(entry, "to"), "{}", entry["from"]);
        }
    }

    /// La règle : la saisie trouve le texte quand son repli est dans celui du texte.
    #[test]
    fn shared_finds_by_the_rule() {
        let suite = suite();
        let cases = suite["finds"].as_array().unwrap();
        assert!(cases.len() >= 42);
        for case in cases {
            let found = fold(text(case, "text")).contains(&fold(text(case, "query")));
            assert_eq!(found, case["found"].as_bool().unwrap(), "{}", case["name"]);
        }
    }

    #[test]
    fn ascii_takes_the_short_path_with_the_same_result() {
        // Le même texte, avec une lettre accentuée au bout pour quitter le chemin court.
        for sample in ["Porte-Monnaie  D'ÉTÉ", "a\tb\r\nc \"d\" `e`", "ABC--def", ""] {
            let ascii: String = sample.chars().filter(char::is_ascii).collect();
            let long = fold(&format!("{ascii}é"));
            assert_eq!(format!("{}e", fold(&ascii)), long, "{sample}");
        }
    }

    #[test]
    fn only_separators_is_judged_on_the_fold() {
        for sample in ["-", "'", " ", " — ", "«»", "\u{A0}", "\u{1FFD}", "- \u{2019}"] {
            assert!(is_only_separators(sample), "{sample:?}");
        }
        for sample in ["", "a", "-a", "a-", ".", "…", "\u{301}", "!"] {
            assert!(!is_only_separators(sample), "{sample:?}");
        }
    }

    #[test]
    fn index_fold_touches_letters_of_the_table_only() {
        assert!(matches!(index_fold("Été à Łódź"), Cow::Owned(_)));
        assert_eq!(index_fold("Été à Łódź — « Cœur »"), "Été à lódź — « Coeur »");
        // Rien à changer : le texte tel quel, sans copie.
        assert!(matches!(index_fold("Été d’août — « déjà »"), Cow::Borrowed(_)));
        assert!(!has_letter("Été d’août"));
        assert!(has_letter("ﬁn"));
    }

    /// L'expression SQL des déclencheurs donne, pour tout texte, ce que donne [`index_fold`] :
    /// la saisie repliée par l'un trouve le texte indexé par l'autre.
    #[test]
    fn the_sql_expression_folds_like_index_fold() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let sql = concat!("SELECT ", fold_sql!("?1"));
        let mut stmt = conn.prepare(sql).unwrap();
        let mut check = |sample: &str| {
            let folded: String = stmt.query_row([sample], |r| r.get(0)).unwrap();
            assert_eq!(folded, index_fold(sample), "{sample:?}");
        };
        // Chaque lettre de la table : seule (les lettres de Latin-1 ne quittent pas le chemin
        // court du SQL), dans un mot, et près d'un texte qui sort de Latin-1.
        for (from, _) in LETTERS {
            check(&from.to_string());
            check(&format!("x{from}y"));
            check(&format!("é{from} — « {from} » 日本{from}"));
        }
        let suite = suite();
        for case in suite["folds"].as_array().unwrap() {
            check(text(case, "text"));
        }
        for case in suite["finds"].as_array().unwrap() {
            check(text(case, "text"));
            check(text(case, "query"));
        }
        // Bornes des plages du chemin court : U+00FF et U+0100, U+1FFF à U+2070.
        for sample in [
            "ÿß",
            "Āß",
            "\u{1FFF}ßœ",
            "\u{2000}ßœ",
            "\u{206F}ß",
            "\u{2070}ßœ",
            "…ß’",
            "",
            "ascii",
        ] {
            check(sample);
        }
        // Caractère NUL en tête, au milieu, à la fin : `GLOB` s'arrête à lui, le reste du texte
        // doit passer par la table quand même. Avec une lettre de Latin-1, une d'ailleurs, ou
        // aucune.
        for sample in [
            "\0",
            "\0Œuvre de Łódź",
            "Note\0 Œuvre de Łódź",
            "Œuvre de Łódź\0",
            "\0\0ﬁn\0Ǆ\0",
            "Straße\0Æther",
            "ascii\0ascii",
            "é\0œ",
            "…\0’Ĳ",
        ] {
            check(sample);
        }
        for (from, _) in LETTERS {
            check(&format!("\0{from}"));
            check(&format!("a\0{from}\0"));
        }
    }

    /// L'index plein texte garde chaque lettre latine comme [`fold`] la replie : ce que trouve
    /// un filtre ou « [[ » (par `fold`), la recherche globale le trouve aussi (par l'index).
    /// Pour chaque point de code des plages d'[`is_latin_letter`], le mot gardé par `unicode61
    /// remove_diacritics 2`, après l'expression des déclencheurs, est comparé à `fold`.
    ///
    /// Deux natures d'écart sont admises, et elles seules. Elles sont décrites, pas listées :
    /// l'essai ne dépend pas de la version d'Unicode de Rust (le projet suit `stable`), qui
    /// décide du nombre de lettres concernées : 37 avec Rust 1.97, 41 avec Rust 1.100 (Unicode 18).
    ///
    /// 1. Un signe qui n'est ni lettre ni chiffre (U+A720, U+A721, U+A789, U+A78A) : l'index
    ///    n'en fait pas un mot, `fold` le garde tel quel. Rien à chercher.
    /// 2. Une majuscule des blocs latins récents ([`RECENT`] : étendu D depuis U+A796, étendu E)
    ///    que les tables de `unicode61` ne connaissent pas : l'index garde la lettre telle qu'elle
    ///    est écrite, `fold` rend sa minuscule. Dans la recherche globale, elle ne se trouve que
    ///    dans la casse où elle est écrite. Un Rust plus récent en connaît davantage, un plus
    ///    ancien moins : dans les deux cas, même nature.
    ///
    /// Tout autre écart fait échouer : une autre nature (un signe gardé par l'index, que `fold`
    /// retire), ou un bloc plus ancien (Latin-1, étendus A, B et C, additionnel), où une lettre
    /// retirée de la table en rouvre un (« ǿ », « Ǯ »).
    #[test]
    fn the_index_keeps_latin_letters_as_fold_does() {
        /// Blocs latins récents, où `unicode61` peut ignorer une casse : étendu D à partir de
        /// U+A796 (ses lettres d'avant sont connues de l'index), et étendu E.
        const RECENT: [std::ops::RangeInclusive<u32>; 2] = [0xA796..=0xA7FF, 0xAB30..=0xAB6F];
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE VIRTUAL TABLE t USING fts5(text, tokenize = 'unicode61 remove_diacritics 2');
             CREATE VIRTUAL TABLE w USING fts5vocab(t, instance);",
        )
        .unwrap();
        let latin: Vec<char> = (0..=0x10FFFF)
            .filter_map(char::from_u32)
            .filter(|c| is_latin_letter(*c))
            .collect();
        assert!(latin.len() > 1000);
        {
            let mut insert = conn
                .prepare(concat!(
                    "INSERT INTO t (rowid, text) VALUES (?1, ",
                    fold_sql!("?2"),
                    ")"
                ))
                .unwrap();
            for c in &latin {
                insert.execute(rusqlite::params![*c as u32, c.to_string()]).unwrap();
            }
        }
        let mut kept: BTreeMap<u32, String> = BTreeMap::new();
        let mut words = conn.prepare("SELECT doc, term FROM w ORDER BY doc, offset").unwrap();
        let rows = words
            .query_map([], |r| Ok((r.get::<_, u32>(0)?, r.get::<_, String>(1)?)))
            .unwrap();
        for row in rows {
            let (doc, term) = row.unwrap();
            kept.entry(doc).or_default().push_str(&term);
        }
        let mut recent = 0;
        for c in latin {
            let code = c as u32;
            let (word, folded) = (kept.get(&code).map_or("", String::as_str), fold(&c.to_string()));
            if word == folded {
                continue;
            }
            let written = c.to_string();
            let gap = format!("U+{code:04X} {c} : index {word:?}, fold {folded:?}");
            if !c.is_alphanumeric() {
                // Première nature : pas un mot pour l'index, gardé tel quel par `fold`.
                assert_eq!((word, folded.as_str()), ("", written.as_str()), "{gap}");
                continue;
            }
            // Seconde nature : la lettre telle qu'elle est écrite d'un côté, sa minuscule de
            // l'autre, dans un bloc récent seulement.
            assert!(RECENT.iter().any(|block| block.contains(&code)), "{gap}");
            assert_eq!(word, written, "{gap}");
            assert_eq!(folded, c.to_lowercase().to_string(), "{gap}");
            assert_ne!(folded, written, "{gap}");
            recent += 1;
        }
        // Garde-fou : la seconde nature reste l'affaire de quelques dizaines de lettres rares.
        assert!(recent < 100, "{recent} majuscules que l'index ne met pas en minuscules");
    }

    #[test]
    fn the_migration_functions_tell_and_fold_what_the_table_changes() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        register(&conn).unwrap();
        let has = |sample: Option<&str>| -> bool {
            conn.query_row("SELECT inkoi_has_fold_letter(?1)", [sample], |r| r.get(0))
                .unwrap()
        };
        assert!(has(Some("Un Cœur")));
        assert!(has(Some("Straße")));
        assert!(!has(Some("Été d’août")));
        assert!(!has(Some("")));
        assert!(!has(None));
        // Le texte à indexer : celui de l'expression des déclencheurs, pour ce que la migration
        // reprend (`the_sql_expression_folds_like_index_fold` tient l'égalité lettre par lettre).
        let folded = |sample: &str| -> (String, String) {
            conn.query_row(
                concat!("SELECT inkoi_index_fold(?1), ", fold_sql!("?1")),
                [sample],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap()
        };
        for sample in [
            "Un Cœur",
            "STRAßE de Łódź",
            "Đorđe ǅ ﬁn １２ Ａ",
            "Été d’août",
            "",
            "ΟΔΟΣ ς",
        ] {
            let (by_function, by_sql) = folded(sample);
            assert_eq!(by_function, by_sql, "{sample}");
            assert_eq!(by_function, index_fold(sample), "{sample}");
        }
        let null: Option<String> = conn
            .query_row("SELECT inkoi_index_fold(NULL)", [], |r| r.get(0))
            .unwrap();
        assert_eq!(null, None);
    }
}
