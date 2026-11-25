//! GitHub hors ligne (C3.2) : ce qui se lit dans le cache, ce qui se met en attente, et la
//! règle de conflit appliquée au retour du réseau.
//!
//! - **Lectures** ([`READ_ACTIONS`]) : chaque réponse est gardée (`inkoi_core::offline`) sous
//!   une clé tirée de l'action et de ses paramètres ([`cache_key`]) ; sans réseau, la dernière
//!   réponse est relue, avec sa date.
//! - **Écritures** ([`QUEUED_ACTIONS`]) : sans réseau, elles attendent dans `connector_outbox`,
//!   dans l'ordre où elles ont été faites, puis sont rejouées ([`replay`]).
//! - **Règle de conflit** (modifier une issue) : la modification garde les valeurs que
//!   l'utilisateur avait sous les yeux (`base`). Au rejeu, les valeurs actuelles du serveur sont
//!   relues en un lot (une requête GraphQL à alias par dépôt, [`snapshot_query`]) :
//!   - un champ que le serveur n'a pas changé depuis est envoyé ;
//!   - un champ que le serveur a déjà à la valeur voulue n'est pas renvoyé ;
//!   - un champ que le serveur a changé autrement : **le serveur gagne**. Rien n'est écrasé ;
//!     la modification reste dans la file, en conflit, avec les valeurs du serveur, et est
//!     **proposée de nouveau** à l'utilisateur, qui peut l'appliquer quand même, la publier en
//!     commentaire (titre, description) ou l'abandonner.
//!
//!   Un commentaire, une issue créée ou un déplacement dans un tableau n'ont pas de conflit :
//!   ils sont envoyés tels quels. Une modification refusée par le serveur (droits, issue
//!   supprimée, compte retiré) reste dans la file, en échec : jamais perdue sans l'accord de
//!   l'utilisateur.

use std::collections::{BTreeMap, HashMap};

use async_trait::async_trait;
use bestiaire_connectors::github::RepoRef;
use bestiaire_connectors::{Error, ErrorCode, Result};
use inkoi_core::offline::{OutboxItem, OutboxStatus};
use serde::Serialize;
use serde_json::{json, Map, Value};

/// Lectures gardées pour la consultation hors ligne.
pub const READ_ACTIONS: &[&str] = &[
    "repositories",
    "repository_overview",
    "repository",
    "issues",
    "issue",
    "issue_titles",
    "issue_meta",
    "pull_requests",
    "my_pull_requests",
    "pull_request_lists",
    "contributor_stats",
    "projects",
    "account_projects",
    "project_board",
];

/// Lectures coûteuses pour GitHub, relues au plus une fois par période (secondes) : tant que la
/// réponse gardée est plus récente, elle est rendue sans requête.
pub const MAX_AGE: &[(&str, i64)] = &[("contributor_stats", 3600)];

/// Réponse gardée encore assez récente pour `action` (âge en secondes) ; jamais une réponse
/// incomplète (`computing` : GitHub calculait encore).
pub fn fresh_enough(action: &str, value: &Value, age: i64) -> bool {
    let Some((_, max)) = MAX_AGE.iter().find(|(a, _)| *a == action) else {
        return false;
    };
    (0..*max).contains(&age) && value.get("computing") != Some(&Value::Bool(true))
}

/// Écritures mises en attente sans réseau.
pub const QUEUED_ACTIONS: &[&str] = &[
    "create_issue",
    "update_issue",
    "comment_issue",
    "move_project_item",
    "add_to_project",
];

/// Champs d'une issue que `update_issue` peut changer, comparés au rejeu.
pub const ISSUE_FIELDS: &[&str] = &["title", "body", "state", "labels", "assignees"];

/// Issues relues par requête GraphQL.
pub const SNAPSHOT_BATCH: usize = 50;

/// Erreur due au réseau (pas de connexion, délai dépassé) : la lecture vient du cache,
/// l'écriture attend.
pub fn is_offline(error: &Error) -> bool {
    matches!(error.code, ErrorCode::Network | ErrorCode::Timeout)
}

/// JSON aux clés triées, quel que soit l'ordre reçu.
fn canonical(value: &Value) -> Value {
    match value {
        Value::Object(map) => {
            let sorted: BTreeMap<_, _> = map.iter().map(|(k, v)| (k.clone(), canonical(v))).collect();
            Value::Object(sorted.into_iter().collect())
        }
        Value::Array(items) => Value::Array(items.iter().map(canonical).collect()),
        other => other.clone(),
    }
}

