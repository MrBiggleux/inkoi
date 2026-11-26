# Format d'une page Tableau de bord (C6.1 à C6.5)

Une page Tableau de bord (`kind: "dashboard"`, schéma 1) range des **widgets** sur une grille de 12
colonnes. Chaque widget porte sa **requête** (quelles données) et son **rendu** (comment les montrer) ;
le cœur exécute les requêtes (`dashboard.rs`, ADR 0006), l'interface ne fait qu'afficher. Le cœur
vérifie la forme (`content.rs`, `validate`) : `widgets` est une liste d'objets ayant chacun un `id`.
Les champs inconnus d'une version plus récente, widget ou rendu compris, sont gardés tels quels.

```json
{
  "widgets": [
    {
      "id": "w1",
      "title": "Clients",
      "x": 0,
      "y": 0,
      "w": 3,
      "h": 2,
      "view": { "type": "count" },
      "query": {
        "source": "database",
        "pageId": "…",
        "viewId": "v-open",
        "filters": [{ "propertyId": "statut", "operator": "equals", "value": "Client" }],
        "filterMode": "and"
      }
    },
    {
      "id": "w2",
      "title": "À propos",
      "x": 3,
      "y": 0,
      "w": 6,
      "h": 2,
      "view": { "type": "note", "text": "…" }
    }
  ]
}
```

## Placement

