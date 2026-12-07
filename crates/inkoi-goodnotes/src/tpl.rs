//! Images « tpl » : format de sérialisation de la bibliothèque C `tpl` (Troy D. Hanson, licence
//! BSD), dans lequel GoodNotes range la géométrie d'un tracé.
//!
//! - `tpl` + un octet d'options (bit 0 : gros-boutiste ; bit 1 : chaînes nulles) ;
//! - longueur totale de l'image (u32) ;
//! - chaîne de format terminée par un zéro, par exemple `vA(v)A(u)` : `v` u16, `u` u32, `i` i32,
//!   `j` i16, `U` u64, `I` i64, `f` f64, `c` octet, `S(…)` structure, `A(…)` tableau ;
//! - les valeurs, dans l'ordre du format ; un tableau est son nombre d'éléments (u32) suivi des
//!   éléments.
//!
//! Seul le petit-boutiste sans `#`, `s` ni `B` est lu : c'est tout ce que l'étude a rencontré.

use crate::error::{Error, Result};

const CONTEXT: &str = "image tpl";
const MAX_DEPTH: usize = 8;
const MAX_FORMAT: usize = 256;

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Node {
    Scalar(u8),
    Struct(Vec<Node>),
    Array(Vec<Node>),
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) enum TplValue {
    Int(u64),
    Signed(i64),
    Float(f64),
    Struct(Vec<TplValue>),
    Array(Vec<TplValue>),
}

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Image {
    pub format: String,
    pub values: Vec<TplValue>,
}

impl TplValue {
    pub fn as_u64(&self) -> Option<u64> {
        match self {
            TplValue::Int(v) => Some(*v),
            _ => None,
        }
    }

