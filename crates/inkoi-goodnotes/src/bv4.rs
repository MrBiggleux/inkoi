//! Décompression des blocs « bv4 » : le LZ4 de la bibliothèque `Compression` d'Apple
//! (`COMPRESSION_LZ4`). Un flux est une suite de blocs :
//!
//! - `bv41` + taille décompressée (u32 LE) + taille compressée (u32 LE) + bloc LZ4 brut ;
//! - `bv4-` + taille (u32 LE) + octets non compressés ;
//! - `bv4$` : fin du flux.
//!
//! Écrit à la main plutôt qu'avec une crate : vingt lignes de décodage, alors que les crates LZ4
//! ne lisent pas l'enveloppe d'Apple. Chaque copie est bornée : une longueur ou un décalage faux
//! rend une erreur, jamais une lecture hors des données ni une sortie plus grande que `limit`.

use crate::error::{Error, Result};

const CONTEXT: &str = "compression bv4";

/// Le flux commence-t-il comme un flux bv4 (quel que soit son premier bloc) ?
pub(crate) fn is_bv4(data: &[u8]) -> bool {
    data.len() >= 4 && &data[..3] == b"bv4"
}

pub(crate) fn decompress(data: &[u8], limit: usize) -> Result<Vec<u8>> {
    // Première passe : tailles déclarées, sans rien allouer, pour refuser un flux démesuré.
    let mut total: u64 = 0;
    let mut pos = 0;
    loop {
        let magic = data.get(pos..pos + 4).ok_or(Error::Truncated { context: CONTEXT })?;
        match magic {
            b"bv41" => {
                let raw = u32_at(data, pos + 4)?;
                let comp = u32_at(data, pos + 8)?;
                total += u64::from(raw);
                pos = end_of(data, pos + 12, comp)?;
            }
            b"bv4-" => {
                let raw = u32_at(data, pos + 4)?;
                total += u64::from(raw);
                pos = end_of(data, pos + 8, raw)?;
            }
            b"bv4$" => {
                pos += 4;
                break;
            }
            other => return Err(unknown_block(other)),
        }
        if total > limit as u64 {
            return Err(Error::TooLarge {
                context: CONTEXT,
                size: total,
                limit: limit as u64,
            });
        }
    }
    if pos != data.len() {
        return Err(Error::malformed(CONTEXT, "octets après la fin du flux"));
    }

    // Réservation bornée par ce que LZ4 peut produire au plus (255 octets par octet lu).
    let mut out = Vec::with_capacity((total as usize).min(data.len().saturating_mul(255)));
    let mut pos = 0;
    loop {
        match &data[pos..pos + 4] {
            b"bv41" => {
                let raw = u32_at(data, pos + 4)? as usize;
                let comp = u32_at(data, pos + 8)? as usize;
                let block = &data[pos + 12..pos + 12 + comp];
                let expected = out.len() + raw;
                lz4_block(block, &mut out, expected)?;
                pos += 12 + comp;
            }
            b"bv4-" => {
                let raw = u32_at(data, pos + 4)? as usize;
                out.extend_from_slice(&data[pos + 8..pos + 8 + raw]);
                pos += 8 + raw;
            }
            _ => break,
        }
    }
    Ok(out)
}

fn unknown_block(magic: &[u8]) -> Error {
    let printable: String = magic
        .iter()
        .map(|&c| if c.is_ascii_graphic() { c as char } else { '?' })
        .collect();
    if magic.starts_with(b"bvx") {
        // LZFSE (`bvx2`, `bvx-`, `bvx$`) ou LZVN (`bvxn`) : autres algorithmes d'Apple.
        Error::Unsupported {
            context: CONTEXT,
            detail: format!("bloc « {printable} » (LZFSE ou LZVN)"),
        }
    } else {
        Error::malformed(CONTEXT, format!("bloc inconnu « {printable} »"))
    }
}

fn u32_at(data: &[u8], pos: usize) -> Result<u32> {
    let b = data.get(pos..pos + 4).ok_or(Error::Truncated { context: CONTEXT })?;
    Ok(u32::from_le_bytes([b[0], b[1], b[2], b[3]]))
}

fn end_of(data: &[u8], start: usize, len: u32) -> Result<usize> {
    let end = start
        .checked_add(len as usize)
        .ok_or(Error::Truncated { context: CONTEXT })?;
    if end > data.len() {
        return Err(Error::Truncated { context: CONTEXT });
    }
    Ok(end)
}

