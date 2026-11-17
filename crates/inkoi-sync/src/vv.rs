//! Vecteurs de versions : un compteur par appareil, pour savoir si une version d'une page
//! en prolonge une autre ou si elles ont été modifiées en parallèle (conflit).

use std::collections::BTreeMap;

pub type VersionVector = BTreeMap<String, u64>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Causality {
    Equal,
    /// La première version est un ancêtre de la seconde.
    Before,
    /// La première version prolonge la seconde.
    After,
    /// Modifications parallèles.
    Concurrent,
}

pub fn compare(a: &VersionVector, b: &VersionVector) -> Causality {
    let get = |v: &VersionVector, k: &String| v.get(k).copied().unwrap_or(0);
    let (mut less, mut more) = (false, false);
    for key in a.keys().chain(b.keys()) {
        match get(a, key).cmp(&get(b, key)) {
            std::cmp::Ordering::Less => less = true,
            std::cmp::Ordering::Greater => more = true,
            std::cmp::Ordering::Equal => {}
        }
    }
    match (less, more) {
        (false, false) => Causality::Equal,
        (true, false) => Causality::Before,
        (false, true) => Causality::After,
        (true, true) => Causality::Concurrent,
    }
}

/// Plus petit vecteur qui succède aux deux.
pub fn merge(a: &VersionVector, b: &VersionVector) -> VersionVector {
    let mut out = a.clone();
    for (k, v) in b {
        let entry = out.entry(k.clone()).or_insert(0);
        *entry = (*entry).max(*v);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vv(entries: &[(&str, u64)]) -> VersionVector {
        entries.iter().map(|(k, v)| (k.to_string(), *v)).collect()
    }

    #[test]
    fn causality() {
        let a1 = vv(&[("a", 1)]);
        let a2 = vv(&[("a", 2)]);
        let a1b1 = vv(&[("a", 1), ("b", 1)]);
        assert_eq!(compare(&a1, &a1), Causality::Equal);
        assert_eq!(compare(&a1, &a2), Causality::Before);
        assert_eq!(compare(&a1b1, &a1), Causality::After);
        assert_eq!(compare(&a2, &a1b1), Causality::Concurrent);
        assert_eq!(compare(&VersionVector::new(), &a1), Causality::Before);
        assert_eq!(merge(&a2, &a1b1), vv(&[("a", 2), ("b", 1)]));
    }
}
