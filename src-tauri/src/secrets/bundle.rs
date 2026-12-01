//! Secrets d'Inkoi rangés dans **un seul élément** du trousseau (macOS).
//!
//! Le trousseau de macOS demande l'autorisation élément par élément : avec un élément par secret
//! (`ai:<fournisseur>`, `connector:<id>:<chemin>`, `coffre-<coffre>`), chaque lancement d'une
//! version que macOS ne reconnaît pas (signature différente) posait autant de questions qu'il y a
//! de secrets. Ici, tous les secrets d'Inkoi vont dans l'élément [`BUNDLE_ACCOUNT`] du service
//! « Inkoi », sous la forme `{"format":1,"secrets":{clé: valeur}}` : une seule demande au plus.
//!
//! - **Lecture** : l'élément est lu une fois par session, puis gardé en mémoire pour les lectures
//!   (valeurs effacées de la mémoire à leur remplacement, `Zeroizing`). Une lecture en échec
//!   (accès refusé, trousseau verrouillé) est retenue pour la session : on ne repose pas la question
//!   à chaque secret, et rien n'est écrit ni effacé (il faut relancer Inkoi).
//! - **Écriture** : chaque modification **relit l'élément dans le trousseau** (jamais la copie en
//!   mémoire, qu'une écriture non vérifiée ou une autre instance a pu rendre fausse), le modifie,
//!   l'écrit, puis le **relit** et le compare. La mémoire ne prend le nouvel état qu'après cette
//!   relecture ; après une écriture en échec, elle est relue à l'opération suivante. Le tout sous
//!   un verrou : fenêtre principale, note rapide et tâches de fond sont dans un seul processus
//!   (`tauri_plugin_single_instance`, qui sépare aussi la version de développement de l'installée :
//!   même identifiant, même socket). Deux processus qui écriraient quand même resteraient séparés
//!   par la relecture d'avant l'écriture, à l'instant près entre lecture et écriture.
//! - **Reprise des éléments d'avant** (un par secret, même service) : un secret absent de
//!   l'élément unique est cherché à son ancienne place. Trouvé, il est copié dans l'élément unique,
//!   relu, puis effacé de l'ancienne, et l'effacement est **vérifié par une lecture** (`keyring`
//!   ignore l'échec de `SecKeychainItemDelete`). Si l'une de ces étapes échoue, l'ancien élément
//!   reste et sera repris ou effacé plus tard ; la valeur sert quand même dans la session. Une
//!   ancienne place illisible (accès refusé) est une lecture en échec, jamais un secret absent : la
//!   garde de la session (`GuardedStore`) n'effacera alors rien.
//! - **Effacement** : l'ancienne place d'abord, vérifiée (sinon l'ancienne valeur reviendrait par
//!   la reprise), puis l'élément unique.
//! - **Format** : le champ `format` est lu d'abord, seul, doublons compris ([`parse`]). L'entier
//!   `1` : lu. En double ou toute autre valeur (version suivante d'Inkoi, quelle que soit la forme
//!   du reste) : ni lu, ni réécrit. Toute version d'Inkoi écrit ce champ ; un élément qui n'est pas
//!   un objet JSON avec `format`, ou pas de l'UTF-8, ou au format 1 mal formé, est **illisible**.
//! - **Élément effacé à la main en cours de session** : plus rien ne s'écrit avant le lancement
//!   suivant (le recréer perdrait les autres secrets, le réécrire déferait l'effacement) ; les
//!   lectures continuent sur la mémoire.
//! - **Élément illisible** : copié octet pour octet dans `secrets.quarantaine.<empreinte>` (une
//!   seule copie par contenu : même contenu, même nom), relue, puis l'élément est tenu pour vide
//!   et remplacé à la première écriture ; jamais remplacé sans cette copie. Le nom de la copie
//!   est rendu à l'interface ([`BundleStore::quarantine_name`]), qui prévient l'utilisateur.
//!
//! Le magasin intérieur doit lire le trousseau à chaque appel, sans cache : la relecture de
//! contrôle n'aurait sinon aucun sens ([`NativeStore`], pas le `KeyringStore` du kit).
//!
//! Mémoire : les valeurs gardées, le texte écrit et les relectures (élément, copie de quarantaine,
//! ancien élément après effacement) sont effacés à leur libération (`Zeroizing`, tampon d'écriture
//! dimensionné d'avance pour ne pas être recopié). Ce qui ne l'est pas : la
//! copie rendue par chaque lecture (`SecretStore::get` rend un `String`), les tampons internes de
//! `serde_json` à la lecture et ceux de `keyring` et du système.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::{Mutex, MutexGuard};

use bestiaire_secrets::{Result, SecretError, SecretStore};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

/// Compte de l'élément unique, sous le service « Inkoi ».
pub const BUNDLE_ACCOUNT: &str = "secrets";
/// Préfixe des copies d'un élément unique illisible.
pub const QUARANTINE_PREFIX: &str = "secrets.quarantaine.";
/// Format écrit par cette version.
const FORMAT: u64 = 1;

/// Éléments lus et écrits octet pour octet : un élément illisible peut ne pas être de l'UTF-8,
/// et sa copie de quarantaine doit être exacte.
pub trait RawItems: SecretStore {
    fn get_raw(&self, key: &str) -> Result<Option<Vec<u8>>>;
    fn set_raw(&self, key: &str, value: &[u8]) -> Result<()>;
}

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
/// système (« accès refusé », « trousseau verrouillé »…). Un contenu qui n'est pas de l'UTF-8
/// (`BadEncoding`, qui porte les octets) est décrit sans eux.
fn unavailable(e: keyring::Error) -> SecretError {
    match e {
        keyring::Error::BadEncoding(_) => SecretError::Unavailable("contenu qui n'est pas du texte (UTF-8)".into()),
        e => SecretError::Unavailable(e.to_string()),
    }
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

impl RawItems for NativeStore {
    fn get_raw(&self, key: &str) -> Result<Option<Vec<u8>>> {
        match self.entry(key)?.get_secret() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(unavailable(e)),
        }
    }

    fn set_raw(&self, key: &str, value: &[u8]) -> Result<()> {
        self.entry(key)?.set_secret(value).map_err(unavailable)
    }
}

