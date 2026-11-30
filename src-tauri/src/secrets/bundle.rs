//! Secrets d'Inkoi rangés dans **un seul élément** du trousseau (macOS).
//!
//! Le trousseau de macOS demande l'autorisation élément par élément : avec un élément par secret
//! (`ai:<fournisseur>`, `connector:<id>:<chemin>`, `coffre-<coffre>`), chaque lancement d'une
//! version que macOS ne reconnaît pas (signature différente) posait autant de questions qu'il y a
//! de secrets. Ici, tous les secrets d'Inkoi vont dans l'élément [`BUNDLE_ACCOUNT`] du service
//! « Inkoi », sous la forme `{"format":1,"secrets":{clé: valeur}}` : une seule demande au plus.
//!
//! - **Lecture** : l'élément est lu une fois par session, puis gardé en mémoire (valeurs
//!   effacées de la mémoire à leur remplacement, `Zeroizing`). Une lecture en échec (accès refusé,
//!   trousseau verrouillé) est retenue pour la session : on ne repose pas la question à chaque
//!   secret, et rien n'est écrit ni effacé (il faut relancer Inkoi).
//! - **Écriture** : l'élément entier est réécrit, puis **relu** dans le trousseau et comparé à ce
//!   qui devait y être. Un écart est une écriture en échec. Le tout se fait sous un verrou : deux
//!   écritures proches (fenêtre principale, note rapide, tâches de fond : un seul processus,
//!   `tauri_plugin_single_instance`) ne s'écrasent pas.
//! - **Reprise des éléments d'avant** (un par secret, même service) : un secret absent de
//!   l'élément unique est cherché à son ancienne place. Trouvé, il est copié dans l'élément unique,
//!   relu, et seulement alors effacé de l'ancienne. Si l'une de ces étapes échoue, l'ancien
//!   élément reste et sera repris au lancement suivant ; la valeur sert quand même dans la
//!   session. Une ancienne place illisible (accès refusé) est une lecture en échec, jamais un
//!   secret absent : la garde de la session (`GuardedStore`) n'effacera alors rien.
//! - **Effacement** : l'ancienne place d'abord (sinon l'ancienne valeur reviendrait par la
//!   reprise), puis l'élément unique.
//! - **Élément illisible** (pas du JSON) : copié tel quel dans un élément de quarantaine
//!   (`secrets.quarantaine.<horodatage>`), puis remplacé ; jamais remplacé sans cette copie. Un
//!   format plus récent (version suivante d'Inkoi) n'est jamais réécrit.
//!
//! Le magasin intérieur doit lire le trousseau à chaque appel, sans cache : la relecture de
//! contrôle n'aurait sinon aucun sens ([`NativeStore`], pas le `KeyringStore` du kit).

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

use bestiaire_secrets::{Result, SecretError, SecretStore};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

/// Compte de l'élément unique, sous le service « Inkoi ».
pub const BUNDLE_ACCOUNT: &str = "secrets";
/// Préfixe des copies d'un élément unique illisible.
pub const QUARANTINE_PREFIX: &str = "secrets.quarantaine.";
/// Format écrit par cette version.
const FORMAT: u32 = 1;

/// Trousseau du système, un élément par clé, **sans cache** (chaque appel interroge le trousseau).
pub struct NativeStore {
    service: String,
}

impl NativeStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }

    fn entry(&self, key: &str) -> Result<keyring::Entry> {
        keyring::Entry::new(&self.service, key).map_err(unavailable)
    }
}

/// Cause d'un échec du trousseau. Jamais de valeur secrète : seulement le texte de l'erreur du
/// système (« accès refusé », « trousseau verrouillé »…).
fn unavailable(e: keyring::Error) -> SecretError {
    SecretError::Unavailable(e.to_string())
}

impl SecretStore for NativeStore {
    fn get(&self, key: &str) -> Result<Option<String>> {
        match self.entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(unavailable(e)),
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<()> {
        self.entry(key)?.set_password(value).map_err(unavailable)
    }

    fn delete(&self, key: &str) -> Result<()> {
        match self.entry(key)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(unavailable(e)),
        }
    }
}

type Secrets = BTreeMap<String, Zeroizing<String>>;

/// Contenu de l'élément unique, tel qu'il est écrit.
#[derive(Serialize)]
struct Written<'a> {
    format: u32,
    secrets: BTreeMap<&'a str, &'a str>,
}

