//! Clés d'empilement des objets d'un tableau blanc (ADR 0023 §3) : un texte comparé comme tel,
//! entre deux desquels on peut toujours en glisser un autre. C'est l'indexation fractionnaire
//! habituelle, en base 62 (`0-9A-Za-z`, l'ordre ASCII) : une partie entière dont la première
//! lettre dit la longueur (`a0`, `a1`… `az`, `b00`…), puis une fraction facultative qui ne finit
//! jamais par `0`. Vingt mille objets posés l'un après l'autre gardent des clés de quatre
//! caractères.
//!
//! Le cœur calcule ces clés (ADR 0006) ; deux appareils peuvent calculer la même : l'identifiant
//! de l'objet départage alors.

const DIGITS: &[u8; 62] = b"0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const ZERO: u8 = DIGITS[0];
const LAST: u8 = DIGITS[61];

fn index(digit: u8) -> Option<usize> {
    DIGITS.iter().position(|d| *d == digit)
}

/// Longueur de la partie entière d'après sa première lettre.
fn integer_length(head: u8) -> Option<usize> {
    match head {
        b'a'..=b'z' => Some(usize::from(head - b'a') + 2),
        b'A'..=b'Z' => Some(usize::from(b'Z' - head) + 2),
        _ => None,
    }
}

/// La clé a-t-elle la forme attendue ? Une clé reçue qui ne l'a pas est gardée telle quelle,
/// mais ne sert pas à en calculer d'autres.
pub fn is_valid(key: &str) -> bool {
    let bytes = key.as_bytes();
    let Some(length) = bytes.first().and_then(|head| integer_length(*head)) else {
        return false;
    };
    if bytes.len() < length || !bytes.iter().all(|b| index(*b).is_some()) {
        return false;
    }
    // La plus petite partie entière ne se donne pas : rien ne passerait dessous.
    if bytes[0] == b'A' && bytes[1..length].iter().all(|b| *b == ZERO) && bytes.len() == length {
        return false;
    }
    bytes.len() == length || bytes[bytes.len() - 1] != ZERO
}

/// Fraction strictement entre `a` et `b` (`None` : pas de borne haute). `a < b`, et aucune des
/// deux ne finit par `0`.
fn midpoint(a: &[u8], b: Option<&[u8]>) -> Vec<u8> {
    if let Some(b) = b {
        let mut n = 0;
        while n < b.len() && a.get(n).copied().unwrap_or(ZERO) == b[n] {
            n += 1;
        }
        if n > 0 {
            let mut out = b[..n].to_vec();
            out.extend(midpoint(a.get(n..).unwrap_or(&[]), Some(&b[n..])));
            return out;
        }
    }
    let digit_a = a.first().and_then(|d| index(*d)).unwrap_or(0);
    let digit_b = match b {
        Some(b) => b.first().and_then(|d| index(*d)).unwrap_or(0),
        None => DIGITS.len(),
    };
    if digit_b - digit_a > 1 {
        return vec![DIGITS[(digit_a + digit_b).div_ceil(2)]];
    }
    match b {
        Some(b) if b.len() > 1 => b[..1].to_vec(),
        _ => {
            let mut out = vec![DIGITS[digit_a]];
            out.extend(midpoint(a.get(1..).unwrap_or(&[]), None));
            out
        }
    }
}

fn increment(integer: &[u8]) -> Option<Vec<u8>> {
    let head = integer[0];
    let mut digits = integer[1..].to_vec();
    let mut carry = true;
    for digit in digits.iter_mut().rev() {
        let next = index(*digit)? + 1;
        if next == DIGITS.len() {
            *digit = ZERO;
        } else {
            *digit = DIGITS[next];
            carry = false;
            break;
        }
    }
    if !carry {
        let mut out = vec![head];
        out.extend(digits);
        return Some(out);
    }
    match head {
        b'Z' => Some(vec![b'a', ZERO]),
        b'z' => None,
        _ => {
            let next = head + 1;
            if next > b'a' {
                digits.push(ZERO);
            } else {
                digits.pop();
            }
            let mut out = vec![next];
            out.extend(digits);
            Some(out)
        }
    }
}

fn decrement(integer: &[u8]) -> Option<Vec<u8>> {
    let head = integer[0];
    let mut digits = integer[1..].to_vec();
    let mut borrow = true;
    for digit in digits.iter_mut().rev() {
        let current = index(*digit)?;
        if current == 0 {
            *digit = LAST;
        } else {
            *digit = DIGITS[current - 1];
            borrow = false;
            break;
        }
    }
    if !borrow {
        let mut out = vec![head];
        out.extend(digits);
        return Some(out);
    }
    match head {
        b'a' => Some(vec![b'Z', LAST]),
        b'A' => None,
        _ => {
            let previous = head - 1;
            if previous < b'Z' {
                digits.push(LAST);
            } else {
                digits.pop();
            }
            let mut out = vec![previous];
            out.extend(digits);
            Some(out)
        }
    }
}

