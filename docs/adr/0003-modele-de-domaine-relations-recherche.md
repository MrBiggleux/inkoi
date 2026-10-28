# 0003. Modèle de domaine typé, relations indexées, recherche FTS5, migrations sûres

- Statut : **accepté** (28 octobre 2026)
- Décision soumise : partie du chantier B (cœur)

## Contexte

`notylus-core` stocke des pages dont le contenu est un **JSON opaque** (`pages.content TEXT`).
L'interface reconstruit tout le reste en lisant toutes les pages :

- rétroliens (`pageLinks.tsx`) ;
- agenda (`store/agenda.ts`) ;
- recherche (titres seulement).

Les nouveaux types (diagramme, projet, tableau de bord, journal) et les relations (page ↔ issue,
élément de roadmap ↔ tâche) exigent un cœur qui **comprenne** le contenu.

Deux défauts de robustesse sont à corriger (AUDIT §4) :

- les migrations ne sont pas transactionnelles ;
- un contenu illisible est remplacé par `null`.

## Choix proposé

### 1. Types de page et contenu typé

```rust
pub enum PageKind { Document, Notebook, Database, Spreadsheet, Folder,
                    Diagram, Project, Dashboard, Journal }   // journal : carnet ou document daté, verrouillable

pub enum PageContent {          // #[serde(tag = "kind", content = "content")]
    Document(DocContent),       // ProseMirror JSON, puis état Yjs (ADR 0005)
    Notebook(NotebookContent),  // pages[] (multi-pages), papier par page, calques
    Database(DatabaseContent),  // propriétés, vues ; lignes en table à part (ci-dessous)
    Spreadsheet(SheetContent),
    Diagram(DiagramContent),    // format versionné (ADR 0008)
    Project(ProjectContent),    // références vers pages, jalons, liens GitHub
    Dashboard(DashboardContent),// widgets + requêtes
    Folder(FolderContent),      // apparence, tri, filtre (dossiers intelligents)
    Unknown(serde_json::Value), // kind inconnu (version future) : conservé tel quel, jamais réécrit
}
```

- **Chaque contenu porte un `schema: u16`.** La lecture migre en mémoire les versions anciennes.
  Un contenu illisible lève une **erreur** (plus jamais `null`) et il est mis en quarantaine dans
  une table `pages_quarantine`, sans être effacé.
- **Les types TypeScript sont générés** depuis Rust avec `specta` ou `ts-rs` (à arbitrer dans
  l'issue). La CI vérifie que la génération est à jour. Gitsune les recopie à la main ; Notylus
  peut faire mieux, puis le proposer à la suite.

### 2. Métadonnées et relations en tables

| Table                                               | Rôle                                                                                                                                                      |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `page_meta`                                         | apparence (couverture, papier, police, accent), épinglée, étiquettes, date du journal, verrouillée                                                        |
| `links(src_page, src_block, dst_kind, dst_id, rel)` | `rel` ∈ `mention`, `subpage`, `embed`, `issue`, `roadmap-item`, `task`. `dst_kind` ∈ `page`, `block`, `github-issue`, `github-project-item`, `jira-issue` |
| `db_rows(db_page, row_id, values JSON, position)`   | les lignes des bases sortent du JSON de la page : indispensable pour 20 000 lignes, l'agenda et les tableaux de bord                                      |
| `tasks(id, source, title, due, done, …)`            | vue matérialisée des tâches : lignes de bases avec date, cases à cocher des documents, puces du bullet journal                                            |
| `trash(page_id, deleted_at, payload)`               | corbeille (30 jours par défaut)                                                                                                                           |

- **Le cœur extrait les relations à chaque écriture** d'une page : un parcours du contenu typé,
  dans la même transaction. Les rétroliens deviennent une requête indexée.
- **L'agenda lit `tasks`.** Les rappels sont calculés côté Rust (prérequis à l'issue n° 19).

### 3. Recherche plein texte (FTS5)

- La table virtuelle est
  `search(page_id UNINDEXED, block_id UNINDEXED, kind UNINDEXED, title, body)` avec
  `tokenize='unicode61 remove_diacritics 2'`. La recherche ignore les accents.
- Ce qui est indexé : texte des documents (bloc par bloc, pour ouvrir au bon endroit), titres,
  cellules texte des bases et tableurs, nœuds des diagrammes, **texte reconnu des carnets** (plus
  tard), issues GitHub en cache.
- Les pages d'un **journal verrouillé ne sont pas indexées** : leur index est supprimé au
  verrouillage (ADR 0012).
- La commande `search(query, filters) -> SearchHit[]` renvoie des extraits surlignés
  (`snippet()`) et un classement `bm25`.
- `rusqlite` compilé en `bundled` inclut FTS5. On le vérifie par un test.

### 4. Migrations sûres

- **Sauvegarde automatique avant toute migration** avec `VACUUM INTO 'notylus-<version>-<date>.db'`
  dans `<données>/backups/`. Les 5 dernières sont gardées.
- Chaque migration s'exécute **dans une transaction**, `user_version` compris.
- Les données sont migrées en Rust (et non en SQL seul) lorsqu'il faut parcourir le JSON.
- **Test de migration sur une vraie base v0.1** : un fichier `crates/notylus-core/tests/fixtures/v0.1.db`
  est généré par l'application v0.1 et contient tous les types de page, pièces jointes, réglages et
  état de synchronisation. La migration est testée à blanc puis comparée champ à champ.

## Conséquences

- La refonte est **progressive** : chaque table arrive dans sa propre PR, avec sa migration, et
  l'interface continue de lire `content` jusqu'au basculement de chaque type.
- La synchronisation transporte des pages typées et versionnées. Un client ancien conserve ce
  qu'il ne comprend pas (`Unknown`), ce qui corrige le risque d'effacement (AUDIT §4.9).
- L'extraction des relations coûte un parcours par écriture. La cible est de 5 ms au plus pour un
  document de 2 000 blocs (ADR 0007), écriture différée comprise.
