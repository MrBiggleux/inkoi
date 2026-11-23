//! Import d'un coffre Obsidian (dossier ou ZIP de notes Markdown) et de fichiers Markdown ou texte.
//!
//! Le Markdown passe par le lecteur de l'import Craft ([`crate::craft`]) : dossiers, sous-pages,
//! liens relatifs, images et pièces jointes, rapport. Ce module n'ajoute que ce qui est propre à
//! Obsidian, avant la conversion :
//!
//! - l'en-tête YAML (`---` … `---`) est retiré ;
//! - les liens `[[Note]]`, `[[Note|texte]]`, `[[Note#Titre]]` deviennent des liens Markdown vers
//!   la note, cherchée comme Obsidian : par son chemin, sinon par son nom n'importe où dans le
//!   coffre (le chemin le plus court s'il y en a plusieurs) ; un lien vers une note absente reste
//!   du texte ;
//! - les intégrations `![[image.png]]` deviennent des images (ou des fichiers joints), `![[Note]]`
//!   un lien vers la note ;
//! - le code (blocs et `code` en ligne) n'est pas touché ;
//! - les dossiers cachés (`.obsidian`, `.trash`) sont ignorés.

use std::collections::HashMap;
use std::io::{Seek, Write};
use std::path::Path;

use percent_encoding::{utf8_percent_encode, AsciiSet, CONTROLS};

/// Caractères à encoder dans le chemin d'un lien Markdown : ceux qui le couperaient, et `#` / `?`
/// (le lecteur coupe l'adresse avant eux).
const HREF: &AsciiSet = &CONTROLS
    .add(b' ')
    .add(b'(')
    .add(b')')
    .add(b'<')
    .add(b'>')
    .add(b'[')
    .add(b']')
    .add(b'#')
    .add(b'?')
    .add(b'%');

/// Un segment caché (`.obsidian`, `.trash`, `.DS_Store`) : rien à importer dessous.
pub fn is_hidden(path: &str) -> bool {
    path.split('/').any(|segment| segment.starts_with('.'))
}

fn is_note(path: &str) -> bool {
    let lower = path.to_lowercase();
    lower.ends_with(".md") || lower.ends_with(".markdown")
}

fn without_md(path: &str) -> &str {
    path.strip_suffix(".md")
        .or_else(|| path.strip_suffix(".markdown"))
        .unwrap_or(path)
}

/// Fichiers du coffre, par chemin et par nom (sans la casse), pour résoudre les liens.
pub struct VaultIndex {
    /// Chemin sans `.md` (notes) ou complet (fichiers), en minuscules → chemin réel.
    by_path: HashMap<String, String>,
    /// Nom sans dossier (et sans `.md` pour une note), en minuscules → chemins, le plus court
    /// d'abord.
    by_name: HashMap<String, Vec<String>>,
}

impl VaultIndex {
    pub fn new<'a>(paths: impl IntoIterator<Item = &'a String>) -> Self {
        let mut by_path = HashMap::new();
        let mut by_name: HashMap<String, Vec<String>> = HashMap::new();
        for path in paths {
            let key = if is_note(path) { without_md(path) } else { path.as_str() }.to_lowercase();
            let name = key.rsplit('/').next().unwrap_or(&key).to_owned();
            by_path.insert(key, path.clone());
            by_name.entry(name).or_default().push(path.clone());
        }
        for paths in by_name.values_mut() {
            paths.sort_by_key(|p| (p.matches('/').count(), p.len(), p.clone()));
        }
        VaultIndex { by_path, by_name }
    }

    /// Fichier visé par un lien `[[target]]` (sans `#titre` ni `|texte`).
    fn resolve(&self, target: &str) -> Option<&str> {
        let key = without_md(target.trim().trim_start_matches('/')).to_lowercase();
        if key.is_empty() {
            return None;
        }
        if let Some(path) = self.by_path.get(&key) {
            return Some(path);
        }
        let name = key.rsplit('/').next().unwrap_or(&key);
        self.by_name
            .get(name)
            .and_then(|paths| paths.first())
            .map(String::as_str)
    }
}

/// Lien relatif (depuis le dossier de la note) vers `to`, encodé pour le Markdown.
fn href(from_dir: &str, to: &str) -> String {
    let depth = if from_dir.is_empty() {
        0
    } else {
        from_dir.split('/').count()
    };
    let encoded: Vec<String> = to
        .split('/')
        .map(|segment| utf8_percent_encode(segment, HREF).to_string())
        .collect();
    format!("{}{}", "../".repeat(depth), encoded.join("/"))
}

