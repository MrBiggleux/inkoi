//! Lecture du format binaire de protobuf, sans schéma (GoodNotes ne publie pas le sien) : on
//! lit des champs numérotés et l'on interprète ceux que l'étude a établis (docs/formats/goodnotes.md).
//!
//! Tout est borné : une longueur qui dépasse les données restantes rend `Truncated`, jamais une
//! lecture au-delà ni une allocation.

use crate::error::{Error, Result};

/// Valeur d'un champ, selon son type de fil.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Value<'a> {
    Varint(u64),
    Fixed64([u8; 8]),
    Bytes(&'a [u8]),
    Fixed32([u8; 4]),
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Field<'a> {
    pub num: u32,
    pub value: Value<'a>,
}

pub(crate) fn read_varint(buf: &[u8], pos: &mut usize, context: &'static str) -> Result<u64> {
    let mut n: u64 = 0;
    for i in 0..10 {
        let Some(&b) = buf.get(*pos) else {
            return Err(Error::Truncated { context });
        };
        *pos += 1;
        // Le dixième octet ne porte qu'un bit utile.
        if i == 9 && b > 1 {
            return Err(Error::malformed(context, "entier variable trop long"));
        }
        n |= u64::from(b & 0x7f) << (7 * i);
        if b & 0x80 == 0 {
            return Ok(n);
        }
    }
    Err(Error::malformed(context, "entier variable trop long"))
}

/// Un message décodé : ses champs, dans l'ordre du fichier.
#[derive(Debug, Clone, Default)]
pub(crate) struct Msg<'a> {
    pub fields: Vec<Field<'a>>,
}

impl<'a> Msg<'a> {
    pub fn parse(buf: &'a [u8], context: &'static str) -> Result<Self> {
        let mut fields = Vec::new();
        let mut pos = 0;
        while pos < buf.len() {
            let key = read_varint(buf, &mut pos, context)?;
            let num = key >> 3;
            if num == 0 || num > u64::from(u32::MAX >> 3) {
                return Err(Error::malformed(context, format!("numéro de champ {num}")));
            }
            let value = match key & 7 {
                0 => Value::Varint(read_varint(buf, &mut pos, context)?),
                1 => Value::Fixed64(take::<8>(buf, &mut pos, context)?),
                2 => {
                    let len = read_varint(buf, &mut pos, context)?;
                    let end = checked_end(buf, pos, len, context)?;
                    let v = &buf[pos..end];
                    pos = end;
                    Value::Bytes(v)
                }
                5 => Value::Fixed32(take::<4>(buf, &mut pos, context)?),
                w => {
                    return Err(Error::malformed(context, format!("type de fil {w}")));
                }
            };
            fields.push(Field { num: num as u32, value });
        }
        Ok(Msg { fields })
    }