/// Bloc LZ4 (format « block » de LZ4), décodé à la suite de `out` jusqu'à `expected` octets.
/// Les références arrière peuvent viser les blocs précédents du même flux.
fn lz4_block(src: &[u8], out: &mut Vec<u8>, expected: usize) -> Result<()> {
    let bad = |detail: &str| Error::malformed("bloc LZ4", detail.to_owned());
    let mut i = 0;
    while i < src.len() {
        let token = src[i];
        i += 1;
        let mut lit = usize::from(token >> 4);
        if lit == 15 {
            lit = lit
                .checked_add(long_length(src, &mut i)?)
                .ok_or_else(|| bad("longueur des littéraux"))?;
        }
        let lit_end = i.checked_add(lit).ok_or_else(|| bad("littéraux"))?;
        if lit_end > src.len() {
            return Err(Error::Truncated { context: "bloc LZ4" });
        }
        if lit > expected - out.len() {
            return Err(bad("plus long que la taille déclarée"));
        }
        out.extend_from_slice(&src[i..lit_end]);
        i = lit_end;
        if i == src.len() {
            break; // dernière séquence : littéraux seuls
        }
        let off = src.get(i..i + 2).ok_or(Error::Truncated { context: "bloc LZ4" })?;
        let offset = usize::from(u16::from_le_bytes([off[0], off[1]]));
        i += 2;
        let mut n = usize::from(token & 15);
        if n == 15 {
            n = n
                .checked_add(long_length(src, &mut i)?)
                .ok_or_else(|| bad("longueur de la copie"))?;
        }
        n = n.checked_add(4).ok_or_else(|| bad("longueur de la copie"))?;
        if offset == 0 || offset > out.len() {
            return Err(bad("décalage hors des données"));
        }
        if n > expected - out.len() {
            return Err(bad("plus long que la taille déclarée"));
        }
        let start = out.len() - offset;
        // Copie octet par octet : la source peut recouvrir ce que l'on écrit (répétitions).
        for k in 0..n {
            let b = out[start + k];
            out.push(b);
        }
    }
    if out.len() != expected {
        return Err(bad("plus court que la taille déclarée"));
    }
    Ok(())
}

fn long_length(src: &[u8], i: &mut usize) -> Result<usize> {
    let mut n = 0usize;
    loop {
        let &c = src.get(*i).ok_or(Error::Truncated { context: "bloc LZ4" })?;
        *i += 1;
        n = n
            .checked_add(usize::from(c))
            .ok_or_else(|| Error::malformed("bloc LZ4", "longueur"))?;
        if c != 255 {
            return Ok(n);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stored(data: &[u8]) -> Vec<u8> {
        let mut v = b"bv4-".to_vec();
        v.extend((data.len() as u32).to_le_bytes());
        v.extend(data);
        v.extend(b"bv4$");
        v
    }

    #[test]
    fn bloc_non_compresse() {
        assert_eq!(decompress(&stored(b"abc"), 10).unwrap(), b"abc");
    }

    #[test]
    fn bloc_lz4_avec_repetition() {
        // « abcabcabcabc » : 3 littéraux puis une copie de 9 octets à 3 en arrière.
        let block = [0x35, b'a', b'b', b'c', 3, 0];
        let mut v = b"bv41".to_vec();
        v.extend(12u32.to_le_bytes());
        v.extend((block.len() as u32).to_le_bytes());
        v.extend(block);
        v.extend(b"bv4$");
        assert_eq!(decompress(&v, 100).unwrap(), b"abcabcabcabc");
        // Taille déclarée fausse, d'un côté ou de l'autre.
        let mut longer = v.clone();
        longer[4] = 13;
        assert!(decompress(&longer, 100).is_err());
        let mut shorter = v.clone();
        shorter[4] = 11;
        assert!(decompress(&shorter, 100).is_err());
        // Décalage nul, puis au-delà du début.
        for off in [0u8, 4] {
            let mut bad = v.clone();
            bad[12 + 4] = off;
            assert!(decompress(&bad, 100).is_err(), "décalage {off}");
        }
        // Au-delà de la limite : refusé avant toute allocation.
        assert!(matches!(decompress(&v, 11), Err(Error::TooLarge { .. })));
    }

    #[test]
    fn flux_tronque_ou_sans_fin() {
        let v = stored(b"abcdef");
        for cut in 0..v.len() {
            assert!(decompress(&v[..cut], 100).is_err(), "coupé à {cut}");
        }
        let mut trailing = v.clone();
        trailing.push(0);
        assert!(decompress(&trailing, 100).is_err());
    }

    #[test]
    fn autres_compressions_d_apple() {
        let err = decompress(b"bvx2\0\0\0\0", 100).unwrap_err();
        assert_eq!(err.code(), "goodnotes.unsupported");
    }
}