/// Texte d'un lien Markdown : crochets et barres obliques inverses neutralisés.
fn label(text: &str) -> String {
    text.replace('\\', "\\\\").replace('[', "\\[").replace(']', "\\]")
}

/// Retire l'en-tête YAML d'une note (`---` en première ligne, jusqu'au `---` suivant).
pub fn strip_front_matter(text: &str) -> &str {
    let body = text.strip_prefix('\u{feff}').unwrap_or(text);
    let Some(rest) = body.strip_prefix("---\n").or_else(|| body.strip_prefix("---\r\n")) else {
        return body;
    };
    let mut offset = 0;
    for line in rest.split_inclusive('\n') {
        offset += line.len();
        if line.trim_end() == "---" || line.trim_end() == "..." {
            return &rest[offset..];
        }
    }
    body
}

/// Un lien `[[…]]` (ou `![[…]]`) converti en Markdown.
fn convert_link(inner: &str, embed: bool, dir: &str, index: &VaultIndex) -> String {
    let (target, alias) = match inner.split_once('|') {
        Some((target, alias)) => (target, Some(alias.trim())),
        None => (inner, None),
    };
    let (file, heading) = match target.split_once('#') {
        Some((file, heading)) => (file, Some(heading.trim_start_matches('^').trim())),
        None => (target, None),
    };
    // Lien vers un titre de la même note : seulement le texte.
    let shown = match (alias, heading) {
        (Some(alias), _) if !alias.is_empty() && !(embed && alias.chars().all(|c| c.is_ascii_digit() || c == 'x')) => {
            alias.to_owned()
        }
        (_, Some(heading)) if file.trim().is_empty() => heading.to_owned(),
        (_, Some(heading)) => format!("{} > {heading}", file.trim()),
        _ => file.trim().rsplit('/').next().unwrap_or(file).to_owned(),
    };
    let Some(path) = (!file.trim().is_empty()).then(|| index.resolve(file)).flatten() else {
        return label(&shown);
    };
    let link = href(dir, path);
    if embed && !is_note(path) {
        format!("![{}]({link})", label(&shown))
    } else {
        format!("[{}]({link})", label(&shown))
    }
}

/// Convertit une ligne hors bloc de code : liens `[[…]]`, sauf dans le `code` en ligne.
fn convert_line(line: &str, dir: &str, index: &VaultIndex, out: &mut String) {
    let mut rest = line;
    while !rest.is_empty() {
        // Code en ligne : recopié tel quel jusqu'au même nombre d'accents graves.
        let tick = rest.find('`');
        let link = rest.find("[[");
        match (tick, link) {
            (Some(t), l) if l.is_none_or(|l| t < l) => {
                out.push_str(&rest[..t]);
                let run = rest[t..].chars().take_while(|c| *c == '`').count();
                let fence = &rest[t..t + run];
                match rest[t + run..].find(fence) {
                    Some(end) => {
                        let stop = t + run + end + run;
                        out.push_str(&rest[t..stop]);
                        rest = &rest[stop..];
                    }
                    None => {
                        out.push_str(&rest[t..]);
                        rest = "";
                    }
                }
            }
            (_, Some(l)) => {
                let embed = l > 0 && rest.as_bytes()[l - 1] == b'!';
                let start = if embed { l - 1 } else { l };
                out.push_str(&rest[..start]);
                match rest[l + 2..].find("]]") {
                    Some(end) => {
                        let inner = &rest[l + 2..l + 2 + end];
                        out.push_str(&convert_link(inner, embed, dir, index));
                        rest = &rest[l + 2 + end + 2..];
                    }
                    None => {
                        out.push_str(&rest[start..]);
                        rest = "";
                    }
                }
            }
            _ => {
                out.push_str(rest);
                rest = "";
            }
        }
    }
}

/// Texte d'une note Obsidian prêt pour le lecteur Markdown : sans en-tête YAML, liens convertis.
/// `path` : chemin de la note dans le coffre (pour les liens relatifs).
pub fn prepare(text: &str, path: &str, index: &VaultIndex) -> String {
    let dir = path.rsplit_once('/').map_or("", |(dir, _)| dir);
    let mut out = String::with_capacity(text.len());
    let mut fence: Option<String> = None;
    for line in strip_front_matter(text).split_inclusive('\n') {
        let trimmed = line.trim_start();
        let marker: String = trimmed.chars().take_while(|c| *c == '`' || *c == '~').collect();
        if marker.len() >= 3 && marker.chars().all(|c| c == marker.chars().next().unwrap_or('`')) {
            match &fence {
                Some(open) if marker.starts_with(open.as_str()) => fence = None,
                None => fence = Some(marker),
                _ => {}
            }
            out.push_str(line);
            continue;
        }
        if fence.is_some() {
            out.push_str(line);
        } else {
            convert_line(line, dir, index, &mut out);
        }
    }
    out
}

