//! Transcription des notes vocales sur l'appareil (#322) : whisper.cpp (`whisper-rs`).
//!
//! - [`MODELS`] : modèles proposés (taille, empreinte SHA-256), téléchargés à la demande par
//!   l'application puis vérifiés ici ([`install`]) : un fichier incomplet ou altéré n'est jamais
//!   utilisé ;
//! - [`transcribe`] : son PCM 16 kHz mono (décodé par la WebView, Opus/WebM compris) →
//!   segments horodatés, avec progression et annulation. Rien ne quitte l'appareil.
//!
//! Sans Tauri ni réseau : testable seul.

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde::Serialize;
use sha2::{Digest, Sha256};
use whisper_rs::{FullParams, SamplingStrategy, WhisperContext, WhisperContextParameters};

/// Fréquence attendue par Whisper.
pub const SAMPLE_RATE: u32 = 16_000;

/// Modèle Whisper téléchargeable (format ggml de whisper.cpp).
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub id: &'static str,
    pub file: &'static str,
    pub size: u64,
    #[serde(skip)]
    pub sha256: &'static str,
}

/// Modèles multilingues (français, anglais, serbe…), du plus léger au plus précis.
/// Source : <https://huggingface.co/ggerganov/whisper.cpp> (empreintes des fichiers LFS).
pub const MODELS: &[Model] = &[
    Model {
        id: "tiny",
        file: "ggml-tiny.bin",
        size: 77_691_713,
        sha256: "be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21",
    },
    Model {
        id: "base",
        file: "ggml-base.bin",
        size: 147_951_465,
        sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
    },
    Model {
        id: "small",
        file: "ggml-small.bin",
        size: 487_601_967,
        sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
    },
];

/// Adresse de téléchargement d'un modèle.
pub fn model_url(model: &Model) -> String {
    format!(
        "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/{}",
        model.file
    )
}

pub fn model(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

/// Chemin du modèle dans le dossier des modèles.
pub fn model_path(dir: &Path, model: &Model) -> PathBuf {
    dir.join(model.file)
}

/// Fichier en cours de téléchargement (jamais lu par whisper.cpp).
pub fn partial_path(dir: &Path, model: &Model) -> PathBuf {
    dir.join(format!("{}.partiel", model.file))
}

/// Modèle présent et complet (taille attendue ; l'empreinte a été vérifiée à l'installation).
pub fn installed(dir: &Path, model: &Model) -> bool {
    std::fs::metadata(model_path(dir, model)).is_ok_and(|m| m.len() == model.size)
}

#[derive(Debug, thiserror::Error)]
pub enum TranscribeError {
    #[error("modèle inconnu : {0}")]
    UnknownModel(String),
    #[error("modèle absent : téléchargez-le d'abord")]
    ModelMissing,
    #[error("modèle incomplet ou altéré (empreinte différente)")]
    Corrupt,
    #[error("aucun son à transcrire")]
    NoAudio,
    #[error("transcription annulée")]
    Cancelled,
    #[error("lecture ou écriture : {0}")]
    Io(#[from] std::io::Error),
    #[error("whisper.cpp : {0}")]
    Whisper(String),
}

pub type Result<T> = std::result::Result<T, TranscribeError>;

fn sha256_of(path: &Path) -> std::io::Result<String> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}

/// Vérifie le fichier téléchargé (taille et SHA-256) puis l'installe ; un fichier altéré est
/// effacé et refusé.
pub fn install(dir: &Path, model: &Model) -> Result<PathBuf> {
    let partial = partial_path(dir, model);
    let size = std::fs::metadata(&partial)?.len();
    if size != model.size || sha256_of(&partial)? != model.sha256 {
        let _ = std::fs::remove_file(&partial);
        return Err(TranscribeError::Corrupt);
    }
    let target = model_path(dir, model);
    std::fs::rename(&partial, &target)?;
    Ok(target)
}

/// Phrase transcrite, avec son début et sa fin dans le son (millisecondes).
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Segment {
    pub start: u64,
    pub end: u64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Transcript {
    /// Langue utilisée (choisie, ou détectée : `fr`, `en`, `sr`…).
    pub language: String,
    pub segments: Vec<Segment>,
}

pub struct Options<'a> {
    /// `None` : langue détectée.
    pub language: Option<&'a str>,
    /// Fils de calcul ; 0 : selon le processeur.
    pub threads: usize,
    pub cancel: Arc<AtomicBool>,
    /// Avancement, de 0 à 100.
    pub progress: Box<dyn FnMut(i32) + Send>,
}

/// Langues proposées ; `None` (détection) pour toute autre valeur.
pub fn language(code: &str) -> Option<&'static str> {
    ["fr", "en", "sr"].into_iter().find(|l| *l == code)
}