type Secrets = BTreeMap<String, Zeroizing<String>>;

/// Contenu de l'élément unique, tel qu'il est écrit.
#[derive(Serialize)]
struct Written<'a> {
    format: u64,
    secrets: BTreeMap<&'a str, &'a str>,
}

/// Membres d'un objet JSON dans l'ordre, **doublons compris** (serde garde sinon le dernier en
/// silence, ou refuse un champ en double d'une structure). Échoue si ce n'est pas un objet.
struct Members<T>(Vec<(String, T)>);

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Members<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> std::result::Result<Self, D::Error> {
        struct Visit<T>(std::marker::PhantomData<T>);
        impl<'de, T: Deserialize<'de>> serde::de::Visitor<'de> for Visit<T> {
            type Value = Members<T>;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("un objet JSON")
            }
            fn visit_map<A: serde::de::MapAccess<'de>>(self, mut map: A) -> std::result::Result<Members<T>, A::Error> {
                let mut members = Vec::new();
                while let Some(member) = map.next_entry()? {
                    members.push(member);
                }
                Ok(Members(members))
            }
        }
        deserializer.deserialize_map(Visit(std::marker::PhantomData))
    }
}

/// Ce qu'est l'élément unique relu.
enum Contents {
    Secrets(Secrets),
    /// À mettre en quarantaine avant d'être remplacé.
    Unreadable,
}

/// Lit l'élément en deux temps. D'abord, sans rien supposer du reste, le champ `format` :
/// - pas de l'UTF-8, pas du JSON, pas un objet, ou objet sans `format` : **illisible** (aucune
///   version d'Inkoi n'écrit cela) ;
/// - `format` en double, ou autre que l'entier `1` (`2`, `1.0`, `"1"`, `true`…) : version suivante
///   ou inconnue, **ni lu ni réécrit** (`Err`), quelle que soit la forme du reste.
///
/// Puis, au format 1, `secrets` : un seul, objet de chaînes, sans clé en double ; sinon
/// **illisible** (une clé en double perdrait une valeur à la réécriture : la copie la garde).
/// Le message d'erreur ne cite jamais le contenu.
fn parse(raw: &[u8]) -> Result<Contents> {
    use serde_json::value::RawValue;
    let Ok(text) = std::str::from_utf8(raw) else {
        return Ok(Contents::Unreadable);
    };
    let Ok(Members(members)) = serde_json::from_str::<Members<&RawValue>>(text) else {
        return Ok(Contents::Unreadable);
    };
    let formats: Vec<_> = members.iter().filter(|(k, _)| k == "format").collect();
    let format = match formats.as_slice() {
        [] => return Ok(Contents::Unreadable),
        [(_, format)] => serde_json::from_str::<serde_json::Value>(format.get()).ok(),
        _ => None,
    };
    let is_format_1 = format
        .as_ref()
        .and_then(serde_json::Value::as_number)
        .is_some_and(|n| n.is_u64() && n.as_u64() == Some(FORMAT));
    if !is_format_1 {
        // Version suivante d'Inkoi : rien ne doit s'y perdre.
        return Err(error(format!(
            "élément « {BUNDLE_ACCOUNT} » d'un format inconnu (version plus récente d'Inkoi ?) : ni lu ni réécrit"
        )));
    }
    let [(_, secrets)] = members
        .iter()
        .filter(|(k, _)| k == "secrets")
        .collect::<Vec<_>>()
        .as_slice()
    else {
        return Ok(Contents::Unreadable);
    };
    let Ok(Members(pairs)) = serde_json::from_str::<Members<String>>(secrets.get()) else {
        return Ok(Contents::Unreadable);
    };
    let mut found = Secrets::new();
    for (key, value) in pairs {
        if found.insert(key, Zeroizing::new(value)).is_some() {
            return Ok(Contents::Unreadable);
        }
    }
    Ok(Contents::Secrets(found))
}

fn serialize(secrets: &Secrets) -> Zeroizing<Vec<u8>> {
    // Assez grand pour ne jamais être agrandi (un agrandissement libère l'ancien tampon sans
    // l'effacer) : chaque caractère peut devenir `\uXXXX` (6 octets) à l'échappement.
    let capacity = 64 + secrets.iter().map(|(k, v)| 6 * (k.len() + v.len()) + 8).sum::<usize>();
    let mut out = Zeroizing::new(Vec::with_capacity(capacity));
    let written = Written {
        format: FORMAT,
        secrets: secrets.iter().map(|(k, v)| (k.as_str(), v.as_str())).collect(),
    };
    serde_json::to_writer(&mut *out, &written).expect("chaînes seulement");
    out
}

enum Loaded {
    /// Pas encore lu dans cette session, ou à relire (écriture non vérifiée).
    NotYet,
    Ready(Secrets),
    /// Lecture en échec, retenue pour la session (cause).
    Failed(String),
}

struct State {
    loaded: Loaded,
    /// Clés absentes de leur ancienne place (cherchées, ou effacées et relues : pas de nouvelle
    /// requête).
    absent: HashSet<String>,
    /// Anciennes places illisibles dans cette session (clé, cause) : pas de nouvelle demande.
    refused: HashMap<String, String>,
    /// Anciennes places restées après un effacement : pas de nouvel essai dans la session.
    stuck: HashSet<String>,
    /// Copie de quarantaine de l'élément unique, faite dans cette session.
    quarantine: Option<String>,
    /// L'élément a existé dans cette session (lu, ou écrit par elle).
    seen: bool,
    /// L'élément a disparu du trousseau en cours de session (effacé à la main) : les lectures
    /// continuent sur la mémoire, plus rien ne s'écrit (cause).
    frozen: Option<String>,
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

impl<S: RawItems> BundleStore<S> {
    pub fn new(inner: S) -> Self {
        Self {
            inner,
            state: Mutex::new(State {
                loaded: Loaded::NotYet,
                absent: HashSet::new(),
                refused: HashMap::new(),
                stuck: HashSet::new(),
                quarantine: None,
                seen: false,
                frozen: None,
            }),
        }
    }

    /// Nom de la copie de quarantaine faite dans cette session, s'il y en a une.
    pub fn quarantine_name(&self) -> Option<String> {
        // Verrou empoisonné : l'état reste lisible, l'interface doit l'apprendre quand même.
        self.state
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .quarantine
            .clone()
    }