/// Clé du cache d'une lecture : l'action et ses paramètres (sans le compte, qui a sa colonne),
/// clés triées ; `None` pour une action qui ne se garde pas.
pub fn cache_key(action: &str, input: &Value) -> Option<String> {
    if !READ_ACTIONS.contains(&action) {
        return None;
    }
    let mut params = input.as_object().cloned().unwrap_or_default();
    params.remove("accountId");
    params.retain(|_, v| !v.is_null());
    Some(format!("{action}:{}", canonical(&Value::Object(params))))
}

/// Valeur comparable d'un champ : listes triées sans casse (étiquettes et identifiants
/// GitHub ne la distinguent pas), textes aux fins de ligne unifiées, sans blancs finals.
fn comparable(field: &str, value: Option<&Value>) -> Value {
    match (field, value) {
        ("labels" | "assignees", Some(Value::Array(items))) => {
            let mut names: Vec<String> = items.iter().filter_map(|v| v.as_str().map(str::to_lowercase)).collect();
            names.sort();
            names.dedup();
            json!(names)
        }
        ("labels" | "assignees", _) => json!([]),
        (_, Some(Value::String(text))) => json!(text.replace("\r\n", "\n").trim_end()),
        (_, Some(Value::Null) | None) => json!(""),
        (_, Some(other)) => other.clone(),
    }
}

/// Ce que le rejeu fait d'une modification d'issue.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct Resolution {
    /// Champs à envoyer (vide : rien).
    pub send: Map<String, Value>,
    /// Champs en conflit, avec leur valeur locale : ils restent dans la file.
    pub conflicts: Map<String, Value>,
    /// Valeurs du serveur des champs en conflit.
    pub server: Map<String, Value>,
}

/// Règle de conflit d'une modification d'issue (voir le module).
pub fn resolve(
    update: &Map<String, Value>,
    base: Option<&Map<String, Value>>,
    server: &Map<String, Value>,
) -> Resolution {
    let mut resolution = Resolution::default();
    for field in ISSUE_FIELDS {
        let Some(local) = update.get(*field) else { continue };
        let now = comparable(field, server.get(*field));
        if comparable(field, Some(local)) == now {
            continue;
        }
        // Sans valeur de départ connue, la modification s'applique (dernier qui écrit gagne).
        let unchanged = base
            .and_then(|b| b.get(*field))
            .is_none_or(|before| comparable(field, Some(before)) == now);
        if unchanged {
            resolution.send.insert((*field).into(), local.clone());
        } else {
            resolution.conflicts.insert((*field).into(), local.clone());
            resolution
                .server
                .insert((*field).into(), server.get(*field).cloned().unwrap_or(Value::Null));
        }
    }
    // La raison de fermeture suit l'état.
    if let Some(reason) = update.get("stateReason") {
        if resolution.send.contains_key("state") {
            resolution.send.insert("stateReason".into(), reason.clone());
        } else if resolution.conflicts.contains_key("state") {
            resolution.conflicts.insert("stateReason".into(), reason.clone());
        }
    }
    resolution
}

/// Requête GraphQL des valeurs actuelles de plusieurs issues d'un dépôt (une seule requête,
/// un alias par issue).
pub fn snapshot_query(numbers: &[u64]) -> String {
    let fields: String = numbers
        .iter()
        .map(|n| {
            format!(
                "i{n}: issue(number: {n}) {{ title body state stateReason \
                 labels(first: 100) {{ nodes {{ name }} }} assignees(first: 100) {{ nodes {{ login }} }} }} "
            )
        })
        .collect();
    format!("query($owner: String!, $name: String!) {{ repository(owner: $owner, name: $name) {{ {fields}}} }}")
}

/// Valeurs d'une issue lue par [`snapshot_query`], dans la forme de `update_issue`.
pub fn parse_snapshot(node: &Value) -> Option<Map<String, Value>> {
    let object = node.as_object()?;
    let names = |list: &str, key: &str| -> Value {
        json!(node[list]["nodes"]
            .as_array()
            .map(|nodes| nodes.iter().filter_map(|n| n[key].as_str()).collect::<Vec<_>>())
            .unwrap_or_default())
    };
    let lower = |v: &Value| v.as_str().map(|s| s.to_lowercase().replace('_', "-"));
    let mut map = Map::new();
    let text = |key: &str| json!(object.get(key).and_then(Value::as_str).unwrap_or_default());
    map.insert("title".into(), text("title"));
    map.insert("body".into(), text("body"));
    map.insert(
        "state".into(),
        json!(lower(&node["state"]).unwrap_or_else(|| "open".into())),
    );
    map.insert("stateReason".into(), json!(lower(&node["stateReason"])));
    map.insert("labels".into(), names("labels", "name"));
    map.insert("assignees".into(), names("assignees", "login"));
    Some(map)
}