/// Ce que whisper.cpp appelle pour savoir s'il doit s'arrêter : vrai dès que `cancel` est levé.
///
/// Toujours rendu **en boîte** (`Box<dyn FnMut() -> bool>`), jamais comme une fermeture nue :
/// `set_abort_callback_safe` de whisper-rs 0.16.0 range la fermeture dans une
/// `Box<Box<dyn FnMut() -> bool>>`, mais la relit comme si c'était la fermeture elle-même. Avec
/// une fermeture nue, whisper.cpp lit donc un octet voisin du tas à la place du drapeau : il se
/// croit annulé à la fin du premier encodage et rend l'erreur -6 (« failed to encode »), selon
/// la mémoire du moment. Une fermeture déjà en boîte a exactement le type rangé : la relecture
/// est alors juste, avec cette version comme avec une version corrigée.
fn abort_callback(cancel: Arc<AtomicBool>) -> Box<dyn FnMut() -> bool> {
    Box::new(move || cancel.load(Ordering::Relaxed))
}

/// Transcrit un son PCM 16 kHz mono (`-1.0` à `1.0`) avec le modèle installé.
pub fn transcribe(dir: &Path, model: &Model, pcm: &[f32], options: Options<'_>) -> Result<Transcript> {
    if pcm.len() < SAMPLE_RATE as usize / 10 {
        return Err(TranscribeError::NoAudio);
    }
    if !installed(dir, model) {
        return Err(TranscribeError::ModelMissing);
    }
    let whisper = |e: whisper_rs::WhisperError| TranscribeError::Whisper(e.to_string());
    let path = model_path(dir, model);
    let context = WhisperContext::new_with_params(&path, WhisperContextParameters::default()).map_err(whisper)?;
    let mut state = context.create_state().map_err(whisper)?;

    let mut params = FullParams::new(SamplingStrategy::Greedy { best_of: 1 });
    let threads = if options.threads == 0 {
        std::thread::available_parallelism().map_or(4, |n| n.get().min(8))
    } else {
        options.threads
    };
    params.set_n_threads(threads as i32);
    params.set_language(Some(options.language.unwrap_or("auto")));
    params.set_translate(false);
    params.set_print_special(false);
    params.set_print_progress(false);
    params.set_print_realtime(false);
    params.set_print_timestamps(false);
    params.set_suppress_blank(true);
    params.set_progress_callback_safe(options.progress);
    params.set_abort_callback_safe(abort_callback(options.cancel.clone()));

    let result = state.full(params, pcm);
    if options.cancel.load(Ordering::Relaxed) {
        return Err(TranscribeError::Cancelled);
    }
    result.map_err(whisper)?;

    let detected = whisper_rs::get_lang_str(state.full_lang_id_from_state())
        .unwrap_or("")
        .to_owned();
    let segments = state
        .as_iter()
        .filter_map(|segment| {
            let text = segment.to_str_lossy().ok()?.trim().to_owned();
            // Horodatages en centièmes de seconde.
            (!text.is_empty()).then(|| Segment {
                start: segment.start_timestamp().max(0) as u64 * 10,
                end: segment.end_timestamp().max(0) as u64 * 10,
                text,
            })
        })
        .collect();
    Ok(Transcript {
        language: options.language.map(str::to_owned).unwrap_or(detected),
        segments,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tiny_model() -> Model {
        Model {
            id: "test",
            file: "test.bin",
            size: 5,
            // SHA-256 de « hello ».
            sha256: "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824",
        }
    }

    #[test]
    fn catalogue() {
        assert_eq!(MODELS.len(), 3);
        for m in MODELS {
            assert_eq!(m.sha256.len(), 64);
            assert!(model_url(m).starts_with("https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-"));
        }
        assert_eq!(model("base").map(|m| m.file), Some("ggml-base.bin"));
        assert!(model("../etc").is_none());
        assert_eq!(language("fr"), Some("fr"));
        assert_eq!(language("auto"), None);
    }

    #[test]
    fn installation_verifiee() {
        let dir = tempfile::tempdir().unwrap();
        let model = tiny_model();
        std::fs::write(partial_path(dir.path(), &model), b"hello").unwrap();
        assert!(!installed(dir.path(), &model));
        install(dir.path(), &model).unwrap();
        assert!(installed(dir.path(), &model));
        assert!(!partial_path(dir.path(), &model).exists());

        // Altéré : refusé et effacé, jamais installé.
        let other = Model {
            file: "autre.bin",
            ..model
        };
        std::fs::write(partial_path(dir.path(), &other), b"hellO").unwrap();
        assert!(matches!(install(dir.path(), &other), Err(TranscribeError::Corrupt)));
        assert!(!partial_path(dir.path(), &other).exists());
        assert!(!installed(dir.path(), &other));
    }

    #[test]
    fn refus_avant_whisper() {
        let dir = tempfile::tempdir().unwrap();
        let options = || Options {
            language: None,
            threads: 1,
            cancel: Arc::default(),
            progress: Box::new(|_| {}),
        };
        let model = &MODELS[0];
        assert!(matches!(
            transcribe(dir.path(), model, &[], options()),
            Err(TranscribeError::NoAudio)
        ));
        assert!(matches!(
            transcribe(dir.path(), model, &vec![0.0; 16_000], options()),
            Err(TranscribeError::ModelMissing)
        ));
    }

    /// Bout à bout, à lancer à la main : `INKOI_WHISPER_DIR=<dossier avec ggml-tiny.bin.partiel
    /// et voix.f32 (PCM 16 kHz mono)> cargo test -p inkoi-transcribe -- --ignored`.
    #[test]
    #[ignore]
    fn transcription_reelle() {
        let dir = PathBuf::from(std::env::var("INKOI_WHISPER_DIR").unwrap());
        let model = model("tiny").unwrap();
        if !installed(&dir, model) {
            install(&dir, model).unwrap();
        }
        let bytes = std::fs::read(dir.join("voix.f32")).unwrap();
        let pcm: Vec<f32> = bytes
            .as_chunks::<4>()
            .0
            .iter()
            .map(|b| f32::from_le_bytes(*b))
            .collect();
        let steps = Arc::new(std::sync::Mutex::new(Vec::new()));
        let seen = steps.clone();
        let transcript = transcribe(
            &dir,
            model,
            &pcm,
            Options {
                language: None,
                threads: 0,
                cancel: Arc::default(),
                progress: Box::new(move |p| seen.lock().unwrap().push(p)),
            },
        )
        .unwrap();
        println!("{transcript:#?} {:?}", steps.lock().unwrap());
        assert_eq!(transcript.language, "fr");
        let text = transcript
            .segments
            .iter()
            .map(|s| s.text.as_str())
            .collect::<Vec<_>>()
            .join(" ");
        assert!(text.to_lowercase().contains("note vocale"), "{text}");
        assert!(transcript.segments[0].start < transcript.segments[0].end);
    }
}
