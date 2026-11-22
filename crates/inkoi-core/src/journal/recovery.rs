//! Clé de secours du journal (#111) : 256 bits aléatoires écrits en 24 mots selon BIP39 (11 bits
//! par mot, 8 bits de contrôle tirés de SHA-256). Listes de mots du dépôt `bitcoin/bips`
//! (`bip-0039/english.txt` et `french.txt`) : la clé s'affiche dans la langue de l'interface
//! (français, anglais sinon : il n'existe pas de liste serbe) et se relit dans l'une ou l'autre,
//! sans tenir compte des accents ni de la casse.

use std::collections::HashMap;
use std::sync::OnceLock;

use sha2::{Digest, Sha256};
use unicode_normalization::UnicodeNormalization;
use zeroize::Zeroizing;

use super::crypto::Key;
use crate::error::{CoreError, Result};

const ENGLISH: &str = include_str!("bip39-english.txt");
const FRENCH: &str = include_str!("bip39-french.txt");

/// Nombre de mots d'une clé de secours.
pub const WORDS: usize = 24;

/// Liste de mots d'une langue d'interface (code ISO : `fr`, `en`, `sr`…).
fn list(language: &str) -> Vec<&'static str> {
    let text = if language.starts_with("fr") { FRENCH } else { ENGLISH };
    text.lines().map(str::trim).filter(|w| !w.is_empty()).collect()
}

/// Mot sans accents ni majuscules : « Élève » et « eleve » sont le même mot.
fn fold(word: &str) -> String {
    word.nfd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .flat_map(char::to_lowercase)
        .collect()
}

/// Index de chaque mot (replié) des deux listes.
fn indexes() -> &'static [HashMap<String, u16>; 2] {
    static INDEXES: OnceLock<[HashMap<String, u16>; 2]> = OnceLock::new();
    INDEXES.get_or_init(|| {
        let index = |lang: &str| {
            list(lang)
                .into_iter()
                .enumerate()
                .map(|(i, w)| (fold(w), i as u16))
                .collect::<HashMap<_, _>>()
        };
        [index("en"), index("fr")]
    })
}

/// Les 24 mots d'une clé de secours, séparés par des espaces.
pub fn encode(entropy: &[u8; 32], language: &str) -> Zeroizing<String> {
    let words = list(language);
    // 256 bits de clé + 8 bits de contrôle = 264 bits, soit 24 mots de 11 bits.
    let mut bits = Zeroizing::new(Vec::with_capacity(33));
    bits.extend_from_slice(entropy);
    bits.push(Sha256::digest(entropy)[0]);
    let mut out = Zeroizing::new(String::new());
    for i in 0..WORDS {
        let mut index = 0usize;
        for bit in i * 11..i * 11 + 11 {
            index = (index << 1) | usize::from((bits[bit / 8] >> (7 - bit % 8)) & 1);
        }
        if i > 0 {
            out.push(' ');
        }
        out.push_str(words[index]);
    }
    out
}

/// Relit une clé de secours saisie (espaces, tirets ou retours à la ligne entre les mots).
/// Mots inconnus, nombre de mots ou contrôle faux : `JournalWrongRecovery`.
pub fn decode(text: &str) -> Result<Key> {
    let words: Vec<String> = text
        .split(|c: char| c.is_whitespace() || c == '-' || c == ',')
        .filter(|w| !w.is_empty())
        .map(fold)
        .collect();
    if words.len() != WORDS {
        return Err(CoreError::JournalWrongRecovery);
    }
    // Une seule liste pour toute la clé : celle où tous les mots se trouvent.
    let index = indexes()
        .iter()
        .find(|index| words.iter().all(|w| index.contains_key(w)))
        .ok_or(CoreError::JournalWrongRecovery)?;
    let mut bits = Zeroizing::new([0u8; 33]);
    for (i, word) in words.iter().enumerate() {
        let value = index[word];
        for b in 0..11 {
            if (value >> (10 - b)) & 1 == 1 {
                let bit = i * 11 + b;
                bits[bit / 8] |= 1 << (7 - bit % 8);
            }
        }
    }
    let mut entropy = Zeroizing::new([0u8; 32]);
    entropy.copy_from_slice(&bits[..32]);
    if Sha256::digest(*entropy)[0] != bits[32] {
        return Err(CoreError::JournalWrongRecovery);
    }
    Ok(entropy)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_have_2048_distinct_words_even_without_accents() {
        for lang in ["en", "fr"] {
            let words = list(lang);
            assert_eq!(words.len(), 2048, "{lang}");
            let folded: std::collections::HashSet<_> = words.iter().map(|w| fold(w)).collect();
            assert_eq!(folded.len(), 2048, "{lang}");
        }
    }

    #[test]
    fn official_test_vector() {
        // Vecteur de BIP39 (entropie 0x00…00) : « abandon » ×23 puis « art ».
        let words = encode(&[0u8; 32], "en");
        assert_eq!(&*words, &format!("{}art", "abandon ".repeat(23)));
        assert_eq!(*decode(&words).unwrap(), [0u8; 32]);
    }

    #[test]
    fn a_key_round_trips_in_each_language_whatever_the_case_and_accents() {
        let entropy: [u8; 32] = core::array::from_fn(|i| (i as u8).wrapping_mul(37).wrapping_add(11));
        for lang in ["fr", "en", "sr"] {
            let words = encode(&entropy, lang);
            assert_eq!(words.split(' ').count(), WORDS);
            assert_eq!(*decode(&words).unwrap(), entropy, "{lang}");
            let shouted = fold(&words).to_uppercase().replace(' ', "\n");
            assert_eq!(*decode(&shouted).unwrap(), entropy, "{lang}");
        }
        assert_eq!(encode(&entropy, "sr"), encode(&entropy, "en"));
    }

    #[test]
    fn a_wrong_word_or_count_is_refused() {
        let entropy = [7u8; 32];
        let words = encode(&entropy, "en");
        let mut list: Vec<&str> = words.split(' ').collect();
        assert!(decode(&list[..23].join(" ")).is_err());
        list[3] = if list[3] == "zoo" { "zebra" } else { "zoo" };
        assert!(matches!(decode(&list.join(" ")), Err(CoreError::JournalWrongRecovery)));
        assert!(decode("bonjour").is_err());
    }
}