fn split(key: &str) -> (&[u8], &[u8]) {
    let bytes = key.as_bytes();
    let length = integer_length(bytes[0]).unwrap_or(bytes.len()).min(bytes.len());
    bytes.split_at(length)
}

fn text(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_default()
}

/// Clé strictement entre `below` et `above` (`None` : pas de borne). Une borne qui n'a pas la
/// forme d'une clé est ignorée ; deux bornes égales ou dans le désordre ne gardent que celle du
/// bas : la clé rendue est au-dessus d'elle.
pub fn between(below: Option<&str>, above: Option<&str>) -> String {
    let below = below.filter(|k| is_valid(k));
    let above = above.filter(|k| is_valid(k));
    let above = match (below, above) {
        (Some(a), Some(b)) if a >= b => None,
        _ => above,
    };
    match (below, above) {
        (None, None) => text(vec![b'a', ZERO]),
        (None, Some(b)) => {
            let (integer, fraction) = split(b);
            if integer[0] == b'A' && integer[1..].iter().all(|d| *d == ZERO) {
                let mut out = integer.to_vec();
                out.extend(midpoint(&[], Some(fraction)));
                return text(out);
            }
            if !fraction.is_empty() {
                return text(integer.to_vec());
            }
            // La plus petite partie entière existe toujours sous une clé valide.
            text(decrement(integer).unwrap_or_else(|| integer.to_vec()))
        }
        (Some(a), None) => {
            let (integer, fraction) = split(a);
            match increment(integer) {
                Some(next) => text(next),
                None => {
                    let mut out = integer.to_vec();
                    out.extend(midpoint(fraction, None));
                    text(out)
                }
            }
        }
        (Some(a), Some(b)) => {
            let (integer_a, fraction_a) = split(a);
            let (integer_b, fraction_b) = split(b);
            if integer_a == integer_b {
                let mut out = integer_a.to_vec();
                out.extend(midpoint(fraction_a, Some(fraction_b)));
                return text(out);
            }
            match increment(integer_a) {
                Some(next) if next.as_slice() < b.as_bytes() => text(next),
                _ => {
                    let mut out = integer_a.to_vec();
                    out.extend(midpoint(fraction_a, None));
                    text(out)
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_keys_are_those_of_the_adr() {
        let mut key = between(None, None);
        assert_eq!(key, "a0");
        for expected in ["a1", "a2", "a3"] {
            key = between(Some(&key), None);
            assert_eq!(key, expected);
        }
    }

    #[test]
    fn twenty_thousand_keys_in_a_row_stay_short_and_ordered() {
        let mut previous = between(None, None);
        for _ in 0..20_000 {
            let next = between(Some(&previous), None);
            assert!(next > previous, "{next} après {previous}");
            assert!(is_valid(&next));
            previous = next;
        }
        assert!(previous.len() <= 4, "{previous}");
        // Et vers le fond.
        let mut previous = between(None, None);
        for _ in 0..20_000 {
            let next = between(None, Some(&previous));
            assert!(next < previous, "{next} avant {previous}");
            assert!(is_valid(&next));
            previous = next;
        }
        assert!(previous.len() <= 4, "{previous}");
    }

    #[test]
    fn a_key_fits_between_any_two_keys() {
        let (mut low, mut high) = ("a0".to_owned(), "a1".to_owned());
        for round in 0..200 {
            let middle = between(Some(&low), Some(&high));
            assert!(low < middle && middle < high, "{low} < {middle} < {high}");
            assert!(is_valid(&middle));
            if round % 2 == 0 {
                low = middle;
            } else {
                high = middle;
            }
        }
        // Entre deux parties entières de longueurs différentes.
        for (a, b) in [("Zz", "a0"), ("az", "b00"), ("a0", "c000"), ("Xzzz", "a5V")] {
            let middle = between(Some(a), Some(b));
            assert!(a < middle.as_str() && middle.as_str() < b, "{a} < {middle} < {b}");
            assert!(is_valid(&middle));
        }
    }

    #[test]
    fn keys_that_are_not_keys_are_set_aside() {
        for bad in ["", "0", "a", "b0", "a00", "a0-", "é1", "A00000000000000000000000000"] {
            assert!(!is_valid(bad), "{bad}");
        }
        for good in ["a0", "a0V", "Zz", "b00", "a01"] {
            assert!(is_valid(good), "{good}");
        }
        // Une borne illisible ne compte pas ; deux bornes égales : au-dessus de celle du bas.
        assert_eq!(between(Some("pas une clé"), None), "a0");
        assert_eq!(between(Some("a3"), Some("a3")), "a4");
        assert_eq!(between(Some("a5"), Some("a3")), "a6");
    }
}