/// Lit le résultat de [`snapshot_query`] : numéro → valeurs (une issue absente n'y est pas).
pub fn parse_snapshots(repository: &Value, numbers: &[u64]) -> Snapshots {
    numbers
        .iter()
        .filter_map(|n| parse_snapshot(&repository[format!("i{n}")]).map(|s| (*n, s)))
        .collect()
}

/// Valeurs actuelles des issues d'un dépôt, par numéro.
pub type Snapshots = HashMap<u64, Map<String, Value>>;

/// Bilan d'un rejeu.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FlushReport {
    pub sent: u32,
    pub conflicts: u32,
    pub failed: u32,
    /// Encore en attente (réseau toujours absent).
    pub remaining: u32,
    /// Le réseau manquait encore : le rejeu s'est arrêté.
    pub offline: bool,
}

/// Le connecteur, vu du rejeu.
#[async_trait]
pub trait Remote: Send + Sync {
    async fn invoke(&self, action: &str, input: Value) -> Result<Value>;
}

/// La file, vue du rejeu (base de l'application, ou mémoire dans les tests).
#[async_trait]
pub trait Outbox: Send + Sync {
    async fn pending(&self) -> Result<Vec<OutboxItem>>;
    async fn remove(&self, id: i64) -> Result<()>;
    async fn mark(&self, id: i64, status: OutboxStatus, error: Option<Value>, server: Option<Value>) -> Result<()>;
    async fn replace(&self, id: i64, input: Value, base: Option<Value>) -> Result<()>;
}

fn error_json(error: &Error) -> Value {
    serde_json::to_value(error).unwrap_or(Value::Null)
}

fn input_with(item: &OutboxItem, fields: &Map<String, Value>) -> Value {
    let mut input = Map::new();
    for key in ["accountId", "repo", "number"] {
        if let Some(value) = item.input.get(key) {
            input.insert(key.into(), value.clone());
        }
    }
    input.extend(fields.clone());
    Value::Object(input)
}