    /// Un `u` qui porte en réalité un réel simple précision (GoodNotes range ses flottants ainsi).
    pub fn as_f32_bits(&self) -> Option<f32> {
        match self {
            TplValue::Int(v) if *v <= u64::from(u32::MAX) => Some(f32::from_bits(*v as u32)),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[TplValue]> {
        match self {
            TplValue::Array(a) => Some(a),
            _ => None,
        }
    }
}

fn size_of(c: u8) -> Option<usize> {
    Some(match c {
        b'c' => 1,
        b'v' | b'j' => 2,
        b'u' | b'i' => 4,
        b'U' | b'I' | b'f' => 8,
        _ => return None,
    })
}

fn parse_format(s: &[u8], i: &mut usize, depth: usize, closing: bool) -> Result<Vec<Node>> {
    if depth > MAX_DEPTH {
        return Err(Error::malformed(CONTEXT, "format trop imbriqué"));
    }
    let mut out = Vec::new();
    while *i < s.len() {
        let c = s[*i];
        *i += 1;
        match c {
            b'A' | b'S' => {
                if s.get(*i) != Some(&b'(') {
                    return Err(Error::malformed(CONTEXT, "format : « ( » attendu"));
                }
                *i += 1;
                let inner = parse_format(s, i, depth + 1, true)?;
                if inner.is_empty() {
                    return Err(Error::malformed(CONTEXT, "format : groupe vide"));
                }
                out.push(if c == b'A' {
                    Node::Array(inner)
                } else {
                    Node::Struct(inner)
                });
            }
            b')' if closing => return Ok(out),
            c if size_of(c).is_some() => out.push(Node::Scalar(c)),
            other => {
                return Err(Error::Unsupported {
                    context: CONTEXT,
                    detail: format!("type « {} » dans le format", other as char),
                })
            }
        }
    }
    if closing {
        return Err(Error::malformed(CONTEXT, "format : « ) » manquante"));
    }
    Ok(out)
}

/// Taille minimale d'un élément : sert à refuser un nombre d'éléments mensonger avant d'allouer.
fn min_size(nodes: &[Node]) -> usize {
    nodes
        .iter()
        .map(|n| match n {
            Node::Scalar(c) => size_of(*c).unwrap_or(1),
            Node::Struct(inner) => min_size(inner),
            Node::Array(_) => 4,
        })
        .sum::<usize>()
        .max(1)
}

/// En-tête d'une image : sa chaîne de format et la position de ses valeurs.
fn header(raw: &[u8]) -> Result<(&str, usize)> {
    if raw.len() < 8 || &raw[..3] != b"tpl" {
        return Err(Error::malformed(CONTEXT, "en-tête « tpl » absent"));
    }
    let flags = raw[3];
    if flags != 0 {
        return Err(Error::Unsupported {
            context: CONTEXT,
            detail: format!("options {flags:#04x}"),
        });
    }
    let declared = u32::from_le_bytes([raw[4], raw[5], raw[6], raw[7]]) as usize;
    if declared != raw.len() {
        return Err(Error::malformed(
            CONTEXT,
            format!("longueur déclarée {declared}, réelle {}", raw.len()),
        ));
    }
    let zero = raw[8..]
        .iter()
        .take(MAX_FORMAT + 1)
        .position(|&c| c == 0)
        .ok_or_else(|| Error::malformed(CONTEXT, "format sans fin"))?;
    let fmt = std::str::from_utf8(&raw[8..8 + zero]).map_err(|_| Error::malformed(CONTEXT, "format illisible"))?;
    Ok((fmt, 8 + zero + 1))
}

/// Chaîne de format seule, sans rien décoder : l'appelant refuse un format inconnu avant
/// d'allouer quoi que ce soit pour ses valeurs.
pub(crate) fn format(raw: &[u8]) -> Result<&str> {
    header(raw).map(|(fmt, _)| fmt)
}

/// Image entière, au plus `max_values` valeurs (scalaires et tableaux compris).
pub(crate) fn read(raw: &[u8], max_values: usize) -> Result<Image> {
    let (fmt, mut pos) = header(raw)?;
    let tree = parse_format(fmt.as_bytes(), &mut 0, 0, false)?;
    let mut budget = Budget {
        left: max_values,
        max: max_values,
    };
    let values = read_nodes(raw, &mut pos, &tree, &mut budget)?;
    if pos != raw.len() {
        return Err(Error::malformed(CONTEXT, "octets après les valeurs"));
    }
    Ok(Image {
        format: fmt.to_owned(),
        values,
    })
}

/// Valeurs encore permises (chaque scalaire, structure ou tableau en coûte une).
struct Budget {
    left: usize,
    max: usize,
}

impl Budget {
    fn take(&mut self) -> Result<()> {
        self.left = self.left.checked_sub(1).ok_or_else(|| too_many(self.max))?;
        Ok(())
    }
}

/// Au moins `max + 1` valeurs pour une limite de `max`.
fn too_many(max: usize) -> Error {
    Error::TooLarge {
        context: "valeurs d'une image tpl",
        size: max as u64 + 1,
        limit: max as u64,
    }
}

fn read_nodes(raw: &[u8], pos: &mut usize, nodes: &[Node], budget: &mut Budget) -> Result<Vec<TplValue>> {
    nodes.iter().map(|n| read_node(raw, pos, n, budget)).collect()
}

fn read_node(raw: &[u8], pos: &mut usize, node: &Node, budget: &mut Budget) -> Result<TplValue> {
    budget.take()?;
    match node {
        Node::Scalar(c) => {
            let size = size_of(*c).unwrap_or(1);
            let b = raw
                .get(*pos..*pos + size)
                .ok_or(Error::Truncated { context: CONTEXT })?;
            *pos += size;
            let mut buf = [0u8; 8];
            buf[..size].copy_from_slice(b);
            let u = u64::from_le_bytes(buf);
            Ok(match c {
                b'f' => TplValue::Float(f64::from_bits(u)),
                b'j' => TplValue::Signed(i64::from(u as u16 as i16)),
                b'i' => TplValue::Signed(i64::from(u as u32 as i32)),
                b'I' => TplValue::Signed(u as i64),
                _ => TplValue::Int(u),
            })
        }
        Node::Struct(inner) => Ok(TplValue::Struct(read_nodes(raw, pos, inner, budget)?)),
        Node::Array(inner) => {
            let b = raw.get(*pos..*pos + 4).ok_or(Error::Truncated { context: CONTEXT })?;
            *pos += 4;
            let count = u32::from_le_bytes([b[0], b[1], b[2], b[3]]) as usize;
            let remaining = raw.len() - *pos;
            if count.saturating_mul(min_size(inner)) > remaining {
                return Err(Error::Truncated { context: CONTEXT });
            }
            if count > budget.left {
                return Err(too_many(budget.max));
            }
            let mut out = Vec::with_capacity(count);
            for _ in 0..count {
                let v = read_nodes(raw, pos, inner, budget)?;
                out.push(if v.len() == 1 {
                    v.into_iter().next().expect("un élément")
                } else {
                    TplValue::Struct(v)
                });
            }
            Ok(TplValue::Array(out))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub(crate) fn image(fmt: &str, data: &[u8]) -> Vec<u8> {
        let mut v = b"tpl\0\0\0\0\0".to_vec();
        v.extend(fmt.as_bytes());
        v.push(0);
        v.extend(data);
        let n = v.len() as u32;
        v[4..8].copy_from_slice(&n.to_le_bytes());
        v
    }

    #[test]
    fn lit_scalaires_tableaux_structures() {
        let mut d = vec![2, 0];
        d.extend(2u32.to_le_bytes());
        d.extend(7u32.to_le_bytes());
        d.extend(1.5f32.to_bits().to_le_bytes());
        d.extend(1u32.to_le_bytes());
        d.extend(3u16.to_le_bytes());
        d.extend(4u16.to_le_bytes());
        let img = read(&image("vA(u)A(S(vv))", &d), 1 << 20).unwrap();
        assert_eq!(img.values[0], TplValue::Int(2));
        let a = img.values[1].as_array().unwrap();
        assert_eq!(a[0].as_u64(), Some(7));
        assert_eq!(a[1].as_f32_bits(), Some(1.5));
        assert_eq!(
            img.values[2],
            TplValue::Array(vec![TplValue::Struct(vec![TplValue::Int(3), TplValue::Int(4)])])
        );
    }

    #[test]
    fn refuse_les_images_fausses() {
        let mut d = vec![];
        d.extend(u32::MAX.to_le_bytes()); // nombre d'éléments mensonger
        assert!(matches!(
            read(&image("A(u)", &d), 1 << 20),
            Err(Error::Truncated { .. })
        ));
        let mut bad_len = image("v", &[1, 0]);
        bad_len[4] += 1;
        assert!(read(&bad_len, 1 << 20).is_err());
        assert!(read(&image("v", &[1, 0, 9]), 1 << 20).is_err(), "octets en trop");
        assert!(read(&image("A(", &[]), 1 << 20).is_err());
        assert!(read(&image("s", &[]), 1 << 20).is_err());
        assert!(read(&image(&"A(".repeat(20), &[]), 1 << 20).is_err());
        let ok = image("v", &[1, 0]);
        for cut in 0..ok.len() {
            assert!(read(&ok[..cut], 1 << 20).is_err(), "coupé à {cut}");
        }
    }
}
