//! Relit des signatures de mise à jour comme le fera l'application installée (`release.yml`,
//! docs/SIGNATURE.md) :
//!
//! `cargo run -p bestiaire-updater --example verifier_signatures -- <clé publique> <fichier>…`
//!
//! La signature de chaque fichier est lue à côté (`<fichier>.sig`). Échoue à la moindre signature
//! absente ou refusée, et s'il n'y a rien à vérifier.

use std::path::Path;
use std::process::ExitCode;

fn check(key: &str, path: &str) -> Result<(), String> {
    let name = Path::new(path)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("nom de fichier illisible")?;
    let data = std::fs::read(path).map_err(|e| e.to_string())?;
    let signature = std::fs::read_to_string(format!("{path}.sig")).map_err(|e| format!("{name}.sig : {e}"))?;
    bestiaire_updater::verify_signature(&data, &signature, key, name).map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    let mut args = std::env::args().skip(1);
    let key = args.next().map(std::fs::read_to_string);
    let files: Vec<String> = args.collect();
    let Some(Ok(key)) = key else {
        eprintln!("clé publique illisible");
        return ExitCode::FAILURE;
    };
    if files.is_empty() {
        eprintln!("aucun fichier à vérifier");
        return ExitCode::FAILURE;
    }
    let mut code = ExitCode::SUCCESS;
    for path in &files {
        match check(&key, path) {
            Ok(()) => println!("signature valide : {path}"),
            Err(e) => {
                eprintln!("signature refusée : {path} : {e}");
                code = ExitCode::FAILURE;
            }
        }
    }
    code
}