/// Rejoue les modifications en attente, dans l'ordre. Les valeurs du serveur des issues
/// modifiées sont lues d'abord, par lots ([`SNAPSHOT_BATCH`] par requête et par dépôt). Le
/// rejeu s'arrête dès que le réseau manque : le reste attend le prochain essai.
pub async fn replay(remote: &dyn Remote, outbox: &dyn Outbox) -> Result<FlushReport> {
    let items = outbox.pending().await?;
    let mut report = FlushReport::default();

    // Valeurs du serveur des issues modifiées, par compte et dépôt.
    let mut wanted: BTreeMap<(String, String), Vec<u64>> = BTreeMap::new();
    for item in items.iter().filter(|i| i.action == "update_issue") {
        if let (Some(repo), Some(number)) = (item.input["repo"].as_str(), item.input["number"].as_u64()) {
            wanted
                .entry((item.account.clone(), repo.to_owned()))
                .or_default()
                .push(number);
        }
    }
    let mut snapshots: HashMap<(String, String), Result<Snapshots>> = HashMap::new();
    for ((account, repo), mut numbers) in wanted {
        numbers.sort_unstable();
        numbers.dedup();
        let mut found = HashMap::new();
        let mut failure = None;
        for chunk in numbers.chunks(SNAPSHOT_BATCH) {
            let input = json!({ "accountId": account, "repo": repo, "numbers": chunk });
            match remote.invoke("issue_snapshots", input).await {
                Ok(value) => {
                    for (number, snapshot) in value.as_object().into_iter().flatten() {
                        if let (Ok(n), Some(s)) = (number.parse::<u64>(), snapshot.as_object()) {
                            found.insert(n, s.clone());
                        }
                    }
                }
                Err(e) if is_offline(&e) => {
                    report.offline = true;
                    report.remaining = items.len() as u32;
                    return Ok(report);
                }
                Err(e) => {
                    failure = Some(e);
                    break;
                }
            }
        }
        snapshots.insert((account, repo), failure.map_or(Ok(found), Err));
    }

    for (index, item) in items.iter().enumerate() {
        // Modification d'issue : seuls les champs sans conflit partent.
        let mut conflict = None;
        let input = if item.action == "update_issue" {
            let repo = item.input["repo"].as_str().unwrap_or_default().to_owned();
            let number = item.input["number"].as_u64().unwrap_or_default();
            let snapshot = match snapshots.get(&(item.account.clone(), repo.clone())) {
                Some(Ok(found)) => found
                    .get(&number)
                    .cloned()
                    .ok_or_else(|| Error::new(ErrorCode::IssueNotFound).subject(format!("{repo}#{number}"))),
                Some(Err(e)) => Err(e.clone()),
                None => Err(Error::invalid_input("repo")),
            };
            let snapshot = match snapshot {
                Ok(s) => s,
                Err(e) => {
                    outbox
                        .mark(item.id, OutboxStatus::Failed, Some(error_json(&e)), None)
                        .await?;
                    report.failed += 1;
                    continue;
                }
            };
            let fields = item.input.as_object().cloned().unwrap_or_default();
            let resolution = resolve(&fields, item.base.as_ref().and_then(Value::as_object), &snapshot);
            if !resolution.conflicts.is_empty() {
                conflict = Some(resolution.clone());
            }
            (!resolution.send.is_empty()).then(|| input_with(item, &resolution.send))
        } else {
            Some(item.input.clone())
        };
        // Envoi d'abord : si le réseau manque, la modification reste entière dans la file.
        if let Some(input) = input {
            match remote.invoke(&item.action, input).await {
                Ok(_) => {}
                Err(e) if is_offline(&e) => {
                    report.offline = true;
                    report.remaining = (items.len() - index) as u32;
                    return Ok(report);
                }
                Err(e) => {
                    outbox
                        .mark(item.id, OutboxStatus::Failed, Some(error_json(&e)), None)
                        .await?;
                    report.failed += 1;
                    continue;
                }
            }
        }
        match conflict {
            // Le reste (en conflit) est proposé de nouveau, avec les valeurs du serveur.
            Some(resolution) => {
                outbox
                    .replace(item.id, input_with(item, &resolution.conflicts), item.base.clone())
                    .await?;
                let server = Value::Object(resolution.server);
                outbox.mark(item.id, OutboxStatus::Conflict, None, Some(server)).await?;
                report.conflicts += 1;
            }
            None => {
                outbox.remove(item.id).await?;
                report.sent += 1;
            }
        }
    }
    Ok(report)
}

/// Dépôt d'une entrée (`owner/name`) validé.
pub fn repo_of(input: &Value) -> Result<RepoRef> {
    RepoRef::parse(input["repo"].as_str().unwrap_or_default())
}

#[cfg(test)]
mod tests {

    #[test]
    fn statistics_are_read_at_most_once_an_hour() {
        let ready = json!({ "computing": false, "commits": 3 });
        assert!(fresh_enough("contributor_stats", &ready, 59 * 60));
        assert!(!fresh_enough("contributor_stats", &ready, 3600));
        assert!(!fresh_enough("contributor_stats", &ready, -5));
        assert!(!fresh_enough("contributor_stats", &json!({ "computing": true }), 10));
        // Les autres lectures partent toujours sur le réseau.
        assert!(!fresh_enough("issues", &ready, 10));
    }

    use super::*;
    use chrono::Utc;
    use inkoi_core::store::SqliteStore;
    use std::sync::Mutex;

    fn map(value: Value) -> Map<String, Value> {
        value.as_object().cloned().unwrap()
    }