/// Met un dossier (coffre Obsidian, dossier de notes) dans un ZIP sans compression, sans ses
/// dossiers cachés ni ses liens symboliques. Les chemins sont relatifs au dossier.
pub fn zip_folder<W: Write + Seek>(dir: &Path, out: W) -> std::io::Result<W> {
    let mut zip = zip::ZipWriter::new(out);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Stored)
        .large_file(true);
    let mut stack = vec![dir.to_path_buf()];
    while let Some(current) = stack.pop() {
        let mut entries: Vec<_> = std::fs::read_dir(&current)?.collect::<Result<_, _>>()?;
        entries.sort_by_key(|e| e.file_name());
        for entry in entries {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                continue;
            }
            let kind = entry.file_type()?;
            if kind.is_dir() {
                stack.push(entry.path());
            } else if kind.is_file() {
                let relative = entry
                    .path()
                    .strip_prefix(dir)
                    .map(|p| p.to_string_lossy().replace('\\', "/"))
                    .unwrap_or(name);
                zip.start_file(relative, options).map_err(std::io::Error::other)?;
                std::io::copy(&mut std::fs::File::open(entry.path())?, &mut zip)?;
            }
        }
    }
    zip.finish().map_err(std::io::Error::other)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index() -> VaultIndex {
        let paths: Vec<String> = [
            "Accueil.md",
            "Projets/Atlas.md",
            "Archives/Atlas.md",
            "Projets/Notes de réunion.md",
            "pièces/schéma (v2).png",
            "pièces/devis.pdf",
        ]
        .iter()
        .map(|p| (*p).to_owned())
        .collect();
        VaultIndex::new(&paths)
    }

    #[test]
    fn en_tete_yaml_retire() {
        assert_eq!(strip_front_matter("---\ntags: [a]\n---\n# Titre\n"), "# Titre\n");
        assert_eq!(strip_front_matter("# Titre\n---\n"), "# Titre\n---\n");
        assert_eq!(strip_front_matter("---\npas fermé\n"), "---\npas fermé\n");
    }

    #[test]
    fn liens_obsidian_en_markdown() {
        let index = index();
        let text = "Voir [[Atlas]], [[Notes de réunion|la réunion]] et [[Atlas#Budget]].\n";
        assert_eq!(
            prepare(text, "Accueil.md", &index),
            "Voir [Atlas](Projets/Atlas.md), [la réunion](Projets/Notes%20de%20r%C3%A9union.md) \
             et [Atlas > Budget](Projets/Atlas.md).\n"
        );
        // Depuis un sous-dossier : relatif, par le chemin complet si donné.
        assert_eq!(
            prepare("[[Archives/Atlas]] [[Accueil]]", "Projets/Atlas.md", &index),
            "[Atlas](../Archives/Atlas.md) [Accueil](../Accueil.md)"
        );
    }

    #[test]
    fn integrations_et_liens_absents() {
        let index = index();
        assert_eq!(
            prepare(
                "![[schéma (v2).png|300]] ![[devis.pdf]] ![[Atlas]]",
                "Accueil.md",
                &index
            ),
            "![schéma (v2).png](pi%C3%A8ces/sch%C3%A9ma%20%28v2%29.png) \
             ![devis.pdf](pi%C3%A8ces/devis.pdf) [Atlas](Projets/Atlas.md)"
        );
        assert_eq!(
            prepare("[[Inconnue|ici]] [[#Plus bas]]", "Accueil.md", &index),
            "ici Plus bas"
        );
    }

    #[test]
    fn code_intact() {
        let index = index();
        let text = "`[[Atlas]]` et [[Atlas]]\n```\n[[Atlas]]\n```\n";
        assert_eq!(
            prepare(text, "Accueil.md", &index),
            "`[[Atlas]]` et [Atlas](Projets/Atlas.md)\n```\n[[Atlas]]\n```\n"
        );
    }

    #[test]
    fn dossiers_caches() {
        assert!(is_hidden(".obsidian/app.json"));
        assert!(is_hidden("Notes/.trash/vieux.md"));
        assert!(!is_hidden("Notes/vieux.md"));
    }
}