/// Contenu de l'élément unique, tel qu'il est relu.
#[derive(Deserialize)]
struct Read {
    format: u32,
    secrets: BTreeMap<String, String>,
}

enum Loaded {
    /// Pas encore lu dans cette session.
    NotYet,
    Ready(Secrets),
    /// Lecture en échec, retenue pour la session (cause).
    Failed(String),
}

struct State {
    loaded: Loaded,
    /// Clés absentes de leur ancienne place (déjà cherchées : pas de nouvelle requête).
    absent: HashSet<String>,
    /// Anciennes places illisibles dans cette session (clé, cause) : pas de nouvelle demande.
    refused: HashMap<String, String>,
}

/// Tous les secrets d'un service dans un seul élément du trousseau ; voir le module.
pub struct BundleStore<S> {
    inner: S,
    state: Mutex<State>,
}

fn error(cause: impl Into<String>) -> SecretError {
    SecretError::Unavailable(cause.into())
}

fn cause(e: &SecretError) -> String {
    let SecretError::Unavailable(cause) = e;
    cause.clone()
}

/// Les clés réservées à l'élément unique ne passent pas par l'interface du magasin.
fn check_key(key: &str) -> Result<()> {
    if key == BUNDLE_ACCOUNT || key.starts_with(QUARANTINE_PREFIX) {
        return Err(error(format!("clé réservée au trousseau d'Inkoi : {key}")));
    }
    Ok(())
}

fn serialize(secrets: &Secrets) -> Zeroizing<String> {
    let written = Written {
        format: FORMAT,
        secrets: secrets.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect(),
    };
    Zeroizing::new(serde_json::to_string(&written).expect("chaînes seulement"))
}

/// Contenu relu : `Ok(None)` s'il n'est pas lisible (à mettre en quarantaine).
fn parse(raw: &str) -> Result<Option<Secrets>> {
    let Ok(read) = serde_json::from_str::<Read>(raw) else {
        return Ok(None);
    };
    if read.format > FORMAT {
        // Écrit par une version plus récente : ni lu, ni réécrit (rien ne doit s'y perdre).
        return Err(error(format!(
            "élément « {BUNDLE_ACCOUNT} » au format {} (version plus récente d'Inkoi)",
            read.format
        )));
    }
    Ok(Some(
        read.secrets.into_iter().map(|(k, v)| (k, Zeroizing::new(v))).collect(),
    ))
}

impl<S: SecretStore> BundleStore<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            state: Mutex::new(State {
                loaded: Loaded::NotYet,
                absent: HashSet::new(),
                refused: HashMap::new(),
            }),
        }
    }

    fn lock(&self) -> Result<MutexGuard<'_, State>> {
        self.state
            .lock()
            .map_err(|_| error("trousseau d'Inkoi : verrou empoisonné"))
    }

    /// Secrets de l'élément unique, lus au premier appel de la session.
    fn load<'a>(&self, state: &'a mut State) -> Result<&'a mut Secrets> {
        if matches!(state.loaded, Loaded::NotYet) {
            state.loaded = match self.read() {
                Ok(secrets) => Loaded::Ready(secrets),
                Err(e) => Loaded::Failed(cause(&e)),
            };
        }
        match &mut state.loaded {
            Loaded::Ready(secrets) => Ok(secrets),
            Loaded::Failed(cause) => Err(error(cause.clone())),
            Loaded::NotYet => unreachable!("lu juste au-dessus"),
        }
    }

    fn read(&self) -> Result<Secrets> {
        let Some(raw) = self.inner.get(BUNDLE_ACCOUNT)?.map(Zeroizing::new) else {
            return Ok(Secrets::new());
        };
        if let Some(secrets) = parse(&raw)? {
            return Ok(secrets);
        }
        // Illisible : copié à part avant de pouvoir être remplacé. Sans copie, il reste tel quel.
        let quarantine = format!(
            "{QUARANTINE_PREFIX}{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or_default()
        );
        self.inner.set(&quarantine, &raw)?;
        if self.inner.get(&quarantine)?.as_deref() != Some(raw.as_str()) {
            return Err(error(format!(
                "élément « {BUNDLE_ACCOUNT} » illisible, copie impossible"
            )));
        }
        eprintln!("trousseau : élément « {BUNDLE_ACCOUNT} » illisible, copié sous « {quarantine} »");
        Ok(Secrets::new())
    }

    /// Écrit l'élément unique, puis le relit : `Ok` seulement s'il contient exactement `next`.
    fn write(&self, next: &Secrets) -> Result<()> {
        let raw = serialize(next);
        self.inner.set(BUNDLE_ACCOUNT, &raw)?;
        let reread = self.inner.get(BUNDLE_ACCOUNT)?.map(Zeroizing::new);
        match reread.as_deref().map(|r| parse(r)) {
            Some(Ok(Some(found))) if found == *next => Ok(()),
            _ => Err(error(format!("élément « {BUNDLE_ACCOUNT} » : relecture différente"))),
        }
    }

    /// Reprise d'un secret trouvé à son ancienne place : copie, relecture, puis effacement de
    /// l'ancienne place. Une étape en échec laisse l'ancien élément, repris plus tard.
    fn adopt(&self, state: &mut State, key: &str, value: &str) {
        let Loaded::Ready(secrets) = &state.loaded else {
            return;
        };
        let mut next = secrets.clone();
        next.insert(key.to_owned(), Zeroizing::new(value.to_owned()));
        if let Err(e) = self.write(&next) {
            eprintln!("trousseau : reprise de « {key} » reportée ({})", cause(&e));
            return;
        }
        state.loaded = Loaded::Ready(next);
        match self.inner.delete(key) {
            Ok(()) => {
                state.absent.insert(key.to_owned());
            }
            Err(e) => eprintln!("trousseau : ancien élément « {key} » gardé ({})", cause(&e)),
        }
    }
}