| Champ | Rôle                                                        |
| ----- | ----------------------------------------------------------- |
| `x`   | Colonne de gauche, de 0 à 11.                               |
| `y`   | Ligne du haut, à partir de 0 (une ligne : 6 rem à l'écran). |
| `w`   | Largeur en colonnes, de 2 à 12 ; `x + w` ne dépasse pas 12. |
| `h`   | Hauteur en lignes, de 1 à 8.                                |

Aucun chevauchement : un widget déplacé ou agrandi garde sa place, ceux qu'il touche descendent, puis
tout remonte autant que possible (`src/features/dashboard/model.ts`, `settle`). Une valeur hors grille
est ramenée dedans à la lecture. Ordre de tabulation : lignes, puis colonnes.

## Rendus (`view.type`)

| Type       | Affiche                                                                                 |
| ---------- | --------------------------------------------------------------------------------------- |
| `count`    | Le nombre de lignes retenues par la requête, et le total de la base.                    |
| `metric`   | La valeur de `query.aggregate` (nombre, somme, moyenne, minimum, maximum).              |
| `chart`    | Les groupes de `query.groupBy` en `view.chart` : `bar`, `line`, `area` ou `donut`.      |
| `list`     | Les lignes de `query.rows` (titre et colonnes), dans l'ordre de `query.sorts`.          |
| `timeline` | Les lignes datées par `view.propertyId`, triées par date, avec le repère d'aujourd'hui. |
| `note`     | Le texte `view.text`, sans requête.                                                     |
| `github`   | Données GitHub (C6.3), sans requête : voir « Widget GitHub » ci-dessous.                |
| autre      | Rendu d'une version plus récente : conservé, signalé, jamais réécrit.                   |

### Widget GitHub (`github`)

Aucune `query` : le widget lit GitHub par `githubRead` (cache C3.2 : hors ligne, la dernière
réponse gardée s'affiche avec sa date). Un nombre fixe de lectures par widget, jamais une par
élément.

| Champ de `view` | Sens                                                                                     |
| --------------- | ---------------------------------------------------------------------------------------- |
| `source`        | `repos`, `pulls`, `issues`, `stats` ou `project`.                                        |
| `accountId`     | Compte GitHub (identifiant du réglage) ; absent : le premier compte.                     |
| `repo`          | `propriétaire/nom` (`issues`, `stats`).                                                  |
| `list`          | `authored`, `reviewRequested` ou `assigned` (`pulls`).                                   |
| `milestone`     | Titre d'un jalon (`issues`) : avancement = fermées / (ouvertes + fermées).               |
| `login`         | Personne suivie (`stats`) ; absente : le compte connecté.                                |
| `weeks`         | 4, 12, 26 ou 52 (`stats`).                                                               |
| `projectId`     | Projet GitHub (`project`) ; `layout` : `list` ou `board` (colonnes du champ « Status »). |
| `limit`         | Éléments montrés (1 à 50, 8 par défaut).                                                 |

Lectures : `repository_overview`, `pull_request_lists`, `issues` (ouvertes, plus les fermées
du jalon), `contributor_stats`, `project_board`. Une valeur inattendue reprend sa valeur par
défaut (`readGitHubView`, `src/features/dashboard/github.ts`).

## Requête (`query`)

`source: "database"` : les lignes de la base `pageId` ; si `viewId` est donné, les filtres de cette vue
s'appliquent, puis les `filters` propres au widget (même forme que ceux des vues, `filterMode` « et »
ou « ou », groupes imbriqués). Les tris de la vue sont ignorés ; ceux du widget (`sorts`) ordonnent les
lignes rendues.

Champs de C6.2, tous facultatifs (`src/features/dashboard/model.ts`, `SummarySpec`) :

| Champ       | Forme                                                                       | Résultat                                   |
| ----------- | --------------------------------------------------------------------------- | ------------------------------------------ |
| `sorts`     | `[{ "propertyId", "direction": "asc" \| "desc" }]`                          | ordre de `rows`                            |
| `aggregate` | `{ "op": "count" \| "sum" \| "avg" \| "min" \| "max", "propertyId" }`       | `value`, `aggregated` (nom, type)          |
| `groupBy`   | `{ "propertyId", "bucket": "day" \| "week" \| "month" \| "year", "limit" }` | `groups`, `grouped` (nom, type)            |
| `rows`      | `{ "limit" (1 à 200), "propertyIds": [] }`                                  | `rows` (`id`, `title`, `cells`), `columns` |

- **Agrégat** : seulement sur une propriété `number` ; les cellules vides ne comptent pas. Moyenne,
  minimum et maximum sans aucune valeur : pas de `value`.
- **Groupes** `{ key, label, count, value, other? }`, l'agrégat calculé par groupe : options dans leur
  ordre (sélection multiple : une ligne compte dans chacune de ses options) ; case à cocher `true` puis
  `false` ; date par période (semaine du lundi, clé ISO : `2026-11-02`, `2026-11`, `2026`) dans l'ordre
  du temps ; texte sans accents ni casse, les plus nombreux d'abord. Lignes sans valeur : clé vide, à la
  fin. Au-delà de `limit`, les groupes restants sont réunis (`other: true`) ; pour des dates, seules les
  périodes les plus récentes restent.
- **Lignes** : texte affiché des cellules (options par leur nom, dates en ISO mises en forme par
  l'interface) ; formules, relations et cumuls ne sont pas rendus.
- Agréger ou regrouper une formule, une relation ou un cumul : `unsupportedQuery` ; propriété disparue :
  `propertyNotFound`.

Suite de cas partagée par le cœur et le moteur de démonstration :
`crates/inkoi-core/tests/fixtures/dashboard_summaries.json`.

Commande `dashboard_run(widgets, today)` : l'interface envoie les widgets affichés (même pas encore
enregistrés) ; le cœur regroupe les requêtes par base et lit les lignes de chaque base **une seule fois**
(`SqliteStore::summarize_rows`). Résultat par widget : `{ id, count, total, value?, groups?, rows?,
columns?, aggregated?, grouped? }` ou `{ id, error }`, avec `error` parmi `pageNotFound`,
`notDatabase`, `viewNotFound`, `propertyNotFound`, `unsupportedQuery` (filtre ou agrégat sur une
formule, une relation…), `unknownSource`. Un widget en erreur n'empêche pas les autres, même sur la
même base.

Cible (ADR 0007) : 6 widgets sur la base de 20 000 lignes en moins de 200 ms ; mesuré à 80 à 86 ms
pour des comptages, à 85 à 112 ms pour des widgets agrégés, regroupés et triés (`docs/PERFORMANCE.md`).

### Widget Jira (`jira`)

Aucune `query`. Jira n'a pas de cache dans le cœur : comme les blocs Jira de l'éditeur, le
dernier résultat est gardé **dans le widget** (`view.last`), résumé : compteurs et premiers
tickets compactés (sans description). Il s'affiche hors ligne avec son âge ; il est relu au bout
de dix minutes, quand la source change ou sur « Actualiser ».

| Champ de `view` | Sens                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `source`        | `mine` (mes tickets en cours), `filter`, `jql` ou `board`.                 |
| `siteId`        | Site Jira ; absent : le premier site.                                      |
| `filterId`      | Filtre enregistré (`filter`), avec `filterName` pour l'affichage.          |
| `jql`           | Requête JQL (`jql`).                                                       |
| `boardId`       | Tableau (`board`), avec `boardName`.                                       |
| `display`       | `list` ou `chart`.                                                         |
| `groupBy`       | `status`, `priority`, `assignee` ou `type` (graphique).                    |
| `chart`         | `bar` ou `donut`.                                                          |
| `limit`         | Tickets montrés et gardés (1 à 50, 8 par défaut).                          |
| `last`          | `{ key, fetchedAt, total, truncated, groups, columns?, sprint?, issues }`. |

`last.key` résume le site et la source : un résultat obtenu avec d'autres réglages est ignoré.
Les compteurs portent sur 500 tickets au plus (`truncated` s'il en restait). Lecture et résumé :
`src/features/dashboard/jira.ts`.

## Proposition de l'IA (C6.4)

« Proposer avec l'IA » ne change pas le format : les widgets retenus sont des widgets ordinaires
(`count`, `metric`, `chart`, `list`, `timeline`) avec leur requête, ajoutés comme à la main.

- **Envoyé** : le nom de la base, celui de la vue choisie et ses propriétés (identifiant, nom,
  type, noms des options d'une liste ; les propriétés calculées sont marquées) ; des lignes
  d'exemple (texte affiché) seulement si l'utilisateur en choisit 5 ou 20. Le texte se lit avant
  l'envoi. Jamais toute la base, jamais une page du journal.
- **Reçu** : `{"widgets":[…]}`, relu contre le schéma (`readProposals`,
  `src/features/dashboard/aiProposal.ts`) : propriété inconnue, somme d'un texte, regroupement
  d'une propriété calculée ou type inconnu, le widget est écarté. Six widgets au plus.
- **Aperçu** : les widgets proposés sont calculés par le cœur (`dashboardRun`) avant d'être
  ajoutés ; seuls ceux que l'utilisateur coche rejoignent le tableau.
