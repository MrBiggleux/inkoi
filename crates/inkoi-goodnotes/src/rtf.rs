//! Texte brut d'un RTF de Cocoa (zones de texte de GoodNotes). La mise en forme est perdue :
//! #561 la reprend plus tard (#565). Lecture tolérante, jamais d'erreur : au pire un texte
//! incomplet, jamais un plantage.

const SKIPPED: &[&str] = &[
    "fonttbl",
    "colortbl",
    "expandedcolortbl",
    "stylesheet",
    "info",
    "pict",
    "listtable",
    "listoverridetable",
];

/// Caractères 0x80 à 0x9F de la page de code 1252 (le reste est du Latin-1).
const CP1252: [char; 32] = [
    '€', '\u{81}', '‚', 'ƒ', '„', '…', '†', '‡', 'ˆ', '‰', 'Š', '‹', 'Œ', '\u{8d}', 'Ž', '\u{8f}', '\u{90}', '‘', '’',
    '“', '”', '•', '–', '—', '˜', '™', 'š', '›', 'œ', '\u{9d}', 'ž', 'Ÿ',
];

pub fn rtf_to_text(rtf: &str) -> String {
    let b = rtf.as_bytes();
    let mut out = String::new();
    // Pile des groupes : (ignoré, nombre de caractères de repli après \u).
    let mut stack: Vec<(bool, usize)> = vec![(false, 1)];
    let mut skip_fallback = 0usize;
    let mut i = 0;
    let mut group_start = false;
    while i < b.len() {
        let (skipping, uc) = *stack.last().unwrap_or(&(false, 1));
        match b[i] {
            b'{' => {
                if stack.len() < 256 {
                    stack.push((skipping, uc));
                }
                group_start = true;
                i += 1;
                continue;
            }
            b'}' => {
                if stack.len() > 1 {
                    stack.pop();
                }
                i += 1;
            }
            b'\\' => {
                i += 1;
                let Some(&c) = b.get(i) else { break };
                if c.is_ascii_alphabetic() {
                    let start = i;
                    while i < b.len() && b[i].is_ascii_alphabetic() {
                        i += 1;
                    }
                    let word = &rtf[start..i];
                    let num_start = i;
                    if i < b.len() && (b[i] == b'-' || b[i].is_ascii_digit()) {
                        i += 1;
                        while i < b.len() && b[i].is_ascii_digit() {
                            i += 1;
                        }
                    }
                    let param: Option<i64> = rtf[num_start..i].parse().ok();
                    if i < b.len() && b[i] == b' ' {
                        i += 1;
                    }
                    let top = stack.last_mut().expect("pile jamais vide");
                    if group_start && SKIPPED.contains(&word) {
                        top.0 = true;
                    }
                    if !top.0 {
                        match word {
                            "par" | "line" => out.push('\n'),
                            "tab" => out.push('\t'),
                            "uc" => top.1 = param.unwrap_or(1).clamp(0, 16) as usize,
                            "u" => {
                                let n = param.unwrap_or(0);
                                let n = if n < 0 { n + 65_536 } else { n };
                                out.push(char::from_u32(n as u32).unwrap_or('\u{fffd}'));
                                skip_fallback = top.1;
                            }
                            _ => {}
                        }
                    }
                } else if c == b'*' {
                    stack.last_mut().expect("pile jamais vide").0 = true;
                    i += 1;
                } else if c == b'\'' {
                    let hex = rtf
                        .get(i + 1..i + 3)
                        .filter(|h| h.bytes().all(|c| c.is_ascii_hexdigit()))
                        .and_then(|h| u8::from_str_radix(h, 16).ok());
                    // Deux chiffres hexadécimaux, ou rien de plus que l'apostrophe.
                    i += if hex.is_some() { 3 } else { 1 };
                    if let Some(h) = hex {
                        if !skipping {
                            if skip_fallback > 0 {
                                skip_fallback -= 1;
                            } else {
                                out.push(match h {
                                    0x80..=0x9f => CP1252[usize::from(h - 0x80)],
                                    _ => char::from(h),
                                });
                            }
                        }
                    }
                } else {
                    // \\ \{ \} et autres symboles d'un caractère ; un saut de ligne échappé est
                    // un paragraphe.
                    if !skipping {
                        match c {
                            b'\n' | b'\r' => out.push('\n'),
                            b'\\' | b'{' | b'}' => out.push(char::from(c)),
                            b'~' => out.push('\u{a0}'),
                            _ => {}
                        }
                    }
                    i += rtf[i..].chars().next().map_or(1, char::len_utf8);
                }
            }
            b'\n' | b'\r' => i += 1,
            _ => {
                // Caractère ordinaire (le RTF de Cocoa est en ASCII ; on lit l'UTF-8 au cas où).
                let ch = rtf[i..].chars().next().expect("indice sur une frontière");
                if !skipping {
                    if skip_fallback > 0 {
                        skip_fallback -= 1;
                    } else {
                        out.push(ch);
                    }
                }
                i += ch.len_utf8();
            }
        }
        group_start = false;
    }
    out.trim_end_matches('\n').to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn texte_d_un_rtf_de_cocoa() {
        let rtf = r"{\rtf1\ansi\ansicpg1252\cocoartf2568
{\fonttbl\f0\fnil\fcharset0 Font-Bold;}
{\colortbl;\red255\green255\blue255;}
{\*\expandedcolortbl;;\cssrgb\c29412\c29412\c29412;}
\pard\tx560\qc\partightenfactor0

\f0\b\fs128 \cf2 Caf\'e9 \uc0§8364 \'9c\
2e ligne \{ok\}}";
        let rtf = rtf.replace('§', "\\u");
        assert_eq!(rtf_to_text(&rtf), "Café €œ\n2e ligne {ok}");
        assert_eq!(rtf_to_text(&r"{\rtf1 a§8364?b}".replace('§', "\\u")), "a€b");
    }

    #[test]
    fn rtf_abime_sans_plantage() {
        for s in [
            "{", "}", "\\", "{\\'", "{\\'zz", "\\u-", "{{{{\\*", "\\'e", "\\'é", "\\é", "\\'eé",
        ] {
            let _ = rtf_to_text(s);
        }
        let deep = "{".repeat(10_000);
        let _ = rtf_to_text(&deep);
    }
}