    fn lock(&self) -> Result<MutexGuard<'_, State>> {
        self.state
            .lock()
            .map_err(|_| error("trousseau d'Inkoi : verrou empoisonné"))
    }

    /// Une lecture de l'élément a échoué dans cette session : plus rien ne s'écrit ni ne s'efface.
    fn usable(state: &State) -> Result<()> {
        if let Some(cause) = &state.frozen {
            return Err(error(cause.clone()));
        }
        match &state.loaded {
            Loaded::Failed(cause) => Err(error(cause.clone())),
            _ => Ok(()),
        }
    }

    /// Secrets de l'élément unique, lus au premier appel de la session (ou après une écriture
    /// non vérifiée).
    fn load<'a>(&self, state: &'a mut State) -> Result<&'a mut Secrets> {
        if matches!(state.loaded, Loaded::NotYet) {
            let read = self.read(state);
            state.loaded = match read {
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

    /// L'élément tel qu'il est au trousseau.
    fn read(&self, state: &mut State) -> Result<Secrets> {
        let Some(raw) = self.inner.get_raw(BUNDLE_ACCOUNT)?.map(Zeroizing::new) else {
            if state.seen {
                // Effacé à la main pendant la session : le recréer avec la seule clé écrite
                // perdrait les autres secrets, et les réécrire depuis la mémoire déferait un
                // effacement voulu. Rien ne s'écrit plus avant le lancement suivant.
                let cause =
                    format!("élément « {BUNDLE_ACCOUNT} » disparu du trousseau pendant la session : relancez Inkoi");
                state.frozen = Some(cause.clone());
                return Err(error(cause));
            }
            return Ok(Secrets::new());
        };
        state.seen = true;
        match parse(&raw)? {
            Contents::Secrets(secrets) => Ok(secrets),
            Contents::Unreadable => {
                state.quarantine = Some(self.quarantine(&raw)?);
                Ok(Secrets::new())
            }
        }
    }

    /// Copie exacte d'un élément illisible, une par contenu ; `Err` si elle n'a pas pu être
    /// écrite et relue (l'élément reste alors tel quel).
    fn quarantine(&self, raw: &[u8]) -> Result<String> {
        let digest = hex::encode(Sha256::digest(raw));
        let name = format!("{QUARANTINE_PREFIX}{}", &digest[..16]);
        let copy = |store: &S| Ok::<_, SecretError>(store.get_raw(&name)?.map(Zeroizing::new));
        if copy(&self.inner)?.as_ref().map(|c| c.as_slice()) != Some(raw) {
            self.inner.set_raw(&name, raw)?;
            if copy(&self.inner)?.as_ref().map(|c| c.as_slice()) != Some(raw) {
                return Err(error(format!(
                    "élément « {BUNDLE_ACCOUNT} » illisible, copie « {name} » non vérifiée"
                )));
            }
        }
        eprintln!("trousseau : élément « {BUNDLE_ACCOUNT} » illisible, copié sous « {name} »");
        Ok(name)
    }

    /// Écrit l'élément unique, puis le relit : `Ok` seulement s'il contient exactement `next`.
    fn write(&self, next: &Secrets) -> Result<()> {
        self.inner.set_raw(BUNDLE_ACCOUNT, &serialize(next))?;
        let reread = self.inner.get_raw(BUNDLE_ACCOUNT)?.map(Zeroizing::new);
        match reread.as_deref().map(|raw| parse(raw)) {
            Some(Ok(Contents::Secrets(found))) if found == *next => Ok(()),
            _ => Err(error(format!("élément « {BUNDLE_ACCOUNT} » : relecture différente"))),
        }
    }

    /// Modifie l'élément tel qu'il est au trousseau (`change` rend `false` s'il n'y a rien à
    /// écrire). La mémoire ne suit qu'une écriture relue ; après un échec d'écriture, elle sera
    /// relue à l'opération suivante.
    fn mutate(&self, state: &mut State, change: impl FnOnce(&mut Secrets) -> bool) -> Result<()> {
        Self::usable(state)?;
        let mut next = match self.read(state) {
            Ok(secrets) => secrets,
            // Disparu : la mémoire reste lisible (`frozen` bloque les écritures).
            Err(e) if state.frozen.is_some() => return Err(e),
            Err(e) => {
                state.loaded = Loaded::Failed(cause(&e));
                return Err(e);
            }
        };
        if change(&mut next) {
            if let Err(e) = self.write(&next) {
                state.loaded = Loaded::NotYet;
                return Err(e);
            }
            state.seen = true;
        }
        state.loaded = Loaded::Ready(next);
        Ok(())
    }

    /// Efface l'ancienne place d'un secret et vérifie qu'elle a disparu : `keyring` rend `Ok`
    /// sous macOS même si `SecKeychainItemDelete` échoue. La clé n'est tenue pour absente
    /// qu'après cette relecture.
    fn erase_old(&self, state: &mut State, key: &str) -> Result<()> {
        if state.stuck.contains(key) {
            return Err(crate::secrets::stale_item(crate::secrets::SERVICE, key));
        }
        self.inner.delete(key)?;
        match self.inner.get(key) {
            Ok(None) => {
                state.refused.remove(key);
                state.absent.insert(key.to_owned());
                Ok(())
            }
            Ok(Some(value)) => {
                drop(Zeroizing::new(value));
                state.stuck.insert(key.to_owned());
                Err(crate::secrets::stale_item(crate::secrets::SERVICE, key))
            }
            Err(e) => Err(e),
        }
    }

    /// Reprise d'un secret trouvé à son ancienne place : copie, relecture, puis effacement
    /// vérifié de l'ancienne place. Une étape en échec laisse l'ancien élément.
    fn adopt(&self, state: &mut State, key: &str, value: &str) {
        let copied = self.mutate(state, |secrets| {
            secrets.insert(key.to_owned(), Zeroizing::new(value.to_owned()));
            true
        });
        if let Err(e) = copied {
            eprintln!("trousseau : reprise de « {key} » reportée ({})", cause(&e));
            return;
        }
        if let Err(e) = self.erase_old(state, key) {
            eprintln!("trousseau : ancien élément « {key} » gardé ({})", cause(&e));
        }
    }
}

impl<S: RawItems> SecretStore for BundleStore<S> {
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
                let value = Zeroizing::new(value);
                self.adopt(&mut state, key, &value);
                Ok(Some(value.to_string()))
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
        self.mutate(&mut state, |secrets| {
            secrets.insert(key.to_owned(), Zeroizing::new(value.to_owned()));
            true
        })
    }

    fn delete(&self, key: &str) -> Result<()> {
        check_key(key)?;
        let mut state = self.lock()?;
        Self::usable(&state)?;
        // L'ancienne place d'abord, effacement vérifié : sinon la reprise ramènerait l'ancienne
        // valeur.
        if !state.absent.contains(key) {
            self.erase_old(&mut state, key)?;
        }
        self.mutate(&mut state, |secrets| secrets.remove(key).is_some())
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

    /// Trousseau simulé, octet pour octet : un élément par clé, chaque opération peut échouer sur
    /// une clé, et les lectures sont comptées (une lecture d'un élément présent = une demande
    /// d'accès possible sous macOS). Pannes propres au trousseau de macOS ou à `keyring` :
    /// - `tamper_bundle`, `tamper_quarantine` : ce qui est écrit n'est pas ce qui est relu ;
    /// - `fail_reread` : l'écriture de l'élément unique passe, sa relecture échoue (une fois) ;
    /// - `silent_delete` : l'effacement rend `Ok` sans avoir lieu (`SecKeychainItemDelete` ignoré).
    #[derive(Default)]
    struct Keychain {
        items: Mutex<BTreeMap<String, Vec<u8>>>,
        failing: Mutex<HashSet<(Op, String)>>,
        tamper_bundle: AtomicBool,
        tamper_quarantine: AtomicBool,
        fail_reread: AtomicBool,
        just_written: AtomicBool,
        silent_delete: Mutex<HashSet<String>>,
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
            self.put_raw(key, value.as_bytes());
        }
        fn put_raw(&self, key: &str, value: &[u8]) {
            self.items.lock().unwrap().insert(key.into(), value.to_vec());
        }
        fn raw(&self, key: &str) -> Option<Vec<u8>> {
            self.items.lock().unwrap().get(key).cloned()
        }
        fn item(&self, key: &str) -> Option<String> {
            self.raw(key).map(|v| String::from_utf8(v).unwrap())
        }
        fn keys(&self) -> Vec<String> {
            self.items.lock().unwrap().keys().cloned().collect()
        }
        fn quarantines(&self) -> Vec<String> {
            self.keys()
                .into_iter()
                .filter(|k| k.starts_with(QUARANTINE_PREFIX))
                .collect()
        }
        fn fail(&self, op: Op, key: &str, failing: bool) {
            let mut set = self.failing.lock().unwrap();
            if failing {
                set.insert((op, key.into()));
            } else {
                set.remove(&(op, key.into()));
            }
        }
        fn silent_delete(&self, key: &str, silent: bool) {
            let mut set = self.silent_delete.lock().unwrap();
            if silent {
                set.insert(key.into());
            } else {
                set.remove(key);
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
            let raw = self.raw(BUNDLE_ACCOUNT).expect("élément unique");
            match parse(&raw) {
                Ok(Contents::Secrets(secrets)) => secrets.into_iter().map(|(k, v)| (k, v.to_string())).collect(),
                _ => panic!("élément unique illisible"),
            }
        }
    }

    impl SecretStore for &Keychain {
        fn get(&self, key: &str) -> Result<Option<String>> {
            match self.get_raw(key)? {
                None => Ok(None),
                Some(bytes) => String::from_utf8(bytes)
                    .map(Some)
                    .map_err(|_| error("contenu qui n'est pas du texte (UTF-8)")),
            }
        }
        fn set(&self, key: &str, value: &str) -> Result<()> {
            self.set_raw(key, value.as_bytes())
        }
        fn delete(&self, key: &str) -> Result<()> {
            self.check(Op::Delete, key)?;
            if !self.silent_delete.lock().unwrap().contains(key) {
                self.items.lock().unwrap().remove(key);
            }
            Ok(())
        }
    }

    impl RawItems for &Keychain {
        fn get_raw(&self, key: &str) -> Result<Option<Vec<u8>>> {
            *self.reads.lock().unwrap().entry(key.into()).or_default() += 1;
            self.check(Op::Get, key)?;
            // Relecture qui suit immédiatement une écriture de l'élément unique.
            let reread = key == BUNDLE_ACCOUNT && self.just_written.swap(false, Ordering::SeqCst);
            if reread && self.fail_reread.load(Ordering::SeqCst) {
                return Err(error("accès refusé"));
            }
            Ok(self.raw(key))
        }
        fn set_raw(&self, key: &str, value: &[u8]) -> Result<()> {
            self.check(Op::Set, key)?;
            if self.slow.load(Ordering::SeqCst) {
                std::thread::sleep(std::time::Duration::from_millis(1));
            }
            let tampered = (key == BUNDLE_ACCOUNT && self.tamper_bundle.load(Ordering::SeqCst))
                || (key.starts_with(QUARANTINE_PREFIX) && self.tamper_quarantine.load(Ordering::SeqCst));
            let value = if tampered {
                &br#"{"format":1,"secrets":{}}"#[..]
            } else {
                value
            };
            self.put_raw(key, value);
            if key == BUNDLE_ACCOUNT {
                self.just_written.store(true, Ordering::SeqCst);
            }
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
        assert_eq!(session.quarantine_name(), None);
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
            assert_eq!(keychain.reads(key), 2, "{key} relu à son ancienne place");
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
            |k| k.tamper_bundle.store(true, Ordering::SeqCst),
            |k| {
                k.tamper_bundle.store(false, Ordering::SeqCst);
                // L'élément altéré a perdu « ai:anthropic » : on le remet comme avant l'essai.
                k.put(BUNDLE_ACCOUNT, r#"{"format":1,"secrets":{"ai:anthropic":"sk-ant"}}"#);
            },
        );
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
    }

    #[test]
    fn reprise_relecture_en_echec_l_ancien_reste() {
        let keychain = reprise_en_echec(
            |k| k.fail_reread.store(true, Ordering::SeqCst),
            |k| k.fail_reread.store(false, Ordering::SeqCst),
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

    /// `keyring` sous macOS rend `Ok` même si l'effacement n'a pas eu lieu : l'ancien élément n'est
    /// tenu pour effacé qu'après une relecture. Un effacement voulu ensuite ne retire pas le secret
    /// de l'élément unique tant que l'ancien est là : il ne reviendra pas au lancement suivant.
    #[test]
    fn effacement_silencieux_de_l_ancien_element_verifie() {
        let keychain = Keychain::with(&[(JIRA, "jeton")]);
        keychain.silent_delete(JIRA, true);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        assert_eq!(keychain.item(JIRA).as_deref(), Some("jeton"));
        assert!(session.delete(JIRA).is_err(), "effacement non vérifié");
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton")]));

        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton"));
        keychain.silent_delete(JIRA, false);
        session.delete(JIRA).unwrap();
        assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT]);
        assert_eq!(
            BundleStore::new(&keychain).get(JIRA).unwrap(),
            None,
            "secret effacé revenu"
        );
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

    /// La mémoire ne suit qu'une écriture relue : une écriture refusée ne laisse ni secret
    /// fantôme ni secret disparu dans la session.
    #[test]
    fn ecriture_refusee_la_memoire_ne_change_pas() {
        let keychain = Keychain::default();
        let session = BundleStore::new(&keychain);
        session.set(AI, "sk-ant").unwrap();
        keychain.fail(Op::Set, BUNDLE_ACCOUNT, true);
        assert!(session.set(AI, "sk-autre").is_err());
        assert!(session.set(JIRA, "jeton").is_err());
        assert!(session.delete(AI).is_err());
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-ant"));
        assert_eq!(session.get(JIRA).unwrap(), None);
        assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant")]));
    }

    /// Écriture passée mais relue en échec, lors d'un effacement : l'élément est relu avant
    /// l'écriture suivante, le secret effacé ne revient pas.
    #[test]
    fn effacement_non_verifie_le_secret_ne_revient_pas() {
        let keychain = Keychain::default();
        let session = BundleStore::new(&keychain);
        session.set(VAULT, "00ff").unwrap();
        session.set(JIRA, "jeton").unwrap();
        keychain.fail_reread.store(true, Ordering::SeqCst);
        assert!(session.delete(JIRA).is_err());
        keychain.fail_reread.store(false, Ordering::SeqCst);
        assert_eq!(keychain.bundle(), map(&[(VAULT, "00ff")]));
        // La mémoire est relue : la session voit ce que contient le trousseau.
        assert_eq!(session.get(JIRA).unwrap(), None);
        session.set(AI, "sk").unwrap();
        assert_eq!(keychain.bundle(), map(&[(AI, "sk"), (VAULT, "00ff")]));
        assert_eq!(session.get(JIRA).unwrap(), None);
    }

    /// Deux magasins sur le même élément (deux processus) : chacun relit l'élément avant d'écrire,
    /// aucun n'efface ce que l'autre a écrit.
    #[test]
    fn deux_magasins_ne_s_ecrasent_pas() {
        let keychain = Keychain::default();
        let first = BundleStore::new(&keychain);
        let second = BundleStore::new(&keychain);
        assert_eq!(second.get(AI).unwrap(), None);
        first.set(AI, "sk-ant").unwrap();
        second.set(JIRA, "jeton").unwrap();
        first.set(VAULT, "00ff").unwrap();
        assert_eq!(
            keychain.bundle(),
            map(&[(AI, "sk-ant"), (VAULT, "00ff"), (JIRA, "jeton")])
        );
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

    impl RawItems for Shared {
        fn get_raw(&self, key: &str) -> Result<Option<Vec<u8>>> {
            (&*self.0).get_raw(key)
        }
        fn set_raw(&self, key: &str, value: &[u8]) -> Result<()> {
            (&*self.0).set_raw(key, value)
        }
    }

    /// Élément unique illisible, quelle qu'en soit la raison : copié octet pour octet, une seule
    /// fois par contenu, nommé pour l'interface, puis remplacé à la première écriture.
    #[test]
    fn element_illisible_copie_exacte_une_seule_fois_et_nommee() {
        let invalid_utf8 = [b'{', 0xff, 0xfe, b'}'];
        let cases: [&[u8]; 5] = [
            b"pas du JSON",
            b"[1, 2]",
            br#"{"secrets":{"ai:anthropic":"sk-ant"}}"#,
            br#"{"format":1,"secrets":{"ai:anthropic":{"v":"sk"}}}"#,
            &invalid_utf8,
        ];
        for raw in cases {
            let keychain = Keychain::default();
            keychain.put_raw(BUNDLE_ACCOUNT, raw);
            // Deux sessions où l'écriture échoue : l'élément reste illisible, une seule copie.
            keychain.fail(Op::Set, BUNDLE_ACCOUNT, true);
            for _ in 0..2 {
                let session = BundleStore::new(&keychain);
                assert_eq!(session.get(AI).unwrap(), None);
                assert!(session.set(AI, "sk-ant").is_err());
                assert_eq!(session.quarantine_name(), keychain.quarantines().first().cloned());
            }
            let copies = keychain.quarantines();
            assert_eq!(copies.len(), 1, "{:?}", String::from_utf8_lossy(raw));
            assert_eq!(keychain.raw(&copies[0]).as_deref(), Some(raw));
            assert_eq!(keychain.raw(BUNDLE_ACCOUNT).as_deref(), Some(raw));

            keychain.fail(Op::Set, BUNDLE_ACCOUNT, false);
            let session = BundleStore::new(&keychain);
            session.set(AI, "sk-ant").unwrap();
            assert_eq!(keychain.bundle(), map(&[(AI, "sk-ant")]));
            assert_eq!(keychain.raw(&copies[0]).as_deref(), Some(raw));
        }
    }

    /// Copie de quarantaine impossible ou différente à la relecture : l'élément reste tel quel et
    /// rien ne s'écrit.
    #[test]
    fn element_illisible_jamais_remplace_sans_copie_relue() {
        for tamper in [false, true] {
            let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, "pas du JSON")]);
            if tamper {
                keychain.tamper_quarantine.store(true, Ordering::SeqCst);
            } else {
                *keychain.failing.lock().unwrap() = keychain
                    .keys()
                    .into_iter()
                    .map(|_| {
                        (
                            Op::Set,
                            format!(
                                "{QUARANTINE_PREFIX}{}",
                                &hex::encode(Sha256::digest(b"pas du JSON"))[..16]
                            ),
                        )
                    })
                    .collect();
            }
            let session = BundleStore::new(&keychain);
            assert!(session.get(AI).is_err(), "copie altérée : {tamper}");
            assert!(session.set(AI, "sk-ant").is_err());
            assert_eq!(keychain.item(BUNDLE_ACCOUNT).as_deref(), Some("pas du JSON"));
            assert_eq!(session.quarantine_name(), None);
        }
    }

    /// Élément écrit par une version suivante (format différent de 1, quelle que soit la forme du
    /// reste) : ni lu, ni copié, ni réécrit.
    #[test]
    fn format_inconnu_jamais_reecrit() {
        for newer in [
            r#"{"format":2,"secrets":{"ai:anthropic":"sk-ant"},"autre":1}"#,
            r#"{"format":2,"secrets":{"ai:anthropic":{"v":"sk-ant","exp":1}}}"#,
            r#"{"format":2}"#,
            r#"{"format":"2","secrets":[]}"#,
            r#"{"format":0,"secrets":{}}"#,
        ] {
            let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, newer)]);
            let session = BundleStore::new(&keychain);
            assert!(session.get(AI).is_err(), "{newer}");
            assert!(session.set(JIRA, "jeton").is_err());
            assert_eq!(keychain.item(BUNDLE_ACCOUNT).as_deref(), Some(newer));
            assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT], "{newer}");
        }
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
        keychain.tamper_bundle.store(true, Ordering::SeqCst);
        let SecretError::Unavailable(detail) = session.set(VAULT, "COFFRE-SECRET").unwrap_err();
        for secret in ["JETON-SECRET", "SK-SECRET", "COFFRE-SECRET"] {
            assert!(!detail.contains(secret), "{detail}");
        }
        let newer = Keychain::with(&[(BUNDLE_ACCOUNT, r#"{"format":2,"secrets":{"a":"SK-SECRET"}}"#)]);
        let SecretError::Unavailable(detail) = BundleStore::new(&newer).get(AI).unwrap_err();
        assert!(!detail.contains("SK-SECRET"), "{detail}");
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
    /// leurs réglages est refusé (`KeyringUnavailable`) et rien n'est effacé ; l'interface l'apprend
    /// par `status` ; tout revient au lancement suivant.
    #[test]
    fn refus_au_lancement_aucun_enregistrement_n_efface() {
        use bestiaire_secrets::MemoryStore;
        use inkoi_core::SqliteStore;
        use serde_json::json;

        use crate::error::ErrorCode;
        use crate::secrets::{connector_config, save_connector_config, session_store, SecretsStatus};

        let store = SqliteStore::open_in_memory().unwrap();
        let keychain = Keychain::default();
        let jira = |token: &str| {
            json!({ "sites": [{ "id": "acme-0", "name": "Acme", "baseUrl": "https://acme.atlassian.net",
                "deployment": "cloud", "auth": { "type": "basic", "username": "moi@acme.fr", "token": token } }] })
        };
        let session = session_store(BundleStore::new(&keychain), MemoryStore::default());
        save_connector_config(&store, "jira", &jira("jeton"), &session).unwrap();
        let before = keychain.item(BUNDLE_ACCOUNT);

        keychain.fail(Op::Get, BUNDLE_ACCOUNT, true);
        let session = session_store(BundleStore::new(&keychain), MemoryStore::default());
        let loaded = connector_config(&store, "jira", &session).unwrap();
        assert_eq!(loaded, jira(""));
        assert_eq!(
            session.status(),
            SecretsStatus {
                unread: true,
                quarantine: None
            }
        );
        keychain.fail(Op::Get, BUNDLE_ACCOUNT, false);
        for config in [&loaded, &json!({ "sites": [] })] {
            let refused = save_connector_config(&store, "jira", config, &session).unwrap_err();
            assert_eq!(refused.code, ErrorCode::KeyringUnavailable);
            assert_eq!(keychain.item(BUNDLE_ACCOUNT), before);
        }

        let session = session_store(BundleStore::new(&keychain), MemoryStore::default());
        assert_eq!(connector_config(&store, "jira", &session).unwrap(), jira("jeton"));
        assert_eq!(
            session.status(),
            SecretsStatus {
                unread: false,
                quarantine: None
            }
        );
    }

    /// L'interface apprend le nom de la copie de quarantaine.
    #[test]
    fn quarantaine_rendue_a_l_interface() {
        use bestiaire_secrets::MemoryStore;

        use crate::secrets::session_store;

        let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, "pas du JSON")]);
        let session = session_store(BundleStore::new(&keychain), MemoryStore::default());
        assert_eq!(session.get(AI).unwrap(), None);
        let status = session.status();
        assert!(!status.unread);
        assert_eq!(status.quarantine, keychain.quarantines().first().cloned());
        assert!(status.quarantine.is_some());
    }

    /// Ancien service « Notylus » dont l'effacement est rendu `Ok` sans avoir lieu (`keyring` sous
    /// macOS) : un secret repris puis effacé ne revient pas. L'effacement voulu échoue en le
    /// disant, le secret reste où il était, dans la session comme au lancement suivant.
    struct SilentLegacy {
        inner: bestiaire_secrets::MemoryStore,
        silent: AtomicBool,
        /// Toute lecture après un premier effacement est refusée (« Refuser »).
        refuse_reread: AtomicBool,
        deletes: std::sync::atomic::AtomicUsize,
    }

    impl SecretStore for &SilentLegacy {
        fn get(&self, key: &str) -> Result<Option<String>> {
            if self.refuse_reread.load(Ordering::SeqCst) && self.deletes.load(Ordering::SeqCst) > 0 {
                return Err(error("accès refusé"));
            }
            self.inner.get(key)
        }
        fn set(&self, key: &str, value: &str) -> Result<()> {
            self.inner.set(key, value)
        }
        fn delete(&self, key: &str) -> Result<()> {
            self.deletes.fetch_add(1, Ordering::SeqCst);
            if !self.silent.load(Ordering::SeqCst) {
                self.inner.delete(key)?;
            }
            Ok(())
        }
    }

    fn silent_legacy(items: &[(&str, &str)]) -> SilentLegacy {
        let legacy = SilentLegacy {
            inner: bestiaire_secrets::MemoryStore::default(),
            silent: AtomicBool::new(true),
            refuse_reread: AtomicBool::new(false),
            deletes: std::sync::atomic::AtomicUsize::new(0),
        };
        for (k, v) in items {
            legacy.inner.set(k, v).unwrap();
        }
        legacy
    }

    #[test]
    fn notylus_un_secret_efface_ne_revient_pas() {
        use crate::secrets::session_store;

        let keychain = Keychain::default();
        let legacy = silent_legacy(&[(JIRA, "jeton-notylus")]);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton-notylus"));
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton-notylus")]));
        assert!(session.delete(JIRA).is_err(), "effacement dit réussi");
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton-notylus"));
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton-notylus")]));

        // L'ancien service efface vraiment : le secret part des deux, et ne revient plus.
        legacy.silent.store(false, Ordering::SeqCst);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        session.delete(JIRA).unwrap();
        assert_eq!(session.get(JIRA).unwrap(), None);
        assert!(legacy.inner.keys().is_empty());
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(JIRA).unwrap(), None);
        assert_eq!(keychain.bundle(), map(&[]));
    }

    /// Effacement silencieux sous « Notylus », puis relecture refusée (« Refuser ») : ce n'est
    /// pas « parti ». Un effacement voulu échoue, le secret reste dans l'élément unique, et ne
    /// revient pas de « Notylus » au lancement suivant.
    #[test]
    fn notylus_relecture_refusee_apres_effacement_rien_ne_part() {
        use crate::secrets::session_store;

        let keychain = Keychain::default();
        let legacy = silent_legacy(&[(JIRA, "jeton-notylus")]);
        legacy.refuse_reread.store(true, Ordering::SeqCst);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton-notylus"));
        assert!(session.delete(JIRA).is_err(), "relecture refusée prise pour « parti »");
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton-notylus")]));

        legacy.refuse_reread.store(false, Ordering::SeqCst);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton-notylus"));
    }

    /// Ancien élément « Notylus » qui reste après son effacement : l'erreur le nomme (service et
    /// compte, à supprimer à la main), et la session ne réessaie plus (chaque essai pourrait poser
    /// une question de macOS).
    #[test]
    fn notylus_ineffacable_nomme_et_pas_de_nouvel_essai() {
        use crate::error::{Error, ErrorCode};
        use crate::secrets::session_store;

        let keychain = Keychain::default();
        let legacy = silent_legacy(&[(JIRA, "jeton-notylus")]);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(JIRA).unwrap().as_deref(), Some("jeton-notylus"));
        assert_eq!(legacy.deletes.load(Ordering::SeqCst), 1);
        for _ in 0..3 {
            let error: Error = session.delete(JIRA).unwrap_err().into();
            assert_eq!(error.code, ErrorCode::KeyringStaleItem);
            assert_eq!(error.subject.as_deref(), Some(&*format!("Notylus : {JIRA}")));
            session.set(JIRA, "nouveau").unwrap();
        }
        assert_eq!(legacy.deletes.load(Ordering::SeqCst), 1, "effacement réessayé");
        // Même règle pour un ancien élément sous « Inkoi ».
        let keychain = Keychain::with(&[(AI, "sk-ancienne")]);
        keychain.silent_delete(AI, true);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-ancienne"));
        let error: Error = session.delete(AI).unwrap_err().into();
        assert_eq!(
            (error.code, error.subject.as_deref()),
            (ErrorCode::KeyringStaleItem, Some(&*format!("Inkoi : {AI}")))
        );
        let reads = keychain.reads(AI);
        assert!(session.delete(AI).is_err());
        assert_eq!(keychain.reads(AI), reads, "effacement réessayé");
    }

    /// Clé d'IA remplacée alors que l'ancienne reste sous « Notylus » : la nouvelle sert, et un
    /// effacement voulu échoue plutôt que de ramener l'ancienne.
    #[test]
    fn notylus_une_valeur_remplacee_ne_revient_pas() {
        use crate::secrets::session_store;

        let keychain = Keychain::default();
        let legacy = silent_legacy(&[(AI, "sk-ancienne")]);
        let session = session_store(BundleStore::new(&keychain), &legacy);
        session.set(AI, "sk-nouvelle").unwrap();
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-nouvelle"));
        assert!(session.delete(AI).is_err());
        let session = session_store(BundleStore::new(&keychain), &legacy);
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk-nouvelle"));
    }

    /// Une reprise depuis « Notylus » en cours (valeur lue, pas encore copiée) et un effacement
    /// voulu en même temps : l'effacement attend la fin de la reprise, le secret ne revient pas.
    #[test]
    fn reprise_et_effacement_en_parallele_rien_ne_revient() {
        use std::sync::mpsc;

        use crate::secrets::session_store;

        /// Ancien service dont la première lecture s'arrête, valeur lue, jusqu'au signal.
        struct Paused {
            inner: bestiaire_secrets::MemoryStore,
            read: Mutex<Option<mpsc::Sender<()>>>,
            proceed: Mutex<Option<mpsc::Receiver<()>>>,
            /// Signale chaque effacement : sans verrou, il arriverait pendant la reprise.
            deleted: Mutex<mpsc::Sender<()>>,
        }
        impl SecretStore for &Paused {
            fn get(&self, key: &str) -> Result<Option<String>> {
                let value = self.inner.get(key);
                // Sorti du verrou avant d'attendre : l'effacement doit pouvoir relire.
                let read = self.read.lock().unwrap().take();
                if let Some(read) = read {
                    read.send(()).unwrap();
                    let proceed = self.proceed.lock().unwrap().take().unwrap();
                    proceed.recv().unwrap();
                }
                value
            }
            fn set(&self, key: &str, value: &str) -> Result<()> {
                self.inner.set(key, value)
            }
            fn delete(&self, key: &str) -> Result<()> {
                let _ = self.deleted.lock().unwrap().send(());
                self.inner.delete(key)
            }
        }

        let (deleted_tx, deleted_rx) = mpsc::channel();
        let (read_tx, read_rx) = mpsc::channel();
        let (proceed_tx, proceed_rx) = mpsc::channel();
        let legacy = Paused {
            inner: bestiaire_secrets::MemoryStore::default(),
            read: Mutex::new(Some(read_tx)),
            proceed: Mutex::new(Some(proceed_rx)),
            deleted: Mutex::new(deleted_tx),
        };
        legacy.inner.set(JIRA, "jeton-notylus").unwrap();
        let keychain = Keychain::default();
        let session = session_store(BundleStore::new(&keychain), &legacy);
        std::thread::scope(|scope| {
            let reader = scope.spawn(|| session.get(JIRA));
            read_rx.recv().unwrap();
            let deleter = scope.spawn(|| session.delete(JIRA));
            // Avec le verrou, l'effacement attend la reprise : aucun signal. Sans lui, il passe
            // en entier pendant la reprise, et celle-ci reprend ensuite.
            let crossed = deleted_rx.recv_timeout(std::time::Duration::from_millis(300)).is_ok();
            // Sans verrou : l'effacement finit pendant la reprise, qui reprend ensuite.
            while crossed && !deleter.is_finished() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            proceed_tx.send(()).unwrap();
            assert_eq!(reader.join().unwrap().unwrap().as_deref(), Some("jeton-notylus"));
            deleter.join().unwrap().unwrap();
            assert!(!crossed, "effacement passé pendant la reprise");
        });
        assert_eq!(session.get(JIRA).unwrap(), None, "secret effacé revenu");
        assert!(legacy.inner.keys().is_empty());
        assert_eq!(keychain.bundle(), map(&[]));
    }

    /// Formes limites du champ `format` : en double, autre que l'entier 1, ou objet mal formé.
    /// « Bloqué » : ni lu, ni copié, ni réécrit. « Quarantaine » : copié, puis remplacé.
    #[test]
    fn formats_limites() {
        let blocked = [
            r#"{"format":2,"format":2,"secrets":{}}"#,
            r#"{"format":2,"secrets":{},"secrets":{}}"#,
            r#"{"format":1,"format":2,"secrets":{}}"#,
            r#"{"format":2,"format":1,"secrets":{"ai:anthropic":"sk"}}"#,
            r#"{"format":1.0,"secrets":{"ai:anthropic":"sk"}}"#,
            r#"{"format":1e0,"secrets":{}}"#,
            r#"{"format":true,"secrets":{}}"#,
            r#"{"format":null,"secrets":{}}"#,
            r#"{"format":{"secret":"SK-SECRET"}}"#,
        ];
        for raw in blocked {
            let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, raw)]);
            let session = BundleStore::new(&keychain);
            let got = session.get(AI);
            assert!(got.is_err(), "{raw}");
            let SecretError::Unavailable(detail) = got.unwrap_err();
            assert!(!detail.contains("SK-SECRET"), "{detail}");
            assert!(session.set(JIRA, "jeton").is_err(), "{raw}");
            assert_eq!(keychain.item(BUNDLE_ACCOUNT).as_deref(), Some(raw), "{raw}");
            assert_eq!(keychain.keys(), [BUNDLE_ACCOUNT], "{raw}");
        }
        let unreadable = [
            "[2]",
            r#"[1,{"ai:anthropic":"sk"}]"#,
            "\u{feff}{\"format\":1,\"secrets\":{}}",
            r#"{"format":1,"secrets":{"a":"x","a":"y"}}"#,
            r#"{"format":1}"#,
            r#"{"format":1,"secrets":{},"secrets":{}}"#,
        ];
        for raw in unreadable {
            let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, raw)]);
            let session = BundleStore::new(&keychain);
            assert_eq!(session.get(AI).unwrap(), None, "{raw}");
            let copies = keychain.quarantines();
            assert_eq!(copies.len(), 1, "{raw}");
            assert_eq!(keychain.item(&copies[0]).as_deref(), Some(raw));
            session.set(JIRA, "jeton").unwrap();
            assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton")]));
        }
    }

    /// Élément unique effacé à la main en cours de session : rien ne le recrée avec la seule clé
    /// écrite, les lectures continuent sur la mémoire, et tout reprend au lancement suivant.
    #[test]
    fn element_efface_a_la_main_rien_ne_s_ecrit_plus() {
        let keychain = Keychain::default();
        let session = BundleStore::new(&keychain);
        session.set(AI, "sk").unwrap();
        session.set(VAULT, "00ff").unwrap();
        keychain.items.lock().unwrap().remove(BUNDLE_ACCOUNT);
        let SecretError::Unavailable(detail) = session.set(JIRA, "jeton").unwrap_err();
        assert!(detail.contains("disparu"), "{detail}");
        assert!(session.delete(AI).is_err());
        assert!(keychain.keys().is_empty());
        // Ni l'ancienne place d'un secret : un effacement refusé ne touche à rien.
        keychain.put(JIRA, "ancien");
        assert!(session.delete(JIRA).is_err());
        assert_eq!(keychain.item(JIRA).as_deref(), Some("ancien"));
        keychain.items.lock().unwrap().remove(JIRA);
        assert_eq!(session.get(AI).unwrap().as_deref(), Some("sk"));
        assert_eq!(session.get(VAULT).unwrap().as_deref(), Some("00ff"));

        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap(), None);
        session.set(JIRA, "jeton").unwrap();
        assert_eq!(keychain.bundle(), map(&[(JIRA, "jeton")]));
    }

    /// Verrou empoisonné (un fil a paniqué en le tenant) : l'interface apprend quand même le nom
    /// de la copie de quarantaine.
    #[test]
    fn quarantaine_dite_meme_verrou_empoisonne() {
        let keychain = Keychain::with(&[(BUNDLE_ACCOUNT, "pas du JSON")]);
        let session = BundleStore::new(&keychain);
        assert_eq!(session.get(AI).unwrap(), None);
        let name = session.quarantine_name();
        assert!(name.is_some());
        std::thread::scope(|scope| {
            let _ = scope
                .spawn(|| {
                    let _held = session.state.lock().unwrap();
                    panic!("fil qui panique en tenant le verrou");
                })
                .join();
        });
        assert!(session.state.is_poisoned());
        assert_eq!(session.quarantine_name(), name);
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
}