impl<S: SecretStore> SecretStore for BundleStore<S> {
    fn get(&self, key: &str) -> Result<Option<String>> {
        check_key(key)?;
        let mut state = self.lock()?;
        if let Some(value) = self.load(&mut state)?.get(key) {
            return Ok(Some(value.to_string()));
        }
        if state.absent.contains(key) {
            return Ok(None);
        }
        if let Some(cause) = state.refused.get(key) {
            return Err(error(cause.clone()));
        }
        match self.inner.get(key) {
            Ok(None) => {
                state.absent.insert(key.to_owned());
                Ok(None)
            }
            Ok(Some(value)) => {
                self.adopt(&mut state, key, &value);
                Ok(Some(value))
            }
            Err(e) => {
                state.refused.insert(key.to_owned(), cause(&e));
                Err(e)
            }
        }
    }

    fn set(&self, key: &str, value: &str) -> Result<()> {
        check_key(key)?;
        let mut state = self.lock()?;
        let mut next = self.load(&mut state)?.clone();
        next.insert(key.to_owned(), Zeroizing::new(value.to_owned()));
        // En échec, la mémoire garde l'état d'avant : le prochain enregistrement repart de lui, et
        // un secret encore à son ancienne place y reste (rien n'a été effacé).
        self.write(&next)?;
        state.loaded = Loaded::Ready(next);
        Ok(())
    }

