//! Déplacer le coffre quand l'outil de synchronisation n'a pas téléchargé tous ses fichiers (#662).
//!
//! Suite de #659 : un outil réglé « à la demande » laisse des fichiers à leur taille, faits de
//! zéros. Le déplacement (M2.5) les tenait pour lus : il les copiait, puis effaçait l'ancien
//! dossier sur la foi de ces doubles faits de zéros, ou écrivait par-dessus dans le nouveau.
//!
//! Deux appareils, le Mac (qui déplace) et le PC (dont les fichiers ne sont pas téléchargés sur
//! le Mac) : fiche, espaces, un journal, deux versions de pages, et une pièce jointe selon l'essai.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use inkoi_core::{NewPage, NewSpace, PageKind, PagePatch, SqliteStore};
use inkoi_sync::adopt::{self, Adopted};
use inkoi_sync::relocate::{
    complete_vault, copy_vault, remove_vault, uncovered_files, Completed, CopyHooks, CopyStep, STAGING_PREFIX,
};
use inkoi_sync::{create_vault, is_vault, read_header, sync, SyncError, SyncOptions, SyncReport, Vault};
use serde_json::json;
use tempfile::TempDir;

const PASSPHRASE: &str = "cheval correct agrafe";
const ATTACHMENT: &str = "0123456789abcdef0123456789abcdef.png";

struct Device {
    id: String,
    store: Mutex<SqliteStore>,
    vault: Vault,
    attachments: TempDir,
}

impl Device {
    fn new(n: u64, vault: Vault) -> Self {
        Self {
            id: format!("{n:032x}"),
            store: Mutex::new(SqliteStore::open_in_memory().unwrap()),
            vault,
            attachments: TempDir::new().unwrap(),
        }
    }

    fn options<'a>(&'a self, root: &'a Path) -> SyncOptions<'a> {
        SyncOptions {
            root,
            vault: &self.vault,
            device: &self.id,
            device_name: "Appareil de test",
            attachments: Some(self.attachments.path()),
        }
    }

    fn sync(&self, root: &Path) -> SyncReport {
        sync(&self.store, &self.options(root)).unwrap()
    }