    /// Dernière occurrence du champ (règle de protobuf pour un champ simple).
    pub fn get(&self, num: u32) -> Option<Value<'a>> {
        self.fields.iter().rev().find(|f| f.num == num).map(|f| f.value)
    }

    pub fn all(&self, num: u32) -> impl Iterator<Item = Value<'a>> + '_ {
        self.fields.iter().filter(move |f| f.num == num).map(|f| f.value)
    }

    pub fn varint(&self, num: u32, context: &'static str) -> Result<Option<u64>> {
        match self.get(num) {
            None => Ok(None),
            Some(Value::Varint(v)) => Ok(Some(v)),
            Some(_) => Err(Error::malformed(context, format!("champ {num} : entier attendu"))),
        }
    }

    pub fn f32(&self, num: u32, context: &'static str) -> Result<Option<f32>> {
        match self.get(num) {
            None => Ok(None),
            Some(Value::Fixed32(b)) => Ok(Some(f32::from_le_bytes(b))),
            Some(_) => Err(Error::malformed(context, format!("champ {num} : réel attendu"))),
        }
    }

    pub fn f64(&self, num: u32, context: &'static str) -> Result<Option<f64>> {
        match self.get(num) {
            None => Ok(None),
            Some(Value::Fixed64(b)) => Ok(Some(f64::from_le_bytes(b))),
            Some(_) => Err(Error::malformed(context, format!("champ {num} : réel attendu"))),
        }
    }

    pub fn bytes(&self, num: u32, context: &'static str) -> Result<Option<&'a [u8]>> {
        match self.get(num) {
            None => Ok(None),
            Some(Value::Bytes(b)) => Ok(Some(b)),
            Some(_) => Err(Error::malformed(context, format!("champ {num} : octets attendus"))),
        }
    }

    pub fn string(&self, num: u32, context: &'static str) -> Result<Option<String>> {
        self.bytes(num, context)?
            .map(|b| {
                std::str::from_utf8(b)
                    .map(str::to_owned)
                    .map_err(|_| Error::malformed(context, format!("champ {num} : texte invalide")))
            })
            .transpose()
    }

    pub fn msg(&self, num: u32, context: &'static str) -> Result<Option<Msg<'a>>> {
        self.bytes(num, context)?.map(|b| Msg::parse(b, context)).transpose()
    }
}

fn take<const N: usize>(buf: &[u8], pos: &mut usize, context: &'static str) -> Result<[u8; N]> {
    let end = checked_end(buf, *pos, N as u64, context)?;
    let mut out = [0u8; N];
    out.copy_from_slice(&buf[*pos..end]);
    *pos = end;
    Ok(out)
}

fn checked_end(buf: &[u8], pos: usize, len: u64, context: &'static str) -> Result<usize> {
    let remaining = (buf.len() - pos) as u64;
    if len > remaining {
        return Err(Error::Truncated { context });
    }
    Ok(pos + len as usize)
}

/// Suite d'enregistrements préfixés par leur longueur (entier variable), comme dans `notes/*`
/// et `index.*.pb`.
pub(crate) fn records<'a>(buf: &'a [u8], context: &'static str) -> Result<Vec<&'a [u8]>> {
    let mut out = Vec::new();
    let mut pos = 0;
    while pos < buf.len() {
        let len = read_varint(buf, &mut pos, context)?;
        let end = checked_end(buf, pos, len, context)?;
        out.push(&buf[pos..end]);
        pos = end;
    }
    Ok(out)
}

/// Identifiant d'un élément ou d'une page : UUID en capitales, 36 caractères.
pub(crate) fn uuid(b: &[u8], context: &'static str) -> Result<String> {
    let ok = b.len() == 36
        && b.iter().enumerate().all(|(i, c)| match i {
            8 | 13 | 18 | 23 => *c == b'-',
            _ => c.is_ascii_hexdigit(),
        });
    if !ok {
        return Err(Error::malformed(context, "identifiant attendu"));
    }
    Ok(String::from_utf8_lossy(b).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn varint_et_champs() {
        // champ 1 = 150 ; champ 2 = "ab" ; champ 3 = 1.5f32
        let mut b = vec![0x08, 0x96, 0x01, 0x12, 0x02, b'a', b'b', 0x1d];
        b.extend(1.5f32.to_le_bytes());
        let m = Msg::parse(&b, "essai").unwrap();
        assert_eq!(m.varint(1, "essai").unwrap(), Some(150));
        assert_eq!(m.bytes(2, "essai").unwrap(), Some(&b"ab"[..]));
        assert_eq!(m.f32(3, "essai").unwrap(), Some(1.5));
        assert!(m.varint(2, "essai").is_err());
    }

    #[test]
    fn longueur_mensongere() {
        // champ 2, longueur 200, 2 octets seulement
        let b = [0x12, 0xc8, 0x01, b'a', b'b'];
        assert_eq!(
            Msg::parse(&b, "essai").unwrap_err(),
            Error::Truncated { context: "essai" }
        );
        let r = [0xff, 0xff, 0xff, 0xff, 0x0f, 1, 2];
        assert!(matches!(records(&r, "essai"), Err(Error::Truncated { .. })));
    }

    #[test]
    fn varint_sans_fin_ou_trop_long() {
        assert!(matches!(
            read_varint(&[0x80, 0x80], &mut 0, "essai"),
            Err(Error::Truncated { .. })
        ));
        assert!(matches!(
            read_varint(&[0xff; 11], &mut 0, "essai"),
            Err(Error::Malformed { .. })
        ));
    }

    #[test]
    fn types_de_fil_inconnus() {
        for key in [0x0b, 0x0c, 0x0e, 0x0f, 0x00] {
            assert!(Msg::parse(&[key, 0], "essai").is_err(), "{key:#x}");
        }
    }
}