    fn delete(&self, key: &str) -> Result<()> {
        check_key(key)?;
        let mut state = self.lock()?;
        let present = self.load(&mut state)?.contains_key(key);
        // L'ancienne place d'abord : sinon la reprise ramènerait l'ancienne valeur.
        if !state.absent.contains(key) {
            self.inner.delete(key)?;
            state.refused.remove(key);
            state.absent.insert(key.to_owned());
        }
        if present {
            let mut next = self.load(&mut state)?.clone();
            next.remove(key);
            self.write(&next)?;
            state.loaded = Loaded::Ready(next);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    use super::*;

    #[derive(Clone, Copy, PartialEq, Eq, Hash)]
    enum Op {
        Get,
        Set,
        Delete,
    }

    /// Trousseau simulé : un élément par clé, chaque opération peut échouer sur une clé, une
    /// écriture de l'élément unique peut être altérée, et les lectures sont comptées (une lecture
    /// d'un élément présent = une demande d'accès possible sous macOS).
    #[derive(Default)]
    struct Keychain {
        items: Mutex<BTreeMap<String, String>>,
        failing: Mutex<HashSet<(Op, String)>>,
        /// L'élément unique relu n'est pas celui qui vient d'être écrit.
        tampered: AtomicBool,
        /// Écritures lentes : deux écritures sans verrou se chevaucheraient.
        slow: AtomicBool,
        reads: Mutex<HashMap<String, usize>>,
    }

    impl Keychain {
        fn with(items: &[(&str, &str)]) -> Self {
            let keychain = Self::default();
            for (k, v) in items {
                keychain.put(k, v);
            }
            keychain
        }
        fn put(&self, key: &str, value: &str) {
            self.items.lock().unwrap().insert(key.into(), value.into());
        }
        fn item(&self, key: &str) -> Option<String> {
            self.items.lock().unwrap().get(key).cloned()
        }
        fn keys(&self) -> Vec<String> {
            self.items.lock().unwrap().keys().cloned().collect()
        }
        fn fail(&self, op: Op, key: &str, failing: bool) {
            let mut set = self.failing.lock().unwrap();
            if failing {
                set.insert((op, key.into()));
            } else {
                set.remove(&(op, key.into()));
            }
        }
        fn check(&self, op: Op, key: &str) -> Result<()> {
            if self.failing.lock().unwrap().contains(&(op, key.into())) {
                return Err(error("accès refusé"));
            }
            Ok(())
        }
        fn reads(&self, key: &str) -> usize {
            self.reads.lock().unwrap().get(key).copied().unwrap_or(0)
        }
        /// Secrets de l'élément unique, tels qu'ils sont au trousseau.
        fn bundle(&self) -> BTreeMap<String, String> {
            let raw = self.item(BUNDLE_ACCOUNT).expect("élément unique");
            let read: Read = serde_json::from_str(&raw).unwrap();
            assert_eq!(read.format, FORMAT);
            read.secrets
        }
    }

    impl SecretStore for &Keychain {
        fn get(&self, key: &str) -> Result<Option<String>> {
            *self.reads.lock().unwrap().entry(key.into()).or_default() += 1;
            self.check(Op::Get, key)?;
            Ok(self.item(key))
        }
        fn set(&self, key: &str, value: &str) -> Result<()> {
            self.check(Op::Set, key)?;
            if self.slow.load(Ordering::SeqCst) {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            let value = if key == BUNDLE_ACCOUNT && self.tampered.load(Ordering::SeqCst) {
                r#"{"format":1,"secrets":{}}"#
            } else {
                value
            };
            self.put(key, value);
            Ok(())
        }
        fn delete(&self, key: &str) -> Result<()> {
            self.check(Op::Delete, key)?;
            self.items.lock().unwrap().remove(key);
            Ok(())
        }
    }

    const AI: &str = "ai:anthropic";
    const JIRA: &str = "connector:jira:sites/acme-0/auth/token";
    const VAULT: &str = "coffre-abc";

    fn map(entries: &[(&str, &str)]) -> BTreeMap<String, String> {
        entries.iter().map(|(k, v)| ((*k).into(), (*v).into())).collect()
    }

    #[test]
    fn tous_les_secrets_dans_un_element_lu_une_fois() {
        let keychain = Keychain::default();
        let session = BundleStore::new(&keychain);
        session.set(AI, "sk-ant").unwrap();
        session.set(JIRA, "jeton").unwrap();
        session.set(VAULT, "00ff").unwrap();
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(
            keychain.bundle(),
            map(&[(AI, "sk-ant"), (VAULT, "00ff"), (JIRA, "jeton")])
        );

        // Session suivante : une seule lecture de l'élément, quel que soit le nombre de secrets.
        let session = BundleStore::new(&keychain);
        let before = keychain.reads(BUNDLE_ACCOUNT);
        for (key, value) in [(AI, "sk-ant"), (JIRA, "jeton"), (VAULT, "00ff")] {
            assert_eq!(session.get(key).unwrap().as_deref(), Some(value));
        }
        assert_eq!(keychain.reads(BUNDLE_ACCOUNT), before + 1);
        // Un secret absent n'est cherché qu'une fois à son ancienne place.
        assert_eq!(session.get("ai:openai").unwrap(), None);
        assert_eq!(session.get("ai:openai").unwrap(), None);
        assert_eq!(keychain.reads("ai:openai"), 1);
        // Effacer : l'élément unique est réécrit sans ce secret.
        session.delete(JIRA).unwrap();
        assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant"), (VAULT, "00ff")]));
        assert_eq!(BundleStore::new(&keychain).get(JIRA).unwrap(), None);
    }

    /// Installation d'avant : un élément par secret. Chacun passe dans l'élément unique à sa
    /// lecture, puis son ancien élément est effacé ; ensuite, plus aucune lecture des anciens.
    #[test]
    fn anciens_elements_repris_puis_effaces() {
        let keychain = Keychain::with(&[(AI, "sk-ant"), (JIRA, "jeton"), (VAULT, "00ff")]);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-ant"));
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.keys(), [VAULT, BUNDLE_ACCOUNT]);
        assert_eq!(session.get(VAULT).unwrap().as_deref(), Some("00ff"));
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(
            keychain.bundle(),
            map(&[(AI, "sk-ant"), (VAULT, "00ff"), (JIRA, "jeton")])
        );

        let session = BundleStore::new(&keychain);
        for key in [AI, JIRA, VAULT] {
            assert!(session.get(key).unwrap().is_some());
            assert_eq!(keychain.reads(key), 1, "{key} relu à son ancienne place");
        }
    }

    /// Une étape de la reprise en échec : la valeur sert dans la session, l'ancien élément reste,
    /// et la reprise se fait au lancement suivant. Rend le trousseau, l'essai terminé.
    fn reprise_en_echec(prepare: impl Fn(&Keychain), repair: impl Fn(&Keychain)) -> Keychain {
        let keychain = Keychain::with(&[(JIRA, "jeton")]);
        let session = BundleStore::new(&keychain);
        session.set(AI, "sk-ant").unwrap();
        prepare(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.item(JIRA).as_deref(), Some("jeton"), "ancien élément effacé");

        repair(&keychain);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant"), (JIRA, "jeton")]));
        keychain
    }

    #[test]
    fn reprise_ecriture_en_echec_l_ancien_reste() {
        let keychain = reprise_en_echec(
            |k| k.fail(Op::Set, BUNDLE_ACCOUNT, true),
            |k| k.fail(Op::Set, BUNDLE_ACCOUNT, false),
        );
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    #[test]
    fn reprise_relecture_differente_l_ancien_reste() {
        let keychain = reprise_en_echec(
            |k| k.tampered.store(true, Ordering::SeqCst),
            |k| {
                k.tampered.store(false, Ordering::SeqCst);
                // L'élément altéré a perdu « ai:anthropic » : on le remet comme avant l'essai.
                k.put(BUNDLE_ACCOUNT, r#"{"format":1,"secrets":{"ai:anthropic":"sk-ant"}}"#);
            },
        );
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    #[test]
    fn reprise_relecture_en_echec_l_ancien_reste() {
        let keychain = reprise_en_echec(
            |k| k.fail(Op::Get, BUNDLE_ACCOUNT, true),
            |k| k.fail(Op::Get, BUNDLE_ACCOUNT, false),
        );
        // L'écriture avait abouti sans pouvoir être vérifiée : l'élément unique fait foi, l'ancien
        // élément reste (jamais relu, aucune demande) jusqu'à un effacement voulu.
        assert_eq!(keychain.item(JIRA).as_deref(), Some("jeton"));
        let session = BundleStore::new(&keychain);
        session.delete(JIRA).unwrap();
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    /// Ancien élément refusé (« Refuser ») : lecture en échec, rien d'écrit ni d'effacé, et pas de
    /// nouvelle demande pour lui dans la session.
    #[test]
    fn reprise_lecture_refusee_rien_ne_change() {
        let keychain = Keychain::with(&[(JIRA, "jeton")]);
        let session = BundleStore::new(&keychain);
        session.set(AI, "sk-ant").unwrap();
        keychain.fail(Op::Get, JIRA, true);
        assert!(session.get(JIRA).is_err());
        assert!(session.get(JIRA).is_err());
        assert_eq!(keychain.reads(JIRA), 1, "demande reposée");
        assert_eq!(keychain.item(JIRA).as_deref(), Some("jeton"));
        assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant")]));

        keychain.fail(Op::Get, JIRA, false);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    /// Ancien élément copié et relu, mais pas effacé : l'élément unique fait foi, l'ancien n'est
    /// plus jamais lu (aucune demande), et un effacement voulu l'efface aussi.
    #[test]
    fn reprise_effacement_en_echec_l_element_unique_fait_foi() {
        let keychain = Keychain::with(&[(JIRA, "jeton")]);
        keychain.fail(Op::Delete, JIRA, true);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton")]));
        assert_eq!(keychain.item(JIRA).as_deref(), Some("jeton"));

        keychain.fail(Op::Delete, JIRA, false);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.reads(JIRA), 1);
        session.delete(JIRA).unwrap();
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(BundleStore::new(&keychain).get(JIRA).unwrap(), None);
    }

    /// Un secret jamais relu à son ancienne place, puis remplacé et effacé : l'ancienne valeur ne
    /// revient pas par la reprise.
    #[test]
    fn un_secret_efface_ne_revient_pas_de_son_ancienne_place() {
        let keychain = Keychain::with(&[(JIRA, "ancien")]);
        let session = BundleStore::new(&keychain);
        session.set(JIRA, "nouveau").unwrap();
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("nouveau"));
        session.delete(JIRA).unwrap();
        assert_eq!(session.get(JIRA).unwrap(), None);
        assert_eq!(BundleStore::new(&keychain).get(JIRA).unwrap(), None);
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);

        // Ancienne place qui refuse l'effacement : rien n'est retiré de l'élément unique.
        let keychain = Keychain::with(&[(JIRA, "ancien")]);
        let session = BundleStore::new(&keychain);
        session.set(JIRA, "nouveau").unwrap();
        keychain.fail(Op::Delete, JIRA, true);
        assert!(session.delete(JIRA).is_err());
        assert_eq!(keychain.bundle(), map(&[(JIRA, "nouveau")]));
    }

    /// Élément unique refusé ou illisible au lancement : une seule demande dans la session, et
    /// rien n'est écrit ni effacé (un enregistrement remplacerait sinon tous les secrets).
    #[test]
    fn element_unique_refuse_une_demande_et_rien_ne_change() {
        let keychain = Keychain::default();
        BundleStore::new(&keychain).set(AI, "sk-ant").unwrap();
        keychain.put(JIRA, "jeton");
        keychain.fail(Op::Get, BUNDLE_ACCOUNT, true);
        let before = (keychain.keys(), keychain.item(BUNDLE_ACCOUNT));
        let reads = keychain.reads(BUNDLE_ACCOUNT);

        let session = BundleStore::new(&keychain);
        assert!(session.get(AI).is_err());
        assert!(session.get(JIRA).is_err());
        assert!(session.set("ai:openai", "sk-openai").is_err());
        assert!(session.delete(AI).is_err());
        assert!(session.delete(JIRA).is_err());
        assert_eq!(keychain.reads(BUNDLE_ACCOUNT), reads + 1, "demande reposée");
        assert_eq!(keychain.reads(JIRA), 0);
        assert_eq!((keychain.keys(), keychain.item(BUNDLE_ACCOUNT)), before);

        keychain.fail(Op::Get, BUNDLE_ACCOUNT, false);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-ant"));
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
    }

    /// Écritures proches depuis plusieurs fils (fenêtre principale, note rapide, tâches de fond) :
    /// aucune ne perd celle d'une autre.
    #[test]
    fn ecritures_concurrentes_aucune_perdue() {
        let keychain = Arc::new(Keychain::default());
        keychain.slow.store(true, Ordering::SeqCst);
        let session = Arc::new(BundleStore::new(Shared(Arc::clone(&keychain))));
        let writers: Vec<_> = (0..6)
            .map(|t| {
                let session = Arc::clone(&session);
                std::thread::spawn(move || {
                    for i in 0..10 {
                        session
                            .set(&format!("connector:t{t}:{i}"), &format!("{t}-{i}"))
                            .unwrap();
                    }
                })
            })
            .collect();
        for writer in writers {
            writer.join().unwrap();
        }
        assert_eq!(keychain.bundle().len(), 60);
        let fresh = BundleStore::new(Shared(Arc::clone(&keychain)));
        assert_eq!(fresh.get("connector:t3:7").unwrap().as_deref(), Some("3-7"));
    }

    /// Trousseau partagé entre les fils d'un essai.
    struct Shared(Arc<Keychain>);

    impl SecretStore for Shared {
        fn get(&self, key: &str) -> Result<Option<String>> {
            (&*self.0).get(key)
        }
        fn set(&self, key: &str, value: &str) -> Result<()> {
            (&*self.0).set(key, value)
        }
        fn delete(&self, key: &str) -> Result<()> {
            (&*self.0).delete(key)
        }
    }

    /// Trousseau où toute copie en quarantaine échoue.
    struct NoQuarantine<'a>(&'a Keychain);

    impl SecretStore for NoQuarantine<'_> {
        fn get(&self, key: &str) -> Result<Option<String>> {
            (&self.0).get(key)
        }
        fn set(&self, key: &str, value: &str) -> Result<()> {
            if key.starts_with(QUARANTINE_PREFIX) {
                return Err(error("accès refusé"));
            }
            (&self.0).set(key, value)
        }
        fn delete(&self, key: &str) -> Result<()> {
            (&self.0).delete(key)
        }
    }

    /// Élément unique illisible : copié en quarantaine avant d'être remplacé ; sans copie
    /// possible, il reste tel quel et rien ne s'écrit.
    #[test]
    fn element_illisible_mis_en_quarantaine_jamais_remplace_sans_copie() {
        // Sans copie possible : erreur, l'élément reste tel quel et rien ne s'écrit.
        let refusing = Keychain::with(&[(BUNDLE_ACCOUNT, "pas du JSON")]);
        let blocked = BundleStore::new(NoQuarantine(&refusing));
        assert!(blocked.get(AI).is_err());
        assert!(blocked.set(AI, "sk-ant").is_err());
        assert_eq!(refusing.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(refusing.item(BUNDLE_ACCOUNT).as_deref(), Some("pas du JSON"));

        let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, "pas du JSON")]);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap(), None);
        session.set(AI, "sk-ant").unwrap();
        let quarantine: Vec<_> = keychain
            .keys()
            .into_iter()
            .filter(|k| k.starts_with(QUARANTINE_PREFIX))
            .collect();
        assert_eq!(quarantine.len(), 1);
        assert_eq!(keychain.item(&quarantine[0]).as_deref(), Some("pas du JSON"));
        assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant")]));
    }

    /// Élément écrit par une version plus récente (format suivant) : jamais réécrit.
    #[test]
    fn format_plus_recent_jamais_reecrit() {
        let newer = r#"{"format":2,"secrets":{"ai:anthropic":"sk-ant"},"autre":1}"#;
        let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, newer)]);
        let session = BundleStore::new(&keychain);
        assert!(session.get(AI).is_err());
        assert!(session.set(JIRA, "jeton").is_err());
        assert_eq!(keychain.item(BUNDLE_ACCOUNT).as_deref(), Some(newer));
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    #[test]
    fn cles_reservees_refusees() {
        let keychain = Keychain::default();
        let session = BundleStore::new(&keychain);
        for key in [BUNDLE_ACCOUNT, "secrets.quarantaine.1"] {
            assert!(session.get(key).is_err());
            assert!(session.set(key, "x").is_err());
            assert!(session.delete(key).is_err());
        }
        assert!(keychain.keys().is_empty());
    }

    /// Rien de secret dans un message d'erreur : seulement des clés et des causes.
    #[test]
    fn aucune_valeur_dans_les_erreurs() {
        let keychain = Keychain::with(&[(JIRA, "JETON-SECRET")]);
        let session = BundleStore::new(&keychain);
        session.set(AI, "SK-SECRET").unwrap();
        keychain.tampered.store(true, Ordering::SeqCst);
        let SecretError::Unavailable(detail) = session.set(VAULT, "COFFRE-SECRET").unwrap_err();
        for secret in ["JETON-SECRET", "SK-SECRET", "COFFRE-SECRET"] {
            assert!(!detail.contains(secret), "{detail}");
        }
    }

    /// Le magasin de la session sous macOS (`system_store`) : ancien service « Notylus » et
    /// secrets encore en clair dans la base (`migrate`) finissent dans l'élément unique.
    #[test]
    fn notylus_et_secrets_en_clair_vont_dans_l_element_unique() {
        use bestiaire_secrets::MemoryStore;
        use inkoi_core::SqliteStore;
        use serde_json::json;

        use crate::secrets::{migrate, session_store};
        use crate::settings_access::AI_PROVIDER_KEY;

        let store = SqliteStore::open_in_memory().unwrap();
        store
            .set_setting(
                AI_PROVIDER_KEY,
                &json!({ "provider": "anthropic", "apiKey": "sk-ant-v01" }),
            )
            .unwrap();
        let keychain = Keychain::with(&[("connector:github:accounts/moi/auth/token", "gho_x")]);
        let legacy = MemoryStore::default();
        legacy.set(VAULT, "00ff").unwrap();
        let session = session_store(BundleStore::new(&keychain), legacy);

        assert!(migrate(&store, &session).unwrap());
        assert_eq!(session.get(VAULT).unwrap().as_deref(), Some("00ff"));
        assert_eq!(
            session
                .get("connector:github:accounts/moi/auth/token")
                .unwrap()
                .as_deref(),
            Some("gho_x")
        );
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(
            keychain.bundle(),
            map(&[
                (AI, "sk-ant-v01"),
                (VAULT, "00ff"),
                ("connector:github:accounts/moi/auth/token", "gho_x")
            ])
        );
        assert!(!store
            .get_setting(AI_PROVIDER_KEY)
            .unwrap()
            .unwrap()
            .to_string()
            .contains("sk-ant"));
    }

    /// « Refuser » au lancement : les connecteurs démarrent sans leurs secrets, l'enregistrement de
    /// leurs réglages est refusé (`KeyringUnavailable`) et rien n'est effacé ; tout revient au
    /// lancement suivant.
    #[test]
    fn refus_au_lancement_aucun_enregistrement_n_efface() {
        use inkoi_core::SqliteStore;
        use serde_json::json;

        use crate::error::ErrorCode;
        use crate::secrets::{connector_config, save_connector_config, session_store};

        let store = SqliteStore::open_in_memory().unwrap();
        let keychain = Keychain::default();
        let jira = |token: &str| {
            json!({ "sites": [{ "id": "acme-0", "name": "Acme", "baseUrl": "https://acme.atlassian.net",
                "deployment": "cloud", "auth": { "type": "basic", "username": "moi@acme.fr", "token": token } }] })
        };
        let session = session_store(BundleStore::new(&keychain), Keychain::default_ref());
        save_connector_config(&store, "jira", &jira("jeton"), &session).unwrap();
        let before = keychain.item(BUNDLE_ACCOUNT);

        keychain.fail(Op::Get, BUNDLE_ACCOUNT, true);
        let session = session_store(BundleStore::new(&keychain), Keychain::default_ref());
        let loaded = connector_config(&store, "jira", &session).unwrap();
        assert_eq!(loaded, jira(""));
        keychain.fail(Op::Get, BUNDLE_ACCOUNT, false);
        for config in [&loaded, &json!({ "sites": [] })] {
            let refused = save_connector_config(&store, "jira", config, &session).unwrap_err();
            assert_eq!(refused.code, ErrorCode::KeyringUnavailable);
            assert_eq!(keychain.item(BUNDLE_ACCOUNT), before);
        }

        let session = session_store(BundleStore::new(&keychain), Keychain::default_ref());
        assert_eq!(connector_config(&store, "jira", &session).unwrap(), jira("jeton"));
    }

    /// Essai sur le vrai trousseau du poste, sous un service de test au nom unique, effacé à la
    /// fin (jamais « Inkoi » ni « Notylus ») ; jamais lancé par défaut :
    /// `cargo test -p inkoi --lib -- --ignored trousseau_reel`.
    #[test]
    #[ignore = "trousseau réel du poste"]
    fn trousseau_reel_service_de_test() {
        let service = format!("Inkoi-essai-{}", uuid::Uuid::new_v4().simple());
        let native = NativeStore::new(service.as_str());
        let cleanup = || {
            for key in [BUNDLE_ACCOUNT, AI, JIRA] {
                native.delete(key).unwrap();
            }
        };
        let run = || {
            assert_eq!(native.get(JIRA).unwrap(), None);
            native.delete(JIRA).unwrap();
            native.set(JIRA, "jeton").unwrap();
            let session = BundleStore::new(NativeStore::new(service.as_str()));
            assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
            assert_eq!(native.get(JIRA).unwrap(), None, "ancien élément gardé");
            session.set(AI, "sk-essai").unwrap();
            let raw = native.get(BUNDLE_ACCOUNT).unwrap().expect("élément unique");
            assert!(raw.starts_with(r#"{"format":1,"secrets":{"#), "{raw}");
            let session = BundleStore::new(NativeStore::new(service.as_str()));
            assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-essai"));
            session.delete(AI).unwrap();
            session.delete(JIRA).unwrap();
            assert_eq!(
                BundleStore::new(NativeStore::new(service.as_str())).get(AI).unwrap(),
                None
            );
        };
        let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(run));
        cleanup();
        for key in [BUNDLE_ACCOUNT, AI, JIRA] {
            assert_eq!(native.get(key).unwrap(), None, "{key} laissé au trousseau");
        }
        outcome.unwrap();
    }

    impl Keychain {
        /// Ancien service vide, pour `session_store`.
        fn default_ref() -> bestiaire_secrets::MemoryStore {
            bestiaire_secrets::MemoryStore::default()
        }
    }
}