    #[test]
    fn cle_du_cache_stable_sans_le_compte() {
        let a = cache_key(
            "issues",
            &json!({ "repo": "o/r", "state": "open", "accountId": "moi", "search": null }),
        );
        let b = cache_key("issues", &json!({ "state": "open", "repo": "o/r" }));
        assert_eq!(a, b);
        assert_eq!(a.as_deref(), Some(r#"issues:{"repo":"o/r","state":"open"}"#));
        assert_ne!(a, cache_key("issues", &json!({ "repo": "o/r", "state": "closed" })));
        assert_eq!(cache_key("update_issue", &json!({})), None);
    }

    #[test]
    fn le_serveur_gagne_seuls_les_champs_intacts_partent() {
        let base = map(json!({ "title": "Avant", "body": "Texte", "labels": ["bug"], "state": "open" }));
        let server = map(json!({
            "title": "Changé sur GitHub", "body": "Texte\r\n", "labels": ["Bug"], "state": "open", "assignees": []
        }));
        let update = map(json!({
            "title": "Mon titre", "body": "Mon texte", "labels": ["bug", "ui"], "state": "closed",
            "stateReason": "completed", "assignees": []
        }));
        let r = resolve(&update, Some(&base), &server);
        // Titre changé des deux côtés : conflit ; le reste part (casse et fins de ligne ignorées).
        assert_eq!(r.conflicts, map(json!({ "title": "Mon titre" })));
        assert_eq!(r.server, map(json!({ "title": "Changé sur GitHub" })));
        assert_eq!(
            r.send,
            map(json!({ "body": "Mon texte", "labels": ["bug", "ui"], "state": "closed", "stateReason": "completed" }))
        );
        // Déjà à la valeur voulue : rien à envoyer.
        let same = resolve(&map(json!({ "title": "Changé sur GitHub" })), Some(&base), &server);
        assert_eq!(same, Resolution::default());
        // Sans valeur de départ : la modification s'applique.
        assert_eq!(
            resolve(&map(json!({ "title": "X" })), None, &server).send,
            map(json!({ "title": "X" }))
        );
    }

    #[test]
    fn instantanes_lus_par_alias() {
        let query = snapshot_query(&[3, 7]);
        assert!(query.contains("i3: issue(number: 3)") && query.contains("i7: issue(number: 7)"));
        let repository = json!({
            "i3": { "title": "T", "body": null, "state": "CLOSED", "stateReason": "NOT_PLANNED",
                    "labels": { "nodes": [{ "name": "bug" }] }, "assignees": { "nodes": [{ "login": "zoe" }] } },
            "i7": null
        });
        let found = parse_snapshots(&repository, &[3, 7]);
        assert_eq!(found.len(), 1);
        assert_eq!(
            Value::Object(found[&3].clone()),
            json!({ "title": "T", "body": "", "state": "closed", "stateReason": "not-planned",
                    "labels": ["bug"], "assignees": ["zoe"] })
        );
    }

    /// File de la base de l'application, en mémoire.
    struct Store(Mutex<SqliteStore>);

    fn failed(e: inkoi_core::error::CoreError) -> Error {
        Error::new(ErrorCode::Failed).detail(e)
    }

    #[async_trait]
    impl Outbox for Store {
        async fn pending(&self) -> Result<Vec<OutboxItem>> {
            let items = self.0.lock().unwrap().outbox_list("github").map_err(failed)?;
            Ok(items
                .into_iter()
                .filter(|i| i.status == OutboxStatus::Pending)
                .collect())
        }
        async fn remove(&self, id: i64) -> Result<()> {
            self.0.lock().unwrap().outbox_remove(id).map(|_| ()).map_err(failed)
        }
        async fn mark(&self, id: i64, status: OutboxStatus, error: Option<Value>, server: Option<Value>) -> Result<()> {
            let store = self.0.lock().unwrap();
            store
                .outbox_mark(id, status, error.as_ref(), server.as_ref(), Utc::now())
                .map_err(failed)
        }
        async fn replace(&self, id: i64, input: Value, base: Option<Value>) -> Result<()> {
            let store = self.0.lock().unwrap();
            store
                .outbox_replace(id, &input, base.as_ref(), Utc::now())
                .map_err(failed)
        }
    }

    /// GitHub simulé : valeurs des issues, appels reçus, réseau coupé à la demande.
    #[derive(Default)]
    struct Fake {
        issues: Mutex<HashMap<u64, Value>>,
        calls: Mutex<Vec<(String, Value)>>,
        offline: Mutex<bool>,
    }

    #[async_trait]
    impl Remote for Fake {
        async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
            if *self.offline.lock().unwrap() {
                return Err(Error::new(ErrorCode::Network));
            }
            self.calls.lock().unwrap().push((action.to_owned(), input.clone()));
            let mut issues = self.issues.lock().unwrap();
            match action {
                "issue_snapshots" => Ok(Value::Object(
                    input["numbers"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .filter_map(|n| issues.get(&n.as_u64().unwrap()).map(|i| (n.to_string(), i.clone())))
                        .collect(),
                )),
                "update_issue" => {
                    let number = input["number"].as_u64().unwrap();
                    let issue = issues
                        .get_mut(&number)
                        .ok_or_else(|| Error::new(ErrorCode::IssueNotFound))?;
                    for field in ISSUE_FIELDS {
                        if let Some(v) = input.get(*field) {
                            issue[*field] = v.clone();
                        }
                    }
                    Ok(issue.clone())
                }
                "comment_issue" => Ok(json!({ "id": "c1" })),
                other => Err(Error::new(ErrorCode::UnknownAction).subject(other)),
            }
        }
    }

    fn issue(title: &str) -> Value {
        json!({ "title": title, "body": "", "state": "open", "stateReason": null, "labels": [], "assignees": [] })
    }

    #[tokio::test]
    async fn rejeu_dans_l_ordre_conflit_propose_de_nouveau_une_requete_par_depot() {
        let store = Store(Mutex::new(SqliteStore::open_in_memory().unwrap()));
        let fake = Fake::default();
        fake.issues
            .lock()
            .unwrap()
            .extend([(1, issue("Un")), (2, issue("Changé ailleurs"))]);
        {
            let s = store.0.lock().unwrap();
            let now = Utc::now();
            let update = |n: u64, title: &str| json!({ "repo": "o/r", "number": n, "title": title, "state": "closed" });
            s.outbox_push(
                "github",
                "moi",
                "update_issue",
                &update(1, "Un, corrigé"),
                Some(&json!({ "title": "Un" })),
                now,
            )
            .unwrap();
            s.outbox_push(
                "github",
                "moi",
                "update_issue",
                &update(2, "Deux, corrigé"),
                Some(&json!({ "title": "Deux" })),
                now,
            )
            .unwrap();
            s.outbox_push(
                "github",
                "moi",
                "comment_issue",
                &json!({ "repo": "o/r", "number": 1, "body": "Vu" }),
                None,
                now,
            )
            .unwrap();
            s.outbox_push("github", "moi", "update_issue", &update(9, "Disparue"), None, now)
                .unwrap();
        }
        // Sans réseau : rien ne bouge.
        *fake.offline.lock().unwrap() = true;
        let report = replay(&fake, &store).await.unwrap();
        assert!(report.offline);
        assert_eq!(store.pending().await.unwrap().len(), 4);

        *fake.offline.lock().unwrap() = false;
        let report = replay(&fake, &store).await.unwrap();
        assert_eq!(
            report,
            FlushReport {
                sent: 2,
                conflicts: 1,
                failed: 1,
                remaining: 0,
                offline: false
            }
        );
        // Une seule lecture des valeurs du serveur pour les trois issues du dépôt.
        let calls = fake.calls.lock().unwrap().clone();
        assert_eq!(calls.iter().filter(|(a, _)| a == "issue_snapshots").count(), 1);
        // Issue 2 : l'état part, le titre (changé ailleurs) reste proposé.
        let issues = fake.issues.lock().unwrap().clone();
        assert_eq!(issues[&1]["title"], "Un, corrigé");
        assert_eq!(
            (issues[&2]["title"].as_str(), issues[&2]["state"].as_str()),
            (Some("Changé ailleurs"), Some("closed"))
        );
        let left = store.0.lock().unwrap().outbox_list("github").unwrap();
        assert_eq!(left.len(), 2);
        assert_eq!(left[0].status, OutboxStatus::Conflict);
        assert_eq!(
            left[0].input,
            json!({ "repo": "o/r", "number": 2, "title": "Deux, corrigé" })
        );
        assert_eq!(left[0].server, Some(json!({ "title": "Changé ailleurs" })));
        assert_eq!(left[1].status, OutboxStatus::Failed);
        assert_eq!(left[1].error.as_ref().unwrap()["code"], "issueNotFound");
    }

    #[tokio::test]
    async fn reseau_perdu_pendant_l_envoi_rien_n_est_perdu() {
        struct Flaky(Fake);
        #[async_trait]
        impl Remote for Flaky {
            async fn invoke(&self, action: &str, input: Value) -> Result<Value> {
                if action == "update_issue" {
                    return Err(Error::new(ErrorCode::Timeout));
                }
                self.0.invoke(action, input).await
            }
        }
        let store = Store(Mutex::new(SqliteStore::open_in_memory().unwrap()));
        let fake = Flaky(Fake::default());
        fake.0.issues.lock().unwrap().insert(1, issue("Changé ailleurs"));
        let input = json!({ "repo": "o/r", "number": 1, "title": "Mien", "state": "closed" });
        store
            .0
            .lock()
            .unwrap()
            .outbox_push(
                "github",
                "moi",
                "update_issue",
                &input,
                Some(&json!({ "title": "Avant" })),
                Utc::now(),
            )
            .unwrap();
        let report = replay(&fake, &store).await.unwrap();
        assert!(report.offline);
        // La modification est restée entière, en attente.
        let left = store.pending().await.unwrap();
        assert_eq!(left[0].input, input);
    }
}