    fn create(&self, title: &str, kind: PageKind, content: serde_json::Value) -> String {
        let store = self.store.lock().unwrap();
        let page = store
            .create_page(NewPage {
                parent_id: None,
                title: title.into(),
                icon: None,
                kind,
            })
            .unwrap();
        tick();
        store
            .update_page(
                &page.id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
        page.id
    }

    fn edit(&self, id: &str, content: serde_json::Value) {
        tick();
        self.store
            .lock()
            .unwrap()
            .update_page(
                id,
                PagePatch {
                    content: Some(content),
                    ..Default::default()
                },
            )
            .unwrap();
    }

    fn id_of(&self, title: &str) -> String {
        let (id, ..) = self.pages().into_iter().find(|(_, t, _)| t == title).unwrap();
        id
    }

    fn pages(&self) -> Vec<(String, String, serde_json::Value)> {
        let store = self.store.lock().unwrap();
        let mut pages: Vec<_> = store
            .list_pages()
            .unwrap()
            .into_iter()
            .map(|s| {
                let page = store.get_page(&s.id).unwrap();
                (page.id, page.title, page.content)
            })
            .collect();
        pages.sort_by(|a, b| a.0.cmp(&b.0));
        pages
    }

    fn content(&self, title: &str) -> serde_json::Value {
        let (_, _, content) = self.pages().into_iter().find(|(_, t, _)| t == title).unwrap();
        content
    }

    /// Fichier de la version de la page `id` publiée par cet appareil.
    fn page_file(&self, root: &Path, id: &str) -> PathBuf {
        root.join("devices")
            .join(&self.id)
            .join("pages")
            .join(format!("{}.enc", self.vault.file_name("page", id)))
    }
}

fn tick() {
    std::thread::sleep(Duration::from_millis(5));
}

fn doc(text: &str) -> serde_json::Value {
    json!({ "type": "doc", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": text }] }] })
}

/// Le Mac et le PC reliés au coffre `<dossier>/Inkoi`, à jour l'un de l'autre. Le PC a publié sa
/// fiche, ses espaces, deux versions de pages et le journal d'un document ; avec `attachment`,
/// une pièce jointe aussi, que le Mac a reçue.
fn setup(attachment: bool) -> (TempDir, PathBuf, Device, Device) {
    let dir = TempDir::new().unwrap();
    let root = dir.path().join("Inkoi");
    let vault = create_vault(&root, PASSPHRASE, true).unwrap();
    let key = vault.master_key();
    let header = read_header(&root).unwrap().unwrap();
    let mac = Device::new(1, vault);
    let pc = Device::new(2, Vault::from_key(&header, &key).unwrap());
    mac.create("Courses", PageKind::Spreadsheet, json!({ "v": "pain" }));
    pc.store
        .lock()
        .unwrap()
        .create_space(NewSpace {
            name: "Travail".into(),
            ..NewSpace::default()
        })
        .unwrap();
    pc.create("Budget", PageKind::Spreadsheet, json!({ "v": 12 }));
    let notes = pc.create("Notes", PageKind::Document, doc("premier paragraphe"));
    pc.store.lock().unwrap().doc_state(&notes).unwrap();
    if attachment {
        std::fs::write(pc.attachments.path().join(ATTACHMENT), b"image").unwrap();
    }
    for _ in 0..3 {
        pc.sync(&root);
        mac.sync(&root);
    }
    assert_eq!(mac.pages(), pc.pages());
    assert_eq!(mac.pages().len(), 3);
    (dir, root, mac, pc)
}

fn files(dir: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if entry.file_type().unwrap().is_dir() {
            found.extend(files(&entry.path()));
        } else {
            found.push(entry.path());
        }
    }
    found.sort();
    found
}

/// Les fichiers que le PC a déposés dans `root` : ceux de son dossier (fiche, espaces, un journal,
/// deux versions de pages) et, avec `attachment`, sa pièce jointe.
fn pc_files(root: &Path, pc: &Device, attachment: bool) -> Vec<PathBuf> {
    let mut found = files(&root.join("devices").join(&pc.id));
    let names: Vec<String> = found.iter().map(|p| p.display().to_string()).collect();
    assert_eq!(found.len(), 5, "{names:?}");
    for name in ["device.enc", "spaces.enc"] {
        assert!(found.iter().any(|f| f.ends_with(name)), "{names:?}");
    }
    if attachment {
        let attachments = files(&root.join("attachments"));
        assert_eq!(attachments.len(), 1);
        found.extend(attachments);
    }
    found
}

fn modified(path: &Path) -> std::time::SystemTime {
    path.metadata().unwrap().modified().unwrap()
}

fn set_modified(path: &Path, date: std::time::SystemTime) {
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(date)
        .unwrap();
}

/// Ce que laisse l'outil de synchronisation : chaque fichier à sa taille et à sa date, rien que
/// des zéros. Rend les vrais octets, pour les « télécharger » ensuite.
fn blank(paths: &[PathBuf]) -> Vec<(PathBuf, Vec<u8>)> {
    paths
        .iter()
        .map(|path| {
            let bytes = std::fs::read(path).unwrap();
            assert!(!bytes.is_empty(), "{}", path.display());
            let date = modified(path);
            std::fs::write(path, vec![0u8; bytes.len()]).unwrap();
            set_modified(path, date);
            (path.clone(), bytes)
        })
        .collect()
}

/// L'outil de synchronisation télécharge les fichiers : leurs vrais octets, à leur date.
fn download(saved: &[(PathBuf, Vec<u8>)]) {
    for (path, bytes) in saved {
        let date = modified(path);
        std::fs::write(path, bytes).unwrap();
        set_modified(path, date);
    }
}

/// Décale la date de fichiers, en secondes (négatif : plus anciens).
fn shift(paths: &[PathBuf], seconds: i64) {
    for path in paths {
        let gap = Duration::from_secs(seconds.unsigned_abs());
        let date = modified(path);
        set_modified(path, if seconds < 0 { date - gap } else { date + gap });
    }
}

/// Les mêmes chemins, dans un autre dossier du coffre.
fn within(paths: &[PathBuf], from: &Path, to: &Path) -> Vec<PathBuf> {
    paths
        .iter()
        .map(|path| to.join(path.strip_prefix(from).unwrap()))
        .collect()
}

/// Tous les fichiers d'un dossier : chemin relatif, contenu.
fn tree(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    files(root)
        .into_iter()
        .map(|path| {
            (
                path.strip_prefix(root).unwrap().to_path_buf(),
                std::fs::read(&path).unwrap(),
            )
        })
        .collect()
}

/// Le dossier recopié octet pour octet, aux mêmes dates : ce que fait un outil de synchronisation
/// qui déplace le dossier, ou une copie d'avant cette correction (les zéros compris).
fn raw_copy(from: &Path, to: &Path) {
    for path in files(from) {
        let target = to.join(path.strip_prefix(from).unwrap());
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::copy(&path, &target).unwrap();
        set_modified(&target, modified(&path));
    }
}

fn copy(source: &Path, dest: &Path, vault: &Vault) -> inkoi_sync::Result<inkoi_sync::relocate::CopyReport> {
    copy_vault(source, dest, vault, &CopyHooks::default())
}

fn remove(old: &Path, new: &Path, vault: &Vault) -> inkoi_sync::Result<inkoi_sync::relocate::Removed> {
    remove_vault(old, new, vault, &CopyHooks::default())
}

/// Aucun dossier d'attente d'une copie n'est resté à côté de la destination.
fn no_staging(parent: &Path) -> bool {
    std::fs::read_dir(parent)
        .unwrap()
        .flatten()
        .all(|e| !e.file_name().to_string_lossy().starts_with(STAGING_PREFIX))
}

/// Changer de dossier, dans l'ordre de l'application (`relocate_vault`, `switch_folder`). Rend
/// aussi le nombre de pages qui attendent une version non téléchargée (`Adoption::pending`).
fn relink(device: &Device, current: &Path, new: &Path) -> (Completed, Adopted, u64) {
    let completed = complete_vault(current, new, &device.vault, &CopyHooks::default()).unwrap();
    if !completed.source_missing {
        let options = SyncOptions {
            attachments: None,
            ..device.options(current)
        };
        inkoi_sync::absorb_journals(&device.store, &options).unwrap();
    }
    adopt::heal_own_journals(&device.store, new, &device.vault, &device.id, &|_| {}).unwrap();
    let adoption = adopt::plan(&device.store, new, &device.vault, &device.id).unwrap();
    let adopted = device
        .store
        .lock()
        .unwrap()
        .transaction(|store| adoption.apply(store))
        .unwrap();
    (completed, adopted, adoption.pending())
}

/// Cas 1 de #662, sans puis avec pièce jointe : les fichiers du PC ne sont pas téléchargés dans
/// l'ancien dossier. Le Mac déplace le coffre et fait retirer l'ancien dossier : rien n'y est
/// effacé, la copie est refusée avant d'être mise en place, et le dit. Un double fait de zéros
/// (copie d'avant la correction) ne couvre rien non plus. Une fois les fichiers téléchargés, la
/// copie puis l'effacement aboutissent.
#[test]
fn deplacer_n_efface_pas_des_fichiers_non_telecharges() {
    for attachment in [false, true] {
        let (dir, root, mac, pc) = setup(attachment);
        let dest = dir.path().join("Ailleurs");
        let hollow = pc_files(&root, &pc, attachment);
        let saved = blank(&hollow);
        let before = tree(&root);

        // Le parcours de l'application : copier, puis retirer l'ancien dossier.
        let copied = copy(&root, &dest, &mac.vault);
        if copied.is_ok() {
            let _ = remove(&root, &dest, &mac.vault);
        }
        assert_eq!(
            tree(&root).keys().collect::<Vec<_>>(),
            before.keys().collect::<Vec<_>>(),
            "pièce jointe : {attachment} ; aucun fichier de l'ancien dossier n'est effacé"
        );
        assert_eq!(tree(&root), before, "pièce jointe : {attachment}");
        // La copie est refusée, rien n'est mis en place ni laissé à côté.
        assert!(
            matches!(&copied, Err(SyncError::NotDownloaded(found)) if found.total == hollow.len()),
            "pièce jointe : {attachment} ; {copied:?}"
        );
        let Err(SyncError::NotDownloaded(found)) = copied else {
            unreachable!()
        };
        assert_eq!(found.sample.len(), hollow.len());
        assert!(found.sample.iter().all(|path| root.join(path).is_file()), "{found:?}");
        assert!(!dest.exists());
        assert!(no_staging(dir.path()));

        // Une copie faite avant cette correction : les mêmes zéros, aux mêmes dates, puis à des
        // dates plus récentes (support qui ne garde pas les dates). Rien n'est retiré, rien n'est
        // écrit dans le nouveau dossier, et l'en-tête de l'ancien n'est pas mis de côté.
        raw_copy(&root, &dest);
        let doubles = within(&hollow, &root, &dest);
        for later in [false, true] {
            if later {
                shift(&doubles, 10);
            }
            let copy_before = tree(&dest);
            let uncovered = uncovered_files(&root, &dest, &mac.vault).unwrap();
            assert_eq!(
                (uncovered.total, uncovered.not_downloaded),
                (hollow.len(), hollow.len()),
                "pièce jointe : {attachment}, dates plus récentes : {later} ; {uncovered:?}"
            );
            let refused = remove(&root, &dest, &mac.vault);
            assert!(
                matches!(&refused, Err(SyncError::FolderNotDownloaded(found)) if found.total == hollow.len()),
                "pièce jointe : {attachment}, dates plus récentes : {later} ; {refused:?}"
            );
            assert_eq!(tree(&root), before);
            assert_eq!(tree(&dest), copy_before);
            assert!(is_vault(&root));
        }

        // Les vrais octets arrivent dans l'ancien dossier. Le double du nouveau est toujours fait
        // de zéros : il ne couvre rien, et il n'est pas réparé depuis l'ancien dossier.
        download(&saved);
        let real = tree(&root);
        let copy_before = tree(&dest);
        let refused = remove(&root, &dest, &mac.vault);
        assert!(
            matches!(&refused, Err(SyncError::FolderNotDownloaded(found)) if found.total == hollow.len()),
            "pièce jointe : {attachment} ; {refused:?}"
        );
        assert_eq!(tree(&root), real);
        assert_eq!(tree(&dest), copy_before);

        // Le parcours complet, tout étant téléchargé : copie, puis effacement.
        std::fs::remove_dir_all(&dest).unwrap();
        let report = copy(&root, &dest, &mac.vault).unwrap();
        assert_eq!(report.files as usize, real.len());
        assert_eq!(tree(&dest), real);
        assert_eq!(uncovered_files(&root, &dest, &mac.vault).unwrap().total, 0);
        let removed = remove(&root, &dest, &mac.vault).unwrap();
        assert_eq!((removed.files as usize, removed.repaired), (real.len(), 0));
        assert!(!root.exists());
        // Dans le nouveau dossier, tout se lit et rien n'est à republier.
        for device in [&mac, &pc] {
            let report = device.sync(&dest);
            assert_eq!(
                (report.not_downloaded, report.unreadable, report.sent, report.docs_sent),
                (0, 0, 0, 0),
                "{report:?}"
            );
        }
        assert_eq!(mac.pages(), pc.pages());
    }
}

/// Une lecture que le système refuse à la copie reste une erreur du système, pas un fichier non
/// téléchargé : seuls des zéros, ou ce que le système dit sans données, le sont.
#[test]
fn un_fichier_abime_se_copie_et_ne_passe_pas_pour_non_telecharge() {
    let (dir, root, mac, pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    // Un fichier abîmé (pas fait de zéros), un fichier vide, un fichier dont seul le début est
    // fait de zéros : ils se copient tels quels, comme avant.
    let files = pc_files(&root, &pc, true);
    let mut bytes = std::fs::read(&files[0]).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0xff;
    std::fs::write(&files[0], &bytes).unwrap();
    std::fs::write(&files[1], b"").unwrap();
    let mut bytes = std::fs::read(&files[2]).unwrap();
    let last = bytes.len() - 1;
    bytes[..last].fill(0);
    std::fs::write(&files[2], &bytes).unwrap();
    let before = tree(&root);
    let report = copy(&root, &dest, &mac.vault).unwrap();
    assert_eq!(report.files as usize, before.len());
    assert_eq!(tree(&dest), before);
}

/// Cas 2 de #662, complétion : le nouveau dossier contient déjà le coffre, les fichiers du PC y
/// sont creux. Rien n'y est réécrit depuis l'ancien dossier (fiche, espaces, versions de pages),
/// que leurs dates soient les mêmes ou plus anciennes ; le fichier de journal creux n'est pas
/// compté « abîmé » ; tout est compté à part.
#[test]
fn completer_n_ecrit_pas_par_dessus_un_fichier_non_telecharge() {
    for older in [false, true] {
        let (dir, root, mac, pc) = setup(true);
        let dest = dir.path().join("Ailleurs");
        raw_copy(&root, &dest);
        let hollow = within(&pc_files(&root, &pc, true), &root, &dest);
        blank(&hollow);
        if older {
            shift(&hollow, -10);
        }
        let before = tree(&dest);
        let completed = complete_vault(&root, &dest, &mac.vault, &CopyHooks::default()).unwrap();
        assert_eq!(tree(&dest), before, "dates plus anciennes : {older}");
        assert_eq!(
            (completed.files, completed.damaged, completed.unreadable),
            (0, 0, 0),
            "dates plus anciennes : {older} ; {completed:?}"
        );
        // Fiche, espaces, deux versions de pages et le fichier du journal. La pièce jointe, de la
        // même taille, n'est pas relue : elle n'est ni remplacée ni comptée.
        assert_eq!(
            completed.not_downloaded, 5,
            "dates plus anciennes : {older} ; {completed:?}"
        );
        assert!(no_temporary(&dest));
    }
}

fn no_temporary(root: &Path) -> bool {
    files(root)
        .iter()
        .all(|path| !path.file_name().unwrap().to_string_lossy().ends_with(".tmp"))
}

/// Complétion, dans l'autre sens : un fichier creux de l'ancien dossier que le nouveau n'a pas
/// n'y est pas recopié (des zéros y passeraient pour le fichier lui-même). Il est compté, et
/// recopié une fois téléchargé.
#[test]
fn completer_ne_recopie_pas_des_zeros() {
    let (dir, root, mac, pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    // Après la copie, le PC publie dans l'ancien dossier une page, une modification du document
    // et une pièce jointe : le nouveau dossier ne les a pas.
    let known = files(&root);
    let later = pc.create("Devis", PageKind::Spreadsheet, json!({ "v": 3 }));
    std::fs::write(pc.attachments.path().join(ATTACHMENT.replace('0', "f")), b"autre image").unwrap();
    tick();
    pc.sync(&root);
    let added: Vec<PathBuf> = files(&root).into_iter().filter(|f| !known.contains(f)).collect();
    assert!(added.contains(&pc.page_file(&root, &later)));
    assert_eq!(added.len(), 2, "{added:?}");
    let saved = blank(&added);
    let before = tree(&dest);

    let completed = complete_vault(&root, &dest, &mac.vault, &CopyHooks::default()).unwrap();
    assert_eq!(completed.not_downloaded, 2, "{completed:?}");
    assert_eq!(completed.unreadable, 0, "{completed:?}");
    let after = tree(&dest);
    for path in within(&added, &root, &dest) {
        assert!(!path.exists(), "{}", path.display());
    }
    // Seule la fiche du PC, réécrite par son passage, a été reprise.
    assert_eq!(after.len(), before.len());
    assert_eq!(completed.files, 1, "{completed:?}");
    assert!(no_temporary(&dest));

    download(&saved);
    let completed = complete_vault(&root, &dest, &mac.vault, &CopyHooks::default()).unwrap();
    assert_eq!((completed.files, completed.not_downloaded), (2, 0), "{completed:?}");
    for (path, bytes) in &saved {
        let copied = dest.join(path.strip_prefix(&root).unwrap());
        assert_eq!(&std::fs::read(copied).unwrap(), bytes);
    }
}

/// Cas 2 de #662, retrait : la pièce jointe du nouveau dossier n'est pas téléchargée. L'ancien
/// dossier n'est pas retiré, et elle n'est pas « réparée » depuis l'ancien : le refus arrive avant
/// toute écriture. Une fois téléchargée, le retrait aboutit, sans réparation.
#[test]
fn le_retrait_ne_repare_pas_une_piece_jointe_non_telechargee() {
    let (dir, root, mac, _pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    let saved = blank(&files(&dest.join("attachments")));
    let (old, new) = (tree(&root), tree(&dest));

    let refused = remove(&root, &dest, &mac.vault);
    assert_eq!(
        tree(&dest),
        new,
        "la pièce jointe du nouveau dossier n'est pas réécrite"
    );
    assert_eq!(tree(&root), old);
    assert!(
        matches!(&refused, Err(SyncError::FolderNotDownloaded(found)) if found.total == 1),
        "{refused:?}"
    );
    assert!(is_vault(&root));

    download(&saved);
    let removed = remove(&root, &dest, &mac.vault).unwrap();
    assert_eq!(removed.repaired, 0);
    assert!(!root.exists());
}

/// Le refus pour fichiers non téléchargés passe avant toute réparation : une pièce jointe abîmée
/// du nouveau dossier n'est réparée (une écriture) que si le retrait peut aller au bout.
#[test]
fn le_refus_precede_la_reparation_d_une_piece_jointe_abimee() {
    let (dir, root, mac, pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    // Dans le nouveau dossier : la pièce jointe abîmée (réparable depuis l'ancien), et la fiche
    // du PC pas téléchargée.
    let attachment = files(&dest.join("attachments")).remove(0);
    let mut bytes = std::fs::read(&attachment).unwrap();
    let last = bytes.len() - 1;
    bytes[last] ^= 0xff;
    std::fs::write(&attachment, &bytes).unwrap();
    let card = dest.join("devices").join(&pc.id).join("device.enc");
    let saved = blank(std::slice::from_ref(&card));
    let (old, new) = (tree(&root), tree(&dest));

    let refused = remove(&root, &dest, &mac.vault);
    assert!(
        matches!(&refused, Err(SyncError::FolderNotDownloaded(found)) if found.total == 1),
        "{refused:?}"
    );
    assert_eq!(tree(&dest), new, "aucune écriture avant le refus");
    assert_eq!(tree(&root), old);

    download(&saved);
    let removed = remove(&root, &dest, &mac.vault).unwrap();
    assert_eq!(removed.repaired, 1);
    assert!(!root.exists());
}

/// Cas 2 de #662, réalignement : les versions de pages du PC ne sont pas téléchargées dans le
/// nouveau dossier. Le Mac ne republie pas ces pages (sa version, rivale de celle qui n'est pas
/// arrivée, ferait un conflit) : elles attendent. Une fois les vrais octets arrivés, ils sont lus
/// au passage suivant, et la modification que le PC y a faite entre-temps arrive sans conflit.
#[test]
fn relier_ne_republie_pas_une_page_dont_la_version_n_est_pas_telechargee() {
    let (dir, root, mac, pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    // Le PC, déjà relié au nouveau dossier, y modifie une page : le Mac n'en voit que des zéros.
    let budget = pc.id_of("Budget");
    pc.edit(&budget, json!({ "v": 13 }));
    assert_eq!(pc.sync(&dest).sent, 1);
    let hollow = within(&pc_files(&root, &pc, true), &root, &dest);
    let saved = blank(&hollow);
    let before = tree(&dest);

    let (completed, adopted, pending) = relink(&mac, &root, &dest);
    assert_eq!(completed.files, 0, "{completed:?}");
    assert_eq!(adopted.pages, 0, "aucune page n'est marquée à publier : {adopted:?}");
    // Les deux pages dont la version du PC n'est pas téléchargée attendent.
    assert_eq!(pending, 2);
    assert_eq!(tree(&dest), before);

    // Tant que rien n'arrive : rien n'est publié à la place du PC, et rien n'est remplacé.
    for _ in 0..2 {
        let report = mac.sync(&dest);
        assert_eq!((report.sent, report.conflicts.len()), (0, 0), "{report:?}");
        assert!(report.not_downloaded > 0, "{report:?}");
        assert!(!mac.page_file(&dest, &budget).exists());
        for (path, bytes) in &saved {
            assert_eq!(
                std::fs::read(path).unwrap(),
                vec![0u8; bytes.len()],
                "{}",
                path.display()
            );
        }
    }
    assert_eq!(mac.content("Budget"), json!({ "v": 12 }));

    // Les vrais octets arrivent : lus au passage suivant, sans conflit ni republication.
    download(&saved);
    let report = mac.sync(&dest);
    assert_eq!(
        (
            report.not_downloaded,
            report.unreadable,
            report.sent,
            report.conflicts.len()
        ),
        (0, 0, 0, 0),
        "{report:?}"
    );
    assert_eq!(report.received, 1, "{report:?}");
    assert_eq!(mac.content("Budget"), json!({ "v": 13 }));
    assert_eq!(mac.pages().len(), 3, "aucune copie de conflit");
    pc.sync(&dest);
    assert_eq!(mac.pages(), pc.pages());
    assert!(!mac.page_file(&dest, &budget).exists());
}

/// Une page en attente est republiée si, une fois sa version téléchargée, le dossier n'a
/// toujours pas la dernière version connue ici (copie plus ancienne du coffre).
#[test]
fn une_page_en_attente_est_republiee_si_le_dossier_ne_l_a_pas() {
    let (dir, root, mac, pc) = setup(false);
    let dest = dir.path().join("Ailleurs");
    // Copie ancienne : le PC modifie ensuite la page dans le dossier courant, le Mac la reçoit.
    raw_copy(&root, &dest);
    let budget = pc.id_of("Budget");
    pc.edit(&budget, json!({ "v": 13 }));
    assert_eq!(pc.sync(&root).sent, 1);
    assert_eq!(mac.sync(&root).received, 1);
    // Dans la copie, la version (ancienne) du PC n'est pas téléchargée.
    let stale = pc.page_file(&dest, &budget);
    let saved = blank(std::slice::from_ref(&stale));

    let (completed, adopted, pending) = relink(&mac, &root, &dest);
    assert_eq!((adopted.pages, pending), (0, 1), "{adopted:?}");
    assert!(completed.not_downloaded >= 1, "{completed:?}");
    assert_eq!(std::fs::read(&stale).unwrap(), vec![0u8; saved[0].1.len()]);
    assert_eq!(mac.sync(&dest).sent, 0);
    assert!(!mac.page_file(&dest, &budget).exists());

    // Téléchargée, elle est plus ancienne que celle que le Mac connaît : il la republie, une fois.
    download(&saved);
    let report = mac.sync(&dest);
    assert_eq!((report.sent, report.conflicts.len()), (1, 0), "{report:?}");
    assert!(mac.page_file(&dest, &budget).exists());
    assert_eq!(mac.sync(&dest).sent, 0);
    // Un appareil qui n'a que ce dossier reçoit la modification.
    let header = read_header(&dest).unwrap().unwrap();
    let other = Device::new(3, Vault::from_key(&header, &mac.vault.master_key()).unwrap());
    other.sync(&dest);
    assert_eq!(other.content("Budget"), json!({ "v": 13 }));
}

/// La version de page de **cet** appareil faite de zéros dans le nouveau dossier reste traitée
/// comme un fichier abîmé (décision du 16 décembre 2026) : la page est republiée.
#[test]
fn la_version_de_cet_appareil_faite_de_zeros_est_republiee() {
    let (dir, root, mac, _pc) = setup(false);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    let courses = mac.id_of("Courses");
    let own = mac.page_file(&dest, &courses);
    blank(std::slice::from_ref(&own));
    let (_, adopted, pending) = relink(&mac, &root, &dest);
    assert_eq!((adopted.pages, pending), (1, 0), "{adopted:?}");
    assert_eq!(mac.sync(&dest).sent, 1);
    assert!(
        inkoi_sync::record::open_json::<serde_json::Value>(&mac.vault, "page", &std::fs::read(&own).unwrap()).is_ok()
    );
}

/// Une pièce jointe du nouveau dossier faite de zéros, à une autre taille que celle de l'ancien :
/// lue (les tailles diffèrent), elle n'est pas « refusée » pour autant, donc pas remplacée. Elle
/// est comptée.
#[test]
fn completer_ne_remplace_pas_une_piece_jointe_non_telechargee_d_une_autre_taille() {
    let (dir, root, mac, _pc) = setup(true);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    let attachment = files(&dest.join("attachments")).remove(0);
    let len = std::fs::read(&attachment).unwrap().len();
    std::fs::write(&attachment, vec![0u8; len + 16]).unwrap();
    let before = tree(&dest);
    let completed = complete_vault(&root, &dest, &mac.vault, &CopyHooks::default()).unwrap();
    assert_eq!(tree(&dest), before);
    assert_eq!((completed.files, completed.not_downloaded), (0, 1), "{completed:?}");
}

/// Un fichier que l'outil de synchronisation pose dans le nouveau dossier pendant la complétion,
/// sans l'avoir téléchargé : relu juste avant de prendre sa place, il n'est pas remplacé.
#[test]
fn un_fichier_non_telecharge_arrive_pendant_la_completion_n_est_pas_remplace() {
    let (dir, root, mac, pc) = setup(false);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    // Une page publiée après la copie : le nouveau dossier ne l'a pas, la complétion la reprend.
    let later = pc.create("Devis", PageKind::Spreadsheet, json!({ "v": 3 }));
    tick();
    pc.sync(&root);
    let (from, to) = (pc.page_file(&root, &later), pc.page_file(&dest, &later));
    let len = std::fs::read(&from).unwrap().len();
    assert!(!to.exists());
    // À la première copie contrôlée (avant le premier renommage), le fichier arrive, fait de zéros.
    let arrived = std::sync::atomic::AtomicBool::new(false);
    let step = |step: CopyStep| {
        if step == CopyStep::Copied && !arrived.swap(true, std::sync::atomic::Ordering::SeqCst) {
            std::fs::write(&to, vec![0u8; len]).unwrap();
        }
        Ok(())
    };
    let hooks = CopyHooks {
        step: &step,
        ..CopyHooks::default()
    };
    let completed = complete_vault(&root, &dest, &mac.vault, &hooks).unwrap();
    assert!(arrived.load(std::sync::atomic::Ordering::SeqCst));
    assert_eq!(std::fs::read(&to).unwrap(), vec![0u8; len]);
    assert_eq!(completed.not_downloaded, 1, "{completed:?}");
    assert!(no_temporary(&dest));
}

/// Le refus du retrait dit « pas téléchargé » pour chaque fichier qui ne l'est que d'un côté :
/// creux dans l'ancien dossier et absent du nouveau ; lisible dans l'ancien mais creux dans le
/// nouveau ; et un fichier du journal que le nouveau n'a pas, quand son journal y attend un
/// fichier non téléchargé (la suite n'est peut-être qu'en attente).
#[test]
fn le_retrait_dit_ce_qui_n_est_telecharge_que_d_un_cote() {
    let (dir, root, mac, pc) = setup(false);
    // Le PC écrit une seconde fois dans le journal de son document.
    let notes = pc.id_of("Notes");
    pc.edit(&notes, doc("premier paragraphe, puis un second"));
    assert_eq!(pc.sync(&root).docs_sent, 1);
    mac.sync(&root);
    let journal = files(&root.join("devices").join(&pc.id).join("docs"));
    assert_eq!(journal.len(), 2, "{journal:?}");
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);

    // Une version de page : creuse dans l'ancien dossier, absente du nouveau.
    let budget = pc.id_of("Budget");
    blank(std::slice::from_ref(&pc.page_file(&root, &budget)));
    std::fs::remove_file(pc.page_file(&dest, &budget)).unwrap();
    // Le journal, dans le nouveau dossier : premier fichier creux, second absent.
    let in_dest = within(&journal, &root, &dest);
    blank(&in_dest[..1]);
    std::fs::remove_file(&in_dest[1]).unwrap();
    let (old, new) = (tree(&root), tree(&dest));

    let uncovered = uncovered_files(&root, &dest, &mac.vault).unwrap();
    assert_eq!((uncovered.total, uncovered.not_downloaded), (3, 3), "{uncovered:?}");
    let refused = remove(&root, &dest, &mac.vault);
    assert!(
        matches!(&refused, Err(SyncError::FolderNotDownloaded(found)) if found.total == 3),
        "{refused:?}"
    );
    assert_eq!((tree(&root), tree(&dest)), (old, new));
}

/// Un fichier que le nouveau dossier n'a pas, sans rien de non téléchargé : le refus reste celui
/// d'avant (`FolderAhead`), et ne parle pas de téléchargement.
#[test]
fn un_fichier_absent_du_nouveau_dossier_reste_un_fichier_en_avance() {
    let (dir, root, mac, pc) = setup(false);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    std::fs::remove_file(pc.page_file(&dest, &pc.id_of("Budget"))).unwrap();
    let uncovered = uncovered_files(&root, &dest, &mac.vault).unwrap();
    assert_eq!((uncovered.total, uncovered.not_downloaded), (1, 0), "{uncovered:?}");
    let refused = remove(&root, &dest, &mac.vault);
    assert!(
        matches!(&refused, Err(SyncError::FolderAhead(found)) if found.total == 1),
        "{refused:?}"
    );
}

/// Pages en attente gardées en base (`sync.adoptPending`).
fn pending_pages(device: &Device) -> Vec<String> {
    let value = device.store.lock().unwrap().get_setting("sync.adoptPending").unwrap();
    value
        .map(|value| serde_json::from_value(value["pages"].clone()).unwrap())
        .unwrap_or_default()
}

/// Les pages en attente sont celles du dernier changement de dossier : un changement vers un
/// dossier entièrement téléchargé les oublie.
#[test]
fn un_nouveau_changement_de_dossier_remplace_les_pages_en_attente() {
    let (dir, root, mac, pc) = setup(false);
    let dest = dir.path().join("Ailleurs");
    raw_copy(&root, &dest);
    let budget = pc.id_of("Budget");
    blank(std::slice::from_ref(&pc.page_file(&dest, &budget)));
    let (_, _, pending) = relink(&mac, &root, &dest);
    assert_eq!(pending, 1);
    assert_eq!(pending_pages(&mac), vec![budget]);
    // Retour au dossier d'origine, où tout se lit.
    let (_, adopted, pending) = relink(&mac, &dest, &root);
    assert_eq!((adopted.pages, pending), (0, 0), "{adopted:?}");
    assert!(pending_pages(&mac).is_empty());
    assert_eq!(mac.sync(&root).sent, 0);
}

/// Des pages en attente notées pour un autre coffre (appareil relié ailleurs depuis) ne valent
/// plus rien : elles sont oubliées, sans rien republier.
#[test]
fn des_pages_en_attente_d_un_autre_coffre_sont_oubliees() {
    let (_dir, root, mac, _pc) = setup(false);
    let courses = mac.id_of("Courses");
    // Le dossier n'a plus la version de cette page : en attente pour ce coffre, elle serait
    // republiée au premier passage.
    std::fs::remove_file(mac.page_file(&root, &courses)).unwrap();
    let note = |vault: &str| {
        let pending = json!({ "vault": vault, "pages": [courses] });
        mac.store
            .lock()
            .unwrap()
            .set_setting("sync.adoptPending", &pending)
            .unwrap();
    };
    note("un-autre-coffre");
    assert_eq!(mac.sync(&root).sent, 0);
    assert!(pending_pages(&mac).is_empty());
    // Notée pour ce coffre, la même page est republiée : ses versions sont là, aucune ne suffit.
    note(mac.vault.id());
    assert_eq!(mac.sync(&root).sent, 1);
    assert!(pending_pages(&mac).is_empty());
    assert!(mac.page_file(&root, &courses).exists());
}
